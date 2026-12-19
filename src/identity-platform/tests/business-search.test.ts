// @vitest-environment node
// Madar Business: a company's own Search Console through its Google sign-in. Google is stood
// in for; the tables are real queries (pg-mem).

import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessSearchService } from "../business/search"
import { StaticGoogleAnalyticsOAuthCredentialsProvider } from "../google-analytics-oauth/google-analytics-credentials"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { SearchConsoleClient } from "../seo/search-console"
import { SeoService } from "../seo/service"

let database: PostgresDatabase
// What "Google" was asked, and the properties each access token can read.
let calls: Array<{ url: string; body: string }> = []
let sitesOf: Record<string, string[]> = {}

const google = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  const body = String(init?.body ?? "")
  calls.push({ url, body })
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
  if (url.includes("oauth2.googleapis.com/token")) {
    const params = new URLSearchParams(body)
    if (params.get("grant_type") === "authorization_code") {
      const code = params.get("code") ?? ""
      if (code === "bad") return json({ error: "invalid_grant" }, 400)
      const idToken = `x.${Buffer.from(JSON.stringify({ email: `${code}@firm.test` })).toString("base64url")}.y`
      return json({
        access_token: `access-${code}`,
        refresh_token: `refresh-${code}`,
        expires_in: 3600,
        scope:
          code === "noscope"
            ? "openid email"
            : "openid email https://www.googleapis.com/auth/webmasters.readonly",
        id_token: idToken,
      })
    }
    return json({
      access_token: `access-${(params.get("refresh_token") ?? "").replace("refresh-", "")}`,
      expires_in: 3600,
    })
  }
  const token = String((init?.headers as Record<string, string>)?.authorization ?? "").replace(
    "Bearer ",
    ""
  )
  const person = token.replace("access-", "")
  if (url.endsWith("/sites")) {
    return json({
      siteEntry: (sitesOf[person] ?? []).map((siteUrl) => ({
        siteUrl,
        permissionLevel: "siteOwner",
      })),
    })
  }
  if (url.includes("/searchAnalytics/query")) {
    const asked = JSON.parse(body) as { dimensions: string[] }
    const first = asked.dimensions[0]
    const key =
      first === "date"
        ? "2026-12-10"
        : first === "query"
          ? "نظام crm"
          : first === "page"
            ? "https://firm.test/pricing"
            : null
    return json({
      rows: [
        {
          keys: key ? [key, ...(asked.dimensions[1] ? ["2026-12-10"] : [])] : [],
          clicks: 12,
          impressions: 300,
          ctr: 0.04,
          position: 6.5,
        },
      ],
    })
  }
  return json({}, 404)
}) as typeof fetch

function service() {
  const seo = new SeoService(
    database,
    (key) => new SearchConsoleClient(key),
    (plain) => `sealed:${plain}`,
    (sealed) => sealed.replace("sealed:", "")
  )
  return new BusinessSearchService(
    database,
    seo,
    (plain) => `sealed:${plain}`,
    (sealed) => sealed.replace("sealed:", ""),
    new StaticGoogleAnalyticsOAuthCredentialsProvider({
      clientId: "client",
      clientSecret: "secret",
      redirectUri: "https://api.madar.test/v1/integrations/google-analytics/oauth/callback",
    }),
    google
  )
}

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  calls = []
  sitesOf = {}
})

afterEach(async () => {
  await database.end()
})

describe("a company's Search Console", () => {
  it("connects with Google, reads its own property, and never another company's", async () => {
    const search = service()
    const one = randomUUID()
    const two = randomUUID()
    expect(await search.status(one)).toMatchObject({ available: true, connected: false })

    const started = await search.start(one, randomUUID())
    const asked = new URL(started.url)
    expect(asked.searchParams.get("redirect_uri")).toBe(
      "https://api.madar.test/v1/public/business/search/callback"
    )
    expect(asked.searchParams.get("scope")).toContain("webmasters.readonly")
    const state = asked.searchParams.get("state") ?? ""

    // One property: picked straight away.
    sitesOf.sara = ["sc-domain:firm.test"]
    expect(await search.callback({ code: "sara", state })).toContain("google=connected")
    expect(await search.status(one)).toMatchObject({
      connected: true,
      googleEmail: "sara@firm.test",
      siteUrl: "sc-domain:firm.test",
    })
    // The state works once.
    expect(await search.callback({ code: "sara", state })).toContain("google=expired")
    // The token is kept sealed, never as Google gave it.
    const stored = await database.query<{ sealed_refresh_token: string }>(
      `select sealed_refresh_token from biz_search_console`
    )
    expect(stored.rows[0].sealed_refresh_token).toBe("sealed:refresh-sara")

    await search.addKeywords(one, [" نظام  CRM ", "نظام crm", "برنامج مبيعات"])
    const report = await search.report(one, { country: "sau" })
    expect(report.siteUrl).toBe("sc-domain:firm.test")
    expect(report.totals).toMatchObject({ clicks: 12, impressions: 300 })
    expect(report.queries[0]).toMatchObject({ key: "نظام crm", position: 6.5 })
    expect(report.tracked.map((entry) => entry.keyword)).toEqual(["نظام crm", "برنامج مبيعات"])
    expect(report.tracked[0].current?.position).toBe(6.5)

    // Another company with several properties picks one -- only among its own.
    sitesOf.omar = ["https://shop.test/", "sc-domain:other.test"]
    const second =
      new URL((await search.start(two, randomUUID())).url).searchParams.get("state") ?? ""
    await search.callback({ code: "omar", state: second })
    const waiting = await search.status(two)
    expect(waiting).toMatchObject({ connected: true, siteUrl: null })
    expect(waiting.sites).toEqual(["https://shop.test/", "sc-domain:other.test"])
    await expect(search.report(two, {})).rejects.toMatchObject({
      code: "BUSINESS_SEARCH_NOT_CONNECTED",
    })
    await expect(search.pickSite(two, "sc-domain:firm.test")).rejects.toMatchObject({
      code: "BUSINESS_SEARCH_NOT_VALID",
    })
    expect((await search.pickSite(two, "https://shop.test/")).siteUrl).toBe("https://shop.test/")

    expect(await search.disconnect(one)).toMatchObject({ connected: false, siteUrl: null })
    await expect(search.report(one, {})).rejects.toMatchObject({
      code: "BUSINESS_SEARCH_NOT_CONNECTED",
    })
  })

  it("ends on the page with the reason when Google says no", async () => {
    const search = service()
    const org = randomUUID()
    const state = async () =>
      new URL((await search.start(org, randomUUID())).url).searchParams.get("state") ?? ""
    expect(await search.callback({ error: "access_denied", state: await state() })).toContain(
      "google=declined"
    )
    expect(await search.callback({ code: "noscope", state: await state() })).toContain(
      "google=declined"
    )
    expect(await search.callback({ code: "bad", state: await state() })).toContain("google=failed")
    expect(await search.callback({ code: "x", state: "unknown" })).toContain("google=expired")
    expect(await search.status(org)).toMatchObject({ connected: false })
  })
})
