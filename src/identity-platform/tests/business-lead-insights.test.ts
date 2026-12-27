// @vitest-environment node
// Madar Business -> تحليل العملاء المحتملين (migration 240): a company's potential customers
// sorted by priority. Plain rules sort what needs no reading; the model (a stand-in here) reads
// the rest once, and what is certain (a late follow-up, a meeting) overrides its judgement.

import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import {
  type BizAnalystLead,
  type BizLeadAnalyst,
  registeredBusinessLeadInsights,
} from "../business/lead-insights"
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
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

async function signIn(email: string, orgName: string) {
  const password = "VeryStrongPassword123!"
  const registration = await call<{ verificationToken: string }>(
    "POST",
    "/v1/auth/register",
    undefined,
    { email, password, fullName: `${orgName} Owner`, organizationName: orgName }
  )
  await call("POST", "/v1/auth/verify-email", undefined, {
    token: registration.body.verificationToken,
  })
  const login = await call<{ session: { accessToken: string } }>(
    "POST",
    "/v1/auth/login",
    undefined,
    { email, password }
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
      JSON.stringify({ advertisingEnabled: true, edition: "business" }),
    ]
  )
  return { token, actor }
}

interface View {
  leadId: string
  name: string
  priority: number
  category: string
  summary: string
  nextStep: string | null
  byAi: boolean
  stale: boolean
  adjusted: string | null
  touches: number
  openAmount: number
}
interface Report {
  total: number
  waiting: number
  aiAvailable: boolean
  aiInPlan: boolean
  run: { status: string; done: number; total: number }
  headline: string | null
  priorities: Array<{ priority: number; count: number; description: string }>
  leads: View[]
}

// Stands in for the model: reads the last line of a lead's history and answers from it.
class ScriptedAnalyst implements BizLeadAnalyst {
  seen: BizAnalystLead[][] = []
  business = ""
  async read(input: { business: string; today: string; leads: BizAnalystLead[] }) {
    this.business = input.business
    this.seen.push(input.leads)
    return [
      ...input.leads.map((lead) => {
        const last = lead.timeline[lead.timeline.length - 1] ?? ""
        const lost = lead.deals.some((deal) => deal.includes("خاسرة"))
        return {
          ref: lead.ref,
          priority: (lost ? 4 : last.includes("عرض سعر") ? 1 : 3) as 1 | 2 | 3 | 4,
          category: lost
            ? ("not_interested" as const)
            : last.includes("عرض سعر")
              ? ("needs_quote" as const)
              : ("no_answer" as const),
          summary: `قرأنا: ${last.split(" | ").pop()}`,
          nextStep: "الخطوة التالية",
        }
      }),
      // A lead the model made up is not written anywhere.
      {
        ref: 99,
        priority: 1 as const,
        category: "hot_ready" as const,
        summary: "x",
        nextStep: "y",
      },
    ]
  }
  async overview() {
    return {
      headline: "الصورة العامة",
      descriptions: [{ priority: 1 as const, description: "وصف العاجل" }],
    }
  }
}

describe("Madar Business lead insights", () => {
  it("sorts a company's leads by rule and by the model, and lets what is certain decide", async () => {
    const { token, actor } = await signIn("owner@insights.test", "Insights Co")
    const other = await signIn("owner@insights-other.test", "Other Insights Co")
    const service = registeredBusinessLeadInsights()!
    const analyst = new ScriptedAnalyst()
    service.analyst = analyst
    const org = actor.organizationId
    const add = async (fullName: string, phone: string) =>
      (await call<{ id: string }>("POST", "/v1/business/leads", token, { fullName, phone })).body.id
    const act = (lead: string, input: Record<string, unknown>) =>
      call("POST", `/v1/business/leads/${lead}/activities`, token, input)
    const day = 86_400_000
    const report = async (who = token) =>
      (await call<Report>("GET", "/v1/business/insights", who)).body
    const of = (data: Report, id: string) => data.leads.find((lead) => lead.leadId === id)!

    // Nobody spoke to these two: plain rules sort them, by how long they have waited.
    const fresh = await add("جديد اليوم", "0553330001")
    const old = await add("قديم بلا تواصل", "0553330002")
    await database.query(`update biz_leads set lead_at = $2 where id = $1`, [
      old,
      new Date(Date.now() - 20 * day),
    ])
    // These have something written on them: the model reads them.
    const quote = await add("ينتظر العرض", "0553330003")
    await act(quote, { kind: "call", subject: "طلب عرض سعر للباقة السنوية" })
    const silent = await add("لا يرد", "0553330004")
    await act(silent, { kind: "call", subject: "لم يرد على الاتصال" })
    // Its task's day passed: urgent whatever the model says.
    const late = await add("متابعة متأخرة", "0553330005")
    await act(late, { kind: "call", subject: "لم يرد" })
    await act(late, {
      kind: "task",
      subject: "اتصال ثانٍ",
      at: new Date(Date.now() - 3 * day).toISOString(),
    })
    // A meeting two days away: urgent too, whatever the model makes of the comments.
    const meeting = await add("اجتماع قريب", "0553330007")
    await act(meeting, { kind: "call", subject: "لم يرد ثم حدد موعدًا" })
    await act(meeting, {
      kind: "meeting",
      subject: "عرض توضيحي",
      at: new Date(Date.now() + 2 * day).toISOString(),
    })
    // A lost deal and nothing since.
    const lost = await add("خسرناه", "0553330006")
    const made = await call<{ deals: Array<{ id: string }> }>("POST", "/v1/business/deals", token, {
      leadId: lost,
      title: "عقد",
      amount: 5000,
    })
    await call("PATCH", `/v1/business/deals/${made.body.deals[0].id}`, token, {
      stage: "lost",
      lostReason: "السعر",
    })

    // Before any run: the rules' two are settled, the rest wait with a stand-in line.
    const before = await report()
    expect(before.total).toBe(7)
    expect(before.waiting).toBe(5)
    expect(of(before, fresh)).toMatchObject({ priority: 1, category: "untouched", byAi: false })
    expect(of(before, old)).toMatchObject({ priority: 3, category: "untouched", byAi: false })
    expect(of(before, quote)).toMatchObject({ byAi: false })
    expect(of(before, late)).toMatchObject({ priority: 1, byAi: false })
    expect(of(before, late).adjusted).toContain("متابعة متأخرة")

    // The run sends the model only what has something to read, with the company's own name.
    expect(
      (await call<{ started: boolean }>("POST", "/v1/business/insights/run", token)).body
    ).toEqual({ started: true })
    await service.settled(org)
    expect(analyst.business).toContain("Insights Co")
    expect(
      analyst.seen
        .flat()
        .map((lead) => lead.name)
        .sort()
    ).toEqual(["ينتظر العرض", "لا يرد", "متابعة متأخرة", "خسرناه", "اجتماع قريب"].sort())
    const sent = analyst.seen.flat()
    expect(sent.find((lead) => lead.name === "متابعة متأخرة")?.followUps[0]).toContain("متأخرة")
    expect(sent.find((lead) => lead.name === "خسرناه")?.deals[0]).toContain("خاسرة")

    const after = await report()
    expect(after.waiting).toBe(0)
    expect(after.run).toMatchObject({ status: "idle", done: 5, total: 5 })
    expect(after.headline).toBe("الصورة العامة")
    expect(after.priorities.find((entry) => entry.priority === 1)?.description).toBe("وصف العاجل")
    expect(of(after, quote)).toMatchObject({ priority: 1, category: "needs_quote", byAi: true })
    expect(of(after, silent)).toMatchObject({ priority: 3, category: "no_answer", byAi: true })
    expect(of(after, lost)).toMatchObject({ priority: 4, category: "not_interested", byAi: true })
    // The model said 3 (no answer); the late task makes it urgent, and the page says why.
    expect(of(after, late)).toMatchObject({ priority: 1, category: "no_answer", byAi: true })
    expect(of(after, late).adjusted).toContain("متابعة متأخرة")
    expect(of(after, meeting)).toMatchObject({ priority: 1, category: "no_answer", byAi: true })
    expect(of(after, meeting).adjusted).toBe("اجتماع قريب")
    // The most urgent come first.
    expect(after.leads[0].priority).toBe(1)
    expect(after.leads[after.leads.length - 1].priority).toBe(4)

    // Pressed again with nothing changed: nothing is read twice.
    const reads = analyst.seen.length
    await call("POST", "/v1/business/insights/run", token)
    await service.settled(org)
    expect(analyst.seen.length).toBe(reads)
    // A new line on one lead: that one alone is stale, and alone is read again.
    await act(silent, { kind: "call", subject: "ردّ وطلب عرض سعر" })
    const changed = await report()
    expect(changed.waiting).toBe(1)
    expect(of(changed, silent).stale).toBe(true)
    await call("POST", "/v1/business/insights/run", token)
    await service.settled(org)
    expect(analyst.seen[analyst.seen.length - 1].map((lead) => lead.name)).toEqual(["لا يرد"])
    expect(of(await report(), silent)).toMatchObject({ priority: 1, category: "needs_quote" })

    // A lead that became a customer is out of the chase.
    await database.query(`update biz_leads set status = 'converted' where id = $1`, [quote])
    expect(of(await report(), quote)).toMatchObject({ priority: 0, category: "won", byAi: false })

    // Another company sees none of it.
    const theirs = await report(other.token)
    expect(theirs.total).toBe(0)
    expect(theirs.headline).toBeNull()
  })

  it("keeps the model's part to the CRM's الاحترافية package", async () => {
    const { token, actor } = await signIn("owner@insights-plan.test", "Plan Co")
    const service = registeredBusinessLeadInsights()!
    service.analyst = new ScriptedAnalyst()
    // A Madar One account (one platform) on the CRM app's الأساسية: no insights at all.
    await database.query(`update organizations set settings = '{}'::jsonb where id = $1`, [
      actor.organizationId,
    ])
    await call("GET", "/v1/pricing", token)
    const packageOf = async (name: string) =>
      (
        await database.query<{ id: string }>(
          `select id from platform_packages where name = $1 and application = 'crm'`,
          [name]
        )
      ).rows[0].id
    const subscription = "7d0a8a52-3f0c-4a7a-9d43-0c7f1f2a9b01"
    await database.query(
      `insert into organization_subscriptions (id, organization_id, application, status,
         billing_interval, price_halalas, currency, source, started_at, current_period_end,
         package_id, package_name, extra_branches, seats)
       values ($1, $2, 'crm', 'active', 'yearly', 199000, 'SAR', 'admin', $3, $4, $5,
         'الأساسية', 0, 0)`,
      [
        subscription,
        actor.organizationId,
        new Date(),
        new Date(Date.now() + 20 * 86_400_000),
        await packageOf("الأساسية"),
      ]
    )
    const basic = await call<{ code?: string; details?: { feature: string } }>(
      "GET",
      "/v1/business/insights",
      token
    )
    expect(basic).toMatchObject({ status: 403, body: { details: { feature: "crmPro" } } })
    // On الاحترافية: the page opens with the model's run.
    await database.query(`update organization_subscriptions set package_id = $2 where id = $1`, [
      subscription,
      await packageOf("الاحترافية"),
    ])
    const page = await call<Report>("GET", "/v1/business/insights", token)
    expect(page.status).toBe(200)
    expect(page.body).toMatchObject({ aiAvailable: true, aiInPlan: true })
  })
})
