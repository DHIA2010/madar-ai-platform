import { randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { toWhatsAppNumber } from "../whatsapp/phone"

// The Auto parts plugin (قطع غيار السيارات): what a shop of car parts and oils needs beside the
// cashier's own products -- a part's numbers and the cars it fits, the customer's car on a sale,
// and the next oil change to remind them of. A part is a product: its stock, purchases and
// invoices stay the catalogue's (migration 270).

type Row = Record<string, unknown>

export const PART_QUALITIES = ["original", "commercial", "used"] as const
export type PartQuality = (typeof PART_QUALITIES)[number]

export interface PartFitment {
  make: string
  // Empty: every model of the make.
  model: string
  yearFrom: number | null
  yearTo: number | null
}

export interface PartDetails {
  productId: string
  partNumber: string | null
  altNumbers: string[]
  brand: string | null
  quality: PartQuality | null
  shelf: string | null
  warrantyDays: number | null
  fitments: PartFitment[]
}

export type PartInput = Omit<PartDetails, "productId">

export interface Vehicle {
  id: string
  customerName: string | null
  customerPhone: string | null
  plate: string | null
  make: string | null
  model: string | null
  year: number | null
  vin: string | null
  odometer: number | null
  notes: string | null
  updatedAt: string
}

export interface VehicleInput {
  customerName?: string | null
  customerPhone?: string | null
  plate?: string | null
  make?: string | null
  model?: string | null
  year?: number | null
  vin?: string | null
  odometer?: number | null
  notes?: string | null
}

export interface VehicleVisit {
  id: string
  invoiceNumber: string | null
  odometer: number | null
  note: string | null
  createdAt: string
}

export type ReminderStatus = "pending" | "sent" | "done"

export interface OilReminder {
  id: string
  vehicle: Vehicle
  dueDate: string | null
  dueOdometer: number | null
  status: ReminderStatus
  sentAt: string | null
  // Whole days until the date (negative once it has passed); null with no date.
  dueInDays: number | null
  // The reminder's text, ready to send, and the customer's number for WhatsApp (when valid).
  message: string
  whatsappNumber: string | null
}

export interface AutoPartsSettings {
  oilIntervalKm: number
  oilIntervalMonths: number
  reminderText: string | null
}

export interface VisitInput {
  vehicleId?: string | null
  vehicle?: VehicleInput | null
  invoiceNumber?: string | null
  odometer?: number | null
  note?: string | null
  // The next oil change to remind of; null or missing for none.
  oilReminder?: { dueDate?: string | null; dueOdometer?: number | null } | null
}

// What the business may write in its own reminder wording.
export const REMINDER_PLACEHOLDERS = ["{الاسم}", "{السيارة}", "{المتجر}", "{الموعد}"] as const
export const DEFAULT_REMINDER_TEXT = [
  "مرحباً {الاسم}،",
  "نذكّرك بموعد تغيير زيت سيارتك ({السيارة}) لدى {المتجر}.",
  "{الموعد}",
  "نسعد بزيارتك.",
].join("\n")

const text = (value: unknown): string | null => {
  const clean = typeof value === "string" ? value.trim() : ""
  return clean ? clean : null
}
const whole = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.round(parsed) : null
}
const instant = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : String(value ?? "")
const list = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
// What two spellings of one plate or part number share: no spaces or dashes, one case, Latin
// digits ("أ ب ج 1234" and "أبج١٢٣٤").
export function numberKey(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .toUpperCase()
    .replace(/[^A-Z0-9ء-ي]/g, "")
}

function fitmentsOf(value: unknown): PartFitment[] {
  return list(value).flatMap((entry) => {
    const row = (entry ?? {}) as Row
    const make = text(row.make)
    if (!make) return []
    return [
      {
        make,
        model: text(row.model) ?? "",
        yearFrom: whole(row.yearFrom),
        yearTo: whole(row.yearTo),
      },
    ]
  })
}

function partOf(row: Row): PartDetails {
  const quality = text(row.quality)
  return {
    productId: String(row.product_id),
    partNumber: text(row.part_number),
    altNumbers: list(row.alt_numbers).flatMap((entry) => text(entry) ?? []),
    brand: text(row.brand),
    quality: (PART_QUALITIES as readonly string[]).includes(quality ?? "")
      ? (quality as PartQuality)
      : null,
    shelf: text(row.shelf),
    warrantyDays: whole(row.warranty_days),
    fitments: fitmentsOf(row.fitments),
  }
}

function vehicleOf(row: Row, prefix = ""): Vehicle {
  const at = (key: string) => row[`${prefix}${key}`]
  return {
    id: String(at("id")),
    customerName: text(at("customer_name")),
    customerPhone: text(at("customer_phone")),
    plate: text(at("plate")),
    make: text(at("make")),
    model: text(at("model")),
    year: whole(at("year")),
    vin: text(at("vin")),
    odometer: whole(at("odometer")),
    notes: text(at("notes")),
    updatedAt: instant(at("updated_at")),
  }
}

export function vehicleTitle(vehicle: Pick<Vehicle, "make" | "model" | "year" | "plate">): string {
  const car = [vehicle.make, vehicle.model, vehicle.year ? String(vehicle.year) : null]
    .filter(Boolean)
    .join(" ")
  if (car && vehicle.plate) return `${car} - ${vehicle.plate}`
  return car || vehicle.plate || "السيارة"
}

const today = () => new Date().toISOString().slice(0, 10)
function daysUntil(date: string | null): number | null {
  if (!date) return null
  const due = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(due)) return null
  return Math.round((due - Date.parse(`${today()}T00:00:00Z`)) / 86_400_000)
}

// A date as the customer reads it: "2 أبريل 2027" (an ISO date reads backwards inside Arabic).
function arabicDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return date
  return new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed)
}

const notFound = (what: string) =>
  new IdentityError("AUTOPARTS_NOT_FOUND", 404, "business", `${what} was not found.`)

export class AutoPartsService {
  constructor(private readonly db: PostgresDatabase) {}

  // --- parts ---------------------------------------------------------------------------------

  // Every part's details, for the cashier's search and the products page (products still in the
  // catalogue only).
  async listParts(organizationId: string): Promise<PartDetails[]> {
    const rows = await this.db.query<Row>(
      `SELECT a.product_id, a.part_number, a.alt_numbers, a.brand, a.quality, a.shelf,
              a.warranty_days, a.fitments
         FROM autoparts_parts a
         JOIN products p ON p.id = a.product_id AND p.organization_id = a.organization_id
        WHERE a.organization_id = $1 AND p.deleted_at IS NULL`,
      [organizationId]
    )
    return rows.rows.map(partOf)
  }

  async getPart(organizationId: string, productId: string): Promise<PartDetails> {
    await this.requireProduct(organizationId, productId)
    const rows = await this.db.query<Row>(
      `SELECT product_id, part_number, alt_numbers, brand, quality, shelf, warranty_days, fitments
         FROM autoparts_parts WHERE organization_id = $1 AND product_id = $2`,
      [organizationId, productId]
    )
    return rows.rows[0]
      ? partOf(rows.rows[0])
      : {
          productId,
          partNumber: null,
          altNumbers: [],
          brand: null,
          quality: null,
          shelf: null,
          warrantyDays: null,
          fitments: [],
        }
  }

  async savePart(
    organizationId: string,
    productId: string,
    input: PartInput,
    userId: string | null
  ): Promise<PartDetails> {
    await this.requireProduct(organizationId, productId)
    const partNumber = text(input.partNumber)
    const own = partNumber ? numberKey(partNumber) : ""
    // The same number once, and never the part's own number again.
    const seen = new Set<string>(own ? [own] : [])
    const altNumbers = input.altNumbers.flatMap((entry) => {
      const value = text(entry)
      const key = value ? numberKey(value) : ""
      if (!value || !key || seen.has(key)) return []
      seen.add(key)
      return [value]
    })
    const fitments = fitmentsOf(input.fitments).map((fitment) => {
      // Years the wrong way round are put right.
      const { yearFrom, yearTo } = fitment
      return yearFrom !== null && yearTo !== null && yearFrom > yearTo
        ? { ...fitment, yearFrom: yearTo, yearTo: yearFrom }
        : fitment
    })
    await this.db.query(
      `INSERT INTO autoparts_parts
         (organization_id, product_id, part_number, alt_numbers, brand, quality, shelf,
          warranty_days, fitments, updated_by, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb, $10, now())
       ON CONFLICT (organization_id, product_id)
       DO UPDATE SET part_number = $3, alt_numbers = $4::jsonb, brand = $5, quality = $6,
                     shelf = $7, warranty_days = $8, fitments = $9::jsonb, updated_by = $10,
                     updated_at = now()`,
      [
        organizationId,
        productId,
        partNumber,
        JSON.stringify(altNumbers),
        text(input.brand),
        input.quality ?? null,
        text(input.shelf),
        input.warrantyDays ?? null,
        JSON.stringify(fitments),
        userId,
      ]
    )
    return this.getPart(organizationId, productId)
  }

  private async requireProduct(organizationId: string, productId: string) {
    const rows = await this.db.query<Row>(
      `SELECT id FROM products
        WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL`,
      [productId, organizationId]
    )
    if (!rows.rows[0]) throw notFound("The product")
  }

  // --- vehicles ------------------------------------------------------------------------------

  // The latest cars, or the ones a plate, a mobile number or a name finds.
  async listVehicles(organizationId: string, search?: string | null): Promise<Vehicle[]> {
    const query = text(search)
    if (!query) {
      const rows = await this.db.query<Row>(
        `SELECT * FROM autoparts_vehicles WHERE organization_id = $1
          ORDER BY updated_at DESC LIMIT 200`,
        [organizationId]
      )
      return rows.rows.map((row) => vehicleOf(row))
    }
    const key = numberKey(query)
    const rows = await this.db.query<Row>(
      `SELECT * FROM autoparts_vehicles
        WHERE organization_id = $1
          AND (($2 <> '' AND plate_key LIKE $3)
            OR customer_phone LIKE $4
            OR lower(customer_name) LIKE $5)
        ORDER BY updated_at DESC LIMIT 200`,
      [organizationId, key, `%${key}%`, `%${query}%`, `%${query.toLowerCase()}%`]
    )
    return rows.rows.map((row) => vehicleOf(row))
  }

  async getVehicle(
    organizationId: string,
    id: string
  ): Promise<Vehicle & { visits: VehicleVisit[] }> {
    const vehicle = await this.requireVehicle(organizationId, id)
    const visits = await this.db.query<Row>(
      `SELECT id, invoice_number, odometer, note, created_at FROM autoparts_visits
        WHERE organization_id = $1 AND vehicle_id = $2 ORDER BY created_at DESC LIMIT 100`,
      [organizationId, id]
    )
    return {
      ...vehicle,
      visits: visits.rows.map((row) => ({
        id: String(row.id),
        invoiceNumber: text(row.invoice_number),
        odometer: whole(row.odometer),
        note: text(row.note),
        createdAt: instant(row.created_at),
      })),
    }
  }

  private async requireVehicle(organizationId: string, id: string): Promise<Vehicle> {
    const rows = await this.db.query<Row>(
      `SELECT * FROM autoparts_vehicles WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    if (!rows.rows[0]) throw notFound("The car")
    return vehicleOf(rows.rows[0])
  }

  // A new car, or -- when its plate is already known to the business -- that car brought up to
  // date (a plate is one car).
  async saveVehicle(
    organizationId: string,
    id: string | null,
    input: VehicleInput
  ): Promise<Vehicle> {
    const plate = text(input.plate)
    const plateKey = plate ? numberKey(plate) : null
    let target = id ? (await this.requireVehicle(organizationId, id)).id : null
    if (!target && plateKey) {
      const known = await this.db.query<Row>(
        `SELECT id FROM autoparts_vehicles WHERE organization_id = $1 AND plate_key = $2
          ORDER BY updated_at DESC LIMIT 1`,
        [organizationId, plateKey]
      )
      target = known.rows[0] ? String(known.rows[0].id) : null
    }
    if (!target) {
      const created = randomUUID()
      await this.db.query(
        `INSERT INTO autoparts_vehicles
           (id, organization_id, customer_name, customer_phone, plate, plate_key, make, model,
            year, vin, odometer, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          created,
          organizationId,
          text(input.customerName),
          text(input.customerPhone),
          plate,
          plateKey,
          text(input.make),
          text(input.model),
          input.year ?? null,
          text(input.vin),
          input.odometer ?? null,
          text(input.notes),
        ]
      )
      return this.requireVehicle(organizationId, created)
    }
    // Only what was given changes; the rest of the car's record stays.
    const current = await this.requireVehicle(organizationId, target)
    const keep = <T>(given: T | null | undefined, kept: T | null): T | null =>
      given === undefined ? kept : given
    const next = {
      customerName: keep(
        input.customerName === undefined ? undefined : text(input.customerName),
        current.customerName
      ),
      customerPhone: keep(
        input.customerPhone === undefined ? undefined : text(input.customerPhone),
        current.customerPhone
      ),
      // The same plate written another way keeps the spelling on file.
      plate:
        input.plate === undefined ||
        (plateKey !== null && current.plate !== null && numberKey(current.plate) === plateKey)
          ? current.plate
          : plate,
      make: keep(input.make === undefined ? undefined : text(input.make), current.make),
      model: keep(input.model === undefined ? undefined : text(input.model), current.model),
      year: keep(input.year, current.year),
      vin: keep(input.vin === undefined ? undefined : text(input.vin), current.vin),
      odometer: keep(input.odometer, current.odometer),
      notes: keep(input.notes === undefined ? undefined : text(input.notes), current.notes),
    }
    await this.db.query(
      `UPDATE autoparts_vehicles
          SET customer_name = $3, customer_phone = $4, plate = $5, plate_key = $6, make = $7,
              model = $8, year = $9, vin = $10, odometer = $11, notes = $12, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        target,
        next.customerName,
        next.customerPhone,
        next.plate,
        next.plate ? numberKey(next.plate) : null,
        next.make,
        next.model,
        next.year,
        next.vin,
        next.odometer,
        next.notes,
      ]
    )
    return this.requireVehicle(organizationId, target)
  }

  // --- visits and the oil reminder -----------------------------------------------------------

  // The car served at the counter: the car itself (new, or found by its plate), the visit with
  // its invoice and odometer, and the next oil change to remind of.
  async recordVisit(
    organizationId: string,
    userId: string | null,
    input: VisitInput
  ): Promise<{ vehicle: Vehicle; visitId: string; reminderId: string | null }> {
    const details: VehicleInput = { ...(input.vehicle ?? {}) }
    if (input.odometer !== null && input.odometer !== undefined) details.odometer = input.odometer
    const vehicle = await this.saveVehicle(organizationId, input.vehicleId ?? null, details)
    const visitId = randomUUID()
    await this.db.query(
      `INSERT INTO autoparts_visits
         (id, organization_id, vehicle_id, invoice_number, odometer, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        visitId,
        organizationId,
        vehicle.id,
        text(input.invoiceNumber),
        input.odometer ?? null,
        text(input.note),
        userId,
      ]
    )
    let reminderId: string | null = null
    const dueDate = text(input.oilReminder?.dueDate)
    const dueOdometer = input.oilReminder?.dueOdometer ?? null
    if (input.oilReminder && (dueDate || dueOdometer !== null)) {
      // The car came back for its oil: what it was waiting to be reminded of is over.
      await this.db.query(
        `UPDATE autoparts_reminders SET status = 'done', updated_at = now()
          WHERE organization_id = $1 AND vehicle_id = $2 AND status <> 'done'`,
        [organizationId, vehicle.id]
      )
      reminderId = randomUUID()
      await this.db.query(
        `INSERT INTO autoparts_reminders
           (id, organization_id, vehicle_id, visit_id, due_date, due_odometer)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [reminderId, organizationId, vehicle.id, visitId, dueDate, dueOdometer]
      )
    }
    return { vehicle, visitId, reminderId }
  }

  // The oil changes to remind of: the ones not yet closed, the nearest date first.
  async listReminders(organizationId: string): Promise<OilReminder[]> {
    const [rows, settings, business] = await Promise.all([
      this.db.query<Row>(
        `SELECT r.id AS reminder_id, r.due_date, r.due_odometer, r.status, r.sent_at,
                v.id, v.customer_name, v.customer_phone, v.plate, v.make, v.model, v.year, v.vin,
                v.odometer, v.notes, v.updated_at
           FROM autoparts_reminders r
           JOIN autoparts_vehicles v ON v.id = r.vehicle_id AND v.organization_id = r.organization_id
          WHERE r.organization_id = $1 AND r.status <> 'done'
          ORDER BY r.created_at DESC LIMIT 500`,
        [organizationId]
      ),
      this.getSettings(organizationId),
      this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [organizationId]),
    ])
    const businessName = text(business.rows[0]?.name) ?? ""
    const reminders = rows.rows.map((row): OilReminder => {
      const vehicle = vehicleOf(row)
      const dueDate = text(row.due_date)
      const dueOdometer = whole(row.due_odometer)
      return {
        id: String(row.reminder_id),
        vehicle,
        dueDate,
        dueOdometer,
        status: row.status === "sent" ? "sent" : "pending",
        sentAt: row.sent_at ? instant(row.sent_at) : null,
        dueInDays: daysUntil(dueDate),
        message: reminderMessage(settings.reminderText, {
          customerName: vehicle.customerName,
          vehicle,
          businessName,
          dueDate,
          dueOdometer,
        }),
        whatsappNumber: vehicle.customerPhone ? toWhatsAppNumber(vehicle.customerPhone) : null,
      }
    })
    // A date before no date; the nearest (or most overdue) first.
    return reminders.sort(
      (a, b) => (a.dueInDays ?? Number.MAX_SAFE_INTEGER) - (b.dueInDays ?? Number.MAX_SAFE_INTEGER)
    )
  }

  async markReminder(organizationId: string, id: string, status: ReminderStatus): Promise<void> {
    const rows = await this.db.query<Row>(
      `SELECT id FROM autoparts_reminders WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    if (!rows.rows[0]) throw notFound("The reminder")
    if (status === "sent") {
      await this.db.query(
        `UPDATE autoparts_reminders SET status = 'sent', sent_at = now(), updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id]
      )
      return
    }
    await this.db.query(
      `UPDATE autoparts_reminders SET status = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, status]
    )
  }

  // --- settings ------------------------------------------------------------------------------

  async getSettings(organizationId: string): Promise<AutoPartsSettings> {
    const rows = await this.db.query<Row>(
      `SELECT oil_interval_km, oil_interval_months, reminder_text FROM autoparts_settings
        WHERE organization_id = $1`,
      [organizationId]
    )
    const row = rows.rows[0]
    return {
      oilIntervalKm: whole(row?.oil_interval_km) ?? 5000,
      oilIntervalMonths: whole(row?.oil_interval_months) ?? 3,
      reminderText: text(row?.reminder_text),
    }
  }

  async updateSettings(
    organizationId: string,
    patch: Partial<AutoPartsSettings>
  ): Promise<AutoPartsSettings> {
    const current = await this.getSettings(organizationId)
    const next: AutoPartsSettings = {
      oilIntervalKm: patch.oilIntervalKm ?? current.oilIntervalKm,
      oilIntervalMonths: patch.oilIntervalMonths ?? current.oilIntervalMonths,
      reminderText:
        patch.reminderText === undefined ? current.reminderText : text(patch.reminderText),
    }
    await this.db.query(
      `INSERT INTO autoparts_settings
         (organization_id, oil_interval_km, oil_interval_months, reminder_text, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (organization_id)
       DO UPDATE SET oil_interval_km = $2, oil_interval_months = $3, reminder_text = $4,
                     updated_at = now()`,
      [organizationId, next.oilIntervalKm, next.oilIntervalMonths, next.reminderText]
    )
    return next
  }
}

// The reminder as the customer reads it: the business's own wording, or Madar's.
export function reminderMessage(
  wording: string | null,
  input: {
    customerName: string | null
    vehicle: Pick<Vehicle, "make" | "model" | "year" | "plate">
    businessName: string
    dueDate: string | null
    dueOdometer: number | null
  }
): string {
  const when = [
    input.dueDate ? `الموعد المقترح: ${arabicDate(input.dueDate)}` : null,
    input.dueOdometer !== null ? `أو عند وصول العداد إلى ${input.dueOdometer} كم` : null,
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/^أو /, "")
  return (wording || DEFAULT_REMINDER_TEXT)
    .split("{الاسم}")
    .join(input.customerName || "عميلنا العزيز")
    .split("{السيارة}")
    .join(vehicleTitle(input.vehicle))
    .split("{المتجر}")
    .join(input.businessName)
    .split("{الموعد}")
    .join(when)
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
