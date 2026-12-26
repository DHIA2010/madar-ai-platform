// @vitest-environment node
//
// The Electronic Menu app (migration 220): the menu and its public page, tables and their QR
// codes, orders priced by the server and followed to their end, a table's call, items made from
// cashier products, and the tax invoice of a served order.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { DeliveryAccounts } from "../delivery/accounts"
import { DeliveryService } from "../delivery/service"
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

function authHeaders(token: string) {
  return { "content-type": "application/json", authorization: `Bearer ${token}` }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bodies are asserted field by field
async function call<T = any>(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: token ? authHeaders(token) : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T }
}

// pg-mem's jsonb `||` doesn't handle a cast parameter -- read, merge in JS and overwrite.
async function mergeOrgSettings(organizationId: string, patch: Record<string, unknown>) {
  const existing = await database.query<{ settings: Record<string, unknown> }>(
    "select settings from organizations where id = $1",
    [organizationId]
  )
  const merged = { ...(existing.rows[0]?.settings ?? {}), ...patch }
  await database.query("update organizations set settings = $2::jsonb where id = $1", [
    organizationId,
    JSON.stringify(merged),
  ])
}

async function signIn(email: string, orgName: string, settings: Record<string, unknown> = {}) {
  const registerResponse = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "VeryStrongPassword123!",
      fullName: "Shop Test",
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
     values ($1, $2, 'hash', 'Shop Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }
  await mergeOrgSettings(actor.organizationId, { posEnabled: true, ...settings })
  const token = login.session.accessToken
  // A sale can only use a payment method the branch has turned on.
  await fetch(`${baseUrl}/v1/pos/payment-methods/cash`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true, feePercent: 0, merchantId: null, apiKey: null }),
  })
  return { token, actor }
}

async function seedProduct(
  organizationId: string,
  workspaceId: string | null,
  patch: {
    name?: string
    price?: number
    inclusive?: boolean
    category?: string
    stock?: number | null
    type?: string
    status?: string
  } = {}
) {
  const id = randomUUID()
  await database.query(
    `insert into products
       (id, organization_id, workspace_id, product_type, name, sku, status, stock_quantity,
        cost_price, sell_price, price_includes_tax, category)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 5, $9, $10, $11)`,
    [
      id,
      organizationId,
      workspaceId,
      patch.type ?? "simple",
      patch.name ?? "حليب طازج",
      `SKU-${id.slice(0, 8)}`,
      patch.status ?? "active",
      patch.stock === undefined ? 10 : patch.stock,
      patch.price ?? 11.5,
      patch.inclusive ?? true,
      patch.category ?? "الألبان",
    ]
  )
  return id
}

// A shop with the add-on on and its page published at /shop/baqala.
async function openShop(settings: Record<string, unknown> = {}) {
  const { token, actor } = await signIn("owner@shop.test", "بقالة الحي")
  await call("PUT", "/v1/plugins/delivery", token, { enabled: true })
  const saved = await call("PUT", "/v1/delivery/settings", token, {
    slug: "baqala",
    published: true,
    deliveryFee: 10,
    ...settings,
  })
  expect(saved.status).toBe(200)
  return { token, actor }
}
const order = (items: Array<{ productId: string; quantity: number }>, patch = {}) => ({
  type: "delivery",
  customerName: "سارة الحربي",
  customerPhone: "0551230001",
  latitude: 24.7136,
  longitude: 46.6753,
  address: "حي النرجس، شارع 12، فيلا 4",
  payWith: "cash",
  items,
  ...patch,
})

describe("online orders (the delivery add-on)", () => {
  it("is refused until the shop switches the add-on on, and has no page until published", async () => {
    const { token } = await signIn("owner@shop.test", "بقالة الحي")
    expect((await call("GET", "/v1/delivery/settings", token)).status).toBe(403)
    const plugins = await call("PUT", "/v1/plugins/delivery", token, { enabled: true })
    expect(
      plugins.body.items.find((entry: { id: string }) => entry.id === "delivery").enabled
    ).toBe(true)
    const settings = await call("GET", "/v1/delivery/settings", token)
    expect(settings.status).toBe(200)
    expect(settings.body.slug).toMatch(/^shop-[0-9a-f]{8}$/)
    expect(settings.body.published).toBe(false)
    expect(settings.body.branches).toHaveLength(1)
    expect((await call("GET", `/v1/public/shop/pages/${settings.body.slug}`)).status).toBe(404)
    await call("PUT", "/v1/delivery/settings", token, { published: true })
    expect((await call("GET", `/v1/public/shop/pages/${settings.body.slug}`)).status).toBe(200)
    // Switched off again: the page is gone, the settings are kept.
    await call("PUT", "/v1/plugins/delivery", token, { enabled: false })
    expect((await call("GET", `/v1/public/shop/pages/${settings.body.slug}`)).status).toBe(404)
  })

  it("keeps one link per shop", async () => {
    await openShop()
    const other = await signIn("other@shop.test", "متجر آخر")
    await call("PUT", "/v1/plugins/delivery", other.token, { enabled: true })
    const taken = await call("PUT", "/v1/delivery/settings", other.token, { slug: "baqala" })
    expect(taken.status).toBe(409)
    expect(taken.body.code).toBe("DELIVERY_SLUG_TAKEN")
  })

  it("shows the cashier's products with the price the customer pays and what is left", async () => {
    const { token, actor } = await openShop({ showStock: true })
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const rice = await seedProduct(actor.organizationId, actor.workspaceId, {
      name: "أرز بسمتي",
      price: 20,
      inclusive: false,
      category: "الأرز",
      stock: 3,
    })
    const bag = await seedProduct(actor.organizationId, actor.workspaceId, {
      name: "كيس",
      stock: null,
      price: 1,
    })
    await seedProduct(actor.organizationId, actor.workspaceId, { name: "مسودة", status: "draft" })
    await seedProduct(actor.organizationId, actor.workspaceId, {
      name: "بمقاسات",
      type: "variable",
    })
    await seedProduct(actor.organizationId, actor.workspaceId, { name: "مجاني", price: 0 })

    const page = await call("GET", "/v1/public/shop/pages/baqala")
    expect(page.status).toBe(200)
    expect(page.body.shop).toMatchObject({ name: "بقالة الحي", deliveryFee: 10 })
    const byId = new Map(
      page.body.products.map((entry: { id: string }) => [entry.id, entry])
    ) as Map<string, { price: number; available: number | null; category: string }>
    expect(page.body.products).toHaveLength(3)
    expect(byId.get(milk)).toMatchObject({ price: 11.5, available: 10, category: "الألبان" })
    // 20 before VAT is 23 for the customer.
    expect(byId.get(rice)).toMatchObject({ price: 23, available: 3 })
    // Stock not counted: no limit.
    expect(byId.get(bag)?.available).toBeNull()
    expect(page.body.categories.sort()).toEqual(["الأرز", "الألبان"])

    // The shop hides a product and a whole category.
    await call("PUT", "/v1/delivery/settings", token, {
      hiddenProducts: [bag],
      hiddenCategories: ["الأرز"],
    })
    const after = await call("GET", "/v1/public/shop/pages/baqala")
    expect(after.body.products.map((entry: { id: string }) => entry.id)).toEqual([milk])
    // Its own list still has them, marked hidden.
    const own = await call("GET", "/v1/delivery/products", token)
    expect(own.body.items).toHaveLength(3)
    expect(own.body.items.filter((entry: { hidden: boolean }) => entry.hidden)).toHaveLength(2)
  })

  it("takes an order priced by the server, and keeps what it asked for from the next customer", async () => {
    const { token, actor } = await openShop({ showStock: true, freeDeliveryFrom: 100 })
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const sent = await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([
        { productId: milk, quantity: 2 },
        { productId: milk, quantity: 2 },
      ])
    )
    expect(sent.status).toBe(201)
    expect(sent.body.order).toMatchObject({
      number: 1001,
      status: "new",
      type: "delivery",
      subtotal: 46,
      deliveryFee: 10,
      total: 56,
    })
    expect(sent.body.order.items).toHaveLength(1)
    expect(sent.body.order.items[0]).toMatchObject({ quantity: 4, unitPrice: 11.5 })

    // Four of ten are spoken for.
    const page = await call("GET", "/v1/public/shop/pages/baqala")
    expect(page.body.products[0].available).toBe(6)
    const tooMany = await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([{ productId: milk, quantity: 7 }])
    )
    expect(tooMany.status).toBe(409)
    expect(tooMany.body.code).toBe("DELIVERY_OUT_OF_STOCK")

    // The shop sees it, with where it goes.
    const live = await call("GET", "/v1/delivery/live", token)
    expect(live.body.orders).toHaveLength(1)
    expect(live.body.orders[0]).toMatchObject({
      customerName: "سارة الحربي",
      customerPhone: "0551230001",
      latitude: 24.7136,
      longitude: 46.6753,
      address: "حي النرجس، شارع 12، فيلا 4",
      payWith: "cash",
    })
    const alerts = await call("GET", "/v1/delivery/alerts", token)
    expect(alerts.body.orders).toEqual([
      {
        id: live.body.orders[0].id,
        number: 1001,
        customer: "سارة الحربي",
        type: "delivery",
        total: 56,
      },
    ])
    const told = await database.query<{ type: string }>(
      `select type from notifications where organization_id = $1`,
      [actor.organizationId]
    )
    expect(told.rows.map((row) => row.type)).toContain("delivery_order_new")
    // The customer is in the shop's customers, once.
    await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([{ productId: milk, quantity: 1 }], { customerPhone: "+966 55 123 0001" })
    )
    const customers = await database.query<{ source: string }>(
      `select source from customers where organization_id = $1`,
      [actor.organizationId]
    )
    expect(customers.rows).toEqual([{ source: "delivery" }])
  })

  it("refuses what the shop does not allow", async () => {
    const { token, actor } = await openShop({ minOrder: 30, pickupEnabled: false })
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const send = (body: unknown) =>
      call("POST", "/v1/public/shop/pages/baqala/orders", undefined, body)
    expect((await send(order([{ productId: milk, quantity: 1 }]))).body.code).toBe(
      "DELIVERY_MIN_ORDER"
    )
    expect(
      (await send(order([{ productId: milk, quantity: 3 }], { type: "pickup" }))).body.code
    ).toBe("DELIVERY_TYPE_OFF")
    expect(
      (
        await send(
          order([{ productId: milk, quantity: 3 }], {
            latitude: null,
            longitude: null,
            address: null,
          })
        )
      ).body.code
    ).toBe("DELIVERY_LOCATION_REQUIRED")
    // Half a carton of milk is not sold.
    expect((await send(order([{ productId: milk, quantity: 3.5 }]))).body.code).toBe(
      "DELIVERY_QUANTITY"
    )
    expect((await send(order([{ productId: randomUUID(), quantity: 3 }]))).body.code).toBe(
      "DELIVERY_PRODUCT_GONE"
    )
    await call("PUT", "/v1/delivery/settings", token, { acceptingOrders: false })
    expect((await send(order([{ productId: milk, quantity: 3 }]))).body.code).toBe(
      "DELIVERY_CLOSED"
    )
  })

  it("follows a delivery to the door: the payment makes the invoice and takes the stock", async () => {
    const { token, actor } = await openShop()
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const rice = await seedProduct(actor.organizationId, actor.workspaceId, {
      name: "أرز بسمتي",
      price: 20,
      inclusive: false,
      stock: 5,
    })
    const sent = await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([
        { productId: milk, quantity: 2 },
        { productId: rice, quantity: 1 },
      ])
    )
    // 23 + 23 + 10 delivery.
    expect(sent.body.order.total).toBe(56)
    const id = (await call("GET", "/v1/delivery/live", token)).body.orders[0].id
    const step = (status: string, more = {}) =>
      call("POST", `/v1/delivery/orders/${id}/status`, token, { status, ...more })
    expect((await step("preparing")).body.status).toBe("preparing")
    expect((await step("ready")).body.status).toBe("ready")
    const out = await step("out", { driverName: "أبو فهد" })
    expect(out.body).toMatchObject({ status: "out", driverName: "أبو فهد" })
    // The customer follows it by their link, and can no longer cancel.
    const seen = await call("GET", `/v1/public/shop/orders/${sent.body.token}`)
    expect(seen.body.order).toMatchObject({ status: "out", driverName: "أبو فهد" })
    expect((await call("POST", `/v1/public/shop/orders/${sent.body.token}/cancel`)).status).toBe(
      409
    )

    // Paid at the door: a method is needed, then the invoice is made.
    expect((await call("POST", `/v1/delivery/orders/${id}/pay`, token, {})).body.code).toBe(
      "DELIVERY_PAYMENT_METHOD_REQUIRED"
    )
    const paid = await call("POST", `/v1/delivery/orders/${id}/pay`, token, {
      paymentMethodCode: "cash",
    })
    expect(paid.status).toBe(200)
    expect(paid.body.status).toBe("completed")
    expect(paid.body.invoiceNumber).toBeTruthy()
    const invoice = await database.query<{ total_amount: string; workspace_id: string }>(
      `select total_amount, workspace_id from pos_invoices where id = $1`,
      [paid.body.invoiceId]
    )
    expect(Number(invoice.rows[0].total_amount)).toBe(56)
    expect(invoice.rows[0].workspace_id).toBe(actor.workspaceId)
    const stock = await database.query<{ name: string; stock_quantity: string }>(
      `select name, stock_quantity from products where organization_id = $1 order by name`,
      [actor.organizationId]
    )
    expect(stock.rows.map((row) => Number(row.stock_quantity))).toEqual([4, 8])
    // Closed: it left the board, and nothing is held back from the next customer twice.
    expect((await call("GET", "/v1/delivery/live", token)).body.orders).toHaveLength(0)
    expect((await call("GET", "/v1/delivery/orders", token)).body.items).toHaveLength(1)
    expect(
      (await call("POST", `/v1/delivery/orders/${id}/pay`, token, { paymentMethodCode: "cash" }))
        .status
    ).toBe(409)
    const overview = await call("GET", "/v1/delivery/overview", token)
    expect(overview.body).toMatchObject({ orders: 1, completed: 1, value: 56, deliveries: 1 })
  })

  it("lets the customer cancel a new order and the shop reject one with a reason", async () => {
    const { token, actor } = await openShop()
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const send = () =>
      call(
        "POST",
        "/v1/public/shop/pages/baqala/orders",
        undefined,
        order([{ productId: milk, quantity: 1 }], { type: "pickup" })
      )
    const first = await send()
    expect(first.body.order).toMatchObject({ type: "pickup", deliveryFee: 0, total: 11.5 })
    const cancelled = await call("POST", `/v1/public/shop/orders/${first.body.token}/cancel`)
    expect(cancelled.body.order.status).toBe("cancelled")
    const second = await send()
    expect(second.body.order.number).toBe(1002)
    const id = (await call("GET", "/v1/delivery/live", token)).body.orders[0].id
    // A pickup is never "out for delivery".
    expect(
      (await call("POST", `/v1/delivery/orders/${id}/status`, token, { status: "out" })).status
    ).toBe(409)
    const rejected = await call("POST", `/v1/delivery/orders/${id}/status`, token, {
      status: "rejected",
      reason: "المنتج غير متوفر",
    })
    expect(rejected.body.status).toBe("rejected")
    const seen = await call("GET", `/v1/public/shop/orders/${second.body.token}`)
    expect(seen.body.order).toMatchObject({ status: "rejected", rejectReason: "المنتج غير متوفر" })
    // Nothing is held back by orders that ended.
    const page = await call("GET", "/v1/public/shop/pages/baqala")
    expect(page.body.products[0].available).toBe(10)
  })
  it("keeps the customer's account in their browser: their details and their orders", async () => {
    const { actor } = await openShop()
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const send = (patch = {}) =>
      call(
        "POST",
        "/v1/public/shop/pages/baqala/orders",
        undefined,
        order([{ productId: milk, quantity: 1 }], patch)
      )
    const first = await send()
    expect(first.body.accountToken).toMatch(/^[0-9a-f]{48}$/)
    const token = first.body.accountToken
    // The next order from the same browser goes under the same account.
    const second = await send({ accountToken: token, address: "حي الياسمين، شارع 3" })
    expect(second.body.accountToken).toBe(token)
    // Another phone, with nothing kept: an account of its own, even for the same mobile.
    const other = await send()
    expect(other.body.accountToken).not.toBe(token)

    const mine = await call("GET", `/v1/public/shop/pages/baqala/account?a=${token}`)
    expect(mine.status).toBe(200)
    expect(mine.body.profile).toMatchObject({
      name: "سارة الحربي",
      phone: "0551230001",
      verified: false,
      address: "حي الياسمين، شارع 3",
      latitude: 24.7136,
    })
    expect(mine.body.orders.map((entry: { number: number }) => entry.number)).toEqual([1002, 1001])
    expect(mine.body.orders[0]).toMatchObject({ status: "new", type: "delivery", total: 21.5 })
    expect(mine.body.orders[0].items[0]).toMatchObject({ productId: milk, quantity: 1 })
    expect(mine.body.orders[0].token).toBe(second.body.token)

    const changed = await call("PUT", "/v1/public/shop/pages/baqala/account", undefined, {
      accountToken: token,
      name: "سارة",
      address: "حي النرجس، فيلا 9",
      latitude: 24.8,
      longitude: 46.6,
    })
    expect(changed.body.profile).toMatchObject({
      name: "سارة",
      address: "حي النرجس، فيلا 9",
      latitude: 24.8,
    })
    // A secret nobody has opens nothing.
    expect(
      (await call("GET", `/v1/public/shop/pages/baqala/account?a=${"0".repeat(48)}`)).status
    ).toBe(404)
    // No code can be sent here (WhatsApp is not set up): the page says so.
    expect((await call("GET", "/v1/public/shop/pages/baqala/sign-in")).body).toEqual({
      offered: false,
    })
    expect(
      (
        await call("POST", "/v1/public/shop/pages/baqala/sign-in/start", undefined, {
          phone: "0551230001",
        })
      ).status
    ).toBe(409)
  })

  it("proves a mobile with a code, then lists every order made for it", async () => {
    const { actor } = await openShop()
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    const first = await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([{ productId: milk, quantity: 1 }])
    )
    // The same services the server builds, with a stand-in for WhatsApp.
    const shops = new DeliveryService(database)
    const accounts = new DeliveryAccounts(database, shops)
    const sent: Array<{ to: string; code: string }> = []
    accounts.codeSender = {
      ready: async () => true,
      send: async (_organizationId, to, code) => {
        sent.push({ to, code })
      },
    }
    // A number the shop never saw gets the same answer, and no message.
    await accounts.startSignIn("baqala", "0550000000")
    expect(sent).toHaveLength(0)
    const started = await accounts.startSignIn("baqala", "0551230001")
    expect(started).toEqual({ sent: true, expiresInMinutes: 10 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sent).toEqual([{ to: "966551230001", code: expect.stringMatching(/^\d{6}$/) }])
    // A second one straight away is refused.
    await expect(accounts.startSignIn("baqala", "0551230001")).rejects.toMatchObject({
      code: "DELIVERY_CODE_WAIT",
    })
    await expect(
      accounts.finishSignIn("baqala", { phone: "0551230001", code: "000000" })
    ).rejects.toMatchObject({ code: "DELIVERY_CODE_WRONG" })
    // On a new device (no account kept): a proved account for the number.
    const proved = await accounts.finishSignIn("baqala", {
      phone: "0551230001",
      code: sent[0].code,
    })
    expect(proved.accountToken).not.toBe(first.body.accountToken)
    const mine = await accounts.account("baqala", proved.accountToken)
    expect(mine.profile).toMatchObject({ verified: true, name: "سارة الحربي" })
    // It lists the order made from the other phone, because the number is proved.
    expect(mine.orders.map((entry) => entry.number)).toEqual([1001])
    // The code works once.
    await expect(
      accounts.finishSignIn("baqala", { phone: "0551230001", code: sent[0].code })
    ).rejects.toMatchObject({ code: "DELIVERY_CODE_WRONG" })
  })

  it("marks the invoice of an online order, and the invoices list tells the two apart", async () => {
    const { token, actor } = await openShop()
    const milk = await seedProduct(actor.organizationId, actor.workspaceId)
    await call(
      "POST",
      "/v1/public/shop/pages/baqala/orders",
      undefined,
      order([{ productId: milk, quantity: 1 }], { type: "pickup" })
    )
    const id = (await call("GET", "/v1/delivery/live", token)).body.orders[0].id
    const paid = await call("POST", `/v1/delivery/orders/${id}/pay`, token, {
      paymentMethodCode: "cash",
    })
    // A sale at the till.
    const till = await call("POST", "/v1/pos/invoices", token, {
      workspaceId: actor.workspaceId,
      customerName: null,
      customerPhone: null,
      payments: [{ paymentMethodCode: "cash", amount: 11.5 }],
      discountAmount: 0,
      notes: null,
      items: [
        {
          productId: milk,
          productName: "حليب طازج",
          unitPrice: 11.5,
          quantity: 1,
          discountAmount: 0,
        },
      ],
    })
    expect(till.status).toBe(201)
    const all = await call("GET", "/v1/pos/invoices", token)
    expect(all.body.items).toHaveLength(2)
    const online = await call("GET", "/v1/pos/invoices?channel=online", token)
    expect(online.body.items.map((entry: { id: string }) => entry.id)).toEqual([
      paid.body.invoiceId,
    ])
    expect(online.body.items[0].channel).toBe("online")
    const offline = await call("GET", "/v1/pos/invoices?channel=offline", token)
    expect(offline.body.items.map((entry: { id: string }) => entry.id)).toEqual([till.body.id])
    expect(offline.body.items[0].channel).toBe("offline")
  })
})
