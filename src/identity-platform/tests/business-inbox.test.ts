// @vitest-environment node

// Madar Business's conversations inbox (business/inbox.ts): a WhatsApp message lands in a
// conversation and makes a potential customer, the AI answers when the company turned it on,
// hands over when it should, and a person on the team takes over (the AI and Meta stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessInboxService, type ReplyRequest, type WrittenReply } from "../business/inbox"
import { BusinessService } from "../business/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const shop = "20000000-0000-0000-0000-000000000002"
const user = "10000000-0000-0000-0000-000000000001"
let database: PostgresDatabase
let inbox: BusinessInboxService
let now = new Date("2026-12-22T10:00:00Z")
let sent: Array<{ to: string; body: string }>
let asked: ReplyRequest[]
let next: WrittenReply | Error
// WhatsApp's media store, stood in for: what was uploaded and what was sent from it.
let stored: Map<string, { bytes: Buffer; mimeType: string }>
let files: Array<{ to: string; kind: string; mediaId: string; caption?: string | null }>

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@clinic.test', 'h', 'ريم العتيبي', now())`,
    [user]
  )
  for (const [id, name, settings] of [
    [org, "عيادة النخبة", { advertisingEnabled: true, edition: "business" }],
    [shop, "محل", { posEnabled: true }],
  ] as const) {
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, $2, $3, 'active', $4::jsonb)`,
      [id, name, user, JSON.stringify(settings)]
    )
  }
  for (const [organizationId, phoneNumberId] of [
    [org, "8800"],
    [shop, "9900"],
  ]) {
    await database.query(
      `insert into whatsapp_merchant_connections (organization_id, send_mode, status,
         phone_number_id, waba_id)
       values ($1, 'business', 'connected', $2, '7700')`,
      [organizationId, phoneNumberId]
    )
  }
  now = new Date("2026-12-22T10:00:00Z")
  sent = []
  asked = []
  stored = new Map([["meta.in.1", { bytes: Buffer.from("a picture"), mimeType: "image/jpeg" }]])
  files = []
  next = { reply: "أهلًا بك، نعمل من 9 صباحًا إلى 9 مساءً.", handoff: false }
  const business = new BusinessService(database, null, null)
  let wamid = 0
  inbox = new BusinessInboxService(database, {
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: {
      write: async (request) => {
        asked.push(request)
        if (next instanceof Error) throw next
        return next
      },
    },
    send: async (_auth, _phoneNumberId, to, body) => {
      sent.push({ to, body })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    media: {
      upload: async (_auth, _phoneNumberId, file) => {
        const id = `meta.up.${stored.size}`
        stored.set(id, { bytes: file.bytes, mimeType: file.mimeType })
        return id
      },
      send: async (_auth, _phoneNumberId, message) => {
        files.push(message)
        wamid += 1
        return `wamid.out.${wamid}`
      },
      download: async (_auth, mediaId) => {
        const file = stored.get(mediaId)
        if (!file) throw new Error("gone")
        return file
      },
    },
    now: () => now,
  })
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const message = (
  text: string | null,
  from = "966551230001",
  phoneNumberId = "8800",
  id?: string
) => {
  incoming += 1
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: from, profile: { name: "سارة الحربي" } }],
              messages: [
                text === null
                  ? { id: id ?? `wamid.in.${incoming}`, from, type: "image" }
                  : { id: id ?? `wamid.in.${incoming}`, from, type: "text", text: { body: text } },
              ],
            },
          },
        ],
      },
    ],
  }
}
const receive = async (...args: Parameters<typeof message>) => {
  await inbox.handleWebhook(message(...args))
  await inbox.idle()
}
const save = (enabled: boolean) =>
  inbox.saveSettings(
    org,
    {
      enabled,
      businessInfo: "عيادة أسنان في الرياض. الدوام من 9 صباحًا إلى 9 مساءً. الكشف 150 ريالًا.",
      instructions: "رحّب بالعميل باسمه.",
    },
    user
  )

describe("BusinessInboxService", () => {
  it("keeps every conversation, and makes the person a potential customer only when asked", async () => {
    // The AI is off until the company turns it on.
    await receive("السلام عليكم، كم سعر الكشف؟")
    expect(sent).toEqual([])
    expect(asked).toEqual([])

    const listed = await inbox.list(org)
    expect(listed.counts).toEqual({ all: 1, waiting: 0, unread: 1 })
    expect(listed.items[0]).toMatchObject({
      phone: "966551230001",
      name: "سارة الحربي",
      unread: 1,
      lastText: "السلام عليكم، كم سعر الكشف؟",
      status: "open",
    })
    expect(listed.items[0].replyUntil).not.toBeNull()
    // Writing in does not make someone a potential customer.
    expect(listed.items[0].leadId).toBeNull()
    expect((await database.query(`select id from biz_leads`)).rows).toHaveLength(0)
    // The team adds them from the conversation; a second press adds nothing more.
    const added = await inbox.addLead(org, listed.items[0].id)
    expect(added.leadId).not.toBeNull()
    expect((await inbox.addLead(org, listed.items[0].id)).leadId).toBe(added.leadId)
    const lead = await database.query<{ full_name: string; origin: string; phone: string }>(
      `select full_name, origin, phone from biz_leads where id = $1`,
      [added.leadId]
    )
    expect(lead.rows[0]).toMatchObject({ full_name: "سارة الحربي", origin: "whatsapp" })
    // Not another company's conversation to add.
    await expect(inbox.addLead(shop, listed.items[0].id)).rejects.toMatchObject({
      code: "BUSINESS_NOT_FOUND",
    })

    // Meta sending the same message again adds nothing, and a second message joins the first.
    await receive("السلام عليكم، كم سعر الكشف؟", "966551230001", "8800", "wamid.same")
    await receive("السلام عليكم، كم سعر الكشف؟", "966551230001", "8800", "wamid.same")
    const thread = await inbox.thread(org, listed.items[0].id)
    expect(thread.messages.map((entry) => entry.direction)).toEqual(["in", "in"])
    expect((await inbox.list(org)).counts.unread).toBe(0)
    expect((await database.query(`select id from biz_leads`)).rows).toHaveLength(1)

    // A Madar One shop's number is not part of this.
    await receive("مرحبا", "966551230009", "9900")
    expect((await inbox.list(shop)).items).toEqual([])
  })

  it("answers with the AI from what the company wrote, and hands over when it should", async () => {
    await expect(
      inbox.saveSettings(org, { enabled: true, businessInfo: "", instructions: "" }, user)
    ).rejects.toMatchObject({ code: "BUSINESS_AGENT_NEEDS_INFO" })
    expect(await save(true)).toMatchObject({ enabled: true, connected: true, aiAvailable: true })

    await receive("كم سعر الكشف؟")
    expect(sent).toEqual([{ to: "966551230001", body: "أهلًا بك، نعمل من 9 صباحًا إلى 9 مساءً." }])
    // The AI was given the company's own words and the conversation.
    expect(asked[0]).toMatchObject({
      companyName: "عيادة النخبة",
      customerName: "سارة الحربي",
      instructions: "رحّب بالعميل باسمه.",
      history: [{ from: "customer", text: "كم سعر الكشف؟" }],
    })
    expect(asked[0].businessInfo).toContain("150 ريالًا")
    const [chat] = (await inbox.list(org)).items
    let thread = await inbox.thread(org, chat.id)
    expect(thread.messages.map((entry) => [entry.sender, entry.direction])).toEqual([
      ["customer", "in"],
      ["ai", "out"],
    ])

    // A question it must not answer: it says so and steps back.
    next = { reply: "سأحوّل سؤالك للطبيب ليرد عليك قريبًا.", handoff: true }
    await receive("عندي ألم في ضرسي، وش آخذ دواء؟")
    thread = await inbox.thread(org, chat.id)
    expect(thread).toMatchObject({ status: "handoff", aiEnabled: true })
    expect(sent).toHaveLength(2)
    expect((await inbox.list(org, "waiting")).items).toHaveLength(1)
    // While the customer waits for a person, the AI still answers what the company wrote the
    // answer to, and the conversation stays waiting.
    next = { reply: "الكشف 150 ريالًا.", handoff: false }
    await receive("وكم سعر الكشف؟")
    expect(asked[2].waitingForPerson).toBe(true)
    expect(sent.at(-1)).toEqual({ to: "966551230001", body: "الكشف 150 ريالًا." })
    expect((await inbox.thread(org, chat.id)).status).toBe("handoff")
    // What it can't answer it leaves to the person, without saying so a second time.
    next = { reply: "سأحوّل سؤالك للفريق.", handoff: true }
    await receive("وش أفضل مسكّن؟")
    expect(sent).toHaveLength(3)
    expect(asked).toHaveLength(4)
    expect(asked[3].waitingToldLately).toBe(true)
    // ...but not silence without end: a while later, still waiting, one short line.
    now = new Date(now.getTime() + 11 * 60_000)
    next = { reply: "وصلت رسالتك، وسيرد عليك أحد أفراد الفريق.", handoff: true }
    await receive("ألو؟")
    expect(asked[4].waitingToldLately).toBe(false)
    expect(sent).toHaveLength(4)
    await receive("؟")
    expect(sent).toHaveLength(4)
    expect((await inbox.thread(org, chat.id)).status).toBe("handoff")

    // A person takes over, by name. Meta's word on the message is kept.
    thread = await inbox.reply(org, chat.id, "تفضّلي بزيارتنا غدًا الساعة 5.", user)
    expect(thread.messages.at(-1)).toMatchObject({
      sender: "agent",
      senderName: "ريم العتيبي",
      body: "تفضّلي بزيارتنا غدًا الساعة 5.",
    })
    expect(thread).toMatchObject({ status: "open", aiEnabled: false })
    await inbox.handleWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: "wamid.out.5", status: "read" }] } }] }],
    })
    expect((await inbox.thread(org, chat.id)).messages.at(-1)?.status).toBe("read")
    // The person answered: the AI is quiet here from now on.
    await receive("تمام")
    expect(asked).toHaveLength(6)

    // Given back to the AI, it answers again.
    await inbox.setAi(org, chat.id, true)
    next = { reply: "بكل سرور.", handoff: false }
    await receive("شكرًا")
    expect(sent.at(-1)).toEqual({ to: "966551230001", body: "بكل سرور." })
  })

  it("leaves a picture to a person, survives the AI failing, and respects the 24 hours", async () => {
    await save(true)
    // A picture: nobody guesses what it shows.
    await receive(null)
    let [chat] = (await inbox.list(org)).items
    expect(chat).toMatchObject({ status: "handoff", lastText: "[image]" })
    expect(sent).toEqual([])

    // The AI being down loses nothing: the message is there for a person.
    await inbox.setAi(org, chat.id, true)
    next = new Error("overloaded")
    await receive("هل عندكم تقويم أسنان؟")
    ;[chat] = (await inbox.list(org)).items
    expect(chat.lastText).toBe("هل عندكم تقويم أسنان؟")
    expect(sent).toEqual([])

    // A day later the window is closed: WhatsApp would refuse, so Madar does first.
    now = new Date("2026-12-23T10:30:00Z")
    expect((await inbox.thread(org, chat.id)).replyUntil).toBeNull()
    await expect(inbox.reply(org, chat.id, "نعم متوفر.", user)).rejects.toMatchObject({
      code: "WHATSAPP_WINDOW_CLOSED",
    })
    // The person writes again: open for another day.
    await receive("؟")
    expect((await inbox.reply(org, chat.id, "نعم متوفر.", user)).messages.at(-1)?.body).toBe(
      "نعم متوفر."
    )
    // Another company cannot read or answer it.
    await expect(inbox.thread(shop, chat.id)).rejects.toMatchObject({ code: "BUSINESS_NOT_FOUND" })
  })

  it("shows the pictures and files people send, and sends the team's own", async () => {
    await save(true)
    // A picture with a line under it, as WhatsApp sends it.
    await inbox.handleWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "8800" },
                contacts: [{ wa_id: "966551230001", profile: { name: "سارة الحربي" } }],
                messages: [
                  {
                    id: "wamid.pic",
                    from: "966551230001",
                    type: "image",
                    image: { id: "meta.in.1", mime_type: "image/jpeg", caption: "هذي الأشعة" },
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    await inbox.idle()
    const [chat] = (await inbox.list(org)).items
    // A person looks at a picture: the AI does not guess.
    expect(chat).toMatchObject({ status: "handoff", lastText: "هذي الأشعة" })
    expect(sent).toEqual([])
    let thread = await inbox.thread(org, chat.id)
    expect(thread.messages[0]).toMatchObject({
      body: "هذي الأشعة",
      media: { kind: "image", mime: "image/jpeg", name: null },
    })
    const shown = await inbox.mediaOf(org, chat.id, thread.messages[0].id)
    expect(Buffer.from(shown.content, "base64").toString()).toBe("a picture")
    // Not another company's to open.
    await expect(inbox.mediaOf(shop, chat.id, thread.messages[0].id)).rejects.toMatchObject({
      code: "BUSINESS_NOT_FOUND",
    })

    // The team sends a file back, with a line under it.
    thread = await inbox.attach(
      org,
      chat.id,
      {
        name: "عرض السعر.pdf",
        mime: "application/pdf",
        data: Buffer.from("the offer").toString("base64"),
        caption: "تفضّلي عرض السعر",
      },
      user
    )
    expect(files).toEqual([
      expect.objectContaining({
        to: "966551230001",
        kind: "document",
        caption: "تفضّلي عرض السعر",
        filename: "عرض السعر.pdf",
      }),
    ])
    expect(thread.messages.at(-1)).toMatchObject({
      sender: "agent",
      senderName: "ريم العتيبي",
      body: "تفضّلي عرض السعر",
      media: { kind: "document", name: "عرض السعر.pdf" },
    })
    expect(thread).toMatchObject({ status: "open", aiEnabled: false, lastText: "تفضّلي عرض السعر" })
    const back = await inbox.mediaOf(org, chat.id, thread.messages.at(-1)!.id)
    expect(Buffer.from(back.content, "base64").toString()).toBe("the offer")

    // What WhatsApp would refuse is refused here first, and so is a file after the 24 hours.
    await expect(
      inbox.attach(
        org,
        chat.id,
        { name: "a.exe", mime: "application/x-msdownload", data: "AA==" },
        user
      )
    ).rejects.toMatchObject({ code: "BUSINESS_INBOX_FILE_TYPE" })
    now = new Date("2026-12-23T10:30:00Z")
    await expect(
      inbox.attach(org, chat.id, { name: "a.png", mime: "image/png", data: "AA==" }, user)
    ).rejects.toMatchObject({ code: "WHATSAPP_WINDOW_CLOSED" })
  })
})
