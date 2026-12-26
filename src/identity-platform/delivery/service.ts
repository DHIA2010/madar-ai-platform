import { randomBytes, randomUUID } from "node:crypto"

import type { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { productQuantitiesInBranch } from "../inventory/branch-stock"
import { notify } from "../notifications/service"
import type { PosInvoicesService } from "../pos/invoices-service"
import type { TaxRatesService } from "../tax/tax-rates-service"
import type {
  deliverySettingsSchema,
  deliveryStatusSchema,
  publicDeliveryOrderSchema,
} from "./schemas"

// The cashier's add-on «التوصيل والطلب أونلاين» (plugin "delivery", migration 248).
//
// The shop. One link the shop shares (app.madar.my/shop/<slug>). It shows the cashier's own
// products -- nothing is entered twice -- with the price the customer pays (VAT included) and
// what the branch that serves them has in stock. A product whose stock is counted cannot be
// ordered beyond what is left: what the branch has, less what open orders already asked for.
//
// Orders. A customer sends a cart with their name, mobile and, for delivery, the point their
// phone gave and a few words about the address. The server prices the cart from the products
// themselves, never from what the phone sent. An order is new -> preparing -> ready -> out (on
// its way, delivery only) -> completed, or rejected by the shop, or cancelled by the customer
// while still new. It is paid at the door or at pickup: «إتمام الدفع» makes the cashier's tax
// invoice in the order's branch, and the invoice takes the stock.

type Row = Record<string, unknown>
type SettingsInput = z.infer<typeof deliverySettingsSchema>
type PublicOrderInput = z.infer<typeof publicDeliveryOrderSchema>
type StatusInput = z.infer<typeof deliveryStatusSchema>

export type DeliveryOrderType = "delivery" | "pickup"
export type DeliveryStatus =
  | "new"
  | "preparing"
  | "ready"
  | "out"
  | "completed"
  | "rejected"
  | "cancelled"
const OPEN: DeliveryStatus[] = ["new", "preparing", "ready", "out"]
// The products a shop page can sell: one thing with one price. A product with sizes needs its
// size chosen, which this page does not offer yet.
const SELLABLE = ["simple", "weighted", "bundle"]

const refuse = (code: string, message: string, status = 422) =>
  new IdentityError(code, status, "business", message)
const notFound = (what: string) =>
  new IdentityError("DELIVERY_NOT_FOUND", 404, "business", `${what} not found.`)

const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
const json = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback
  if (typeof value !== "string") return value as T
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}
const numberOrNull = (value: unknown) =>
  value === null || value === undefined ? null : Number(value)
// Arabic digits and spaces out of a mobile as people type it.
const cleanPhone = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/\s+/g, "")
const categoryKey = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase()

export interface DeliverySettingsView {
  slug: string
  published: boolean
  organizationName: string
  displayName: string | null
  tagline: string | null
  logoUrl: string | null
  accentColor: string
  phone: string | null
  whatsapp: string | null
  notice: string | null
  acceptingOrders: boolean
  deliveryEnabled: boolean
  pickupEnabled: boolean
  deliveryFee: number
  freeDeliveryFrom: number | null
  minOrder: number
  deliveryTimeNote: string | null
  showStock: boolean
  hideSoldOut: boolean
  workspaceIds: string[]
  hiddenProducts: string[]
  hiddenCategories: string[]
  // The cashier is there to make the invoice when an order is paid.
  invoicing: boolean
}

export interface DeliveryLineView {
  id: string
  productId: string | null
  name: string
  unit: string | null
  imageUrl: string | null
  unitPrice: number
  quantity: number
}

export interface DeliveryOrderView {
  id: string
  number: number
  branchId: string
  branchName: string | null
  type: DeliveryOrderType
  status: DeliveryStatus
  customerName: string
  customerPhone: string
  customerId: string | null
  latitude: number | null
  longitude: number | null
  address: string | null
  note: string | null
  payWith: "cash" | "card"
  subtotal: number
  deliveryFee: number
  total: number
  itemsCount: number
  driverName: string | null
  rejectReason: string | null
  invoiceId: string | null
  invoiceNumber: string | null
  createdAt: string
  acceptedAt: string | null
  readyAt: string | null
  outAt: string | null
  closedAt: string | null
  items: DeliveryLineView[]
}

// A product as the shop page shows it.
export interface ShopProductView {
  id: string
  name: string
  category: string | null
  description: string | null
  imageUrl: string | null
  // VAT included.
  price: number
  unit: string | null
  // Sold by weight: quantities go in quarters.
  weighted: boolean
  // What can still be ordered (null: its stock is not counted, so no limit).
  available: number | null
}

function settingsView(
  row: Row,
  organizationName: string,
  invoicing: boolean
): DeliverySettingsView {
  return {
    slug: String(row.slug),
    published: row.published === true,
    organizationName,
    displayName: text(row.display_name),
    tagline: text(row.tagline),
    logoUrl: text(row.logo_url),
    accentColor: text(row.accent_color) ?? "#0f766e",
    phone: text(row.phone),
    whatsapp: text(row.whatsapp),
    notice: text(row.notice),
    acceptingOrders: row.accepting_orders !== false,
    deliveryEnabled: row.delivery_enabled !== false,
    pickupEnabled: row.pickup_enabled !== false,
    deliveryFee: cents(row.delivery_fee),
    freeDeliveryFrom: numberOrNull(row.free_delivery_from),
    minOrder: cents(row.min_order),
    deliveryTimeNote: text(row.delivery_time_note),
    showStock: row.show_stock === true,
    hideSoldOut: row.hide_sold_out === true,
    workspaceIds: json<string[]>(row.workspace_ids, []),
    hiddenProducts: json<string[]>(row.hidden_products, []),
    hiddenCategories: json<string[]>(row.hidden_categories, []),
    invoicing,
  }
}

const lineView = (row: Row): DeliveryLineView => ({
  id: String(row.id),
  productId: text(row.product_id),
  name: String(row.name),
  unit: text(row.unit),
  imageUrl: text(row.image_url),
  unitPrice: cents(row.unit_price),
  quantity: Number(row.quantity),
})

function orderView(
  row: Row,
  items: DeliveryLineView[],
  branchName: string | null
): DeliveryOrderView {
  return {
    id: String(row.id),
    number: Number(row.order_number),
    branchId: String(row.workspace_id),
    branchName,
    type: row.order_type === "pickup" ? "pickup" : "delivery",
    status: String(row.status) as DeliveryStatus,
    customerName: String(row.customer_name),
    customerPhone: String(row.customer_phone),
    customerId: text(row.customer_id),
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    address: text(row.address),
    note: text(row.note),
    payWith: row.pay_with === "card" ? "card" : "cash",
    subtotal: cents(row.subtotal),
    deliveryFee: cents(row.delivery_fee),
    total: cents(row.total),
    itemsCount: Number(row.items_count ?? 0),
    driverName: text(row.driver_name),
    rejectReason: text(row.reject_reason),
    invoiceId: text(row.invoice_id),
    invoiceNumber: text(row.invoice_number),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    acceptedAt: iso(row.accepted_at),
    readyAt: iso(row.ready_at),
    outAt: iso(row.out_at),
    closedAt: iso(row.closed_at),
    items,
  }
}

// A product without what only the server needs of it.
const shown = (entry: ShopProductView & { hidden: boolean; taxRate: number; row: Row }) => ({
  id: entry.id,
  name: entry.name,
  category: entry.category,
  description: entry.description,
  imageUrl: entry.imageUrl,
  price: entry.price,
  unit: entry.unit,
  weighted: entry.weighted,
  available: entry.available,
  hidden: entry.hidden,
})

// What the orders need of the customers' accounts.
export interface DeliveryAccountsPort {
  // The account behind a browser's secret, or a new one; kept up to date with what was typed.
  ensure(
    organizationId: string,
    token: string | null,
    person: {
      name: string
      phone: string
      address: string | null
      latitude: number | null
      longitude: number | null
    }
  ): Promise<{ id: string; token: string }>
}

export class DeliveryService {
  constructor(
    private readonly db: PostgresDatabase,
    // The cashier's invoices: a paid order becomes a tax invoice.
    private readonly pos: { invoices: PosInvoicesService; taxRates: TaxRatesService } | null = null,
    // Whether the shop switched the add-on on (plugins/service.ts).
    private readonly isEnabled: (organizationId: string) => Promise<boolean> = async () => true,
    private readonly now: () => Date = () => new Date()
  ) {}

  // The customers' own accounts on the shop's page (delivery/accounts.ts), set where the server
  // is put together.
  accounts: DeliveryAccountsPort | null = null

  // The shop behind a published page's link.
  async shopOf(slug: string): Promise<string> {
    return (await this.bySlug(slug)).organizationId
  }

  // Orders as their customer reads them (the account's list).
  async customerViews(organizationId: string, rows: Row[]) {
    const orders = await this.ordersFrom(organizationId, rows)
    return orders.map((order, index) => ({
      token: String(rows[index].token),
      number: order.number,
      type: order.type,
      status: order.status,
      branchId: order.branchId,
      total: order.total,
      createdAt: order.createdAt,
      items: order.items,
    }))
  }

  // ---------------------------------------------------------------- settings

  private async organization(organizationId: string): Promise<{ name: string; settings: Row }> {
    const found = await this.db.query<Row>(
      `SELECT name, settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    return {
      name: String(found.rows[0]?.name ?? ""),
      settings: json<Row>(found.rows[0]?.settings, {}),
    }
  }

  // Whether the organization has the cashier switched on (and its trial, if any, still running).
  private posOn(settings: Row): boolean {
    if (settings.posEnabled !== true) return false
    const trialEndsAt = settings.posTrialEndsAt
    return !(
      typeof trialEndsAt === "string" &&
      trialEndsAt !== "" &&
      new Date(trialEndsAt).getTime() <= this.now().getTime()
    )
  }

  private async settingsRow(organizationId: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM delivery_settings WHERE organization_id = $1`,
      [organizationId]
    )
    if (found.rows[0]) return found.rows[0]
    // A first link nobody else has; the shop may change it.
    await this.db.query(
      `INSERT INTO delivery_settings (organization_id, slug) VALUES ($1, $2)
       ON CONFLICT (organization_id) DO NOTHING`,
      [organizationId, `shop-${randomBytes(4).toString("hex")}`]
    )
    const made = await this.db.query<Row>(
      `SELECT * FROM delivery_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return made.rows[0]
  }

  async getSettings(organizationId: string): Promise<DeliverySettingsView> {
    const [row, organization] = await Promise.all([
      this.settingsRow(organizationId),
      this.organization(organizationId),
    ])
    return settingsView(
      row,
      organization.name,
      Boolean(this.pos) && this.posOn(organization.settings)
    )
  }

  async updateSettings(
    organizationId: string,
    patch: SettingsInput
  ): Promise<DeliverySettingsView> {
    const before = await this.settingsRow(organizationId)
    if (patch.slug && patch.slug !== before.slug) {
      const taken = await this.db.query<Row>(
        `SELECT organization_id FROM delivery_settings WHERE slug = $1`,
        [patch.slug]
      )
      if (taken.rows[0] && taken.rows[0].organization_id !== organizationId) {
        throw refuse("DELIVERY_SLUG_TAKEN", "This link is used by another shop.", 409)
      }
    }
    if (patch.workspaceIds && patch.workspaceIds.length > 0) {
      const branches = await this.branches(organizationId)
      if (patch.workspaceIds.some((id) => !branches.some((branch) => branch.id === id))) {
        throw refuse("DELIVERY_BRANCH_UNKNOWN", "One of the branches is not this shop's.")
      }
    }
    const next = <T>(value: T | undefined, current: unknown) =>
      value === undefined ? current : value
    await this.db.query(
      `UPDATE delivery_settings SET
         slug = $2, published = $3, display_name = $4, tagline = $5, logo_url = $6,
         accent_color = $7, phone = $8, whatsapp = $9, notice = $10, accepting_orders = $11,
         delivery_enabled = $12, pickup_enabled = $13, delivery_fee = $14,
         free_delivery_from = $15, min_order = $16, delivery_time_note = $17, show_stock = $18,
         hide_sold_out = $19, workspace_ids = $20::jsonb, hidden_products = $21::jsonb,
         hidden_categories = $22::jsonb, updated_at = now()
       WHERE organization_id = $1`,
      [
        organizationId,
        next(patch.slug, before.slug),
        next(patch.published, before.published),
        next(patch.displayName, before.display_name),
        next(patch.tagline, before.tagline),
        next(patch.logoUrl, before.logo_url),
        next(patch.accentColor, before.accent_color),
        next(patch.phone, before.phone),
        next(patch.whatsapp, before.whatsapp),
        next(patch.notice, before.notice),
        next(patch.acceptingOrders, before.accepting_orders),
        next(patch.deliveryEnabled, before.delivery_enabled),
        next(patch.pickupEnabled, before.pickup_enabled),
        next(patch.deliveryFee, before.delivery_fee),
        next(patch.freeDeliveryFrom, before.free_delivery_from),
        next(patch.minOrder, before.min_order),
        next(patch.deliveryTimeNote, before.delivery_time_note),
        next(patch.showStock, before.show_stock),
        next(patch.hideSoldOut, before.hide_sold_out),
        JSON.stringify(patch.workspaceIds ?? json<string[]>(before.workspace_ids, [])),
        JSON.stringify(patch.hiddenProducts ?? json<string[]>(before.hidden_products, [])),
        JSON.stringify(patch.hiddenCategories ?? json<string[]>(before.hidden_categories, [])),
      ]
    )
    return this.getSettings(organizationId)
  }

  // ---------------------------------------------------------------- branches and products

  async branches(organizationId: string): Promise<Array<{ id: string; name: string }>> {
    const found = await this.db.query<Row>(
      `SELECT id, name FROM workspaces WHERE organization_id = $1 AND deleted_at IS NULL
        ORDER BY created_at ASC`,
      [organizationId]
    )
    return found.rows.map((row) => ({ id: String(row.id), name: String(row.name ?? "") }))
  }

  // The branches that take online orders: the ones the shop chose, else its first branch.
  private async servingBranches(organizationId: string, settings: DeliverySettingsView) {
    const all = await this.branches(organizationId)
    const chosen = all.filter((branch) => settings.workspaceIds.includes(branch.id))
    return chosen.length > 0 ? chosen : all.slice(0, 1)
  }

  private async taxRates(organizationId: string) {
    const organization = await this.organization(organizationId)
    const off = organization.settings.taxAutoApplyToProducts === false
    const rates = off
      ? { rows: [] as Row[] }
      : await this.db.query<Row>(
          `SELECT id, rate_percent, is_default FROM tax_rates
            WHERE organization_id = $1 AND is_active`,
          [organizationId]
        )
    const byId = new Map(rates.rows.map((row) => [String(row.id), Number(row.rate_percent) / 100]))
    const fallback = rates.rows.find((row) => row.is_default === true)
    const standard = off ? 0 : fallback ? Number(fallback.rate_percent) / 100 : 0.15
    return {
      standard,
      of: (product: Row) =>
        off
          ? 0
          : ((product.tax_rate_id ? byId.get(String(product.tax_rate_id)) : null) ?? standard),
    }
  }

  // What open orders already asked for from a branch, by product.
  private async reserved(organizationId: string, workspaceId: string) {
    const lines = await this.db.query<Row>(
      `SELECT i.product_id, i.quantity FROM delivery_order_items i
         JOIN delivery_orders o ON o.id = i.order_id
        WHERE o.organization_id = $1 AND o.workspace_id = $2
          AND o.status IN ('new', 'preparing', 'ready', 'out') AND o.invoice_id IS NULL`,
      [organizationId, workspaceId]
    )
    const map = new Map<string, number>()
    for (const line of lines.rows) {
      if (!line.product_id) continue
      const key = String(line.product_id)
      map.set(key, (map.get(key) ?? 0) + Number(line.quantity))
    }
    return map
  }

  // The cashier's products a branch's shop page sells, each with its price as the customer
  // pays it and what can still be ordered. `all` keeps the hidden ones too (the shop's own
  // list, where it chooses what to hide).
  private async catalog(
    organizationId: string,
    workspaceId: string,
    settings: DeliverySettingsView,
    all = false
  ) {
    const [products, inactive, quantities, reserved, rates] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM products
          WHERE organization_id = $1 AND deleted_at IS NULL AND status = 'active'
          ORDER BY name LIMIT 5000`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT name FROM product_categories WHERE organization_id = $1 AND status = 'inactive'`,
        [organizationId]
      ),
      productQuantitiesInBranch(this.db, organizationId, workspaceId),
      this.reserved(organizationId, workspaceId),
      this.taxRates(organizationId),
    ])
    const off = new Set(inactive.rows.map((row) => categoryKey(row.name)))
    const hiddenProducts = new Set(settings.hiddenProducts)
    const hiddenCategories = new Set(settings.hiddenCategories.map(categoryKey))
    const list: Array<ShopProductView & { hidden: boolean; taxRate: number; row: Row }> = []
    for (const row of products.rows) {
      if (!SELLABLE.includes(String(row.product_type))) continue
      // A product of one branch is sold from that branch only.
      if (row.workspace_id && row.workspace_id !== workspaceId) continue
      const listed = Number(row.sell_price ?? 0)
      if (!(listed > 0)) continue
      const category = text(row.category)?.trim() || null
      // A category switched off for the cashier is off here too.
      if (category && off.has(categoryKey(category))) continue
      const id = String(row.id)
      const hidden =
        hiddenProducts.has(id) || Boolean(category && hiddenCategories.has(categoryKey(category)))
      if (hidden && !all) continue
      const taxRate = rates.of(row)
      const counted = row.stock_quantity !== null && row.stock_quantity !== undefined
      const available = counted
        ? Math.max(
            0,
            Math.round(((quantities.get(id) ?? 0) - (reserved.get(id) ?? 0)) * 1000) / 1000
          )
        : null
      if (!all && settings.hideSoldOut && available !== null && available <= 0) continue
      list.push({
        id,
        name: String(row.name),
        category,
        description: text(row.description)?.trim() || null,
        imageUrl: json<string[]>(row.image_urls, [])[0] ?? null,
        price: cents(row.price_includes_tax === true ? listed : listed * (1 + taxRate)),
        unit: text(row.base_unit)?.trim() || null,
        weighted: row.product_type === "weighted",
        available,
        hidden,
        taxRate,
        row,
      })
    }
    return list
  }

  // The shop's own list: every product the page could sell, and whether it is hidden.
  async products(organizationId: string, workspaceId: string | null) {
    const settings = await this.getSettings(organizationId)
    const branches = await this.servingBranches(organizationId, settings)
    const branch = branches.find((entry) => entry.id === workspaceId) ?? branches[0]
    if (!branch) return { items: [], categories: [] as string[] }
    const list = await this.catalog(organizationId, branch.id, settings, true)
    return {
      items: list.map(shown),
      categories: [...new Set(list.map((product) => product.category).filter(Boolean))] as string[],
    }
  }

  // ---------------------------------------------------------------- the public page

  private async bySlug(slug: string) {
    const found = await this.db.query<Row>(`SELECT * FROM delivery_settings WHERE slug = $1`, [
      slug.trim().toLowerCase(),
    ])
    const row = found.rows[0]
    if (!row || row.published !== true) throw notFound("Shop")
    const organizationId = String(row.organization_id)
    const organization = await this.organization(organizationId)
    // The add-on comes with the cashier: a shop without it, or that switched the add-on off,
    // has no page.
    if (!this.posOn(organization.settings) || !(await this.isEnabled(organizationId))) {
      throw notFound("Shop")
    }
    return {
      organizationId,
      settings: settingsView(row, organization.name, Boolean(this.pos)),
    }
  }

  // What the customer's page is drawn from: the shop, its branches, and one branch's products.
  async publicPage(slug: string, branchId: string | null) {
    const { organizationId, settings } = await this.bySlug(slug)
    const branches = await this.servingBranches(organizationId, settings)
    const branch = branches.find((entry) => entry.id === branchId) ?? branches[0]
    if (!branch) throw notFound("Shop")
    const list = await this.catalog(organizationId, branch.id, settings)
    return {
      shop: {
        name: settings.displayName ?? settings.organizationName,
        tagline: settings.tagline,
        logoUrl: settings.logoUrl,
        accentColor: settings.accentColor,
        phone: settings.phone,
        whatsapp: settings.whatsapp,
        notice: settings.notice,
        acceptingOrders: settings.acceptingOrders,
        deliveryEnabled: settings.deliveryEnabled,
        pickupEnabled: settings.pickupEnabled,
        deliveryFee: settings.deliveryFee,
        freeDeliveryFrom: settings.freeDeliveryFrom,
        minOrder: settings.minOrder,
        deliveryTimeNote: settings.deliveryTimeNote,
        showStock: settings.showStock,
      },
      branches,
      branchId: branch.id,
      categories: [...new Set(list.map((product) => product.category).filter(Boolean))] as string[],
      products: list.map((entry): ShopProductView => {
        const { hidden: _, ...product } = shown(entry)
        void _
        return {
          ...product,
          // How many are left is the shop's to show or not: without it, only whether any is.
          available:
            product.available === null || settings.showStock
              ? product.available
              : product.available > 0
                ? Math.min(product.available, 999)
                : 0,
        }
      }),
    }
  }

  // The little a link preview needs: the shop's name, line and logo.
  async publicLook(slug: string) {
    const { settings } = await this.bySlug(slug)
    return {
      name: settings.displayName ?? settings.organizationName,
      tagline: settings.tagline,
      logoUrl: settings.logoUrl,
    }
  }

  async recordView(slug: string): Promise<void> {
    await this.db
      .query(
        `UPDATE delivery_settings SET view_count = view_count + 1
          WHERE slug = $1 AND published = true`,
        [slug.trim().toLowerCase()]
      )
      .catch(() => undefined)
  }

  // ---------------------------------------------------------------- orders

  private async linesOf(orderIds: string[]): Promise<Map<string, DeliveryLineView[]>> {
    const map = new Map<string, DeliveryLineView[]>()
    if (orderIds.length === 0) return map
    const found = await this.db.query<Row>(
      `SELECT * FROM delivery_order_items
        WHERE order_id IN (${orderIds.map((_, index) => `$${index + 1}`).join(", ")})
        ORDER BY position`,
      orderIds
    )
    for (const row of found.rows) {
      const key = String(row.order_id)
      map.set(key, [...(map.get(key) ?? []), lineView(row)])
    }
    return map
  }

  private async ordersFrom(organizationId: string, rows: Row[]): Promise<DeliveryOrderView[]> {
    const [lines, branches] = await Promise.all([
      this.linesOf(rows.map((row) => String(row.id))),
      this.branches(organizationId),
    ])
    const names = new Map(branches.map((branch) => [branch.id, branch.name]))
    return rows.map((row) =>
      orderView(row, lines.get(String(row.id)) ?? [], names.get(String(row.workspace_id)) ?? null)
    )
  }

  private async orderRow(organizationId: string, id: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM delivery_orders WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound("Order")
    return found.rows[0]
  }

  async getOrder(organizationId: string, id: string): Promise<DeliveryOrderView> {
    const [order] = await this.ordersFrom(organizationId, [await this.orderRow(organizationId, id)])
    return order
  }

  // A customer's cart becomes an order. Everything is checked and priced here: the products
  // are still on sale, enough is left of each, the order meets the shop's minimum.
  async publicOrder(slug: string, input: PublicOrderInput) {
    const { organizationId, settings } = await this.bySlug(slug)
    if (!settings.acceptingOrders) {
      throw refuse("DELIVERY_CLOSED", "The shop is not taking orders right now.", 409)
    }
    if (input.type === "delivery" ? !settings.deliveryEnabled : !settings.pickupEnabled) {
      throw refuse("DELIVERY_TYPE_OFF", "This way of receiving the order is not offered.", 409)
    }
    if (
      input.type === "delivery" &&
      (input.latitude === null ||
        input.latitude === undefined ||
        input.longitude === null ||
        input.longitude === undefined) &&
      !input.address
    ) {
      throw refuse("DELIVERY_LOCATION_REQUIRED", "A delivery needs a location or an address.")
    }
    const branches = await this.servingBranches(organizationId, settings)
    const branch = branches.find((entry) => entry.id === input.branchId) ?? branches[0]
    if (!branch) throw notFound("Shop")
    const list = await this.catalog(organizationId, branch.id, settings)
    const byId = new Map(list.map((product) => [product.id, product]))
    // The same product twice in a cart is one line.
    const wanted = new Map<string, number>()
    for (const line of input.items) {
      wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + line.quantity)
    }
    const lines = [...wanted.entries()].map(([productId, quantity], position) => {
      const product = byId.get(productId)
      if (!product) {
        throw refuse("DELIVERY_PRODUCT_GONE", "A product in the cart is no longer on sale.", 409)
      }
      // Whole pieces, or quarters of a kilo for what is sold by weight.
      const step = product.weighted ? 0.25 : 1
      if (Math.abs(quantity / step - Math.round(quantity / step)) > 1e-6) {
        throw refuse("DELIVERY_QUANTITY", "A quantity in the cart is not valid.")
      }
      if (product.available !== null && quantity > product.available + 1e-9) {
        throw new IdentityError(
          "DELIVERY_OUT_OF_STOCK",
          409,
          "business",
          `Only ${product.available} left of ${product.name}.`
        )
      }
      return { product, quantity, position }
    })
    const subtotal = cents(lines.reduce((sum, line) => sum + line.product.price * line.quantity, 0))
    if (subtotal < settings.minOrder) {
      throw refuse("DELIVERY_MIN_ORDER", `The smallest order is ${settings.minOrder}.`, 409)
    }
    const fee =
      input.type === "delivery" &&
      !(settings.freeDeliveryFrom !== null && subtotal >= settings.freeDeliveryFrom)
        ? settings.deliveryFee
        : 0
    const total = cents(subtotal + fee)
    const id = randomUUID()
    const token = randomBytes(18).toString("hex")
    const phone = cleanPhone(input.customerPhone)

    const number = await this.db.withTransaction(async () => {
      const last = await this.db.query<{ order_number: number }>(
        `SELECT order_number FROM delivery_orders WHERE organization_id = $1
          ORDER BY order_number DESC LIMIT 1`,
        [organizationId]
      )
      const orderNumber = Number(last.rows[0]?.order_number ?? 1000) + 1
      await this.db.query(
        `INSERT INTO delivery_orders
           (id, organization_id, workspace_id, order_number, token, order_type, status,
            customer_name, customer_phone, latitude, longitude, address, note, pay_with,
            subtotal, delivery_fee, total, items_count, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'new', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
            $17, $18, $18)`,
        [
          id,
          organizationId,
          branch.id,
          orderNumber,
          token,
          input.type,
          input.customerName,
          phone,
          input.type === "delivery" ? (input.latitude ?? null) : null,
          input.type === "delivery" ? (input.longitude ?? null) : null,
          input.type === "delivery" ? input.address : null,
          input.note,
          input.payWith,
          subtotal,
          fee,
          total,
          lines.reduce((sum, line) => sum + line.quantity, 0),
          this.now(),
        ]
      )
      for (const line of lines) {
        await this.db.query(
          `INSERT INTO delivery_order_items
             (id, order_id, product_id, name, unit, image_url, unit_price, tax_rate, quantity,
              position)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            randomUUID(),
            id,
            line.product.id,
            line.product.name.slice(0, 300),
            line.product.unit?.slice(0, 40) ?? null,
            line.product.imageUrl,
            line.product.price,
            line.product.taxRate,
            line.quantity,
            line.position,
          ]
        )
      }
      return orderNumber
    })

    const customerId = await this.customerFor(organizationId, input.customerName, phone)
    if (customerId) {
      await this.db.query(`UPDATE delivery_orders SET customer_id = $2 WHERE id = $1`, [
        id,
        customerId,
      ])
    }
    // The order goes under the customer's account on this page: the one this browser has, or a
    // new one whose secret the browser is handed. Never worth losing an order for.
    let accountToken: string | null = null
    if (this.accounts) {
      try {
        const account = await this.accounts.ensure(organizationId, input.accountToken ?? null, {
          name: input.customerName,
          phone,
          address: input.type === "delivery" ? input.address : null,
          latitude: input.type === "delivery" ? (input.latitude ?? null) : null,
          longitude: input.type === "delivery" ? (input.longitude ?? null) : null,
        })
        accountToken = account.token
        await this.db.query(`UPDATE delivery_orders SET account_id = $2 WHERE id = $1`, [
          id,
          account.id,
        ])
      } catch (error) {
        console.error("delivery.account_link_failed", { organizationId, error })
      }
    }
    await notify(this.db, {
      organizationId,
      workspaceId: branch.id,
      type: "delivery_order_new",
      audience: "pos:view",
      params: { number, place: input.customerName, total },
      link: "/delivery",
      dedupeKey: `delivery_order_new:${id}`,
    })
    return { ...(await this.publicOrderView(token)), accountToken }
  }

  // The customer who ordered, in the shop's own customers: the one already there with this
  // mobile (however it was written: 05..., +9665..., 9665...), or a new one marked as coming
  // from online orders. Never worth losing an order for.
  private async customerFor(
    organizationId: string,
    name: string,
    phone: string
  ): Promise<string | null> {
    const mobile = (value: unknown) =>
      String(value ?? "")
        .replace(/[^0-9]/g, "")
        .slice(-9)
    const wanted = mobile(phone)
    if (wanted.length < 7) return null
    try {
      const known = await this.db.query<Row>(
        `SELECT id, phone FROM customers
          WHERE organization_id = $1 AND deleted_at IS NULL AND phone IS NOT NULL
          ORDER BY created_at ASC`,
        [organizationId]
      )
      const same = known.rows.find((row) => mobile(row.phone) === wanted)
      if (same) return String(same.id)
      const id = randomUUID()
      await this.db.query(
        `INSERT INTO customers (id, organization_id, name, phone, source)
         VALUES ($1, $2, $3, $4, 'delivery')`,
        [id, organizationId, name, phone]
      )
      return id
    } catch (error) {
      console.error("delivery.customer_link_failed", { organizationId, error })
      return null
    }
  }

  private async byToken(token: string): Promise<Row> {
    const found = await this.db.query<Row>(`SELECT * FROM delivery_orders WHERE token = $1`, [
      token,
    ])
    if (!found.rows[0]) throw notFound("Order")
    return found.rows[0]
  }

  // The customer's own view of their order, by the secret in its link.
  async publicOrderView(token: string) {
    const row = await this.byToken(token)
    const organizationId = String(row.organization_id)
    const [order] = await this.ordersFrom(organizationId, [row])
    const settings = await this.getSettings(organizationId)
    return {
      token,
      shop: {
        name: settings.displayName ?? settings.organizationName,
        phone: settings.phone,
        whatsapp: settings.whatsapp,
        accentColor: settings.accentColor,
        deliveryTimeNote: settings.deliveryTimeNote,
      },
      order: {
        number: order.number,
        type: order.type,
        status: order.status,
        branchName: order.branchName,
        customerName: order.customerName,
        address: order.address,
        payWith: order.payWith,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        total: order.total,
        rejectReason: order.rejectReason,
        driverName: order.driverName,
        createdAt: order.createdAt,
        items: order.items,
      },
    }
  }

  // The customer changes their mind while the shop has not yet accepted the order.
  async publicCancel(token: string) {
    const row = await this.byToken(token)
    if (row.status !== "new") {
      throw refuse("DELIVERY_ORDER_UNDERWAY", "The shop already started on this order.", 409)
    }
    await this.db.query(
      `UPDATE delivery_orders SET status = 'cancelled', closed_at = $2, updated_at = $2
        WHERE id = $1`,
      [row.id, this.now()]
    )
    return this.publicOrderView(token)
  }

  // ---------------------------------------------------------------- the shop's board

  async live(organizationId: string) {
    const [orders, settings] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM delivery_orders
          WHERE organization_id = $1 AND status IN ('new', 'preparing', 'ready', 'out')
          ORDER BY created_at`,
        [organizationId]
      ),
      this.getSettings(organizationId),
    ])
    return {
      acceptingOrders: settings.acceptingOrders,
      published: settings.published,
      slug: settings.slug,
      invoicing: settings.invoicing,
      orders: await this.ordersFrom(organizationId, orders.rows),
    }
  }

  // What waits for the shop right now, small enough to ask for from every page.
  async alerts(organizationId: string) {
    const orders = await this.db.query<Row>(
      `SELECT id, order_number, order_type, customer_name, total FROM delivery_orders
        WHERE organization_id = $1 AND status = 'new' ORDER BY created_at`,
      [organizationId]
    )
    return {
      orders: orders.rows.map((row) => ({
        id: String(row.id),
        number: Number(row.order_number),
        customer: String(row.customer_name),
        type: row.order_type === "pickup" ? ("pickup" as const) : ("delivery" as const),
        total: cents(row.total),
      })),
    }
  }

  // The closed orders (completed, rejected, cancelled), newest first.
  async listDone(organizationId: string, limit = 100): Promise<DeliveryOrderView[]> {
    const found = await this.db.query<Row>(
      `SELECT * FROM delivery_orders
        WHERE organization_id = $1 AND status IN ('completed', 'rejected', 'cancelled')
        ORDER BY closed_at DESC LIMIT ${Math.max(1, Math.min(300, Math.round(limit)))}`,
      [organizationId]
    )
    return this.ordersFrom(organizationId, found.rows)
  }

  // The shop moves an order on: accepts it, has it ready, sends it out, or rejects it.
  async setStatus(organizationId: string, id: string, input: StatusInput) {
    const row = await this.orderRow(organizationId, id)
    const from = String(row.status) as DeliveryStatus
    if (!OPEN.includes(from)) throw refuse("DELIVERY_ORDER_CLOSED", "This order is closed.", 409)
    if (input.status === "out" && row.order_type !== "delivery") {
      throw refuse("DELIVERY_NOT_A_DELIVERY", "A pickup order is not sent out.", 409)
    }
    if (input.status === "rejected" && row.invoice_id) {
      throw refuse("DELIVERY_ORDER_INVOICED", "This order already has an invoice.", 409)
    }
    // Each time is worked out here and written as it is: one statement the database reads the
    // same way whatever the step.
    const at = this.now()
    const rejected = input.status === "rejected"
    await this.db.query(
      `UPDATE delivery_orders SET status = $3, accepted_at = $4, ready_at = $5, out_at = $6,
         closed_at = $7, reject_reason = $8, driver_name = $9, updated_at = $10
       WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.status,
        row.accepted_at ?? (rejected ? null : at),
        row.ready_at ?? (input.status === "ready" || input.status === "out" ? at : null),
        input.status === "out" ? at : (row.out_at ?? null),
        rejected ? at : (row.closed_at ?? null),
        rejected ? input.reason : (row.reject_reason ?? null),
        input.driverName ?? row.driver_name ?? null,
        at,
      ]
    )
    return this.getOrder(organizationId, id)
  }

  // The order is handed over and paid: its tax invoice is made through the cashier (where the
  // shop has it), and the order is closed.
  async completePayment(
    organizationId: string,
    id: string,
    input: { paymentMethodCode: string | null },
    actor: { userId: string | null }
  ): Promise<DeliveryOrderView> {
    const row = await this.orderRow(organizationId, id)
    if (!OPEN.includes(String(row.status) as DeliveryStatus)) {
      throw refuse("DELIVERY_ORDER_CLOSED", "This order is closed.", 409)
    }
    const organization = await this.organization(organizationId)
    if (this.pos && this.posOn(organization.settings) && !row.invoice_id) {
      if (!input.paymentMethodCode) {
        throw refuse("DELIVERY_PAYMENT_METHOD_REQUIRED", "Choose how the order was paid.")
      }
      await this.issueInvoice(organizationId, id, input.paymentMethodCode, actor)
    }
    const at = this.now()
    await this.db.query(
      `UPDATE delivery_orders SET status = 'completed', closed_at = $3, updated_at = $3,
         accepted_at = $4, ready_at = $5
       WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, at, row.accepted_at ?? at, row.ready_at ?? at]
    )
    return this.getOrder(organizationId, id)
  }

  // The order's tax invoice, once. Each line carries its product, so the stock leaves the
  // order's branch; the delivery fee is a line of its own. If the cashier refuses a product line
  // (the shelf turned out empty), the order is invoiced as plain lines instead, so goods already
  // handed over are never left without their invoice.
  private async issueInvoice(
    organizationId: string,
    id: string,
    paymentMethodCode: string,
    actor: { userId: string | null }
  ) {
    const pos = this.pos
    if (!pos) return
    const order = await this.getOrder(organizationId, id)
    const raw = await this.db.query<Row>(
      `SELECT id, product_id, tax_rate FROM delivery_order_items WHERE order_id = $1`,
      [id]
    )
    const rateOf = new Map(raw.rows.map((line) => [String(line.id), Number(line.tax_rate ?? 0)]))
    const productIds = [
      ...new Set(order.items.map((line) => line.productId).filter(Boolean)),
    ] as string[]
    const products = new Map<string, Row>()
    if (productIds.length > 0) {
      const found = await this.db.query<Row>(
        `SELECT id, price_includes_tax FROM products
          WHERE organization_id = $1 AND deleted_at IS NULL
            AND id IN (${productIds.map((_, index) => `$${index + 2}`).join(", ")})`,
        [organizationId, ...productIds]
      )
      for (const product of found.rows) products.set(String(product.id), product)
    }
    const organization = await this.organization(organizationId)
    const standard =
      organization.settings.taxAutoApplyToProducts === false
        ? 0
        : await pos.taxRates.getDefaultRatePercent(organizationId)
    const build = (withProducts: boolean) => {
      const items = order.items.map((line) => {
        const product = withProducts && line.productId ? products.get(line.productId) : undefined
        const rate = product ? (rateOf.get(line.id) ?? 0) : standard
        return {
          productId: product ? String(product.id) : null,
          variantId: null,
          productName: line.name.slice(0, 200),
          // A product line is priced the way the product is; a plain line is before tax.
          unitPrice:
            product && product.price_includes_tax === true
              ? line.unitPrice
              : line.unitPrice / (1 + rate),
          quantity: line.quantity,
          discountAmount: 0,
        }
      })
      if (order.deliveryFee > 0) {
        items.push({
          productId: null,
          variantId: null,
          productName: "رسوم التوصيل",
          unitPrice: order.deliveryFee / (1 + standard),
          quantity: 1,
          discountAmount: 0,
        })
      }
      return items
    }
    const customer = order.customerId
      ? await this.db.query<Row>(
          `SELECT id FROM customers WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [organizationId, order.customerId]
        )
      : null
    const create = (withProducts: boolean) =>
      pos.invoices.createForApp(
        {
          organizationId,
          workspaceId: order.branchId,
          cashierUserId: actor.userId,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          customerId: customer?.rows[0] ? String(customer.rows[0].id) : null,
          payments: [],
          discountAmount: 0,
          notes: `طلب أونلاين رقم ${order.number} - ${order.type === "pickup" ? "استلام" : "توصيل"}`,
          notesLines: null,
          items: build(withProducts),
          idempotencyKey: null,
        },
        { restMethodCode: paymentMethodCode }
      )
    let invoice
    try {
      invoice = await create(true)
    } catch (error) {
      const code = (error as { code?: string }).code ?? ""
      const aboutProducts =
        productIds.length > 0 && code.startsWith("POS_INVOICE_") && !code.includes("PAYMENT")
      if (!aboutProducts) throw error
      invoice = await create(false)
    }
    await this.db.query(
      `UPDATE delivery_orders SET invoice_id = $2, invoice_number = $3, updated_at = now()
        WHERE id = $1`,
      [id, invoice.id, invoice.invoiceNumber]
    )
    // The invoices list tells an online sale from one at the till.
    await this.db.query(
      `UPDATE pos_invoices SET sales_channel = 'online' WHERE organization_id = $1 AND id = $2`,
      [organizationId, invoice.id]
    )
  }

  // ---------------------------------------------------------------- numbers

  // What the shop sees at the top of its board: today and the last days, on Riyadh's clock.
  async overview(organizationId: string, days = 14) {
    const span = Math.max(1, Math.min(90, Math.round(days)))
    const since = new Date(this.now().getTime() - span * 24 * 60 * 60_000)
    const [orders, settings] = await Promise.all([
      this.db.query<Row>(
        `SELECT status, total, order_type, created_at FROM delivery_orders
          WHERE organization_id = $1 AND created_at >= $2`,
        [organizationId, since]
      ),
      this.settingsRow(organizationId),
    ])
    const dayOf = (value: unknown) =>
      new Date(new Date(value as string).getTime() + 3 * 60 * 60_000).toISOString().slice(0, 10)
    const today = dayOf(this.now())
    const done = orders.rows.filter((row) => row.status === "completed")
    return {
      views: Number(settings.view_count ?? 0),
      ordersToday: orders.rows.filter((row) => dayOf(row.created_at) === today).length,
      orders: orders.rows.length,
      completed: done.length,
      rejected: orders.rows.filter((row) => row.status === "rejected").length,
      value: cents(done.reduce((sum, row) => sum + Number(row.total ?? 0), 0)),
      deliveries: orders.rows.filter((row) => row.order_type === "delivery").length,
      pickups: orders.rows.filter((row) => row.order_type === "pickup").length,
    }
  }
}
