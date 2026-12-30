import type { PostgresDatabase } from "../infrastructure/postgres/database"

// The AI of the WhatsApp app's AI package (Madar One): what it knows of the store's customer and
// what it can look up. Made for the two kinds of business it serves:
//
//   - a store on Salla, Zid or Shopify (or Madar's own online orders): the customer's orders and their
//     status, read by the mobile they write from; any order by its number (only the customer's
//     own); and the products with their price, what is in stock and their link.
//   - a booking business: the customer's bookings, and the free times of a service on a day,
//     with the link that books it.
//
// It plugs into the same inbox as Madar Business (business/inbox.ts): its customer data and
// its built-in "data sources", which a conversation flow's «جلب بيانات» step uses too.

type Row = Record<string, unknown>

const DAY_MS = 24 * 60 * 60_000
const RIYADH_OFFSET_MS = 3 * 60 * 60_000
const ORDERS_LOOKED_AT = 3000
const MAX_FIELDS = 40

// The last nine digits are the mobile itself, however it was written (05..., +9665..., 9665...).
const mobileKey = (value: unknown) =>
  String(value ?? "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[^0-9]/g, "")
    .slice(-9)
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim())
const money = (value: unknown) => {
  const amount = Number(value)
  return Number.isFinite(amount) ? `${Math.round(amount * 100) / 100} ر.س` : ""
}
const localized = (value: unknown) => {
  if (typeof value === "string") return value
  if (value && typeof value === "object") {
    const named = value as { ar?: string; en?: string }
    return named.ar ?? named.en ?? ""
  }
  return ""
}
const day = (value: unknown) => {
  const at = value ? new Date(String(value)) : null
  return at && !Number.isNaN(at.getTime())
    ? new Date(at.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ")
    : ""
}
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
const appUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://app.madar.my").replace(
    /\/$/,
    ""
  )

// One synced store order, read the way the assistant tells it.
interface StoreOrder {
  platform: "سلة" | "زد" | "شوبيفاي"
  number: string
  status: string
  total: string
  date: string
  items: string
  mobile: string
  tracking: string
}

type StorePlatform = "salla" | "zid" | "shopify"

// Shopify's words for where an order stands, as a customer is told them.
const SHOPIFY_STATUS: Record<string, string> = {
  fulfilled: "تم الشحن",
  partial: "شُحن جزء منه",
  restocked: "أُرجع",
  paid: "مدفوع، قيد التجهيز",
  pending: "بانتظار الدفع",
  authorized: "بانتظار تأكيد الدفع",
  partially_paid: "مدفوع جزئيًا",
  refunded: "مُسترد",
  partially_refunded: "مُسترد جزئيًا",
  voided: "ملغي",
}

function readOrder(platform: StorePlatform, entityId: string, raw: unknown): StoreOrder {
  const payload = json(raw)
  if (platform === "shopify") {
    const customer = (payload.customer ?? {}) as Row
    const shippingAddress = (payload.shipping_address ?? {}) as Row
    const billingAddress = (payload.billing_address ?? {}) as Row
    const lines = Array.isArray(payload.line_items) ? (payload.line_items as Row[]) : []
    const fulfillments = Array.isArray(payload.fulfillments) ? (payload.fulfillments as Row[]) : []
    const cancelled = Boolean(payload.cancelled_at)
    const fulfilment = text(payload.fulfillment_status)
    const paid = text(payload.financial_status)
    return {
      platform: "شوبيفاي",
      // "#1001" as the customer sees it, without the mark.
      number: text(payload.name ?? payload.order_number ?? entityId).replace(/^#/, ""),
      status: cancelled
        ? "ملغي"
        : (SHOPIFY_STATUS[fulfilment] ?? SHOPIFY_STATUS[paid] ?? (fulfilment || paid)),
      total: money(payload.current_total_price ?? payload.total_price),
      date: day(payload.created_at),
      items: lines
        .slice(0, 8)
        .map((item) => `${text(item.quantity) || 1} × ${text(item.title ?? item.name)}`)
        .join("، "),
      mobile: mobileKey(
        payload.phone ?? customer.phone ?? shippingAddress.phone ?? billingAddress.phone
      ),
      tracking: text(
        fulfillments.map((entry) => entry.tracking_url).find(Boolean) ??
          fulfillments.map((entry) => entry.tracking_number).find(Boolean) ??
          payload.order_status_url
      ),
    }
  }
  if (platform === "salla") {
    const customer = (payload.customer ?? {}) as Row
    const status = (payload.status ?? {}) as Row
    const total = (payload.total ?? (payload.amounts as Row | undefined)?.total ?? {}) as Row
    const items = Array.isArray(payload.items) ? (payload.items as Row[]) : []
    const shipping = (payload.shipping ?? {}) as Row
    const shipment = ((shipping.shipment as Row | undefined) ?? {}) as Row
    return {
      platform: "سلة",
      number: text(payload.reference_id ?? entityId),
      status: text(status.name ?? status.slug),
      total: money(total.amount),
      date: day((payload.date as Row | undefined)?.date ?? payload.created_at),
      items: items
        .slice(0, 8)
        .map((item) => `${text(item.quantity) || 1} × ${text(item.name)}`)
        .join("، "),
      mobile: mobileKey(`${text(customer.mobile_code)}${text(customer.mobile)}`),
      tracking: text(shipment.tracking_link ?? shipment.tracking_number ?? shipping.tracking_link),
    }
  }
  const customer = (payload.customer ?? {}) as Row
  const status = (payload.order_status ?? {}) as Row
  const products = Array.isArray(payload.products) ? (payload.products as Row[]) : []
  const shipping = (payload.shipping ?? {}) as Row
  return {
    platform: "زد",
    number: text(payload.code ?? payload.id ?? entityId),
    status: localized(status.name) || text(status.code),
    total: money(payload.order_total ?? payload.total),
    date: day(payload.created_at),
    items: products
      .slice(0, 8)
      .map((item) => `${text(item.quantity) || 1} × ${localized(item.name)}`)
      .join("، "),
    mobile: mobileKey(customer.mobile ?? customer.phone),
    tracking: text(
      (shipping.method as Row | undefined)?.tracking_url ?? payload.tracking_url ?? ""
    ),
  }
}

const orderLine = (order: StoreOrder) =>
  [
    `طلب ${order.platform} رقم ${order.number}`,
    order.date ? `بتاريخ ${order.date}` : "",
    order.status ? `الحالة: ${order.status}` : "",
    order.total ? `الإجمالي ${order.total}` : "",
    order.items ? `المنتجات: ${order.items}` : "",
    order.tracking ? `التتبع: ${order.tracking}` : "",
  ]
    .filter(Boolean)
    .join(" · ")

const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]

// The day a customer means, as YYYY-MM-DD in Riyadh: a date, "اليوم", "بكرة", "بعد بكرة", a
// weekday's name (the next one), or a day and month (12/1). Anything else is today.
export function dayFrom(raw: string, today: string): string {
  const said = raw
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(said)) return said
  const base = new Date(`${today}T00:00:00Z`)
  const plus = (days: number) =>
    new Date(base.getTime() + days * 86_400_000).toISOString().slice(0, 10)
  if (/بعد\s*(بكره|بكرا|غد|باكر)/.test(said)) return plus(2)
  if (/بكره|بكرا|غدا|غدً|باكر|^غد$/.test(said)) return plus(1)
  const weekday = WEEKDAYS.findIndex((name) =>
    said.includes(name.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه"))
  )
  if (weekday >= 0) {
    const ahead = (weekday - base.getUTCDay() + 7) % 7
    return plus(ahead)
  }
  const dayMonth = said.match(/^(\d{1,2})\s*[/\-.]\s*(\d{1,2})$/)
  if (dayMonth) {
    const day = Number(dayMonth[1])
    const month = Number(dayMonth[2])
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      let year = base.getUTCFullYear()
      const pad = (n: number) => String(n).padStart(2, "0")
      if (`${year}-${pad(month)}-${pad(day)}` < today) year += 1
      return `${year}-${pad(month)}-${pad(day)}`
    }
  }
  return today
}

// The booking app's free times, where the server has it.
export interface StoreAssistantBooking {
  availability(
    organizationId: string,
    query: { serviceId: string; date: string },
    options: { online: boolean }
  ): Promise<{ date: string; slots: Array<{ time: string; remaining: number }> }>
}

export interface BuiltInSource {
  id: string
  name: string
  purpose: string
  // An optional one is not asked of the customer until an answer says it is needed.
  inputs: Array<{ key: string; label: string; optional?: boolean }>
  knownOnly: boolean
  // The names of what it answers (shown in a flow's builder).
  fields: string[]
}

export interface LookupAnswer {
  outcome: "found" | "not_found" | "failed"
  fields: Array<{ key: string; value: string }>
  detail: string | null
}

// How many wrong mobiles one writer may type for orders within an hour.
const MAX_WRONG_MOBILES = 5

export const SOURCE_IDS = {
  products: "store:products",
  order: "store:order",
  booking: "store:booking",
} as const

export class WhatsAppStoreAssistant {
  // Wrong mobiles typed for an order, by who wrote them (kept in memory, an hour).
  private readonly wrongMobiles = new Map<string, number[]>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly booking: StoreAssistantBooking | null = null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // ---- the store's synced orders ----

  private async storeOrders(organizationId: string): Promise<StoreOrder[]> {
    const since = new Date(this.now().getTime() - 365 * DAY_MS).toISOString().slice(0, 10)
    const read = async (platform: StorePlatform) => {
      const rows = await this.db
        .query<Row>(
          `SELECT o.entity_id, o.payload FROM ${platform}_records o
             JOIN ${platform}_oauth_connections c ON c.id = o.connection_id
            WHERE o.entity_type = 'orders' AND c.organization_id = $1 AND c.deleted_at IS NULL
              AND o.record_date >= $2
            ORDER BY o.record_date DESC, o.updated_at DESC LIMIT ${ORDERS_LOOKED_AT}`,
          [organizationId, since]
        )
        .catch(() => ({ rows: [] as Row[] }))
      return rows.rows.map((row) => readOrder(platform, String(row.entity_id), row.payload))
    }
    const [salla, zid, shopify] = await Promise.all([read("salla"), read("zid"), read("shopify")])
    return [...salla, ...zid, ...shopify]
  }

  private async bookingsOf(organizationId: string, keys: string[]) {
    if (keys.length === 0) return []
    const rows = await this.db
      .query<Row>(
        `SELECT b.number, b.starts_at, b.status, b.customer_phone, s.name AS service
           FROM bookings b LEFT JOIN booking_services s ON s.id = b.service_id
          WHERE b.organization_id = $1 AND b.customer_phone IS NOT NULL
            AND b.starts_at >= $2
          ORDER BY b.starts_at DESC LIMIT 2000`,
        [organizationId, new Date(this.now().getTime() - 180 * DAY_MS)]
      )
      .catch(() => ({ rows: [] as Row[] }))
    return rows.rows.filter((row) => keys.includes(mobileKey(row.customer_phone)))
  }

  private async bookingLink(organizationId: string): Promise<string | null> {
    const found = await this.db
      .query<Row>(`SELECT slug FROM booking_settings WHERE organization_id = $1`, [organizationId])
      .catch(() => ({ rows: [] as Row[] }))
    const slug = text(found.rows[0]?.slug)
    return slug ? `${appUrl()}/b/${slug}` : null
  }

  private async shopLink(organizationId: string): Promise<string | null> {
    const found = await this.db
      .query<Row>(
        `SELECT slug FROM delivery_settings WHERE organization_id = $1 AND published = true`,
        [organizationId]
      )
      .catch(() => ({ rows: [] as Row[] }))
    const slug = text(found.rows[0]?.slug)
    return slug ? `${appUrl()}/shop/${slug}` : null
  }

  // ---- what the inbox asks ----

  // Whether the store has ever seen this mobile: a customer, a store order or a booking.
  async knows(organizationId: string, phone: string): Promise<boolean> {
    const key = mobileKey(phone)
    if (key.length < 7) return false
    const customers = await this.db.query<Row>(
      `SELECT phone FROM customers WHERE organization_id = $1 AND deleted_at IS NULL
          AND phone IS NOT NULL`,
      [organizationId]
    )
    if (customers.rows.some((row) => mobileKey(row.phone) === key)) return true
    if ((await this.bookingsOf(organizationId, [key])).length > 0) return true
    return (await this.storeOrders(organizationId)).some((order) => order.mobile === key)
  }

  // What the store's records say about the customer writing: their name, their latest store
  // orders and their bookings. Nothing else of anyone else's.
  async context(
    organizationId: string,
    person: { phones: Array<string | null>; leadId: string | null }
  ): Promise<{ known: boolean; text: string }> {
    const keys = [...new Set(person.phones.map(mobileKey).filter((key) => key.length >= 7))]
    if (keys.length === 0) return { known: false, text: "" }
    const [customers, orders, bookings] = await Promise.all([
      this.db.query<Row>(
        `SELECT name, phone FROM customers WHERE organization_id = $1 AND deleted_at IS NULL
            AND phone IS NOT NULL`,
        [organizationId]
      ),
      this.storeOrders(organizationId),
      this.bookingsOf(organizationId, keys),
    ])
    const customer = customers.rows.find((row) => keys.includes(mobileKey(row.phone)))
    const mine = orders.filter((order) => keys.includes(order.mobile)).slice(0, 5)
    const lines: string[] = []
    if (customer) lines.push(`الاسم في سجلات المتجر: ${text(customer.name)}`)
    if (mine.length > 0) {
      lines.push("آخر طلباته من المتجر الإلكتروني:")
      for (const order of mine) lines.push(`- ${orderLine(order)}`)
    }
    if (bookings.length > 0) {
      const nowMs = this.now().getTime()
      lines.push("حجوزاته:")
      for (const row of bookings.slice(0, 5)) {
        const coming = new Date(String(row.starts_at)).getTime() > nowMs
        lines.push(
          `- حجز رقم ${text(row.number)}: ${text(row.service)} في ${day(row.starts_at)} (${
            coming ? "قادم" : "سابق"
          }، الحالة: ${text(row.status)})`
        )
      }
    }
    const known = Boolean(customer) || mine.length > 0 || bookings.length > 0
    return { known, text: known ? lines.join("\n") : "" }
  }

  // The lookups the AI may make by itself, and a flow's «جلب بيانات» step: products, an order
  // by its number, free booking times -- each only where the store has what it reads.
  async sources(organizationId: string): Promise<BuiltInSource[]> {
    const [products, synced, stores, booking] = await Promise.all([
      this.db
        .query<Row>(
          `SELECT id FROM products WHERE organization_id = $1 AND deleted_at IS NULL
              AND status = 'active' LIMIT 1`,
          [organizationId]
        )
        .catch(() => ({ rows: [] as Row[] })),
      this.syncedProducts(organizationId, 1),
      this.db
        .query<Row>(
          `SELECT id FROM salla_oauth_connections WHERE organization_id = $1 AND deleted_at IS NULL
           UNION ALL
           SELECT id FROM zid_oauth_connections WHERE organization_id = $1 AND deleted_at IS NULL
           UNION ALL
           SELECT id FROM shopify_oauth_connections WHERE organization_id = $1 AND deleted_at IS NULL`,
          [organizationId]
        )
        .catch(() => ({ rows: [] as Row[] })),
      this.bookingOn(organizationId),
    ])
    const list: BuiltInSource[] = []
    if (products.rows.length > 0 || synced.length > 0) {
      list.push({
        id: SOURCE_IDS.products,
        name: "المنتجات والأسعار",
        purpose:
          "يبحث في منتجات المتجر بالاسم: السعر، والمتوفر في المخزون، ورابط المنتج. لأسئلة مثل: هل يتوفر كذا؟ كم سعره؟",
        inputs: [{ key: "query", label: "اسم المنتج كما كتبه العميل" }],
        knownOnly: false,
        fields: ["product_1", "price_1", "stock_1", "link_1", "shop_link"],
      })
    }
    if (stores.rows.length > 0) {
      list.push({
        id: SOURCE_IDS.order,
        name: "حالة طلب",
        purpose:
          "حالة طلب من المتجر الإلكتروني (سلة أو زد أو شوبيفاي) برقمه: الحالة والإجمالي والمنتجات ورابط التتبع. طلبات الرقم الذي يكتب منه العميل تُقرأ تلقائيًا، فلا تقل إنك لا تستطيع البحث برقم الجوال. يكفي رقم الطلب إن كان الطلب مسجلًا بالرقم الذي يكتب منه؛ وإن كان مسجلًا بجوال آخر فيلزم معه رقم الجوال المسجل في الطلب، ويكتبه العميل في أي رسالة من المحادثة.",
        inputs: [
          { key: "order_number", label: "رقم الطلب" },
          { key: "mobile", label: "رقم الجوال المسجل في الطلب، إن كتبه العميل", optional: true },
        ],
        knownOnly: false,
        fields: ["order_number", "status", "total", "items", "date", "tracking"],
      })
    }
    if (booking) {
      list.push({
        id: SOURCE_IDS.booking,
        name: "المواعيد المتاحة",
        purpose:
          "المواعيد المتاحة لخدمة في يوم، ورابط الحجز. اليوم: تاريخ (YYYY-MM-DD) أو كلمة مثل اليوم أو بكرة أو الخميس.",
        inputs: [
          { key: "service", label: "اسم الخدمة" },
          { key: "date", label: "اليوم (تاريخ، أو اليوم، بكرة، الخميس...)" },
        ],
        knownOnly: false,
        fields: ["service", "date", "times", "booking_link"],
      })
    }
    return list
  }

  private async bookingOn(organizationId: string): Promise<boolean> {
    if (!this.booking) return false
    const found = await this.db
      .query<Row>(
        `SELECT s.id FROM booking_services s
          WHERE s.organization_id = $1 AND s.deleted_at IS NULL AND s.is_active = true
            AND s.visibility = 'published' LIMIT 1`,
        [organizationId]
      )
      .catch(() => ({ rows: [] as Row[] }))
    return found.rows.length > 0
  }

  private async syncedProducts(organizationId: string, limit: number) {
    const read = async (platform: StorePlatform) =>
      (
        await this.db
          .query<Row>(
            `SELECT o.entity_id, o.payload${
              platform === "shopify" ? ", c.shop_domain" : ""
            } FROM ${platform}_records o
               JOIN ${platform}_oauth_connections c ON c.id = o.connection_id
              WHERE o.entity_type = 'products' AND c.organization_id = $1
                AND c.deleted_at IS NULL
              ORDER BY o.updated_at DESC LIMIT ${limit}`,
            [organizationId]
          )
          .catch(() => ({ rows: [] as Row[] }))
      ).rows.map((row) => ({
        platform,
        payload: json(row.payload),
        shopDomain: text(row.shop_domain),
      }))
    const [salla, zid, shopify] = await Promise.all([read("salla"), read("zid"), read("shopify")])
    return [...salla, ...zid, ...shopify]
  }

  // Asks one of the built-in sources. A failure is an outcome, never thrown.
  async run(
    organizationId: string,
    id: string,
    values: Record<string, string>,
    context: { phone: string | null }
  ): Promise<LookupAnswer> {
    try {
      if (id === SOURCE_IDS.products) return await this.findProducts(organizationId, values.query)
      if (id === SOURCE_IDS.order) {
        return await this.findOrder(
          organizationId,
          values.order_number,
          context.phone,
          values.mobile
        )
      }
      if (id === SOURCE_IDS.booking) {
        return await this.freeTimes(organizationId, values.service, values.date)
      }
      return { outcome: "failed", fields: [], detail: "Unknown source." }
    } catch (error) {
      console.error("whatsapp.store_assistant_failed", error)
      return { outcome: "failed", fields: [], detail: "The store's records could not be read." }
    }
  }

  private async findProducts(
    organizationId: string,
    raw: string | undefined
  ): Promise<LookupAnswer> {
    const wanted = text(raw).toLowerCase()
    if (wanted.length < 2) return { outcome: "not_found", fields: [], detail: "No product name." }
    // A product is found by the words the customer used, however they wrote them (أ/ا, ة/ه,
    // with or without "ال"). One that holds every word comes first; when none does, the ones
    // that hold most of them are offered, so "فستان سهرة أحمر" still finds the evening dresses.
    const plainOf = (value: string) =>
      value
        .toLowerCase()
        .replace(/[\u064b-\u065f\u0640]/g, "")
        .replace(/[أإآ]/g, "ا")
        .replace(/ى/g, "ي")
        .replace(/ة/g, "ه")
    const words = [
      ...new Set(
        plainOf(wanted)
          .split(/[^\p{L}\p{N}]+/u)
          .map((word) => (word.length > 3 && word.startsWith("ال") ? word.slice(2) : word))
          .filter((word) => word.length > 1)
      ),
    ]
    if (words.length === 0) return { outcome: "not_found", fields: [], detail: "No product name." }
    const scoreOf = (name: string) => {
      const plain = plainOf(name)
      return words.filter((word) => plain.includes(word)).length
    }
    const candidates: Array<{
      score: number
      name: string
      price: string
      stock: string
      link: string
    }> = []
    const native = await this.db.query<Row>(
      `SELECT name, sell_price, price_includes_tax, stock_quantity FROM products
        WHERE organization_id = $1 AND deleted_at IS NULL AND status = 'active'
        ORDER BY name LIMIT 5000`,
      [organizationId]
    )
    for (const row of native.rows) {
      const score = scoreOf(text(row.name))
      if (score === 0) continue
      const listed = Number(row.sell_price ?? 0)
      // The customer pays the price with VAT in it.
      const price = row.price_includes_tax === true ? listed : listed * 1.15
      const stock = row.stock_quantity
      candidates.push({
        score,
        name: text(row.name),
        price: listed > 0 ? money(price) : "",
        stock:
          stock === null || stock === undefined
            ? "متوفر"
            : Number(stock) > 0
              ? `متوفر (${Number(stock)})`
              : "غير متوفر حاليًا",
        link: "",
      })
    }
    for (const { platform, payload, shopDomain } of await this.syncedProducts(
      organizationId,
      3000
    )) {
      if (platform === "shopify") {
        const name = text(payload.title)
        const score = name ? scoreOf(name) : 0
        // A draft or archived product is not offered.
        if (score === 0 || (payload.status && payload.status !== "active")) continue
        const variants = Array.isArray(payload.variants) ? (payload.variants as Row[]) : []
        const first = variants[0] ?? {}
        // A variant Shopify does not count stock for is always available.
        const counted = variants.filter((variant) => variant.inventory_management)
        const quantity = counted.reduce(
          (sum, variant) => sum + (Number(variant.inventory_quantity) || 0),
          0
        )
        const handle = text(payload.handle)
        candidates.push({
          score,
          name,
          price: first.price === undefined || first.price === null ? "" : money(first.price),
          stock:
            counted.length === 0
              ? "متوفر"
              : quantity > 0
                ? `متوفر (${quantity})`
                : "غير متوفر حاليًا",
          link: shopDomain && handle ? `https://${shopDomain}/products/${handle}` : "",
        })
        continue
      }
      const name = localized(payload.name)
      const score = name ? scoreOf(name) : 0
      if (score === 0) continue
      const price =
        platform === "salla"
          ? ((payload.price ?? {}) as Row).amount
          : (payload.sale_price ?? payload.price)
      const quantity = payload.quantity
      const urls = (payload.urls ?? {}) as Row
      candidates.push({
        score,
        name,
        price: price === undefined || price === null ? "" : money(price),
        stock:
          payload.unlimited_quantity === true || quantity === null || quantity === undefined
            ? "متوفر"
            : Number(quantity) > 0
              ? `متوفر (${Number(quantity)})`
              : "غير متوفر حاليًا",
        link: text(urls.customer ?? payload.url ?? payload.html_url),
      })
    }
    // Every word, when any product has them all; otherwise at least half of the words. What is
    // in stock comes before what is not.
    const best = Math.max(0, ...candidates.map((entry) => entry.score))
    const floor = best === words.length ? words.length : Math.max(1, Math.ceil(words.length / 2))
    const found = candidates
      .filter((entry) => entry.score >= floor)
      .sort(
        (a, b) =>
          b.score - a.score || Number(a.stock.startsWith("غير")) - Number(b.stock.startsWith("غير"))
      )
      .slice(0, 5)
    if (found.length === 0) return { outcome: "not_found", fields: [], detail: null }
    const fields: LookupAnswer["fields"] = []
    found.forEach((product, index) => {
      const n = index + 1
      fields.push({ key: `product_${n}`, value: product.name })
      if (product.price) fields.push({ key: `price_${n}`, value: product.price })
      fields.push({ key: `stock_${n}`, value: product.stock })
      if (product.link) fields.push({ key: `link_${n}`, value: product.link })
    })
    const shop = await this.shopLink(organizationId)
    if (shop) fields.push({ key: "shop_link", value: shop })
    return { outcome: "found", fields: fields.slice(0, MAX_FIELDS), detail: null }
  }

  private async findOrder(
    organizationId: string,
    raw: string | undefined,
    phone: string | null,
    typedMobile?: string
  ): Promise<LookupAnswer> {
    const number = text(raw).replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    const wanted = number.replace(/^#/, "")
    if (!wanted) return { outcome: "not_found", fields: [], detail: "No order number." }
    const order = (await this.storeOrders(organizationId)).find((entry) => entry.number === wanted)
    if (!order) return { outcome: "not_found", fields: [], detail: null }
    // The customer's own order: written from the order's mobile, or -- from another number --
    // with the order's mobile typed beside its number. The number alone, from another mobile,
    // tells nothing of the order but that its mobile is needed.
    const writer = phone ? mobileKey(phone) : ""
    const own = order.mobile.length >= 7 && writer === order.mobile
    if (!own) {
      const typed = mobileKey(typedMobile)
      if (typed.length < 7) {
        return {
          outcome: "found",
          fields: [
            { key: "order_number", value: order.number },
            { key: "status", value: "يلزم رقم الجوال المسجل في الطلب" },
            {
              key: "note",
              value:
                "هذا الطلب مسجل برقم جوال غير الذي يكتب منه العميل. لا تذكر أي شيء عن الطلب. أخبره بذلك واطلب منه رقم الجوال الذي استخدمه عند الطلب، ثم اسأل المصدر مرة أخرى برقم الطلب ورقم الجوال معًا.",
            },
          ],
          detail: null,
        }
      }
      // A few wrong mobiles from one writer and the door stays shut for an hour, so the
      // order's mobile cannot be guessed.
      const guesser = `${organizationId}:${writer || "unknown"}`
      const hourAgo = this.now().getTime() - 60 * 60_000
      const misses = (this.wrongMobiles.get(guesser) ?? []).filter((at) => at > hourAgo)
      if (misses.length >= MAX_WRONG_MOBILES || order.mobile.length < 7 || typed !== order.mobile) {
        this.wrongMobiles.set(guesser, [...misses, this.now().getTime()].slice(-MAX_WRONG_MOBILES))
        return { outcome: "not_found", fields: [], detail: "The mobile is not the order's." }
      }
    }
    return {
      outcome: "found",
      fields: [
        { key: "order_number", value: order.number },
        { key: "platform", value: order.platform },
        ...(order.status ? [{ key: "status", value: order.status }] : []),
        ...(order.total ? [{ key: "total", value: order.total }] : []),
        ...(order.items ? [{ key: "items", value: order.items }] : []),
        ...(order.date ? [{ key: "date", value: order.date }] : []),
        ...(order.tracking ? [{ key: "tracking", value: order.tracking }] : []),
      ],
      detail: null,
    }
  }

  private async freeTimes(
    organizationId: string,
    serviceName: string | undefined,
    rawDate: string | undefined
  ): Promise<LookupAnswer> {
    if (!this.booking) return { outcome: "failed", fields: [], detail: "No booking app." }
    const services = await this.db.query<Row>(
      `SELECT id, name, price, duration_minutes FROM booking_services
        WHERE organization_id = $1 AND deleted_at IS NULL AND is_active = true
          AND visibility = 'published' ORDER BY name`,
      [organizationId]
    )
    const link = await this.bookingLink(organizationId)
    const wanted = text(serviceName).toLowerCase()
    const service =
      services.rows.find((row) => text(row.name).toLowerCase() === wanted) ??
      services.rows.find(
        (row) =>
          wanted.length > 1 &&
          (text(row.name).toLowerCase().includes(wanted) ||
            wanted.includes(text(row.name).toLowerCase()))
      )
    if (!service) {
      // No such service: the ones there are, so the AI can ask which.
      return {
        outcome: services.rows.length > 0 ? "found" : "not_found",
        fields: [
          {
            key: "services",
            value: services.rows
              .slice(0, 15)
              .map(
                (row) =>
                  `${text(row.name)} (${money(row.price)}، ${text(row.duration_minutes)} دقيقة)`
              )
              .join("، "),
          },
          ...(link ? [{ key: "booking_link", value: link }] : []),
        ],
        detail: null,
      }
    }
    const date = dayFrom(
      text(rawDate),
      new Date(this.now().getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10)
    )
    const free = await this.booking.availability(
      organizationId,
      { serviceId: String(service.id), date },
      { online: true }
    )
    const times = free.slots.filter((slot) => slot.remaining > 0).map((slot) => slot.time)
    return {
      outcome: "found",
      fields: [
        { key: "service", value: text(service.name) },
        { key: "price", value: money(service.price) },
        { key: "date", value: free.date },
        {
          key: "times",
          value:
            times.length > 0 ? times.slice(0, 24).join("، ") : "لا توجد مواعيد متاحة في هذا اليوم",
        },
        ...(link ? [{ key: "booking_link", value: link }] : []),
      ],
      detail: null,
    }
  }
}
