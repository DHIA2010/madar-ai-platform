import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { MetaGraphApiClient } from "../meta-ads/client"
import type { BusinessLeadRow } from "./schemas"

// Leads from Meta's instant forms (the form that opens inside Facebook or Instagram): they never
// touch the company's website, so the website script cannot see them. Madar reads them from
// Meta and files each one as a lead with the campaign, ad set and ad that brought it.
//
// The forms belong to Facebook Pages, so the read goes: the Pages the organization's ad accounts
// advertise for -> each Page's forms -> each form's leads. That way a lead that came without an
// ad (someone opened the form from the Page, or Meta's own test-lead tool) is read too. When
// the Pages cannot be listed, the leads are read ad by ad instead.
//
// Meta lets an app read form leads only with these permissions on top of "manage ads"
// (developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving), granted by a person
// who can advertise on the ad account and on the Page, and who has leads access on the Page.

// (asked for by meta-oauth/service.ts: leads_retrieval, pages_show_list,
// pages_read_engagement, pages_manage_ads).
const READ_LEADS_SCOPE = "leads_retrieval"
export const META_LEADS_ORIGIN = "meta_form"

const DEFAULT_API_BASE_URL = "https://graph.facebook.com/v21.0"
const DAY_MS = 24 * 60 * 60 * 1000
// The first read goes this far back.
const FIRST_READ_DAYS = 90
// Read again a little before the last read, so a lead Meta delivered late is not missed (a lead
// read twice is the same lead: it carries Meta's own id).
const OVERLAP_MS = 60 * 60 * 1000
// Leads are looked for at most this often when a page is opened.
const AUTO_EVERY_MS = 15 * 60 * 1000
// One read looks at this many ads at most (the most recent first), and this many forms.
const MAX_ADS = 300
const MAX_FORMS = 150
const LEAD_OBJECTIVES = new Set(["OUTCOME_LEADS", "LEAD_GENERATION"])

interface TokenAccess {
  resolveAccessToken(connectionId: string): Promise<string>
}

interface MetaAd {
  id: string
  name?: string
  adset?: { name?: string }
  campaign?: { name?: string; objective?: string }
}

interface MetaLead {
  id: string
  created_time?: string
  ad_id?: string
  field_data?: Array<{ name?: string; values?: string[] }>
}

export interface MetaLeadsResult {
  ads: number
  fetched: number
  created: number
  updated: number
  // Why nothing could be read, in a word the screen puts into Arabic.
  problem: "not_connected" | "no_permission" | "meta_refused" | null
  detail: string | null
}

const json = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback
  if (typeof value !== "string") return value as T
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

// What a form's answers say, whatever the form called its questions.
// `ad` is null for a lead that came through the form without an ad; `form` names the form.
export function leadRowOf(
  lead: MetaLead,
  ad: MetaAd | null,
  form: string | null = null
): BusinessLeadRow {
  const answers = new Map<string, string>()
  for (const field of lead.field_data ?? []) {
    const value = (field.values ?? []).join("، ").trim()
    if (field.name && value) answers.set(field.name.toLowerCase(), value)
  }
  const take = (...names: string[]) => {
    for (const name of names) {
      const value = answers.get(name)
      if (value) {
        answers.delete(name)
        return value
      }
    }
    return null
  }
  const first = take("first_name")
  const last = take("last_name")
  const fullName = take("full_name", "name") ?? ([first, last].filter(Boolean).join(" ") || null)
  const email = take("work_email", "email")
  const phone = take("phone_number", "work_phone_number", "phone")
  const company = take("company_name", "company")
  // What is left (job title, city, the form's own questions) is kept as the lead's note.
  const rest = [
    ...(form ? [`form: ${form}`] : []),
    ...[...answers.entries()].map(([name, value]) => `${name}: ${value}`),
  ].join("\n")
  return {
    externalId: `meta-lead-${lead.id}`,
    fullName,
    company,
    email,
    phone,
    status: null,
    owner: null,
    utmSource: "facebook",
    utmMedium: ad ? "lead_form" : "lead_form_organic",
    utmCampaign: ad?.campaign?.name ?? null,
    utmContent: ad?.name ?? null,
    utmTerm: ad?.adset?.name ?? null,
    clickId: null,
    clickIdType: null,
    landingPage: null,
    referrer: null,
    notes: rest ? rest.slice(0, 2000) : null,
    createdAt: lead.created_time ?? null,
    contactedAt: null,
  }
}

export class BusinessMetaLeadsService {
  private readonly startedAt = new Map<string, number>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly access: TokenAccess,
    // Saves the rows as leads (BusinessService's own import: one lead per Meta id).
    private readonly saveLeads: (
      organizationId: string,
      rows: BusinessLeadRow[]
    ) => Promise<{ created: number; updated: number }>,
    private readonly options: {
      fetchFn?: typeof fetch
      apiBaseUrl?: string
      now?: () => Date
    } = {}
  ) {}

  private now() {
    return this.options.now?.() ?? new Date()
  }

  // The organization's Meta connections, and whether each may read form leads.
  private async connections(organizationId: string) {
    const found = await this.db.query<{ id: string; scopes: unknown }>(
      `select id, scopes from meta_oauth_connections
       where organization_id = $1 and deleted_at is null and status = 'connected'`,
      [organizationId]
    )
    return found.rows.map((row) => ({
      id: row.id,
      permitted: json<string[]>(row.scopes, []).includes(READ_LEADS_SCOPE),
    }))
  }

  private async state(organizationId: string) {
    const found = await this.db.query<{
      synced_at: Date | string | null
      problem: string | null
      detail: string | null
    }>(`select synced_at, problem, detail from biz_meta_leads where organization_id = $1`, [
      organizationId,
    ])
    return found.rows[0] ?? null
  }

  private async remember(
    organizationId: string,
    syncedAt: Date | null,
    result: Pick<MetaLeadsResult, "problem" | "detail">
  ) {
    const known = await this.state(organizationId)
    if (known) {
      await this.db.query(
        `update biz_meta_leads set synced_at = coalesce($2, synced_at), problem = $3, detail = $4,
           updated_at = now()
         where organization_id = $1`,
        [organizationId, syncedAt, result.problem, result.detail]
      )
      return
    }
    await this.db.query(
      `insert into biz_meta_leads (organization_id, synced_at, problem, detail)
       values ($1, $2, $3, $4)`,
      [organizationId, syncedAt, result.problem, result.detail]
    )
  }

  // What the data-sources page shows: connected or not, allowed or not, and the last read.
  async status(organizationId: string) {
    const [connections, state, leads] = await Promise.all([
      this.connections(organizationId),
      this.state(organizationId),
      this.db.query<{ total: string | number }>(
        `select count(*) as total from biz_leads where organization_id = $1 and origin = $2`,
        [organizationId, META_LEADS_ORIGIN]
      ),
    ])
    return {
      connected: connections.length > 0,
      permitted: connections.some((connection) => connection.permitted),
      syncedAt: state?.synced_at ? new Date(state.synced_at).toISOString() : null,
      problem: state?.problem ?? null,
      detail: state?.detail ?? null,
      leads: Number(leads.rows[0]?.total ?? 0),
    }
  }

  // Reads new form leads when a page is opened, at most every quarter of an hour. Not waited
  // for: the page shows what is already saved.
  syncIfDue(organizationId: string) {
    const last = this.startedAt.get(organizationId) ?? 0
    if (Date.now() - last < AUTO_EVERY_MS) return
    this.startedAt.set(organizationId, Date.now())
    void this.sync(organizationId).catch((error) => {
      console.error("[business] reading Meta form leads failed", error)
    })
  }

  async sync(organizationId: string): Promise<MetaLeadsResult> {
    this.startedAt.set(organizationId, Date.now())
    const result: MetaLeadsResult = {
      ads: 0,
      fetched: 0,
      created: 0,
      updated: 0,
      problem: null,
      detail: null,
    }
    const connections = await this.connections(organizationId)
    if (connections.length === 0) return { ...result, problem: "not_connected" }
    const permitted = connections.filter((connection) => connection.permitted)
    if (permitted.length === 0) {
      await this.remember(organizationId, null, { problem: "no_permission", detail: null })
      return { ...result, problem: "no_permission" }
    }

    const state = await this.state(organizationId)
    const startedAt = this.now()
    const since = state?.synced_at
      ? new Date(new Date(state.synced_at).getTime() - OVERLAP_MS)
      : new Date(startedAt.getTime() - FIRST_READ_DAYS * DAY_MS)
    const sinceSeconds = Math.floor(since.getTime() / 1000)
    const rows: BusinessLeadRow[] = []

    // A lead read by both roads (its form and its ad) is one lead.
    const seen = new Set<string>()
    const keep = (lead: MetaLead, ad: MetaAd | null, form: string | null) => {
      if (seen.has(lead.id)) return
      seen.add(lead.id)
      rows.push(leadRowOf(lead, ad, form))
    }
    const refused = (message: string) => {
      result.problem = "meta_refused"
      result.detail = message.slice(0, 300)
    }
    const config = {
      apiBaseUrl: this.options.apiBaseUrl ?? DEFAULT_API_BASE_URL,
      maxRetries: 2,
      minRequestIntervalMs: this.options.fetchFn ? 0 : 150,
    }
    const newerThan = JSON.stringify([
      { field: "time_created", operator: "GREATER_THAN", value: sinceSeconds },
    ])

    for (const connection of permitted) {
      const accounts = await this.db.query<{ account_id: string }>(
        `select account_id from meta_ads_accounts
         where connection_id = $1 and status = 'active' order by is_selected desc`,
        [connection.id]
      )
      if (accounts.rows.length === 0) continue
      const token = await this.access.resolveAccessToken(connection.id)
      const client = new MetaGraphApiClient(token, config, this.options.fetchFn)

      // The ads of these accounts (to name a lead's campaign, ad set and ad), and the Pages they
      // advertise for.
      const ads = new Map<string, MetaAd>()
      const pages = new Map<string, string | null>()
      for (const account of accounts.rows) {
        const id = account.account_id.startsWith("act_")
          ? account.account_id
          : `act_${account.account_id}`
        const listed = await client.getAllPages<MetaAd>(`/${id}/ads`, {
          fields: "id,name,adset{name},campaign{name,objective}",
          limit: "200",
        })
        if (!listed.ok) {
          refused(listed.error.errorMessage)
          continue
        }
        for (const ad of listed.data) ads.set(ad.id, ad)
        const promoted = await client.getAllPages<{ id: string }>(`/${id}/promote_pages`, {
          fields: "id,name",
          limit: "100",
        })
        if (promoted.ok) for (const page of promoted.data) pages.set(page.id, null)
      }

      // Each Page's own token, where the person manages the Page (Meta reads a Page's forms with
      // it); without one the person's own token is tried.
      if (pages.size > 0) {
        const managed = await client.getAllPages<{ id: string; access_token?: string }>(
          "/me/accounts",
          { fields: "id,access_token", limit: "100" }
        )
        if (managed.ok) {
          for (const page of managed.data) {
            if (pages.has(page.id)) pages.set(page.id, page.access_token ?? null)
          }
        }
      }

      let formsRead = 0
      let byForm = false
      for (const [pageId, pageToken] of pages) {
        const pageClient = pageToken
          ? new MetaGraphApiClient(pageToken, config, this.options.fetchFn)
          : client
        const forms = await pageClient.getAllPages<{ id: string; name?: string }>(
          `/${pageId}/leadgen_forms`,
          { fields: "id,name", limit: "100" }
        )
        if (!forms.ok) continue
        byForm = true
        for (const form of forms.data.slice(0, Math.max(MAX_FORMS - formsRead, 0))) {
          formsRead += 1
          const params = { fields: "created_time,id,ad_id,field_data", limit: "200" }
          let leads = await pageClient.getAllPages<MetaLead>(`/${form.id}/leads`, {
            ...params,
            filtering: newerThan,
          })
          // If Meta will not filter a form's leads by time, all are read and the old ones dropped.
          if (!leads.ok) leads = await pageClient.getAllPages<MetaLead>(`/${form.id}/leads`, params)
          if (!leads.ok) {
            refused(leads.error.errorMessage)
            continue
          }
          for (const lead of leads.data) {
            if (lead.created_time && new Date(lead.created_time).getTime() < since.getTime()) {
              continue
            }
            keep(lead, lead.ad_id ? (ads.get(lead.ad_id) ?? null) : null, form.name ?? null)
          }
        }
      }
      if (byForm) {
        result.ads += ads.size
        continue
      }

      // No Page's forms could be read: ad by ad, the ads of lead campaigns only.
      const leadAds = [...ads.values()]
        .filter((ad) => LEAD_OBJECTIVES.has(ad.campaign?.objective ?? ""))
        .slice(0, Math.max(MAX_ADS - result.ads, 0))
      for (const ad of leadAds) {
        result.ads += 1
        const leads = await client.getAllPages<MetaLead>(`/${ad.id}/leads`, {
          fields: "created_time,id,field_data",
          filtering: newerThan,
          limit: "200",
        })
        if (!leads.ok) {
          refused(leads.error.errorMessage)
          continue
        }
        for (const lead of leads.data) keep(lead, ad, null)
      }
    }

    result.fetched = rows.length
    if (rows.length > 0) {
      const saved = await this.saveLeads(organizationId, rows)
      result.created = saved.created
      result.updated = saved.updated
    }
    // The next read starts from this one only when Meta answered everything; after a refusal
    // the same window is read again.
    await this.remember(organizationId, result.problem ? null : startedAt, result)
    return result
  }
}
