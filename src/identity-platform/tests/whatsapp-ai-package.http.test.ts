// @vitest-environment node
//
// The WhatsApp messaging app's AI package in Madar One (migration 251, decided 27 December 2026):
// a third package at 5,999 a year; Madar One sold by the year only (a monthly subscriber still
// renews monthly); the inbox, flows and support desk open with the package only (one platform);
// and the store assistant that reads Salla orders (the customer's own), products and free times.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"
import { dayFrom, WhatsAppStoreAssistant } from "../whatsapp/store-assistant"

const PASSWORD = "VeryStrongPassword123!"
const AI_PACKAGE = "4d8b6f32-9e3c-4a74-bc5d-7fa02b3c4d01"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
  process.env.MOYASAR_PUBLISHABLE_KEY = "pk_test_fixture"
  process.env.MOYASAR_SECRET_KEY = "sk_test_fixture"
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  container = createIdentityPlatform({ mode: "memory", config: { platformAdminEmails: [] } })
  ;(container.infrastructure as { database?: PostgresDatabase }).database = database
  server = createIdentityApiServer(container)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  delete process.env.MOYASAR_PUBLISHABLE_KEY
  delete process.env.MOYASAR_SECRET_KEY
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  await database.end()
})

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  token: string | null,
  body?: unknown
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as T }
}

async function signIn(email: string, orgName: string) {
  const registration = await call<{ verificationToken: string }>(
    "POST",
    "/v1/auth/register",
    null,
    { email, password: PASSWORD, fullName: `${orgName} Owner`, organizationName: orgName }
  )
  await call("POST", "/v1/auth/verify-email", null, { token: registration.body.verificationToken })
  const login = await call<{ session: { accessToken: string } }>("POST", "/v1/auth/login", null, {
    email,
    password: PASSWORD,
  })
  const token = login.body.session.accessToken
  const actor = await container.commands.resolveActorFromAccessToken(token)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', $3, now()) on conflict (id) do nothing`,
    [actor.userId, email, `${orgName} Owner`]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"posEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  return { token, actor }
}

// The WhatsApp app, paid, on a package (the AI one by default) and a billing period.
async function subscribe(
  organizationId: string,
  input: { packageId?: string; interval?: "monthly" | "yearly" } = {}
) {
  // Paying switches the app on (as the payment's activation does).
  const now = await database.query<{ settings: Record<string, unknown> | null }>(
    `select settings from organizations where id = $1`,
    [organizationId]
  )
  await database.query(`update organizations set settings = $2 where id = $1`, [
    organizationId,
    JSON.stringify({ ...(now.rows[0]?.settings ?? {}), whatsappEnabled: true }),
  ])
  await database.query(
    `insert into organization_subscriptions
       (id, organization_id, application, status, source, started_at, current_period_end,
        package_id, billing_interval)
     values ($1, $2, 'whatsapp', 'active', 'payment', now(), $3, $4, $5)`,
    [
      randomUUID(),
      organizationId,
      new Date(Date.now() + 200 * 86_400_000),
      input.packageId ?? AI_PACKAGE,
      input.interval ?? "yearly",
    ]
  )
}

interface PricingEntry {
  application: string
  packages: Array<{
    id: string
    name: string
    monthlyPriceHalalas: number | null
    yearlyPriceHalalas: number | null
    entitlements?: Record<string, unknown>
  }>
}

describe("the WhatsApp app's AI package and yearly-only Madar One", () => {
  it("sells three WhatsApp packages, the AI one at 5,999 a year, all by the year", async () => {
    const pricing = await call<PricingEntry[]>("GET", "/v1/public/pricing", null)
    const whatsapp = pricing.body.find((entry) => entry.application === "whatsapp")!
    expect(
      whatsapp.packages.map((pkg) => [pkg.name, pkg.monthlyPriceHalalas, pkg.yearlyPriceHalalas])
    ).toEqual([
      ["الأساسية", null, 79000],
      ["المتقدمة", null, 149000],
      ["الذكاء الاصطناعي", null, 599_900],
    ])
    // Every Madar One package with a yearly price is shown by the year only.
    for (const entry of pricing.body) {
      for (const pkg of entry.packages) {
        if (pkg.yearlyPriceHalalas !== null && pkg.entitlements?.businessEdition !== true) {
          expect(pkg.monthlyPriceHalalas).toBeNull()
        }
      }
    }
  })

  it("refuses a new monthly checkout, and still renews a monthly subscriber monthly", async () => {
    const shop = await signIn("owner@shop.test", "Shop")
    const pricing = await call<PricingEntry[]>("GET", "/v1/pricing", shop.token)
    const advanced = pricing.body
      .find((entry) => entry.application === "whatsapp")!
      .packages.find((pkg) => pkg.name === "المتقدمة")!
    const monthly = await call<{ code: string }>(
      "POST",
      "/v1/billing/moyasar/checkout",
      shop.token,
      { application: "whatsapp", packageId: advanced.id, interval: "monthly" }
    )
    expect(monthly).toMatchObject({ status: 409, body: { code: "YEARLY_ONLY" } })
    const yearly = await call<{ amount: number }>(
      "POST",
      "/v1/billing/moyasar/checkout",
      shop.token,
      { application: "whatsapp", packageId: advanced.id, interval: "yearly" }
    )
    expect(yearly).toMatchObject({ status: 201, body: { amount: 149000 } })

    // A store already paying monthly keeps its monthly price and can renew it.
    const old = await signIn("owner@old.test", "Old")
    await subscribe(old.actor.organizationId, { packageId: advanced.id, interval: "monthly" })
    const oldPricing = await call<PricingEntry[]>("GET", "/v1/pricing", old.token)
    const oldAdvanced = oldPricing.body
      .find((entry) => entry.application === "whatsapp")!
      .packages.find((pkg) => pkg.name === "المتقدمة")!
    expect(oldAdvanced.monthlyPriceHalalas).toBe(14900)
    // Its other apps are by the year, like everyone's.
    const oldPos = oldPricing.body.find((entry) => entry.application === "pos")!
    expect(oldPos.packages.every((pkg) => pkg.monthlyPriceHalalas === null)).toBe(true)
    const renew = await call<{ amount: number }>(
      "POST",
      "/v1/billing/moyasar/checkout",
      old.token,
      { application: "whatsapp", packageId: advanced.id, interval: "monthly" }
    )
    expect(renew).toMatchObject({ status: 201, body: { amount: 14900 } })
  })

  it("opens the inbox, the flows and the support desk with the AI package only", async () => {
    const shop = await signIn("owner@shop.test", "Shop")
    const closed = await call<{ code: string; details?: { feature: string } }>(
      "GET",
      "/v1/business/inbox",
      shop.token
    )
    expect(closed).toMatchObject({ status: 403, body: { code: "PLAN_FEATURE_NOT_INCLUDED" } })
    expect((await call("GET", "/v1/business/tickets", shop.token)).status).toBe(403)
    const plan = await call<{ ai: boolean }>("GET", "/v1/whatsapp/messaging-plan", shop.token)
    expect(plan.body.ai).toBe(false)

    await subscribe(shop.actor.organizationId)
    expect(
      (await call<{ ai: boolean }>("GET", "/v1/whatsapp/messaging-plan", shop.token)).body.ai
    ).toBe(true)
    const inbox = await call<{ items: unknown[] }>("GET", "/v1/business/inbox", shop.token)
    expect(inbox).toMatchObject({ status: 200, body: { items: [] } })
    expect((await call("GET", "/v1/business/inbox/settings", shop.token)).status).toBe(200)
    // The support desk comes with it; the CRM does not.
    expect((await call("GET", "/v1/business/tickets", shop.token)).status).toBe(200)
    expect((await call("GET", "/v1/business/leads", shop.token)).status).toBe(403)

    const order = await call<{ id: string }>("POST", "/v1/business/chat-flows", shop.token, {
      name: "أين طلبي؟",
      trigger: { type: "keyword", words: ["طلبي"] },
      steps: [
        { id: "a1", type: "ask", text: "رقم الطلب؟", saveAs: "رقم الطلب" },
        {
          id: "a2",
          type: "lookup",
          sourceId: "store:order",
          inputs: { order_number: "{رقم الطلب}" },
          notFound: null,
        },
        { id: "a3", type: "ai", instruction: null },
      ],
    })
    expect(order.status).toBe(201)
    const list = await call<{ items: Array<{ id: string }> }>(
      "GET",
      "/v1/business/chat-flows",
      shop.token
    )
    expect(list.body.items.map((flow) => flow.id)).toEqual([order.body.id])

    // What a flow can fetch: the store's own, built in, beside the company's own system.
    const none = await call<{ items: unknown[]; builtIn: unknown[] }>(
      "GET",
      "/v1/business/data-sources",
      shop.token
    )
    expect(none.body).toMatchObject({ items: [], builtIn: [] })
    await database.query(
      `insert into products (id, organization_id, product_type, name, status, sell_price,
         stock_quantity)
       values ($1, $2, 'simple', 'عطر عود', 'active', 100, 3)`,
      [randomUUID(), shop.actor.organizationId]
    )
    const sources = await call<{ builtIn: Array<{ id: string }> }>(
      "GET",
      "/v1/business/data-sources",
      shop.token
    )
    expect(sources.body.builtIn.map((source) => source.id)).toEqual(["store:products"])
  })

  it("answers 500 AI conversations a month, and sells 1,000 more to an AI store only", async () => {
    const shop = await signIn("owner@shop.test", "Shop")
    await subscribe(shop.actor.organizationId)
    const settings = await call<{ aiUsage: { limit: number; used: number; packs: number } }>(
      "GET",
      "/v1/business/inbox/settings",
      shop.token
    )
    expect(settings.body.aiUsage).toMatchObject({ limit: 500, used: 0, packs: 0 })
    const pack = await call<{ amount: number }>(
      "POST",
      "/v1/billing/moyasar/addon-checkout",
      shop.token,
      { addonCode: "business_ai_pack", interval: "yearly" }
    )
    expect(pack.status).toBe(201)
    expect(pack.body.amount).toBe(150_000)
    // Not the Business modules.
    const salesModule = await call<{ code: string }>(
      "POST",
      "/v1/billing/moyasar/addon-checkout",
      shop.token,
      { addonCode: "business_sales", interval: "yearly" }
    )
    expect(salesModule.body.code).toBe("ADDON_UNAVAILABLE")

    // A store on the advanced package has no AI to add conversations to.
    const pricing = await call<PricingEntry[]>("GET", "/v1/pricing", shop.token)
    const advanced = pricing.body
      .find((entry) => entry.application === "whatsapp")!
      .packages.find((pkg) => pkg.name === "المتقدمة")!
    const other = await signIn("owner@other.test", "Other")
    await subscribe(other.actor.organizationId, { packageId: advanced.id })
    const refused = await call<{ code: string }>(
      "POST",
      "/v1/billing/moyasar/addon-checkout",
      other.token,
      { addonCode: "business_ai_pack", interval: "yearly" }
    )
    expect(refused.body.code).toBe("ADDON_UNAVAILABLE")
  })

  it("answers a Salla order to its own customer only, and products with price and stock", async () => {
    const shop = await signIn("owner@shop.test", "Shop")
    const org = shop.actor.organizationId
    const connection = randomUUID()
    await database.query(
      `insert into salla_oauth_connections (id, organization_id, project_id, status,
         created_by_user_id, updated_by_user_id)
       values ($1, $2, $3, 'connected', $4, $4)`,
      [connection, org, randomUUID(), shop.actor.userId]
    )
    await database.query(
      `insert into salla_records (id, connection_id, customer_id, entity_type, entity_id,
         record_date, payload)
       values ($1, $2, 'c1', 'orders', '9001', current_date, $3)`,
      [
        randomUUID(),
        connection,
        JSON.stringify({
          reference_id: 5521,
          status: { name: "تم الشحن" },
          total: { amount: 230 },
          customer: { mobile_code: "+966", mobile: "551234567" },
          items: [{ name: "عطر عود", quantity: 2 }],
          shipping: { shipment: { tracking_link: "https://track.example/5521" } },
        }),
      ]
    )
    await database.query(
      `insert into products (id, organization_id, product_type, name, status, sell_price,
         stock_quantity)
       values ($1, $2, 'simple', 'عطر عود ملكي', 'active', 100, 0)`,
      [randomUUID(), org]
    )
    const assistant = new WhatsAppStoreAssistant(database)
    expect((await assistant.sources(org)).map((source) => source.id)).toEqual([
      "store:products",
      "store:order",
    ])

    const mine = await assistant.run(
      org,
      "store:order",
      { order_number: "#٥٥٢١" },
      { phone: "966551234567" }
    )
    expect(mine.outcome).toBe("found")
    expect(Object.fromEntries(mine.fields.map((field) => [field.key, field.value]))).toMatchObject({
      order_number: "5521",
      status: "تم الشحن",
      tracking: "https://track.example/5521",
    })
    // From another mobile, the number alone tells nothing of the order but that its mobile is
    // needed; with that mobile typed beside it, the order is told.
    const other = await assistant.run(
      org,
      "store:order",
      { order_number: "5521" },
      { phone: "966500000000" }
    )
    expect(other.fields.map((field) => field.key)).toEqual(["order_number", "status", "note"])
    expect(JSON.stringify(other.fields)).not.toContain("track.example")
    expect(
      await assistant.run(
        org,
        "store:order",
        { order_number: "5521", mobile: "0551234567" },
        { phone: "966500000000" }
      )
    ).toMatchObject({ outcome: "found" })
    // The customer is known by the mobile they write from.
    expect(await assistant.knows(org, "0551234567")).toBe(true)
    expect(await assistant.knows(org, "0500000000")).toBe(false)

    const products = await assistant.run(org, "store:products", { query: "عود" }, { phone: null })
    expect(products.outcome).toBe("found")
    expect(
      Object.fromEntries(products.fields.map((field) => [field.key, field.value]))
    ).toMatchObject({ product_1: "عطر عود ملكي", price_1: "115 ر.س", stock_1: "غير متوفر حاليًا" })
  })
})

describe("the day a customer means", () => {
  // 2027-01-07 is a Thursday.
  const today = "2027-01-07"
  it.each([
    ["2027-02-01", "2027-02-01"],
    ["اليوم", today],
    ["بكرة", "2027-01-08"],
    ["بكره", "2027-01-08"],
    ["غدًا", "2027-01-08"],
    ["بعد بكرة", "2027-01-09"],
    ["الخميس", today],
    ["السبت", "2027-01-09"],
    ["الأحد", "2027-01-10"],
    ["١٥/١", "2027-01-15"],
    ["3/1", "2028-01-03"],
    ["أي وقت", today],
  ])("%s → %s", (said, expected) => {
    expect(dayFrom(said, today)).toBe(expected)
  })
})
