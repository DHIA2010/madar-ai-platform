// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- Meta's request bodies are read loosely here */

// A business's own wording for Madar's customer messages (whatsapp/custom-texts.ts): fields
// turned into Meta's {{n}}, what Meta would refuse, submitting on the business's own number, and
// Madar's text staying the default until the business's text is approved (Meta stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import {
  compileText,
  CUSTOMIZABLE_MESSAGES,
  defaultText,
  WhatsAppCustomTextsService,
} from "../whatsapp/custom-texts"
import type { WhatsAppMerchantConnectionService } from "../whatsapp/merchant-connection"
import { MADAR_TEMPLATES, REPAIR_READY_TEMPLATE } from "../whatsapp/templates"

const organizationId = "20000000-0000-0000-0000-000000000001"
const userId = "10000000-0000-0000-0000-000000000001"
const ready = CUSTOMIZABLE_MESSAGES.find((entry) => entry.template.name === "madar_repair_ready")!
let database: PostgresDatabase
let connected = true
let plan = { autoSend: true }
let service: WhatsAppCustomTextsService

const ownNumber = {
  auth: { token: "EAAB-merchant", version: "v26.0" },
  phoneNumberId: "8800",
  wabaId: "7700",
  appId: "1592",
}

function stubMeta(templateStatus: string) {
  const submitted: Array<Record<string, any>> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? "GET"
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
    if (url.pathname.endsWith("/message_templates") && method === "POST") {
      submitted.push({ path: url.pathname, ...JSON.parse(String(init?.body)) })
      return json({ id: "t1", status: "PENDING" })
    }
    if (url.pathname.endsWith("/message_templates")) {
      return json({
        data: [{ name: url.searchParams.get("name"), language: "ar", status: templateStatus }],
      })
    }
    // The sample PDF upload for the invoice's document header: a session, then the file.
    if (url.pathname.endsWith("/uploads")) return json({ id: "upload:1" })
    if (url.pathname.includes("upload:1")) return json({ h: "sample-handle" })
    return json({})
  })
  return submitted
}

beforeEach(async () => {
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@x.com', 'h', 'Owner', now())`,
    [userId]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, settings)
     values ($1, 'Org', $2, '{"bookingEnabled": true}'::jsonb)`,
    [organizationId, userId]
  )
  connected = true
  plan = { autoSend: true }
  service = new WhatsAppCustomTextsService(
    database,
    {
      sendingContext: async () => (connected ? ownNumber : null),
    } as unknown as WhatsAppMerchantConnectionService,
    { plan: async () => ({ ...plan }) as any }
  )
})

afterEach(async () => {
  vi.restoreAllMocks()
  await database.end()
})

describe("madar's own message texts", () => {
  // Meta refuses a template that starts or ends with a value (it refused two repair messages).
  it("never start or end with a value", () => {
    for (const template of MADAR_TEMPLATES.filter((entry) => !entry.code)) {
      expect(template.body, template.name).not.toMatch(/^\s*\{\{\d+\}\}/)
      expect(template.body, template.name).not.toMatch(/\{\{\d+\}\}[\s.،!؟?]*$/)
    }
  })
})

describe("custom message texts", () => {
  it("shows Madar's text with its fields named, the way the business edits it", () => {
    expect(defaultText(ready)).toBe(
      "مرحباً {اسم العميل}،\nيسعدنا إبلاغك بأن جهازك ({الجهاز}) أصبح جاهزاً للاستلام لدى {اسم المحل}.\nرقم طلب الصيانة: {رقم الطلب}\nالمبلغ المتبقي عند الاستلام: {المبلغ المتبقي}\nنرجو إحضار إيصال الاستلام معك، وبانتظار زيارتك."
    )
  })

  it("numbers the fields in the order they appear, and refuses what Meta would refuse", () => {
    expect(compileText(ready, "أهلاً {اسم العميل}، جهازك {الجهاز} صار جاهز. نورتنا!")).toEqual({
      body: "أهلاً {اسم العميل}، جهازك {الجهاز} صار جاهز. نورتنا!",
      text: "أهلاً {{1}}، جهازك {{2}} صار جاهز. نورتنا!",
      order: [0, 1],
    })
    // Out of order: {{1}} is the shop, {{2}} the customer.
    expect(compileText(ready, "من {اسم المحل}: يا {اسم العميل} جهازك جاهز").order).toEqual([2, 0])
    const code = (body: string) => {
      try {
        compileText(ready, body)
        return null
      } catch (error) {
        return (error as { code: string }).code
      }
    }
    expect(code("{اسم العميل} جهازك جاهز")).toBe("WHATSAPP_TEXT_FIELD_EDGE")
    expect(code("جهازك جاهز يا {اسم العميل}.")).toBe("WHATSAPP_TEXT_FIELD_EDGE")
    expect(code("أهلاً {الاسم}، جهازك جاهز")).toBe("WHATSAPP_TEXT_UNKNOWN_FIELD")
    expect(code("أهلاً {اسم العميل} و{اسم العميل} جاهز")).toBe("WHATSAPP_TEXT_REPEATED")
    expect(code("أهلاً {{1}} جاهز")).toBe("WHATSAPP_TEXT_BRACES")
    expect(code("   ")).toBe("WHATSAPP_TEXT_EMPTY")
  })

  it("sends the text to Meta on the business's own number, and keeps Madar's until approved", async () => {
    const submitted = stubMeta("PENDING")
    const overview = await service.save(
      organizationId,
      "madar_repair_ready",
      "أهلاً {اسم العميل}، جهازك {الجهاز} جاهز لدى {اسم المحل}. تفضل بالاستلام.",
      userId
    )
    expect(submitted).toHaveLength(1)
    expect(submitted[0].path).toContain("/7700/message_templates")
    expect(submitted[0].name).toBe("c_repair_ready_20000000_v1")
    expect(submitted[0].category).toBe("UTILITY")
    const bodyPart = submitted[0].components.find((part: any) => part.type === "BODY")
    expect(bodyPart.text).toBe("أهلاً {{1}}، جهازك {{2}} جاهز لدى {{3}}. تفضل بالاستلام.")
    expect(bodyPart.example.body_text).toEqual([["خالد", "iPhone 13", "مركز الريم للجوالات"]])
    const item = overview.items.find((entry) => entry.baseName === "madar_repair_ready")!
    expect(item.custom).toMatchObject({ status: "PENDING" })

    // Still waiting: Madar's message goes out.
    const values = ["خالد", "iPhone 13", "مركز الريم", "REP-00001", "0 ر.س"]
    expect(await service.forOwnNumber(organizationId, REPAIR_READY_TEMPLATE, values)).toBeNull()

    // Approved (asked again after the wait): the business's own, values in its order.
    vi.restoreAllMocks()
    stubMeta("APPROVED")
    await database.query(`update whatsapp_custom_texts set checked_at = now() - interval '1 hour'`)
    const custom = await service.forOwnNumber(organizationId, REPAIR_READY_TEMPLATE, values)
    expect(custom).toMatchObject({
      templateName: "c_repair_ready_20000000_v1",
      bodyParameters: ["خالد", "iPhone 13", "مركز الريم"],
    })

    // Removed: back to Madar's.
    await service.remove(organizationId, "madar_repair_ready")
    expect(await service.forOwnNumber(organizationId, REPAIR_READY_TEMPLATE, values)).toBeNull()
  })

  it("makes a new template on each edit, with the invoice keeping its PDF", async () => {
    const submitted = stubMeta("PENDING")
    await service.save(
      organizationId,
      "madar_pos_invoice",
      "شكراً {اسم العميل}، هذه فاتورتك.",
      userId
    )
    await service.save(
      organizationId,
      "madar_pos_invoice",
      "مرحباً {اسم العميل}، فاتورتك مرفقة.",
      userId
    )
    expect(submitted.map((entry) => entry.name)).toEqual([
      "c_pos_invoice_20000000_v1",
      "c_pos_invoice_20000000_v2",
    ])
    expect(submitted[1].components[0]).toMatchObject({ type: "HEADER", format: "DOCUMENT" })
  })

  it("needs the business's own number and the WhatsApp messaging app", async () => {
    stubMeta("PENDING")
    plan = { autoSend: false }
    await expect(
      service.save(organizationId, "madar_repair_ready", "أهلاً {اسم العميل} جهازك جاهز.", userId)
    ).rejects.toMatchObject({ code: "WHATSAPP_MESSAGING_REQUIRED" })
    plan = { autoSend: true }
    connected = false
    await expect(
      service.save(organizationId, "madar_repair_ready", "أهلاً {اسم العميل} جهازك جاهز.", userId)
    ).rejects.toMatchObject({ code: "WHATSAPP_NOT_CONNECTED" })
    const overview = await service.list(organizationId)
    expect(overview).toMatchObject({ connected: false, allowed: true })
    expect(overview.items).toHaveLength(CUSTOMIZABLE_MESSAGES.length)
  })

  it("lists the booking messages only while the Booking app is on", async () => {
    const groups = async () =>
      new Set((await service.list(organizationId)).items.map((item) => item.group))
    expect(await groups()).toContain("booking")
    const setSettings = (settings: Record<string, unknown>) =>
      database.query(`update organizations set settings = $2::jsonb where id = $1`, [
        organizationId,
        JSON.stringify(settings),
      ])
    await setSettings({ bookingEnabled: false })
    expect(await groups()).not.toContain("booking")
    // A trial that has ended counts as off; one still running as on.
    await setSettings({ bookingEnabled: true, bookingTrialEndsAt: "2020-01-01T00:00:00.000Z" })
    expect(await groups()).not.toContain("booking")
    await setSettings({ bookingEnabled: true, bookingTrialEndsAt: "2999-01-01T00:00:00.000Z" })
    expect(await groups()).toContain("booking")
  })

  it("lists the laundry and repair messages only while their add-on is on", async () => {
    const on = new Set<string>(["repair"])
    service.pluginEnabled = async (_organizationId, plugin) => on.has(plugin)
    const groups = async () =>
      new Set((await service.list(organizationId)).items.map((item) => item.group))

    expect(await groups()).toEqual(new Set(["invoices", "booking", "repair"]))
    on.add("laundry")
    on.delete("repair")
    expect(await groups()).toEqual(new Set(["invoices", "booking", "laundry"]))
    on.clear()
    expect(await groups()).toEqual(new Set(["invoices", "booking"]))
  })
})
