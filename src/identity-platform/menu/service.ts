import { randomBytes, randomUUID } from "node:crypto"

import type { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { notify } from "../notifications/service"
import type { PosInvoicesService } from "../pos/invoices-service"
import type { TaxRatesService } from "../tax/tax-rates-service"
import type {
  menuImportSchema,
  menuItemSchema,
  menuSectionSchema,
  menuSettingsSchema,
  menuTableSchema,
  publicOrderSchema,
} from "./schemas"

// The Electronic Menu app: a restaurant's or coffee shop's menu on the customer's phone.
//
// The menu. Sections hold items; an item has its price as the customer reads it (VAT included),
// a picture, calories, allergens, and option groups -- a "single" group is a choice of one (a
// size), a "multi" group is any number of extras. An item may sell a cashier product: its price
// then follows the product, and an order's invoice line carries the product so stock follows.
//
// Orders. When the business takes orders through Madar, a customer at a table (its QR code names
// the table) or ordering for pickup sends a cart; the server prices it from the menu itself,
// never from what the phone sent. An order is new -> preparing -> ready -> completed, or
// rejected by the staff, or cancelled by the customer while it is still new. Numbers start at 1
// each day. Where the business has the cashier, a served order becomes a tax invoice.
//
// Time. A "day" and the opening hours are in the business's own clock, which is Riyadh time for
// every organization today (no daylight saving, so a fixed three hours ahead of UTC).

const RIYADH_OFFSET_MS = 3 * 60 * 60_000

import type { MenuPush } from "./push"

type Row = Record<string, unknown>

export type OrderingMode = "view" | "madar" | "whatsapp"
export type OrderType = "dine_in" | "pickup"
export type OrderStatus =
  | "new"
  | "preparing"
  | "ready"
  // Handed to the customer, not yet paid.
  | "served"
  | "completed"
  | "rejected"
  | "cancelled"
const ACTIVE: OrderStatus[] = ["new", "preparing", "ready", "served"]

const refuse = (code: string, message: string, status = 422) =>
  new IdentityError(code, status, "business", message)
const notFound = (what: string) =>
  new IdentityError("MENU_NOT_FOUND", 404, "business", `${what} not found.`)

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
const dayOf = (ms: number) => new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 10)
// Minutes since midnight and the weekday (0 = Sunday), on the business's clock.
const clockOf = (ms: number) => {
  const local = new Date(ms + RIYADH_OFFSET_MS)
  return { minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), weekday: local.getUTCDay() }
}
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
// Whether `minutes` falls in from..to, where a window may run past midnight (18:00 to 02:00).
const within = (minutes: number, from: string, to: string) => {
  const start = minutesOf(from)
  const end = minutesOf(to)
  if (start === end) return true
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end
}

export interface MenuHours {
  day: number
  closed: boolean
  open: string
  close: string
}

export interface MenuSettingsView {
  slug: string | null
  published: boolean
  organizationName: string
  displayName: string | null
  displayNameEn: string | null
  tagline: string | null
  taglineEn: string | null
  logoUrl: string | null
  coverUrl: string | null
  accentColor: string
  theme: "light" | "dark"
  layout: "list" | "grid"
  defaultLanguage: "ar" | "en"
  englishEnabled: boolean
  phone: string | null
  whatsapp: string | null
  address: string | null
  mapUrl: string | null
  instagram: string | null
  wifiName: string | null
  wifiPassword: string | null
  notice: string | null
  noticeEn: string | null
  hours: MenuHours[] | null
  orderingMode: OrderingMode
  dineInEnabled: boolean
  pickupEnabled: boolean
  acceptingOrders: boolean
  autoAccept: boolean
  callWaiterEnabled: boolean
  // A table order offers (never requires) the customer's name and mobile.
  askTableCustomer: boolean
  showCalories: boolean
  prepMinutes: number | null
  // Whether an order can become a tax invoice here (the business has the cashier).
  invoicing: boolean
}

export interface OptionChoice {
  id: string
  name: string
  nameEn: string | null
  price: number
}
export interface OptionGroup {
  id: string
  name: string
  nameEn: string | null
  type: "single" | "multi"
  required: boolean
  max: number | null
  choices: OptionChoice[]
}

export interface MenuItemView {
  id: string
  sectionId: string
  productId: string | null
  name: string
  nameEn: string | null
  description: string | null
  descriptionEn: string | null
  price: number
  comparePrice: number | null
  imageUrl: string | null
  calories: number | null
  allergens: string[]
  tags: string[]
  optionGroups: OptionGroup[]
  isVisible: boolean
  isAvailable: boolean
  viewCount: number
}

export interface MenuSectionView {
  id: string
  name: string
  nameEn: string | null
  availableFrom: string | null
  availableTo: string | null
  isVisible: boolean
  items: MenuItemView[]
}

export interface MenuTableView {
  id: string
  name: string
  area: string | null
  code: string
  isActive: boolean
}

export interface OrderLineOption {
  group: string
  groupEn: string | null
  choice: string
  choiceEn: string | null
  price: number
}
export interface OrderLineView {
  id: string
  name: string
  nameEn: string | null
  unitPrice: number
  quantity: number
  options: OrderLineOption[]
  note: string | null
}
export interface MenuOrderView {
  id: string
  number: number
  day: string
  type: OrderType
  tableName: string | null
  customerName: string | null
  customerPhone: string | null
  note: string | null
  language: "ar" | "en"
  status: OrderStatus
  rejectReason: string | null
  total: number
  itemsCount: number
  invoiceId: string | null
  invoiceNumber: string | null
  customerId: string | null
  ratedAt: string | null
  rating: number | null
  feedback: string | null
  createdAt: string
  acceptedAt: string | null
  servedAt: string | null
  readyAt: string | null
  closedAt: string | null
  items: OrderLineView[]
}

export interface MenuCallView {
  id: string
  tableName: string
  kind: "waiter" | "bill"
  createdAt: string
}

function settingsView(row: Row, organizationName: string, invoicing: boolean): MenuSettingsView {
  const hours = json<MenuHours[] | null>(row.hours, null)
  return {
    slug: text(row.slug),
    published: row.published === true,
    organizationName,
    displayName: text(row.display_name),
    displayNameEn: text(row.display_name_en),
    tagline: text(row.tagline),
    taglineEn: text(row.tagline_en),
    logoUrl: text(row.logo_url),
    coverUrl: text(row.cover_url),
    accentColor: text(row.accent_color) ?? "#c2410c",
    theme: row.theme === "dark" ? "dark" : "light",
    layout: row.layout === "grid" ? "grid" : "list",
    defaultLanguage: row.default_language === "en" ? "en" : "ar",
    englishEnabled: row.english_enabled !== false,
    phone: text(row.phone),
    whatsapp: text(row.whatsapp),
    address: text(row.address),
    mapUrl: text(row.map_url),
    instagram: text(row.instagram),
    wifiName: text(row.wifi_name),
    wifiPassword: text(row.wifi_password),
    notice: text(row.notice),
    noticeEn: text(row.notice_en),
    hours: Array.isArray(hours) && hours.length === 7 ? hours : null,
    orderingMode:
      row.ordering_mode === "madar" || row.ordering_mode === "whatsapp"
        ? row.ordering_mode
        : "view",
    dineInEnabled: row.dine_in_enabled !== false,
    pickupEnabled: row.pickup_enabled !== false,
    acceptingOrders: row.accepting_orders !== false,
    autoAccept: row.auto_accept === true,
    callWaiterEnabled: row.call_waiter_enabled !== false,
    askTableCustomer: row.ask_table_customer !== false,
    showCalories: row.show_calories !== false,
    prepMinutes:
      row.prep_minutes === null || row.prep_minutes === undefined ? null : Number(row.prep_minutes),
    invoicing,
  }
}

function itemView(row: Row): MenuItemView {
  return {
    id: String(row.id),
    sectionId: String(row.section_id),
    productId: text(row.product_id),
    name: String(row.name),
    nameEn: text(row.name_en),
    description: text(row.description),
    descriptionEn: text(row.description_en),
    price: cents(row.price),
    comparePrice:
      row.compare_price === null || row.compare_price === undefined
        ? null
        : cents(row.compare_price),
    imageUrl: text(row.image_url),
    calories: row.calories === null || row.calories === undefined ? null : Number(row.calories),
    allergens: json<string[]>(row.allergens, []),
    tags: json<string[]>(row.tags, []),
    optionGroups: json<OptionGroup[]>(row.option_groups, []),
    isVisible: row.is_visible !== false,
    isAvailable: row.is_available !== false,
    viewCount: Number(row.view_count ?? 0),
  }
}

function sectionView(row: Row, items: MenuItemView[]): MenuSectionView {
  return {
    id: String(row.id),
    name: String(row.name),
    nameEn: text(row.name_en),
    availableFrom: text(row.available_from),
    availableTo: text(row.available_to),
    isVisible: row.is_visible !== false,
    items,
  }
}

const tableView = (row: Row): MenuTableView => ({
  id: String(row.id),
  name: String(row.name),
  area: text(row.area),
  code: String(row.code),
  isActive: row.is_active !== false,
})

const lineView = (row: Row): OrderLineView => ({
  id: String(row.id),
  name: String(row.name),
  nameEn: text(row.name_en),
  unitPrice: cents(row.unit_price),
  quantity: Number(row.quantity),
  options: json<OrderLineOption[]>(row.options, []),
  note: text(row.note),
})

function orderView(row: Row, items: OrderLineView[]): MenuOrderView {
  return {
    id: String(row.id),
    number: Number(row.order_number),
    day: String(row.day instanceof Date ? dayOf(row.day.getTime()) : row.day).slice(0, 10),
    type: row.order_type === "pickup" ? "pickup" : "dine_in",
    tableName: text(row.table_name),
    customerName: text(row.customer_name),
    customerPhone: text(row.customer_phone),
    customerId: text(row.customer_id),
    note: text(row.note),
    language: row.language === "en" ? "en" : "ar",
    status: String(row.status) as OrderStatus,
    rejectReason: text(row.reject_reason),
    total: cents(row.total),
    itemsCount: Number(row.items_count ?? 0),
    invoiceId: text(row.invoice_id),
    invoiceNumber: text(row.invoice_number),
    rating: row.rating === null || row.rating === undefined ? null : Number(row.rating),
    feedback: text(row.feedback),
    ratedAt: iso(row.rated_at),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    acceptedAt: iso(row.accepted_at),
    readyAt: iso(row.ready_at),
    servedAt: iso(row.served_at),
    closedAt: iso(row.closed_at),
    items,
  }
}

// Whether the business is open at this moment. Null when it gave no hours (nothing is claimed).
// A day's hours may run past midnight, so the small hours still belong to the evening before.
export function openNow(hours: MenuHours[] | null, ms: number): boolean | null {
  if (!hours) return null
  const { minutes, weekday } = clockOf(ms)
  const today = hours.find((entry) => entry.day === weekday)
  if (today && !today.closed && within(minutes, today.open, today.close)) {
    const overnight = minutesOf(today.close) <= minutesOf(today.open)
    // In an overnight window, the part after midnight belongs to yesterday's row.
    if (!overnight || minutes >= minutesOf(today.open)) return true
  }
  const yesterday = hours.find((entry) => entry.day === (weekday + 6) % 7)
  if (
    yesterday &&
    !yesterday.closed &&
    minutesOf(yesterday.close) <= minutesOf(yesterday.open) &&
    minutes < minutesOf(yesterday.close)
  ) {
    return true
  }
  return false
}

const sectionOpen = (
  section: { availableFrom: string | null; availableTo: string | null },
  ms: number
) =>
  !section.availableFrom || !section.availableTo
    ? true
    : within(clockOf(ms).minutes, section.availableFrom, section.availableTo)

const tableCode = () =>
  Array.from(randomBytes(8), (byte) => "abcdefghjkmnpqrstuvwxyz23456789"[byte % 31]).join("")

type SettingsInput = z.infer<typeof menuSettingsSchema>
type SectionInput = z.infer<typeof menuSectionSchema>
type ItemInput = z.infer<typeof menuItemSchema>
type TableInput = z.infer<typeof menuTableSchema>
type ImportInput = z.infer<typeof menuImportSchema>
type PublicOrderInput = z.infer<typeof publicOrderSchema>

export class MenuService {
  constructor(
    private readonly db: PostgresDatabase,
    // The cashier's invoices, where the server has them: a served order becomes a tax invoice.
    private readonly pos: { invoices: PosInvoicesService; taxRates: TaxRatesService } | null = null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // Notifications to the customer's phone, where the server can send them.
  push: MenuPush | null = null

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
    if (!this.pos || settings.posEnabled !== true) return false
    const trialEndsAt = settings.posTrialEndsAt
    return !(
      typeof trialEndsAt === "string" &&
      trialEndsAt !== "" &&
      new Date(trialEndsAt).getTime() <= this.now().getTime()
    )
  }

  private async settingsRow(organizationId: string): Promise<Row> {
    await this.db.query(
      `INSERT INTO menu_settings (organization_id) VALUES ($1)
       ON CONFLICT (organization_id) DO NOTHING`,
      [organizationId]
    )
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return found.rows[0]
  }

  async getSettings(organizationId: string): Promise<MenuSettingsView> {
    const [row, organization] = await Promise.all([
      this.settingsRow(organizationId),
      this.organization(organizationId),
    ])
    return settingsView(row, organization.name, this.posOn(organization.settings))
  }

  async updateSettings(organizationId: string, patch: SettingsInput): Promise<MenuSettingsView> {
    const current = await this.getSettings(organizationId)
    const next = { ...current, ...patch }
    if (next.slug && next.slug !== current.slug) {
      const taken = await this.db.query(
        `SELECT 1 FROM menu_settings WHERE slug = $1 AND organization_id <> $2`,
        [next.slug, organizationId]
      )
      if (taken.rows.length > 0) {
        throw refuse("MENU_SLUG_TAKEN", "This address is already in use.", 409)
      }
    }
    if (next.published && !next.slug) {
      throw refuse("MENU_SLUG_REQUIRED", "Choose the page's address before publishing it.")
    }
    if (next.orderingMode === "whatsapp" && !next.whatsapp) {
      throw refuse("MENU_WHATSAPP_REQUIRED", "Add the WhatsApp number orders are sent to.")
    }
    if (next.orderingMode === "madar" && !next.dineInEnabled && !next.pickupEnabled) {
      throw refuse("MENU_ORDER_TYPE_REQUIRED", "Choose at least one way to order.")
    }
    await this.db.query(
      `UPDATE menu_settings SET
         slug = $2, published = $3, display_name = $4, display_name_en = $5, tagline = $6,
         tagline_en = $7, logo_url = $8, cover_url = $9, accent_color = $10, theme = $11,
         layout = $12, default_language = $13, english_enabled = $14, phone = $15,
         whatsapp = $16, address = $17, map_url = $18, instagram = $19, wifi_name = $20,
         wifi_password = $21, notice = $22, notice_en = $23, hours = $24::jsonb,
         ordering_mode = $25, dine_in_enabled = $26, pickup_enabled = $27,
         accepting_orders = $28, auto_accept = $29, call_waiter_enabled = $30,
         show_calories = $31, prep_minutes = $32, ask_table_customer = $33, updated_at = now()
       WHERE organization_id = $1`,
      [
        organizationId,
        next.slug ?? null,
        next.published,
        next.displayName ?? null,
        next.displayNameEn ?? null,
        next.tagline ?? null,
        next.taglineEn ?? null,
        next.logoUrl ?? null,
        next.coverUrl ?? null,
        next.accentColor,
        next.theme,
        next.layout,
        next.defaultLanguage,
        next.englishEnabled,
        next.phone ?? null,
        next.whatsapp ?? null,
        next.address ?? null,
        next.mapUrl ?? null,
        next.instagram ?? null,
        next.wifiName ?? null,
        next.wifiPassword ?? null,
        next.notice ?? null,
        next.noticeEn ?? null,
        next.hours ? JSON.stringify(next.hours) : null,
        next.orderingMode,
        next.dineInEnabled,
        next.pickupEnabled,
        next.acceptingOrders,
        next.autoAccept,
        next.callWaiterEnabled,
        next.showCalories,
        next.prepMinutes ?? null,
        next.askTableCustomer,
      ]
    )
    return this.getSettings(organizationId)
  }

  // ---------------------------------------------------------------- the menu

  async getMenu(organizationId: string): Promise<{ sections: MenuSectionView[] }> {
    const [sections, items] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM menu_sections
          WHERE organization_id = $1 AND deleted_at IS NULL
          ORDER BY sort_order, created_at`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT * FROM menu_items
          WHERE organization_id = $1 AND deleted_at IS NULL
          ORDER BY sort_order, created_at`,
        [organizationId]
      ),
    ])
    const bySection = new Map<string, MenuItemView[]>()
    for (const row of items.rows) {
      const view = itemView(row)
      bySection.set(view.sectionId, [...(bySection.get(view.sectionId) ?? []), view])
    }
    return {
      sections: sections.rows.map((row) => sectionView(row, bySection.get(String(row.id)) ?? [])),
    }
  }

  private async sectionRow(organizationId: string, id: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_sections
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound("Section")
    return found.rows[0]
  }

  private async nextSort(table: "menu_sections" | "menu_items", column: string, value: string) {
    const last = await this.db.query<Row>(
      `SELECT max(sort_order) AS last FROM ${table} WHERE ${column} = $1 AND deleted_at IS NULL`,
      [value]
    )
    return Number(last.rows[0]?.last ?? 0) + 1
  }

  private checkWindow(input: { availableFrom: string | null; availableTo: string | null }) {
    if (Boolean(input.availableFrom) !== Boolean(input.availableTo)) {
      throw refuse("MENU_SECTION_WINDOW", "Give both the start and the end time, or neither.")
    }
  }

  async createSection(organizationId: string, input: SectionInput): Promise<MenuSectionView> {
    this.checkWindow(input)
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO menu_sections
         (id, organization_id, name, name_en, available_from, available_to, is_visible, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        organizationId,
        input.name,
        input.nameEn,
        input.availableFrom,
        input.availableTo,
        input.isVisible,
        await this.nextSort("menu_sections", "organization_id", organizationId),
      ]
    )
    return sectionView(await this.sectionRow(organizationId, id), [])
  }

  async updateSection(
    organizationId: string,
    id: string,
    input: SectionInput
  ): Promise<MenuSectionView> {
    this.checkWindow(input)
    await this.sectionRow(organizationId, id)
    await this.db.query(
      `UPDATE menu_sections SET name = $3, name_en = $4, available_from = $5, available_to = $6,
              is_visible = $7, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.name,
        input.nameEn,
        input.availableFrom,
        input.availableTo,
        input.isVisible,
      ]
    )
    const menu = await this.getMenu(organizationId)
    return menu.sections.find((section) => section.id === id) as MenuSectionView
  }

  // A removed section takes its items with it.
  async removeSection(organizationId: string, id: string): Promise<void> {
    await this.sectionRow(organizationId, id)
    await this.db.withTransaction(async () => {
      await this.db.query(
        `UPDATE menu_items SET deleted_at = now() WHERE organization_id = $1 AND section_id = $2`,
        [organizationId, id]
      )
      await this.db.query(
        `UPDATE menu_sections SET deleted_at = now() WHERE organization_id = $1 AND id = $2`,
        [organizationId, id]
      )
    })
  }

  async orderSections(organizationId: string, ids: string[]): Promise<void> {
    await this.db.withTransaction(async () => {
      for (const [index, id] of ids.entries()) {
        await this.db.query(
          `UPDATE menu_sections SET sort_order = $3 WHERE organization_id = $1 AND id = $2`,
          [organizationId, id, index + 1]
        )
      }
    })
  }

  private async itemRow(organizationId: string, id: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_items WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound("Item")
    return found.rows[0]
  }

  // An item's options as they are kept: ids unique, an offer price only when it is a real one.
  private cleanItem(input: ItemInput) {
    const groupIds = new Set<string>()
    for (const group of input.optionGroups) {
      if (groupIds.has(group.id))
        throw refuse("MENU_OPTIONS_INVALID", "Two option groups share an id.")
      groupIds.add(group.id)
      const choiceIds = new Set(group.choices.map((choice) => choice.id))
      if (choiceIds.size !== group.choices.length) {
        throw refuse("MENU_OPTIONS_INVALID", "Two choices of a group share an id.")
      }
    }
    return {
      ...input,
      comparePrice:
        input.comparePrice !== null && input.comparePrice > input.price ? input.comparePrice : null,
      optionGroups: input.optionGroups.map((group) => ({
        ...group,
        max: group.type === "multi" ? (group.max ?? null) : null,
        choices: group.choices.map((choice) => ({ ...choice, price: cents(choice.price) })),
      })),
    }
  }

  async createItem(organizationId: string, raw: ItemInput): Promise<MenuItemView> {
    const input = this.cleanItem(raw)
    await this.sectionRow(organizationId, input.sectionId)
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO menu_items
         (id, organization_id, section_id, name, name_en, description, description_en, price,
          compare_price, image_url, calories, allergens, tags, option_groups, is_visible,
          is_available, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb,
               $15, $16, $17)`,
      [
        id,
        organizationId,
        input.sectionId,
        input.name,
        input.nameEn,
        input.description,
        input.descriptionEn,
        cents(input.price),
        input.comparePrice,
        input.imageUrl,
        input.calories,
        JSON.stringify(input.allergens),
        JSON.stringify(input.tags),
        JSON.stringify(input.optionGroups),
        input.isVisible,
        input.isAvailable,
        await this.nextSort("menu_items", "section_id", input.sectionId),
      ]
    )
    return itemView(await this.itemRow(organizationId, id))
  }

  async updateItem(organizationId: string, id: string, raw: ItemInput): Promise<MenuItemView> {
    const input = this.cleanItem(raw)
    const current = await this.itemRow(organizationId, id)
    await this.sectionRow(organizationId, input.sectionId)
    const moved = String(current.section_id) !== input.sectionId
    await this.db.query(
      `UPDATE menu_items SET section_id = $3, name = $4, name_en = $5, description = $6,
              description_en = $7, price = $8, compare_price = $9, image_url = $10,
              calories = $11, allergens = $12::jsonb, tags = $13::jsonb,
              option_groups = $14::jsonb, is_visible = $15, is_available = $16,
              sort_order = $17, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.sectionId,
        input.name,
        input.nameEn,
        input.description,
        input.descriptionEn,
        cents(input.price),
        input.comparePrice,
        input.imageUrl,
        input.calories,
        JSON.stringify(input.allergens),
        JSON.stringify(input.tags),
        JSON.stringify(input.optionGroups),
        input.isVisible,
        input.isAvailable,
        moved
          ? await this.nextSort("menu_items", "section_id", input.sectionId)
          : Number(current.sort_order ?? 0),
      ]
    )
    return itemView(await this.itemRow(organizationId, id))
  }

  async removeItem(organizationId: string, id: string): Promise<void> {
    await this.itemRow(organizationId, id)
    await this.db.query(
      `UPDATE menu_items SET deleted_at = now() WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
  }

  // "Sold out" and back: one press on a busy evening, without opening the item.
  async setAvailability(
    organizationId: string,
    id: string,
    isAvailable: boolean
  ): Promise<MenuItemView> {
    await this.itemRow(organizationId, id)
    await this.db.query(
      `UPDATE menu_items SET is_available = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, isAvailable]
    )
    return itemView(await this.itemRow(organizationId, id))
  }

  async orderItems(organizationId: string, sectionId: string, ids: string[]): Promise<void> {
    await this.sectionRow(organizationId, sectionId)
    await this.db.withTransaction(async () => {
      for (const [index, id] of ids.entries()) {
        await this.db.query(
          `UPDATE menu_items SET sort_order = $4
            WHERE organization_id = $1 AND section_id = $2 AND id = $3`,
          [organizationId, sectionId, id, index + 1]
        )
      }
    })
  }

  async duplicateItem(organizationId: string, id: string): Promise<MenuItemView> {
    const source = itemView(await this.itemRow(organizationId, id))
    const copy = await this.createItem(organizationId, {
      sectionId: source.sectionId,
      name: `${source.name} (نسخة)`.slice(0, 120),
      nameEn: source.nameEn ? `${source.nameEn} (copy)`.slice(0, 120) : null,
      description: source.description,
      descriptionEn: source.descriptionEn,
      price: source.price,
      comparePrice: source.comparePrice,
      imageUrl: source.imageUrl,
      calories: source.calories,
      allergens: source.allergens as ItemInput["allergens"],
      tags: source.tags as ItemInput["tags"],
      optionGroups: source.optionGroups,
      isVisible: source.isVisible,
      isAvailable: source.isAvailable,
    })
    return copy
  }

  // ---------------------------------------------------------------- cashier products

  private async taxRate(organizationId: string, product?: Row): Promise<number> {
    const organization = await this.organization(organizationId)
    if (organization.settings.taxAutoApplyToProducts === false) return 0
    if (product?.tax_rate_id) {
      const own = await this.db.query<Row>(
        `SELECT rate_percent FROM tax_rates
          WHERE organization_id = $1 AND id = $2 AND is_active LIMIT 1`,
        [organizationId, product.tax_rate_id]
      )
      if (own.rows[0]) return Number(own.rows[0].rate_percent) / 100
    }
    const fallback = await this.db.query<Row>(
      `SELECT rate_percent FROM tax_rates
        WHERE organization_id = $1 AND is_default AND is_active LIMIT 1`,
      [organizationId]
    )
    return fallback.rows[0] ? Number(fallback.rows[0].rate_percent) / 100 : 0.15
  }

  // A product's price as a menu shows it: VAT included.
  private async productPrice(organizationId: string, product: Row): Promise<number> {
    const listed = Number(product.sell_price ?? 0)
    if (product.price_includes_tax === true) return cents(listed)
    return cents(listed * (1 + (await this.taxRate(organizationId, product))))
  }

  // The cashier's products, for making menu items out of them.
  async linkableProducts(organizationId: string) {
    const [products, linked] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM products
          WHERE organization_id = $1 AND deleted_at IS NULL AND status <> 'archived'
          ORDER BY name LIMIT 1000`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT product_id FROM menu_items
          WHERE organization_id = $1 AND deleted_at IS NULL AND product_id IS NOT NULL`,
        [organizationId]
      ),
    ])
    const onMenu = new Set(linked.rows.map((row) => String(row.product_id)))
    return Promise.all(
      products.rows.map(async (row) => ({
        id: String(row.id),
        name: String(row.name),
        category: text(row.category)?.trim() || null,
        price: await this.productPrice(organizationId, row),
        imageUrl: json<string[]>(row.image_urls, [])[0] ?? null,
        onMenu: onMenu.has(String(row.id)),
      }))
    )
  }

  // Makes menu items out of the chosen products, each tied to its product. With no section
  // named, each product goes to a section named after its category (made when missing).
  async importProducts(organizationId: string, input: ImportInput): Promise<{ created: number }> {
    const wanted = new Set(input.productIds)
    const products = (await this.linkableProducts(organizationId)).filter(
      (product) => wanted.has(product.id) && !product.onMenu
    )
    if (input.sectionId) await this.sectionRow(organizationId, input.sectionId)
    const menu = await this.getMenu(organizationId)
    const sectionByName = new Map(menu.sections.map((section) => [section.name.trim(), section.id]))
    let created = 0
    for (const product of products) {
      let sectionId = input.sectionId
      if (!sectionId) {
        const name = (product.category ?? "المنيو").slice(0, 80)
        sectionId = sectionByName.get(name) ?? null
        if (!sectionId) {
          sectionId = (
            await this.createSection(organizationId, {
              name,
              nameEn: null,
              availableFrom: null,
              availableTo: null,
              isVisible: true,
            })
          ).id
          sectionByName.set(name, sectionId)
        }
      }
      const details = await this.db.query<Row>(
        `SELECT description FROM products WHERE organization_id = $1 AND id = $2`,
        [organizationId, product.id]
      )
      const item = await this.createItem(organizationId, {
        sectionId,
        name: product.name.slice(0, 120),
        nameEn: null,
        description: text(details.rows[0]?.description)?.trim().slice(0, 600) || null,
        descriptionEn: null,
        price: product.price,
        comparePrice: null,
        imageUrl: product.imageUrl,
        calories: null,
        allergens: [],
        tags: [],
        optionGroups: [],
        isVisible: true,
        isAvailable: true,
      })
      await this.db.query(
        `UPDATE menu_items SET product_id = $3 WHERE organization_id = $1 AND id = $2`,
        [organizationId, item.id, product.id]
      )
      created += 1
    }
    return { created }
  }

  // A cashier product changed: the items made from it follow its price; a removed product only
  // lets go of its items (they stay on the menu). Called from the product catalog's hook.
  async productChanged(organizationId: string, productId: string): Promise<void> {
    const found = await this.db.query<Row>(
      `SELECT * FROM products WHERE organization_id = $1 AND id = $2`,
      [organizationId, productId]
    )
    const product = found.rows[0]
    if (!product || product.deleted_at) {
      await this.db.query(
        `UPDATE menu_items SET product_id = NULL, updated_at = now()
          WHERE organization_id = $1 AND product_id = $2`,
        [organizationId, productId]
      )
      return
    }
    await this.db.query(
      `UPDATE menu_items SET price = $3, compare_price = NULL, updated_at = now()
        WHERE organization_id = $1 AND product_id = $2 AND deleted_at IS NULL AND price <> $3`,
      [organizationId, productId, await this.productPrice(organizationId, product)]
    )
  }

  // ---------------------------------------------------------------- tables

  async listTables(organizationId: string): Promise<MenuTableView[]> {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_tables
        WHERE organization_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order, created_at`,
      [organizationId]
    )
    return found.rows.map(tableView)
  }

  private async insertTable(organizationId: string, name: string, area: string | null) {
    const last = await this.db.query<Row>(
      `SELECT max(sort_order) AS last FROM menu_tables
        WHERE organization_id = $1 AND deleted_at IS NULL`,
      [organizationId]
    )
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO menu_tables (id, organization_id, name, area, code, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, organizationId, name, area, tableCode(), Number(last.rows[0]?.last ?? 0) + 1]
    )
    return id
  }

  async createTable(organizationId: string, input: TableInput): Promise<MenuTableView> {
    const id = await this.insertTable(organizationId, input.name, input.area)
    return (await this.listTables(organizationId)).find((table) => table.id === id) as MenuTableView
  }

  // "Tables 1 to 20" in one go. A number already there is left as it is.
  async createTables(
    organizationId: string,
    input: { from: number; to: number; area: string | null }
  ): Promise<MenuTableView[]> {
    const from = Math.min(input.from, input.to)
    const to = Math.max(input.from, input.to)
    if (to - from > 199) throw refuse("MENU_TABLES_TOO_MANY", "Up to 200 tables at a time.")
    const existing = new Set((await this.listTables(organizationId)).map((table) => table.name))
    for (let number = from; number <= to; number += 1) {
      const name = `طاولة ${number}`
      if (!existing.has(name)) await this.insertTable(organizationId, name, input.area)
    }
    return this.listTables(organizationId)
  }

  async updateTable(organizationId: string, id: string, input: TableInput): Promise<MenuTableView> {
    const updated = await this.db.query<Row>(
      `UPDATE menu_tables SET name = $3, area = $4, is_active = $5
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING *`,
      [organizationId, id, input.name, input.area, input.isActive]
    )
    if (!updated.rows[0]) throw notFound("Table")
    return tableView(updated.rows[0])
  }

  async removeTable(organizationId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE menu_tables SET deleted_at = now() WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
  }

  // ---------------------------------------------------------------- the public page

  private async bySlug(
    slug: string
  ): Promise<{ organizationId: string; settings: MenuSettingsView }> {
    const found = await this.db.query<Row>(`SELECT * FROM menu_settings WHERE slug = $1`, [
      slug.trim().toLowerCase(),
    ])
    const row = found.rows[0]
    if (!row || row.published !== true) throw notFound("Menu")
    const organizationId = String(row.organization_id)
    const organization = await this.organization(organizationId)
    // A menu whose subscription ended is closed to customers too.
    if (!this.menuOn(organization.settings)) throw notFound("Menu")
    return {
      organizationId,
      settings: settingsView(row, organization.name, this.posOn(organization.settings)),
    }
  }

  private menuOn(settings: Row): boolean {
    if (settings.menuEnabled !== true) return false
    const trialEndsAt = settings.menuTrialEndsAt
    return !(
      typeof trialEndsAt === "string" &&
      trialEndsAt !== "" &&
      new Date(trialEndsAt).getTime() <= this.now().getTime()
    )
  }

  private async tableByCode(
    organizationId: string,
    code: string | null
  ): Promise<MenuTableView | null> {
    if (!code) return null
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_tables
        WHERE organization_id = $1 AND code = $2 AND deleted_at IS NULL AND is_active`,
      [organizationId, code.trim().toLowerCase()]
    )
    return found.rows[0] ? tableView(found.rows[0]) : null
  }

  // What the customer's phone shows: the look, the sections with something to show, and what
  // can be done from here (order, call the waiter).
  async publicPage(slug: string, code: string | null) {
    const { organizationId, settings } = await this.bySlug(slug)
    const [menu, table] = await Promise.all([
      this.getMenu(organizationId),
      this.tableByCode(organizationId, code),
    ])
    const ms = this.now().getTime()
    const open = openNow(settings.hours, ms)
    const takesOrders = settings.orderingMode === "madar"
    return {
      slug: settings.slug,
      name: settings.displayName || settings.organizationName,
      nameEn: settings.displayNameEn,
      tagline: settings.tagline,
      taglineEn: settings.taglineEn,
      logoUrl: settings.logoUrl,
      coverUrl: settings.coverUrl,
      accentColor: settings.accentColor,
      theme: settings.theme,
      layout: settings.layout,
      defaultLanguage: settings.defaultLanguage,
      englishEnabled: settings.englishEnabled,
      phone: settings.phone,
      whatsapp: settings.whatsapp,
      address: settings.address,
      mapUrl: settings.mapUrl,
      instagram: settings.instagram,
      wifiName: settings.wifiName,
      wifiPassword: settings.wifiPassword,
      notice: settings.notice,
      noticeEn: settings.noticeEn,
      hours: settings.hours,
      openNow: open,
      showCalories: settings.showCalories,
      ordering: {
        mode: settings.orderingMode,
        // A table's own QR code is what makes an order a table order.
        dineIn: takesOrders && settings.dineInEnabled && table !== null,
        pickup: takesOrders && settings.pickupEnabled,
        // Table orders are on, but this visit came without a table's code.
        scanToOrder: takesOrders && settings.dineInEnabled && table === null,
        accepting: settings.acceptingOrders && open !== false,
        paused: !settings.acceptingOrders,
        prepMinutes: settings.prepMinutes,
        // A table order may offer the customer's name and mobile.
        askCustomer: settings.askTableCustomer,
      },
      callWaiter: settings.callWaiterEnabled && table !== null,
      table: table ? { name: table.name, code: table.code } : null,
      sections: menu.sections
        .filter((section) => section.isVisible)
        .map((section) => ({
          id: section.id,
          name: section.name,
          nameEn: section.nameEn,
          availableFrom: section.availableFrom,
          availableTo: section.availableTo,
          availableNow: sectionOpen(section, ms),
          items: section.items
            .filter((item) => item.isVisible)
            .map((item) => ({
              id: item.id,
              sectionId: item.sectionId,
              name: item.name,
              nameEn: item.nameEn,
              description: item.description,
              descriptionEn: item.descriptionEn,
              price: item.price,
              comparePrice: item.comparePrice,
              imageUrl: item.imageUrl,
              calories: item.calories,
              allergens: item.allergens,
              tags: item.tags,
              optionGroups: item.optionGroups,
              isAvailable: item.isAvailable,
            })),
        }))
        .filter((section) => section.items.length > 0),
    }
  }

  // The few facts a shared link shows (the page's title and picture).
  async publicLook(slug: string) {
    const { settings } = await this.bySlug(slug)
    return {
      name: settings.displayName || settings.organizationName,
      tagline: settings.tagline,
      logoUrl: settings.logoUrl,
      coverUrl: settings.coverUrl,
    }
  }

  async recordView(slug: string): Promise<void> {
    const { organizationId } = await this.bySlug(slug)
    await this.db.query(
      `INSERT INTO menu_daily_views (organization_id, day, views) VALUES ($1, $2, 1)
       ON CONFLICT (organization_id, day) DO UPDATE SET views = menu_daily_views.views + 1`,
      [organizationId, dayOf(this.now().getTime())]
    )
  }

  async recordItemView(slug: string, itemId: string): Promise<void> {
    const { organizationId } = await this.bySlug(slug)
    await this.db.query(
      `UPDATE menu_items SET view_count = view_count + 1
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [organizationId, itemId]
    )
  }

  // ---------------------------------------------------------------- orders

  private async linesOf(orderIds: string[]): Promise<Map<string, OrderLineView[]>> {
    const lines = new Map<string, OrderLineView[]>()
    if (orderIds.length === 0) return lines
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_order_items
        WHERE order_id IN (${orderIds.map((_, index) => `$${index + 1}`).join(", ")})
        ORDER BY position`,
      orderIds
    )
    for (const row of found.rows) {
      const key = String(row.order_id)
      lines.set(key, [...(lines.get(key) ?? []), lineView(row)])
    }
    return lines
  }

  private async ordersFrom(rows: Row[]): Promise<MenuOrderView[]> {
    const lines = await this.linesOf(rows.map((row) => String(row.id)))
    return rows.map((row) => orderView(row, lines.get(String(row.id)) ?? []))
  }

  private async orderRow(organizationId: string, id: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_orders WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound("Order")
    return found.rows[0]
  }

  async getOrder(organizationId: string, id: string): Promise<MenuOrderView> {
    return (await this.ordersFrom([await this.orderRow(organizationId, id)]))[0]
  }

  // A customer's cart becomes an order. Everything is checked and priced here, from the menu as
  // it is now: what the phone says an item costs is never used.
  async publicOrder(slug: string, input: PublicOrderInput) {
    const { organizationId, settings } = await this.bySlug(slug)
    const ms = this.now().getTime()
    if (settings.orderingMode !== "madar") {
      throw refuse("MENU_ORDERING_OFF", "This menu doesn't take orders here.")
    }
    if (!settings.acceptingOrders) {
      throw refuse("MENU_ORDERS_PAUSED", "Orders are paused for now.", 409)
    }
    if (openNow(settings.hours, ms) === false) {
      throw refuse("MENU_CLOSED", "The business is closed now.", 409)
    }
    const table = await this.tableByCode(organizationId, input.tableCode)
    if (input.type === "dine_in") {
      if (!settings.dineInEnabled) throw refuse("MENU_ORDER_TYPE_OFF", "Table orders are off.")
      if (!table) throw refuse("MENU_TABLE_REQUIRED", "Scan the code on your table to order.")
    } else {
      if (!settings.pickupEnabled) throw refuse("MENU_ORDER_TYPE_OFF", "Pickup orders are off.")
      if (!input.customerName || !input.customerPhone) {
        throw refuse("MENU_CUSTOMER_REQUIRED", "Your name and mobile are needed for pickup.")
      }
    }

    const menu = await this.getMenu(organizationId)
    const items = new Map<string, { item: MenuItemView; section: MenuSectionView }>()
    for (const section of menu.sections) {
      for (const item of section.items) items.set(item.id, { item, section })
    }
    const lines = input.items.map((line, position) => {
      const found = items.get(line.itemId)
      if (!found || !found.item.isVisible || !found.section.isVisible) {
        throw refuse("MENU_ITEM_GONE", "An item in your order is no longer on the menu.", 409)
      }
      const { item, section } = found
      if (!item.isAvailable || !sectionOpen(section, ms)) {
        throw new IdentityError(
          "MENU_ITEM_UNAVAILABLE",
          409,
          "business",
          `${item.name} is not available now.`,
          { itemId: item.id, name: item.name, nameEn: item.nameEn }
        )
      }
      const chosen: OrderLineOption[] = []
      for (const group of item.optionGroups) {
        const picked = line.options.find((option) => option.groupId === group.id)?.choiceIds ?? []
        const unique = [...new Set(picked)]
        const choices = unique.map((id) => group.choices.find((choice) => choice.id === id))
        if (choices.some((choice) => !choice)) {
          throw refuse("MENU_OPTIONS_CHANGED", "This item's options changed. Add it again.", 409)
        }
        const count = choices.length
        const wrong =
          group.type === "single"
            ? count > 1 || (group.required && count !== 1)
            : (group.required && count === 0) || (group.max !== null && count > group.max)
        if (wrong) {
          throw refuse("MENU_OPTIONS_CHANGED", "This item's options changed. Add it again.", 409)
        }
        for (const choice of choices as OptionChoice[]) {
          chosen.push({
            group: group.name,
            groupEn: group.nameEn,
            choice: choice.name,
            choiceEn: choice.nameEn,
            price: cents(choice.price),
          })
        }
      }
      if (
        line.options.some(
          (option) => !item.optionGroups.some((group) => group.id === option.groupId)
        )
      ) {
        throw refuse("MENU_OPTIONS_CHANGED", "This item's options changed. Add it again.", 409)
      }
      const unitPrice = cents(item.price + chosen.reduce((sum, option) => sum + option.price, 0))
      return { item, position, quantity: line.quantity, note: line.note, chosen, unitPrice }
    })
    const total = cents(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0))
    const itemsCount = lines.reduce((sum, line) => sum + line.quantity, 0)
    const day = dayOf(ms)
    const id = randomUUID()
    const token = randomBytes(18).toString("hex")
    const status: OrderStatus = settings.autoAccept ? "preparing" : "new"

    const number = await this.db.withTransaction(async () => {
      const counter = await this.db.query<{ next_number: number }>(
        `INSERT INTO menu_order_counters (organization_id, day, next_number) VALUES ($1, $2, 1)
         ON CONFLICT (organization_id, day)
         DO UPDATE SET next_number = menu_order_counters.next_number + 1
         RETURNING next_number`,
        [organizationId, day]
      )
      const orderNumber = Number(counter.rows[0].next_number)
      await this.db.query(
        `INSERT INTO menu_orders
           (id, organization_id, day, order_number, token, order_type, table_id, table_name,
            customer_name, customer_phone, note, language, status, total, items_count,
            accepted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          id,
          organizationId,
          day,
          orderNumber,
          token,
          input.type,
          input.type === "dine_in" ? (table?.id ?? null) : null,
          input.type === "dine_in" ? (table?.name ?? null) : null,
          input.customerName,
          input.customerPhone,
          input.note,
          input.language,
          status,
          total,
          itemsCount,
          settings.autoAccept ? new Date(ms).toISOString() : null,
        ]
      )
      for (const line of lines) {
        await this.db.query(
          `INSERT INTO menu_order_items
             (id, order_id, item_id, product_id, name, name_en, unit_price, quantity, options,
              note, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11)`,
          [
            randomUUID(),
            id,
            line.item.id,
            line.item.productId,
            line.item.name,
            line.item.nameEn,
            line.unitPrice,
            line.quantity,
            JSON.stringify(line.chosen),
            line.note,
            line.position,
          ]
        )
      }
      return orderNumber
    })

    const customerId = await this.customerFor(
      organizationId,
      input.customerName,
      input.customerPhone
    )
    if (customerId) {
      await this.db.query(`UPDATE menu_orders SET customer_id = $2 WHERE id = $1`, [id, customerId])
    }

    await notify(this.db, {
      organizationId,
      type: "menu_order_new",
      audience: "menu:view",
      params: {
        number,
        place: input.type === "dine_in" ? (table?.name ?? "") : (input.customerName ?? ""),
        total,
      },
      link: "/menu/orders",
      dedupeKey: `menu_order_new:${id}`,
    })
    return this.publicOrderView(token)
  }

  // The customer who gave their mobile, in the business's own customers: the one already there
  // with this mobile (however it was written: 05..., +9665..., 9665...), or a new one marked as
  // coming from the menu. An existing customer is never added twice -- the order's invoice is
  // simply theirs. Never worth losing an order for.
  private async customerFor(
    organizationId: string,
    name: string | null,
    phone: string | null
  ): Promise<string | null> {
    // The last nine digits are the mobile itself, whatever came before them.
    const mobile = (value: unknown) =>
      String(value ?? "")
        .replace(/[^0-9]/g, "")
        .slice(-9)
    const wanted = mobile(phone)
    if (!phone || wanted.length < 7) return null
    try {
      const known = await this.db.query<Row>(
        `SELECT id, phone FROM customers
          WHERE organization_id = $1 AND deleted_at IS NULL AND phone IS NOT NULL
          ORDER BY created_at ASC`,
        [organizationId]
      )
      const same = known.rows.find((row) => mobile(row.phone) === wanted)
      if (same) return String(same.id)
      // The menu belongs to no branch, so its customer doesn't either: every branch's
      // customers list shows them.
      const id = randomUUID()
      await this.db.query(
        `INSERT INTO customers (id, organization_id, name, phone, source)
         VALUES ($1, $2, $3, $4, 'menu')`,
        [id, organizationId, name ?? "عميل المنيو", phone]
      )
      return id
    } catch (error) {
      console.error("menu.customer_link_failed", { organizationId, error })
      return null
    }
  }

  private async byToken(token: string): Promise<Row> {
    const found = await this.db.query<Row>(`SELECT * FROM menu_orders WHERE token = $1`, [token])
    if (!found.rows[0]) throw notFound("Order")
    return found.rows[0]
  }

  // The customer's own view of their order, by the secret in its link.
  async publicOrderView(token: string) {
    const row = await this.byToken(token)
    const [order] = await this.ordersFrom([row])
    const settings = await this.getSettings(String(row.organization_id))
    return {
      token,
      number: order.number,
      type: order.type,
      tableName: order.tableName,
      status: order.status,
      rejectReason: order.rejectReason,
      total: order.total,
      note: order.note,
      rating: order.rating,
      createdAt: order.createdAt,
      prepMinutes: settings.prepMinutes,
      items: order.items,
    }
  }

  async publicCancel(token: string) {
    const row = await this.byToken(token)
    if (row.status !== "new") {
      throw refuse("MENU_ORDER_STARTED", "The order is already being prepared.", 409)
    }
    await this.db.query(
      `UPDATE menu_orders SET status = 'cancelled', closed_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'new'`,
      [row.id]
    )
    return this.publicOrderView(token)
  }

  async publicRate(token: string, input: { rating: number; feedback: string | null }) {
    const row = await this.byToken(token)
    if (row.status !== "completed" && row.status !== "ready" && row.status !== "served") {
      throw refuse("MENU_ORDER_NOT_SERVED", "You can rate the order once it is served.", 409)
    }
    await this.db.query(
      `UPDATE menu_orders SET rating = $2, feedback = $3, rated_at = now(), updated_at = now()
          WHERE id = $1`,
      [row.id, input.rating, input.feedback]
    )
    return this.publicOrderView(token)
  }

  // A table asks for the waiter or the bill. Asking twice is one request.
  async publicCall(slug: string, input: { tableCode: string; kind: "waiter" | "bill" }) {
    const { organizationId, settings } = await this.bySlug(slug)
    if (!settings.callWaiterEnabled) throw refuse("MENU_CALLS_OFF", "This isn't available here.")
    const table = await this.tableByCode(organizationId, input.tableCode)
    if (!table) throw refuse("MENU_TABLE_REQUIRED", "Scan the code on your table first.")
    const open = await this.db.query(
      `SELECT 1 FROM menu_calls
        WHERE organization_id = $1 AND table_id = $2 AND kind = $3 AND status = 'open'`,
      [organizationId, table.id, input.kind]
    )
    if (open.rows.length === 0) {
      const id = randomUUID()
      await this.db.query(
        `INSERT INTO menu_calls (id, organization_id, table_id, table_name, kind)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, organizationId, table.id, table.name, input.kind]
      )
      await notify(this.db, {
        organizationId,
        type: input.kind === "bill" ? "menu_call_bill" : "menu_call_waiter",
        audience: "menu:view",
        params: { place: table.name },
        link: "/menu/orders",
        dedupeKey: `menu_call:${id}`,
      })
    }
    return { ok: true }
  }

  // ---------------------------------------------------------------- the staff's board

  // Everything the orders board shows, in one answer (it asks every few seconds).
  async live(organizationId: string) {
    const [orders, calls, settings] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM menu_orders
          WHERE organization_id = $1 AND status IN ('new', 'preparing', 'ready', 'served')
          ORDER BY created_at`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT * FROM menu_calls
          WHERE organization_id = $1 AND status = 'open' ORDER BY created_at`,
        [organizationId]
      ),
      this.getSettings(organizationId),
    ])
    return {
      acceptingOrders: settings.acceptingOrders,
      orderingMode: settings.orderingMode,
      invoicing: settings.invoicing,
      orders: await this.ordersFrom(orders.rows),
      calls: calls.rows.map(
        (row): MenuCallView => ({
          id: String(row.id),
          tableName: String(row.table_name),
          kind: row.kind === "bill" ? "bill" : "waiter",
          createdAt: iso(row.created_at) ?? new Date().toISOString(),
        })
      ),
    }
  }

  // A day's closed orders (completed, rejected, cancelled), newest first.
  // What is waiting for the staff right now, small enough to ask for from every page: the
  // orders not yet accepted and the tables calling.
  async alerts(organizationId: string) {
    const [orders, calls] = await Promise.all([
      this.db.query<Row>(
        `SELECT id, order_number, order_type, table_name, customer_name, total FROM menu_orders
          WHERE organization_id = $1 AND status = 'new' ORDER BY created_at`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT id, table_name, kind FROM menu_calls
          WHERE organization_id = $1 AND status = 'open' ORDER BY created_at`,
        [organizationId]
      ),
    ])
    return {
      orders: orders.rows.map((row) => ({
        id: String(row.id),
        number: Number(row.order_number),
        place: row.order_type === "pickup" ? text(row.customer_name) : text(row.table_name),
        total: cents(row.total),
      })),
      calls: calls.rows.map((row) => ({
        id: String(row.id),
        tableName: String(row.table_name),
        kind: row.kind === "bill" ? ("bill" as const) : ("waiter" as const),
      })),
    }
  }

  // Every rating, newest first, with its order: who, what they had, the stars and their words.
  async ratings(organizationId: string) {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_orders
        WHERE organization_id = $1 AND rating IS NOT NULL
        ORDER BY coalesce(rated_at, closed_at, created_at) DESC LIMIT 500`,
      [organizationId]
    )
    const items = await this.ordersFrom(found.rows)
    const stars = [1, 2, 3, 4, 5].map(
      (value) => items.filter((order) => order.rating === value).length
    )
    const sum = items.reduce((total, order) => total + (order.rating ?? 0), 0)
    return {
      count: items.length,
      average: items.length > 0 ? Math.round((sum / items.length) * 10) / 10 : null,
      // How many gave one star, two, ... five.
      stars,
      withWords: items.filter((order) => order.feedback).length,
      items,
    }
  }

  async listDone(organizationId: string, day?: string): Promise<MenuOrderView[]> {
    const found = await this.db.query<Row>(
      `SELECT * FROM menu_orders
        WHERE organization_id = $1 AND day = $2
          AND status IN ('completed', 'rejected', 'cancelled')
        ORDER BY created_at DESC LIMIT 300`,
      [organizationId, day ?? dayOf(this.now().getTime())]
    )
    return this.ordersFrom(found.rows)
  }

  async setStatus(
    organizationId: string,
    id: string,
    input: {
      status: "preparing" | "ready" | "served" | "completed" | "rejected"
      reason: string | null
    }
  ): Promise<MenuOrderView> {
    const row = await this.orderRow(organizationId, id)
    const from = String(row.status) as OrderStatus
    if (!ACTIVE.includes(from)) throw refuse("MENU_ORDER_CLOSED", "This order is closed.", 409)
    const rank: Record<string, number> = { new: 0, preparing: 1, ready: 2, served: 3, completed: 4 }
    if (input.status === "rejected") {
      if (row.invoice_id) throw refuse("MENU_ORDER_INVOICED", "This order is invoiced.", 409)
      await this.db.query(
        `UPDATE menu_orders SET status = 'rejected', reject_reason = $2, closed_at = now(),
                updated_at = now() WHERE id = $1`,
        [id, input.reason]
      )
      await this.tellCustomer(row, "rejected")
      return this.getOrder(organizationId, id)
    }
    if (rank[input.status] <= rank[from]) {
      throw refuse("MENU_ORDER_STATUS", "The order is already past this step.", 409)
    }
    const at = this.now().toISOString()
    await this.db.query(
      `UPDATE menu_orders SET status = $2,
              accepted_at = coalesce(accepted_at, $3),
              ready_at = $4, closed_at = $5, served_at = $6, updated_at = now()
        WHERE id = $1`,
      [
        id,
        input.status,
        at,
        input.status === "preparing" ? iso(row.ready_at) : (iso(row.ready_at) ?? at),
        input.status === "completed" ? at : null,
        input.status === "preparing" || input.status === "ready"
          ? iso(row.served_at)
          : (iso(row.served_at) ?? at),
      ]
    )
    await this.tellCustomer(row, input.status)
    return this.getOrder(organizationId, id)
  }

  // The order's phone hears about the steps a customer waits for, when it asked to: its
  // preparation, its being ready, and a refusal. Once the order is handed over nothing more is
  // sent, and the phone's address is dropped.
  private async tellCustomer(row: Row, status: OrderStatus): Promise<void> {
    const push = this.push
    if (!push) return
    const id = String(row.id)
    try {
      const number = Number(row.order_number)
      const english = row.language === "en"
      const pickup = row.order_type === "pickup"
      const body =
        status === "preparing"
          ? english
            ? `We started preparing your order #${number}.`
            : `بدأنا تحضير طلبك رقم ${number}.`
          : status === "ready"
            ? english
              ? pickup
                ? `Your order #${number} is ready for pickup.`
                : `Your order #${number} is ready.`
              : pickup
                ? `طلبك رقم ${number} جاهز للاستلام.`
                : `طلبك رقم ${number} جاهز.`
            : status === "rejected"
              ? english
                ? `Sorry, we couldn't make your order #${number}.`
                : `نعتذر، تعذر تنفيذ طلبك رقم ${number}.`
              : null
      if (body) {
        const settings = await this.getSettings(String(row.organization_id))
        const title =
          (english ? settings.displayNameEn : null) ??
          settings.displayName ??
          settings.organizationName
        const base = (
          process.env.NEXT_PUBLIC_APP_URL ??
          process.env.APP_URL ??
          "https://app.madar.my"
        ).replace(/[/]+$/, "")
        const url = settings.slug
          ? [base, "m", encodeURIComponent(settings.slug), ""].join("/")
          : base
        await push.tell(id, { title, body, url })
      }
      if (status !== "preparing" && status !== "ready") await push.forget(id)
    } catch (error) {
      console.error("menu.customer_notice_failed", { orderId: id, error })
    }
  }

  // What a phone needs to ask its push service for an address.
  async publicPushKey(): Promise<string | null> {
    return this.push ? this.push.publicKey() : null
  }

  // A customer asks to be told about their order while it is still on its way.
  async publicPushOn(
    token: string,
    target: { endpoint: string; keys: { p256dh: string; auth: string } }
  ): Promise<{ ok: boolean }> {
    const row = await this.byToken(token)
    if (!this.push || !ACTIVE.includes(String(row.status) as OrderStatus)) return { ok: false }
    return { ok: await this.push.subscribe(String(row.id), target) }
  }

  // The order's last step: it is paid. With the cashier, the payment makes the tax invoice
  // first -- an invoice that cannot be made leaves the order open, so nothing is closed unpaid.
  async completePayment(
    organizationId: string,
    id: string,
    input: { paymentMethodCode: string | null; workspaceId: string | null },
    actor: { userId: string | null; workspaceId: string | null }
  ): Promise<MenuOrderView> {
    const row = await this.orderRow(organizationId, id)
    if (!ACTIVE.includes(String(row.status) as OrderStatus)) {
      throw refuse("MENU_ORDER_CLOSED", "This order is closed.", 409)
    }
    const organization = await this.organization(organizationId)
    if (this.pos && this.posOn(organization.settings) && !row.invoice_id) {
      if (!input.paymentMethodCode) {
        throw refuse("MENU_PAYMENT_METHOD_REQUIRED", "Choose how the order was paid.")
      }
      await this.issueInvoice(
        organizationId,
        id,
        { paymentMethodCode: input.paymentMethodCode, workspaceId: input.workspaceId },
        actor
      )
    }
    return this.setStatus(organizationId, id, { status: "completed", reason: null })
  }

  async closeCall(organizationId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE menu_calls SET status = 'done', done_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
  }

  // The order's tax invoice, once, through the cashier. A line whose item sells a product
  // carries the product (its stock leaves the branch); if the cashier refuses a product line
  // (no stock left, a product with sizes), the order is invoiced as plain lines instead, so a
  // meal already served is never left without its invoice.
  async issueInvoice(
    organizationId: string,
    id: string,
    input: { paymentMethodCode: string; workspaceId: string | null },
    actor: { userId: string | null; workspaceId: string | null }
  ): Promise<MenuOrderView> {
    const pos = this.pos
    const organization = await this.organization(organizationId)
    if (!pos || !this.posOn(organization.settings)) {
      throw refuse("MENU_INVOICING_UNAVAILABLE", "Invoices need the cashier app.", 409)
    }
    const row = await this.orderRow(organizationId, id)
    if (row.invoice_id) return this.getOrder(organizationId, id)
    if (row.status === "rejected" || row.status === "cancelled") {
      throw refuse("MENU_ORDER_CLOSED", "This order was not served.", 409)
    }
    const order = await this.getOrder(organizationId, id)
    if (order.total <= 0) throw refuse("MENU_INVOICE_NOTHING", "Nothing to invoice.")
    const raw = await this.db.query<Row>(
      `SELECT id, product_id FROM menu_order_items WHERE order_id = $1 ORDER BY position`,
      [id]
    )
    const productIds = [
      ...new Set(raw.rows.map((line) => text(line.product_id)).filter(Boolean) as string[]),
    ]
    const products = new Map<string, Row>()
    if (productIds.length > 0) {
      const found = await this.db.query<Row>(
        `SELECT id, price_includes_tax, product_type FROM products
          WHERE organization_id = $1 AND deleted_at IS NULL
            AND id IN (${productIds.map((_, index) => `$${index + 2}`).join(", ")})`,
        [organizationId, ...productIds]
      )
      for (const product of found.rows) products.set(String(product.id), product)
    }
    const rate =
      organization.settings.taxAutoApplyToProducts === false
        ? 0
        : await pos.taxRates.getDefaultRatePercent(organizationId)
    const productOf = new Map(raw.rows.map((line) => [String(line.id), text(line.product_id)]))
    const build = (withProducts: boolean) =>
      order.items.map((line) => {
        const linked = productOf.get(line.id) ?? null
        const product = withProducts && linked ? products.get(linked) : undefined
        // A product with sizes needs its exact size on the invoice, which a menu line doesn't
        // carry: it goes as a plain line.
        const usable = product && product.product_type !== "variable" ? product : undefined
        const options = line.options.map((option) => option.choice).join("، ")
        return {
          productId: usable ? String(usable.id) : null,
          variantId: null,
          productName: (options ? `${line.name} (${options})` : line.name).slice(0, 200),
          // A product line is priced the way the product is; a plain line is before tax.
          unitPrice:
            usable && usable.price_includes_tax === true
              ? line.unitPrice
              : line.unitPrice / (1 + rate),
          quantity: line.quantity,
          discountAmount: 0,
        }
      })
    const workspaceId =
      input.workspaceId ?? actor.workspaceId ?? (await this.firstBranch(organizationId))
    // The invoice is the customer's own when the order has one who is still there.
    const customer = order.customerId
      ? await this.db.query<Row>(
          `SELECT id FROM customers WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [organizationId, order.customerId]
        )
      : null
    const customerId = customer?.rows[0] ? String(customer.rows[0].id) : null
    const create = (withProducts: boolean) =>
      pos.invoices.createForApp(
        {
          organizationId,
          workspaceId,
          cashierUserId: actor.userId,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          customerId,
          payments: [],
          discountAmount: 0,
          notes: [
            `طلب منيو رقم ${order.number}`,
            order.tableName ? order.tableName : order.type === "pickup" ? "استلام" : null,
          ]
            .filter(Boolean)
            .join(" - "),
          notesLines: null,
          items: build(withProducts),
          idempotencyKey: null,
        },
        { restMethodCode: input.paymentMethodCode }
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
      `UPDATE menu_orders SET invoice_id = $2, invoice_number = $3, updated_at = now()
        WHERE id = $1`,
      [id, invoice.id, invoice.invoiceNumber]
    )
    return this.getOrder(organizationId, id)
  }

  private async firstBranch(organizationId: string): Promise<string | null> {
    const first = await this.db.query<Row>(
      `SELECT id FROM workspaces WHERE organization_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [organizationId]
    )
    return first.rows[0] ? String(first.rows[0].id) : null
  }

  // ---------------------------------------------------------------- overview

  async overview(organizationId: string, days: number) {
    const ms = this.now().getTime()
    const today = dayOf(ms)
    const since = dayOf(ms - (days - 1) * 24 * 60 * 60_000)
    const [views, orders, menu, tables, settings] = await Promise.all([
      this.db.query<Row>(
        `SELECT day, views FROM menu_daily_views WHERE organization_id = $1 AND day >= $2`,
        [organizationId, since]
      ),
      this.db.query<Row>(`SELECT * FROM menu_orders WHERE organization_id = $1 AND day >= $2`, [
        organizationId,
        since,
      ]),
      this.getMenu(organizationId),
      this.listTables(organizationId),
      this.getSettings(organizationId),
    ])
    const dayKey = (value: unknown) =>
      String(value instanceof Date ? dayOf(value.getTime()) : value).slice(0, 10)
    const viewsByDay = new Map(views.rows.map((row) => [dayKey(row.day), Number(row.views)]))
    const served = orders.rows.filter(
      (row) => row.status !== "rejected" && row.status !== "cancelled"
    )
    const ordersByDay = new Map<string, number>()
    for (const row of served) {
      const key = dayKey(row.day)
      ordersByDay.set(key, (ordersByDay.get(key) ?? 0) + 1)
    }
    const series = Array.from({ length: days }, (_, index) => {
      const day = dayOf(ms - (days - 1 - index) * 24 * 60 * 60_000)
      return { day, views: viewsByDay.get(day) ?? 0, orders: ordersByDay.get(day) ?? 0 }
    })
    const lines = await this.linesOf(served.map((row) => String(row.id)))
    const sold = new Map<string, { name: string; quantity: number; revenue: number }>()
    for (const entries of lines.values()) {
      for (const line of entries) {
        const entry = sold.get(line.name) ?? { name: line.name, quantity: 0, revenue: 0 }
        entry.quantity += line.quantity
        entry.revenue = cents(entry.revenue + line.unitPrice * line.quantity)
        sold.set(line.name, entry)
      }
    }
    const rated = orders.rows.filter((row) => row.rating !== null && row.rating !== undefined)
    const allItems = menu.sections.flatMap((section) => section.items)
    return {
      days,
      today,
      views: series.reduce((sum, entry) => sum + entry.views, 0),
      viewsToday: viewsByDay.get(today) ?? 0,
      orders: served.length,
      ordersToday: ordersByDay.get(today) ?? 0,
      revenue: cents(served.reduce((sum, row) => sum + Number(row.total ?? 0), 0)),
      rating:
        rated.length > 0
          ? Math.round(
              (rated.reduce((sum, row) => sum + Number(row.rating), 0) / rated.length) * 10
            ) / 10
          : null,
      ratingsCount: rated.length,
      series,
      topSold: [...sold.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5),
      topViewed: allItems
        .filter((item) => item.viewCount > 0)
        .sort((a, b) => b.viewCount - a.viewCount)
        .slice(0, 5)
        .map((item) => ({ name: item.name, views: item.viewCount })),
      // What is set up so far, for the "get started" steps.
      setup: {
        sections: menu.sections.length,
        items: allItems.length,
        itemsWithPictures: allItems.filter((item) => item.imageUrl).length,
        tables: tables.length,
        hasLook: Boolean(settings.logoUrl || settings.coverUrl),
        slug: settings.slug,
        published: settings.published,
        orderingMode: settings.orderingMode,
      },
    }
  }
}
