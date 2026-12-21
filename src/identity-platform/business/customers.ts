import { randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

import type { CrmAccountRow, CrmActivityRow, CrmContactRow, CrmQuoteRow } from "./crm/connector"
import { amountOf, dateOf } from "./sources"

// Madar Business: customers. A customer is the company (or person) behind a deal. With a CRM
// connected it is that CRM's account; in Madar's own CRM and with imported files Madar makes it
// from the deal's company. Either way the customer's page gathers everything about it: its
// people, deals, quotations, invoices, subscriptions and who was in touch with it, in one history.
//
// A company is a customer proper from the day a deal of its is won, an invoice goes out to it or
// a subscription starts (customer_since). Until then it is a company the team is selling to.
//
// Customers can be grouped: a customer may name a parent (a company with several branches, each
// with its own subscription), and the parent's page adds its children's numbers up.

const notFound = () => new IdentityError("BUSINESS_NOT_FOUND", 404, "business", "Not found.")
const invalid = (message: string) =>
  new IdentityError("BUSINESS_CUSTOMER_NOT_VALID", 400, "validation", message)

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined", "expired"] as const
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]
export const ACTIVITY_KINDS = ["call", "meeting", "task", "note"] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// A CRM's own word for where a quotation stands.
export function quoteStatusOf(label: string | null | undefined): QuoteStatus {
  const text = (label ?? "").trim().toLowerCase()
  if (!text) return "sent"
  if (/draft|مسودة/.test(text)) return "draft"
  if (/accept|approved|confirmed|won|closed won|مقبول|معتمد|موافق/.test(text)) return "accepted"
  if (/declin|reject|denied|lost|closed lost|cancel|مرفوض|ملغ/.test(text)) return "declined"
  if (/expir|منته/.test(text)) return "expired"
  return "sent"
}

export const nameKey = (name: string | null | undefined) =>
  (name ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200)

const iso = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString() : null
const number = (value: unknown) => Number(value ?? 0)
const list = (value: unknown): string[] => {
  let parsed: unknown = value
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value)
    } catch {
      parsed = []
    }
  }
  return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : []
}

// A subscription's amount as one month of it.
const monthly = (amount: number, interval: string) =>
  amount / (interval === "year" ? 12 : interval === "half" ? 6 : interval === "quarter" ? 3 : 1)

type CustomerRecord = {
  id: string
  origin: string
  external_id: string | null
  name: string
  name_key: string
  email: string | null
  phone: string | null
  website: string | null
  industry: string | null
  city: string | null
  owner_name: string | null
  parent_id: string | null
  parent_external_id: string | null
  parent_fixed?: boolean | null
  notes: string | null
  customer_since: Date | string | null
  created_at: Date | string
}

function customerView(row: CustomerRecord) {
  return {
    id: row.id,
    origin: row.origin,
    externalId: row.external_id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    website: row.website,
    industry: row.industry,
    city: row.city,
    owner: row.owner_name,
    parentId: row.parent_id,
    notes: row.notes,
    // Null while the company has bought nothing yet.
    customerSince: iso(row.customer_since),
    createdAt: iso(row.created_at) as string,
  }
}

interface Totals {
  deals: number
  open: number
  openAmount: number
  won: number
  wonAmount: number
  lost: number
  invoiced: number
  paid: number
  mrr: number
  subscriptions: number
}
const noTotals = (): Totals => ({
  deals: 0,
  open: 0,
  openAmount: 0,
  won: 0,
  wonAmount: 0,
  lost: 0,
  invoiced: 0,
  paid: 0,
  mrr: 0,
  subscriptions: 0,
})
const addTotals = (into: Totals, from: Totals) => {
  for (const key of Object.keys(into) as Array<keyof Totals>) into[key] += from[key]
  return into
}

export interface CustomerInput {
  name: string
  email?: string | null
  phone?: string | null
  website?: string | null
  industry?: string | null
  city?: string | null
  owner?: string | null
  notes?: string | null
  parentId?: string | null
}

export class BusinessCustomersService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  // ---- What a connected CRM holds ----

  async saveFromCrm(
    organizationId: string,
    provider: string,
    read: {
      accounts: CrmAccountRow[]
      contacts: CrmContactRow[]
      quotes: CrmQuoteRow[]
      activities: CrmActivityRow[]
    }
  ) {
    const result = { customers: 0, contacts: 0, quotes: 0, activities: 0 }
    if (read.accounts.length > 0) {
      const found = await this.db.query<{
        id: string
        external_id: string | null
        name_key: string
      }>(`select id, external_id, name_key from biz_customers where organization_id = $1`, [
        organizationId,
      ])
      const byExternal = new Map<string, string>()
      const free = new Map<string, string>()
      for (const row of found.rows) {
        if (row.external_id) byExternal.set(row.external_id, row.id)
        else free.set(row.name_key, row.id)
      }
      for (const account of read.accounts) {
        const key = nameKey(account.name)
        if (!key) continue
        // The CRM's account, or the company Madar itself made from a deal under the same name.
        const known = byExternal.get(account.externalId) ?? free.get(key)
        const values = [
          account.externalId,
          account.name.slice(0, 200),
          key,
          account.email,
          account.phone,
          account.website,
          account.industry,
          account.city,
          account.owner,
          account.parentExternalId,
        ]
        if (known) {
          await this.db.query(
            `update biz_customers set origin = $3, external_id = $4, name = $5, name_key = $6,
               email = coalesce($7, email), phone = coalesce($8, phone),
               website = coalesce($9, website), industry = coalesce($10, industry),
               city = coalesce($11, city), owner_name = coalesce($12, owner_name),
               parent_external_id = $13, updated_at = now()
             where organization_id = $1 and id = $2`,
            [organizationId, known, provider, ...values]
          )
        } else {
          const id = randomUUID()
          await this.db.query(
            `insert into biz_customers (id, organization_id, origin, external_id, name, name_key,
               email, phone, website, industry, city, owner_name, parent_external_id, created_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [id, organizationId, provider, ...values, dateOf(account.createdAt) ?? this.now()]
          )
          byExternal.set(account.externalId, id)
        }
        free.delete(key)
        result.customers += 1
      }
    }

    if (read.contacts.length > 0) {
      const found = await this.db.query<{ id: string; external_id: string }>(
        `select id, external_id from biz_customer_contacts
         where organization_id = $1 and external_id is not null`,
        [organizationId]
      )
      const known = new Map(found.rows.map((row) => [row.external_id, row.id]))
      for (const contact of read.contacts) {
        const values = [
          contact.customerExternalId,
          contact.fullName,
          contact.title,
          contact.email,
          contact.phone,
        ]
        const id = known.get(contact.externalId)
        if (id) {
          await this.db.query(
            `update biz_customer_contacts set customer_external_id = $3, full_name = $4,
               title = $5, email = $6, phone = $7, updated_at = now()
             where organization_id = $1 and id = $2`,
            [organizationId, id, ...values]
          )
        } else {
          await this.db.query(
            `insert into biz_customer_contacts (id, organization_id, origin, external_id,
               customer_external_id, full_name, title, email, phone)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [randomUUID(), organizationId, provider, contact.externalId, ...values]
          )
        }
        result.contacts += 1
      }
    }

    if (read.quotes.length > 0) {
      const found = await this.db.query<{ id: string; external_id: string }>(
        `select id, external_id from biz_quotes
         where organization_id = $1 and external_id is not null`,
        [organizationId]
      )
      const known = new Map(found.rows.map((row) => [row.external_id, row.id]))
      for (const quote of read.quotes) {
        const values = [
          quote.customerExternalId,
          quote.dealExternalId,
          quote.number,
          quote.subject,
          quote.customer,
          amountOf(quote.amount),
          quoteStatusOf(quote.status),
          quote.status,
          dateOf(quote.validUntil),
        ]
        const id = known.get(quote.externalId)
        if (id) {
          await this.db.query(
            `update biz_quotes set customer_external_id = $3, deal_external_id = $4,
               quote_number = $5, subject = $6, customer_name = $7, amount = $8, status = $9,
               status_label = $10, valid_until = $11, updated_at = now()
             where organization_id = $1 and id = $2`,
            [organizationId, id, ...values]
          )
        } else {
          await this.db.query(
            `insert into biz_quotes (id, organization_id, origin, external_id,
               customer_external_id, deal_external_id, quote_number, subject, customer_name,
               amount, status, status_label, valid_until, issued_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [
              randomUUID(),
              organizationId,
              provider,
              quote.externalId,
              ...values,
              dateOf(quote.issuedAt) ?? this.now(),
            ]
          )
        }
        result.quotes += 1
      }
    }

    if (read.activities.length > 0) {
      const found = await this.db.query<{ id: string; external_id: string }>(
        `select id, external_id from biz_activities
         where organization_id = $1 and external_id is not null`,
        [organizationId]
      )
      const known = new Map(found.rows.map((row) => [row.external_id, row.id]))
      for (const activity of read.activities) {
        const at = dateOf(activity.at) ?? this.now()
        const values = [
          activity.kind,
          activity.subject?.slice(0, 300) ?? null,
          activity.body?.slice(0, 4000) ?? null,
          activity.owner,
          at,
          JSON.stringify(activity.refs),
        ]
        const id = known.get(activity.externalId)
        if (id) {
          await this.db.query(
            `update biz_activities set kind = $3, subject = $4, body = $5, owner_name = $6,
               happened_at = $7, refs = $8::jsonb
             where organization_id = $1 and id = $2`,
            [organizationId, id, ...values]
          )
        } else {
          await this.db.query(
            `insert into biz_activities (id, organization_id, origin, external_id, kind, subject,
               body, owner_name, happened_at, refs)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
            [randomUUID(), organizationId, provider, activity.externalId, ...values]
          )
        }
        result.activities += 1
      }
    }
    return result
  }

  // ---- Tying everything to its customer ----

  // Gives every deal, invoice, subscription, quotation, contact and activity its customer, makes
  // the customers that deals name and nobody has written yet, and dates each one's first
  // purchase. Run after anything that brings records in; running it again changes nothing.
  async link(organizationId: string) {
    const org = [organizationId]
    const customers = await this.db.query<CustomerRecord>(
      `select * from biz_customers where organization_id = $1`,
      org
    )
    const byExternal = new Map<string, string>()
    const byName = new Map<string, string>()
    for (const row of customers.rows) {
      if (row.external_id) byExternal.set(row.external_id, row.id)
      if (!byName.has(row.name_key)) byName.set(row.name_key, row.id)
    }
    const since = new Map<string, number>()
    const bought = (customerId: string | null, at: Date | string | null | undefined) => {
      if (!customerId || !at) return
      const time = new Date(at).getTime()
      if (Number.isNaN(time)) return
      const earliest = since.get(customerId)
      if (earliest === undefined || time < earliest) since.set(customerId, time)
    }
    const make = async (name: string, owner: string | null = null) => {
      const key = nameKey(name)
      const known = byName.get(key)
      if (known) return known
      const id = randomUUID()
      await this.db.query(
        `insert into biz_customers (id, organization_id, origin, name, name_key, owner_name)
         values ($1, $2, 'auto', $3, $4, $5)`,
        [id, organizationId, name.trim().slice(0, 200), key, owner]
      )
      byName.set(key, id)
      return id
    }

    // The parents a CRM named, now that every account is in.
    for (const row of customers.rows) {
      const parent = row.parent_external_id ? byExternal.get(row.parent_external_id) : null
      // A parent chosen in Madar by hand stands, whatever the CRM says.
      if (row.parent_fixed) continue
      if (row.parent_external_id && parent && parent !== row.id && row.parent_id !== parent) {
        await this.db.query(
          `update biz_customers set parent_id = $3 where organization_id = $1 and id = $2`,
          [organizationId, row.id, parent]
        )
      }
    }

    const leads = await this.db.query<{
      id: string
      external_id: string | null
      full_name: string | null
      company: string | null
      customer_id: string | null
    }>(
      `select id, external_id, full_name, company, customer_id from biz_leads
       where organization_id = $1`,
      org
    )
    const leadById = new Map(leads.rows.map((row) => [row.id, row]))
    const leadByExternal = new Map<string, string>()
    for (const row of leads.rows) if (row.external_id) leadByExternal.set(row.external_id, row.id)
    const giveLead = async (leadId: string | null, customerId: string) => {
      const lead = leadId ? leadById.get(leadId) : null
      if (!lead || lead.customer_id) return
      lead.customer_id = customerId
      await this.db.query(
        `update biz_leads set customer_id = $3 where organization_id = $1 and id = $2`,
        [organizationId, lead.id, customerId]
      )
    }

    // Deals: the CRM's own account, else the company the deal names, else (once won) the person.
    const deals = await this.db.query<{
      id: string
      external_id: string | null
      lead_id: string | null
      company: string | null
      stage: string
      owner_name: string | null
      closed_at: Date | string | null
      customer_id: string | null
      customer_external_id: string | null
    }>(
      `select id, external_id, lead_id, company, stage, owner_name, closed_at, customer_id,
         customer_external_id
       from biz_deals where organization_id = $1`,
      org
    )
    const dealById = new Map<string, { customer_id: string | null; lead_id: string | null }>()
    const dealByExternal = new Map<string, string>()
    for (const deal of deals.rows) {
      let customerId = deal.customer_id
      if (!customerId) {
        const lead = deal.lead_id ? leadById.get(deal.lead_id) : null
        const company = deal.company ?? lead?.company ?? null
        const person = deal.stage === "won" ? (lead?.full_name ?? null) : null
        customerId =
          (deal.customer_external_id ? byExternal.get(deal.customer_external_id) : null) ??
          lead?.customer_id ??
          (company && nameKey(company) ? await make(company, deal.owner_name) : null) ??
          (person && nameKey(person) ? await make(person, deal.owner_name) : null) ??
          null
        if (customerId) {
          await this.db.query(
            `update biz_deals set customer_id = $3 where organization_id = $1 and id = $2`,
            [organizationId, deal.id, customerId]
          )
        }
      }
      if (customerId) await giveLead(deal.lead_id, customerId)
      if (deal.stage === "won") bought(customerId, deal.closed_at)
      dealById.set(deal.id, { customer_id: customerId, lead_id: deal.lead_id })
      if (deal.external_id) dealByExternal.set(deal.external_id, deal.id)
    }

    const invoices = await this.db.query<{
      id: string
      deal_id: string | null
      lead_id: string | null
      customer_name: string | null
      customer_id: string | null
      status: string
      issued_at: Date | string
    }>(
      `select id, deal_id, lead_id, customer_name, customer_id, status, issued_at
       from biz_invoices where organization_id = $1`,
      org
    )
    for (const invoice of invoices.rows) {
      let customerId = invoice.customer_id
      if (!customerId) {
        customerId =
          (invoice.deal_id ? dealById.get(invoice.deal_id)?.customer_id : null) ??
          (invoice.lead_id ? leadById.get(invoice.lead_id)?.customer_id : null) ??
          (invoice.customer_name && nameKey(invoice.customer_name)
            ? await make(invoice.customer_name)
            : null) ??
          null
        if (customerId) {
          await this.db.query(
            `update biz_invoices set customer_id = $3 where organization_id = $1 and id = $2`,
            [organizationId, invoice.id, customerId]
          )
        }
      }
      if (invoice.status !== "void" && invoice.status !== "draft") {
        bought(customerId, invoice.issued_at)
      }
    }

    const subscriptions = await this.db.query<{
      id: string
      lead_id: string | null
      customer_name: string
      customer_id: string | null
      started_at: Date | string
    }>(
      `select id, lead_id, customer_name, customer_id, started_at from biz_subscriptions
       where organization_id = $1`,
      org
    )
    for (const subscription of subscriptions.rows) {
      let customerId = subscription.customer_id
      if (!customerId) {
        customerId =
          (subscription.lead_id ? leadById.get(subscription.lead_id)?.customer_id : null) ??
          (nameKey(subscription.customer_name) ? await make(subscription.customer_name) : null) ??
          null
        if (customerId) {
          await this.db.query(
            `update biz_subscriptions set customer_id = $3 where organization_id = $1 and id = $2`,
            [organizationId, subscription.id, customerId]
          )
        }
      }
      bought(customerId, subscription.started_at)
    }

    const quotes = await this.db.query<{
      id: string
      customer_id: string | null
      deal_id: string | null
      customer_external_id: string | null
      deal_external_id: string | null
      customer_name: string | null
    }>(
      `select id, customer_id, deal_id, customer_external_id, deal_external_id, customer_name
       from biz_quotes where organization_id = $1 and (customer_id is null or deal_id is null)`,
      org
    )
    for (const quote of quotes.rows) {
      const dealId =
        quote.deal_id ??
        (quote.deal_external_id ? (dealByExternal.get(quote.deal_external_id) ?? null) : null)
      const customerId =
        quote.customer_id ??
        (quote.customer_external_id ? byExternal.get(quote.customer_external_id) : null) ??
        (dealId ? dealById.get(dealId)?.customer_id : null) ??
        (quote.customer_name && nameKey(quote.customer_name)
          ? (byName.get(nameKey(quote.customer_name)) ?? null)
          : null) ??
        null
      if (customerId !== quote.customer_id || dealId !== quote.deal_id) {
        await this.db.query(
          `update biz_quotes set customer_id = $3, deal_id = $4
           where organization_id = $1 and id = $2`,
          [organizationId, quote.id, customerId, dealId]
        )
      }
    }

    const contacts = await this.db.query<{
      id: string
      external_id: string | null
      customer_id: string | null
      customer_external_id: string | null
    }>(
      `select id, external_id, customer_id, customer_external_id from biz_customer_contacts
       where organization_id = $1`,
      org
    )
    const contactCustomer = new Map<string, string>()
    for (const contact of contacts.rows) {
      const customerId =
        (contact.customer_external_id ? byExternal.get(contact.customer_external_id) : null) ??
        contact.customer_id
      if (customerId && customerId !== contact.customer_id) {
        await this.db.query(
          `update biz_customer_contacts set customer_id = $3
           where organization_id = $1 and id = $2`,
          [organizationId, contact.id, customerId]
        )
      }
      if (customerId && contact.external_id) contactCustomer.set(contact.external_id, customerId)
    }

    // An activity is about whatever its ids name: an account, a deal, a lead or a contact.
    const activities = await this.db.query<{ id: string; refs: unknown }>(
      `select id, refs from biz_activities
       where organization_id = $1 and customer_id is null and external_id is not null`,
      org
    )
    for (const activity of activities.rows) {
      let customerId: string | null = null
      let dealId: string | null = null
      let leadId: string | null = null
      for (const ref of list(activity.refs)) {
        const deal = dealByExternal.get(ref)
        const lead = leadByExternal.get(ref)
        if (deal) dealId = deal
        if (lead) leadId = lead
        customerId =
          customerId ??
          byExternal.get(ref) ??
          (deal ? dealById.get(deal)?.customer_id : null) ??
          (lead ? leadById.get(lead)?.customer_id : null) ??
          contactCustomer.get(ref) ??
          null
      }
      if (customerId || dealId || leadId) {
        await this.db.query(
          `update biz_activities set customer_id = $3, deal_id = $4, lead_id = $5
           where organization_id = $1 and id = $2`,
          [organizationId, activity.id, customerId, dealId, leadId]
        )
      }
    }

    // What was written on a lead in Madar follows the lead to its customer.
    const loose = await this.db.query<{ id: string; lead_id: string }>(
      `select id, lead_id from biz_activities
       where organization_id = $1 and origin in ('manual', 'campaign') and lead_id is not null
         and customer_id is null`,
      org
    )
    for (const activity of loose.rows) {
      const customerId = leadById.get(activity.lead_id)?.customer_id
      if (!customerId) continue
      await this.db.query(
        `update biz_activities set customer_id = $3 where organization_id = $1 and id = $2`,
        [organizationId, activity.id, customerId]
      )
    }

    // The day each one first bought.
    const fresh = await this.db.query<{ id: string; customer_since: Date | string | null }>(
      `select id, customer_since from biz_customers where organization_id = $1`,
      org
    )
    for (const row of fresh.rows) {
      const first = since.get(row.id)
      const held = row.customer_since ? new Date(row.customer_since).getTime() : undefined
      if (first === held) continue
      await this.db.query(
        `update biz_customers set customer_since = $3 where organization_id = $1 and id = $2`,
        [organizationId, row.id, first === undefined ? null : new Date(first)]
      )
    }
    await this.prune(organizationId)
  }

  // A company Madar made from a deal that is gone (a sample cleared, a deal renamed) goes too.
  private async prune(organizationId: string) {
    const made = await this.db.query<{ id: string }>(
      `select id from biz_customers where organization_id = $1 and origin = 'auto'`,
      [organizationId]
    )
    if (made.rows.length === 0) return
    const used = new Set<string>()
    for (const [table, column] of [
      ["biz_deals", "customer_id"],
      ["biz_invoices", "customer_id"],
      ["biz_subscriptions", "customer_id"],
      ["biz_quotes", "customer_id"],
      ["biz_customer_contacts", "customer_id"],
      ["biz_activities", "customer_id"],
      ["biz_customers", "parent_id"],
    ] as const) {
      const found = await this.db.query<{ id: string | null }>(
        `select distinct ${column} as id from ${table}
         where organization_id = $1 and ${column} is not null`,
        [organizationId]
      )
      for (const row of found.rows) if (row.id) used.add(row.id)
    }
    for (const row of made.rows) {
      if (used.has(row.id)) continue
      await this.db.query(`update biz_leads set customer_id = null where customer_id = $1`, [
        row.id,
      ])
      await this.db.query(`delete from biz_customers where organization_id = $1 and id = $2`, [
        organizationId,
        row.id,
      ])
    }
  }

  // Records that came in before customers existed are tied up the first time anyone looks.
  private async linkIfBehind(organizationId: string) {
    const behind = await this.db.query<{ total: string | number }>(
      `select count(*) as total from biz_deals
       where organization_id = $1 and customer_id is null and company is not null`,
      [organizationId]
    )
    if (number(behind.rows[0]?.total) > 0) await this.link(organizationId)
  }

  // ---- Numbers ----

  private async totals(organizationId: string): Promise<Map<string, Totals>> {
    const totals = new Map<string, Totals>()
    const of = (id: string) => {
      let entry = totals.get(id)
      if (!entry) {
        entry = noTotals()
        totals.set(id, entry)
      }
      return entry
    }
    const deals = await this.db.query<{
      customer_id: string
      stage: string
      n: string | number
      amount: string | number | null
    }>(
      `select customer_id, stage, count(*) as n, sum(amount) as amount from biz_deals
       where organization_id = $1 and customer_id is not null group by customer_id, stage`,
      [organizationId]
    )
    for (const row of deals.rows) {
      const entry = of(row.customer_id)
      entry.deals += number(row.n)
      if (row.stage === "won") {
        entry.won += number(row.n)
        entry.wonAmount += number(row.amount)
      } else if (row.stage === "lost") entry.lost += number(row.n)
      else {
        entry.open += number(row.n)
        entry.openAmount += number(row.amount)
      }
    }
    const invoices = await this.db.query<{
      customer_id: string
      status: string
      amount: string | number | null
    }>(
      `select customer_id, status, sum(amount) as amount from biz_invoices
       where organization_id = $1 and customer_id is not null group by customer_id, status`,
      [organizationId]
    )
    for (const row of invoices.rows) {
      if (row.status === "void" || row.status === "draft") continue
      const entry = of(row.customer_id)
      entry.invoiced += number(row.amount)
      if (row.status === "paid") entry.paid += number(row.amount)
    }
    const subscriptions = await this.db.query<{
      customer_id: string
      amount: string | number
      billing_interval: string
    }>(
      `select customer_id, amount, billing_interval from biz_subscriptions
       where organization_id = $1 and customer_id is not null
         and status in ('active', 'trial', 'past_due')`,
      [organizationId]
    )
    for (const row of subscriptions.rows) {
      const entry = of(row.customer_id)
      entry.subscriptions += 1
      entry.mrr += monthly(number(row.amount), row.billing_interval)
    }
    return totals
  }

  // ---- Reading ----

  async list(
    organizationId: string,
    query: { page: number; pageSize: number; search?: string; scope?: "customers" | "all" }
  ) {
    await this.linkIfBehind(organizationId)
    const found = await this.db.query<CustomerRecord>(
      `select * from biz_customers where organization_id = $1`,
      [organizationId]
    )
    const totals = await this.totals(organizationId)
    const children = new Map<string, number>()
    const names = new Map<string, string>()
    for (const row of found.rows) {
      names.set(row.id, row.name)
      if (row.parent_id) children.set(row.parent_id, (children.get(row.parent_id) ?? 0) + 1)
    }
    const search = nameKey(query.search)
    const scope = query.scope ?? "customers"
    const counts = { customers: 0, all: found.rows.length }
    const rows = found.rows
      .map((row) => ({
        ...customerView(row),
        parentName: row.parent_id ? (names.get(row.parent_id) ?? null) : null,
        children: children.get(row.id) ?? 0,
        totals: totals.get(row.id) ?? noTotals(),
      }))
      .filter((row) => {
        if (row.customerSince) counts.customers += 1
        if (scope === "customers" && !row.customerSince) return false
        if (!search) return true
        return [row.name, row.email, row.phone, row.owner, row.city].some((value) =>
          (value ?? "").toLowerCase().includes(search)
        )
      })
      .sort(
        (left, right) =>
          right.totals.wonAmount + right.totals.paid - (left.totals.wonAmount + left.totals.paid) ||
          left.name.localeCompare(right.name)
      )
    const start = (query.page - 1) * query.pageSize
    return {
      items: rows.slice(start, start + query.pageSize),
      counts,
      pagination: { page: query.page, pageSize: query.pageSize, total: rows.length },
    }
  }

  private async record(organizationId: string, id: string): Promise<CustomerRecord> {
    const found = await this.db.query<CustomerRecord>(
      `select * from biz_customers where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  // A customer's whole page: who it is, its group, and everything that happened with it.
  async detail(organizationId: string, id: string) {
    await this.linkIfBehind(organizationId)
    const row = await this.record(organizationId, id)
    const parent = row.parent_id
      ? await this.record(organizationId, row.parent_id).catch(() => null)
      : null
    const kids = await this.db.query<CustomerRecord>(
      `select * from biz_customers where organization_id = $1 and parent_id = $2 order by name`,
      [organizationId, id]
    )
    const totals = await this.totals(organizationId)
    const own = totals.get(id) ?? noTotals()
    // The group's numbers: this customer's and its children's together.
    const group = addTotals(noTotals(), own)
    for (const kid of kids.rows) addTotals(group, totals.get(kid.id) ?? noTotals())

    const scope = [organizationId, id]
    const contacts = await this.db.query<Record<string, unknown>>(
      `select id, full_name, title, email, phone from biz_customer_contacts
       where organization_id = $1 and customer_id = $2 order by full_name`,
      scope
    )
    const leads = await this.db.query<Record<string, unknown>>(
      `select id, full_name, email, phone, status, platform, utm_campaign, owner_name, lead_at,
         first_contact_at
       from biz_leads where organization_id = $1 and customer_id = $2 order by lead_at`,
      scope
    )
    const deals = await this.db.query<Record<string, unknown>>(
      `select id, title, stage, step, stage_label, amount, owner_name, lost_reason, opened_at,
         closed_at, origin
       from biz_deals where organization_id = $1 and customer_id = $2 order by opened_at desc`,
      scope
    )
    const quotes = await this.db.query<Record<string, unknown>>(
      `select id, quote_number, subject, amount, status, status_label, issued_at, valid_until,
         origin
       from biz_quotes where organization_id = $1 and customer_id = $2 order by issued_at desc`,
      scope
    )
    const invoices = await this.db.query<Record<string, unknown>>(
      `select id, invoice_number, amount, status, issued_at, paid_at, origin
       from biz_invoices where organization_id = $1 and customer_id = $2 order by issued_at desc`,
      scope
    )
    const subscriptions = await this.db.query<Record<string, unknown>>(
      `select id, plan_name, amount, billing_interval, status, started_at, renews_at,
         cancelled_at, cancel_reason
       from biz_subscriptions where organization_id = $1 and customer_id = $2
       order by started_at desc`,
      scope
    )
    const activities = await this.db.query<Record<string, unknown>>(
      `select id, origin, kind, subject, body, owner_name, happened_at
       from biz_activities where organization_id = $1 and customer_id = $2
       order by happened_at desc`,
      scope
    )

    const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
    const when = (value: unknown) => iso(value as Date | string | null)
    const first = leads.rows[0]

    // One history, newest first: how they came, every deal, quotation, invoice and subscription,
    // and every time someone was in touch.
    type Event = {
      id: string
      at: string
      kind: string
      title: string | null
      detail: string | null
      by: string | null
      amount: number | null
      // Written in Madar by hand (can be removed here).
      own: boolean
    }
    const events: Event[] = []
    const push = (event: Omit<Event, "own"> & { own?: boolean }) => {
      if (event.at) events.push({ own: false, ...event })
    }
    for (const lead of leads.rows) {
      push({
        id: `lead-${lead.id}`,
        at: when(lead.lead_at) as string,
        kind: "lead",
        title: text(lead.full_name),
        detail: text(lead.utm_campaign),
        by: text(lead.owner_name),
        amount: null,
      })
      if (lead.first_contact_at) {
        push({
          id: `contact-${lead.id}`,
          at: when(lead.first_contact_at) as string,
          kind: "first_contact",
          title: text(lead.full_name),
          detail: null,
          by: text(lead.owner_name),
          amount: null,
        })
      }
    }
    for (const deal of deals.rows) {
      push({
        id: `deal-open-${deal.id}`,
        at: when(deal.opened_at) as string,
        kind: "deal_opened",
        title: text(deal.title),
        detail: null,
        by: text(deal.owner_name),
        amount: number(deal.amount),
      })
      if (deal.closed_at && deal.stage !== "open") {
        push({
          id: `deal-close-${deal.id}`,
          at: when(deal.closed_at) as string,
          kind: deal.stage === "won" ? "deal_won" : "deal_lost",
          title: text(deal.title),
          detail: deal.stage === "lost" ? text(deal.lost_reason) : null,
          by: text(deal.owner_name),
          amount: number(deal.amount),
        })
      }
    }
    for (const quote of quotes.rows) {
      push({
        id: `quote-${quote.id}`,
        at: when(quote.issued_at) as string,
        kind: "quote",
        title: text(quote.subject) ?? text(quote.quote_number),
        detail: text(quote.status),
        by: null,
        amount: number(quote.amount),
      })
    }
    for (const invoice of invoices.rows) {
      push({
        id: `invoice-${invoice.id}`,
        at: when(invoice.issued_at) as string,
        kind: "invoice",
        title: text(invoice.invoice_number),
        detail: text(invoice.status),
        by: null,
        amount: number(invoice.amount),
      })
      if (invoice.paid_at) {
        push({
          id: `paid-${invoice.id}`,
          at: when(invoice.paid_at) as string,
          kind: "invoice_paid",
          title: text(invoice.invoice_number),
          detail: null,
          by: null,
          amount: number(invoice.amount),
        })
      }
    }
    for (const subscription of subscriptions.rows) {
      push({
        id: `sub-${subscription.id}`,
        at: when(subscription.started_at) as string,
        kind: "subscription_started",
        title: text(subscription.plan_name),
        detail: text(subscription.billing_interval),
        by: null,
        amount: number(subscription.amount),
      })
      if (subscription.cancelled_at) {
        push({
          id: `sub-end-${subscription.id}`,
          at: when(subscription.cancelled_at) as string,
          kind: "subscription_cancelled",
          title: text(subscription.plan_name),
          detail: text(subscription.cancel_reason),
          by: null,
          amount: null,
        })
      }
    }
    for (const activity of activities.rows) {
      push({
        id: String(activity.id),
        at: when(activity.happened_at) as string,
        kind: String(activity.kind),
        title: text(activity.subject),
        detail: text(activity.body),
        by: text(activity.owner_name),
        amount: null,
        own: activity.origin === "manual",
      })
    }
    events.sort((left, right) => right.at.localeCompare(left.at))

    // Who has been in touch, most often first.
    const people = new Map<string, number>()
    for (const event of events) {
      if (event.by) people.set(event.by, (people.get(event.by) ?? 0) + 1)
    }

    return {
      ...customerView(row),
      parent: parent ? { id: parent.id, name: parent.name } : null,
      children: kids.rows.map((kid) => ({
        id: kid.id,
        name: kid.name,
        customerSince: iso(kid.customer_since),
        totals: totals.get(kid.id) ?? noTotals(),
      })),
      totals: own,
      groupTotals: group,
      // The ad that first brought them.
      source: first ? { platform: text(first.platform), campaign: text(first.utm_campaign) } : null,
      people: [...people.entries()]
        .sort((left, right) => right[1] - left[1])
        .map(([name, touches]) => ({ name, touches })),
      contacts: [
        ...contacts.rows.map((contact) => ({
          id: String(contact.id),
          name: text(contact.full_name),
          title: text(contact.title),
          email: text(contact.email),
          phone: text(contact.phone),
          leadId: null as string | null,
        })),
        ...leads.rows.map((lead) => ({
          id: `lead-${lead.id}`,
          name: text(lead.full_name),
          title: null,
          email: text(lead.email),
          phone: text(lead.phone),
          leadId: String(lead.id),
        })),
      ],
      deals: deals.rows.map((deal) => ({
        id: String(deal.id),
        title: text(deal.title),
        stage: String(deal.stage),
        step: deal.stage === "open" ? (text(deal.step) ?? "qualification") : null,
        stageLabel: text(deal.stage_label),
        amount: number(deal.amount),
        owner: text(deal.owner_name),
        lostReason: text(deal.lost_reason),
        openedAt: when(deal.opened_at),
        closedAt: when(deal.closed_at),
      })),
      quotes: quotes.rows.map((quote) => ({
        id: String(quote.id),
        number: text(quote.quote_number),
        subject: text(quote.subject),
        amount: number(quote.amount),
        status: String(quote.status),
        statusLabel: text(quote.status_label),
        issuedAt: when(quote.issued_at),
        validUntil: when(quote.valid_until),
      })),
      invoices: invoices.rows.map((invoice) => ({
        id: String(invoice.id),
        number: text(invoice.invoice_number),
        amount: number(invoice.amount),
        status: String(invoice.status),
        issuedAt: when(invoice.issued_at),
        paidAt: when(invoice.paid_at),
      })),
      subscriptions: subscriptions.rows.map((subscription) => ({
        id: String(subscription.id),
        plan: text(subscription.plan_name),
        amount: number(subscription.amount),
        interval: String(subscription.billing_interval),
        status: String(subscription.status),
        startedAt: when(subscription.started_at),
        renewsAt: when(subscription.renews_at),
      })),
      history: events,
    }
  }

  // The names to offer as a parent: every customer but this one and the ones under it.
  async parentChoices(organizationId: string, id: string | null) {
    const found = await this.db.query<{ id: string; name: string; parent_id: string | null }>(
      `select id, name, parent_id from biz_customers where organization_id = $1 order by name`,
      [organizationId]
    )
    const below = new Set<string>(id ? [id] : [])
    for (let grew = true; grew; ) {
      grew = false
      for (const row of found.rows) {
        if (row.parent_id && below.has(row.parent_id) && !below.has(row.id)) {
          below.add(row.id)
          grew = true
        }
      }
    }
    return {
      items: found.rows.filter((row) => !below.has(row.id)).map(({ id, name }) => ({ id, name })),
    }
  }

  // ---- Writing ----

  async create(organizationId: string, input: CustomerInput) {
    const key = nameKey(input.name)
    if (!key) throw invalid("A customer needs a name.")
    if (input.parentId) await this.record(organizationId, input.parentId)
    const id = randomUUID()
    await this.db.query(
      `insert into biz_customers (id, organization_id, origin, name, name_key, email, phone,
         website, industry, city, owner_name, notes, parent_id)
       values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        organizationId,
        input.name.trim().slice(0, 200),
        key,
        input.email || null,
        input.phone || null,
        input.website || null,
        input.industry || null,
        input.city || null,
        input.owner || null,
        input.notes || null,
        input.parentId || null,
      ]
    )
    return this.detail(organizationId, id)
  }

  async patch(organizationId: string, id: string, patch: Partial<CustomerInput>) {
    const row = await this.record(organizationId, id)
    let parentId = row.parent_id
    if (patch.parentId !== undefined) {
      parentId = patch.parentId || null
      if (parentId) {
        // A customer cannot sit under itself, nor under one of its own children.
        const allowed = await this.parentChoices(organizationId, id)
        if (!allowed.items.some((choice) => choice.id === parentId)) {
          throw invalid("That customer cannot be the parent of this one.")
        }
      }
    }
    const name = patch.name !== undefined ? patch.name.trim().slice(0, 200) : row.name
    if (!nameKey(name)) throw invalid("A customer needs a name.")
    const pick = (fresh: string | null | undefined, held: string | null) =>
      fresh === undefined ? held : fresh || null
    await this.db.query(
      `update biz_customers set name = $3, name_key = $4, email = $5, phone = $6, website = $7,
         industry = $8, city = $9, owner_name = $10, notes = $11, parent_id = $12,
         parent_fixed = $13, updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        name,
        nameKey(name),
        pick(patch.email, row.email),
        pick(patch.phone, row.phone),
        pick(patch.website, row.website),
        pick(patch.industry, row.industry),
        pick(patch.city, row.city),
        pick(patch.owner, row.owner_name),
        pick(patch.notes, row.notes),
        parentId,
        // A parent chosen here stands, whatever the CRM says next time.
        patch.parentId !== undefined ? true : Boolean(row.parent_fixed),
      ]
    )
    return this.detail(organizationId, id)
  }

  // Someone was in touch, written down in Madar.
  async addActivity(
    organizationId: string,
    customerId: string,
    input: { kind: ActivityKind; subject: string; body?: string | null; at?: string | null },
    // The person writing it down.
    userId: string
  ) {
    await this.record(organizationId, customerId)
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    const by = user.rows[0]?.full_name?.trim().slice(0, 120) || null
    await this.db.query(
      `insert into biz_activities (id, organization_id, origin, customer_id, kind, subject, body,
         owner_name, happened_at)
       values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        organizationId,
        customerId,
        input.kind,
        input.subject.trim().slice(0, 300),
        input.body?.trim().slice(0, 4000) || null,
        by,
        dateOf(input.at) ?? this.now(),
      ]
    )
    return this.detail(organizationId, customerId)
  }

  // ---- A potential customer's own page ----

  // Working on leads inside Madar is for Madar's own CRM. With another CRM connected the team
  // works there and Madar only reads, so nothing is written here.
  private async requireOwnCrm(organizationId: string) {
    const crm = await this.db.query<{ provider: string }>(
      `select provider from biz_crm where organization_id = $1`,
      [organizationId]
    )
    const provider = crm.rows[0]?.provider ?? "madar"
    if (provider !== "madar") {
      throw invalid("Leads are worked in the connected CRM. Madar only reads them.")
    }
  }

  // Everything that happened with one lead, newest first, and what is still ahead (meetings to
  // come, tasks not done yet).
  async leadPage(organizationId: string, leadId: string) {
    const scope = [organizationId, leadId]
    const found = await this.db.query<Record<string, unknown>>(
      `select id, full_name, utm_campaign, owner_name, lead_at, first_contact_at, customer_id
       from biz_leads where organization_id = $1 and id = $2`,
      scope
    )
    const lead = found.rows[0]
    if (!lead) throw notFound()
    const deals = await this.db.query<Record<string, unknown>>(
      `select id, title, stage, amount, owner_name, lost_reason, opened_at, closed_at
       from biz_deals where organization_id = $1 and lead_id = $2`,
      scope
    )
    const dealIds = new Set(deals.rows.map((deal) => String(deal.id)))
    const allInvoices = await this.db.query<Record<string, unknown>>(
      `select id, invoice_number, amount, status, issued_at, paid_at, lead_id, deal_id
       from biz_invoices where organization_id = $1`,
      [organizationId]
    )
    const invoices = allInvoices.rows.filter(
      (invoice) =>
        invoice.lead_id === leadId || (invoice.deal_id && dealIds.has(String(invoice.deal_id)))
    )
    const allActivities = await this.db.query<Record<string, unknown>>(
      `select id, origin, kind, subject, body, owner_name, happened_at, done_at, lead_id, deal_id
       from biz_activities where organization_id = $1 and (lead_id = $2 or deal_id is not null)`,
      scope
    )
    const activities = allActivities.rows.filter(
      (activity) =>
        activity.lead_id === leadId || (activity.deal_id && dealIds.has(String(activity.deal_id)))
    )
    const customer = lead.customer_id
      ? await this.record(organizationId, String(lead.customer_id)).catch(() => null)
      : null

    const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
    const when = (value: unknown) => iso(value as Date | string | null)
    const now = this.now().toISOString()

    type Event = {
      id: string
      at: string
      kind: string
      title: string | null
      detail: string | null
      by: string | null
      amount: number | null
      own: boolean
    }
    const events: Event[] = []
    const push = (event: Omit<Event, "own"> & { own?: boolean }) => {
      if (event.at) events.push({ own: false, ...event })
    }
    push({
      id: `lead-${leadId}`,
      at: when(lead.lead_at) as string,
      kind: "lead",
      title: null,
      detail: text(lead.utm_campaign),
      by: null,
      amount: null,
    })
    if (lead.first_contact_at) {
      push({
        id: `contact-${leadId}`,
        at: when(lead.first_contact_at) as string,
        kind: "first_contact",
        title: null,
        detail: null,
        by: text(lead.owner_name),
        amount: null,
      })
    }
    for (const deal of deals.rows) {
      push({
        id: `deal-open-${deal.id}`,
        at: when(deal.opened_at) as string,
        kind: "deal_opened",
        title: text(deal.title),
        detail: null,
        by: text(deal.owner_name),
        amount: number(deal.amount),
      })
      if (deal.closed_at && deal.stage !== "open") {
        push({
          id: `deal-close-${deal.id}`,
          at: when(deal.closed_at) as string,
          kind: deal.stage === "won" ? "deal_won" : "deal_lost",
          title: text(deal.title),
          detail: deal.stage === "lost" ? text(deal.lost_reason) : null,
          by: text(deal.owner_name),
          amount: number(deal.amount),
        })
      }
    }
    for (const invoice of invoices) {
      push({
        id: `invoice-${invoice.id}`,
        at: when(invoice.issued_at) as string,
        kind: "invoice",
        title: text(invoice.invoice_number),
        detail: text(invoice.status),
        by: null,
        amount: number(invoice.amount),
      })
      if (invoice.paid_at) {
        push({
          id: `paid-${invoice.id}`,
          at: when(invoice.paid_at) as string,
          kind: "invoice_paid",
          title: text(invoice.invoice_number),
          detail: null,
          by: null,
          amount: number(invoice.amount),
        })
      }
    }

    // What is still ahead: a meeting whose time has not come, a task not ticked yet.
    const upcoming: Array<{
      id: string
      at: string
      kind: string
      title: string | null
      detail: string | null
      by: string | null
      late: boolean
      own: boolean
    }> = []
    for (const activity of activities) {
      const at = when(activity.happened_at) as string
      const own = activity.origin === "manual"
      const base = {
        id: String(activity.id),
        kind: String(activity.kind),
        title: text(activity.subject),
        detail: text(activity.body),
        by: text(activity.owner_name),
        own,
      }
      const ahead =
        activity.kind === "task"
          ? // A task read from another CRM carries no tick here: it is ahead only until its day.
            !activity.done_at && (own || at > now)
          : activity.kind === "meeting" && at > now
      if (ahead) upcoming.push({ ...base, at, late: at < now })
      else {
        push({
          ...base,
          at:
            activity.kind === "task" && activity.done_at ? (when(activity.done_at) as string) : at,
          kind: activity.kind === "task" && activity.done_at ? "task_done" : base.kind,
          amount: null,
        })
      }
    }
    events.sort((left, right) => right.at.localeCompare(left.at))
    upcoming.sort((left, right) => left.at.localeCompare(right.at))

    const people = new Map<string, number>()
    for (const event of events) {
      if (event.by) people.set(event.by, (people.get(event.by) ?? 0) + 1)
    }
    return {
      customer: customer ? { id: customer.id, name: customer.name } : null,
      history: events,
      upcoming,
      people: [...people.entries()]
        .sort((left, right) => right[1] - left[1])
        .map(([name, touches]) => ({ name, touches })),
    }
  }

  private async nameOf(userId: string) {
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    return user.rows[0]?.full_name?.trim().slice(0, 120) || null
  }

  // A comment, a call, a meeting (done or still to come) or a task with its day, on a lead.
  async addLeadActivity(
    organizationId: string,
    leadId: string,
    input: { kind: ActivityKind; subject: string; body?: string | null; at?: string | null },
    userId: string
  ) {
    await this.requireOwnCrm(organizationId)
    const found = await this.db.query<{ customer_id: string | null }>(
      `select customer_id from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, leadId]
    )
    if (!found.rows[0]) throw notFound()
    const now = this.now()
    const at = dateOf(input.at) ?? now
    await this.db.query(
      `insert into biz_activities (id, organization_id, origin, customer_id, lead_id, kind,
         subject, body, owner_name, happened_at)
       values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9)`,
      [
        randomUUID(),
        organizationId,
        found.rows[0].customer_id,
        leadId,
        input.kind,
        input.subject.trim().slice(0, 300),
        input.body?.trim().slice(0, 4000) || null,
        await this.nameOf(userId),
        at,
      ]
    )
    // A call made or a meeting held is a first contact: a lead still "new" moves on by itself.
    const touched =
      input.kind === "call" || (input.kind === "meeting" && at.getTime() <= now.getTime())
    if (touched) {
      await this.db.query(
        `update biz_leads set first_contact_at = $3
         where organization_id = $1 and id = $2 and first_contact_at is null`,
        [organizationId, leadId, at]
      )
      await this.db.query(
        `update biz_leads set status = 'contacted', status_label = null, updated_at = now()
         where organization_id = $1 and id = $2 and status = 'new'`,
        [organizationId, leadId]
      )
    }
    return { added: true }
  }

  // Ticks a task written in Madar as done, or takes the tick back.
  async setActivityDone(organizationId: string, activityId: string, done: boolean) {
    const updated = await this.db.query(
      `update biz_activities set done_at = $3
       where organization_id = $1 and id = $2 and origin = 'manual' and kind = 'task'`,
      [organizationId, activityId, done ? this.now() : null]
    )
    if (!updated.rowCount) throw notFound()
    return { done }
  }

  // ---- What is due ----

  // Every meeting still to come and every task not done yet, across all leads and customers,
  // the soonest first: what the sales team has to do today and next.
  async agenda(organizationId: string) {
    const found = await this.db.query<Record<string, unknown>>(
      `select id, origin, kind, subject, body, owner_name, happened_at, done_at, lead_id,
         customer_id
       from biz_activities
       where organization_id = $1 and kind in ('task', 'meeting') and done_at is null
       order by happened_at`,
      [organizationId]
    )
    const now = this.now().toISOString()
    const when = (value: unknown) => iso(value as Date | string | null) as string
    const ahead = found.rows
      .filter((row) => row.lead_id || row.customer_id)
      .filter((row) => {
        const at = when(row.happened_at)
        // A task written here waits until it is ticked. Anything else waits until its time.
        return row.kind === "task" ? row.origin === "manual" || at > now : at > now
      })
      .slice(0, 300)

    // The name each one is about, looked up once.
    const leadNames = new Map<string, string>()
    const customerNames = new Map<string, string>()
    for (const row of ahead) {
      const leadId = row.lead_id ? String(row.lead_id) : null
      const customerId = row.customer_id ? String(row.customer_id) : null
      if (leadId && !leadNames.has(leadId)) {
        const lead = await this.db.query<Record<string, string | null>>(
          `select full_name, company, email, phone from biz_leads
           where organization_id = $1 and id = $2`,
          [organizationId, leadId]
        )
        const hit = lead.rows[0]
        leadNames.set(leadId, hit?.full_name || hit?.company || hit?.email || hit?.phone || "")
      }
      if (customerId && !customerNames.has(customerId)) {
        const customer = await this.db.query<{ name: string }>(
          `select name from biz_customers where organization_id = $1 and id = $2`,
          [organizationId, customerId]
        )
        customerNames.set(customerId, customer.rows[0]?.name ?? "")
      }
    }
    const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
    return {
      now,
      items: ahead.map((row) => {
        const at = when(row.happened_at)
        const leadId = row.lead_id ? String(row.lead_id) : null
        const customerId = row.customer_id ? String(row.customer_id) : null
        return {
          id: String(row.id),
          kind: String(row.kind),
          title: text(row.subject),
          detail: text(row.body),
          by: text(row.owner_name),
          at,
          late: at < now,
          own: row.origin === "manual",
          // The potential customer it is about, or the customer when it was written on its page.
          lead: leadId ? { id: leadId, name: leadNames.get(leadId) || null } : null,
          customer: customerId
            ? { id: customerId, name: customerNames.get(customerId) || null }
            : null,
        }
      }),
    }
  }

  // Only what was written here by hand can be taken back here.
  async removeActivity(organizationId: string, activityId: string) {
    const found = await this.db.query<{ customer_id: string | null }>(
      `select customer_id from biz_activities
       where organization_id = $1 and id = $2 and origin = 'manual'`,
      [organizationId, activityId]
    )
    if (!found.rows[0]) throw notFound()
    await this.db.query(`delete from biz_activities where organization_id = $1 and id = $2`, [
      organizationId,
      activityId,
    ])
    return { removed: true }
  }

  // ---- Quotations (the ones read from a CRM) ----

  async quotes(
    organizationId: string,
    query: { page: number; pageSize: number; search?: string; status?: QuoteStatus }
  ) {
    const found = await this.db.query<Record<string, unknown>>(
      `select q.id, q.quote_number, q.subject, q.customer_name, q.amount, q.status,
         q.status_label, q.issued_at, q.valid_until, q.origin, q.customer_id, q.deal_id,
         c.name as customer
       from biz_quotes q
       left join biz_customers c on c.id = q.customer_id
       where q.organization_id = $1 order by q.issued_at desc`,
      [organizationId]
    )
    const search = nameKey(query.search)
    const statuses: Record<string, { count: number; amount: number }> = {}
    const rows = found.rows
      .map((row) => ({
        id: String(row.id),
        number: row.quote_number as string | null,
        subject: row.subject as string | null,
        customer: (row.customer as string | null) ?? (row.customer_name as string | null),
        customerId: row.customer_id as string | null,
        amount: number(row.amount),
        status: row.status as QuoteStatus,
        statusLabel: row.status_label as string | null,
        issuedAt: iso(row.issued_at as Date | string) as string,
        validUntil: iso(row.valid_until as Date | string | null),
        origin: String(row.origin),
      }))
      .filter((row) => {
        const entry = (statuses[row.status] ??= { count: 0, amount: 0 })
        entry.count += 1
        entry.amount += row.amount
        if (query.status && row.status !== query.status) return false
        if (!search) return true
        return [row.number, row.subject, row.customer].some((value) =>
          (value ?? "").toLowerCase().includes(search)
        )
      })
    const start = (query.page - 1) * query.pageSize
    return {
      items: rows.slice(start, start + query.pageSize),
      statuses,
      pagination: { page: query.page, pageSize: query.pageSize, total: rows.length },
    }
  }
}
