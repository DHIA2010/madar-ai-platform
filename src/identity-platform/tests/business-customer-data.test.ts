// @vitest-environment node

// Madar Business: the chat's AI reads the customer's own record (business/customer-data.ts and
// the inbox). The company's platform says who is signed in and a few facts about them; the AI
// is told only the kinds of record the company allowed, of the one person it is talking to;
// and a customer writing from another number proves theirs with a code sent to it.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessCustomerDataService, type CustomerDataKind } from "../business/customer-data"
import { BusinessInboxService, type ReplyRequest, type WrittenReply } from "../business/inbox"
import { BusinessService } from "../business/service"
import { BusinessTicketsService } from "../business/tickets"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const other = "20000000-0000-0000-0000-000000000002"
const user = "10000000-0000-0000-0000-000000000001"
const key = "mbk_0123456789abcdef01234567"
const SARA = "966551234567"
let database: PostgresDatabase
let business: BusinessService
let data: BusinessCustomerDataService
let inbox: BusinessInboxService
let now = new Date("2026-12-26T10:00:00Z")
let sent: Array<{ to: string; body: string }>
let codes: Array<{ to: string; code: string }>
let asked: ReplyRequest[]
let next: WrittenReply
let template = "APPROVED"

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@fresh.test', 'h', 'ريم', now())`,
    [user]
  )
  for (const [id, name] of [
    [org, "توصيل فريش"],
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
  now = new Date("2026-12-26T10:00:00Z")
  sent = []
  codes = []
  asked = []
  template = "APPROVED"
  next = { reply: "أهلًا بك.", handoff: false, askedNumber: false }
  business = new BusinessService(database, null, null)
  data = new BusinessCustomerDataService(database, { now: () => now })
  let wamid = 0
  inbox = new BusinessInboxService(database, {
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: {
      write: async (request) => {
        asked.push(request)
        return next
      },
    },
    customerData: data,
    codes: {
      status: async () => template,
      submit: async () => "PENDING",
      send: async (_organizationId, to, code) => {
        codes.push({ to, code })
      },
    },
    send: async (_auth, _phoneNumberId, to, body) => {
      sent.push({ to, body })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    now: () => now,
  })
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const receive = async (text: string, from: string) => {
  incoming += 1
  now = new Date(now.getTime() + 1000)
  await inbox.handleWebhook({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "8800" },
              contacts: [{ wa_id: from, profile: { name: "سارة" } }],
              messages: [{ id: `wamid.in.${incoming}`, from, type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  })
  await inbox.idle()
}
const turnOn = (dataKinds: CustomerDataKind[], verifyOtherNumber = false) =>
  inbox.saveSettings(
    org,
    {
      enabled: true,
      businessInfo: "توصيل وجبات صحية في الرياض، باشتراك شهري.",
      instructions: "",
      dataKinds,
      verifyOtherNumber,
    },
    user
  )
const sara = async () => {
  await data.identify(key, {
    name: "سارة الحربي",
    phone: "0551234567",
    email: "Sara@Example.com",
    customer_id: "U-9120",
    plan: "الباقة الذهبية",
    subscription_ends: "2027-01-15",
    last_order: "5521",
    last_order_status: "خرج للتوصيل",
  })
}

describe("what the company's platform says about who is signed in", () => {
  it("keeps one row per person, however the number is written, and makes no lead", async () => {
    await sara()
    expect(await data.identify(key, { customer_id: "U-9120", phone: "+966 55 123 4567" })).toBe(
      true
    )
    const rows = await database.query(`select ident, phone_key, fields from biz_platform_profiles`)
    expect(rows.rows).toHaveLength(1)
    expect(rows.rows[0]).toMatchObject({ ident: "c:U-9120", phone_key: SARA })
    // A person with nothing to be found by, and an unknown key, are not kept.
    expect(await data.identify(key, { plan: "x" })).toBe(false)
    expect(await data.identify("mbk_ffffffffffffffffffffffff", { phone: "0551234567" })).toBe(false)
    expect((await database.query(`select id from biz_leads`)).rows).toHaveLength(0)

    await sara()
    const profile = await data.platformProfile(org, "٠٥٥١٢٣٤٥٦٧", null)
    expect(profile).toMatchObject({ customerRef: "U-9120", name: "سارة الحربي" })
    expect(profile?.fields).toContainEqual({ name: "plan", value: "الباقة الذهبية" })
    expect(profile?.fields.map((field) => field.name)).not.toContain("phone")
    expect(await data.platformProfile(other, "0551234567", null)).toBeNull()
  })
})

describe("what the AI is told about the customer", () => {
  it("is told nothing until the company allows a kind, and then only that kind", async () => {
    await sara()
    await business.createLead(org, {
      fullName: "سارة الحربي",
      company: "مطعم الريف",
      email: null,
      phone: "0551234567",
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      notes: null,
      owner: "نورة",
    })
    const tickets = new BusinessTicketsService(database, {
      reader: null,
      chat: null,
      sendEmail: null,
      now: () => now,
    })
    await tickets.submit(key, { name: "سارة", phone: "0551234567", message: "الوجبة وصلت باردة" })
    await tickets.submit(key, { name: "غيرها", phone: "0559999999", message: "مشكلة شخص آخر" })
    await tickets.idle()

    await turnOn([])
    await receive("متى ينتهي اشتراكي؟", SARA)
    expect(asked[0].customerData).toBeUndefined()
    expect(asked[0].identity).toBe("none")

    await turnOn(["platform"])
    await receive("متى ينتهي اشتراكي؟", SARA)
    expect(asked[1].identity).toBe("known")
    expect(asked[1].customerData).toContain("subscription_ends: 2027-01-15")
    expect(asked[1].customerData).toContain("آخر تحديث")
    expect(asked[1].customerData).not.toContain("نورة")
    expect(asked[1].customerData).not.toContain("تذاكر الدعم")

    await turnOn(["profile", "tickets"])
    await receive("وين تذكرتي؟", SARA)
    const told = asked[2].customerData ?? ""
    expect(told).toContain("المنشأة: مطعم الريف")
    expect(told).toContain("الموظف المسؤول عنه: نورة")
    expect(told).toContain("#1001")
    // Never another person's record, and not the kinds that were switched off.
    expect(told).not.toContain("#1002")
    expect(told).not.toContain("subscription_ends")
    expect((await inbox.settings(org)).dataKinds).toEqual(["profile", "tickets"])
  })
})

describe("a customer writing from another number", () => {
  const OTHER = "966509998877"

  it("proves the registered number with a code, and is then answered from the record", async () => {
    await sara()
    await turnOn(["platform"], true)
    // Nothing is known of the number written from: the AI may ask for the registered one.
    next = { reply: "اكتبوا رقم الجوال المسجل لدينا.", handoff: false, askedNumber: true }
    await receive("متى ينتهي اشتراكي؟", OTHER)
    expect(asked[0].identity).toBe("ask")
    expect(asked[0].customerData).toBeUndefined()
    expect(codes).toHaveLength(0)

    // The number, written the way people write it: the code goes to it, and the AI says nothing.
    await receive("رقمي ٠٥٥ ١٢٣ ٤٥٦٧", OTHER)
    expect(codes).toHaveLength(1)
    expect(codes[0].to).toBe(SARA)
    expect(codes[0].code).toMatch(/^\d{4}$/)
    expect(asked).toHaveLength(1)
    expect(sent[sent.length - 1]).toMatchObject({ to: OTHER })
    expect(sent[sent.length - 1].body).toContain("المنتهي بـ 67")
    // The code is not kept as written.
    const kept = await database.query<{ verify_code: string }>(
      `select verify_code from biz_conversations where contact_key = $1`,
      [OTHER]
    )
    expect(kept.rows[0].verify_code).not.toContain(codes[0].code)

    // A wrong code, then the right one.
    const wrong = codes[0].code === "0000" ? "1111" : "0000"
    await receive(wrong, OTHER)
    expect(sent[sent.length - 1].body).toContain("الرمز غير صحيح")
    expect(asked).toHaveLength(1)
    next = { reply: "اشتراككم ينتهي يوم 15 يناير 2027.", handoff: false, askedNumber: false }
    await receive(`الرمز ${codes[0].code}`, OTHER)
    expect(asked).toHaveLength(2)
    expect(asked[1].identity).toBe("known")
    expect(asked[1].customerData).toContain("plan: الباقة الذهبية")
    // It stays theirs in this conversation.
    await receive("وطلبي؟", OTHER)
    expect(asked[2].identity).toBe("known")
    expect(codes).toHaveLength(1)
  })

  it("answers a number it does not know the same way, and gives up after three wrong codes", async () => {
    await sara()
    await turnOn(["platform"], true)
    next = { reply: "اكتبوا رقم الجوال المسجل لدينا.", handoff: false, askedNumber: true }
    await receive("أين طلبي؟", OTHER)
    await receive("0550000000", OTHER)
    // No code went anywhere, and the words give nothing away.
    expect(codes).toHaveLength(0)
    expect(sent[sent.length - 1].body).toContain("إن كان الرقم المنتهي بـ 00 مسجلًا لدينا")

    await receive("أين طلبي؟", OTHER)
    await receive("0551234567", OTHER)
    expect(codes).toHaveLength(1)
    const wrong = codes[0].code === "0000" ? "1111" : "0000"
    await receive(wrong, OTHER)
    await receive(wrong, OTHER)
    await receive(wrong, OTHER)
    expect(sent[sent.length - 1].body).toContain("سيتواصل معكم أحد أفراد الفريق")
    const row = await database.query<{ status: string; linked_phone: string | null }>(
      `select status, linked_phone from biz_conversations where contact_key = $1`,
      [OTHER]
    )
    expect(row.rows[0]).toMatchObject({ status: "handoff", linked_phone: null })
  })

  it("does not ask for a number when the code's template is not approved, or the check is off", async () => {
    await sara()
    template = "PENDING"
    await turnOn(["platform"], true)
    await receive("متى ينتهي اشتراكي؟", OTHER)
    expect(asked[0].identity).toBe("none")
    template = "APPROVED"
    await turnOn(["platform"], false)
    await receive("متى ينتهي اشتراكي؟", OTHER)
    expect(asked[1].identity).toBe("none")
    expect(codes).toHaveLength(0)
  })
})
