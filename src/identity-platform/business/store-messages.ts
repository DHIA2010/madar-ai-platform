import { randomUUID } from "node:crypto"

import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { GraphAuth } from "../whatsapp/cloud-api"
import {
  getTemplateStatus,
  sendTemplateMessage,
  submitTemplate,
  type TemplateDefinition,
} from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"

// A store's automatic WhatsApp messages (migration 256): an order was received, shipped,
// delivered, and a reminder of a cart the customer left behind.
//
// They go out from the store's own number, with templates Meta approved on the store's own
// account (the store sends each for approval from its settings page, once). A pass every minute
// reads the store's orders as they are saved from Salla, Zid and Shopify -- by a webhook or by a
// sync, it makes no difference -- and sends each message once per order. Carts arrive from the
// platform's own "cart left" announcement and are reminded after the wait the store chose,
// unless the customer bought in the meantime.
//
// What it earned is counted here too: carts that became orders after a reminder, and orders
// placed within three days of a conversation the assistant answered.

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)

export const STORE_MESSAGE_KINDS = [
  "order_confirmed",
  "order_shipped",
  "order_delivered",
  "cart_reminder",
] as const
export type StoreMessageKind = (typeof STORE_MESSAGE_KINDS)[number]

export const isStoreMessageKind = (value: string): value is StoreMessageKind =>
  (STORE_MESSAGE_KINDS as readonly string[]).includes(value)

// The templates, as sent to Meta on the store's account. Utility for what follows an order the
// customer made; marketing for the cart reminder (Meta files it so whatever it is called), which
// is why that one says how to stop it and is never sent to a customer who did.
export const STORE_TEMPLATES: Record<StoreMessageKind, TemplateDefinition> = {
  order_confirmed: {
    name: "madar_store_order_confirmed",
    language: "ar",
    category: "UTILITY",
    body: "مرحباً {{1}}،\nاستلمنا طلبك رقم {{2}} من {{3}} بإجمالي {{4}}.\nسنبلغك هنا عند شحنه. شكراً لثقتك.",
    bodyExamples: ["سارة", "5521", "متجر العود الملكي", "230 ر.س"],
  },
  order_shipped: {
    name: "madar_store_order_shipped",
    language: "ar",
    category: "UTILITY",
    body: "مرحباً {{1}}،\nطلبك رقم {{2}} من {{3}} خرج للشحن وهو في الطريق إليك.\nالتتبع: {{4}}\nنتمنى لك تجربة سعيدة.",
    bodyExamples: ["سارة", "5521", "متجر العود الملكي", "https://track.example/5521"],
  },
  order_delivered: {
    name: "madar_store_order_delivered",
    language: "ar",
    category: "UTILITY",
    body: "مرحباً {{1}}،\nتم توصيل طلبك رقم {{2}} من {{3}}.\nنتمنى أن ينال إعجابك، وإن احتجت أي مساعدة فراسلنا هنا.",
    bodyExamples: ["سارة", "5521", "متجر العود الملكي"],
  },
  cart_reminder: {
    name: "madar_store_cart_reminder",
    language: "ar",
    category: "MARKETING",
    body: "مرحباً {{1}}،\nلاحظنا أنك تركت في سلتك لدى {{2}}: {{3}}\nتقدر تكمل طلبك من هنا: {{4}}\nوإن كان عندك أي سؤال فنحن هنا نساعدك.",
    bodyExamples: ["سارة", "متجر العود الملكي", "عطر عود ملكي", "https://store.example/cart/abc"],
    footer: "لإيقاف هذه الرسائل أرسل: إيقاف",
  },
}

export const storeMessageSaveSchema = z.object({
  enabled: z.boolean(),
  // A cart reminder's wait, from a quarter of an hour to a day.
  delayMinutes: z.number().int().min(15).max(1440).optional(),
})

const DAY_MS = 24 * 60 * 60_000
// An order's "received" message is only for an order just made.
const CONFIRM_WITHIN_MS = DAY_MS
// Orders older than this are left alone whatever their stage.
const ORDER_WINDOW_MS = 14 * DAY_MS
// A cart older than this is no longer reminded.
const CART_WINDOW_MS = 2 * DAY_MS
// One cart reminder to the same customer in this long.
const CART_QUIET_MS = 7 * DAY_MS
// An order within this long of a reminder (or of a conversation the assistant answered) is
// counted as following it.
const FOLLOW_MS = 3 * DAY_MS
// Messages one store sends in one pass (the rest go in the next, a minute later).
const SENDS_A_PASS = 40

// The last nine digits are the mobile itself, however it was written.
const mobileKey = (value: unknown) =>
  String(value ?? "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[^0-9]/g, "")
    .slice(-9)
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim())
const json = (value: unknown): Row => {
  if (!value) return {}
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as Row
    } catch {
      return {}
    }
  }
  return value as Row
}
const localized = (value: unknown) => {
  if (typeof value === "string") return value
  if (value && typeof value === "object") {
    const named = value as { ar?: string; en?: string }
    return named.ar ?? named.en ?? ""
  }
  return ""
}
// A template's value: one line, no runs of spaces (Meta refuses both), and not too long.
const param = (value: string, max = 120) => value.replace(/\s+/g, " ").trim().slice(0, max) || "—"
const money = (amount: number | null) =>
  amount === null ? "—" : `${Math.round(amount * 100) / 100} ر.س`
// A date a platform wrote without saying where: Riyadh's clock.
const when = (value: unknown): Date | null => {
  const raw = text(value)
  if (!raw) return null
  const zoned = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw.replace(" ", "T")}+03:00`
  const at = new Date(zoned)
  return Number.isNaN(at.getTime()) ? null : at
}

type StorePlatform = "salla" | "zid" | "shopify"
type OrderStage = "new" | "shipped" | "delivered" | "cancelled"

export interface StoreOrderFacts {
  ref: string
  number: string
  // The customer's mobile as WhatsApp wants it (null: none, or not a number it can reach).
  phone: string | null
  key: string
  name: string
  total: number | null
  createdAt: Date | null
  stage: OrderStage
  tracking: string
}

const has = (value: string, ...words: string[]) => words.some((word) => value.includes(word))

// One synced order, read for what a message needs. The stage comes from the platform's own
// status code where it has one, and from the status's name otherwise (a store can rename its
// statuses on Salla).
export function storeOrderFacts(
  platform: StorePlatform,
  entityId: string,
  raw: unknown
): StoreOrderFacts {
  const payload = json(raw)
  const ref = `${platform}:${entityId}`
  const amount = (value: unknown) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) && text(value) !== "" ? parsed : null
  }
  if (platform === "salla") {
    const customer = (payload.customer ?? {}) as Row
    const status = (payload.status ?? {}) as Row
    const slug = text(status.slug).toLowerCase()
    const label = text(status.name)
    const total = (payload.total ?? (payload.amounts as Row | undefined)?.total ?? {}) as Row
    const shipping = (payload.shipping ?? {}) as Row
    const shipment = ((shipping.shipment as Row | undefined) ?? {}) as Row
    const mobile = `${text(customer.mobile_code)}${text(customer.mobile)}`
    return {
      ref,
      number: text(payload.reference_id ?? entityId),
      phone: mobile ? toWhatsAppNumber(mobile) : null,
      key: mobileKey(mobile),
      name: text(customer.first_name ?? customer.name),
      total: amount(total.amount),
      createdAt: when((payload.date as Row | undefined)?.date ?? payload.created_at),
      stage:
        has(slug, "cancel", "restor") || has(label, "ملغ", "مسترجع")
          ? "cancelled"
          : slug === "delivered" || has(label, "تم التوصيل")
            ? "delivered"
            : has(slug, "shipped", "delivering") || has(label, "شحن", "جاري التوصيل")
              ? "shipped"
              : "new",
      tracking: text(shipment.tracking_link ?? shipping.tracking_link ?? shipment.tracking_number),
    }
  }
  if (platform === "zid") {
    const customer = (payload.customer ?? {}) as Row
    const status = (payload.order_status ?? {}) as Row
    const code = text(status.code).toLowerCase()
    const label = localized(status.name)
    const shipping = (payload.shipping ?? {}) as Row
    const mobile = text(customer.mobile ?? customer.phone)
    return {
      ref,
      number: text(payload.code ?? payload.id ?? entityId),
      phone: mobile ? toWhatsAppNumber(mobile) : null,
      key: mobileKey(mobile),
      name: text(customer.name).split(/\s+/)[0] ?? "",
      total: amount(payload.order_total ?? payload.total),
      createdAt: when(payload.created_at),
      stage:
        has(code, "cancel", "revers") || has(label, "ملغ", "مسترجع")
          ? "cancelled"
          : code === "delivered" || has(label, "تم التوصيل")
            ? "delivered"
            : has(code, "indelivery", "in_delivery", "shipped") || has(label, "جاري التوصيل", "شحن")
              ? "shipped"
              : "new",
      tracking: text((shipping.method as Row | undefined)?.tracking_url ?? payload.tracking_url),
    }
  }
  const customer = (payload.customer ?? {}) as Row
  const shippingAddress = (payload.shipping_address ?? {}) as Row
  const billingAddress = (payload.billing_address ?? {}) as Row
  const fulfillments = Array.isArray(payload.fulfillments) ? (payload.fulfillments as Row[]) : []
  const mobile = text(
    payload.phone ?? customer.phone ?? shippingAddress.phone ?? billingAddress.phone
  )
  return {
    ref,
    number: text(payload.name ?? payload.order_number ?? entityId).replace(/^#/, ""),
    phone: mobile ? toWhatsAppNumber(mobile) : null,
    key: mobileKey(mobile),
    name: text(customer.first_name ?? shippingAddress.first_name),
    total: amount(payload.current_total_price ?? payload.total_price),
    createdAt: when(payload.created_at),
    stage: payload.cancelled_at
      ? "cancelled"
      : fulfillments.some((entry) => text(entry.shipment_status) === "delivered")
        ? "delivered"
        : text(payload.fulfillment_status) === "fulfilled"
          ? "shipped"
          : "new",
    tracking: text(
      fulfillments.map((entry) => entry.tracking_url).find(Boolean) ??
        fulfillments.map((entry) => entry.tracking_number).find(Boolean)
    ),
  }
}

// A cart a platform said was left, read from whatever shape it sent.
export interface LeftCart {
  cartId: string
  phone: string | null
  name: string | null
  total: number | null
  items: string | null
  checkoutUrl: string | null
  leftAt: Date | null
}

export function leftCartFrom(platform: "salla" | "zid", raw: unknown): LeftCart | null {
  const payload = json(raw)
  const cartId = text(payload.id ?? payload.cart_id)
  if (!cartId) return null
  const customer = (payload.customer ?? {}) as Row
  const mobile =
    platform === "salla"
      ? `${text(customer.mobile_code ?? customer.country_code)}${text(customer.mobile)}`
      : text(
          payload.customer_mobile ??
            customer.mobile ??
            customer.phone ??
            payload.phone ??
            payload.mobile
        )
  const lines = (
    Array.isArray(payload.items)
      ? payload.items
      : Array.isArray(payload.products)
        ? payload.products
        : []
  ) as Row[]
  const totalRaw =
    platform === "salla"
      ? ((payload.total as Row | undefined)?.amount ?? payload.total)
      : (payload.cart_total ?? payload.total ?? payload.order_total)
  const total = Number(totalRaw)
  const name = text(
    customer.first_name ?? customer.name ?? payload.customer_name ?? payload.customer_first_name
  )
  return {
    cartId,
    phone: mobile,
    name: name || null,
    total: Number.isFinite(total) && text(totalRaw) !== "" ? total : null,
    items:
      lines
        .slice(0, 4)
        .map((line) => localized(line.name ?? line.product_name ?? (line.product as Row)?.name))
        .filter(Boolean)
        .join("، ") || null,
    checkoutUrl: text(payload.checkout_url ?? payload.url ?? payload.cart_url) || null,
    leftAt: when(payload.created_at ?? payload.updated_at),
  }
}

export interface StoreSending {
  auth: GraphAuth
  phoneNumberId: string
  wabaId: string
  appId: string
}

export interface StoreMessagesDeps {
  // The store's own connected number (null: not connected).
  sendingContext(organizationId: string): Promise<StoreSending | null>
  // The store's package answers customers with the assistant (these messages come with it).
  allowed(organizationId: string): Promise<boolean>
  // Kept in the conversation with the customer, so the team sees it and the assistant knows of
  // it when the customer answers.
  recordSent?(
    organizationId: string,
    message: { phone: string; name: string | null; text: string; externalId: string | null }
  ): Promise<void>
  // Meta, stood in for by the tests.
  templateStatus?: (sending: StoreSending, template: TemplateDefinition) => Promise<string>
  submit?: (sending: StoreSending, template: TemplateDefinition) => Promise<unknown>
  send?: (
    sending: StoreSending,
    message: { to: string; template: TemplateDefinition; values: string[] }
  ) => Promise<string>
  now?: () => Date
}

// What the template reads as with these values in it.
const filled = (template: TemplateDefinition, values: string[]) =>
  template.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? "")

export class StoreMessagesService {
  private readonly now: () => Date
  // Where each template stands at Meta, remembered for a minute.
  private readonly statuses = new Map<string, { at: number; status: string }>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: StoreMessagesDeps
  ) {
    this.now = deps.now ?? (() => new Date())
  }

  private async statusOf(organizationId: string, kind: StoreMessageKind, sending: StoreSending) {
    const key = `${organizationId}:${kind}`
    const kept = this.statuses.get(key)
    if (kept && this.now().getTime() - kept.at < 60_000) return kept.status
    const template = STORE_TEMPLATES[kind]
    const status = await (
      this.deps.templateStatus
        ? this.deps.templateStatus(sending, template)
        : getTemplateStatus(sending.auth, sending.wabaId, template.name, template.language).then(
            (found) => found.status
          )
    ).catch(() => "UNKNOWN")
    this.statuses.set(key, { at: this.now().getTime(), status })
    return status
  }

  // ---- the settings page ----

  async settings(organizationId: string) {
    const [rows, sending, counts] = await Promise.all([
      this.db.query<Row>(
        `select kind, enabled, delay_minutes from biz_store_messages where organization_id = $1`,
        [organizationId]
      ),
      this.deps.sendingContext(organizationId).catch(() => null),
      this.db.query<Row>(
        `select kind, status from biz_store_message_log
          where organization_id = $1 and created_at >= $2`,
        [organizationId, new Date(this.now().getTime() - 30 * DAY_MS)]
      ),
    ])
    const saved = new Map(rows.rows.map((row) => [String(row.kind), row]))
    const items = []
    for (const kind of STORE_MESSAGE_KINDS) {
      const template = STORE_TEMPLATES[kind]
      const row = saved.get(kind)
      items.push({
        kind,
        enabled: row?.enabled === true,
        delayMinutes: Number(row?.delay_minutes ?? 60),
        category: template.category,
        // What the customer reads, with example values.
        preview: filled(template, template.bodyExamples),
        footer: template.footer ?? null,
        // APPROVED, PENDING, REJECTED, MISSING (not sent to Meta yet)... or NO_NUMBER.
        template: sending ? await this.statusOf(organizationId, kind, sending) : "NO_NUMBER",
        sent30: counts.rows.filter((entry) => entry.kind === kind && entry.status === "sent")
          .length,
      })
    }
    return { connected: sending !== null, items }
  }

  // The message's template goes to Meta for approval on the store's own account.
  async submitTemplate(organizationId: string, kind: StoreMessageKind) {
    const sending = await this.deps.sendingContext(organizationId)
    if (!sending) {
      throw refuse("BUSINESS_STORE_MESSAGE_NO_NUMBER", "Connect the store's WhatsApp number first.")
    }
    const template = STORE_TEMPLATES[kind]
    await (this.deps.submit
      ? this.deps.submit(sending, template)
      : submitTemplate(sending.auth, { wabaId: sending.wabaId, appId: sending.appId, template }))
    this.statuses.delete(`${organizationId}:${kind}`)
    return this.settings(organizationId)
  }

  async save(
    organizationId: string,
    kind: StoreMessageKind,
    input: z.infer<typeof storeMessageSaveSchema>,
    userId: string
  ) {
    const found = await this.db.query<Row>(
      `select enabled, delay_minutes from biz_store_messages
        where organization_id = $1 and kind = $2`,
      [organizationId, kind]
    )
    const before = found.rows[0]
    if (input.enabled && before?.enabled !== true) {
      const sending = await this.deps.sendingContext(organizationId)
      if (!sending) {
        throw refuse(
          "BUSINESS_STORE_MESSAGE_NO_NUMBER",
          "Connect the store's WhatsApp number first."
        )
      }
      // Meta delivers nothing from a template it has not approved.
      if ((await this.statusOf(organizationId, kind, sending)) !== "APPROVED") {
        throw refuse(
          "BUSINESS_STORE_MESSAGE_NOT_APPROVED",
          "Meta has not approved this message's template yet."
        )
      }
    }
    const delay = input.delayMinutes ?? Number(before?.delay_minutes ?? 60)
    const now = this.now()
    if (before) {
      await this.db.query(
        `update biz_store_messages
            set enabled = $3, delay_minutes = $4, updated_by = $5, updated_at = $6
          where organization_id = $1 and kind = $2`,
        [organizationId, kind, input.enabled, delay, userId, now]
      )
      // Switched on now: only what is made from here on is messaged.
      if (input.enabled && before.enabled !== true) {
        await this.db.query(
          `update biz_store_messages set enabled_at = $3
            where organization_id = $1 and kind = $2`,
          [organizationId, kind, now]
        )
      }
    } else {
      await this.db.query(
        `insert into biz_store_messages
           (organization_id, kind, enabled, delay_minutes, enabled_at, updated_by, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [organizationId, kind, input.enabled, delay, input.enabled ? now : null, userId, now]
      )
    }
    return this.settings(organizationId)
  }

  // ---- carts, as the platforms announce them ----

  // A cart was left (or changed): kept, to be reminded after the store's wait. One the customer
  // was already reminded of, or bought, is not opened again.
  async recordCart(organizationId: string, platform: "salla" | "zid", cart: LeftCart) {
    const now = this.now()
    const phone = cart.phone ? toWhatsAppNumber(cart.phone) : null
    const known = await this.db.query<Row>(
      `select id, status from biz_store_carts
        where organization_id = $1 and platform = $2 and cart_id = $3`,
      [organizationId, platform, cart.cartId]
    )
    if (known.rows[0]) {
      if (String(known.rows[0].status) !== "open") return
      await this.db.query(
        `update biz_store_carts
            set phone = coalesce($2, phone), customer_name = coalesce($3, customer_name),
                total = coalesce($4, total), items = coalesce($5, items),
                checkout_url = coalesce($6, checkout_url), updated_at = $7
          where id = $1`,
        [known.rows[0].id, phone, cart.name, cart.total, cart.items, cart.checkoutUrl, now]
      )
      return
    }
    await this.db.query(
      `insert into biz_store_carts
         (id, organization_id, platform, cart_id, phone, customer_name, total, items,
          checkout_url, left_at, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [
        randomUUID(),
        organizationId,
        platform,
        cart.cartId,
        phone,
        cart.name,
        cart.total,
        cart.items,
        cart.checkoutUrl,
        // A cart announced long after it was left is timed from when Madar heard of it.
        cart.leftAt && now.getTime() - cart.leftAt.getTime() < CART_WINDOW_MS ? cart.leftAt : now,
        now,
      ]
    )
  }

  // The platform says the cart became an order.
  async cartPurchased(organizationId: string, platform: "salla" | "zid", cartId: string) {
    const now = this.now()
    await this.db.query(
      `update biz_store_carts
          set status = case when status = 'reminded' then 'recovered' else 'purchased' end,
              closed_at = $4, updated_at = $4
        where organization_id = $1 and platform = $2 and cart_id = $3
          and status in ('open', 'reminded')`,
      [organizationId, platform, cartId, now]
    )
  }

  // ---- the pass ----

  // The store's orders saved lately, from every platform it connected, each once.
  private async orders(organizationId: string, since: Date): Promise<StoreOrderFacts[]> {
    const read = async (platform: StorePlatform) => {
      const rows = await this.db
        .query<Row>(
          `select o.entity_id, o.payload from ${platform}_records o
             join ${platform}_oauth_connections c on c.id = o.connection_id
            where o.entity_type = 'orders' and c.organization_id = $1 and c.deleted_at is null
              and o.updated_at >= $2
            order by o.updated_at desc limit 600`,
          [organizationId, since]
        )
        .catch(() => ({ rows: [] as Row[] }))
      return rows.rows.map((row) => storeOrderFacts(platform, String(row.entity_id), row.payload))
    }
    const all = (await Promise.all([read("salla"), read("zid"), read("shopify")])).flat()
    const once = new Map<string, StoreOrderFacts>()
    for (const order of all) if (!once.has(order.ref)) once.set(order.ref, order)
    return [...once.values()]
  }

  // Sends one message and writes it down; a failure is written down too and never retried
  // (a message that arrives twice is worse than one that does not arrive).
  private async sendOne(
    organizationId: string,
    sending: StoreSending,
    kind: StoreMessageKind,
    ref: string,
    to: { phone: string; name: string | null },
    values: string[]
  ): Promise<boolean> {
    const template = STORE_TEMPLATES[kind]
    const id = randomUUID()
    // Claimed first: a second server doing the same pass finds the row and leaves it.
    try {
      await this.db.query(
        `insert into biz_store_message_log (id, organization_id, kind, ref, phone, status, created_at)
         values ($1, $2, $3, $4, $5, 'sending', $6)`,
        [id, organizationId, kind, ref, to.phone, this.now()]
      )
    } catch {
      return false
    }
    try {
      const waId = await (this.deps.send
        ? this.deps.send(sending, { to: to.phone, template, values })
        : sendTemplateMessage(sending.auth, sending.phoneNumberId, {
            to: to.phone,
            templateName: template.name,
            language: template.language,
            bodyParameters: values,
          }))
      await this.db.query(
        `update biz_store_message_log set status = 'sent', wa_message_id = $2 where id = $1`,
        [id, waId]
      )
      await this.deps
        .recordSent?.(organizationId, {
          phone: to.phone,
          name: to.name,
          text: filled(template, values),
          externalId: waId,
        })
        .catch((error: unknown) => console.error("store_messages.record_failed", error))
      return true
    } catch (error) {
      await this.db.query(
        `update biz_store_message_log set status = 'failed', detail = $2 where id = $1`,
        [id, (error instanceof Error ? error.message : String(error)).slice(0, 400)]
      )
      console.error("store_messages.send_failed", { organizationId, kind, ref, error })
      return false
    }
  }

  private async skip(organizationId: string, kind: StoreMessageKind, ref: string, why: string) {
    await this.db
      .query(
        `insert into biz_store_message_log (id, organization_id, kind, ref, status, detail, created_at)
         values ($1, $2, $3, $4, 'skipped', $5, $6)`,
        [randomUUID(), organizationId, kind, ref, why, this.now()]
      )
      .catch(() => undefined)
  }

  // Every store with a message switched on: what is due is sent.
  async runDue(): Promise<{ stores: number; sent: number }> {
    const stores = await this.db.query<Row>(
      `select organization_id from biz_store_messages where enabled = true`
    )
    const ids = [...new Set(stores.rows.map((row) => String(row.organization_id)))]
    let sent = 0
    for (const organizationId of ids) {
      try {
        sent += await this.pass(organizationId)
      } catch (error) {
        console.error("store_messages.pass_failed", { organizationId, error })
      }
    }
    return { stores: ids.length, sent }
  }

  private async pass(organizationId: string): Promise<number> {
    if (!(await this.deps.allowed(organizationId))) return 0
    const sending = await this.deps.sendingContext(organizationId)
    if (!sending) return 0
    const now = this.now()
    const rows = await this.db.query<Row>(
      `select kind, delay_minutes, enabled_at from biz_store_messages
        where organization_id = $1 and enabled = true`,
      [organizationId]
    )
    const on = new Map<StoreMessageKind, { delayMs: number; since: Date }>()
    for (const row of rows.rows) {
      const kind = String(row.kind)
      if (!isStoreMessageKind(kind)) continue
      if ((await this.statusOf(organizationId, kind, sending)) !== "APPROVED") continue
      on.set(kind, {
        delayMs: Number(row.delay_minutes ?? 60) * 60_000,
        since: row.enabled_at ? new Date(row.enabled_at as string) : now,
      })
    }
    if (on.size === 0) return 0

    const company = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    const store = param(company.rows[0]?.name ?? "المتجر", 60)
    const orders = await this.orders(organizationId, new Date(now.getTime() - 3 * DAY_MS))
    const logged = await this.db.query<Row>(
      `select kind, ref from biz_store_message_log
        where organization_id = $1 and created_at >= $2`,
      [organizationId, new Date(now.getTime() - 30 * DAY_MS)]
    )
    const done = new Set(logged.rows.map((row) => `${row.kind}|${row.ref}`))
    let sent = 0

    // ---- orders ----
    for (const order of orders) {
      if (sent >= SENDS_A_PASS) break
      if (!order.createdAt || !order.phone || order.stage === "cancelled") continue
      if (now.getTime() - order.createdAt.getTime() > ORDER_WINDOW_MS) continue
      const kind: StoreMessageKind =
        order.stage === "delivered"
          ? "order_delivered"
          : order.stage === "shipped"
            ? "order_shipped"
            : "order_confirmed"
      const rule = on.get(kind)
      // Only an order made after the store switched this message on.
      if (!rule || order.createdAt.getTime() < rule.since.getTime()) continue
      if (done.has(`${kind}|${order.ref}`)) continue
      if (
        kind === "order_confirmed" &&
        now.getTime() - order.createdAt.getTime() > CONFIRM_WITHIN_MS
      ) {
        continue
      }
      const name = param(order.name || "عميلنا العزيز", 40)
      const values =
        kind === "order_confirmed"
          ? [name, param(order.number, 30), store, money(order.total)]
          : kind === "order_shipped"
            ? [
                name,
                param(order.number, 30),
                store,
                param(order.tracking || "يصلك من شركة الشحن", 200),
              ]
            : [name, param(order.number, 30), store]
      done.add(`${kind}|${order.ref}`)
      if (
        await this.sendOne(
          organizationId,
          sending,
          kind,
          order.ref,
          { phone: order.phone, name: order.name || null },
          values
        )
      ) {
        sent += 1
      }
    }

    // ---- carts ----
    const cartRule = on.get("cart_reminder")
    const carts = await this.db.query<Row>(
      `select * from biz_store_carts
        where organization_id = $1 and status in ('open', 'reminded') and left_at >= $2
        order by left_at`,
      [organizationId, new Date(now.getTime() - CART_QUIET_MS - CART_WINDOW_MS)]
    )
    if (carts.rows.length > 0) {
      const recent = await this.orders(organizationId, new Date(now.getTime() - 10 * DAY_MS))
      const boughtAfter = (key: string, after: Date) =>
        recent
          .filter(
            (order) =>
              order.key === key &&
              order.stage !== "cancelled" &&
              order.createdAt !== null &&
              order.createdAt.getTime() > after.getTime()
          )
          .sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime())[0]
      const stopped = await this.db
        .query<Row>(
          `select phone from customers
            where organization_id = $1 and deleted_at is null and marketing_opt_out_at is not null`,
          [organizationId]
        )
        .catch(() => ({ rows: [] as Row[] }))
      const optedOut = new Set(stopped.rows.map((row) => mobileKey(row.phone)))
      const reminded = new Map<string, number>()
      for (const row of carts.rows) {
        if (row.status === "reminded" && row.phone && row.reminded_at) {
          reminded.set(mobileKey(row.phone), new Date(row.reminded_at as string).getTime())
        }
      }

      for (const row of carts.rows) {
        const id = String(row.id)
        const key = mobileKey(row.phone)
        const leftAt = new Date(row.left_at as string)
        if (row.status === "reminded") {
          // The customer bought after the reminder: the cart came back.
          const order = key ? boughtAfter(key, new Date(row.reminded_at as string)) : undefined
          const age = now.getTime() - new Date(row.reminded_at as string).getTime()
          if (
            order &&
            (order.createdAt as Date).getTime() - new Date(row.reminded_at as string).getTime() <=
              FOLLOW_MS
          ) {
            await this.db.query(
              `update biz_store_carts
                  set status = 'recovered', recovered_order = $2, recovered_amount = $3,
                      closed_at = $4, updated_at = $4
                where id = $1`,
              [id, order.number, order.total ?? row.total ?? null, now]
            )
          } else if (age > FOLLOW_MS) {
            await this.db.query(
              `update biz_store_carts set status = 'closed', closed_at = $2, updated_at = $2
                where id = $1`,
              [id, now]
            )
          }
          continue
        }
        // Open: bought on their own, too old, or due.
        if (key && boughtAfter(key, leftAt)) {
          await this.db.query(
            `update biz_store_carts set status = 'purchased', closed_at = $2, updated_at = $2
              where id = $1`,
            [id, now]
          )
          continue
        }
        if (now.getTime() - leftAt.getTime() > CART_WINDOW_MS) {
          await this.db.query(
            `update biz_store_carts set status = 'closed', closed_at = $2, updated_at = $2
              where id = $1`,
            [id, now]
          )
          continue
        }
        if (!cartRule || sent >= SENDS_A_PASS) continue
        if (leftAt.getTime() < cartRule.since.getTime()) continue
        if (now.getTime() - leftAt.getTime() < cartRule.delayMs) continue
        const ref = `${row.platform}:${row.cart_id}`
        const close = async (why: string) => {
          await this.skip(organizationId, "cart_reminder", ref, why)
          await this.db.query(
            `update biz_store_carts set status = 'skipped', closed_at = $2, updated_at = $2
              where id = $1`,
            [id, now]
          )
        }
        const phone = row.phone ? String(row.phone) : null
        if (!phone) {
          await close("The cart has no mobile number.")
          continue
        }
        if (!row.checkout_url) {
          await close("The cart has no link to finish it from.")
          continue
        }
        if (optedOut.has(key)) {
          await close("The customer stopped marketing messages.")
          continue
        }
        const last = reminded.get(key)
        if (last && now.getTime() - last < CART_QUIET_MS) {
          await close("The customer was reminded of another cart this week.")
          continue
        }
        const name = row.customer_name ? String(row.customer_name) : null
        const ok = await this.sendOne(
          organizationId,
          sending,
          "cart_reminder",
          ref,
          { phone, name },
          [
            param(name ?? "عميلنا العزيز", 40),
            store,
            param(String(row.items ?? "") || "منتجات اخترتها", 120),
            param(String(row.checkout_url), 400),
          ]
        )
        await this.db.query(
          `update biz_store_carts
              set status = $2, reminded_at = $3, closed_at = $4, updated_at = $5
            where id = $1`,
          [id, ok ? "reminded" : "skipped", ok ? now : null, ok ? null : now, now]
        )
        if (ok) {
          sent += 1
          reminded.set(key, now.getTime())
        }
      }
    }
    return sent
  }

  // ---- what it earned ----

  // The assistant's month in numbers: what it answered, what it could not, the messages sent,
  // the carts that came back, and the orders that followed a conversation it answered.
  async results(organizationId: string, days: number) {
    const now = this.now()
    const since = new Date(now.getTime() - Math.min(Math.max(days, 1), 90) * DAY_MS)
    const [replies, waiting, gaps, log, carts, orders] = await Promise.all([
      this.db.query<Row>(
        `select m.conversation_id, m.created_at, c.contact_key, c.channel
           from biz_messages m join biz_conversations c on c.id = m.conversation_id
          where m.organization_id = $1 and m.sender = 'ai' and m.created_at >= $2`,
        [organizationId, since]
      ),
      this.db.query<Row>(
        `select id from biz_conversations
          where organization_id = $1 and status = 'handoff' and last_message_at >= $2`,
        [organizationId, since]
      ),
      this.db
        .query<Row>(
          `select status from biz_knowledge_gaps where organization_id = $1 and created_at >= $2`,
          [organizationId, since]
        )
        .catch(() => ({ rows: [] as Row[] })),
      this.db.query<Row>(
        `select kind, status from biz_store_message_log
          where organization_id = $1 and created_at >= $2`,
        [organizationId, since]
      ),
      this.db.query<Row>(
        `select status, recovered_amount from biz_store_carts
          where organization_id = $1 and created_at >= $2`,
        [organizationId, since]
      ),
      this.orders(organizationId, new Date(since.getTime() - DAY_MS)),
    ])
    const conversations = new Set(replies.rows.map((row) => String(row.conversation_id)))
    const sentOf = (kind: StoreMessageKind) =>
      log.rows.filter((row) => row.kind === kind && row.status === "sent").length
    const recovered = carts.rows.filter((row) => row.status === "recovered")

    // Orders placed within three days after the assistant answered that customer on WhatsApp.
    const answered = new Map<string, number[]>()
    for (const row of replies.rows) {
      if (row.channel !== "whatsapp") continue
      const key = mobileKey(row.contact_key)
      if (key.length < 7) continue
      const list = answered.get(key) ?? []
      list.push(new Date(row.created_at as string).getTime())
      answered.set(key, list)
    }
    let afterChat = 0
    let afterChatAmount = 0
    for (const order of orders) {
      if (!order.createdAt || order.stage === "cancelled") continue
      const at = order.createdAt.getTime()
      if (at < since.getTime()) continue
      const times = answered.get(order.key)
      if (!times?.some((time) => time < at && at - time <= FOLLOW_MS)) continue
      afterChat += 1
      afterChatAmount += order.total ?? 0
    }
    const round = (value: number) => Math.round(value * 100) / 100
    return {
      days: Math.round((now.getTime() - since.getTime()) / DAY_MS),
      assistant: {
        conversations: conversations.size,
        replies: replies.rows.length,
        // Conversations waiting for a person now.
        waitingForPerson: waiting.rows.length,
        unanswered: gaps.rows.filter((row) => row.status === "open").length,
        learned: gaps.rows.filter((row) => row.status === "answered").length,
      },
      orderUpdates: {
        confirmed: sentOf("order_confirmed"),
        shipped: sentOf("order_shipped"),
        delivered: sentOf("order_delivered"),
      },
      carts: {
        left: carts.rows.length,
        reminded: sentOf("cart_reminder"),
        recovered: recovered.length,
        recoveredAmount: round(
          recovered.reduce((sum, row) => sum + (Number(row.recovered_amount) || 0), 0)
        ),
      },
      afterChat: { orders: afterChat, amount: round(afterChatAmount) },
    }
  }
}

// The one service of the running server, for the minute's pass (server.ts).
let registered: StoreMessagesService | null = null
export const registerStoreMessages = (service: StoreMessagesService | null) => {
  registered = service
}
export const registeredStoreMessages = () => registered
