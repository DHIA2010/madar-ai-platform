// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- the API answers are read loosely here */
//
// ChatGPT Ads (chatgpt-ads/): connecting with a pasted OpenAI Ads API key (checked live, kept
// encrypted), syncing campaigns, ad groups, ads and daily numbers, seeing them in the campaigns
// list, switching them on and off, and deleting the connection.

import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { ChatGptAdsIntegrationProvider } from "../integrations/chatgpt-ads/provider"
import { runIdentityMigrations, runSqlFile } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

const GOOD_KEY = "sk-ads-good-key-1234567890"
const OPENAI = "https://api.ads.openai.com/v1"

// OpenAI's Ads API as Madar uses it: the account, the three lists, daily insights, and the
// pause / activate calls (recorded).
function fakeOpenAi() {
  const calls: Array<{ method: string; path: string }> = []
  const nativeFetch = globalThis.fetch
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  vi.spyOn(globalThis, "fetch").mockImplementation(async (rawInput, init) => {
    const url = new URL(typeof rawInput === "string" ? rawInput : rawInput.toString())
    if (!url.toString().startsWith(OPENAI)) return nativeFetch(rawInput, init)
    const auth = new Headers(init?.headers).get("authorization")
    if (auth !== `Bearer ${GOOD_KEY}`) {
      return json({ error: { message: "Invalid API key", code: "invalid_api_key" } }, 401)
    }
    const path = url.pathname.replace(/^\/v1/, "")
    const method = init?.method ?? "GET"
    calls.push({ method, path })
    if (path === "/ad_account") {
      return json({ id: "acct_1", name: "مدار", currency_code: "SAR", timezone: "Asia/Riyadh" })
    }
    if (path === "/campaigns") {
      return json({
        object: "list",
        data: [{ id: "cmp_1", name: "مخزون واحد", status: "active", objective: "conversions" }],
        has_more: false,
        last_id: "cmp_1",
      })
    }
    if (path === "/ad_groups") {
      return json({
        object: "list",
        data: [{ id: "adg_1", name: "تجار سلة", status: "active", campaign_id: "cmp_1" }],
        has_more: false,
      })
    }
    if (path === "/ads") {
      return json({
        object: "list",
        data: [{ id: "ad_1", name: "إعلان 1", status: "paused", ad_group_id: "adg_1" }],
        has_more: false,
      })
    }
    if (path === "/ad_account/insights") {
      const level = url.searchParams.get("aggregation_level")
      const key =
        level === "campaign" ? "campaign_id" : level === "ad_group" ? "ad_group_id" : "ad_id"
      const id = level === "campaign" ? "cmp_1" : level === "ad_group" ? "adg_1" : "ad_1"
      return json({
        object: "list",
        data: [
          {
            [key]: id,
            start_time: "2026-12-01T00:00:00+03:00",
            impressions: 1000,
            clicks: 20,
            spend: 50.5,
            conversions: 2,
          },
          {
            [key]: id,
            start_time: "2026-12-02T00:00:00+03:00",
            impressions: 500,
            clicks: 5,
            spend: 10,
            conversions: 1,
          },
        ],
        has_more: false,
      })
    }
    if (method === "POST" && /\/(pause|activate)$/.test(path)) return json({ ok: true })
    return json({ error: { message: "not found" } }, 404)
  })
  return calls
}

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"

  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await runSqlFile(
    database,
    `${process.cwd()}/src/project-platform/migrations/001_project_core.sql`
  )

  container = createIdentityPlatform({ mode: "memory" })
  ;(container.infrastructure as { database?: PostgresDatabase }).database = database
  container.infrastructure.integrations?.register(new ChatGptAdsIntegrationProvider(database))

  server = createIdentityApiServer(container)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  vi.restoreAllMocks()
  if (server) {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
  }
  await database.end()
})

async function signIn(email: string, orgName: string) {
  const registered = (await (
    await fetch(`${baseUrl}/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email,
        password: "VeryStrongPassword123!",
        fullName: "Ads Test",
        organizationName: orgName,
      }),
    })
  ).json()) as { verificationToken: string }
  await fetch(`${baseUrl}/v1/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: registered.verificationToken }),
  })
  const login = (await (
    await fetch(`${baseUrl}/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "VeryStrongPassword123!" }),
    })
  ).json()) as { session: { accessToken: string } }
  const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Ads Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  // The ad campaigns app, on.
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"advertisingEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }
  return { token: login.session.accessToken, actor }
}

async function call(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any }
}

describe("ChatGPT Ads connector", () => {
  it("connects with a key, syncs, shows the campaigns and switches them", async () => {
    const calls = fakeOpenAi()
    const { token } = await signIn("chatgpt-ads@example.com", "ChatGPT Ads Shop")

    // A wrong key is refused before anything is kept.
    const refused = await call(token, "POST", "/v1/integrations/chatgpt-ads/direct-connect", {
      accessToken: "sk-ads-wrong-key-000000",
    })
    expect(refused.status).toBe(400)
    expect(refused.body.code).toBe("CHATGPT_ADS_KEY_INVALID")

    const connected = await call(token, "POST", "/v1/integrations/chatgpt-ads/direct-connect", {
      accessToken: GOOD_KEY,
    })
    expect(connected.status).toBe(200)
    expect(connected.body).toMatchObject({
      status: "connected",
      providerAccountId: "acct_1",
      providerAccountName: "مدار",
      customerAccounts: [{ customerId: "acct_1", isSelected: true }],
    })
    const connectionId = connected.body.id as string
    // The key is stored encrypted, never as typed.
    const stored = await database.query<{ encrypted_api_key: string }>(
      `select encrypted_api_key from chatgpt_ads_connections where id = $1`,
      [connectionId]
    )
    expect(stored.rows[0].encrypted_api_key).toMatch(/^v1:/)
    expect(stored.rows[0].encrypted_api_key).not.toContain(GOOD_KEY)

    const active = await call(token, "GET", "/v1/integrations/chatgpt-ads/connection")
    expect(active.body.connection).toMatchObject({ id: connectionId, status: "connected" })

    const synced = await call(token, "POST", "/v1/integrations/chatgpt-ads/sync", {
      connectionId,
      customerId: "acct_1",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      idempotencyKey: "first-sync",
    })
    expect(synced.status).toBe(200)
    expect(synced.body).toMatchObject({
      status: "completed",
      metrics: { campaigns: 1, adGroups: 1, ads: 1, insights: 6 },
    })

    // In the campaigns list, as ChatGPT, with the two days added up.
    const list = await call(
      token,
      "GET",
      "/v1/campaigns/performance/campaigns?startDate=2026-12-01&endDate=2026-12-02"
    )
    expect(list.status).toBe(200)
    const items = (list.body.items ?? list.body) as any[]
    const campaign = items.find((row) => row.platform === "ChatGPT")
    expect(campaign).toMatchObject({
      name: "مخزون واحد",
      status: "ACTIVE",
      spend: 60.5,
      impressions: 1500,
      clicks: 25,
      conversions: 3,
      currency: "SAR",
    })
    expect(campaign.id).toBe(`chatgpt_ads:${connectionId}:acct_1:cmp_1`)

    const groups = await call(
      token,
      "GET",
      `/v1/campaigns/performance/ad-groups?startDate=2026-12-01&endDate=2026-12-02&campaignId=${encodeURIComponent(campaign.id)}`
    )
    expect(groups.body.items).toEqual([
      expect.objectContaining({ name: "تجار سلة", spend: 60.5, level: "adGroup" }),
    ])

    // Switched off on OpenAI, and shown off at once.
    const paused = await call(token, "POST", "/v1/campaigns/control/status", {
      id: campaign.id,
      level: "campaign",
      active: false,
    })
    expect(paused.status).toBe(200)
    expect(paused.body).toMatchObject({ status: "PAUSED" })
    expect(calls).toContainEqual({ method: "POST", path: "/campaigns/cmp_1/pause" })

    const deleted = await call(token, "DELETE", `/v1/integrations/${connectionId}`)
    expect(deleted.status).toBe(204)
    const left = await database.query(
      `select 1 from chatgpt_ads_records where connection_id = $1`,
      [connectionId]
    )
    expect(left.rows).toHaveLength(0)
  })
})
