import type { BusinessDealRow, BusinessInvoiceRow, BusinessLeadRow } from "../schemas"

import {
  type CrmAccountRow,
  type CrmActivityRow,
  type CrmClient,
  type CrmContactRow,
  type CrmQuoteRow,
  type CrmConnector,
  type CrmRead,
  CrmRefused,
  type CrmSession,
  type CrmTokens,
  dealRow,
  type Fetch,
  leadRow,
} from "./connector"

// Zoho CRM, read-only (API v8). Zoho keeps a Lead that is "converted" into a Contact, an
// Account and a Deal; Madar reads the Lead as the person and the Deal as the deal, and joins the
// two by the link Zoho keeps on the converted lead (or, failing that, by the contact's email
// and phone).
//
// Zoho runs one copy per region (.com, .sa, .eu ...): the person signs in on Madar's own region,
// Zoho answers with THEIR region's "accounts server", and every later call goes to the
// addresses that answer gave. Nothing about a region is assumed here.

const SCOPES = [
  "ZohoCRM.modules.leads.READ",
  "ZohoCRM.modules.contacts.READ",
  "ZohoCRM.modules.accounts.READ",
  "ZohoCRM.modules.deals.READ",
  "ZohoCRM.modules.invoices.READ",
  // The customer's page: quotations, and who was in touch (calls, meetings, tasks, notes).
  "ZohoCRM.modules.quotes.READ",
  "ZohoCRM.modules.calls.READ",
  "ZohoCRM.modules.events.READ",
  "ZohoCRM.modules.tasks.READ",
  "ZohoCRM.modules.notes.READ",
  "ZohoCRM.settings.fields.READ",
  "ZohoCRM.users.READ",
].join(",")

const API = "/crm/v8"
const PER_PAGE = 200
// One read stops here (20,000 records a module); the next read carries on from the cursor.
const MAX_PAGES = 100
// Zoho lets the plain `page` number reach 2,000 records; after that it wants its page token.
const PLAIN_PAGES = 10
const FIELDS_KEPT_MS = 6 * 60 * 60_000

// Only Zoho's own sign-in addresses are ever called with the app's secret.
const ZOHO_ACCOUNTS = /^https:\/\/accounts\.zoho(?:cloud)?\.[a-z]{2,6}(?:\.[a-z]{2})?$/
const ZOHO_API = /^https:\/\/(?:www\.)?zohoapis\.[a-z]{2,6}(?:\.[a-z]{2})?$/

type Row = Record<string, unknown>

const text = (value: unknown, max = 200): string | null => {
  if (value === null || value === undefined) return null
  const out = String(value).trim()
  return out ? out.slice(0, max) : null
}
// A lookup field: {name, id}.
const lookup = (value: unknown) => {
  const found = (value ?? {}) as { name?: unknown; id?: unknown }
  return { name: text(found.name, 160), id: text(found.id, 60) }
}
export const zohoId = (id: string | null) => (id ? `zoho:${id}` : null)

// "2026-12-20T10:15:00+00:00": the form Zoho takes in If-Modified-Since.
const stamp = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "+00:00")

interface FieldMeta {
  api_name?: string
  field_label?: string
  data_type?: string
  pick_list_values?: Array<{
    display_value?: string
    actual_value?: string
    type?: string
    deal_category?: string
    forecast_type?: string
  }>
}

export class ZohoCrmConnector implements CrmConnector {
  readonly provider = "zoho" as const

  constructor(
    // Where Madar's own Zoho registration lives (https://accounts.zoho.com, .sa ...).
    private readonly accountsUrl: () => string,
    private readonly fetchImpl: Fetch = fetch
  ) {}

  authorizeUrl(client: CrmClient, state: string): string {
    const url = new URL(`${this.accountsUrl().replace(/\/$/, "")}/oauth/v2/auth`)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("client_id", client.clientId)
    url.searchParams.set("scope", SCOPES)
    url.searchParams.set("redirect_uri", client.redirectUri)
    // A refresh token, every time.
    url.searchParams.set("access_type", "offline")
    url.searchParams.set("prompt", "consent")
    url.searchParams.set("state", state)
    return url.toString()
  }

  private async token(accountsServer: string, form: Record<string, string>) {
    if (!ZOHO_ACCOUNTS.test(accountsServer)) {
      throw new CrmRefused("Zoho answered from an address Madar does not know.", true)
    }
    const response = await this.fetchImpl(`${accountsServer}/oauth/v2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    })
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string
      refresh_token?: string
      api_domain?: string
      expires_in?: number
      error?: string
    }
    if (!response.ok || !body.access_token) {
      // Zoho answers a bad code or a withdrawn sign-in with 200 and {"error": "..."}.
      throw new CrmRefused(`Zoho: ${body.error ?? `sign-in failed (${response.status})`}`, true)
    }
    return body
  }

  async exchange(client: CrmClient, params: Record<string, string>): Promise<CrmTokens> {
    const accountsServer = (params["accounts-server"] || this.accountsUrl()).replace(/\/$/, "")
    const body = await this.token(accountsServer, {
      grant_type: "authorization_code",
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
      code: params.code ?? "",
    })
    if (!body.refresh_token) {
      throw new CrmRefused("Zoho did not give a lasting sign-in. Connect again.", true)
    }
    const apiDomain = (body.api_domain ?? "").replace(/\/$/, "")
    if (!ZOHO_API.test(apiDomain)) {
      throw new CrmRefused("Zoho did not say where this company's data lives.", true)
    }
    return {
      refreshToken: body.refresh_token,
      accessToken: body.access_token as string,
      expiresIn: Number(body.expires_in ?? 3600),
      apiDomain,
      accountsServer,
    }
  }

  async renew(
    client: CrmClient,
    held: { refreshToken: string; accountsServer: string; apiDomain: string }
  ) {
    const body = await this.token(held.accountsServer, {
      grant_type: "refresh_token",
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: held.refreshToken,
    })
    const apiDomain = (body.api_domain ?? "").replace(/\/$/, "")
    return {
      accessToken: body.access_token as string,
      expiresIn: Number(body.expires_in ?? 3600),
      apiDomain: ZOHO_API.test(apiDomain) ? apiDomain : held.apiDomain,
    }
  }

  async revoke(held: { refreshToken: string; accountsServer: string }) {
    if (!ZOHO_ACCOUNTS.test(held.accountsServer)) return
    try {
      const url = new URL(`${held.accountsServer}/oauth/v2/token/revoke`)
      url.searchParams.set("token", held.refreshToken)
      await this.fetchImpl(url, { method: "POST" })
    } catch {
      // The sign-in is dropped on Madar's side either way.
    }
  }

  private async get(
    session: CrmSession,
    path: string,
    params: Record<string, string>,
    since: Date | null = null
  ): Promise<Row | null> {
    const url = new URL(`${session.apiDomain}${API}${path}`)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    const response = await this.fetchImpl(url, {
      headers: {
        authorization: `Zoho-oauthtoken ${session.accessToken}`,
        ...(since ? { "if-modified-since": stamp(since) } : {}),
      },
    })
    // Nothing there, or nothing changed since.
    if (response.status === 204 || response.status === 304) return null
    const body = (await response.json().catch(() => null)) as Row | null
    if (!response.ok) {
      const message = text((body as { message?: unknown } | null)?.message, 240)
      const code = text((body as { code?: unknown } | null)?.code, 60)
      throw new CrmRefused(
        `Zoho: ${message ?? code ?? `request failed (${response.status})`}`,
        response.status === 401
      )
    }
    return body
  }

  // Every record of a module changed since `since`.
  private async list(
    session: CrmSession,
    module: string,
    fields: string[],
    since: Date | null,
    extra: Record<string, string> = {}
  ): Promise<Row[]> {
    const rows: Row[] = []
    let page = 1
    let pageToken: string | null = null
    for (let turn = 0; turn < MAX_PAGES; turn += 1) {
      const body = await this.get(
        session,
        `/${module}`,
        {
          fields: fields.slice(0, 50).join(","),
          per_page: String(PER_PAGE),
          ...extra,
          ...(pageToken ? { page_token: pageToken } : { page: String(page) }),
        },
        since
      )
      if (!body) break
      const data = Array.isArray(body.data) ? (body.data as Row[]) : []
      rows.push(...data)
      const info = (body.info ?? {}) as { more_records?: boolean; next_page_token?: string | null }
      if (!info.more_records || data.length === 0) break
      if (info.next_page_token) pageToken = info.next_page_token
      else if (page >= PLAIN_PAGES) break
      else page += 1
    }
    return rows
  }

  // A module's fields as this company has them (their own names, their own extra fields).
  // Each company's field lists, kept for a few hours: they change rarely, and Zoho counts every
  // request against the company's daily allowance.
  private readonly fieldCache = new Map<string, { at: number; fields: FieldMeta[] }>()

  private async fields(session: CrmSession, module: string): Promise<FieldMeta[]> {
    const key = session.key ? `${session.key}:${module}` : null
    const held = key ? this.fieldCache.get(key) : null
    if (held && Date.now() - held.at < FIELDS_KEPT_MS) return held.fields
    try {
      const body = await this.get(session, "/settings/fields", { module })
      const fields = Array.isArray(body?.fields) ? (body.fields as FieldMeta[]) : []
      if (key && fields.length > 0) this.fieldCache.set(key, { at: Date.now(), fields })
      return fields
    } catch (error) {
      if (error instanceof CrmRefused && error.signedOut) throw error
      return []
    }
  }

  async account(session: CrmSession): Promise<string | null> {
    try {
      const body = await this.get(session, "/users", { type: "CurrentUser" })
      const user = (Array.isArray(body?.users) ? body.users[0] : null) as Row | null
      return text(user?.email, 200) ?? text(user?.full_name, 200)
    } catch {
      return null
    }
  }

  async read(session: CrmSession, since: Date | null): Promise<CrmRead> {
    const warnings: string[] = []
    const skipped: string[] = []
    const [leadFields, dealFields] = await Promise.all([
      this.fields(session, "Leads"),
      this.fields(session, "Deals"),
    ])
    const has = (fields: FieldMeta[]) => {
      const names = new Set(fields.map((field) => field.api_name ?? ""))
      // Without the list (Zoho would not give it), the standard names are asked for as they are.
      return (name: string) => names.size === 0 || names.has(name)
    }
    // A field found by what it is called, in its API name or its label.
    const find = (fields: FieldMeta[], pattern: RegExp) =>
      fields.find(
        (field) => pattern.test(field.api_name ?? "") || pattern.test(field.field_label ?? "")
      )?.api_name ?? null
    const picklist = (fields: FieldMeta[], name: string) =>
      (fields.find((field) => field.api_name === name)?.pick_list_values ?? []).filter(
        (value) =>
          value.type !== "unused" && value.display_value && value.display_value !== "-None-"
      )

    // The tracking fields a company may have added to its leads, whatever it named them.
    const track = {
      utmSource: find(leadFields, /utm[\s_-]*source/i),
      utmMedium: find(leadFields, /utm[\s_-]*medium/i),
      utmCampaign:
        find(leadFields, /utm[\s_-]*campaign/i) ?? find(leadFields, /^Ad_Campaign_Name$/i),
      utmContent: find(leadFields, /utm[\s_-]*content/i),
      utmTerm: find(leadFields, /utm[\s_-]*term/i),
      gclid: find(leadFields, /^gclid$/i) ?? find(leadFields, /gclid/i),
    }
    const leadHas = has(leadFields)
    const leadWanted = [
      "First_Name",
      "Last_Name",
      "Full_Name",
      "Company",
      "Email",
      "Phone",
      "Mobile",
      "Lead_Status",
      "Lead_Source",
      "Owner",
      "Created_Time",
      "Modified_Time",
      "Converted__s",
      "Converted_Deal",
      "Converted_Date_Time",
      ...Object.values(track).filter((name): name is string => Boolean(name)),
    ].filter(leadHas)

    const rawLeads = await this.list(session, "Leads", [...new Set(leadWanted)], since, {
      converted: "both",
    })
    let latest: Date | null = null
    const seen = (row: Row) => {
      const at = text(row.Modified_Time, 40)
      const date = at ? new Date(at) : null
      if (date && !Number.isNaN(date.getTime()) && (!latest || date > latest)) latest = date
    }
    // Which lead each deal came from.
    const leadOfDeal = new Map<string, string>()
    const leads: BusinessLeadRow[] = rawLeads.map((row) => {
      seen(row)
      const id = text(row.id, 60)
      const converted = row.Converted__s === true
      const deal = lookup(row.Converted_Deal).id
      if (id && deal) leadOfDeal.set(deal, id)
      const name =
        text(row.Full_Name, 160) ??
        text([row.First_Name, row.Last_Name].filter(Boolean).join(" "), 160)
      const gclid = track.gclid ? text(row[track.gclid], 300) : null
      const field = (name: string | null) => (name ? text(row[name], 200) : null)
      return leadRow({
        externalId: zohoId(id),
        fullName: name,
        company: text(row.Company, 160),
        email: text(row.Email, 254),
        phone: text(row.Mobile, 32) ?? text(row.Phone, 32),
        // A converted lead has become a contact with a deal: qualified, whatever it said before.
        status: converted ? "Converted" : text(row.Lead_Status, 80),
        owner: lookup(row.Owner).name?.slice(0, 120) ?? null,
        utmSource: field(track.utmSource) ?? text(row.Lead_Source, 200),
        utmMedium: field(track.utmMedium),
        utmCampaign: field(track.utmCampaign),
        utmContent: field(track.utmContent),
        utmTerm: field(track.utmTerm),
        clickId: gclid,
        clickIdType: gclid ? "google" : null,
        createdAt: text(row.Created_Time, 40),
      })
    })

    // ---- Deals, with the contact each one names (for a lead converted before this read) ----
    const dealHas = has(dealFields)
    const lostField = find(dealFields, /reason.*loss|loss.*reason|lost.*reason/i)
    const dealWanted = [
      "Deal_Name",
      "Stage",
      "Amount",
      "Closing_Date",
      "Account_Name",
      "Contact_Name",
      "Owner",
      "Created_Time",
      "Modified_Time",
      ...(lostField ? [lostField] : []),
    ].filter(dealHas)
    const rawDeals = await this.list(session, "Deals", [...new Set(dealWanted)], since)

    let rawInvoices: Row[] = []
    let invoiceDealField: string | null = null
    try {
      const invoiceFields = await this.fields(session, "Invoices")
      invoiceDealField = find(invoiceFields, /^Deal_Name/i)
      const invoiceHas = has(invoiceFields)
      rawInvoices = await this.list(
        session,
        "Invoices",
        [
          "Subject",
          "Invoice_Number",
          "Invoice_Date",
          "Grand_Total",
          "Status",
          "Account_Name",
          "Contact_Name",
          "Modified_Time",
          ...(invoiceDealField ? [invoiceDealField] : []),
        ].filter(invoiceHas),
        since
      )
    } catch (error) {
      if (error instanceof CrmRefused && error.signedOut) throw error
      // Many Zoho plans have no Invoices module; the rest of the read stands.
      warnings.push(error instanceof Error ? error.message : "Zoho: invoices could not be read")
      skipped.push("Invoices")
    }

    const contactIds = new Set<string>()
    for (const row of [...rawDeals, ...rawInvoices]) {
      const id = lookup(row.Contact_Name).id
      if (id) contactIds.add(id)
    }
    const contacts = new Map<string, { email: string | null; phone: string | null }>()
    const ids = [...contactIds]
    for (let from = 0; from < ids.length; from += 100) {
      try {
        const found = await this.list(session, "Contacts", ["Email", "Phone", "Mobile"], null, {
          ids: ids.slice(from, from + 100).join(","),
        })
        for (const row of found) {
          const id = text(row.id, 60)
          if (!id) continue
          contacts.set(id, {
            email: text(row.Email, 254),
            phone: text(row.Mobile, 32) ?? text(row.Phone, 32),
          })
        }
      } catch (error) {
        if (error instanceof CrmRefused && error.signedOut) throw error
        warnings.push(error instanceof Error ? error.message : "Zoho: contacts could not be read")
        skipped.push("Contacts")
        break
      }
    }

    const deals: BusinessDealRow[] = rawDeals.map((row) => {
      seen(row)
      const id = text(row.id, 60)
      const contact = contacts.get(lookup(row.Contact_Name).id ?? "")
      return dealRow({
        externalId: zohoId(id),
        title: text(row.Deal_Name, 200),
        company: lookup(row.Account_Name).name,
        customerExternalId: zohoId(lookup(row.Account_Name).id),
        email: contact?.email ?? null,
        phone: contact?.phone ?? null,
        leadExternalId: zohoId(leadOfDeal.get(id ?? "") ?? null),
        stage: text(row.Stage, 80),
        amount: text(row.Amount, 40),
        owner: lookup(row.Owner).name?.slice(0, 120) ?? null,
        lostReason: lostField ? text(row[lostField], 200) : null,
        openedAt: text(row.Created_Time, 40),
        closedAt: text(row.Closing_Date, 40),
      })
    })

    const invoices: BusinessInvoiceRow[] = rawInvoices.map((row) => {
      seen(row)
      const contact = contacts.get(lookup(row.Contact_Name).id ?? "")
      return {
        externalId: zohoId(text(row.id, 60)),
        number: text(row.Invoice_Number, 60) ?? text(row.Subject, 60),
        customer: lookup(row.Account_Name).name,
        email: contact?.email ?? null,
        dealExternalId: invoiceDealField ? zohoId(lookup(row[invoiceDealField]).id) : null,
        amount: text(row.Grand_Total, 40),
        status: text(row.Status, 80),
        issuedAt: text(row.Invoice_Date, 40),
        paidAt: null,
      }
    })

    // A module read whole, or named as skipped when Zoho will not give it (the plan lacks it, or
    // this sign-in was made before Madar asked for it).
    const readModule = async (
      name: string,
      wanted: string[],
      extra: Record<string, string> = {}
    ): Promise<Row[]> => {
      try {
        const known = has(await this.fields(session, name))
        const rows = await this.list(session, name, wanted.filter(known), since, extra)
        for (const row of rows) seen(row)
        return rows
      } catch (error) {
        if (error instanceof CrmRefused && error.signedOut) throw error
        warnings.push(error instanceof Error ? error.message : `Zoho: ${name} could not be read`)
        skipped.push(name)
        return []
      }
    }

    // The companies (Zoho's accounts) and the people at them.
    const accounts: CrmAccountRow[] = (
      await readModule("Accounts", [
        "Account_Name",
        "Phone",
        "Website",
        "Industry",
        "Billing_City",
        "Owner",
        "Parent_Account",
        "Created_Time",
        "Modified_Time",
      ])
    ).flatMap((row) => {
      const externalId = zohoId(text(row.id, 60))
      const name = text(row.Account_Name, 200)
      if (!externalId || !name) return []
      return [
        {
          externalId,
          name,
          email: null,
          phone: text(row.Phone, 32),
          website: text(row.Website, 200),
          industry: text(row.Industry, 120),
          city: text(row.Billing_City, 120),
          owner: lookup(row.Owner).name?.slice(0, 120) ?? null,
          parentExternalId: zohoId(lookup(row.Parent_Account).id),
          createdAt: text(row.Created_Time, 40),
        },
      ]
    })
    const people: CrmContactRow[] = (
      await readModule("Contacts", [
        "Full_Name",
        "First_Name",
        "Last_Name",
        "Title",
        "Email",
        "Phone",
        "Mobile",
        "Account_Name",
        "Modified_Time",
      ])
    ).flatMap((row) => {
      const externalId = zohoId(text(row.id, 60))
      if (!externalId) return []
      return [
        {
          externalId,
          fullName:
            text(row.Full_Name, 160) ??
            text([row.First_Name, row.Last_Name].filter(Boolean).join(" "), 160),
          title: text(row.Title, 120),
          email: text(row.Email, 254),
          phone: text(row.Mobile, 32) ?? text(row.Phone, 32),
          customerExternalId: zohoId(lookup(row.Account_Name).id),
        },
      ]
    })

    const quotes: CrmQuoteRow[] = (
      await readModule("Quotes", [
        "Subject",
        "Quote_Number",
        "Quote_Stage",
        "Grand_Total",
        "Valid_Till",
        "Account_Name",
        "Deal_Name",
        "Created_Time",
        "Modified_Time",
      ])
    ).flatMap((row) => {
      const externalId = zohoId(text(row.id, 60))
      if (!externalId) return []
      return [
        {
          externalId,
          number: text(row.Quote_Number, 60),
          subject: text(row.Subject, 200),
          customer: lookup(row.Account_Name).name,
          customerExternalId: zohoId(lookup(row.Account_Name).id),
          dealExternalId: zohoId(lookup(row.Deal_Name).id),
          amount: text(row.Grand_Total, 40),
          status: text(row.Quote_Stage, 80),
          issuedAt: text(row.Created_Time, 40),
          validUntil: text(row.Valid_Till, 40),
        },
      ]
    })

    // Who was in touch. Each one names what it is about by the CRM's ids ("who": a lead or a
    // contact; "what": an account or a deal); Madar matches those to its own records afterwards.
    const refsOf = (row: Row) =>
      [row.Who_Id, row.What_Id, row.Parent_Id]
        .map((value) => zohoId(lookup(value).id))
        .filter((ref): ref is string => Boolean(ref))
    const activity = (
      kind: CrmActivityRow["kind"],
      rows: Row[],
      subject: (row: Row) => string | null,
      body: (row: Row) => string | null,
      at: (row: Row) => string | null
    ): CrmActivityRow[] =>
      rows.flatMap((row) => {
        const externalId = zohoId(text(row.id, 60))
        const refs = refsOf(row)
        if (!externalId || refs.length === 0) return []
        return [
          {
            externalId,
            kind,
            subject: subject(row),
            body: body(row),
            owner: lookup(row.Owner).name?.slice(0, 120) ?? null,
            at: at(row) ?? text(row.Created_Time, 40),
            refs,
          },
        ]
      })
    const activities: CrmActivityRow[] = [
      ...activity(
        "call",
        await readModule("Calls", [
          "Subject",
          "Call_Type",
          "Call_Start_Time",
          "Call_Result",
          "Description",
          "Owner",
          "Who_Id",
          "What_Id",
          "Created_Time",
          "Modified_Time",
        ]),
        (row) => text(row.Subject, 300) ?? text(row.Call_Type, 80),
        (row) => text(row.Description, 4000) ?? text(row.Call_Result, 200),
        (row) => text(row.Call_Start_Time, 40)
      ),
      ...activity(
        "meeting",
        await readModule("Events", [
          "Event_Title",
          "Start_DateTime",
          "Description",
          "Owner",
          "Who_Id",
          "What_Id",
          "Created_Time",
          "Modified_Time",
        ]),
        (row) => text(row.Event_Title, 300),
        (row) => text(row.Description, 4000),
        (row) => text(row.Start_DateTime, 40)
      ),
      ...activity(
        "task",
        await readModule("Tasks", [
          "Subject",
          "Status",
          "Due_Date",
          "Closed_Time",
          "Description",
          "Owner",
          "Who_Id",
          "What_Id",
          "Created_Time",
          "Modified_Time",
        ]),
        (row) => text(row.Subject, 300),
        (row) => text(row.Description, 4000) ?? text(row.Status, 80),
        (row) => text(row.Closed_Time, 40) ?? text(row.Due_Date, 40)
      ),
      ...activity(
        "note",
        await readModule("Notes", [
          "Note_Title",
          "Note_Content",
          "Parent_Id",
          "Owner",
          "Created_Time",
          "Modified_Time",
        ]),
        (row) => text(row.Note_Title, 300),
        (row) => text(row.Note_Content, 4000),
        (row) => text(row.Created_Time, 40)
      ),
    ]

    // The stage names this company has, in its own order; where Zoho says which stages close a
    // deal as won or lost, that is passed on so nobody has to match those by hand.
    const stages = picklist(dealFields, "Stage")
    const closing = (kind: "Closed Won" | "Closed Lost") =>
      stages
        .filter((value) => (value.deal_category ?? value.forecast_type) === kind)
        .map((value) => value.display_value as string)
    const uniq = (values: Array<string | null>) => [
      ...new Set(values.filter((value): value is string => Boolean(value))),
    ]
    return {
      leads,
      deals,
      invoices,
      accounts,
      contacts: people,
      quotes,
      activities,
      labels: {
        lead: uniq([
          ...picklist(leadFields, "Lead_Status").map((value) => value.display_value ?? null),
          ...rawLeads.map((row) => text(row.Lead_Status, 80)),
        ]),
        deal: uniq([
          ...stages.map((value) => value.display_value ?? null),
          ...rawDeals.map((row) => text(row.Stage, 80)),
        ]),
      },
      closed: { won: closing("Closed Won"), lost: closing("Closed Lost") },
      latest,
      skipped: [...new Set(skipped)],
      warning: warnings.length > 0 ? warnings[0].slice(0, 300) : null,
    }
  }
}
