// @vitest-environment node

// The cashier of Madar Booking (booking/cashier.ts): services sold at the counter to a walk-in.
// Each becomes a finished, paid visit with its tax invoice, like a visit that was booked.
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { createIdentityApiServer } from "../interfaces/rest/server"

describe("the booking cashier", () => {
  let database: PostgresDatabase
  let server: ReturnType<typeof createIdentityApiServer>
  let container: ReturnType<typeof createIdentityPlatform>
  let baseUrl = ""
  let token = ""

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test bodies are read loosely
    return { status: response.status, body: (await response.json()) as any }
  }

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

    token = ""
    const email = "owner@lamsa.test"
    const registration = await call("POST", "/v1/auth/register", {
      email,
      password: "VeryStrongPassword123!",
      fullName: "Owner",
      organizationName: "صالون لمسة",
    })
    await call("POST", "/v1/auth/verify-email", { token: registration.body.verificationToken })
    const login = await call("POST", "/v1/auth/login", {
      email,
      password: "VeryStrongPassword123!",
    })
    token = login.body.session.accessToken
    const actor = await container.commands.resolveActorFromAccessToken(token)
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
    if (actor.workspaceId) {
      await database.query(
        `insert into workspaces (id, organization_id, name, status)
         values ($1, $2, 'الفرع', 'active') on conflict (id) do nothing`,
        [actor.workspaceId, actor.organizationId]
      )
    }
  })

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
    await database.end()
  })

  it("sells services at the counter as finished, paid visits", async () => {
    const cut = (
      await call("POST", "/v1/booking/services", { name: "قص شعر", durationMinutes: 30, price: 80 })
    ).body
    const color = (
      await call("POST", "/v1/booking/services", { name: "صبغة", durationMinutes: 90, price: 230 })
    ).body
    const noura = (
      await call("POST", "/v1/booking/providers", {
        name: "نورة",
        serviceIds: [cut.id, color.id],
        hours: [],
      })
    ).body

    const options = await call("GET", "/v1/booking/cashier")
    expect(options.status).toBe(200)
    const codes = options.body.methods.map((one: { code: string }) => one.code)
    expect(codes).toContain("cash")
    expect(codes).not.toContain("customer_credit")

    // Nothing to sell, a way of paying the branch does not take, a service that is gone.
    expect(
      (await call("POST", "/v1/booking/cashier", { paymentMethod: "cash", items: [] })).status
    ).toBe(400)
    const item = { serviceId: cut.id, providerId: noura.id }
    expect(
      (await call("POST", "/v1/booking/cashier", { paymentMethod: "barter", items: [item] })).body
        .code
    ).toBe("BOOKING_CASHIER_METHOD")
    expect(
      (
        await call("POST", "/v1/booking/cashier", {
          paymentMethod: "cash",
          items: [{ serviceId: noura.id, providerId: noura.id }],
        })
      ).body.code
    ).toBe("BOOKING_CASHIER_ITEM")
    expect((await call("GET", "/v1/booking/bookings")).body.items).toHaveLength(0)

    const sale = await call("POST", "/v1/booking/cashier", {
      customerName: "هند",
      customerPhone: "0555000999",
      paymentMethod: "cash",
      items: [item, { serviceId: color.id, providerId: noura.id }],
    })
    expect(sale.status).toBe(201)
    expect(sale.body.total).toBe(310)
    expect(sale.body.visits.map((one: { serviceName: string }) => one.serviceName)).toEqual([
      "قص شعر",
      "صبغة",
    ])
    const visits = (await call("GET", "/v1/booking/bookings")).body.items as Array<{
      status: string
      paymentStatus: string
      paymentMethod: string
      customerName: string
      startsAt: string
      endsAt: string
      source: string
    }>
    expect(visits).toHaveLength(2)
    for (const visit of visits) {
      expect(visit).toMatchObject({
        status: "completed",
        paymentStatus: "paid",
        paymentMethod: "cash",
        customerName: "هند",
        source: "staff",
      })
    }
    // With one person, the second service starts when the first ends.
    const ordered = [...visits].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    expect(ordered[1].startsAt).toBe(ordered[0].endsAt)

    // A walk-in with no name is sold to as a cash customer.
    const plain = await call("POST", "/v1/booking/cashier", {
      paymentMethod: "cash",
      items: [item],
    })
    expect(plain.status).toBe(201)
    const all = (await call("GET", "/v1/booking/bookings")).body.items as Array<{
      customerName: string
    }>
    expect(all.some((one) => one.customerName === "عميل نقدي")).toBe(true)
  })
})
