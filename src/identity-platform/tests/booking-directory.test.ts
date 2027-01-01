// @vitest-environment node

// «احجز مع مدار» (booking/directory.ts): a business asks to be listed, shows only once Madar
// approves it and only while its booking page is open, and the public list filters by city and
// kind.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BookingDirectory } from "../booking/directory"
import { BookingService } from "../booking/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const USER = "10000000-0000-0000-0000-000000000001"
const SALON = "20000000-0000-0000-0000-000000000001"
const CLINIC = "20000000-0000-0000-0000-000000000002"
const CLOSED = "20000000-0000-0000-0000-000000000003"

describe("احجز مع مدار", () => {
  let database: PostgresDatabase
  let bookings: BookingService
  let directory: BookingDirectory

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
    for (const [id, name] of [
      [SALON, "صالون لمسة"],
      [CLINIC, "عيادة النور"],
      [CLOSED, "مغلق"],
    ]) {
      await database.query(
        `insert into organizations (id, name, owner_user_id, settings)
         values ($1, $2, $3, '{"bookingEnabled": true}'::jsonb)`,
        [id, name, USER]
      )
    }
    bookings = new BookingService(database)
    directory = new BookingDirectory(database)
    await bookings.updateSettings(SALON, {
      slug: "lamsa",
      onlineEnabled: true,
      tagline: "قص وصبغة",
    })
    await bookings.updateSettings(CLINIC, { slug: "alnoor", onlineEnabled: true })
    await bookings.getSettings(CLOSED)
  })

  afterEach(async () => {
    await database.end()
  })

  it("lists a business only after it asks and Madar approves", async () => {
    expect(await directory.listing(SALON)).toEqual({
      listed: false,
      status: null,
      city: null,
      category: "other",
      pageOpen: true,
    })
    // A closed page cannot ask, and a city is needed.
    await expect(
      directory.save(CLOSED, { listed: true, city: "الرياض", category: "salon" })
    ).rejects.toMatchObject({ code: "BOOKING_DIRECTORY_PAGE_CLOSED" })
    await expect(
      directory.save(SALON, { listed: true, city: " ", category: "salon" })
    ).rejects.toMatchObject({ code: "BOOKING_DIRECTORY_CITY" })

    expect(
      await directory.save(SALON, { listed: true, city: "الرياض", category: "salon" })
    ).toMatchObject({
      listed: true,
      status: "pending",
      city: "الرياض",
      category: "salon",
    })
    // Asked, not yet approved: not shown.
    expect((await directory.entries()).items).toEqual([])
    expect((await directory.requests()).items).toMatchObject([
      { organizationId: SALON, name: "صالون لمسة", status: "pending", city: "الرياض" },
    ])

    await directory.decide(SALON, true)
    expect((await directory.entries()).items).toEqual([
      {
        slug: "lamsa",
        name: "صالون لمسة",
        tagline: "قص وصبغة",
        logoUrl: null,
        coverUrl: null,
        accentColor: null,
        city: "الرياض",
        category: "salon",
      },
    ])
    // Changing the city keeps the approval; closing the page hides it; leaving removes it.
    expect(
      (await directory.save(SALON, { listed: true, city: "جدة", category: "salon" })).status
    ).toBe("approved")
    await bookings.updateSettings(SALON, { onlineEnabled: false })
    expect((await directory.entries()).items).toEqual([])
    await bookings.updateSettings(SALON, { onlineEnabled: true })
    expect((await directory.entries()).items).toHaveLength(1)
    expect(await directory.save(SALON, { listed: false, category: "salon" })).toMatchObject({
      listed: false,
      status: null,
    })
    expect((await directory.entries()).items).toEqual([])
    // Asking again starts from waiting.
    expect(
      (await directory.save(SALON, { listed: true, city: "جدة", category: "salon" })).status
    ).toBe("pending")
    await expect(directory.decide(CLOSED, true)).rejects.toMatchObject({
      code: "BOOKING_DIRECTORY_NOT_ASKED",
    })
  })

  it("filters the public list by city, kind and name, and keeps refused businesses out", async () => {
    await directory.save(SALON, { listed: true, city: "الرياض", category: "salon" })
    await directory.save(CLINIC, { listed: true, city: "جدة", category: "clinic" })
    await directory.decide(SALON, true)
    await directory.decide(CLINIC, true)

    const all = await directory.entries()
    expect(all.items.map((one) => one.slug).sort()).toEqual(["alnoor", "lamsa"])
    expect(all.cities).toEqual(["الرياض", "جدة"].sort((a, b) => a.localeCompare(b, "ar")))
    expect((await directory.entries({ city: "جدة" })).items.map((one) => one.slug)).toEqual([
      "alnoor",
    ])
    expect((await directory.entries({ category: "salon" })).items.map((one) => one.slug)).toEqual([
      "lamsa",
    ])
    expect((await directory.entries({ search: "النور" })).items.map((one) => one.slug)).toEqual([
      "alnoor",
    ])
    expect((await directory.entries({ city: "الرياض", category: "clinic" })).items).toEqual([])

    await directory.decide(CLINIC, false)
    expect((await directory.entries()).items.map((one) => one.slug)).toEqual(["lamsa"])
    expect((await directory.requests()).items.map((one) => one.status)).toEqual([
      "approved",
      "rejected",
    ])
  })
})
