import { createHash, randomInt, timingSafeEqual } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { PlatformSettingsRepository } from "../platform-settings/types"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { AssistantActionView, AssistantMessageView, BookingAssistant } from "./assistant"

// The two other ways to reach «مساعد مدار» besides typing on its page:
//
//   - by voice: the person records what they want, a speech service writes it down, and it is
//     then a message like any other;
//   - on WhatsApp: the person links their own number (proved with a code), writes to Madar's
//     number, and the assistant answers there -- with that person's permissions, looked up
//     again at every message, so someone removed from the team is cut off at once.
//
// Neither adds a way to change anything: a change is still only prepared, and still runs only
// on the person's own "confirm" (a button or the word on WhatsApp).

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)

// ---- Voice ----------------------------------------------------------------------------------

const TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions"
const TRANSCRIBE_MODEL = "gpt-transcribe"
const MAX_AUDIO_BYTES = 6 * 1024 * 1024
const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
}

export class AssistantSpeech {
  constructor(
    private readonly platform: Pick<PlatformSettingsRepository, "get">,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  private async key(): Promise<string> {
    return (await this.platform.get()).speechApiKey.trim()
  }

  // Whether the microphone is offered at all (Madar Admin holds the speech service's key).
  async ready(): Promise<boolean> {
    return (await this.key()).length > 0
  }

  // What was said in a recording, as words.
  async transcribe(audio: Buffer, mimeType: string): Promise<string> {
    const key = await this.key()
    if (!key) throw refuse("BOOKING_ASSISTANT_VOICE_UNAVAILABLE", "Voice is not available.", 503)
    const kind = mimeType.split(";")[0].trim().toLowerCase()
    const extension = EXTENSIONS[kind]
    if (!extension || audio.length === 0 || audio.length > MAX_AUDIO_BYTES) {
      throw refuse("BOOKING_ASSISTANT_VOICE_INVALID", "That recording cannot be read.", 422)
    }
    const form = new FormData()
    form.append("file", new Blob([new Uint8Array(audio)], { type: kind }), `voice.${extension}`)
    form.append("model", TRANSCRIBE_MODEL)
    const response = await this.fetchFn(TRANSCRIBE_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null)
    const body = (await response?.json().catch(() => null)) as { text?: string } | null
    if (!response || response.status >= 400 || !body) {
      throw refuse("BOOKING_ASSISTANT_VOICE_FAILED", "The recording could not be understood.", 502)
    }
    const heard = text(body.text)
    if (!heard) throw refuse("BOOKING_ASSISTANT_VOICE_EMPTY", "Nothing was heard.", 422)
    return heard.slice(0, 2000)
  }
}

// ---- WhatsApp -------------------------------------------------------------------------------

const CODE_MINUTES = 10
const CODE_TRIES = 5
const YES = new Set([
  "تأكيد",
  "تاكيد",
  "أكد",
  "اكد",
  "نعم",
  "موافق",
  "تمام",
  "ايه",
  "إيه",
  "confirm",
  "yes",
  "ok",
])
const NO = new Set(["إلغاء", "الغاء", "الغ", "ألغ", "لا", "تراجع", "cancel", "no"])
const CONFIRM_WORD = "تأكيد"
const DECLINE_WORD = "إلغاء"

const hashCode = (userId: string, code: string) =>
  createHash("sha256").update(`${userId}:${code}`).digest("hex")
const plain = (words: string) =>
  words
    .trim()
    .toLowerCase()
    .replace(/[.!؟?،,]+$/u, "")
const when = (instant: string) =>
  new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Riyadh",
  }).format(new Date(instant))
const STATES: Record<string, string> = {
  confirmed: "مؤكد",
  cancelled: "ملغى",
  completed: "مكتمل",
  no_show: "لم يحضر",
}

// A prepared action in words, for a chat that has no card.
export function describeAction(view: AssistantActionView): string {
  const lines: string[] = []
  if (view.kind === "create_booking") {
    lines.push("📋 حجز جديد:")
    lines.push(
      `العميل: ${view.customerName ?? ""}${view.customerPhone ? ` (${view.customerPhone})` : ""}`
    )
    lines.push(`الخدمة: ${view.serviceName ?? ""}`)
    if (view.startsAt) lines.push(`الموعد: ${when(view.startsAt)}`)
    if (view.providerName) lines.push(`مع: ${view.providerName}`)
    if (view.price !== undefined) lines.push(`السعر: ${view.price} ر.س`)
  } else if (view.kind === "create_service") {
    lines.push("📋 خدمة جديدة:")
    lines.push(`الاسم: ${view.serviceName ?? ""}`)
    lines.push(`المدة: ${view.durationMinutes ?? 0} دقيقة`)
    lines.push(`السعر: ${view.price ?? 0} ر.س`)
  } else if (view.kind === "move_booking") {
    lines.push(`📋 نقل الحجز #${view.bookingNumber ?? ""} (${view.customerName ?? ""}):`)
    if (view.previousStartsAt) lines.push(`من: ${when(view.previousStartsAt)}`)
    if (view.startsAt) lines.push(`إلى: ${when(view.startsAt)}`)
    if (view.providerName) lines.push(`مع: ${view.providerName}`)
  } else if (view.kind === "create_provider") {
    lines.push("📋 مقدم خدمة جديد:")
    lines.push(`الاسم: ${view.providerName ?? ""}`)
    if (view.serviceNames?.length) lines.push(`الخدمات: ${view.serviceNames.join("، ")}`)
    if (view.startMinute !== undefined && view.endMinute !== undefined) {
      const clock = (minute: number) =>
        `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
      lines.push(`الدوام: ${clock(view.startMinute)} - ${clock(view.endMinute)}`)
    }
  } else if (view.kind === "update_service") {
    lines.push(`📋 تعديل خدمة «${view.serviceName ?? ""}»:`)
    if (view.newName) lines.push(`الاسم الجديد: ${view.newName}`)
    if (view.newPrice !== undefined) lines.push(`السعر الجديد: ${view.newPrice} ر.س`)
    if (view.newDurationMinutes !== undefined)
      lines.push(`المدة الجديدة: ${view.newDurationMinutes} دقيقة`)
    if (view.newActive !== undefined) lines.push(view.newActive ? "تفعيل الخدمة" : "إيقاف الخدمة")
  } else if (view.kind === "create_time_off") {
    lines.push(`📋 إجازة: ${view.providerName ?? "النشاط كله"}`)
    if (view.startsAt) lines.push(`من: ${when(view.startsAt)}`)
    if (view.endsAt) lines.push(`إلى: ${when(view.endsAt)}`)
    if (view.note) lines.push(`السبب: ${view.note}`)
  } else if (view.kind === "ask") {
    lines.push(`📝 ${view.title ?? ""}`)
    for (const field of view.fields ?? []) {
      lines.push(
        `- ${field.label}${field.options?.length ? ` (${field.options.join(" / ")})` : ""}`
      )
    }
  } else if (view.kind === "request_payment") {
    lines.push(`📋 رابط دفع للحجز #${view.bookingNumber ?? ""} (${view.customerName ?? ""}):`)
    lines.push(`الخدمة: ${view.serviceName ?? ""}`)
    lines.push(`المبلغ: ${view.price ?? 0} ر.س`)
  } else {
    lines.push(`📋 تغيير حالة الحجز #${view.bookingNumber ?? ""} (${view.customerName ?? ""}):`)
    lines.push(`الخدمة: ${view.serviceName ?? ""}`)
    lines.push(`الحالة الجديدة: ${STATES[view.status ?? ""] ?? view.status ?? ""}`)
  }
  return lines.join("\n")
}

interface InboundText {
  id: string
  phoneNumberId: string
  from: string
  // The words written or the title of the button tapped; null for a picture, a voice note...
  words: string | null
}

type WebhookMessage = {
  id?: string
  from?: string
  type?: string
  text?: { body?: string }
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
  button?: { text?: string }
}
type WebhookValue = { metadata?: { phone_number_id?: string }; messages?: WebhookMessage[] }
type WebhookPayload = { entry?: Array<{ changes?: Array<{ value?: WebhookValue }> }> }

export interface AssistantWhatsAppStatus {
  // Whether Madar's WhatsApp number can carry the assistant right now.
  available: boolean
  // The person's own number, and whether it was proved.
  phone: string | null
  verified: boolean
  // Madar's number to write to, as people dial it.
  number: string | null
}

interface Person {
  organizationId: string
  userId: string
  workspaceId: string | null
  canManage: boolean
}

export interface AssistantWhatsAppGateway {
  // The id of Madar's own number on WhatsApp; null while WhatsApp is not set up.
  phoneNumberId(): Promise<string | null>
  // That number as people dial it, for the page.
  displayNumber(): Promise<string | null>
  sendCode(organizationId: string, to: string, code: string): Promise<void>
  sendText(to: string, body: string, choices?: string[]): Promise<void>
  // What the person may do in the business now; null once they are no longer on its team.
  permissionsOf(userId: string, organizationId: string): Promise<string[] | null>
}

export class AssistantWhatsApp {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly assistant: BookingAssistant,
    private readonly gateway: AssistantWhatsAppGateway,
    private readonly now: () => Date = () => new Date()
  ) {}

  private async row(person: Pick<Person, "organizationId" | "userId">): Promise<Row | null> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_assistant_phones WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    return result.rows[0] ?? null
  }

  async status(
    person: Pick<Person, "organizationId" | "userId">
  ): Promise<AssistantWhatsAppStatus> {
    const [id, row] = await Promise.all([
      this.gateway.phoneNumberId().catch(() => null),
      this.row(person),
    ])
    return {
      available: id !== null,
      phone: text(row?.phone),
      verified: Boolean(row?.verified_at),
      number: id ? await this.gateway.displayNumber().catch(() => null) : null,
    }
  }

  // The person gives their number: a code goes to it on WhatsApp.
  async start(person: Person, rawPhone: string): Promise<AssistantWhatsAppStatus> {
    const phone = toWhatsAppNumber(rawPhone)
    if (!phone) throw refuse("BOOKING_ASSISTANT_PHONE_INVALID", "That is not a mobile number.", 422)
    if ((await this.gateway.phoneNumberId().catch(() => null)) === null) {
      throw refuse("BOOKING_ASSISTANT_WHATSAPP_UNAVAILABLE", "WhatsApp is not available.", 503)
    }
    const taken = await this.db.query<Row>(
      `SELECT organization_id, user_id FROM booking_assistant_phones
        WHERE phone = $1 AND verified_at IS NOT NULL`,
      [phone]
    )
    if (
      taken.rows.some(
        (row) => row.organization_id !== person.organizationId || row.user_id !== person.userId
      )
    ) {
      throw refuse("BOOKING_ASSISTANT_PHONE_TAKEN", "That number is linked to another account.")
    }
    const current = await this.row(person)
    const sentAt = current?.code_sent_at ? new Date(String(current.code_sent_at)).getTime() : 0
    if (this.now().getTime() - sentAt < 60_000) {
      throw refuse("BOOKING_ASSISTANT_CODE_WAIT", "Wait a minute before asking again.", 429)
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
    const expires = new Date(this.now().getTime() + CODE_MINUTES * 60_000).toISOString()
    await this.db.query(
      `DELETE FROM booking_assistant_phones WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    await this.db.query(
      `INSERT INTO booking_assistant_phones
         (organization_id, user_id, phone, code_hash, code_expires_at, code_attempts, code_sent_at)
       VALUES ($1, $2, $3, $4, $5, 0, $6)`,
      [
        person.organizationId,
        person.userId,
        phone,
        hashCode(person.userId, code),
        expires,
        this.now().toISOString(),
      ]
    )
    await this.gateway.sendCode(person.organizationId, phone, code)
    return this.status(person)
  }

  // The person types the code that reached their WhatsApp: the number is theirs.
  async verify(person: Person, code: string): Promise<AssistantWhatsAppStatus> {
    const row = await this.row(person)
    if (!row || row.verified_at || !row.code_hash) {
      throw refuse("BOOKING_ASSISTANT_CODE_INVALID", "Ask for a new code.", 422)
    }
    const expired = new Date(String(row.code_expires_at)).getTime() < this.now().getTime()
    if (expired || Number(row.code_attempts) >= CODE_TRIES) {
      throw refuse("BOOKING_ASSISTANT_CODE_INVALID", "Ask for a new code.", 422)
    }
    // The try is counted before it is compared.
    await this.db.query(
      `UPDATE booking_assistant_phones SET code_attempts = code_attempts + 1
        WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    const given = Buffer.from(hashCode(person.userId, code.trim()))
    const kept = Buffer.from(String(row.code_hash))
    if (given.length !== kept.length || !timingSafeEqual(given, kept)) {
      throw refuse("BOOKING_ASSISTANT_CODE_WRONG", "That code is not right.", 422)
    }
    await this.db.query(
      `UPDATE booking_assistant_phones
          SET verified_at = $3, code_hash = NULL, code_expires_at = NULL
        WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId, this.now().toISOString()]
    )
    await this.gateway
      .sendText(
        String(row.phone),
        "✅ تم ربط رقمك بمساعد مدار.\nاكتب لي هنا ما تريده، مثل: وش عندي اليوم؟"
      )
      .catch(() => undefined)
    return this.status(person)
  }

  async unlink(
    person: Pick<Person, "organizationId" | "userId">
  ): Promise<AssistantWhatsAppStatus> {
    await this.db.query(
      `DELETE FROM booking_assistant_phones WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    return this.status(person)
  }

  private inbound(payload: unknown): InboundText[] {
    const found: InboundText[] = []
    for (const entry of (payload as WebhookPayload | null)?.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const phoneNumberId = change.value?.metadata?.phone_number_id
        if (!phoneNumberId) continue
        for (const message of change.value?.messages ?? []) {
          if (!message.id || !message.from) continue
          found.push({
            id: message.id,
            phoneNumberId,
            from: toWhatsAppNumber(message.from) ?? message.from,
            words:
              text(message.text?.body) ??
              text(message.interactive?.button_reply?.title) ??
              text(message.interactive?.list_reply?.title) ??
              text(message.button?.text),
          })
        }
      }
    }
    return found
  }

  // Meta's webhook event. The messages written to Madar's number from a linked number are the
  // assistant's: they are answered here (after this returns -- Meta is not kept waiting) and
  // taken out of the event, so nothing else that reads it (the inbox, campaigns) sees them.
  async handleWebhook(payload: unknown): Promise<unknown> {
    const messages = this.inbound(payload)
    if (messages.length === 0) return payload
    const own = await this.gateway.phoneNumberId().catch(() => null)
    if (!own) return payload
    const mine = new Set<string>()
    for (const message of messages) {
      if (message.phoneNumberId !== own) continue
      const linked = await this.db.query<Row>(
        `SELECT organization_id, user_id, phone FROM booking_assistant_phones
          WHERE phone = $1 AND verified_at IS NOT NULL`,
        [message.from]
      )
      const link = linked.rows[0]
      if (!link) continue
      mine.add(message.id)
      const first = await this.db.query(
        `INSERT INTO booking_assistant_whatsapp_seen (message_id) VALUES ($1)
         ON CONFLICT (message_id) DO NOTHING RETURNING message_id`,
        [message.id]
      )
      if (first.rows.length === 0) continue
      void this.answer(link, message.words).catch((error: unknown) =>
        console.error("booking.assistant_whatsapp_failed", error)
      )
    }
    if (mine.size === 0) return payload
    const event = payload as WebhookPayload
    return {
      ...event,
      entry: (event.entry ?? []).map((entry) => ({
        ...entry,
        changes: (entry.changes ?? []).map((change) => ({
          ...change,
          value: change.value
            ? {
                ...change.value,
                messages: (change.value.messages ?? []).filter(
                  (message) => !message.id || !mine.has(message.id)
                ),
              }
            : change.value,
        })),
      })),
    }
  }

  private outcome(message: AssistantMessageView): string {
    const action = message.action
    if (!action) return "تم."
    if (action.status === "done") {
      return action.link ? `✅ تم. رابط الدفع للعميل:\n${action.link}` : "✅ تم التنفيذ."
    }
    if (action.status === "failed") return "تعذّر التنفيذ. افتح مدار للحجوزات وحاول من هناك."
    return "تم الإلغاء، ما تغيّر شيء."
  }

  // One message from a linked number, answered on WhatsApp. Public for the tests.
  async answer(link: Row, words: string | null): Promise<void> {
    const to = String(link.phone)
    const organizationId = String(link.organization_id)
    const userId = String(link.user_id)
    const permissions = await this.gateway.permissionsOf(userId, organizationId)
    if (!permissions || !permissions.includes("booking:view")) {
      await this.unlink({ organizationId, userId })
      await this.gateway.sendText(
        to,
        "انتهى ربط هذا الرقم بمساعد مدار. اربطه من جديد من صفحة المساعد."
      )
      return
    }
    const person: Person = {
      organizationId,
      userId,
      workspaceId: null,
      canManage: permissions.includes("booking:manage"),
    }
    if (!words) {
      await this.gateway.sendText(to, "اكتب لي رسالتك نصًا، وأجاوبك هنا.")
      return
    }
    try {
      const waiting = await this.assistant.pendingAction(person)
      const word = plain(words)
      // A form is answered in words, not with yes or no.
      if (waiting && waiting.action?.view.kind !== "ask" && (YES.has(word) || NO.has(word))) {
        const decided = await this.assistant.decide(person, waiting.id, YES.has(word))
        const message = decided.messages.find((one) => one.id === waiting.id)
        await this.gateway.sendText(to, message ? this.outcome(message) : "تم.")
        return
      }
      const conversation = await this.assistant.send(person, words)
      const reply = conversation.messages[conversation.messages.length - 1]
      const action = reply?.action?.status === "pending" ? reply.action : null
      if (!action) {
        await this.gateway.sendText(to, reply?.content || "تم.")
        return
      }
      const body = `${reply.content}\n\n${describeAction(action.view)}`
      if (action.view.kind === "ask") {
        await this.gateway.sendText(to, `${body}\n\nاكتب الإجابات في رسالة واحدة.`)
      } else if (person.canManage) {
        await this.gateway.sendText(
          to,
          `${body}\n\nللتنفيذ اكتب «${CONFIRM_WORD}»، وللتراجع «${DECLINE_WORD}».`,
          [CONFIRM_WORD, DECLINE_WORD]
        )
      } else {
        await this.gateway.sendText(to, `${body}\n\nحسابك للاطلاع فقط، فلا يمكنك تأكيده.`)
      }
    } catch (error) {
      const code = (error as { code?: string }).code
      await this.gateway.sendText(
        to,
        code === "BOOKING_ASSISTANT_LIMIT"
          ? "انتهت رسائل هذا الشهر لمساعد مدار. تتجدد أول الشهر القادم."
          : code === "AUTH_FORBIDDEN"
            ? "حسابك للاطلاع فقط، فلا يمكنك تنفيذ هذا."
            : "مساعد مدار غير متاح الآن. حاول بعد قليل."
      )
    }
  }
}
