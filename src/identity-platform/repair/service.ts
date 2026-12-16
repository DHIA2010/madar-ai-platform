import { randomBytes, randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { NativeCustomersService } from "../customers/native-customers-service"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { PosInvoicesService } from "../pos/invoices-service"
import type { TaxRatesService } from "../tax/tax-rates-service"
import { toWhatsAppNumber } from "../whatsapp/phone"

// The Device repair plugin (صيانة الأجهزة). A device comes in on a ticket and moves through
// received -> diagnosing -> awaiting_approval -> repairing -> ready -> delivered (or cancelled).
// Money stays right for ZATCA and the books, the same way as the laundry:
//   - a deposit at intake goes onto the customer's account (a receipt, not a sale);
//   - the tax invoice is issued once, when the customer collects: the repair price and the
//     spare parts (the business's products, which leave the branch's stock with it), the deposit
//     paying first;
//   - a device going back unrepaired is invoiced only for a check fee, when there is one.

type Row = Record<string, unknown>

export const REPAIR_STATUSES = [
  "received",
  "diagnosing",
  "awaiting_approval",
  "repairing",
  "ready",
  "delivered",
  "cancelled",
] as const
export type RepairStatus = (typeof REPAIR_STATUSES)[number]
const OPEN_STATUSES: RepairStatus[] = [
  "received",
  "diagnosing",
  "awaiting_approval",
  "repairing",
  "ready",
]
// The stages a ticket can be moved to by hand (approval, ready-unrepaired and collecting have
// their own actions).
export type RepairManualStatus = "received" | "diagnosing" | "repairing" | "ready"

// Each business keeps its own lists (repair settings), starting empty. An entry is the business's
// own name, or one of the built-in codes the first businesses started with (phone, screen,
// charger ...; migration 215), shown in the person's language.
export type DeviceType = string
export type FaultType = string

export const APPROVAL_CHANNELS = ["whatsapp", "phone", "in_person", "link"] as const

// The app's address for the customer's links (the repair price at /rp/<token>).
const appUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://app.madar.my").replace(
    /\/$/,
    ""
  )

// What the customer sees at their link: the price to approve, without anything internal (no
// passcode, notes, technician or cost).
export interface RepairPublicView {
  businessName: string
  logoUrl: string | null
  ticketNumber: string
  customerName: string | null
  device: string
  issue: string
  diagnosis: string | null
  parts: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number }>
  laborAmount: number
  total: number
  depositAmount: number
  due: number
  warrantyDays: number
  status: RepairStatus
  approvalStatus: "none" | "pending" | "approved" | "declined"
  approvalVia: ApprovalChannel | null
  // The price is waiting for the customer's answer.
  canRespond: boolean
}
export type ApprovalChannel = (typeof APPROVAL_CHANNELS)[number]

export type RepairMessageKind = "received" | "approval" | "ready" | "reminder"

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const notFound = () => new IdentityError("REPAIR_NOT_FOUND", 404, "business", "Not found.")

const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
const digits = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-9)
const json = <T>(value: unknown, fallback: T): T =>
  value === null || value === undefined
    ? fallback
    : typeof value === "string"
      ? (JSON.parse(value) as T)
      : (value as T)

export interface RepairSettings {
  pricesIncludeTax: boolean
  turnaroundDays: number
  warrantyDays: number
  unclaimedDays: number
  autoMessages: boolean
  receiptTerms: string | null
  deviceTypes: string[]
  faultTypes: string[]
  accessories: string[]
  brands: string[]
  messageChannel: RepairMessageChannel
  // The business's own parts and jobs with their price (VAT included), to pick on a ticket.
  savedParts: RepairSavedPart[]
}

export interface RepairSavedPart {
  name: string
  price: number
}

// Trimmed, priced, one per name (the last price given wins), in the order given.
const uniqueParts = (parts: RepairSavedPart[]): RepairSavedPart[] => {
  const byName = new Map<string, RepairSavedPart>()
  for (const part of parts) {
    const name = part.name.trim()
    if (!name) continue
    byName.delete(name.toLowerCase())
    byName.set(name.toLowerCase(), { name, price: money(part.price) })
  }
  return [...byName.values()]
}

// Trimmed, without blanks or repeats, in the order given.
const uniqueEntries = (entries: string[]) => [
  ...new Set(entries.map((entry) => entry.trim()).filter(Boolean)),
]

// A stored list; empty until the business adds to it.
const list = (value: unknown): string[] => {
  const parsed = json<unknown>(value, null)
  return Array.isArray(parsed) ? parsed.map(String) : []
}

export interface RepairPaymentSplit {
  paymentMethodCode: string
  amount: number
}

export interface CreateRepairTicketInput {
  workspaceId: string | null
  customerId?: string | null
  customerName?: string | null
  customerPhone?: string | null
  deviceType: DeviceType
  brand?: string | null
  model?: string | null
  serialNumber?: string | null
  color?: string | null
  passcode?: string | null
  accessories?: string[]
  deviceCondition?: string | null
  issue: string
  faultType?: FaultType | null
  estimate?: number | null
  promisedAt?: string | null
  technicianUserId?: string | null
  notes?: string | null
  deposit?: { amount: number; paymentMethodCode: string } | null
}

export type RepairTicketPatch = Partial<
  Omit<CreateRepairTicketInput, "workspaceId" | "customerId" | "deposit">
>

export interface RepairTicketSummary {
  id: string
  ticketNumber: string
  status: RepairStatus
  unrepaired: boolean
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  deviceType: DeviceType
  brand: string | null
  model: string | null
  issue: string
  faultType: FaultType | null
  technicianUserId: string | null
  technicianName: string | null
  estimate: number | null
  total: number
  depositAmount: number
  // What is still to be paid: nothing once invoiced.
  due: number
  paid: boolean
  approvalStatus: "none" | "pending" | "approved" | "declined"
  invoiceNumber: string | null
  promisedAt: string | null
  readyAt: string | null
  deliveredAt: string | null
  warrantyUntil: string | null
  late: boolean
  createdAt: string
}

export interface RepairPart {
  id: string
  productId: string | null
  name: string
  quantity: number
  unitPrice: number
  lineTotal: number
}

export interface RepairTicketDetail extends RepairTicketSummary {
  workspaceId: string | null
  serialNumber: string | null
  color: string | null
  passcode: string | null
  accessories: string[]
  deviceCondition: string | null
  diagnosis: string | null
  laborAmount: number
  partsTotal: number
  approvalVia: ApprovalChannel | null
  approvedAt: string | null
  invoiceId: string | null
  warrantyDays: number
  notes: string | null
  receivedNotifiedAt: string | null
  approvalNotifiedAt: string | null
  readyNotifiedAt: string | null
  remindedAt: string | null
  parts: RepairPart[]
  events: Array<{ kind: string; detail: Record<string, unknown>; createdAt: string }>
  // Each customer message, ready to open in the staff's own WhatsApp (null without a mobile).
  whatsapp: Record<RepairMessageKind, string | null>
  // The customer's link to see the repair price and approve or decline it.
  approvalUrl: string
}

// Sends the customer messages on its own when the business can (repair/messenger.ts).
export interface RepairMessengerPort {
  send(
    organizationId: string,
    kind: RepairMessageKind,
    ticket: RepairTicketDetail
  ): Promise<RepairMessageResult>
  // Whether the business has its own WhatsApp number connected (the messaging app).
  hasOwnNumber(organizationId: string): Promise<boolean>
  // Subscribed to the WhatsApp messaging app, and its own number connected.
  status(organizationId: string): Promise<{ subscribed: boolean; ownNumber: boolean }>
}

// What sending a message on its own came to. Only ever from the business's own number:
// "no_own_number" without one, "not_approved" while Meta still reviews the text on it.
export type RepairMessageResult =
  | "sent"
  | "no_phone"
  | "not_subscribed"
  | "no_own_number"
  | "not_approved"
  | "failed"

// How the staff send the customer messages: on their own from the business's number, or by
// opening WhatsApp and sending from whichever number they use there.
export const MESSAGE_CHANNELS = ["auto", "whatsapp"] as const
export type RepairMessageChannel = (typeof MESSAGE_CHANNELS)[number]

// The branch's staff, for the technician picker.
export type StaffLister = (
  organizationId: string,
  workspaceId: string | null
) => Promise<Array<{ userId: string; name: string }>>

const DEVICE_LABEL: Record<string, string> = {
  phone: "جوال",
  tablet: "جهاز لوحي",
  laptop: "لابتوب",
  computer: "كمبيوتر",
  watch: "ساعة ذكية",
  console: "جهاز ألعاب",
  other: "جهاز",
}

export function deviceTitle(ticket: {
  deviceType: DeviceType
  brand: string | null
  model: string | null
}): string {
  const name = [ticket.brand, ticket.model].filter(Boolean).join(" ")
  return name || DEVICE_LABEL[ticket.deviceType] || ticket.deviceType
}

export class RepairService {
  messenger: RepairMessengerPort | null = null

  constructor(
    private readonly db: PostgresDatabase,
    private readonly invoices: PosInvoicesService,
    private readonly customers: NativeCustomersService,
    private readonly taxRates: TaxRatesService,
    private readonly staff: StaffLister | null = null
  ) {}

  // ---- Settings ----

  async getSettings(organizationId: string): Promise<RepairSettings> {
    const row = (
      await this.db.query<Row>(`SELECT * FROM repair_settings WHERE organization_id = $1`, [
        organizationId,
      ])
    ).rows[0]
    // Unless chosen: sent on their own when the business has its own number, else by WhatsApp.
    const storedChannel = text(row?.message_channel)
    const messageChannel: RepairMessageChannel =
      storedChannel === "auto" || storedChannel === "whatsapp"
        ? storedChannel
        : (await this.messenger?.hasOwnNumber(organizationId).catch(() => false))
          ? "auto"
          : "whatsapp"
    return {
      pricesIncludeTax: row ? row.prices_include_tax !== false : true,
      turnaroundDays: row ? Number(row.turnaround_days) : 3,
      warrantyDays: row ? Number(row.warranty_days) : 30,
      unclaimedDays: row ? Number(row.unclaimed_days) : 14,
      autoMessages: row ? row.auto_messages !== false : true,
      receiptTerms: row ? text(row.receipt_terms) : null,
      deviceTypes: list(row?.device_types),
      faultTypes: list(row?.fault_types),
      accessories: list(row?.accessories),
      brands: list(row?.brands),
      messageChannel,
      savedParts: (() => {
        const parsed = json<unknown>(row?.saved_parts, null)
        return Array.isArray(parsed)
          ? parsed.map((part: Row) => ({ name: String(part.name), price: money(part.price) }))
          : []
      })(),
    }
  }

  async updateSettings(organizationId: string, patch: Partial<RepairSettings>) {
    const next = { ...(await this.getSettings(organizationId)), ...patch }
    // The sending method is kept only once chosen, so it can still follow a number connected later.
    const stored = await this.db.query<Row>(
      `SELECT message_channel FROM repair_settings WHERE organization_id = $1`,
      [organizationId]
    )
    const channel = patch.messageChannel ?? text(stored.rows[0]?.message_channel)
    await this.db.query(
      `INSERT INTO repair_settings
         (organization_id, prices_include_tax, turnaround_days, warranty_days, unclaimed_days,
          auto_messages, receipt_terms, device_types, fault_types, accessories, brands,
          message_channel, saved_parts, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12,
               $13::jsonb, now())
       ON CONFLICT (organization_id) DO UPDATE SET
         prices_include_tax = $2, turnaround_days = $3, warranty_days = $4, unclaimed_days = $5,
         auto_messages = $6, receipt_terms = $7, device_types = $8::jsonb, fault_types = $9::jsonb,
         accessories = $10::jsonb, brands = $11::jsonb, message_channel = $12,
         saved_parts = $13::jsonb, updated_at = now()`,
      [
        organizationId,
        next.pricesIncludeTax,
        next.turnaroundDays,
        next.warrantyDays,
        next.unclaimedDays,
        next.autoMessages,
        next.receiptTerms,
        JSON.stringify(uniqueEntries(next.deviceTypes)),
        JSON.stringify(uniqueEntries(next.faultTypes)),
        JSON.stringify(uniqueEntries(next.accessories)),
        JSON.stringify(uniqueEntries(next.brands)),
        channel,
        JSON.stringify(uniqueParts(next.savedParts)),
      ]
    )
    return this.getSettings(organizationId)
  }

  // What sending the customer messages on their own needs (for the settings page).
  async messagingStatus(organizationId: string) {
    return this.messenger
      ? this.messenger.status(organizationId).catch(() => ({ subscribed: false, ownNumber: false }))
      : { subscribed: false, ownNumber: false }
  }

  async listStaff(organizationId: string, workspaceId: string | null) {
    return this.staff ? this.staff(organizationId, workspaceId) : []
  }

  // The business's customers (the customers app) matching a name or a mobile, to pick at intake.
  // A mobile matches however it was saved: "0551234567" finds "+966551234567".
  async searchCustomers(
    organizationId: string,
    search: string
  ): Promise<Array<{ id: string; name: string; phone: string | null }>> {
    const term = search.trim()
    const numbers = term.replace(/\D/g, "").replace(/^0+/, "")
    const rows = await this.db.query<Row>(
      `SELECT id, name, phone FROM customers
        WHERE organization_id = $1 AND deleted_at IS NULL
          AND (name ILIKE $2 OR ($3 <> '' AND phone ILIKE $4))
        ORDER BY name
        LIMIT 30`,
      [organizationId, `%${term}%`, numbers.length >= 2 ? numbers : "", `%${numbers}%`]
    )
    return rows.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      phone: text(row.phone),
    }))
  }

  // ---- Customers and staff ----

  // The customer a ticket is for: the one chosen, else the one with this mobile, else a new one.
  private async resolveCustomer(
    organizationId: string,
    workspaceId: string | null,
    input: {
      customerId?: string | null
      customerName?: string | null
      customerPhone?: string | null
    },
    actorUserId: string | null
  ): Promise<{ id: string | null; name: string | null; phone: string | null }> {
    if (input.customerId) {
      const found = await this.customers.getById(organizationId, input.customerId)
      if (!found) throw refuse("REPAIR_CUSTOMER_NOT_FOUND", "Customer not found.", 404)
      return { id: found.id, name: found.name, phone: found.phone ?? null }
    }
    const phone = input.customerPhone?.trim() || null
    const name = input.customerName?.trim() || null
    if (phone && digits(phone).length >= 9) {
      const rows = await this.db.query<Row>(
        `SELECT id, name, phone FROM customers
          WHERE organization_id = $1 AND deleted_at IS NULL AND phone IS NOT NULL`,
        [organizationId]
      )
      const match = rows.rows.find((row) => digits(String(row.phone)) === digits(phone))
      if (match) {
        return { id: String(match.id), name: String(match.name), phone: String(match.phone) }
      }
    }
    if (!phone && !name) return { id: null, name: null, phone: null }
    const created = await this.customers.create({
      organizationId,
      workspaceId,
      createdBy: actorUserId,
      name: name ?? phone ?? "عميل",
      email: null,
      phone,
      notes: null,
      region: null,
      isBusinessCustomer: false,
      vatNumber: null,
      commercialRegistration: null,
      buildingNumber: null,
      secondaryNumber: null,
      street: null,
      city: null,
      district: null,
      postalCode: null,
      countryCode: null,
    })
    return { id: created.id, name: created.name, phone: created.phone ?? null }
  }

  // The technician's name as it is now (null when none is chosen or they are not on the branch).
  private async technician(
    organizationId: string,
    workspaceId: string | null,
    userId: string | null | undefined
  ): Promise<{ id: string | null; name: string | null }> {
    if (!userId) return { id: null, name: null }
    const match = (await this.listStaff(organizationId, workspaceId)).find(
      (person) => person.userId === userId
    )
    if (!match) throw refuse("REPAIR_TECHNICIAN_INVALID", "Pick a member of this branch.", 400)
    return { id: match.userId, name: match.name }
  }

  // ---- Tickets ----

  async createTicket(
    organizationId: string,
    input: CreateRepairTicketInput,
    actorUserId: string | null
  ): Promise<RepairTicketDetail & { messageSent?: string }> {
    if (input.deposit && input.deposit.amount > 0 && !input.customerPhone && !input.customerId) {
      throw refuse("REPAIR_CUSTOMER_REQUIRED", "A deposit needs the customer's mobile.", 400)
    }
    const settings = await this.getSettings(organizationId)
    const technician = await this.technician(
      organizationId,
      input.workspaceId,
      input.technicianUserId
    )
    const id = randomUUID()
    await this.db.withTransaction(async () => {
      const customer = await this.resolveCustomer(
        organizationId,
        input.workspaceId,
        input,
        actorUserId
      )
      const counter = await this.db.query<{ next_number: number }>(
        `INSERT INTO repair_ticket_counters (organization_id, next_number) VALUES ($1, 1)
         ON CONFLICT (organization_id)
         DO UPDATE SET next_number = repair_ticket_counters.next_number + 1
         RETURNING next_number`,
        [organizationId]
      )
      const ticketNumber = `REP-${String(counter.rows[0].next_number).padStart(5, "0")}`
      const promisedAt = input.promisedAt
        ? new Date(input.promisedAt).toISOString()
        : new Date(Date.now() + settings.turnaroundDays * 86_400_000).toISOString()
      await this.db.query(
        `INSERT INTO repair_tickets
           (id, organization_id, workspace_id, ticket_number, customer_id, customer_name,
            customer_phone, device_type, brand, model, serial_number, color, passcode,
            accessories, device_condition, issue, fault_type, status, technician_user_id,
            technician_name, estimate, notes, promised_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16,
                 $17, 'received', $18, $19, $20, $21, $22, $23)`,
        [
          id,
          organizationId,
          input.workspaceId,
          ticketNumber,
          customer.id,
          customer.name,
          customer.phone,
          input.deviceType,
          input.brand?.trim() || null,
          input.model?.trim() || null,
          input.serialNumber?.trim() || null,
          input.color?.trim() || null,
          input.passcode?.trim() || null,
          JSON.stringify((input.accessories ?? []).map((entry) => entry.trim()).filter(Boolean)),
          input.deviceCondition?.trim() || null,
          input.issue.trim(),
          input.faultType ?? null,
          technician.id,
          technician.name,
          input.estimate ?? null,
          input.notes?.trim() || null,
          promisedAt,
          actorUserId,
        ]
      )
      await this.event(id, "created", { estimate: input.estimate ?? null }, actorUserId)

      const deposit = input.deposit
      if (deposit && deposit.amount > 0) {
        const amount = money(deposit.amount)
        if (!deposit.paymentMethodCode || !customer.id) {
          throw refuse("REPAIR_DEPOSIT_INVALID", "Enter the deposit and how it was paid.", 400)
        }
        await this.customers.createAccountTransaction(
          organizationId,
          input.workspaceId,
          customer.id,
          "receipt",
          amount,
          false,
          0,
          deposit.paymentMethodCode,
          `عربون صيانة ${ticketNumber}`,
          [],
          actorUserId
        )
        await this.db.query(`UPDATE repair_tickets SET deposit_amount = $2 WHERE id = $1`, [
          id,
          amount,
        ])
        await this.event(id, "deposit", { amount, method: deposit.paymentMethodCode }, actorUserId)
      }
    })
    return this.autoMessage(organizationId, id, "received", actorUserId)
  }

  // Sends one of the customer messages on its own after an action, when the business wants it
  // and can; the action never fails because of it.
  private async autoMessage(
    organizationId: string,
    id: string,
    kind: RepairMessageKind,
    actorUserId: string | null
  ): Promise<RepairTicketDetail & { messageSent?: string }> {
    const ticket = await this.getTicket(organizationId, id)
    if (!this.messenger || !ticket.customerPhone) return ticket
    const settings = await this.getSettings(organizationId)
    if (settings.messageChannel !== "auto" || !settings.autoMessages) return ticket
    const result = await this.messenger
      .send(organizationId, kind, ticket)
      .catch(() => "failed" as const)
    if (result === "sent") {
      return {
        ...(await this.markNotified(organizationId, id, kind, actorUserId, "auto")),
        messageSent: result,
      }
    }
    return { ...ticket, messageSent: result }
  }

  private async event(
    ticketId: string,
    kind: string,
    detail: Record<string, unknown>,
    actorUserId: string | null
  ) {
    await this.db.query(
      `INSERT INTO repair_ticket_events (id, ticket_id, kind, detail, actor_user_id)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [randomUUID(), ticketId, kind, JSON.stringify(detail), actorUserId]
    )
  }

  private async ticketRow(organizationId: string, id: string): Promise<Row> {
    const row = (
      await this.db.query<Row>(
        `SELECT * FROM repair_tickets WHERE organization_id = $1 AND id = $2`,
        [organizationId, id]
      )
    ).rows[0]
    if (!row) throw notFound()
    return row
  }

  private openRow(row: Row) {
    if (row.status === "delivered" || row.status === "cancelled") {
      throw refuse("REPAIR_TICKET_CLOSED", "This ticket is already closed.")
    }
    if (row.invoice_id) throw refuse("REPAIR_TICKET_INVOICED", "This ticket is already invoiced.")
  }

  private summary(row: Row): RepairTicketSummary {
    const total = money(row.total)
    const paid = Boolean(row.invoice_id)
    const status = String(row.status) as RepairStatus
    const promisedAt = iso(row.promised_at)
    const readyAt = iso(row.ready_at)
    const late =
      !!promisedAt &&
      (readyAt
        ? new Date(readyAt).getTime() > new Date(promisedAt).getTime()
        : OPEN_STATUSES.includes(status) &&
          status !== "ready" &&
          Date.now() > new Date(promisedAt).getTime())
    return {
      id: String(row.id),
      ticketNumber: String(row.ticket_number),
      status,
      unrepaired: row.unrepaired === true,
      customerId: text(row.customer_id),
      customerName: text(row.customer_name),
      customerPhone: text(row.customer_phone),
      deviceType: String(row.device_type),
      brand: text(row.brand),
      model: text(row.model),
      issue: String(row.issue),
      faultType: text(row.fault_type),
      technicianUserId: text(row.technician_user_id),
      technicianName: text(row.technician_name),
      estimate: row.estimate === null || row.estimate === undefined ? null : money(row.estimate),
      total,
      depositAmount: money(row.deposit_amount),
      due: paid ? 0 : Math.max(0, money(total - money(row.deposit_amount))),
      paid,
      approvalStatus: String(row.approval_status) as RepairTicketSummary["approvalStatus"],
      invoiceNumber: text(row.invoice_number),
      promisedAt,
      readyAt,
      deliveredAt: iso(row.delivered_at),
      warrantyUntil: iso(row.warranty_until),
      late,
      createdAt: iso(row.created_at) as string,
    }
  }

  async listTickets(
    organizationId: string,
    filter: {
      status?: RepairStatus | "open" | "unclaimed" | "late" | null
      search?: string | null
      technicianUserId?: string | null
      workspaceId?: string | null
      from?: string | null
      to?: string | null
    }
  ): Promise<RepairTicketSummary[]> {
    const settings = await this.getSettings(organizationId)
    const conditions = ["organization_id = $1"]
    const params: unknown[] = [organizationId]
    const add = (sql: string, value: unknown) => {
      params.push(value)
      conditions.push(sql.replace("?", `$${params.length}`))
    }
    if (filter.status === "open" || filter.status === "late") {
      conditions.push(`status IN (${OPEN_STATUSES.map((status) => `'${status}'`).join(", ")})`)
    } else if (filter.status === "unclaimed") {
      conditions.push(`status = 'ready'`)
      add("ready_at <= ?", new Date(Date.now() - settings.unclaimedDays * 86_400_000).toISOString())
    } else if (filter.status) {
      add("status = ?", filter.status)
    }
    if (filter.technicianUserId) add("technician_user_id = ?", filter.technicianUserId)
    if (filter.workspaceId) add("workspace_id = ?", filter.workspaceId)
    if (filter.from) add("created_at >= ?", filter.from)
    if (filter.to) add("created_at <= ?", filter.to)
    const rows = await this.db.query<Row>(
      `SELECT * FROM repair_tickets WHERE ${conditions.join(" AND ")}
        ORDER BY created_at DESC LIMIT 1000`,
      params
    )
    const search = filter.search?.trim().toLowerCase()
    return rows.rows
      .filter(
        (row) =>
          !search ||
          [row.ticket_number, row.customer_name, row.brand, row.model, row.serial_number].some(
            (value) =>
              String(value ?? "")
                .toLowerCase()
                .includes(search)
          ) ||
          (digits(search).length >= 3 &&
            digits(String(row.customer_phone ?? "")).includes(digits(search)))
      )
      .map((row) => this.summary(row))
      .filter((ticket) => filter.status !== "late" || ticket.late)
  }

  async getTicket(organizationId: string, id: string): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    const [parts, events, business] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM repair_ticket_parts WHERE ticket_id = $1 ORDER BY position, name`,
        [id]
      ),
      this.db.query<Row>(
        `SELECT * FROM repair_ticket_events WHERE ticket_id = $1 ORDER BY created_at`,
        [id]
      ),
      this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [organizationId]),
    ])
    const summary = this.summary(row)
    const businessName = String(business.rows[0]?.name ?? "")
    const approvalUrl = `${appUrl()}/rp/${await this.publicToken(id, row)}`
    const messages = repairMessages(summary, businessName, approvalUrl)
    const to = summary.customerPhone ? toWhatsAppNumber(summary.customerPhone) : null
    const link = (body: string) =>
      to ? `https://wa.me/${to}?text=${encodeURIComponent(body)}` : null
    return {
      ...summary,
      workspaceId: text(row.workspace_id),
      serialNumber: text(row.serial_number),
      color: text(row.color),
      passcode: text(row.passcode),
      accessories: json<string[]>(row.accessories, []),
      deviceCondition: text(row.device_condition),
      diagnosis: text(row.diagnosis),
      laborAmount: money(row.labor_amount),
      partsTotal: money(row.parts_total),
      approvalVia: (text(row.approval_via) as ApprovalChannel | null) ?? null,
      approvedAt: iso(row.approved_at),
      invoiceId: text(row.invoice_id),
      warrantyDays: Number(row.warranty_days ?? 0),
      notes: text(row.notes),
      receivedNotifiedAt: iso(row.received_notified_at),
      approvalNotifiedAt: iso(row.approval_notified_at),
      readyNotifiedAt: iso(row.ready_notified_at),
      remindedAt: iso(row.reminded_at),
      parts: parts.rows.map((part) => ({
        id: String(part.id),
        productId: text(part.product_id),
        name: String(part.name),
        quantity: Number(part.quantity),
        unitPrice: money(part.unit_price),
        lineTotal: money(part.line_total),
      })),
      events: events.rows.map((event) => ({
        kind: String(event.kind),
        detail: json<Record<string, unknown>>(event.detail, {}),
        createdAt: iso(event.created_at) as string,
      })),
      whatsapp: {
        received: link(messages.received),
        approval: link(messages.approval),
        ready: link(messages.ready),
        reminder: link(messages.reminder),
      },
      approvalUrl,
    }
  }

  // The ticket's secret link code, made the first time it is needed.
  private async publicToken(id: string, row: Row): Promise<string> {
    if (row.public_token) return String(row.public_token)
    const token = randomBytes(18).toString("base64url")
    await this.db.query(
      `UPDATE repair_tickets SET public_token = $2 WHERE id = $1 AND public_token IS NULL`,
      [id, token]
    )
    const saved = await this.db.query<Row>(
      `SELECT public_token FROM repair_tickets WHERE id = $1`,
      [id]
    )
    return String(saved.rows[0]?.public_token ?? token)
  }

  private async rowByToken(token: string): Promise<Row> {
    const row = (
      await this.db.query<Row>(`SELECT * FROM repair_tickets WHERE public_token = $1`, [token])
    ).rows[0]
    if (!row || !token) throw notFound()
    return row
  }

  // The customer's link: the repair price, and whether it still waits for their answer.
  async getPublic(token: string): Promise<RepairPublicView> {
    const row = await this.rowByToken(token)
    const organizationId = String(row.organization_id)
    const ticket = await this.getTicket(organizationId, String(row.id))
    const business = await this.db.query<Row>(
      `SELECT name, logo_url FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const settings = await this.getSettings(organizationId)
    return {
      businessName: String(business.rows[0]?.name ?? ""),
      logoUrl: text(business.rows[0]?.logo_url),
      ticketNumber: ticket.ticketNumber,
      customerName: ticket.customerName,
      device: deviceTitle(ticket),
      issue: ticket.issue,
      diagnosis: ticket.diagnosis,
      parts: ticket.parts.map((part) => ({
        name: part.name,
        quantity: part.quantity,
        unitPrice: part.unitPrice,
        lineTotal: part.lineTotal,
      })),
      laborAmount: ticket.laborAmount,
      total: ticket.total,
      depositAmount: ticket.depositAmount,
      due: ticket.due,
      warrantyDays: settings.warrantyDays,
      status: ticket.status,
      approvalStatus: ticket.approvalStatus,
      approvalVia: ticket.approvalVia,
      canRespond: ticket.status === "awaiting_approval" && ticket.approvalStatus === "pending",
    }
  }

  // The customer's answer from their link. Approving starts the repair, as when the staff record
  // it. Declining only marks it: the staff then hand the device back unrepaired (with a check fee
  // if they charge one), which is their decision.
  async respondPublic(
    token: string,
    action: "approve" | "decline",
    reason: string | null
  ): Promise<RepairPublicView> {
    const view = await this.getPublic(token)
    if (!view.canRespond) {
      throw refuse("REPAIR_CANNOT_RESPOND", "This price can no longer be answered.")
    }
    const row = await this.rowByToken(token)
    const organizationId = String(row.organization_id)
    const id = String(row.id)
    if (action === "approve") {
      await this.approve(organizationId, id, "link", null)
    } else {
      await this.db.query(
        `UPDATE repair_tickets SET approval_status = 'declined', approval_via = 'link',
                updated_at = now()
          WHERE id = $1 AND approval_status = 'pending'`,
        [id]
      )
      await this.event(id, "declined", { via: "link", reason: reason?.trim() || null }, null)
    }
    return this.getPublic(token)
  }

  async updateTicket(
    organizationId: string,
    id: string,
    patch: RepairTicketPatch,
    actorUserId: string | null
  ): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    if (row.status === "delivered" || row.status === "cancelled") {
      throw refuse("REPAIR_TICKET_CLOSED", "This ticket is already closed.")
    }
    const technician =
      patch.technicianUserId !== undefined
        ? await this.technician(organizationId, text(row.workspace_id), patch.technicianUserId)
        : { id: text(row.technician_user_id), name: text(row.technician_name) }
    const pick = <K extends keyof RepairTicketPatch>(key: K, column: string) => {
      const value = patch[key]
      if (value === undefined) return row[column]
      return typeof value === "string" ? value.trim() || null : value
    }
    await this.db.query(
      `UPDATE repair_tickets SET
         device_type = $3, brand = $4, model = $5, serial_number = $6, color = $7, passcode = $8,
         accessories = $9::jsonb, device_condition = $10, issue = $11, fault_type = $12,
         estimate = $13, promised_at = $14, technician_user_id = $15, technician_name = $16,
         notes = $17, customer_name = $18, customer_phone = $19, updated_at = now()
       WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        pick("deviceType", "device_type"),
        pick("brand", "brand"),
        pick("model", "model"),
        pick("serialNumber", "serial_number"),
        pick("color", "color"),
        pick("passcode", "passcode"),
        JSON.stringify(
          patch.accessories !== undefined
            ? patch.accessories.map((entry) => entry.trim()).filter(Boolean)
            : json<string[]>(row.accessories, [])
        ),
        pick("deviceCondition", "device_condition"),
        patch.issue !== undefined ? patch.issue.trim() || row.issue : row.issue,
        pick("faultType", "fault_type"),
        pick("estimate", "estimate"),
        pick("promisedAt", "promised_at"),
        technician.id,
        technician.name,
        pick("notes", "notes"),
        pick("customerName", "customer_name"),
        pick("customerPhone", "customer_phone"),
      ]
    )
    await this.event(id, "updated", { fields: Object.keys(patch) }, actorUserId)
    return this.getTicket(organizationId, id)
  }

  // Moves a ticket on by hand. "ready" stamps when it was ready and, when the business wants
  // it, tells the customer on its own.
  async setStatus(
    organizationId: string,
    id: string,
    status: RepairManualStatus,
    actorUserId: string | null
  ): Promise<RepairTicketDetail & { messageSent?: string }> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    await this.db.query(
      `UPDATE repair_tickets SET status = $3, updated_at = now(),
              ready_at = CASE WHEN $4 THEN COALESCE(ready_at, now()) ELSE NULL END
        WHERE organization_id = $1 AND id = $2`,
      // A separate flag: Postgres refuses one parameter used as both varchar and text.
      [organizationId, id, status, status === "ready"]
    )
    await this.event(id, "status", { from: row.status, to: status }, actorUserId)
    if (status === "ready" && row.status !== "ready") {
      return this.autoMessage(organizationId, id, "ready", actorUserId)
    }
    return this.getTicket(organizationId, id)
  }

  // Recomputes the ticket's total from its repair price and parts.
  private async refreshTotals(id: string) {
    const parts = await this.db.query<{ total: string | number }>(
      `SELECT COALESCE(SUM(line_total), 0) AS total FROM repair_ticket_parts WHERE ticket_id = $1`,
      [id]
    )
    const partsTotal = money(parts.rows[0]?.total)
    await this.db.query(
      `UPDATE repair_tickets SET parts_total = $2, total = labor_amount + $2, updated_at = now()
        WHERE id = $1`,
      [id, partsTotal]
    )
  }

  // What the technician found and the repair price. With requestApproval the ticket waits for
  // the customer's OK (and the price message goes out on its own when it can).
  async setQuote(
    organizationId: string,
    id: string,
    input: {
      diagnosis?: string | null
      faultType?: FaultType | null
      laborAmount: number
      requestApproval: boolean
    },
    actorUserId: string | null
  ): Promise<RepairTicketDetail & { messageSent?: string }> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    await this.db.query(
      `UPDATE repair_tickets SET diagnosis = $3, fault_type = COALESCE($4, fault_type),
              labor_amount = $5, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.diagnosis?.trim() || row.diagnosis || null,
        input.faultType ?? null,
        money(input.laborAmount),
      ]
    )
    await this.refreshTotals(id)
    await this.event(
      id,
      "quote",
      { laborAmount: money(input.laborAmount), requestApproval: input.requestApproval },
      actorUserId
    )
    if (input.requestApproval) {
      await this.db.query(
        `UPDATE repair_tickets SET status = 'awaiting_approval', approval_status = 'pending',
                approval_via = NULL, approved_at = NULL, ready_at = NULL
          WHERE id = $1`,
        [id]
      )
      return this.autoMessage(organizationId, id, "approval", actorUserId)
    }
    return this.getTicket(organizationId, id)
  }

  // The customer said yes: the repair goes ahead.
  async approve(
    organizationId: string,
    id: string,
    via: ApprovalChannel,
    actorUserId: string | null
  ): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    await this.db.query(
      `UPDATE repair_tickets SET approval_status = 'approved', approval_via = $2,
              approved_at = now(), unrepaired = false,
              status = CASE WHEN status IN ('received', 'diagnosing', 'awaiting_approval')
                            THEN 'repairing' ELSE status END,
              updated_at = now()
        WHERE id = $1`,
      [id, via]
    )
    await this.event(id, "approved", { via, total: money(row.total) }, actorUserId)
    return this.getTicket(organizationId, id)
  }

  // The device goes back without the repair -- the customer declined the price, or it could not
  // be fixed. Parts come off; a check fee (0 for none) is what the customer pays at pickup.
  async returnUnrepaired(
    organizationId: string,
    id: string,
    input: { reason: "declined" | "unfixable"; checkFee: number; via?: ApprovalChannel | null },
    actorUserId: string | null
  ): Promise<RepairTicketDetail & { messageSent?: string }> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    await this.db.withTransaction(async () => {
      await this.db.query(`DELETE FROM repair_ticket_parts WHERE ticket_id = $1`, [id])
      await this.db.query(
        `UPDATE repair_tickets SET unrepaired = true, labor_amount = $2, status = 'ready',
                ready_at = COALESCE(ready_at, now()),
                approval_status = CASE WHEN $3 THEN 'declined' ELSE approval_status END,
                approval_via = CASE WHEN $3 THEN $4 ELSE approval_via END,
                updated_at = now()
          WHERE id = $1`,
        [id, money(input.checkFee), input.reason === "declined", input.via ?? null]
      )
      await this.refreshTotals(id)
      await this.event(
        id,
        "unrepaired",
        { reason: input.reason, checkFee: money(input.checkFee) },
        actorUserId
      )
    })
    return this.autoMessage(organizationId, id, "ready", actorUserId)
  }

  // A spare part: one of the business's products (its price and name as they are now, unless a
  // price is given) or a part typed by hand.
  async addPart(
    organizationId: string,
    id: string,
    input: {
      productId?: string | null
      name?: string | null
      quantity: number
      unitPrice?: number | null
    },
    actorUserId: string | null
  ): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    if (!(input.quantity > 0)) throw refuse("REPAIR_QUANTITY_INVALID", "Enter a quantity.", 400)
    let name = input.name?.trim() || null
    let unitPrice = input.unitPrice ?? null
    let productId: string | null = null
    if (input.productId) {
      const product = (
        await this.db.query<Row>(
          `SELECT id, name, sell_price, price_includes_tax, product_type FROM products
            WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [organizationId, input.productId]
        )
      ).rows[0]
      if (!product) throw refuse("REPAIR_PART_NOT_FOUND", "Product not found.", 404)
      if (product.product_type === "variable") {
        throw refuse("REPAIR_PART_VARIABLE", "Pick a product without sizes or colours.", 400)
      }
      productId = String(product.id)
      name = name ?? String(product.name)
      if (unitPrice === null) {
        const price = money(product.sell_price)
        // The price shown to the customer always includes VAT.
        unitPrice =
          product.price_includes_tax === true
            ? price
            : money(price * (1 + (await this.taxRate(organizationId))))
      }
    }
    if (!name) throw refuse("REPAIR_PART_NAME_REQUIRED", "Name the part.", 400)
    if (unitPrice === null || unitPrice < 0) {
      throw refuse("REPAIR_PART_PRICE_REQUIRED", "Enter the part's price.", 400)
    }
    const position = await this.db.query<{ count: string | number }>(
      `SELECT COUNT(*) AS count FROM repair_ticket_parts WHERE ticket_id = $1`,
      [id]
    )
    await this.db.query(
      `INSERT INTO repair_ticket_parts
         (id, ticket_id, product_id, name, quantity, unit_price, line_total, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        id,
        productId,
        name.slice(0, 200),
        input.quantity,
        money(unitPrice),
        money(unitPrice * input.quantity),
        Number(position.rows[0]?.count ?? 0),
      ]
    )
    await this.refreshTotals(id)
    await this.event(id, "part_added", { name, quantity: input.quantity }, actorUserId)
    return this.getTicket(organizationId, id)
  }

  async removePart(
    organizationId: string,
    id: string,
    partId: string,
    actorUserId: string | null
  ): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    const removed = await this.db.query<Row>(
      `DELETE FROM repair_ticket_parts WHERE ticket_id = $1 AND id = $2 RETURNING name`,
      [id, partId]
    )
    await this.refreshTotals(id)
    if (removed.rows[0]) {
      await this.event(id, "part_removed", { name: String(removed.rows[0].name) }, actorUserId)
    }
    return this.getTicket(organizationId, id)
  }

  private async taxRate(organizationId: string): Promise<number> {
    const organization = await this.db.query<Row>(
      `SELECT settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const orgSettings = json<Row>(organization.rows[0]?.settings, {})
    return orgSettings.taxAutoApplyToProducts === false
      ? 0
      : this.taxRates.getDefaultRatePercent(organizationId)
  }

  // The ticket's tax invoice, once: the repair price as a line (before tax when the business
  // enters it with tax), each part -- a product line, so its stock leaves the branch -- and the
  // deposit on the customer's account paying first.
  private async issueInvoice(
    organizationId: string,
    id: string,
    methodCode: string | null,
    actorUserId: string | null,
    splits?: RepairPaymentSplit[]
  ) {
    const row = await this.ticketRow(organizationId, id)
    if (row.invoice_id) return
    const total = money(row.total)
    if (total <= 0) return
    const split = (splits ?? []).filter((entry) => entry.amount > 0)
    const paymentMethodCode =
      split.length > 0 ? split[split.length - 1].paymentMethodCode : methodCode
    const settings = await this.getSettings(organizationId)
    const rate = await this.taxRate(organizationId)
    const parts = await this.db.query<Row>(
      `SELECT * FROM repair_ticket_parts WHERE ticket_id = $1 ORDER BY position`,
      [id]
    )
    const productIds = parts.rows.map((part) => text(part.product_id)).filter(Boolean) as string[]
    const includesTax = new Map<string, boolean>()
    if (productIds.length > 0) {
      const products = await this.db.query<Row>(
        `SELECT id, price_includes_tax FROM products
          WHERE organization_id = $1 AND id IN (${productIds.map((_, index) => `$${index + 2}`).join(", ")})`,
        [organizationId, ...productIds]
      )
      for (const product of products.rows) {
        includesTax.set(String(product.id), product.price_includes_tax === true)
      }
    }
    const net = (price: number, inclusive: boolean) => (inclusive ? price / (1 + rate) : price)
    const title = deviceTitle(this.summary(row))
    const labor = money(row.labor_amount)
    const items = [
      ...(labor > 0
        ? [
            {
              productId: null,
              variantId: null,
              productName: (row.unrepaired === true ? `رسوم فحص ${title}` : `صيانة ${title}`).slice(
                0,
                200
              ),
              unitPrice: net(labor, settings.pricesIncludeTax),
              quantity: 1,
              discountAmount: 0,
            },
          ]
        : []),
      ...parts.rows.map((part) => {
        const productId = text(part.product_id)
        // A product line is priced the way the product is (the invoice converts it the same
        // way); a part typed by hand follows the repair price's setting.
        const inclusive = productId
          ? (includesTax.get(productId) ?? false)
          : settings.pricesIncludeTax
        const shown = money(part.unit_price)
        return {
          productId,
          variantId: null,
          productName: String(part.name).slice(0, 200),
          unitPrice: productId ? (inclusive ? shown : shown / (1 + rate)) : net(shown, inclusive),
          quantity: Number(part.quantity),
          discountAmount: 0,
        }
      }),
    ]
    const deposit = Math.min(money(row.deposit_amount), total)
    const workspaceId = row.workspace_id
      ? String(row.workspace_id)
      : await this.firstBranch(organizationId)
    const warrantyDays = row.unrepaired === true ? 0 : settings.warrantyDays
    const invoice = await this.invoices.createForApp(
      {
        organizationId,
        workspaceId,
        cashierUserId: actorUserId,
        customerName: text(row.customer_name),
        customerPhone: text(row.customer_phone),
        customerId: text(row.customer_id),
        payments: [
          ...(deposit > 0 && row.customer_id
            ? [{ paymentMethodCode: "customer_wallet", amount: deposit }]
            : []),
          ...split.slice(0, -1).map((entry) => ({
            paymentMethodCode: entry.paymentMethodCode,
            amount: money(entry.amount),
          })),
        ],
        discountAmount: 0,
        notes: [
          `صيانة ${row.ticket_number}`,
          warrantyDays > 0 ? `ضمان ${warrantyDays} يوماً على الإصلاح` : null,
        ]
          .filter(Boolean)
          .join(" - "),
        notesLines: null,
        items,
        idempotencyKey: null,
      },
      { restMethodCode: paymentMethodCode, allowMethods: ["customer_wallet"] }
    )
    await this.db.query(
      `UPDATE repair_tickets SET invoice_id = $2, invoice_number = $3, updated_at = now()
        WHERE id = $1`,
      [id, invoice.id, invoice.invoiceNumber]
    )
    await this.event(
      id,
      "invoiced",
      {
        invoiceNumber: invoice.invoiceNumber,
        total: invoice.totalAmount,
        method: split.length > 1 ? "split" : paymentMethodCode,
      },
      actorUserId
    )
  }

  private async firstBranch(organizationId: string): Promise<string | null> {
    const first = await this.db.query<Row>(
      `SELECT id FROM workspaces WHERE organization_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [organizationId]
    )
    return first.rows[0] ? String(first.rows[0].id) : null
  }

  // The customer takes the device: whatever is owed is invoiced and paid now, and the warranty
  // starts (for a device that was repaired).
  async collect(
    organizationId: string,
    id: string,
    paymentMethodCode: string | null,
    actorUserId: string | null,
    splits?: RepairPaymentSplit[]
  ): Promise<RepairTicketDetail> {
    const row = await this.ticketRow(organizationId, id)
    if (row.status === "delivered") return this.getTicket(organizationId, id)
    if (row.status === "cancelled")
      throw refuse("REPAIR_TICKET_CLOSED", "This ticket was cancelled.")
    if (
      money(row.total) > money(row.deposit_amount) &&
      !row.invoice_id &&
      !paymentMethodCode &&
      !(splits ?? []).length
    ) {
      throw refuse("REPAIR_PAYMENT_REQUIRED", "Choose how the rest is paid.", 400)
    }
    const settings = await this.getSettings(organizationId)
    const warrantyDays = row.unrepaired === true ? 0 : settings.warrantyDays
    return this.db.withTransaction(async () => {
      if (!row.invoice_id && money(row.total) > 0) {
        await this.issueInvoice(organizationId, id, paymentMethodCode, actorUserId, splits)
      }
      await this.db.query(
        `UPDATE repair_tickets SET status = 'delivered', delivered_at = now(),
                ready_at = COALESCE(ready_at, now()), warranty_days = $2,
                warranty_until = $3, updated_at = now()
          WHERE id = $1`,
        // The end date worked out here: Postgres refuses one parameter used as both a number
        // and text (it did on the live database; the in-memory one used by the tests allows it).
        [
          id,
          warrantyDays,
          warrantyDays > 0 ? new Date(Date.now() + warrantyDays * 86_400_000).toISOString() : null,
        ]
      )
      await this.event(id, "delivered", { method: paymentMethodCode, warrantyDays }, actorUserId)
      return this.getTicket(organizationId, id)
    })
  }

  // Cancels a ticket not yet invoiced; a deposit stays on the customer's account (to refund or
  // use later).
  async cancel(organizationId: string, id: string, actorUserId: string | null) {
    const row = await this.ticketRow(organizationId, id)
    this.openRow(row)
    await this.db.query(
      `UPDATE repair_tickets SET status = 'cancelled', updated_at = now() WHERE id = $1`,
      [id]
    )
    await this.event(id, "cancelled", { deposit: money(row.deposit_amount) }, actorUserId)
    return this.getTicket(organizationId, id)
  }

  // Records that the customer was told, sent on its own or opened by the staff in their WhatsApp.
  async markNotified(
    organizationId: string,
    id: string,
    kind: RepairMessageKind,
    actorUserId: string | null,
    via: "auto" | "manual" = "manual"
  ) {
    await this.ticketRow(organizationId, id)
    const column = {
      received: "received_notified_at",
      approval: "approval_notified_at",
      ready: "ready_notified_at",
      reminder: "reminded_at",
    }[kind]
    await this.db.query(`UPDATE repair_tickets SET ${column} = now() WHERE id = $1`, [id])
    await this.event(id, `message_${kind}`, { via }, actorUserId)
    return this.getTicket(organizationId, id)
  }

  // Sends one message on its own now (the staff pressed "send"), when the business can.
  async sendMessage(
    organizationId: string,
    id: string,
    kind: RepairMessageKind,
    actorUserId: string | null
  ) {
    const ticket = await this.getTicket(organizationId, id)
    if (!this.messenger) return { result: "unavailable" as const, ticket }
    const result = await this.messenger
      .send(organizationId, kind, ticket)
      .catch(() => "failed" as const)
    if (result === "sent") {
      return {
        result,
        ticket: await this.markNotified(organizationId, id, kind, actorUserId, "auto"),
      }
    }
    return { result, ticket }
  }

  // ---- Reports ----

  async report(
    organizationId: string,
    range: { from: string; to: string; workspaceId?: string | null }
  ) {
    const params: unknown[] = [organizationId, range.from, range.to]
    let branch = ""
    if (range.workspaceId) {
      params.push(range.workspaceId)
      branch = ` AND workspace_id = $4`
    }
    const tickets = (
      await this.db.query<Row>(
        `SELECT * FROM repair_tickets
          WHERE organization_id = $1 AND created_at >= $2 AND created_at <= $3${branch}`,
        params
      )
    ).rows.filter((row) => row.status !== "cancelled")
    const settings = await this.getSettings(organizationId)
    const count = (rows: Row[], key: (row: Row) => string | null) => {
      const map = new Map<string, number>()
      for (const row of rows) {
        const value = key(row)
        if (value) map.set(value, (map.get(value) ?? 0) + 1)
      }
      return [...map.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, tickets]) => ({ name, tickets }))
    }
    const finished = tickets.filter((row) => row.ready_at && row.promised_at)
    const onTime = finished.filter(
      (row) =>
        new Date(String(row.ready_at)).getTime() <= new Date(String(row.promised_at)).getTime()
    ).length
    const turnaround = finished.map(
      (row) =>
        (new Date(String(row.ready_at)).getTime() - new Date(String(row.created_at)).getTime()) /
        3_600_000
    )
    const unclaimedBefore = Date.now() - settings.unclaimedDays * 86_400_000
    const invoiced = tickets.filter((row) => row.invoice_id)
    const byDay = new Map<string, number>()
    for (const row of tickets) {
      const day = new Date(String(row.created_at)).toISOString().slice(0, 10)
      byDay.set(day, (byDay.get(day) ?? 0) + 1)
    }
    return {
      tickets: tickets.length,
      open: tickets.filter((row) => OPEN_STATUSES.includes(String(row.status) as RepairStatus))
        .length,
      delivered: tickets.filter((row) => row.status === "delivered").length,
      unrepaired: tickets.filter((row) => row.unrepaired === true).length,
      revenue: money(invoiced.reduce((sum, row) => sum + money(row.total), 0)),
      laborRevenue: money(invoiced.reduce((sum, row) => sum + money(row.labor_amount), 0)),
      partsRevenue: money(invoiced.reduce((sum, row) => sum + money(row.parts_total), 0)),
      outstanding: money(
        tickets
          .filter(
            (row) => !row.invoice_id && OPEN_STATUSES.includes(String(row.status) as RepairStatus)
          )
          .reduce((sum, row) => sum + Math.max(0, money(row.total) - money(row.deposit_amount)), 0)
      ),
      awaitingApproval: tickets.filter((row) => row.status === "awaiting_approval").length,
      approved: tickets.filter((row) => row.approval_status === "approved").length,
      declined: tickets.filter((row) => row.approval_status === "declined").length,
      onTime,
      late: finished.length - onTime,
      averageTurnaroundHours: turnaround.length
        ? Math.round((turnaround.reduce((sum, value) => sum + value, 0) / turnaround.length) * 10) /
          10
        : null,
      readyNotCollected: tickets.filter((row) => row.status === "ready").length,
      unclaimed: tickets.filter(
        (row) =>
          row.status === "ready" &&
          row.ready_at &&
          new Date(String(row.ready_at)).getTime() <= unclaimedBefore
      ).length,
      byFault: count(tickets, (row) => text(row.fault_type)),
      byDevice: count(tickets, (row) => text(row.device_type)),
      byBrand: count(tickets, (row) => text(row.brand)).slice(0, 10),
      byTechnician: count(tickets, (row) => text(row.technician_name)),
      byDay: [...byDay.entries()].sort().map(([day, tickets]) => ({ day, tickets })),
    }
  }
}

// The customer messages, as the staff send them from their own WhatsApp.
export function repairMessages(
  ticket: RepairTicketSummary,
  businessName: string,
  approvalUrl?: string
) {
  const name = ticket.customerName ?? ""
  const device = deviceTitle(ticket)
  const money2 = (value: number) => `${value.toFixed(2)} ر.س`
  const dueLine = ticket.due > 0 ? `\nالمبلغ المتبقي: ${money2(ticket.due)}` : ""
  const days = ticket.readyAt
    ? Math.max(1, Math.floor((Date.now() - new Date(ticket.readyAt).getTime()) / 86_400_000))
    : 1
  return {
    received: `مرحباً ${name}،\nاستلمنا جهازك (${device}) لدى ${businessName}، رقم الطلب ${ticket.ticketNumber}.\nسنبلغك بعد الفحص.`,
    approval: approvalUrl
      ? `مرحباً ${name}،\nفحصنا جهازك (${device})، وتكلفة الإصلاح ${money2(ticket.total)}.\nرقم الطلب ${ticket.ticketNumber} لدى ${businessName}.\nاطّلع على التفاصيل ووافق أو ارفض من هنا:\n${approvalUrl}`
      : `مرحباً ${name}،\nفحصنا جهازك (${device})، وتكلفة الإصلاح ${money2(ticket.total)}.\nرقم الطلب ${ticket.ticketNumber} لدى ${businessName}.\nهل توافق على الإصلاح؟`,
    ready: ticket.unrepaired
      ? `مرحباً ${name}،\nجهازك (${device}) جاهز للاستلام لدى ${businessName} دون إصلاح، رقم الطلب ${ticket.ticketNumber}.${dueLine}`
      : `مرحباً ${name}،\nجهازك (${device}) جاهز للاستلام لدى ${businessName}، رقم الطلب ${ticket.ticketNumber}.${dueLine}\nبانتظارك.`,
    reminder: `مرحباً ${name}،\nنذكّرك بأن جهازك (${device}) جاهز لدى ${businessName} منذ ${days} يوم وبانتظار استلامه، رقم الطلب ${ticket.ticketNumber}.${dueLine}`,
  }
}
