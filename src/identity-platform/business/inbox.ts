import { randomUUID } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"
import type { GraphAuth } from "../whatsapp/cloud-api"
import {
  downloadMedia,
  sendDirectMessage,
  sendMediaMessage,
  uploadMedia,
} from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { SocialChannel, SocialContext } from "./social"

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
export const inboxSocialChooseSchema = z.object({ pageId: z.string().trim().min(1).max(64) })
// A picture or a file the team sends: its bytes as base64.
export const inboxAttachSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(3).max(120),
  data: z.string().min(1).max(22_500_000),
  caption: z.string().trim().max(1_000).optional(),
})

type MediaKind = "image" | "document" | "video" | "audio"
// What the team may send, and how big (WhatsApp's own limits, kept under).
const SENDABLE: Record<string, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5_000_000 },
  "image/png": { kind: "image", maxBytes: 5_000_000 },
  "application/pdf": { kind: "document", maxBytes: 16_000_000 },
  "application/msword": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "application/vnd.ms-excel": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "application/vnd.ms-powerpoint": { kind: "document", maxBytes: 16_000_000 },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    kind: "document",
    maxBytes: 16_000_000,
  },
  "text/plain": { kind: "document", maxBytes: 16_000_000 },
  "video/mp4": { kind: "video", maxBytes: 16_000_000 },
}
// What a message that is a file reads as in the list of conversations.
const KIND_WORD: Record<MediaKind, string> = {
  image: "صورة",
  document: "ملف",
  video: "فيديو",
  audio: "مقطع صوتي",
}
// What is shown in the page; larger than this is not read into memory.
const MAX_SHOWN_BYTES = 20_000_000

// ---- the AI, behind an interface so tests can stand in for it ----

export interface ReplyRequest {
  companyName: string
  businessInfo: string
  instructions: string
  customerName: string | null
  // Oldest first.
  history: Array<{ from: "customer" | "company"; text: string }>
  // The customer was already told a person will answer. The AI still answers what the company
  // wrote the answer to, and says nothing more about the rest.
  waitingForPerson?: boolean
  // Where the conversation is: واتساب, ماسنجر, إنستغرام.
  channelName?: string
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
    const system = `أنت موظف خدمة العملاء لدى «${request.companyName}»، ترد على رسائل العملاء في ${request.channelName ?? "واتساب"}.

ما تعرفه عن المنشأة (هذا مصدرك الوحيد للمعلومات):
${request.businessInfo || "لم تكتب المنشأة معلوماتها بعد."}

${request.instructions ? `تعليمات المنشأة لك:\n${request.instructions}\n` : ""}
قواعدك:
- أجب من المعلومات أعلاه فقط. لا تخترع سعرًا ولا موعدًا ولا خدمة ولا عنوانًا غير مكتوب.
- إن سُئلت عما لا تعرفه، قل بلطف أنك ستحوّل السؤال لأحد أفراد الفريق ليرد قريبًا، واجعل handoff = true.
- إن طلب العميل التحدث مع موظف أو إنسان، أو كان غاضبًا أو يشتكي، فاعتذر بلطف وأخبره أن أحد أفراد الفريق سيتواصل معه، واجعل handoff = true.
- لا تقدّم تشخيصًا طبيًا ولا وصف علاج ولا رأيًا قانونيًا أو ماليًا، مهما كان السؤال. اعرض حجز موعد أو تحويله لمختص، واجعل handoff = true.
- إن أراد العميل الحجز أو الشراء أو عرض سعر: اجمع منه ما يلزم (الاسم، الخدمة، الوقت المناسب) في رسالة واحدة قصيرة، ثم اجعل handoff = true ليؤكد الفريق.
- اكتب كما يكتب موظف حقيقي في تطبيقات المراسلة: جملة أو جملتان على قدر السؤال، بلا عناوين ولا نقاط ولا رموز تنسيق، وبلا عبارات دعائية.
- اسم العميل: اذكره في الترحيب الأول فقط. إن كان في المحادثة رد سابق من المنشأة فلا تذكر اسمه إطلاقًا، حتى لو ذُكر في الردود السابقة أو طلبته تعليمات المنشأة.
- العروض والروابط (تجربة مجانية، رابط التسجيل، التواصل مع المبيعات): اذكرها فقط حين يسأل العميل عنها أو يُظهر رغبة في البدء، ومرة واحدة في المحادثة. إن ذُكر عرض أو رابط في رسالة سابقة من المنشأة فلا تكرره. هذه القاعدة تُقدَّم على أي تعليمات تطلب ذكرها في كل رد.
- أجب عن السؤال فقط ثم توقف. لا تختم كل رسالة بسؤال أو دعوة، ولا تكرر افتتاحية واحدة (مثل «أيوه» أو «أبشر») في كل رسالة؛ نوّع كما يفعل الناس.
- الرموز التعبيرية نادرة: واحد على الأكثر، وليس في كل رسالة.
- رد بلغة العميل ولهجته (عربي أو إنجليزي).
- لا تذكر أنك برنامج إلا إن سُئلت مباشرة، وحينها قل أنك المساعد الآلي للمنشأة.
- handoff = false ما دمت تجيب إجابة كاملة من المعلومات.
- كلما قلت للعميل إنك ستحوّل سؤاله أو إن الفريق سيرد عليه، فلا بد أن يكون handoff = true.
${
  request.waitingForPerson
    ? `
تنبيه: هذه المحادثة حُوّلت للفريق من قبل، والعميل يعلم أن أحد أفراد الفريق سيرد عليه. لذلك:
- إن كانت إجابة رسالته الأخيرة مكتوبة في المعلومات أعلاه، فأجبه باختصار واجعل handoff = false.
- وإن لم تكن، فاترك reply فارغًا واجعل handoff = true. لا تكرر أن الفريق سيتواصل معه، ولا تطلب منه بيانات مرة أخرى.
`
    : ""
}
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

type Channel = "whatsapp" | SocialChannel
const CHANNEL_NAME: Record<Channel, string> = {
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
}
const channelOf = (row: Row): Channel =>
  row.channel === "messenger" || row.channel === "instagram" ? row.channel : "whatsapp"

// A message's picture or file: by its id in WhatsApp's store, or by the address Messenger and
// Instagram give.
interface StoredMedia {
  id: string | null
  url?: string | null
  kind: MediaKind
  mime: string
  name: string | null
}

// One message as Messenger's and Instagram's webhooks carry it.
interface SocialEvent {
  sender?: { id?: string }
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    attachments?: Array<{ type?: string; payload?: { url?: string } }>
  }
}

// A picture, file, video or sound as WhatsApp's webhook names it.
interface IncomingMedia {
  id?: string
  mime_type?: string
  caption?: string
  filename?: string
}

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
    person: {
      name: string | null
      // A WhatsApp number; null on Messenger and Instagram, where `key` is the person's id.
      phone: string | null
      channel: Channel
      key: string
    }
  ): Promise<string | null>
  // The company's Facebook Page and Instagram account (null: this server has none of it).
  social?: {
    context(organizationId: string): Promise<SocialContext | null>
    ownerOf(channel: SocialChannel, id: string): Promise<string | null>
    send(context: SocialContext, to: string, text: string): Promise<string>
    profile(context: SocialContext, channel: SocialChannel, id: string): Promise<string | null>
  } | null
  writer: ReplyWriter | null
  // The support tickets (business/tickets.ts): told of every message from a customer before the
  // AI answers it, and of every answer a person gives.
  tickets?: {
    incoming(organizationId: string, conversationId: string, plain: boolean): Promise<void>
    answered(organizationId: string, conversationId: string): Promise<void>
    byConversation(
      organizationId: string
    ): Promise<Map<string, { id: string; number: number; status: string }>>
  } | null
  send?: (auth: GraphAuth, phoneNumberId: string, to: string, body: string) => Promise<string>
  // Reads a file from the address Messenger or Instagram gave with a message.
  fetchFile?: (url: string) => Promise<{ bytes: Buffer; mimeType: string }>
  // WhatsApp's media store and sending from it (stood in for by the tests).
  media?: {
    upload(
      auth: GraphAuth,
      phoneNumberId: string,
      file: { bytes: Buffer; mimeType: string; filename: string }
    ): Promise<string>
    send(
      auth: GraphAuth,
      phoneNumberId: string,
      message: {
        to: string
        kind: MediaKind
        mediaId: string
        caption?: string | null
        filename?: string | null
      }
    ): Promise<string>
    download(auth: GraphAuth, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }>
  }
  now?: () => Date
}

export class BusinessInboxService {
  private readonly send: NonNullable<InboxDeps["send"]>
  private readonly now: () => Date
  private readonly media: NonNullable<InboxDeps["media"]>
  private readonly fetchFile: NonNullable<InboxDeps["fetchFile"]>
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
    this.fetchFile =
      deps.fetchFile ??
      (async (url) => {
        // Only Meta's own file servers: the address came from a webhook, not from a person.
        const host = new URL(url).hostname
        if (!/(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com|cdninstagram\.com)$/.test(host)) {
          throw new Error("Not a Meta file address.")
        }
        const response = await fetch(url)
        if (!response.ok) throw new Error(`File download failed (${response.status}).`)
        return {
          bytes: Buffer.from(await response.arrayBuffer()),
          mimeType: (response.headers.get("content-type") ?? "").split(";")[0].trim(),
        }
      })
    this.media = deps.media ?? {
      upload: uploadMedia,
      send: sendMediaMessage,
      download: downloadMedia,
    }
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
      // Its Facebook Page (Messenger, and Instagram when linked) is connected.
      social: Boolean(await this.deps.social?.context(organizationId).catch(() => null)),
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
      // What the conversation is about, as last read: sales | support | other (null: not read).
      intent: row.intent ? String(row.intent) : null,
      // Its support ticket: the one being worked on, else the latest (null: none).
      ticket: null as { id: string; number: number; status: string } | null,
      lastMessageAt: iso(row.last_message_at) as string,
      // Until when the company can still answer freely (null: the window is closed).
      replyUntil:
        lastInbound && lastInbound.getTime() + WINDOW_MS > this.now().getTime()
          ? new Date(lastInbound.getTime() + WINDOW_MS).toISOString()
          : null,
    }
  }

  // `channel` narrows everything to one channel: the list and the numbers beside it.
  async list(
    organizationId: string,
    filter: "all" | "waiting" | "unread" = "all",
    channel: Channel | null = null
  ) {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1
       order by last_message_at desc limit 300`,
      [organizationId]
    )
    const tickets = await this.ticketsOf(organizationId)
    const every = found.rows.map((row) => {
      const entry = this.view(row)
      return { ...entry, ticket: tickets.get(entry.id) ?? null }
    })
    const all = channel ? every.filter((entry) => entry.channel === channel) : every
    const count = (name: Channel) => every.filter((entry) => entry.channel === name).length
    return {
      // How many conversations each channel has, whatever is chosen.
      channels: {
        all: every.length,
        whatsapp: count("whatsapp"),
        messenger: count("messenger"),
        instagram: count("instagram"),
      },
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

  private async ticketsOf(organizationId: string) {
    const none = new Map<string, { id: string; number: number; status: string }>()
    if (!this.deps.tickets) return none
    return this.deps.tickets.byConversation(organizationId).catch(() => none)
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
      `select id, direction, sender, sender_name, body, status, error, created_at,
         media_kind, media_mime, media_name
       from biz_messages where conversation_id = $1 order by created_at desc limit 300`,
      [id]
    )
    return {
      ...this.view(row),
      ticket: (await this.ticketsOf(organizationId)).get(id) ?? null,
      messages: messages.rows.reverse().map((message) => ({
        id: String(message.id),
        direction: String(message.direction),
        sender: String(message.sender),
        senderName: message.sender_name ? String(message.sender_name) : null,
        body: String(message.body),
        status: String(message.status),
        error: message.error ? String(message.error) : null,
        // A picture or a file: the page asks for it by the message's id.
        media: message.media_kind
          ? {
              kind: String(message.media_kind),
              mime: String(message.media_mime ?? ""),
              name: message.media_name ? String(message.media_name) : null,
            }
          : null,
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
      media?: StoredMedia | null
    }
  ) {
    await this.db.query(
      `insert into biz_messages (id, organization_id, conversation_id, direction, sender,
         sender_name, body, external_id, status, created_at, media_id, media_kind, media_mime,
         media_name, media_url)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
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
        message.media?.id ?? null,
        message.media?.kind ?? null,
        message.media?.mime.slice(0, 120) ?? null,
        message.media?.name?.slice(0, 200) ?? null,
        message.media?.url ?? null,
      ]
    )
  }

  private async deliver(organizationId: string, row: Row, text: string) {
    const channel = channelOf(row)
    if (channel === "whatsapp") {
      const sending = await this.sending(organizationId, row)
      return this.send(sending.auth, sending.phoneNumberId, String(row.contact_key), text)
    }
    // Messenger and Instagram: through the company's Page, inside the same 24 hours.
    const context = await this.deps.social?.context(organizationId)
    if (!context) {
      throw refuse("BUSINESS_SOCIAL_NOT_CONNECTED", "The Facebook Page is not connected.")
    }
    this.insideWindow(row)
    return this.deps.social!.send(context, String(row.contact_key), text)
  }

  // Meta lets a business answer freely for 24 hours after the person's last message, on
  // WhatsApp, Messenger and Instagram alike.
  private insideWindow(row: Row) {
    const lastInbound = row.last_inbound_at ? new Date(row.last_inbound_at as string) : null
    if (!lastInbound || lastInbound.getTime() + WINDOW_MS <= this.now().getTime()) {
      throw refuse(
        "WHATSAPP_WINDOW_CLOSED",
        "More than 24 hours since the customer's last message: only a template is allowed now."
      )
    }
  }

  // The company's number, when it may still write to this person freely.
  private async sending(organizationId: string, row: Row) {
    const sending = await this.deps.sendingContext(organizationId)
    if (!sending) {
      throw refuse("WHATSAPP_NOT_CONNECTED", "The business number is not connected.")
    }
    this.insideWindow(row)
    return sending
  }

  // A person on the team sends a picture or a file, with a line under it if they wrote one.
  // Like an answer, it takes the conversation from the AI.
  async attach(
    organizationId: string,
    id: string,
    input: z.infer<typeof inboxAttachSchema>,
    userId: string
  ) {
    const allowed = SENDABLE[input.mime.toLowerCase()]
    if (!allowed) {
      throw refuse("BUSINESS_INBOX_FILE_TYPE", "WhatsApp does not take this kind of file.", 400)
    }
    const bytes = Buffer.from(input.data, "base64")
    if (bytes.length === 0 || bytes.length > allowed.maxBytes) {
      throw refuse("BUSINESS_INBOX_FILE_SIZE", "The file is larger than WhatsApp takes.", 400)
    }
    const row = await this.conversation(organizationId, id)
    if (channelOf(row) !== "whatsapp") {
      throw refuse(
        "BUSINESS_INBOX_FILES_WHATSAPP_ONLY",
        "Files are sent on WhatsApp conversations only for now.",
        400
      )
    }
    const sending = await this.sending(organizationId, row)
    const caption = allowed.kind === "audio" ? null : input.caption?.trim() || null
    const mediaId = await this.media.upload(sending.auth, sending.phoneNumberId, {
      bytes,
      mimeType: input.mime.toLowerCase(),
      filename: input.name,
    })
    const externalId = await this.media.send(sending.auth, sending.phoneNumberId, {
      to: String(row.contact_key),
      kind: allowed.kind,
      mediaId,
      caption,
      filename: input.name,
    })
    const user = await this.db
      .query<{ full_name: string | null }>(`select full_name from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null }> }))
    await this.push(organizationId, id, {
      direction: "out",
      sender: "agent",
      senderName: user.rows[0]?.full_name?.trim().slice(0, 120) || null,
      body: caption ?? "",
      externalId,
      media: { id: mediaId, kind: allowed.kind, mime: input.mime.toLowerCase(), name: input.name },
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4, ai_enabled = false,
         status = 'open', unread = 0
       where organization_id = $1 and id = $2`,
      [organizationId, id, (caption ?? KIND_WORD[allowed.kind]).slice(0, 300), this.now()]
    )
    await this.deps.tickets?.answered(organizationId, id).catch(() => undefined)
    return this.thread(organizationId, id)
  }

  // The picture or file of one message, read from WhatsApp's store when someone opens it.
  async mediaOf(organizationId: string, id: string, messageId: string) {
    await this.conversation(organizationId, id)
    const found = await this.db.query<Row>(
      `select media_id, media_url, media_mime, media_name from biz_messages
       where organization_id = $1 and conversation_id = $2 and id = $3`,
      [organizationId, id, messageId]
    )
    const message = found.rows[0]
    if (!message?.media_id && !message?.media_url) throw notFound()
    let file: { bytes: Buffer; mimeType: string }
    try {
      if (message.media_url) {
        // Messenger and Instagram hand the file's own address (Meta's, and it expires).
        file = await this.fetchFile(String(message.media_url))
      } else {
        const sending = await this.deps.sendingContext(organizationId)
        if (!sending) {
          throw refuse("WHATSAPP_NOT_CONNECTED", "The business number is not connected.")
        }
        file = await this.media.download(sending.auth, String(message.media_id))
      }
    } catch {
      // WhatsApp keeps a file for 30 days.
      throw refuse("BUSINESS_INBOX_FILE_GONE", "WhatsApp no longer keeps this file.", 410)
    }
    if (file.bytes.length > MAX_SHOWN_BYTES) {
      throw refuse("BUSINESS_INBOX_FILE_SIZE", "The file is too large to show here.", 413)
    }
    return {
      mime: String(file.mimeType || message.media_mime),
      name: message.media_name ? String(message.media_name) : null,
      // base64
      content: file.bytes.toString("base64"),
    }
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
    await this.deps.tickets?.answered(organizationId, id).catch(() => undefined)
    return this.thread(organizationId, id)
  }

  // A line from the company that no person wrote and the AI did not compose (a ticket's
  // number). Like any answer, only inside the channel's 24 hours.
  async notice(organizationId: string, id: string, text: string) {
    const row = await this.conversation(organizationId, id)
    const externalId = await this.deliver(organizationId, row, text)
    await this.push(organizationId, id, {
      direction: "out",
      sender: "ai",
      senderName: "رسالة تلقائية",
      body: text,
      externalId,
    })
    await this.db.query(
      `update biz_conversations set last_text = $3, last_message_at = $4
       where organization_id = $1 and id = $2`,
      [organizationId, id, text.slice(0, 300), this.now()]
    )
  }

  // The team says this person is a potential customer: saved as one (the one already known by
  // that mobile, when there is one) and tied to the conversation.
  async addLead(organizationId: string, id: string) {
    const row = await this.conversation(organizationId, id)
    if (!row.lead_id) {
      const channel = channelOf(row)
      const leadId = await this.deps.captureLead(organizationId, {
        name: row.contact_name ? String(row.contact_name) : null,
        phone: channel === "whatsapp" ? String(row.contact_key) : null,
        channel,
        key: String(row.contact_key),
      })
      if (!leadId) throw refuse("BUSINESS_INBOX_LEAD_FAILED", "The lead could not be saved.")
      await this.db.query(
        `update biz_conversations set lead_id = $3 where organization_id = $1 and id = $2`,
        [organizationId, id, leadId]
      )
    }
    return this.thread(organizationId, id)
  }

  // Lets the AI answer this conversation again, or stops it.
  async setAi(organizationId: string, id: string, on: boolean) {
    await this.conversation(organizationId, id)
    await this.db.query(
      `update biz_conversations set ai_enabled = $3,
         status = case when $3 then 'open' else status end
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
            image?: IncomingMedia
            sticker?: IncomingMedia
            document?: IncomingMedia
            video?: IncomingMedia
            audio?: IncomingMedia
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
          // A picture, a file, a video or a voice note: kept by its id in WhatsApp's store.
          const sent: Array<[MediaKind, IncomingMedia | undefined]> = [
            ["image", message.image ?? message.sticker],
            ["document", message.document],
            ["video", message.video],
            ["audio", message.audio],
          ]
          const [kind, file] = sent.find(([, entry]) => entry?.id) ?? []
          const media: StoredMedia | null =
            kind && file?.id
              ? {
                  id: file.id,
                  kind,
                  mime: file.mime_type?.split(";")[0].trim() || "application/octet-stream",
                  name: file.filename?.trim() || null,
                }
              : null
          await this.receive(organizationId, {
            phone: from,
            name: names.get(message.from ?? "") ?? null,
            externalId: message.id,
            // What is not text is named, and a person looks at it.
            body: media
              ? file?.caption?.trim() || ""
              : text?.trim() || `[${message.type ?? "رسالة"}]`,
            plain: !media && Boolean(text?.trim()),
            media,
          })
        }
      }
    }
  }

  // ---- What comes in from Messenger and Instagram ----

  // Meta's webhook for a Facebook Page ("page") or an Instagram account ("instagram"): each
  // entry is one Page or account, with the messages people sent it.
  async handleSocialWebhook(payload: unknown): Promise<void> {
    const social = this.deps.social
    const body = payload as {
      object?: string
      entry?: Array<{
        id?: string
        messaging?: SocialEvent[]
        // Instagram also sends a message as a "change" of the field "messages".
        changes?: Array<{ field?: string; value?: SocialEvent }>
      }>
    }
    const channel: SocialChannel | null =
      body?.object === "instagram" ? "instagram" : body?.object === "page" ? "messenger" : null
    // One line per delivery from Meta (ids, counts and shapes only), before anything is decided,
    // so "Meta sent nothing" can be told apart from "it came in a shape we skipped".
    console.log(
      JSON.stringify({
        event: "business.social_delivery",
        object: body?.object ?? null,
        entries: (body?.entry ?? []).map((entry) => ({
          account: entry.id ?? null,
          messaging: entry.messaging?.length ?? 0,
          changes: (entry.changes ?? []).map((change) => change.field ?? null),
        })),
      })
    )
    if (!social || !channel) return
    for (const entry of body.entry ?? []) {
      const events = [
        ...(entry.messaging ?? []),
        ...(entry.changes ?? [])
          .filter((change) => change.field === "messages" && change.value)
          .map((change) => change.value as SocialEvent),
      ]
      if (!entry.id || events.length === 0) continue
      const organizationId = await social.ownerOf(channel, entry.id)
      // One line per event Meta sends (ids and counts only), so "it didn't arrive" can be told
      // apart from "it arrived for a Page nobody connected".
      console.log(
        JSON.stringify({
          event: "business.social_webhook",
          channel,
          account: entry.id,
          messages: events.length,
          connected: Boolean(organizationId),
        })
      )
      if (!organizationId || !(await this.deps.isBusiness(organizationId))) continue
      let context: SocialContext | null | undefined
      for (const event of events) {
        const from = event.sender?.id
        const message = event.message
        // The company's own messages come back as echoes; a read receipt has no message.
        if (!from || !message?.mid || message.is_echo || from === entry.id) continue
        const known = await this.db.query<Row>(
          `select contact_name from biz_conversations
           where organization_id = $1 and channel = $2 and contact_key = $3`,
          [organizationId, channel, from]
        )
        // The person's name is asked for once, when they first write.
        let name = known.rows[0]?.contact_name ? String(known.rows[0].contact_name) : null
        if (!known.rows[0]) {
          context = context === undefined ? await social.context(organizationId) : context
          name = context ? await social.profile(context, channel, from) : null
        }
        const attached = (message.attachments ?? []).find((file) => file.payload?.url)
        const kind: MediaKind | null = !attached
          ? null
          : attached.type === "image" || attached.type === "video" || attached.type === "audio"
            ? attached.type
            : "document"
        const text = message.text?.trim() ?? ""
        await this.receive(organizationId, {
          phone: from,
          name,
          externalId: message.mid,
          body: text || (kind ? "" : "[رسالة]"),
          plain: !kind && Boolean(text),
          media: kind
            ? { id: null, url: attached?.payload?.url ?? null, kind, mime: "", name: null }
            : null,
          channel,
        })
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
      media?: StoredMedia | null
      // Where it came from (WhatsApp when not said); `phone` is then the person's id there.
      channel?: Channel
    }
  ) {
    const channel = message.channel ?? "whatsapp"
    // Meta sends a message again when it is not sure the first reached: taken once.
    const seen = await this.db.query(
      `select id from biz_messages where organization_id = $1 and external_id = $2`,
      [organizationId, message.externalId]
    )
    if (seen.rows[0]) return
    const found = await this.db.query<Row>(
      `select * from biz_conversations
       where organization_id = $1 and channel = $3 and contact_key = $2`,
      [organizationId, message.phone, channel]
    )
    let row = found.rows[0]
    const now = this.now()
    // What the list of conversations shows for it.
    const preview = (message.body || (message.media ? KIND_WORD[message.media.kind] : "")).slice(
      0,
      300
    )
    if (!row) {
      const id = randomUUID()
      // Someone writing is a conversation, not yet a potential customer: the team adds them
      // from the conversation when they are one (addLead).
      const leadId: string | null = null
      await this.db.query(
        `insert into biz_conversations (id, organization_id, channel, contact_key, contact_name,
           lead_id, last_text, last_message_at, last_inbound_at, unread, created_at)
         values ($1, $2, $8, $3, $4, $5, $6, $7, $7, 1, $7)`,
        [id, organizationId, message.phone, message.name, leadId, preview, now, channel]
      )
      row = (await this.conversation(organizationId, id)) as Row
    } else {
      await this.db.query(
        `update biz_conversations set last_text = $3, last_message_at = $4, last_inbound_at = $4,
           unread = unread + 1, contact_name = coalesce($5, contact_name),
           status = case when status = 'closed' then 'open' else status end
         where organization_id = $1 and id = $2`,
        [organizationId, row.id, preview, now, message.name]
      )
    }
    const conversationId = String(row.id)
    await this.push(organizationId, conversationId, {
      direction: "in",
      sender: "customer",
      senderName: message.name,
      body: message.body,
      externalId: message.externalId,
      media: message.media ?? null,
    })
    // The answer is written after Meta has its "received": nothing here waits for the AI.
    const running = this.answering.get(conversationId)
    const next = (running ?? Promise.resolve())
      // Sales or support: read first, so a support matter has its ticket before the AI speaks.
      .then(() =>
        this.deps.tickets
          ?.incoming(organizationId, conversationId, message.plain)
          .catch((error: unknown) => console.error("business.inbox_ticket_failed", error))
      )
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
    // Turned on under a package that had it, and the company is on a smaller one now.
    if (!(await loadOrganizationEntitlements(this.db, organizationId)).businessAi) return
    const row = await this.conversation(organizationId, conversationId)
    if (row.ai_enabled !== true) return
    // Handed to a person already, who hasn't answered yet: the AI goes on answering what the
    // company wrote the answer to, so the customer isn't left in silence, and the conversation
    // stays waiting. Once a person answers, the AI is off here until they give it back.
    const waiting = row.status === "handoff"

    const handOver = async () => {
      await this.db.query(
        `update biz_conversations set status = 'handoff'
         where organization_id = $1 and id = $2`,
        [organizationId, conversationId]
      )
    }
    // A picture or a voice note: a person looks at it.
    if (!plain) return handOver()

    const recent = await this.db.query<Row>(
      `select direction, sender, body, media_kind, created_at from biz_messages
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
      // The name is for the first greeting: once the company has spoken, it isn't offered again.
      customerName:
        row.contact_name && !history.some((entry) => entry.direction === "out")
          ? String(row.contact_name)
          : null,
      history: history.map((entry) => ({
        from: entry.direction === "in" ? ("customer" as const) : ("company" as const),
        // A picture or a file reads to the AI as what it is; it cannot see inside.
        text:
          String(entry.body) || `[${KIND_WORD[String(entry.media_kind) as MediaKind] ?? "مرفق"}]`,
      })),
      waitingForPerson: waiting,
      channelName: CHANNEL_NAME[channelOf(row)],
    })
    // Already waiting and nothing the AI can answer: the customer was told once, not again.
    if (waiting && written.handoff) return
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
