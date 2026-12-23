// @vitest-environment node
// Madar Business automations (migration 237): a rule takes in the records that meet it from the
// moment it is switched on, and carries each one through its steps. Real Postgres queries
// (pg-mem); WhatsApp and mail are stand-ins that remember what they were asked to send.

import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  type AutomationInput,
  automationGaps,
  automationInputSchema,
  BusinessAutomationService,
} from "../business/automation"
import { BusinessService } from "../business/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

let database: PostgresDatabase
let business: BusinessService
let automations: BusinessAutomationService
let ahead = 0
let whatsapp: Array<{ offerId: string; phone: string; name: string; token: string }>
let mail: Array<{ to: string; subject: string; text: string; replyTo: string | null }>
const org = randomUUID()
const OFFER = randomUUID()
const DAY = 24 * 60 * 60_000

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())
  await runIdentityMigrations(database, process.cwd())
  business = new BusinessService(database, null, null)
  ahead = 0
  whatsapp = []
  mail = []
  automations = new BusinessAutomationService(database, {
    now: () => new Date(Date.now() + ahead),
    leadStages: business.leadStages,
    pipeline: business.pipeline,
    onMadarCrm: (organizationId) => business.usesMadarCrm(organizationId),
    moveLead: (organizationId, leadId, patch) => business.patchLead(organizationId, leadId, patch),
    moveDeal: (organizationId, dealId, patch) => business.patchDeal(organizationId, dealId, patch),
    canSendWhatsApp: async () => true,
    sendOffer: async (_organizationId, offerId, to, token) => {
      whatsapp.push({ offerId, ...to, token })
      return { title: "ترحيب", body: "أهلًا {الاسم}" }
    },
    sendEmail: async (input) => {
      mail.push(input)
    },
  })
})

afterEach(async () => {
  await database.end()
})

const rule = (input: Partial<AutomationInput> & Pick<AutomationInput, "trigger" | "steps">) =>
  automationInputSchema.parse({ name: "قاعدة", ...input })

const addLead = async (fullName: string, phone: string | null, email: string | null = null) =>
  (
    await business.createLead(org, {
      fullName,
      company: null,
      email,
      phone,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      notes: null,
      owner: "سالم",
    })
  ).id as string

const activities = async (leadId: string) =>
  (
    await database.query<{ kind: string; subject: string; origin: string }>(
      `select kind, subject, origin from biz_activities where lead_id = $1 order by created_at`,
      [leadId]
    )
  ).rows

describe("Madar Business automations", () => {
  it("says what a rule still lacks before it can be switched on", () => {
    expect(automationGaps({ type: "lead_created" }, [])).toEqual(["no_action"])
    expect(
      automationGaps({ type: "deal_won" }, [
        { type: "whatsapp", offerId: null },
        { type: "to_sales" },
        { type: "wait", amount: 1, unit: "days" },
      ])
    ).toEqual(["ends_with_wait", "whatsapp_offer", "to_sales"])
    expect(
      automationGaps({ type: "lead_created" }, [{ type: "whatsapp", offerId: OFFER }])
    ).toEqual([])
  })

  it("welcomes a new potential customer, waits, then leaves a task and moves the stage", async () => {
    const stages = await business.leadStages.stages(org)
    const before = await addLead("قديم العهد", "0551000001")
    const made = await automations.create(
      org,
      rule({
        name: "ترحيب ومتابعة",
        category: "welcome",
        trigger: { type: "lead_created" },
        steps: [
          { type: "whatsapp", offerId: OFFER },
          { type: "wait", amount: 2, unit: "days" },
          { type: "task", subject: "اتصل بـ {الاسم}", dueInDays: 1 },
          { type: "lead_stage", stageId: stages[1].id },
        ],
      })
    )
    // Off: nothing enters it.
    expect(await automations.runDue()).toEqual({ entered: 0, steps: 0, failed: 0 })
    await automations.setEnabled(org, made.id, true)
    const ahmad = await addLead("أحمد العلي", "0551000002")

    // The first pass: only the one who came after it was switched on, up to the wait.
    expect(await automations.runDue()).toEqual({ entered: 1, steps: 1, failed: 0 })
    expect(whatsapp).toMatchObject([{ offerId: OFFER, phone: "966551000002", name: "أحمد العلي" }])
    expect(await activities(before)).toEqual([])
    // Nothing more until the wait is over, and nobody enters twice.
    expect(await automations.runDue()).toEqual({ entered: 0, steps: 0, failed: 0 })
    ahead = 2 * DAY + 60_000
    expect(await automations.runDue()).toEqual({ entered: 0, steps: 2, failed: 0 })
    expect(await activities(ahmad)).toMatchObject([
      { kind: "whatsapp", origin: "campaign" },
      { kind: "task", subject: "اتصل بـ أحمد", origin: "manual" },
    ])
    expect(await business.lead(org, ahmad)).toMatchObject({
      status: "contacted",
      statusLabel: stages[1].name,
    })

    const seen = await automations.get(org, made.id)
    expect(seen.stats).toMatchObject({ entered: 1, active: 0, finished: 1, messages: 1, tasks: 1 })
    expect(seen.runs).toMatchObject([{ name: "أحمد العلي", status: "done" }])
    expect(seen.log.map((entry) => [entry.stepType, entry.status]).sort()).toEqual([
      ["lead_stage", "done"],
      ["task", "done"],
      ["whatsapp", "done"],
    ])
    const list = await automations.list(org)
    expect(list.summary).toMatchObject({ total: 1, enabled: 1, sent: 1, entered: 1 })
  })

  it("lets a record that moved on by itself leave the rule, and skips who opted out", async () => {
    const made = await automations.create(
      org,
      rule({
        trigger: { type: "lead_created" },
        steps: [
          { type: "wait", amount: 1, unit: "hours" },
          { type: "whatsapp", offerId: OFFER },
          { type: "note", text: "تمت المتابعة" },
        ],
      })
    )
    await automations.setEnabled(org, made.id, true)
    const sara = await addLead("سارة", "0551000003")
    const nora = await addLead("نورة", "0551000004")
    await automations.runDue()
    // Sara is handed to sales by a person while she waits; Nora stops the offers.
    await business.patchLead(org, sara, { status: "sql" })
    await database.query(`update biz_leads set marketing_opt_out_at = now() where id = $1`, [nora])
    ahead = 2 * 60 * 60_000
    await automations.runDue()
    expect(whatsapp).toEqual([])
    const seen = await automations.get(org, made.id)
    expect(
      seen.runs
        .map((run) => [run.name, run.status, run.stopReason])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    ).toEqual([
      ["سارة", "stopped", "moved"],
      ["نورة", "done", null],
    ])
    expect(seen.log.map((entry) => [entry.name, entry.stepType, entry.status])).toEqual(
      expect.arrayContaining([
        ["نورة", "whatsapp", "skipped"],
        ["نورة", "note", "done"],
      ])
    )
    // Sara went on: she counts as converted.
    expect(seen.stats.converted).toBe(1)
  })

  it("starts from a stage, hands to sales, and follows the deal it opened", async () => {
    const stages = await business.leadStages.stages(org)
    const pipeline = await business.pipeline.stages(org)
    const qualify = await automations.create(
      org,
      rule({
        name: "المؤهلون إلى المبيعات",
        category: "qualify",
        trigger: { type: "lead_stage", stageId: stages[2].id },
        steps: [{ type: "assign", owner: "هند" }, { type: "to_sales" }],
      })
    )
    const onDeal = await automations.create(
      org,
      rule({
        name: "صفقة جديدة",
        trigger: { type: "deal_created" },
        steps: [
          {
            type: "email",
            subject: "شكرًا {الاسم}",
            body: "سنتواصل معك",
            replyTo: "sales@co.test",
          },
          { type: "deal_stage", stageId: pipeline[1].id },
        ],
      })
    )
    await automations.setEnabled(org, qualify.id, true)
    await automations.setEnabled(org, onDeal.id, true)
    const khalid = await addLead("خالد", "0551000005", "khalid@example.test")
    await automations.runDue()
    expect((await automations.get(org, qualify.id)).stats.entered).toBe(0)

    await business.patchLead(org, khalid, { stageId: stages[2].id })
    // The first pass hands him to sales; the deal that opens enters the other rule on the next.
    await automations.runDue()
    expect(await business.lead(org, khalid)).toMatchObject({ status: "sql", owner: "هند" })
    await automations.runDue()
    expect(mail).toMatchObject([
      { to: "khalid@example.test", subject: "شكرًا خالد", replyTo: "sales@co.test" },
    ])
    const deals = await database.query<{ stage_label: string }>(
      `select stage_label from biz_deals where lead_id = $1`,
      [khalid]
    )
    expect(deals.rows).toEqual([{ stage_label: pipeline[1].name }])
  })

  it("reminds before each renewal once, and reads nothing for a company on another CRM", async () => {
    const made = await automations.create(
      org,
      rule({
        name: "تجديد",
        category: "renewal",
        trigger: { type: "subscription_ending", days: 7 },
        steps: [{ type: "email", subject: "تجديد اشتراكك", body: "مرحبًا {الاسم}" }],
      })
    )
    await automations.setEnabled(org, made.id, true)
    const add = (name: string, renewsIn: number) =>
      database.query(
        `insert into biz_subscriptions (id, organization_id, customer_name, customer_email,
           billing_interval, status, renews_at)
         values ($1, $2, $3, $4, 'month', 'active', $5)`,
        [randomUUID(), org, name, `${name}@example.test`, new Date(Date.now() + renewsIn * DAY)]
      )
    await add("soon", 3)
    await add("later", 20)
    expect(await automations.runDue()).toMatchObject({ entered: 1, steps: 1 })
    expect(await automations.runDue()).toMatchObject({ entered: 0, steps: 0 })
    expect(mail.map((sent) => sent.to)).toEqual(["soon@example.test"])
    // A month on, the same subscription is about to renew again: reminded again.
    ahead = 30 * DAY
    await automations.runDue()
    expect(mail.map((sent) => sent.to).filter((to) => to === "soon@example.test")).toHaveLength(2)

    // On another CRM the rules do not run, and cannot be switched on.
    await database.query(
      `insert into biz_crm (organization_id, provider) values ($1, 'zoho')
       on conflict (organization_id) do update set provider = 'zoho'`,
      [org]
    )
    const sentBefore = mail.length
    ahead = 60 * DAY
    expect(await automations.runDue()).toEqual({ entered: 0, steps: 0, failed: 0 })
    expect(mail).toHaveLength(sentBefore)
    await automations.setEnabled(org, made.id, false)
    await expect(automations.setEnabled(org, made.id, true)).rejects.toMatchObject({
      code: "BUSINESS_AUTOMATION_NEEDS_MADAR_CRM",
    })
  })

  it("refuses to switch on a rule with a hole, and stops what is inside a deleted one", async () => {
    const made = await automations.create(
      org,
      rule({
        trigger: { type: "lead_created" },
        steps: [{ type: "whatsapp", offerId: null }],
      })
    )
    await expect(automations.setEnabled(org, made.id, true)).rejects.toMatchObject({
      code: "BUSINESS_AUTOMATION_INCOMPLETE",
    })
    await automations.update(
      org,
      made.id,
      rule({
        trigger: { type: "lead_created" },
        steps: [
          { type: "wait", amount: 1, unit: "days" },
          { type: "note", text: "متابعة" },
        ],
      })
    )
    await automations.setEnabled(org, made.id, true)
    await addLead("ريم", "0551000006")
    await automations.runDue()
    await automations.remove(org, made.id)
    ahead = 2 * DAY
    expect(await automations.runDue()).toEqual({ entered: 0, steps: 0, failed: 0 })
    expect((await automations.list(org)).items).toEqual([])
  })
})
