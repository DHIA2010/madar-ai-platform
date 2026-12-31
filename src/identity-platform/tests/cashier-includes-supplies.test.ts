// @vitest-environment node

// Suppliers, purchases and expenses come with every cashier package, business invoices with its
// احترافي package (decided 28 December 2026): the three are hidden from the apps page, still
// renewed by an account already on one, and the Blue Friday offer is off sale.

import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { beforeEach, describe, expect, it } from "vitest"

import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { PlatformOffersService } from "../pricing/offers"
import { PricingService } from "../pricing/service"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"

let database: PostgresDatabase
let pricing: PricingService
const USER = randomUUID()
const ORG = randomUUID()

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())
  await runIdentityMigrations(database, process.cwd())
  pricing = new PricingService(database)
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'cashier@madar.test', 'hash', 'Cashier', now())`,
    [USER]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status) values ($1, 'Shop', $2, 'active')`,
    [ORG, USER]
  )
})

async function subscribe(application: string, packageId: string | null) {
  await database.query(
    `insert into organization_subscriptions
       (id, organization_id, application, status, source, started_at, current_period_end,
        package_id, billing_interval)
     values ($1, $2, $3, 'active', 'payment', now(), now() + interval '300 days', $4, 'yearly')`,
    [randomUUID(), ORG, application, packageId]
  )
}

describe("the cashier includes suppliers, purchases and expenses", () => {
  it("hides the three apps from the apps page and keeps the cashier's packages saying so", async () => {
    const catalog = await pricing.getCatalog({ includeInactive: false })
    for (const application of ["procurement", "expenses", "invoicing"]) {
      expect(catalog.find((entry) => entry.application === application)?.visible).toBe(false)
    }
    // The cashier itself is Madar POS, a product of its own: off the apps page too, its packages
    // still there for its own billing page.
    expect(catalog.find((entry) => entry.application === "pos")?.visible).toBe(false)
    const pos = catalog.find((entry) => entry.application === "pos")!.packages
    const starter = pos.find((pkg) => pkg.legacyPlanTier === "starter")!
    const pro = pos.find((pkg) => pkg.legacyPlanTier === "pro")!
    expect(starter.entitlements.procurement).toBe(true)
    expect(starter.features).toContain("الموردون والمشتريات والمصروفات")
    expect(pro.entitlements.invoicing).toBe(true)
    expect(pro.features).toContain("فواتير الأعمال وعروض الأسعار")
  })

  it("opens suppliers, purchases and expenses with any cashier package, invoices only with احترافي", async () => {
    const pos = (await pricing.getCatalog({ includeInactive: false })).find(
      (entry) => entry.application === "pos"
    )!.packages
    const starter = pos.find((pkg) => pkg.legacyPlanTier === "starter")!
    // A package that leaves the switch out (as one edited in Madar Admin might) opens them too.
    await database.query(`update platform_packages set entitlements = '{}'::jsonb where id = $1`, [
      starter.id,
    ])
    await subscribe("pos", starter.id)
    const plan = await loadOrganizationEntitlements(database, ORG)
    expect(plan.procurement).toBe(true)
    expect(plan.invoicing).toBe(false)
  })

  it("refuses a new purchase of a hidden app but lets an account already on it renew", async () => {
    const invoicing = (await pricing.getCatalog({ includeInactive: false })).find(
      (entry) => entry.application === "invoicing"
    )!
    const pkg = invoicing.packages.find((entry) => entry.yearlyPriceHalalas)!
    const buy = () =>
      pricing.resolvePurchase({
        application: "invoicing",
        packageId: pkg.id,
        interval: "yearly",
        organizationId: ORG,
      })
    await expect(buy()).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    await subscribe("invoicing", pkg.id)
    await expect(buy()).resolves.toMatchObject({ amountHalalas: pkg.yearlyPriceHalalas })
  })

  it("takes Blue Friday off sale", async () => {
    const offers = new PlatformOffersService(database, pricing)
    expect(await offers.list({ availableOnly: true })).toEqual([])
  })
})
