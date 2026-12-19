import { randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { amountOf, dateOf, emailKey, phoneKey, type LeadPlatform } from "./sources"

// Madar Business: the subscriptions a company sells to its own customers -- who is subscribed,
// to which plan, for how much, when it renews, who cancelled -- and the ad each subscriber
// first came from (through the lead it is tied to). Madar does not collect the money; it keeps
// the book: monthly recurring revenue (MRR), renewals coming up, and churn.

export const SUBSCRIPTION_STATUSES = ["trial", "active", "past_due", "paused", "cancelled"] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]
export const SUBSCRIPTION_INTERVALS = ["month", "quarter", "half", "year"] as const
export type SubscriptionInterval = (typeof SUBSCRIPTION_INTERVALS)[number]

const MONTHS: Record<SubscriptionInterval, number> = { month: 1, quarter: 3, half: 6, year: 12 }
// A subscription that is bringing money in.
const PAYING: SubscriptionStatus[] = ["active", "past_due"]
const DAY_MS = 24 * 60 * 60 * 1000

const notValid = (message: string) =>
  new IdentityError("BUSINESS_NOT_VALID", 400, "validation", message)
const notFound = () =>
  new IdentityError("BUSINESS_NOT_FOUND", 404, "business", "Not found in this organization.")

const money = (value: number) => Math.round(value * 100) / 100

export function subscriptionStatusOf(label: string | null | undefined): SubscriptionStatus {
  const text = (label ?? "").trim().toLowerCase()
  if (!text) return "active"
  if (/cancel|churn|expired|ended|terminated|ملغ|منته|موقوف نهائ/.test(text)) return "cancelled"
  if (/trial|تجرب/.test(text)) return "trial"
  if (/past[\s_-]*due|overdue|unpaid|متأخر|غير مدفوع/.test(text)) return "past_due"
  if (/pause|hold|suspend|معلق|مؤقت|متوقف/.test(text)) return "paused"
  return "active"
}

export function subscriptionIntervalOf(label: string | null | undefined): SubscriptionInterval {
  const text = (label ?? "").trim().toLowerCase()
  if (/year|annual|سنو/.test(text)) return "year"
  if (/half|semi|6|نصف/.test(text)) return "half"
  if (/quarter|3|ربع/.test(text)) return "quarter"
  return "month"
}

function addMonths(date: Date, months: number) {
  const next = new Date(date.getTime())
  const day = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  // The 31st of a month that has 30 days lands on its last day.
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(day, last))
  return next
}

type Record_ = {
  id: string
  origin: string
  external_id: string | null
  lead_id: string | null
  customer_name: string
  customer_email: string | null
  customer_phone: string | null
  plan_name: string | null
  amount: string | number
  billing_interval: SubscriptionInterval
  status: SubscriptionStatus
  started_at: Date | string
  renews_at: Date | string | null
  cancelled_at: Date | string | null
  cancel_reason: string | null
  notes: string | null
  lead_platform?: LeadPlatform | null
  lead_campaign?: string | null
}

const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString())

export interface SubscriptionRowInput {
  externalId: string | null
  customer: string | null
  email: string | null
  phone: string | null
  plan: string | null
  amount: string | null
  interval: string | null
  status: string | null
  startedAt: string | null
  renewsAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
}

export class BusinessSubscriptionsService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  private monthly(row: { amount: string | number; billing_interval: SubscriptionInterval }) {
    return Number(row.amount) / MONTHS[row.billing_interval]
  }

  // The next renewal from today: a running subscription renews by itself, so a renewal date
  // in the past rolls forward by its interval.
  private nextRenewal(row: Record_): Date | null {
    if (!PAYING.includes(row.status) && row.status !== "trial") return null
    let date = new Date(row.renews_at ?? row.started_at)
    const today = this.now()
    for (let step = 0; step < 600 && date.getTime() < today.getTime() - DAY_MS; step += 1) {
      date = addMonths(date, MONTHS[row.billing_interval])
    }
    return date
  }

  private view(row: Record_) {
    return {
      id: row.id,
      origin: row.origin,
      leadId: row.lead_id,
      customer: row.customer_name,
      email: row.customer_email,
      phone: row.customer_phone,
      plan: row.plan_name,
      amount: Number(row.amount),
      interval: row.billing_interval,
      monthly: money(this.monthly(row)),
      status: row.status,
      startedAt: iso(row.started_at) as string,
      renewsAt: this.nextRenewal(row)?.toISOString() ?? null,
      cancelledAt: iso(row.cancelled_at),
      cancelReason: row.cancel_reason,
      notes: row.notes,
      platform: row.lead_platform ?? null,
      campaign: row.lead_campaign ?? null,
    }
  }

  private async all(organizationId: string) {
    const found = await this.db.query<Record_>(
      `select s.*, l.platform as lead_platform, l.utm_campaign as lead_campaign
       from biz_subscriptions s left join biz_leads l on l.id = s.lead_id
       where s.organization_id = $1
       order by s.started_at desc, s.id`,
      [organizationId]
    )
    return found.rows
  }

  // ---- The book ----

  async overview(organizationId: string) {
    const rows = await this.all(organizationId)
    const today = this.now()
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    const paying = rows.filter((row) => PAYING.includes(row.status))
    const mrr = paying.reduce((sum, row) => sum + this.monthly(row), 0)
    const startedSince = (row: Record_, since: Date) => new Date(row.started_at) >= since
    const cancelledSince = (row: Record_, since: Date) =>
      row.status === "cancelled" && row.cancelled_at !== null && new Date(row.cancelled_at) >= since
    const fresh = rows.filter((row) => startedSince(row, monthStart) && row.status !== "trial")
    const gone = rows.filter((row) => cancelledSince(row, monthStart))
    // Churn over the last 30 days: who left, out of who was there when the 30 days began.
    const window = new Date(today.getTime() - 30 * DAY_MS)
    const left = rows.filter((row) => cancelledSince(row, window)).length
    const there = rows.filter(
      (row) =>
        new Date(row.started_at) < window &&
        row.status !== "trial" &&
        (row.status !== "cancelled" ||
          (row.cancelled_at !== null && new Date(row.cancelled_at) >= window))
    ).length

    // Renewals in the next 30 days.
    const horizon = today.getTime() + 30 * DAY_MS
    const upcoming = paying
      .map((row) => ({ row, date: this.nextRenewal(row) }))
      .filter((entry): entry is { row: Record_; date: Date } => {
        return entry.date !== null && entry.date.getTime() <= horizon
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime())

    // MRR at the end of each of the last 12 months, from when each subscription started and
    // (if it did) ended.
    const trend = []
    for (let back = 11; back >= 0; back -= 1) {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1))
      const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back + 1, 1))
      const edge = back === 0 ? today : end
      let monthMrr = 0
      let active = 0
      let added = 0
      let churned = 0
      for (const row of rows) {
        if (row.status === "trial" || row.status === "paused") continue
        const started = new Date(row.started_at)
        const ended = row.cancelled_at ? new Date(row.cancelled_at) : null
        if (started < edge && (!ended || ended >= edge)) {
          monthMrr += this.monthly(row)
          active += 1
        }
        if (started >= start && started < end) added += 1
        if (ended && ended >= start && ended < end) churned += 1
      }
      trend.push({
        month: start.toISOString().slice(0, 7),
        mrr: money(monthMrr),
        active,
        added,
        churned,
      })
    }

    // Who brought the subscribers: the platform and campaign of each subscriber's lead.
    const sources = new Map<
      string,
      { platform: LeadPlatform; subscribers: number; mrr: number; churned: number }
    >()
    const campaigns = new Map<
      string,
      { platform: LeadPlatform; campaign: string; subscribers: number; mrr: number }
    >()
    const plans = new Map<string, { plan: string; subscribers: number; mrr: number }>()
    for (const row of rows) {
      const platform = row.lead_platform ?? "unknown"
      const source = sources.get(platform) ?? { platform, subscribers: 0, mrr: 0, churned: 0 }
      sources.set(platform, source)
      if (row.status === "cancelled") source.churned += 1
      if (!PAYING.includes(row.status)) continue
      source.subscribers += 1
      source.mrr += this.monthly(row)
      if (row.lead_campaign) {
        const key = `${platform}|${row.lead_campaign}`
        const campaign = campaigns.get(key) ?? {
          platform,
          campaign: row.lead_campaign,
          subscribers: 0,
          mrr: 0,
        }
        campaigns.set(key, campaign)
        campaign.subscribers += 1
        campaign.mrr += this.monthly(row)
      }
      const planName = row.plan_name ?? ""
      const plan = plans.get(planName) ?? { plan: planName, subscribers: 0, mrr: 0 }
      plans.set(planName, plan)
      plan.subscribers += 1
      plan.mrr += this.monthly(row)
    }
    const byMrr = <T extends { mrr: number }>(list: T[]) =>
      list.map((entry) => ({ ...entry, mrr: money(entry.mrr) })).sort((a, b) => b.mrr - a.mrr)

    const currency = await this.db.query<{ currency: string | null }>(
      `select currency from organizations where id = $1`,
      [organizationId]
    )
    return {
      currency: currency.rows[0]?.currency || "SAR",
      total: rows.length,
      mrr: money(mrr),
      arr: money(mrr * 12),
      active: paying.length,
      trial: rows.filter((row) => row.status === "trial").length,
      pastDue: rows.filter((row) => row.status === "past_due").length,
      paused: rows.filter((row) => row.status === "paused").length,
      // What an average subscriber pays a month.
      average: paying.length > 0 ? money(mrr / paying.length) : null,
      added: {
        count: fresh.length,
        mrr: money(
          fresh
            .filter((row) => PAYING.includes(row.status))
            .reduce((s, r) => s + this.monthly(r), 0)
        ),
      },
      churned: {
        count: gone.length,
        mrr: money(gone.reduce((sum, row) => sum + this.monthly(row), 0)),
      },
      churnRate: there > 0 ? Math.round((left / there) * 1000) / 1000 : null,
      renewals: {
        count: upcoming.length,
        amount: money(upcoming.reduce((sum, entry) => sum + Number(entry.row.amount), 0)),
        items: upcoming.slice(0, 8).map((entry) => ({
          id: entry.row.id,
          customer: entry.row.customer_name,
          plan: entry.row.plan_name,
          amount: Number(entry.row.amount),
          date: entry.date.toISOString(),
        })),
      },
      trend,
      sources: byMrr([...sources.values()]).sort(
        (a, b) => b.mrr - a.mrr || b.subscribers - a.subscribers
      ),
      campaigns: byMrr([...campaigns.values()]).slice(0, 6),
      plans: byMrr([...plans.values()]),
    }
  }

  async list(
    organizationId: string,
    query: {
      page: number
      pageSize: number
      search?: string
      status?: SubscriptionStatus
      // Renewing within 30 days.
      renewing?: boolean
    }
  ) {
    const needle = query.search?.trim().toLowerCase()
    const horizon = this.now().getTime() + 30 * DAY_MS
    const rows = (await this.all(organizationId)).filter((row) => {
      if (query.status && row.status !== query.status) return false
      if (query.renewing) {
        const next = PAYING.includes(row.status) ? this.nextRenewal(row) : null
        if (!next || next.getTime() > horizon) return false
      }
      if (!needle) return true
      return [row.customer_name, row.customer_email, row.customer_phone, row.plan_name].some(
        (value) => (value ?? "").toLowerCase().includes(needle)
      )
    })
    const start = (query.page - 1) * query.pageSize
    return {
      items: rows.slice(start, start + query.pageSize).map((row) => this.view(row)),
      pagination: { page: query.page, pageSize: query.pageSize, total: rows.length },
    }
  }

  // ---- Changing a subscription ----

  private async leadFor(organizationId: string, email: string | null, phone: string | null) {
    const mail = emailKey(email)
    const tel = phoneKey(phone)
    if (!mail && !tel) return null
    const found = await this.db.query<{ id: string }>(
      `select id from biz_leads where organization_id = $1
         and (($2::text is not null and email_key = $2) or ($3::text is not null and phone_key = $3))
       order by lead_at limit 1`,
      [organizationId, mail, tel]
    )
    return found.rows[0]?.id ?? null
  }

  async create(
    organizationId: string,
    input: {
      customer: string
      email: string | null
      phone: string | null
      plan: string | null
      amount: number
      interval: SubscriptionInterval
      status: SubscriptionStatus
      startedAt: string | null
      renewsAt: string | null
      leadId?: string | null
      notes: string | null
    }
  ) {
    const started = dateOf(input.startedAt) ?? this.now()
    const id = randomUUID()
    await this.db.query(
      `insert into biz_subscriptions (id, organization_id, origin, lead_id, customer_name,
         customer_email, customer_phone, plan_name, amount, billing_interval, status, started_at,
         renews_at, cancelled_at, notes)
       values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        organizationId,
        input.leadId ?? (await this.leadFor(organizationId, input.email, input.phone)),
        input.customer,
        input.email,
        input.phone,
        input.plan,
        input.amount,
        input.interval,
        input.status,
        started,
        dateOf(input.renewsAt) ?? addMonths(started, MONTHS[input.interval]),
        input.status === "cancelled" ? this.now() : null,
        input.notes,
      ]
    )
    return { id }
  }

  async update(
    organizationId: string,
    id: string,
    patch: {
      customer?: string
      email?: string | null
      phone?: string | null
      plan?: string | null
      amount?: number
      interval?: SubscriptionInterval
      status?: SubscriptionStatus
      startedAt?: string | null
      renewsAt?: string | null
      cancelReason?: string | null
      notes?: string | null
    }
  ) {
    const found = await this.db.query<Record_>(
      `select * from biz_subscriptions where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const old = found.rows[0]
    if (!old) throw notFound()
    const status = patch.status ?? old.status
    // Cancelling stamps the day; coming back clears it.
    const cancelledAt =
      status === "cancelled" ? (old.status === "cancelled" ? old.cancelled_at : this.now()) : null
    const has = <K extends keyof typeof patch>(key: K) => patch[key] !== undefined
    await this.db.query(
      `update biz_subscriptions set customer_name = $3, customer_email = $4, customer_phone = $5,
         plan_name = $6, amount = $7, billing_interval = $8, status = $9, started_at = $10,
         renews_at = $11, cancelled_at = $12, cancel_reason = $13, notes = $14, updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        patch.customer ?? old.customer_name,
        has("email") ? patch.email : old.customer_email,
        has("phone") ? patch.phone : old.customer_phone,
        has("plan") ? patch.plan : old.plan_name,
        patch.amount ?? Number(old.amount),
        patch.interval ?? old.billing_interval,
        status,
        (has("startedAt") ? dateOf(patch.startedAt) : null) ?? old.started_at,
        (has("renewsAt") ? dateOf(patch.renewsAt) : null) ?? old.renews_at,
        cancelledAt,
        status === "cancelled"
          ? has("cancelReason")
            ? patch.cancelReason
            : old.cancel_reason
          : null,
        has("notes") ? patch.notes : old.notes,
      ]
    )
    return { updated: true }
  }

  async remove(organizationId: string, id: string) {
    const removed = await this.db.query(
      `delete from biz_subscriptions where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!removed.rowCount) throw notFound()
    return { deleted: true }
  }

  // ---- Plans (the price list the add form picks from) ----

  async plans(organizationId: string) {
    const found = await this.db.query<{
      id: string
      name: string
      amount: string | number
      billing_interval: SubscriptionInterval
    }>(
      `select id, name, amount, billing_interval from biz_plans
       where organization_id = $1 order by amount, name`,
      [organizationId]
    )
    return {
      items: found.rows.map((row) => ({
        id: row.id,
        name: row.name,
        amount: Number(row.amount),
        interval: row.billing_interval,
      })),
    }
  }

  async savePlan(
    organizationId: string,
    input: { id?: string; name: string; amount: number; interval: SubscriptionInterval }
  ) {
    if (input.id) {
      const updated = await this.db.query(
        `update biz_plans set name = $3, amount = $4, billing_interval = $5
         where organization_id = $1 and id = $2`,
        [organizationId, input.id, input.name, input.amount, input.interval]
      )
      if (!updated.rowCount) throw notFound()
    } else {
      const count = await this.db.query<{ total: string | number }>(
        `select count(*) as total from biz_plans where organization_id = $1`,
        [organizationId]
      )
      if (Number(count.rows[0]?.total ?? 0) >= 50) throw notValid("Up to 50 plans.")
      await this.db.query(
        `insert into biz_plans (id, organization_id, name, amount, billing_interval)
         values ($1, $2, $3, $4, $5)`,
        [randomUUID(), organizationId, input.name, input.amount, input.interval]
      )
    }
    return this.plans(organizationId)
  }

  async removePlan(organizationId: string, id: string) {
    await this.db.query(`delete from biz_plans where organization_id = $1 and id = $2`, [
      organizationId,
      id,
    ])
    return this.plans(organizationId)
  }

  // ---- A file exported from a billing system ----

  async importRows(organizationId: string, rows: SubscriptionRowInput[], origin = "import") {
    const existing = await this.db.query<{
      id: string
      external_id: string | null
      customer_email: string | null
      plan_name: string | null
    }>(
      `select id, external_id, customer_email, plan_name from biz_subscriptions
       where organization_id = $1`,
      [organizationId]
    )
    const byExternal = new Map<string, string>()
    const byPerson = new Map<string, string>()
    const personKey = (email: string | null, plan: string | null) =>
      `${emailKey(email) ?? ""}|${(plan ?? "").trim().toLowerCase()}`
    for (const row of existing.rows) {
      if (row.external_id) byExternal.set(row.external_id, row.id)
      if (emailKey(row.customer_email))
        byPerson.set(personKey(row.customer_email, row.plan_name), row.id)
    }
    const leads = await this.db.query<{
      id: string
      external_id: string | null
      email_key: string | null
      phone_key: string | null
    }>(`select id, external_id, email_key, phone_key from biz_leads where organization_id = $1`, [
      organizationId,
    ])
    const leadByEmail = new Map<string, string>()
    const leadByPhone = new Map<string, string>()
    for (const lead of leads.rows) {
      if (lead.email_key) leadByEmail.set(lead.email_key, lead.id)
      if (lead.phone_key) leadByPhone.set(lead.phone_key, lead.id)
    }
    const result = { created: 0, updated: 0, invalid: 0, linked: 0 }
    for (const row of rows) {
      const customer = row.customer ?? row.email ?? row.phone
      if (!customer) {
        result.invalid += 1
        continue
      }
      const interval = subscriptionIntervalOf(row.interval)
      const cancelled = dateOf(row.cancelledAt)
      // A cancellation date says it is cancelled, whatever the status column says.
      const status = cancelled ? "cancelled" : subscriptionStatusOf(row.status)
      const started = dateOf(row.startedAt)
      const leadId =
        leadByEmail.get(emailKey(row.email) ?? "") ??
        leadByPhone.get(phoneKey(row.phone) ?? "") ??
        null
      const known = row.externalId
        ? byExternal.get(row.externalId)
        : emailKey(row.email)
          ? byPerson.get(personKey(row.email, row.plan))
          : undefined
      const values = [
        row.externalId,
        leadId,
        customer,
        row.email,
        row.phone,
        row.plan,
        amountOf(row.amount),
        interval,
        status,
        dateOf(row.renewsAt),
        status === "cancelled" ? (cancelled ?? this.now()) : null,
        status === "cancelled" ? row.cancelReason : null,
      ]
      if (known) {
        await this.db.query(
          `update biz_subscriptions set external_id = coalesce($3, external_id),
             lead_id = coalesce($4, lead_id), customer_name = $5,
             customer_email = coalesce($6, customer_email),
             customer_phone = coalesce($7, customer_phone), plan_name = coalesce($8, plan_name),
             amount = $9, billing_interval = $10, status = $11,
             renews_at = coalesce($12, renews_at), cancelled_at = $13, cancel_reason = $14,
             started_at = coalesce($15, started_at), updated_at = now()
           where organization_id = $1 and id = $2`,
          [organizationId, known, ...values, started]
        )
        result.updated += 1
      } else {
        const id = randomUUID()
        const start = started ?? this.now()
        await this.db.query(
          `insert into biz_subscriptions (id, organization_id, origin, external_id, lead_id,
             customer_name, customer_email, customer_phone, plan_name, amount, billing_interval,
             status, renews_at, cancelled_at, cancel_reason, started_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [id, organizationId, origin, ...values, start]
        )
        if (row.externalId) byExternal.set(row.externalId, id)
        if (emailKey(row.email)) byPerson.set(personKey(row.email, row.plan), id)
        result.created += 1
      }
      if (leadId) result.linked += 1
    }
    return result
  }

  async clearSample(organizationId: string) {
    await this.db.query(
      `delete from biz_subscriptions where organization_id = $1 and origin = 'sample'`,
      [organizationId]
    )
  }
}
