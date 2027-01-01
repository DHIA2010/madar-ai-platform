// @vitest-environment node

// A customer asking to cancel after the time for cancelling online has passed: the booking
// stands until the staff answer, and their answer cancels it or keeps it.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BookingService } from "../booking/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const ORG = "20000000-0000-0000-0000-000000000001"
const USER = "10000000-0000-0000-0000-000000000001"
const HOUR = 3600_000

describe("asking to cancel a booking after the deadline", () => {
  let database: PostgresDatabase
  let bookings: BookingService
  let now: number
  let serviceId: string
  let providerId: string

  beforeEach(async () => {
    process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
    const mem = newDb({ autoCreateForeignKeyIndices: true })
    database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
    await runIdentityMigrations(database, process.cwd())
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, 'o@x.com', 'h', 'Owner', now())`,
      [USER]
    )
    await database.query(
      `insert into organizations (id, name, owner_user_id, settings)
       values ($1, 'صالون', $2, '{"bookingEnabled": true}'::jsonb)`,
      [ORG, USER]
    )
    now = Date.parse("2027-03-10T09:00:00.000Z")
    bookings = new BookingService(database, () => new Date(now))
    serviceId = (
      await bookings.createService(ORG, {
        name: "قص",
        durationMinutes: 60,
        price: 80,
        bufferMinutes: 0,
        capacity: 1,
        visibility: "published",
        isActive: true,
        options: [],
        addons: [],
        bundleServiceIds: [],
        resourceIds: [],
      })
    ).id
    providerId = (
      await bookings.createProvider(ORG, null, {
        name: "نورة",
        isActive: true,
        commissionRate: 0,
        serviceIds: [serviceId],
        hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          weekday,
          startMinute: 0,
          endMinute: 1440,
        })),
      })
    ).id
    // Cancelling online closes a day before the visit.
    await bookings.updateSettings(ORG, {
      slug: "lamsa",
      onlineEnabled: true,
      leadTimeMinutes: 0,
      cancellationAllowed: true,
      cancellationDeadlineMinutes: 1440,
    })
  })

  afterEach(async () => {
    await database.end()
  })

  const book = (hours: number, name: string) =>
    bookings.createBooking(
      ORG,
      {
        serviceId,
        providerId,
        startsAt: new Date(now + hours * HOUR).toISOString(),
        customerName: name,
        partySize: 1,
        force: false,
        addonIds: [],
      },
      { source: "staff", userId: USER, workspaceId: null }
    )

  it("is offered only once cancelling online is closed, and the staff's yes cancels the booking", async () => {
    // Two days away: the customer can still cancel by themselves, so there is nothing to ask.
    const far = await book(48, "بعيد")
    expect(await bookings.publicBooking(far.publicToken)).toMatchObject({
      canCancel: true,
      canRequestCancel: false,
      cancelRequest: null,
    })
    await expect(bookings.publicRequestCancel(far.publicToken)).rejects.toMatchObject({
      code: "BOOKING_CANCEL_REQUEST_CLOSED",
    })

    // In five hours: too late to cancel online, so they ask.
    const near = await book(5, "قريب")
    expect(await bookings.publicBooking(near.publicToken)).toMatchObject({
      canCancel: false,
      canRequestCancel: true,
    })
    const asked = await bookings.publicRequestCancel(near.publicToken, "  ظرف طارئ ")
    expect(asked).toMatchObject({ cancelRequest: "requested", canRequestCancel: false })
    // The booking stands, and the staff see the request with its note.
    expect(await bookings.getBooking(ORG, near.id)).toMatchObject({
      status: near.status,
      cancelRequest: "requested",
      cancelRequestNote: "ظرف طارئ",
    })
    // Asked twice: refused.
    await expect(bookings.publicRequestCancel(near.publicToken)).rejects.toMatchObject({
      code: "BOOKING_CANCEL_REQUEST_CLOSED",
    })

    const cancelled = await bookings.answerCancelRequest(ORG, near.id, true, USER)
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledBy: "customer",
      cancelReason: "ظرف طارئ",
      cancelRequest: null,
    })
    await expect(bookings.answerCancelRequest(ORG, near.id, true, USER)).rejects.toMatchObject({
      code: "BOOKING_CANCEL_REQUEST_NONE",
    })
  })

  it("keeps the booking when the staff refuse, and tells the customer so", async () => {
    const booking = await book(5, "ريم")
    await bookings.publicRequestCancel(booking.publicToken)
    const kept = await bookings.answerCancelRequest(ORG, booking.id, false, USER)
    expect(kept).toMatchObject({ status: booking.status, cancelRequest: "rejected" })
    expect(await bookings.publicBooking(booking.publicToken)).toMatchObject({
      cancelRequest: "rejected",
      canRequestCancel: false,
    })
    // A visit already past has nothing to ask about.
    now += 10 * HOUR
    const late = await bookings.publicBooking(booking.publicToken)
    expect(late.canRequestCancel).toBe(false)
  })

  it("registers that a customer arrived, on the day, without finishing the visit", async () => {
    const todays = await book(2, "اليوم")
    const later = await book(48, "بعد يومين")
    expect(todays.checkedInAt).toBeNull()
    // Not before its day.
    await expect(bookings.checkIn(ORG, later.id, true)).rejects.toMatchObject({
      code: "BOOKING_NOT_YET",
    })
    const arrived = await bookings.checkIn(ORG, todays.id, true)
    expect(arrived.checkedInAt).toBe(new Date(now).toISOString())
    expect(arrived.status).toBe(todays.status)
    // Taken back, and not possible on a booking that is closed.
    expect((await bookings.checkIn(ORG, todays.id, false)).checkedInAt).toBeNull()
    await bookings.setStatus(ORG, todays.id, "cancelled", { by: "staff" })
    await expect(bookings.checkIn(ORG, todays.id, true)).rejects.toMatchObject({
      code: "BOOKING_NOT_OPEN",
    })
  })
})
