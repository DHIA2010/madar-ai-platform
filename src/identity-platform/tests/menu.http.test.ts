// @vitest-environment node
//
// The Electronic Menu app (migration 220): the menu and its public page, tables and their QR
// codes, orders priced by the server and followed to their end, a table's call, items made from
// cashier products, and the tax invoice of a served order.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { registeredMenuPush } from "../menu/push"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { createIdentityApiServer } from "../interfaces/rest/server"
import { openNow } from "../menu/service"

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
      fullName: "Menu Test",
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
     values ($1, $2, 'hash', 'Menu Test', now()) on conflict (id) do nothing`,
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
  await mergeOrgSettings(actor.organizationId, { menuEnabled: true, posEnabled: true, ...settings })
  const token = login.session.accessToken
  // A sale can only use a payment method the branch has turned on.
  await fetch(`${baseUrl}/v1/pos/payment-methods/cash`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true, feePercent: 0, merchantId: null, apiKey: null }),
  })
  return { token, actor }
}

const section = (token: string, name = "المشروبات الساخنة") =>
  call("POST", "/v1/menu/sections", token, { name, nameEn: "Hot drinks" })

const latte = (sectionId: string, patch: Record<string, unknown> = {}) => ({
  sectionId,
  name: "لاتيه",
  nameEn: "Latte",
  description: "إسبريسو مع حليب مبخر",
  price: 18,
  calories: 190,
  allergens: ["dairy"],
  tags: ["popular"],
  optionGroups: [
    {
      id: "size",
      name: "الحجم",
      nameEn: "Size",
      type: "single",
      required: true,
      choices: [
        { id: "m", name: "وسط", nameEn: "Medium", price: 0 },
        { id: "l", name: "كبير", nameEn: "Large", price: 4 },
      ],
    },
    {
      id: "extras",
      name: "إضافات",
      nameEn: "Extras",
      type: "multi",
      required: false,
      max: 2,
      choices: [
        { id: "shot", name: "شوت إضافي", nameEn: "Extra shot", price: 5 },
        { id: "caramel", name: "كراميل", nameEn: "Caramel", price: 3 },
        { id: "vanilla", name: "فانيلا", nameEn: "Vanilla", price: 3 },
      ],
    },
  ],
  ...patch,
})

// A published menu that takes orders, with one section, one item and one table.
async function openMenu(token: string, settings: Record<string, unknown> = {}) {
  const made = await section(token)
  const item = await call("POST", "/v1/menu/items", token, latte(made.body.id))
  const table = await call("POST", "/v1/menu/tables", token, { name: "طاولة 4", area: "الصالة" })
  const saved = await call("PUT", "/v1/menu/settings", token, {
    slug: "qahwa",
    published: true,
    displayName: "قهوة الحي",
    orderingMode: "madar",
    ...settings,
  })
  expect(saved.status).toBe(200)
  return { sectionId: made.body.id as string, item: item.body, table: table.body }
}

const tableOrder = (code: string, itemId: string, patch: Record<string, unknown> = {}) => ({
  type: "dine_in",
  tableCode: code,
  items: [
    {
      itemId,
      quantity: 2,
      options: [
        { groupId: "size", choiceIds: ["l"] },
        { groupId: "extras", choiceIds: ["shot"] },
      ],
    },
  ],
  ...patch,
})

describe("electronic menu: building the menu", () => {
  it("starts with plain settings and refuses to publish without an address", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const settings = await call("GET", "/v1/menu/settings", token)
    expect(settings.status).toBe(200)
    expect(settings.body).toMatchObject({
      slug: null,
      published: false,
      orderingMode: "view",
      organizationName: "قهوة الحي",
      invoicing: true,
    })
    const refused = await call("PUT", "/v1/menu/settings", token, { published: true })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe("MENU_SLUG_REQUIRED")
  })

  it("keeps one address per business", async () => {
    const first = await signIn("first@menu.test", "مطعم الأول")
    const second = await signIn("second@menu.test", "مطعم الثاني")
    expect((await call("PUT", "/v1/menu/settings", first.token, { slug: "same" })).status).toBe(200)
    const taken = await call("PUT", "/v1/menu/settings", second.token, { slug: "same" })
    expect(taken.status).toBe(409)
    expect(taken.body.code).toBe("MENU_SLUG_TAKEN")
  })

  it("needs a WhatsApp number to take orders over WhatsApp", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const refused = await call("PUT", "/v1/menu/settings", token, { orderingMode: "whatsapp" })
    expect(refused.body.code).toBe("MENU_WHATSAPP_REQUIRED")
    const saved = await call("PUT", "/v1/menu/settings", token, {
      orderingMode: "whatsapp",
      whatsapp: "0500000000",
    })
    expect(saved.body.orderingMode).toBe("whatsapp")
  })

  it("creates sections and items, reorders them and marks an item sold out", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const hot = await section(token)
    const cold = await section(token, "المشروبات الباردة")
    const first = await call("POST", "/v1/menu/items", token, latte(hot.body.id))
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ name: "لاتيه", price: 18, calories: 190, isAvailable: true })
    const second = await call(
      "POST",
      "/v1/menu/items",
      token,
      latte(hot.body.id, { name: "كابتشينو", comparePrice: 10, optionGroups: [] })
    )
    // An "old price" below the price is not an offer.
    expect(second.body.comparePrice).toBeNull()

    await call("POST", "/v1/menu/sections/order", token, { ids: [cold.body.id, hot.body.id] })
    await call("POST", "/v1/menu/items/order", token, {
      sectionId: hot.body.id,
      ids: [second.body.id, first.body.id],
    })
    const menu = await call("GET", "/v1/menu/menu", token)
    expect(menu.body.sections.map((entry: { name: string }) => entry.name)).toEqual([
      "المشروبات الباردة",
      "المشروبات الساخنة",
    ])
    expect(menu.body.sections[1].items.map((entry: { name: string }) => entry.name)).toEqual([
      "كابتشينو",
      "لاتيه",
    ])

    const soldOut = await call("POST", `/v1/menu/items/${first.body.id}/availability`, token, {
      isAvailable: false,
    })
    expect(soldOut.body.isAvailable).toBe(false)

    const copy = await call("POST", `/v1/menu/items/${first.body.id}/duplicate`, token)
    expect(copy.status).toBe(201)
    expect(copy.body.name).toBe("لاتيه (نسخة)")

    await call("DELETE", `/v1/menu/sections/${hot.body.id}`, token)
    const after = await call("GET", "/v1/menu/menu", token)
    expect(after.body.sections).toHaveLength(1)
  })

  it("refuses a section with only half of its serving hours", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const refused = await call("POST", "/v1/menu/sections", token, {
      name: "الفطور",
      availableFrom: "06:00",
    })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe("MENU_SECTION_WINDOW")
  })

  it("makes tables one by one and in a run, each with its own code", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    await call("POST", "/v1/menu/tables", token, { name: "طاولة 1" })
    const run = await call("POST", "/v1/menu/tables/bulk", token, {
      from: 1,
      to: 5,
      area: "الصالة",
    })
    // Table 1 was already there.
    expect(run.body.items).toHaveLength(5)
    const codes = new Set(run.body.items.map((table: { code: string }) => table.code))
    expect(codes.size).toBe(5)
    await call("DELETE", `/v1/menu/tables/${run.body.items[0].id}`, token)
    expect((await call("GET", "/v1/menu/tables", token)).body.items).toHaveLength(4)
  })
})

describe("electronic menu: the public page", () => {
  it("is hidden until published, then shows only what the business shows", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const made = await section(token)
    await call("POST", "/v1/menu/items", token, latte(made.body.id))
    await call(
      "POST",
      "/v1/menu/items",
      token,
      latte(made.body.id, { name: "سر", isVisible: false })
    )
    await section(token, "قسم فارغ")
    await call("PUT", "/v1/menu/settings", token, { slug: "qahwa" })
    expect((await call("GET", "/v1/public/menu/pages/qahwa")).status).toBe(404)

    await call("PUT", "/v1/menu/settings", token, { published: true, wifiName: "Qahwa" })
    const page = await call("GET", "/v1/public/menu/pages/qahwa")
    expect(page.status).toBe(200)
    expect(page.body).toMatchObject({
      name: "قهوة الحي",
      wifiName: "Qahwa",
      openNow: null,
      table: null,
      callWaiter: false,
      ordering: { mode: "view", dineIn: false, pickup: false },
    })
    // The empty section and the hidden item stay off the page.
    expect(page.body.sections).toHaveLength(1)
    expect(page.body.sections[0].items).toHaveLength(1)
    expect(page.body.sections[0].items[0]).not.toHaveProperty("productId")
  })

  it("closes with the subscription", async () => {
    const { token, actor } = await signIn("owner@menu.test", "قهوة الحي")
    await openMenu(token)
    expect((await call("GET", "/v1/public/menu/pages/qahwa")).status).toBe(200)
    await mergeOrgSettings(actor.organizationId, { menuEnabled: false })
    expect((await call("GET", "/v1/public/menu/pages/qahwa")).status).toBe(404)
    expect((await call("GET", "/v1/menu/menu", token)).status).toBe(403)
  })

  it("knows the table from its code and counts views", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    const page = await call("GET", `/v1/public/menu/pages/qahwa?t=${table.code}`)
    expect(page.body.table).toEqual({ name: "طاولة 4", code: table.code })
    expect(page.body.ordering).toMatchObject({ dineIn: true, pickup: true, accepting: true })
    expect(page.body.callWaiter).toBe(true)

    await call("POST", "/v1/public/menu/pages/qahwa/view")
    await call("POST", "/v1/public/menu/pages/qahwa/view")
    await call("POST", `/v1/public/menu/pages/qahwa/items/${item.id}/view`)
    const overview = await call("GET", "/v1/menu/overview", token)
    expect(overview.body.viewsToday).toBe(2)
    expect(overview.body.topViewed).toEqual([{ name: "لاتيه", views: 1 }])
    expect(overview.body.setup).toMatchObject({ sections: 1, items: 1, tables: 1, published: true })
  })
})

describe("electronic menu: orders", () => {
  it("prices a table's order on the server and follows it to the end", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token, { prepMinutes: 10 })

    const sent = await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id, { note: "بدون سكر" })
    )
    expect(sent.status).toBe(201)
    // (18 + 4 large + 5 shot) x 2
    expect(sent.body).toMatchObject({
      number: 1,
      status: "new",
      type: "dine_in",
      tableName: "طاولة 4",
      total: 54,
      prepMinutes: 10,
    })
    expect(sent.body.items[0]).toMatchObject({ unitPrice: 27, quantity: 2 })
    expect(sent.body.items[0].options.map((option: { choice: string }) => option.choice)).toEqual([
      "كبير",
      "شوت إضافي",
    ])

    const live = await call("GET", "/v1/menu/live", token)
    expect(live.body.orders).toHaveLength(1)
    const id = live.body.orders[0].id
    expect(live.body.orders[0]).toMatchObject({ number: 1, note: "بدون سكر", itemsCount: 2 })

    const preparing = await call("POST", `/v1/menu/orders/${id}/status`, token, {
      status: "preparing",
    })
    expect(preparing.body.status).toBe("preparing")
    expect(preparing.body.acceptedAt).not.toBeNull()
    // The customer can no longer cancel.
    const late = await call("POST", `/v1/public/menu/orders/${sent.body.token}/cancel`)
    expect(late.status).toBe(409)

    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "ready" })
    const back = await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "preparing" })
    expect(back.status).toBe(409)
    const done = await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "completed" })
    expect(done.body).toMatchObject({ status: "completed" })
    expect(done.body.closedAt).not.toBeNull()

    const tracked = await call("GET", `/v1/public/menu/orders/${sent.body.token}`)
    expect(tracked.body.status).toBe("completed")
    const rated = await call(
      "POST",
      `/v1/public/menu/orders/${sent.body.token}/rating`,
      undefined,
      {
        rating: 5,
        feedback: "ممتاز",
      }
    )
    expect(rated.body.rating).toBe(5)

    expect((await call("GET", "/v1/menu/live", token)).body.orders).toHaveLength(0)
    const closed = await call("GET", "/v1/menu/orders", token)
    expect(closed.body.items).toHaveLength(1)
    expect(closed.body.items[0]).toMatchObject({ rating: 5, feedback: "ممتاز" })

    const overview = await call("GET", "/v1/menu/overview", token)
    expect(overview.body).toMatchObject({ orders: 1, ordersToday: 1, revenue: 54, rating: 5 })
    expect(overview.body.topSold[0]).toMatchObject({ name: "لاتيه", quantity: 2, revenue: 54 })
  })

  it("numbers the day's orders in turn and lets a new one be cancelled", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    const order = tableOrder(table.code, item.id)
    const first = await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, order)
    const second = await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, order)
    expect([first.body.number, second.body.number]).toEqual([1, 2])
    const cancelled = await call("POST", `/v1/public/menu/orders/${second.body.token}/cancel`)
    expect(cancelled.body.status).toBe("cancelled")
    expect((await call("GET", "/v1/menu/live", token)).body.orders).toHaveLength(1)
  })

  it("refuses what the menu does not allow", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item, sectionId } = await openMenu(token)
    const send = (body: unknown) =>
      call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, body)

    // A required size left out, too many extras, a choice that isn't there.
    const noSize = await send({
      type: "dine_in",
      tableCode: table.code,
      items: [{ itemId: item.id, quantity: 1, options: [] }],
    })
    expect(noSize.body.code).toBe("MENU_OPTIONS_CHANGED")
    const tooMany = await send(
      tableOrder(table.code, item.id, {
        items: [
          {
            itemId: item.id,
            quantity: 1,
            options: [
              { groupId: "size", choiceIds: ["m"] },
              { groupId: "extras", choiceIds: ["shot", "caramel", "vanilla"] },
            ],
          },
        ],
      })
    )
    expect(tooMany.body.code).toBe("MENU_OPTIONS_CHANGED")

    // A table order without a table; pickup without a name.
    expect((await send(tableOrder("nope", item.id))).body.code).toBe("MENU_TABLE_REQUIRED")
    const pickup = { ...tableOrder(table.code, item.id), type: "pickup", tableCode: null }
    expect((await send(pickup)).body.code).toBe("MENU_CUSTOMER_REQUIRED")
    const named = await send({ ...pickup, customerName: "سارة", customerPhone: "0500000001" })
    expect(named.status).toBe(201)
    expect(named.body).toMatchObject({ type: "pickup", tableName: null })

    // Sold out.
    await call("POST", `/v1/menu/items/${item.id}/availability`, token, { isAvailable: false })
    const soldOut = await send(tableOrder(table.code, item.id))
    expect(soldOut.status).toBe(409)
    expect(soldOut.body.code).toBe("MENU_ITEM_UNAVAILABLE")
    await call("POST", `/v1/menu/items/${item.id}/availability`, token, { isAvailable: true })

    // The kitchen paused orders.
    const paused = await call("POST", "/v1/menu/accepting", token, { accepting: false })
    expect(paused.body.acceptingOrders).toBe(false)
    expect((await send(tableOrder(table.code, item.id))).body.code).toBe("MENU_ORDERS_PAUSED")
    await call("POST", "/v1/menu/accepting", token, { accepting: true })

    // A menu that is only read takes no orders.
    await call("PUT", "/v1/menu/settings", token, { orderingMode: "view" })
    expect((await send(tableOrder(table.code, item.id))).body.code).toBe("MENU_ORDERING_OFF")
    expect(sectionId).toBeTruthy()
  })

  it("rejects an order with a reason the customer sees", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    const sent = await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    const live = await call("GET", "/v1/menu/live", token)
    const rejected = await call("POST", `/v1/menu/orders/${live.body.orders[0].id}/status`, token, {
      status: "rejected",
      reason: "نفذ الحليب",
    })
    expect(rejected.body.status).toBe("rejected")
    const tracked = await call("GET", `/v1/public/menu/orders/${sent.body.token}`)
    expect(tracked.body).toMatchObject({ status: "rejected", rejectReason: "نفذ الحليب" })
    // A closed order stays closed.
    const again = await call("POST", `/v1/menu/orders/${live.body.orders[0].id}/status`, token, {
      status: "preparing",
    })
    expect(again.status).toBe(409)
  })

  it("starts preparing at once when orders are accepted automatically", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token, { autoAccept: true })
    const sent = await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    expect(sent.body.status).toBe("preparing")
  })

  it("tells the staff about a new order and a table's call, once each", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    const ask = () =>
      call("POST", "/v1/public/menu/pages/qahwa/calls", undefined, {
        tableCode: table.code,
        kind: "bill",
      })
    expect((await ask()).status).toBe(200)
    await ask()
    const live = await call("GET", "/v1/menu/live", token)
    expect(live.body.calls).toHaveLength(1)
    expect(live.body.calls[0]).toMatchObject({ tableName: "طاولة 4", kind: "bill" })

    const bell = await call("GET", "/v1/notifications", token)
    const types = bell.body.items.map((entry: { type: string }) => entry.type).sort()
    expect(types).toEqual(["menu_call_bill", "menu_order_new"])

    await call("POST", `/v1/menu/calls/${live.body.calls[0].id}/done`, token)
    expect((await call("GET", "/v1/menu/live", token)).body.calls).toHaveLength(0)
  })
})

describe("electronic menu: with the cashier", () => {
  async function seedProduct(
    organizationId: string,
    workspaceId: string | null,
    patch: { name?: string; price?: number; inclusive?: boolean; category?: string } = {}
  ) {
    const id = randomUUID()
    await database.query(
      `insert into products
         (id, organization_id, workspace_id, product_type, name, sku, status, stock_quantity,
          cost_price, sell_price, price_includes_tax, category)
       values ($1, $2, $3, 'simple', $4, $5, 'active', 10, 5, $6, $7, $8)`,
      [
        id,
        organizationId,
        workspaceId,
        patch.name ?? "كرواسون",
        `SKU-${id.slice(0, 8)}`,
        patch.price ?? 11.5,
        patch.inclusive ?? true,
        patch.category ?? "المخبوزات",
      ]
    )
    return id
  }

  it("makes menu items from cashier products, a section per category, prices with VAT", async () => {
    const { token, actor } = await signIn("owner@menu.test", "قهوة الحي")
    const croissant = await seedProduct(actor.organizationId, actor.workspaceId)
    const cake = await seedProduct(actor.organizationId, actor.workspaceId, {
      name: "كيك",
      price: 20,
      inclusive: false,
      category: "الحلويات",
    })
    const offered = await call("GET", "/v1/menu/products", token)
    expect(offered.body.items).toHaveLength(2)
    // 20 before VAT is 23 on the menu.
    expect(offered.body.items.find((entry: { id: string }) => entry.id === cake).price).toBe(23)

    const imported = await call("POST", "/v1/menu/products/import", token, {
      productIds: [croissant, cake],
    })
    expect(imported.body.created).toBe(2)
    const menu = await call("GET", "/v1/menu/menu", token)
    expect(menu.body.sections.map((entry: { name: string }) => entry.name).sort()).toEqual([
      "الحلويات",
      "المخبوزات",
    ])
    // Importing again adds nothing.
    const again = await call("POST", "/v1/menu/products/import", token, {
      productIds: [croissant, cake],
    })
    expect(again.body.created).toBe(0)
  })

  it("issues the order's tax invoice and takes the product from stock", async () => {
    const { token, actor } = await signIn("owner@menu.test", "قهوة الحي")
    const product = await seedProduct(actor.organizationId, actor.workspaceId)
    await call("POST", "/v1/menu/products/import", token, { productIds: [product] })
    const table = await call("POST", "/v1/menu/tables", token, { name: "طاولة 1" })
    await call("PUT", "/v1/menu/settings", token, {
      slug: "qahwa",
      published: true,
      orderingMode: "madar",
    })
    const menu = await call("GET", "/v1/menu/menu", token)
    const item = menu.body.sections[0].items[0]
    const sent = await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, {
      type: "dine_in",
      tableCode: table.body.code,
      items: [{ itemId: item.id, quantity: 2 }],
    })
    expect(sent.body.total).toBe(23)
    const live = await call("GET", "/v1/menu/live", token)
    const id = live.body.orders[0].id

    const invoiced = await call("POST", `/v1/menu/orders/${id}/invoice`, token, {
      paymentMethodCode: "cash",
    })
    expect(invoiced.status).toBe(200)
    expect(invoiced.body.invoiceNumber).toBeTruthy()

    const invoice = await database.query<{ total_amount: string }>(
      `select total_amount from pos_invoices where id = $1`,
      [invoiced.body.invoiceId]
    )
    expect(Number(invoice.rows[0].total_amount)).toBe(23)
    const stock = await database.query<{ stock_quantity: string }>(
      `select stock_quantity from products where id = $1`,
      [product]
    )
    expect(Number(stock.rows[0].stock_quantity)).toBe(8)

    // Asking twice gives the same invoice.
    const twice = await call("POST", `/v1/menu/orders/${id}/invoice`, token, {
      paymentMethodCode: "cash",
    })
    expect(twice.body.invoiceId).toBe(invoiced.body.invoiceId)
  })

  it("closes an order by its payment, which makes the invoice", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { item } = await openMenu(token)
    const sent = await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, {
      type: "pickup",
      tableCode: null,
      customerName: "سارة",
      customerPhone: "0500000001",
      items: tableOrder("x", item.id).items,
    })
    expect(sent.status).toBe(201)

    // The staff's other pages hear about it.
    const waiting = await call("GET", "/v1/menu/alerts", token)
    expect(waiting.body.orders).toHaveLength(1)
    expect(waiting.body.orders[0]).toMatchObject({ number: 1, place: "سارة" })
    const id = waiting.body.orders[0].id

    // The customer is in the business's customers, marked as coming from the menu.
    const saved = await database.query<{ id: string; name: string; source: string }>(
      `select id, name, source from customers where phone = '0500000001'`
    )
    expect(saved.rows).toHaveLength(1)
    expect(saved.rows[0]).toMatchObject({ name: "سارة", source: "menu" })
    const listed = await call("GET", "/v1/customers", token)
    expect(JSON.stringify(listed.body)).toContain('"source":"menu"')

    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "preparing" })
    expect((await call("GET", "/v1/menu/alerts", token)).body.orders).toHaveLength(0)
    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "ready" })
    // Handed to the customer: still on the board, waiting for its payment.
    const handed = await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "served" })
    expect(handed.body.status).toBe("served")
    expect(handed.body.servedAt).not.toBeNull()
    expect((await call("GET", "/v1/menu/live", token)).body.orders).toHaveLength(1)
    expect((await call("GET", `/v1/public/menu/orders/${sent.body.token}`)).body.status).toBe(
      "served"
    )

    // With the cashier, a payment needs its method.
    const bare = await call("POST", `/v1/menu/orders/${id}/pay`, token, {})
    expect(bare.body.code).toBe("MENU_PAYMENT_METHOD_REQUIRED")
    const paid = await call("POST", `/v1/menu/orders/${id}/pay`, token, {
      paymentMethodCode: "cash",
    })
    expect(paid.status).toBe(200)
    expect(paid.body.status).toBe("completed")
    expect(paid.body.invoiceNumber).toBeTruthy()
    const invoice = await database.query<{ customer_id: string }>(
      `select customer_id from pos_invoices where id = $1`,
      [paid.body.invoiceId]
    )
    expect(invoice.rows[0].customer_id).toBe(saved.rows[0].id)

    // A second order with the same mobile, written another way, is the same customer.
    await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, {
      type: "pickup",
      tableCode: null,
      customerName: "سارة أحمد",
      customerPhone: "+966500000001",
      items: tableOrder("x", item.id).items,
    })
    const still = await database.query(`select id from customers where source = 'menu'`)
    expect(still.rows).toHaveLength(1)

    // Each rating with its order.
    await call("POST", `/v1/public/menu/orders/${sent.body.token}/rating`, undefined, {
      rating: 4,
      feedback: "قهوة ممتازة",
    })
    const ratings = await call("GET", "/v1/menu/ratings", token)
    expect(ratings.body).toMatchObject({ count: 1, average: 4, stars: [0, 0, 0, 1, 0] })
    expect(ratings.body.items[0]).toMatchObject({
      number: 1,
      customerName: "سارة",
      customerPhone: "0500000001",
      rating: 4,
      feedback: "قهوة ممتازة",
    })
    expect(ratings.body.items[0].ratedAt).not.toBeNull()
  })

  it("tells the customer's phone about their order when it asked to be told", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    const sent = await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    const push = registeredMenuPush()
    expect(push).not.toBeNull()
    const told: Array<{ endpoint: string; title: string; body: string; url: string }> = []
    push!.sender = async (target, payload) => {
      told.push({ endpoint: target.endpoint, ...JSON.parse(payload) })
      return 201
    }
    const key = await call("GET", "/v1/public/menu/push-key")
    expect(key.body.publicKey).toBeTruthy()

    const phone = {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      keys: { p256dh: "p".repeat(40), auth: "a".repeat(16) },
    }
    // Not a push service's address: refused, so the server never calls an address of choice.
    const elsewhere = await call(
      "POST",
      `/v1/public/menu/orders/${sent.body.token}/push`,
      undefined,
      { ...phone, endpoint: "https://example.com/hook" }
    )
    expect(elsewhere.body.ok).toBe(false)
    const on = await call(
      "POST",
      `/v1/public/menu/orders/${sent.body.token}/push`,
      undefined,
      phone
    )
    expect(on.body.ok).toBe(true)

    const id = (await call("GET", "/v1/menu/live", token)).body.orders[0].id
    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "preparing" })
    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "ready" })
    expect(told).toHaveLength(2)
    expect(told[0].body).toContain("بدأنا تحضير طلبك رقم 1")
    expect(told[1]).toMatchObject({ endpoint: phone.endpoint, body: "طلبك رقم 1 جاهز." })
    expect(told[1].url).toMatch(/\/m\/qahwa\/$/)

    // Handed over: nothing more is sent, and the phone's address is dropped.
    await call("POST", `/v1/menu/orders/${id}/status`, token, { status: "served" })
    expect(told).toHaveLength(2)
    expect((await database.query(`select 1 from menu_order_push`)).rows).toHaveLength(0)
  })

  it("offers a table's customer their name and mobile, and never needs them", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    const page = await call("GET", `/v1/public/menu/pages/qahwa?t=${table.code}`)
    expect(page.body.ordering.askCustomer).toBe(true)

    // Left empty: the order goes through and nobody is added.
    const bare = await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    expect(bare.status).toBe(201)
    expect((await database.query(`select id from customers`)).rows).toHaveLength(0)

    // Filled in: a customer from the menu, of no branch, that the customers list shows.
    const named = await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, {
      ...tableOrder(table.code, item.id),
      customerName: "خالد",
      customerPhone: "0555000111",
    })
    expect(named.status).toBe(201)
    const saved = await database.query<{ source: string; workspace_id: string | null }>(
      `select source, workspace_id from customers where phone = '0555000111'`
    )
    expect(saved.rows).toHaveLength(1)
    expect(saved.rows[0]).toMatchObject({ source: "menu", workspace_id: null })
    const listed = await call("GET", "/v1/customers", token)
    expect(JSON.stringify(listed.body)).toContain('"source":"menu"')

    // Only a mobile: still a customer, under a plain name.
    await call("POST", "/v1/public/menu/pages/qahwa/orders", undefined, {
      ...tableOrder(table.code, item.id),
      customerPhone: "0555000222",
    })
    expect(
      (await database.query(`select id from customers where phone = '0555000222'`)).rows
    ).toHaveLength(1)

    // The business can switch the question off.
    await call("PUT", "/v1/menu/settings", token, { askTableCustomer: false })
    const quiet = await call("GET", `/v1/public/menu/pages/qahwa?t=${table.code}`)
    expect(quiet.body.ordering.askCustomer).toBe(false)
  })

  it("invoices an item with no product as a plain line", async () => {
    const { token } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    const live = await call("GET", "/v1/menu/live", token)
    const invoiced = await call(
      "POST",
      `/v1/menu/orders/${live.body.orders[0].id}/invoice`,
      token,
      {
        paymentMethodCode: "cash",
      }
    )
    expect(invoiced.status).toBe(200)
    const invoice = await database.query<{ total_amount: string }>(
      `select total_amount from pos_invoices where id = $1`,
      [invoiced.body.invoiceId]
    )
    expect(Number(invoice.rows[0].total_amount)).toBe(54)
  })

  it("has no invoices without the cashier", async () => {
    const { token, actor } = await signIn("owner@menu.test", "قهوة الحي")
    const { table, item } = await openMenu(token)
    await mergeOrgSettings(actor.organizationId, { posEnabled: false })
    expect((await call("GET", "/v1/menu/settings", token)).body.invoicing).toBe(false)
    await call(
      "POST",
      "/v1/public/menu/pages/qahwa/orders",
      undefined,
      tableOrder(table.code, item.id)
    )
    const live = await call("GET", "/v1/menu/live", token)
    const refused = await call("POST", `/v1/menu/orders/${live.body.orders[0].id}/invoice`, token, {
      paymentMethodCode: "cash",
    })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe("MENU_INVOICING_UNAVAILABLE")
  })
})

describe("electronic menu: opening hours", () => {
  const week = (patch: Partial<{ closed: boolean; open: string; close: string }> = {}) =>
    Array.from({ length: 7 }, (_, day) => ({
      day,
      closed: false,
      open: "08:00",
      close: "23:00",
      ...patch,
    }))
  // 2026-12-20 is a Sunday. Riyadh is three hours ahead of UTC.
  const at = (clock: string, day = "2026-12-20") => new Date(`${day}T${clock}:00+03:00`).getTime()

  it("claims nothing without hours", () => {
    expect(openNow(null, at("12:00"))).toBeNull()
  })

  it("is open inside the day's hours and closed outside them", () => {
    expect(openNow(week(), at("08:00"))).toBe(true)
    expect(openNow(week(), at("22:59"))).toBe(true)
    expect(openNow(week(), at("23:00"))).toBe(false)
    expect(openNow(week(), at("07:59"))).toBe(false)
    expect(openNow(week({ closed: true }), at("12:00"))).toBe(false)
  })

  it("keeps the small hours with the evening before", () => {
    const late = week({ open: "16:00", close: "02:00" })
    expect(openNow(late, at("01:30"))).toBe(true)
    expect(openNow(late, at("02:00"))).toBe(false)
    expect(openNow(late, at("15:00"))).toBe(false)
    expect(openNow(late, at("23:30"))).toBe(true)
    // Closed on Saturday: Sunday's small hours are closed, Sunday evening is open.
    const closedSaturday = late.map((entry) =>
      entry.day === 6 ? { ...entry, closed: true } : entry
    )
    expect(openNow(closedSaturday, at("01:00"))).toBe(false)
    expect(openNow(closedSaturday, at("18:00"))).toBe(true)
  })
})
