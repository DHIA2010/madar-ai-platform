import type { BusinessDealRow, BusinessLeadRow } from "../schemas"

import {
  type CrmAccountRow,
  type CrmActivityRow,
  type CrmClient,
  type CrmConnector,
  type CrmContactRow,
  type CrmQuoteRow,
  type CrmRead,
  CrmRefused,
  type CrmSession,
  type CrmTokens,
  dealRow,
  type Fetch,
  leadRow,
} from "./connector"

// HubSpot CRM, read-only (CRM API v3). HubSpot keeps one contact from the first form to the
// last invoice and moves it through "lifecycle stages" (Lead, Marketing Qualified Lead, Sales
// Qualified Lead, Customer ...), with a "lead status" beside it while sales works on it. Madar
// reads the contact as the potential customer, the company as the customer's company and the
// deal as the deal, joined by the associations HubSpot keeps between them.
//
// Every object is read whole on each read (HubSpot's "changed since" search returns no
// associations and stops at 10,000 records), up to a ceiling a module.

const AUTHORIZE = "https://app.hubspot.com/oauth/authorize"
const API = "https://api.hubapi.com"
// What every HubSpot account can give. A free account must be able to connect.
const SCOPES = [
  "oauth",
  "crm.objects.contacts.read",
  "crm.objects.companies.read",
  "crm.objects.deals.read",
  "crm.objects.owners.read",
]
// What only some plans have: HubSpot drops the ones an account cannot give.
const OPTIONAL_SCOPES = ["crm.objects.quotes.read", "crm.objects.leads.read"]

const PER_PAGE = 100
// One read stops here (20,000 records an object).
const MAX_PAGES = 200
// Who was in touch is history, not numbers: the latest 5,000 of each kind are enough.
const ACTIVITY_PAGES = 50
const PROPERTIES_KEPT_MS = 6 * 60 * 60_000

type Row = Record<string, unknown>
interface ObjectRow {
  id: string
  properties: Record<string, string | null>
  // The ids of what it is linked to, by object name.
  linked: Record<string, string[]>
}
interface Property {
  name: string
  label: string
  options: Array<{ label: string; value: string }>
}

const text = (value: unknown, max = 200): string | null => {
  if (value === null || value === undefined) return null
  const out = String(value).trim()
  return out ? out.slice(0, max) : null
}
// A note's body arrives as HTML.
const plain = (value: unknown, max: number): string | null =>
  text(
    String(value ?? "")
      .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\n{3,}/g, "\n\n"),
    max
  )

// HubSpot numbers each kind of record on its own, so a contact and a deal can share a number:
// the kind is part of the id Madar keeps.
export const hubspotId = (kind: "contact" | "company" | "deal" | "quote", id: string | null) =>
  id ? `hubspot:${kind}:${id}` : null

// HubSpot's own "original source" of a contact, as the source and medium Madar reads.
const SOURCES: Record<string, { source: string | null; medium: string | null }> = {
  PAID_SEARCH: { source: "google", medium: "cpc" },
  PAID_SOCIAL: { source: null, medium: "paid_social" },
  ORGANIC_SEARCH: { source: "google", medium: "organic" },
  SOCIAL_MEDIA: { source: null, medium: "social" },
  EMAIL_MARKETING: { source: "email", medium: "email" },
  REFERRALS: { source: null, medium: "referral" },
  DIRECT_TRAFFIC: { source: "direct", medium: "none" },
  OTHER_CAMPAIGNS: { source: null, medium: "campaign" },
}

export class HubSpotCrmConnector implements CrmConnector {
  readonly provider = "hubspot" as const

  constructor(private readonly fetchImpl: Fetch = fetch) {}

  authorizeUrl(client: CrmClient, state: string): string {
    const url = new URL(AUTHORIZE)
    url.searchParams.set("client_id", client.clientId)
    url.searchParams.set("redirect_uri", client.redirectUri)
    url.searchParams.set("scope", SCOPES.join(" "))
    url.searchParams.set("optional_scope", OPTIONAL_SCOPES.join(" "))
    url.searchParams.set("state", state)
    return url.toString()
  }

  private async token(form: Record<string, string>) {
    const response = await this.fetchImpl(`${API}/oauth/v1/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    })
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      message?: string
      error?: string
      error_description?: string
    }
    if (!response.ok || !body.access_token) {
      const said = body.message ?? body.error_description ?? body.error
      throw new CrmRefused(`HubSpot: ${said ?? `sign-in failed (${response.status})`}`, true)
    }
    return body
  }

  async exchange(client: CrmClient, params: Record<string, string>): Promise<CrmTokens> {
    const body = await this.token({
      grant_type: "authorization_code",
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
      code: params.code ?? "",
    })
    if (!body.refresh_token) {
      throw new CrmRefused("HubSpot did not give a lasting sign-in. Connect again.", true)
    }
    return {
      refreshToken: body.refresh_token,
      accessToken: body.access_token as string,
      expiresIn: Number(body.expires_in ?? 1800),
      apiDomain: API,
      accountsServer: API,
    }
  }

  async renew(client: CrmClient, held: { refreshToken: string }) {
    const body = await this.token({
      grant_type: "refresh_token",
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: held.refreshToken,
    })
    return {
      accessToken: body.access_token as string,
      expiresIn: Number(body.expires_in ?? 1800),
      apiDomain: API,
    }
  }

  async revoke(held: { refreshToken: string }) {
    try {
      await this.fetchImpl(
        `${API}/oauth/v1/refresh-tokens/${encodeURIComponent(held.refreshToken)}`,
        { method: "DELETE" }
      )
    } catch {
      // The sign-in is dropped on Madar's side either way.
    }
  }

  private async get(
    session: CrmSession,
    path: string,
    params: Record<string, string> = {}
  ): Promise<Row> {
    const url = new URL(`${API}${path}`)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
    // HubSpot allows a burst and then says "slow down": it is given a moment, a few times.
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.fetchImpl(url, {
        headers: { authorization: `Bearer ${session.accessToken}` },
      })
      if (response.status === 429 && attempt < 4) {
        const wait = Number(response.headers.get("retry-after") ?? 1)
        await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(wait, 1), 10) * 1000))
        continue
      }
      const body = (await response.json().catch(() => null)) as Row | null
      if (!response.ok) {
        const message = text(body?.message, 240) ?? text(body?.category, 80)
        throw new CrmRefused(
          `HubSpot: ${message ?? `request failed (${response.status})`}`,
          response.status === 401
        )
      }
      return body ?? {}
    }
  }

  // Every record of one kind, with the properties asked for and what each is linked to.
  private async list(
    session: CrmSession,
    object: string,
    properties: string[],
    associations: string[] = [],
    maxPages = MAX_PAGES
  ): Promise<ObjectRow[]> {
    const rows: ObjectRow[] = []
    let after: string | null = null
    for (let page = 0; page < maxPages; page += 1) {
      const body = await this.get(session, `/crm/v3/objects/${object}`, {
        limit: String(PER_PAGE),
        properties: properties.join(","),
        ...(associations.length > 0 ? { associations: associations.join(",") } : {}),
        ...(after ? { after } : {}),
      })
      const results = Array.isArray(body.results) ? (body.results as Row[]) : []
      for (const result of results) {
        const linked: Record<string, string[]> = {}
        const found = (result.associations ?? {}) as Record<string, { results?: Row[] }>
        for (const [name, entry] of Object.entries(found)) {
          linked[name] = [
            ...new Set(
              (entry.results ?? []).map((link) => text(link.id, 40)).filter(Boolean) as string[]
            ),
          ]
        }
        rows.push({
          id: String(result.id ?? ""),
          properties: (result.properties ?? {}) as Record<string, string | null>,
          linked,
        })
      }
      after = text((body.paging as { next?: { after?: unknown } } | undefined)?.next?.after, 80)
      if (!after || results.length === 0) break
    }
    return rows
  }

  // The properties this company's contacts or deals have (its own extra ones too), kept for a
  // few hours: they change rarely.
  private readonly propertyCache = new Map<string, { at: number; properties: Property[] }>()

  private async properties(session: CrmSession, object: string): Promise<Property[]> {
    const key = session.key ? `${session.key}:${object}` : null
    const held = key ? this.propertyCache.get(key) : null
    if (held && Date.now() - held.at < PROPERTIES_KEPT_MS) return held.properties
    try {
      const body = await this.get(session, `/crm/v3/properties/${object}`)
      const properties = (Array.isArray(body.results) ? (body.results as Row[]) : []).map(
        (entry) => ({
          name: String(entry.name ?? ""),
          label: String(entry.label ?? ""),
          options: (Array.isArray(entry.options) ? (entry.options as Row[]) : []).map((option) => ({
            label: String(option.label ?? ""),
            value: String(option.value ?? ""),
          })),
        })
      )
      if (key && properties.length > 0) {
        this.propertyCache.set(key, { at: Date.now(), properties })
      }
      return properties
    } catch (error) {
      if (error instanceof CrmRefused && error.signedOut) throw error
      return []
    }
  }

  async account(session: CrmSession): Promise<string | null> {
    try {
      const body = await this.get(
        session,
        `/oauth/v1/access-tokens/${encodeURIComponent(session.accessToken)}`
      )
      return text(body.user, 200) ?? text(body.hub_domain, 200)
    } catch {
      return null
    }
  }

  async read(session: CrmSession): Promise<CrmRead> {
    const warnings: string[] = []
    const skipped: string[] = []
    // A part read whole, or named as skipped when HubSpot will not give it (the plan lacks it, or
    // the sign-in was not given that permission). A sign-in that is no longer good stops it all.
    const part = async <T>(name: string, work: () => Promise<T>, empty: T): Promise<T> => {
      try {
        return await work()
      } catch (error) {
        if (error instanceof CrmRefused && error.signedOut) throw error
        warnings.push(error instanceof Error ? error.message : `HubSpot: ${name} not read`)
        skipped.push(name)
        return empty
      }
    }

    const [contactProperties, dealProperties] = await Promise.all([
      this.properties(session, "contacts"),
      this.properties(session, "deals"),
    ])
    // A property found by what it is called, in its own name or its label.
    const find = (properties: Property[], pattern: RegExp) =>
      properties.find((entry) => pattern.test(entry.name) || pattern.test(entry.label))?.name ??
      null
    const labelsOf = (properties: Property[], name: string) =>
      new Map(
        (properties.find((entry) => entry.name === name)?.options ?? []).map((option) => [
          option.value,
          option.label,
        ])
      )
    const lifecycles = labelsOf(contactProperties, "lifecyclestage")
    const leadStatuses = labelsOf(contactProperties, "hs_lead_status")

    // The tracking fields a company may have added to its contacts, whatever it named them.
    const track = {
      utmSource: find(contactProperties, /^utm[\s_-]*source$/i),
      utmMedium: find(contactProperties, /^utm[\s_-]*medium$/i),
      utmCampaign: find(contactProperties, /^utm[\s_-]*campaign$/i),
      utmContent: find(contactProperties, /^utm[\s_-]*content$/i),
      utmTerm: find(contactProperties, /^utm[\s_-]*term$/i),
    }

    // The people of the sales team, by HubSpot's id of each.
    const owners = new Map<string, string>()
    await part(
      "Owners",
      async () => {
        let after: string | null = null
        for (let page = 0; page < 20; page += 1) {
          const body = await this.get(session, "/crm/v3/owners", {
            limit: String(PER_PAGE),
            ...(after ? { after } : {}),
          })
          for (const owner of Array.isArray(body.results) ? (body.results as Row[]) : []) {
            const name =
              text([owner.firstName, owner.lastName].filter(Boolean).join(" "), 120) ??
              text(owner.email, 120)
            if (owner.id && name) owners.set(String(owner.id), name)
          }
          after = text((body.paging as { next?: { after?: unknown } } | undefined)?.next?.after, 80)
          if (!after) break
        }
      },
      undefined
    )
    const ownerOf = (row: ObjectRow) => owners.get(row.properties.hubspot_owner_id ?? "") ?? null

    let latest: Date | null = null
    const seen = (value: string | null | undefined) => {
      const date = value ? new Date(value) : null
      if (date && !Number.isNaN(date.getTime()) && (!latest || date > latest)) latest = date
    }

    // ---- Companies ----
    const rawCompanies = await part(
      "Companies",
      () =>
        this.list(session, "companies", [
          "name",
          "domain",
          "phone",
          "industry",
          "city",
          "hubspot_owner_id",
          "hs_parent_company_id",
          "createdate",
          "hs_lastmodifieddate",
        ]),
      []
    )
    const companyName = new Map<string, string>()
    const accounts: CrmAccountRow[] = []
    for (const row of rawCompanies) {
      seen(row.properties.hs_lastmodifieddate)
      const name = text(row.properties.name, 200) ?? text(row.properties.domain, 200)
      if (!name) continue
      companyName.set(row.id, name)
      accounts.push({
        externalId: hubspotId("company", row.id) as string,
        name,
        email: null,
        phone: text(row.properties.phone, 32),
        website: text(row.properties.domain, 200),
        industry: text(row.properties.industry, 120),
        city: text(row.properties.city, 120),
        owner: ownerOf(row),
        parentExternalId: hubspotId("company", text(row.properties.hs_parent_company_id, 40)),
        createdAt: text(row.properties.createdate, 40),
      })
    }

    // ---- Contacts: each one is a potential customer, and a person at its company ----
    const rawContacts = await this.list(session, "contacts", [
      ...new Set(
        [
          "firstname",
          "lastname",
          "email",
          "phone",
          "mobilephone",
          "company",
          "jobtitle",
          "lifecyclestage",
          "hs_lead_status",
          "hubspot_owner_id",
          "associatedcompanyid",
          "createdate",
          "lastmodifieddate",
          "hs_analytics_source",
          "hs_analytics_source_data_1",
          "hs_analytics_source_data_2",
          "hs_analytics_first_url",
          "hs_analytics_first_referrer",
          "hs_google_click_id",
          "hs_facebook_click_id",
          ...Object.values(track).filter((name): name is string => Boolean(name)),
        ].filter(Boolean)
      ),
    ])
    const contactById = new Map<string, ObjectRow>()
    const people: CrmContactRow[] = []
    const leads: BusinessLeadRow[] = rawContacts.map((row) => {
      seen(row.properties.lastmodifieddate)
      contactById.set(row.id, row)
      const value = row.properties
      const name = text([value.firstname, value.lastname].filter(Boolean).join(" "), 160)
      const companyId = text(value.associatedcompanyid, 40)
      const company = text(value.company, 160) ?? (companyId ? companyName.get(companyId) : null)
      people.push({
        externalId: hubspotId("contact", row.id) as string,
        fullName: name,
        title: text(value.jobtitle, 120),
        email: text(value.email, 254),
        phone: text(value.mobilephone, 32) ?? text(value.phone, 32),
        customerExternalId: hubspotId("company", companyId),
      })

      // Where the contact stands: its lifecycle stage once marketing or sales qualified it, and
      // sales's own "lead status" before that (or when sales ruled it out).
      const stage = (value.lifecyclestage ?? "").toLowerCase()
      const status = value.hs_lead_status ?? ""
      const past = ["marketingqualifiedlead", "salesqualifiedlead", "opportunity", "customer"]
      const stageLabel = lifecycles.get(value.lifecyclestage ?? "") ?? text(value.lifecyclestage)
      const statusLabel = leadStatuses.get(status) ?? text(status)
      const ruledOut = /unqualified|bad[\s_]*timing/i.test(status) && stage !== "customer"
      const standing =
        ruledOut || (status && !past.includes(stage)) ? statusLabel : (stageLabel ?? statusLabel)

      // The source: the company's own utm fields first, then HubSpot's "original source".
      const field = (property: string | null) => (property ? text(value[property], 200) : null)
      const origin = SOURCES[value.hs_analytics_source ?? ""] ?? null
      const first = text(value.hs_analytics_source_data_1, 200)
      const second = text(value.hs_analytics_source_data_2, 200)
      const paid = value.hs_analytics_source === "PAID_SEARCH"
      const social =
        value.hs_analytics_source === "PAID_SOCIAL" || value.hs_analytics_source === "SOCIAL_MEDIA"
      const gclid = text(value.hs_google_click_id, 300)
      const fbclid = text(value.hs_facebook_click_id, 300)
      return leadRow({
        externalId: hubspotId("contact", row.id),
        fullName: name,
        company: company ?? null,
        email: text(value.email, 254),
        phone: text(value.mobilephone, 32) ?? text(value.phone, 32),
        status: standing ?? null,
        owner: ownerOf(row),
        utmSource:
          field(track.utmSource) ??
          (social ? (first?.toLowerCase() ?? null) : (origin?.source ?? null)),
        utmMedium: field(track.utmMedium) ?? origin?.medium ?? null,
        // HubSpot keeps the campaign in the first detail for paid search, the second for social.
        utmCampaign: field(track.utmCampaign) ?? (paid ? first : social ? second : null),
        utmContent: field(track.utmContent),
        utmTerm: field(track.utmTerm) ?? (paid ? second : null),
        clickId: gclid ?? fbclid,
        clickIdType: gclid ? "google" : fbclid ? "meta" : null,
        landingPage: text(value.hs_analytics_first_url, 300),
        referrer: text(value.hs_analytics_first_referrer, 200),
        createdAt: text(value.createdate, 40),
      })
    })

    // ---- Deals, with their pipeline's stage names ----
    const stageName = new Map<string, string>()
    const stageOrder: string[] = []
    const won: string[] = []
    const lost: string[] = []
    await part(
      "Pipelines",
      async () => {
        const body = await this.get(session, "/crm/v3/pipelines/deals")
        for (const pipeline of Array.isArray(body.results) ? (body.results as Row[]) : []) {
          const stages = (Array.isArray(pipeline.stages) ? (pipeline.stages as Row[]) : []).sort(
            (left, right) => Number(left.displayOrder ?? 0) - Number(right.displayOrder ?? 0)
          )
          for (const stage of stages) {
            const label = text(stage.label, 80)
            if (!stage.id || !label) continue
            stageName.set(String(stage.id), label)
            stageOrder.push(label)
            const meta = (stage.metadata ?? {}) as { isClosed?: unknown; probability?: unknown }
            const closed = String(meta.isClosed) === "true"
            const chance = Number(meta.probability)
            if (chance === 1) won.push(label)
            else if (closed && chance === 0) lost.push(label)
          }
        }
      },
      undefined
    )
    // Without the pipelines, the stage names the deal property itself lists.
    if (stageName.size === 0) {
      for (const [value, label] of labelsOf(dealProperties, "dealstage")) {
        stageName.set(value, label)
      }
    }

    const rawDeals = await this.list(
      session,
      "deals",
      [
        "dealname",
        "dealstage",
        "pipeline",
        "amount",
        "closedate",
        "createdate",
        "hs_lastmodifieddate",
        "hubspot_owner_id",
        "closed_lost_reason",
        "hs_is_closed",
      ],
      ["contacts", "companies"]
    )
    const deals: BusinessDealRow[] = rawDeals.map((row) => {
      seen(row.properties.hs_lastmodifieddate)
      const value = row.properties
      const contactId = row.linked.contacts?.[0] ?? null
      const contact = contactId ? contactById.get(contactId) : undefined
      const companyId =
        row.linked.companies?.[0] ?? text(contact?.properties.associatedcompanyid, 40)
      return dealRow({
        externalId: hubspotId("deal", row.id),
        title: text(value.dealname, 200),
        company: (companyId ? companyName.get(companyId) : null) ?? null,
        customerExternalId: hubspotId("company", companyId),
        email: text(contact?.properties.email, 254),
        phone: text(contact?.properties.mobilephone, 32) ?? text(contact?.properties.phone, 32),
        leadExternalId: hubspotId("contact", contactId),
        stage: stageName.get(value.dealstage ?? "") ?? text(value.dealstage, 80),
        amount: text(value.amount, 40),
        owner: ownerOf(row),
        lostReason: text(value.closed_lost_reason, 200),
        openedAt: text(value.createdate, 40),
        closedAt: value.hs_is_closed === "true" ? text(value.closedate, 40) : null,
      })
    })

    // ---- Quotations (not in every plan) ----
    const rawQuotes = await part(
      "Quotes",
      () =>
        this.list(
          session,
          "quotes",
          [
            "hs_title",
            "hs_quote_number",
            "hs_quote_amount",
            "hs_status",
            "hs_expiration_date",
            "hs_createdate",
            "hs_lastmodifieddate",
          ],
          ["deals", "companies"]
        ),
      []
    )
    const quotes: CrmQuoteRow[] = rawQuotes.map((row) => {
      const companyId = row.linked.companies?.[0] ?? null
      return {
        externalId: hubspotId("quote", row.id) as string,
        number: text(row.properties.hs_quote_number, 60),
        subject: text(row.properties.hs_title, 200),
        customer: (companyId ? companyName.get(companyId) : null) ?? null,
        customerExternalId: hubspotId("company", companyId),
        dealExternalId: hubspotId("deal", row.linked.deals?.[0] ?? null),
        amount: text(row.properties.hs_quote_amount, 40),
        status: text(row.properties.hs_status, 80),
        issuedAt: text(row.properties.hs_createdate, 40),
        validUntil: text(row.properties.hs_expiration_date, 40),
      }
    })

    // ---- Who was in touch: notes, calls, meetings and tasks ----
    const activities: CrmActivityRow[] = []
    const touch = async (
      name: string,
      object: string,
      kind: CrmActivityRow["kind"],
      properties: string[],
      read: (value: Record<string, string | null>) => {
        subject: string | null
        body: string | null
      }
    ) => {
      const rows = await part(
        name,
        () =>
          this.list(
            session,
            object,
            [...properties, "hs_timestamp", "hubspot_owner_id", "hs_createdate"],
            ["contacts", "companies", "deals"],
            ACTIVITY_PAGES
          ),
        []
      )
      for (const row of rows) {
        const refs = [
          ...(row.linked.contacts ?? []).map((id) => hubspotId("contact", id)),
          ...(row.linked.companies ?? []).map((id) => hubspotId("company", id)),
          ...(row.linked.deals ?? []).map((id) => hubspotId("deal", id)),
        ].filter((ref): ref is string => Boolean(ref))
        if (refs.length === 0) continue
        activities.push({
          externalId: `hubspot:${kind}:${row.id}`,
          kind,
          ...read(row.properties),
          owner: ownerOf(row),
          at: text(row.properties.hs_timestamp, 40) ?? text(row.properties.hs_createdate, 40),
          refs,
        })
      }
    }
    await touch("Notes", "notes", "note", ["hs_note_body"], (value) => {
      const body = plain(value.hs_note_body, 4000)
      return { subject: body ? body.split("\n")[0].slice(0, 300) : null, body }
    })
    await touch("Calls", "calls", "call", ["hs_call_title", "hs_call_body"], (value) => ({
      subject: text(value.hs_call_title, 300),
      body: plain(value.hs_call_body, 4000),
    }))
    await touch(
      "Meetings",
      "meetings",
      "meeting",
      ["hs_meeting_title", "hs_meeting_body"],
      (value) => ({
        subject: text(value.hs_meeting_title, 300),
        body: plain(value.hs_meeting_body, 4000),
      })
    )
    await touch("Tasks", "tasks", "task", ["hs_task_subject", "hs_task_body"], (value) => ({
      subject: text(value.hs_task_subject, 300),
      body: plain(value.hs_task_body, 4000),
    }))

    const uniq = (values: Array<string | null | undefined>) => [
      ...new Set(values.filter((value): value is string => Boolean(value))),
    ]
    return {
      leads,
      deals,
      invoices: [],
      accounts,
      contacts: people,
      quotes,
      activities,
      labels: {
        lead: uniq([
          ...lifecycles.values(),
          ...leadStatuses.values(),
          ...leads.map((lead) => lead.status),
        ]),
        deal: uniq([...stageOrder, ...deals.map((deal) => deal.stage)]),
      },
      closed: { won: uniq(won), lost: uniq(lost) },
      latest,
      skipped: [...new Set(skipped)],
      warning: warnings.length > 0 ? warnings[0].slice(0, 300) : null,
    }
  }
}
