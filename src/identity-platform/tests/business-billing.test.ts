// @vitest-environment node

// Madar Business: the payments of subscriptions (business/billing.ts) and what the books make
// of them (accounting/sources.ts). The company's platform sends what happened to the billing
// address, once each; a person writes a payment down; «القادم» is each running subscription's
// next amounts; and a payment reaches the books as an entry, as a tax invoice, or spread over
// its months, as the company chose.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { loadDocuments } from "../accounting/sources"
import { BusinessBillingService } from "../business/billing"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const other = "20000000-0000-0000-0000-000000000002"
const user = "10000000-0000-0000-0000-000000000001"
const DAY = 24 * 60 * 60_000
let database: PostgresDatabase
let billing: BusinessBillingService
let now = new Date("2026-12-26T09:00:00Z")
let invoices: Array<{ net: number; reference: string }>
let credits: string[]
let failInvoices = false

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@fresh.test', 'h', 'ريم', now())`,
    [user]
  )
  for (const id of [org, other]) {
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, 'توصيل فريش', $2, 'active', $3::jsonb)`,
      [id, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
    )
  }
  now = new Date("2026-12-26T09:00:00Z")
  invoices = []
  credits = []
  failInvoices = false
  billing = new BusinessBillingService(database, {
    now: () => now,
    invoices: {
      issuePaid: async (_organizationId, input) => {
        if (failInvoices) throw new Error("ZATCA device is not set up.")
        invoices.push({ net: input.net, reference: input.reference })
        return "30000000-0000-0000-0000-00000000000" + invoices.length
      },
      credit: async (_organizationId, invoiceId) => {
        credits.push(invoiceId)
        return "40000000-0000-0000-0000-000000000001"
      },
    },
  })
})

afterEach(async () => {
  await database.end()
})

const started = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `evt_start_${id}`,
  type: "subscription.created",
  data: {
    subscription_id: id,
    customer: { name: "سارة الحربي", phone: "0551234567", email: "sara@example.com" },
    plan: "الباقة الذهبية",
    amount: 345,
    interval: "month",
    started_at: "2026-12-26T08:00:00Z",
    ...extra,
  },
})
const paid = (id: string, subscription: string, extra: Record<string, unknown> = {}) => ({
  id: `evt_${id}`,
  type: "payment.succeeded",
  data: { payment_id: id, subscription_id: subscription, amount: 345, method: "mada", ...extra },
})
const balanced = (lines: Array<{ debit: number; credit: number }>) =>
  lines.reduce((sum, line) => sum + line.debit - line.credit, 0) === 0

describe("the billing address", () => {
  it("names the company by its secret key, and a new key ends the old one", async () => {
    const first = await billing.newKey(org)
    expect(first.key).toMatch(/^mbs_[0-9a-f]{48}$/)
    expect(first.keyHint).toBe(first.key.slice(-4))
    expect(await billing.organizationOf(first.key)).toBe(org)
    // The key is not kept as written.
    const kept = await database.query<{ api_key_hash: string }>(
      `select api_key_hash from biz_billing_settings where organization_id = $1`,
      [org]
    )
    expect(kept.rows[0].api_key_hash).not.toContain(first.key.slice(4))
    const second = await billing.newKey(org)
    expect(await billing.organizationOf(first.key)).toBeNull()
    expect(await billing.organizationOf(second.key)).toBe(org)
    expect(await billing.organizationOf("mbs_nothing")).toBeNull()
  })

  it("takes a subscription and its payments in once each, and holds what it cannot place", async () => {
    expect(await billing.ingest(org, started("sub_1"))).toMatchObject({ status: "done" })
    expect(await billing.ingest(org, paid("pay_1", "sub_1"))).toMatchObject({ status: "done" })
    // The same message again, and the same payment under another message: nothing doubles.
    expect(await billing.ingest(org, paid("pay_1", "sub_1"))).toMatchObject({ duplicate: true })
    await billing.ingest(org, { ...paid("pay_1", "sub_1"), id: "evt_again" })
    const page = await billing.overview(org)
    expect(page.paid).toHaveLength(1)
    // 345 with VAT inside it: 45 of it is VAT.
    expect(page.paid[0]).toMatchObject({
      customer: "سارة الحربي",
      plan: "الباقة الذهبية",
      amount: 345,
      tax: 45,
      method: "card",
      status: "paid",
      periodStart: "2026-12-26",
      periodEnd: "2027-01-26",
      origin: "api",
    })
    expect(page.totals).toMatchObject({ paidThisMonth: 345, overdueCount: 0 })
    // The next amount is due where the paid time ends.
    expect(page.upcoming[0]).toMatchObject({ amount: 345, overdue: false })
    expect(page.upcoming[0].dueAt.slice(0, 10)).toBe("2027-01-26")

    // A payment for a subscription nobody told Madar about waits for a person.
    expect(await billing.ingest(org, paid("pay_9", "sub_unknown"))).toMatchObject({
      status: "held",
    })
    expect((await billing.overview(org)).held).toHaveLength(1)
    // Unless the message itself says whose it is: then the subscription is made from it.
    now = new Date(now.getTime() + 60_000)
    await billing.ingest(
      org,
      paid("pay_10", "sub_2", {
        customer: { name: "خالد المطيري" },
        plan: "الفضية",
        interval: "year",
        amount: 1150,
      })
    )
    const again = await billing.overview(org)
    expect(again.paid).toHaveLength(2)
    expect(again.paid[0]).toMatchObject({ customer: "خالد المطيري", periodEnd: "2027-12-26" })
    // Another company sees none of it.
    expect((await billing.overview(other)).paid).toHaveLength(0)
  })

  it("turns late once its day passes, and a refund gives the time back", async () => {
    await billing.ingest(org, started("sub_1"))
    await billing.ingest(org, paid("pay_1", "sub_1"))
    now = new Date("2027-01-30T09:00:00Z")
    const late = await billing.overview(org)
    expect(late.upcoming[0]).toMatchObject({ overdue: true, daysLate: 4 })
    expect(late.totals).toMatchObject({ overdue: 345, overdueCount: 1 })
    // Written down by a person: it covers from where the last one ended.
    const subscriptionId = late.upcoming[0].subscriptionId
    const recorded = await billing.record(org, { subscriptionId, method: "bank" }, user)
    expect(recorded).toMatchObject({ amount: 345, periodStart: "2027-01-26", origin: "manual" })
    expect((await billing.overview(org)).totals.overdueCount).toBe(0)

    await billing.ingest(org, {
      id: "evt_refund",
      type: "payment.refunded",
      data: { payment_id: "pay_1" },
    })
    const page = await billing.overview(org)
    expect(page.paid.find((payment) => payment.reference === "pay_1")).toMatchObject({
      status: "refunded",
    })
    await billing.ingest(org, {
      id: "evt_end",
      type: "subscription.cancelled",
      data: { subscription_id: "sub_1", reason: "لم يعد يحتاجها" },
    })
    expect((await billing.overview(org)).upcoming).toHaveLength(0)
  })

  it("does not call an old list of subscriptions late before any payment is on record", async () => {
    await database.query(
      `insert into biz_subscriptions (id, organization_id, customer_name, plan_name, amount,
         billing_interval, status, started_at, renews_at)
       values ($1, $2, 'عميل قديم', 'شهرية', 200, 'month', 'active', $3, $4)`,
      [
        "50000000-0000-0000-0000-000000000001",
        org,
        new Date(now.getTime() - 200 * DAY),
        new Date(now.getTime() - 170 * DAY),
      ]
    )
    const page = await billing.overview(org)
    expect(page.totals.overdueCount).toBe(0)
    expect(page.upcoming.length).toBeGreaterThan(0)
    expect(new Date(page.upcoming[0].dueAt).getTime()).toBeGreaterThan(now.getTime() - 2 * DAY)
  })
})

describe("looked at by an employee first", () => {
  const settle = { autoInvoice: true, spreadRevenue: false, vatRate: 15, pricesIncludeVat: true }
  const posted = async () =>
    (await loadDocuments(database, org, null)).documents.filter((document) =>
      document.type.startsWith("subscription_")
    )

  it("keeps what the platform sends out of the books until it is approved", async () => {
    await billing.saveSettings(org, { ...settle, reviewFirst: true })
    await billing.ingest(org, started("sub_1"))
    await billing.ingest(org, paid("pay_1", "sub_1"))
    await billing.ingest(org, paid("pay_2", "sub_1"))
    let page = await billing.overview(org)
    // Waiting: not paid, no invoice, nothing in the books, and its month still due.
    expect(page.review.map((payment) => payment.status)).toEqual(["pending", "pending"])
    expect(page.paid).toHaveLength(0)
    expect(page.totals.paidThisMonth).toBe(0)
    expect(invoices).toHaveLength(0)
    expect(await posted()).toHaveLength(0)
    expect(page.upcoming[0].dueAt.slice(0, 10)).toBe("2027-01-26")

    const [first, second] = page.review
    const approved = await billing.approve(org, second.id, user)
    expect(approved).toMatchObject({ status: "paid" })
    expect(approved.invoiceId).not.toBeNull()
    // Approving twice does it once.
    await billing.approve(org, second.id, user)
    expect(invoices).toHaveLength(1)
    const refused = await billing.reject(org, first.id, user)
    expect(refused).toMatchObject({ status: "rejected", invoiceId: null })
    page = await billing.overview(org)
    expect(page.review).toHaveLength(0)
    expect(page.totals.paidThisMonth).toBe(345)
    expect(page.paid.map((payment) => payment.status).sort()).toEqual(["paid", "rejected"])
    // A refused payment cannot be approved afterwards, nor refunded.
    expect(await billing.approve(org, first.id, user)).toMatchObject({ status: "rejected" })
    expect(await billing.refund(org, first.id)).toMatchObject({ status: "rejected" })
  })

  it("holds a refund the platform reports until an employee agrees, and lets a hand-written payment through", async () => {
    await billing.saveSettings(org, { ...settle, autoInvoice: false })
    await billing.ingest(org, started("sub_1"))
    await billing.ingest(org, paid("pay_1", "sub_1"))
    await billing.saveSettings(org, { ...settle, autoInvoice: false, reviewFirst: true })
    await billing.ingest(org, {
      id: "evt_refund",
      type: "payment.refunded",
      data: { payment_id: "pay_1" },
    })
    let page = await billing.overview(org)
    expect(page.review).toMatchObject([{ status: "paid", refundPending: true }])
    expect((await posted()).map((document) => document.type)).toEqual(["subscription_payment"])
    // Refused: the payment stands.
    await billing.reject(org, page.review[0].id, user)
    expect((await billing.overview(org)).review).toHaveLength(0)
    // Reported again and agreed: it goes back.
    await billing.ingest(org, {
      id: "evt_refund_2",
      type: "payment.refunded",
      data: { payment_id: "pay_1" },
    })
    page = await billing.overview(org)
    expect(await billing.approve(org, page.review[0].id, user)).toMatchObject({
      status: "refunded",
      refundPending: false,
    })
    expect((await posted()).map((document) => document.type)).toEqual([
      "subscription_payment",
      "subscription_refund",
    ])
    // What an employee writes down is already an employee's word.
    const subscriptionId = (await billing.overview(org)).upcoming[0].subscriptionId
    expect(await billing.record(org, { subscriptionId, method: "cash" }, user)).toMatchObject({
      status: "paid",
    })
  })
})

describe("what the books make of a payment", () => {
  const documents = async () => {
    const loaded = await loadDocuments(database, org, null)
    return loaded.documents
      .filter((document) => document.type.startsWith("subscription_"))
      .map((document) => ({ type: document.type, id: document.id, entry: document.build(null) }))
  }

  it("books the money, the revenue and its VAT, and reverses a refund", async () => {
    await billing.ingest(org, started("sub_1"))
    await billing.ingest(org, paid("pay_1", "sub_1"))
    let posted = await documents()
    expect(posted.map((document) => document.type)).toEqual(["subscription_payment"])
    expect(posted[0].entry.lines).toEqual([
      { account: "card_clearing", debit: 34500, credit: 0 },
      { account: "sales", debit: 0, credit: 30000 },
      { account: "vat_output", debit: 0, credit: 4500 },
    ])
    await billing.ingest(org, {
      id: "evt_refund",
      type: "payment.refunded",
      data: { payment_id: "pay_1" },
    })
    posted = await documents()
    expect(posted.map((document) => document.type)).toEqual([
      "subscription_payment",
      "subscription_refund",
    ])
    expect(posted.every((document) => balanced(document.entry.lines))).toBe(true)
    expect(posted[1].entry.lines[0]).toMatchObject({ account: "sales_returns", debit: 30000 })
  })

  it("spreads a yearly plan over its months when the company chose to", async () => {
    await billing.saveSettings(org, {
      autoInvoice: false,
      spreadRevenue: true,
      vatRate: 15,
      pricesIncludeVat: true,
    })
    await billing.ingest(org, started("sub_y", { interval: "year", amount: 1150 }))
    await billing.ingest(org, paid("pay_y", "sub_y", { amount: 1150, method: "bank transfer" }))
    // A monthly plan has nothing to spread.
    await billing.ingest(org, started("sub_m"))
    await billing.ingest(org, paid("pay_m", "sub_m"))
    const page = await billing.overview(org)
    expect(page.paid.map((payment) => payment.spreadMonths).sort()).toEqual([0, 12])

    const posted = (await documents()).filter((document) => document.entry.reference === "pay_y")
    // The money and the VAT on the day; the revenue moved out; the first month earned today.
    expect(posted.map((document) => document.type)).toEqual([
      "subscription_payment",
      "subscription_deferral",
      "subscription_revenue",
    ])
    expect(posted[1].entry.lines).toEqual([
      { account: "sales", debit: 100000, credit: 0 },
      { account: "deferred_revenue", debit: 0, credit: 100000 },
    ])
    expect(posted[2].entry.lines[1]).toMatchObject({ account: "sales", credit: 8333 })
    expect(posted.every((document) => balanced(document.entry.lines))).toBe(true)
  })

  it("leaves a payment that has its own tax invoice to that invoice", async () => {
    await billing.saveSettings(org, {
      autoInvoice: true,
      spreadRevenue: false,
      vatRate: 15,
      pricesIncludeVat: false,
    })
    await billing.ingest(org, started("sub_1", { amount: 300 }))
    await billing.ingest(org, paid("pay_1", "sub_1", { amount: 300 }))
    // 300 before VAT: 345 is what was paid, and the invoice is for the 300.
    expect(invoices).toEqual([{ net: 300, reference: "pay_1" }])
    const first = (await billing.overview(org)).paid[0]
    expect(first).toMatchObject({ amount: 345, tax: 45, invoiceError: null })
    expect(first.invoiceId).not.toBeNull()
    expect(await documents()).toHaveLength(0)
    // Its refund is a credit note.
    await billing.refund(org, first.id)
    expect(credits).toEqual([first.invoiceId])
    expect(await documents()).toHaveLength(0)

    // When no invoice can be issued, the payment is still kept and still reaches the books.
    failInvoices = true
    now = new Date(now.getTime() + 60_000)
    await billing.ingest(org, paid("pay_2", "sub_1", { amount: 300 }))
    const second = (await billing.overview(org)).paid[0]
    expect(second).toMatchObject({ reference: "pay_2", invoiceId: null })
    expect(second.invoiceError).toContain("ZATCA")
    expect((await documents()).map((document) => document.type)).toEqual(["subscription_payment"])
  })
})
