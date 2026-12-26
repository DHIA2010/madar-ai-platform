import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { emailKey, phoneKey } from "./sources"

// Madar Business: what the company knows about one of its customers, as the chat's AI is told
// it (migration 243).
//
// Two things live here. The company's own platform tells Madar who is signed in and a few
// facts about them (their package, their last order...) through the website code's
// `MadarBusiness.identify({...})`: that is kept, one row per person, in biz_platform_profiles.
// And when a customer writes in a conversation, `context` gathers what the company's records
// say about that one person -- the record, the open deals, the subscription, the invoices, the
// tickets, the team's notes, the platform's facts -- as plain lines for the AI. Which of those
// the AI may use is the company's choice (biz_agent_settings.data_kinds), all off to begin with.
//
// The person is always found by a mobile number (however it was typed) or by the potential
// customer a conversation is tied to. Nothing here ever reads another person's record.

type Row = Record<string, unknown>

export const CUSTOMER_DATA_KINDS = [
  "profile",
  "sales",
  "subscription",
  "invoices",
  "tickets",
  "history",
  "platform",
] as const
export type CustomerDataKind = (typeof CUSTOMER_DATA_KINDS)[number]

// "profile, tickets" as kept in the settings: the known kinds, each once.
export const customerDataKinds = (value: unknown): CustomerDataKind[] => [
  ...new Set(
    String(value ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry): entry is CustomerDataKind =>
        (CUSTOMER_DATA_KINDS as readonly string[]).includes(entry)
      )
  ),
]

const text = (value: unknown) => {
  const written = value === null || value === undefined ? "" : String(value).trim()
  return written || null
}
const day = (value: unknown) =>
  value ? new Date(value as string).toISOString().slice(0, 10) : null
const money = (value: unknown) => {
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0
    ? `${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ريال`
    : null
}
const parse = (value: unknown): Record<string, string> => {
  if (!value) return {}
  try {
    const read = typeof value === "string" ? JSON.parse(value) : value
    return read && typeof read === "object" ? (read as Record<string, string>) : {}
  } catch {
    return {}
  }
}
const marks = (count: number, from: number) =>
  Array.from({ length: count }, (_, index) => `$${index + from}`).join(", ")

const LEAD_STATUS: Record<string, string> = {
  new: "عميل محتمل جديد",
  contacted: "عميل محتمل تم التواصل معه",
  mql: "عميل محتمل مؤهل",
  sql: "في مسار المبيعات",
  converted: "عميل حالي",
  lost: "عميل محتمل مستبعد",
}
const SUBSCRIPTION_STATUS: Record<string, string> = {
  trial: "تجربة",
  active: "نشط",
  paused: "متوقف مؤقتًا",
  cancelled: "ملغى",
}
const INVOICE_STATUS: Record<string, string> = {
  draft: "مسودة",
  sent: "مرسلة وغير مدفوعة",
  overdue: "متأخرة السداد",
  paid: "مدفوعة",
}
const TICKET_STATUS: Record<string, string> = {
  new: "جديدة",
  open: "قيد المعالجة",
  waiting: "بانتظار رد العميل",
  resolved: "محلولة",
  closed: "مغلقة",
}
const INTERVAL: Record<string, string> = {
  month: "شهري",
  quarter: "ربع سنوي",
  half: "نصف سنوي",
  year: "سنوي",
}

// The names the platform's own fields are sent under that are the person, not a fact about them.
const PERSON_FIELDS = [
  "name",
  "fullname",
  "full_name",
  "phone",
  "mobile",
  "email",
  "customer_id",
  "customerid",
  "user_id",
  "userid",
  "id",
]
const MAX_FIELDS = 20

const ago = (from: Date, now: Date) => {
  const minutes = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000))
  if (minutes < 2) return "الآن"
  if (minutes < 60) return `قبل ${minutes} دقيقة`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? "قبل ساعة" : hours === 2 ? "قبل ساعتين" : `قبل ${hours} ساعة`
  const days = Math.round(hours / 24)
  return days === 1 ? "قبل يوم" : days === 2 ? "قبل يومين" : `قبل ${days} يومًا`
}

export interface CustomerContext {
  // Something is known about this person under the kinds asked for.
  known: boolean
  // What is known, as lines for the AI ("" when nothing).
  text: string
}

export class BusinessCustomerDataService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: { now?: () => Date } = {}
  ) {}

  private now() {
    return this.deps.now ? this.deps.now() : new Date()
  }

  // ---- The platform's door ----

  // Who is signed in to the company's platform, with the facts it chose to send. Answers false
  // for an unknown key or a person with nothing to be found by. Never makes a potential customer.
  async identify(key: string, body: Record<string, unknown>): Promise<boolean> {
    const owner = await this.db.query<{ organization_id: string }>(
      `select organization_id from biz_settings where capture_key = $1`,
      [key]
    )
    const organizationId = owner.rows[0]?.organization_id
    if (!organizationId) return false
    const written = new Map<string, string>()
    for (const [name, value] of Object.entries(body)) {
      if (value === null || value === undefined || typeof value === "object") continue
      const shown = String(value).trim()
      if (shown) written.set(name.trim().slice(0, 40), shown.slice(0, 200))
    }
    const pick = (...names: string[]) => {
      for (const [name, value] of written) {
        if (names.includes(name.toLowerCase())) return value
      }
      return null
    }
    const phone = phoneKey(pick("phone", "mobile"))
    const email = emailKey(pick("email"))
    const ref = pick("customer_id", "customerid", "user_id", "userid", "id")?.slice(0, 120) ?? null
    if (!phone && !email && !ref) return false
    const fields: Record<string, string> = {}
    for (const [name, value] of written) {
      if (PERSON_FIELDS.includes(name.toLowerCase())) continue
      if (Object.keys(fields).length >= MAX_FIELDS) break
      fields[name] = value
    }
    // One row per person: by the platform's own number for them when it sends one.
    const ident = ref ? `c:${ref}` : phone ? `p:${phone}` : `e:${email}`
    const values = [
      organizationId,
      ident,
      ref,
      phone,
      email,
      pick("name", "fullname", "full_name")?.slice(0, 160) ?? null,
      JSON.stringify(fields),
      this.now(),
    ]
    const known = await this.db.query<{ id: string }>(
      `select id from biz_platform_profiles where organization_id = $1 and ident = $2`,
      [organizationId, ident]
    )
    if (known.rows[0]) {
      await this.db.query(
        `update biz_platform_profiles set customer_ref = $3, phone_key = $4, email_key = $5,
           name = $6, fields = $7::jsonb, updated_at = $8
         where organization_id = $1 and ident = $2`,
        values
      )
    } else {
      await this.db
        .query(
          `insert into biz_platform_profiles (id, organization_id, ident, customer_ref, phone_key,
             email_key, name, fields, created_at, updated_at)
           values ($9, $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8)`,
          [...values, randomUUID()]
        )
        // Two pages told us of the same person at once: the other one saved it.
        .catch(() => undefined)
    }
    return true
  }

  // What the platform last said about the person with this mobile or email (the lead's page).
  async platformProfile(organizationId: string, phone: string | null, email: string | null) {
    const phoneValue = phoneKey(phone)
    const emailValue = emailKey(email)
    if (!phoneValue && !emailValue) return null
    const found = await this.db.query<Row>(
      `select customer_ref, name, fields, updated_at from biz_platform_profiles
       where organization_id = $1
         and (($2::text is not null and phone_key = $2) or ($3::text is not null and email_key = $3))
       order by updated_at desc limit 1`,
      [organizationId, phoneValue, emailValue]
    )
    const row = found.rows[0]
    if (!row) return null
    return {
      customerRef: text(row.customer_ref),
      name: text(row.name),
      fields: Object.entries(parse(row.fields)).map(([name, value]) => ({
        name,
        value: String(value),
      })),
      updatedAt: new Date(row.updated_at as string).toISOString(),
    }
  }

  // ---- What the AI is told ----

  // Whether any of the company's records carries this mobile (a person can be checked by it).
  async knows(organizationId: string, phone: string): Promise<boolean> {
    const key = phoneKey(phone)
    if (!key) return false
    const found = await this.db.query<Row>(
      `select 1 as hit from biz_leads where organization_id = $1 and phone_key = $2
       union all
       select 1 as hit from biz_platform_profiles where organization_id = $1 and phone_key = $2
       limit 1`,
      [organizationId, key]
    )
    if (found.rows.length > 0) return true
    // Subscriptions and tickets keep the mobile as it was typed.
    const typed = await this.db.query<Row>(
      `select customer_phone as phone from biz_subscriptions
       where organization_id = $1 and customer_phone is not null
       union all
       select contact_phone as phone from biz_tickets
       where organization_id = $1 and contact_phone is not null`,
      [organizationId]
    )
    return typed.rows.some((row) => phoneKey(text(row.phone)) === key)
  }

  // What the company's records say about one person: the one with any of these mobiles, and
  // the potential customer the conversation is tied to. Only the kinds the company allowed.
  async context(
    organizationId: string,
    person: { phones: Array<string | null>; leadId: string | null },
    kinds: CustomerDataKind[]
  ): Promise<CustomerContext> {
    const none: CustomerContext = { known: false, text: "" }
    if (kinds.length === 0) return none
    const allowed = (kind: CustomerDataKind) => kinds.includes(kind)
    const phones = [
      ...new Set(person.phones.map((phone) => phoneKey(phone)).filter(Boolean)),
    ] as string[]
    if (phones.length === 0 && !person.leadId) return none

    // The person's records as potential customer (one person may have been saved twice).
    const leads = await this.db.query<Row>(
      `select id, full_name, company, email, phone, status, status_label, owner_name, customer_id
       from biz_leads
       where organization_id = $1
         and (id = $2${phones.length ? ` or phone_key in (${marks(phones.length, 3)})` : ""})
       order by lead_at desc limit 5`,
      [organizationId, person.leadId, ...phones]
    )
    const leadIds = leads.rows.map((row) => String(row.id))
    const customerIds = [
      ...new Set(leads.rows.map((row) => text(row.customer_id)).filter(Boolean)),
    ] as string[]
    const lines: string[] = []
    const section = (title: string, entries: string[]) => {
      if (entries.length > 0) lines.push(`${title}:`, ...entries.map((entry) => `- ${entry}`))
    }

    if (allowed("profile") && leads.rows[0]) {
      const lead = leads.rows[0]
      const customer = customerIds[0]
        ? (
            await this.db.query<Row>(
              `select name, city, customer_since from biz_customers
               where organization_id = $1 and id = $2`,
              [organizationId, customerIds[0]]
            )
          ).rows[0]
        : null
      section("من هو", [
        [
          text(lead.full_name) ? `الاسم: ${lead.full_name}` : null,
          text(lead.company) || text(customer?.name)
            ? `المنشأة: ${text(lead.company) ?? customer?.name}`
            : null,
        ]
          .filter(Boolean)
          .join("، ") || "بلا اسم مسجل",
        `الحالة: ${customer ? "عميل حالي" : (LEAD_STATUS[String(lead.status)] ?? "عميل محتمل")}${
          !customer && text(lead.status_label) ? ` (${lead.status_label})` : ""
        }${customer && day(customer.customer_since) ? ` منذ ${day(customer.customer_since)}` : ""}`,
        ...(text(lead.owner_name) ? [`الموظف المسؤول عنه: ${lead.owner_name}`] : []),
      ])
    }

    if (allowed("sales") && leadIds.length > 0) {
      const deals = await this.db.query<Row>(
        `select title, stage, stage_label, amount from biz_deals
         where organization_id = $1 and lead_id in (${marks(leadIds.length, 2)})
         order by opened_at desc limit 5`,
        [organizationId, ...leadIds]
      )
      section(
        "صفقاته",
        deals.rows.map((deal) =>
          [
            text(deal.title) ?? "صفقة",
            deal.stage === "won"
              ? "مكسوبة"
              : deal.stage === "lost"
                ? "مغلقة بلا اتفاق"
                : `مفتوحة${text(deal.stage_label) ? ` في مرحلة «${deal.stage_label}»` : ""}`,
            money(deal.amount),
          ]
            .filter(Boolean)
            .join("، ")
        )
      )
    }

    if (allowed("subscription")) {
      const found = await this.db.query<Row>(
        `select lead_id, customer_phone, plan_name, amount, billing_interval, status, renews_at
         from biz_subscriptions where organization_id = $1
         order by started_at desc nulls last limit 2000`,
        [organizationId]
      )
      const mine = found.rows.filter(
        (row) =>
          (row.lead_id && leadIds.includes(String(row.lead_id))) ||
          phones.includes(phoneKey(text(row.customer_phone)) ?? "")
      )
      section(
        "اشتراكاته",
        mine
          .slice(0, 5)
          .map((row) =>
            [
              text(row.plan_name) ?? "اشتراك",
              SUBSCRIPTION_STATUS[String(row.status)] ?? String(row.status),
              INTERVAL[String(row.billing_interval)] ?? null,
              money(row.amount),
              day(row.renews_at) && row.status !== "cancelled"
                ? `التجديد القادم ${day(row.renews_at)}`
                : null,
            ]
              .filter(Boolean)
              .join("، ")
          )
      )
    }

    if (allowed("invoices") && leadIds.length > 0) {
      const invoices = await this.db.query<Row>(
        `select invoice_number, amount, status, issued_at, paid_at from biz_invoices
         where organization_id = $1 and lead_id in (${marks(leadIds.length, 2)})
         order by issued_at desc nulls last limit 5`,
        [organizationId, ...leadIds]
      )
      section(
        "آخر فواتيره",
        invoices.rows.map((invoice) =>
          [
            text(invoice.invoice_number) ? `رقم ${invoice.invoice_number}` : "فاتورة",
            money(invoice.amount),
            INVOICE_STATUS[String(invoice.status)] ?? String(invoice.status),
            day(invoice.issued_at) ? `بتاريخ ${day(invoice.issued_at)}` : null,
          ]
            .filter(Boolean)
            .join("، ")
        )
      )
    }

    if (allowed("tickets")) {
      const found = await this.db.query<Row>(
        `select number, subject, status, owner_name, lead_id, contact_phone, created_at
         from biz_tickets where organization_id = $1
         order by created_at desc limit 2000`,
        [organizationId]
      )
      const mine = found.rows.filter(
        (row) =>
          (row.lead_id && leadIds.includes(String(row.lead_id))) ||
          phones.includes(phoneKey(text(row.contact_phone)) ?? "")
      )
      section(
        "تذاكر الدعم",
        mine
          .slice(0, 5)
          .map((ticket) =>
            [
              `رقم #${ticket.number}`,
              String(ticket.subject),
              TICKET_STATUS[String(ticket.status)] ?? String(ticket.status),
              text(ticket.owner_name) ? `عند ${ticket.owner_name}` : null,
              day(ticket.created_at) ? `فُتحت ${day(ticket.created_at)}` : null,
            ]
              .filter(Boolean)
              .join("، ")
          )
      )
    }

    if (allowed("platform") && phones.length > 0) {
      const profile = await this.db.query<Row>(
        `select fields, updated_at from biz_platform_profiles
         where organization_id = $1 and phone_key in (${marks(phones.length, 2)})
         order by updated_at desc limit 1`,
        [organizationId, ...phones]
      )
      const row = profile.rows[0]
      const fields = Object.entries(parse(row?.fields))
      if (row && fields.length > 0) {
        section(
          `بياناته في منصة المنشأة (آخر تحديث ${ago(new Date(row.updated_at as string), this.now())})`,
          fields.map(([name, value]) => `${name}: ${value}`)
        )
      }
    }

    if (allowed("history") && (leadIds.length > 0 || customerIds.length > 0)) {
      const ids = [...leadIds, ...customerIds]
      const notes = await this.db.query<Row>(
        `select kind, subject, body, happened_at from biz_activities
         where organization_id = $1
           and (lead_id in (${marks(ids.length, 2)}) or customer_id in (${marks(ids.length, 2)}))
           and kind in ('note', 'call', 'meeting', 'task')
         order by happened_at desc limit 5`,
        [organizationId, ...ids]
      )
      section(
        "ملاحظات الفريق الداخلية (لتفهم الوضع فقط: لا تنقلها للعميل ولا تذكر أنها موجودة)",
        notes.rows.map((note) =>
          [day(note.happened_at), text(note.subject), text(note.body)?.slice(0, 300)]
            .filter(Boolean)
            .join(" · ")
        )
      )
    }

    return lines.length > 0 ? { known: true, text: lines.join("\n").slice(0, 6_000) } : none
  }
}
