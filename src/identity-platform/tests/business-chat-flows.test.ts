// @vitest-environment node

// Madar Business's conversation flows (business/chat-flows.ts): a customer's message starts a
// flow, the flow asks with choices and for details, branches, opens a ticket with what it
// gathered, and steps aside for the AI or for a person (the AI and Meta stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessChatFlowsService, flowGaps, flowInputSchema } from "../business/chat-flows"
import { BusinessInboxService, type ReplyRequest } from "../business/inbox"
import { BusinessService } from "../business/service"
import { BusinessTicketsService } from "../business/tickets"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const user = "10000000-0000-0000-0000-000000000001"
const SARA = "966551230001"
let database: PostgresDatabase
let inbox: BusinessInboxService
let flows: BusinessChatFlowsService
let tickets: BusinessTicketsService
let now = new Date("2026-12-26T10:00:00Z")
let sent: Array<{ to: string; body: string; choices?: string[] }>
let asked: ReplyRequest[]

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@fresh.test', 'h', 'ريم', now())`,
    [user]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'توصيل فريش', $2, 'active', $3::jsonb)`,
    [org, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
  )
  await database.query(
    `insert into whatsapp_merchant_connections (organization_id, send_mode, status,
       phone_number_id, waba_id)
     values ($1, 'business', 'connected', '8800', '7700')`,
    [org]
  )
  now = new Date("2026-12-26T10:00:00Z")
  sent = []
  asked = []
  const business = new BusinessService(database, null, null)
  tickets = new BusinessTicketsService(database, {
    reader: null,
    chat: null,
    sendEmail: null,
    now: () => now,
  })
  flows = new BusinessChatFlowsService(database, {
    chat: null,
    openTicket: (organizationId, conversationId, ticket) =>
      tickets.openFromFlow(organizationId, conversationId, ticket),
    now: () => now,
  })
  let wamid = 0
  inbox = new BusinessInboxService(database, {
    tickets,
    flows,
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: {
      write: async (request) => {
        asked.push(request)
        return { reply: "رد المساعد الآلي", handoff: false, askedNumber: false }
      },
    },
    send: async (_auth, _phoneNumberId, to, body) => {
      sent.push({ to, body })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    sendChoices: async (_auth, _phoneNumberId, to, body, choices) => {
      sent.push({ to, body, choices })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    now: () => now,
  })
  flows.setChat({
    say: (organizationId, conversationId, text) =>
      inbox.notice(organizationId, conversationId, text),
    choices: (organizationId, conversationId, text, options) =>
      inbox.choices(organizationId, conversationId, text, options),
    handOver: (organizationId, conversationId) => inbox.handOver(organizationId, conversationId),
    addLead: (organizationId, conversationId) => inbox.addLead(organizationId, conversationId),
  })
  tickets.setChat({
    reply: (organizationId, conversationId, text, userId) =>
      inbox.reply(organizationId, conversationId, text, userId),
    notice: (organizationId, conversationId, text) =>
      inbox.notice(organizationId, conversationId, text),
  })
  await inbox.saveSettings(
    org,
    { enabled: true, businessInfo: "توصيل وجبات صحية في الرياض باشتراك شهري.", instructions: "" },
    user
  )
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const receive = async (text: string, from = SARA) => {
  incoming += 1
  now = new Date(now.getTime() + 1000)
  await inbox.handleWebhook({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "8800" },
              contacts: [{ wa_id: from, profile: { name: "سارة الحربي" } }],
              messages: [{ id: `wamid.in.${incoming}`, from, type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  })
  await inbox.idle()
}
const problem = flowInputSchema.parse({
  name: "مشكلة في طلب",
  trigger: { type: "keyword", words: ["مشكلة", "شكوى"] },
  steps: [
    { id: "hello", type: "message", text: "نأسف لذلك، نحتاج بعض التفاصيل." },
    { id: "order", type: "ask", text: "ما رقم الطلب؟", saveAs: "رقم الطلب" },
    {
      id: "why",
      type: "choice",
      text: "ما المشكلة؟",
      saveAs: "المشكلة",
      options: [{ label: "تأخّر" }, { label: "ناقص" }, { label: "أريد موظفًا", goto: "person" }],
    },
    { id: "ticket", type: "ticket", owner: "نورة" },
    { id: "thanks", type: "message", text: "سجّلنا طلبكم برقم {رقم_التذكرة} وسيتابعه الفريق." },
    { id: "stop", type: "jump", goto: "end" },
    { id: "person", type: "handoff", text: "سيتواصل معكم أحد أفراد الفريق." },
  ],
})
const on = async (input = problem) => {
  const made = await flows.create(org, input)
  await flows.setEnabled(org, made.id, true)
  return made.id
}
const chat = async (from = SARA) =>
  (await inbox.list(org)).items.find((item) => item.phone === from)!

describe("conversation flows", () => {
  it("says what a flow still lacks before it can be switched on", async () => {
    expect(flowGaps({ type: "new_chat" }, [])).toEqual(["no_steps"])
    expect(
      flowGaps({ type: "new_chat" }, [
        { id: "a", type: "message", text: "" },
        {
          id: "b",
          type: "choice",
          text: "اختر",
          options: [{ label: "نعم", goto: "nowhere" }, { label: "نعم" }],
        },
        { id: "c", type: "ask", text: "ما اسمك؟", saveAs: "" },
      ])
    ).toEqual(["step_text", "option_twice", "goto_unknown", "ask_name"])
    expect(flowGaps(problem.trigger, problem.steps)).toEqual([])
    const half = await flows.create(
      org,
      flowInputSchema.parse({ name: "ناقص", trigger: { type: "new_chat" }, steps: [] })
    )
    await expect(flows.setEnabled(org, half.id, true)).rejects.toMatchObject({
      code: "BUSINESS_FLOW_INCOMPLETE",
    })
  })

  it("asks, offers choices, and opens a ticket with what it gathered, while the AI stays quiet", async () => {
    const id = await on()
    await receive("عندي مشكلة في الطلب")
    // The opening line and the first question, and nothing from the AI.
    expect(sent.map((message) => message.body)).toEqual([
      "نأسف لذلك، نحتاج بعض التفاصيل.",
      "ما رقم الطلب؟",
    ])
    expect(asked).toHaveLength(0)
    expect((await chat()).flow).toMatchObject({ name: "مشكلة في طلب", active: true, step: 2 })

    await receive("٥٥٢١")
    // The choices go out as buttons, and are kept in the conversation as a numbered list.
    expect(sent[2]).toMatchObject({
      body: "ما المشكلة؟",
      choices: ["تأخّر", "ناقص", "أريد موظفًا"],
    })
    const thread = await inbox.thread(org, (await chat()).id)
    expect(thread.messages[thread.messages.length - 1].body).toContain("1. تأخّر")

    // The button's words come back as the customer's message.
    await receive("تأخّر")
    // The message after the ticket step carries the ticket's number.
    expect(sent[3].body).toBe("سجّلنا طلبكم برقم #1001 وسيتابعه الفريق.")
    expect(asked).toHaveLength(0)
    const after = await chat()
    expect(after.flow).toMatchObject({
      active: false,
      answers: [
        { label: "رقم الطلب", value: "٥٥٢١" },
        { label: "المشكلة", value: "تأخّر" },
      ],
    })
    expect(after.ticket).toMatchObject({ number: 1001 })
    const ticket = await tickets.get(org, after.ticket!.id)
    expect(ticket).toMatchObject({ subject: "تأخّر", owner: "نورة", source: "chat" })
    expect(ticket.summary).toContain("رقم الطلب: ٥٥٢١")
    // The flow's numbers: one entered, one finished, and the choice counted.
    expect((await flows.get(org, id)).stats).toMatchObject({
      entered: 1,
      finished: 1,
      answers: { المشكلة: { تأخّر: 1 } },
    })
    // The same word again within the day does not start it over: the AI answers.
    await receive("مشكلة ثانية")
    expect(asked).toHaveLength(1)
  })

  it("takes a choice by its number or inside a sentence, branches, and hands over", async () => {
    await on()
    await receive("شكوى")
    await receive("A-77")
    await receive("3")
    expect(sent[sent.length - 1].body).toBe("سيتواصل معكم أحد أفراد الفريق.")
    const after = await chat()
    expect(after.status).toBe("handoff")
    expect(after.flow).toMatchObject({ active: false })
    // The branch skipped the ticket.
    expect(after.ticket).toBeNull()
  })

  it("lets the AI answer what is off the path, and steps aside after two", async () => {
    await on()
    await receive("مشكلة")
    await receive("5521")
    await receive("كم سعر الباقة؟")
    // Not a choice: the AI answered, and the flow kept its place.
    expect(asked).toHaveLength(1)
    expect((await chat()).flow).toMatchObject({ active: true, step: 3 })
    await receive("ناقص")
    expect((await chat()).flow).toMatchObject({ active: false })
    expect((await chat()).ticket).not.toBeNull()

    await receive("مشكلة", "966551230002")
    await receive("1", "966551230002")
    await receive("وين فرعكم؟", "966551230002")
    await receive("وكم سعر التوصيل؟", "966551230002")
    expect((await chat("966551230002")).flow).toMatchObject({ active: false })
    expect(asked.length).toBeGreaterThanOrEqual(3)
  })

  it("greets a new conversation once, and ends when a person answers", async () => {
    await on(
      flowInputSchema.parse({
        name: "ترحيب",
        trigger: { type: "new_chat" },
        steps: [
          {
            id: "menu",
            type: "choice",
            text: "أهلًا بكم، كيف نخدمكم؟",
            options: [{ label: "طلب جديد" }, { label: "اشتراكي" }, { label: "مشكلة في طلب" }],
          },
          { id: "lead", type: "lead" },
          { id: "bye", type: "message", text: "شكرًا لكم." },
        ],
      })
    )
    await receive("السلام عليكم")
    expect(sent[0]).toMatchObject({ choices: ["طلب جديد", "اشتراكي", "مشكلة في طلب"] })
    const open = await chat()
    expect(open.flow).toMatchObject({ name: "ترحيب", active: true })
    // An employee answers: the flow is over, and the customer's next words go to nobody's menu.
    await inbox.reply(org, open.id, "أهلًا، معكم ريم.", user)
    expect((await chat()).flow).toMatchObject({ active: false })
    await receive("طلب جديد")
    expect(sent.filter((message) => message.choices)).toHaveLength(1)

    // Started by hand, it runs again; choosing makes the person a potential customer.
    const flowId = (await flows.list(org)).items[0].id
    await flows.start(org, open.id, flowId)
    await inbox.setAi(org, open.id, true)
    await receive("اشتراكي")
    expect(sent[sent.length - 1].body).toBe("شكرًا لكم.")
    expect((await chat()).leadId).not.toBeNull()
    await flows.start(org, open.id, flowId)
    expect((await flows.stop(org, open.id)).stopped).toBe(true)

    // A day later the channel refuses a plain message: a flow started by hand says so, and is
    // not left running with nothing said.
    now = new Date(now.getTime() + 25 * 60 * 60_000)
    await expect(flows.start(org, open.id, flowId)).rejects.toMatchObject({
      code: "WHATSAPP_WINDOW_CLOSED",
    })
    expect((await chat()).flow).toMatchObject({ active: false })
  })
})
