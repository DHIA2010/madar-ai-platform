// @vitest-environment node

// A store's automatic WhatsApp messages (business/store-messages.ts): an order received,
// shipped and delivered is told to the customer once each, from the store's own number, with a
// template Meta approved; a cart left behind is reminded after the store's wait unless the
// customer bought, stopped the messages, or was reminded this week; and what came of it is
// counted. Meta is stood in for.
import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  leftCartFrom,
  storeOrderFacts,
  StoreMessagesService,
  type StoreSending,
} from "../business/store-messages"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const user = "10000000-0000-0000-0000-000000000001"
const sending: StoreSending = {
  auth: { token: "t", version: "v26.0" },
  phoneNumberId: "8800",
  wabaId: "7700",
  appId: "1",
}
let database: PostgresDatabase
let service: StoreMessagesService
let now: Date
let allowed: boolean
let connected: boolean
let approved: Set<string>
let submitted: string[]
let sent: Array<{ to: string; template: string; values: string[] }>
let kept: Array<{ phone: string; text: string }>
let failNext: boolean
let salla: string

const at = (iso: string) => {
  now = new Date(iso)
}
const later = (minutes: number) => {
  now = new Date(now.getTime() + minutes * 60_000)
}

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@store.test', 'h', 'ريم', now())`,
    [user]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'متجر العود الملكي', $2, 'active', '{}'::jsonb)`,
    [org, user]
  )
  salla = randomUUID()
  await database.query(
    `insert into salla_oauth_connections (id, organization_id, project_id, status,
       created_by_user_id, updated_by_user_id)
     values ($1, $2, $3, 'connected', $4, $4)`,
    [salla, org, randomUUID(), user]
  )
  at("2026-12-30T09:00:00Z")
  allowed = true
  connected = true
  approved = new Set()
  submitted = []
  sent = []
  kept = []
  failNext = false
  service = new StoreMessagesService(database, {
    sendingContext: async () => (connected ? sending : null),
    allowed: async () => allowed,
    recordSent: async (_organizationId, message) => {
      kept.push({ phone: message.phone, text: message.text })
    },
    templateStatus: async (_sending, template) =>
      approved.has(template.name)
        ? "APPROVED"
        : submitted.includes(template.name)
          ? "PENDING"
          : "MISSING",
    submit: async (_sending, template) => {
      submitted.push(template.name)
    },
    send: async (_sending, message) => {
      if (failNext) {
        failNext = false
        throw new Error("Meta refused it.")
      }
      sent.push({ to: message.to, template: message.template.name, values: message.values })
      return `wamid.${sent.length}`
    },
    now: () => now,
  })
})

afterEach(async () => {
  await database.end()
})

// One Salla order as the sync saves it; saving it again replaces it (a status change).
const order = async (
  id: string,
  input: {
    number: number
    placed: string
    status?: { slug?: string; name?: string }
    mobile?: string
    total?: number
    tracking?: string
  }
) => {
  await database.query(`delete from salla_records where connection_id = $1 and entity_id = $2`, [
    salla,
    id,
  ])
  await database.query(
    `insert into salla_records (id, connection_id, customer_id, entity_type, entity_id,
       record_date, payload, updated_at)
     values ($1, $2, 'c1', 'orders', $3, current_date, $4, $5)`,
    [
      randomUUID(),
      salla,
      id,
      JSON.stringify({
        reference_id: input.number,
        status: input.status ?? { slug: "under_review", name: "بانتظار المراجعة" },
        total: { amount: input.total ?? 230 },
        date: { date: input.placed },
        customer: { first_name: "سارة", mobile_code: "+966", mobile: input.mobile ?? "551234567" },
        items: [{ name: "عطر عود", quantity: 1 }],
        shipping: input.tracking ? { shipment: { tracking_link: input.tracking } } : {},
      }),
      now,
    ]
  )
}

const turnOn = async (kind: Parameters<StoreMessagesService["save"]>[1], delayMinutes?: number) => {
  const names: Record<string, string> = {
    order_confirmed: "madar_store_order_confirmed",
    order_shipped: "madar_store_order_shipped",
    order_delivered: "madar_store_order_delivered",
    cart_reminder: "madar_store_cart_reminder",
  }
  approved.add(names[kind])
  // The status is remembered for a minute.
  later(2)
  return service.save(org, kind, { enabled: true, delayMinutes }, user)
}

describe("reading a store's orders and carts", () => {
  it("reads an order's stage, mobile and total on each platform", () => {
    expect(
      storeOrderFacts("salla", "9", {
        reference_id: 5521,
        status: { slug: "delivering", name: "جاري التوصيل" },
        total: { amount: 230 },
        date: { date: "2026-12-30 12:00:00.000000" },
        customer: { first_name: "سارة", mobile_code: "+966", mobile: "551234567" },
        shipping: { shipment: { tracking_link: "https://t.example/1" } },
      })
    ).toMatchObject({
      ref: "salla:9",
      number: "5521",
      phone: "966551234567",
      name: "سارة",
      total: 230,
      stage: "shipped",
      tracking: "https://t.example/1",
      createdAt: new Date("2026-12-30T09:00:00Z"),
    })
    // A store's own name for a status is read too.
    expect(storeOrderFacts("salla", "9", { status: { name: "تم التوصيل" } }).stage).toBe(
      "delivered"
    )
    expect(storeOrderFacts("salla", "9", { status: { slug: "canceled" } }).stage).toBe("cancelled")
    expect(
      storeOrderFacts("zid", "7", {
        code: "Z-77",
        order_status: { code: "indelivery", name: { ar: "جاري التوصيل" } },
        order_total: "99.50",
        created_at: "2026-12-30T08:00:00Z",
        customer: { name: "محمد العتيبي", mobile: "0501112222" },
      })
    ).toMatchObject({
      number: "Z-77",
      phone: "966501112222",
      name: "محمد",
      total: 99.5,
      stage: "shipped",
    })
    expect(
      storeOrderFacts("shopify", "1", {
        name: "#1042",
        fulfillment_status: "fulfilled",
        total_price: "450.00",
        created_at: "2026-12-30T08:00:00+03:00",
        customer: { first_name: "نورة", phone: "+966553334444" },
        fulfillments: [{ shipment_status: "delivered", tracking_url: "https://t.example/2" }],
      })
    ).toMatchObject({ number: "1042", phone: "966553334444", total: 450, stage: "delivered" })
    expect(storeOrderFacts("shopify", "1", { cancelled_at: "2026-12-30" }).stage).toBe("cancelled")
  })

  it("reads a cart left on Salla and on Zid", () => {
    expect(
      leftCartFrom("salla", {
        id: 4411,
        total: { amount: 310, currency: "SAR" },
        checkout_url: "https://store.example/checkout/4411",
        customer: { name: "سارة", mobile_code: "+966", mobile: "551234567" },
        items: [{ name: "بخور كمبودي" }, { name: "عطر عود" }],
      })
    ).toMatchObject({
      cartId: "4411",
      phone: "+966551234567",
      name: "سارة",
      total: 310,
      items: "بخور كمبودي، عطر عود",
      checkoutUrl: "https://store.example/checkout/4411",
    })
    expect(
      leftCartFrom("zid", {
        id: "c-9",
        cart_total: "120",
        url: "https://zid.example/cart/c-9",
        customer_name: "محمد",
        customer_mobile: "0501112222",
        products: [{ name: { ar: "ساعة" } }],
      })
    ).toMatchObject({ cartId: "c-9", phone: "0501112222", name: "محمد", total: 120, items: "ساعة" })
    expect(leftCartFrom("salla", { total: 5 })).toBeNull()
  })
})

describe("switching a message on", () => {
  it("needs the store's number and Meta's approval of the template", async () => {
    let page = await service.settings(org)
    expect(page.connected).toBe(true)
    expect(page.items.map((item) => [item.kind, item.enabled, item.template])).toEqual([
      ["order_confirmed", false, "MISSING"],
      ["order_shipped", false, "MISSING"],
      ["order_delivered", false, "MISSING"],
      ["cart_reminder", false, "MISSING"],
    ])
    expect(page.items[0].preview).toBe(
      "مرحباً سارة،\nاستلمنا طلبك رقم 5521 من متجر العود الملكي بإجمالي 230 ر.س.\nسنبلغك هنا عند شحنه. شكراً لثقتك."
    )
    expect(page.items[3]).toMatchObject({
      category: "MARKETING",
      footer: "لإيقاف هذه الرسائل أرسل: إيقاف",
    })

    await expect(
      service.save(org, "order_confirmed", { enabled: true }, user)
    ).rejects.toMatchObject({ code: "BUSINESS_STORE_MESSAGE_NOT_APPROVED" })
    page = await service.submitTemplate(org, "order_confirmed")
    expect(submitted).toEqual(["madar_store_order_confirmed"])
    expect(page.items[0].template).toBe("PENDING")

    page = await turnOn("order_confirmed")
    expect(page.items[0]).toMatchObject({ enabled: true, template: "APPROVED" })
    // Switched off, always.
    page = await service.save(org, "order_confirmed", { enabled: false }, user)
    expect(page.items[0].enabled).toBe(false)

    connected = false
    expect((await service.settings(org)).items[1].template).toBe("NO_NUMBER")
    await expect(service.save(org, "order_shipped", { enabled: true }, user)).rejects.toMatchObject(
      {
        code: "BUSINESS_STORE_MESSAGE_NO_NUMBER",
      }
    )
  })
})

describe("order updates", () => {
  it("tells the customer once at each stage, only for orders made after it was switched on", async () => {
    // An order from before: never messaged.
    await order("old", { number: 5000, placed: "2026-12-30 11:00:00" })
    await turnOn("order_confirmed")
    await turnOn("order_shipped")
    await turnOn("order_delivered")

    later(10)
    const placed = new Date(now.getTime() + 3 * 60 * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ")
    await order("o1", { number: 5521, placed })
    later(1)
    expect(await service.runDue()).toEqual({ stores: 1, sent: 1 })
    expect(sent).toEqual([
      {
        to: "966551234567",
        template: "madar_store_order_confirmed",
        values: ["سارة", "5521", "متجر العود الملكي", "230 ر.س"],
      },
    ])
    // Kept in the customer's conversation, as it reads.
    expect(kept).toEqual([
      {
        phone: "966551234567",
        text: "مرحباً سارة،\nاستلمنا طلبك رقم 5521 من متجر العود الملكي بإجمالي 230 ر.س.\nسنبلغك هنا عند شحنه. شكراً لثقتك.",
      },
    ])
    // The next passes send nothing more for it.
    later(1)
    expect((await service.runDue()).sent).toBe(0)

    // Shipped, then delivered: one message each.
    later(60)
    await order("o1", {
      number: 5521,
      placed,
      status: { slug: "shipped", name: "تم الشحن" },
      tracking: "https://track.example/5521",
    })
    later(1)
    expect((await service.runDue()).sent).toBe(1)
    expect(sent[1]).toEqual({
      to: "966551234567",
      template: "madar_store_order_shipped",
      values: ["سارة", "5521", "متجر العود الملكي", "https://track.example/5521"],
    })
    later(600)
    await order("o1", { number: 5521, placed, status: { slug: "delivered", name: "تم التوصيل" } })
    later(1)
    await service.runDue()
    later(1)
    await service.runDue()
    expect(sent.map((message) => message.template)).toEqual([
      "madar_store_order_confirmed",
      "madar_store_order_shipped",
      "madar_store_order_delivered",
    ])

    const page = await service.settings(org)
    expect(page.items.map((item) => item.sent30)).toEqual([1, 1, 1, 0])
    expect((await service.results(org, 30)).orderUpdates).toEqual({
      confirmed: 1,
      shipped: 1,
      delivered: 1,
    })
  })

  it("leaves out a cancelled order, one with no mobile, a store off the package, and never retries a failure", async () => {
    await turnOn("order_confirmed")
    later(5)
    const placed = new Date(now.getTime() + 3 * 60 * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ")
    await order("c1", { number: 1, placed, status: { slug: "canceled", name: "ملغي" } })
    await order("c2", { number: 2, placed, mobile: "" })
    await order("c3", { number: 3, placed, mobile: "559990000" })
    later(1)
    allowed = false
    expect((await service.runDue()).sent).toBe(0)
    allowed = true
    failNext = true
    expect((await service.runDue()).sent).toBe(0)
    later(1)
    expect((await service.runDue()).sent).toBe(0)
    expect(sent).toEqual([])
    const log = await database.query<{ ref: string; status: string; detail: string | null }>(
      `select ref, status, detail from biz_store_message_log where organization_id = $1`,
      [org]
    )
    expect(log.rows).toEqual([{ ref: "salla:c3", status: "failed", detail: "Meta refused it." }])
  })
})

describe("a cart left behind", () => {
  const cart = (id: string, mobile = "551234567", extra: Record<string, unknown> = {}) =>
    service.recordCart(
      org,
      "salla",
      leftCartFrom("salla", {
        id,
        total: { amount: 310 },
        checkout_url: `https://store.example/checkout/${id}`,
        customer: { name: "سارة", mobile_code: "+966", mobile },
        items: [{ name: "بخور كمبودي" }],
        ...extra,
      })!
    )
  const statusOf = async (id: string) =>
    (
      await database.query<{
        status: string
        recovered_amount: string | null
        recovered_order: string | null
      }>(
        `select status, recovered_amount, recovered_order from biz_store_carts where cart_id = $1`,
        [id]
      )
    ).rows[0]

  it("is reminded after the store's wait, and counted when the customer then orders", async () => {
    await turnOn("cart_reminder", 30)
    later(5)
    await cart("k1")
    later(20)
    expect((await service.runDue()).sent).toBe(0)
    later(15)
    expect((await service.runDue()).sent).toBe(1)
    expect(sent[0]).toEqual({
      to: "966551234567",
      template: "madar_store_cart_reminder",
      values: ["سارة", "متجر العود الملكي", "بخور كمبودي", "https://store.example/checkout/k1"],
    })
    expect((await statusOf("k1")).status).toBe("reminded")
    later(1)
    expect((await service.runDue()).sent).toBe(0)

    // The customer orders two hours after the reminder: the cart came back.
    later(120)
    const placed = new Date(now.getTime() + 3 * 60 * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ")
    await order("o9", { number: 7001, placed, total: 310 })
    later(1)
    await service.runDue()
    expect(await statusOf("k1")).toMatchObject({ status: "recovered", recovered_order: "7001" })
    expect((await service.results(org, 30)).carts).toEqual({
      left: 1,
      reminded: 1,
      recovered: 1,
      recoveredAmount: 310,
    })
  })

  it("is not reminded when the customer bought, stopped the messages, has no mobile, or was reminded this week", async () => {
    await turnOn("cart_reminder", 30)
    later(5)
    // Bought on their own before the reminder was due.
    await cart("b1", "551110001")
    later(10)
    const placed = new Date(now.getTime() + 3 * 60 * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ")
    await order("ob", { number: 7100, placed, mobile: "551110001" })
    // Stopped marketing messages.
    await database.query(
      `insert into customers (id, organization_id, name, phone, marketing_opt_out_at)
       values ($1, $2, 'عميل', '0551110002', now())`,
      [randomUUID(), org]
    )
    await cart("b2", "551110002")
    // No mobile.
    await cart("b3", "")
    // Two carts of the same customer: one reminder in the week.
    await cart("b4", "551110004")
    await cart("b5", "551110004")
    later(40)
    expect((await service.runDue()).sent).toBe(1)
    expect(sent.map((message) => message.to)).toEqual(["966551110004"])
    expect((await statusOf("b1")).status).toBe("purchased")
    expect((await statusOf("b2")).status).toBe("skipped")
    expect((await statusOf("b3")).status).toBe("skipped")
    expect([(await statusOf("b4")).status, (await statusOf("b5")).status].sort()).toEqual([
      "reminded",
      "skipped",
    ])
    // The platform says a reminded cart was bought: it came back.
    await service.cartPurchased(org, "salla", "b4")
    await service.cartPurchased(org, "salla", "b5")
    expect([(await statusOf("b4")).status, (await statusOf("b5")).status].sort()).toEqual([
      "recovered",
      "skipped",
    ])
  })

  it("announced again changes nothing once it was reminded", async () => {
    await turnOn("cart_reminder", 15)
    later(5)
    await cart("r1")
    later(20)
    await service.runDue()
    await cart("r1", "551234567", { total: { amount: 999 } })
    later(20)
    expect((await service.runDue()).sent).toBe(0)
    expect(sent).toHaveLength(1)
  })
})

describe("what the assistant earned", () => {
  it("counts orders placed within three days after it answered that customer", async () => {
    const conversation = randomUUID()
    await database.query(
      `insert into biz_conversations (id, organization_id, channel, contact_key, contact_name,
         status, unread, last_text, last_message_at, last_inbound_at)
       values ($1, $2, 'whatsapp', '966551234567', 'سارة', 'open', 0, 'x', $3, $3)`,
      [conversation, org, now]
    )
    await database.query(
      `insert into biz_messages (id, organization_id, conversation_id, direction, sender, body,
         created_at)
       values ($1, $2, $3, 'out', 'ai', 'نعم متوفر وسعره 230 ريال.', $4)`,
      [randomUUID(), org, conversation, now]
    )
    later(120)
    const placed = (offsetHours: number) =>
      new Date(now.getTime() + (3 + offsetHours) * 60 * 60_000)
        .toISOString()
        .slice(0, 19)
        .replace("T", " ")
    // Two hours after the answer: counted. Another customer, and a cancelled one: not.
    await order("a1", { number: 8001, placed: placed(0), total: 230 })
    await order("a2", { number: 8002, placed: placed(0), mobile: "559998888", total: 500 })
    await order("a3", {
      number: 8003,
      placed: placed(0),
      total: 90,
      status: { slug: "canceled", name: "ملغي" },
    })
    later(5)
    const results = await service.results(org, 30)
    expect(results.assistant).toMatchObject({ conversations: 1, replies: 1 })
    expect(results.afterChat).toEqual({ orders: 1, amount: 230 })
  })
})
