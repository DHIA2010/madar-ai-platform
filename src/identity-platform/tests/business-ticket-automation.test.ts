// @vitest-environment node
// Madar Business automations on support tickets: a rule hands a ticket to the right person by
// its kind, raises a late one, nudges a customer who went quiet and closes what stayed quiet.
// Real Postgres queries (pg-mem); the chat and the mail are stand-ins.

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
import { BusinessTicketsService } from "../business/tickets"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

let database: PostgresDatabase
let business: BusinessService
let automations: BusinessAutomationService
let tickets: BusinessTicketsService
let ahead = 0
let mail: Array<{ to: string; subject: string; text: string }>
const org = "20000000-0000-0000-0000-000000000001"
const user = "10000000-0000-0000-0000-000000000001"
const key = "mbk_0123456789abcdef01234567"
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const now = () => new Date(Date.now() + ahead)

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'reem@shop.test', 'h', 'ريم', now())`,
    [user]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'متجر النخبة', $2, 'active', $3::jsonb)`,
    [org, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
  )
  await database.query(`insert into biz_settings (organization_id, capture_key) values ($1, $2)`, [
    org,
    key,
  ])
  business = new BusinessService(database, null, null)
  ahead = 0
  mail = []
  const sendEmail = async (input: { to: string; subject: string; text: string }) => {
    mail.push(input)
  }
  tickets = new BusinessTicketsService(database, {
    reader: null,
    chat: null,
    sendEmail,
    appUrl: "https://app.example.sa",
    now,
  })
  // The team's own alert about a new ticket is not what is tried here.
  await tickets.saveSettings(org, {
    chatAuto: false,
    acknowledge: true,
    defaultOwner: null,
    alertTeam: false,
    alertEmails: null,
  })
  automations = new BusinessAutomationService(database, {
    now,
    leadStages: business.leadStages,
    pipeline: business.pipeline,
    onMadarCrm: (organizationId) => business.usesMadarCrm(organizationId),
    moveLead: (organizationId, leadId, patch) => business.patchLead(organizationId, leadId, patch),
    moveDeal: (organizationId, dealId, patch) => business.patchDeal(organizationId, dealId, patch),
    canSendWhatsApp: async () => true,
    sendOffer: async () => ({ title: "", body: "" }),
    sendEmail,
    tickets: () => tickets,
  })
})

afterEach(async () => {
  await database.end()
})

const rule = (input: Partial<AutomationInput> & Pick<AutomationInput, "trigger" | "steps">) =>
  automationInputSchema.parse({ name: "قاعدة", category: "support", ...input })
const on = async (input: Parameters<typeof rule>[0]) => {
  const made = await automations.create(org, rule(input))
  await automations.setEnabled(org, made.id, true)
  return made.id
}
let people = 0
const submit = async (fields: Record<string, string>) => {
  people += 1
  const saved = await tickets.submit(key, {
    name: `عميل ${people}`,
    email: `c${people}@example.com`,
    ...fields,
  })
  await tickets.idle()
  return saved!.id
}

describe("Madar Business automations on tickets", () => {
  it("says which steps belong to a ticket and which do not", () => {
    const created = { type: "ticket_created", source: "all", category: "all", priority: "all" }
    expect(
      automationGaps(created as never, [
        { type: "to_sales" },
        { type: "tk_reply", text: "" },
        { type: "alert", emails: "nobody" },
      ])
    ).toEqual(["not_on_ticket", "to_sales", "reply_text", "alert_emails"])
    expect(
      automationGaps({ type: "lead_created" }, [{ type: "tk_status", status: "closed" }])
    ).toEqual(["ticket_step"])
    expect(
      automationGaps(created as never, [
        { type: "assign", owner: "هند" },
        { type: "tk_priority", priority: "urgent" },
        { type: "alert", emails: "boss@shop.sa" },
      ])
    ).toEqual([])
  })

  it("hands a ticket to the right person by its kind, and leaves the others alone", async () => {
    const id = await on({
      name: "الفواتير إلى هند",
      trigger: { type: "ticket_created", source: "all", category: "billing", priority: "all" },
      steps: [
        { type: "assign", owner: "هند" },
        { type: "tk_priority", priority: "urgent" },
        { type: "note", text: "راجعي الدفع أولًا" },
        { type: "alert", emails: "finance@shop.sa، boss@shop.sa", text: "تذكرة دفع {رقم_التذكرة}" },
        { type: "tk_reply", text: "مرحبًا {الاسم}، استلمنا طلبكم {رقم_التذكرة}." },
      ],
      stopWhenMoved: false,
    })
    const billing = await submit({ category: "billing", message: "خصم المبلغ مرتين" })
    const other = await submit({ category: "technical", message: "الصفحة لا تفتح" })
    expect(await automations.runDue()).toMatchObject({ entered: 1, steps: 5, failed: 0 })
    const moved = await tickets.get(org, billing)
    expect(moved).toMatchObject({ owner: "هند", priority: "urgent", status: "new" })
    expect(moved.timeline.map((entry) => entry.kind)).toEqual([
      "customer",
      "assign",
      "priority",
      "note",
      "reply",
    ])
    expect(moved.timeline[1].author).toBe("أتمتة: الفواتير إلى هند")
    // A rule's own message is not a person's answer: the first answer's time keeps running.
    expect(moved.firstResponseAt).toBeNull()
    expect(await tickets.get(org, other)).toMatchObject({ owner: null, priority: "normal" })
    const alerts = mail.filter((sent) => sent.subject.startsWith("تنبيه"))
    expect(alerts.map((sent) => sent.to).sort()).toEqual(["boss@shop.sa", "finance@shop.sa"])
    expect(alerts[0].text).toContain("تذكرة دفع #1001")
    expect(alerts[0].text).toContain(`https://app.example.sa/business/tickets/${billing}/`)
    const told = mail.find((sent) => sent.to === "c1@example.com")
    expect(told?.text).toContain("مرحبًا عميل، استلمنا طلبكم #1001.")
    // Once, however often the pass runs.
    expect(await automations.runDue()).toMatchObject({ entered: 0, steps: 0 })
    const detail = await automations.get(org, id)
    expect(detail.runs).toMatchObject([{ ticketId: billing, status: "done" }])
    expect(detail.stats).toMatchObject({ entered: 1, finished: 1 })
  })

  it("raises a ticket nobody answered in time, and not one that was answered", async () => {
    await on({
      trigger: { type: "ticket_late" },
      steps: [
        { type: "tk_priority", priority: "urgent" },
        { type: "alert", emails: "boss@shop.sa" },
      ],
    })
    const late = await submit({ message: "لم يصل طلبي" })
    const answered = await submit({ message: "سؤال عن الفاتورة" })
    await tickets.reply(org, answered, "تم", user)
    expect(await automations.runDue()).toMatchObject({ entered: 0 })
    // A normal ticket's first answer is due in eight hours.
    ahead = 9 * HOUR
    expect(await automations.runDue()).toMatchObject({ entered: 1, steps: 2 })
    expect(await tickets.get(org, late)).toMatchObject({ priority: "urgent" })
    expect(await tickets.get(org, answered)).toMatchObject({ priority: "normal" })
    expect(mail.filter((sent) => sent.to === "boss@shop.sa")).toHaveLength(1)
  })

  it("nudges a customer who went quiet, then closes; and stops if they come back", async () => {
    await on({
      trigger: { type: "ticket_waiting", days: 2 },
      steps: [
        { type: "tk_reply", text: "ما زلنا بانتظار ردكم على الطلب {رقم_التذكرة}." },
        { type: "wait", amount: 3, unit: "days" },
        { type: "tk_status", status: "closed" },
      ],
    })
    const quiet = await submit({ message: "أحتاج مساعدة" })
    const back = await submit({ message: "أحتاج مساعدة أخرى" })
    await tickets.patch(org, quiet, { status: "waiting" }, user)
    await tickets.patch(org, back, { status: "waiting" }, user)
    expect(await automations.runDue()).toMatchObject({ entered: 0 })
    ahead = 2 * DAY + HOUR
    expect(await automations.runDue()).toMatchObject({ entered: 2, steps: 2 })
    expect(mail.filter((sent) => sent.text.includes("ما زلنا بانتظار ردكم"))).toHaveLength(2)
    // One of them is taken up again by the team.
    await tickets.patch(org, back, { status: "open" }, user)
    ahead = 5 * DAY + 2 * HOUR
    await automations.runDue()
    expect(await tickets.get(org, quiet)).toMatchObject({ status: "closed" })
    expect(await tickets.get(org, back)).toMatchObject({ status: "open" })
  })

  it("closes what stayed resolved, for a company on another CRM too", async () => {
    await database.query(
      `insert into biz_crm (organization_id, provider) values ($1, 'zoho')
       on conflict (organization_id) do update set provider = 'zoho'`,
      [org]
    )
    const id = await on({
      trigger: { type: "ticket_status", status: "resolved" },
      steps: [
        { type: "wait", amount: 3, unit: "days" },
        { type: "tk_status", status: "closed" },
      ],
    })
    const ticket = await submit({ message: "مشكلة" })
    await tickets.patch(org, ticket, { status: "resolved" }, user)
    expect(await automations.runDue()).toMatchObject({ entered: 1, steps: 0 })
    ahead = 3 * DAY + HOUR
    await automations.runDue()
    expect(await tickets.get(org, ticket)).toMatchObject({ status: "closed" })
    expect((await automations.get(org, id)).stats).toMatchObject({ entered: 1, converted: 1 })
    // A rule about sales still needs Madar's own CRM.
    const sales = await automations.create(
      org,
      rule({ trigger: { type: "lead_created" }, steps: [{ type: "note", text: "x" }] })
    )
    await expect(automations.setEnabled(org, sales.id, true)).rejects.toMatchObject({
      code: "BUSINESS_AUTOMATION_NEEDS_MADAR_CRM",
    })
  })
})
