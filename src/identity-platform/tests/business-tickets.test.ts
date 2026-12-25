// @vitest-environment node

// Madar Business's support tickets (business/tickets.ts): a chat read as support opens a ticket
// and one read as sales does not, the website and the platform send tickets with the website
// key, and the team works a ticket to its end (the AI, Meta and the mail stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessInboxService } from "../business/inbox"
import { BusinessService } from "../business/service"
import {
  BusinessTicketsService,
  readTicketByRule,
  type TicketReading,
  type TicketReadRequest,
} from "../business/tickets"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const other = "20000000-0000-0000-0000-000000000002"
const user = "10000000-0000-0000-0000-000000000001"
const key = "mbk_0123456789abcdef01234567"
let database: PostgresDatabase
let inbox: BusinessInboxService
let tickets: BusinessTicketsService
let now = new Date("2026-12-24T10:00:00Z")
let sent: Array<{ to: string; body: string }>
let mails: Array<{ to: string; subject: string; text: string; replyTo: string | null }>
let asked: TicketReadRequest[]
let next: TicketReading | Error
const support: TicketReading = {
  intent: "support",
  subject: "الطلب لم يصل",
  summary: "العميل يقول إن طلبه رقم 5521 لم يصل منذ أسبوع.",
  category: "order",
  priority: "high",
}
const sales: TicketReading = {
  intent: "sales",
  subject: "",
  summary: "",
  category: "other",
  priority: "normal",
}

function build(withReader: boolean) {
  const business = new BusinessService(database, null, null)
  tickets = new BusinessTicketsService(database, {
    reader: withReader
      ? {
          read: async (request) => {
            asked.push(request)
            if (next instanceof Error) throw next
            return next
          },
        }
      : null,
    chat: null,
    sendEmail: async (input) => {
      mails.push(input)
    },
    appUrl: "https://app.example.sa/",
    now: () => now,
  })
  let wamid = 0
  inbox = new BusinessInboxService(database, {
    tickets,
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: null,
    send: async (_auth, _phoneNumberId, to, body) => {
      sent.push({ to, body })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    now: () => now,
  })
  tickets.setChat({
    reply: (organizationId, conversationId, text, userId) =>
      inbox.reply(organizationId, conversationId, text, userId),
    notice: (organizationId, conversationId, text) =>
      inbox.notice(organizationId, conversationId, text),
  })
}

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'reem@clinic.test', 'h', 'ريم العتيبي', now())`,
    [user]
  )
  for (const [id, name] of [
    [org, "متجر النخبة"],
    [other, "شركة أخرى"],
  ]) {
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, $2, $3, 'active', $4::jsonb)`,
      [id, name, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
    )
  }
  await database.query(
    `insert into whatsapp_merchant_connections (organization_id, send_mode, status,
       phone_number_id, waba_id)
     values ($1, 'business', 'connected', '8800', '7700')`,
    [org]
  )
  await database.query(`insert into biz_settings (organization_id, capture_key) values ($1, $2)`, [
    org,
    key,
  ])
  now = new Date("2026-12-24T10:00:00Z")
  sent = []
  mails = []
  asked = []
  next = support
  build(true)
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const receive = async (text: string, from = "966551230001") => {
  incoming += 1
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
const turnOn = () =>
  tickets.saveSettings(org, { chatAuto: true, acknowledge: true, defaultOwner: "نورة" })
const all = async () =>
  (await tickets.list(org, { status: "all", source: "all", priority: "all" })).items

describe("support tickets from the chat", () => {
  it("opens nothing until the company turns it on", async () => {
    await receive("طلبي لم يصل وعندي مشكلة")
    expect(await all()).toHaveLength(0)
    expect(asked).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it("keeps a sales conversation out of the tickets", async () => {
    await turnOn()
    next = sales
    await receive("كم سعر الباقة السنوية؟")
    expect(await all()).toHaveLength(0)
    const list = await inbox.list(org)
    expect(list.items[0].intent).toBe("sales")
    expect(list.items[0].ticket).toBeNull()
    expect(sent).toHaveLength(0)
    // Nobody was made a potential customer or a ticket by the reading alone.
    expect((await database.query(`select id from biz_leads`)).rows).toHaveLength(0)
  })

  it("opens one ticket for a support conversation and tells the customer its number", async () => {
    await turnOn()
    await receive("طلبي رقم 5521 لم يصل منذ أسبوع")
    const [ticket] = await all()
    expect(ticket).toMatchObject({
      number: 1001,
      source: "chat",
      channel: "whatsapp",
      subject: "الطلب لم يصل",
      category: "order",
      priority: "high",
      status: "new",
      owner: "نورة",
      openedBy: "ai",
      contactPhone: "966551230001",
      contactName: "سارة الحربي",
    })
    // The first answer is due four hours on (high).
    expect(ticket.dueAt).toBe("2026-12-24T14:00:00.000Z")
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toContain("#1001")
    const list = await inbox.list(org)
    expect(list.items[0]).toMatchObject({
      intent: "support",
      status: "handoff",
      ticket: { number: 1001, status: "new" },
    })

    // More from the customer is the same ticket, and is not read again.
    await receive("وأريد استرجاع المبلغ")
    expect(await all()).toHaveLength(1)
    expect(asked).toHaveLength(1)
    expect(sent).toHaveLength(1)

    // The team answers on the ticket: it goes out in the chat.
    const answered = await tickets.reply(org, ticket.id, "نعتذر منك، نراجع الطلب الآن.", user)
    expect(sent[1]).toEqual({ to: "966551230001", body: "نعتذر منك، نراجع الطلب الآن." })
    expect(answered.status).toBe("open")
    expect(answered.firstResponseAt).not.toBeNull()
    expect(answered.replyWay).toBe("chat")
    expect(answered.timeline.map((entry) => entry.kind)).toEqual([
      "customer",
      "created",
      "ai",
      "customer",
      "reply",
    ])
  })

  it("is late when nobody answers in time, and not once someone has", async () => {
    await turnOn()
    await receive("الجهاز لا يعمل")
    now = new Date("2026-12-24T15:00:00Z")
    const list = await tickets.list(org, { status: "late", source: "all", priority: "all" })
    expect(list.counts.late).toBe(1)
    expect(list.items).toHaveLength(1)
    // An answer in the conversation itself counts.
    const chat = (await inbox.list(org)).items[0]
    await receive("؟")
    await inbox.reply(org, chat.id, "نعتذر عن التأخير", user)
    expect(
      (await tickets.list(org, { status: "late", source: "all", priority: "all" })).items
    ).toHaveLength(0)
  })

  it("reopens a ticket resolved a short while ago, and opens a new one after it is closed", async () => {
    await turnOn()
    await receive("الطلب لم يصل")
    const [first] = await all()
    await tickets.patch(org, first.id, { status: "resolved" }, user)
    now = new Date("2026-12-25T10:00:00Z")
    // A thank-you does not reopen it.
    next = { ...sales, intent: "other" }
    await receive("شكرًا لكم")
    expect((await all())[0].status).toBe("resolved")
    next = support
    await receive("وصل الطلب ناقصًا")
    expect(await all()).toHaveLength(1)
    expect((await all())[0]).toMatchObject({ status: "open", resolvedAt: null })

    await tickets.patch(org, first.id, { status: "closed" }, user)
    await receive("عندي مشكلة جديدة في الفاتورة")
    const after = await all()
    expect(after).toHaveLength(2)
    expect(after[0].number).toBe(1002)
  })

  it("sorts by plain rules when there is no AI, and when the AI fails", async () => {
    expect(readTicketByRule("كم سعر الاشتراك؟").intent).toBe("sales")
    expect(readTicketByRule("السلام عليكم").intent).toBe("other")
    expect(readTicketByRule("الفاتورة فيها خطأ وانخصم المبلغ مرتين، عاجل")).toMatchObject({
      intent: "support",
      category: "billing",
      priority: "urgent",
    })
    await turnOn()
    next = new Error("down")
    await receive("التطبيق لا يعمل عندي")
    expect((await all())[0]).toMatchObject({ category: "technical", openedBy: "rule" })

    build(false)
    await receive("السلام عليكم", "966551230002")
    await receive("كم سعر الباقة؟", "966551230003")
    expect(await all()).toHaveLength(1)
  })

  it("lets a person open the ticket from the conversation", async () => {
    next = sales
    await receive("أبغى أغيّر موعد التوصيل")
    const chat = (await inbox.list(org)).items[0]
    const opened = await tickets.openForConversation(org, chat.id, user)
    expect(opened).toMatchObject({ source: "chat", openedBy: "agent", number: 1001 })
    // Asked twice, it is the same ticket.
    expect((await tickets.openForConversation(org, chat.id, user)).id).toBe(opened.id)
    // No number was sent to the customer for a ticket a person opened.
    expect(sent).toHaveLength(0)
  })
})

describe("support tickets from the website and the platform", () => {
  it("takes a website ticket with the key, once, and makes no potential customer of it", async () => {
    next = { ...support, category: "billing", priority: "urgent", summary: "خُصم المبلغ مرتين." }
    const body = {
      name: "خالد المطيري",
      email: "Khaled@Example.com",
      phone: "0551234567",
      subject: "خصم مرتين",
      message: "تم خصم المبلغ مرتين من بطاقتي عند الدفع.",
      page: "https://shop.example/help",
      order_id: "A-778",
    }
    const saved = await tickets.submit(key, body)
    expect(saved).toMatchObject({ number: 1001, created: true })
    expect(await tickets.submit(key, body)).toMatchObject({ number: 1001, created: false })
    await tickets.idle()
    const ticket = await tickets.get(org, saved!.id)
    expect(ticket).toMatchObject({
      source: "website",
      openedBy: "customer",
      contactEmail: "khaled@example.com",
      category: "billing",
      priority: "urgent",
      summary: "خُصم المبلغ مرتين.",
      page: "https://shop.example/help",
      orderRef: "A-778",
      replyWay: "email",
    })
    expect(ticket.dueAt).toBe("2026-12-24T11:00:00.000Z")
    expect(ticket.timeline[0]).toMatchObject({ kind: "customer", body: body.message })
    expect((await database.query(`select id from biz_leads`)).rows).toHaveLength(0)

    // The answer goes by email, and the customer's own answer comes back to the employee.
    const answered = await tickets.reply(org, ticket.id, "تمت إعادة المبلغ.", user)
    const toCustomer = mails.filter((mail) => mail.to === "khaled@example.com")
    expect(toCustomer).toHaveLength(1)
    expect(toCustomer[0]).toMatchObject({ replyTo: "reem@clinic.test" })
    expect(toCustomer[0].subject).toContain("#1001")
    expect(answered.timeline.at(-1)).toMatchObject({ kind: "reply", via: "email" })
    expect(answered.status).toBe("open")
  })

  it("flags a platform ticket as the platform's, and ties it to the customer already known", async () => {
    const business = new BusinessService(database, null, null)
    const leadId = await business.captureChat(org, { name: "منى", phone: "966551112222" })
    const saved = await tickets.submit(key, {
      ticket_source: "platform",
      customer_id: "U-91",
      phone: "0551112222",
      message: "لا أستطيع الدخول إلى حسابي",
    })
    const ticket = await tickets.get(org, saved!.id)
    expect(ticket).toMatchObject({
      source: "platform",
      customerRef: "U-91",
      leadId,
      subject: "لا أستطيع الدخول إلى حسابي",
      replyWay: "manual",
    })
    const list = await tickets.list(org, { status: "active", source: "platform", priority: "all" })
    expect(list.items).toHaveLength(1)
    expect(list.sources).toMatchObject({ all: 1, platform: 1, website: 0, chat: 0 })
    // The numbers by door count what the chosen status shows: a closed ticket leaves them.
    await tickets.patch(org, list.items[0].id, { status: "closed" }, user)
    const after = await tickets.list(org, { status: "active", source: "all", priority: "all" })
    expect(after.sources).toMatchObject({ all: 0, platform: 0 })
    expect(after.total).toBe(1)
    expect(after.counts.done).toBe(1)
    const ended = await tickets.list(org, { status: "done", source: "all", priority: "all" })
    expect(ended.items).toHaveLength(1)
    expect(ended.sources).toMatchObject({ all: 1, platform: 1 })
  })

  it("refuses an unknown key and an empty ticket", async () => {
    expect(await tickets.submit("mbk_ffffffffffffffffffffffff", { message: "مشكلة" })).toBeNull()
    await expect(tickets.submit(key, { name: "x" })).rejects.toMatchObject({
      code: "BUSINESS_TICKET_EMPTY",
    })
  })
})

describe("working a ticket", () => {
  it("is written down by hand, handed over, noted and resolved, inside its own company", async () => {
    const made = await tickets.create(
      org,
      {
        subject: "العميل اتصل: الفاتورة لم تصله",
        details: "طلب إرسالها على البريد.",
        contactName: "أحمد",
        contactPhone: "0559998888",
        contactEmail: "",
        category: "billing",
        priority: "low",
        owner: null,
      },
      user
    )
    expect(made).toMatchObject({ source: "manual", number: 1001, status: "new", owner: null })
    await tickets.note(org, made.id, "أرسلتها الآن", user)
    const moved = await tickets.patch(
      org,
      made.id,
      { owner: "فهد", priority: "urgent", status: "resolved" },
      user
    )
    expect(moved).toMatchObject({ owner: "فهد", priority: "urgent", status: "resolved" })
    expect(moved.resolvedAt).not.toBeNull()
    expect(moved.timeline.map((entry) => entry.kind)).toEqual([
      "created",
      "note",
      "note",
      "status",
      "priority",
      "assign",
    ])
    expect(moved.timeline[2].author).toBe("ريم العتيبي")
    await expect(tickets.get(other, made.id)).rejects.toMatchObject({ status: 404 })
    expect(
      (await tickets.list(other, { status: "all", source: "all", priority: "all" })).items
    ).toHaveLength(0)
  })
})

describe("telling the team about a new ticket", () => {
  it("emails the team once per ticket that came in by itself, with the way to it", async () => {
    await turnOn()
    await receive("طلبي رقم 5521 لم يصل منذ أسبوع")
    await tickets.idle()
    // Nobody wrote addresses down: everyone on the team (here, the owner).
    expect(mails).toHaveLength(1)
    expect(mails[0].to).toBe("reem@clinic.test")
    expect(mails[0].subject).toBe("تذكرة جديدة #1001: الطلب لم يصل")
    expect(mails[0].text).toContain("من واتساب")
    expect(mails[0].text).toContain("الأولوية: مرتفعة")
    expect(mails[0].text).toContain("الموظف المسؤول: نورة")
    const [ticket] = await all()
    expect(mails[0].text).toContain(`https://app.example.sa/business/tickets/${ticket.id}/`)

    // A second message on the same ticket tells nobody again.
    await receive("هل من جديد؟")
    await tickets.idle()
    expect(mails).toHaveLength(1)
    expect((await tickets.fresh(org)).items).toMatchObject([
      { id: ticket.id, number: 1001, source: "chat", channel: "whatsapp" },
    ])
    expect((await tickets.fresh(other)).items).toHaveLength(0)
  })

  it("writes to the addresses the company chose, and to nobody once switched off", async () => {
    const saved = await tickets.saveSettings(org, {
      chatAuto: false,
      acknowledge: true,
      defaultOwner: null,
      alertTeam: true,
      alertEmails: "Support@Shop.sa، fahd@shop.sa not-an-address support@shop.sa",
    })
    expect(saved).toMatchObject({ alertTeam: true, alertEmails: "support@shop.sa, fahd@shop.sa" })
    await tickets.submit(key, { name: "خالد", email: "khaled@example.com", message: "لم يصل طلبي" })
    await tickets.idle()
    expect(mails.map((mail) => mail.to).sort()).toEqual(["fahd@shop.sa", "support@shop.sa"])
    expect(mails[0].text).toContain("من الموقع")

    // A ticket the team wrote down itself tells nobody.
    await tickets.create(
      org,
      {
        subject: "اتصال هاتفي",
        details: "",
        contactName: "",
        contactPhone: "",
        contactEmail: "",
        category: "other",
        priority: "normal",
        owner: null,
      },
      user
    )
    await tickets.idle()
    expect(mails).toHaveLength(2)
    // It leaves the list of untouched tickets once someone takes it up.
    const fresh = await tickets.fresh(org)
    expect(fresh.items).toHaveLength(2)
    await tickets.patch(org, fresh.items[0].id, { status: "open" }, user)
    expect((await tickets.fresh(org)).items).toHaveLength(1)

    mails = []
    await tickets.saveSettings(org, {
      chatAuto: false,
      acknowledge: true,
      defaultOwner: null,
      alertTeam: false,
      alertEmails: "support@shop.sa",
    })
    await tickets.submit(key, { name: "منى", phone: "0551112222", message: "الفاتورة خاطئة" })
    await tickets.idle()
    expect(mails).toHaveLength(0)
  })
})
