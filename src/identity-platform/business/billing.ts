import { createHash, randomBytes, randomUUID } from "node:crypto"

import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { emailKey, phoneKey } from "./sources"

// Madar Business: the payments of subscriptions (migration 244).
//
// A subscription says what a customer pays and how often. A payment is one of those amounts
// actually coming in: written down by a person from «المدفوعات», or sent by the company's own
// platform to the billing address with the company's secret key. From the payments come the two
// lists of the page -- what was paid, and what is coming (each running subscription's next due
// amounts) -- and the books: the accounting pass reads biz_payments (accounting/sources.ts).
//
// Two things are the company's choice, set once in the page's settings and fixed on each payment
// the day it is recorded: whether a payment gets a tax invoice by itself (then it is in the
// books as that invoice and its settlement), and whether a plan paid for several months ahead
// is earned a month at a time.
//
// One solution for every company: the messages have one shape, and a message is taken in once
// (by its own id), so the platform may send it again without doubling anything.

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 400) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_PAYMENT_NOT_FOUND", "Payment not found.", 404)

export const BILLING_INTERVALS = ["month", "quarter", "half", "year"] as const
type Interval = (typeof BILLING_INTERVALS)[number]
const MONTHS: Record<Interval, number> = { month: 1, quarter: 3, half: 6, year: 12 }
export const PAYMENT_METHODS = ["cash", "card", "bank"] as const
type Method = (typeof PAYMENT_METHODS)[number]
export const BILLING_EVENT_TYPES = [
  "subscription.created",
  "subscription.updated",
  "subscription.cancelled",
  "payment.succeeded",
  "payment.refunded",
] as const

const DAY_MS = 24 * 60 * 60_000
// How far ahead «القادم» looks.
const AHEAD_DAYS = 90

export const billingSettingsSchema = z.object({
  // What the platform sends waits for an employee before it reaches the books.
  reviewFirst: z.boolean().default(false),
  autoInvoice: z.boolean(),
  spreadRevenue: z.boolean(),
  vatRate: z.number().min(0).max(100),
  pricesIncludeVat: z.boolean(),
})
export const paymentRecordSchema = z.object({
  subscriptionId: z.string().uuid(),
  amount: z.number().positive().max(10_000_000_000).optional(),
  paidAt: z.string().trim().max(40).optional(),
  method: z.enum(PAYMENT_METHODS).default("bank"),
  notes: z.string().trim().max(500).optional(),
})
// What the company's platform sends. Loose on purpose: the fields are read one by one, so a
// platform that sends more than is asked for is not refused.
export const billingEventSchema = z.object({
  id: z.string().trim().min(1).max(160),
  type: z.string().trim().min(1).max(40),
  data: z.record(z.string(), z.unknown()).default({}),
})

const text = (value: unknown, max = 200) => {
  if (value === null || value === undefined || typeof value === "object") return null
  const written = String(value).trim()
  return written ? written.slice(0, max) : null
}
const amountOf = (value: unknown) => {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, ""))
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null
}
const dateOf = (value: unknown) => {
  const written = text(value, 40)
  if (!written) return null
  const date = new Date(written)
  return Number.isNaN(date.getTime()) ? null : date
}
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
const day = (value: unknown) =>
  value ? new Date(value as string).toISOString().slice(0, 10) : null
const intervalOf = (value: unknown): Interval => {
  const written = String(value ?? "").toLowerCase()
  if (/year|annual|سنو/.test(written)) return "year"
  if (/half|semi|نصف/.test(written)) return "half"
  if (/quarter|ربع/.test(written)) return "quarter"
  return "month"
}
const methodOf = (value: unknown): Method => {
  const written = String(value ?? "").toLowerCase()
  if (/cash|نقد/.test(written)) return "cash"
  if (/card|mada|visa|master|apple|stc|بطاق|مدى/.test(written)) return "card"
  return "bank"
}

function addMonths(date: Date, months: number) {
  const next = new Date(date.getTime())
  const dayOfMonth = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(dayOfMonth, last))
  return next
}
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex")

export interface BillingDeps {
  now?: () => Date
  // Madar's sales invoices (invoicing/invoices-service.ts), where the server has them: a tax
  // invoice for a payment, already settled, and the credit note of a refund.
  invoices?: {
    issuePaid(
      organizationId: string,
      input: {
        customerName: string
        email: string | null
        phone: string | null
        description: string
        // Before VAT.
        net: number
        vatRate: number
        date: string
        method: Method
        reference: string
      }
    ): Promise<string>
    credit(organizationId: string, invoiceId: string, date: string): Promise<string>
  } | null
}

export class BusinessBillingService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: BillingDeps = {}
  ) {}

  private now() {
    return this.deps.now ? this.deps.now() : new Date()
  }

  // ---- Settings ----

  private async settingsRow(organizationId: string) {
    const found = await this.db.query<Row>(
      `select * from biz_billing_settings where organization_id = $1`,
      [organizationId]
    )
    return found.rows[0] ?? null
  }

  async settings(organizationId: string) {
    const row = await this.settingsRow(organizationId)
    return {
      reviewFirst: row?.review_first === true,
      autoInvoice: row?.auto_invoice === true,
      spreadRevenue: row?.spread_revenue === true,
      vatRate: row ? Number(row.vat_rate) : 15,
      pricesIncludeVat: row ? row.prices_include_vat !== false : true,
      // The key itself is shown once, when it is made.
      keyHint: row?.api_key_hint ? String(row.api_key_hint) : null,
      // The server can issue tax invoices.
      invoicesAvailable: Boolean(this.deps.invoices),
    }
  }

  private async ensureSettings(organizationId: string) {
    if (await this.settingsRow(organizationId)) return
    await this.db
      .query(`insert into biz_billing_settings (organization_id) values ($1)`, [organizationId])
      .catch(() => undefined)
  }

  async saveSettings(organizationId: string, input: z.input<typeof billingSettingsSchema>) {
    await this.ensureSettings(organizationId)
    await this.db.query(
      `update biz_billing_settings set auto_invoice = $2, spread_revenue = $3, vat_rate = $4,
         prices_include_vat = $5, review_first = $6, updated_at = now()
       where organization_id = $1`,
      [
        organizationId,
        input.autoInvoice,
        input.spreadRevenue,
        input.vatRate,
        input.pricesIncludeVat,
        input.reviewFirst === true,
      ]
    )
    return this.settings(organizationId)
  }

  // A new secret key for the billing address. The old one stops working at once.
  async newKey(organizationId: string) {
    await this.ensureSettings(organizationId)
    const key = `mbs_${randomBytes(24).toString("hex")}`
    await this.db.query(
      `update biz_billing_settings set api_key_hash = $2, api_key_hint = $3, updated_at = now()
       where organization_id = $1`,
      [organizationId, hashKey(key), key.slice(-4)]
    )
    return { key, ...(await this.settings(organizationId)) }
  }

  // ---- Reading ----

  private async subscriptions(organizationId: string) {
    const found = await this.db.query<Row>(
      `select id, lead_id, customer_name, customer_email, customer_phone, plan_name, amount,
              billing_interval, status, started_at, renews_at, external_id
       from biz_subscriptions where organization_id = $1`,
      [organizationId]
    )
    return found.rows
  }

  private view(row: Row) {
    return {
      id: String(row.id),
      origin: String(row.origin),
      reference: row.external_id ? String(row.external_id) : null,
      subscriptionId: row.subscription_id ? String(row.subscription_id) : null,
      leadId: row.lead_id ? String(row.lead_id) : null,
      customer: row.customer_name ? String(row.customer_name) : null,
      plan: row.plan_name ? String(row.plan_name) : null,
      amount: Number(row.amount),
      tax: Number(row.tax),
      method: String(row.method) as Method,
      status: String(row.status) as "pending" | "paid" | "refunded" | "rejected",
      // The platform said it was refunded, and an employee has not said yes or no yet.
      refundPending: row.refund_pending === true,
      paidAt: iso(row.paid_at) as string,
      refundedAt: iso(row.refunded_at),
      periodStart: day(row.period_start),
      periodEnd: day(row.period_end),
      spreadMonths: Number(row.spread_months ?? 0),
      invoiceId: row.invoice_id ? String(row.invoice_id) : null,
      invoiceError: row.invoice_error ? String(row.invoice_error) : null,
    }
  }

  // The page: what was paid (newest first), what is coming, and the sums on top.
  async overview(organizationId: string) {
    const now = this.now()
    const paid = await this.db.query<Row>(
      `select * from biz_payments where organization_id = $1 order by paid_at desc limit 1000`,
      [organizationId]
    )
    // The end of the time each subscription is paid for (its latest payment that still stands).
    const paidThrough = new Map<string, Date>()
    for (const row of paid.rows) {
      if (row.status !== "paid" || !row.subscription_id || !row.period_end) continue
      const key = String(row.subscription_id)
      const end = new Date(row.period_end as string)
      if (!paidThrough.has(key) || end > (paidThrough.get(key) as Date)) paidThrough.set(key, end)
    }
    const horizon = new Date(now.getTime() + AHEAD_DAYS * DAY_MS)
    const upcoming: Array<{
      subscriptionId: string
      leadId: string | null
      customer: string | null
      plan: string | null
      amount: number
      interval: Interval
      dueAt: string
      // Its day has passed and no payment covers it.
      overdue: boolean
      daysLate: number
    }> = []
    for (const row of await this.subscriptions(organizationId)) {
      if (!["active", "trial", "past_due"].includes(String(row.status))) continue
      const interval = (BILLING_INTERVALS as readonly string[]).includes(
        String(row.billing_interval)
      )
        ? (String(row.billing_interval) as Interval)
        : "month"
      const through = paidThrough.get(String(row.id))
      // With payments on record, the next amount is due where the last one ends. Without any,
      // the subscription is taken to have renewed until today (as «الاشتراكات» shows it), so
      // an old list brought in from a sheet does not read as a wall of late payments.
      let due = through ?? new Date((row.renews_at ?? row.started_at) as string)
      if (!through) {
        for (let turn = 0; turn < 600 && due.getTime() < now.getTime() - DAY_MS; turn += 1) {
          due = addMonths(due, MONTHS[interval])
        }
      }
      for (let turn = 0; turn < 40 && due.getTime() <= horizon.getTime(); turn += 1) {
        const late = Math.floor((now.getTime() - due.getTime()) / DAY_MS)
        upcoming.push({
          subscriptionId: String(row.id),
          leadId: row.lead_id ? String(row.lead_id) : null,
          customer: row.customer_name ? String(row.customer_name) : null,
          plan: row.plan_name ? String(row.plan_name) : null,
          amount: Number(row.amount),
          interval,
          dueAt: due.toISOString(),
          overdue: late >= 1,
          daysLate: Math.max(0, late),
        })
        due = addMonths(due, MONTHS[interval])
      }
    }
    upcoming.sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    const standing = paid.rows.filter((row) => row.status === "paid")
    const sum = (rows: Array<{ amount?: unknown }>) =>
      Math.round(rows.reduce((total, row) => total + Number(row.amount), 0) * 100) / 100
    const within = (days: number) =>
      upcoming.filter(
        (entry) =>
          !entry.overdue && new Date(entry.dueAt).getTime() <= now.getTime() + days * DAY_MS
      )
    return {
      totals: {
        paidThisMonth: sum(standing.filter((row) => new Date(row.paid_at as string) >= monthStart)),
        paidLast30: sum(
          standing.filter(
            (row) => new Date(row.paid_at as string).getTime() >= now.getTime() - 30 * DAY_MS
          )
        ),
        dueNext30: sum(within(30)),
        dueNext30Count: within(30).length,
        overdue: sum(upcoming.filter((entry) => entry.overdue)),
        overdueCount: upcoming.filter((entry) => entry.overdue).length,
      },
      // What waits for an employee: payments the platform sent, and refunds it reported.
      review: paid.rows
        .filter((row) => row.status === "pending" || row.refund_pending === true)
        .map((row) => this.view(row)),
      paid: paid.rows
        .filter((row) => row.status !== "pending")
        .slice(0, 500)
        .map((row) => this.view(row)),
      upcoming: upcoming.slice(0, 500),
      // The messages a person must look at (a payment for a subscription Madar does not know).
      held: (
        await this.db.query<Row>(
          `select id, event_id, type, detail, created_at from biz_billing_events
           where organization_id = $1 and status <> 'done' order by created_at desc limit 50`,
          [organizationId]
        )
      ).rows.map((row) => ({
        id: String(row.id),
        eventId: String(row.event_id),
        type: String(row.type),
        detail: row.detail ? String(row.detail) : null,
        at: iso(row.created_at) as string,
      })),
    }
  }

  // ---- Recording a payment ----

  private async insertPayment(
    organizationId: string,
    subscription: Row,
    input: {
      origin: "api" | "manual"
      externalId: string | null
      amount: number
      paidAt: Date
      method: Method
      periodStart?: Date | null
      periodEnd?: Date | null
      notes?: string | null
      userId?: string | null
    }
  ) {
    const settings = await this.settings(organizationId)
    const interval = (BILLING_INTERVALS as readonly string[]).includes(
      String(subscription.billing_interval)
    )
      ? (String(subscription.billing_interval) as Interval)
      : "month"
    // The time it covers starts where the last payment ended (else on the day it was paid).
    const last = await this.db.query<Row>(
      `select period_end from biz_payments
       where organization_id = $1 and subscription_id = $2 and status = 'paid'
         and period_end is not null
       order by period_end desc limit 1`,
      [organizationId, subscription.id]
    )
    const start =
      input.periodStart ??
      (last.rows[0]?.period_end ? new Date(last.rows[0].period_end as string) : null) ??
      (subscription.renews_at &&
      Math.abs(new Date(subscription.renews_at as string).getTime() - input.paidAt.getTime()) <
        20 * DAY_MS
        ? new Date(subscription.renews_at as string)
        : input.paidAt)
    const end = input.periodEnd ?? addMonths(start, MONTHS[interval])
    const rate = settings.vatRate / 100
    const total = settings.pricesIncludeVat
      ? input.amount
      : Math.round(input.amount * (1 + rate) * 100) / 100
    const tax = Math.round((total - total / (1 + rate)) * 100) / 100
    const id = randomUUID()
    const customer = text(subscription.customer_name) ?? "عميل"
    const plan = text(subscription.plan_name)
    // It goes in as waiting: nothing in the books, no invoice, the subscription untouched. Then
    // it is settled at once -- unless the company has its payments looked at first, and this one
    // came from its platform (a payment a person writes down is already that person's word).
    await this.db.query(
      `insert into biz_payments (id, organization_id, origin, external_id, subscription_id,
         lead_id, customer_name, plan_name, amount, tax, method, status, paid_at, period_start,
         period_end, notes, created_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', $12, $13, $14, $15, $16,
         $17)`,
      [
        id,
        organizationId,
        input.origin,
        input.externalId,
        subscription.id,
        subscription.lead_id ?? null,
        customer,
        plan,
        total,
        tax,
        input.method,
        input.paidAt,
        day(start),
        day(end),
        input.notes ?? null,
        input.userId ?? null,
        this.now(),
      ]
    )
    if (!(settings.reviewFirst && input.origin === "api")) {
      await this.settle(organizationId, id, input.userId ?? null)
    }
    return id
  }

  private async subscription(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_subscriptions where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    return found.rows[0] ?? null
  }

  // A waiting payment becomes a payment: its tax invoice is issued (if the company chose that),
  // how its revenue is earned is fixed on it, the books may read it, and its subscription runs
  // on from where it ends. Only one caller wins a payment, so two approvals at once do it once.
  private async settle(organizationId: string, id: string, userId: string | null) {
    const claimed = await this.db.query<Row>(
      `update biz_payments set status = 'paid', reviewed_by = $3, reviewed_at = $4
       where organization_id = $1 and id = $2 and status = 'pending'
       returning *`,
      [organizationId, id, userId, this.now()]
    )
    const row = claimed.rows[0]
    if (!row) return
    const settings = await this.settings(organizationId)
    const subscription = row.subscription_id
      ? await this.subscription(organizationId, String(row.subscription_id))
      : null
    const interval = (BILLING_INTERVALS as readonly string[]).includes(
      String(subscription?.billing_interval)
    )
      ? (String(subscription?.billing_interval) as Interval)
      : "month"
    const total = Number(row.amount)
    const tax = Number(row.tax)
    let invoiceId: string | null = null
    let invoiceError: string | null = null
    if (settings.autoInvoice) {
      if (!this.deps.invoices) {
        invoiceError = "الفواتير الضريبية غير مفعّلة على هذا الحساب"
      } else {
        try {
          invoiceId = await this.deps.invoices.issuePaid(organizationId, {
            customerName: text(row.customer_name) ?? "عميل",
            email: text(subscription?.customer_email),
            phone: text(subscription?.customer_phone),
            description:
              `اشتراك ${text(row.plan_name) ?? ""} (${day(row.period_start)} إلى ${day(row.period_end)})`.replace(
                /\s+/g,
                " "
              ),
            net: Math.round((total - tax) * 100) / 100,
            vatRate: settings.vatRate,
            date: new Date(row.paid_at as string).toISOString().slice(0, 10),
            method: String(row.method) as Method,
            reference: text(row.external_id, 120) ?? id.slice(0, 8),
          })
        } catch (error) {
          invoiceError = (error instanceof Error ? error.message : String(error)).slice(0, 300)
        }
      }
    }
    await this.db.query(
      `update biz_payments set spread_months = $3, invoice_id = $4, invoice_error = $5
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        settings.spreadRevenue && MONTHS[interval] > 1 ? MONTHS[interval] : 0,
        invoiceId,
        invoiceError,
      ]
    )
    // The subscription runs on: its next amount is due where this one ends.
    if (subscription && row.period_end) {
      await this.db.query(
        `update biz_subscriptions set renews_at = $3,
           status = case when status in ('past_due', 'trial') then 'active' else status end,
           updated_at = now()
         where organization_id = $1 and id = $2`,
        [organizationId, subscription.id, row.period_end]
      )
    }
  }

  // An employee looked at what the platform sent and it is right: a waiting payment is
  // settled, a waiting refund is carried out.
  async approve(organizationId: string, id: string, userId: string) {
    const found = await this.db.query<Row>(
      `select status, refund_pending from biz_payments where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const row = found.rows[0]
    if (!row) throw notFound()
    if (row.status === "pending") await this.settle(organizationId, id, userId)
    else if (row.status === "paid" && row.refund_pending === true) {
      await this.refund(organizationId, id)
    }
    return this.get(organizationId, id)
  }

  // ...or it is not: a waiting payment is kept as refused and never reaches the books, a
  // waiting refund is dropped and the payment stands.
  async reject(organizationId: string, id: string, userId: string) {
    const found = await this.db.query<Row>(
      `select status, refund_pending from biz_payments where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const row = found.rows[0]
    if (!row) throw notFound()
    if (row.status === "pending") {
      await this.db.query(
        `update biz_payments set status = 'rejected', reviewed_by = $3, reviewed_at = $4
         where organization_id = $1 and id = $2 and status = 'pending'`,
        [organizationId, id, userId, this.now()]
      )
    } else if (row.refund_pending === true) {
      await this.db.query(
        `update biz_payments set refund_pending = false where organization_id = $1 and id = $2`,
        [organizationId, id]
      )
    }
    return this.get(organizationId, id)
  }

  // A person writes a payment down against a subscription.
  async record(organizationId: string, input: z.infer<typeof paymentRecordSchema>, userId: string) {
    const subscription = await this.subscription(organizationId, input.subscriptionId)
    if (!subscription)
      throw refuse("BUSINESS_SUBSCRIPTION_NOT_FOUND", "Subscription not found.", 404)
    const id = await this.insertPayment(organizationId, subscription, {
      origin: "manual",
      externalId: null,
      amount: input.amount ?? Number(subscription.amount),
      paidAt: dateOf(input.paidAt) ?? this.now(),
      method: input.method,
      notes: input.notes ?? null,
      userId,
    })
    return this.get(organizationId, id)
  }

  async get(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_payments where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return this.view(found.rows[0])
  }

  // The money went back. Nothing is deleted: the payment stays, marked, and the books reverse it
  // (a credit note when it had a tax invoice).
  async refund(organizationId: string, id: string, at?: Date | null) {
    const found = await this.db.query<Row>(
      `select * from biz_payments where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const row = found.rows[0]
    if (!row) throw notFound()
    // Only a payment that stands can go back (not one still waiting, refused or already back).
    if (row.status !== "paid") return this.view(row)
    const when = at ?? this.now()
    let creditNoteId: string | null = null
    if (row.invoice_id && this.deps.invoices) {
      try {
        creditNoteId = await this.deps.invoices.credit(
          organizationId,
          String(row.invoice_id),
          when.toISOString().slice(0, 10)
        )
      } catch (error) {
        console.error("business.billing_credit_note_failed", error)
      }
    }
    await this.db.query(
      `update biz_payments set status = 'refunded', refunded_at = $3, credit_note_id = $4,
         refund_pending = false
       where organization_id = $1 and id = $2`,
      [organizationId, id, when, creditNoteId]
    )
    // The time it covered is not paid for any more.
    if (row.subscription_id && row.period_start) {
      await this.db.query(
        `update biz_subscriptions set renews_at = $3, updated_at = now()
         where organization_id = $1 and id = $2`,
        [organizationId, row.subscription_id, row.period_start]
      )
    }
    return this.get(organizationId, id)
  }

  // ---- The billing address ----

  // The company whose secret key this is (null: no such key).
  async organizationOf(key: string): Promise<string | null> {
    if (!/^mbs_[0-9a-f]{48}$/.test(key)) return null
    const found = await this.db.query<{ organization_id: string }>(
      `select organization_id from biz_billing_settings where api_key_hash = $1`,
      [hashKey(key)]
    )
    return found.rows[0]?.organization_id ?? null
  }

  private async subscriptionByRef(organizationId: string, ref: string | null) {
    if (!ref) return null
    const found = await this.db.query<Row>(
      `select * from biz_subscriptions
       where organization_id = $1 and origin = 'api' and external_id = $2`,
      [organizationId, ref]
    )
    return found.rows[0] ?? null
  }

  private async leadFor(organizationId: string, phone: string | null, email: string | null) {
    const phoneValue = phoneKey(phone)
    const emailValue = emailKey(email)
    if (!phoneValue && !emailValue) return null
    const found = await this.db.query<{ id: string }>(
      `select id from biz_leads where organization_id = $1
         and (($2::text is not null and phone_key = $2) or ($3::text is not null and email_key = $3))
       order by lead_at limit 1`,
      [organizationId, phoneValue, emailValue]
    )
    return found.rows[0]?.id ?? null
  }

  // Adds the subscription the message describes, or brings the one already known up to date.
  private async upsertSubscription(organizationId: string, data: Record<string, unknown>) {
    const ref = text(data.subscription_id ?? data.id, 120)
    if (!ref) return null
    const person = (
      data.customer && typeof data.customer === "object" ? data.customer : {}
    ) as Record<string, unknown>
    const name = text(person.name ?? data.customer_name)
    const phone = text(person.phone ?? data.customer_phone, 40)
    const email = text(person.email ?? data.customer_email, 254)
    const known = await this.subscriptionByRef(organizationId, ref)
    const amount = amountOf(data.amount)
    const started = dateOf(data.started_at) ?? this.now()
    if (known) {
      const interval = data.interval ? intervalOf(data.interval) : String(known.billing_interval)
      await this.db.query(
        `update biz_subscriptions set customer_name = coalesce($3, customer_name),
           customer_email = coalesce($4, customer_email),
           customer_phone = coalesce($5, customer_phone), plan_name = coalesce($6, plan_name),
           amount = coalesce($7, amount), billing_interval = $8,
           renews_at = coalesce($9, renews_at),
           status = case when $10::text is not null then $10 else status end, updated_at = now()
         where organization_id = $1 and id = $2`,
        [
          organizationId,
          known.id,
          name,
          email,
          phone,
          text(data.plan, 160),
          amount,
          interval,
          dateOf(data.next_payment_at),
          ["trial", "active", "past_due", "paused"].includes(String(data.status))
            ? String(data.status)
            : null,
        ]
      )
      return this.subscriptionByRef(organizationId, ref)
    }
    if (!name || amount === null) return null
    const interval = intervalOf(data.interval)
    await this.db.query(
      `insert into biz_subscriptions (id, organization_id, origin, external_id, lead_id,
         customer_name, customer_email, customer_phone, plan_name, amount, billing_interval,
         status, started_at, renews_at)
       values ($1, $2, 'api', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        randomUUID(),
        organizationId,
        ref,
        await this.leadFor(organizationId, phone, email),
        name,
        email,
        phone,
        text(data.plan, 160),
        amount,
        interval,
        ["trial", "active", "past_due", "paused"].includes(String(data.status))
          ? String(data.status)
          : "active",
        started,
        dateOf(data.next_payment_at) ?? addMonths(started, MONTHS[interval]),
      ]
    )
    return this.subscriptionByRef(organizationId, ref)
  }

  // One message from the company's platform. Taken in once: the same id again changes nothing.
  async ingest(organizationId: string, event: z.infer<typeof billingEventSchema>) {
    const seen = await this.db.query<Row>(
      `select status, detail from biz_billing_events where organization_id = $1 and event_id = $2`,
      [organizationId, event.id]
    )
    if (seen.rows[0]) {
      return { status: String(seen.rows[0].status), duplicate: true, detail: seen.rows[0].detail }
    }
    let status: "done" | "held" | "error" = "done"
    let detail: string | null = null
    const hold = (why: string) => {
      status = "held"
      detail = why
    }
    try {
      const data = event.data
      if (event.type === "subscription.created" || event.type === "subscription.updated") {
        if (!(await this.upsertSubscription(organizationId, data))) {
          hold("ينقص الاشتراك رقمه أو اسم العميل أو المبلغ")
        }
      } else if (event.type === "subscription.cancelled") {
        const known = await this.subscriptionByRef(
          organizationId,
          text(data.subscription_id ?? data.id, 120)
        )
        if (!known) hold("لا يوجد اشتراك بهذا الرقم")
        else {
          await this.db.query(
            `update biz_subscriptions set status = 'cancelled', cancelled_at = $3,
               cancel_reason = $4, updated_at = now()
             where organization_id = $1 and id = $2`,
            [
              organizationId,
              known.id,
              dateOf(data.cancelled_at ?? data.at) ?? this.now(),
              text(data.reason, 300),
            ]
          )
        }
      } else if (event.type === "payment.succeeded") {
        const ref = text(data.payment_id, 120) ?? event.id
        const amount = amountOf(data.amount)
        // The subscription it pays: the one known, or made from what the message carries.
        const subscription =
          (await this.subscriptionByRef(organizationId, text(data.subscription_id, 120))) ??
          (await this.upsertSubscription(organizationId, data))
        const twin = await this.db.query(
          `select id from biz_payments where organization_id = $1 and external_id = $2`,
          [organizationId, ref]
        )
        if (twin.rows[0]) detail = "الدفعة مسجلة من قبل"
        else if (!subscription) hold("دفعة لاشتراك غير معروف")
        else if (amount === null) hold("دفعة بلا مبلغ")
        else {
          await this.insertPayment(organizationId, subscription, {
            origin: "api",
            externalId: ref,
            amount,
            paidAt: dateOf(data.paid_at) ?? this.now(),
            method: methodOf(data.method),
            periodStart: dateOf(data.period_start),
            periodEnd: dateOf(data.period_end),
          })
        }
      } else if (event.type === "payment.refunded") {
        const found = await this.db.query<{ id: string }>(
          `select id from biz_payments where organization_id = $1 and external_id = $2`,
          [organizationId, text(data.payment_id, 120)]
        )
        if (!found.rows[0]) hold("استرداد لدفعة غير معروفة")
        else if ((await this.settings(organizationId)).reviewFirst) {
          // Looked at first: the payment stands until an employee says the refund is right.
          await this.db.query(
            `update biz_payments set refund_pending = true
             where organization_id = $1 and id = $2 and status = 'paid'`,
            [organizationId, found.rows[0].id]
          )
          // A payment still waiting that was refunded is simply not a payment.
          await this.db.query(
            `update biz_payments set status = 'rejected', reviewed_at = $3
             where organization_id = $1 and id = $2 and status = 'pending'`,
            [organizationId, found.rows[0].id, this.now()]
          )
        } else {
          await this.refund(organizationId, found.rows[0].id, dateOf(data.refunded_at ?? data.at))
        }
      } else {
        hold("نوع رسالة غير معروف")
      }
    } catch (error) {
      status = "error"
      detail = (error instanceof Error ? error.message : String(error)).slice(0, 300)
      console.error("business.billing_event_failed", error)
    }
    await this.db
      .query(
        `insert into biz_billing_events (id, organization_id, event_id, type, status, detail,
           payload, created_at)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          randomUUID(),
          organizationId,
          event.id,
          event.type.slice(0, 40),
          status,
          detail,
          // Too long to keep whole: kept empty, never cut (a cut text is not JSON any more).
          JSON.stringify(event.data).length <= 8_000 ? JSON.stringify(event.data) : "{}",
          this.now(),
        ]
      )
      .catch(() => undefined)
    return { status, duplicate: false, detail }
  }

  // A person looked at a held message and it needs nothing more.
  async dismiss(organizationId: string, id: string) {
    await this.db.query(
      `update biz_billing_events set status = 'done' where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    return { ok: true }
  }
}
