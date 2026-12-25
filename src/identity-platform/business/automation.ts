import { randomBytes, randomUUID } from "node:crypto"

import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { toWhatsAppNumber } from "../whatsapp/phone"
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_SOURCES, TICKET_STATUSES } from "./tickets"

// Madar Business: automations (migration 237).
//
// A rule is "when this happens, do these steps in order". Nothing in the rest of Madar Business
// calls this file when a lead arrives or a deal moves: once a minute `runDue` reads, for every
// rule that is switched on, the records that met it since it was switched on, starts each one on
// the rule's first step, and carries every waiting record one stretch further (up to its next
// "wait"). So a rule sees a record however it got there -- the website form, a chat, an import
// from Meta, a person's click -- and a record goes through a rule once.
//
// Several server tasks may run the pass at once: a record enters a rule under a unique key, and
// a record's next step is claimed before it is done.

type Row = Record<string, unknown>

const invalid = (message: string, code = "BUSINESS_AUTOMATION_INVALID") =>
  new IdentityError(code, 400, "business", message)
const notFound = () =>
  new IdentityError("BUSINESS_AUTOMATION_NOT_FOUND", 404, "business", "Automation not found.")

// ---- What a rule is made of ----

export const AUTOMATION_CATEGORIES = [
  "welcome",
  "followup",
  "reminder",
  "qualify",
  "renewal",
  "support",
  "other",
] as const
export type AutomationCategory = (typeof AUTOMATION_CATEGORIES)[number]

const stageId = z.string().uuid()

export const automationTriggerSchema = z.discriminatedUnion("type", [
  // A new potential customer (the form, a chat, an ad's instant form, added by hand).
  z.object({ type: z.literal("lead_created") }),
  // A potential customer reached one of the company's own stages before sales.
  z.object({ type: z.literal("lead_stage"), stageId }),
  // A potential customer nobody touched for this many days.
  z.object({ type: z.literal("lead_idle"), days: z.number().int().min(1).max(365) }),
  // A potential customer was handed to sales (a deal opened in the pipeline).
  z.object({ type: z.literal("deal_created") }),
  // An open deal reached one of the pipeline's stages.
  z.object({ type: z.literal("deal_stage"), stageId }),
  z.object({ type: z.literal("deal_won") }),
  z.object({ type: z.literal("deal_lost") }),
  // A running subscription renews within this many days.
  z.object({ type: z.literal("subscription_ending"), days: z.number().int().min(1).max(90) }),
  // A support ticket came in; "all" leaves that side open (any door, any kind, any priority).
  z.object({
    type: z.literal("ticket_created"),
    source: z.enum(["all", ...TICKET_SOURCES]).default("all"),
    category: z.enum(["all", ...TICKET_CATEGORIES]).default("all"),
    priority: z.enum(["all", ...TICKET_PRIORITIES]).default("all"),
  }),
  // A ticket reached this status.
  z.object({ type: z.literal("ticket_status"), status: z.enum(TICKET_STATUSES) }),
  // Nobody answered a ticket within its first answer's time.
  z.object({ type: z.literal("ticket_late") }),
  // A ticket has waited for the customer this many days.
  z.object({ type: z.literal("ticket_waiting"), days: z.number().int().min(1).max(90) }),
])
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>

const stepId = z.string().trim().min(1).max(40).optional()
export const automationStepSchema = z.discriminatedUnion("type", [
  z.object({
    id: stepId,
    type: z.literal("wait"),
    amount: z.number().int().min(1).max(365),
    unit: z.enum(["minutes", "hours", "days"]),
  }),
  // One of the company's own approved WhatsApp offers (its templates at Meta).
  z.object({ id: stepId, type: z.literal("whatsapp"), offerId: z.string().uuid().nullable() }),
  z.object({
    id: stepId,
    type: z.literal("email"),
    subject: z.string().trim().max(150),
    body: z.string().trim().max(4000),
    replyTo: z.string().trim().email().max(254).nullable().optional(),
  }),
  z.object({
    id: stepId,
    type: z.literal("task"),
    subject: z.string().trim().max(200),
    dueInDays: z.number().int().min(0).max(90),
    body: z.string().trim().max(1000).nullable().optional(),
  }),
  z.object({ id: stepId, type: z.literal("note"), text: z.string().trim().max(1000) }),
  z.object({ id: stepId, type: z.literal("lead_stage"), stageId: stageId.nullable() }),
  z.object({ id: stepId, type: z.literal("deal_stage"), stageId: stageId.nullable() }),
  z.object({ id: stepId, type: z.literal("to_sales") }),
  z.object({ id: stepId, type: z.literal("assign"), owner: z.string().trim().max(120) }),
  // On a ticket: its status, its priority, a message to its customer, an email to the team.
  z.object({ id: stepId, type: z.literal("tk_status"), status: z.enum(TICKET_STATUSES) }),
  z.object({ id: stepId, type: z.literal("tk_priority"), priority: z.enum(TICKET_PRIORITIES) }),
  z.object({ id: stepId, type: z.literal("tk_reply"), text: z.string().trim().max(2000) }),
  z.object({
    id: stepId,
    type: z.literal("alert"),
    emails: z.string().trim().max(600),
    text: z.string().trim().max(1000).nullable().optional(),
  }),
])
export type AutomationStep = z.infer<typeof automationStepSchema>

export const automationInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(AUTOMATION_CATEGORIES).default("other"),
  trigger: automationTriggerSchema,
  steps: z.array(automationStepSchema).max(20),
  stopWhenMoved: z.boolean().default(true),
  stopOnReply: z.boolean().default(false),
})
export type AutomationInput = z.infer<typeof automationInputSchema>
export const automationEnabledSchema = z.object({ enabled: z.boolean() })

const NAME_TOKEN = "{الاسم}"
const NUMBER_TOKEN = "{رقم_التذكرة}"
const TICKET_TRIGGERS = ["ticket_created", "ticket_status", "ticket_late", "ticket_waiting"]
// What only a ticket can take, and what a ticket cannot.
const TICKET_STEPS = ["tk_status", "tk_priority", "tk_reply", "alert"]
const NOT_ON_TICKET = ["whatsapp", "task", "lead_stage", "to_sales", "deal_stage"]
const DAILY_TICKET_MESSAGES = 500
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const validEmails = (value: string) =>
  value
    .split(/[\s,;،]+/)
    .map((entry) => entry.trim())
    .filter((entry) => EMAIL.test(entry))
const PRESALES = ["new", "contacted", "mql"]
// Records that arrive in bulk are not "new" to the company: a rule about new records skips them.
const BULK_ORIGINS = ["import", "sample", "zoho", "hubspot"]
const LEAD_TRIGGERS = ["lead_created", "lead_stage", "lead_idle"]
const OPEN_DEAL_TRIGGERS = ["deal_created", "deal_stage"]
const INTERVAL_MONTHS: Record<string, number> = { month: 1, quarter: 3, half: 6, year: 12 }
// The most one company's rules send in a day, so a rule written wrong cannot flood people.
const DAILY_WHATSAPP = 1000
const DAILY_EMAIL = 200
const ENROL_BATCH = 300
const RUN_BATCH = 100
const STALE_CLAIM_MS = 10 * 60_000

const TICKET_STATUS_WORD: Record<string, string> = {
  new: "جديدة",
  open: "قيد المعالجة",
  waiting: "بانتظار العميل",
  resolved: "محلولة",
  closed: "مغلقة",
}
const TICKET_PRIORITY_WORD: Record<string, string> = {
  urgent: "عاجلة",
  high: "مرتفعة",
  normal: "عادية",
  low: "منخفضة",
}

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
const parse = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T
    } catch {
      return fallback
    }
  }
  return value as T
}
const marks = (count: number, from = 1) =>
  Array.from({ length: count }, (_, index) => `$${index + from}`).join(", ")
const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "عميلنا"
const linkToken = () =>
  randomBytes(12)
    .toString("base64")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 12)

function addMonths(date: Date, months: number) {
  const next = new Date(date.getTime())
  const day = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(day, last))
  return next
}

// What a rule still lacks before it can be switched on (the screens say the same in Arabic).
export function automationGaps(trigger: AutomationTrigger, steps: AutomationStep[]): string[] {
  const gaps: string[] = []
  if (!steps.some((step) => step.type !== "wait")) gaps.push("no_action")
  if (steps.length > 0 && steps[steps.length - 1].type === "wait") gaps.push("ends_with_wait")
  const onLead = LEAD_TRIGGERS.includes(trigger.type)
  const onOpenDeal = OPEN_DEAL_TRIGGERS.includes(trigger.type)
  const onTicket = TICKET_TRIGGERS.includes(trigger.type)
  for (const step of steps) {
    if (TICKET_STEPS.includes(step.type) && !onTicket) gaps.push("ticket_step")
    if (NOT_ON_TICKET.includes(step.type) && onTicket) gaps.push("not_on_ticket")
    if (step.type === "tk_reply" && !step.text) gaps.push("reply_text")
    if (step.type === "alert" && validEmails(step.emails).length === 0) gaps.push("alert_emails")
    if (step.type === "whatsapp" && !step.offerId) gaps.push("whatsapp_offer")
    if (step.type === "email" && (!step.subject || !step.body)) gaps.push("email_text")
    if (step.type === "task" && !step.subject) gaps.push("task_subject")
    if (step.type === "note" && !step.text) gaps.push("note_text")
    if (step.type === "assign" && !step.owner) gaps.push("assign_owner")
    if (step.type === "lead_stage" && (!step.stageId || !onLead)) gaps.push("lead_stage")
    if (step.type === "to_sales" && !onLead) gaps.push("to_sales")
    if (step.type === "deal_stage" && (!step.stageId || !onOpenDeal)) gaps.push("deal_stage")
  }
  return [...new Set(gaps)]
}

// What a rule does to a support ticket (business/tickets.ts).
export interface TicketActions {
  forRule(
    organizationId: string,
    id: string
  ): Promise<{
    id: string
    number: number
    status: string
    owner: string | null
    leadId: string | null
    name: string | null
    phone: string | null
    email: string | null
  } | null>
  changeByRule(
    organizationId: string,
    id: string,
    input: {
      owner?: string
      status?: (typeof TICKET_STATUSES)[number]
      priority?: (typeof TICKET_PRIORITIES)[number]
    },
    by: string
  ): Promise<void>
  noteByRule(organizationId: string, id: string, body: string, by: string): Promise<void>
  sayByRule(
    organizationId: string,
    id: string,
    body: string,
    by: string
  ): Promise<"chat" | "email" | null>
  alertByRule(
    organizationId: string,
    id: string,
    emails: string,
    note: string | null,
    by: string
  ): Promise<number>
}

interface StageReader {
  stages(organizationId: string): Promise<Array<{ id: string; name: string; kind: string }>>
  settle(organizationId: string): Promise<void>
}

export interface AutomationDeps {
  now?: () => Date
  leadStages: StageReader
  pipeline: StageReader
  // Whether the company keeps its customers in Madar's own CRM (the rules run only there).
  onMadarCrm(organizationId: string): Promise<boolean>
  moveLead(
    organizationId: string,
    leadId: string,
    patch: { stageId?: string; status?: "sql" }
  ): Promise<unknown>
  moveDeal(organizationId: string, dealId: string, patch: { stageId: string }): Promise<unknown>
  // Whether the company's own WhatsApp number can send.
  canSendWhatsApp(organizationId: string): Promise<boolean>
  // One approved offer to one person. `token` is the key its button's link carries.
  sendOffer(
    organizationId: string,
    offerId: string,
    to: { phone: string; name: string },
    token: string
  ): Promise<{ title: string; body: string }>
  // A plain email in the company's name; null where the server has no mail set up.
  sendEmail:
    | ((input: {
        to: string
        subject: string
        text: string
        fromName: string
        replyTo: string | null
      }) => Promise<void>)
    | null
  // The support tickets; a getter because that service is made after this one on the server.
  tickets?: () => TicketActions | null
}

interface Subject {
  ticketId: string | null
  ticketNumber: number | null
  alive: boolean
  // It went on by itself: out of the stages before sales, or out of the open pipeline.
  moved: boolean
  leadId: string | null
  dealId: string | null
  customerId: string | null
  name: string | null
  phone: string | null
  email: string | null
  owner: string | null
  optedOut: boolean
  leadStatus: string | null
  dealStage: string | null
}

type Outcome = { status: "done" | "skipped" | "failed"; detail: string; extra?: Row }

export class BusinessAutomationService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: AutomationDeps
  ) {}

  private now() {
    return this.deps.now ? this.deps.now() : new Date()
  }

  // ---- The rules ----

  private view(row: Row) {
    return {
      id: String(row.id),
      name: String(row.name),
      category: String(row.category) as AutomationCategory,
      trigger: parse<AutomationTrigger>(row.trigger, { type: "lead_created" }),
      steps: parse<AutomationStep[]>(row.steps, []),
      stopWhenMoved: row.stop_when_moved !== false,
      stopOnReply: row.stop_on_reply === true,
      enabled: row.enabled === true,
      activatedAt: iso(row.activated_at),
      createdAt: iso(row.created_at) as string,
      updatedAt: iso(row.updated_at) as string,
    }
  }

  private async row(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_automations
       where organization_id = $1 and id = $2 and deleted_at is null`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  private async counts(organizationId: string) {
    const blank = () => ({
      entered: 0,
      active: 0,
      finished: 0,
      stopped: 0,
      messages: 0,
      tasks: 0,
      failed: 0,
      converted: 0,
    })
    const stats = new Map<string, ReturnType<typeof blank>>()
    const of = (id: unknown) => {
      const key = String(id)
      if (!stats.has(key)) stats.set(key, blank())
      return stats.get(key) as ReturnType<typeof blank>
    }
    const runs = await this.db.query<Row>(
      `select automation_id, status, count(*) as count from biz_automation_runs
       where organization_id = $1 group by automation_id, status`,
      [organizationId]
    )
    for (const row of runs.rows) {
      const entry = of(row.automation_id)
      const count = Number(row.count)
      entry.entered += count
      if (row.status === "active") entry.active += count
      else if (row.status === "done") entry.finished += count
      else entry.stopped += count
    }
    const log = await this.db.query<Row>(
      `select automation_id, step_type, status, count(*) as count from biz_automation_log
       where organization_id = $1 group by automation_id, step_type, status`,
      [organizationId]
    )
    for (const row of log.rows) {
      const entry = of(row.automation_id)
      const count = Number(row.count)
      if (row.status === "failed") entry.failed += count
      if (row.status !== "done") continue
      if (row.step_type === "whatsapp" || row.step_type === "email") entry.messages += count
      if (row.step_type === "task") entry.tasks += count
    }
    // Who went on after entering: a potential customer handed to sales or made a customer, a
    // deal that was won.
    const leads = await this.db.query<Row>(
      `select r.automation_id, count(*) as count
       from biz_automation_runs r join biz_leads l on l.id = r.lead_id
       where r.organization_id = $1 and r.subject_kind = 'lead'
         and l.status in ('sql', 'converted')
       group by r.automation_id`,
      [organizationId]
    )
    for (const row of leads.rows) of(row.automation_id).converted += Number(row.count)
    const deals = await this.db.query<Row>(
      `select r.automation_id, count(*) as count
       from biz_automation_runs r join biz_deals d on d.id = r.deal_id
       where r.organization_id = $1 and r.subject_kind = 'deal' and d.stage = 'won'
       group by r.automation_id`,
      [organizationId]
    )
    for (const row of deals.rows) of(row.automation_id).converted += Number(row.count)
    // A ticket that ended resolved or closed.
    const tickets = await this.db.query<Row>(
      `select r.automation_id, count(*) as count
       from biz_automation_runs r join biz_tickets t on t.id = r.subject_id
       where r.organization_id = $1 and r.subject_kind = 'ticket'
         and t.status in ('resolved', 'closed')
       group by r.automation_id`,
      [organizationId]
    )
    for (const row of tickets.rows) of(row.automation_id).converted += Number(row.count)
    return { of, blank }
  }

  private async sentBetween(organizationId: string, from: Date, to: Date) {
    const found = await this.db.query<Row>(
      `select count(*) as count from biz_automation_log
       where organization_id = $1 and status = 'done' and step_type in ('whatsapp', 'email')
         and created_at >= $2 and created_at < $3`,
      [organizationId, from, to]
    )
    return Number(found.rows[0]?.count ?? 0)
  }

  async list(organizationId: string) {
    const rows = await this.db.query<Row>(
      `select * from biz_automations where organization_id = $1 and deleted_at is null
       order by created_at desc`,
      [organizationId]
    )
    const counts = await this.counts(organizationId)
    const items = rows.rows.map((row) => ({ ...this.view(row), stats: counts.of(row.id) }))
    const now = this.now()
    const day = 24 * 60 * 60_000
    const [sent, sentBefore] = await Promise.all([
      this.sentBetween(organizationId, new Date(now.getTime() - 30 * day), now),
      this.sentBetween(
        organizationId,
        new Date(now.getTime() - 60 * day),
        new Date(now.getTime() - 30 * day)
      ),
    ])
    // The share counts only rules a record can "go on" from (not renewals, not closed deals).
    const counted = items.filter(
      (item) =>
        !["deal_won", "deal_lost", "subscription_ending", ...TICKET_TRIGGERS].includes(
          item.trigger.type
        )
    )
    const entered = counted.reduce((sum, item) => sum + item.stats.entered, 0)
    const converted = counted.reduce((sum, item) => sum + item.stats.converted, 0)
    return {
      madarCrm: await this.deps.onMadarCrm(organizationId),
      summary: {
        total: items.length,
        enabled: items.filter((item) => item.enabled).length,
        sent,
        sentBefore,
        entered,
        converted,
        conversionRate: entered > 0 ? converted / entered : null,
      },
      items,
    }
  }

  async get(organizationId: string, id: string) {
    const row = await this.row(organizationId, id)
    const counts = await this.counts(organizationId)
    const runs = await this.db.query<Row>(
      `select * from biz_automation_runs where organization_id = $1 and automation_id = $2
       order by started_at desc limit 40`,
      [organizationId, id]
    )
    const log = await this.db.query<Row>(
      `select g.id, g.step_type, g.status, g.detail, g.clicks, g.created_at, r.subject_name,
              r.lead_id, r.subject_kind, r.subject_id
       from biz_automation_log g join biz_automation_runs r on r.id = g.run_id
       where g.organization_id = $1 and g.automation_id = $2
       order by g.created_at desc limit 40`,
      [organizationId, id]
    )
    return {
      ...this.view(row),
      stats: counts.of(id),
      runs: runs.rows.map((run) => ({
        id: String(run.id),
        name: text(run.subject_name),
        leadId: text(run.lead_id),
        ticketId: run.subject_kind === "ticket" ? String(run.subject_id) : null,
        status: String(run.status),
        stopReason: text(run.stop_reason),
        stepIndex: Number(run.step_index),
        nextAt: run.status === "active" ? iso(run.next_at) : null,
        startedAt: iso(run.started_at) as string,
        finishedAt: iso(run.finished_at),
      })),
      log: log.rows.map((entry) => ({
        id: String(entry.id),
        stepType: String(entry.step_type),
        status: String(entry.status),
        detail: text(entry.detail),
        clicks: Number(entry.clicks ?? 0),
        name: text(entry.subject_name),
        leadId: text(entry.lead_id),
        ticketId: entry.subject_kind === "ticket" ? String(entry.subject_id) : null,
        at: iso(entry.created_at) as string,
      })),
    }
  }

  private withIds(steps: AutomationStep[]): AutomationStep[] {
    return steps.map((step) => ({ ...step, id: step.id ?? randomUUID().slice(0, 8) }))
  }

  async create(organizationId: string, input: AutomationInput) {
    const id = randomUUID()
    await this.db.query(
      `insert into biz_automations (id, organization_id, name, category, trigger, steps,
         stop_when_moved, stop_on_reply)
       values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
      [
        id,
        organizationId,
        input.name,
        input.category,
        JSON.stringify(input.trigger),
        JSON.stringify(this.withIds(input.steps)),
        input.stopWhenMoved,
        input.stopOnReply,
      ]
    )
    return this.get(organizationId, id)
  }

  async update(organizationId: string, id: string, input: AutomationInput) {
    const before = this.view(await this.row(organizationId, id))
    // A rule that is on stays whole: an edit that leaves a hole is refused.
    if (before.enabled) this.requireWhole(input.trigger, input.steps)
    // A different start is a different rule: it reads from now on.
    const restarted = JSON.stringify(before.trigger) !== JSON.stringify(input.trigger)
    await this.db.query(
      `update biz_automations set name = $3, category = $4, trigger = $5::jsonb,
         steps = $6::jsonb, stop_when_moved = $7, stop_on_reply = $8, updated_at = now(),
         activated_at = case when $9::boolean and enabled then $10 else activated_at end,
         read_through = case when $9::boolean then null else read_through end
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        input.name,
        input.category,
        JSON.stringify(input.trigger),
        JSON.stringify(this.withIds(input.steps)),
        input.stopWhenMoved,
        input.stopOnReply,
        restarted,
        this.now(),
      ]
    )
    return this.get(organizationId, id)
  }

  private requireWhole(trigger: AutomationTrigger, steps: AutomationStep[]) {
    const gaps = automationGaps(trigger, steps)
    if (gaps.length > 0) {
      throw invalid(
        `The automation is not complete: ${gaps.join(", ")}.`,
        "BUSINESS_AUTOMATION_INCOMPLETE"
      )
    }
  }

  // On: it reads from this moment. Off: the records inside wait where they are.
  async setEnabled(organizationId: string, id: string, enabled: boolean) {
    const rule = this.view(await this.row(organizationId, id))
    if (enabled) {
      this.requireWhole(rule.trigger, rule.steps)
      // The tickets are Madar's own whatever CRM the company keeps its customers in.
      if (
        !TICKET_TRIGGERS.includes(rule.trigger.type) &&
        !(await this.deps.onMadarCrm(organizationId))
      ) {
        throw invalid("Automations run on Madar's own CRM.", "BUSINESS_AUTOMATION_NEEDS_MADAR_CRM")
      }
    }
    await this.db.query(
      `update biz_automations set enabled = $3, updated_at = now(),
         activated_at = case when $3 then $4 else activated_at end,
         read_through = case when $3 then null else read_through end
       where organization_id = $1 and id = $2`,
      [organizationId, id, enabled, this.now()]
    )
    return this.get(organizationId, id)
  }

  async remove(organizationId: string, id: string) {
    await this.row(organizationId, id)
    await this.db.query(
      `update biz_automations set deleted_at = now(), enabled = false
       where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    await this.db.query(
      `update biz_automation_runs set status = 'stopped', stop_reason = 'off', finished_at = now()
       where organization_id = $1 and automation_id = $2 and status = 'active'`,
      [organizationId, id]
    )
    return { deleted: true }
  }

  // What the editor offers: the company's own stages, its approved offers, its people.
  async options(organizationId: string) {
    const [leadStages, pipelineStages, offers, leadOwners, dealOwners, whatsapp, madarCrm] =
      await Promise.all([
        this.deps.leadStages.stages(organizationId),
        this.deps.pipeline.stages(organizationId),
        this.db.query<Row>(
          `select id, title, body, status, button_text from whatsapp_offers
           where organization_id = $1 and deleted_at is null order by created_at desc`,
          [organizationId]
        ),
        this.db.query<Row>(
          `select distinct owner_name from biz_leads
           where organization_id = $1 and owner_name is not null`,
          [organizationId]
        ),
        this.db.query<Row>(
          `select distinct owner_name from biz_deals
           where organization_id = $1 and owner_name is not null`,
          [organizationId]
        ),
        this.deps.canSendWhatsApp(organizationId).catch(() => false),
        this.deps.onMadarCrm(organizationId),
      ])
    // The people the tickets already name are offered too.
    const ticketOwners = await this.db.query<Row>(
      `select distinct owner_name from biz_tickets
       where organization_id = $1 and owner_name is not null
       union
       select default_owner as owner_name from biz_ticket_settings
       where organization_id = $1 and default_owner is not null`,
      [organizationId]
    )
    const owners = [
      ...new Set(
        [...leadOwners.rows, ...dealOwners.rows, ...ticketOwners.rows]
          .map((row) => String(row.owner_name).trim())
          .filter(Boolean)
      ),
    ].sort((a, b) => a.localeCompare(b, "ar"))
    return {
      madarCrm,
      whatsappConnected: whatsapp,
      emailAvailable: this.deps.sendEmail !== null,
      leadStages: leadStages.map((stage) => ({ id: stage.id, name: stage.name })),
      pipelineStages: pipelineStages.map((stage) => ({ id: stage.id, name: stage.name })),
      offers: offers.rows.map((offer) => ({
        id: String(offer.id),
        title: String(offer.title),
        body: String(offer.body ?? ""),
        status: String(offer.status),
        hasButton: Boolean(offer.button_text),
      })),
      owners,
    }
  }

  // A tap on the button of an offer a rule sent: counted, then on to the company's own link.
  async click(token: string): Promise<string | null> {
    const found = await this.db.query<Row>(
      `select g.id, o.button_url from biz_automation_log g
         join whatsapp_offers o on o.id = g.offer_id
       where g.token = $1`,
      [token]
    )
    const row = found.rows[0]
    if (!row?.button_url) return null
    await this.db.query(`update biz_automation_log set clicks = clicks + 1 where id = $1`, [row.id])
    return String(row.button_url)
  }

  // ---- The pass ----

  async runDue(): Promise<{ entered: number; steps: number; failed: number }> {
    const result = { entered: 0, steps: 0, failed: 0 }
    const rules = await this.db.query<Row>(
      `select * from biz_automations where enabled = true and deleted_at is null`
    )
    if (rules.rows.length === 0) return result
    const madar = new Map<string, boolean>()
    const live: Row[] = []
    for (const rule of rules.rows) {
      const organizationId = String(rule.organization_id)
      if (!madar.has(organizationId)) {
        madar.set(organizationId, await this.deps.onMadarCrm(organizationId).catch(() => false))
      }
      const onTicket = TICKET_TRIGGERS.includes(
        parse<AutomationTrigger>(rule.trigger, { type: "lead_created" }).type
      )
      if (onTicket || madar.get(organizationId)) live.push(rule)
    }
    for (const rule of live) {
      try {
        result.entered += await this.enrol(rule)
      } catch (error) {
        console.error("business.automation_enrol_failed", { id: rule.id, error })
      }
    }
    if (live.length === 0) return result
    const now = this.now()
    const ids = live.map((rule) => String(rule.id))
    const claimed = await this.db.query<Row>(
      `update biz_automation_runs set claimed_at = $1
       where id in (
         select id from biz_automation_runs
         where status = 'active' and next_at <= $1
           and (claimed_at is null or claimed_at < $2)
           and automation_id in (${marks(ids.length, 4)})
         order by next_at limit $3)
       returning *`,
      [now, new Date(now.getTime() - STALE_CLAIM_MS), RUN_BATCH, ...ids]
    )
    const byId = new Map(live.map((rule) => [String(rule.id), rule]))
    for (const run of claimed.rows) {
      const rule = byId.get(String(run.automation_id))
      if (!rule) continue
      try {
        const done = await this.advance(rule, run)
        result.steps += done.steps
        result.failed += done.failed
      } catch (error) {
        console.error("business.automation_run_failed", { id: run.id, error })
        // Left for the next pass, a little later, instead of spinning on it.
        await this.db
          .query(`update biz_automation_runs set claimed_at = null, next_at = $2 where id = $1`, [
            run.id,
            new Date(this.now().getTime() + 5 * 60_000),
          ])
          .catch(() => undefined)
      }
    }
    return result
  }

  // The records that met the rule since it last read: each starts on its first step.
  private async enrol(rule: Row): Promise<number> {
    const organizationId = String(rule.organization_id)
    const trigger = parse<AutomationTrigger>(rule.trigger, { type: "lead_created" })
    const activatedAt = new Date((rule.activated_at ?? rule.created_at) as string)
    const from = new Date((rule.read_through ?? activatedAt) as string)
    const now = this.now()
    type Candidate = {
      kind: "lead" | "deal" | "subscription" | "ticket"
      id: string
      key: string
      leadId: string | null
      dealId: string | null
      name: string | null
      at: Date | null
    }
    let found: Candidate[] = []
    // Read (so the reading moves past them) but not taken in.
    let skipped = new Set<string>()
    const lead = (row: Row, at: unknown): Candidate => ({
      kind: "lead",
      id: String(row.id),
      key: "",
      leadId: String(row.id),
      dealId: null,
      name: text(row.full_name) ?? text(row.company),
      at: at ? new Date(at as string) : null,
    })
    const deal = (row: Row, at: unknown): Candidate => ({
      kind: "deal",
      id: String(row.id),
      key: "",
      leadId: text(row.lead_id),
      dealId: String(row.id),
      name: text(row.company) ?? text(row.title),
      at: at ? new Date(at as string) : null,
    })

    const ticket = (row: Row, at: unknown): Candidate => ({
      kind: "ticket",
      id: String(row.id),
      key: "",
      leadId: text(row.lead_id),
      dealId: null,
      name: text(row.contact_name) ?? `#${row.number}`,
      at: at ? new Date(at as string) : null,
    })
    const TICKET_FIELDS = "id, number, lead_id, contact_name, source, category, priority"

    if (trigger.type === "ticket_created") {
      const rows = await this.db.query<Row>(
        `select ${TICKET_FIELDS}, created_at from biz_tickets
         where organization_id = $1 and created_at >= $2
         order by created_at, id limit $3`,
        [organizationId, from, ENROL_BATCH]
      )
      // Every row moves the reading on; only the ones the rule asked for enter it.
      found = rows.rows.map((row) => ticket(row, row.created_at))
      const wanted = new Set(
        rows.rows
          .filter(
            (row) =>
              (trigger.source === "all" || row.source === trigger.source) &&
              (trigger.category === "all" || row.category === trigger.category) &&
              (trigger.priority === "all" || row.priority === trigger.priority)
          )
          .map((row) => String(row.id))
      )
      skipped = new Set(found.filter((entry) => !wanted.has(entry.id)).map((entry) => entry.id))
    } else if (trigger.type === "ticket_status") {
      const rows = await this.db.query<Row>(
        `select ${TICKET_FIELDS}, updated_at from biz_tickets
         where organization_id = $1 and updated_at >= $2 and status = $3
         order by updated_at, id limit $4`,
        [organizationId, from, trigger.status, ENROL_BATCH]
      )
      found = rows.rows.map((row) => ticket(row, row.updated_at))
    } else if (trigger.type === "ticket_late") {
      // Only a first answer's time that ran out after the rule was switched on.
      const rows = await this.db.query<Row>(
        `select ${TICKET_FIELDS} from biz_tickets
         where organization_id = $1 and status in ('new', 'open')
           and first_response_at is null and due_at is not null
           and due_at <= $2 and due_at >= $3
         order by due_at desc limit 500`,
        [organizationId, now, activatedAt]
      )
      found = rows.rows.map((row) => ticket(row, null))
    } else if (trigger.type === "ticket_waiting") {
      const span = trigger.days * 24 * 60 * 60_000
      const rows = await this.db.query<Row>(
        `select ${TICKET_FIELDS} from biz_tickets
         where organization_id = $1 and status = 'waiting'
           and updated_at <= $2 and updated_at >= $3
         order by updated_at desc limit 500`,
        [organizationId, new Date(now.getTime() - span), new Date(activatedAt.getTime() - span)]
      )
      found = rows.rows.map((row) => ticket(row, null))
    } else if (trigger.type === "lead_created") {
      const rows = await this.db.query<Row>(
        `select id, full_name, company, created_at from biz_leads
         where organization_id = $1 and created_at >= $2
           and origin not in (${marks(BULK_ORIGINS.length, 4)})
         order by created_at, id limit $3`,
        [organizationId, from, ENROL_BATCH, ...BULK_ORIGINS]
      )
      found = rows.rows.map((row) => lead(row, row.created_at))
    } else if (trigger.type === "lead_stage") {
      const stage = (await this.deps.leadStages.stages(organizationId)).find(
        (entry) => entry.id === trigger.stageId
      )
      if (!stage) return 0
      await this.deps.leadStages.settle(organizationId)
      const rows = await this.db.query<Row>(
        `select id, full_name, company, updated_at from biz_leads
         where organization_id = $1 and updated_at >= $2
           and status in ('new', 'contacted', 'mql') and status_label = $3
         order by updated_at, id limit $4`,
        [organizationId, from, stage.name, ENROL_BATCH]
      )
      found = rows.rows.map((row) => lead(row, row.updated_at))
    } else if (trigger.type === "lead_idle") {
      const span = trigger.days * 24 * 60 * 60_000
      const quietSince = new Date(now.getTime() - span)
      // Only a quiet that ran out after the rule was switched on (not every old record).
      const notBefore = new Date(activatedAt.getTime() - span)
      const rows = await this.db.query<Row>(
        `select id, full_name, company from biz_leads
         where organization_id = $1 and status in ('new', 'contacted', 'mql')
           and updated_at <= $2 and updated_at >= $3
         order by updated_at desc limit 500`,
        [organizationId, quietSince, notBefore]
      )
      const leadIds = rows.rows.map((row) => String(row.id))
      const touched = new Set<string>()
      if (leadIds.length > 0) {
        const recent = await this.db.query<Row>(
          `select distinct lead_id from biz_activities
           where organization_id = $1 and created_at > $2
             and lead_id in (${marks(leadIds.length, 3)})`,
          [organizationId, quietSince, ...leadIds]
        )
        for (const row of recent.rows) touched.add(String(row.lead_id))
      }
      found = rows.rows.filter((row) => !touched.has(String(row.id))).map((row) => lead(row, null))
    } else if (trigger.type === "deal_created") {
      const rows = await this.db.query<Row>(
        `select id, lead_id, title, company, created_at from biz_deals
         where organization_id = $1 and created_at >= $2 and stage = 'open'
           and origin not in (${marks(BULK_ORIGINS.length, 4)})
         order by created_at, id limit $3`,
        [organizationId, from, ENROL_BATCH, ...BULK_ORIGINS]
      )
      found = rows.rows.map((row) => deal(row, row.created_at))
    } else if (trigger.type === "deal_stage") {
      const stage = (await this.deps.pipeline.stages(organizationId)).find(
        (entry) => entry.id === trigger.stageId
      )
      if (!stage) return 0
      await this.deps.pipeline.settle(organizationId)
      const rows = await this.db.query<Row>(
        `select id, lead_id, title, company, updated_at from biz_deals
         where organization_id = $1 and updated_at >= $2 and stage = 'open'
           and stage_label = $3
         order by updated_at, id limit $4`,
        [organizationId, from, stage.name, ENROL_BATCH]
      )
      found = rows.rows.map((row) => deal(row, row.updated_at))
    } else if (trigger.type === "deal_won" || trigger.type === "deal_lost") {
      const rows = await this.db.query<Row>(
        `select id, lead_id, title, company, updated_at from biz_deals
         where organization_id = $1 and updated_at >= $2 and stage = $3
           and origin not in (${marks(BULK_ORIGINS.length, 5)})
         order by updated_at, id limit $4`,
        [
          organizationId,
          from,
          trigger.type === "deal_won" ? "won" : "lost",
          ENROL_BATCH,
          ...BULK_ORIGINS,
        ]
      )
      found = rows.rows.map((row) => deal(row, row.updated_at))
    } else {
      const rows = await this.db.query<Row>(
        `select id, lead_id, customer_name, billing_interval, renews_at from biz_subscriptions
         where organization_id = $1 and status in ('trial', 'active') and renews_at is not null
         limit 2000`,
        [organizationId]
      )
      const within = trigger.days * 24 * 60 * 60_000
      for (const row of rows.rows) {
        const months = INTERVAL_MONTHS[String(row.billing_interval)] ?? 1
        let renews = new Date(row.renews_at as string)
        for (let turn = 0; turn < 600 && renews.getTime() < now.getTime(); turn += 1) {
          renews = addMonths(renews, months)
        }
        const left = renews.getTime() - now.getTime()
        if (left < 0 || left > within) continue
        found.push({
          kind: "subscription",
          id: String(row.id),
          key: renews.toISOString().slice(0, 10),
          leadId: text(row.lead_id),
          dealId: null,
          name: text(row.customer_name),
          at: null,
        })
      }
    }

    let entered = 0
    if (found.length > 0) {
      const ids = [...new Set(found.map((entry) => entry.id))]
      const inside = await this.db.query<Row>(
        `select subject_id, entry_key from biz_automation_runs
         where automation_id = $1 and subject_id in (${marks(ids.length, 2)})`,
        [rule.id, ...ids]
      )
      const known = new Set(inside.rows.map((row) => `${row.subject_id}|${row.entry_key}`))
      for (const entry of found) {
        if (skipped.has(entry.id)) continue
        if (known.has(`${entry.id}|${entry.key}`)) continue
        known.add(`${entry.id}|${entry.key}`)
        try {
          await this.db.query(
            `insert into biz_automation_runs (id, organization_id, automation_id, subject_kind,
               subject_id, entry_key, lead_id, deal_id, subject_name, next_at, started_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
            [
              randomUUID(),
              organizationId,
              rule.id,
              entry.kind,
              entry.id,
              entry.key,
              entry.leadId,
              entry.dealId,
              entry.name?.slice(0, 200) ?? null,
              now,
            ]
          )
          entered += 1
        } catch {
          // Another task took it in first (the unique key): nothing to do.
        }
      }
    }
    // How far it read: the time of the last record seen. A full batch that all carries one
    // time steps past it, so the next pass does not read the same batch for ever.
    const times = found.map((entry) => entry.at?.getTime() ?? 0).filter((time) => time > 0)
    if (times.length > 0) {
      let through = Math.max(...times)
      if (found.length >= ENROL_BATCH && through <= from.getTime()) through += 1
      if (through > from.getTime()) {
        await this.db.query(`update biz_automations set read_through = $2 where id = $1`, [
          rule.id,
          new Date(through),
        ])
      }
    }
    return entered
  }

  private async subject(run: Row, trigger: AutomationTrigger): Promise<Subject> {
    const organizationId = String(run.organization_id)
    const gone: Subject = {
      ticketId: null,
      ticketNumber: null,
      alive: false,
      moved: false,
      leadId: null,
      dealId: null,
      customerId: null,
      name: null,
      phone: null,
      email: null,
      owner: null,
      optedOut: false,
      leadStatus: null,
      dealStage: null,
    }
    const leadOf = async (id: unknown) => {
      if (!id) return null
      const found = await this.db.query<Row>(
        `select id, full_name, company, phone, email, owner_name, status, customer_id,
                marketing_opt_out_at
         from biz_leads where organization_id = $1 and id = $2`,
        [organizationId, id]
      )
      return found.rows[0] ?? null
    }
    if (run.subject_kind === "ticket") {
      const ticket = await this.deps.tickets?.()?.forRule(organizationId, String(run.subject_id))
      if (!ticket) return gone
      const lead = await leadOf(ticket.leadId)
      const ended = ticket.status === "resolved" || ticket.status === "closed"
      return {
        ...gone,
        ticketId: ticket.id,
        ticketNumber: ticket.number,
        alive: true,
        // It left the place the rule met it in: another status, out of waiting, or ended.
        moved:
          trigger.type === "ticket_status"
            ? ticket.status !== trigger.status
            : trigger.type === "ticket_waiting"
              ? ticket.status !== "waiting"
              : ended,
        leadId: lead ? String(lead.id) : null,
        customerId: text(lead?.customer_id),
        name: ticket.name ?? text(lead?.full_name),
        phone: ticket.phone ?? text(lead?.phone),
        email: ticket.email ?? text(lead?.email),
        owner: ticket.owner,
        leadStatus: lead ? String(lead.status) : null,
      }
    }
    if (run.subject_kind === "lead") {
      const lead = await leadOf(run.subject_id)
      if (!lead) return gone
      return {
        ...gone,
        alive: true,
        moved: !PRESALES.includes(String(lead.status)),
        leadId: String(lead.id),
        dealId: null,
        customerId: text(lead.customer_id),
        name: text(lead.full_name) ?? text(lead.company),
        phone: text(lead.phone),
        email: text(lead.email),
        owner: text(lead.owner_name),
        optedOut: Boolean(lead.marketing_opt_out_at),
        leadStatus: String(lead.status),
        dealStage: null,
      }
    }
    if (run.subject_kind === "deal") {
      const found = await this.db.query<Row>(
        `select id, lead_id, title, company, contact_email, contact_phone, stage, owner_name,
                customer_id
         from biz_deals where organization_id = $1 and id = $2`,
        [organizationId, run.subject_id]
      )
      const deal = found.rows[0]
      if (!deal) return gone
      const lead = await leadOf(deal.lead_id)
      return {
        ...gone,
        alive: true,
        moved: OPEN_DEAL_TRIGGERS.includes(trigger.type) && deal.stage !== "open",
        leadId: lead ? String(lead.id) : null,
        dealId: String(deal.id),
        customerId: text(deal.customer_id) ?? text(lead?.customer_id),
        name: text(lead?.full_name) ?? text(deal.company) ?? text(deal.title),
        phone: text(lead?.phone) ?? text(deal.contact_phone),
        email: text(lead?.email) ?? text(deal.contact_email),
        owner: text(deal.owner_name) ?? text(lead?.owner_name),
        optedOut: Boolean(lead?.marketing_opt_out_at),
        leadStatus: lead ? String(lead.status) : null,
        dealStage: String(deal.stage),
      }
    }
    const found = await this.db.query<Row>(
      `select id, lead_id, customer_id, customer_name, customer_email, customer_phone, status
       from biz_subscriptions where organization_id = $1 and id = $2`,
      [organizationId, run.subject_id]
    )
    const subscription = found.rows[0]
    if (!subscription) return gone
    const lead = await leadOf(subscription.lead_id)
    return {
      ...gone,
      alive: true,
      moved: subscription.status === "cancelled",
      leadId: lead ? String(lead.id) : null,
      dealId: null,
      customerId: text(subscription.customer_id) ?? text(lead?.customer_id),
      name: text(subscription.customer_name),
      phone: text(subscription.customer_phone) ?? text(lead?.phone),
      email: text(subscription.customer_email) ?? text(lead?.email),
      owner: text(lead?.owner_name),
      optedOut: Boolean(lead?.marketing_opt_out_at),
      leadStatus: lead ? String(lead.status) : null,
      dealStage: null,
    }
  }

  private async replied(organizationId: string, phone: string | null, since: unknown) {
    const number = phone ? toWhatsAppNumber(phone) : null
    if (!number) return false
    const found = await this.db.query<Row>(
      `select id from biz_conversations
       where organization_id = $1 and channel = 'whatsapp' and contact_key = $2
         and last_inbound_at > $3`,
      [organizationId, number, new Date(since as string)]
    )
    return found.rows.length > 0
  }

  // One record, one stretch: its steps in order up to the next wait (or the end).
  private async advance(rule: Row, run: Row) {
    const done = { steps: 0, failed: 0 }
    const organizationId = String(run.organization_id)
    const trigger = parse<AutomationTrigger>(rule.trigger, { type: "lead_created" })
    const steps = parse<AutomationStep[]>(rule.steps, [])
    const finish = (status: "done" | "stopped", reason: string | null = null) =>
      this.db.query(
        `update biz_automation_runs set status = $2, stop_reason = $3, finished_at = $4,
           claimed_at = null where id = $1`,
        [run.id, status, reason, this.now()]
      )
    let index = Number(run.step_index)
    for (let turn = 0; turn <= steps.length; turn += 1) {
      const step = steps[index]
      if (!step) {
        await finish("done")
        return done
      }
      const subject = await this.subject(run, trigger)
      if (!subject.alive) {
        await finish("stopped", "gone")
        return done
      }
      if (rule.stop_when_moved !== false && subject.moved) {
        await finish("stopped", "moved")
        return done
      }
      if (
        rule.stop_on_reply === true &&
        (await this.replied(organizationId, subject.phone, run.started_at))
      ) {
        await finish("stopped", "replied")
        return done
      }
      if (step.type === "wait") {
        const minutes = step.amount * (step.unit === "days" ? 1440 : step.unit === "hours" ? 60 : 1)
        await this.db.query(
          `update biz_automation_runs set step_index = $2, next_at = $3, claimed_at = null
           where id = $1`,
          [run.id, index + 1, new Date(this.now().getTime() + minutes * 60_000)]
        )
        return done
      }
      let outcome: Outcome
      try {
        outcome = await this.perform(organizationId, rule, run, step, subject)
      } catch (error) {
        outcome = {
          status: "failed",
          detail: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        }
      }
      await this.db.query(
        `insert into biz_automation_log (id, organization_id, automation_id, run_id, step_type,
           status, detail, token, offer_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          randomUUID(),
          organizationId,
          rule.id,
          run.id,
          step.type,
          outcome.status,
          outcome.detail.slice(0, 300),
          outcome.extra?.token ?? null,
          outcome.extra?.offerId ?? null,
          this.now(),
        ]
      )
      done.steps += 1
      if (outcome.status === "failed") done.failed += 1
      index += 1
      // Saved after every step: a task that stops here never does the step twice.
      await this.db.query(`update biz_automation_runs set step_index = $2 where id = $1`, [
        run.id,
        index,
      ])
      // Handed to sales by the rule itself: the road before sales ends here.
      if (step.type === "to_sales" && outcome.status === "done") {
        await finish("done")
        return done
      }
    }
    await finish("done")
    return done
  }

  private async sentToday(organizationId: string, type: "whatsapp" | "email" | "tk_reply") {
    const found = await this.db.query<Row>(
      `select count(*) as count from biz_automation_log
       where organization_id = $1 and step_type = $2 and status = 'done' and created_at >= $3`,
      [organizationId, type, new Date(this.now().getTime() - 24 * 60 * 60_000)]
    )
    return Number(found.rows[0]?.count ?? 0)
  }

  // A line in the history of the person the step was about. Written the way a person's own
  // lines are (a task the team can tick as done) and a campaign's message is, so every screen
  // that shows those shows these too.
  private async history(
    organizationId: string,
    subject: Subject,
    kind: "task" | "note" | "whatsapp",
    subjectLine: string,
    body: string | null,
    at: Date
  ) {
    if (!subject.leadId && !subject.customerId && !subject.dealId) return false
    await this.db.query(
      `insert into biz_activities (id, organization_id, origin, customer_id, lead_id, deal_id,
         kind, subject, body, owner_name, happened_at)
       values ($1, $2, $11, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        organizationId,
        subject.customerId,
        subject.leadId,
        subject.dealId,
        kind,
        subjectLine.slice(0, 300),
        body?.slice(0, 4000) || null,
        kind === "task" ? subject.owner : null,
        at,
        kind === "whatsapp" ? "campaign" : "manual",
      ]
    )
    return true
  }

  private async perform(
    organizationId: string,
    rule: Row,
    run: Row,
    step: Exclude<AutomationStep, { type: "wait" }>,
    subject: Subject
  ): Promise<Outcome> {
    const ruleName = String(rule.name)
    const named = (value: string) =>
      value
        .split(NAME_TOKEN)
        .join(firstName(subject.name))
        .split(NUMBER_TOKEN)
        .join(subject.ticketNumber ? `#${subject.ticketNumber}` : "")
    const by = `أتمتة: ${ruleName}`
    const tickets = this.deps.tickets?.() ?? null
    const ticketId = subject.ticketId
    switch (step.type) {
      case "tk_status": {
        if (!tickets || !ticketId) return { status: "skipped", detail: "لا توجد تذكرة" }
        await tickets.changeByRule(organizationId, ticketId, { status: step.status }, by)
        return { status: "done", detail: `تغيّرت حالة التذكرة: ${TICKET_STATUS_WORD[step.status]}` }
      }
      case "tk_priority": {
        if (!tickets || !ticketId) return { status: "skipped", detail: "لا توجد تذكرة" }
        await tickets.changeByRule(organizationId, ticketId, { priority: step.priority }, by)
        return {
          status: "done",
          detail: `تغيّرت أولوية التذكرة: ${TICKET_PRIORITY_WORD[step.priority]}`,
        }
      }
      case "tk_reply": {
        if (!tickets || !ticketId) return { status: "skipped", detail: "لا توجد تذكرة" }
        if ((await this.sentToday(organizationId, "tk_reply")) >= DAILY_TICKET_MESSAGES) {
          return { status: "failed", detail: "بلغت الأتمتة حد رسائل التذاكر اليومي" }
        }
        const way = await tickets.sayByRule(organizationId, ticketId, named(step.text), by)
        return way
          ? { status: "done", detail: way === "chat" ? "رسالة في المحادثة" : "رسالة بالبريد" }
          : { status: "skipped", detail: "لا توجد محادثة ولا بريد للعميل" }
      }
      case "alert": {
        if (!tickets || !ticketId) return { status: "skipped", detail: "لا توجد تذكرة" }
        const sent = await tickets.alertByRule(
          organizationId,
          ticketId,
          validEmails(step.emails).join(", "),
          step.text ? named(step.text) : null,
          by
        )
        return sent > 0
          ? { status: "done", detail: `بريد تنبيه إلى ${sent}` }
          : { status: "skipped", detail: "تعذّر إرسال بريد التنبيه" }
      }
      case "whatsapp": {
        if (!step.offerId) return { status: "skipped", detail: "لم يُختر عرض واتساب" }
        const phone = subject.phone ? toWhatsAppNumber(subject.phone) : null
        if (!phone) return { status: "skipped", detail: "لا يوجد رقم جوال صالح" }
        if (subject.optedOut) return { status: "skipped", detail: "أوقف العميل استقبال العروض" }
        if ((await this.sentToday(organizationId, "whatsapp")) >= DAILY_WHATSAPP) {
          return { status: "failed", detail: "بلغت الأتمتة حد رسائل واتساب اليومي" }
        }
        const token = linkToken()
        const offer = await this.deps.sendOffer(
          organizationId,
          step.offerId,
          { phone, name: subject.name ?? "" },
          token
        )
        await this.history(
          organizationId,
          subject,
          "whatsapp",
          `أتمتة: ${ruleName}`,
          offer.body,
          this.now()
        ).catch(() => false)
        return {
          status: "done",
          detail: `رسالة واتساب: ${offer.title}`,
          extra: { token, offerId: step.offerId },
        }
      }
      case "email": {
        if (!this.deps.sendEmail) return { status: "skipped", detail: "البريد غير مُعدّ" }
        if (!subject.email) return { status: "skipped", detail: "لا يوجد بريد إلكتروني" }
        if ((await this.sentToday(organizationId, "email")) >= DAILY_EMAIL) {
          return { status: "failed", detail: "بلغت الأتمتة حد البريد اليومي" }
        }
        const company = await this.db.query<Row>(`select name from organizations where id = $1`, [
          organizationId,
        ])
        const subjectLine = named(step.subject)
        const body = named(step.body)
        await this.deps.sendEmail({
          to: subject.email,
          subject: subjectLine,
          text: body,
          fromName: text(company.rows[0]?.name) ?? "",
          replyTo: step.replyTo ?? null,
        })
        await this.history(
          organizationId,
          subject,
          "note",
          `بريد إلكتروني (أتمتة: ${ruleName}): ${subjectLine}`,
          body,
          this.now()
        ).catch(() => false)
        return { status: "done", detail: `بريد إلكتروني: ${subjectLine}` }
      }
      case "task": {
        const due = new Date(this.now().getTime() + step.dueInDays * 24 * 60 * 60_000)
        const added = await this.history(
          organizationId,
          subject,
          "task",
          named(step.subject),
          step.body ? named(step.body) : `من الأتمتة: ${ruleName}`,
          due
        )
        return added
          ? { status: "done", detail: `مهمة: ${named(step.subject)}` }
          : { status: "skipped", detail: "لا يوجد سجل تُضاف إليه المهمة" }
      }
      case "note": {
        if (tickets && ticketId) {
          await tickets.noteByRule(organizationId, ticketId, named(step.text), by)
          return { status: "done", detail: "ملاحظة داخلية على التذكرة" }
        }
        const added = await this.history(
          organizationId,
          subject,
          "note",
          `أتمتة: ${ruleName}`,
          named(step.text),
          this.now()
        )
        return added
          ? { status: "done", detail: "ملاحظة في السجل" }
          : { status: "skipped", detail: "لا يوجد سجل تُضاف إليه الملاحظة" }
      }
      case "lead_stage": {
        if (!step.stageId || !subject.leadId) {
          return { status: "skipped", detail: "لا يوجد عميل محتمل لنقله" }
        }
        if (!PRESALES.includes(String(subject.leadStatus))) {
          return { status: "skipped", detail: "العميل لم يعد في مراحل ما قبل المبيعات" }
        }
        await this.deps.moveLead(organizationId, subject.leadId, { stageId: step.stageId })
        return { status: "done", detail: "نُقل إلى مرحلة أخرى" }
      }
      case "to_sales": {
        if (!subject.leadId || !PRESALES.includes(String(subject.leadStatus))) {
          return { status: "skipped", detail: "العميل ليس في مراحل ما قبل المبيعات" }
        }
        await this.deps.moveLead(organizationId, subject.leadId, { status: "sql" })
        return { status: "done", detail: "نُقل إلى مسار المبيعات" }
      }
      case "deal_stage": {
        if (!step.stageId || !subject.dealId || subject.dealStage !== "open") {
          return { status: "skipped", detail: "لا توجد صفقة مفتوحة لنقلها" }
        }
        await this.deps.moveDeal(organizationId, subject.dealId, { stageId: step.stageId })
        return { status: "done", detail: "نُقلت الصفقة إلى مرحلة أخرى" }
      }
      case "assign": {
        if (!step.owner) return { status: "skipped", detail: "لم يُحدد مسؤول" }
        if (tickets && ticketId) {
          await tickets.changeByRule(organizationId, ticketId, { owner: step.owner }, by)
          return { status: "done", detail: `أُسندت التذكرة إلى ${step.owner}` }
        }
        if (subject.leadId) {
          await this.db.query(
            `update biz_leads set owner_name = $3 where organization_id = $1 and id = $2`,
            [organizationId, subject.leadId, step.owner]
          )
        }
        if (subject.dealId) {
          await this.db.query(
            `update biz_deals set owner_name = $3 where organization_id = $1 and id = $2`,
            [organizationId, subject.dealId, step.owner]
          )
        }
        if (!subject.leadId && !subject.dealId) {
          return { status: "skipped", detail: "لا يوجد سجل لإسناده" }
        }
        return { status: "done", detail: `أُسند إلى ${step.owner}` }
      }
    }
  }
}

let registered: BusinessAutomationService | null = null
export const registerBusinessAutomations = (service: BusinessAutomationService | null) => {
  registered = service
}
export const registeredBusinessAutomations = () => registered
