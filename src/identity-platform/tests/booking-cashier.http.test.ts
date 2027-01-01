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
      (await call("POST", "/v1/booking/cashier", { paymentMethod: "cash", items: [] })).body.code
    ).toBe("BOOKING_CASHIER_EMPTY")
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
    // One tax invoice for the whole sale, carried by both visits.
    expect(sale.body.invoiceNumber).toBeTruthy()
    expect(sale.body.visits.map((one: { serviceName: string }) => one.serviceName)).toEqual([
      "قص شعر",
      "صبغة",
    ])
    const visits = (await call("GET", "/v1/booking/bookings")).body.items as Array<{
      status: string
      invoiceNumber: string | null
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
    expect(visits.map((one) => one.invoiceNumber)).toEqual([
      sale.body.invoiceNumber,
      sale.body.invoiceNumber,
    ])
    const invoices = (await call("GET", "/v1/pos/invoices")).body
    expect((invoices.items ?? invoices).length).toBe(1)
    // With one person, the second service starts when the first ends.
    const ordered = [...visits].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    expect(ordered[1].startsAt).toBe(ordered[0].endsAt)

    // A product beside a service, and a product alone: lines of the sale's one invoice.
    const shampoo = (
      await call("POST", "/v1/products", {
        category: "عام",
        description: "",
        status: "active",
        costPrice: null,
        minStock: 0,
        baseUnit: null,
        taxRateId: null,
        productType: "simple",
        name: "شامبو",
        sku: "SH-1",
        sellPrice: 46,
        stockQuantity: 10,
        priceIncludesTax: true,
      })
    ).body
    expect(shampoo, JSON.stringify(shampoo)).toHaveProperty("id")
    const shelf = (await call("GET", "/v1/booking/cashier")).body.products
    expect(shelf).toEqual([{ id: shampoo.id, name: "شامبو", category: "عام", price: 46 }])
    const mixed = await call("POST", "/v1/booking/cashier", {
      paymentMethod: "cash",
      items: [item],
      products: [{ productId: shampoo.id, quantity: 2 }],
    })
    expect(mixed.status).toBe(201)
    expect(mixed.body.total).toBe(172)
    expect(mixed.body.products).toEqual([{ name: "شامبو", quantity: 2, price: 46 }])
    const alone = await call("POST", "/v1/booking/cashier", {
      paymentMethod: "cash",
      items: [],
      products: [{ productId: shampoo.id, quantity: 1 }],
    })
    expect(alone.status).toBe(201)
    expect(alone.body).toMatchObject({ total: 46, visits: [] })
    expect(alone.body.invoiceNumber).not.toBe(mixed.body.invoiceNumber)
    const listed = (await call("GET", "/v1/pos/invoices")).body
    const totals = (
      (listed.items ?? listed) as Array<{ invoiceNumber: string; totalAmount: number }>
    )
      .filter((one) =>
        [mixed.body.invoiceNumber, alone.body.invoiceNumber].includes(one.invoiceNumber)
      )
      .map((one) => Math.round(one.totalAmount))
      .sort((a, b) => a - b)
    expect(totals).toEqual([46, 172])

    // The customer of the first sale is now one of the business's customers: found by name
    // or by part of the mobile, and a sale to them is kept under them.
    const byName = (await call("GET", `/v1/booking/customers/search?q=${encodeURIComponent("هن")}`))
      .body
    expect(byName.items).toMatchObject([{ name: "هند", phone: "0555000999" }])
    const byPhone = (await call("GET", "/v1/booking/customers/search?q=000999")).body.items
    expect(byPhone.map((one: { id: string }) => one.id)).toEqual([byName.items[0].id])
    expect((await call("GET", "/v1/booking/customers/search?q=x")).body.items).toEqual([])
    const again = await call("POST", "/v1/booking/cashier", {
      customerId: byName.items[0].id,
      customerName: "هند",
      customerPhone: "0555000999",
      paymentMethod: "cash",
      items: [item],
    })
    expect(again.status).toBe(201)
    const hers = (
      (await call("GET", "/v1/booking/bookings")).body.items as Array<{
        id: string
        customerId: string | null
      }>
    ).find((one) => one.id === again.body.visits[0].id)
    expect(hers?.customerId).toBe(byName.items[0].id)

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

  it("opens the cashier's shift, counts its sales, and closes it with the drawer's difference", async () => {
    const cut = (
      await call("POST", "/v1/booking/services", { name: "قص شعر", durationMinutes: 30, price: 80 })
    ).body
    const noura = (
      await call("POST", "/v1/booking/providers", { name: "نورة", serviceIds: [cut.id], hours: [] })
    ).body
    expect((await call("GET", "/v1/booking/cashier/shift")).body).toEqual({ shift: null })
    expect((await call("POST", "/v1/booking/cashier/shift/close", { cash: 0 })).body.code).toBe(
      "BOOKING_CASHIER_NO_SHIFT"
    )

    const opened = await call("POST", "/v1/booking/cashier/shift", { cash: 100 })
    expect(opened.status).toBe(201)
    expect(opened.body.shift).toMatchObject({
      openingCash: 100,
      sales: 0,
      invoices: 0,
      expectedCash: 100,
    })
    expect((await call("POST", "/v1/booking/cashier/shift", { cash: 50 })).body.code).toBe(
      "BOOKING_CASHIER_SHIFT_OPEN"
    )

    // A cash sale and a card sale: both are the shift's sales, only the cash is in the drawer.
    const item = { serviceId: cut.id, providerId: noura.id }
    await call("POST", "/v1/booking/cashier", { paymentMethod: "cash", items: [item] })
    await call("POST", "/v1/booking/cashier", { paymentMethod: "mada", items: [item] })
    const during = (await call("GET", "/v1/booking/cashier/shift")).body.shift
    expect(during).toMatchObject({ sales: 160, invoices: 2, expectedCash: 180 })

    const closed = await call("POST", "/v1/booking/cashier/shift/close", { cash: 170 })
    expect(closed.body).toEqual({
      expectedCash: 180,
      countedCash: 170,
      difference: -10,
      sales: 160,
    })
    expect((await call("GET", "/v1/booking/cashier/shift")).body).toEqual({ shift: null })
    // It is one of the business's shifts, closed with what was counted.
    const shifts = (await call("GET", "/v1/pos/shifts")).body.items
    expect(shifts).toMatchObject([
      { status: "closed", openingCashAmount: 100, closingCashAmount: 170 },
    ])
  })
})
