import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { WhatsAppMerchantConnectionService } from "./merchant-connection"
import type { WhatsAppMessagingAccess } from "./messaging-plan"
import { getTemplateStatus, submitTemplate, type TemplateDefinition } from "./messaging"
import type { WhatsAppSendingContext } from "./platform-config"
import {
  BOOKING_CONFIRMATION_TEMPLATE,
  BOOKING_REMINDER_TEMPLATE,
  LAUNDRY_READY_TEMPLATE,
  LAUNDRY_REMINDER_TEMPLATE,
  POS_INVOICE_TEMPLATE,
  REPAIR_APPROVAL_TEMPLATE,
  REPAIR_READY_TEMPLATE,
  REPAIR_RECEIVED_TEMPLATE,
  REPAIR_REMINDER_TEMPLATE,
  sampleDocument,
} from "./templates"

// A business's own wording for Madar's customer messages. Madar's text is the default and keeps
// going out until the business's text is approved by Meta on the business's own WhatsApp account
// (a template of its own there), and again whenever the business removes its text. The business
// writes its fields as {اسم العميل}; they become {{1}}, {{2}}... in the order they appear, and
// each is filled with the same value the Madar message would have used.

type Row = Record<string, unknown>

// Meta is asked again about a text still waiting, at most this often.
const STATUS_CHECK_MS = 2 * 60_000
const LIVE_STATUSES = new Set(["PENDING", "IN_APPEAL", "PAUSED"])

export interface CustomizableMessage {
  template: TemplateDefinition
  group: "invoices" | "booking" | "laundry" | "repair"
  label: string
  // The fields, in the order the Madar template takes its values ({{1}}, {{2}}...).
  fields: string[]
}

export const CUSTOMIZABLE_MESSAGES: CustomizableMessage[] = [
  {
    template: POS_INVOICE_TEMPLATE,
    group: "invoices",
    label: "الفاتورة بعد البيع (مع ملف PDF)",
    fields: ["اسم العميل", "اسم المتجر", "رقم الفاتورة", "الإجمالي"],
  },
  {
    template: BOOKING_CONFIRMATION_TEMPLATE,
    group: "booking",
    label: "تأكيد الحجز",
    fields: ["اسم العميل", "اسم النشاط", "الخدمة", "اليوم", "الساعة", "رابط الحجز"],
  },
  {
    template: BOOKING_REMINDER_TEMPLATE,
    group: "booking",
    label: "تذكير بالموعد",
    fields: ["اسم العميل", "اسم النشاط", "الخدمة", "اليوم", "الساعة", "رابط الحجز"],
  },
  {
    template: LAUNDRY_READY_TEMPLATE,
    group: "laundry",
    label: "الطلب جاهز للاستلام",
    fields: ["اسم العميل", "رقم الطلب", "اسم المغسلة", "عدد القطع", "المبلغ المتبقي"],
  },
  {
    template: LAUNDRY_REMINDER_TEMPLATE,
    group: "laundry",
    label: "تذكير بالاستلام",
    fields: ["اسم العميل", "رقم الطلب", "اسم المغسلة", "عدد الأيام", "المبلغ المتبقي"],
  },
  {
    template: REPAIR_RECEIVED_TEMPLATE,
    group: "repair",
    label: "تم استلام الجهاز",
    fields: ["اسم العميل", "الجهاز", "اسم المحل", "رقم الطلب"],
  },
  {
    template: REPAIR_APPROVAL_TEMPLATE,
    group: "repair",
    label: "طلب الموافقة على السعر",
    fields: ["اسم العميل", "الجهاز", "التكلفة", "رقم الطلب", "اسم المحل"],
  },
  {
    template: REPAIR_READY_TEMPLATE,
    group: "repair",
    label: "الجهاز جاهز",
    fields: ["اسم العميل", "الجهاز", "اسم المحل", "رقم الطلب", "المبلغ المتبقي"],
  },
  {
    template: REPAIR_REMINDER_TEMPLATE,
    group: "repair",
    label: "تذكير باستلام الجهاز",
    fields: ["اسم العميل", "الجهاز", "اسم المحل", "عدد الأيام", "رقم الطلب"],
  },
]

const byName = new Map(CUSTOMIZABLE_MESSAGES.map((entry) => [entry.template.name, entry]))

// Madar's own text with its fields shown as {اسم العميل}, the way the business edits it.
export function defaultText(entry: CustomizableMessage): string {
  return entry.template.body.replace(
    /\{\{(\d+)\}\}/g,
    (_, index) => `{${entry.fields[Number(index) - 1]}}`
  )
}

const refuse = (code: string, message: string, status = 400) =>
  new IdentityError(code, status, "business", message)

// The business's text as Meta takes it: each {field} becomes {{n}} in the order they appear,
// with the base message's value index for each. Refuses what Meta would refuse.
export function compileText(
  entry: CustomizableMessage,
  raw: string
): { body: string; text: string; order: number[] } {
  const body = raw
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (!body) throw refuse("WHATSAPP_TEXT_EMPTY", "Write the message.")
  if (body.length > 1000) throw refuse("WHATSAPP_TEXT_TOO_LONG", "Keep it under 1000 characters.")
  if (/\{\{|\}\}/.test(body)) {
    throw refuse("WHATSAPP_TEXT_BRACES", "Use the field buttons for the changing parts.")
  }
  const order: number[] = []
  let unknown: string | null = null
  const text = body.replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const index = entry.fields.indexOf(name.trim())
    if (index < 0) {
      unknown = name
      return match
    }
    if (order.includes(index)) {
      throw refuse("WHATSAPP_TEXT_REPEATED", `Use {${name.trim()}} only once.`)
    }
    order.push(index)
    return `{{${order.length}}}`
  })
  if (unknown) throw refuse("WHATSAPP_TEXT_UNKNOWN_FIELD", `{${unknown}} isn't one of the fields.`)
  // Meta refuses a template that starts or ends with a value.
  if (/^\{\{\d+\}\}/.test(text) || /\{\{\d+\}\}[\s.،!؟?]*$/.test(text)) {
    throw refuse(
      "WHATSAPP_TEXT_FIELD_EDGE",
      "The message can't start or end with a field: add a word before or after it."
    )
  }
  return { body, text, order }
}

export interface CustomTextView {
  baseName: string
  group: CustomizableMessage["group"]
  label: string
  fields: string[]
  // A sample value for each field, for the preview.
  examples: string[]
  defaultText: string
  hasDocument: boolean
  custom: {
    body: string
    status: string
    rejectedReason: string | null
    updatedAt: string
  } | null
}

export interface CustomTextsOverview {
  // Custom texts need the business's own connected number and the WhatsApp messaging app.
  connected: boolean
  allowed: boolean
  items: CustomTextView[]
}

const iso = (value: unknown) => new Date(value as string).toISOString()

export class WhatsAppCustomTextsService {
  // Whether a business has a sector add-on switched on (plugins/): the laundry and repair
  // messages are listed only while their add-on is on. Set once the plugins service exists.
  pluginEnabled:
    | ((organizationId: string, plugin: "laundry" | "repair") => Promise<boolean>)
    | null = null

  constructor(
    private readonly db: PostgresDatabase,
    private readonly connections: WhatsAppMerchantConnectionService,
    private readonly messaging: Pick<WhatsAppMessagingAccess, "plan"> | null = null
  ) {}

  // Whether the business has the Booking app (Madar Complete turns it on too): switched on, and
  // not a trial that has ended -- the same rule as the booking page (booking/service.ts).
  private async bookingAppOn(organizationId: string): Promise<boolean> {
    const result = await this.db
      .query<Row>(`SELECT settings FROM organizations WHERE id = $1`, [organizationId])
      .catch(() => null)
    const raw = result?.rows[0]?.settings
    const settings = (typeof raw === "string" ? JSON.parse(raw) : (raw ?? {})) as Row
    if (settings.bookingEnabled !== true) return false
    const trialEnd =
      typeof settings.bookingTrialEndsAt === "string" ? settings.bookingTrialEndsAt : ""
    return !trialEnd || new Date(trialEnd).getTime() > Date.now()
  }

  private async rows(organizationId: string): Promise<Map<string, Row>> {
    const result = await this.db.query<Row>(
      `SELECT * FROM whatsapp_custom_texts WHERE organization_id = $1`,
      [organizationId]
    )
    return new Map(result.rows.map((row) => [String(row.base_name), row]))
  }

  // Asks Meta again about the texts still waiting (at most every couple of minutes).
  private async refresh(
    organizationId: string,
    rows: Row[],
    context: WhatsAppSendingContext | null
  ): Promise<void> {
    if (!context) return
    for (const row of rows) {
      if (!LIVE_STATUSES.has(String(row.status))) continue
      if (
        row.checked_at &&
        Date.now() - new Date(row.checked_at as string).getTime() < STATUS_CHECK_MS
      ) {
        continue
      }
      try {
        const status = await getTemplateStatus(
          context.auth,
          context.wabaId,
          String(row.template_name),
          "ar"
        )
        row.status = status.status === "MISSING" ? "FAILED" : status.status
        row.rejected_reason = status.rejectedReason
        row.checked_at = new Date().toISOString()
        await this.db.query(
          `UPDATE whatsapp_custom_texts SET status = $3, rejected_reason = $4, checked_at = now()
            WHERE organization_id = $1 AND base_name = $2`,
          [organizationId, row.base_name, row.status, row.rejected_reason]
        )
      } catch {
        // Asked again next time.
      }
    }
  }

  async list(organizationId: string): Promise<CustomTextsOverview> {
    const addOn = (plugin: "laundry" | "repair") =>
      this.pluginEnabled
        ? this.pluginEnabled(organizationId, plugin).catch(() => false)
        : Promise.resolve(true)
    const [context, plan, rows, laundryOn, repairOn, bookingOn] = await Promise.all([
      this.connections.sendingContext(organizationId).catch(() => null),
      this.messaging
        ? this.messaging.plan(organizationId).catch(() => null)
        : Promise.resolve(null),
      this.rows(organizationId),
      addOn("laundry"),
      addOn("repair"),
      this.bookingAppOn(organizationId),
    ])
    // The messages of an app or add-on the business doesn't have aren't shown.
    const shown = CUSTOMIZABLE_MESSAGES.filter(
      (entry) =>
        (entry.group !== "laundry" || laundryOn) &&
        (entry.group !== "repair" || repairOn) &&
        (entry.group !== "booking" || bookingOn)
    )
    await this.refresh(organizationId, [...rows.values()], context)
    return {
      connected: context !== null,
      allowed: this.messaging ? plan?.autoSend === true : true,
      items: shown.map((entry) => {
        const row = rows.get(entry.template.name)
        return {
          baseName: entry.template.name,
          group: entry.group,
          label: entry.label,
          fields: entry.fields,
          examples: entry.template.bodyExamples,
          defaultText: defaultText(entry),
          hasDocument: entry.template.documentHeader === true,
          custom: row
            ? {
                body: String(row.body),
                status: String(row.status),
                rejectedReason: row.rejected_reason ? String(row.rejected_reason) : null,
                updatedAt: iso(row.updated_at),
              }
            : null,
        }
      }),
    }
  }

  // Sends the business's text to Meta on its own number. Until it is approved, Madar's text
  // keeps going out.
  async save(
    organizationId: string,
    baseName: string,
    body: string,
    actorUserId: string | null
  ): Promise<CustomTextsOverview> {
    const entry = byName.get(baseName)
    if (!entry) throw refuse("WHATSAPP_TEXT_NOT_FOUND", "Unknown message.", 404)
    if (this.messaging && !(await this.messaging.plan(organizationId)).autoSend) {
      throw new IdentityError(
        "WHATSAPP_MESSAGING_REQUIRED",
        403,
        "business",
        "Your own message texts need the WhatsApp messaging app.",
        { application: "whatsapp" }
      )
    }
    const context = await this.connections.sendingContext(organizationId)
    if (!context) {
      throw refuse(
        "WHATSAPP_NOT_CONNECTED",
        "Connect your business number first (Settings → WhatsApp).",
        409
      )
    }
    const compiled = compileText(entry, body)
    const existing = (await this.rows(organizationId)).get(baseName)
    const version = existing ? Number(existing.version) + 1 : 1
    // A new template each time: an approved one can't simply be rewritten at Meta.
    const short = organizationId.replace(/-/g, "").slice(0, 8)
    const templateName = `c_${baseName.replace(/^madar_/, "")}_${short}_v${version}`
    const template: TemplateDefinition = {
      ...entry.template,
      name: templateName,
      body: compiled.text,
      bodyExamples: compiled.order.map((index) => entry.template.bodyExamples[index]),
      // The business's own message: without Madar's "sent through Madar" line.
      footer: undefined,
    }
    let status = "PENDING"
    try {
      const created = await submitTemplate(context.auth, {
        wabaId: context.wabaId,
        appId: context.appId,
        template,
        sampleDocument: sampleDocument(entry.template),
      })
      status = created.status || "PENDING"
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw refuse("WHATSAPP_TEXT_REFUSED", `Meta refused the text: ${message}`, 422)
    }
    await this.db.query(
      `INSERT INTO whatsapp_custom_texts
         (organization_id, base_name, body, template_name, param_order, status, rejected_reason,
          checked_at, version, created_by, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, NULL, now(), $7, $8, now())
       ON CONFLICT (organization_id, base_name) DO UPDATE SET
         body = $3, template_name = $4, param_order = $5::jsonb, status = $6,
         rejected_reason = NULL, checked_at = now(), version = $7, created_by = $8,
         updated_at = now()`,
      [
        organizationId,
        baseName,
        compiled.body,
        templateName,
        JSON.stringify(compiled.order),
        status,
        version,
        actorUserId,
      ]
    )
    return this.list(organizationId)
  }

  // Back to Madar's text.
  async remove(organizationId: string, baseName: string): Promise<CustomTextsOverview> {
    await this.db.query(
      `DELETE FROM whatsapp_custom_texts WHERE organization_id = $1 AND base_name = $2`,
      [organizationId, baseName]
    )
    return this.list(organizationId)
  }

  // What to send instead of Madar's template, when the business's own text is approved on its
  // own number: the template's name and the values reordered for it. null = send Madar's.
  async forOwnNumber(
    organizationId: string,
    base: TemplateDefinition,
    values: string[]
  ): Promise<{
    context: WhatsAppSendingContext
    templateName: string
    language: string
    bodyParameters: string[]
  } | null> {
    const row = (
      await this.db.query<Row>(
        `SELECT * FROM whatsapp_custom_texts WHERE organization_id = $1 AND base_name = $2`,
        [organizationId, base.name]
      )
    ).rows[0]
    if (!row) return null
    const context = await this.connections.sendingContext(organizationId).catch(() => null)
    if (!context) return null
    await this.refresh(organizationId, [row], context)
    if (row.status !== "APPROVED") return null
    const order = (
      typeof row.param_order === "string" ? JSON.parse(row.param_order) : row.param_order
    ) as number[]
    return {
      context,
      templateName: String(row.template_name),
      language: base.language,
      bodyParameters: order.map((index) => values[index] ?? "—"),
    }
  }
}
