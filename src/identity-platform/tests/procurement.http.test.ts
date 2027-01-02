// @vitest-environment node
//
// Covers the real backend for Suppliers / Purchases / Purchase Returns / Supplier Vouchers
// (migration 094_procurement.sql), especially the stock/cost side effect purchases and returns
// apply directly to the real products table -- the whole point of this backend.

import type { AddressInfo } from "node:net"
import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"
import type { ExtractedInvoice, InvoiceExtractor } from "../procurement/invoice-reader"
import { SupplierInvoicesService } from "../procurement/supplier-invoices-service"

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
      fullName: "Procurement Test",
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
     values ($1, $2, 'hash', 'Procurement Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"posEnabled": true, "ecommerceEnabled": true, "advertisingEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }

  // This file's own purpose is testing procurement CRUD behavior, not the subscription gate
  // itself -- every signed-in org here is pre-subscribed to Supply & Purchase. The gate itself is
  // covered by its own dedicated test below (an org that deliberately skips/undoes this step).
  await mergeOrgSettings(actor.organizationId, { procurementEnabled: true })

  return { token: login.session.accessToken, actor }
}

// pg-mem's jsonb `||` concatenation operator doesn't handle a cast parameter correctly -- read,
// merge in JS, and overwrite instead (same pattern ai-chat.test.ts's own setOrgSettingValue uses).
async function mergeOrgSettings(organizationId: string, patch: Record<string, unknown>) {
  const existing = await database.query<{ settings: Record<string, unknown> }>(
    "select settings from organizations where id = $1",
    [organizationId]
  )
  const merged = { ...(existing.rows[0]?.settings ?? {}), ...patch }
  await database.query("update organizations set settings = $2::jsonb where id = $1", [
    organizationId,
    JSON.stringify(merged),
  ])
}

function authHeaders(token: string) {
  return { "content-type": "application/json", authorization: `Bearer ${token}` }
}

async function seedProduct(
  organizationId: string,
  workspaceId: string | null,
  overrides: { stockQuantity?: number | null; costPrice?: number | null } = {}
) {
  const id = randomUUID()
  await database.query(
    `insert into products
       (id, organization_id, workspace_id, product_type, name, sku, status, stock_quantity, cost_price)
     values ($1, $2, $3, 'simple', 'Test Product', $4, 'active', $5, $6)`,
    [
      id,
      organizationId,
      workspaceId,
      `SKU-${id.slice(0, 8)}`,
      overrides.stockQuantity === undefined ? 10 : overrides.stockQuantity,
      overrides.costPrice === undefined ? 20 : overrides.costPrice,
    ]
  )
  return id
}

async function getProduct(id: string) {
  const result = await database.query<{ stock_quantity: string | null; cost_price: string | null }>(
    `select stock_quantity, cost_price from products where id = $1`,
    [id]
  )
  return {
    stockQuantity:
      result.rows[0].stock_quantity === null ? null : Number(result.rows[0].stock_quantity),
    costPrice: result.rows[0].cost_price === null ? null : Number(result.rows[0].cost_price),
  }
}

async function createSupplier(token: string, overrides: Record<string, unknown> = {}) {
  const response = await fetch(`${baseUrl}/v1/suppliers`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({
      name: "Sunrise Wholesale",
      kind: "local",
      bankDetails: {},
      companyDetails: {},
      ...overrides,
    }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function createPurchase(token: string, overrides: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/v1/purchases`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({
      warehouseId: "wh-main",
      date: "2026-01-10",
      status: "pending",
      ...overrides,
    }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function createReturn(token: string, overrides: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/v1/purchase-returns`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ warehouseId: "wh-main", returnDate: "2026-01-12", ...overrides }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function createVoucher(token: string, overrides: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/v1/supplier-vouchers`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ paymentMethod: "cash", transactionDate: "2026-01-15", ...overrides }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

describe("procurement: suppliers", () => {
  it("creates, lists, updates (full-replace), bulk-status-changes, and soft-deletes a supplier", async () => {
    const { token } = await signIn("suppliers-crud@example.com", "Suppliers Crud")

    const created = await createSupplier(token, { name: "Sunrise Wholesale" })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      name: "Sunrise Wholesale",
      status: "active",
      code: "#SUP-0001",
    })
    const supplierId = String(created.body.id)

    const list = await fetch(`${baseUrl}/v1/suppliers`, { headers: authHeaders(token) })
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(1)

    const updated = await fetch(`${baseUrl}/v1/suppliers/${supplierId}`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({
        name: "Sunrise Wholesale Co.",
        kind: "international",
        bankDetails: {},
        companyDetails: {},
      }),
    })
    expect(updated.status).toBe(200)
    expect((await updated.json()) as Record<string, unknown>).toMatchObject({
      name: "Sunrise Wholesale Co.",
      kind: "international",
    })

    const bulkStatus = await fetch(`${baseUrl}/v1/suppliers/status`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({ ids: [supplierId], status: "inactive" }),
    })
    expect(bulkStatus.status).toBe(200)
    expect((await bulkStatus.json()) as { updated: number }).toEqual({ updated: 1 })

    const deleted = await fetch(`${baseUrl}/v1/suppliers/${supplierId}`, {
      method: "DELETE",
      headers: authHeaders(token),
    })
    expect(deleted.status).toBe(204)
    const afterDelete = await fetch(`${baseUrl}/v1/suppliers`, { headers: authHeaders(token) })
    expect(((await afterDelete.json()) as { items: unknown[] }).items).toHaveLength(0)
  })
})

describe("procurement: purchases update real product stock/cost", () => {
  it("increments stock and reprices to the quantity-weighted average cost", async () => {
    const { token, actor } = await signIn("purchase-stock@example.com", "Purchase Stock")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 10,
      costPrice: 20,
    })

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 30, qty: 5, discount: 0, taxPercent: 0 }],
    })
    expect(purchase.status).toBe(201)
    expect(purchase.body).toMatchObject({ code: "#PUR-0001" })

    const product = await getProduct(productId)
    expect(product.stockQuantity).toBe(15) // 10 + 5
    // 10 on the shelf at 20 and 5 received at 30: (10 x 20 + 5 x 30) / 15.
    expect(product.costPrice).toBeCloseTo(23.3333, 4)
  })

  it("takes the received cost for a product with no cost or an empty shelf, after the line's discount", async () => {
    const { token, actor } = await signIn("purchase-first-cost@example.com", "Purchase First Cost")
    const supplier = await createSupplier(token)
    const noCost = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 10,
      costPrice: null,
    })
    const emptyShelf = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 0,
      costPrice: 99,
    })
    const discounted = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 10,
      costPrice: 20,
    })

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [
        { productId: noCost, netUnitCost: 30, qty: 5, discount: 0, taxPercent: 15 },
        { productId: emptyShelf, netUnitCost: 12, qty: 40, discount: 0, taxPercent: 15 },
        // 10 at 30 less 50 off the line is 25 each.
        { productId: discounted, netUnitCost: 30, qty: 10, discount: 50, taxPercent: 15 },
      ],
    })
    expect(purchase.status).toBe(201)

    expect((await getProduct(noCost)).costPrice).toBe(30)
    expect((await getProduct(emptyShelf)).costPrice).toBe(12)
    // 10 at 20 and 10 at 25.
    expect((await getProduct(discounted)).costPrice).toBe(22.5)
  })

  it("leaves cost_price unchanged when the purchase's unit cost already matches", async () => {
    const { token, actor } = await signIn("purchase-same-cost@example.com", "Purchase Same Cost")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 10,
      costPrice: 20,
    })

    await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 20, qty: 5, discount: 0, taxPercent: 0 }],
    })

    const product = await getProduct(productId)
    expect(product.stockQuantity).toBe(15)
    expect(product.costPrice).toBe(20)
  })

  it("never flips a non-stock-tracked product (stock_quantity NULL) into a tracked one", async () => {
    const { token, actor } = await signIn("purchase-null-stock@example.com", "Purchase Null Stock")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: null,
      costPrice: 20,
    })

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 30, qty: 5, discount: 0, taxPercent: 0 }],
    })
    expect(purchase.status).toBe(201)

    const product = await getProduct(productId)
    expect(product.stockQuantity).toBeNull()
  })

  it("does not re-apply stock/cost when an existing purchase is edited", async () => {
    const { token, actor } = await signIn("purchase-edit@example.com", "Purchase Edit")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 10,
      costPrice: 20,
    })

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 30, qty: 5, discount: 0, taxPercent: 0 }],
    })
    const afterCreate = await getProduct(productId)
    expect(afterCreate.stockQuantity).toBe(15)

    const edited = await fetch(`${baseUrl}/v1/purchases/${String(purchase.body.id)}`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({
        supplierId: supplier.body.id,
        warehouseId: "wh-main",
        date: "2026-01-10",
        status: "received",
        items: [{ productId, netUnitCost: 30, qty: 9, discount: 0, taxPercent: 0 }],
      }),
    })
    expect(edited.status).toBe(200)

    const afterEdit = await getProduct(productId)
    expect(afterEdit.stockQuantity).toBe(15) // unchanged -- editing never re-touches stock
  })
})

describe("procurement: purchase returns", () => {
  it("decrements real stock on creation, with no floor at zero", async () => {
    const { token, actor } = await signIn("return-stock@example.com", "Return Stock")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId, {
      stockQuantity: 2,
      costPrice: 20,
    })

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 20, qty: 9, discount: 0, taxPercent: 0 }],
    })
    // stock is now 11 (2 + 9). Simulate other consumption (e.g. POS sales) dropping it low
    // before the return, so the return -- which is only capped by what was *purchased* (9), not
    // by current stock -- can actually be observed pushing stock negative.
    await database.query(`update products set stock_quantity = 1 where id = $1`, [productId])

    const returned = await createReturn(token, {
      purchaseId: purchase.body.id,
      items: [{ productId, qty: 9 }], // all 9 purchased units are returnable
    })
    expect(returned.status).toBe(201)
    // Returning all 9 originally-purchased units of the purchase's only line item is a full
    // return -- computed server-side, never client-set.
    expect(returned.body).toMatchObject({ code: "#RET-0001", returnQty: 9, status: "full" })

    const product = await getProduct(productId)
    expect(product.stockQuantity).toBe(-8) // 1 - 9, intentionally allowed to go negative
  })

  it("rejects returning more than was actually purchased (across repeat returns)", async () => {
    const { token, actor } = await signIn("return-overclaim@example.com", "Return Overclaim")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId)

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 20, qty: 5, discount: 0, taxPercent: 0 }],
    })

    const firstReturn = await createReturn(token, {
      purchaseId: purchase.body.id,
      items: [{ productId, qty: 3 }],
    })
    expect(firstReturn.status).toBe(201)
    // Only 3 of the 5 originally-purchased units came back -- a partial return.
    expect(firstReturn.body).toMatchObject({ status: "partial" })

    const secondReturn = await createReturn(token, {
      purchaseId: purchase.body.id,
      returnDate: "2026-01-13",
      items: [{ productId, qty: 3 }], // only 2 remain returnable (5 - 3)
    })
    expect(secondReturn.status).toBe(400)
  })

  it("is 'partial' when a return covers every unit of one product but leaves another untouched", async () => {
    const { token, actor } = await signIn("return-multi-line@example.com", "Return Multi Line")
    const supplier = await createSupplier(token)
    const productA = await seedProduct(actor.organizationId, actor.workspaceId)
    const productB = await seedProduct(actor.organizationId, actor.workspaceId)

    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [
        { productId: productA, netUnitCost: 20, qty: 4, discount: 0, taxPercent: 0 },
        { productId: productB, netUnitCost: 20, qty: 2, discount: 0, taxPercent: 0 },
      ],
    })

    // Returns all 4 units of product A (its full purchased qty) but never names product B at
    // all -- not a full return of the purchase, since product B's line was never touched.
    const returned = await createReturn(token, {
      purchaseId: purchase.body.id,
      items: [{ productId: productA, qty: 4 }],
    })
    expect(returned.status).toBe(201)
    expect(returned.body).toMatchObject({ status: "partial" })
  })
})

describe("procurement: supplier vouchers", () => {
  it("creates a voucher linked to a purchase and one unlinked, both listed", async () => {
    const { token, actor } = await signIn("vouchers@example.com", "Vouchers Org")
    const supplier = await createSupplier(token)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId)
    const purchase = await createPurchase(token, {
      supplierId: supplier.body.id,
      items: [{ productId, netUnitCost: 20, qty: 5, discount: 0, taxPercent: 0 }],
    })

    const linked = await createVoucher(token, {
      supplierId: supplier.body.id,
      purchaseId: purchase.body.id,
      type: "payment",
      amount: 50,
    })
    expect(linked.status).toBe(201)
    expect(linked.body).toMatchObject({
      reference: "PV-0001",
      purchaseCode: purchase.body.code,
      // Snapshotted from the organization's currency at creation time (default 'SAR' -- see
      // migration 115) -- never re-derived from the linked purchase or supplier later.
      currency: "SAR",
    })

    const unlinked = await createVoucher(token, {
      supplierId: supplier.body.id,
      type: "receipt",
      amount: 10,
      transactionDate: "2026-01-16",
    })
    expect(unlinked.status).toBe(201)
    expect(unlinked.body).toMatchObject({ reference: "RV-0001", purchaseId: null })

    const list = await fetch(`${baseUrl}/v1/supplier-vouchers`, { headers: authHeaders(token) })
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(2)
  })
})

describe("procurement: access control", () => {
  it("keeps one organization's suppliers/purchases out of another's", async () => {
    const orgA = await signIn("org-a@example.com", "Org A")
    const orgB = await signIn("org-b@example.com", "Org B")

    const created = await createSupplier(orgA.token)
    const crossRead = await fetch(`${baseUrl}/v1/suppliers/${String(created.body.id)}`, {
      headers: authHeaders(orgB.token),
    })
    expect(crossRead.status).toBe(404)

    const list = await fetch(`${baseUrl}/v1/suppliers`, { headers: authHeaders(orgB.token) })
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(0)
  })

  it("refuses an unauthenticated read", async () => {
    expect((await fetch(`${baseUrl}/v1/suppliers`)).status).toBe(401)
    expect((await fetch(`${baseUrl}/v1/purchases`)).status).toBe(401)
  })
})

describe("procurement: application-activation gate", () => {
  it("returns 403 for every route when the organization has not subscribed to Supply & Purchase", async () => {
    const { token, actor } = await signIn("no-subscription@example.com", "No Subscription Org")
    // Undo the procurementEnabled:true that signIn() sets by default for every other test in this
    // file -- this test specifically wants an org that role-permission-wise could use these
    // routes (owner, so suppliers:view/purchases:view are both granted) but hasn't subscribed.
    await mergeOrgSettings(actor.organizationId, { procurementEnabled: false })

    expect((await createSupplier(token)).status).toBe(403)
    expect((await fetch(`${baseUrl}/v1/suppliers`, { headers: authHeaders(token) })).status).toBe(
      403
    )
    // A well-formed body (valid shape, fake-but-correctly-formatted ids) so Zod validation passes
    // and the request actually reaches the subscription gate, rather than failing validation
    // first for an unrelated reason.
    expect(
      (
        await createPurchase(token, {
          supplierId: randomUUID(),
          items: [{ productId: randomUUID(), netUnitCost: 10, qty: 1, discount: 0, taxPercent: 0 }],
        })
      ).status
    ).toBe(403)
    expect((await fetch(`${baseUrl}/v1/purchases`, { headers: authHeaders(token) })).status).toBe(
      403
    )
    expect(
      (await fetch(`${baseUrl}/v1/purchase-returns`, { headers: authHeaders(token) })).status
    ).toBe(403)
    expect(
      (await fetch(`${baseUrl}/v1/supplier-vouchers`, { headers: authHeaders(token) })).status
    ).toBe(403)
  })

  it("returns 403 once an active trial lapses, even though procurementEnabled is still true", async () => {
    const { token, actor } = await signIn("lapsed-trial@example.com", "Lapsed Trial Org")
    await mergeOrgSettings(actor.organizationId, {
      procurementTrialEndsAt: new Date(Date.now() - 1000).toISOString(),
    })

    expect((await fetch(`${baseUrl}/v1/suppliers`, { headers: authHeaders(token) })).status).toBe(
      403
    )
  })
})

describe("procurement: supplier invoices", () => {
  // A stand-in for Claude: returns a fixed reading of the invoice.
  function stubExtractor(lines: ExtractedInvoice["lines"]): InvoiceExtractor {
    return {
      extract: async () => ({
        supplierName: "Sunrise Wholesale",
        invoiceNumber: "INV-7781",
        invoiceDate: "2026-10-30",
        lines,
      }),
    }
  }

  it("matches lines by remembered code, then SKU, then name, and remembers confirmed codes", async () => {
    const { token, actor } = await signIn("invoice-scan@example.com", "Invoice Scan")
    const supplierId = String((await createSupplier(token)).body.id)
    const rice = await seedProduct(actor.organizationId, actor.workspaceId)
    await database.query(
      `update products set name = 'أرز بسمتي 5 كجم', sku = 'RICE-5' where id = $1`,
      [rice]
    )
    const sugar = await seedProduct(actor.organizationId, actor.workspaceId)
    await database.query(`update products set name = 'سكر ناعم', sku = 'SUG-1' where id = $1`, [
      sugar,
    ])

    const lines = [
      {
        code: "WT-88213",
        name: "أرز بسمتي ٥ كيلو",
        qty: 20,
        unitCost: 31.5,
        discount: 0,
        taxPercent: 15,
      },
      { code: "rice-5", name: "Basmati rice", qty: 2, unitCost: 30, discount: 0, taxPercent: null },
      { code: null, name: "سكر  ناعم", qty: 5, unitCost: 4, discount: 1, taxPercent: 15 },
      { code: "ZZ-1", name: "منتج غير معروف", qty: 1, unitCost: 9, discount: 0, taxPercent: null },
    ]
    const service = new SupplierInvoicesService(database, null, stubExtractor(lines))
    const file = { fileBase64: Buffer.from("%PDF-1.4 test").toString("base64") }
    const scan = () =>
      service.scan({
        organizationId: actor.organizationId,
        supplierId,
        contentType: "application/pdf",
        ...file,
      })

    const first = await scan()
    expect(first).toMatchObject({ invoiceNumber: "INV-7781", attachmentUrl: null })
    expect(first.lines.map((line) => line.match?.by ?? null)).toEqual([null, "sku", "name", null])
    expect(first.lines[2].match?.productId).toBe(sugar)

    // The user confirms WT-88213 is the rice; the next invoice from this supplier matches it.
    const remembered = await fetch(`${baseUrl}/v1/purchases/supplier-codes`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        supplierId,
        links: [
          { code: "WT-88213", name: "أرز بسمتي ٥ كيلو", productId: rice },
          // A line with no code is remembered by its name.
          { code: null, name: "منتج غير معروف", productId: sugar },
        ],
      }),
    })
    expect(await remembered.json()).toEqual({ saved: 2 })

    const second = await scan()
    expect(second.lines[0].match).toMatchObject({ productId: rice, by: "memory" })
    // ZZ-1 has a code, so its name alone doesn't match it; a code-less line with that name would.
    expect(second.lines[3].match).toBeNull()

    // A receipt with no codes: the line the user matched by name before now matches from memory.
    const receipt = await new SupplierInvoicesService(
      database,
      null,
      stubExtractor([
        { code: null, name: "منتج  غير معروف", qty: 1, unitCost: 9, discount: 0, taxPercent: null },
      ])
    ).scan({ organizationId: actor.organizationId, supplierId, contentType: "image/jpeg", ...file })
    expect(receipt.lines[0].match).toMatchObject({ productId: sugar, by: "memory" })
  })

  it("keeps the supplier invoice on the purchase", async () => {
    const { token, actor } = await signIn("invoice-attach@example.com", "Invoice Attach")
    const supplierId = String((await createSupplier(token)).body.id)
    const productId = await seedProduct(actor.organizationId, actor.workspaceId)

    const created = await createPurchase(token, {
      supplierId,
      warehouseId: actor.workspaceId,
      items: [{ productId, netUnitCost: 20, qty: 1, discount: 0, taxPercent: 0 }],
      invoiceAttachmentUrl: "https://files.example.com/purchase-invoices/a.pdf",
    })
    expect(created.status).toBe(201)
    expect(created.body.invoiceAttachmentUrl).toBe(
      "https://files.example.com/purchase-invoices/a.pdf"
    )
    // The branch comes back by name, not just its id.
    expect(created.body.warehouseName).toBe("Invoice Attach Workspace")
  })

  it("refuses to remember a code for another organization's product", async () => {
    const other = await signIn("invoice-other@example.com", "Invoice Other")
    const foreignProduct = await seedProduct(other.actor.organizationId, other.actor.workspaceId)
    const { token } = await signIn("invoice-own@example.com", "Invoice Own")
    const supplierId = String((await createSupplier(token)).body.id)

    const response = await fetch(`${baseUrl}/v1/purchases/supplier-codes`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        supplierId,
        links: [{ code: "X-1", name: "X", productId: foreignProduct }],
      }),
    })
    expect(await response.json()).toEqual({ saved: 0 })
  })
})

describe("private files", () => {
  // In-memory stand-in for the S3 bucket.
  function useFakeStorage(files: Record<string, string>) {
    const base = "https://bucket.example.com"
    ;(container.infrastructure as { objectStorage?: unknown }).objectStorage = {
      uploadPublicObject: async ({ key }: { key: string }) => `${base}/${key}`,
      keyFromUrl: (url: string) => (url.startsWith(`${base}/`) ? url.slice(base.length + 1) : null),
      readObject: async (key: string) =>
        key in files ? { body: Buffer.from(files[key]), contentType: "application/pdf" } : null,
    }
    return (key: string) => `${base}/${key}`
  }

  async function openFile(token: string, url: string) {
    const response = await fetch(`${baseUrl}/v1/files/private?url=${encodeURIComponent(url)}`, {
      headers: authHeaders(token),
    })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  it("opens an organization's own supplier invoice and refuses anyone else's", async () => {
    const own = await signIn("files-own@example.com", "Files Own")
    const other = await signIn("files-other@example.com", "Files Other")
    const ownKey = `purchase-invoices/${own.actor.organizationId}/a.pdf`
    const otherKey = `purchase-invoices/${other.actor.organizationId}/b.pdf`
    const urlFor = useFakeStorage({ [ownKey]: "own invoice", [otherKey]: "other invoice" })

    const opened = await openFile(own.token, urlFor(ownKey))
    expect(opened.status).toBe(200)
    expect(Buffer.from(String(opened.body.dataBase64), "base64").toString()).toBe("own invoice")
    expect(opened.body.contentType).toBe("application/pdf")

    expect((await openFile(own.token, urlFor(otherKey))).status).toBe(403)
  })

  it("keeps another organization's payment receipt and unknown folders closed", async () => {
    const own = await signIn("files-receipts@example.com", "Files Receipts")
    const other = await signIn("files-receipts-other@example.com", "Files Receipts Other")
    const ownReceipt = `subscription-receipts/${own.actor.organizationId}/r.pdf`
    const urlFor = useFakeStorage({
      [ownReceipt]: "receipt",
      [`subscription-receipts/${other.actor.organizationId}/r.pdf`]: "x",
      [`products/${own.actor.organizationId}/p.png`]: "x",
    })

    expect((await openFile(own.token, urlFor(ownReceipt))).status).toBe(200)
    expect(
      (
        await openFile(
          own.token,
          urlFor(`subscription-receipts/${other.actor.organizationId}/r.pdf`)
        )
      ).status
    ).toBe(403)
    expect(
      (await openFile(own.token, urlFor(`products/${own.actor.organizationId}/p.png`))).status
    ).toBe(403)
    expect((await openFile(own.token, "https://elsewhere.example.com/x.pdf")).status).toBe(404)
  })
})
