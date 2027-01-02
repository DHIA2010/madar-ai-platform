// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- the API answers are read loosely here */
//
// The Auto parts plugin (/v1/autoparts/*): a part's numbers and the cars it fits beside the
// product, the customer's car found again by its plate, the visit and its oil change reminder,
// the settings and the plugin switch.

import { randomUUID } from "node:crypto"
import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations, runSqlFile } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"

  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())

  await runIdentityMigrations(database, process.cwd())
  await runSqlFile(
    database,
    `${process.cwd()}/src/project-platform/migrations/001_project_core.sql`
  )

  container = createIdentityPlatform({ mode: "memory" })
  ;(container.infrastructure as { database?: PostgresDatabase }).database = database

  server = createIdentityApiServer(container)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
  await database.end()
})

async function signIn(email: string, orgName: string) {
  const registerResponse = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "VeryStrongPassword123!",
      fullName: "Invoice Test",
      organizationName: orgName,
    }),
  })
  const registration = (await registerResponse.json()) as { verificationToken: string }

  await fetch(`${baseUrl}/v1/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: registration.verificationToken }),
  })

  const loginResponse = await fetch(`${baseUrl}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "VeryStrongPassword123!" }),
  })
  const login = (await loginResponse.json()) as { session: { accessToken: string } }
  const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)

  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Invoice Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"posEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )

  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }

  const token = login.session.accessToken
  // A sale can only use a payment method the branch has actually turned on (see
  // POS_INVOICE_INVALID_PAYMENT_METHOD) -- every catalogue entry defaults to disabled, so "cash"
  // is enabled here for every signed-in actor rather than repeating this in each test.
  await fetch(`${baseUrl}/v1/pos/payment-methods/cash`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true, feePercent: 0, merchantId: null, apiKey: null }),
  })

  // The Auto parts plugin, switched on (it is off until the business turns it on).
  await fetch(`${baseUrl}/v1/plugins/autoparts`, {
    method: "PUT",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled: true }),
  })

  return { token, actor }
}

function authHeaders(token: string) {
  return { "content-type": "application/json", authorization: `Bearer ${token}` }
}

async function call(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: authHeaders(token),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : null) as any }
}

// Brake pads in stock.
async function seedProduct(organizationId: string, workspaceId: string | null) {
  const id = randomUUID()
  await database.query(
    `insert into products
       (id, organization_id, workspace_id, product_type, name, sku, status, stock_quantity,
        cost_price, sell_price, price_includes_tax)
     values ($1, $2, $3, 'simple', 'فحمات فرامل أمامية', $4, 'active', 10, 60, 115, true)`,
    [id, organizationId, workspaceId, `SKU-${id.slice(0, 8)}`]
  )
  return id
}

describe("auto parts", () => {
  it("is refused while the plugin is off", async () => {
    const { token } = await signIn("parts-off@example.com", "Parts Off")
    await call(token, "PUT", "/v1/plugins/autoparts", { enabled: false })
    const refused = await call(token, "GET", "/v1/autoparts/parts")
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe("AUTOPARTS_PLUGIN_OFF")
  })

  it("keeps a part's numbers and the cars it fits beside the product", async () => {
    const { token, actor } = await signIn("parts@example.com", "Parts Shop")
    const productId = await seedProduct(actor.organizationId, actor.workspaceId)

    const empty = await call(token, "GET", `/v1/autoparts/parts/${productId}`)
    expect(empty.status).toBe(200)
    expect(empty.body).toMatchObject({ productId, partNumber: null, altNumbers: [], fitments: [] })

    const saved = await call(token, "PUT", `/v1/autoparts/parts/${productId}`, {
      partNumber: "04465-33450",
      // The part's own number again and one number twice: each is kept once.
      altNumbers: ["0446533450", "D1210", "d-1210", "AN-688WK"],
      brand: "Toyota",
      quality: "original",
      shelf: "A-12",
      warrantyDays: 90,
      fitments: [
        { make: "تويوتا", model: "كامري", yearFrom: 2023, yearTo: 2018 },
        { make: "لكزس", model: "" },
      ],
    })
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual({
      productId,
      partNumber: "04465-33450",
      altNumbers: ["D1210", "AN-688WK"],
      brand: "Toyota",
      quality: "original",
      shelf: "A-12",
      warrantyDays: 90,
      fitments: [
        { make: "تويوتا", model: "كامري", yearFrom: 2018, yearTo: 2023 },
        { make: "لكزس", model: "", yearFrom: null, yearTo: null },
      ],
    })

    // Saved again, it replaces what was there.
    const changed = await call(token, "PUT", `/v1/autoparts/parts/${productId}`, {
      partNumber: "04465-33450",
      shelf: "B-3",
    })
    expect(changed.body).toMatchObject({ shelf: "B-3", altNumbers: [], brand: null, fitments: [] })

    const all = await call(token, "GET", "/v1/autoparts/parts")
    expect(all.body.items).toHaveLength(1)
    expect(all.body.items[0].productId).toBe(productId)

    // A deleted product leaves the list; another business's product is not found.
    await database.query(`update products set deleted_at = now() where id = $1`, [productId])
    expect((await call(token, "GET", "/v1/autoparts/parts")).body.items).toEqual([])
    const other = await signIn("parts-other@example.com", "Other Shop")
    const foreign = await seedProduct(other.actor.organizationId, other.actor.workspaceId)
    expect((await call(token, "PUT", `/v1/autoparts/parts/${foreign}`, {})).status).toBe(404)
    expect((await call(token, "GET", "/v1/autoparts/parts/salla:123")).status).toBe(404)
  })

  it("finds a car again by its plate and reminds of its next oil change", async () => {
    const { token } = await signIn("parts-cars@example.com", "مركز الزيوت")

    const first = await call(token, "POST", "/v1/autoparts/visits", {
      vehicle: {
        customerName: "خالد",
        customerPhone: "0551230009",
        plate: "أ ب ج 1234",
        make: "تويوتا",
        model: "كامري",
        year: 2019,
      },
      invoiceNumber: "INV-000010",
      odometer: 120000,
      oilReminder: { dueDate: "2027-04-02", dueOdometer: 125000 },
    })
    expect(first.status).toBe(201)
    expect(first.body.vehicle).toMatchObject({ plate: "أ ب ج 1234", odometer: 120000 })
    expect(first.body.reminderId).toBeTruthy()

    let reminders = (await call(token, "GET", "/v1/autoparts/reminders")).body.items
    expect(reminders).toHaveLength(1)
    expect(reminders[0]).toMatchObject({
      dueDate: "2027-04-02",
      dueOdometer: 125000,
      status: "pending",
      whatsappNumber: "966551230009",
    })
    expect(reminders[0].message).toContain("خالد")
    expect(reminders[0].message).toContain("تويوتا كامري 2019")
    expect(reminders[0].message).toContain("مركز الزيوت")
    expect(reminders[0].message).toContain("2 أبريل 2027")
    expect(reminders[0].message).toContain("125000")

    // Sent: it stays in the list, marked.
    const sent = await call(token, "PATCH", `/v1/autoparts/reminders/${reminders[0].id}`, {
      status: "sent",
    })
    expect(sent.body.items[0]).toMatchObject({ status: "sent" })
    expect(sent.body.items[0].sentAt).toBeTruthy()

    // The same plate written another way is the same car; its new oil change closes the old
    // reminder and opens the next.
    const second = await call(token, "POST", "/v1/autoparts/visits", {
      vehicle: { plate: "أبج١٢٣٤" },
      invoiceNumber: "INV-000025",
      odometer: 125300,
      oilReminder: { dueOdometer: 130300 },
    })
    expect(second.body.vehicle.id).toBe(first.body.vehicle.id)
    expect(second.body.vehicle).toMatchObject({
      customerName: "خالد",
      make: "تويوتا",
      odometer: 125300,
    })
    reminders = (await call(token, "GET", "/v1/autoparts/reminders")).body.items
    expect(reminders).toHaveLength(1)
    expect(reminders[0]).toMatchObject({ dueDate: null, dueOdometer: 130300, status: "pending" })
    expect(reminders[0].message).toContain("عند وصول العداد إلى 130300 كم")

    // A visit with no reminder leaves the waiting one alone.
    await call(token, "POST", "/v1/autoparts/visits", {
      vehicleId: first.body.vehicle.id,
      invoiceNumber: "INV-000030",
    })
    expect((await call(token, "GET", "/v1/autoparts/reminders")).body.items).toHaveLength(1)

    const found = await call(
      token,
      "GET",
      `/v1/autoparts/vehicles?search=${encodeURIComponent("1234")}`
    )
    expect(found.body.items).toHaveLength(1)
    const byPhone = await call(token, "GET", "/v1/autoparts/vehicles?search=0551230009")
    expect(byPhone.body.items).toHaveLength(1)
    expect((await call(token, "GET", "/v1/autoparts/vehicles?search=9999")).body.items).toEqual([])

    const car = await call(token, "GET", `/v1/autoparts/vehicles/${first.body.vehicle.id}`)
    expect(car.body.visits.map((visit: any) => visit.invoiceNumber).sort()).toEqual([
      "INV-000010",
      "INV-000025",
      "INV-000030",
    ])

    // Done: it leaves the list.
    const done = await call(token, "PATCH", `/v1/autoparts/reminders/${reminders[0].id}`, {
      status: "done",
    })
    expect(done.body.items).toEqual([])

    // Another business sees none of it.
    const other = await signIn("parts-cars-other@example.com", "Other Cars")
    expect((await call(other.token, "GET", "/v1/autoparts/vehicles")).body.items).toEqual([])
    expect(
      (await call(other.token, "GET", `/v1/autoparts/vehicles/${first.body.vehicle.id}`)).status
    ).toBe(404)
  })

  it("keeps the oil interval and the business's own reminder wording", async () => {
    const { token } = await signIn("parts-settings@example.com", "ورشة النخبة")
    const start = await call(token, "GET", "/v1/autoparts/settings")
    expect(start.body).toMatchObject({
      oilIntervalKm: 5000,
      oilIntervalMonths: 3,
      reminderText: null,
    })
    expect(start.body.defaultReminderText).toContain("{السيارة}")

    const saved = await call(token, "PUT", "/v1/autoparts/settings", {
      oilIntervalKm: 10000,
      reminderText: "أهلاً {الاسم}، حان زيت {السيارة} عند {المتجر}. {الموعد}",
    })
    expect(saved.body).toMatchObject({ oilIntervalKm: 10000, oilIntervalMonths: 3 })

    await call(token, "POST", "/v1/autoparts/visits", {
      vehicle: { customerName: "سعد", plate: "ر س ل 77", make: "هيونداي", model: "النترا" },
      oilReminder: { dueDate: "2027-05-01" },
    })
    const reminders = (await call(token, "GET", "/v1/autoparts/reminders")).body.items
    expect(reminders[0].message).toBe(
      "أهلاً سعد، حان زيت هيونداي النترا - ر س ل 77 عند ورشة النخبة. الموعد المقترح: 1 مايو 2027"
    )
    expect(reminders[0].whatsappNumber).toBeNull()
  })
})
