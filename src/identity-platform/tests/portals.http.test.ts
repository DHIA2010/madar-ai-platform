// @vitest-environment node
//
// Madar's portals (identity-platform/portals.ts): one platform sold through separate doors. A
// sign-up through Madar Booking's own door opens the organization in that portal with its booking
// features on trial; each portal's sign-in page takes its own accounts only; Madar Admin puts an
// organization in one portal or several.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { createIdentityApiServer } from "../interfaces/rest/server"
import { emailProductOf, portalsOf, portalsSetting } from "../portals"
import { PricingService } from "../pricing/service"

const PASSWORD = "VeryStrongPassword123!"
const STAFF_EMAIL = "staff@madar.test"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  container = createIdentityPlatform({
    mode: "memory",
    config: { platformAdminEmails: [STAFF_EMAIL] },
  })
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

async function call<T = Record<string, unknown>>(
  method: string,
  path: string,
  token: string | null,
  body?: unknown
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as T }
}

async function register(email: string, name: string, product?: "booking" | "business" | "pos") {
  const registration = await call<{ verificationToken: string }>(
    "POST",
    "/v1/auth/register",
    null,
    { email, password: PASSWORD, fullName: `${name} Owner`, organizationName: name, product }
  )
  expect(registration.status).toBe(201)
  await call("POST", "/v1/auth/verify-email", null, { token: registration.body.verificationToken })
}

const login = (email: string, portal?: "one" | "booking" | "pos") =>
  call<{
    session?: { accessToken: string }
    error?: { code: string; details?: { portals?: string[] } }
    code?: string
    details?: { portals?: string[] }
  }>("POST", "/v1/auth/login", null, { email, password: PASSWORD, portal })

// The signed-in account's own organization, as the app reads it.
async function organizationOf(token: string) {
  const listed = await call<{ items: Array<{ settings: Record<string, unknown> }> }>(
    "GET",
    "/v1/organizations",
    token
  )
  return listed.body.items[0]
}

describe("Madar's portals", () => {
  it("reads the portals written on an organization, and Madar One when none is", () => {
    expect(portalsOf(null)).toEqual(["one"])
    expect(portalsOf({})).toEqual(["one"])
    expect(portalsOf({ portals: "booking" })).toEqual(["booking"])
    expect(portalsOf({ portals: "booking,one" })).toEqual(["one", "booking"])
    expect(portalsOf({ portals: "nonsense" })).toEqual(["one"])
    expect(portalsSetting(["booking", "one"])).toBe("one,booking")
    expect(portalsOf({ portals: "pos" })).toEqual(["pos"])
    expect(portalsOf({ portals: "pos,booking,one" })).toEqual(["one", "booking", "pos"])
    expect(emailProductOf({ portals: "pos" })).toEqual({ product: "pos" })
    // An email wears a portal's name only for an organization in that portal alone.
    expect(emailProductOf({ portals: "booking" })).toEqual({ product: "booking" })
    expect(emailProductOf({ portals: "one,booking" })).toEqual({})
    expect(emailProductOf(null)).toEqual({})
  })

  it("opens a Madar Booking sign-up in that portal, with booking on trial", async () => {
    await register("salon@madar.test", "صالون لمسة", "booking")
    const signedIn = await login("salon@madar.test", "booking")
    expect(signedIn.status).toBe(200)
    const token = signedIn.body.session!.accessToken
    const organization = await organizationOf(token)
    expect(portalsOf(organization?.settings)).toEqual(["booking"])
    expect(organization?.settings).toMatchObject({
      bookingEnabled: true,
      bookingTrialUsed: true,
      // What comes with the booking package is tried with it.
      loyaltyEnabled: true,
      accountingEnabled: true,
      // The WhatsApp chat and its AI assistant are a service of Madar Booking.
      whatsappEnabled: true,
    })
    expect(new Date(String(organization?.settings.bookingTrialEndsAt)).getTime()).toBeGreaterThan(
      Date.now()
    )
  })

  it("opens a Madar POS sign-up in that portal, with the cashier and what comes with it on trial", async () => {
    await register("grocer@madar.test", "بقالة الحي", "pos")
    const signedIn = await login("grocer@madar.test", "pos")
    expect(signedIn.status).toBe(200)
    const organization = await organizationOf(signedIn.body.session!.accessToken)
    expect(portalsOf(organization?.settings)).toEqual(["pos"])
    expect(organization?.settings).toMatchObject({
      posEnabled: true,
      posTrialUsed: true,
      loyaltyEnabled: true,
      accountingEnabled: true,
      promotionsEnabled: true,
      menuEnabled: true,
    })
    expect(new Date(String(organization?.settings.posTrialEndsAt)).getTime()).toBeGreaterThan(
      Date.now()
    )
    expect(organization?.settings.bookingEnabled).toBeUndefined()

    // Its own sign-in page only: Madar One's and Madar Booking's send it back to its own.
    for (const door of ["one", "booking"] as const) {
      const refused = await login("grocer@madar.test", door)
      expect(refused.status).toBe(403)
      expect(JSON.stringify(refused.body)).toContain("AUTH_OTHER_PORTAL")
      expect(JSON.stringify(refused.body)).toContain("pos")
    }
    // And a Madar One account is not taken at Madar POS's page.
    await register("shop@madar.test", "متجر")
    expect((await login("shop@madar.test", "pos")).status).toBe(403)
  })

  it("sells the cashier to Madar POS's accounts only, and keeps its prices on the website", async () => {
    const pricing = new PricingService(database)
    const pos = (await pricing.getCatalog({ includeInactive: false })).find(
      (entry) => entry.application === "pos"
    )
    // Off Madar One's apps page, still on the public price list.
    expect(pos?.visible).toBe(false)
    const publicPrices = await call<Array<{ application: string }>>(
      "GET",
      "/v1/public/pricing",
      null
    )
    const listed = publicPrices.body.map((entry) => entry.application)
    expect(listed).toContain("pos")
    expect(listed).not.toContain("booking")

    const user = randomUUID()
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, 'pos-owner@madar.test', 'hash', 'Owner', now())`,
      [user]
    )
    const purchase = async (settings: Record<string, unknown>) => {
      const id = randomUUID()
      await database.query(
        `insert into organizations (id, name, owner_user_id, status, settings)
         values ($1, 'نشاط', $2, 'active', $3::jsonb)`,
        [id, user, JSON.stringify(settings)]
      )
      return pricing.resolvePurchase({
        application: "pos",
        packageId: pos!.packages[0].id,
        interval: "yearly",
        organizationId: id,
      })
    }
    await expect(purchase({ ecommerceEnabled: true })).rejects.toMatchObject({
      code: "PACKAGE_NOT_PURCHASABLE",
    })
    await expect(purchase({ portals: "booking" })).rejects.toMatchObject({
      code: "PACKAGE_NOT_PURCHASABLE",
    })
    expect((await purchase({ portals: "pos" })).amountHalalas).toBeGreaterThan(0)
  })

  it("leaves an ordinary sign-up in Madar One, with nothing on trial", async () => {
    await register("shop@madar.test", "بقالة النور")
    const signedIn = await login("shop@madar.test", "one")
    const organization = await organizationOf(signedIn.body.session!.accessToken)
    expect(portalsOf(organization?.settings)).toEqual(["one"])
    expect(organization?.settings.bookingEnabled).toBeUndefined()
  })

  it("takes each account at its own portal's sign-in page only", async () => {
    await register("salon@madar.test", "صالون لمسة", "booking")
    await register("shop@madar.test", "بقالة النور")

    // A Madar Booking account at Madar One's page, and the other way round.
    const bookingAtOne = await login("salon@madar.test", "one")
    expect(bookingAtOne.status).toBe(403)
    expect(JSON.stringify(bookingAtOne.body)).toContain("AUTH_OTHER_PORTAL")
    expect(JSON.stringify(bookingAtOne.body)).toContain("booking")
    const oneAtBooking = await login("shop@madar.test", "booking")
    expect(oneAtBooking.status).toBe(403)
    expect(JSON.stringify(oneAtBooking.body)).toContain("AUTH_OTHER_PORTAL")

    // At its own page, and where no portal is asked (the mobile app, Madar's staff page).
    expect((await login("salon@madar.test", "booking")).status).toBe(200)
    expect((await login("shop@madar.test", "one")).status).toBe(200)
    expect((await login("salon@madar.test")).status).toBe(200)

    // A wrong password says nothing of the account's portal.
    const wrong = await call("POST", "/v1/auth/login", null, {
      email: "salon@madar.test",
      password: "not-the-password",
      portal: "one",
    })
    expect(wrong.status).toBe(401)
    expect(JSON.stringify(wrong.body)).not.toContain("AUTH_OTHER_PORTAL")
  })

  it("never lets an account move itself to another product", async () => {
    await register("shop@madar.test", "بقالة النور")
    const token = (await login("shop@madar.test", "one")).body.session!.accessToken
    const actor = await container.commands.resolveActorFromAccessToken(token)
    for (const settings of [{ portals: "booking" }, { edition: "business" }]) {
      const changed = await call("PATCH", `/v1/organizations/${actor.organizationId}`, token, {
        settings,
      })
      expect(changed.status).toBe(403)
      expect(JSON.stringify(changed.body)).toContain("BILLING_CONTROLLED_SETTING")
    }
    expect(portalsOf((await organizationOf(token)).settings)).toEqual(["one"])
  })

  it("sells Booking's packages to Madar Booking's accounts only", async () => {
    const pricing = new PricingService(database)
    // Off Madar One's apps page, and off the public prices.
    const booking = (await pricing.getCatalog({ includeInactive: false })).find(
      (entry) => entry.application === "booking"
    )
    expect(booking?.visible).toBe(false)
    const publicPrices = await call<Array<{ application: string }>>(
      "GET",
      "/v1/public/pricing",
      null
    )
    expect(publicPrices.body.map((entry) => entry.application)).not.toContain("booking")

    const user = randomUUID()
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, 'owner@madar.test', 'hash', 'Owner', now())`,
      [user]
    )
    const organization = async (settings: Record<string, unknown>) => {
      const id = randomUUID()
      await database.query(
        `insert into organizations (id, name, owner_user_id, status, settings)
         values ($1, 'نشاط', $2, 'active', $3::jsonb)`,
        [id, user, JSON.stringify(settings)]
      )
      return id
    }
    const purchase = (organizationId: string) =>
      pricing.resolvePurchase({
        application: "booking",
        packageId: booking!.packages[0].id,
        interval: "yearly",
        organizationId,
      })
    await expect(purchase(await organization({ posEnabled: true }))).rejects.toMatchObject({
      code: "PACKAGE_NOT_PURCHASABLE",
    })
    const bought = await purchase(await organization({ portals: "booking" }))
    expect(bought.amountHalalas).toBeGreaterThan(0)
    expect(
      (await purchase(await organization({ portals: "one,booking" }))).amountHalalas
    ).toBeGreaterThan(0)
  })

  it("lets Madar Admin put an organization in one portal or several", async () => {
    await register(STAFF_EMAIL, "Madar Staff")
    const staff = (await login(STAFF_EMAIL)).body.session!.accessToken
    await register("clinic@madar.test", "عيادة النخبة")
    const customer = await container.commands.resolveActorFromAccessToken(
      (await login("clinic@madar.test", "one")).body.session!.accessToken
    )
    // The platform-admin service reads Postgres directly: mirror the rows there.
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, 'clinic@madar.test', 'hash', 'Owner', now())`,
      [customer.userId]
    )
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, 'عيادة النخبة', $2, 'active', '{"posEnabled": true}'::jsonb)`,
      [customer.organizationId, customer.userId]
    )
    const settings = async () =>
      (
        await database.query<{ settings: Record<string, unknown> }>(
          `select settings from organizations where id = $1`,
          [customer.organizationId]
        )
      ).rows[0].settings

    const both = await call(
      "POST",
      `/v1/platform-admin/customers/${customer.organizationId}/portals`,
      staff,
      { portals: ["booking", "one"] }
    )
    expect(both).toMatchObject({ status: 200, body: { portals: ["one", "booking"] } })
    // Madar POS too, alone or with the others.
    expect(
      await call("POST", `/v1/platform-admin/customers/${customer.organizationId}/portals`, staff, {
        portals: ["pos", "one"],
      })
    ).toMatchObject({ status: 200, body: { portals: ["one", "pos"] } })
    await call("POST", `/v1/platform-admin/customers/${customer.organizationId}/portals`, staff, {
      portals: ["booking", "one"],
    })
    expect(await settings()).toMatchObject({ portals: "one,booking", posEnabled: true })

    await call("POST", `/v1/platform-admin/customers/${customer.organizationId}/portals`, staff, {
      portals: ["booking"],
    })
    expect(portalsOf(await settings())).toEqual(["booking"])
    const listed = await call<{ items: Array<{ id: string; portals: string[] }> }>(
      "GET",
      "/v1/platform-admin/customers",
      staff
    )
    expect(listed.body.items.find((item) => item.id === customer.organizationId)?.portals).toEqual([
      "booking",
    ])

    // Not the customer's own to change, and never an empty or unknown list.
    const own = (await login("clinic@madar.test")).body.session!.accessToken
    expect(
      (
        await call("POST", `/v1/platform-admin/customers/${customer.organizationId}/portals`, own, {
          portals: ["one"],
        })
      ).status
    ).toBe(403)
    expect(
      (
        await call(
          "POST",
          `/v1/platform-admin/customers/${customer.organizationId}/portals`,
          staff,
          { portals: [] }
        )
      ).status
    ).toBe(400)
  })
})
