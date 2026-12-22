import { randomBytes, randomUUID } from "node:crypto"

import { IdentityError } from "../../application/errors/IdentityError"
import type { PostgresDatabase } from "../../infrastructure/postgres/database"
import type { BusinessDealRow, BusinessInvoiceRow, BusinessLeadRow } from "../schemas"

import {
  type CrmAccountRow,
  type CrmActivityRow,
  type CrmClient,
  type CrmConnector,
  type CrmContactRow,
  type CrmQuoteRow,
  CrmRefused,
  type CrmSession,
} from "./connector"
import {
  cleanStageMap,
  CRM_PROVIDERS,
  type CrmProvider,
  type DealPlace,
  EMPTY_STAGE_MAP,
  type ExternalCrm,
  FlowReader,
  shippedLabels,
  type StageMap,
} from "./flow"

// Madar Business: the company's CRM. Every company has exactly one: Madar's own (the default --
// leads and deals are written in Madar) or one outside it, which Madar reads. Either way the
// rest of Madar Business sees the same leads, deals and invoices in the same flow (flow.ts).
//
// With an outside CRM connected, that CRM is where the sales team works: Madar reads it every
// quarter of an hour and on request, never writes to it, and joins each of its people to the
// lead Madar itself caught (website code, instant forms) so the ad that brought them is known.

const STATE_MINUTES = 15
const AUTO_EVERY_MS = 15 * 60_000
// A read starts a little before the last one ended, so nothing changed in between is missed.
const OVERLAP_MS = 5 * 60_000
// Raised whenever Madar starts reading something more from a CRM (2: companies, contacts,
// quotations and who was in touch). A company last read under a lower number is read whole
// once, so what was there before the change is not left out.
const READS = 2

type Problem = "not_set_up" | "signed_out" | "refused" | "partial"

type CrmRow = {
  provider: CrmProvider
  sealed_refresh_token: string | null
  api_domain: string | null
  accounts_server: string | null
  account_label: string | null
  stage_map: unknown
  labels: unknown
  connected_at: Date | string | null
  synced_at: Date | string | null
  cursor_at: Date | string | null
  problem: string | null
  detail: string | null
}

interface SeenLabels {
  // What Madar read from that CRM last time (see READS): a higher number today means Madar has
  // learned to read more since, so everything is read once more from the start.
  reads?: number
  // The parts that CRM would not give last time, by name.
  skipped?: string[]
  lead: string[]
  deal: string[]
  // The deal stages that CRM itself marks as closing a deal.
  won: string[]
  lost: string[]
}

export interface CrmSyncResult {
  leads: { created: number; updated: number }
  deals: { created: number; updated: number }
  invoices: { created: number; updated: number }
  problem: Problem | null
  detail: string | null
}

const invalid = (message: string) =>
  new IdentityError("BUSINESS_CRM_NOT_VALID", 400, "validation", message)

const json = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T
    } catch {
      return fallback
    }
  }
  return value as T
}
const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null)
const list = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []

// Where the app is, for the way back after the CRM's sign-in page.
function appUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    "http://localhost:3000"
  ).replace(/\/$/, "")
}

export class BusinessCrmService {
  private readonly access = new Map<string, { token: string; expiresAt: number }>()
  private readonly startedAt = new Map<string, number>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly seal: (plain: string) => string,
    private readonly open: (sealed: string) => string,
    // Madar's own registration with each CRM (Madar Admin's settings); null when not set.
    private readonly registration: (
      provider: ExternalCrm
    ) => Promise<{ clientId: string; clientSecret: string } | null>,
    private readonly connectors: Partial<Record<ExternalCrm, CrmConnector>>,
    // Madar Business's own books: saves what a read found, and re-reads stages after a change.
    private readonly book: {
      // Madar Business's customers: re-linked after records are set aside or brought back.
      customers?: { link(organizationId: string): Promise<unknown> }
      importCrm(
        organizationId: string,
        provider: CrmProvider,
        map: StageMap,
        read: {
          leads: BusinessLeadRow[]
          deals: BusinessDealRow[]
          invoices: BusinessInvoiceRow[]
          accounts?: CrmAccountRow[]
          contacts?: CrmContactRow[]
          quotes?: CrmQuoteRow[]
          activities?: CrmActivityRow[]
        }
      ): Promise<{
        leads: { created: number; updated: number }
        deals: { created: number; updated: number }
        invoices: { created: number; updated: number }
      }>
      rereadStages(organizationId: string, provider: CrmProvider, map: StageMap): Promise<void>
    },
    private readonly now: () => Date = () => new Date()
  ) {}

  private async row(organizationId: string): Promise<CrmRow | null> {
    const found = await this.db.query<CrmRow>(
      `select provider, sealed_refresh_token, api_domain, accounts_server, account_label,
         stage_map, labels, connected_at, synced_at, cursor_at, problem, detail
       from biz_crm where organization_id = $1`,
      [organizationId]
    )
    return found.rows[0] ?? null
  }

  private static seen(row: CrmRow | null): SeenLabels {
    const raw = json<Partial<SeenLabels>>(row?.labels, {})
    return {
      reads: typeof raw.reads === "number" ? raw.reads : 1,
      skipped: list(raw.skipped),
      lead: list(raw.lead),
      deal: list(raw.deal),
      won: list(raw.won),
      lost: list(raw.lost),
    }
  }

  // What the company chose, over what its CRM itself says closes a deal.
  private static mapOf(row: CrmRow | null): StageMap {
    const chosen = cleanStageMap(json<unknown>(row?.stage_map, EMPTY_STAGE_MAP))
    const seen = BusinessCrmService.seen(row)
    const deal: Record<string, DealPlace> = {}
    const name = (label: string) => label.trim().toLowerCase().replace(/\s+/g, " ")
    for (const label of seen.won) deal[name(label)] = { stage: "won", step: null }
    for (const label of seen.lost) deal[name(label)] = { stage: "lost", step: null }
    return { lead: chosen.lead, deal: { ...deal, ...chosen.deal } }
  }

  private async client(provider: ExternalCrm, redirectUri: string): Promise<CrmClient | null> {
    const registered = await this.registration(provider).catch(() => null)
    if (!registered?.clientId || !registered.clientSecret) return null
    return { ...registered, redirectUri }
  }

  // The page's whole picture: which system, how the last read went, and what each of that
  // system's stage names means in Madar's flow right now.
  // The companies whose outside records were already checked since this server started.
  private readonly tidied = new Set<string>()

  async status(organizationId: string) {
    const row = await this.row(organizationId)
    const provider: CrmProvider = row?.provider ?? "madar"
    // A company that went back to Madar's CRM before outside records were put aside on the
    // way: done once, the first time its CRM is looked at.
    if (provider === "madar" && !this.tidied.has(organizationId)) {
      this.tidied.add(organizationId)
      await this.showOnly(organizationId, "madar").catch((error: unknown) =>
        console.error("business.crm_tidy_failed", error)
      )
    }
    const external = provider === "madar" ? null : provider
    const available: ExternalCrm[] = []
    for (const candidate of CRM_PROVIDERS) {
      if (candidate === "madar" || !this.connectors[candidate]) continue
      if (await this.registration(candidate).catch(() => null)) available.push(candidate)
    }
    const seen = BusinessCrmService.seen(row)
    const shipped = external ? shippedLabels(external) : { lead: [], deal: [] }
    const labels = {
      lead: seen.lead.length > 0 ? seen.lead : shipped.lead,
      deal: seen.deal.length > 0 ? seen.deal : shipped.deal,
    }
    const flow = new FlowReader(provider, BusinessCrmService.mapOf(row))
    const counts = { leads: 0, deals: 0, invoices: 0 }
    if (external) {
      for (const [key, table] of [
        ["leads", "biz_leads"],
        ["deals", "biz_deals"],
        ["invoices", "biz_invoices"],
      ] as const) {
        const found = await this.db.query<{ total: string | number }>(
          `select count(*) as total from ${table} where organization_id = $1 and origin = $2`,
          [organizationId, external]
        )
        counts[key] = Number(found.rows[0]?.total ?? 0)
      }
    }
    return {
      provider,
      // The systems that can be connected on this server right now.
      available,
      connected: Boolean(external && row?.sealed_refresh_token),
      account: row?.account_label ?? null,
      connectedAt: iso(row?.connected_at ?? null),
      syncedAt: iso(row?.synced_at ?? null),
      problem: (row?.problem as Problem | null) ?? null,
      detail: row?.detail ?? null,
      // The parts that CRM would not give on the last read (its plan lacks them, or the sign-in
      // was made before Madar asked for them: connecting again grants those).
      skipped: seen.skipped ?? [],
      counts,
      // Each stage name of that CRM with what it means in Madar's flow.
      stages: {
        lead: labels.lead.map((label) => ({ label, status: flow.lead(label) })),
        deal: labels.deal.map((label) => ({ label, ...flow.deal(label) })),
      },
    }
  }

  private async save(organizationId: string, set: Record<string, unknown>) {
    const columns = Object.keys(set)
    const jsonColumns = new Set(["stage_map", "labels"])
    const values = columns.map((column) =>
      jsonColumns.has(column) ? JSON.stringify(set[column]) : set[column]
    )
    const mark = (column: string, index: number) =>
      jsonColumns.has(column) ? `$${index + 2}::jsonb` : `$${index + 2}`
    await this.db.query(
      `insert into biz_crm (organization_id, ${columns.join(", ")})
       values ($1, ${columns.map(mark).join(", ")})
       on conflict (organization_id) do update set
         ${columns.map((column) => `${column} = excluded.${column}`).join(", ")},
         updated_at = now()`,
      [organizationId, ...values]
    )
  }

  // The CRM's own page where the person allows Madar to read. `origin` is where this server is
  // reached from outside: the CRM sends the person back to it.
  async start(organizationId: string, userId: string, provider: ExternalCrm, origin: string) {
    const connector = this.connectors[provider]
    const redirectUri = `${origin.replace(/\/$/, "")}/v1/public/business/crm/callback`
    const client = connector ? await this.client(provider, redirectUri) : null
    if (!connector || !client) throw invalid("This CRM is not set up on this server yet.")
    const state = randomBytes(24).toString("hex")
    await this.db.query(`delete from biz_crm_states where created_at < $1`, [
      new Date(this.now().getTime() - STATE_MINUTES * 60_000),
    ])
    await this.db.query(
      `insert into biz_crm_states (state, organization_id, user_id, provider, redirect_uri,
         created_at)
       values ($1, $2, $3, $4, $5, $6)`,
      [state, organizationId, userId, provider, redirectUri, this.now()]
    )
    return { url: connector.authorizeUrl(client, state) }
  }

  // The CRM's answer. Always ends on the app's own page, with what happened in the address.
  async callback(params: Record<string, string>): Promise<string> {
    const back = (result: string) => `${appUrl()}/business/connect/?crm=${result}`
    if (!params.state) return back("failed")
    const found = await this.db.query<{
      organization_id: string
      provider: ExternalCrm
      redirect_uri: string
      created_at: Date | string
    }>(
      `select organization_id, provider, redirect_uri, created_at from biz_crm_states
       where state = $1`,
      [params.state]
    )
    const pending = found.rows[0]
    await this.db.query(`delete from biz_crm_states where state = $1`, [params.state])
    if (!pending) return back("expired")
    const age = this.now().getTime() - new Date(pending.created_at).getTime()
    if (age > STATE_MINUTES * 60_000) return back("expired")
    if (params.error || !params.code) return back("denied")
    const connector = this.connectors[pending.provider]
    const client = connector ? await this.client(pending.provider, pending.redirect_uri) : null
    if (!connector || !client) return back("failed")
    try {
      const tokens = await connector.exchange(client, params)
      const account = await connector.account({
        accessToken: tokens.accessToken,
        apiDomain: tokens.apiDomain,
      })
      const before = await this.row(pending.organization_id)
      // The same system again keeps the company's stage choices; a different one starts clean.
      const same = before?.provider === pending.provider
      await this.save(pending.organization_id, {
        provider: pending.provider,
        sealed_refresh_token: this.seal(tokens.refreshToken),
        api_domain: tokens.apiDomain,
        accounts_server: tokens.accountsServer,
        account_label: account,
        stage_map: same ? json<unknown>(before?.stage_map, {}) : {},
        labels: same ? json<unknown>(before?.labels, {}) : {},
        connected_at: this.now(),
        synced_at: null,
        cursor_at: null,
        problem: null,
        detail: null,
      })
      // The records of the CRM it had before are set aside; this one's own come back.
      await this.showOnly(pending.organization_id, pending.provider)
      this.access.set(pending.organization_id, {
        token: tokens.accessToken,
        expiresAt: Date.now() + Math.max(tokens.expiresIn - 120, 60) * 1000,
      })
      // The first read starts now; the page shows it arriving.
      this.startedAt.delete(pending.organization_id)
      this.syncIfDue(pending.organization_id)
      return back("connected")
    } catch (error) {
      console.error("[business] connecting the CRM failed", error)
      return back("failed")
    }
  }

  // One outside CRM's records show only while it is the connected one. Switching to another
  // sets the first one's records aside -- moved to an id no page reads, not deleted -- and brings
  // back the new one's own from an earlier connection, as they were. (Back on Madar's own CRM,
  // what the last CRM gave stays and is Madar's to edit.)
  // `provider` "madar": every outside CRM's records are put aside.
  private async showOnly(organizationId: string, provider: CrmProvider) {
    const tables = [
      "biz_leads",
      "biz_deals",
      "biz_invoices",
      "biz_customers",
      "biz_customer_contacts",
      "biz_quotes",
      "biz_activities",
    ]
    let moved = 0
    const move = async (origin: string, from: string, to: string) => {
      for (const table of tables) {
        const done = await this.db.query(
          `update ${table} set organization_id = $3 where organization_id = $1 and origin = $2`,
          [from, origin, to]
        )
        moved += done.rowCount ?? 0
      }
    }
    const parked = await this.db.query<{ provider: string; parked_id: string }>(
      `select provider, parked_id from biz_crm_parked where organization_id = $1`,
      [organizationId]
    )
    const parkedId = new Map(parked.rows.map((row) => [row.provider, row.parked_id]))
    for (const other of CRM_PROVIDERS) {
      if (other === "madar") continue
      if (other === provider) {
        // Its own records from before come back.
        const held = parkedId.get(other)
        if (held) {
          await move(other, held, organizationId)
          await this.db.query(
            `delete from biz_crm_parked where organization_id = $1 and provider = $2`,
            [organizationId, other]
          )
        }
        continue
      }
      const left = await this.db.query(
        `select id from biz_leads where organization_id = $1 and origin = $2
         union all select id from biz_deals where organization_id = $1 and origin = $2
         union all select id from biz_customers where organization_id = $1 and origin = $2
         limit 1`,
        [organizationId, other]
      )
      if (left.rows.length === 0) continue
      let held = parkedId.get(other)
      if (!held) {
        held = randomUUID()
        await this.db.query(
          `insert into biz_crm_parked (organization_id, provider, parked_id) values ($1, $2, $3)`,
          [organizationId, other, held]
        )
      }
      await move(other, organizationId, held)
    }
    // The companies Madar made from the deals that just left (or came back) follow them.
    if (moved > 0) await this.book.customers?.link(organizationId).catch(() => undefined)
    return moved
  }

  // Back to Madar's own CRM. What was read from the outside CRM is put aside with it (not
  // deleted: connecting that CRM again brings it back), so the company sees only what is its
  // own in Madar.
  async useMadar(organizationId: string) {
    const row = await this.row(organizationId)
    if (row && row.provider !== "madar" && row.sealed_refresh_token && row.accounts_server) {
      const connector = this.connectors[row.provider]
      await connector?.revoke({
        refreshToken: this.open(row.sealed_refresh_token),
        accountsServer: row.accounts_server,
      })
    }
    this.access.delete(organizationId)
    await this.save(organizationId, {
      provider: "madar",
      sealed_refresh_token: null,
      api_domain: null,
      accounts_server: null,
      account_label: null,
      synced_at: null,
      cursor_at: null,
      problem: null,
      detail: null,
    })
    await this.showOnly(organizationId, "madar")
    this.tidied.add(organizationId)
    return this.status(organizationId)
  }

  // What the company's own stage names mean, as the company set them on the matching page.
  async saveStages(organizationId: string, input: unknown) {
    const row = await this.row(organizationId)
    if (!row || row.provider === "madar") throw invalid("No outside CRM is connected.")
    const chosen = cleanStageMap(input)
    await this.save(organizationId, { provider: row.provider, stage_map: chosen })
    const fresh = await this.row(organizationId)
    await this.book.rereadStages(organizationId, row.provider, BusinessCrmService.mapOf(fresh))
    return this.status(organizationId)
  }

  private async session(
    organizationId: string,
    row: CrmRow,
    connector: CrmConnector
  ): Promise<CrmSession> {
    const held = this.access.get(organizationId)
    if (held && held.expiresAt > Date.now() && row.api_domain) {
      return { accessToken: held.token, apiDomain: row.api_domain }
    }
    // The redirect address plays no part in renewing a sign-in.
    const client = await this.client(connector.provider, "")
    if (!client) throw new CrmRefused("not_set_up")
    const renewed = await connector.renew(client, {
      refreshToken: this.open(row.sealed_refresh_token as string),
      accountsServer: row.accounts_server ?? "",
      apiDomain: row.api_domain ?? "",
    })
    this.access.set(organizationId, {
      token: renewed.accessToken,
      expiresAt: Date.now() + Math.max(renewed.expiresIn - 120, 60) * 1000,
    })
    return { accessToken: renewed.accessToken, apiDomain: renewed.apiDomain }
  }

  // Reads when a page is opened, at most every quarter of an hour. Not waited for: the page
  // shows what is already saved.
  syncIfDue(organizationId: string) {
    const last = this.startedAt.get(organizationId) ?? 0
    if (Date.now() - last < AUTO_EVERY_MS) return
    this.startedAt.set(organizationId, Date.now())
    void this.sync(organizationId).catch((error) => {
      console.error("[business] reading the CRM failed", error)
    })
  }

  // One read at a time for a company: a second request joins the read already going, so the
  // same record is never saved twice by two reads side by side.
  private readonly running = new Map<string, Promise<CrmSyncResult>>()

  sync(organizationId: string): Promise<CrmSyncResult> {
    const going = this.running.get(organizationId)
    if (going) return going
    const read = this.readNow(organizationId).finally(() => this.running.delete(organizationId))
    this.running.set(organizationId, read)
    return read
  }

  private async readNow(organizationId: string): Promise<CrmSyncResult> {
    this.startedAt.set(organizationId, Date.now())
    const none = { created: 0, updated: 0 }
    const result: CrmSyncResult = {
      leads: none,
      deals: none,
      invoices: none,
      problem: null,
      detail: null,
    }
    const row = await this.row(organizationId)
    if (!row || row.provider === "madar" || !row.sealed_refresh_token) return result
    const connector = this.connectors[row.provider]
    if (!connector) return { ...result, problem: "not_set_up" }
    try {
      const session = {
        ...(await this.session(organizationId, row, connector)),
        key: organizationId,
      }
      // Records left from another CRM (connected before this rule existed) are set aside too.
      await this.showOnly(organizationId, row.provider)
      const before = BusinessCrmService.seen(row)
      const cursor =
        row.cursor_at && (before.reads ?? 1) >= READS
          ? new Date(new Date(row.cursor_at).getTime() - OVERLAP_MS)
          : null
      const started = this.now()
      const read = await connector.read(session, cursor)
      const merged: SeenLabels = {
        reads: READS,
        skipped: read.skipped,
        // The CRM's own order first, then names seen only on older records.
        lead: [...new Set([...read.labels.lead, ...before.lead])].slice(0, 80),
        deal: [...new Set([...read.labels.deal, ...before.deal])].slice(0, 80),
        won: read.closed.won.length > 0 ? read.closed.won : before.won,
        lost: read.closed.lost.length > 0 ? read.closed.lost : before.lost,
      }
      const map = BusinessCrmService.mapOf({ ...row, labels: merged })
      const saved = await this.book.importCrm(organizationId, row.provider, map, read)
      result.leads = saved.leads
      result.deals = saved.deals
      result.invoices = saved.invoices
      result.problem = read.skipped.length > 0 ? "partial" : null
      result.detail = read.warning
      await this.save(organizationId, {
        provider: row.provider,
        labels: merged,
        synced_at: started,
        // From the latest change seen; when nothing came, from when this read began.
        cursor_at: read.latest ?? (row.cursor_at ? new Date(row.cursor_at) : started),
        problem: result.problem,
        detail: result.detail,
      })
    } catch (error) {
      const signedOut = error instanceof CrmRefused && error.signedOut
      const notSetUp = error instanceof CrmRefused && error.message === "not_set_up"
      result.problem = notSetUp ? "not_set_up" : signedOut ? "signed_out" : "refused"
      result.detail = notSetUp
        ? null
        : (error instanceof Error ? error.message : String(error)).slice(0, 300)
      if (signedOut) this.access.delete(organizationId)
      if (!(error instanceof CrmRefused)) console.error("[business] reading the CRM failed", error)
      await this.save(organizationId, {
        provider: row.provider,
        problem: result.problem,
        detail: result.detail,
      })
    }
    return result
  }
}
