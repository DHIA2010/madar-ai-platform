// @vitest-environment node
//
// One platform (decided 27 December 2026, migration 252): Madar Business is part of Madar One.
// Each part opens with a Madar One app -- the CRM app (its الاحترافية package for the outside
// CRMs, automation, insights, billing), the WhatsApp app's AI package (the inbox and the support
// desk), the Ad Campaigns app (the ads-and-leads pages) -- and an account that was Madar Business
// keeps everything it had.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"

const PASSWORD = "VeryStrongPassword123!"
const AI_PACKAGE = "4d8b6f32-9e3c-4a74-bc5d-7fa02b3c4d01"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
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
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  await database.end()
})

async function call<T = Record<string, unknown>>(method: string, path: string, token: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  })
  return { status: response.status, body: (await response.json()) as T }
}

async function signIn(email: string, orgName: string, settings: Record<string, unknown> = {}) {
  const post = async (path: string, body: unknown) =>
    (
      await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json() as Promise<Record<string, never>>
  const registration = (await post("/v1/auth/register", {
    email,
    password: PASSWORD,
    fullName: `${orgName} Owner`,
    organizationName: orgName,
  })) as { verificationToken?: string }
  await post("/v1/auth/verify-email", { token: registration.verificationToken })
  const login = (await post("/v1/auth/login", { email, password: PASSWORD })) as {
    session?: { accessToken: string }
  }
  const token = login.session!.accessToken
  const actor = await container.commands.resolveActorFromAccessToken(token)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Owner', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', $4::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId, JSON.stringify(settings)]
  )
  return { token, org: actor.organizationId }
}

// A paid subscription to an app, on a package (or none).
async function subscribe(org: string, application: string, packageId: string | null = null) {
  await database.query(
    `insert into organization_subscriptions
       (id, organization_id, application, status, source, started_at, current_period_end,
        package_id, billing_interval)
     values ($1, $2, $3, 'active', 'payment', now(), $4, $5, 'yearly')`,
    [randomUUID(), org, application, new Date(Date.now() + 300 * 86_400_000), packageId]
  )
}

async function packageOf(application: string, name: string) {
  await call("GET", "/v1/public/pricing", "x").catch(() => undefined)
  const found = await database.query<{ id: string }>(
    `select id from platform_packages where application = $1 and name = $2`,
    [application, name]
  )
  return found.rows[0].id
}

describe("one platform: each part opens with its Madar One app", () => {
  it("opens nothing of the CRM, the inbox or the support desk to an account without their apps", async () => {
    const shop = await signIn("owner@shop.test", "Shop", { posEnabled: true })
    await subscribe(shop.org, "pos")
    for (const path of [
      "/v1/business/leads",
      "/v1/business/inbox",
      "/v1/business/tickets",
      "/v1/business/overview",
      "/v1/business/campaigns",
    ]) {
      const answer = await call<{ code: string }>("GET", path, shop.token)
      expect([path, answer.status, answer.body.code]).toEqual([
        path,
        403,
        "PLAN_FEATURE_NOT_INCLUDED",
      ])
    }
    // An address that belongs to no part is not served.
    expect((await call("GET", "/v1/business/nothing-here", shop.token)).status).toBe(404)
  })

  it("opens the CRM with its app, and its الاحترافية pages with that package", async () => {
    const company = await signIn("owner@crm.test", "CRM Co")
    await subscribe(company.org, "crm", await packageOf("crm", "الأساسية"))
    const plan = await call<Record<string, unknown>>("GET", "/v1/entitlements", company.token)
    expect(plan.body).toMatchObject({ businessSales: true, crmPro: false, businessAgent: false })
    for (const path of [
      "/v1/business/leads",
      "/v1/business/deals",
      "/v1/business/customers",
      "/v1/business/agenda",
      "/v1/business/overview",
      "/v1/business/crm",
    ]) {
      expect([path, (await call("GET", path, company.token)).status]).toEqual([path, 200])
    }
    for (const path of [
      "/v1/business/insights",
      "/v1/business/payments",
      "/v1/business/automations",
    ]) {
      const answer = await call<{ details?: { feature: string } }>("GET", path, company.token)
      expect([path, answer.status, answer.body.details?.feature]).toEqual([path, 403, "crmPro"])
    }
    // Not the inbox: it comes with the WhatsApp app's AI package.
    expect((await call("GET", "/v1/business/inbox", company.token)).status).toBe(403)
    // The sales flow is a custom report source with the CRM.
    const sources = await call<Array<{ key: string }>>("GET", "/v1/reports/catalog", company.token)
    expect(sources.body.some((source) => source.key === "biz_leads")).toBe(true)

    const pro = await signIn("owner@crm-pro.test", "CRM Pro Co")
    await subscribe(pro.org, "crm", await packageOf("crm", "الاحترافية"))
    for (const path of [
      "/v1/business/insights",
      "/v1/business/payments",
      "/v1/business/automations",
    ]) {
      expect([path, (await call("GET", path, pro.token)).status]).toEqual([path, 200])
    }
  })

  it("opens the inbox and the support desk with the WhatsApp app's AI package", async () => {
    const store = await signIn("owner@store.test", "Store", { whatsappEnabled: true })
    await subscribe(store.org, "whatsapp", AI_PACKAGE)
    const plan = await call<Record<string, unknown>>("GET", "/v1/entitlements", store.token)
    expect(plan.body).toMatchObject({
      businessAgent: true,
      businessSupport: true,
      businessAi: true,
      businessSales: false,
    })
    for (const path of [
      "/v1/business/inbox",
      "/v1/business/chat-flows",
      "/v1/business/tickets",
      "/v1/business/data-sources",
      "/v1/business/automations",
    ]) {
      expect([path, (await call("GET", path, store.token)).status]).toEqual([path, 200])
    }
    expect((await call("GET", "/v1/business/leads", store.token)).status).toBe(403)
  })

  it("opens the ads-and-leads pages with the Ad Campaigns app", async () => {
    const shop = await signIn("owner@ads.test", "Ads", { advertisingEnabled: true })
    await subscribe(shop.org, "advertising", await packageOf("advertising", "أساسي"))
    for (const path of ["/v1/business/campaigns", "/v1/business/timeline"]) {
      expect([path, (await call("GET", path, shop.token)).status]).toEqual([path, 200])
    }
    expect((await call("GET", "/v1/business/leads", shop.token)).status).toBe(403)
  })

  it("brings the CRM with Madar Complete only once Madar Admin shows the CRM app", async () => {
    const all = await signIn("owner@complete.test", "Complete Co")
    await subscribe(all.org, "madarComplete")
    await packageOf("crm", "الأساسية")
    const before = await call<Record<string, unknown>>("GET", "/v1/entitlements", all.token)
    expect(before.body).toMatchObject({ businessSales: false, crmPro: false, businessAds: true })
    await database.query(
      `update platform_app_pricing set is_visible = true where application = 'crm'`
    )
    const after = await call<Record<string, unknown>>("GET", "/v1/entitlements", all.token)
    expect(after.body).toMatchObject({ businessSales: true, crmPro: true })
  })

  it("keeps everything for an account that was Madar Business", async () => {
    const old = await signIn("owner@old.test", "Old Co", {
      edition: "business",
      advertisingEnabled: true,
    })
    const plan = await call<Record<string, unknown>>("GET", "/v1/entitlements", old.token)
    expect(plan.body).toMatchObject({
      businessSales: true,
      businessAgent: true,
      businessSupport: true,
      businessAds: true,
      crmPro: true,
    })
    for (const path of ["/v1/business/leads", "/v1/business/inbox", "/v1/business/tickets"]) {
      expect([path, (await call("GET", path, old.token)).status]).toEqual([path, 200])
    }
  })
})
