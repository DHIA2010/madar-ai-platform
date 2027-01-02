// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- the API answers are read loosely here */
//
// The Device repair plugin (/v1/repair/*): a ticket through its stages, the price the customer
// approves, spare parts from stock on the invoice at pickup, a deposit, a device returned
// unrepaired, cancelling, the plugin switch and the report.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations, runSqlFile } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"

  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())

  await runIdentityMigrations(database, process.cwd())
  await runSqlFile(
    database,
    `${process.cwd()}/src/project-platform/migrations/001_project_core.sql`
  )

  container = createIdentityPlatform({ mode: "memory" })
  ;(container.infrastructure as { database?: PostgresDatabase }).database = database

  server = createIdentityApiServer(container)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
  await database.end()
})

async function signIn(email: string, orgName: string) {
  const registerResponse = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "VeryStrongPassword123!",
      fullName: "Invoice Test",
      organizationName: orgName,
    }),
  })
  const registration = (await registerResponse.json()) as { verificationToken: string }

  await fetch(`${baseUrl}/v1/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: registration.verificationToken }),
  })

  const loginResponse = await fetch(`${baseUrl}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "VeryStrongPassword123!" }),
  })
  const login = (await loginResponse.json()) as { session: { accessToken: string } }
  const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)

  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Invoice Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"posEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )

  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }

  const token = login.session.accessToken
  // A sale can only use a payment method the branch has actually turned on (see
  // POS_INVOICE_INVALID_PAYMENT_METHOD) -- every catalogue entry defaults to disabled, so "cash"
  // is enabled here for every signed-in actor rather than repeating this in each test.
  await fetch(`${baseUrl}/v1/pos/payment-methods/cash`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true, feePercent: 0, merchantId: null, apiKey: null }),
  })

  // The Device repair plugin, switched on (it is off until the business turns it on).
  await fetch(`${baseUrl}/v1/plugins/repair`, {
    method: "PUT",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true }),
  })

  return { token, actor }
}

function authHeaders(token: string) {
  return { "content-type": "application/json", authorization: `Bearer ${token}` }
}

async function call(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: authHeaders(token),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any }
}

// A screen in stock: 115 SAR with VAT, 10 in stock.
async function seedPart(organizationId: string, workspaceId: string | null) {
  const id = randomUUID()
  await database.query(
    `insert into products
       (id, organization_id, workspace_id, product_type, name, sku, status, stock_quantity,
        cost_price, sell_price, price_includes_tax)
     values ($1, $2, $3, 'simple', 'شاشة iPhone 13', $4, 'active', 10, 60, 115, true)`,
    [id, organizationId, workspaceId, `SKU-${id.slice(0, 8)}`]
  )
  return id
}

async function stockOf(id: string) {
  const result = await database.query<{ stock_quantity: string }>(
    `select stock_quantity from products where id = $1`,
    [id]
  )
  return Number(result.rows[0].stock_quantity)
}

const intake = {
  customerName: "خالد",
  customerPhone: "0551230009",
  deviceType: "phone",
  brand: "Apple",
  model: "iPhone 13",
  serialNumber: "356789104512345",
  passcode: "1234",
  accessories: ["شاحن", "كفر"],
  deviceCondition: "خدش خفيف في الظهر",
  issue: "الشاشة مكسورة واللمس لا يعمل",
  faultType: "screen",
  estimate: 300,
}

describe("device repair", () => {
  it("is refused while the plugin is off", async () => {
    const { token } = await signIn("repair-off@example.com", "Repair Off")
    await call(token, "PUT", "/v1/plugins/repair", { enabled: false })
    const refused = await call(token, "GET", "/v1/repair/tickets")
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe("REPAIR_PLUGIN_OFF")
    const plugins = (await call(token, "GET", "/v1/plugins")).body.items
    expect(plugins.map((plugin: any) => plugin.id)).toEqual([
      "laundry",
      "repair",
      "delivery",
      "autoparts",
    ])
  })

  it("takes in a device without a problem description", async () => {
    const { token } = await signIn("repair-no-issue@example.com", "Repair No Issue")
    const withoutIssue: Partial<typeof intake> = { ...intake }
    delete withoutIssue.issue
    const created = await call(token, "POST", "/v1/repair/tickets", withoutIssue)
    expect(created.status).toBe(201)
    expect(created.body.issue).toBe("")
  })

  it("takes a device through checking, approval and repair, and invoices the parts at pickup", async () => {
    const { token, actor } = await signIn("repair-flow@example.com", "Repair Flow")
    const partId = await seedPart(actor.organizationId, actor.workspaceId ?? null)

    const created = await call(token, "POST", "/v1/repair/tickets", intake)
    expect(created.status).toBe(201)
    const ticket = created.body
    expect(ticket).toMatchObject({
      status: "received",
      deviceType: "phone",
      brand: "Apple",
      model: "iPhone 13",
      passcode: "1234",
      accessories: ["شاحن", "كفر"],
      estimate: 300,
      total: 0,
      approvalStatus: "none",
      paid: false,
    })
    expect(ticket.ticketNumber).toMatch(/^REP-\d{5}$/)
    expect(ticket.customerId).toBeTruthy()
    expect(ticket.promisedAt).toBeTruthy()
    expect(ticket.whatsapp.received).toContain("https://wa.me/966551230009")

    const checking = await call(token, "POST", `/v1/repair/tickets/${ticket.id}/status`, {
      status: "diagnosing",
    })
    expect(checking.body.status).toBe("diagnosing")

    const part = await call(token, "POST", `/v1/repair/tickets/${ticket.id}/parts`, {
      productId: partId,
      quantity: 1,
    })
    expect(part.status).toBe(201)
    expect(part.body.parts).toEqual([
      expect.objectContaining({ productId: partId, name: "شاشة iPhone 13", unitPrice: 115 }),
    ])

    const quoted = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/quote`, {
        diagnosis: "تبديل الشاشة",
        laborAmount: 115,
        requestApproval: true,
      })
    ).body
    expect(quoted).toMatchObject({
      status: "awaiting_approval",
      approvalStatus: "pending",
      laborAmount: 115,
      partsTotal: 115,
      total: 230,
      due: 230,
    })
    expect(decodeURIComponent(quoted.whatsapp.approval)).toContain("230.00")

    const approved = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/approve`, { via: "whatsapp" })
    ).body
    expect(approved).toMatchObject({
      status: "repairing",
      approvalStatus: "approved",
      approvalVia: "whatsapp",
    })

    const ready = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/status`, { status: "ready" })
    ).body
    expect(ready.status).toBe("ready")
    expect(ready.readyAt).toBeTruthy()

    // Collecting needs a payment method for what is owed.
    const unpaid = await call(token, "POST", `/v1/repair/tickets/${ticket.id}/collect`, {})
    expect(unpaid.status).toBe(400)
    expect(unpaid.body.code).toBe("REPAIR_PAYMENT_REQUIRED")

    const done = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/collect`, {
        paymentMethodCode: "cash",
      })
    ).body
    expect(done).toMatchObject({ status: "delivered", paid: true, due: 0, warrantyDays: 30 })
    expect(done.invoiceNumber).toMatch(/^INV-/)
    expect(done.warrantyUntil).toBeTruthy()
    const invoice = (await call(token, "GET", "/v1/pos/invoices")).body.items.find(
      (entry: any) => entry.invoiceNumber === done.invoiceNumber
    )
    expect(invoice.totalAmount).toBe(230)
    expect(invoice.items.map((item: any) => item.productName)).toEqual([
      "صيانة Apple iPhone 13",
      "شاشة iPhone 13",
    ])
    // The screen left the branch's stock with the invoice.
    expect(await stockOf(partId)).toBe(9)

    // Collecting twice changes nothing; a closed ticket takes no more parts.
    const again = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/collect`, {
        paymentMethodCode: "cash",
      })
    ).body
    expect(again.invoiceNumber).toBe(done.invoiceNumber)
    const late = await call(token, "POST", `/v1/repair/tickets/${ticket.id}/parts`, {
      name: "غطاء",
      quantity: 1,
      unitPrice: 10,
    })
    expect(late.status).toBe(409)
  })

  it("puts a deposit on the customer's account and uses it on the invoice at pickup", async () => {
    const { token } = await signIn("repair-deposit@example.com", "Repair Deposit")
    const created = (
      await call(token, "POST", "/v1/repair/tickets", {
        ...intake,
        deposit: { amount: 50, paymentMethodCode: "cash" },
      })
    ).body
    expect(created.depositAmount).toBe(50)
    expect(
      (await call(token, "GET", `/v1/customers/${created.customerId}`)).body.accountBalance
    ).toBe(50)

    await call(token, "POST", `/v1/repair/tickets/${created.id}/parts`, {
      name: "بطارية",
      quantity: 1,
      unitPrice: 150,
    })
    await call(token, "POST", `/v1/repair/tickets/${created.id}/quote`, {
      laborAmount: 50,
      requestApproval: false,
    })
    const done = (
      await call(token, "POST", `/v1/repair/tickets/${created.id}/collect`, {
        paymentMethodCode: "cash",
      })
    ).body
    const invoice = (await call(token, "GET", "/v1/pos/invoices")).body.items.find(
      (entry: any) => entry.invoiceNumber === done.invoiceNumber
    )
    expect(invoice.totalAmount).toBe(200)
    expect(invoice.payments).toEqual([
      expect.objectContaining({ paymentMethodCode: "customer_wallet", amount: 50 }),
      expect.objectContaining({ paymentMethodCode: "cash", amount: 150 }),
    ])
    expect(
      (await call(token, "GET", `/v1/customers/${created.customerId}`)).body.accountBalance
    ).toBe(0)
  })

  it("returns a declined device for a check fee only, with no warranty", async () => {
    const { token } = await signIn("repair-declined@example.com", "Repair Declined")
    const created = (await call(token, "POST", "/v1/repair/tickets", intake)).body
    await call(token, "POST", `/v1/repair/tickets/${created.id}/parts`, {
      name: "شاشة",
      quantity: 1,
      unitPrice: 300,
    })
    await call(token, "POST", `/v1/repair/tickets/${created.id}/quote`, {
      laborAmount: 100,
      requestApproval: true,
    })
    const declined = (
      await call(token, "POST", `/v1/repair/tickets/${created.id}/unrepaired`, {
        reason: "declined",
        checkFee: 30,
        via: "phone",
      })
    ).body
    expect(declined).toMatchObject({
      status: "ready",
      unrepaired: true,
      approvalStatus: "declined",
      parts: [],
      total: 30,
    })
    expect(decodeURIComponent(declined.whatsapp.ready)).toContain("دون إصلاح")
    const done = (
      await call(token, "POST", `/v1/repair/tickets/${created.id}/collect`, {
        paymentMethodCode: "cash",
      })
    ).body
    expect(done).toMatchObject({ status: "delivered", warrantyDays: 0, warrantyUntil: null })
    const invoice = (await call(token, "GET", "/v1/pos/invoices")).body.items.find(
      (entry: any) => entry.invoiceNumber === done.invoiceNumber
    )
    expect(invoice.items.map((item: any) => item.productName)).toEqual(["رسوم فحص Apple iPhone 13"])
  })

  it("cancels an open ticket, lists and searches tickets, and reports", async () => {
    const { token } = await signIn("repair-list@example.com", "Repair List")
    const first = (await call(token, "POST", "/v1/repair/tickets", intake)).body
    const second = (
      await call(token, "POST", "/v1/repair/tickets", {
        customerName: "سارة",
        customerPhone: "0551230010",
        deviceType: "laptop",
        brand: "Dell",
        issue: "لا يشحن",
        faultType: "charging",
      })
    ).body
    expect((await call(token, "POST", `/v1/repair/tickets/${second.id}/cancel`)).body.status).toBe(
      "cancelled"
    )
    const open = (await call(token, "GET", "/v1/repair/tickets?status=open")).body.items
    expect(open.map((ticket: any) => ticket.id)).toEqual([first.id])
    const found = (await call(token, "GET", "/v1/repair/tickets?search=dell")).body.items
    expect(found.map((ticket: any) => ticket.id)).toEqual([second.id])
    const byPhone = (await call(token, "GET", "/v1/repair/tickets?search=1230009")).body.items
    expect(byPhone.map((ticket: any) => ticket.id)).toEqual([first.id])

    const edited = (
      await call(token, "PATCH", `/v1/repair/tickets/${first.id}`, { color: "أسود", notes: "عاجل" })
    ).body
    expect(edited).toMatchObject({ color: "أسود", notes: "عاجل", brand: "Apple" })

    const report = (await call(token, "GET", "/v1/repair/report")).body
    expect(report).toMatchObject({ tickets: 1, open: 1, delivered: 0 })
    expect(report.byFault).toEqual([{ name: "screen", tickets: 1 }])

    const settings = (
      await call(token, "PUT", "/v1/repair/settings", { warrantyDays: 90, receiptTerms: "شروط" })
    ).body
    expect(settings).toMatchObject({ warrantyDays: 90, receiptTerms: "شروط", turnaroundDays: 3 })
  })

  it("keeps each business's own device, fault and accessory lists, with its own names", async () => {
    const { token } = await signIn("repair-lists@example.com", "Repair Lists")
    const initial = (await call(token, "GET", "/v1/repair/settings")).body
    // A business new to the add-on starts with empty lists and builds its own.
    expect(initial).toMatchObject({ deviceTypes: [], faultTypes: [], accessories: [], brands: [] })
    // No WhatsApp number of its own: the staff send the messages from WhatsApp.
    expect(initial.messageChannel).toBe("whatsapp")
    // And the page can say what automatic sending still needs.
    expect(initial.autoSend).toEqual({ subscribed: false, ownNumber: false })

    const chosen = (
      await call(token, "PUT", "/v1/repair/settings", {
        brands: ["Apple", "Canon", "Epson"],
        messageChannel: "auto",
      })
    ).body
    expect(chosen).toMatchObject({ brands: ["Apple", "Canon", "Epson"], messageChannel: "auto" })
    // Saving another setting keeps the chosen method.
    expect(
      (await call(token, "PUT", "/v1/repair/settings", { warrantyDays: 7 })).body.messageChannel
    ).toBe("auto")
    expect(
      (await call(token, "PUT", "/v1/repair/settings", { messageChannel: "sms" })).status
    ).toBe(400)

    // The business's saved parts: one per name, the last price wins.
    expect(initial.savedParts).toEqual([])
    const parts = (
      await call(token, "PUT", "/v1/repair/settings", {
        savedParts: [
          { name: "شاشة iPhone 13", price: 400 },
          { name: "بطارية S22", price: 160 },
          { name: " شاشة iphone 13 ", price: 450 },
        ],
      })
    ).body.savedParts
    expect(parts).toEqual([
      { name: "بطارية S22", price: 160 },
      { name: "شاشة iphone 13", price: 450 },
    ])

    const saved = (
      await call(token, "PUT", "/v1/repair/settings", {
        deviceTypes: ["phone", "طابعة", " طابعة ", "ماكينة قهوة"],
        faultTypes: ["screen", "سوفت وير آيفون"],
      })
    ).body
    // Trimmed and without repeats; the other settings and lists stay.
    expect(saved.deviceTypes).toEqual(["phone", "طابعة", "ماكينة قهوة"])
    expect(saved.faultTypes).toEqual(["screen", "سوفت وير آيفون"])
    expect(saved.accessories).toEqual(initial.accessories)
    expect(saved.turnaroundDays).toBe(3)

    const ticket = (
      await call(token, "POST", "/v1/repair/tickets", {
        customerName: "منى",
        customerPhone: "0551230020",
        deviceType: "ماكينة قهوة",
        issue: "لا تسخّن",
        faultType: "سوفت وير آيفون",
      })
    ).body
    expect(ticket).toMatchObject({ deviceType: "ماكينة قهوة", faultType: "سوفت وير آيفون" })
    // A ticket without a brand or model is named by its type in the customer's message.
    expect(decodeURIComponent(ticket.whatsapp.received)).toContain("ماكينة قهوة")

    const report = (await call(token, "GET", "/v1/repair/report")).body
    expect(report.byDevice).toEqual([{ name: "ماكينة قهوة", tickets: 1 }])
  })

  it("finds the business's customers by name or mobile, and links a picked one to the ticket", async () => {
    const { token } = await signIn("repair-customers@example.com", "Repair Customers")
    const customer = (
      await call(token, "POST", "/v1/customers", { name: "عبدالله الحربي", phone: "+966551230030" })
    ).body
    expect(customer.id).toBeTruthy()

    const byName = (await call(token, "GET", "/v1/repair/customers?search=الحربي")).body.items
    expect(byName).toEqual([{ id: customer.id, name: "عبدالله الحربي", phone: "+966551230030" }])
    // Typed the local way, it still finds the number saved with +966.
    const byPhone = (await call(token, "GET", "/v1/repair/customers?search=0551230030")).body.items
    expect(byPhone.map((entry: any) => entry.id)).toEqual([customer.id])
    expect((await call(token, "GET", "/v1/repair/customers?search=زياد")).body.items).toEqual([])
    // Nothing typed: the customers to pick from.
    const all = (await call(token, "GET", "/v1/repair/customers?search=")).body.items
    expect(all.map((entry: any) => entry.id)).toContain(customer.id)

    const ticket = (
      await call(token, "POST", "/v1/repair/tickets", {
        customerId: customer.id,
        deviceType: "phone",
        issue: "البطارية",
      })
    ).body
    expect(ticket).toMatchObject({
      customerId: customer.id,
      customerName: "عبدالله الحربي",
      customerPhone: "+966551230030",
    })

    // A new customer typed at intake is added to the customers app.
    const fresh = (
      await call(token, "POST", "/v1/repair/tickets", {
        customerName: "ريم",
        customerPhone: "0551230031",
        deviceType: "phone",
        issue: "الشاشة",
      })
    ).body
    const listed = (await call(token, "GET", "/v1/repair/customers?search=ريم")).body.items
    expect(listed.map((entry: any) => entry.id)).toEqual([fresh.customerId])
  })

  it("lets the customer approve or decline the repair price from their own link", async () => {
    const { token } = await signIn("repair-link@example.com", "Repair Link")
    const open = async (link: string, init?: RequestInit) => {
      // The customer's link: no sign-in.
      const response = await fetch(`${baseUrl}/v1/public/repair/${link}${init ? "/respond" : ""}`, {
        ...init,
        headers: { "content-type": "application/json" },
      })
      return { status: response.status, body: (await response.json()) as any }
    }

    const ticket = (await call(token, "POST", "/v1/repair/tickets", intake)).body
    const quoted = (
      await call(token, "POST", `/v1/repair/tickets/${ticket.id}/quote`, {
        diagnosis: "تبديل الشاشة",
        laborAmount: 250,
        requestApproval: true,
      })
    ).body
    expect(quoted.approvalUrl).toMatch(/\/rp\/[\w-]{20,}$/)
    // The approval message the staff send from WhatsApp carries the link.
    expect(decodeURIComponent(quoted.whatsapp.approval)).toContain(quoted.approvalUrl)
    const link = quoted.approvalUrl.split("/rp/")[1]
    // The same link every time.
    expect((await call(token, "GET", `/v1/repair/tickets/${ticket.id}`)).body.approvalUrl).toBe(
      quoted.approvalUrl
    )

    const view = await open(link)
    expect(view.status).toBe(200)
    expect(view.body).toMatchObject({
      ticketNumber: ticket.ticketNumber,
      device: "Apple iPhone 13",
      diagnosis: "تبديل الشاشة",
      laborAmount: 250,
      total: 250,
      canRespond: true,
      approvalStatus: "pending",
    })
    // Nothing internal reaches the customer.
    expect(view.body.passcode).toBeUndefined()
    expect(view.body.notes).toBeUndefined()

    const approved = await open(link, {
      method: "POST",
      body: JSON.stringify({ action: "approve" }),
    })
    expect(approved.body).toMatchObject({
      approvalStatus: "approved",
      approvalVia: "link",
      status: "repairing",
      canRespond: false,
    })
    const after = (await call(token, "GET", `/v1/repair/tickets/${ticket.id}`)).body
    expect(after).toMatchObject({ status: "repairing", approvalVia: "link" })
    // Answered once.
    expect(
      (await open(link, { method: "POST", body: JSON.stringify({ action: "decline" }) })).status
    ).toBe(409)

    // Another ticket, declined with a reason: marked, and left for the staff to hand back.
    const second = (await call(token, "POST", "/v1/repair/tickets", intake)).body
    const secondQuote = (
      await call(token, "POST", `/v1/repair/tickets/${second.id}/quote`, {
        laborAmount: 400,
        requestApproval: true,
      })
    ).body
    const declined = await open(secondQuote.approvalUrl.split("/rp/")[1], {
      method: "POST",
      body: JSON.stringify({ action: "decline", reason: "السعر مرتفع" }),
    })
    expect(declined.body).toMatchObject({
      approvalStatus: "declined",
      approvalVia: "link",
      status: "awaiting_approval",
    })
    const secondAfter = (await call(token, "GET", `/v1/repair/tickets/${second.id}`)).body
    expect(secondAfter.events.at(-1)).toMatchObject({
      kind: "declined",
      detail: { via: "link", reason: "السعر مرتفع" },
    })
    expect((await open("not-a-real-link")).status).toBe(404)
  })
})
