import { AsyncLocalStorage } from "node:async_hooks"
import { randomBytes, randomUUID } from "node:crypto"

import type { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { LoyaltyService } from "../loyalty/service"
import {
  BookingExtras,
  parseJsonList,
  type Quote,
  type ServiceAddon,
  type ServiceOption,
  shownPromotion,
} from "./extras"
import type {
  bookingCreateSchema,
  bookingProviderSchema,
  bookingServiceSchema,
  bookingSettingsSchema,
  bookingTimeOffSchema,
} from "./schemas"

// The Booking app: services, the people who provide them, their hours and time off, the bookings
// themselves and the business's public booking page.
//
// Time. Every moment is stored as an instant; a "day" and a provider's working hours are in the
// business's own clock, which is Riyadh time for every organization today (no daylight saving, so
// a fixed three hours ahead of UTC).
//
// When a time is free. A provider can take a booking of a service at a time when: the provider
// does that service; the whole service fits inside one of the provider's working periods that
// weekday; no time off covers it; and no other booking of the provider overlaps it -- counting
// the free minutes each service keeps after itself. A service with room for several people (a
// group session) is the one exception: bookings of that same service at that same start share
// the slot until its capacity is used.

const RIYADH_OFFSET_MS = 3 * 60 * 60_000
const MINUTE = 60_000
// How long an online booking waiting for its payment holds its time.
export const PAYMENT_HOLD_MINUTES = 15
const DAY_MS = 24 * 60 * MINUTE

export type BookingStatus = "pending" | "confirmed" | "completed" | "cancelled" | "no_show"
// A booking in one of these still holds its time.
const HOLDING: BookingStatus[] = ["pending", "confirmed", "completed", "no_show"]

export const BOOKING_ERRORS = {
  notFound: (what: string) =>
    new IdentityError("BOOKING_NOT_FOUND", 404, "business", `${what} not found.`),
  invalid: (code: string, message: string, details?: Record<string, unknown>) =>
    new IdentityError(code, 422, "business", message, details),
  conflict: (code: string, message: string, details?: Record<string, unknown>) =>
    new IdentityError(code, 409, "business", message, details),
}

// What happens to a booking or a waiting-list entry, told to whoever listens (hooks.event):
// the staff's notification bell and the customer's own account (booking/accounts.ts).
export type BookingEvent =
  | { kind: "created"; organizationId: string; bookingId: string; source: "staff" | "online" }
  | {
      kind: "status"
      organizationId: string
      bookingId: string
      from: BookingStatus
      to: BookingStatus
      by: "staff" | "customer"
    }
  | { kind: "rescheduled"; organizationId: string; bookingId: string }
  | { kind: "waitlisted"; organizationId: string; entryId: string; source: "staff" | "online" }
  | {
      kind: "waitlist_closed"
      organizationId: string
      entryId: string
      status: "booked" | "removed"
    }

export interface BookingSettingsView {
  slug: string | null
  onlineEnabled: boolean
  // How the public page looks.
  coverUrl: string | null
  logoUrl: string | null
  tagline: string | null
  accentColor: string | null
  instagramUrl: string | null
  mapUrl: string | null
  gallery: string[]
  displayName: string | null
  description: string | null
  phone: string | null
  address: string | null
  slotIntervalMinutes: number
  leadTimeMinutes: number
  advanceDays: number
  autoConfirm: boolean
  cancellationAllowed: boolean
  cancellationDeadlineMinutes: number
  reviewsEnabled: boolean
  whatsappConfirmation: boolean
  whatsappReminder: boolean
  // A review asked for on WhatsApp after a finished visit.
  whatsappReview: boolean
  reminderHoursBefore: number
  invoiceOnCompletion: boolean
  calendarToken: string | null
  // Paying online when booking: off, a deposit (a share of the price) or the whole price.
  paymentMode: "off" | "deposit" | "full"
  depositPercent: number
  moyasarPublishableKey: string | null
  // Whether the business's secret key has been saved (the key itself is never sent back).
  moyasarSecretSet: boolean
}

export interface BookingServiceView {
  id: string
  name: string
  description: string | null
  category: string | null
  durationMinutes: number
  price: number
  bufferMinutes: number
  capacity: number
  color: string | null
  imageUrl: string | null
  visibility: "published" | "internal"
  isActive: boolean
  options: ServiceOption[]
  addons: ServiceAddon[]
  // The services this one is made of, when it is a bundle.
  bundleServiceIds: string[]
  // The rooms and equipment it cannot be given without.
  resourceIds: string[]
  // The cashier product this service is the same thing as, when it was brought in from the
  // products list.
  productId: string | null
}

// A "service" product of the business that no booking service has been made from yet.
export interface LinkableProductView {
  id: string
  name: string
  // Saved in the products list as a "service": these come first and are the ones suggested.
  isService: boolean
  category: string | null
  // What the customer pays, tax included, like every booking price.
  price: number
  durationMinutes: number
  imageUrl: string | null
}

export interface BookingResourceView {
  id: string
  name: string
  kind: "room" | "equipment"
  quantity: number
  isActive: boolean
}

export interface WaitlistView {
  id: string
  serviceId: string
  serviceName: string
  providerId: string | null
  providerName: string | null
  customerName: string
  customerPhone: string | null
  preferredDate: string
  note: string | null
  status: "waiting" | "booked" | "removed"
  source: "staff" | "online"
  createdAt: string
  // The first time that has opened on the day they asked for, if any.
  openTime: string | null
}

export interface WorkingPeriod {
  weekday: number
  startMinute: number
  endMinute: number
}

export interface BookingProviderView {
  id: string
  workspaceId: string | null
  userId: string | null
  name: string
  title: string | null
  phone: string | null
  color: string | null
  imageUrl: string | null
  isActive: boolean
  // The share of a completed booking this provider earns, in percent.
  commissionRate: number
  serviceIds: string[]
  hours: WorkingPeriod[]
}

export interface BookingTimeOffView {
  id: string
  providerId: string | null
  startsAt: string
  endsAt: string
  kind: string
  note: string | null
}

export interface BookingView {
  id: string
  number: number
  serviceId: string
  serviceName: string
  serviceColor: string | null
  providerId: string
  providerName: string
  // The customer chose "anyone available" online: the provider was picked for them, and they
  // are told it is decided on arrival, so the staff may hand the visit to whoever is free.
  providerUnchosen: boolean
  customerId: string | null
  customerName: string
  customerPhone: string | null
  partySize: number
  startsAt: string
  endsAt: string
  price: number
  status: BookingStatus
  paymentStatus: "unpaid" | "paid"
  paymentMethod: string | null
  source: "staff" | "online"
  notes: string | null
  customerNotes: string | null
  cancelReason: string | null
  cancelledBy: string | null
  // The customer asked to cancel after the time for cancelling online had passed: waiting for
  // the staff ("requested"), or the staff kept the booking ("rejected").
  cancelRequest: "requested" | "rejected" | null
  cancelRequestNote: string | null
  // When the customer arrived, as registered at the door; null until then.
  checkedInAt: string | null
  publicToken: string
  createdAt: string
  // How the price was reached: before anything is taken off, then each thing taken off.
  optionName: string | null
  addons: Array<{ id: string; name: string; price: number }>
  subtotal: number
  discount: number
  couponCode: string | null
  // The automatic offer that applied, and its part of the discount.
  promotionName: string | null
  promotionDiscount: number
  giftAmount: number
  loyaltyPoints: number
  loyaltyDiscount: number
  loyaltyEarned: number
  customerPlanId: string | null
  commissionAmount: number
  invoiceId: string | null
  invoiceNumber: string | null
  confirmationSentAt: string | null
  reminderSentAt: string | null
  // The repeating series this booking is one visit of, if any.
  seriesId: string | null
  // What has to be paid online for the booking to stand, what was paid that way, and what of
  // it was given back.
  paymentDue: number
  paidOnline: number
  refundedOnline: number
  // Until when an unpaid online booking holds its time.
  paymentExpiresAt: string | null
}

export interface SlotView {
  startsAt: string
  // The time on the business's clock, "HH:MM".
  time: string
  // The providers free at this time, the least busy that day first.
  providerIds: string[]
  // Places left, for a service that takes several people.
  remaining: number
}

type ServiceInput = z.infer<typeof bookingServiceSchema>
type ProviderInput = z.infer<typeof bookingProviderSchema>
type SettingsInput = z.infer<typeof bookingSettingsSchema>
type TimeOffInput = z.infer<typeof bookingTimeOffSchema>
type CreateInput = z.infer<typeof bookingCreateSchema>

type Row = Record<string, unknown>

const iso = (value: unknown) =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString()
const ms = (value: unknown) => new Date(iso(value)).getTime()
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
const clean = (value: string | null | undefined) => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

// ---- The business's clock ----

// The first instant of a day ("YYYY-MM-DD") on the business's clock.
export const dayStart = (day: string) =>
  new Date(`${day}T00:00:00.000Z`).getTime() - RIYADH_OFFSET_MS
// The day an instant falls on, on the business's clock.
export const dayOf = (instant: number) =>
  new Date(instant + RIYADH_OFFSET_MS).toISOString().slice(0, 10)
const weekdayOf = (day: string) => new Date(`${day}T00:00:00.000Z`).getUTCDay()
const minuteOfDay = (instant: number) => {
  const local = new Date(instant + RIYADH_OFFSET_MS)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}
const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`

const mapSettings = (row: Row): BookingSettingsView => ({
  slug: text(row.slug),
  onlineEnabled: row.online_enabled === true,
  coverUrl: text(row.cover_url),
  logoUrl: text(row.logo_url),
  tagline: text(row.tagline),
  accentColor: text(row.accent_color),
  instagramUrl: text(row.instagram_url),
  mapUrl: text(row.map_url),
  gallery: parseJsonList<string>(row.gallery),
  displayName: text(row.display_name),
  description: text(row.description),
  phone: text(row.phone),
  address: text(row.address),
  slotIntervalMinutes: Number(row.slot_interval_minutes),
  leadTimeMinutes: Number(row.lead_time_minutes),
  advanceDays: Number(row.advance_days),
  autoConfirm: row.auto_confirm === true,
  cancellationAllowed: row.cancellation_allowed === true,
  cancellationDeadlineMinutes: Number(row.cancellation_deadline_minutes),
  reviewsEnabled: row.reviews_enabled !== false,
  whatsappConfirmation: row.whatsapp_confirmation === true,
  whatsappReminder: row.whatsapp_reminder === true,
  whatsappReview: row.whatsapp_review === true,
  reminderHoursBefore: Number(row.reminder_hours_before ?? 24),
  invoiceOnCompletion: row.invoice_on_completion === true,
  calendarToken: text(row.calendar_token),
  paymentMode:
    row.payment_mode === "deposit" || row.payment_mode === "full" ? row.payment_mode : "off",
  depositPercent: Number(row.deposit_percent ?? 30),
  moyasarPublishableKey: text(row.moyasar_publishable_key),
  moyasarSecretSet: Boolean(row.moyasar_secret_encrypted),
})

const mapService = (row: Row): BookingServiceView => ({
  id: String(row.id),
  name: String(row.name),
  description: text(row.description),
  category: text(row.category),
  durationMinutes: Number(row.duration_minutes),
  price: Number(row.price),
  bufferMinutes: Number(row.buffer_minutes),
  capacity: Number(row.capacity),
  color: text(row.color),
  imageUrl: text(row.image_url),
  visibility: row.visibility === "internal" ? "internal" : "published",
  isActive: row.is_active === true,
  options: parseJsonList<ServiceOption>(row.options),
  addons: parseJsonList<ServiceAddon>(row.addons),
  bundleServiceIds: parseJsonList<string>(row.bundle_service_ids),
  resourceIds: [],
  productId: text(row.product_id),
})

const cents = (value: number) => Math.round(value * 100) / 100

// How long a "service" product says it takes, in minutes. The products form keeps a number and
// a unit; anything missing or out of range becomes half an hour, which the business then edits.
function productDuration(attributes: unknown): number {
  const bag = (typeof attributes === "string" ? safeObject(attributes) : (attributes ?? {})) as Row
  const amount = Number(bag.serviceDuration)
  if (!Number.isFinite(amount) || amount <= 0) return 30
  const unit = String(bag.serviceDurationUnit ?? "").toLowerCase()
  const minutes = /hour|ساع/.test(unit) ? amount * 60 : /day|يوم/.test(unit) ? 12 * 60 : amount
  return Math.min(12 * 60, Math.max(5, Math.round(minutes)))
}
function safeObject(value: string): Row {
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Row) : {}
  } catch {
    return {}
  }
}

// What deciding a provider's free time needs to know about one day.
interface DayContext {
  bookings: Array<{
    id: string
    providerId: string
    serviceId: string
    start: number
    // The end, with the free minutes its service keeps after itself.
    heldUntil: number
    partySize: number
  }>
  timeOff: Array<{ providerId: string | null; start: number; end: number }>
  // Which rooms and equipment each service needs, and how many of each the business has.
  needs: Map<string, string[]>
  stock: Map<string, number>
}

export class BookingService {
  // Coupons, gift cards, packages, points and reviews, and the price of a booking.
  readonly extras: BookingExtras
  // How many working service providers the business's package covers (null = no limit). The
  // server sets it from the subscription; without it nothing is limited.
  providerLimit: ((organizationId: string) => Promise<number | null>) | null = null

  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date(),
    // The Loyalty app the points are kept in; the server passes the one it shares with the
    // cashier, and anything else gets its own over the same database.
    loyalty: LoyaltyService = new LoyaltyService(db, now)
  ) {
    this.extras = new BookingExtras(db, () => dayOf(this.now().getTime()), loyalty)
  }

  // What happens on its own around a booking (booking/automation.ts), set where the server is
  // put together: a WhatsApp confirmation once a booking is confirmed, an invoice once a visit
  // is finished. Neither may fail the booking itself.
  hooks: {
    confirmed?: (organizationId: string, bookingId: string) => Promise<void>
    completed?: (organizationId: string, bookingId: string, userId: string | null) => Promise<void>
    event?: (event: BookingEvent) => Promise<void>
  } = {}

  // What follows a change (a notice, a message) starts only once the change is saved for good:
  // inside a transaction it waits for the commit, and never runs if that is rolled back.
  private tell(event: BookingEvent) {
    void this.db.afterCommit(() => {
      // Outside the fence: what a hook goes on to change waits its own turn.
      this.inside.exit(() => {
        void this.hooks
          .event?.(event)
          .catch((error: unknown) => console.error("booking.event_failed", { event, error }))
      })
    })
  }

  private after(work: () => Promise<void> | undefined, what: string, bookingId: string) {
    void this.db.afterCommit(() => {
      this.inside.exit(() => {
        void work()?.catch((error: unknown) =>
          console.error(`booking.${what}_failed`, { bookingId, error })
        )
      })
    })
  }

  // One change to a business's bookings at a time. Taking a time is "look whether it is free,
  // then write the booking", and so is spending a gift card or a package visit: two requests
  // doing that at once would both find it free. Each one waits here for the one before it (a
  // lock on the business's own row, held until the change is saved), and all of it is saved
  // together or not at all.
  //
  // Two fences: the requests of this server task queue up here in memory, and the lock on the
  // row keeps the other server tasks out. A change made from inside another (a series cancelling
  // its visits) is already inside the fence and goes straight on.
  private locked<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    if (this.inside.getStore() === organizationId) return work()
    const before = this.queues.get(organizationId) ?? Promise.resolve()
    const run = before.then(() =>
      this.inside.run(organizationId, () =>
        this.db.withTransaction(async () => {
          await this.db.query(`SELECT id FROM organizations WHERE id = $1 FOR UPDATE`, [
            organizationId,
          ])
          return work()
        })
      )
    )
    // The queue goes on whether this change worked or not, and is forgotten once it is empty.
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    this.queues.set(organizationId, settled)
    void settled.then(() => {
      if (this.queues.get(organizationId) === settled) this.queues.delete(organizationId)
    })
    return run
  }

  private readonly queues = new Map<string, Promise<void>>()
  private readonly inside = new AsyncLocalStorage<string>()

  // ---- Settings ----

  async getSettings(organizationId: string): Promise<BookingSettingsView> {
    const existing = await this.db.query<Row>(
      `SELECT * FROM booking_settings WHERE organization_id = $1`,
      [organizationId]
    )
    if (existing.rows[0]) return mapSettings(existing.rows[0])
    await this.db.query(
      `INSERT INTO booking_settings (organization_id) VALUES ($1)
       ON CONFLICT (organization_id) DO NOTHING`,
      [organizationId]
    )
    const created = await this.db.query<Row>(
      `SELECT * FROM booking_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return mapSettings(created.rows[0])
  }

  async updateSettings(organizationId: string, patch: SettingsInput): Promise<BookingSettingsView> {
    const current = await this.getSettings(organizationId)
    const next = { ...current, ...patch }
    if (next.slug && next.slug !== current.slug) {
      const taken = await this.db.query(
        `SELECT 1 FROM booking_settings WHERE slug = $1 AND organization_id <> $2`,
        [next.slug, organizationId]
      )
      if (taken.rows.length > 0) {
        throw BOOKING_ERRORS.conflict("BOOKING_SLUG_TAKEN", "That page address is taken.")
      }
    }
    // Asking for payment needs both of the business's Moyasar keys in place.
    if (
      next.paymentMode !== "off" &&
      !(clean(next.moyasarPublishableKey) && current.moyasarSecretSet)
    ) {
      throw BOOKING_ERRORS.invalid(
        "BOOKING_PAYMENT_KEYS_REQUIRED",
        "Add both Moyasar keys before asking for payment online."
      )
    }
    if (next.onlineEnabled && !next.slug) {
      throw BOOKING_ERRORS.invalid(
        "BOOKING_SLUG_REQUIRED",
        "The booking page needs an address before it can be opened."
      )
    }
    await this.db.query(
      `UPDATE booking_settings SET
         slug = $2, online_enabled = $3, display_name = $4, description = $5, phone = $6,
         address = $7, slot_interval_minutes = $8, lead_time_minutes = $9, advance_days = $10,
         auto_confirm = $11, cancellation_allowed = $12, cancellation_deadline_minutes = $13,
         reviews_enabled = $14, whatsapp_confirmation = $15, whatsapp_reminder = $16,
         reminder_hours_before = $17, invoice_on_completion = $18, calendar_token = $19,
         payment_mode = $20, deposit_percent = $21, moyasar_publishable_key = $22,
         whatsapp_review = $23, updated_at = now()
       WHERE organization_id = $1`,
      [
        organizationId,
        next.slug ?? null,
        next.onlineEnabled,
        clean(next.displayName),
        clean(next.description),
        clean(next.phone),
        clean(next.address),
        next.slotIntervalMinutes,
        next.leadTimeMinutes,
        next.advanceDays,
        next.autoConfirm,
        next.cancellationAllowed,
        next.cancellationDeadlineMinutes,
        next.reviewsEnabled,
        next.whatsappConfirmation,
        next.whatsappReminder,
        next.reminderHoursBefore,
        next.invoiceOnCompletion,
        current.calendarToken,
        next.paymentMode,
        next.depositPercent,
        clean(next.moyasarPublishableKey),
        next.whatsappReview === true,
      ]
    )
    // The page's look, kept apart from the rules above.
    await this.db.query(
      `UPDATE booking_settings SET
         cover_url = $2, logo_url = $3, tagline = $4, accent_color = $5, instagram_url = $6,
         map_url = $7, gallery = $8::jsonb
       WHERE organization_id = $1`,
      [
        organizationId,
        clean(next.coverUrl),
        clean(next.logoUrl),
        clean(next.tagline),
        next.accentColor ?? null,
        clean(next.instagramUrl),
        clean(next.mapUrl),
        JSON.stringify(next.gallery),
      ]
    )
    return this.getSettings(organizationId)
  }

  // ---- Services ----

  async listServices(organizationId: string): Promise<BookingServiceView[]> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_services WHERE organization_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order ASC, created_at ASC`,
      [organizationId]
    )
    const links = await this.db.query<Row>(
      `SELECT service_id, resource_id FROM booking_service_resources WHERE organization_id = $1`,
      [organizationId]
    )
    return result.rows.map((row) => ({
      ...mapService(row),
      resourceIds: links.rows
        .filter((link) => link.service_id === row.id)
        .map((link) => String(link.resource_id)),
    }))
  }

  // `evenDeleted` is for a booking's own service: a booking made before its service was removed
  // can still be moved or brought back.
  private async service(
    organizationId: string,
    id: string,
    evenDeleted = false
  ): Promise<BookingServiceView> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_services WHERE organization_id = $1 AND id = $2
          AND ($3::boolean OR deleted_at IS NULL)`,
      [organizationId, id, evenDeleted]
    )
    if (!result.rows[0]) throw BOOKING_ERRORS.notFound("Service")
    const links = await this.db.query<Row>(
      `SELECT resource_id FROM booking_service_resources WHERE service_id = $1`,
      [id]
    )
    return {
      ...mapService(result.rows[0]),
      resourceIds: links.rows.map((link) => String(link.resource_id)),
    }
  }

  private async writeServiceResources(organizationId: string, id: string, resourceIds: string[]) {
    const known = new Set((await this.listResources(organizationId)).map((entry) => entry.id))
    await this.db.query(`DELETE FROM booking_service_resources WHERE service_id = $1`, [id])
    for (const resourceId of new Set(resourceIds)) {
      if (!known.has(resourceId)) continue
      await this.db.query(
        `INSERT INTO booking_service_resources (service_id, resource_id, organization_id)
         VALUES ($1, $2, $3)`,
        [id, resourceId, organizationId]
      )
    }
  }

  // ---- Rooms and equipment ----

  async listResources(organizationId: string): Promise<BookingResourceView[]> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_resources WHERE organization_id = $1 AND deleted_at IS NULL
        ORDER BY created_at ASC`,
      [organizationId]
    )
    return result.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      kind: row.kind === "equipment" ? "equipment" : "room",
      quantity: Number(row.quantity),
      isActive: row.is_active === true,
    }))
  }

  async saveResource(
    organizationId: string,
    id: string | null,
    input: { name: string; kind: "room" | "equipment"; quantity: number; isActive: boolean }
  ): Promise<BookingResourceView> {
    const resourceId = id ?? randomUUID()
    if (id) {
      const updated = await this.db.query(
        `UPDATE booking_resources SET name = $3, kind = $4, quantity = $5, is_active = $6
          WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
        [organizationId, id, input.name, input.kind, input.quantity, input.isActive]
      )
      if (updated.rows.length === 0) throw BOOKING_ERRORS.notFound("Resource")
    } else {
      await this.db.query(
        `INSERT INTO booking_resources (id, organization_id, name, kind, quantity, is_active)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [resourceId, organizationId, input.name, input.kind, input.quantity, input.isActive]
      )
    }
    const saved = (await this.listResources(organizationId)).find(
      (entry) => entry.id === resourceId
    )
    if (!saved) throw BOOKING_ERRORS.notFound("Resource")
    return saved
  }

  async removeResource(organizationId: string, id: string): Promise<void> {
    const removed = await this.db.query(
      `UPDATE booking_resources SET deleted_at = now(), is_active = false
        WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING id`,
      [organizationId, id]
    )
    if (removed.rows.length === 0) throw BOOKING_ERRORS.notFound("Resource")
    await this.db.query(`DELETE FROM booking_service_resources WHERE resource_id = $1`, [id])
  }

  async createService(organizationId: string, input: ServiceInput): Promise<BookingServiceView> {
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO booking_services
         (id, organization_id, name, description, category, duration_minutes, price,
          buffer_minutes, capacity, color, visibility, is_active, options, addons,
          bundle_service_ids, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb,
               $15::jsonb, $16)`,
      [
        id,
        organizationId,
        input.name,
        clean(input.description),
        clean(input.category),
        input.durationMinutes,
        input.price,
        input.bufferMinutes,
        input.capacity,
        input.color ?? null,
        input.visibility,
        input.isActive,
        JSON.stringify(this.withIds(input.options)),
        JSON.stringify(this.withIds(input.addons)),
        JSON.stringify(input.bundleServiceIds),
        clean(input.imageUrl),
      ]
    )
    await this.writeServiceResources(organizationId, id, input.resourceIds)
    return this.service(organizationId, id)
  }

  async updateService(
    organizationId: string,
    id: string,
    input: ServiceInput
  ): Promise<BookingServiceView> {
    await this.service(organizationId, id)
    await this.db.query(
      `UPDATE booking_services SET
         name = $3, description = $4, category = $5, duration_minutes = $6, price = $7,
         buffer_minutes = $8, capacity = $9, color = $10, visibility = $11, is_active = $12,
         options = $13::jsonb, addons = $14::jsonb, bundle_service_ids = $15::jsonb,
         image_url = $16, updated_at = now()
       WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.name,
        clean(input.description),
        clean(input.category),
        input.durationMinutes,
        input.price,
        input.bufferMinutes,
        input.capacity,
        input.color ?? null,
        input.visibility,
        input.isActive,
        JSON.stringify(this.withIds(input.options)),
        JSON.stringify(this.withIds(input.addons)),
        JSON.stringify(input.bundleServiceIds),
        clean(input.imageUrl),
      ]
    )
    await this.writeServiceResources(organizationId, id, input.resourceIds)
    await this.pushToProduct(organizationId, id)
    return this.service(organizationId, id)
  }

  // ---- Services that are also cashier products ----

  // The tax a product is sold with, as a fraction (0.15): its own rate, else the business's
  // default, or none when the business does not add tax to its products.
  private async productTaxRate(organizationId: string, product: Row): Promise<number> {
    const organization = await this.db.query<Row>(
      `SELECT settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const raw = organization.rows[0]?.settings
    const settings = (typeof raw === "string" ? safeObject(raw) : (raw ?? {})) as Row
    if (settings.taxAutoApplyToProducts === false) return 0
    if (product.tax_rate_id) {
      const own = await this.db.query<Row>(
        `SELECT rate_percent FROM tax_rates
          WHERE organization_id = $1 AND id = $2 AND is_active LIMIT 1`,
        [organizationId, product.tax_rate_id]
      )
      if (own.rows[0]) return Number(own.rows[0].rate_percent) / 100
    }
    const usual = await this.db.query<Row>(
      `SELECT rate_percent FROM tax_rates
        WHERE organization_id = $1 AND is_default AND is_active LIMIT 1`,
      [organizationId]
    )
    return usual.rows[0] ? Number(usual.rows[0].rate_percent) / 100 : 0.15
  }

  // What the customer pays for a product, tax included -- the way booking prices are kept.
  private async productPrice(organizationId: string, product: Row): Promise<number> {
    const listed = Number(product.sell_price ?? 0)
    if (product.price_includes_tax === true) return cents(listed)
    return cents(listed * (1 + (await this.productTaxRate(organizationId, product))))
  }

  private async linkedProductIds(organizationId: string): Promise<Set<string>> {
    const linked = await this.db.query<Row>(
      `SELECT product_id FROM booking_services
        WHERE organization_id = $1 AND deleted_at IS NULL AND product_id IS NOT NULL`,
      [organizationId]
    )
    return new Set(linked.rows.map((row) => String(row.product_id)))
  }

  // The business's products that are not booking services yet, "service" ones first. Every kind
  // is offered, because many businesses keep their services as ordinary products.
  async linkableProducts(organizationId: string): Promise<LinkableProductView[]> {
    const [products, linked] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM products
          WHERE organization_id = $1 AND deleted_at IS NULL AND status <> 'archived'
          ORDER BY (product_type = 'service') DESC, name LIMIT 500`,
        [organizationId]
      ),
      this.linkedProductIds(organizationId),
    ])
    const open = products.rows.filter((row) => !linked.has(String(row.id)))
    return Promise.all(
      open.map(async (row) => ({
        id: String(row.id),
        name: String(row.name),
        isService: row.product_type === "service",
        category: clean(text(row.category)),
        price: await this.productPrice(organizationId, row),
        durationMinutes: productDuration(row.attributes),
        imageUrl: parseJsonList<string>(row.image_urls)[0] ?? null,
      }))
    )
  }

  // Makes booking services out of the chosen "service" products, each tied to its product. The
  // business then gives each one its providers; the time comes from the product when it has one.
  async importProducts(
    organizationId: string,
    productIds: string[]
  ): Promise<BookingServiceView[]> {
    const wanted = new Set(productIds)
    const open = (await this.linkableProducts(organizationId)).filter((entry) =>
      wanted.has(entry.id)
    )
    const made: BookingServiceView[] = []
    for (const product of open) {
      const details = await this.db.query<Row>(
        `SELECT description FROM products WHERE organization_id = $1 AND id = $2`,
        [organizationId, product.id]
      )
      const id = randomUUID()
      await this.db.query(
        `INSERT INTO booking_services
           (id, organization_id, name, description, category, duration_minutes, price,
            buffer_minutes, capacity, visibility, is_active, options, addons,
            bundle_service_ids, image_url, product_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 1, 'published', true, '[]'::jsonb, '[]'::jsonb,
                 '[]'::jsonb, $8, $9)`,
        [
          id,
          organizationId,
          product.name.slice(0, 120),
          clean(text(details.rows[0]?.description))?.slice(0, 600) ?? null,
          product.category?.slice(0, 60) ?? null,
          product.durationMinutes,
          product.price,
          product.imageUrl,
          product.id,
        ]
      )
      made.push(await this.service(organizationId, id))
    }
    return made
  }

  // A product changed in the products list (or was removed): the booking service made from it
  // takes its new name and price, or is let go of when the product is gone. The service itself
  // stays either way.
  async productChanged(organizationId: string, productId: string): Promise<void> {
    const linked = await this.db.query<Row>(
      `SELECT id FROM booking_services
        WHERE organization_id = $1 AND product_id = $2 AND deleted_at IS NULL`,
      [organizationId, productId]
    )
    if (linked.rows.length === 0) return
    const found = await this.db.query<Row>(
      `SELECT * FROM products WHERE organization_id = $1 AND id = $2`,
      [organizationId, productId]
    )
    const product = found.rows[0]
    if (!product || product.deleted_at || product.product_type !== "service") {
      await this.db.query(
        `UPDATE booking_services SET product_id = NULL, updated_at = now()
          WHERE organization_id = $1 AND product_id = $2`,
        [organizationId, productId]
      )
      return
    }
    await this.db.query(
      `UPDATE booking_services SET name = $3, price = $4, updated_at = now()
        WHERE organization_id = $1 AND product_id = $2 AND deleted_at IS NULL`,
      [
        organizationId,
        productId,
        String(product.name).slice(0, 120),
        await this.productPrice(organizationId, product),
      ]
    )
  }

  // The other direction: a service edited in Booking gives its name and price to its product,
  // kept the way that product keeps prices (with or without tax).
  private async pushToProduct(organizationId: string, serviceId: string): Promise<void> {
    try {
      const service = await this.service(organizationId, serviceId)
      if (!service.productId) return
      const found = await this.db.query<Row>(
        `SELECT * FROM products WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [organizationId, service.productId]
      )
      const product = found.rows[0]
      if (!product) return
      const listed =
        product.price_includes_tax === true
          ? service.price
          : cents(service.price / (1 + (await this.productTaxRate(organizationId, product))))
      await this.db.query(
        `UPDATE products SET name = $3, sell_price = $4, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, service.productId, service.name, listed]
      )
    } catch (error) {
      // The service itself is saved; the product catches up on its next change.
      console.error("booking.product_push_failed", { serviceId, error })
    }
  }

  // An option or add-on keeps its id once it has one, so bookings made with it still name it.
  private withIds<T extends { id?: string | null }>(items: T[]): Array<T & { id: string }> {
    return items.map((item) => ({ ...item, id: item.id || randomUUID() }))
  }

  // Taken off the list; bookings already made keep pointing at it.
  async removeService(organizationId: string, id: string): Promise<void> {
    await this.service(organizationId, id)
    await this.db.query(
      `UPDATE booking_services SET deleted_at = now() WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    await this.db.query(`DELETE FROM booking_provider_services WHERE service_id = $1`, [id])
  }

  // ---- Providers ----

  async listProviders(organizationId: string): Promise<BookingProviderView[]> {
    const [providers, links, hours] = await Promise.all([
      this.db.query<Row>(
        `SELECT * FROM booking_providers WHERE organization_id = $1 AND deleted_at IS NULL
          ORDER BY created_at ASC`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT provider_id, service_id FROM booking_provider_services WHERE organization_id = $1`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT provider_id, weekday, start_minute, end_minute FROM booking_working_hours
          WHERE organization_id = $1`,
        [organizationId]
      ),
    ])
    return providers.rows.map((row) => ({
      id: String(row.id),
      workspaceId: text(row.workspace_id),
      userId: text(row.user_id),
      name: String(row.name),
      title: text(row.title),
      phone: text(row.phone),
      color: text(row.color),
      imageUrl: text(row.image_url),
      isActive: row.is_active === true,
      commissionRate: Number(row.commission_rate ?? 0),
      serviceIds: links.rows
        .filter((link) => link.provider_id === row.id)
        .map((link) => String(link.service_id)),
      hours: hours.rows
        .filter((period) => period.provider_id === row.id)
        .map((period) => ({
          weekday: Number(period.weekday),
          startMinute: Number(period.start_minute),
          endMinute: Number(period.end_minute),
        }))
        .sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute),
    }))
  }

  private async provider(organizationId: string, id: string): Promise<BookingProviderView> {
    const found = (await this.listProviders(organizationId)).find((entry) => entry.id === id)
    if (!found) throw BOOKING_ERRORS.notFound("Provider")
    return found
  }

  // A day's periods must not overlap one another.
  private checkHours(hours: WorkingPeriod[]) {
    const sorted = [...hours].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute)
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1]
      const period = sorted[index]
      if (period.weekday === previous.weekday && period.startMinute < previous.endMinute) {
        throw BOOKING_ERRORS.invalid(
          "BOOKING_HOURS_OVERLAP",
          "Two working periods on the same day overlap."
        )
      }
    }
  }

  private async writeProviderLinks(organizationId: string, id: string, input: ProviderInput) {
    this.checkHours(input.hours)
    const known = new Set((await this.listServices(organizationId)).map((entry) => entry.id))
    await this.db.query(`DELETE FROM booking_provider_services WHERE provider_id = $1`, [id])
    for (const serviceId of new Set(input.serviceIds)) {
      if (!known.has(serviceId)) continue
      await this.db.query(
        `INSERT INTO booking_provider_services (provider_id, service_id, organization_id)
         VALUES ($1, $2, $3)`,
        [id, serviceId, organizationId]
      )
    }
    await this.db.query(`DELETE FROM booking_working_hours WHERE provider_id = $1`, [id])
    for (const period of input.hours) {
      await this.db.query(
        `INSERT INTO booking_working_hours
           (id, organization_id, provider_id, weekday, start_minute, end_minute)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), organizationId, id, period.weekday, period.startMinute, period.endMinute]
      )
    }
  }

  // Refuses one more working provider than the package covers.
  private async checkProviderLimit(organizationId: string, exceptId: string | null) {
    const limit = this.providerLimit ? await this.providerLimit(organizationId) : null
    if (limit === null) return
    const working = await this.db.query<{ id: string }>(
      `SELECT id FROM booking_providers
        WHERE organization_id = $1 AND is_active AND deleted_at IS NULL`,
      [organizationId]
    )
    if (working.rows.filter((row) => row.id !== exceptId).length >= limit) {
      throw new IdentityError(
        "PLAN_FEATURE_NOT_INCLUDED",
        403,
        "business",
        `The package covers ${limit} working service providers.`,
        { feature: "bookingProviders" }
      )
    }
  }

  async createProvider(
    organizationId: string,
    workspaceId: string | null,
    input: ProviderInput
  ): Promise<BookingProviderView> {
    this.checkHours(input.hours)
    if (input.isActive) await this.checkProviderLimit(organizationId, null)
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO booking_providers
         (id, organization_id, workspace_id, user_id, name, title, phone, color, is_active,
          commission_rate, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        organizationId,
        workspaceId,
        input.userId ?? null,
        input.name,
        clean(input.title),
        clean(input.phone),
        input.color ?? null,
        input.isActive,
        input.commissionRate,
        input.imageUrl ?? null,
      ]
    )
    await this.writeProviderLinks(organizationId, id, input)
    return this.provider(organizationId, id)
  }

  async updateProvider(
    organizationId: string,
    id: string,
    input: ProviderInput
  ): Promise<BookingProviderView> {
    const before = await this.provider(organizationId, id)
    this.checkHours(input.hours)
    // Bringing a stopped provider back to work counts like adding one.
    if (input.isActive && !before.isActive) await this.checkProviderLimit(organizationId, id)
    await this.db.query(
      `UPDATE booking_providers SET
         user_id = $3, name = $4, title = $5, phone = $6, color = $7, is_active = $8,
         commission_rate = $9, image_url = $10, updated_at = now()
       WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        input.userId ?? null,
        input.name,
        clean(input.title),
        clean(input.phone),
        input.color ?? null,
        input.isActive,
        input.commissionRate,
        input.imageUrl ?? null,
      ]
    )
    await this.writeProviderLinks(organizationId, id, input)
    return this.provider(organizationId, id)
  }

  async removeProvider(organizationId: string, id: string): Promise<void> {
    await this.provider(organizationId, id)
    const upcoming = await this.db.query<Row>(
      `SELECT id, status FROM bookings
        WHERE organization_id = $1 AND provider_id = $2 AND starts_at > $3`,
      [organizationId, id, this.now().toISOString()]
    )
    const open = upcoming.rows.filter(
      (row) => row.status === "pending" || row.status === "confirmed"
    ).length
    if (open > 0) {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_PROVIDER_HAS_BOOKINGS",
        "This provider still has upcoming bookings.",
        { count: open }
      )
    }
    await this.db.query(
      `UPDATE booking_providers SET deleted_at = now(), is_active = false
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
  }

  // ---- Time off ----

  async listTimeOff(organizationId: string): Promise<BookingTimeOffView[]> {
    // What has already passed is of no use to anyone planning.
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_time_off WHERE organization_id = $1 AND ends_at > $2
        ORDER BY starts_at ASC`,
      [organizationId, new Date(this.now().getTime() - DAY_MS).toISOString()]
    )
    return result.rows.map((row) => ({
      id: String(row.id),
      providerId: text(row.provider_id),
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      kind: String(row.kind),
      note: text(row.note),
    }))
  }

  async createTimeOff(organizationId: string, input: TimeOffInput): Promise<BookingTimeOffView> {
    if (input.providerId) await this.provider(organizationId, input.providerId)
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO booking_time_off (id, organization_id, provider_id, starts_at, ends_at, kind, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        organizationId,
        input.providerId ?? null,
        input.startsAt,
        input.endsAt,
        input.kind,
        clean(input.note),
      ]
    )
    const all = await this.listTimeOff(organizationId)
    return (
      all.find((entry) => entry.id === id) ?? {
        id,
        providerId: input.providerId ?? null,
        startsAt: new Date(input.startsAt).toISOString(),
        endsAt: new Date(input.endsAt).toISOString(),
        kind: input.kind,
        note: clean(input.note),
      }
    )
  }

  async deleteTimeOff(organizationId: string, id: string): Promise<void> {
    const result = await this.db.query(
      `DELETE FROM booking_time_off WHERE organization_id = $1 AND id = $2 RETURNING id`,
      [organizationId, id]
    )
    if (result.rows.length === 0) throw BOOKING_ERRORS.notFound("Time off")
  }

  // ---- When a time is free ----

  // Everything that holds time between two instants (with a day's margin either side, so a
  // booking's free minutes after it are never missed).
  private async dayContext(
    organizationId: string,
    from: number,
    to: number,
    ignoreBookingId?: string | null
  ): Promise<DayContext> {
    const [bookings, services, timeOff, links, resources] = await Promise.all([
      this.db.query<Row>(
        `SELECT id, provider_id, service_id, starts_at, ends_at, party_size, status,
                payment_expires_at, paid_online FROM bookings
          WHERE organization_id = $1 AND starts_at < $3 AND ends_at > $2`,
        [organizationId, new Date(from - DAY_MS).toISOString(), new Date(to + DAY_MS).toISOString()]
      ),
      this.db.query<Row>(
        `SELECT id, buffer_minutes FROM booking_services WHERE organization_id = $1`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT provider_id, starts_at, ends_at FROM booking_time_off
          WHERE organization_id = $1 AND starts_at < $3 AND ends_at > $2`,
        [organizationId, new Date(from).toISOString(), new Date(to).toISOString()]
      ),
      this.db.query<Row>(
        `SELECT service_id, resource_id FROM booking_service_resources WHERE organization_id = $1`,
        [organizationId]
      ),
      this.db.query<Row>(
        `SELECT id, quantity, is_active, deleted_at FROM booking_resources
          WHERE organization_id = $1`,
        [organizationId]
      ),
    ])
    // A resource that was stopped or removed no longer holds anything back.
    const stock = new Map(
      resources.rows
        .filter((row) => row.is_active === true && !row.deleted_at)
        .map((row) => [String(row.id), Number(row.quantity)])
    )
    const needs = new Map<string, string[]>()
    for (const link of links.rows) {
      if (!stock.has(String(link.resource_id))) continue
      const key = String(link.service_id)
      needs.set(key, [...(needs.get(key) ?? []), String(link.resource_id)])
    }
    const buffer = new Map(
      services.rows.map((row) => [String(row.id), Number(row.buffer_minutes) * MINUTE])
    )
    return {
      bookings: bookings.rows
        .filter((row) => HOLDING.includes(row.status as BookingStatus))
        .filter((row) => row.id !== ignoreBookingId)
        // An online booking still unpaid after its hold has let go of its time.
        .filter((row) => !this.holdLapsed(row))
        .map((row) => ({
          id: String(row.id),
          providerId: String(row.provider_id),
          serviceId: String(row.service_id),
          start: ms(row.starts_at),
          heldUntil: ms(row.ends_at) + (buffer.get(String(row.service_id)) ?? 0),
          partySize: Number(row.party_size),
        })),
      timeOff: timeOff.rows.map((row) => ({
        providerId: text(row.provider_id),
        start: ms(row.starts_at),
        end: ms(row.ends_at),
      })),
      needs,
      stock,
    }
  }

  private holdLapsed(row: Row): boolean {
    return (
      row.status === "pending" &&
      Boolean(row.payment_expires_at) &&
      Number(row.paid_online ?? 0) === 0 &&
      ms(row.payment_expires_at) <= this.now().getTime()
    )
  }

  // Cancels the online bookings that were never paid for within their hold, so they leave the
  // calendar and give back whatever they used (a coupon's use, a gift card's amount).
  private async releaseUnpaid(organizationId: string): Promise<void> {
    const waiting = await this.db.query<Row>(
      `SELECT id, status, payment_expires_at, paid_online FROM bookings
        WHERE organization_id = $1 AND status = 'pending' AND payment_expires_at IS NOT NULL`,
      [organizationId]
    )
    for (const row of waiting.rows) {
      if (!this.holdLapsed(row)) continue
      await this.setStatus(organizationId, String(row.id), "cancelled", {
        by: "customer",
        reason: "unpaid",
      }).catch((error: unknown) => console.error("booking.release_unpaid_failed", error))
    }
  }

  // What is asked for online at booking, for a price: nothing, a share of it, or all of it.
  private onlineDue(settings: BookingSettingsView, total: number): number {
    if (settings.paymentMode === "off" || total <= 0) return 0
    if (!settings.moyasarPublishableKey || !settings.moyasarSecretSet) return 0
    if (settings.paymentMode === "full") return total
    // A deposit is at least one riyal, and never more than the price itself.
    return Math.min(total, Math.max(1, Math.round(total * settings.depositPercent) / 100))
  }

  // The places a provider has left for a service at a start time: 0 when it cannot be taken.
  private placesLeft(
    context: DayContext,
    provider: BookingProviderView,
    service: BookingServiceView,
    start: number,
    options: { withinHours: boolean }
  ): number {
    const end = start + service.durationMinutes * MINUTE
    if (options.withinHours) {
      const day = dayOf(start)
      const from = minuteOfDay(start)
      const until = from + service.durationMinutes
      const fits = this.shifts(provider, weekdayOf(day)).some(
        (period) => from >= period.startMinute && until <= period.endMinute
      )
      if (!fits) return 0
      const off = context.timeOff.some(
        (entry) =>
          (entry.providerId === null || entry.providerId === provider.id) &&
          start < entry.end &&
          entry.start < end
      )
      if (off) return 0
    }
    const heldUntil = end + service.bufferMinutes * MINUTE
    let used = 0
    for (const booking of context.bookings) {
      if (booking.providerId !== provider.id) continue
      if (!(start < booking.heldUntil && booking.start < heldUntil)) continue
      // Sharing a group session's slot is the only overlap allowed.
      if (service.capacity > 1 && booking.serviceId === service.id && booking.start === start) {
        used += booking.partySize
        continue
      }
      return 0
    }
    // The rooms and equipment the service needs: one of each, free for the same stretch of
    // time. People sharing a group session share its room, so that session counts once.
    for (const resourceId of context.needs.get(service.id) ?? []) {
      const sessions = new Set<string>()
      for (const booking of context.bookings) {
        if (!(context.needs.get(booking.serviceId) ?? []).includes(resourceId)) continue
        if (!(start < booking.heldUntil && booking.start < heldUntil)) continue
        const sharing =
          service.capacity > 1 &&
          booking.providerId === provider.id &&
          booking.serviceId === service.id &&
          booking.start === start
        if (!sharing) sessions.add(`${booking.providerId}:${booking.serviceId}:${booking.start}`)
      }
      if (sessions.size >= (context.stock.get(resourceId) ?? 0)) return 0
    }
    return Math.max(0, service.capacity - used)
  }

  // A provider's working stretches on a weekday, as one piece where the periods touch: 09:00-12:00
  // and 12:00-17:00 take a visit from 11:30 to 12:30, and a day that ends at midnight runs on
  // into the next day's period that starts at midnight (a shop open 16:00 to 02:00), so a visit
  // may start before midnight and end after it.
  private shifts(
    provider: BookingProviderView,
    weekday: number
  ): Array<{ startMinute: number; endMinute: number }> {
    const merged: Array<{ startMinute: number; endMinute: number }> = []
    const own = provider.hours
      .filter((period) => period.weekday === weekday)
      .sort((a, b) => a.startMinute - b.startMinute)
    for (const period of own) {
      const last = merged[merged.length - 1]
      if (last && period.startMinute <= last.endMinute) {
        last.endMinute = Math.max(last.endMinute, period.endMinute)
      } else {
        merged.push({ startMinute: period.startMinute, endMinute: period.endMinute })
      }
    }
    const tail = merged[merged.length - 1]
    if (tail && tail.endMinute >= 1440) {
      const after = provider.hours.find(
        (period) => period.weekday === (weekday + 1) % 7 && period.startMinute === 0
      )
      if (after) tail.endMinute = 1440 + after.endMinute
    }
    return merged
  }

  // The service as long as the chosen option and add-ons make it -- what has to fit in a slot.
  private sized(
    service: BookingServiceView,
    optionId?: string | null,
    addonIds?: string[] | null
  ): BookingServiceView {
    const option = service.options.find((entry) => entry.id === optionId)
    const extra = service.addons
      .filter((addon) => (addonIds ?? []).includes(addon.id))
      .reduce((total, addon) => total + addon.extraMinutes, 0)
    return {
      ...service,
      durationMinutes: (option ? option.durationMinutes : service.durationMinutes) + extra,
    }
  }

  // The start times that can be booked on a day, for one provider or for any of them.
  async availability(
    organizationId: string,
    query: {
      serviceId: string
      date: string
      providerId?: string
      partySize?: number
      ignoreBookingId?: string
      optionId?: string
      addonIds?: string[]
    },
    // The public page keeps to the notice and advance rules; staff see every free time.
    options: { online: boolean }
  ): Promise<{ date: string; slots: SlotView[] }> {
    const [settings, whole, providers] = await Promise.all([
      this.getSettings(organizationId),
      this.service(organizationId, query.serviceId),
      this.listProviders(organizationId),
    ])
    // A booking being moved is as long as it was booked (its option and add-ons), unless the
    // caller says otherwise.
    let optionId = query.optionId
    let addonIds = query.addonIds
    if (query.ignoreBookingId && !optionId && !addonIds?.length) {
      const own = await this.db.query<Row>(
        `SELECT option_id, addons FROM bookings WHERE organization_id = $1 AND id = $2`,
        [organizationId, query.ignoreBookingId]
      )
      if (own.rows[0]) {
        optionId = text(own.rows[0].option_id) ?? undefined
        addonIds = parseJsonList<{ id: string }>(own.rows[0].addons).map((addon) => addon.id)
      }
    }
    const service = this.sized(whole, optionId, addonIds)
    const candidates = providers.filter(
      (provider) =>
        provider.isActive &&
        provider.serviceIds.includes(service.id) &&
        (!query.providerId || provider.id === query.providerId)
    )
    const partySize = query.partySize ?? 1
    const start = dayStart(query.date)
    const now = this.now().getTime()
    const empty = { date: query.date, slots: [] as SlotView[] }
    if (candidates.length === 0 || !service.isActive) return empty
    if (options.online) {
      const lastDay = dayStart(dayOf(now)) + settings.advanceDays * DAY_MS
      if (start > lastDay) return empty
    }
    const earliest = options.online ? now + settings.leadTimeMinutes * MINUTE : now
    // A little past midnight too: a visit that starts late may run into the next morning.
    const context = await this.dayContext(
      organizationId,
      start,
      start + DAY_MS + 6 * 60 * MINUTE,
      query.ignoreBookingId
    )
    const weekday = weekdayOf(query.date)
    const load = new Map<string, number>()
    for (const booking of context.bookings) {
      if (dayOf(booking.start) !== query.date) continue
      load.set(booking.providerId, (load.get(booking.providerId) ?? 0) + 1)
    }

    const slots = new Map<number, SlotView>()
    for (const provider of candidates) {
      for (const period of this.shifts(provider, weekday)) {
        for (
          let minute = period.startMinute;
          // Starts belong to this day; the ones after midnight are the next day's own.
          minute < 1440 && minute + service.durationMinutes <= period.endMinute;
          minute += settings.slotIntervalMinutes
        ) {
          const instant = start + minute * MINUTE
          if (instant < earliest) continue
          const left = this.placesLeft(context, provider, service, instant, { withinHours: true })
          if (left < partySize) continue
          const slot = slots.get(instant) ?? {
            startsAt: new Date(instant).toISOString(),
            time: clock(minute),
            providerIds: [],
            remaining: 0,
          }
          slot.providerIds.push(provider.id)
          slot.remaining = Math.max(slot.remaining, left)
          slots.set(instant, slot)
        }
      }
    }
    const ordered = [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([, slot]) => slot)
    for (const slot of ordered) {
      slot.providerIds.sort((a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0))
    }
    return { date: query.date, slots: ordered }
  }

  // ---- Bookings ----

  private async views(organizationId: string, rows: Row[]): Promise<BookingView[]> {
    if (rows.length === 0) return []
    const [services, providers] = await Promise.all([
      this.db.query<Row>(
        `SELECT id, name, color FROM booking_services WHERE organization_id = $1`,
        [organizationId]
      ),
      this.db.query<Row>(`SELECT id, name FROM booking_providers WHERE organization_id = $1`, [
        organizationId,
      ]),
    ])
    const service = new Map(services.rows.map((row) => [String(row.id), row]))
    const provider = new Map(providers.rows.map((row) => [String(row.id), String(row.name)]))
    return rows.map((row) => ({
      id: String(row.id),
      number: Number(row.number),
      serviceId: String(row.service_id),
      serviceName: String(service.get(String(row.service_id))?.name ?? ""),
      serviceColor: text(service.get(String(row.service_id))?.color),
      providerId: String(row.provider_id),
      providerName: provider.get(String(row.provider_id)) ?? "",
      providerUnchosen: row.provider_unchosen === true,
      customerId: text(row.customer_id),
      customerName: String(row.customer_name),
      customerPhone: text(row.customer_phone),
      partySize: Number(row.party_size),
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      price: Number(row.price),
      status: row.status as BookingStatus,
      paymentStatus: row.payment_status === "paid" ? "paid" : "unpaid",
      paymentMethod: text(row.payment_method),
      source: row.source === "online" ? "online" : "staff",
      notes: text(row.notes),
      customerNotes: text(row.customer_notes),
      cancelReason: text(row.cancel_reason),
      cancelledBy: text(row.cancelled_by),
      cancelRequest:
        row.cancel_request === "requested" || row.cancel_request === "rejected"
          ? row.cancel_request
          : null,
      cancelRequestNote: text(row.cancel_request_note),
      checkedInAt: row.checked_in_at ? iso(row.checked_in_at) : null,
      publicToken: String(row.public_token),
      createdAt: iso(row.created_at),
      optionName: text(row.option_name),
      addons: parseJsonList<{ id: string; name: string; price: number }>(row.addons),
      subtotal: Number(row.subtotal ?? row.price),
      discount: Number(row.discount ?? 0),
      couponCode: text(row.coupon_code),
      promotionName: text(row.promotion_name),
      promotionDiscount: Number(row.promotion_discount ?? 0),
      giftAmount: Number(row.gift_amount ?? 0),
      loyaltyPoints: Number(row.loyalty_points ?? 0),
      loyaltyDiscount: Number(row.loyalty_discount ?? 0),
      loyaltyEarned: Number(row.loyalty_earned ?? 0),
      customerPlanId: text(row.customer_plan_id),
      commissionAmount: Number(row.commission_amount ?? 0),
      invoiceId: text(row.invoice_id),
      invoiceNumber: text(row.invoice_number),
      confirmationSentAt: row.confirmation_sent_at ? iso(row.confirmation_sent_at) : null,
      reminderSentAt: row.reminder_sent_at ? iso(row.reminder_sent_at) : null,
      seriesId: text(row.series_id),
      paymentDue: Number(row.payment_due ?? 0),
      paidOnline: Number(row.paid_online ?? 0),
      refundedOnline: Number(row.refunded_online ?? 0),
      paymentExpiresAt: row.payment_expires_at ? iso(row.payment_expires_at) : null,
    }))
  }

  async listBookings(
    organizationId: string,
    filters: {
      from?: string
      to?: string
      status?: BookingStatus
      providerId?: string
      search?: string
    } = {}
  ): Promise<BookingView[]> {
    await this.releaseUnpaid(organizationId)
    const values: unknown[] = [organizationId]
    const conditions = ["organization_id = $1"]
    const needle = filters.search?.trim().toLowerCase()
    // Looking for a person looks through every day, not only the days on screen: the customer
    // who came two months ago is found by their name or number.
    const dated = !needle
    if (dated && filters.from) {
      values.push(new Date(dayStart(filters.from)).toISOString())
      conditions.push(`starts_at >= $${values.length}`)
    }
    if (dated && filters.to) {
      values.push(new Date(dayStart(filters.to) + DAY_MS).toISOString())
      conditions.push(`starts_at < $${values.length}`)
    }
    if (filters.status) {
      values.push(filters.status)
      conditions.push(`status = $${values.length}`)
    }
    if (filters.providerId) {
      values.push(filters.providerId)
      conditions.push(`provider_id = $${values.length}`)
    }
    // The newest are kept when there are more than the page holds, then shown oldest first.
    const result = await this.db.query<Row>(
      `SELECT * FROM bookings WHERE ${conditions.join(" AND ")}
        ORDER BY starts_at DESC LIMIT 5000`,
      values
    )
    result.rows.reverse()
    const digits = needle?.replace(/\D/g, "")
    const rows = needle
      ? result.rows.filter(
          (row) =>
            String(row.customer_name).toLowerCase().includes(needle) ||
            String(row.number) === needle ||
            (digits
              ? String(row.customer_phone ?? "")
                  .replace(/\D/g, "")
                  .includes(digits)
              : false)
        )
      : result.rows
    return this.views(organizationId, rows)
  }

  private async bookingRow(organizationId: string, id: string): Promise<Row> {
    const result = await this.db.query<Row>(
      `SELECT * FROM bookings WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    if (!result.rows[0]) throw BOOKING_ERRORS.notFound("Booking")
    return result.rows[0]
  }

  async getBooking(organizationId: string, id: string): Promise<BookingView> {
    return (await this.views(organizationId, [await this.bookingRow(organizationId, id)]))[0]
  }

  // The provider who takes a booking: the one asked for, or the least busy one who is free.
  private async chooseProvider(
    organizationId: string,
    service: BookingServiceView,
    start: number,
    input: {
      providerId?: string | null
      partySize: number
      force: boolean
      // The provider a booking being moved already has: still theirs to keep, even after they
      // were switched off or the service was taken off them.
      own?: string | null
    },
    ignoreBookingId?: string
  ): Promise<BookingProviderView> {
    const everyone = await this.listProviders(organizationId)
    const providers = everyone.filter(
      (provider) => provider.isActive && provider.serviceIds.includes(service.id)
    )
    const asked = input.providerId
      ? (providers.find((provider) => provider.id === input.providerId) ??
        (input.providerId === input.own
          ? everyone.find((provider) => provider.id === input.providerId)
          : null))
      : null
    if (input.providerId && !asked) {
      throw BOOKING_ERRORS.invalid(
        "BOOKING_PROVIDER_NOT_FOR_SERVICE",
        "That provider does not offer this service."
      )
    }
    const candidates = asked ? [asked] : providers
    if (candidates.length === 0) {
      throw BOOKING_ERRORS.invalid("BOOKING_NO_PROVIDER", "No provider offers this service.")
    }
    const context = await this.dayContext(organizationId, start, start + DAY_MS, ignoreBookingId)
    const load = (provider: BookingProviderView) =>
      context.bookings.filter(
        (booking) => booking.providerId === provider.id && dayOf(booking.start) === dayOf(start)
      ).length
    // A group session that has already started filling is filled first, instead of opening a
    // second half-empty one beside it.
    const filling = (provider: BookingProviderView) =>
      service.capacity > 1 &&
      context.bookings.some(
        (booking) =>
          booking.providerId === provider.id &&
          booking.serviceId === service.id &&
          booking.start === start
      )
        ? 0
        : 1
    const free = candidates
      .filter(
        (provider) =>
          this.placesLeft(context, provider, service, start, { withinHours: true }) >=
          input.partySize
      )
      .sort((a, b) => filling(a) - filling(b) || load(a) - load(b))
    if (free[0]) return free[0]
    // Staff may book over the rules, with the provider they named (or the first, if none).
    if (input.force) return candidates[0]
    throw BOOKING_ERRORS.conflict("BOOKING_TIME_TAKEN", "That time is no longer available.")
  }

  // The customers list entry behind a booking: the one named, the one with that phone, or a new
  // one. A failure here must not lose the booking, so it falls back to no link.
  private async customerFor(
    organizationId: string,
    workspaceId: string | null,
    input: { customerId?: string | null; name: string; phone: string | null },
    createdBy: string | null
  ): Promise<string | null> {
    try {
      if (input.customerId) {
        const found = await this.db.query(
          `SELECT id FROM customers WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [organizationId, input.customerId]
        )
        if (found.rows[0]) return input.customerId
      }
      if (input.phone) {
        const same = await this.db.query<Row>(
          `SELECT id FROM customers
            WHERE organization_id = $1 AND phone = $2 AND deleted_at IS NULL LIMIT 1`,
          [organizationId, input.phone]
        )
        if (same.rows[0]) return String(same.rows[0].id)
      }
      const id = randomUUID()
      await this.db.query(
        `INSERT INTO customers (id, organization_id, workspace_id, name, phone, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, organizationId, workspaceId, input.name, input.phone, createdBy]
      )
      return id
    } catch (error) {
      console.error("booking.customer_link_failed", { organizationId, error })
      return null
    }
  }

  async createBooking(
    organizationId: string,
    input: CreateInput & { customerNotes?: string | null },
    context: {
      source: "staff" | "online"
      userId: string | null
      workspaceId: string | null
      seriesId?: string | null
    }
  ): Promise<BookingView> {
    // Bookings never paid for within their hold are let go first, so the time one of them held
    // is not shown twice.
    await this.releaseUnpaid(organizationId)
    const settings = await this.getSettings(organizationId)
    const whole = await this.service(organizationId, input.serviceId)
    if (!whole.isActive) {
      throw BOOKING_ERRORS.invalid("BOOKING_SERVICE_INACTIVE", "That service is not offered now.")
    }
    const service = this.sized(whole, input.optionId, input.addonIds)
    // To the whole minute: a start a second off would share no group session and block two slots.
    const start = Math.floor(new Date(input.startsAt).getTime() / MINUTE) * MINUTE
    const online = context.source === "online"
    const force = !online && input.force
    if (online) {
      const now = this.now().getTime()
      if (service.visibility !== "published") throw BOOKING_ERRORS.notFound("Service")
      if (start < now + settings.leadTimeMinutes * MINUTE) {
        throw BOOKING_ERRORS.conflict("BOOKING_TOO_SOON", "That time is too soon to book.")
      }
      if (start > dayStart(dayOf(now)) + (settings.advanceDays + 1) * DAY_MS) {
        throw BOOKING_ERRORS.conflict("BOOKING_TOO_FAR", "That time is too far ahead to book.")
      }
    }
    if (input.partySize > service.capacity) {
      throw BOOKING_ERRORS.invalid("BOOKING_PARTY_TOO_LARGE", "Too many people for one booking.", {
        capacity: service.capacity,
      })
    }
    // A customer books one of the times the page offers, never a time in between: a booking at
    // 10:30 on an hourly page would take both the 10:00 and the 11:00 away from everyone else.
    const offered = async () => {
      if (!online) return
      const day = await this.availability(
        organizationId,
        {
          serviceId: whole.id,
          date: dayOf(start),
          providerId: input.providerId ?? undefined,
          partySize: input.partySize,
          optionId: input.optionId ?? undefined,
          addonIds: input.addonIds ?? undefined,
        },
        { online: true }
      )
      if (!day.slots.some((slot) => new Date(slot.startsAt).getTime() === start)) {
        throw BOOKING_ERRORS.conflict("BOOKING_TIME_TAKEN", "That time is no longer available.")
      }
    }
    const choose = () =>
      this.chooseProvider(organizationId, service, start, {
        providerId: input.providerId,
        partySize: input.partySize,
        force,
      })
    // A first look, so a taken time is refused before anything is written -- and the customers
    // list entry is found or made outside the lock (a failure there must not lose the booking).
    await offered()
    const phone = clean(input.customerPhone)
    const customerId = await this.customerFor(
      organizationId,
      (await choose()).workspaceId ?? context.workspaceId,
      { customerId: input.customerId, name: input.customerName, phone },
      context.userId
    )
    return this.locked(organizationId, async () => {
      // The look that counts, with every other booking change of this business waiting.
      await offered()
      const provider = await choose()
      // The price, worked out the same way the customer was shown it. A package and points
      // belong to a known customer, so only the staff can use them.
      const quote = await this.extras.quote(organizationId, {
        service: whole,
        partySize: input.partySize,
        optionId: input.optionId,
        addonIds: input.addonIds,
        couponCode: input.couponCode,
        giftCode: input.giftCode,
        customerPlanId: online ? null : input.customerPlanId,
        redeemPoints: online ? null : input.redeemPoints,
        customerId,
        customerPhone: phone,
        day: dayOf(start),
      })
      // What a customer booking online has to pay before the booking stands.
      const due = online ? this.onlineDue(settings, quote.total) : 0
      const numbered = await this.db.query<Row>(
        `SELECT COALESCE(MAX(number), 0) AS last FROM bookings WHERE organization_id = $1`,
        [organizationId]
      )
      const id = randomUUID()
      // What the booking uses up is taken with it: a spent gift card or an empty package
      // refuses the booking, and a booking that fails to save takes nothing.
      await this.extras.take(organizationId, this.usedBy(id, customerId, input.partySize, quote))
      await this.db.query(
        `INSERT INTO bookings
           (id, organization_id, workspace_id, number, service_id, provider_id, customer_id,
            customer_name, customer_phone, party_size, starts_at, ends_at, price, status, source,
            notes, customer_notes, public_token, created_by, option_id, option_name, addons,
            subtotal, discount, coupon_id, coupon_code, gift_card_id, gift_amount,
            customer_plan_id, loyalty_points, loyalty_discount, payment_status, series_id,
            payment_due, payment_expires_at, promotion_id, promotion_name, promotion_discount)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
                 $19, $20, $21, $22::jsonb, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33,
                 $34, $35, $36, $37, $38)`,
        [
          id,
          organizationId,
          provider.workspaceId ?? context.workspaceId,
          Number(numbered.rows[0]?.last ?? 0) + 1,
          service.id,
          provider.id,
          customerId,
          input.customerName,
          phone,
          input.partySize,
          new Date(start).toISOString(),
          new Date(start + service.durationMinutes * MINUTE).toISOString(),
          quote.total,
          (online && !settings.autoConfirm) || due > 0 ? "pending" : "confirmed",
          context.source,
          online ? null : clean(input.notes),
          online ? clean(input.customerNotes ?? input.notes) : null,
          randomBytes(24).toString("base64url"),
          context.userId,
          quote.optionId,
          quote.optionName,
          JSON.stringify(quote.addons),
          quote.subtotal,
          quote.discount,
          quote.coupon?.id ?? null,
          quote.coupon?.code ?? null,
          quote.gift?.id ?? null,
          quote.giftAmount,
          quote.customerPlanId,
          quote.loyaltyPoints,
          quote.loyaltyDiscount,
          // Nothing left to pay (a package, a gift card or points covered it): it is paid.
          quote.total === 0 && quote.subtotal > 0 ? "paid" : "unpaid",
          context.seriesId ?? null,
          due,
          due > 0
            ? new Date(this.now().getTime() + PAYMENT_HOLD_MINUTES * MINUTE).toISOString()
            : null,
          quote.promotion?.id ?? null,
          quote.promotion?.name ?? null,
          quote.promotionDiscount,
        ]
      )
      // Whoever was waiting for a time that day has one now.
      if (phone) await this.closeWaiting(organizationId, whole.id, dayOf(start), phone)
      if (!(online && !settings.autoConfirm) && due === 0) {
        this.after(() => this.hooks.confirmed?.(organizationId, id), "confirmation", id)
      }
      this.tell({
        kind: "created",
        organizationId,
        bookingId: id,
        source: online ? "online" : "staff",
      })
      return this.getBooking(organizationId, id)
    })
  }

  // A booking that repeats: the same visit every so many weeks, a number of times. Each visit is
  // a booking of its own, made the ordinary way, so each keeps to the free times -- a week where
  // the time is taken is left out and reported, and the rest are still made. A coupon, a gift
  // card and points apply to the first visit only (they are one-off by nature); a package pays
  // for every visit it still has room for.
  async createSeries(
    organizationId: string,
    input: CreateInput & { everyWeeks: number; count: number },
    context: { userId: string | null; workspaceId: string | null }
  ): Promise<{
    seriesId: string
    created: BookingView[]
    skipped: Array<{ startsAt: string; code: string }>
  }> {
    const seriesId = randomUUID()
    const first = new Date(input.startsAt).getTime()
    const created: BookingView[] = []
    const skipped: Array<{ startsAt: string; code: string }> = []
    for (let index = 0; index < input.count; index += 1) {
      const startsAt = new Date(first + index * input.everyWeeks * 7 * DAY_MS).toISOString()
      try {
        created.push(
          await this.createBooking(
            organizationId,
            {
              ...input,
              startsAt,
              // Keep the provider the first visit got, so the series stays with one person.
              providerId: created[0]?.providerId ?? input.providerId,
              couponCode: index === 0 ? input.couponCode : null,
              giftCode: index === 0 ? input.giftCode : null,
              redeemPoints: index === 0 ? input.redeemPoints : null,
            },
            { source: "staff", ...context, seriesId }
          )
        )
      } catch (error) {
        // The first visit failing is the whole request failing; a later one is only left out.
        if (index === 0 || !(error instanceof IdentityError)) throw error
        skipped.push({ startsAt, code: error.code })
      }
    }
    return { seriesId, created, skipped }
  }

  // Cancels what is still to come of a series: the visits not yet started and not yet finished.
  async cancelSeries(organizationId: string, seriesId: string): Promise<{ cancelled: number }> {
    const rows = await this.db.query<Row>(
      `SELECT id, status, starts_at FROM bookings WHERE organization_id = $1 AND series_id = $2`,
      [organizationId, seriesId]
    )
    const now = this.now().getTime()
    let cancelled = 0
    for (const row of rows.rows) {
      const open = row.status === "pending" || row.status === "confirmed"
      if (!open || ms(row.starts_at) <= now) continue
      await this.setStatus(organizationId, String(row.id), "cancelled", { by: "staff" })
      cancelled += 1
    }
    return { cancelled }
  }

  // ---- The waiting list ----

  async listWaitlist(organizationId: string): Promise<WaitlistView[]> {
    const [entries, services, providers] = await Promise.all([
      // Only the days still to come: a day that has passed is no longer waited for.
      this.db.query<Row>(
        `SELECT w.* FROM booking_waitlist w
          WHERE w.organization_id = $1 AND w.status = 'waiting' AND w.preferred_date >= $2::date
          ORDER BY w.preferred_date ASC, w.created_at ASC LIMIT 300`,
        [organizationId, dayOf(this.now().getTime())]
      ),
      this.listServices(organizationId),
      this.listProviders(organizationId),
    ])
    const today = dayOf(this.now().getTime())
    const views: WaitlistView[] = []
    // The free times of one service on one day are worked out once, however many wait for it.
    const open = new Map<string, string | null>()
    for (const row of entries.rows) {
      // A date column arrives as the server's own midnight of that day: read with the server's
      // own clock it is the day that was written, wherever the server is.
      const kept = row.preferred_date
      const day =
        kept instanceof Date
          ? `${kept.getFullYear()}-${String(kept.getMonth() + 1).padStart(2, "0")}-${String(kept.getDate()).padStart(2, "0")}`
          : String(kept).slice(0, 10)
      const service = services.find((entry) => entry.id === row.service_id)
      const providerId = text(row.provider_id)
      const key = `${String(row.service_id)}:${providerId ?? ""}:${day}`
      if (!open.has(key)) {
        const slots =
          service && day >= today
            ? (
                await this.availability(
                  organizationId,
                  { serviceId: service.id, date: day, providerId: providerId ?? undefined },
                  { online: false }
                )
              ).slots
            : []
        open.set(key, slots[0]?.startsAt ?? null)
      }
      views.push({
        id: String(row.id),
        serviceId: String(row.service_id),
        serviceName: service?.name ?? "",
        providerId,
        providerName: providers.find((entry) => entry.id === providerId)?.name ?? null,
        customerName: String(row.customer_name),
        customerPhone: text(row.customer_phone),
        preferredDate: day,
        note: text(row.note),
        status: "waiting",
        source: row.source === "online" ? "online" : "staff",
        createdAt: iso(row.created_at),
        openTime: open.get(key) ?? null,
      })
    }
    return views
  }

  async addToWaitlist(
    organizationId: string,
    input: {
      serviceId: string
      providerId?: string | null
      customerName: string
      customerPhone?: string | null
      preferredDate: string
      note?: string | null
    },
    source: "staff" | "online"
  ): Promise<{ id: string }> {
    const service = await this.service(organizationId, input.serviceId)
    if (source === "online" && (service.visibility !== "published" || !service.isActive)) {
      throw BOOKING_ERRORS.notFound("Service")
    }
    if (input.preferredDate < dayOf(this.now().getTime())) {
      throw BOOKING_ERRORS.invalid("BOOKING_DAY_PASSED", "That day has passed.")
    }
    // A provider that is not this business's own is no provider to wait for.
    if (input.providerId) await this.provider(organizationId, input.providerId)
    const phone = clean(input.customerPhone)
    // Asking twice for the same service and day keeps one place, not two.
    const same = await this.db.query<Row>(
      `SELECT id, customer_phone FROM booking_waitlist
        WHERE organization_id = $1 AND service_id = $2 AND preferred_date = $3
          AND status = 'waiting'`,
      [organizationId, service.id, input.preferredDate]
    )
    const existing = same.rows.find((row) => phone !== null && row.customer_phone === phone)
    if (existing) return { id: String(existing.id) }
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO booking_waitlist
         (id, organization_id, service_id, provider_id, customer_name, customer_phone,
          preferred_date, note, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        organizationId,
        service.id,
        input.providerId ?? null,
        input.customerName,
        phone,
        input.preferredDate,
        clean(input.note),
        source,
      ]
    )
    this.tell({ kind: "waitlisted", organizationId, entryId: id, source })
    return { id }
  }

  // A person waiting for a service on a day who now has a booking for it is off the list.
  private async closeWaiting(
    organizationId: string,
    serviceId: string,
    day: string,
    phone: string
  ) {
    const key = phone.replace(/\D/g, "").slice(-9)
    if (!key) return
    const waiting = await this.db.query<Row>(
      `SELECT id, customer_phone FROM booking_waitlist
        WHERE organization_id = $1 AND service_id = $2 AND preferred_date = $3::date
          AND status = 'waiting'`,
      [organizationId, serviceId, day]
    )
    for (const row of waiting.rows) {
      if (
        String(row.customer_phone ?? "")
          .replace(/\D/g, "")
          .slice(-9) !== key
      ) {
        continue
      }
      await this.db.query(`UPDATE booking_waitlist SET status = 'booked' WHERE id = $1`, [row.id])
      this.tell({
        kind: "waitlist_closed",
        organizationId,
        entryId: String(row.id),
        status: "booked",
      })
    }
  }

  // Off the list: given a booking, or taken off.
  async closeWaitlist(
    organizationId: string,
    id: string,
    status: "booked" | "removed"
  ): Promise<void> {
    const result = await this.db.query(
      `UPDATE booking_waitlist SET status = $3
        WHERE organization_id = $1 AND id = $2 AND status = 'waiting' RETURNING id`,
      [organizationId, id, status]
    )
    if (result.rows.length === 0) throw BOOKING_ERRORS.notFound("Waiting list entry")
    this.tell({ kind: "waitlist_closed", organizationId, entryId: id, status })
  }

  async publicJoinWaitlist(
    slug: string,
    input: {
      serviceId: string
      providerId?: string | null
      customerName: string
      customerPhone: string
      preferredDate: string
    }
  ) {
    const { organizationId } = await this.organizationBySlug(slug)
    await this.appIsOn(organizationId)
    return this.addToWaitlist(organizationId, input, "online")
  }

  // What a booking uses up, in the shape `extras.take` and `extras.release` read.
  private usedBy(id: string, customerId: string | null, partySize: number, quote: Quote): Row {
    return {
      id,
      customer_id: customerId,
      party_size: partySize,
      customer_plan_id: quote.customerPlanId,
      gift_card_id: quote.gift?.id ?? null,
      gift_amount: quote.giftAmount,
      loyalty_points: quote.loyaltyPoints,
      coupon_id: quote.coupon?.id ?? null,
    }
  }

  // The price of a booking before it is made, for the booking window and the public page.
  async quoteBooking(
    organizationId: string,
    input: {
      serviceId: string
      partySize: number
      optionId?: string | null
      addonIds?: string[]
      couponCode?: string | null
      giftCode?: string | null
      customerPlanId?: string | null
      redeemPoints?: number | null
      customerId?: string | null
      customerPhone?: string | null
      date?: string | null
    },
    options: { online: boolean }
  ): Promise<Quote> {
    const service = await this.service(organizationId, input.serviceId)
    return this.extras.quote(organizationId, {
      service,
      partySize: input.partySize,
      optionId: input.optionId,
      addonIds: input.addonIds,
      couponCode: input.couponCode,
      giftCode: input.giftCode,
      customerPlanId: options.online ? null : input.customerPlanId,
      redeemPoints: options.online ? null : input.redeemPoints,
      customerId: input.customerId,
      customerPhone: clean(input.customerPhone),
      day: input.date ?? dayOf(this.now().getTime()),
    })
  }

  // The business's customers whose name or mobile holds what was typed (the cashier's picker).
  async searchCustomers(organizationId: string, query: string) {
    const needle = query.trim().toLowerCase()
    if (needle.length < 2) return []
    const found = await this.db.query<Row>(
      `SELECT id, name, phone FROM customers
        WHERE organization_id = $1 AND deleted_at IS NULL
          AND (lower(name) LIKE $2 OR phone LIKE $2)
        ORDER BY name LIMIT 8`,
      [organizationId, `%${needle.replace(/[%_]/g, "")}%`]
    )
    return found.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name ?? ""),
      phone: text(row.phone),
    }))
  }

  // What the staff need to know about a customer while booking: their packages and points.
  async lookupCustomer(organizationId: string, phone: string) {
    const typed = phone.trim()
    const found = await this.db.query<Row>(
      `SELECT id, name FROM customers
        WHERE organization_id = $1 AND phone = $2 AND deleted_at IS NULL LIMIT 1`,
      [organizationId, typed]
    )
    const customer = found.rows[0]
    const customerId = customer ? String(customer.id) : null
    const plans = (
      await this.extras.listCustomerPlans(organizationId, { phone: typed, customerId })
    ).filter((plan) => plan.usable)
    return {
      customerId,
      name: customer ? String(customer.name) : null,
      points: customerId ? await this.extras.pointsOf(organizationId, customerId) : 0,
      plans,
    }
  }

  async rescheduleBooking(
    organizationId: string,
    id: string,
    input: { startsAt: string; providerId?: string | null; force: boolean }
  ): Promise<BookingView> {
    return this.locked(organizationId, async () => {
      const row = await this.bookingRow(organizationId, id)
      if (row.status === "cancelled" || row.status === "completed") {
        throw BOOKING_ERRORS.conflict(
          "BOOKING_NOT_OPEN",
          "A finished or cancelled booking cannot be moved."
        )
      }
      const service = this.sized(
        await this.service(organizationId, String(row.service_id), true),
        text(row.option_id),
        parseJsonList<{ id: string }>(row.addons).map((addon) => addon.id)
      )
      const start = Math.floor(new Date(input.startsAt).getTime() / MINUTE) * MINUTE
      const provider = await this.chooseProvider(
        organizationId,
        service,
        start,
        {
          providerId: input.providerId ?? String(row.provider_id),
          partySize: Number(row.party_size),
          force: input.force,
          own: String(row.provider_id),
        },
        id
      )
      // A package pays for a visit inside its own dates only.
      if (row.customer_plan_id && dayOf(start) !== dayOf(ms(row.starts_at))) {
        await this.extras.planCovers(organizationId, String(row.customer_plan_id), dayOf(start))
      }
      const moved = start !== ms(row.starts_at)
      // A new time is a new visit to be reminded of, and a no-show given a new time is a booking
      // again.
      await this.db.query(
        `UPDATE bookings SET starts_at = $3, ends_at = $4, provider_id = $5, updated_at = now(),
                reminder_sent_at = CASE WHEN $6::boolean THEN NULL ELSE reminder_sent_at END,
                reminder_tries = CASE WHEN $6::boolean THEN 0 ELSE reminder_tries END,
                status = CASE WHEN status = 'no_show' THEN 'confirmed' ELSE status END
          WHERE organization_id = $1 AND id = $2`,
        [
          organizationId,
          id,
          new Date(start).toISOString(),
          new Date(start + service.durationMinutes * MINUTE).toISOString(),
          provider.id,
          moved,
        ]
      )
      this.tell({ kind: "rescheduled", organizationId, bookingId: id })
      return this.getBooking(organizationId, id)
    })
  }

  async setStatus(
    organizationId: string,
    id: string,
    status: BookingStatus,
    options: { reason?: string | null; by: "staff" | "customer"; userId?: string | null }
  ): Promise<BookingView> {
    const changed = await this.locked(organizationId, () =>
      this.changeStatus(organizationId, id, status, options)
    )
    if (changed && status === "completed") {
      // Once the completion is saved: waited for, so the answer already carries the invoice --
      // but never allowed to undo the completion if the invoice cannot be issued.
      await this.hooks
        .completed?.(organizationId, id, options.userId ?? null)
        .catch((error: unknown) =>
          console.error("booking.invoice_failed", { bookingId: id, error })
        )
    }
    return this.getBooking(organizationId, id)
  }

  // The change itself, read and written under the business's lock: two requests for the same
  // change find it done by the first, so nothing is given back or taken twice.
  private async changeStatus(
    organizationId: string,
    id: string,
    status: BookingStatus,
    options: { reason?: string | null; by: "staff" | "customer"; userId?: string | null }
  ): Promise<boolean> {
    const row = await this.bookingRow(organizationId, id)
    const current = row.status as BookingStatus
    if (current === status) return false
    const start = ms(row.starts_at)
    // A cancelled booking can only be brought back, not marked as attended or missed.
    if (current === "cancelled" && status !== "pending" && status !== "confirmed") {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_RESTORE_FIRST",
        "A cancelled booking has to be restored first."
      )
    }
    // A visit is attended or missed on its day, not before it.
    if (
      (status === "completed" || status === "no_show") &&
      dayOf(start) > dayOf(this.now().getTime())
    ) {
      throw BOOKING_ERRORS.conflict("BOOKING_NOT_YET", "This booking's day has not come yet.")
    }
    // A finished visit with a tax invoice stays finished: the invoice is undone by a return.
    if (current === "completed" && row.invoice_id) {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_INVOICED",
        "This visit has an invoice. Return the invoice instead."
      )
    }
    // Bringing a cancelled booking back must find its time still free.
    if (current === "cancelled") {
      const service = this.sized(
        await this.service(organizationId, String(row.service_id), true),
        text(row.option_id),
        parseJsonList<{ id: string }>(row.addons).map((addon) => addon.id)
      )
      const provider = await this.provider(organizationId, String(row.provider_id))
      const context = await this.dayContext(organizationId, start, start + DAY_MS, id)
      const left = this.placesLeft(context, provider, service, start, { withinHours: false })
      if (left < Number(row.party_size)) {
        throw BOOKING_ERRORS.conflict("BOOKING_TIME_TAKEN", "That time is no longer available.")
      }
      if (row.customer_plan_id) {
        await this.extras.planCovers(organizationId, String(row.customer_plan_id), dayOf(start))
      }
      // ...and takes again what it used: the package visit, the gift card amount, the points.
      await this.extras.take(organizationId, row)
    }
    // A cancelled booking gives back what it used.
    if (status === "cancelled") await this.extras.release(organizationId, row)

    // A finished visit earns the customer points and the provider their share. Leaving
    // "completed" takes both back.
    let earned = Number(row.loyalty_earned ?? 0)
    let commission = Number(row.commission_amount ?? 0)
    if (current === "completed") {
      await this.extras.unearn(organizationId, row)
      earned = 0
      commission = 0
    }
    if (status === "completed") {
      earned = await this.extras.earn(organizationId, row)
      const provider = (await this.listProviders(organizationId)).find(
        (entry) => entry.id === row.provider_id
      )
      // On what the visit was sold for, after its discount.
      const sold = Number(row.subtotal ?? row.price) - Number(row.discount ?? 0)
      commission = Math.round(sold * (provider?.commissionRate ?? 0)) / 100
    }
    // A booking brought back is no longer waiting on the clock of its first payment hold. When
    // it was finished is kept (the review message goes a while after it).
    await this.db.query(
      `UPDATE bookings SET status = $3, cancel_reason = $4, cancelled_by = $5,
              loyalty_earned = $6, commission_amount = $7, updated_at = now(),
              payment_expires_at = CASE WHEN $8::boolean THEN NULL ELSE payment_expires_at END,
              completed_at = CASE WHEN $9::boolean THEN now() ELSE NULL END
        WHERE organization_id = $1 AND id = $2`,
      [
        organizationId,
        id,
        status,
        status === "cancelled" ? clean(options.reason) : null,
        status === "cancelled" ? options.by : null,
        earned,
        commission,
        current === "cancelled",
        status === "completed",
      ]
    )
    if (status === "confirmed") {
      this.after(() => this.hooks.confirmed?.(organizationId, id), "confirmation", id)
    }
    this.tell({
      kind: "status",
      organizationId,
      bookingId: id,
      from: current,
      to: status,
      by: options.by,
    })
    return true
  }

  async setPayment(
    organizationId: string,
    id: string,
    input: { paid: boolean; method?: string | null }
  ): Promise<BookingView> {
    await this.bookingRow(organizationId, id)
    await this.db.query(
      `UPDATE bookings SET payment_status = $3, payment_method = $4, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, input.paid ? "paid" : "unpaid", input.paid ? clean(input.method) : null]
    )
    return this.getBooking(organizationId, id)
  }

  async setNotes(organizationId: string, id: string, notes: string | null): Promise<BookingView> {
    await this.bookingRow(organizationId, id)
    await this.db.query(
      `UPDATE bookings SET notes = $3, updated_at = now() WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, clean(notes)]
    )
    return this.getBooking(organizationId, id)
  }

  // Asks for a booking's whole price online after the fact (a booking the staff made, or one
  // that was never paid): the customer's own booking page then takes the payment. Unlike a
  // booking made online, it is not let go when unpaid -- the staff made it, and it stands.
  async requestPayment(organizationId: string, id: string): Promise<BookingView> {
    const settings = await this.getSettings(organizationId)
    if (!settings.moyasarPublishableKey || !settings.moyasarSecretSet) {
      throw BOOKING_ERRORS.conflict("BOOKING_PAYMENT_NOT_SET_UP", "Online payment is not set up.")
    }
    return this.locked(organizationId, async () => {
      const row = await this.bookingRow(organizationId, id)
      if (row.status !== "pending" && row.status !== "confirmed") {
        throw BOOKING_ERRORS.conflict("BOOKING_NOT_OPEN", "Only an open booking can be paid for.")
      }
      if (
        Number(row.price) <= 0 ||
        row.payment_status === "paid" ||
        Number(row.paid_online ?? 0) > 0
      ) {
        throw BOOKING_ERRORS.conflict(
          "BOOKING_PAYMENT_NOT_DUE",
          "This booking has nothing left to pay."
        )
      }
      await this.db.query(
        `UPDATE bookings SET payment_due = price, payment_expires_at = NULL, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, id]
      )
      return this.getBooking(organizationId, id)
    })
  }

  // ---- Overview ----

  async overview(organizationId: string, range: { from: string; to: string }) {
    const bookings = await this.listBookings(organizationId, range)
    const live = bookings.filter((booking) => booking.status !== "cancelled")
    const count = (status: BookingStatus) =>
      bookings.filter((booking) => booking.status === status).length
    const sum = (list: BookingView[]) => list.reduce((total, booking) => total + booking.price, 0)
    const group = <K extends string>(key: (booking: BookingView) => K) => {
      const groups = new Map<K, BookingView[]>()
      for (const booking of live) {
        groups.set(key(booking), [...(groups.get(key(booking)) ?? []), booking])
      }
      return groups
    }
    const minutes = (list: BookingView[]) =>
      list.reduce(
        (total, booking) => total + (ms(booking.endsAt) - ms(booking.startsAt)) / MINUTE,
        0
      )
    const today = dayOf(this.now().getTime())
    const todays = (await this.listBookings(organizationId, { from: today, to: today })).filter(
      (booking) => booking.status !== "cancelled"
    )
    const hours = new Array<number>(24).fill(0)
    for (const booking of live) hours[Math.floor(minuteOfDay(ms(booking.startsAt)) / 60)] += 1

    // How full the working time was: the minutes booked against the minutes the people who work
    // were there to be booked (their weekly hours on each day of the period, less their time
    // off). Worked out for a quarter of a year at most.
    const from = dayStart(range.from)
    const to = dayStart(range.to) + DAY_MS
    const working = new Map<string, number>()
    if (to - from <= 93 * DAY_MS) {
      const [everyone, off] = await Promise.all([
        this.listProviders(organizationId),
        this.db.query<Row>(
          `SELECT provider_id, starts_at, ends_at FROM booking_time_off
            WHERE organization_id = $1 AND starts_at < $3 AND ends_at > $2`,
          [organizationId, new Date(from).toISOString(), new Date(to).toISOString()]
        ),
      ])
      for (const provider of everyone.filter((entry) => entry.isActive)) {
        let total = 0
        for (let day = from; day < to; day += DAY_MS) {
          for (const period of provider.hours.filter(
            (entry) => entry.weekday === weekdayOf(dayOf(day))
          )) {
            const start = day + period.startMinute * MINUTE
            const end = day + period.endMinute * MINUTE
            let away = 0
            for (const entry of off.rows) {
              if (entry.provider_id !== null && String(entry.provider_id) !== provider.id) continue
              away += Math.max(
                0,
                Math.min(end, ms(entry.ends_at)) - Math.max(start, ms(entry.starts_at))
              )
            }
            total += Math.max(0, end - start - away) / MINUTE
          }
        }
        working.set(provider.id, total)
      }
    }
    const workingMinutes = [...working.values()].reduce((total, value) => total + value, 0)
    const bookedMinutes = Math.round(minutes(live))
    const share = (booked: number, open: number) =>
      open > 0 ? Math.min(1, Math.round((booked / open) * 1000) / 1000) : null

    // Who came for the first time and who came back: a person is "new" when nothing of theirs
    // stands before the period.
    // By their number first (the same person however it was typed), else by their entry.
    const person = (customerId: unknown, phone: unknown) => {
      const digits = String(phone ?? "")
        .replace(/\D/g, "")
        .slice(-9)
      if (digits.length >= 8) return `p:${digits}`
      return customerId ? `c:${String(customerId)}` : null
    }
    const people = new Set<string>()
    for (const booking of live) {
      const key = person(booking.customerId, booking.customerPhone)
      if (key) people.add(key)
    }
    const earlier = new Set<string>()
    if (people.size > 0) {
      const before = await this.db.query<Row>(
        `SELECT DISTINCT customer_id, customer_phone FROM bookings
          WHERE organization_id = $1 AND starts_at < $2 AND status <> 'cancelled'`,
        [organizationId, new Date(from).toISOString()]
      )
      for (const row of before.rows) {
        const key = person(row.customer_id, row.customer_phone)
        if (key) earlier.add(key)
      }
    }
    const returning = [...people].filter((key) => earlier.has(key)).length

    return {
      range,
      totals: {
        bookings: bookings.length,
        // The working time that was booked (null when nobody's hours are set).
        bookedMinutes,
        workingMinutes: Math.round(workingMinutes),
        occupancy: share(bookedMinutes, workingMinutes),
        newCustomers: people.size - returning,
        returningCustomers: returning,
        pending: count("pending"),
        confirmed: count("confirmed"),
        completed: count("completed"),
        cancelled: count("cancelled"),
        noShow: count("no_show"),
        online: bookings.filter((booking) => booking.source === "online").length,
        // What finished visits were worth, what is still to come, and what was collected.
        revenue: sum(bookings.filter((booking) => booking.status === "completed")),
        expected: sum(
          bookings.filter(
            (booking) => booking.status === "confirmed" || booking.status === "pending"
          )
        ),
        collected: sum(live.filter((booking) => booking.paymentStatus === "paid")),
        // Taken off prices by coupons and points, and what providers earned on finished visits.
        discounts: live.reduce(
          (total, booking) =>
            total + (booking.customerPlanId ? 0 : booking.discount) + booking.loyaltyDiscount,
          0
        ),
        commissions: live.reduce((total, booking) => total + booking.commissionAmount, 0),
      },
      services: [...group((booking) => booking.serviceId).values()]
        .map((list) => ({ name: list[0].serviceName, bookings: list.length, value: sum(list) }))
        .sort((a, b) => b.bookings - a.bookings)
        .slice(0, 8),
      providers: [...group((booking) => booking.providerId).values()]
        .map((list) => ({
          name: list[0].providerName,
          bookings: list.length,
          bookedMinutes: Math.round(minutes(list)),
          occupancy: share(minutes(list), working.get(list[0].providerId) ?? 0),
          value: sum(list),
          commission: list.reduce((total, booking) => total + booking.commissionAmount, 0),
        }))
        .sort((a, b) => b.bookings - a.bookings),
      // Bookings by the hour they start, on the business's clock.
      hours,
      today: todays,
    }
  }

  // ---- The public booking page ----

  private async organizationBySlug(slug: string) {
    const result = await this.db.query<Row>(`SELECT * FROM booking_settings WHERE slug = $1`, [
      slug.trim().toLowerCase(),
    ])
    const row = result.rows[0]
    if (!row || row.online_enabled !== true) throw BOOKING_ERRORS.notFound("Booking page")
    return { organizationId: String(row.organization_id), settings: mapSettings(row) }
  }

  // Whether the organization still has the Booking app: a lapsed subscription closes the page.
  private async appIsOn(organizationId: string): Promise<{ name: string; logoUrl: string | null }> {
    const result = await this.db.query<Row>(
      `SELECT name, logo_url, settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const row = result.rows[0]
    const settings = (
      typeof row?.settings === "string" ? JSON.parse(row.settings) : (row?.settings ?? {})
    ) as Record<string, unknown>
    const trialEnd =
      typeof settings.bookingTrialEndsAt === "string" ? settings.bookingTrialEndsAt : null
    const lapsed = trialEnd !== null && new Date(trialEnd).getTime() <= this.now().getTime()
    if (!row || settings.bookingEnabled !== true || lapsed) {
      throw BOOKING_ERRORS.notFound("Booking page")
    }
    return { name: String(row.name), logoUrl: text(row.logo_url) }
  }

  async publicPage(slug: string) {
    const { organizationId, settings } = await this.organizationBySlug(slug)
    const organization = await this.appIsOn(organizationId)
    const [services, providers] = await Promise.all([
      this.listServices(organizationId),
      this.listProviders(organizationId),
    ])
    const active = providers.filter((provider) => provider.isActive)
    // The offers still to come, so a service wears its offer before a day is chosen.
    const offers = await this.extras.openPromotions(organizationId)
    const today = dayOf(this.now().getTime())
    const offerOf = (service: { id: string; price: number; options: Array<{ price: number }> }) => {
      const price =
        service.options.length > 0
          ? Math.min(...service.options.map((option) => option.price))
          : service.price
      const shown = shownPromotion(offers, service.id, price, today)
      return shown
        ? {
            name: shown.name,
            kind: shown.kind,
            value: shown.value,
            daysOfWeek: shown.daysOfWeek,
            endsOn: shown.endsOn,
          }
        : null
    }
    return {
      name: settings.displayName ?? organization.name,
      logoUrl: settings.logoUrl ?? organization.logoUrl,
      coverUrl: settings.coverUrl,
      tagline: settings.tagline,
      accentColor: settings.accentColor,
      instagramUrl: settings.instagramUrl,
      mapUrl: settings.mapUrl,
      gallery: settings.gallery,
      description: settings.description,
      phone: settings.phone,
      address: settings.address,
      advanceDays: settings.advanceDays,
      cancellationAllowed: settings.cancellationAllowed,
      cancellationDeadlineMinutes: settings.cancellationDeadlineMinutes,
      autoConfirm: settings.autoConfirm,
      services: services
        .filter((service) => service.isActive && service.visibility === "published")
        // A service nobody provides cannot be booked, so it is not shown.
        .filter((service) => active.some((provider) => provider.serviceIds.includes(service.id)))
        .map((service) => ({
          id: service.id,
          name: service.name,
          description: service.description,
          category: service.category,
          imageUrl: service.imageUrl,
          durationMinutes: service.durationMinutes,
          price: service.price,
          capacity: service.capacity,
          options: service.options,
          addons: service.addons,
          offer: offerOf(service),
          providerIds: active
            .filter((provider) => provider.serviceIds.includes(service.id))
            .map((provider) => provider.id),
        })),
      providers: active.map((provider) => ({
        id: provider.id,
        name: provider.name,
        title: provider.title,
        imageUrl: provider.imageUrl,
      })),
      reviews: settings.reviewsEnabled ? await this.extras.publicReviews(organizationId) : null,
    }
  }

  async publicQuote(
    slug: string,
    input: {
      serviceId: string
      partySize: number
      optionId?: string | null
      addonIds?: string[]
      couponCode?: string | null
      giftCode?: string | null
      customerPhone?: string | null
      date?: string | null
    }
  ) {
    const { organizationId } = await this.organizationBySlug(slug)
    await this.appIsOn(organizationId)
    return this.quoteBooking(organizationId, input, { online: true })
  }

  async publicAvailability(
    slug: string,
    query: {
      serviceId: string
      date: string
      providerId?: string
      partySize?: number
      optionId?: string
      addonIds?: string[]
    }
  ) {
    const { organizationId } = await this.organizationBySlug(slug)
    await this.appIsOn(organizationId)
    const service = await this.service(organizationId, query.serviceId)
    if (service.visibility !== "published") throw BOOKING_ERRORS.notFound("Service")
    return this.availability(
      organizationId,
      {
        serviceId: query.serviceId,
        date: query.date,
        providerId: query.providerId,
        partySize: query.partySize,
        optionId: query.optionId,
        addonIds: query.addonIds,
      },
      { online: true }
    )
  }

  // What the customer sees of their own booking.
  private async publicView(row: Row) {
    const organizationId = String(row.organization_id)
    const [booking] = await this.views(organizationId, [row])
    const settings = await this.getSettings(organizationId)
    const organization = await this.db.query<Row>(
      `SELECT name, logo_url FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const open = booking.status === "pending" || booking.status === "confirmed"
    const deadline = ms(booking.startsAt) - settings.cancellationDeadlineMinutes * MINUTE
    return {
      number: booking.number,
      status: booking.status,
      serviceName: booking.serviceName,
      // Nobody named when the customer left the choice open: it is decided on arrival.
      providerName: booking.providerUnchosen ? null : booking.providerName,
      customerName: booking.customerName,
      // For "book this again" on the customer's account.
      serviceId: booking.serviceId,
      partySize: booking.partySize,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      price: booking.price,
      optionName: booking.optionName,
      addons: booking.addons.map((addon) => addon.name),
      subtotal: booking.subtotal,
      // Everything taken off the price, whatever took it off.
      reduction: Math.max(0, Math.round((booking.subtotal - booking.price) * 100) / 100),
      // Still to be paid online for the booking to stand: the amount, and what Moyasar's form
      // needs to take it. Gone once paid, cancelled or out of time.
      payment:
        booking.paymentDue > 0 &&
        booking.paidOnline === 0 &&
        // Waiting to be paid for (booked online), or asked to pay afterwards by the staff.
        (booking.status === "pending" || booking.status === "confirmed") &&
        settings.moyasarPublishableKey &&
        (!booking.paymentExpiresAt || ms(booking.paymentExpiresAt) > this.now().getTime())
          ? {
              amount: booking.paymentDue,
              publishableKey: settings.moyasarPublishableKey,
              bookingId: booking.id,
              expiresAt: booking.paymentExpiresAt,
              full: booking.paymentDue >= booking.price,
            }
          : null,
      paidOnline: Math.round((booking.paidOnline - booking.refundedOnline) * 100) / 100,
      refundedOnline: booking.refundedOnline,
      // A finished visit can be reviewed, where the business takes reviews.
      canReview: booking.status === "completed" && settings.reviewsEnabled,
      review: await this.extras.reviewOf(booking.id),
      business: {
        name: settings.displayName ?? String(organization.rows[0]?.name ?? ""),
        logoUrl: text(organization.rows[0]?.logo_url),
        phone: settings.phone,
        address: settings.address,
        slug: settings.slug,
        accentColor: settings.accentColor,
        // Where the business is, for "directions" beside the booking.
        mapUrl: settings.mapUrl,
      },
      canCancel: open && settings.cancellationAllowed && this.now().getTime() <= deadline,
      // Too late (or not allowed) to cancel online, and the visit is still to come: the customer
      // can ask, and the staff answer.
      cancelRequest: booking.cancelRequest,
      canRequestCancel:
        open &&
        !(settings.cancellationAllowed && this.now().getTime() <= deadline) &&
        ms(booking.startsAt) > this.now().getTime() &&
        booking.cancelRequest === null,
      // Moving it to another time follows the same rule as cancelling it.
      canMove: open && settings.cancellationAllowed && this.now().getTime() <= deadline,
      cancelDeadline: new Date(deadline).toISOString(),
    }
  }

  // The times a customer can move their own booking to on a day: the page's own free times for
  // the same service, as long as this booking is (its option and add-ons), with the time it
  // holds now counted as free.
  async publicMoveTimes(token: string, date: string) {
    const row = await this.rowByToken(token)
    return this.availability(
      String(row.organization_id),
      {
        serviceId: String(row.service_id),
        date,
        // The person they chose stays theirs; when they left it open, anyone free will do.
        providerId: row.provider_unchosen === true ? undefined : String(row.provider_id),
        partySize: Number(row.party_size),
        ignoreBookingId: String(row.id),
        optionId: text(row.option_id) ?? undefined,
        addonIds: parseJsonList<{ id: string }>(row.addons).map((addon) => addon.id),
      },
      { online: true }
    )
  }

  // The customer moves their own booking, from its link: only while it can still be cancelled
  // online, and only to a time the page offers.
  async publicMove(token: string, startsAt: string) {
    const row = await this.rowByToken(token)
    const view = await this.publicView(row)
    if (!view.canMove) {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_MOVE_CLOSED",
        "This booking can no longer be moved online."
      )
    }
    const start = Math.floor(new Date(startsAt).getTime() / MINUTE) * MINUTE
    const day = await this.publicMoveTimes(token, dayOf(start))
    const slot = day.slots.find((entry) => new Date(entry.startsAt).getTime() === start)
    if (!slot) {
      throw BOOKING_ERRORS.conflict("BOOKING_TIME_TAKEN", "That time is no longer available.")
    }
    await this.rescheduleBooking(String(row.organization_id), String(row.id), {
      startsAt: new Date(start).toISOString(),
      // With the choice left open, whoever is free at the new time takes it.
      providerId: row.provider_unchosen === true ? slot.providerIds[0] : null,
      force: false,
    })
    return this.publicView(await this.rowByToken(token))
  }

  // Which of the coming days have a free time for a service, so the page can show the days worth
  // opening and go straight to the first one. Three weeks at a time.
  async publicOpenDays(
    slug: string,
    query: {
      serviceId: string
      from?: string
      providerId?: string
      partySize?: number
      optionId?: string
      addonIds?: string[]
    }
  ) {
    const { organizationId, settings } = await this.organizationBySlug(slug)
    await this.appIsOn(organizationId)
    const service = await this.service(organizationId, query.serviceId)
    if (service.visibility !== "published") throw BOOKING_ERRORS.notFound("Service")
    const today = dayStart(dayOf(this.now().getTime()))
    const last = today + settings.advanceDays * DAY_MS
    const first = Math.max(today, query.from ? dayStart(query.from) : today)
    const days: Array<{ date: string; times: number; first: string | null }> = []
    for (let at = first; at <= last && days.length < 21; at += DAY_MS) {
      const date = dayOf(at)
      const { slots } = await this.availability(
        organizationId,
        {
          serviceId: query.serviceId,
          date,
          providerId: query.providerId,
          partySize: query.partySize,
          optionId: query.optionId,
          addonIds: query.addonIds,
        },
        { online: true }
      )
      days.push({ date, times: slots.length, first: slots[0]?.time ?? null })
    }
    return { days }
  }

  async publicCreate(
    slug: string,
    input: {
      serviceId: string
      providerId?: string | null
      startsAt: string
      customerName: string
      customerPhone: string
      partySize: number
      notes?: string | null
      optionId?: string | null
      addonIds?: string[]
      couponCode?: string | null
      giftCode?: string | null
    }
  ) {
    const { organizationId } = await this.organizationBySlug(slug)
    await this.appIsOn(organizationId)
    const booking = await this.createBooking(
      organizationId,
      {
        serviceId: input.serviceId,
        providerId: input.providerId ?? null,
        startsAt: input.startsAt,
        customerId: null,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        partySize: input.partySize,
        notes: input.notes ?? null,
        force: false,
        optionId: input.optionId ?? null,
        addonIds: input.addonIds ?? [],
        couponCode: input.couponCode ?? null,
        giftCode: input.giftCode ?? null,
        customerPlanId: null,
        redeemPoints: null,
      },
      { source: "online", userId: null, workspaceId: null }
    )
    if (!input.providerId) {
      await this.db.query(
        `UPDATE bookings SET provider_unchosen = true WHERE organization_id = $1 AND id = $2`,
        [organizationId, booking.id]
      )
    }
    const view = await this.publicView(await this.bookingRow(organizationId, booking.id))
    return { token: booking.publicToken, booking: view }
  }

  private async rowByToken(token: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT organization_id FROM bookings WHERE public_token = $1`,
      [token]
    )
    if (found.rows[0]) await this.releaseUnpaid(String(found.rows[0].organization_id))
    const result = await this.db.query<Row>(`SELECT * FROM bookings WHERE public_token = $1`, [
      token,
    ])
    if (!result.rows[0]) throw BOOKING_ERRORS.notFound("Booking")
    return result.rows[0]
  }

  async publicBooking(token: string) {
    return this.publicView(await this.rowByToken(token))
  }

  // The gift card's own page, opened from the link sent to the person it is for: who it is from,
  // the message, what is left on it and the code to use when booking.
  async publicGift(token: string) {
    const found = await this.extras.giftCardByShareToken(token)
    if (!found) throw BOOKING_ERRORS.notFound("Gift card")
    const organization = await this.appIsOn(found.organizationId)
    const settings = await this.getSettings(found.organizationId)
    const { card } = found
    const expired = card.expiresOn !== null && card.expiresOn < dayOf(this.now().getTime())
    const state: "ready" | "used" | "expired" | "stopped" = !card.isActive
      ? "stopped"
      : expired
        ? "expired"
        : card.balance <= 0
          ? "used"
          : "ready"
    return {
      business: {
        name: settings.displayName ?? organization.name,
        logoUrl: settings.logoUrl ?? organization.logoUrl,
        accentColor: settings.accentColor,
        // Where to book with it, when the business takes bookings online.
        slug: settings.onlineEnabled ? settings.slug : null,
      },
      recipientName: card.recipientName,
      purchaserName: card.purchaserName,
      message: card.message,
      amount: card.initialAmount,
      balance: card.balance,
      // A stopped card's code is of no use to anyone, so it is not shown.
      code: state === "stopped" ? null : card.code,
      expiresOn: card.expiresOn,
      state,
    }
  }

  async publicReview(token: string, input: { rating: number; comment?: string | null }) {
    const row = await this.rowByToken(token)
    const settings = await this.getSettings(String(row.organization_id))
    if (!settings.reviewsEnabled) {
      throw BOOKING_ERRORS.conflict("BOOKING_REVIEW_CLOSED", "Reviews are not taken.")
    }
    await this.extras.saveReview(row, input)
    return this.publicView(row)
  }

  async publicCancel(token: string) {
    const row = await this.rowByToken(token)
    const view = await this.publicView(row)
    if (view.status === "cancelled") return view
    if (!view.canCancel) {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_CANCEL_CLOSED",
        "This booking can no longer be cancelled online."
      )
    }
    await this.setStatus(String(row.organization_id), String(row.id), "cancelled", {
      by: "customer",
    })
    return this.publicView(await this.rowByToken(token))
  }

  // The customer asks to cancel a booking it is too late to cancel online. Nothing changes but
  // the request itself: the staff see it on the booking and answer.
  async publicRequestCancel(token: string, note?: string | null) {
    const row = await this.rowByToken(token)
    const view = await this.publicView(row)
    if (!view.canRequestCancel) {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_CANCEL_REQUEST_CLOSED",
        "A cancellation cannot be asked for on this booking."
      )
    }
    await this.db.query(
      `UPDATE bookings
          SET cancel_request = 'requested', cancel_request_note = $2, cancel_requested_at = $3,
              updated_at = now()
        WHERE id = $1`,
      [String(row.id), clean(note), this.now().toISOString()]
    )
    return this.publicView(await this.rowByToken(token))
  }

  // The customer arrived (or the mark is taken back): registered on an open booking, on its
  // day or after. It does not finish the visit -- that stays a step of its own, with the invoice.
  async checkIn(organizationId: string, id: string, arrived: boolean): Promise<BookingView> {
    const row = await this.bookingRow(organizationId, id)
    if (row.status !== "pending" && row.status !== "confirmed") {
      throw BOOKING_ERRORS.conflict("BOOKING_NOT_OPEN", "Only an open booking can be checked in.")
    }
    if (arrived && dayOf(ms(row.starts_at)) > dayOf(this.now().getTime())) {
      throw BOOKING_ERRORS.conflict("BOOKING_NOT_YET", "This booking's day has not come yet.")
    }
    await this.db.query(
      `UPDATE bookings SET checked_in_at = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, arrived ? this.now().toISOString() : null]
    )
    return this.getBooking(organizationId, id)
  }

  // The staff's answer to a customer's request to cancel: the booking is cancelled, or kept.
  async answerCancelRequest(
    organizationId: string,
    id: string,
    accept: boolean,
    userId: string | null
  ): Promise<BookingView> {
    const row = await this.bookingRow(organizationId, id)
    if (row.cancel_request !== "requested") {
      throw BOOKING_ERRORS.conflict(
        "BOOKING_CANCEL_REQUEST_NONE",
        "No cancellation is waiting on this booking."
      )
    }
    await this.db.query(
      `UPDATE bookings SET cancel_request = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, accept ? null : "rejected"]
    )
    if (accept) {
      return this.setStatus(organizationId, id, "cancelled", {
        by: "customer",
        reason: text(row.cancel_request_note),
        userId,
      })
    }
    return this.getBooking(organizationId, id)
  }
}
