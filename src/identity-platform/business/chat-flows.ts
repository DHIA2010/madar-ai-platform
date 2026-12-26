import { randomUUID } from "node:crypto"

import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// Madar Business: conversation flows (migration 245).
//
// A flow is a path the company draws once for its conversations: say this, ask that and offer
// these choices, ask for the order number, then open a ticket or hand over to a person. It is
// written in «مسارات المحادثة» (the automation section) and happens in «المحادثات»: when a
// customer's message meets a flow's start, the flow speaks in that conversation, a step at a
// time, waiting wherever it asked something.
//
// In one conversation only one voice speaks at a time. A person who answers ends the flow
// there. While a flow is waiting for an answer and the customer writes something else, the
// flow lets the AI answer and keeps its place; twice off the path and it steps aside.

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 400) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_FLOW_NOT_FOUND", "Flow not found.", 404)

const stepId = z.string().trim().min(1).max(40)
// Where an answer leads: the next step when empty, a step by its id, or "end".
const goto = z.string().trim().max(40).nullable().optional()

export const flowStepSchema = z.discriminatedUnion("type", [
  z.object({ id: stepId, type: z.literal("message"), text: z.string().trim().max(1000) }),
  z.object({
    id: stepId,
    type: z.literal("choice"),
    text: z.string().trim().max(1000),
    // What the answer is kept as ("نوع الطلب").
    saveAs: z.string().trim().max(60).nullable().optional(),
    options: z
      .array(z.object({ label: z.string().trim().max(24), goto }))
      .min(2)
      .max(10),
  }),
  z.object({
    id: stepId,
    type: z.literal("ask"),
    text: z.string().trim().max(1000),
    saveAs: z.string().trim().max(60),
  }),
  z.object({
    id: stepId,
    type: z.literal("ticket"),
    subject: z.string().trim().max(200).nullable().optional(),
    owner: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({ id: stepId, type: z.literal("lead") }),
  // Asks one of the company's data sources (business/data-sources.ts) and keeps what it
  // answered, each value under its name, for the messages and steps after it.
  z.object({
    id: stepId,
    type: z.literal("lookup"),
    sourceId: z.string().trim().max(40),
    // What each value the source needs is filled from: words, with {an answer's name} in them.
    inputs: z.record(z.string().max(40), z.string().trim().max(200)).default({}),
    // Where the path goes when nothing was found (the next step when empty).
    notFound: goto,
  }),
  // The AI answers here, from the conversation and from what the flow gathered.
  z.object({
    id: stepId,
    type: z.literal("ai"),
    instruction: z.string().trim().max(600).nullable().optional(),
  }),
  // The path jumps to another step, or ends.
  z.object({ id: stepId, type: z.literal("jump"), goto: z.string().trim().min(1).max(40) }),
  z.object({
    id: stepId,
    type: z.literal("handoff"),
    text: z.string().trim().max(1000).nullable().optional(),
  }),
])
export type FlowStep = z.infer<typeof flowStepSchema>

export const flowTriggerSchema = z.discriminatedUnion("type", [
  // The first message of a conversation (or the first after a day of silence).
  z.object({ type: z.literal("new_chat") }),
  // A message that holds one of these words.
  z.object({
    type: z.literal("keyword"),
    words: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  }),
  // Only when an employee starts it from the conversation.
  z.object({ type: z.literal("manual") }),
])
export type FlowTrigger = z.infer<typeof flowTriggerSchema>

export const flowInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: flowTriggerSchema,
  steps: z.array(flowStepSchema).max(40),
})
export type FlowInput = z.infer<typeof flowInputSchema>
export const flowEnabledSchema = z.object({ enabled: z.boolean() })
export const flowStartSchema = z.object({ flowId: z.string().uuid() })

const DAY_MS = 24 * 60 * 60_000
// How many times in a row a waiting flow lets something else pass before it steps aside.
const MISSES = 2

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
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
// Text as people type it, made comparable: Arabic digits, case, spaces, the taa and alef forms.
const plain = (value: string) =>
  value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ً-ْـ]/g, "")
    .replace(/\s+/g, " ")
    .trim()

// What a flow still lacks before it can be switched on (the screens say the same in Arabic).
export function flowGaps(trigger: FlowTrigger, steps: FlowStep[]): string[] {
  const gaps: string[] = []
  if (steps.length === 0) gaps.push("no_steps")
  const ids = new Set(steps.map((step) => step.id))
  const known = (target: string | null | undefined) =>
    !target || target === "end" || ids.has(target)
  for (const step of steps) {
    if ((step.type === "message" || step.type === "choice" || step.type === "ask") && !step.text) {
      gaps.push("step_text")
    }
    if (step.type === "choice") {
      if (step.options.some((option) => !option.label)) gaps.push("option_label")
      if (new Set(step.options.map((option) => plain(option.label))).size < step.options.length) {
        gaps.push("option_twice")
      }
      if (step.options.some((option) => !known(option.goto))) gaps.push("goto_unknown")
    }
    if (step.type === "ask" && !step.saveAs) gaps.push("ask_name")
    if (step.type === "lookup") {
      if (!step.sourceId) gaps.push("lookup_source")
      if (!known(step.notFound)) gaps.push("goto_unknown")
    }
    if (step.type === "jump" && !known(step.goto)) gaps.push("goto_unknown")
  }
  if (trigger.type === "keyword" && trigger.words.length === 0) gaps.push("no_words")
  return [...new Set(gaps)]
}

// What the flow does in a conversation (the inbox, business/inbox.ts).
export interface FlowChat {
  // A line from the company that no person wrote.
  say(organizationId: string, conversationId: string, text: string): Promise<void>
  // A question with choices: buttons where the channel has them, a numbered list elsewhere.
  choices(
    organizationId: string,
    conversationId: string,
    text: string,
    options: string[]
  ): Promise<void>
  handOver(organizationId: string, conversationId: string): Promise<void>
  addLead(organizationId: string, conversationId: string): Promise<unknown>
  // The AI writes the next line itself, knowing what the flow gathered. said: it answered;
  // handoff: it answered and gave the conversation to a person; off: the AI is not on here.
  aiSay?(
    organizationId: string,
    conversationId: string,
    brief: { facts: string; instruction: string | null }
  ): Promise<"said" | "handoff" | "off">
  // Asks one of the company's data sources for this conversation's customer.
  lookup?(
    organizationId: string,
    conversationId: string,
    sourceId: string,
    values: Record<string, string>
  ): Promise<{
    outcome: "found" | "not_found" | "failed"
    fields: Array<{ key: string; value: string }>
  }>
}

// Where a text of the flow asks for the ticket's number, written with or without the line.
const TICKET_NUMBER = /\{رقم[_ ]التذكرة\}/

export interface FlowDeps {
  chat: FlowChat | null
  // Opens a support ticket for the conversation, with what the flow gathered.
  openTicket?: (
    organizationId: string,
    conversationId: string,
    ticket: { subject: string; details: string; owner: string | null }
  ) => Promise<unknown>
  now?: () => Date
}

interface Answer {
  label: string
  value: string
  // It was picked from choices (counted in the flow's numbers).
  choice?: boolean
  // It came from a data source, not from the customer.
  data?: boolean
}

// A name as it is matched between a text's {place} and what was kept: spaces and lines alike.
const nameKey = (value: string) =>
  value
    .trim()
    .replace(/[_\s]+/g, " ")
    .toLowerCase()

export class BusinessChatFlowsService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: FlowDeps
  ) {}

  // The inbox is made after this service and names itself here.
  setChat(chat: FlowChat | null) {
    this.deps.chat = chat
  }

  private now() {
    return this.deps.now ? this.deps.now() : new Date()
  }

  // ---- The flows ----

  private view(row: Row) {
    return {
      id: String(row.id),
      name: String(row.name),
      trigger: parse<FlowTrigger>(row.trigger, { type: "manual" }),
      steps: parse<FlowStep[]>(row.steps, []),
      enabled: row.enabled === true,
      createdAt: iso(row.created_at) as string,
      updatedAt: iso(row.updated_at) as string,
    }
  }

  private async row(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_chat_flows where organization_id = $1 and id = $2 and deleted_at is null`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  private async stats(organizationId: string) {
    const runs = await this.db.query<Row>(
      `select flow_id, status, stop_reason, answers from biz_chat_flow_runs
       where organization_id = $1 order by started_at desc limit 5000`,
      [organizationId]
    )
    const blank = () => ({
      entered: 0,
      active: 0,
      finished: 0,
      stopped: 0,
      // How often each answer was chosen, by what the question is kept as.
      answers: {} as Record<string, Record<string, number>>,
    })
    const stats = new Map<string, ReturnType<typeof blank>>()
    for (const run of runs.rows) {
      const key = String(run.flow_id)
      if (!stats.has(key)) stats.set(key, blank())
      const entry = stats.get(key) as ReturnType<typeof blank>
      entry.entered += 1
      if (run.status === "active") entry.active += 1
      else if (run.status === "done") entry.finished += 1
      else entry.stopped += 1
      for (const answer of parse<Answer[]>(run.answers, [])) {
        if (!answer.choice) continue
        entry.answers[answer.label] ??= {}
        entry.answers[answer.label][answer.value] =
          (entry.answers[answer.label][answer.value] ?? 0) + 1
      }
    }
    return { of: (id: unknown) => stats.get(String(id)) ?? blank() }
  }

  async list(organizationId: string) {
    const rows = await this.db.query<Row>(
      `select * from biz_chat_flows where organization_id = $1 and deleted_at is null
       order by created_at desc`,
      [organizationId]
    )
    const stats = await this.stats(organizationId)
    return {
      items: rows.rows.map((row) => ({ ...this.view(row), stats: stats.of(row.id) })),
    }
  }

  async get(organizationId: string, id: string) {
    const row = await this.row(organizationId, id)
    return { ...this.view(row), stats: (await this.stats(organizationId)).of(id) }
  }

  async create(organizationId: string, input: FlowInput) {
    const id = randomUUID()
    await this.db.query(
      `insert into biz_chat_flows (id, organization_id, name, trigger, steps)
       values ($1, $2, $3, $4::jsonb, $5::jsonb)`,
      [id, organizationId, input.name, JSON.stringify(input.trigger), JSON.stringify(input.steps)]
    )
    return this.get(organizationId, id)
  }

  private requireWhole(trigger: FlowTrigger, steps: FlowStep[]) {
    const gaps = flowGaps(trigger, steps)
    if (gaps.length > 0) {
      throw refuse("BUSINESS_FLOW_INCOMPLETE", `The flow is not complete: ${gaps.join(", ")}.`)
    }
  }

  async update(organizationId: string, id: string, input: FlowInput) {
    const before = this.view(await this.row(organizationId, id))
    if (before.enabled) this.requireWhole(input.trigger, input.steps)
    await this.db.query(
      `update biz_chat_flows set name = $3, trigger = $4::jsonb, steps = $5::jsonb,
         updated_at = now()
       where organization_id = $1 and id = $2`,
      [organizationId, id, input.name, JSON.stringify(input.trigger), JSON.stringify(input.steps)]
    )
    return this.get(organizationId, id)
  }

  async setEnabled(organizationId: string, id: string, enabled: boolean) {
    const flow = this.view(await this.row(organizationId, id))
    if (enabled) this.requireWhole(flow.trigger, flow.steps)
    await this.db.query(
      `update biz_chat_flows set enabled = $3, updated_at = now()
       where organization_id = $1 and id = $2`,
      [organizationId, id, enabled]
    )
    return this.get(organizationId, id)
  }

  async remove(organizationId: string, id: string) {
    await this.row(organizationId, id)
    await this.db.query(
      `update biz_chat_flows set deleted_at = now(), enabled = false
       where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    await this.db.query(
      `update biz_chat_flow_runs set status = 'stopped', stop_reason = 'off', updated_at = now()
       where organization_id = $1 and flow_id = $2 and status = 'active'`,
      [organizationId, id]
    )
    return { deleted: true }
  }

  // ---- In a conversation ----

  private async activeRun(organizationId: string, conversationId: string) {
    const found = await this.db.query<Row>(
      `select * from biz_chat_flow_runs
       where organization_id = $1 and conversation_id = $2 and status = 'active'
       order by started_at desc limit 1`,
      [organizationId, conversationId]
    )
    return found.rows[0] ?? null
  }

  private async finish(runId: unknown, status: "done" | "stopped", reason: string | null = null) {
    await this.db.query(
      `update biz_chat_flow_runs set status = $2, stop_reason = $3, step_id = null,
         updated_at = $4
       where id = $1`,
      [runId, status, reason, this.now()]
    )
  }

  // The steps from `index` on, in order, up to the next one that waits for the customer. A step
  // that cannot be carried out (the channel refused the message: its 24 hours have passed) ends
  // the flow there, so it is never left "running" with nothing said.
  private async advance(
    organizationId: string,
    conversationId: string,
    run: { id: unknown; answers: Answer[] },
    steps: FlowStep[],
    index: number
  ) {
    try {
      await this.walk(organizationId, conversationId, run, steps, index)
    } catch (error) {
      await this.finish(run.id, "stopped", "failed").catch(() => undefined)
      throw error
    }
  }

  // A text of the flow as the customer reads it: the ticket's number put where the text asks
  // for it (the conversation's latest ticket -- the one a step before just opened, or the one
  // already being worked on). Nothing is put where there is no ticket.
  // Also every {name} the flow kept -- an answer of the customer's, or a value a data source
  // gave -- is put in its place. A place nothing was kept for is left empty.
  private async worded(
    organizationId: string,
    conversationId: string,
    text: string,
    answers: Answer[] = []
  ) {
    if (!text.includes("{")) return text
    let number: number | string | undefined
    if (TICKET_NUMBER.test(text)) {
      const found = await this.db.query<{ number: number | string }>(
        `select number from biz_tickets
         where organization_id = $1 and conversation_id = $2
         order by created_at desc, number desc limit 1`,
        [organizationId, conversationId]
      )
      number = found.rows[0]?.number
    }
    // The latest value kept under each name.
    const kept = new Map<string, string>()
    for (const answer of answers) kept.set(nameKey(answer.label), answer.value)
    return text
      .replace(new RegExp(TICKET_NUMBER.source, "g"), number ? `#${number}` : "")
      .replace(/\{([^{}\n]{1,80})\}/g, (_, name: string) => kept.get(nameKey(name)) ?? "")
      .replace(/ {2,}/g, " ")
      .trim()
  }

  // What the flow gathered is kept on its run (a value kept again under a name replaces the
  // one before it).
  private async keepAll(run: { id: unknown; answers: Answer[] }, more: Answer[]) {
    for (const answer of more) {
      const at = run.answers.findIndex(
        (entry) => entry.data && nameKey(entry.label) === nameKey(answer.label)
      )
      if (at >= 0) run.answers[at] = answer
      else run.answers.push(answer)
    }
    await this.db.query(
      `update biz_chat_flow_runs set answers = $2::jsonb, updated_at = $3 where id = $1`,
      [run.id, JSON.stringify(run.answers), this.now()]
    )
  }

  private async walk(
    organizationId: string,
    conversationId: string,
    run: { id: unknown; answers: Answer[] },
    steps: FlowStep[],
    index: number
  ) {
    const plain = this.deps.chat
    if (!plain) return this.finish(run.id, "stopped", "off")
    // Every text the flow says goes out worded for this conversation.
    const chat = {
      ...plain,
      say: async (o: string, c: string, text: string) =>
        plain.say(o, c, await this.worded(o, c, text, run.answers)),
      choices: async (o: string, c: string, text: string, options: string[]) =>
        plain.choices(o, c, await this.worded(o, c, text, run.answers), options),
    }
    // Where a branch leads: a step by its id, the end, or simply the next step.
    const branch = (target: string | null | undefined, next: number) => {
      if (!target) return next
      if (target === "end") return -1
      const to = steps.findIndex((entry) => entry.id === target)
      return to < 0 ? -1 : to
    }
    let at = index
    // A path that jumps in a circle with nothing to wait for is cut short.
    for (let turn = 0; turn < 60; turn += 1) {
      const step = steps[at]
      if (!step) return this.finish(run.id, "done")
      const wait = async () => {
        await this.db.query(
          `update biz_chat_flow_runs set step_id = $2, misses = 0, updated_at = $3 where id = $1`,
          [run.id, step.id, this.now()]
        )
      }
      if (step.type === "message") {
        await chat.say(organizationId, conversationId, step.text)
      } else if (step.type === "choice") {
        await chat.choices(
          organizationId,
          conversationId,
          step.text,
          step.options.map((option) => option.label)
        )
        return wait()
      } else if (step.type === "ask") {
        await chat.say(organizationId, conversationId, step.text)
        return wait()
      } else if (step.type === "ticket") {
        await this.deps
          .openTicket?.(organizationId, conversationId, {
            subject:
              step.subject?.trim() ||
              run.answers.find((answer) => answer.choice)?.value ||
              "طلب من مسار المحادثة",
            details: run.answers.map((answer) => `${answer.label}: ${answer.value}`).join("\n"),
            owner: step.owner?.trim() || null,
          })
          .catch((error: unknown) => console.error("business.flow_ticket_failed", error))
      } else if (step.type === "lookup") {
        const values: Record<string, string> = {}
        for (const [key, from] of Object.entries(step.inputs ?? {})) {
          values[key] = await this.worded(organizationId, conversationId, from, run.answers)
        }
        const result = plain.lookup
          ? await plain
              .lookup(organizationId, conversationId, step.sourceId, values)
              .catch((error: unknown) => {
                console.error("business.flow_lookup_failed", error)
                return { outcome: "failed" as const, fields: [] }
              })
          : { outcome: "failed" as const, fields: [] }
        if (result.outcome === "found") {
          await this.keepAll(
            run,
            result.fields.map((field) => ({ label: field.key, value: field.value, data: true }))
          )
        } else {
          const to = branch(step.notFound, at + 1)
          if (to < 0) return this.finish(run.id, "done")
          at = to
          continue
        }
      } else if (step.type === "ai") {
        const told = plain.aiSay
          ? await plain.aiSay(organizationId, conversationId, {
              facts: run.answers.map((answer) => `${answer.label}: ${answer.value}`).join("\n"),
              instruction: step.instruction?.trim() || null,
            })
          : "off"
        // The AI gave the conversation to a person: the flow ends there.
        if (told === "handoff") return this.finish(run.id, "done")
      } else if (step.type === "lead") {
        await chat
          .addLead(organizationId, conversationId)
          .catch((error: unknown) => console.error("business.flow_lead_failed", error))
      } else if (step.type === "handoff") {
        if (step.text?.trim()) await chat.say(organizationId, conversationId, step.text)
        await chat.handOver(organizationId, conversationId)
        return this.finish(run.id, "done")
      } else if (step.type === "jump") {
        if (step.goto === "end") return this.finish(run.id, "done")
        const to = steps.findIndex((entry) => entry.id === step.goto)
        if (to < 0) return this.finish(run.id, "done")
        at = to
        continue
      }
      at += 1
    }
    return this.finish(run.id, "stopped", "loop")
  }

  // A flow begins in a conversation (whatever was running there before ends).
  async start(organizationId: string, conversationId: string, flowId: string) {
    const flow = this.view(await this.row(organizationId, flowId))
    this.requireWhole(flow.trigger, flow.steps)
    const running = await this.activeRun(organizationId, conversationId)
    if (running) await this.finish(running.id, "stopped", "replaced")
    const id = randomUUID()
    await this.db.query(
      `insert into biz_chat_flow_runs (id, organization_id, flow_id, conversation_id, status,
         answers, started_at, updated_at)
       values ($1, $2, $3, $4, 'active', '[]'::jsonb, $5, $5)`,
      [id, organizationId, flowId, conversationId, this.now()]
    )
    await this.advance(organizationId, conversationId, { id, answers: [] }, flow.steps, 0)
    return { started: true }
  }

  // An employee ends the flow in a conversation, or answers there themselves.
  async stop(organizationId: string, conversationId: string, reason = "person") {
    const running = await this.activeRun(organizationId, conversationId)
    if (running) await this.finish(running.id, "stopped", reason)
    return { stopped: Boolean(running) }
  }

  // A customer's message arrived. True when a flow took it (nothing else should answer).
  async incoming(organizationId: string, conversationId: string, text: string): Promise<boolean> {
    if (!this.deps.chat) return false
    const said = plain(text)
    const running = await this.activeRun(organizationId, conversationId)
    if (running) {
      const flowRow = await this.db.query<Row>(
        `select steps from biz_chat_flows where id = $1 and deleted_at is null`,
        [running.flow_id]
      )
      const steps = parse<FlowStep[]>(flowRow.rows[0]?.steps, [])
      const index = steps.findIndex((step) => step.id === running.step_id)
      const step = steps[index]
      if (!step) {
        await this.finish(running.id, "stopped", "off")
        return false
      }
      const answers = parse<Answer[]>(running.answers, [])
      const keep = async (answer: Answer) => {
        answers.push(answer)
        await this.db.query(
          `update biz_chat_flow_runs set answers = $2::jsonb, updated_at = $3 where id = $1`,
          [running.id, JSON.stringify(answers), this.now()]
        )
      }
      if (step.type === "ask") {
        if (!said) return false
        await keep({ label: step.saveAs, value: text.trim().slice(0, 500) })
        await this.advance(
          organizationId,
          conversationId,
          { id: running.id, answers },
          steps,
          index + 1
        )
        return true
      }
      if (step.type === "choice") {
        // The button's own words, the choice's number, or the words inside a longer sentence.
        const number = /^\d{1,2}$/.test(said) ? Number(said) : 0
        const option =
          step.options.find((entry) => plain(entry.label) === said) ??
          (number >= 1 ? step.options[number - 1] : undefined) ??
          step.options.find((entry) => said.includes(plain(entry.label)))
        if (!option) {
          // Something else: the flow keeps its place and lets the AI answer; twice and it
          // steps aside.
          const misses = Number(running.misses ?? 0) + 1
          if (misses >= MISSES) await this.finish(running.id, "stopped", "offpath")
          else {
            await this.db.query(`update biz_chat_flow_runs set misses = $2 where id = $1`, [
              running.id,
              misses,
            ])
          }
          return false
        }
        await keep({
          label: step.saveAs?.trim() || step.text.slice(0, 60),
          value: option.label,
          choice: true,
        })
        if (option.goto === "end") {
          await this.finish(running.id, "done")
          return true
        }
        const to = option.goto ? steps.findIndex((entry) => entry.id === option.goto) : index + 1
        await this.advance(
          organizationId,
          conversationId,
          { id: running.id, answers },
          steps,
          to < 0 ? steps.length : to
        )
        return true
      }
      return false
    }

    // Nothing running: does this message start one?
    const flows = await this.db.query<Row>(
      `select * from biz_chat_flows
       where organization_id = $1 and enabled = true and deleted_at is null
       order by created_at`,
      [organizationId]
    )
    if (flows.rows.length === 0) return false
    const since = new Date(this.now().getTime() - DAY_MS)
    const recent = await this.db.query<Row>(
      `select created_at from biz_messages where conversation_id = $1 and direction = 'in'`,
      [conversationId]
    )
    // The first word of a conversation, or the first after a day of silence (the message that
    // just arrived is one of them).
    const fresh =
      recent.rows.filter((row) => new Date(row.created_at as string) >= since).length <= 1
    const begun = await this.db.query<Row>(
      `select flow_id, started_at from biz_chat_flow_runs
       where organization_id = $1 and conversation_id = $2`,
      [organizationId, conversationId]
    )
    // A flow starts by itself in a conversation once a day at most.
    const lately = new Set(
      begun.rows
        .filter((row) => new Date(row.started_at as string) >= since)
        .map((row) => String(row.flow_id))
    )
    const views = flows.rows.map((row) => this.view(row)).filter((flow) => !lately.has(flow.id))
    const match =
      views.find(
        (flow) =>
          flow.trigger.type === "keyword" &&
          flow.trigger.words.some((word) => said.includes(plain(word)))
      ) ?? (fresh ? views.find((flow) => flow.trigger.type === "new_chat") : undefined)
    if (!match || flowGaps(match.trigger, match.steps).length > 0) return false
    await this.start(organizationId, conversationId, match.id)
    return true
  }

  // The flow each conversation is in, for the inbox: its name, how far, and what it gathered
  // (the latest flow that ran there when none is running).
  async byConversation(organizationId: string) {
    const runs = await this.db.query<Row>(
      `select r.conversation_id, r.flow_id, r.status, r.step_id, r.answers, f.name, f.steps
       from biz_chat_flow_runs r join biz_chat_flows f on f.id = r.flow_id
       where r.organization_id = $1
       order by r.started_at desc limit 3000`,
      [organizationId]
    )
    const map = new Map<
      string,
      {
        flowId: string
        name: string
        active: boolean
        step: number
        steps: number
        answers: Array<{ label: string; value: string }>
      }
    >()
    for (const run of runs.rows) {
      const key = String(run.conversation_id)
      if (map.has(key)) continue
      const steps = parse<FlowStep[]>(run.steps, [])
      const at = steps.findIndex((step) => step.id === run.step_id)
      map.set(key, {
        flowId: String(run.flow_id),
        name: String(run.name),
        active: run.status === "active",
        step: at < 0 ? steps.length : at + 1,
        steps: steps.length,
        // What the customer answered; what the data sources gave is not listed here.
        answers: parse<Answer[]>(run.answers, [])
          .filter((answer) => !answer.data)
          .map((answer) => ({ label: answer.label, value: answer.value })),
      })
    }
    return map
  }
}
