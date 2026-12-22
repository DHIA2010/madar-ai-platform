import { randomUUID } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { GraphAuth } from "../whatsapp/cloud-api"
import { sendDirectMessage } from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"

// Madar Business: the conversations inbox. A person writes to the company's own WhatsApp
// number; the message lands here, the person becomes a potential customer, and -- when the
// company turned it on -- an AI answers from what the company wrote about itself. It hands over
// to a person when it does not know, when the person asks for one, or when the question is one
// it must not answer (a diagnosis, a legal or financial opinion).
//
// WhatsApp lets a business answer freely for 24 hours after the person's last message; an
// answer here is always inside that window, because it is an answer.

const WINDOW_MS = 24 * 60 * 60_000
// What the AI is shown of the conversation.
const HISTORY = 24
// A conversation the AI keeps answering without end (another bot on the other side) stops here.
const AI_REPLIES_A_DAY = 40

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_NOT_FOUND", "Not found.", 404)
const iso = (value: unknown) =>
  value ? new Date(value as string | Date).toISOString() : (null as string | null)

type Row = Record<string, unknown>

export const inboxSettingsSchema = z.object({
  enabled: z.boolean(),
  businessInfo: z.string().trim().max(12_000),
  instructions: z.string().trim().max(3_000),
})
export const inboxReplySchema = z.object({ text: z.string().trim().min(1).max(3_500) })
export const inboxAiSchema = z.object({ on: z.boolean() })

// ---- the AI, behind an interface so tests can stand in for it ----

export interface ReplyRequest {
  companyName: string
  businessInfo: string
  instructions: string
  customerName: string | null
  // Oldest first.
  history: Array<{ from: "customer" | "company"; text: string }>
}
export interface WrittenReply {
  reply: string
  // The AI steps back: a person should take this conversation.
  handoff: boolean
}
export interface ReplyWriter {
  write(request: ReplyRequest): Promise<WrittenReply>
}

const replySchema = z.object({ reply: z.string(), handoff: z.boolean() })

export class ClaudeReplyWriter implements ReplyWriter {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async write(request: ReplyRequest): Promise<WrittenReply> {
    const system = `أنت موظف خدمة العملاء لدى «${request.companyName}»، ترد على رسائل العملاء في واتساب.

ما تعرفه عن المنشأة (هذا مصدرك الوحيد للمعلومات):
${request.businessInfo || "لم تكتب المنشأة معلوماتها بعد."}

${request.instructions ? `تعليمات المنشأة لك:\n${request.instructions}\n` : ""}
قواعدك:
- أجب من المعلومات أعلاه فقط. لا تخترع سعرًا ولا موعدًا ولا خدمة ولا عنوانًا غير مكتوب.
- إن سُئلت عما لا تعرفه، قل بلطف أنك ستحوّل السؤال لأحد أفراد الفريق ليرد قريبًا، واجعل handoff = true.
- إن طلب العميل التحدث مع موظف أو إنسان، أو كان غاضبًا أو يشتكي، فاعتذر بلطف وأخبره أن أحد أفراد الفريق سيتواصل معه، واجعل handoff = true.
- لا تقدّم تشخيصًا طبيًا ولا وصف علاج ولا رأيًا قانونيًا أو ماليًا، مهما كان السؤال. اعرض حجز موعد أو تحويله لمختص، واجعل handoff = true.
- إن أراد العميل الحجز أو الشراء أو عرض سعر: اجمع منه ما يلزم (الاسم، الخدمة، الوقت المناسب) في رسالة واحدة قصيرة، ثم اجعل handoff = true ليؤكد الفريق.
- اكتب كما يكتب الناس في واتساب: رسالة قصيرة وواضحة، بلا عناوين ولا نقاط كثيرة ولا رموز تنسيق.
- رد بلغة العميل ولهجته (عربي أو إنجليزي).
- لا تذكر أنك برنامج إلا إن سُئلت مباشرة، وحينها قل أنك المساعد الآلي للمنشأة.
- handoff = false ما دمت تجيب إجابة كاملة من المعلومات.

اكتب reply (نص الرسالة التي تُرسل للعميل) و handoff.`
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 700,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort: "low", format: betaZodOutputFormat(replySchema) },
      messages: [
        {
          role: "user",
          content: `المحادثة حتى الآن${request.customerName ? ` (العميل: ${request.customerName})` : ""}، الأقدم أولًا:\n\n${request.history
            .map((line) => `${line.from === "customer" ? "العميل" : "المنشأة"}: ${line.text}`)
            .join("\n")}\n\nاكتب رد المنشأة التالي.`,
        },
      ],
    })
    if (!response.parsed_output) {
      throw new Error(`Reply writing failed (stop_reason: ${response.stop_reason}).`)
    }
    return {
      reply: response.parsed_output.reply.trim().slice(0, 3_500),
      handoff: response.parsed_output.handoff,
    }
  }
}

// ---- the service ----

interface Sending {
  auth: GraphAuth
  phoneNumberId: string
}

export interface InboxDeps {
  // The company's own connected number (null: not connected).
  sendingContext(organizationId: string): Promise<Sending | null>
  // The inbox is Madar Business's.
  isBusiness(organizationId: string): Promise<boolean>
  // Saves the person as a potential customer; answers its id.
  captureLead(
    organizationId: string,
    person: { name: string | null; phone: string }
  ): Promise<string | null>
  writer: ReplyWriter | null
  send?: (auth: GraphAuth, phoneNumberId: string, to: string, body: string) => Promise<string>
  now?: () => Date
}

export class BusinessInboxService {
  private readonly send: NonNullable<InboxDeps["send"]>
  private readonly now: () => Date
  // The conversations an answer is being written for, so two messages in a row get one answer.
  private readonly answering = new Map<string, Promise<void>>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: InboxDeps
  ) {
    this.send =
      deps.send ??
      ((auth, phoneNumberId, to, body) => sendDirectMessage(auth, phoneNumberId, { to, body }))
    this.now = deps.now ?? (() => new Date())
  }

  // A time for the next message that is always after the last one's, so two messages kept in
  // the same instant (a question and its answer) still read in the order they happened.
  private lastStamp = 0
  private stamp() {
    this.lastStamp = Math.max(this.now().getTime(), this.lastStamp + 1)
    return new Date(this.lastStamp)
  }

  // Every answer still being written: awaited by the tests, and by nothing else.
  async idle() {
    await Promise.all([...this.answering.values()])
  }

  // ---- Settings ----

  async settings(organizationId: string) {
    const found = await this.db.query<Row>(
      `select enabled, business_info, instructions from biz_agent_settings
       where organization_id = $1`,
      [organizationId]
    )
    const row = found.rows[0]
    const sending = await this.deps.sendingContext(organizationId).catch(() => null)
    return {
      enabled: row?.enabled === true,
      businessInfo: String(row?.business_info ?? ""),
      instructions: String(row?.instructions ?? ""),
      // The company's WhatsApp number is connected.
      connected: sending !== null,
      // The server can reach the AI.
      aiAvailable: this.deps.writer !== null,
    }
  }

  async saveSettings(
    organizationId: string,
    input: z.infer<typeof inboxSettingsSchema>,
    userId: string
  ) {
    if (input.enabled && input.businessInfo.length < 20) {
      throw refuse(
        "BUSINESS_AGENT_NEEDS_INFO",
        "Write what the AI should know about the business before turning it on.",
        400
      )
    }
    const known = await this.db.query(
      `select organization_id from biz_agent_settings where organization_id = $1`,
      [organizationId]
    )
    if (known.rows[0]) {
      await this.db.query(
        `update biz_agent_settings set enabled = $2, business_info = $3, instructions = $4,
           updated_by = $5, updated_at = now()
         where organization_id = $1`,
        [organizationId, input.enabled, input.businessInfo, input.instructions, userId]
      )
    } else {
      await this.db.query(
        `insert into biz_agent_settings (organization_id, enabled, business_info, instructions,
           updated_by)
         values ($1, $2, $3, $4, $5)`,
        [organizationId, input.enabled, input.businessInfo, input.instructions, userId]
      )
    }
    return this.settings(organizationId)
  }

  // ---- Reading ----

  private view(row: Row) {
    const lastInbound = row.last_inbound_at ? new Date(row.last_inbound_at as string) : null
    return {
      id: String(row.id),
      channel: String(row.channel),
      phone: String(row.contact_key),
      name: row.contact_name ? String(row.contact_name) : null,
      leadId: row.lead_id ? String(row.lead_id) : null,
      status: String(row.status),
      aiEnabled: row.ai_enabled === true,
      unread: Number(row.unread ?? 0),
      lastText: row.last_text ? String(row.last_text) : null,
      lastMessageAt: iso(row.last_message_at) as string,
      // Until when the company can still answer freely (null: the window is closed).
      replyUntil:
        lastInbound && lastInbound.getTime() + WINDOW_MS > this.now().getTime()
          ? new Date(lastInbound.getTime() + WINDOW_MS).toISOString()
          : null,
    }
  }

  async list(organizationId: string, filter: "all" | "waiting" | "unread" = "all") {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1
       order by last_message_at desc limit 300`,
      [organizationId]
    )
    const all = found.rows.map((row) => this.view(row))
    return {
      counts: {
        all: all.length,
        waiting: all.filter((entry) => entry.status === "handoff").length,
        unread: all.filter((entry) => entry.unread > 0).length,
      },
      items: all.filter((entry) =>
        filter === "waiting"
          ? entry.status === "handoff"
          : filter === "unread"
            ? entry.unread > 0
            : true
      ),
    }
  }

  private async conversation(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  // The conversation with its messages, oldest first. Opening it marks it read.
  async thread(organizationId: string, id: string) {
    const row = await this.conversation(organizationId, id)
    if (Number(row.unread ?? 0) > 0) {
      await this.db.query(
        `update biz_conversations set unread = 0 where organization_id = $1 and id = $2`,
        [organizationId, id]
      )
      row.unread = 0
    }
    const messages = await this.db.query<Row>(
      `select id, direction, sender, sender_name, body, status, error, created_at
       from biz_messages where conversation_id = $1 order by created_at desc limit 300`,
      [id]
    )
    return {
      ...this.view(row),
      messages: messages.rows.reverse().map((message) => ({
        id: String(message.id),
        direction: String(message.direction),
        sender: String(message.sender),
        senderName: message.sender_name ? String(message.sender_name) : null,
        body: String(message.body),
        status: String(message.status),
        error: message.error ? String(message.error) : null,
        at: iso(message.created_at) as string,
      })),
    }
  }

  // ---- Writing ----

  private async push(
    organizationId: string,
    conversationId: string,
    message: {
      direction: "in" | "out"
      sender: "customer" | "ai" | "agent"
      senderName?: string | null
      body: string
      externalId?: string | null
      status?: string
    }
  ) {
    await this.db.query(
      `insert into biz_messages (id, organization_id, conversation_id, direction, sender,
         sender_name, body, external_id, status, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        randomUUID(),
        organizationId,
        conversationId,
        message.direction,
        message.sender,
        message.senderName ?? null,
        message.body,
        message.externalId ?? null,
        message.status ?? (message.direction === "in" ? "received" : "sent"),
        this.stamp(),
      ]
    )
  }

  private async deliver(organizationId: string, row: Row, text: string) {
    const sending = await this.deps.sendingContext(organizationId)
    if (!sending) {
      throw refuse("WHATSAPP_NOT_CONNECTED", "The business number is not connected.")
    }
    const lastInbound = row.last_inbound_at ? new Date(row.last_inbound_at as string) : null
    if (!lastInbound || lastInbound.getTime() + WINDOW_MS <= this.now().getTime()) {
      throw refuse(
        "WHATSAPP_WINDOW_CLOSED",
        "More than 24 hours since the customer's last message: WhatsApp only allows a template now."
      )
    }
    return this.send(sending.auth, sending.phoneNumberId, String(row.contact_key), text)
  }

  // A person on the team answers. The AI steps back from that conversation.
  async reply(organizationId: string, id: string, text: string, userId: string) {
    const row = await this.conversation(organizationId, id)
    const externalId = await this.deliver(organizationId, row, text)
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    await this.push(organizationId, id, {
      direction: "out",
      sender: "agent",
      senderName: user.rows[0]?.full_name?.trim().slice(0, 120) || null,
      body: text,
      externalId,
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4, ai_enabled = false,
         status = 'open', unread = 0
       where organization_id = $1 and id = $2`,
      [organizationId, id, text.slice(0, 300), this.now()]
    )
    return this.thread(organizationId, id)
  }

  // Lets the AI answer this conversation again, or stops it.
  async setAi(organizationId: string, id: string, on: boolean) {
    await this.conversation(organizationId, id)
    await this.db.query(
      `update biz_conversations set ai_enabled = $3, status = 'open'
       where organization_id = $1 and id = $2`,
      [organizationId, id, on]
    )
    return this.thread(organizationId, id)
  }

  // ---- What comes in from WhatsApp ----

  async handleWebhook(payload: unknown): Promise<void> {
    const entries = (payload as { entry?: Array<{ changes?: Array<{ value?: unknown }> }> })?.entry
    for (const entry of entries ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value as {
          metadata?: { phone_number_id?: string }
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>
          statuses?: Array<{ id?: string; status?: string; errors?: Array<{ title?: string }> }>
          messages?: Array<{
            id?: string
            from?: string
            type?: string
            text?: { body?: string }
            button?: { text?: string }
            interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
          }>
        }
        // How far each of the company's own messages got.
        for (const status of value?.statuses ?? []) {
          if (!status.id || !status.status) continue
          if (!["sent", "delivered", "read", "failed"].includes(status.status)) continue
          await this.db.query(
            `update biz_messages set status = $2, error = $3 where external_id = $1
               and direction = 'out'`,
            [status.id, status.status, status.errors?.[0]?.title ?? null]
          )
        }
        const phoneNumberId = value?.metadata?.phone_number_id
        if (!phoneNumberId || !value?.messages?.length) continue
        const owner = await this.db.query<Row>(
          `select organization_id from whatsapp_merchant_connections
           where phone_number_id = $1 and status = 'connected'`,
          [phoneNumberId]
        )
        const organizationId = owner.rows[0]?.organization_id
          ? String(owner.rows[0].organization_id)
          : null
        if (!organizationId || !(await this.deps.isBusiness(organizationId))) continue
        const names = new Map(
          (value.contacts ?? []).map((contact) => [
            contact.wa_id ?? "",
            contact.profile?.name?.trim().slice(0, 160) || null,
          ])
        )
        for (const message of value.messages) {
          const from = message.from ? toWhatsAppNumber(message.from) : null
          if (!from || !message.id) continue
          const text =
            message.text?.body ??
            message.button?.text ??
            message.interactive?.button_reply?.title ??
            message.interactive?.list_reply?.title ??
            null
          await this.receive(organizationId, {
            phone: from,
            name: names.get(message.from ?? "") ?? null,
            externalId: message.id,
            // What is not text (a picture, a voice note) is named, and a person looks at it.
            body: text?.trim() || `[${message.type ?? "رسالة"}]`,
            plain: Boolean(text?.trim()),
          })
        }
      }
    }
  }

  private async receive(
    organizationId: string,
    message: {
      phone: string
      name: string | null
      externalId: string
      body: string
      plain: boolean
    }
  ) {
    // Meta sends a message again when it is not sure the first reached: taken once.
    const seen = await this.db.query(
      `select id from biz_messages where organization_id = $1 and external_id = $2`,
      [organizationId, message.externalId]
    )
    if (seen.rows[0]) return
    const found = await this.db.query<Row>(
      `select * from biz_conversations
       where organization_id = $1 and channel = 'whatsapp' and contact_key = $2`,
      [organizationId, message.phone]
    )
    let row = found.rows[0]
    const now = this.now()
    if (!row) {
      const id = randomUUID()
      const leadId = await this.deps
        .captureLead(organizationId, { name: message.name, phone: message.phone })
        .catch(() => null)
      await this.db.query(
        `insert into biz_conversations (id, organization_id, channel, contact_key, contact_name,
           lead_id, last_text, last_message_at, last_inbound_at, unread, created_at)
         values ($1, $2, 'whatsapp', $3, $4, $5, $6, $7, $7, 1, $7)`,
        [id, organizationId, message.phone, message.name, leadId, message.body.slice(0, 300), now]
      )
      row = (await this.conversation(organizationId, id)) as Row
    } else {
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4, last_inbound_at = $4,
           unread = unread + 1, contact_name = coalesce($5, contact_name),
           status = case when status = 'closed' then 'open' else status end
         where organization_id = $1 and id = $2`,
        [organizationId, row.id, message.body.slice(0, 300), now, message.name]
      )
    }
    const conversationId = String(row.id)
    await this.push(organizationId, conversationId, {
      direction: "in",
      sender: "customer",
      senderName: message.name,
      body: message.body,
      externalId: message.externalId,
    })
    // The answer is written after Meta has its "received": nothing here waits for the AI.
    const running = this.answering.get(conversationId)
    const next = (running ?? Promise.resolve())
      .then(() => this.answer(organizationId, conversationId, message.plain))
      .catch((error: unknown) => console.error("business.inbox_answer_failed", error))
      .finally(() => {
        if (this.answering.get(conversationId) === next) this.answering.delete(conversationId)
      })
    this.answering.set(conversationId, next)
  }

  // The AI's turn, when the company turned it on and this conversation is still its own.
  private async answer(organizationId: string, conversationId: string, plain: boolean) {
    const writer = this.deps.writer
    if (!writer) return
    const settings = await this.db.query<Row>(
      `select enabled, business_info, instructions from biz_agent_settings
       where organization_id = $1`,
      [organizationId]
    )
    if (settings.rows[0]?.enabled !== true) return
    const row = await this.conversation(organizationId, conversationId)
    if (row.ai_enabled !== true || row.status !== "open") return

    const handOver = async () => {
      await this.db.query(
        `update biz_conversations set status = 'handoff', ai_enabled = false
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId]
      )
    }
    // A picture or a voice note: a person looks at it.
    if (!plain) return handOver()

    const recent = await this.db.query<Row>(
      `select direction, sender, body, created_at from biz_messages
       where conversation_id = $1 order by created_at desc limit ${HISTORY}`,
      [conversationId]
    )
    const history = recent.rows.reverse()
    // The last word is the company's already (two messages came together): nothing to add.
    if (history[history.length - 1]?.direction !== "in") return
    const since = this.now().getTime() - WINDOW_MS
    const today = await this.db.query<Row>(
      `select created_at from biz_messages where conversation_id = $1 and sender = 'ai'`,
      [conversationId]
    )
    const answered = today.rows.filter(
      (entry) => new Date(entry.created_at as string).getTime() >= since
    ).length
    if (answered >= AI_REPLIES_A_DAY) return handOver()

    const company = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    const written = await writer.write({
      companyName: company.rows[0]?.name?.trim() || "المنشأة",
      businessInfo: String(settings.rows[0].business_info ?? ""),
      instructions: String(settings.rows[0].instructions ?? ""),
      customerName: row.contact_name ? String(row.contact_name) : null,
      history: history.map((entry) => ({
        from: entry.direction === "in" ? ("customer" as const) : ("company" as const),
        text: String(entry.body),
      })),
    })
    if (written.reply) {
      const externalId = await this.deliver(organizationId, row, written.reply)
      await this.push(organizationId, conversationId, {
        direction: "out",
        sender: "ai",
        senderName: "المساعد الآلي",
        body: written.reply,
        externalId,
      })
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId, written.reply.slice(0, 300), this.now()]
      )
    }
    if (written.handoff) await handOver()
  }
}
