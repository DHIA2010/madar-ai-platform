// @vitest-environment node

// A booking page's search-engine wording and advertising pixels (booking/page-extras.ts): only a
// real pixel id is kept, and the findability score counts what the page still lacks.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BookingPageExtras } from "../booking/page-extras"
import { BookingService } from "../booking/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const ORG = "20000000-0000-0000-0000-000000000001"
const USER = "10000000-0000-0000-0000-000000000001"

describe("a booking page's search wording and pixels", () => {
  let database: PostgresDatabase
  let bookings: BookingService
  let extras: BookingPageExtras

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
       values ($1, 'صالون لمسة', $2, '{"bookingEnabled": true}'::jsonb)`,
      [ORG, USER]
    )
    bookings = new BookingService(database)
    extras = new BookingPageExtras(database)
    await bookings.updateSettings(ORG, { slug: "lamsa", onlineEnabled: true })
  })

  afterEach(async () => {
    await database.end()
  })

  it("keeps only real pixel ids, and gives them to the public page", async () => {
    const empty = await extras.get(ORG)
    expect(empty.pixels).toEqual({ meta: null, snap: null, tiktok: null, ga: null, gtm: null })
    // Anything that is not an id in the platform's own shape is refused: it would be written
    // into the page's scripts.
    for (const pixels of [
      { meta: "123'); alert(1); ('" },
      { ga: "UA-123" },
      { gtm: "<script>" },
      { snap: "not-a-uuid" },
      { tiktok: "abc" },
    ]) {
      await expect(extras.save(ORG, { pixels })).rejects.toMatchObject({
        code: "BOOKING_PIXEL_INVALID",
      })
    }
    const saved = await extras.save(ORG, {
      seoTitle: "  صالون لمسة في الرياض ",
      seoDescription: "قص وصبغة وعناية بالشعر، احجزي موعدك أونلاين.",
      pixels: {
        meta: "1234567890123456",
        snap: "18919418-288f-46a3-85c0-3e017b0d09aa",
        tiktok: "CABCDEFGHIJ123456789",
        ga: "G-ABC123DEF4",
        gtm: "GTM-ABC1234",
      },
    })
    expect(saved).toMatchObject({
      seoTitle: "صالون لمسة في الرياض",
      pixels: { meta: "1234567890123456", ga: "G-ABC123DEF4", gtm: "GTM-ABC1234" },
    })
    expect(await extras.publicFor("LAMSA")).toEqual({
      seoTitle: "صالون لمسة في الرياض",
      seoDescription: "قص وصبغة وعناية بالشعر، احجزي موعدك أونلاين.",
      pixels: saved.pixels,
    })
    // Emptying a field removes it.
    expect((await extras.save(ORG, { pixels: { meta: "" } })).pixels.meta).toBeNull()
    expect(await extras.publicFor("no-such-page")).toMatchObject({ seoTitle: null })
  })

  it("scores how findable the page is by what it still lacks", async () => {
    const bare = await extras.get(ORG)
    expect(bare.score).toBe(0)
    expect(bare.missing).toEqual([
      "name",
      "description",
      "logo",
      "cover",
      "address",
      "phone",
      "map",
      "services",
    ])
    await bookings.updateSettings(ORG, {
      displayName: "صالون لمسة",
      phone: "0555000111",
      address: "الرياض، حي الملقا",
    })
    await extras.save(ORG, {
      seoDescription:
        "صالون نسائي في الرياض: قص وصبغة وعناية بالشعر والبشرة، احجزي موعدك أونلاين في دقيقة.",
      pixels: {},
    })
    await bookings.createService(ORG, {
      name: "قص",
      description: "قص وتصفيف لكل الأطوال",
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
    const better = await extras.get(ORG)
    expect(better.missing).toEqual(["logo", "cover", "map"])
    expect(better.score).toBe(63)
  })
})
