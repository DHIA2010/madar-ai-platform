// Madar Admin -> تحليل العملاء المحتملين: the form leads sorted by priority, with what happened
// on each. Real Postgres queries (pg-mem); the model is stood in for.

import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import {
  registeredLeadInsights,
  type AnalystLead,
  type LeadInsightsReport,
} from "../crm/lead-insights"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { createIdentityApiServer } from "../interfaces/rest/server"

const STAFF_EMAIL = "staff@madar.test"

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

  container = createIdentityPlatform({
    mode: "memory",
    config: { platformAdminEmails: [STAFF_EMAIL] },
  })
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

async function signIn(email: string, orgName: string) {
  const password = "VeryStrongPassword123!"
  const registerResponse = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      fullName: `${orgName} Owner`,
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
    body: JSON.stringify({ email, password }),
  })
  const login = (await loginResponse.json()) as { session: { accessToken: string } }
  const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', $3, now()) on conflict (id) do nothing`,
    [actor.userId, email, `${orgName} Owner`]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  return { token: login.session.accessToken, actor }
}

async function call<T>(method: string, token: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}/v1/platform-admin${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as T }
}

async function websiteLead(companyName: string, phone: string) {
  await fetch(`${baseUrl}/v1/public/sales-leads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ companyName, phone, email: `${phone}@shop.test` }),
  })
  const found = await database.query<{ id: string }>(
    `select id from crm_leads where company_name = $1`,
    [companyName]
  )
  return found.rows[0].id
}

describe("lead insights", () => {
  it("sorts form leads by priority: by rule when untouched, by the model when spoken to", async () => {
    const staff = await signIn(STAFF_EMAIL, "Madar HQ")
    const fresh = await websiteLead("كوفي جديد", "0551110001")
    const old = await websiteLead("محل قديم", "0551110002")
    const spoken = await websiteLead("مطعم مهتم", "0551110003")
    const silent = await websiteLead("مؤسسة لا ترد", "0551110004")
    // A lead that did not come through the form is not this page's business.
    await call("POST", staff.token, "/crm/leads", {
      companyName: "من الخرائط",
      phone: "0559990000",
    })
    await database.query(
      `update crm_leads set created_at = now() - interval '20 days' where id = $1`,
      [old]
    )
    await call("POST", staff.token, `/crm/leads/${spoken}/activities`, {
      kind: "call",
      body: "مهتم بالكاشير لفرعين ويريد عرض سعر اليوم",
    })
    await call("POST", staff.token, `/crm/leads/${silent}/activities`, {
      kind: "call",
      body: "لم يرد",
    })

    // Before the model has read anything: every form lead is there, the untouched ones sorted
    // by rule, the two with calls waiting for the model.
    const before = await call<LeadInsightsReport>("GET", staff.token, "/crm/insights")
    expect(before.status).toBe(200)
    expect(before.body.total).toBe(4)
    expect(before.body.waiting).toBe(2)
    const of = (report: LeadInsightsReport, id: string) =>
      report.leads.find((lead) => lead.leadId === id)
    expect(of(before.body, fresh)).toMatchObject({
      priority: 1,
      category: "untouched",
      byAi: false,
    })
    expect(of(before.body, old)).toMatchObject({ priority: 3, category: "untouched" })
    expect(of(before.body, old)?.summary).toContain("20")

    // The model reads only the two with something to read.
    const insights = registeredLeadInsights()
    expect(insights).not.toBeNull()
    const seen: AnalystLead[] = []
    insights!.analyst = {
      read: async (leads) => {
        seen.push(...leads)
        return leads.map((lead) =>
          lead.company === "مطعم مهتم"
            ? {
                ref: lead.ref,
                priority: 1,
                category: "needs_quote",
                summary: "مهتم بالكاشير لفرعين وينتظر عرض السعر.",
                nextStep: "أرسل عرض السعر اليوم.",
              }
            : {
                ref: lead.ref,
                priority: 3,
                category: "no_answer",
                summary: "اتصلنا به مرة ولم يرد.",
                nextStep: "حاول مرة أخرى مساءً.",
              }
        )
      },
      overview: async (input) => ({
        headline: "أغلب العملاء لم يُتواصل معهم بعد.",
        descriptions: input.groups.map((group) => ({
          priority: group.priority,
          description: `فيها ${group.count} عميل.`,
        })),
      }),
    }
    const started = await call<{ started: boolean }>("POST", staff.token, "/crm/insights/run")
    expect(started.body.started).toBe(true)
    await insights!.settled()

    expect(seen.map((lead) => lead.company).sort()).toEqual(["مؤسسة لا ترد", "مطعم مهتم"])
    expect(seen.find((lead) => lead.company === "مطعم مهتم")?.timeline.join("\n")).toContain(
      "عرض سعر"
    )

    const after = await call<LeadInsightsReport>("GET", staff.token, "/crm/insights")
    expect(after.body.waiting).toBe(0)
    expect(after.body.run).toMatchObject({ status: "idle", done: 2, total: 2 })
    expect(after.body.headline).toBe("أغلب العملاء لم يُتواصل معهم بعد.")
    expect(of(after.body, spoken)).toMatchObject({
      priority: 1,
      category: "needs_quote",
      byAi: true,
      stale: false,
      nextStep: "أرسل عرض السعر اليوم.",
    })
    expect(of(after.body, silent)).toMatchObject({ priority: 3, category: "no_answer" })
    const urgent = after.body.priorities.find((entry) => entry.priority === 1)
    expect(urgent).toMatchObject({ count: 2, description: "فيها 2 عميل." })
    expect(urgent?.categories).toEqual(
      expect.arrayContaining([
        { category: "needs_quote", count: 1 },
        { category: "untouched", count: 1 },
      ])
    )

    // Something new on a lead: its reading is marked as older until the next run, and only it
    // is read again.
    await call("POST", staff.token, `/crm/leads/${silent}/activities`, {
      kind: "whatsapp",
      body: "رد وقال تواصلوا بعد العيد",
    })
    const changed = await call<LeadInsightsReport>("GET", staff.token, "/crm/insights")
    expect(changed.body.waiting).toBe(1)
    expect(of(changed.body, silent)).toMatchObject({ stale: true, category: "no_answer" })
    seen.length = 0
    await call("POST", staff.token, "/crm/insights/run")
    await insights!.settled()
    expect(seen.map((lead) => lead.company)).toEqual(["مؤسسة لا ترد"])

    // A won lead is done; nothing left to chase.
    await call("POST", staff.token, `/crm/leads/${spoken}/stage`, { stage: "won", wonValue: 2999 })
    const won = await call<LeadInsightsReport>("GET", staff.token, "/crm/insights")
    expect(of(won.body, spoken)).toMatchObject({ priority: 0, category: "subscribed" })
  })

  it("is for the sales team only", async () => {
    const outsider = await signIn("owner@shop.test", "Some Shop")
    const refused = await call("GET", outsider.token, "/crm/insights")
    expect(refused.status).toBe(403)
  })
})
