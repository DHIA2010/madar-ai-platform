import { randomUUID } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"
import { emailKey, phoneKey } from "./sources"

// Madar Business -> التذاكر: customer support on top of the conversations inbox.
//
// A ticket comes in by one of three doors and says which:
//   chat      a person wrote on the company's own channels (WhatsApp, Messenger, Instagram) and
//             the conversation was read as support -- by the AI when the package has it, by plain
//             rules otherwise. A conversation read as sales stays in the sales flow.
//   website   the company's website sent it through the website code (a form marked as a
//   platform  support form), or its own platform did, for a customer who is signed in there.
//   manual    a person on the team wrote it down.
// From there it is one flow: new -> open -> waiting for the customer -> resolved -> closed, with
// an employee responsible, a priority that sets when the first answer is due, the answers, and
// the team's notes among themselves.

export const TICKET_SOURCES = ["chat", "website", "platform", "manual"] as const
export type TicketSource = (typeof TICKET_SOURCES)[number]
export const TICKET_STATUSES = ["new", "open", "waiting", "resolved", "closed"] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]
export const TICKET_PRIORITIES = ["urgent", "high", "normal", "low"] as const
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]
export const TICKET_CATEGORIES = [
  "complaint",
  "technical",
  "billing",
  "order",
  "account",
  "request",
  "question",
  "other",
] as const
export type TicketCategory = (typeof TICKET_CATEGORIES)[number]
export type ChatIntent = "sales" | "support" | "other"

// How long the team has for the first answer, by priority.
const FIRST_ANSWER_HOURS: Record<TicketPriority, number> = {
  urgent: 1,
  high: 4,
  normal: 8,
  low: 24,
}
// A customer writing again this soon after "resolved" is the same matter, not a new one.
const REOPEN_MS = 72 * 60 * 60_000
// What the reader is shown of the conversation.
const HISTORY = 14
// How many times a day one conversation is read (a long sales chat is not read without end).
const READS_A_DAY = 20
const DAILY_EMAIL = 200
// The team's alerts about new tickets: emails a day per company, and people per alert.
const DAILY_ALERT_EMAIL = 200
const ALERT_PEOPLE = 15
const SOURCE_WORD: Record<string, string> = {
  chat: "المحادثات",
  website: "الموقع",
  platform: "المنصة",
  manual: "يدوي",
}
const CHANNEL_WORD: Record<string, string> = {
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
}
const PRIORITY_WORD: Record<string, string> = {
  urgent: "عاجلة",
  high: "مرتفعة",
  normal: "عادية",
  low: "منخفضة",
}
// "a@x.sa, b@x.sa" as written by a person: the valid addresses, each once.
const emailsOf = (value: string | null | undefined) => [
  ...new Set(
    (value ?? "")
      .split(/[\s,;،]+/)
      .map((entry) => emailKey(entry))
      .filter((entry): entry is string => entry !== null)
  ),
]
const NOBODY = "__nobody__"

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_NOT_FOUND", "Not found.", 404)
const iso = (value: unknown) =>
  value ? new Date(value as string | Date).toISOString() : (null as string | null)
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))

type Row = Record<string, unknown>

export const ticketListSchema = z.object({
  status: z
    .enum(["all", "active", "late", "done", ...TICKET_STATUSES])
    .optional()
    .default("active"),
  source: z
    .enum(["all", ...TICKET_SOURCES])
    .optional()
    .default("all"),
  priority: z
    .enum(["all", ...TICKET_PRIORITIES])
    .optional()
    .default("all"),
  owner: z.string().trim().max(120).optional(),
  q: z.string().trim().max(120).optional(),
})
export const ticketCreateSchema = z.object({
  subject: z.string().trim().min(2).max(200),
  details: z.string().trim().max(5_000).optional().default(""),
  contactName: z.string().trim().max(160).optional().default(""),
  contactPhone: z.string().trim().max(32).optional().default(""),
  contactEmail: z.string().trim().max(254).optional().default(""),
  category: z.enum(TICKET_CATEGORIES).optional().default("other"),
  priority: z.enum(TICKET_PRIORITIES).optional().default("normal"),
  owner: z.string().trim().max(120).nullable().optional(),
})
export const ticketPatchSchema = z
  .object({
    status: z.enum(TICKET_STATUSES),
    priority: z.enum(TICKET_PRIORITIES),
    category: z.enum(TICKET_CATEGORIES),
    owner: z.string().trim().max(120).nullable(),
    subject: z.string().trim().min(2).max(200),
  })
  .partial()
export const ticketTextSchema = z.object({ text: z.string().trim().min(1).max(3_500) })
export const ticketSettingsSchema = z.object({
  chatAuto: z.boolean(),
  acknowledge: z.boolean(),
  defaultOwner: z.string().trim().max(120).nullable(),
  // The team hears of a new ticket by email; to these addresses, or to everyone when empty.
  alertTeam: z.boolean().default(true),
  alertEmails: z.string().trim().max(1000).nullable().default(null),
})
export const ticketSubmitSchema = z.record(z.string(), z.unknown())

// ---- reading a conversation or a ticket: the AI, behind an interface so tests stand in ----

export interface TicketReadRequest {
  companyName: string
  // واتساب، ماسنجر، إنستغرام، الموقع، المنصة
  channelName: string
  customerName: string | null
  // Oldest first.
  history: Array<{ from: "customer" | "company"; text: string }>
}
export interface TicketReading {
  intent: ChatIntent
  subject: string
  summary: string
  category: TicketCategory
  priority: TicketPriority
}
export interface TicketReader {
  read(request: TicketReadRequest): Promise<TicketReading>
}

const readingSchema = z.object({
  intent: z.enum(["sales", "support", "other"]),
  subject: z.string(),
  summary: z.string(),
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(TICKET_PRIORITIES),
})

export class ClaudeTicketReader implements TicketReader {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async read(request: TicketReadRequest): Promise<TicketReading> {
    const system = `أنت تفرز رسائل عملاء «${request.companyName}» الواردة عبر ${request.channelName}. اقرأ المحادثة وحدّد ما يريده العميل الآن (من رسائله الأخيرة، لا من أول المحادثة).

intent:
- support: العميل يحتاج مساعدة في شيء يخصه عند المنشأة: مشكلة أو عطل، شكوى، طلب متأخر أو لم يصل أو وصل خطأ، فاتورة أو مبلغ خاطئ، طلب استرجاع أو استبدال أو إلغاء، حسابه لا يعمل، أو طلب تعديل على خدمة اشتراها.
- sales: العميل مهتم بالشراء أو لم يشترِ بعد: يسأل عن الأسعار أو الباقات أو الخدمات أو التوفر، يريد عرض سعر أو حجزًا أو تجربة.
- other: تحية فقط، شكر، رسالة غير مفهومة، إعلان أو رسالة مزعجة، أو سؤال عام لا هو شراء ولا مشكلة (مثل ساعات العمل أو الموقع).
عند الشك بين support و other اختر support فقط إن ذكر العميل شيئًا محددًا يحتاج متابعة من الفريق. السؤال عن السعر ليس support أبدًا.

إن كان intent = support فاكتب:
- subject: عنوان قصير للمشكلة (حتى 80 حرفًا) بلا اسم العميل.
- summary: ما يحتاجه العميل في جملة أو جملتين، بما ذكره من تفاصيل (رقم طلب، منتج، تاريخ). لا تخترع ما لم يذكره.
- category: complaint (شكوى من الخدمة أو التعامل)، technical (عطل أو خطأ تقني)، billing (فاتورة، دفع، استرداد مبلغ)، order (طلب أو توصيل أو موعد)، account (حساب أو دخول أو بيانات)، request (طلب تعديل أو خدمة إضافية)، question (استفسار عن شيء يملكه)، other.
- priority: urgent (الخدمة متوقفة تمامًا، خسارة مالية جارية، أو يهدد بشكوى رسمية)، high (مشكلة تمنعه من استخدام ما اشتراه، أو غاضب بوضوح)، normal (مشكلة عادية)، low (استفسار بسيط بلا استعجال).
وإن لم يكن support فاترك subject و summary فارغين واجعل category = other و priority = normal.

اكتب subject و summary بالعربية.`
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 600,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort: "low", format: betaZodOutputFormat(readingSchema) },
      messages: [
        {
          role: "user",
          content: `المحادثة${request.customerName ? ` (العميل: ${request.customerName})` : ""}، الأقدم أولًا:\n\n${request.history
            .map((line) => `${line.from === "customer" ? "العميل" : "المنشأة"}: ${line.text}`)
            .join("\n")}`,
        },
      ],
    })
    if (!response.parsed_output) {
      throw new Error(`Ticket reading failed (stop_reason: ${response.stop_reason}).`)
    }
    return response.parsed_output
  }
}

// Reading without the AI: the words a person in trouble uses. Coarser than the AI, and the
// same for every company.
const SUPPORT_WORDS =
  /مشكل|شكوى|شكوي|أشتكي|اشتكي|عطل|معطل|متعطل|لا يعمل|لا تعمل|ما يشتغل|ما تشتغل|ما يفتح|ما يشبك|لا يفتح|خطأ|خلل|استرجاع|استرداد|استرجع|استبدال|تأخر|متأخر|لم يصل|ما وصل|لم تصل|ما وصلت|تالف|مكسور|ناقص|خصم مرتين|انخصم|مو شغال|مش شغال|refund|problem|issue|complain|not working|doesn'?t work|isn'?t working|broken|error|\bbug\b|delayed|never arrived|wrong item|charged twice/i
const SALES_WORDS =
  /سعر|أسعار|اسعار|بكم|كم التكلفة|كم يكلف|عرض سعر|باقة|باقات|أبغى أشترك|ابغى اشترك|أبغى أشتري|ابغى اشتري|أريد الاشتراك|احجز|أحجز|حجز موعد|تجربة مجانية|price|pricing|quote|how much|\bbuy\b|demo|subscribe/i
const URGENT_WORDS = /عاجل|ضروري|فورًا|فورا|حالًا|حالا|متوقف|واقف|urgent|asap|immediately|down\b/i

export function readTicketByRule(words: string): TicketReading {
  const line = words.replace(/\s+/g, " ").trim()
  const support = SUPPORT_WORDS.test(line)
  const intent: ChatIntent = support ? "support" : SALES_WORDS.test(line) ? "sales" : "other"
  const category: TicketCategory =
    /فاتور|دفع|مبلغ|خصم|انخصم|استرداد|refund|charged|invoice|payment/i.test(line)
      ? "billing"
      : /طلب|شحن|توصيل|وصل|موعد|order|deliver|shipping/i.test(line)
        ? "order"
        : /عطل|معطل|لا يعمل|ما يشتغل|خطأ|خلل|bug|error|not working|broken/i.test(line)
          ? "technical"
          : /حساب|دخول|كلمة المرور|account|login|password/i.test(line)
            ? "account"
            : /شكوى|شكوي|أشتكي|اشتكي|سيء|سيئ|complain/i.test(line)
              ? "complaint"
              : "other"
  return {
    intent,
    subject: line.slice(0, 80),
    summary: line.slice(0, 300),
    category,
    priority: URGENT_WORDS.test(line) ? "urgent" : "normal",
  }
}

const CHANNEL_NAME: Record<string, string> = {
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
  website: "الموقع",
  platform: "المنصة",
}

// ---- the service ----

// The conversations inbox, as much of it as the tickets need.
export interface TicketChat {
  // A person on the team answers in the chat.
  reply(
    organizationId: string,
    conversationId: string,
    text: string,
    userId: string
  ): Promise<unknown>
  // A line from the company that no person wrote (the ticket's number).
  notice(organizationId: string, conversationId: string, text: string): Promise<void>
}

export interface TicketDeps {
  reader: TicketReader | null
  chat: TicketChat | null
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
  // Where the team opens the app (for the link in a new ticket's alert).
  appUrl?: string | null
  now?: () => Date
}

interface NewTicket {
  source: TicketSource
  channel?: string | null
  conversationId?: string | null
  leadId?: string | null
  contactName?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
  subject: string
  summary: string
  category: TicketCategory
  priority: TicketPriority
  owner?: string | null
  openedBy: "ai" | "rule" | "customer" | "agent"
  meta?: Record<string, string> | null
}

export class BusinessTicketsService {
  private readonly now: () => Date
  // What is still being read in the background: awaited by the tests, and by nothing else.
  private readonly reading = new Set<Promise<void>>()
  // How many times each conversation was read today.
  private readonly reads = new Map<string, { day: string; count: number }>()
  // How many alert emails each company's team was sent today.
  private readonly alerted = new Map<string, { day: string; count: number }>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: TicketDeps
  ) {
    this.now = deps.now ?? (() => new Date())
  }

  // The inbox is made after this service and names itself here.
  setChat(chat: TicketChat | null) {
    this.deps.chat = chat
  }

  async idle() {
    await Promise.all([...this.reading])
  }

  // Events kept in the same instant still read in the order they happened.
  private lastStamp = 0
  private stamp() {
    this.lastStamp = Math.max(this.now().getTime(), this.lastStamp + 1)
    return new Date(this.lastStamp)
  }

  private async plan(organizationId: string) {
    return loadOrganizationEntitlements(this.db, organizationId)
  }

  private async companyName(organizationId: string) {
    const found = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    return found.rows[0]?.name?.trim() || "المنشأة"
  }

  private async userOf(userId: string) {
    const found = await this.db
      .query<{
        full_name: string | null
        email: string | null
      }>(`select full_name, email from users where id = $1`, [userId])
      .catch(() => ({ rows: [] as Array<{ full_name: string | null; email: string | null }> }))
    return {
      name: found.rows[0]?.full_name?.trim().slice(0, 120) || null,
      email: found.rows[0]?.email ?? null,
    }
  }

  // ---- Settings ----

  async settings(organizationId: string) {
    const found = await this.db.query<Row>(
      `select chat_auto, acknowledge, default_owner, alert_team, alert_emails
       from biz_ticket_settings where organization_id = $1`,
      [organizationId]
    )
    const row = found.rows[0]
    return {
      chatAuto: row?.chat_auto === true,
      acknowledge: row ? row.acknowledge === true : true,
      defaultOwner: text(row?.default_owner),
      alertTeam: row ? row.alert_team !== false : true,
      alertEmails: emailsOf(text(row?.alert_emails)).join(", ") || null,
      // The AI reads the chats (false: plain rules do).
      aiReads: this.deps.reader !== null && (await this.plan(organizationId)).businessAi === true,
      emailAvailable: this.deps.sendEmail !== null,
    }
  }

  async saveSettings(organizationId: string, input: z.input<typeof ticketSettingsSchema>) {
    const known = await this.db.query(
      `select organization_id from biz_ticket_settings where organization_id = $1`,
      [organizationId]
    )
    const values = [
      organizationId,
      input.chatAuto,
      input.acknowledge,
      input.defaultOwner || null,
      input.alertTeam !== false,
      emailsOf(input.alertEmails).join(", ") || null,
    ]
    if (known.rows[0]) {
      await this.db.query(
        `update biz_ticket_settings set chat_auto = $2, acknowledge = $3, default_owner = $4,
           alert_team = $5, alert_emails = $6, updated_at = now()
         where organization_id = $1`,
        values
      )
    } else {
      await this.db.query(
        `insert into biz_ticket_settings (organization_id, chat_auto, acknowledge, default_owner,
           alert_team, alert_emails)
         values ($1, $2, $3, $4, $5, $6)`,
        values
      )
    }
    return this.settings(organizationId)
  }

  // ---- Reading ----

  private view(row: Row) {
    const meta = (typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta) as Record<
      string,
      string
    > | null
    const status = String(row.status) as TicketStatus
    const due = row.due_at ? new Date(row.due_at as string) : null
    return {
      id: String(row.id),
      number: Number(row.number),
      source: String(row.source) as TicketSource,
      channel: text(row.channel),
      conversationId: text(row.conversation_id),
      leadId: text(row.lead_id),
      contactName: text(row.contact_name),
      contactPhone: text(row.contact_phone),
      contactEmail: text(row.contact_email),
      subject: String(row.subject),
      summary: String(row.summary ?? ""),
      category: String(row.category) as TicketCategory,
      priority: String(row.priority) as TicketPriority,
      status,
      owner: text(row.owner_name),
      openedBy: String(row.opened_by),
      page: meta?.page ?? null,
      customerRef: meta?.customerRef ?? null,
      orderRef: meta?.orderRef ?? null,
      createdAt: iso(row.created_at) as string,
      updatedAt: iso(row.updated_at) as string,
      dueAt: iso(row.due_at),
      firstResponseAt: iso(row.first_response_at),
      lastCustomerAt: iso(row.last_customer_at),
      resolvedAt: iso(row.resolved_at),
      // Nobody has answered and the first answer's time has passed.
      late:
        (status === "new" || status === "open") &&
        !row.first_response_at &&
        due !== null &&
        due.getTime() < this.now().getTime(),
    }
  }

  async list(organizationId: string, query: z.infer<typeof ticketListSchema>) {
    const found = await this.db.query<Row>(
      `select * from biz_tickets where organization_id = $1 order by created_at desc limit 2000`,
      [organizationId]
    )
    const every = found.rows.map((row) => this.view(row))
    const needle = query.q?.toLowerCase() ?? ""
    const digits = needle.replace(/\D/g, "")
    // The priority, the employee and the search narrow every number on the page.
    const others = every.filter(
      (ticket) =>
        (query.priority === "all" || ticket.priority === query.priority) &&
        (!query.owner || (query.owner === NOBODY ? !ticket.owner : ticket.owner === query.owner)) &&
        (!needle ||
          `${ticket.subject} ${ticket.contactName ?? ""} ${ticket.contactEmail ?? ""} ${ticket.summary}`
            .toLowerCase()
            .includes(needle) ||
          (digits.length > 0 &&
            (String(ticket.number).includes(digits) ||
              (ticket.contactPhone ?? "").includes(digits))))
    )
    const active = (ticket: { status: TicketStatus }) =>
      ticket.status === "new" || ticket.status === "open" || ticket.status === "waiting"
    const done = (ticket: { status: TicketStatus }) =>
      ticket.status === "resolved" || ticket.status === "closed"
    const inStatus = (ticket: { status: TicketStatus; late: boolean }) =>
      query.status === "all"
        ? true
        : query.status === "active"
          ? active(ticket)
          : query.status === "late"
            ? ticket.late
            : query.status === "done"
              ? done(ticket)
              : ticket.status === query.status
    // The numbers by status follow the chosen door; the numbers by door follow the chosen
    // status. So each number says how many rows its own press would show.
    const within = others.filter(
      (ticket) => query.source === "all" || ticket.source === query.source
    )
    const shown = others.filter(inStatus)
    const answered = every.filter((ticket) => ticket.firstResponseAt)
    const minutes = answered
      .slice(0, 200)
      .map(
        (ticket) =>
          (new Date(ticket.firstResponseAt as string).getTime() -
            new Date(ticket.createdAt).getTime()) /
          60_000
      )
    return {
      counts: {
        all: within.length,
        active: within.filter(active).length,
        new: within.filter((ticket) => ticket.status === "new").length,
        open: within.filter((ticket) => ticket.status === "open").length,
        waiting: within.filter((ticket) => ticket.status === "waiting").length,
        late: within.filter((ticket) => ticket.late).length,
        resolved: within.filter((ticket) => ticket.status === "resolved").length,
        closed: within.filter((ticket) => ticket.status === "closed").length,
        done: within.filter(done).length,
      },
      // How many of the tickets in the chosen status came in by each door.
      sources: {
        all: shown.length,
        chat: shown.filter((ticket) => ticket.source === "chat").length,
        website: shown.filter((ticket) => ticket.source === "website").length,
        platform: shown.filter((ticket) => ticket.source === "platform").length,
        manual: shown.filter((ticket) => ticket.source === "manual").length,
      },
      // Every ticket the company has, whatever is chosen.
      total: every.length,
      // The usual wait for a first answer, in minutes (null: nothing answered yet).
      firstAnswerMinutes:
        minutes.length > 0
          ? Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length)
          : null,
      owners: [...new Set(every.map((ticket) => ticket.owner).filter(Boolean))] as string[],
      items: within.filter(inStatus).slice(0, 500),
    }
  }

  private async row(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_tickets where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  // The ticket with everything that happened on it, oldest first: for a chat ticket the
  // conversation's own messages are part of it.
  async get(organizationId: string, id: string) {
    const row = await this.row(organizationId, id)
    const ticket = this.view(row)
    const events = await this.db.query<Row>(
      `select id, kind, body, author_name, via, created_at from biz_ticket_events
       where ticket_id = $1 order by created_at`,
      [id]
    )
    const timeline: Array<{
      id: string
      kind: string
      body: string
      author: string | null
      via: string | null
      at: string
    }> = events.rows.map((event) => ({
      id: String(event.id),
      kind: String(event.kind),
      body: String(event.body ?? ""),
      author: text(event.author_name),
      via: text(event.via),
      at: iso(event.created_at) as string,
    }))
    if (ticket.conversationId) {
      const messages = await this.db.query<Row>(
        `select id, direction, sender, sender_name, body, media_kind, created_at
         from biz_messages where conversation_id = $1 order by created_at desc limit 200`,
        [ticket.conversationId]
      )
      // What was said shortly before the ticket opened is why it opened.
      const from = new Date(ticket.createdAt).getTime() - 6 * 60 * 60_000
      const until = ticket.resolvedAt
        ? new Date(ticket.resolvedAt).getTime() + 60 * 60_000
        : Number.POSITIVE_INFINITY
      for (const message of messages.rows) {
        const at = new Date(message.created_at as string).getTime()
        if (at < from || at > until) continue
        timeline.push({
          id: String(message.id),
          kind: message.direction === "in" ? "customer" : message.sender === "ai" ? "ai" : "reply",
          body: String(message.body) || (message.media_kind ? "[مرفق]" : ""),
          author: text(message.sender_name),
          via: "chat",
          at: iso(message.created_at) as string,
        })
      }
      // In the same instant, what the customer said comes before what it caused.
      const rank = (entry: { via: string | null }) => (entry.via === "chat" ? 0 : 1)
      timeline.sort((a, b) => a.at.localeCompare(b.at) || rank(a) - rank(b))
    }
    let replyUntil: string | null = null
    if (ticket.conversationId) {
      const chat = await this.db.query<Row>(
        `select last_inbound_at from biz_conversations where organization_id = $1 and id = $2`,
        [organizationId, ticket.conversationId]
      )
      const last = chat.rows[0]?.last_inbound_at
        ? new Date(chat.rows[0].last_inbound_at as string).getTime() + 24 * 60 * 60_000
        : 0
      replyUntil = last > this.now().getTime() ? new Date(last).toISOString() : null
    }
    return {
      ...ticket,
      // How an answer written here reaches the customer.
      replyWay: ticket.conversationId
        ? ("chat" as const)
        : ticket.contactEmail && this.deps.sendEmail
          ? ("email" as const)
          : ("manual" as const),
      // A chat answer is free for 24 hours after the customer's last message (null: closed).
      replyUntil,
      timeline,
    }
  }

  // ---- Writing ----

  private async event(
    organizationId: string,
    ticketId: string,
    kind: string,
    body: string,
    author: string | null = null,
    via: string | null = null
  ) {
    await this.db.query(
      `insert into biz_ticket_events (id, organization_id, ticket_id, kind, body, author_name,
         via, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [randomUUID(), organizationId, ticketId, kind, body, author, via, this.stamp()]
    )
  }

  private async insert(organizationId: string, input: NewTicket) {
    const settings = await this.settings(organizationId)
    const now = this.now()
    const id = randomUUID()
    const due = new Date(now.getTime() + FIRST_ANSWER_HOURS[input.priority] * 60 * 60_000)
    // Two tickets opening in the same instant would take the same number: the second tries
    // again with the next.
    for (let attempt = 0; ; attempt += 1) {
      const last = await this.db.query<{ number: number | null }>(
        `select max(number) as number from biz_tickets where organization_id = $1`,
        [organizationId]
      )
      const number = Math.max(1000, Number(last.rows[0]?.number ?? 0)) + 1
      try {
        await this.db.query(
          `insert into biz_tickets (id, organization_id, number, source, channel, conversation_id,
             lead_id, contact_name, contact_phone, contact_email, subject, summary, category,
             priority, status, owner_name, opened_by, meta, created_at, updated_at, due_at,
             last_customer_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'new', $15, $16,
             $17::jsonb, $18, $18, $19, $20)`,
          [
            id,
            organizationId,
            number,
            input.source,
            input.channel ?? null,
            input.conversationId ?? null,
            input.leadId ?? null,
            input.contactName?.slice(0, 160) || null,
            input.contactPhone?.slice(0, 32) || null,
            input.contactEmail?.slice(0, 254) || null,
            input.subject.slice(0, 200) || "طلب دعم",
            input.summary.slice(0, 2_000),
            input.category,
            input.priority,
            input.owner === undefined ? settings.defaultOwner : input.owner || null,
            input.openedBy,
            input.meta ? JSON.stringify(input.meta) : null,
            now,
            due,
            input.openedBy === "agent" ? null : now,
          ]
        )
        return { id, number }
      } catch (error) {
        if (attempt >= 3) throw error
      }
    }
  }

  // ---- Telling the team ----

  // The tickets nobody has touched yet, newest first: the count beside «التذاكر» and the note
  // that shows when one arrives.
  async fresh(organizationId: string) {
    const found = await this.db.query<Row>(
      `select id, number, subject, source, channel, priority, contact_name, created_at
       from biz_tickets where organization_id = $1 and status = 'new'
       order by created_at desc limit 50`,
      [organizationId]
    )
    return {
      items: found.rows.map((row) => ({
        id: String(row.id),
        number: Number(row.number),
        subject: String(row.subject),
        source: String(row.source) as TicketSource,
        channel: text(row.channel),
        priority: String(row.priority) as TicketPriority,
        contactName: text(row.contact_name),
      })),
    }
  }

  // Who hears of a new ticket: the addresses the company wrote, or everyone on its team.
  private async alertPeople(organizationId: string, written: string | null) {
    const chosen = emailsOf(written)
    if (chosen.length > 0) return chosen.slice(0, ALERT_PEOPLE)
    const owner = await this.db.query<{ email: string | null }>(
      `select u.email from organizations o join users u on u.id = o.owner_user_id
       where o.id = $1`,
      [organizationId]
    )
    const members = await this.db
      .query<{ email: string | null }>(
        `select u.email from memberships m join users u on u.id = m.user_id
         where m.organization_id = $1 and m.deleted_at is null`,
        [organizationId]
      )
      .catch(() => ({ rows: [] as Array<{ email: string | null }> }))
    return emailsOf([...owner.rows, ...members.rows].map((row) => row.email ?? "").join(" ")).slice(
      0,
      ALERT_PEOPLE
    )
  }

  // A ticket just came in by itself (a chat, the website, the platform): the team is told by
  // email, in the background. Nothing waits for it and a failed email never stops a ticket.
  private tell(organizationId: string, id: string) {
    if (!this.deps.sendEmail) return
    const job = this.alert(organizationId, id)
      .catch((error: unknown) => console.error("business.ticket_alert_failed", error))
      .finally(() => this.reading.delete(job))
    this.reading.add(job)
  }

  // The ticket in a few lines, with the way to it: the body of every email to the team.
  private describe(row: Row, id: string) {
    const person = [row.contact_name, row.contact_phone, row.contact_email]
      .map((value) => text(value))
      .filter(Boolean)
      .join(" · ")
    const base = (this.deps.appUrl ?? "").replace(/\/$/, "")
    return [
      `العنوان: ${row.subject}`,
      person ? `العميل: ${person}` : null,
      `الأولوية: ${PRIORITY_WORD[String(row.priority)] ?? row.priority}`,
      row.owner_name ? `الموظف المسؤول: ${row.owner_name}` : null,
      row.summary ? `\n${row.summary}` : null,
      base ? `\nفتح التذكرة: ${base}/business/tickets/${id}/` : null,
    ].filter((line): line is string => line !== null)
  }

  private async alert(organizationId: string, id: string) {
    const sendEmail = this.deps.sendEmail
    if (!sendEmail) return
    const settings = await this.settings(organizationId)
    if (!settings.alertTeam) return
    const people = await this.alertPeople(organizationId, settings.alertEmails)
    const day = this.now().toISOString().slice(0, 10)
    const counted = this.alerted.get(organizationId)
    const count = counted?.day === day ? counted.count : 0
    const room = people.slice(0, Math.max(0, DAILY_ALERT_EMAIL - count))
    if (room.length === 0) return
    this.alerted.set(organizationId, { day, count: count + room.length })
    const row = await this.row(organizationId, id)
    const company = await this.companyName(organizationId)
    const door =
      row.source === "chat"
        ? (CHANNEL_WORD[String(row.channel ?? "")] ?? SOURCE_WORD.chat)
        : (SOURCE_WORD[String(row.source)] ?? String(row.source))
    const lines = [`وصلت تذكرة جديدة رقم #${row.number} من ${door}.`, "", ...this.describe(row, id)]
    await Promise.allSettled(
      room.map((to) =>
        sendEmail({
          to,
          subject: `تذكرة جديدة #${row.number}: ${row.subject}`,
          text: lines.join("\n"),
          fromName: company,
          replyTo: null,
        })
      )
    )
  }

  // The potential customer already known by that mobile or email.
  private async knownLead(organizationId: string, phone: string | null, email: string | null) {
    const phoneValue = phoneKey(phone)
    const emailValue = emailKey(email)
    if (!phoneValue && !emailValue) return null
    const found = await this.db.query<{ id: string }>(
      `select id from biz_leads where organization_id = $1
         and (($2::text is not null and phone_key = $2) or ($3::text is not null and email_key = $3))
       order by lead_at limit 1`,
      [organizationId, phoneValue, emailValue]
    )
    return found.rows[0]?.id ?? null
  }

  // A person on the team writes a ticket down.
  async create(organizationId: string, input: z.infer<typeof ticketCreateSchema>, userId: string) {
    const author = await this.userOf(userId)
    const saved = await this.insert(organizationId, {
      source: "manual",
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      contactEmail: emailKey(input.contactEmail),
      leadId: await this.knownLead(organizationId, input.contactPhone, input.contactEmail),
      subject: input.subject,
      summary: input.details.slice(0, 300),
      category: input.category,
      priority: input.priority,
      owner: input.owner,
      openedBy: "agent",
    })
    await this.event(organizationId, saved.id, "created", "", author.name)
    if (input.details) {
      await this.event(organizationId, saved.id, "note", input.details, author.name)
    }
    return this.get(organizationId, saved.id)
  }

  async patch(
    organizationId: string,
    id: string,
    input: z.infer<typeof ticketPatchSchema>,
    userId: string
  ) {
    const author = await this.userOf(userId)
    await this.change(organizationId, id, input, author.name)
    return this.get(organizationId, id)
  }

  // The change itself, whoever made it: a person on the team, or one of the company's rules.
  private async change(
    organizationId: string,
    id: string,
    input: z.infer<typeof ticketPatchSchema>,
    by: string | null
  ) {
    const row = await this.row(organizationId, id)
    const author = { name: by }
    const now = this.now()
    if (input.status !== undefined && input.status !== row.status) {
      const done = input.status === "resolved" || input.status === "closed"
      await this.db.query(
        `update biz_tickets set status = $3, resolved_at = $4, updated_at = $5
         where organization_id = $1 and id = $2`,
        [organizationId, id, input.status, done ? (row.resolved_at ?? now) : null, now]
      )
      await this.event(organizationId, id, "status", input.status, author.name)
    }
    if (input.priority !== undefined && input.priority !== row.priority) {
      // The first answer's time moves with the priority while nobody has answered.
      const due = new Date(
        new Date(row.created_at as string).getTime() +
          FIRST_ANSWER_HOURS[input.priority] * 60 * 60_000
      )
      await this.db.query(
        `update biz_tickets set priority = $3, due_at = $4, updated_at = $5
         where organization_id = $1 and id = $2`,
        [organizationId, id, input.priority, row.first_response_at ? row.due_at : due, now]
      )
      await this.event(organizationId, id, "priority", input.priority, author.name)
    }
    if (input.owner !== undefined && (input.owner || null) !== (row.owner_name ?? null)) {
      await this.db.query(
        `update biz_tickets set owner_name = $3, updated_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, id, input.owner || null, now]
      )
      await this.event(organizationId, id, "assign", input.owner || "", author.name)
    }
    if (input.category !== undefined && input.category !== row.category) {
      await this.db.query(
        `update biz_tickets set category = $3, updated_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, id, input.category, now]
      )
    }
    if (input.subject !== undefined && input.subject !== row.subject) {
      await this.db.query(
        `update biz_tickets set subject = $3, updated_at = $4
         where organization_id = $1 and id = $2`,
        [organizationId, id, input.subject, now]
      )
    }
  }

  // ---- What the company's automations do to a ticket (business/automation.ts) ----

  // The ticket as a rule needs it; null when it is gone.
  async forRule(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select id, number, subject, status, priority, category, source, owner_name, lead_id,
              contact_name, contact_phone, contact_email, conversation_id
       from biz_tickets where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const row = found.rows[0]
    if (!row) return null
    return {
      id: String(row.id),
      number: Number(row.number),
      status: String(row.status) as TicketStatus,
      owner: text(row.owner_name),
      leadId: text(row.lead_id),
      name: text(row.contact_name),
      phone: text(row.contact_phone),
      email: text(row.contact_email),
    }
  }

  async changeByRule(
    organizationId: string,
    id: string,
    input: { owner?: string; status?: TicketStatus; priority?: TicketPriority },
    by: string
  ) {
    await this.change(organizationId, id, input, by)
  }

  // A note among the team. It does not count as work on the ticket: its clock is left alone.
  async noteByRule(organizationId: string, id: string, body: string, by: string) {
    await this.row(organizationId, id)
    await this.event(organizationId, id, "note", body, by)
  }

  // A message to the customer the way the ticket came: in its chat, or by email. It is not a
  // person's answer, so the first answer's time keeps running.
  async sayByRule(
    organizationId: string,
    id: string,
    body: string,
    by: string
  ): Promise<"chat" | "email" | null> {
    const row = await this.row(organizationId, id)
    if (row.conversation_id && this.deps.chat) {
      await this.deps.chat.notice(organizationId, String(row.conversation_id), body)
      return "chat"
    }
    if (row.contact_email && this.deps.sendEmail) {
      const company = await this.companyName(organizationId)
      await this.deps.sendEmail({
        to: String(row.contact_email),
        subject: `${company}: بخصوص طلبكم رقم #${row.number}`,
        text: `${body}\n\n${company}\nرقم التذكرة: #${row.number} · ${row.subject}`,
        fromName: company,
        replyTo: null,
      })
      await this.event(organizationId, id, "reply", body, by, "email")
      return "email"
    }
    return null
  }

  // An email about the ticket to people on the team (a late ticket, a pressing one).
  async alertByRule(
    organizationId: string,
    id: string,
    emails: string,
    note: string | null,
    by: string
  ): Promise<number> {
    const sendEmail = this.deps.sendEmail
    if (!sendEmail) return 0
    const people = emailsOf(emails).slice(0, ALERT_PEOPLE)
    if (people.length === 0) return 0
    const row = await this.row(organizationId, id)
    const company = await this.companyName(organizationId)
    const lines = [`${by}: التذكرة رقم #${row.number}.`, note ? `\n${note}` : null, ""]
      .filter((line): line is string => line !== null)
      .concat(this.describe(row, id))
    const sent = await Promise.allSettled(
      people.map((to) =>
        sendEmail({
          to,
          subject: `تنبيه: التذكرة #${row.number}: ${row.subject}`,
          text: lines.join("\n"),
          fromName: company,
          replyTo: null,
        })
      )
    )
    return sent.filter((entry) => entry.status === "fulfilled").length
  }

  // A note the team writes among themselves: the customer never sees it.
  async note(organizationId: string, id: string, body: string, userId: string) {
    await this.row(organizationId, id)
    const author = await this.userOf(userId)
    await this.event(organizationId, id, "note", body, author.name)
    await this.db.query(
      `update biz_tickets set updated_at = $3 where organization_id = $1 and id = $2`,
      [organizationId, id, this.now()]
    )
    return this.get(organizationId, id)
  }

  private async markAnswered(organizationId: string, id: string) {
    const now = this.now()
    await this.db.query(
      `update biz_tickets set first_response_at = coalesce(first_response_at, $3),
         status = case when status = 'new' then 'open' else status end, updated_at = $3
       where organization_id = $1 and id = $2`,
      [organizationId, id, now]
    )
  }

  // The team answers the customer: in the chat the ticket came from, by email for a website or
  // platform ticket that has one, and otherwise the answer is kept as what the team told the
  // customer by its own means (a call).
  async reply(organizationId: string, id: string, body: string, userId: string) {
    const row = await this.row(organizationId, id)
    if (row.status === "closed") {
      throw refuse("BUSINESS_TICKET_CLOSED", "The ticket is closed.")
    }
    const author = await this.userOf(userId)
    if (row.conversation_id) {
      if (!this.deps.chat) {
        throw refuse("BUSINESS_UNAVAILABLE", "The conversations inbox is not set up.", 503)
      }
      // The answer is a message of the conversation, and shows on the ticket as one.
      await this.deps.chat.reply(organizationId, String(row.conversation_id), body, userId)
    } else if (row.contact_email && this.deps.sendEmail) {
      const since = new Date(this.now().getTime() - 24 * 60 * 60_000)
      const sent = await this.db.query<Row>(
        `select created_at from biz_ticket_events
         where organization_id = $1 and kind = 'reply' and via = 'email'`,
        [organizationId]
      )
      if (
        sent.rows.filter((entry) => new Date(entry.created_at as string) >= since).length >=
        DAILY_EMAIL
      ) {
        throw refuse("BUSINESS_TICKET_EMAIL_LIMIT", "The daily email limit was reached.", 429)
      }
      const company = await this.companyName(organizationId)
      await this.deps.sendEmail({
        to: String(row.contact_email),
        subject: `${company}: بخصوص طلبكم رقم #${row.number}`,
        text: `${body}\n\n${company}\nرقم التذكرة: #${row.number} · ${row.subject}`,
        fromName: company,
        // The customer's answer goes to the employee who wrote.
        replyTo: author.email,
      })
      await this.event(organizationId, id, "reply", body, author.name, "email")
    } else {
      await this.event(organizationId, id, "reply", body, author.name, "manual")
    }
    await this.markAnswered(organizationId, id)
    return this.get(organizationId, id)
  }

  // ---- The chat door ----

  private latestOf(rows: Row[], statuses: string[]) {
    return rows.find((row) => statuses.includes(String(row.status))) ?? null
  }

  private async ticketsOf(organizationId: string, conversationId: string) {
    const found = await this.db.query<Row>(
      `select * from biz_tickets where organization_id = $1 and conversation_id = $2
       order by created_at desc`,
      [organizationId, conversationId]
    )
    return found.rows
  }

  private async conversation(organizationId: string, conversationId: string) {
    const found = await this.db.query<Row>(
      `select * from biz_conversations where organization_id = $1 and id = $2`,
      [organizationId, conversationId]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  private async history(conversationId: string) {
    const recent = await this.db.query<Row>(
      `select direction, body, media_kind, created_at from biz_messages
       where conversation_id = $1 order by created_at desc limit ${HISTORY}`,
      [conversationId]
    )
    return recent.rows.reverse().map((entry) => ({
      from: entry.direction === "in" ? ("customer" as const) : ("company" as const),
      text: String(entry.body) || "[مرفق]",
    }))
  }

  // Reads the conversation: by the AI when the package has it, by the rules otherwise (and when
  // the AI fails: a customer in trouble is not lost to an outage).
  private async readChat(organizationId: string, chat: Row, history: TicketReadRequest["history"]) {
    const theirs = history
      .filter((line) => line.from === "customer")
      .slice(-3)
      .map((line) => line.text)
      .join(" ")
    const byRule = () => ({ ...readTicketByRule(theirs), by: "rule" as const })
    if (!this.deps.reader || !(await this.plan(organizationId)).businessAi) return byRule()
    try {
      const read = await this.deps.reader.read({
        companyName: await this.companyName(organizationId),
        channelName: CHANNEL_NAME[String(chat.channel)] ?? "واتساب",
        customerName: text(chat.contact_name),
        history,
      })
      return { ...read, by: "ai" as const }
    } catch (error) {
      console.error("business.ticket_reading_failed", error)
      return byRule()
    }
  }

  private async openFromChat(
    organizationId: string,
    chat: Row,
    read: TicketReading,
    openedBy: "ai" | "rule" | "agent"
  ) {
    const channel = String(chat.channel ?? "whatsapp")
    const saved = await this.insert(organizationId, {
      source: "chat",
      channel,
      conversationId: String(chat.id),
      leadId: text(chat.lead_id),
      contactName: text(chat.contact_name),
      contactPhone: channel === "whatsapp" ? String(chat.contact_key) : null,
      subject: read.subject.trim() || "طلب دعم من المحادثة",
      summary: read.summary.trim(),
      category: read.category,
      priority: read.priority,
      openedBy,
    })
    await this.event(organizationId, saved.id, "created", "")
    if (openedBy !== "agent") this.tell(organizationId, saved.id)
    return saved
  }

  // A customer's message arrived in a conversation (called by the inbox before its AI answers).
  async incoming(organizationId: string, conversationId: string, plain: boolean) {
    const settings = await this.settings(organizationId)
    const tickets = await this.ticketsOf(organizationId, conversationId)
    const now = this.now()
    // A ticket still being worked on: the message is part of it, whatever it says.
    const active = this.latestOf(tickets, ["new", "open", "waiting"])
    if (active) {
      await this.db.query(
        `update biz_tickets set last_customer_at = $3, updated_at = $3,
           status = case when status = 'waiting' then 'open' else status end
         where organization_id = $1 and id = $2`,
        [organizationId, active.id, now]
      )
      return
    }
    // A picture or a voice note alone says nothing a reader can sort.
    if (!settings.chatAuto || !plain) return
    if (!(await this.plan(organizationId)).businessPro) return
    const day = now.toISOString().slice(0, 10)
    const reads = this.reads.get(conversationId)
    const count = reads?.day === day ? reads.count : 0
    if (count >= READS_A_DAY) return
    this.reads.set(conversationId, { day, count: count + 1 })

    const chat = await this.conversation(organizationId, conversationId)
    const read = await this.readChat(organizationId, chat, await this.history(conversationId))
    // "Other" (a greeting, a thank-you) does not unsay what the conversation is about.
    if (read.intent !== "other" || !chat.intent) {
      await this.db.query(
        `update biz_conversations set intent = $3 where organization_id = $1 and id = $2`,
        [organizationId, conversationId, read.intent]
      )
    }
    if (read.intent !== "support") return

    // Resolved a short while ago and the customer is back with a problem: the same ticket.
    const resolved = this.latestOf(tickets, ["resolved"])
    if (
      resolved?.resolved_at &&
      new Date(resolved.resolved_at as string).getTime() + REOPEN_MS > now.getTime()
    ) {
      await this.db.query(
        `update biz_tickets set status = 'open', resolved_at = null, last_customer_at = $3,
           updated_at = $3
         where organization_id = $1 and id = $2`,
        [organizationId, resolved.id, now]
      )
      await this.event(organizationId, String(resolved.id), "status", "reopened")
      await this.waitForPerson(organizationId, conversationId)
      return
    }
    const saved = await this.openFromChat(organizationId, chat, read, read.by)
    await this.waitForPerson(organizationId, conversationId)
    if (settings.acknowledge && this.deps.chat) {
      const theirs = String(chat.last_text ?? "")
      const line =
        /[؀-ۿ]/.test(theirs) || !/[a-z]/i.test(theirs)
          ? `تم تسجيل طلبكم برقم #${saved.number}، وسيتابعه فريق الدعم معكم هنا.`
          : `We've logged your request as ticket #${saved.number}. Our support team will follow up with you here.`
      await this.deps.chat
        .notice(organizationId, conversationId, line)
        .catch((error: unknown) => console.error("business.ticket_notice_failed", error))
    }
  }

  // A support matter is a person's to settle: the conversation waits for one.
  private async waitForPerson(organizationId: string, conversationId: string) {
    await this.db.query(
      `update biz_conversations set status = 'handoff' where organization_id = $1 and id = $2`,
      [organizationId, conversationId]
    )
  }

  // A person on the team answered in the conversation itself: its ticket has its first answer.
  async answered(organizationId: string, conversationId: string) {
    const active = this.latestOf(await this.ticketsOf(organizationId, conversationId), [
      "new",
      "open",
      "waiting",
    ])
    if (active) await this.markAnswered(organizationId, String(active.id))
  }

  // A person on the team says this conversation is a support matter. Answers the ticket (the
  // one already open for the conversation, when there is one).
  async openForConversation(organizationId: string, conversationId: string, userId: string) {
    const chat = await this.conversation(organizationId, conversationId)
    const active = this.latestOf(await this.ticketsOf(organizationId, conversationId), [
      "new",
      "open",
      "waiting",
    ])
    if (active) return this.get(organizationId, String(active.id))
    const history = await this.history(conversationId)
    const read = history.some((line) => line.from === "customer")
      ? await this.readChat(organizationId, chat, history)
      : { ...readTicketByRule(""), by: "rule" as const }
    const author = await this.userOf(userId)
    const saved = await this.openFromChat(
      organizationId,
      chat,
      {
        ...read,
        subject: read.subject || String(chat.last_text ?? "").slice(0, 80),
        summary: read.summary || String(chat.last_text ?? ""),
      },
      "agent"
    )
    await this.event(organizationId, saved.id, "note", "فُتحت التذكرة من المحادثة", author.name)
    await this.db.query(
      `update biz_conversations set intent = 'support' where organization_id = $1 and id = $2`,
      [organizationId, conversationId]
    )
    return this.get(organizationId, saved.id)
  }

  // A conversation flow opens a ticket with what it gathered (business/chat-flows.ts). A
  // conversation with a ticket still being worked on gets the gathered lines as a note on it.
  async openFromFlow(
    organizationId: string,
    conversationId: string,
    ticket: { subject: string; details: string; owner: string | null }
  ) {
    const chat = await this.conversation(organizationId, conversationId)
    const active = this.latestOf(await this.ticketsOf(organizationId, conversationId), [
      "new",
      "open",
      "waiting",
    ])
    if (active) {
      if (ticket.details) {
        await this.event(organizationId, String(active.id), "note", ticket.details, "مسار المحادثة")
      }
      return { id: String(active.id) }
    }
    const read = readTicketByRule(`${ticket.subject} ${ticket.details}`)
    const saved = await this.openFromChat(
      organizationId,
      chat,
      { ...read, subject: ticket.subject, summary: ticket.details },
      "rule"
    )
    if (ticket.owner) {
      await this.db.query(
        `update biz_tickets set owner_name = $3 where organization_id = $1 and id = $2`,
        [organizationId, saved.id, ticket.owner]
      )
    }
    await this.db.query(
      `update biz_conversations set intent = 'support' where organization_id = $1 and id = $2`,
      [organizationId, conversationId]
    )
    return { id: saved.id }
  }

  // The ticket of each conversation, for the inbox's list: the one being worked on, else the
  // latest.
  async byConversation(organizationId: string) {
    const found = await this.db.query<Row>(
      `select id, number, status, conversation_id from biz_tickets
       where organization_id = $1 and conversation_id is not null order by created_at desc`,
      [organizationId]
    )
    const map = new Map<string, { id: string; number: number; status: string }>()
    for (const row of found.rows) {
      const key = String(row.conversation_id)
      const held = map.get(key)
      const live = ["new", "open", "waiting"].includes(String(row.status))
      if (!held || (live && !["new", "open", "waiting"].includes(held.status))) {
        map.set(key, { id: String(row.id), number: Number(row.number), status: String(row.status) })
      }
    }
    return map
  }

  // ---- The website and platform door ----

  // A ticket sent by the company's website or platform with its website key. Answers null when
  // the key names no company.
  async submit(key: string, body: Record<string, unknown>) {
    const owner = await this.db.query<{ organization_id: string }>(
      `select organization_id from biz_settings where capture_key = $1`,
      [key]
    )
    const organizationId = owner.rows[0]?.organization_id
    if (!organizationId) return null
    if (!(await this.plan(organizationId)).businessPro) return null

    // The same field under the names forms give it, any letter case.
    const fields = new Map<string, string>()
    for (const [name, value] of Object.entries(body)) {
      if (value === null || value === undefined || typeof value === "object") continue
      const line = String(value).trim()
      if (line) fields.set(name.toLowerCase().replace(/[\s_-]+/g, ""), line)
    }
    const pick = (max: number, ...names: string[]) => {
      for (const name of names) {
        const value = fields.get(name)
        if (value) return value.slice(0, max)
      }
      return null
    }
    const message = pick(
      5_000,
      "message",
      "description",
      "details",
      "body",
      "comment",
      "notes",
      "الرسالة",
      "الوصف"
    )
    const subject =
      pick(200, "subject", "title", "topic", "العنوان") ?? message?.split("\n")[0].slice(0, 80)
    if (!subject || (subject.length < 3 && !message)) {
      throw refuse("BUSINESS_TICKET_EMPTY", "The ticket has no subject or message.", 400)
    }
    const first = pick(80, "firstname", "first")
    const last = pick(80, "lastname", "last")
    const name =
      pick(160, "name", "fullname", "contactname", "الاسم") ??
      ([first, last].filter(Boolean).join(" ") || null)
    const email = emailKey(pick(254, "email", "emailaddress", "البريد"))
    const phone = pick(32, "phone", "mobile", "phonenumber", "tel", "الجوال")
    const said = (pick(20, "ticketsource", "origin", "source") ?? "").toLowerCase()
    const source: TicketSource = said === "platform" || said === "app" ? "platform" : "website"
    const now = this.now()

    // The same form sent twice (a double tap, a retry) is one ticket.
    const recent = await this.db.query<Row>(
      `select id, number, subject, contact_email, contact_phone, created_at from biz_tickets
       where organization_id = $1 and source = $2 order by created_at desc limit 20`,
      [organizationId, source]
    )
    const twin = recent.rows.find(
      (row) =>
        row.subject === subject.slice(0, 200) &&
        (row.contact_email ?? null) === email &&
        (row.contact_phone ?? null) === (phone ?? null) &&
        now.getTime() - new Date(row.created_at as string).getTime() < 10 * 60_000
    )
    if (twin) return { id: String(twin.id), number: Number(twin.number), created: false }

    const words = `${subject} ${message ?? ""}`
    const byRule = readTicketByRule(words)
    const asked = (pick(16, "category") ?? "").toLowerCase() as TicketCategory
    const urgency = (pick(8, "priority") ?? "").toLowerCase() as TicketPriority
    const meta: Record<string, string> = {}
    const page = pick(300, "page", "pageurl", "url", "landingpage")
    const customerRef = pick(120, "customerid", "userid", "accountid", "customer")
    const orderRef = pick(120, "order", "orderid", "ordernumber", "رقمالطلب")
    if (page) meta.page = page
    if (customerRef) meta.customerRef = customerRef
    if (orderRef) meta.orderRef = orderRef
    const saved = await this.insert(organizationId, {
      source,
      contactName: name,
      contactPhone: phone,
      contactEmail: email,
      leadId: await this.knownLead(organizationId, phone, email),
      subject,
      summary: (message ?? subject).slice(0, 300),
      category: TICKET_CATEGORIES.includes(asked) ? asked : byRule.category,
      priority: TICKET_PRIORITIES.includes(urgency) ? urgency : byRule.priority,
      openedBy: "customer",
      meta: Object.keys(meta).length > 0 ? meta : null,
    })
    await this.event(organizationId, saved.id, "customer", message ?? subject, name)
    this.tell(organizationId, saved.id)
    // The AI's reading comes after the customer has their answer: nothing here waits for it.
    const job = this.refine(organizationId, saved.id, source, name, words, {
      category: !TICKET_CATEGORIES.includes(asked),
      priority: !TICKET_PRIORITIES.includes(urgency),
    })
      .catch((error: unknown) => console.error("business.ticket_refine_failed", error))
      .finally(() => this.reading.delete(job))
    this.reading.add(job)
    return { ...saved, created: true }
  }

  // The AI reads a website or platform ticket: what it is about and how pressing, while nobody
  // on the team has touched it yet.
  private async refine(
    organizationId: string,
    id: string,
    source: TicketSource,
    name: string | null,
    words: string,
    may: { category: boolean; priority: boolean }
  ) {
    if (!this.deps.reader || !(await this.plan(organizationId)).businessAi) return
    const read = await this.deps.reader.read({
      companyName: await this.companyName(organizationId),
      channelName: CHANNEL_NAME[source] ?? "الموقع",
      customerName: name,
      history: [{ from: "customer", text: words.slice(0, 4_000) }],
    })
    // Sent as a ticket, so it is one whatever it reads as; only its sorting is the AI's.
    if (read.intent !== "support") return
    const row = await this.row(organizationId, id)
    if (row.status !== "new") return
    const priority = may.priority ? read.priority : (String(row.priority) as TicketPriority)
    await this.db.query(
      `update biz_tickets set summary = $3, category = $4, priority = $5, due_at = $6
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        read.summary.trim().slice(0, 2_000) || row.summary,
        may.category ? read.category : row.category,
        priority,
        new Date(
          new Date(row.created_at as string).getTime() + FIRST_ANSWER_HOURS[priority] * 60 * 60_000
        ),
      ]
    )
  }
}
