// @vitest-environment node

// Apple Pay on a booking's payment (booking/apple-pay.ts): the business's own address, its
// verification file and who gets it, the switch that only turns once the file is answered at
// that address, and Apple's check of the website passed on to Moyasar.
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { APPLE_PAY_FILE_PATH, BookingApplePay } from "../booking/apple-pay"
import { BookingService } from "../booking/service"
import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { createIdentityApiServer } from "../interfaces/rest/server"
import { DEFAULT_PLATFORM_SETTINGS } from "../platform-settings/types"

const ORG = "20000000-0000-0000-0000-000000000001"
const OTHER = "20000000-0000-0000-0000-000000000002"
const USER = "10000000-0000-0000-0000-000000000001"
const FILE = "7B227073704964223A2239373943394538343346343131343044463144313834343232393232313734"

describe("Apple Pay on a booking's payment", () => {
  let database: PostgresDatabase
  let bookings: BookingService
  let applePay: BookingApplePay
  let domain: string
  // What the business's address answers with, and what Moyasar was asked.
  let served: string | null
  let asked: Array<Record<string, unknown>>
  let moyasarStatus: number
  let token: string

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
      [ORG, "صالون لمسة"],
      [OTHER, "عيادة"],
    ]) {
      await database.query(
        `insert into organizations (id, name, owner_user_id, settings)
         values ($1, $2, $3, '{"bookingEnabled": true}'::jsonb)`,
        [id, name, USER]
      )
    }
    bookings = new BookingService(database)
    domain = "madar.test"
    served = null
    asked = []
    moyasarStatus = 200
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.hostname === "api.moyasar.com") {
        asked.push(JSON.parse(String(init?.body)))
        return new Response(
          JSON.stringify(
            moyasarStatus === 200
              ? { merchantSessionIdentifier: "session-1", domainName: "lamsa.madar.test" }
              : { message: "Domain is not registered" }
          ),
          { status: moyasarStatus }
        )
      }
      if (url.pathname === APPLE_PAY_FILE_PATH && served !== null) {
        return new Response(served, { status: 200 })
      }
      return new Response("Not found", { status: 404 })
    }) as typeof fetch
    applePay = new BookingApplePay(
      database,
      { get: async () => ({ ...DEFAULT_PLATFORM_SETTINGS, bookingSitesDomain: domain }) },
      fetchImpl
    )

    const serviceId = (
      await bookings.createService(ORG, {
        name: "قص",
        durationMinutes: 60,
        price: 100,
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
    const providerId = (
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
    await bookings.updateSettings(ORG, { slug: "lamsa", onlineEnabled: true, leadTimeMinutes: 0 })
    await database.query(
      `update booking_settings set moyasar_publishable_key = 'pk_test_abc' where organization_id = $1`,
      [ORG]
    )
    const created = await bookings.publicCreate("lamsa", {
      serviceId,
      providerId,
      startsAt: new Date(
        Math.ceil((Date.now() + 26 * 3600_000) / 3600_000) * 3600_000
      ).toISOString(),
      customerName: "ريم",
      customerPhone: "0500000001",
      partySize: 1,
    })
    token = String(created.token)
  })

  afterEach(async () => {
    await database.end()
  })

  it("gives each business an address of its own, once Madar offers them", async () => {
    expect(await applePay.status(ORG)).toEqual({
      available: true,
      host: "lamsa.madar.test",
      fileSet: false,
      enabled: false,
      moved: false,
    })
    // No page address, or a name that is Madar's own: no address.
    await bookings.getSettings(OTHER)
    expect((await applePay.status(OTHER)).available).toBe(false)
    await database.query(`update booking_settings set slug = 'app' where organization_id = $1`, [
      OTHER,
    ])
    expect((await applePay.status(OTHER)).host).toBeNull()
    // Not offered by Madar: nobody has one.
    domain = ""
    expect((await applePay.status(ORG)).available).toBe(false)
    expect(await applePay.forBooking(token)).toBeNull()
  })

  it("switches on only once the file is answered at the business's address", async () => {
    await expect(applePay.save(ORG, { enabled: true })).rejects.toMatchObject({
      code: "BOOKING_APPLE_PAY_FILE_MISSING",
    })
    // The file is kept, but the address does not answer with it yet.
    await expect(applePay.save(ORG, { file: FILE, enabled: true })).rejects.toMatchObject({
      code: "BOOKING_APPLE_PAY_FILE_UNREACHABLE",
    })
    expect(await applePay.status(ORG)).toMatchObject({ fileSet: true, enabled: false })
    expect(await applePay.check(ORG)).toEqual({ reachable: false })
    expect(await applePay.forBooking(token)).toBeNull()

    served = `${FILE}\n`
    expect(await applePay.check(ORG)).toEqual({ reachable: true })
    expect(await applePay.save(ORG, { enabled: true })).toMatchObject({ enabled: true })
    expect(await applePay.forBooking(token)).toMatchObject({ host: "lamsa.madar.test" })

    // A page address changed afterwards: off until it is registered again.
    await database.query(`update booking_settings set slug = 'lamsa2' where organization_id = $1`, [
      ORG,
    ])
    expect(await applePay.status(ORG)).toMatchObject({
      host: "lamsa2.madar.test",
      enabled: false,
      moved: true,
    })
    expect(await applePay.forBooking(token)).toBeNull()

    // Removing the file switches it off.
    expect(await applePay.save(ORG, { file: null, enabled: false })).toMatchObject({
      fileSet: false,
      enabled: false,
    })
  })

  it("answers an address with its own business's file only", async () => {
    await applePay.save(ORG, { file: FILE, enabled: false })
    expect(await applePay.fileForHost("lamsa.madar.test")).toBe(FILE)
    expect(await applePay.fileForHost("LAMSA.madar.test:443")).toBe(FILE)
    expect(await applePay.fileForHost("other.madar.test")).toBeNull()
    expect(await applePay.fileForHost("lamsa.elsewhere.test")).toBeNull()
    expect(await applePay.fileForHost("madar.test")).toBeNull()
    expect(await applePay.fileForHost("a.lamsa.madar.test")).toBeNull()
  })

  it("knows a business's own address from any other website", async () => {
    expect(await applePay.isBookingSite("https://lamsa.madar.test")).toBe(true)
    expect(await applePay.isBookingSite("http://lamsa.madar.test")).toBe(false)
    expect(await applePay.isBookingSite("https://app.madar.test")).toBe(false)
    expect(await applePay.isBookingSite("https://madar.test")).toBe(false)
    expect(await applePay.isBookingSite("https://lamsa.madar.test.evil.com")).toBe(false)
    expect(await applePay.isBookingSite("https://a.b.madar.test")).toBe(false)
    expect(await applePay.isBookingSite(undefined)).toBe(false)
  })

  it("passes Apple's check of the website on to Moyasar, for Apple's own address only", async () => {
    const apple = "https://apple-pay-gateway.apple.com/paymentservices/paymentSession"
    // Not switched on: nothing is asked.
    await expect(applePay.session(token, apple)).rejects.toMatchObject({
      code: "BOOKING_APPLE_PAY_UNAVAILABLE",
    })
    served = FILE
    await applePay.save(ORG, { file: FILE, enabled: true })

    expect(await applePay.session(token, apple)).toMatchObject({
      merchantSessionIdentifier: "session-1",
    })
    expect(asked).toEqual([
      {
        validation_url: apple,
        display_name: "صالون لمسة",
        domain_name: "lamsa.madar.test",
        publishable_api_key: "pk_test_abc",
      },
    ])

    // Anything that is not Apple's own server is refused before Moyasar hears of it.
    for (const bad of [
      "https://evil.example.com/paymentSession",
      "http://apple-pay-gateway.apple.com/x",
      "https://apple.com.evil.test/x",
      "not a url",
    ]) {
      await expect(applePay.session(token, bad)).rejects.toMatchObject({
        code: "BOOKING_APPLE_PAY_INVALID",
      })
    }
    expect(asked).toHaveLength(1)

    moyasarStatus = 400
    await expect(applePay.session(token, apple)).rejects.toMatchObject({
      code: "BOOKING_APPLE_PAY_REFUSED",
    })
    await expect(applePay.session("no-such-booking", apple)).rejects.toMatchObject({
      code: "BOOKING_NOT_FOUND",
    })
  })
})

// The same over the API: the staff's routes, the file answered to the website, and the API
// answering a business's own address (and no other website) on the public booking routes.
describe("Apple Pay over the API", () => {
  let database: PostgresDatabase
  let server: ReturnType<typeof createIdentityApiServer>
  let container: ReturnType<typeof createIdentityPlatform>
  let baseUrl = ""

  beforeEach(async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
    process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
    const mem = newDb({ autoCreateForeignKeyIndices: true })
    database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
    await runIdentityMigrations(database, process.cwd())
    container = createIdentityPlatform({ mode: "memory" })
    ;(container.infrastructure as { database?: PostgresDatabase }).database = database
    server = createIdentityApiServer(container)
    await new Promise<void>((resolve) => server.listen(0, resolve))
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
    await database.end()
  })

  const post = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })

  async function signIn() {
    const email = "owner@lamsa.test"
    const registration = (await (
      await post("/v1/auth/register", {
        email,
        password: "VeryStrongPassword123!",
        fullName: "Owner",
        organizationName: "صالون لمسة",
      })
    ).json()) as { verificationToken: string }
    await post("/v1/auth/verify-email", { token: registration.verificationToken })
    const login = (await (
      await post("/v1/auth/login", { email, password: "VeryStrongPassword123!" })
    ).json()) as { session: { accessToken: string } }
    const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, $2, 'hash', 'Owner', now()) on conflict (id) do nothing`,
      [actor.userId, email]
    )
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, 'صالون لمسة', $2, 'active', '{"bookingEnabled": true}'::jsonb)
       on conflict (id) do nothing`,
      [actor.organizationId, actor.userId]
    )
    await database.query(`update organizations set settings = $2::jsonb where id = $1`, [
      actor.organizationId,
      JSON.stringify({ bookingEnabled: true }),
    ])
    return { token: login.session.accessToken, actor }
  }

  it("serves the staff's steps, the file and the business's own address", async () => {
    const { token, actor } = await signIn()
    const staff = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    }
    await staff("PUT", "/v1/booking/settings", {
      slug: "lamsa",
      onlineEnabled: true,
      moyasarPublishableKey: "pk_test_abc",
    })

    // Not offered until Madar Admin names the domain.
    expect((await staff("GET", "/v1/booking/settings/apple-pay")).body).toMatchObject({
      available: false,
      host: null,
    })
    await container.platformSettings.update({ bookingSitesDomain: "madar.test" }, actor.userId)
    expect((await staff("GET", "/v1/booking/settings/apple-pay")).body).toMatchObject({
      available: true,
      host: "lamsa.madar.test",
      enabled: false,
    })

    const saved = await staff("PUT", "/v1/booking/settings/apple-pay", {
      file: FILE,
      enabled: false,
    })
    expect(saved.body).toMatchObject({ fileSet: true, enabled: false })
    // Nothing answers at that address here, so it cannot be switched on.
    const on = await staff("PUT", "/v1/booking/settings/apple-pay", { enabled: true })
    expect(on.status).toBe(422)
    expect(on.body.code).toBe("BOOKING_APPLE_PAY_FILE_UNREACHABLE")

    // The website asks for the file of the address it was reached on.
    const file = await fetch(`${baseUrl}/v1/public/booking/apple-pay-file?host=lamsa.madar.test`)
    expect(file.status).toBe(200)
    expect(await file.text()).toBe(FILE)
    expect(
      (await fetch(`${baseUrl}/v1/public/booking/apple-pay-file?host=other.madar.test`)).status
    ).toBe(404)

    // The business's own address is answered on the public booking routes, and only there.
    const allowed = (path: string, origin: string, method = "GET") =>
      fetch(`${baseUrl}${path}`, { method, headers: { origin } }).then((response) =>
        response.headers.get("access-control-allow-origin")
      )
    const own = "https://lamsa.madar.test"
    expect(await allowed("/v1/public/booking/pages/lamsa", own)).toBe(own)
    expect(await allowed("/v1/public/booking/manage/x/apple-pay-session", own, "OPTIONS")).toBe(own)
    expect(await allowed("/v1/public/booking/pages/lamsa", "https://evil.test")).toBeNull()
    expect(await allowed("/v1/booking/settings", own)).toBeNull()
    expect(await allowed("/v1/public/pricing", own)).toBeNull()
  })
})
