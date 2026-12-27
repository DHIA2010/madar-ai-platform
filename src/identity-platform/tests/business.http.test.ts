// @vitest-environment node
// Madar Business (migration 224): a company's leads, deals and invoices against its ad spend.
// Real Postgres queries (pg-mem); the ad account is a Meta connection with two campaigns.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { FlowReader } from "../business/crm/flow"
import { type CrmConnector, dealRow, leadRow } from "../business/crm/connector"
import { BusinessCrmService } from "../business/crm/service"
import { ZohoCrmConnector } from "../business/crm/zoho"
import { BusinessMetaLeadsService } from "../business/meta-leads"
import { BusinessService } from "../business/service"
import { classifySource, dateOf, dealStageOf, leadStatusOf, phoneKey } from "../business/sources"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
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
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  await database.end()
})

async function call<T = Record<string, never>>(
  method: string,
  path: string,
  token?: string,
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
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T }
}

async function signIn(email: string, orgName: string, advertising = true, business = true) {
  const password = "VeryStrongPassword123!"
  const registration = await call<{ verificationToken: string }>(
    "POST",
    "/v1/auth/register",
    undefined,
    {
      email,
      password,
      fullName: `${orgName} Owner`,
      organizationName: orgName,
    }
  )
  await call("POST", "/v1/auth/verify-email", undefined, {
    token: registration.body.verificationToken,
  })
  const login = await call<{ session: { accessToken: string } }>(
    "POST",
    "/v1/auth/login",
    undefined,
    {
      email,
      password,
    }
  )
  const token = login.body.session.accessToken
  const actor = await container.commands.resolveActorFromAccessToken(token)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Owner', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', $4::jsonb) on conflict (id) do nothing`,
    [
      actor.organizationId,
      orgName,
      actor.userId,
      JSON.stringify({
        advertisingEnabled: advertising,
        ...(business ? { edition: "business" } : {}),
      }),
    ]
  )
  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }
  return { token, actor }
}

const today = new Date().toISOString().slice(0, 10)

// A Meta ad account with two campaigns that spent today: 400 and 250.
async function metaAccount(actor: {
  organizationId: string
  workspaceId: string | null
  userId: string
}) {
  const connectionId = randomUUID()
  await database.query(
    `insert into meta_oauth_connections (
       id, organization_id, workspace_id, project_id, status, created_by_user_id, updated_by_user_id, created_at, updated_at
     ) values ($1,$2,$3,$4,'connected',$5,$5,now(),now())`,
    [connectionId, actor.organizationId, actor.workspaceId, randomUUID(), actor.userId]
  )
  const record = (entityType: string, entityId: string, payload: Record<string, unknown>) =>
    database.query(
      `insert into meta_records (
         id, connection_id, customer_id, entity_type, entity_id, record_date, payload, created_at, updated_at
       ) values ($1,$2,'act_1',$3,$4,$5::date,$6::jsonb,now(),now())`,
      [randomUUID(), connectionId, entityType, entityId, today, JSON.stringify(payload)]
    )
  await record("campaigns", "c-100", { name: "Lead Gen Riyadh", status: "ACTIVE" })
  await record("campaigns", "c-200", { name: "Awareness Video", status: "ACTIVE" })
  await record("insights", `c-100:${today}`, {
    campaign_id: "c-100",
    spend: "400",
    impressions: "9000",
    clicks: "300",
    date_start: today,
  })
  // Inside the first campaign: one ad set with two ads.
  await record("adsets", "s-1", { name: "Riyadh Managers", status: "ACTIVE", campaign_id: "c-100" })
  await record("adset_insights", `s-1:${today}`, {
    campaign_id: "c-100",
    adset_id: "s-1",
    spend: "400",
    impressions: "9000",
    clicks: "300",
    date_start: today,
  })
  for (const [id, name, spend] of [
    ["a-1", "Video A", "300"],
    ["a-2", "Carousel B", "100"],
  ]) {
    await record("ads", id, { name, status: "ACTIVE", campaign_id: "c-100", adset_id: "s-1" })
    await record("ad_insights", `${id}:${today}`, {
      campaign_id: "c-100",
      adset_id: "s-1",
      ad_id: id,
      spend,
      impressions: "4500",
      clicks: "150",
      date_start: today,
    })
  }
  await record("insights", `c-200:${today}`, {
    campaign_id: "c-200",
    spend: "250",
    impressions: "20000",
    clicks: "500",
    date_start: today,
  })
  return connectionId
}

interface CampaignRow {
  id: string
  name: string
  platform: string
  inAdAccount: boolean
  spend: number | null
  leads: number
  mql: number
  sql: number
  lost: number
  impressions: number
  ctr: number | null
  costPerSql: number | null
  deals: number
  won: number
  revenue: number
  collected: number
  costPerLead: number | null
  roas: number | null
  campaignKeys: string[]
}

describe("reading what arrives", () => {
  it("names the source, the status and the date whatever way they were written", () => {
    expect(classifySource({ clickIdType: "google" })).toBe("google_ads")
    expect(classifySource({ utmSource: "Facebook", utmMedium: "cpc" })).toBe("meta_ads")
    expect(classifySource({ utmSource: "snapchat" })).toBe("snapchat_ads")
    expect(classifySource({ utmSource: "google", utmMedium: "organic" })).toBe("organic")
    expect(classifySource({ utmSource: "instagram", utmMedium: "social" })).toBe("social")
    expect(classifySource({ utmSource: "newsletter", utmMedium: "email" })).toBe("email")
    expect(classifySource({ referrer: "www.google.com" })).toBe("organic")
    expect(classifySource({ hasTracking: true })).toBe("direct")
    expect(classifySource({})).toBe("unknown")

    expect(leadStatusOf("Not Qualified")).toBe("unqualified")
    expect(leadStatusOf("مؤهل")).toBe("sql")
    expect(leadStatusOf("Marketing Qualified Lead")).toBe("mql")
    expect(leadStatusOf("SQL")).toBe("sql")
    expect(leadStatusOf("غير مؤهل")).toBe("unqualified")
    expect(leadStatusOf("Attempted to Contact")).toBe("contacted")
    expect(leadStatusOf("")).toBe("new")
    expect(dealStageOf("Closed Won")).toBe("won")
    expect(dealStageOf("Closed Lost")).toBe("lost")
    expect(dealStageOf("Negotiation")).toBe("open")

    expect(phoneKey("0551234567")).toBe("966551234567")
    expect(phoneKey("+966 55 123 4567")).toBe("966551234567")
    expect(dateOf("03/11/2026")?.toISOString().slice(0, 10)).toBe("2026-11-03")
    expect(dateOf("2026-11-03")?.toISOString().slice(0, 10)).toBe("2026-11-03")
    expect(dateOf("soon")).toBeNull()
  })
})

describe("Madar Business", () => {
  it("sets each campaign's spend against the leads, deals and money it brought", async () => {
    const { token, actor } = await signIn("owner@b2b.test", "B2B Co")
    await metaAccount(actor)

    // Leads from a CRM sheet: two named after the campaign, one carrying the campaign's id,
    // one from search, one with nothing.
    const imported = await call<{ created: number; updated: number; invalid: number }>(
      "POST",
      "/v1/business/import",
      token,
      {
        kind: "leads",
        rows: [
          {
            externalId: "L1",
            fullName: "سارة",
            company: "شركة الأفق",
            email: "sara@ofoq.test",
            phone: "0551110001",
            status: "Qualified",
            utmSource: "facebook",
            utmMedium: "cpc",
            utmCampaign: "Lead Gen Riyadh",
            utmContent: "Video A",
            utmTerm: "Riyadh Managers",
          },
          {
            externalId: "L2",
            fullName: "فهد",
            email: "fahad@x.test",
            status: "Contacted",
            utmSource: "instagram",
            utmMedium: "paid_social",
            utmCampaign: "lead-gen-riyadh",
            utmContent: "a-2",
          },
          {
            externalId: "L3",
            fullName: "ريم",
            phone: "0551110003",
            clickId: "fb.1.2",
            clickIdType: "meta",
            utmCampaign: "c-100",
          },
          {
            externalId: "L4",
            fullName: "خالد",
            email: "k@y.test",
            utmSource: "google",
            utmMedium: "organic",
          },
          { externalId: "L5", fullName: "منى", phone: "0551110005" },
          { notes: "no person here" },
        ],
      }
    )
    expect(imported.body).toEqual({ created: 5, updated: 0, invalid: 1 })

    // Deals: one won for سارة (by the lead's id), one open for ريم (by her phone), one that
    // matches nobody.
    const deals = await call<{ created: number; linked: number }>(
      "POST",
      "/v1/business/import",
      token,
      {
        kind: "deals",
        rows: [
          {
            externalId: "D1",
            title: "اشتراك سنوي",
            leadExternalId: "L1",
            stage: "Closed Won",
            amount: "12,000.00",
          },
          {
            externalId: "D2",
            title: "تجديد",
            phone: "055 111 0003",
            stage: "Proposal",
            amount: "8000",
          },
          { externalId: "D3", title: "بلا مصدر", stage: "Closed Won", amount: "5000" },
        ],
      }
    )
    expect(deals.body).toMatchObject({ created: 3, linked: 2 })
    const invoices = await call<{ created: number; linked: number }>(
      "POST",
      "/v1/business/import",
      token,
      {
        kind: "invoices",
        rows: [
          {
            number: "INV-1",
            customer: "شركة الأفق",
            dealExternalId: "D1",
            amount: "12000",
            status: "Paid",
          },
        ],
      }
    )
    expect(invoices.body).toMatchObject({ created: 1, linked: 1 })

    const report = await call<{ items: CampaignRow[]; totals: Record<string, number | null> }>(
      "GET",
      "/v1/business/campaigns",
      token
    )
    expect(report.status).toBe(200)
    const leadGen = report.body.items.find((row) => row.name === "Lead Gen Riyadh")
    // Three leads reached it: by name, by the name's slug, and by the campaign's id.
    expect(leadGen).toMatchObject({
      platform: "meta_ads",
      inAdAccount: true,
      spend: 400,
      leads: 3,
      mql: 2,
      sql: 2,
      lost: 0,
      impressions: 9000,
      ctr: 0.0333,
      deals: 2,
      won: 1,
      revenue: 12000,
      collected: 12000,
      roas: 30,
    })
    expect(leadGen?.costPerLead).toBeCloseTo(133.33, 2)
    expect(leadGen?.campaignKeys.sort()).toEqual(["c-100", "lead-gen-riyadh"])
    // Money spent, nobody came.
    expect(report.body.items.find((row) => row.name === "Awareness Video")).toMatchObject({
      spend: 250,
      leads: 0,
      costPerLead: null,
    })
    expect(report.body.items.find((row) => row.platform === "organic")).toMatchObject({
      inAdAccount: false,
      spend: null,
      leads: 1,
    })
    expect(report.body.totals).toMatchObject({ spend: 650, leads: 5, won: 1, revenue: 12000 })
    // The cost of a lead counts the ads' leads only: 650 over 3.
    expect(report.body.totals.costPerLead).toBeCloseTo(216.67, 2)

    const overview = await call<{
      totals: { leads: number }
      platforms: Array<{ platform: string; leads: number; spend: number | null }>
      notes: Array<{ kind: string; name?: string }>
      tracking: { unknown: number; adUnmatched: number }
      trend: Array<{ leads: number; spend: number }>
    }>("GET", "/v1/business/overview", token)
    expect(overview.status).toBe(200)
    expect(overview.body.platforms.find((row) => row.platform === "meta_ads")).toMatchObject({
      leads: 3,
      spend: 650,
    })
    expect(overview.body.notes.map((note) => note.kind)).toEqual(
      expect.arrayContaining(["spend_without_leads", "best_return"])
    )
    expect(overview.body.notes.find((note) => note.kind === "spend_without_leads")?.name).toBe(
      "Awareness Video"
    )
    expect(overview.body.tracking).toMatchObject({ unknown: 1, adUnmatched: 0 })
    expect(overview.body.trend.reduce((sum, point) => sum + point.leads, 0)).toBe(5)
    expect(overview.body.trend.reduce((sum, point) => sum + point.spend, 0)).toBe(650)

    // Inside the campaign: its ad set, then that ad set's two ads. سارة named the ad set and
    // the ad by name, فهد the ad by its id; ريم named neither.
    const campaignId = encodeURIComponent(
      report.body.items.find((row) => row.name === "Lead Gen Riyadh")!.id
    )
    const groups = await call<{ level: string; items: Array<CampaignRow & { id: string }> }>(
      "GET",
      `/v1/business/campaigns/breakdown?campaignId=${campaignId}`,
      token
    )
    expect(groups.body.level).toBe("adGroup")
    expect(groups.body.items.find((row) => row.name === "Riyadh Managers")).toMatchObject({
      spend: 400,
      leads: 1,
      won: 1,
      revenue: 12000,
    })
    expect(groups.body.items.find((row) => row.id === "untagged")).toMatchObject({
      leads: 2,
      spend: null,
    })
    const groupId = encodeURIComponent(
      groups.body.items.find((row) => row.name === "Riyadh Managers")!.id
    )
    const ads = await call<{ level: string; items: Array<CampaignRow & { id: string }> }>(
      "GET",
      `/v1/business/campaigns/breakdown?campaignId=${campaignId}&adGroupId=${groupId}`,
      token
    )
    expect(ads.body.level).toBe("ad")
    expect(ads.body.items.find((row) => row.name === "Video A")).toMatchObject({
      spend: 300,
      leads: 1,
      won: 1,
    })
    expect(ads.body.items.find((row) => row.name === "Carousel B")).toMatchObject({
      spend: 100,
      leads: 1,
      won: 0,
    })

    // Period by period, for every channel and for one.
    const months = await call<{
      items: Array<{
        period: string
        spend: number
        leads: number
        impressions: number
        won: number
      }>
      totals: { leads: number; spend: number; mql: number; costPerLead: number | null }
      platforms: string[]
    }>("GET", "/v1/business/timeline?granularity=month", token)
    expect(months.status).toBe(200)
    const thisMonth = months.body.items.find((item) => item.period === today.slice(0, 7))
    expect(thisMonth).toMatchObject({ spend: 650, leads: 5, impressions: 29000, won: 1 })
    expect(months.body.totals).toMatchObject({ leads: 5, spend: 650 })
    expect(months.body.platforms).toEqual(
      expect.arrayContaining(["meta_ads", "organic", "unknown"])
    )
    const metaDays = await call<{
      items: Array<{ period: string; leads: number; spend: number }>
      totals: { leads: number; costPerLead: number | null }
    }>("GET", "/v1/business/timeline?granularity=day&platform=meta_ads", token)
    expect(metaDays.body.items).toHaveLength(30)
    expect(metaDays.body.items.at(-1)).toMatchObject({ period: today, leads: 3, spend: 650 })
    expect(metaDays.body.totals.costPerLead).toBeCloseTo(216.67, 2)
    const years = await call<{ items: Array<{ period: string }> }>(
      "GET",
      "/v1/business/timeline?granularity=year",
      token
    )
    expect(years.body.items.at(-1)?.period).toBe(today.slice(0, 4))

    // The same sheet again changes nothing but the rows it restates; the won deal made its
    // lead a customer.
    const again = await call<{ created: number; updated: number }>(
      "POST",
      "/v1/business/import",
      token,
      {
        kind: "leads",
        rows: [
          { externalId: "L2", fullName: "فهد", email: "fahad@x.test", status: "Not Qualified" },
        ],
      }
    )
    expect(again.body).toMatchObject({ created: 0, updated: 1 })
    const list = await call<{
      items: Array<{
        id: string
        fullName: string
        status: string
        platform: string
        wonAmount: number
        utmCampaign: string | null
      }>
      pagination: { total: number }
    }>("GET", "/v1/business/leads?platform=meta_ads&campaign=lead-gen-riyadh,c-100", token)
    expect(list.body.pagination.total).toBe(3)
    const byName = Object.fromEntries(list.body.items.map((lead) => [lead.fullName, lead]))
    expect(byName["سارة"]).toMatchObject({ status: "converted", wonAmount: 12000 })
    expect(byName["فهد"]).toMatchObject({ status: "unqualified", utmCampaign: "lead-gen-riyadh" })

    const detail = await call<{
      deals: Array<{ title: string }>
      invoices: Array<{ number: string }>
    }>("GET", `/v1/business/leads/${byName["سارة"].id}`, token)
    expect(detail.body.deals.map((deal) => deal.title)).toEqual(["اشتراك سنوي"])
    expect(detail.body.invoices.map((invoice) => invoice.number)).toEqual(["INV-1"])

    const dealList = await call<{
      items: Array<{ title: string; platform: string | null }>
      stages: Record<string, { count: number; amount: number }>
    }>("GET", "/v1/business/deals", token)
    expect(dealList.body.stages.won).toEqual({ count: 2, amount: 17000 })
    expect(dealList.body.items.find((deal) => deal.title === "بلا مصدر")?.platform).toBeNull()
    const invoiceList = await call<{
      items: Array<{ platform: string | null; campaign: string | null }>
    }>("GET", "/v1/business/invoices?status=paid", token)
    expect(invoiceList.body.items[0]).toMatchObject({
      platform: "meta_ads",
      campaign: "Lead Gen Riyadh",
    })
  })

  it("takes a lead from the website form with the ad it came from", async () => {
    const { token } = await signIn("owner@forms.test", "Forms Co")
    const setup = await call<{ captureKey: string; counts: { leads: number } }>(
      "GET",
      "/v1/business/setup",
      token
    )
    expect(setup.body.captureKey).toMatch(/^mbk_[0-9a-f]{24}$/)

    const script = await fetch(`${baseUrl}/v1/public/business/capture.js`)
    expect(script.headers.get("content-type")).toContain("javascript")
    expect(await script.text()).toContain("MadarBusiness")

    const sent = await call<{ ok: boolean; id: string }>(
      "POST",
      `/v1/public/business/leads/${setup.body.captureKey}`,
      undefined,
      {
        "First Name": "Noura",
        last_name: "Saleh",
        Email: "noura@firm.test",
        mobile: "0559990001",
        utm_source: "snapchat",
        utm_campaign: "Snap Demo",
        sccid: "abc-123",
        landing_page: "/pricing",
        tracked: 1,
        cart: { ignored: true },
      }
    )
    expect(sent.status).toBe(201)
    // The same person again, from another ad: no second lead, and the first ad keeps the credit.
    const repeat = await call<{ id: string }>(
      "POST",
      `/v1/public/business/leads/${setup.body.captureKey}`,
      undefined,
      { email: "NOURA@firm.test", utm_source: "google", utm_medium: "cpc", company: "Firm" }
    )
    expect(repeat.status).toBe(200)
    expect(repeat.body.id).toBe(sent.body.id)

    const lead = await call<Record<string, string | null>>(
      "GET",
      `/v1/business/leads/${sent.body.id}`,
      token
    )
    expect(lead.body).toMatchObject({
      fullName: "Noura Saleh",
      company: "Firm",
      origin: "form",
      platform: "snapchat_ads",
      utmCampaign: "Snap Demo",
      clickIdType: "snapchat",
      landingPage: "/pricing",
    })

    expect(
      (
        await call("POST", `/v1/public/business/leads/mbk_${"0".repeat(24)}`, undefined, {
          email: "a@b.test",
        })
      ).status
    ).toBe(404)
    expect(
      (
        await call("POST", `/v1/public/business/leads/${setup.body.captureKey}`, undefined, {
          utm_source: "x",
        })
      ).status
    ).toBe(400)
  })

  it("works a lead by hand, and loads and clears the sample data", async () => {
    const { token } = await signIn("owner@manual.test", "Manual Co")
    const created = await call<{ id: string; platform: string }>(
      "POST",
      "/v1/business/leads",
      token,
      {
        fullName: "عميل يدوي",
        phone: "0553330001",
        utmSource: "tiktok",
        utmCampaign: "Demo",
      }
    )
    expect(created.status).toBe(201)
    expect(created.body.platform).toBe("tiktok_ads")
    const withDeal = await call<{ status: string; deals: Array<{ id: string; stage: string }> }>(
      "POST",
      "/v1/business/deals",
      token,
      { leadId: created.body.id, title: "عقد", amount: 9000 }
    )
    expect(withDeal.body.status).toBe("sql")
    await call("PATCH", `/v1/business/deals/${withDeal.body.deals[0].id}`, token, { stage: "won" })
    const won = await call<{
      status: string
      deals: Array<{ stage: string; closedAt: string | null }>
    }>("GET", `/v1/business/leads/${created.body.id}`, token)
    expect(won.body.status).toBe("converted")
    expect(won.body.deals[0].closedAt).not.toBeNull()

    const sample = await call<{ leads: number; deals: number }>(
      "POST",
      "/v1/business/sample",
      token
    )
    expect(sample.body.leads).toBeGreaterThan(50)
    const after = await call<{ hasSample: boolean; counts: { leads: number } }>(
      "GET",
      "/v1/business/setup",
      token
    )
    expect(after.body).toMatchObject({ hasSample: true })
    expect(after.body.counts.leads).toBe(sample.body.leads + 1)
    const overview = await call<{ totals: { leads: number; won: number; revenue: number } }>(
      "GET",
      "/v1/business/overview?startDate=2020-01-01",
      token
    )
    expect(overview.body.totals.won).toBeGreaterThan(3)
    await call("DELETE", "/v1/business/sample", token)
    const cleared = await call<{ hasSample: boolean; counts: { leads: number; deals: number } }>(
      "GET",
      "/v1/business/setup",
      token
    )
    expect(cleared.body).toMatchObject({ hasSample: false, counts: { leads: 1, deals: 1 } })

    expect((await call("DELETE", `/v1/business/leads/${created.body.id}`, token)).status).toBe(200)
    const interest = await call<{ crmInterest: string[] }>(
      "POST",
      "/v1/business/crm-interest",
      token,
      {
        crm: "zoho",
        interested: true,
      }
    )
    expect(interest.body.crmInterest).toEqual(["zoho"])
  })

  it("keeps the book of a company's own subscribers", async () => {
    const { token } = await signIn("owner@subs.test", "Subs Co")
    const lead = await call<{ id: string }>("POST", "/v1/business/leads", token, {
      fullName: "هند",
      email: "hind@client.test",
      utmSource: "snapchat",
      utmCampaign: "Snap Demo",
    })
    const plans = await call<{ items: Array<{ id: string; name: string; amount: number }> }>(
      "POST",
      "/v1/business/plans",
      token,
      { name: "الباقة الاحترافية", amount: 1200, interval: "month" }
    )
    expect(plans.body.items).toHaveLength(1)

    // By hand: tied to the lead with the same email, so the ad that brought her shows.
    const made = await call<{ id: string }>("POST", "/v1/business/subscriptions", token, {
      customer: "شركة هند",
      email: "HIND@client.test",
      plan: "الباقة الاحترافية",
      amount: 1200,
      interval: "month",
      renewsAt: new Date(Date.now() + 10 * 86400000).toISOString(),
    })
    expect(made.status).toBe(201)
    // From a billing system's sheet: a yearly one, and one that already ended.
    const imported = await call<{ created: number; invalid: number }>(
      "POST",
      "/v1/business/import",
      token,
      {
        kind: "subscriptions",
        rows: [
          {
            externalId: "S1",
            customer: "مصنع الدرعية",
            plan: "باقة الشركات",
            amount: "12,000",
            interval: "Annual",
            status: "Active",
            startedAt: "2026-03-01",
          },
          {
            externalId: "S2",
            customer: "عيادات الصفوة",
            amount: "600",
            interval: "monthly",
            startedAt: "2026-01-10",
            cancelledAt: "2026-06-10",
            cancelReason: "السعر",
          },
          { plan: "no customer" },
        ],
      }
    )
    expect(imported.body).toMatchObject({ created: 2, invalid: 1 })

    const book = await call<{
      mrr: number
      arr: number
      active: number
      total: number
      average: number | null
      sources: Array<{ platform: string; subscribers: number; mrr: number; churned: number }>
      campaigns: Array<{ campaign: string; mrr: number }>
      plans: Array<{ plan: string; subscribers: number }>
      trend: Array<{ month: string; mrr: number }>
      renewals: { count: number }
    }>("GET", "/v1/business/subscriptions/overview", token)
    expect(book.status).toBe(200)
    // 1,200 a month + 12,000 a year (1,000 a month); the ended one counts for nothing now.
    expect(book.body).toMatchObject({ mrr: 2200, arr: 26400, active: 2, total: 3, average: 1100 })
    expect(book.body.sources.find((row) => row.platform === "snapchat_ads")).toMatchObject({
      subscribers: 1,
      mrr: 1200,
    })
    expect(book.body.sources.find((row) => row.platform === "unknown")).toMatchObject({
      subscribers: 1,
      churned: 1,
    })
    expect(book.body.campaigns[0]).toMatchObject({ campaign: "Snap Demo", mrr: 1200 })
    expect(book.body.trend).toHaveLength(12)
    expect(book.body.trend.at(-1)?.mrr).toBe(2200)
    // The monthly one renews in ten days.
    expect(book.body.renewals.count).toBeGreaterThanOrEqual(1)

    const list = await call<{
      items: Array<{
        id: string
        customer: string
        status: string
        platform: string | null
        monthly: number
        renewsAt: string | null
      }>
      pagination: { total: number }
    }>("GET", "/v1/business/subscriptions?status=active", token)
    expect(list.body.pagination.total).toBe(2)
    const hind = list.body.items.find((row) => row.customer === "شركة هند")
    expect(hind).toMatchObject({ platform: "snapchat_ads", monthly: 1200 })
    expect(new Date(hind!.renewsAt!).getTime()).toBeGreaterThan(Date.now())
    const yearly = list.body.items.find((row) => row.customer === "مصنع الدرعية")
    expect(yearly?.monthly).toBe(1000)
    // Its renewal rolled forward from March to a date still ahead.
    expect(new Date(yearly!.renewsAt!).getTime()).toBeGreaterThan(Date.now() - 86400000)

    // She cancels: out of the recurring revenue, with the reason kept.
    await call("PATCH", `/v1/business/subscriptions/${made.body.id}`, token, {
      status: "cancelled",
      cancelReason: "لم تعد تحتاج الخدمة",
    })
    const after = await call<{
      mrr: number
      active: number
      churned: { count: number; mrr: number }
    }>("GET", "/v1/business/subscriptions/overview", token)
    expect(after.body).toMatchObject({ mrr: 1000, active: 1, churned: { count: 1, mrr: 1200 } })
    const cancelled = await call<{
      items: Array<{ cancelReason: string | null; cancelledAt: string | null }>
    }>("GET", "/v1/business/subscriptions?status=cancelled&search=هند", token)
    expect(cancelled.body.items[0]).toMatchObject({ cancelReason: "لم تعد تحتاج الخدمة" })
    expect(cancelled.body.items[0].cancelledAt).not.toBeNull()

    expect((await call("DELETE", `/v1/business/subscriptions/${made.body.id}`, token)).status).toBe(
      200
    )
    expect(
      (await call("DELETE", `/v1/business/plans/${plans.body.items[0].id}`, token)).status
    ).toBe(200)
    expect(lead.status).toBe(201)

    // The sample data fills this book too, and clearing it empties it again.
    await call("POST", "/v1/business/sample", token)
    const sample = await call<{ active: number; mrr: number; trend: Array<{ active: number }> }>(
      "GET",
      "/v1/business/subscriptions/overview",
      token
    )
    expect(sample.body.active).toBeGreaterThan(15)
    expect(sample.body.trend[4].active).toBeGreaterThan(0)
    await call("DELETE", "/v1/business/sample", token)
    const emptied = await call<{ total: number }>(
      "GET",
      "/v1/business/subscriptions/overview",
      token
    )
    expect(emptied.body.total).toBe(2)
  })

  it("shows the invoices issued in Madar's invoicing, with the campaign that brought them", async () => {
    const { token, actor } = await signIn("owner@mirror.test", "Mirror Co")
    const org = actor.organizationId
    const lead = await call<{ id: string }>("POST", "/v1/business/leads", token, {
      fullName: "شركة النور",
      email: "buyer@alnoor.test",
      utmSource: "snapchat",
      utmCampaign: "Winter",
    })
    type Listed = {
      items: Array<{
        number: string
        amount: number
        status: string
        salesInvoiceId: string | null
        leadId: string | null
        platform: string | null
        campaign: string | null
        customer: string | null
      }>
    }
    const list = () => call<Listed>("GET", "/v1/business/invoices", token)
    const insert = (id: string, fields: Record<string, unknown>) => {
      const row: Record<string, unknown> = {
        id,
        organization_id: org,
        issue_date: "2026-12-01",
        public_token: `token-${id}`,
        ...fields,
      }
      const names = Object.keys(row)
      return database.query(
        `insert into sales_invoices (${names.join(", ")})
         values (${names.map((_, index) => `$${index + 1}`).join(", ")})`,
        names.map((name) => row[name])
      )
    }
    const invoiceId = "11111111-1111-4111-8111-111111111111"
    const noteId = "22222222-2222-4222-8222-222222222222"
    const draftId = "33333333-3333-4333-8333-333333333333"
    await insert(invoiceId, {
      number: "INV-0001",
      status: "issued",
      customer: JSON.stringify({ name: "شركة النور", email: "Buyer@alnoor.test" }),
      total_amount: 1150,
      amount_due: 1150,
      due_date: "2099-01-01",
      issued_at: "2026-12-01T09:00:00Z",
    })
    // A draft has no number yet and is nobody's invoice.
    await insert(draftId, { status: "draft", total_amount: 500, amount_due: 500 })

    const first = await list()
    expect(first.body.items).toHaveLength(1)
    expect(first.body.items[0]).toMatchObject({
      number: "INV-0001",
      amount: 1150,
      status: "sent",
      salesInvoiceId: invoiceId,
      leadId: lead.body.id,
      platform: "snapchat_ads",
      campaign: "Winter",
      customer: "شركة النور",
    })
    // Reading again adds nothing.
    expect((await list()).body.items).toHaveLength(1)

    // A credit note takes 150 off; paying the rest settles it.
    await insert(noteId, {
      number: "CN-0001",
      status: "issued",
      document_type: "credit_note",
      original_invoice_id: invoiceId,
      total_amount: 150,
    })
    await database.query(
      `insert into sales_invoice_payments (id, organization_id, invoice_id, amount, paid_on)
       values ($1, $2, $3, 1000, '2026-12-05')`,
      ["44444444-4444-4444-8444-444444444444", org, invoiceId]
    )
    const paid = await list()
    expect(paid.body.items).toHaveLength(1)
    expect(paid.body.items[0]).toMatchObject({ amount: 1000, status: "paid" })
    const report = await call<{ totals: { collected: number } }>(
      "GET",
      "/v1/business/campaigns",
      token
    )
    expect(report.body.totals.collected).toBe(1000)

    // Removed in the invoicing app: gone from the book.
    await database.query(`update sales_invoices set deleted_at = now() where id = $1`, [invoiceId])
    expect((await list()).body.items).toHaveLength(0)
  })

  it("sets each salesperson's leads against what they followed up and closed", async () => {
    const { token } = await signIn("owner@team.test", "Team Co")
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    const leads = await call("POST", "/v1/business/import", token, {
      kind: "leads",
      rows: [
        {
          externalId: "T1",
          fullName: "أ",
          phone: "0552220001",
          status: "Converted",
          owner: "سارة",
        },
        {
          externalId: "T2",
          fullName: "ب",
          phone: "0552220002",
          status: "Contacted",
          owner: " سارة ",
          // The file says when she first called: three hours after the lead arrived.
          createdAt: fiveDaysAgo,
          contactedAt: new Date(new Date(fiveDaysAgo).getTime() + 3 * 60 * 60 * 1000).toISOString(),
        },
        {
          externalId: "T3",
          fullName: "ج",
          phone: "0552220003",
          status: "New",
          owner: "خالد",
          createdAt: fiveDaysAgo,
        },
        { externalId: "T4", fullName: "د", phone: "0552220004", status: "New", owner: "خالد" },
        { externalId: "T5", fullName: "هـ", phone: "0552220005", status: "New" },
      ],
    })
    expect(leads.status).toBe(200)
    await call("POST", "/v1/business/import", token, {
      kind: "deals",
      rows: [
        // No name on the deal: it is its lead's salesperson's.
        {
          externalId: "TD1",
          title: "عقد",
          leadExternalId: "T1",
          stage: "Closed Won",
          amount: "10000",
        },
        {
          externalId: "TD2",
          title: "عرض",
          leadExternalId: "T4",
          stage: "Closed Lost",
          amount: "4000",
          owner: "خالد",
          lostReason: "السعر",
        },
      ],
    })

    type Member = {
      key: string
      name: string | null
      leads: number
      untouched: number
      waiting: number
      worked: number
      converted: number
      won: number
      lost: number
      revenue: number
      winRate: number | null
      conversionRate: number | null
      responseHours: number | null
      responseLeads: number
    }
    const report = await call<{
      totals: Member
      members: Member[]
      unassigned: Member | null
      lostReasons: Array<{ reason: string | null; count: number }>
      notes: Array<{ kind: string }>
    }>("GET", "/v1/business/team", token)
    expect(report.status).toBe(200)
    expect(report.body.totals).toMatchObject({ leads: 5, won: 1, lost: 1, revenue: 10000 })
    // The best closer first; the two spellings of the same name are one person.
    expect(report.body.members.map((member) => member.name)).toEqual(["سارة", "خالد"])
    expect(report.body.members[0]).toMatchObject({
      leads: 2,
      worked: 2,
      converted: 1,
      won: 1,
      revenue: 10000,
      winRate: 1,
      conversionRate: 0.5,
      // Known for one of her two leads; the other came in already "converted", with no time.
      responseHours: 3,
      responseLeads: 1,
    })
    const khalid = report.body.members[1]
    expect(khalid).toMatchObject({ responseHours: null, responseLeads: 0 })
    expect(khalid).toMatchObject({ leads: 2, lost: 1, winRate: 0 })
    // Only the lead that has sat untouched for days is "waiting".
    expect(khalid.waiting).toBeLessThanOrEqual(1)
    expect(report.body.unassigned).toMatchObject({ leads: 1, untouched: 1 })
    expect(report.body.lostReasons).toEqual([{ reason: "السعر", count: 1 }])
    expect(report.body.notes.map((note) => note.kind)).toContain("unassigned")

    const detail = await call<{
      member: Member
      team: Member
      sources: Array<{ leads: number }>
      weeks: Array<{ leads: number; won: number }>
    }>("GET", `/v1/business/team/member?name=${encodeURIComponent("سارة")}`, token)
    expect(detail.status).toBe(200)
    expect(detail.body.member).toMatchObject({ name: "سارة", leads: 2, won: 1 })
    expect(detail.body.team.leads).toBe(5)
    expect(detail.body.weeks.reduce((sum, week) => sum + week.leads, 0)).toBe(2)
    expect(detail.body.weeks.reduce((sum, week) => sum + week.won, 0)).toBe(1)

    const names = await call<{ items: string[] }>("GET", "/v1/business/team/names", token)
    expect([...names.body.items].sort()).toEqual(["خالد", "سارة"].sort())

    // Assigning the lead nobody had: it moves to that person's list.
    const nobody = await call<{ items: Array<{ id: string }>; pagination: { total: number } }>(
      "GET",
      "/v1/business/leads?owner=",
      token
    )
    expect(nobody.body.pagination.total).toBe(1)
    const assigned = await call<{ owner: string | null }>(
      "PATCH",
      `/v1/business/leads/${nobody.body.items[0].id}`,
      token,
      { owner: "خالد" }
    )
    expect(assigned.body.owner).toBe("خالد")
    const his = await call<{ pagination: { total: number } }>(
      "GET",
      `/v1/business/leads?owner=${encodeURIComponent("خالد")}`,
      token
    )
    expect(his.body.pagination.total).toBe(3)
    const after = await call<{ unassigned: Member | null }>("GET", "/v1/business/team", token)
    expect(after.body.unassigned).toBeNull()

    // From now on: the moment a new lead's status changes is its first contact, kept for good.
    const leadId = nobody.body.items[0].id
    await call("PATCH", `/v1/business/leads/${leadId}`, token, { status: "contacted" })
    const stamped = await database.query<{ first_contact_at: Date | null }>(
      `select first_contact_at from biz_leads where id = $1`,
      [leadId]
    )
    const firstContact = stamped.rows[0].first_contact_at
    expect(firstContact).not.toBeNull()
    await call("PATCH", `/v1/business/leads/${leadId}`, token, { status: "mql" })
    const again = await database.query<{ first_contact_at: Date | null }>(
      `select first_contact_at from biz_leads where id = $1`,
      [leadId]
    )
    expect(new Date(again.rows[0].first_contact_at!).getTime()).toBe(
      new Date(firstContact!).getTime()
    )
    const timed = await call<{ members: Member[] }>("GET", "/v1/business/team", token)
    expect(timed.body.members.find((member) => member.name === "خالد")).toMatchObject({
      responseLeads: 1,
    })

    // A deal made by hand starts with its lead's salesperson; the overview carries the short list.
    await call("POST", "/v1/business/deals", token, {
      leadId: nobody.body.items[0].id,
      title: "جديدة",
      amount: 2500,
    })
    const overview = await call<{
      team: { members: Array<{ name: string; won: number; leads: number }> }
    }>("GET", "/v1/business/overview", token)
    expect(overview.body.team.members[0]).toMatchObject({ name: "سارة", won: 1, leads: 2 })
    const khalidNow = await call<{ member: { open: number; pipeline: number } }>(
      "GET",
      `/v1/business/team/member?name=${encodeURIComponent("خالد")}`,
      token
    )
    expect(khalidNow.body.member).toMatchObject({ open: 1, pipeline: 2500 })
  })

  it("reads the leads of Meta's instant forms, each with the ad that brought it", async () => {
    const { token, actor } = await signIn("owner@forms.test", "Forms Co")
    type Status = { connected: boolean; permitted: boolean; leads: number; problem: string | null }
    const status = () => call<Status>("GET", "/v1/business/meta-leads", token)
    expect((await status()).body).toMatchObject({ connected: false, permitted: false, leads: 0 })

    const connectionId = await metaAccount(actor)
    await database.query(
      `insert into meta_ads_accounts (id, connection_id, account_id, account_name, currency_code,
         status, is_selected) values ($1, $2, 'act_1', 'Account', 'SAR', 'active', true)`,
      [randomUUID(), connectionId]
    )
    // Connected for reading ads only: the forms cannot be read.
    expect((await status()).body).toMatchObject({ connected: true, permitted: false })

    // What Meta answers: two ads, one of a leads campaign; that ad has two leads.
    const asked: string[] = []
    const meta = (async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input))
      asked.push(`${url.pathname}?${url.searchParams.get("filtering") ?? ""}`)
      const answer = url.pathname.endsWith("/act_1/ads")
        ? {
            data: [
              {
                id: "ad-1",
                name: "Video - Offer",
                adset: { name: "Decision Makers" },
                campaign: { name: "Lead Gen Riyadh", objective: "OUTCOME_LEADS" },
              },
              {
                id: "ad-2",
                name: "Reach",
                adset: { name: "Broad" },
                campaign: { name: "Awareness Video", objective: "OUTCOME_AWARENESS" },
              },
            ],
          }
        : url.pathname.endsWith("/ad-1/leads")
          ? {
              data: [
                {
                  id: "9001",
                  created_time: new Date().toISOString(),
                  field_data: [
                    { name: "full_name", values: ["نورة السالم"] },
                    { name: "phone_number", values: ["+966551112233"] },
                    { name: "work_email", values: ["noura@forms.test"] },
                    { name: "company_name", values: ["شركة السالم"] },
                    { name: "job_title", values: ["مديرة التسويق"] },
                  ],
                },
                {
                  id: "9002",
                  created_time: new Date().toISOString(),
                  field_data: [
                    { name: "first_name", values: ["فهد"] },
                    { name: "last_name", values: ["العلي"] },
                    { name: "email", values: ["fahad@forms.test"] },
                  ],
                },
              ],
            }
          : { data: [] }
      return new Response(JSON.stringify(answer), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const book = new BusinessService(database, null, null)
    const reader = new BusinessMetaLeadsService(
      database,
      { resolveAccessToken: async () => "token" },
      (organizationId, rows) => book.importMetaLeads(organizationId, rows),
      { fetchFn: meta, apiBaseUrl: "https://meta.test/v21.0" }
    )

    expect(await reader.sync(actor.organizationId)).toMatchObject({ problem: "no_permission" })
    await database.query(`update meta_oauth_connections set scopes = $2::jsonb where id = $1`, [
      connectionId,
      JSON.stringify(["ads_read", "ads_management", "leads_retrieval"]),
    ])
    const first = await reader.sync(actor.organizationId)
    expect(first).toMatchObject({ ads: 1, fetched: 2, created: 2, problem: null })
    // The awareness campaign's ad was not asked for leads.
    expect(asked.some((line) => line.includes("/ad-2/leads"))).toBe(false)

    const leads = await call<{
      items: Array<{
        id: string
        fullName: string | null
        company: string | null
        platform: string
        utmCampaign: string | null
      }>
    }>("GET", "/v1/business/leads?platform=meta_ads", token)
    expect(leads.body.items).toHaveLength(2)
    const noura = leads.body.items.find((lead) => lead.fullName === "نورة السالم")
    expect(noura).toMatchObject({
      company: "شركة السالم",
      platform: "meta_ads",
      utmCampaign: "Lead Gen Riyadh",
    })
    expect(leads.body.items.some((lead) => lead.fullName === "فهد العلي")).toBe(true)
    const detail = await call<{
      origin: string
      utmContent: string | null
      utmTerm: string | null
      notes: string | null
    }>("GET", `/v1/business/leads/${noura!.id}`, token)
    expect(detail.body).toMatchObject({
      origin: "meta_form",
      utmContent: "Video - Offer",
      utmTerm: "Decision Makers",
    })
    expect(detail.body.notes).toContain("job_title: مديرة التسويق")

    // The campaign's own line counts them, against its spend.
    const report = await call<{ items: Array<{ name: string; leads: number; spend: number }> }>(
      "GET",
      "/v1/business/campaigns",
      token
    )
    expect(report.body.items.find((row) => row.name === "Lead Gen Riyadh")).toMatchObject({
      leads: 2,
      spend: 400,
    })

    // Reading again brings no second copy, and asks Meta only for what is new.
    const again = await reader.sync(actor.organizationId)
    expect(again).toMatchObject({ fetched: 2, created: 0 })
    expect(asked.at(-1)).toContain("GREATER_THAN")
    expect((await status()).body).toMatchObject({ connected: true, permitted: true, leads: 2 })

    // When Meta lists the Pages the account advertises for, the leads are read form by form with
    // each Page's own token -- so a lead that came without an ad (Meta's test-lead tool, or the
    // form opened from the Page) is read too, and one already known through its ad is not doubled.
    const tokens: string[] = []
    const byForm = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input))
      const path = url.pathname
      tokens.push(`${path} ${new Headers(init?.headers).get("authorization")}`)
      const data = path.endsWith("/act_1/ads")
        ? [
            {
              id: "ad-1",
              name: "Video - Offer",
              adset: { name: "Decision Makers" },
              campaign: { name: "Lead Gen Riyadh", objective: "OUTCOME_LEADS" },
            },
          ]
        : path.endsWith("/act_1/promote_pages")
          ? [{ id: "page-1", name: "Forms Co" }]
          : path.endsWith("/me/accounts")
            ? [
                { id: "page-1", access_token: "page-token" },
                { id: "someone-elses-page", access_token: "other-token" },
              ]
            : path.endsWith("/page-1/leadgen_forms")
              ? [{ id: "form-1", name: "Demo request" }]
              : path.endsWith("/form-1/leads")
                ? [
                    {
                      id: "9001",
                      ad_id: "ad-1",
                      created_time: new Date().toISOString(),
                      field_data: [{ name: "full_name", values: ["نورة السالم"] }],
                    },
                    {
                      id: "9003",
                      created_time: new Date().toISOString(),
                      field_data: [
                        { name: "full_name", values: ["عميل تجريبي"] },
                        { name: "email", values: ["test@forms.test"] },
                      ],
                    },
                  ]
                : []
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }) as typeof fetch
    const formReader = new BusinessMetaLeadsService(
      database,
      { resolveAccessToken: async () => "token" },
      (organizationId, rows) => book.importMetaLeads(organizationId, rows),
      { fetchFn: byForm, apiBaseUrl: "https://meta.test/v21.0" }
    )
    expect(await formReader.sync(actor.organizationId)).toMatchObject({
      fetched: 2,
      created: 1,
      problem: null,
    })
    // The form's leads were asked for with the Page's token; a Page that is not this ad
    // account's is never touched.
    expect(tokens).toContain("/v21.0/form-1/leads Bearer page-token")
    expect(tokens.some((line) => line.includes("someone-elses-page/"))).toBe(false)
    const organic = await call<{ items: Array<{ id: string; utmCampaign: string | null }> }>(
      "GET",
      `/v1/business/leads?search=${encodeURIComponent("عميل تجريبي")}`,
      token
    )
    expect(organic.body.items).toHaveLength(1)
    expect(organic.body.items[0].utmCampaign).toBeNull()
    const organicDetail = await call<{ notes: string | null; origin: string }>(
      "GET",
      `/v1/business/leads/${organic.body.items[0].id}`,
      token
    )
    expect(organicDetail.body).toMatchObject({ origin: "meta_form" })
    expect(organicDetail.body.notes).toContain("form: Demo request")
    expect((await status()).body).toMatchObject({ leads: 3 })
  })

  it("reads every CRM's own stage names into one flow", () => {
    const zoho = new FlowReader("zoho")
    expect(zoho.lead("Not Contacted")).toBe("new")
    expect(zoho.lead("Attempted to Contact")).toBe("contacted")
    expect(zoho.lead("Pre-Qualified")).toBe("mql")
    expect(zoho.lead("Junk Lead")).toBe("unqualified")
    // Turned into a contact with a deal: qualified, not yet a customer.
    expect(zoho.lead("Converted")).toBe("sql")
    expect(zoho.deal("Needs Analysis")).toEqual({ stage: "open", step: "qualification" })
    expect(zoho.deal("Proposal/Price Quote")).toEqual({ stage: "open", step: "proposal" })
    expect(zoho.deal("Negotiation/Review")).toEqual({ stage: "open", step: "negotiation" })
    expect(zoho.deal("Closed-Lost to Competition")).toEqual({ stage: "lost", step: null })

    // HubSpot keeps one contact moving through lifecycle stages.
    const hubspot = new FlowReader("hubspot")
    expect(hubspot.lead("Marketing Qualified Lead")).toBe("mql")
    expect(hubspot.lead("Opportunity")).toBe("sql")
    expect(hubspot.lead("Customer")).toBe("converted")
    expect(hubspot.deal("Contract Sent")).toEqual({ stage: "open", step: "negotiation" })

    const salesforce = new FlowReader("salesforce")
    expect(salesforce.lead("Open - Not Contacted")).toBe("new")
    expect(salesforce.lead("Closed - Not Converted")).toBe("unqualified")
    expect(salesforce.deal("Prospecting")).toEqual({ stage: "open", step: "qualification" })

    const dynamics = new FlowReader("dynamics")
    expect(dynamics.lead("Cannot Contact")).toBe("unqualified")
    expect(dynamics.deal("Propose")).toEqual({ stage: "open", step: "proposal" })
    expect(dynamics.deal("Won")).toEqual({ stage: "won", step: null })

    // Names real companies give their own lead statuses (seen on the first live Zoho account).
    expect(zoho.lead("Duplicated")).toBe("unqualified")
    expect(zoho.lead("No Answer")).toBe("contacted")
    // Archived wins over "no answer": the team gave up on it.
    expect(zoho.lead("No Answer Archived")).toBe("unqualified")
    expect(zoho.lead("New Leads")).toBe("new")
    expect(zoho.deal("Pending Quotation Approval - العرض المالي")).toEqual({
      stage: "open",
      step: "proposal",
    })
    // A stage the company invented is read from the word itself...
    expect(zoho.deal("Legal Sign-off")).toEqual({ stage: "open", step: "negotiation" })
    expect(zoho.deal("عرض سعر مرسل")).toEqual({ stage: "open", step: "proposal" })
    // ...unless the company said what it means.
    const chosen = new FlowReader("zoho", {
      lead: { contacted: "sql" },
      deal: { "legal sign-off": { stage: "won", step: null } },
    })
    expect(chosen.lead("Contacted")).toBe("sql")
    expect(chosen.deal("Legal  Sign-Off")).toEqual({ stage: "won", step: null })
  })

  it("reads a company's Zoho CRM into the same leads and deals, joined to the ad that brought them", async () => {
    const { token, actor } = await signIn("owner@zoho.test", "Zoho Co")
    const setup = await call<{ captureKey: string }>("GET", "/v1/business/setup", token)
    // Madar's website code caught this person first, from a Snapchat ad.
    const caught = await call<{ id: string }>(
      "POST",
      `/v1/public/business/leads/${setup.body.captureKey}`,
      undefined,
      { email: "Sara@Firm.test", name: "Sara", utm_source: "snapchat", sccid: "click-1" }
    )
    expect(caught.status).toBe(201)

    // What Zoho answers.
    const asked: Array<{ path: string; since: string | null; auth: string | null }> = []
    let modified = "2026-12-20T09:00:00+03:00"
    let saraStatus = "Contacted"
    const zoho = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input))
      const headers = new Headers(init?.headers)
      asked.push({
        path: `${url.host}${url.pathname}?${url.searchParams.get("module") ?? ""}`,
        since: headers.get("if-modified-since"),
        auth: headers.get("authorization"),
      })
      const answer = (body: unknown, status = 200) =>
        new Response(status === 204 ? null : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        })
      if (url.pathname === "/oauth/v2/token") {
        const form = new URLSearchParams(String(init?.body))
        if (form.get("client_secret") !== "zoho-secret") return answer({ error: "invalid_client" })
        return answer({
          access_token: "access-1",
          ...(form.get("grant_type") === "authorization_code"
            ? { refresh_token: "refresh-1" }
            : {}),
          api_domain: "https://www.zohoapis.sa",
          expires_in: 3600,
        })
      }
      if (url.pathname === "/oauth/v2/token/revoke") return answer({ status: "success" })
      if (url.pathname.endsWith("/users"))
        return answer({ users: [{ email: "admin@zoho-co.test" }] })
      if (url.pathname.endsWith("/settings/fields")) {
        const zohoModule = url.searchParams.get("module")
        if (zohoModule === "Leads") {
          return answer({
            fields: [
              ...["First_Name", "Last_Name", "Full_Name", "Company", "Email", "Phone", "Mobile"],
              ...["Lead_Source", "Owner", "Created_Time", "Modified_Time", "Converted__s"],
              ...["Converted_Deal", "GCLID", "UTM_Campaign__c"],
            ]
              .map((api_name) => ({ api_name, field_label: api_name }) as Record<string, unknown>)
              .concat({
                api_name: "Lead_Status",
                pick_list_values: ["Not Contacted", "Contacted", "Pre-Qualified", "Junk Lead"].map(
                  (display_value) => ({ display_value, type: "used" })
                ),
              }),
          })
        }
        if (zohoModule === "Deals") {
          return answer({
            fields: [
              ...["Deal_Name", "Amount", "Closing_Date", "Account_Name", "Contact_Name"],
              ...["Owner", "Created_Time", "Modified_Time", "Reason_For_Loss__s"],
            ]
              .map((api_name) => ({ api_name, field_label: api_name }) as Record<string, unknown>)
              .concat({
                api_name: "Stage",
                pick_list_values: [
                  { display_value: "Qualification", deal_category: "Open" },
                  { display_value: "Negotiation/Review", deal_category: "Open" },
                  // The company's own word for a signed deal: Zoho says it closes one as won.
                  { display_value: "تم التوريد", deal_category: "Closed Won" },
                  { display_value: "Closed Lost", deal_category: "Closed Lost" },
                ].map((value) => ({ ...value, type: "used" })),
              }),
          })
        }
        // This plan has no Invoices module.
        return answer(
          { code: "INVALID_MODULE", message: "the module name given seems to be invalid" },
          400
        )
      }
      if (url.pathname.endsWith("/Invoices")) {
        return answer(
          { code: "INVALID_MODULE", message: "the module name given seems to be invalid" },
          400
        )
      }
      // Nothing changed since the last read.
      if (headers.get("if-modified-since") && saraStatus === "Contacted") return answer(null, 204)
      if (url.pathname.endsWith("/Leads")) {
        expect(url.searchParams.get("converted")).toBe("both")
        expect(url.searchParams.get("fields")).toContain("UTM_Campaign__c")
        return answer({
          data: [
            {
              id: "100",
              Full_Name: "Sara Al-Ahmad",
              Company: "Firm",
              Email: "sara@firm.test",
              Lead_Status: saraStatus,
              Owner: { name: "فهد", id: "9" },
              Created_Time: "2026-12-18T10:00:00+03:00",
              Modified_Time: modified,
            },
            {
              id: "101",
              First_Name: "Omar",
              Last_Name: "Saleh",
              Mobile: "0551234567",
              Lead_Status: "Pre-Qualified",
              Lead_Source: "Google AdWords",
              GCLID: "gclid-7",
              UTM_Campaign__c: "Search - Brand",
              Created_Time: "2026-12-19T10:00:00+03:00",
              Modified_Time: modified,
            },
            {
              id: "102",
              Full_Name: "Huda Nasser",
              Email: "huda@other.test",
              Lead_Status: "Contacted",
              Converted__s: true,
              Converted_Deal: { name: "Huda deal", id: "500" },
              Created_Time: "2026-12-10T10:00:00+03:00",
              Modified_Time: modified,
            },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Deals")) {
        return answer({
          data: [
            {
              id: "500",
              Deal_Name: "Huda deal",
              Stage: "Negotiation/Review",
              Amount: 40000,
              Account_Name: { name: "Other Co", id: "70" },
              Contact_Name: { name: "Huda Nasser", id: "80" },
              Owner: { name: "فهد", id: "9" },
              Created_Time: "2026-12-12T10:00:00+03:00",
              Modified_Time: modified,
            },
            {
              // No converted lead points at this one: found through its contact's email.
              id: "501",
              Deal_Name: "Sara deal",
              Stage: "تم التوريد",
              Amount: "12,000",
              Closing_Date: "2026-12-19",
              Contact_Name: { name: "Sara", id: "81" },
              Created_Time: "2026-12-18T12:00:00+03:00",
              Modified_Time: modified,
            },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Contacts")) {
        // Asked by id for the deals' own contacts, and whole for the customers' people.
        const ids = url.searchParams.get("ids")
        if (ids) expect(ids.split(",").sort()).toEqual(["80", "81"])
        return answer({
          data: [
            {
              id: "80",
              Full_Name: "Huda Nasser",
              Title: "CFO",
              Email: "huda@other.test",
              Account_Name: { name: "Other Co", id: "70" },
            },
            { id: "81", Full_Name: "Sara Al-Ahmad", Email: "sara@firm.test" },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Accounts")) {
        return answer({
          data: [
            {
              id: "70",
              Account_Name: "Other Co",
              Phone: "0112223344",
              Website: "other.test",
              Industry: "Software",
              Owner: { name: "فهد", id: "9" },
              Parent_Account: { name: "Other Group", id: "71" },
              Created_Time: "2026-12-11T10:00:00+03:00",
              Modified_Time: modified,
            },
            { id: "71", Account_Name: "Other Group", Modified_Time: modified },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Quotes")) {
        return answer({
          data: [
            {
              id: "600",
              Subject: "عرض سنوي",
              Quote_Number: "Q-7",
              Quote_Stage: "Negotiation",
              Grand_Total: 42000,
              Valid_Till: "2027-01-15",
              Account_Name: { name: "Other Co", id: "70" },
              Deal_Name: { name: "Huda deal", id: "500" },
              Created_Time: "2026-12-14T10:00:00+03:00",
              Modified_Time: modified,
            },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Calls")) {
        return answer({
          data: [
            {
              // About the deal, with the contact: found through either.
              id: "700",
              Subject: "مكالمة تعريفية",
              Call_Start_Time: "2026-12-13T11:00:00+03:00",
              Description: "طلبت عرضًا",
              Owner: { name: "ريم", id: "10" },
              Who_Id: { name: "Huda Nasser", id: "80" },
              What_Id: { name: "Huda deal", id: "500" },
              Modified_Time: modified,
            },
          ],
          info: { more_records: false },
        })
      }
      if (url.pathname.endsWith("/Notes")) {
        return answer({
          data: [
            {
              id: "800",
              Note_Title: "ملاحظة",
              Note_Content: "تفضّل الدفع السنوي",
              Parent_Id: { name: "Other Co", id: "70" },
              Owner: { name: "فهد", id: "9" },
              Created_Time: "2026-12-15T09:00:00+03:00",
              Modified_Time: modified,
            },
          ],
          info: { more_records: false },
        })
      }
      return answer({ code: "NOT_FOUND" }, 404)
    }) as typeof fetch

    const book = new BusinessService(database, null, null)
    const crm = new BusinessCrmService(
      database,
      (plain) => `sealed:${plain}`,
      (sealed) => sealed.replace(/^sealed:/, ""),
      async () => ({ clientId: "zoho-id", clientSecret: "zoho-secret" }),
      { zoho: new ZohoCrmConnector(() => "https://accounts.zoho.com", zoho) },
      book
    )

    // Before anything: Madar's own CRM, and Zoho on offer.
    expect(await crm.status(actor.organizationId)).toMatchObject({
      provider: "madar",
      connected: false,
      available: ["zoho"],
    })

    const start = await crm.start(actor.organizationId, actor.userId, "zoho", "https://api.test")
    const sent = new URL(start.url)
    expect(sent.origin).toBe("https://accounts.zoho.com")
    expect(sent.searchParams.get("redirect_uri")).toBe(
      "https://api.test/v1/public/business/crm/callback"
    )
    expect(sent.searchParams.get("scope")).toContain("ZohoCRM.modules.leads.READ")
    const state = sent.searchParams.get("state") as string

    // A made-up answer is turned away; Zoho's own lands on the page as connected. The company
    // is in Zoho's Saudi region, which is where the sign-in is finished.
    expect(await crm.callback({ state: "nope", code: "x" })).toContain("crm=expired")
    const landed = await crm.callback({
      state,
      code: "code-1",
      location: "sa",
      "accounts-server": "https://accounts.zoho.sa",
    })
    expect(landed).toContain("/business/connect/?crm=connected")
    expect(asked.some((entry) => entry.path.startsWith("accounts.zoho.sa/oauth/v2/token"))).toBe(
      true
    )
    // The same answer cannot be used twice.
    expect(await crm.callback({ state, code: "code-1" })).toContain("crm=expired")

    const first = await crm.sync(actor.organizationId)
    // Invoices are not in this company's plan: said, and the rest is read.
    expect(first.problem).toBe("partial")
    expect(
      asked.every(
        (entry) => !entry.path.includes("zohoapis") || entry.auth === "Zoho-oauthtoken access-1"
      )
    ).toBe(true)

    const leads = await call<{
      items: Array<{
        id: string
        fullName: string | null
        status: string
        platform: string
        owner: string | null
        utmCampaign: string | null
      }>
    }>("GET", "/v1/business/leads", token)
    // Three people, not four: Sara is the lead Madar caught, now joined to her Zoho record.
    expect(leads.body.items).toHaveLength(3)
    const sara = leads.body.items.find((lead) => lead.id === caught.body.id)
    expect(sara).toMatchObject({
      fullName: "Sara Al-Ahmad",
      // Her deal was won in Zoho, so she is a customer; the Snapchat ad keeps the credit.
      status: "converted",
      platform: "snapchat_ads",
      owner: "فهد",
    })
    const omar = leads.body.items.find((lead) => lead.fullName === "Omar Saleh")
    expect(omar).toMatchObject({
      status: "mql",
      platform: "google_ads",
      utmCampaign: "Search - Brand",
    })
    // Converted in Zoho, with an open deal: sales qualified.
    expect(leads.body.items.find((lead) => lead.fullName === "Huda Nasser")?.status).toBe("sql")

    const deals = await call<{
      items: Array<{
        title: string
        stage: string
        step: string | null
        amount: number
        leadId: string | null
        origin: string
      }>
    }>("GET", "/v1/business/deals", token)
    expect(deals.body.items).toHaveLength(2)
    expect(deals.body.items.find((deal) => deal.title === "Huda deal")).toMatchObject({
      stage: "open",
      step: "negotiation",
      amount: 40000,
      origin: "zoho",
    })
    // The company's own word for "won", as Zoho itself marks it; tied to Sara by her email.
    expect(deals.body.items.find((deal) => deal.title === "Sara deal")).toMatchObject({
      stage: "won",
      step: null,
      amount: 12000,
      leadId: caught.body.id,
    })

    // The customers: Zoho's accounts, each with what happened with it.
    const customers = await call<{
      items: Array<{
        id: string
        name: string
        customerSince: string | null
        parentName: string | null
        children: number
      }>
      counts: { customers: number; all: number }
    }>("GET", "/v1/business/customers?scope=all", token)
    const other = customers.body.items.find((entry) => entry.name === "Other Co")!
    // Still being sold to (its deal is open), and under the group Zoho names as its parent.
    expect(other).toMatchObject({ customerSince: null, parentName: "Other Group" })
    expect(customers.body.items.find((entry) => entry.name === "Other Group")?.children).toBe(1)
    // Sara's deal named no account: the company on her lead is the customer, from the day it won.
    const saraCustomer = customers.body.items.find((entry) => entry.name === "Firm")!
    expect(saraCustomer.customerSince).not.toBeNull()
    expect(customers.body.counts).toEqual({ customers: 1, all: 3 })
    const bought = await call<{ items: Array<{ name: string }> }>(
      "GET",
      "/v1/business/customers",
      token
    )
    expect(bought.body.items.map((entry) => entry.name)).toEqual(["Firm"])

    const page = await call<{
      owner: string | null
      parent: { name: string } | null
      contacts: Array<{ name: string | null; title: string | null }>
      deals: Array<{ title: string; step: string | null }>
      quotes: Array<{ number: string | null; amount: number; status: string }>
      people: Array<{ name: string; touches: number }>
      history: Array<{ kind: string; title: string | null; by: string | null }>
      totals: { open: number; openAmount: number }
    }>("GET", `/v1/business/customers/${other.id}`, token)
    expect(page.body).toMatchObject({
      owner: "فهد",
      parent: { name: "Other Group" },
      totals: { open: 1, openAmount: 40000 },
    })
    expect(
      page.body.contacts.some((entry) => entry.name === "Huda Nasser" && entry.title === "CFO")
    ).toBe(true)
    expect(page.body.deals[0]).toMatchObject({ title: "Huda deal", step: "negotiation" })
    expect(page.body.quotes).toEqual([
      expect.objectContaining({ number: "Q-7", amount: 42000, status: "sent" }),
    ])
    // One history: the lead arriving, the deal, the quotation, the call and the note.
    expect(page.body.history.map((event) => event.kind)).toEqual(
      expect.arrayContaining(["lead", "deal_opened", "quote", "call", "note"])
    )
    expect(page.body.history.find((event) => event.kind === "call")).toMatchObject({
      title: "مكالمة تعريفية",
      by: "ريم",
    })
    // Who has been in touch with this customer.
    expect(page.body.people.map((person) => person.name).sort()).toEqual(["ريم", "فهد"])
    const quotes = await call<{ items: Array<{ customer: string | null }> }>(
      "GET",
      "/v1/business/quotes",
      token
    )
    expect(quotes.body.items).toEqual([expect.objectContaining({ customer: "Other Co" })])

    const status = await crm.status(actor.organizationId)
    expect(status).toMatchObject({
      provider: "zoho",
      connected: true,
      account: "admin@zoho-co.test",
      counts: { leads: 2, deals: 2, invoices: 0 },
    })
    expect(status.stages.lead.map((stage) => stage.label)).toEqual([
      "Not Contacted",
      "Contacted",
      "Pre-Qualified",
      "Junk Lead",
    ])
    expect(status.stages.deal.find((stage) => stage.label === "تم التوريد")).toMatchObject({
      stage: "won",
    })

    // A second read asks Zoho only for what changed, and brings no second copy.
    const again = await crm.sync(actor.organizationId)
    expect(again.leads).toMatchObject({ created: 0, updated: 0 })
    expect(asked.at(-1)?.since).toMatch(/^2026-12-20T05:5\d:00\+00:00$/)

    // The company says its "Pre-Qualified" means sales accepted the lead: read again that way.
    const matched = await crm.saveStages(actor.organizationId, {
      lead: { "Pre-Qualified": "sql" },
      deal: { "Negotiation/Review": { stage: "open", step: "proposal" } },
    })
    expect(matched.stages.lead.find((stage) => stage.label === "Pre-Qualified")?.status).toBe("sql")
    const after = await call<{ items: Array<{ fullName: string | null; status: string }> }>(
      "GET",
      "/v1/business/leads",
      token
    )
    expect(after.body.items.find((lead) => lead.fullName === "Omar Saleh")?.status).toBe("sql")
    const moved = await call<{ items: Array<{ title: string; step: string | null }> }>(
      "GET",
      "/v1/business/deals",
      token
    )
    expect(moved.body.items.find((deal) => deal.title === "Huda deal")?.step).toBe("proposal")

    // Zoho changes Sara's record: the change arrives, her source and her won deal stay.
    saraStatus = "Junk Lead"
    modified = "2026-12-20T11:00:00+03:00"
    const third = await crm.sync(actor.organizationId)
    expect(third.leads.updated).toBeGreaterThan(0)
    const kept = await call<{ status: string; platform: string }>(
      "GET",
      `/v1/business/leads/${caught.body.id}`,
      token
    )
    expect(kept.body.platform).toBe("snapchat_ads")

    // Back to Madar's own CRM: the sign-in is dropped, and what Zoho gave is put aside with it.
    const madar = await crm.useMadar(actor.organizationId)
    expect(madar).toMatchObject({ provider: "madar", connected: false })
    expect(
      asked.some((entry) => entry.path.startsWith("accounts.zoho.sa/oauth/v2/token/revoke"))
    ).toBe(true)
    expect((await crm.sync(actor.organizationId)).leads).toMatchObject({ created: 0, updated: 0 })
    // Only the company's own lead (from its website) is left to see; Zoho's two are kept aside.
    expect(
      (await call<{ items: unknown[] }>("GET", "/v1/business/leads", token)).body.items
    ).toHaveLength(1)
  })

  it("lets a company name its own pipeline stages, move deals between them, and take one back out", async () => {
    const { token } = await signIn("owner@stages.test", "Stages Co")
    const other = await signIn("owner@stages-other.test", "Other Stages Co")
    type Stage = { id: string; name: string; step: string }
    type Deal = { id: string; title: string; stageLabel: string | null; step: string | null }
    const stages = async (as = token) =>
      (await call<{ items: Stage[] }>("GET", "/v1/business/pipeline/stages", as)).body.items
    const open = async () =>
      (await call<{ items: Deal[] }>("GET", "/v1/business/deals?stage=open", token)).body.items
    const lead = async (fullName: string, phone: string) =>
      (await call<{ id: string }>("POST", "/v1/business/leads", token, { fullName, phone })).body.id
    const status = async (id: string) =>
      (await call<{ status: string }>("GET", `/v1/business/leads/${id}`, token)).body.status

    // It starts with the flow's three, in order.
    const start = await stages()
    expect(start.map((stage) => [stage.name, stage.step])).toEqual([
      ["تأهيل", "qualification"],
      ["عرض سعر", "proposal"],
      ["تفاوض", "negotiation"],
    ])

    // Handed to sales: an open deal in the first stage.
    const ahmad = await lead("أحمد", "0558000001")
    const sara = await lead("سارة", "0558000002")
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { status: "sql" })
    await call("PATCH", `/v1/business/leads/${sara}`, token, { status: "sql" })
    let deals = await open()
    expect(deals.map((deal) => deal.stageLabel)).toEqual(["تأهيل", "تأهيل"])
    const ahmadDeal = deals.find((deal) => deal.title === "أحمد")!
    const saraDeal = deals.find((deal) => deal.title === "سارة")!

    // Dragged to another stage: it stands there, under that stage's step.
    await call("PATCH", `/v1/business/deals/${ahmadDeal.id}`, token, { stageId: start[2].id })
    deals = await open()
    expect(deals.find((deal) => deal.id === ahmadDeal.id)).toMatchObject({
      stageLabel: "تفاوض",
      step: "negotiation",
    })
    // Another company's stage is not a place to put it.
    const theirs = await stages(other.token)
    expect(
      (await call("PATCH", `/v1/business/deals/${ahmadDeal.id}`, token, { stageId: theirs[0].id }))
        .status
    ).toBe(400)

    // The company makes the stages its own: renamed, reordered, one added, one deleted.
    const saved = await call<{ items: Stage[] }>("PUT", "/v1/business/pipeline/stages", token, {
      stages: [
        { id: start[2].id, name: "اجتماع أول" },
        { name: "عقد مرسل" },
        { id: start[0].id, name: "تأهيل" },
      ],
    })
    expect(saved.status).toBe(200)
    expect(saved.body.items.map((stage) => [stage.name, stage.step])).toEqual([
      ["اجتماع أول", "qualification"],
      ["عقد مرسل", "proposal"],
      ["تأهيل", "negotiation"],
    ])
    deals = await open()
    // The renamed stage kept its deal; the kept one kept its own, under its new place's step.
    expect(deals.find((deal) => deal.id === ahmadDeal.id)).toMatchObject({
      stageLabel: "اجتماع أول",
      step: "qualification",
    })
    expect(deals.find((deal) => deal.id === saraDeal.id)).toMatchObject({
      stageLabel: "تأهيل",
      step: "negotiation",
    })
    // Deleting a stage moves its deals to the first one: none is lost.
    const now = await stages()
    await call("PUT", "/v1/business/pipeline/stages", token, {
      stages: [
        { id: now[0].id, name: "اجتماع أول" },
        { id: now[1].id, name: "عقد مرسل" },
      ],
    })
    deals = await open()
    expect(deals).toHaveLength(2)
    expect(deals.find((deal) => deal.id === saraDeal.id)?.stageLabel).toBe("اجتماع أول")
    // What makes no sense is refused: no stages, two of one name, a stage of another company.
    for (const bad of [
      [],
      [{ name: "أ" }, { name: " أ " }],
      [{ id: theirs[0].id, name: "ليست لنا" }],
    ]) {
      expect(
        (await call("PUT", "/v1/business/pipeline/stages", token, { stages: bad })).status
      ).toBeGreaterThanOrEqual(400)
    }

    // Put in the pipeline by mistake: from the board, it goes back to the potential customers.
    const back = await call<{ returned: boolean }>(
      "POST",
      `/v1/business/deals/${saraDeal.id}/return`,
      token
    )
    expect(back.body.returned).toBe(true)
    expect(await status(sara)).toBe("mql")
    expect((await open()).map((deal) => deal.id)).toEqual([ahmadDeal.id])
    // And from the lead's own page: an earlier status takes its open deal out of the pipeline.
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { status: "contacted" })
    expect(await status(ahmad)).toBe("contacted")
    expect(await open()).toHaveLength(0)
    // Back in later, it starts again at the first stage.
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { status: "sql" })
    expect((await open()).map((deal) => deal.stageLabel)).toEqual(["اجتماع أول"])

    // A won deal is history: it is not what "back to potential customers" removes.
    const [reopened] = await open()
    await call("PATCH", `/v1/business/deals/${reopened.id}`, token, { stage: "won" })
    expect((await call("POST", `/v1/business/deals/${reopened.id}/return`, token)).status).toBe(409)
    expect(await status(ahmad)).toBe("converted")
  })

  it("lets a company name its own potential-customer stages too", async () => {
    const { token } = await signIn("owner@leadstages.test", "Lead Stages Co")
    type Stage = { id: string; name: string; status: string }
    type Lead = { id: string; fullName: string; status: string; statusLabel: string | null }
    const stages = async () =>
      (await call<{ items: Stage[] }>("GET", "/v1/business/leads/stages", token)).body.items
    const list = async (query = "") =>
      (await call<{ items: Lead[] }>("GET", `/v1/business/leads${query}`, token)).body.items
    const one = async (id: string) =>
      (await call<Lead>("GET", `/v1/business/leads/${id}`, token)).body
    const add = async (fullName: string, phone: string) =>
      (await call<{ id: string }>("POST", "/v1/business/leads", token, { fullName, phone })).body.id

    // It starts with Madar's three.
    const start = await stages()
    expect(start.map((stage) => [stage.name, stage.status])).toEqual([
      ["جديد", "new"],
      ["تم التواصل", "contacted"],
      ["مؤهل تسويقيًا (MQL)", "mql"],
    ])
    const ahmad = await add("أحمد", "0559100001")
    const sara = await add("سارة", "0559100002")
    // A new lead stands in the first stage once the list is read.
    expect((await list()).map((lead) => lead.statusLabel)).toEqual(["جديد", "جديد"])

    // Moved to a stage by its id: it stands there, under that stage's status.
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { stageId: start[1].id })
    expect(await one(ahmad)).toMatchObject({ status: "contacted", statusLabel: "تم التواصل" })

    // The company's own list: one renamed, one added between, in a new order.
    const saved = await call<{ items: Stage[] }>("PUT", "/v1/business/leads/stages", token, {
      stages: [
        { id: start[0].id, name: "وصل للتو" },
        { id: start[1].id, name: "تم التواصل" },
        { name: "حضر العرض" },
        { id: start[2].id, name: "جاهز للمبيعات" },
      ],
    })
    expect(saved.body.items.map((stage) => [stage.name, stage.status])).toEqual([
      ["وصل للتو", "new"],
      ["تم التواصل", "contacted"],
      ["حضر العرض", "contacted"],
      ["جاهز للمبيعات", "mql"],
    ])
    expect((await one(sara)).statusLabel).toBe("وصل للتو")
    // The list can be asked for one stage by its name.
    const demo = saved.body.items[2]
    await call("PATCH", `/v1/business/leads/${sara}`, token, { stageId: demo.id })
    expect(
      (await list(`?stage=${encodeURIComponent("حضر العرض")}`)).map((lead) => lead.fullName)
    ).toEqual(["سارة"])
    expect(await one(sara)).toMatchObject({ status: "contacted", statusLabel: "حضر العرض" })

    // Deleting a stage moves its leads to the first one; none is lost.
    const now = await stages()
    await call("PUT", "/v1/business/leads/stages", token, {
      stages: now.filter((stage) => stage.name !== "حضر العرض"),
    })
    expect(await one(sara)).toMatchObject({ status: "new", statusLabel: "وصل للتو" })

    // To sales and back: it returns to the stage of where it stood before sales.
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { status: "sql" })
    expect((await list("?scope=presales")).map((lead) => lead.fullName)).toEqual(["سارة"])
    await call("PATCH", `/v1/business/leads/${ahmad}`, token, { status: "mql" })
    expect(await one(ahmad)).toMatchObject({ status: "mql", statusLabel: "جاهز للمبيعات" })
    // A stage that is not this company's is no place to put a lead.
    expect(
      (
        await call("PATCH", `/v1/business/leads/${ahmad}`, token, {
          stageId: "00000000-0000-4000-8000-000000000000",
        })
      ).status
    ).toBe(400)
  })

  it("tells the lists what is next with each person, who owns nobody, and what the closed deals came to", async () => {
    const { token } = await signIn("owner@lists.test", "Lists Co")
    type Next = { kind: string; title: string | null; late: boolean } | null
    type Lead = { id: string; owner: string | null; next: Next; lastTouchAt: string | null }
    const add = async (fullName: string, phone: string, owner?: string) =>
      (await call<{ id: string }>("POST", "/v1/business/leads", token, { fullName, phone, owner }))
        .body.id
    const sara = await add("سارة", "0551110001", "نورة")
    const fahad = await add("فهد", "0551110002")
    const leads = async (query = "") =>
      (await call<{ items: Lead[] }>("GET", `/v1/business/leads?pageSize=500${query}`, token)).body
        .items

    // Nothing planned yet: no next step, no touch.
    expect((await leads()).find((lead) => lead.id === sara)).toMatchObject({
      next: null,
      lastTouchAt: null,
    })
    // A call is a touch; a task whose day passed is the next step, and it is late; a meeting
    // further ahead does not hide it.
    const past = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const act = (lead: string, input: Record<string, unknown>) =>
      call("POST", `/v1/business/leads/${lead}/activities`, token, input)
    await act(sara, { kind: "call", subject: "مكالمة أولى" })
    await act(sara, { kind: "meeting", subject: "عرض توضيحي", at: soon })
    await act(sara, { kind: "task", subject: "إرسال العرض", at: past })
    await act(fahad, { kind: "meeting", subject: "زيارة", at: soon })
    const listed = await leads()
    const saraRow = listed.find((lead) => lead.id === sara)
    expect(saraRow?.next).toMatchObject({ kind: "task", title: "إرسال العرض", late: true })
    expect(saraRow?.lastTouchAt).not.toBeNull()
    expect(listed.find((lead) => lead.id === fahad)?.next).toMatchObject({
      kind: "meeting",
      late: false,
    })

    // One salesperson's, and the ones nobody owns.
    expect((await leads("&owner=" + encodeURIComponent("نورة"))).map((lead) => lead.id)).toEqual([
      sara,
    ])
    expect((await leads("&owner=__nobody__")).map((lead) => lead.id)).toEqual([fahad])

    // Three deals: one won, one lost, one still open.
    const deal = async (leadId: string, title: string, amount: number) =>
      (
        await call<{ deals: Array<{ id: string; title: string }> }>(
          "POST",
          "/v1/business/deals",
          token,
          { leadId, title, amount }
        )
      ).body.deals.find((entry) => entry.title === title)?.id ?? ""
    const big = await deal(sara, "عقد سنوي", 9000)
    const small = await deal(sara, "تجربة", 1000)
    const open = await deal(fahad, "عرض جديد", 4000)
    await call("PATCH", `/v1/business/deals/${big}`, token, { stage: "won" })
    await call("PATCH", `/v1/business/deals/${small}`, token, {
      stage: "lost",
      lostReason: "السعر",
    })
    await call("PATCH", `/v1/business/deals/${open}`, token, { owner: "نورة" })
    type Deals = {
      items: Array<{ id: string; phone: string | null; owner: string | null; next: Next }>
      summary: {
        won: number
        lost: number
        wonAmount: number
        averageWon: number
        winRate: number | null
        averageDays: number | null
      }
      pagination: { total: number }
    }
    const deals = async (query: string) =>
      (await call<Deals>("GET", `/v1/business/deals?${query}`, token)).body

    // The won ones alone are listed, but the summary still counts the lost beside them.
    const won = await deals("stage=won")
    expect(won.items.map((entry) => entry.id)).toEqual([big])
    expect(won.summary).toMatchObject({
      won: 1,
      lost: 1,
      wonAmount: 9000,
      averageWon: 9000,
      winRate: 0.5,
    })
    expect(won.summary.averageDays).not.toBeNull()
    // Everything closed, together.
    expect((await deals("closed=1")).pagination.total).toBe(2)
    // An open deal carries its person's phone and next step, and the salesperson it was given.
    const pipeline = await deals("stage=open")
    expect(pipeline.items).toHaveLength(1)
    expect(pipeline.items[0]).toMatchObject({ id: open, owner: "نورة" })
    expect(pipeline.items[0].phone).toContain("551110002")
    expect(pipeline.items[0].next).toMatchObject({ kind: "meeting" })
    expect((await deals("stage=open&owner=__nobody__")).items).toHaveLength(0)
    // Narrowed to a search that matches nothing, the summary is of nothing too.
    expect((await deals("stage=won&search=zzz")).summary).toMatchObject({
      won: 0,
      lost: 0,
      winRate: null,
    })
  })

  it("deletes the ticked potential customers together, and only this company's", async () => {
    const { token } = await signIn("owner@bulk.test", "Bulk Co")
    const other = await signIn("owner@bulk-other.test", "Other Bulk Co")
    const add = async (as: string, fullName: string, phone: string) =>
      (await call<{ id: string }>("POST", "/v1/business/leads", as, { fullName, phone })).body.id
    const first = await add(token, "أحمد", "0557000001")
    const second = await add(token, "سارة", "0557000002")
    const third = await add(token, "خالد", "0557000003")
    const theirs = await add(other.token, "ليس لنا", "0557000004")
    const names = async (as: string) =>
      (
        await call<{ items: Array<{ fullName: string }> }>("GET", "/v1/business/leads", as)
      ).body.items.map((lead) => lead.fullName)

    // Two of ours, one twice, one of another company's and one that never was: two go.
    const done = await call<{ deleted: number }>("POST", "/v1/business/leads/delete", token, {
      ids: [first, second, second, theirs, "00000000-0000-4000-8000-000000000000"],
    })
    expect(done.status).toBe(200)
    expect(done.body.deleted).toBe(2)
    expect(await names(token)).toEqual(["خالد"])
    expect(await names(other.token)).toEqual(["ليس لنا"])
    expect(
      (await call("POST", "/v1/business/leads/delete", token, { ids: [] })).status
    ).toBeGreaterThanOrEqual(400)
    expect(third).toBeTruthy()
  })

  it("lets Madar's own CRM move a deal through the flow's steps", async () => {
    const { token } = await signIn("owner@own-crm.test", "Own CRM Co")
    const lead = await call<{ id: string }>("POST", "/v1/business/leads", token, {
      fullName: "خالد",
      phone: "0557770001",
    })
    const made = await call<{ deals: Array<{ id: string; step: string | null }> }>(
      "POST",
      "/v1/business/deals",
      token,
      { leadId: lead.body.id, title: "عقد سنوي", amount: 5000 }
    )
    expect(made.body.deals[0]).toMatchObject({ step: "qualification" })
    const dealId = made.body.deals[0].id
    const list = async () =>
      (
        await call<{ items: Array<{ id: string; stage: string; step: string | null }> }>(
          "GET",
          "/v1/business/deals",
          token
        )
      ).body.items.find((deal) => deal.id === dealId)

    await call("PATCH", `/v1/business/deals/${dealId}`, token, { step: "negotiation" })
    expect(await list()).toMatchObject({ stage: "open", step: "negotiation" })
    await call("PATCH", `/v1/business/deals/${dealId}`, token, { stage: "won" })
    expect(await list()).toMatchObject({ stage: "won", step: null })
    // Reopened: back at the start of the flow.
    await call("PATCH", `/v1/business/deals/${dealId}`, token, { stage: "open" })
    expect(await list()).toMatchObject({ stage: "open", step: "qualification" })

    // The CRM page answers for a company that connected nothing: Madar's own.
    const status = await call<{ provider: string; connected: boolean; available: string[] }>(
      "GET",
      "/v1/business/crm",
      token
    )
    expect(status.body).toMatchObject({ provider: "madar", connected: false, available: [] })
    expect(
      (await call("POST", "/v1/business/crm/connect", token, { provider: "zoho" })).status
    ).toBe(400)
  })

  it("keeps each customer's page in Madar's own CRM: made when a deal is won, grouped under a parent", async () => {
    const { token } = await signIn("owner@customers.test", "Customers Co")
    const other = await signIn("owner@customers-other.test", "Other Customers Co")
    type Listed = { id: string; name: string; customerSince: string | null; children: number }
    const customers = async (scope = "customers") =>
      (await call<{ items: Listed[] }>("GET", `/v1/business/customers?scope=${scope}`, token)).body
        .items

    // A lead with a company and an open deal: a company being sold to, not a customer yet.
    const lead = await call<{ id: string }>("POST", "/v1/business/leads", token, {
      fullName: "ماجد",
      company: "مصنع الريان",
      phone: "0553330001",
      owner: "ليان",
    })
    const made = await call<{ deals: Array<{ id: string }> }>("POST", "/v1/business/deals", token, {
      leadId: lead.body.id,
      title: "توريد سنوي",
      amount: 60000,
    })
    expect(await customers()).toHaveLength(0)
    expect((await customers("all")).map((entry) => entry.name)).toEqual(["مصنع الريان"])

    // Won: a customer from that day.
    await call("PATCH", `/v1/business/deals/${made.body.deals[0].id}`, token, { stage: "won" })
    const [factory] = await customers()
    expect(factory).toMatchObject({ name: "مصنع الريان" })
    expect(factory.customerSince).not.toBeNull()

    // A group added by hand, and the factory put under it.
    const group = await call<{ id: string }>("POST", "/v1/business/customers", token, {
      name: "مجموعة الريان",
      city: "الرياض",
    })
    expect(group.status).toBe(201)
    const moved = await call<{ parent: { name: string } | null }>(
      "PATCH",
      `/v1/business/customers/${factory.id}`,
      token,
      { parentId: group.body.id, website: "alrayan.test" }
    )
    expect(moved.body.parent).toEqual({ id: group.body.id, name: "مجموعة الريان" })
    // The group cannot then sit under its own child, nor a customer under itself.
    expect(
      (
        await call("PATCH", `/v1/business/customers/${group.body.id}`, token, {
          parentId: factory.id,
        })
      ).status
    ).toBe(400)
    expect(
      (await call("PATCH", `/v1/business/customers/${factory.id}`, token, { parentId: factory.id }))
        .status
    ).toBe(400)
    const choices = await call<{ items: Array<{ id: string }> }>(
      "GET",
      `/v1/business/customers/parents?for=${group.body.id}`,
      token
    )
    expect(choices.body.items.some((entry) => entry.id === factory.id)).toBe(false)

    // The group's page adds its children's numbers up.
    const groupPage = await call<{
      children: Array<{ name: string }>
      totals: { wonAmount: number }
      groupTotals: { wonAmount: number; won: number }
    }>("GET", `/v1/business/customers/${group.body.id}`, token)
    expect(groupPage.body.children.map((child) => child.name)).toEqual(["مصنع الريان"])
    expect(groupPage.body.totals.wonAmount).toBe(0)
    expect(groupPage.body.groupTotals).toMatchObject({ wonAmount: 60000, won: 1 })

    // Someone called: written down, shown in the history with who did it, and taken back.
    const called = await call<{
      history: Array<{
        id: string
        kind: string
        title: string | null
        own: boolean
        by: string | null
      }>
      people: Array<{ name: string }>
      source: { platform: string | null } | null
      contacts: Array<{ name: string | null; leadId: string | null }>
    }>("POST", `/v1/business/customers/${factory.id}/activities`, token, {
      kind: "call",
      subject: "متابعة التوريد",
      body: "طلب زيادة الكمية",
    })
    expect(called.status).toBe(201)
    const callEvent = called.body.history.find((event) => event.kind === "call")!
    expect(callEvent).toMatchObject({ title: "متابعة التوريد", own: true, by: "Owner" })
    expect(called.body.history.map((event) => event.kind)).toEqual(
      expect.arrayContaining(["lead", "deal_opened", "deal_won", "call"])
    )
    expect(called.body.people.map((person) => person.name)).toEqual(
      expect.arrayContaining(["ليان", "Owner"])
    )
    expect(called.body.contacts).toEqual([
      expect.objectContaining({ name: "ماجد", leadId: lead.body.id }),
    ])
    // Another organization sees none of it.
    expect((await call("GET", `/v1/business/customers/${factory.id}`, other.token)).status).toBe(
      404
    )
    expect(
      (await call<{ items: unknown[] }>("GET", "/v1/business/customers?scope=all", other.token))
        .body.items
    ).toHaveLength(0)
    expect(
      (await call("DELETE", `/v1/business/activities/${callEvent.id}`, other.token)).status
    ).toBe(404)
    expect((await call("DELETE", `/v1/business/activities/${callEvent.id}`, token)).status).toBe(
      200
    )

    // A file of deals makes its companies too, and the sample comes and goes with its own.
    await call("POST", "/v1/business/import", token, {
      kind: "deals",
      rows: [{ title: "عقد صيانة", company: "شركة النخبة", stage: "Closed Won", amount: "9000" }],
    })
    expect((await customers()).map((entry) => entry.name).sort()).toEqual(
      ["شركة النخبة", "مصنع الريان"].sort()
    )
    await call("POST", "/v1/business/sample", token, {})
    expect((await customers("all")).length).toBeGreaterThan(5)
    await call("DELETE", "/v1/business/sample", token)
    expect((await customers("all")).map((entry) => entry.name).sort()).toEqual(
      ["شركة النخبة", "مجموعة الريان", "مصنع الريان"].sort()
    )
  })

  it("gives each lead its own page in Madar's own CRM: comments, calls, meetings and tasks", async () => {
    const { token } = await signIn("owner@leadpage.test", "Lead Page Co")
    const other = await signIn("owner@leadpage-other.test", "Other Lead Page Co")
    type Event = { id: string; kind: string; title: string | null; by: string | null; own: boolean }
    type Ahead = Event & { at: string; late: boolean }
    type Page = {
      id: string
      status: string
      customer: { id: string; name: string } | null
      history: Event[]
      upcoming: Ahead[]
      people: Array<{ name: string; touches: number }>
    }
    const lead = await call<Page>("POST", "/v1/business/leads", token, {
      fullName: "سارة",
      company: "شركة البيان",
      phone: "0553330009",
    })
    expect(lead.body.status).toBe("new")
    expect(lead.body.history.map((event) => event.kind)).toEqual(["lead"])
    expect(lead.body.upcoming).toEqual([])
    const add = (input: Record<string, unknown>) =>
      call<Page>("POST", `/v1/business/leads/${lead.body.id}/activities`, token, input)

    // A comment changes nothing but the history.
    const noted = await add({ kind: "note", subject: "طلبت عرضًا مبدئيًا" })
    expect(noted.status).toBe(201)
    expect(noted.body.status).toBe("new")
    expect(noted.body.history[0]).toMatchObject({ kind: "note", own: true })

    // A call is a first contact: the lead moves on by itself.
    const called = await add({ kind: "call", subject: "مكالمة تعريفية", body: "مهتمة بالباقة" })
    expect(called.body.status).toBe("contacted")
    expect(called.body.history.map((event) => event.kind)).toContain("first_contact")
    expect(called.body.people.length).toBeGreaterThan(0)

    // A meeting still to come and a task wait under "upcoming", the task late once its day passed.
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const past = new Date(Date.now() - 2 * 86_400_000).toISOString()
    await add({ kind: "meeting", subject: "عرض توضيحي", at: soon })
    const planned = await add({ kind: "task", subject: "إرسال عرض السعر", at: past })
    expect(planned.body.upcoming.map((entry) => [entry.kind, entry.late])).toEqual([
      ["task", true],
      ["meeting", false],
    ])
    expect(planned.body.history.some((event) => event.kind === "meeting")).toBe(false)

    // Ticking the task moves it to the history as done. The tick can be taken back.
    const task = planned.body.upcoming[0]
    expect(
      (await call("PATCH", `/v1/business/activities/${task.id}`, other.token, { done: true }))
        .status
    ).toBe(404)
    expect(
      (await call("PATCH", `/v1/business/activities/${task.id}`, token, { done: true })).status
    ).toBe(200)
    const ticked = await call<Page>("GET", `/v1/business/leads/${lead.body.id}`, token)
    expect(ticked.body.upcoming.map((entry) => entry.kind)).toEqual(["meeting"])
    expect(ticked.body.history[0]).toMatchObject({ kind: "task_done", title: "إرسال عرض السعر" })
    await call("PATCH", `/v1/business/activities/${task.id}`, token, { done: false })
    expect(
      (await call<Page>("GET", `/v1/business/leads/${lead.body.id}`, token)).body.upcoming
    ).toHaveLength(2)

    // The team's list of what is due holds both, the late task first, and only this company's.
    type Due = { kind: string; late: boolean; lead: { id: string; name: string } | null }
    const due = await call<{ items: Due[] }>("GET", "/v1/business/agenda", token)
    expect(due.body.items.map((entry) => [entry.kind, entry.late, entry.lead?.name])).toEqual([
      ["task", true, "سارة"],
      ["meeting", false, "سارة"],
    ])
    expect(
      (await call<{ items: Due[] }>("GET", "/v1/business/agenda", other.token)).body.items
    ).toEqual([])

    // Before sales the lead is in the pre-sales list. Handed to sales (SQL) it leaves that list
    // and takes its place in the sales pipeline: one open deal, made once.
    type Row = { id: string }
    const presales = async () =>
      (await call<{ items: Row[] }>("GET", "/v1/business/leads?scope=presales", token)).body.items
    expect(await presales()).toHaveLength(1)
    const handed = await call<Page & { deals: Array<{ title: string; stage: string }> }>(
      "PATCH",
      `/v1/business/leads/${lead.body.id}`,
      token,
      { status: "sql" }
    )
    expect(handed.body.deals).toMatchObject([{ title: "شركة البيان", stage: "open" }])
    await call("PATCH", `/v1/business/leads/${lead.body.id}`, token, { status: "sql" })
    expect(
      (await call<{ deals: unknown[] }>("GET", `/v1/business/leads/${lead.body.id}`, token)).body
        .deals
    ).toHaveLength(1)
    expect(await presales()).toHaveLength(0)
    expect(
      (await call<{ items: Row[] }>("GET", "/v1/business/leads", token)).body.items
    ).toHaveLength(1)

    // Won, it leaves the pipeline for the won deals. Put back, it leaves the won deals again,
    // and is still the one deal: by the deal itself, or by handing the lead to sales again.
    type Deals = { items: Array<{ id: string }> }
    const dealsAt = async (stage: string) =>
      (await call<Deals>("GET", `/v1/business/deals?stage=${stage}`, token)).body.items
    const [inPipeline] = await dealsAt("open")
    const leadStatus = async () =>
      (await call<Page>("GET", `/v1/business/leads/${lead.body.id}`, token)).body.status
    await call("PATCH", `/v1/business/deals/${inPipeline.id}`, token, { stage: "won" })
    expect([(await dealsAt("open")).length, (await dealsAt("won")).length]).toEqual([0, 1])
    expect(await leadStatus()).toBe("converted")
    await call("PATCH", `/v1/business/deals/${inPipeline.id}`, token, { stage: "open" })
    expect([(await dealsAt("open")).length, (await dealsAt("won")).length]).toEqual([1, 0])
    expect(await leadStatus()).toBe("sql")
    await call("PATCH", `/v1/business/deals/${inPipeline.id}`, token, { stage: "won" })
    await call("PATCH", `/v1/business/leads/${lead.body.id}`, token, { status: "mql" })
    await call("PATCH", `/v1/business/leads/${lead.body.id}`, token, { status: "sql" })
    expect([(await dealsAt("open")).length, (await dealsAt("won")).length]).toEqual([1, 0])
    expect((await dealsAt("open"))[0].id).toBe(inPipeline.id)

    // The deal gave the lead its company: what was written on the lead shows on that page too.
    const linked = await call<Page>("GET", `/v1/business/leads/${lead.body.id}`, token)
    expect(linked.body.customer?.name).toBe("شركة البيان")
    const company = await call<{ history: Event[] }>(
      "GET",
      `/v1/business/customers/${linked.body.customer?.id}`,
      token
    )
    expect(company.body.history.map((event) => event.title)).toContain("مكالمة تعريفية")

    // Another organization can neither read it nor write on it.
    expect((await call("GET", `/v1/business/leads/${lead.body.id}`, other.token)).status).toBe(404)
    expect(
      (
        await call("POST", `/v1/business/leads/${lead.body.id}/activities`, other.token, {
          kind: "note",
          subject: "x",
        })
      ).status
    ).toBe(404)
  })

  it("hands Madar's own Madar Business leads to the Madar Business account Madar sells from", async () => {
    const { token } = await signIn("sales@madar.test", "Madar Sales")
    const shop = await signIn("owner@oneshop.test", "One Shop", true, false)
    type Lead = {
      fullName: string | null
      company: string | null
      platform: string
      utmCampaign: string | null
      notes: string | null
    }
    const leads = async (as = token) =>
      (await call<{ items: Lead[] }>("GET", "/v1/business/leads?scope=all", as)).body.items
    // What is handed over is not waited for: looked for until it shows.
    const until = async (count: number) => {
      for (let turn = 0; turn < 40; turn += 1) {
        const found = await leads()
        if (found.length >= count) return found
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return leads()
    }
    const at = new Date().toISOString()
    const touch = {
      source: "snapchat",
      medium: "cpc",
      campaign: "Madar Business - Leads",
      content: null,
      term: null,
      clickId: null,
      clickIdType: null,
      referrer: null,
      landingPage: "/business",
      at,
    }
    const form = (companyName: string, phone: string, businessType: string) =>
      call("POST", "/v1/public/sales-leads", undefined, {
        companyName,
        phone,
        contactName: "خالد",
        businessType,
        attribution: { first: touch, last: touch },
      })

    // Until an account is named in Madar Admin, nothing is handed over.
    expect((await form("شركة قبل الإعداد", "0551110001", "b2b")).status).toBe(201)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await leads()).toHaveLength(0)

    await container.platformSettings.update({ ownLeadsAccountEmail: "Sales@Madar.test" }, "test")
    // The Madar Business form's request lands there, with the ad that brought it.
    await form("شركة النمو", "0551110002", "b2b")
    const [first] = await until(1)
    expect(first).toMatchObject({
      fullName: "خالد",
      company: "شركة النمو",
      platform: "snapchat_ads",
      utmCampaign: "Madar Business - Leads",
    })
    // Madar One's own form lands there too, said to be Madar One's.
    await form("محل تجزئة", "0551110003", "retail")
    const withShop = await until(2)
    expect(withShop.some((lead) => lead.company === "محل تجزئة")).toBe(true)

    // A new sign-up of either product lands there as well.
    const register = (email: string, product?: string) =>
      call("POST", "/v1/auth/register", undefined, {
        email,
        password: "VeryStrongPassword123!",
        fullName: "سارة الحربي",
        organizationName: "شركة جديدة",
        ...(product ? { product } : {}),
      })
    expect((await register("new@company.test", "business")).status).toBe(201)
    expect((await register("new@shop.test")).status).toBe(201)
    const all = await until(4)
    expect(all).toHaveLength(4)
    expect(
      all.some((lead) => lead.fullName === "سارة الحربي" && lead.company === "شركة جديدة")
    ).toBe(true)

    // An account that is not a Madar Business one is never the target.
    await container.platformSettings.update({ ownLeadsAccountEmail: "owner@oneshop.test" }, "test")
    await form("شركة أخرى", "0551110004", "b2b")
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await leads()).toHaveLength(4)
    expect((await call("GET", "/v1/business/leads", shop.token)).status).toBe(403)
  })

  it("gives the ready reports of the sales flow, each one adding up to what the pages show", async () => {
    const { token } = await signIn("owner@reports.test", "Reports Co")
    const other = await signIn("owner@reports-other.test", "Other Reports Co")
    await call("POST", "/v1/business/sample", token, {})
    type Report = {
      key: string
      ranged: boolean
      columns: Array<{ key: string; format: string }>
      rows: Array<Record<string, string | number | null>>
      totals: Record<string, string | number | null> | null
    }
    const listed = await call<{ items: Array<{ key: string; title: string }> }>(
      "GET",
      "/v1/business/reports",
      token
    )
    const keys = listed.body.items.map((item) => item.key)
    expect(keys).toEqual([
      "lead-sources",
      "lead-statuses",
      "pipeline",
      "won-lost",
      "lost-reasons",
      "salespeople",
      "team-activity",
      "top-customers",
    ])
    // A wide period, so the whole sample is in it.
    const wide = "startDate=2020-01-01&endDate=2099-12-31"
    const run = async (key: string, as = token) =>
      call<Report>("GET", `/v1/business/reports/${key}?${wide}`, as)
    const sum = (report: Report, column: string) =>
      report.rows.reduce((total, row) => total + Number(row[column] ?? 0), 0)

    const reports = new Map<string, Report>()
    for (const key of keys) {
      const report = await run(key)
      expect(report.status).toBe(200)
      // Every row has every column, and nothing else.
      const columns = report.body.columns.map((column) => column.key).sort()
      for (const row of report.body.rows) expect(Object.keys(row).sort()).toEqual(columns)
      reports.set(key, report.body)
    }

    // The leads, by source and by status, are the same leads.
    const leads = (
      await call<{ pagination: { total: number } }>("GET", "/v1/business/leads?scope=all", token)
    ).body.pagination.total
    const sources = reports.get("lead-sources")!
    expect(sources.totals?.leads).toBe(leads)
    expect(sum(sources, "leads")).toBe(leads)
    expect(reports.get("lead-statuses")!.totals?.leads).toBe(leads)
    expect(sources.rows.length).toBeGreaterThan(1)

    // The deals: what is open now, and what closed.
    const stages = (
      await call<{ stages: Record<string, { count: number; amount: number }> }>(
        "GET",
        "/v1/business/deals",
        token
      )
    ).body.stages
    const pipeline = reports.get("pipeline")!
    expect(pipeline.ranged).toBe(false)
    expect(pipeline.totals?.deals).toBe(stages.open.count)
    expect(pipeline.totals?.amount).toBe(stages.open.amount)
    const closed = reports.get("won-lost")!
    expect(closed.totals?.won).toBe(stages.won.count)
    expect(closed.totals?.wonAmount).toBe(stages.won.amount)
    expect(closed.totals?.lost).toBe(stages.lost.count)
    expect(reports.get("lost-reasons")!.totals?.deals).toBe(stages.lost.count)
    const people = reports.get("salespeople")!
    expect(people.totals?.won).toBe(stages.won.count)
    expect(sum(people, "wonAmount")).toBeCloseTo(stages.won.amount, 2)
    expect(reports.get("top-customers")!.rows.length).toBeGreaterThan(0)

    // A period with nothing in it: empty, not an error. An unknown report: not found.
    const empty = await call<Report>(
      "GET",
      "/v1/business/reports/lead-sources?startDate=2001-01-01&endDate=2001-01-31",
      token
    )
    expect(empty.body.rows).toEqual([])
    expect(empty.body.totals?.leads).toBe(0)
    expect((await call("GET", "/v1/business/reports/nothing", token)).status).toBe(404)
    // Another organization's reports are its own.
    expect((await run("lead-sources", other.token)).body.rows).toEqual([])
  })

  it("lets an account with the CRM build custom reports from its sales flow, and nobody else", async () => {
    const { token } = await signIn("owner@builder.test", "Builder Co")
    const shop = await signIn("owner@builder-shop.test", "Builder Shop", true, false)
    await call("POST", "/v1/business/sample", token, {})
    type Source = { key: string; application: string }
    const sourcesOf = async (as: string) =>
      (await call<Source[]>("GET", "/v1/reports/catalog", as)).body.map((source) => source.key)

    // With the CRM, the sales flow is a source beside the others (one platform); without it, not.
    const mine = await sourcesOf(token)
    expect(mine).toEqual(
      expect.arrayContaining([
        "biz_leads",
        "biz_deals",
        "biz_closed_deals",
        "biz_customers",
        "biz_activities",
      ])
    )
    expect(mine).toContain("sales")
    const theirs = await sourcesOf(shop.token)
    expect(theirs).toContain("sales")
    expect(theirs.some((key) => key.startsWith("biz_"))).toBe(false)

    // Each source answers a question, grouped its own way.
    type Result = { total: number; series: Array<{ label: string; value: number }> }
    const preview = (input: Record<string, unknown>) =>
      call<Result & Record<string, unknown>>("POST", "/v1/reports/kpis/preview", token, {
        filters: [],
        timeGrouping: "none",
        compareEnabled: false,
        workspaceId: null,
        range: { from: "2020-01-01T00:00:00.000Z", to: "2099-12-31T00:00:00.000Z" },
        ...input,
      })
    const leads = (
      await call<{ pagination: { total: number } }>("GET", "/v1/business/leads?scope=all", token)
    ).body.pagination.total
    for (const [dataSource, field, aggregation, groupByDimension] of [
      ["biz_leads", "lead_count", "count", "status"],
      ["biz_leads", "lead_count", "count", "source"],
      ["biz_deals", "deal_amount", "sum", "step"],
      ["biz_closed_deals", "closed_amount", "sum", "stage"],
      ["biz_closed_deals", "closed_count", "count", "lost_reason"],
      ["biz_customers", "customer_count", "count", "owner"],
      ["biz_activities", "activity_count", "count", "kind"],
    ]) {
      const answer = await preview({ dataSource, field, aggregation, groupByDimension })
      expect([dataSource, groupByDimension, answer.status]).toEqual([
        dataSource,
        groupByDimension,
        200,
      ])
    }
    const counted = await preview({
      dataSource: "biz_leads",
      field: "lead_count",
      aggregation: "count",
      groupByDimension: null,
    })
    expect(JSON.stringify(counted.body)).toContain(String(leads))
  })

  it("shows one outside CRM's records only while it is the connected one", async () => {
    const { token, actor } = await signIn("owner@switch.test", "Switch Co")
    const org = actor.organizationId
    // A person Madar's own form caught: theirs whatever CRM is connected.
    const setup = await call<{ captureKey: string }>("GET", "/v1/business/setup", token)
    await call("POST", `/v1/public/business/leads/${setup.body.captureKey}`, undefined, {
      name: "من النموذج",
      phone: "0559990001",
    })

    // Two CRMs, each with one person, one company and one deal of its own.
    const fake = (provider: "zoho" | "hubspot", person: string): CrmConnector => ({
      provider,
      authorizeUrl: () => "https://crm.test/authorize",
      exchange: async () => ({
        refreshToken: `${provider}-refresh`,
        accessToken: `${provider}-access`,
        expiresIn: 3600,
        apiDomain: "https://crm.test",
        accountsServer: "https://crm.test",
      }),
      renew: async () => ({
        accessToken: `${provider}-access`,
        expiresIn: 3600,
        apiDomain: "https://crm.test",
      }),
      account: async () => `${provider}@switch.test`,
      revoke: async () => undefined,
      read: async () => ({
        leads: [
          leadRow({
            externalId: `${provider}:lead`,
            fullName: person,
            phone: `05588${provider.length}0001`,
          }),
        ],
        deals: [
          dealRow({
            externalId: `${provider}:deal`,
            title: `صفقة ${person}`,
            company: `شركة ${person}`,
            customerExternalId: `${provider}:company`,
            leadExternalId: `${provider}:lead`,
            stage: "Closed Won",
            amount: "5000",
          }),
        ],
        invoices: [],
        accounts: [
          {
            externalId: `${provider}:company`,
            name: `شركة ${person}`,
            email: null,
            phone: null,
            website: null,
            industry: null,
            city: null,
            owner: null,
            parentExternalId: null,
            createdAt: null,
          },
        ],
        contacts: [],
        quotes: [],
        activities: [],
        labels: { lead: [], deal: ["Closed Won"] },
        closed: { won: ["Closed Won"], lost: [] },
        latest: null,
        skipped: [],
        warning: null,
      }),
    })
    const crm = new BusinessCrmService(
      database,
      (plain) => `sealed:${plain}`,
      (sealed) => sealed.replace(/^sealed:/, ""),
      async () => ({ clientId: "id", clientSecret: "secret" }),
      { zoho: fake("zoho", "من زوهو"), hubspot: fake("hubspot", "من هبسبوت") },
      new BusinessService(database, null, null)
    )
    const connect = async (provider: "zoho" | "hubspot") => {
      const start = await crm.start(org, actor.userId, provider, "https://api.test")
      const state = new URL(start.url).searchParams.get("state") ?? ""
      // The fake's address carries no state of its own: it is read from what Madar saved.
      const saved = await database.query<{ state: string }>(
        `select state from biz_crm_states where organization_id = $1 order by created_at desc`,
        [org]
      )
      await crm.callback({ state: state || saved.rows[0].state, code: "code" })
      await crm.sync(org)
    }
    const seen = async () => ({
      leads: (
        await call<{ items: Array<{ fullName: string }> }>(
          "GET",
          "/v1/business/leads?scope=all",
          token
        )
      ).body.items
        .map((lead) => lead.fullName)
        .sort(),
      deals: (
        await call<{ items: Array<{ title: string }> }>("GET", "/v1/business/deals", token)
      ).body.items.map((deal) => deal.title),
      customers: (
        await call<{ items: Array<{ name: string }> }>(
          "GET",
          "/v1/business/customers?scope=all",
          token
        )
      ).body.items.map((customer) => customer.name),
    })

    await connect("zoho")
    expect(await seen()).toEqual({
      leads: ["من النموذج", "من زوهو"].sort(),
      deals: ["صفقة من زوهو"],
      customers: ["شركة من زوهو"],
    })

    // Switched to HubSpot: Zoho's records are set aside, the form's person stays.
    await connect("hubspot")
    expect(await seen()).toEqual({
      leads: ["من النموذج", "من هبسبوت"].sort(),
      deals: ["صفقة من هبسبوت"],
      customers: ["شركة من هبسبوت"],
    })
    // Set aside, not deleted.
    const kept = await database.query<{ count: string | number }>(
      `select count(*) as count from biz_leads where origin = 'zoho'`
    )
    expect(Number(kept.rows[0].count)).toBe(1)

    // Back to Zoho: its own records return, and HubSpot's are set aside in turn.
    await connect("zoho")
    expect(await seen()).toEqual({
      leads: ["من النموذج", "من زوهو"].sort(),
      deals: ["صفقة من زوهو"],
      customers: ["شركة من زوهو"],
    })
    // Nothing was read twice into a second copy.
    const copies = await database.query<{ count: string | number }>(
      `select count(*) as count from biz_leads where origin in ('zoho', 'hubspot')`
    )
    expect(Number(copies.rows[0].count)).toBe(2)

    // On Madar's own CRM every outside CRM's records are put aside: only its own are left.
    await crm.useMadar(org)
    expect(await seen()).toEqual({ leads: ["من النموذج"], deals: [], customers: [] })
    // Not deleted: connecting Zoho again brings them back.
    await connect("zoho")
    expect((await seen()).leads).toEqual(["من النموذج", "من زوهو"].sort())
  })

  it("is for organizations with the Ad Campaigns app, and keeps each one's leads apart", async () => {
    const without = await signIn("owner@none.test", "No Ads Co", false)
    expect((await call("GET", "/v1/business/overview", without.token)).status).toBe(403)
    // A Madar One organization, even one that runs ad campaigns, has no way into it.
    const shop = await signIn("owner@one.test", "Madar One Shop", true, false)
    expect((await call("GET", "/v1/business/overview", shop.token)).status).toBe(403)
    expect((await call("GET", "/v1/business/leads", shop.token)).status).toBe(403)

    const one = await signIn("owner@one.test", "One Co")
    const two = await signIn("owner@two.test", "Two Co")
    const lead = await call<{ id: string }>("POST", "/v1/business/leads", one.token, {
      fullName: "خاص",
      email: "p@one.test",
    })
    expect((await call("GET", `/v1/business/leads/${lead.body.id}`, two.token)).status).toBe(404)
    const others = await call<{ pagination: { total: number } }>(
      "GET",
      "/v1/business/leads",
      two.token
    )
    expect(others.body.pagination.total).toBe(0)
    expect((await call("GET", "/v1/business/overview")).status).toBe(401)

    // A Madar Business organization has quotations, invoices and accounting with it; any other
    // organization with only the ad campaigns app does not.
    expect((await call("GET", "/v1/invoicing/quotations", one.token)).status).toBe(403)
    expect((await call("GET", "/v1/accounting/accounts", one.token)).status).toBe(403)
    expect((await call("GET", "/v1/expenses", one.token)).status).toBe(403)
    await database.query(`update organizations set settings = $2::jsonb where id = $1`, [
      one.actor.organizationId,
      JSON.stringify({ advertisingEnabled: true, edition: "business" }),
    ])
    expect((await call("GET", "/v1/invoicing/quotations", one.token)).status).not.toBe(403)
    expect((await call("GET", "/v1/accounting/accounts", one.token)).status).not.toBe(403)
    // Expenses come with it too.
    expect((await call("GET", "/v1/expenses", one.token)).status).toBe(200)
    expect((await call("GET", "/v1/expense-categories", one.token)).status).toBe(200)
    // The edition alone, without the subscription it runs on, opens nothing.
    await database.query(`update organizations set settings = $2::jsonb where id = $1`, [
      one.actor.organizationId,
      JSON.stringify({ edition: "business" }),
    ])
    expect((await call("GET", "/v1/invoicing/quotations", one.token)).status).toBe(403)
    expect((await call("GET", "/v1/expenses", one.token)).status).toBe(403)
  })

  it("takes support tickets from the website and the platform, and works them over the API", async () => {
    const one = await signIn("tickets-one@example.com", "Tickets One")
    const two = await signIn("tickets-two@example.com", "Tickets Two")
    const shop = await signIn("tickets-shop@example.com", "Tickets Shop", true, false)
    const settings = await call<{ ticketUrl: string; captureKey: string; chatAuto: boolean }>(
      "GET",
      "/v1/business/tickets/settings",
      one.token
    )
    expect(settings.status).toBe(200)
    expect(settings.body.chatAuto).toBe(false)
    expect(settings.body.ticketUrl).toContain(
      `/v1/public/business/tickets/${settings.body.captureKey}`
    )
    const address = `/v1/public/business/tickets/${settings.body.captureKey}`

    // No sign-in: the website sends it with the key alone.
    const sent = await call<{ ok: boolean; number: number; id: string }>(
      "POST",
      address,
      undefined,
      {
        name: "خالد",
        email: "khaled@example.com",
        subject: "الطلب لم يصل",
        message: "طلبي لم يصل منذ أسبوع",
      }
    )
    expect(sent.status).toBe(201)
    expect(sent.body.number).toBe(1001)
    const platform = await call<{ number: number }>("POST", address, undefined, {
      ticket_source: "platform",
      customer_id: "U-7",
      message: "لا أستطيع الدخول إلى حسابي",
    })
    expect(platform.body.number).toBe(1002)
    expect((await call("POST", address, undefined, { name: "x" })).status).toBe(400)
    expect(
      (
        await call("POST", "/v1/public/business/tickets/mbk_ffffffffffffffffffffffff", undefined, {
          message: "مشكلة",
        })
      ).status
    ).toBe(404)
    // The same site's sales form goes on making potential customers, and no ticket.
    await call("POST", `/v1/public/business/leads/${settings.body.captureKey}`, undefined, {
      name: "عميل مبيعات",
      phone: "0551234567",
    })

    const list = await call<{
      sources: Record<string, number>
      counts: Record<string, number>
      items: Array<{ id: string; source: string; number: number }>
    }>("GET", "/v1/business/tickets?status=active", one.token)
    expect(list.body.sources).toMatchObject({ all: 2, website: 1, platform: 1, chat: 0 })
    expect(list.body.items.map((ticket) => ticket.source)).toEqual(["platform", "website"])
    const onlyPlatform = await call<{ items: unknown[] }>(
      "GET",
      "/v1/business/tickets?source=platform",
      one.token
    )
    expect(onlyPlatform.body.items).toHaveLength(1)

    const id = sent.body.id
    const noted = await call<{ timeline: Array<{ kind: string }> }>(
      "POST",
      `/v1/business/tickets/${id}/notes`,
      one.token,
      { text: "نراجع مع شركة الشحن" }
    )
    expect(noted.status).toBe(201)
    const answered = await call<{ status: string; firstResponseAt: string | null }>(
      "POST",
      `/v1/business/tickets/${id}/reply`,
      one.token,
      { text: "نعتذر، سيصلكم الطلب غدًا." }
    )
    expect(answered.body).toMatchObject({ status: "open" })
    expect(answered.body.firstResponseAt).not.toBeNull()
    const solved = await call<{ status: string; owner: string }>(
      "PATCH",
      `/v1/business/tickets/${id}`,
      one.token,
      { status: "resolved", owner: "نورة" }
    )
    expect(solved.body).toMatchObject({ status: "resolved", owner: "نورة" })
    const made = await call<{ source: string; number: number }>(
      "POST",
      "/v1/business/tickets",
      one.token,
      { subject: "عميل اتصل بخصوص الفاتورة" }
    )
    expect(made.body).toMatchObject({ source: "manual", number: 1003 })
    const saved = await call<{ chatAuto: boolean; defaultOwner: string }>(
      "PUT",
      "/v1/business/tickets/settings",
      one.token,
      { chatAuto: true, acknowledge: false, defaultOwner: "فهد" }
    )
    expect(saved.body).toMatchObject({ chatAuto: true, acknowledge: false, defaultOwner: "فهد" })

    // Another company sees none of it, and a Madar One shop has no way in.
    expect((await call("GET", `/v1/business/tickets/${id}`, two.token)).status).toBe(404)
    expect(
      (await call<{ items: unknown[] }>("GET", "/v1/business/tickets?status=all", two.token)).body
        .items
    ).toHaveLength(0)
    expect((await call("GET", "/v1/business/tickets", shop.token)).status).toBe(403)
  })
})
