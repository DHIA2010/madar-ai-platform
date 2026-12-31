// @vitest-environment node

import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import { IdentityError } from "../application/errors/IdentityError"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { MoyasarBillingRepository } from "../billing/moyasar/repository"
import { MoyasarBillingService } from "../billing/moyasar/service"
import type { MoyasarWebhookPayload } from "../billing/moyasar/types"
import { CouponService } from "../coupons/service"
import { PlatformOffersService } from "../pricing/offers"
import { PricingService } from "../pricing/service"
import { AddonsService } from "../subscriptions/addons"
import type { PurchasableApplication } from "../subscriptions/types"

let database: PostgresDatabase
let service: MoyasarBillingService
let pricing: PricingService

// The seeded package that corresponds to an old account-wide tier, bought monthly -- what every
// checkout in this file used to express as `planTier`.
async function tierPackage(
  application: PurchasableApplication,
  tier: "starter" | "growth" | "pro"
) {
  const catalog = await pricing.getCatalog({ includeInactive: false })
  const pkg = catalog
    .find((entry) => entry.application === application)!
    .packages.find((entry) => entry.legacyPlanTier === tier)!
  // Madar One is sold by the year (pricing/service.ts yearlyOnly).
  return { packageId: pkg.id, interval: "yearly" as const, price: pkg.yearlyPriceHalalas! }
}

async function checkout(application: PurchasableApplication, tier: "starter" | "growth" | "pro") {
  const { packageId, interval } = await tierPackage(application, tier)
  return service.createCheckoutIntent(actor(), { application, packageId, interval })
}

const ORG_A = randomUUID()
const ORG_B = randomUUID()
const USER_A = randomUUID()

function actor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: USER_A,
    sessionId: randomUUID(),
    organizationId: ORG_A,
    workspaceId: null,
    roles: ["owner"],
    modulePermissions: ["settings:edit"],
    ...overrides,
  }
}

async function getOrgSettings(organizationId: string): Promise<Record<string, unknown>> {
  const result = await database.query<{ settings: Record<string, unknown> }>(
    "select settings from organizations where id = $1",
    [organizationId]
  )
  return result.rows[0]?.settings ?? {}
}

async function setOrgSettingValue(organizationId: string, key: string, value: unknown) {
  const existing = await getOrgSettings(organizationId)
  const merged = { ...existing, [key]: value }
  await database.query("update organizations set settings = $2::jsonb where id = $1", [
    organizationId,
    JSON.stringify(merged),
  ])
}

async function countAuditLogs(entityId: string): Promise<number> {
  const result = await database.query<{ count: string }>(
    "select count(*)::text as count from audit_logs where entity_id = $1",
    [entityId]
  )
  return Number(result.rows[0]?.count ?? "0")
}

function mockFetchPaymentOnce(payment: {
  id: string
  status: string
  amount: number
  currency: string
  metadata?: Record<string, unknown>
}) {
  ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    ok: true,
    json: async () => payment,
  })
}

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())
  await runIdentityMigrations(database, process.cwd())

  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'moyasar-test@madar.test', 'hash', 'Moyasar Test', now())`,
    [USER_A]
  )
  await database.query(
    // In Madar POS: the cashier, which these checkouts buy, is sold to that portal's accounts.
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'Org A', $2, 'active', '{"portals": "pos"}'::jsonb)`,
    [ORG_A, USER_A]
  )
  await database.query(
    // In Madar POS: the cashier, which these checkouts buy, is sold to that portal's accounts.
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'Org B', $2, 'active', '{"portals": "pos"}'::jsonb)`,
    [ORG_B, USER_A]
  )

  process.env.MOYASAR_PUBLISHABLE_KEY = "pk_test_fixture"
  process.env.MOYASAR_SECRET_KEY = "sk_test_fixture"
  process.env.MOYASAR_WEBHOOK_SECRET = "whsec_fixture"

  vi.stubGlobal("fetch", vi.fn())

  pricing = new PricingService(database)
  service = new MoyasarBillingService(
    database,
    new MoyasarBillingRepository(database),
    pricing,
    new CouponService(database)
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.MOYASAR_PUBLISHABLE_KEY
  delete process.env.MOYASAR_SECRET_KEY
  delete process.env.MOYASAR_WEBHOOK_SECRET
})

describe("createCheckoutIntent", () => {
  it("prices each package from its current Madar Admin price and returns the publishable key", async () => {
    for (const tier of ["starter", "growth", "pro"] as const) {
      const result = await checkout("advertising", tier)
      expect(result.amount).toBe((await tierPackage("advertising", tier)).price)
      expect(result.currency).toBe("SAR")
      expect(result.publishableKey).toBe("pk_test_fixture")
      expect(result.checkoutId).toBeTruthy()
    }
  })

  it("fails fast with a clear service-unavailable error when Moyasar isn't configured", async () => {
    delete process.env.MOYASAR_PUBLISHABLE_KEY
    await expect(checkout("pos", "starter")).rejects.toThrow(IdentityError)
  })
})

describe("confirmCheckout", () => {
  it("flips the application on, sets the plan tier, and clears any trial marker on a genuinely matching paid payment", async () => {
    const intent = await checkout("pos", "growth")
    await setOrgSettingValue(ORG_A, "posTrialEndsAt", new Date(Date.now() + 99999).toISOString())

    mockFetchPaymentOnce({
      id: "pay_123",
      status: "paid",
      amount: intent.amount,
      currency: intent.currency,
    })

    const result = await service.confirmCheckout(actor(), {
      checkoutId: intent.checkoutId,
      moyasarPaymentId: "pay_123",
    })

    expect(result.status).toBe("paid")
    const settings = await getOrgSettings(ORG_A)
    expect(settings.posEnabled).toBe(true)
    expect(settings.currentPlanTier).toBe("growth")
    expect(settings.posTrialEndsAt).toBe("")
    expect(await countAuditLogs(intent.checkoutId)).toBe(1)
  })

  it("marks the payment failed and leaves settings untouched when the Moyasar amount doesn't match what was charged for", async () => {
    const intent = await checkout("ecommerce", "pro")
    mockFetchPaymentOnce({
      id: "pay_tampered",
      status: "paid",
      amount: 1, // doesn't match the pro-tier amount this checkout was created for
      currency: intent.currency,
    })

    const result = await service.confirmCheckout(actor(), {
      checkoutId: intent.checkoutId,
      moyasarPaymentId: "pay_tampered",
    })

    expect(result.status).toBe("failed")
    const settings = await getOrgSettings(ORG_A)
    expect(settings.ecommerceEnabled).toBeUndefined()
  })

  it("is idempotent -- confirming an already-paid checkout a second time is a no-op, not a double-apply", async () => {
    const intent = await checkout("advertising", "starter")
    mockFetchPaymentOnce({
      id: "pay_once",
      status: "paid",
      amount: intent.amount,
      currency: intent.currency,
    })
    await service.confirmCheckout(actor(), {
      checkoutId: intent.checkoutId,
      moyasarPaymentId: "pay_once",
    })

    const second = await service.confirmCheckout(actor(), {
      checkoutId: intent.checkoutId,
      moyasarPaymentId: "pay_once",
    })

    expect(second.status).toBe("paid")
    expect(await countAuditLogs(intent.checkoutId)).toBe(1)
    expect(global.fetch).toHaveBeenCalledTimes(1) // second call short-circuits before any re-fetch
  })

  it("rejects a checkout that belongs to a different organization", async () => {
    const intent = await checkout("pos", "starter")

    await expect(
      service.confirmCheckout(actor({ organizationId: ORG_B }), {
        checkoutId: intent.checkoutId,
        moyasarPaymentId: "pay_cross_org",
      })
    ).rejects.toThrow(IdentityError)
  })
})

describe("handleWebhookEvent", () => {
  function webhookPayload(input: {
    checkoutId: string
    status: string
    amount: number
    currency: string
  }): MoyasarWebhookPayload {
    return {
      id: "evt_1",
      type: "payment_paid",
      secret_token: "whsec_fixture",
      data: {
        id: "pay_webhook",
        status: input.status,
        amount: input.amount,
        currency: input.currency,
        metadata: { checkout_id: input.checkoutId },
      },
    }
  }

  it("flips settings straight from the webhook payload, with no outbound Moyasar API call", async () => {
    const intent = await checkout("madarApps", "pro")

    await service.handleWebhookEvent(
      webhookPayload({
        checkoutId: intent.checkoutId,
        status: "paid",
        amount: intent.amount,
        currency: intent.currency,
      })
    )

    const settings = await getOrgSettings(ORG_A)
    expect(settings.madarAppsEnabled).toBe(true)
    expect(settings.currentPlanTier).toBe("pro")
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it("is a silent no-op for a checkout_id it doesn't recognize", async () => {
    await expect(
      service.handleWebhookEvent(
        webhookPayload({ checkoutId: randomUUID(), status: "paid", amount: 9900, currency: "SAR" })
      )
    ).resolves.toBeUndefined()
  })

  it("does not re-apply once a checkout is already paid", async () => {
    const intent = await checkout("pos", "starter")
    const payload = webhookPayload({
      checkoutId: intent.checkoutId,
      status: "paid",
      amount: intent.amount,
      currency: intent.currency,
    })

    await service.handleWebhookEvent(payload)
    await service.handleWebhookEvent(payload)

    expect(await countAuditLogs(intent.checkoutId)).toBe(1)
  })
})

describe("coupons at checkout", () => {
  async function createCoupon(overrides: Partial<Parameters<CouponService["create"]>[0]> = {}) {
    return new CouponService(database).create(
      {
        code: "SAVE20",
        discountType: "percentage",
        discountValue: 20,
        applications: [],
        packageIds: [],
        billingIntervals: ["monthly", "yearly"],
        usageLimit: null,
        expiresOn: null,
        isActive: true,
        ...overrides,
      },
      USER_A
    )
  }

  async function pay(intent: { checkoutId: string; amount: number; currency: string }) {
    await service.handleWebhookEvent({
      id: "evt_coupon",
      type: "payment_paid",
      secret_token: "whsec_fixture",
      data: {
        id: `pay_${intent.checkoutId}`,
        status: "paid",
        amount: intent.amount,
        currency: intent.currency,
        metadata: { checkout_id: intent.checkoutId },
      },
    })
  }

  it("charges the discounted price and counts the use only once the payment succeeds", async () => {
    await createCoupon()
    const { packageId, interval, price } = await tierPackage("pos", "growth")

    const intent = await service.createCheckoutIntent(actor(), {
      application: "pos",
      packageId,
      interval,
      couponCode: "save20",
    })
    expect(intent.amount).toBe(price - Math.round(price * 0.2))

    const coupons = new CouponService(database)
    expect((await coupons.list())[0].usedCount).toBe(0)
    await pay(intent)
    await pay(intent)
    expect((await coupons.list())[0].usedCount).toBe(1)
  })

  it("refuses an exhausted coupon, and never discounts below 1 SAR", async () => {
    await createCoupon({
      code: "ONCE",
      usageLimit: 1,
      discountType: "fixed",
      discountValue: 1_000_000,
    })
    const { packageId, interval } = await tierPackage("pos", "starter")

    const first = await service.createCheckoutIntent(actor(), {
      application: "pos",
      packageId,
      interval,
      couponCode: "ONCE",
    })
    expect(first.amount).toBe(100)
    await pay(first)

    await expect(
      service.createCheckoutIntent(actor(), {
        application: "pos",
        packageId,
        interval,
        couponCode: "ONCE",
      })
    ).rejects.toMatchObject({ code: "COUPON_EXHAUSTED" })
  })
})

describe("a package's multi-year offer", () => {
  async function posBasic() {
    const catalog = await pricing.getCatalog({ includeInactive: false })
    return catalog
      .find((entry) => entry.application === "pos")!
      .packages.find((entry) => entry.legacyPlanTier === "starter")!
  }

  it("charges the offer price for its years, then keeps one normal year as the renewal price", async () => {
    const pkg = await posBasic()
    expect(pkg.offer).toMatchObject({ priceHalalas: 169900, years: 2 })

    const intent = await service.createCheckoutIntent(actor(), {
      application: "pos",
      packageId: pkg.id,
      interval: "yearly",
      extraBranches: 1,
      offer: true,
    })
    // 1,699 for the two years, plus one extra branch for each of them.
    expect(intent.amount).toBe(169900 + 2 * pkg.extraBranchYearlyHalalas!)

    await service.handleWebhookEvent({
      id: "evt_offer",
      type: "payment_paid",
      secret_token: "whsec_fixture",
      data: {
        id: "pay_offer",
        status: "paid",
        amount: intent.amount,
        currency: intent.currency,
        metadata: { checkout_id: intent.checkoutId },
      },
    })
    const subscription = await database.query<{
      current_period_end: string
      price_halalas: number
      billing_interval: string
    }>(
      "select current_period_end, price_halalas, billing_interval from organization_subscriptions where organization_id = $1 and application = 'pos'",
      [ORG_A]
    )
    const row = subscription.rows[0]
    const days = (new Date(row.current_period_end).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(725)
    expect(days).toBeLessThan(735)
    expect(row.billing_interval).toBe("yearly")
    expect(Number(row.price_halalas)).toBe(pkg.yearlyPriceHalalas! + pkg.extraBranchYearlyHalalas!)
  })

  it("is refused monthly, with a coupon, on a package without one, and after its last day", async () => {
    const pkg = await posBasic()
    const buy = (overrides: Record<string, unknown>) =>
      service.createCheckoutIntent(actor(), {
        application: "pos",
        packageId: pkg.id,
        interval: "yearly",
        offer: true,
        ...overrides,
      })

    await expect(buy({ interval: "monthly" })).rejects.toMatchObject({
      code: "PACKAGE_NOT_PURCHASABLE",
    })
    await expect(buy({ couponCode: "ANY" })).rejects.toMatchObject({
      code: "COUPON_NOT_WITH_OFFER",
    })
    const growth = await tierPackage("pos", "growth")
    await expect(buy({ packageId: growth.packageId })).rejects.toMatchObject({
      code: "PACKAGE_NOT_PURCHASABLE",
    })

    // Madar Admin sets a last day that has passed: the offer is gone, the package still sells.
    await pricing.updatePackage(pkg.id, {
      ...pkg,
      offer: { ...pkg.offer!, endsOn: "2020-01-01" },
    })
    await expect(buy({})).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    const ordinary = await buy({ offer: false })
    expect(ordinary.amount).toBe(pkg.yearlyPriceHalalas)
  })
})

describe("Madar Admin's offers (العروض)", () => {
  function withOffers() {
    const offers = new PlatformOffersService(database, pricing)
    return {
      offers,
      billing: new MoyasarBillingService(
        database,
        new MoyasarBillingRepository(database),
        pricing,
        new CouponService(database),
        offers
      ),
    }
  }
  const daysLeft = (end: string) => (new Date(end).getTime() - Date.now()) / 86_400_000

  it("sells Blue Friday: two years of the dearest cashier package with Accounting, Promotions and the daily report", async () => {
    const { offers, billing } = withOffers()
    // Taken off sale on 28 December 2026; Madar Admin switches it back on.
    await database.query(
      `update platform_offers set is_active = true where id = 'b0f00000-0000-4000-8000-000000000001'`
    )
    const [offer] = await offers.list({ availableOnly: true })
    const catalog = await pricing.getCatalog({ includeInactive: false })
    const dearest = [...catalog.find((entry) => entry.application === "pos")!.packages].sort(
      (a, b) => (b.yearlyPriceHalalas ?? 0) - (a.yearlyPriceHalalas ?? 0)
    )[0]
    expect(offer).toMatchObject({
      title: "عرض الجمعة الزرقاء",
      priceHalalas: 169900,
      years: 2,
      bonusApplications: ["accounting", "promotions"],
      bonusAddons: ["whatsapp_daily_report"],
      package: { id: dearest.id },
      available: true,
    })
    expect(offer.regularHalalas).toBeGreaterThan(offer.priceHalalas)

    const intent = await billing.createOfferCheckout(actor(), { offerId: offer.id })
    expect(intent.amount).toBe(169900)
    await billing.handleWebhookEvent({
      id: "evt_blue",
      type: "payment_paid",
      secret_token: "whsec_fixture",
      data: {
        id: "pay_blue",
        status: "paid",
        amount: intent.amount,
        currency: intent.currency,
        metadata: { checkout_id: intent.checkoutId },
      },
    })

    const subscriptions = await database.query<{
      application: string
      status: string
      package_id: string | null
      current_period_end: string
      price_halalas: number | null
    }>(
      "select application, status, package_id, current_period_end, price_halalas from organization_subscriptions where organization_id = $1",
      [ORG_A]
    )
    const byApp = new Map(subscriptions.rows.map((row) => [row.application, row]))
    for (const application of ["pos", "accounting", "promotions"]) {
      const row = byApp.get(application)!
      expect(row.status).toBe("active")
      expect(daysLeft(row.current_period_end)).toBeGreaterThan(725)
      expect(daysLeft(row.current_period_end)).toBeLessThan(735)
    }
    // The cashier renews at its normal yearly price after the two years.
    expect(byApp.get("pos")!.package_id).toBe(dearest.id)
    expect(Number(byApp.get("pos")!.price_halalas)).toBe(dearest.yearlyPriceHalalas)
    const settings = await getOrgSettings(ORG_A)
    expect(settings).toMatchObject({
      posEnabled: true,
      accountingEnabled: true,
      promotionsEnabled: true,
    })
    const addon = await new AddonsService(database).active(ORG_A, "whatsapp_daily_report")
    expect(daysLeft(addon!.currentPeriodEnd)).toBeGreaterThan(725)
  })

  it("can't be bought once Madar Admin switches it off or its last day has passed", async () => {
    const { offers, billing } = withOffers()
    const [offer] = await offers.list({ availableOnly: false })
    await offers.save(offer.id, { ...offer, isActive: false })
    expect(await offers.list({ availableOnly: true })).toHaveLength(0)
    await expect(billing.createOfferCheckout(actor(), { offerId: offer.id })).rejects.toMatchObject(
      { code: "OFFER_NOT_AVAILABLE" }
    )
    await offers.save(offer.id, { ...offer, isActive: true, endsOn: "2020-01-01" })
    await expect(billing.createOfferCheckout(actor(), { offerId: offer.id })).rejects.toMatchObject(
      { code: "OFFER_NOT_AVAILABLE" }
    )
  })
})

describe("add-on checkout", () => {
  const paid = (checkoutId: string, amount: number): MoyasarWebhookPayload => ({
    id: "evt_addon",
    type: "payment_paid",
    secret_token: "whsec_fixture",
    data: {
      id: `pay_${checkoutId.slice(0, 6)}`,
      status: "paid",
      amount,
      currency: "SAR",
      metadata: { checkout_id: checkoutId },
    },
  })

  it("prices the WhatsApp report add-on from Madar Admin and runs it for the period paid", async () => {
    // Off sale since the WhatsApp messaging app replaced it (migration 208); Madar Admin can still
    // put an add-on back on sale.
    await new AddonsService(database).updatePrice(
      "whatsapp_daily_report",
      { monthlyPriceHalalas: 7000, yearlyPriceHalalas: 75000, isActive: true },
      USER_A
    )
    const monthly = await service.createAddonCheckout(actor(), {
      addonCode: "whatsapp_daily_report",
      interval: "monthly",
    })
    expect(monthly.amount).toBe(7000)
    const yearly = await service.createAddonCheckout(actor(), {
      addonCode: "whatsapp_daily_report",
      interval: "yearly",
    })
    expect(yearly.amount).toBe(75000)

    await service.handleWebhookEvent(paid(monthly.checkoutId, monthly.amount))
    const addons = new AddonsService(database)
    const first = await addons.active(ORG_A, "whatsapp_daily_report")
    expect(first?.interval).toBe("monthly")

    // Paying again extends from the running period's end, not from today.
    await service.handleWebhookEvent(paid(yearly.checkoutId, yearly.amount))
    const second = await addons.active(ORG_A, "whatsapp_daily_report")
    const expected = new Date(first!.currentPeriodEnd)
    expected.setUTCFullYear(expected.getUTCFullYear() + 1)
    expect(second?.currentPeriodEnd).toBe(expected.toISOString())
    expect(await addons.active(ORG_B, "whatsapp_daily_report")).toBeNull()
  })

  it("refuses an unknown add-on and one taken off sale", async () => {
    await expect(
      service.createAddonCheckout(actor(), { addonCode: "nope", interval: "monthly" })
    ).rejects.toMatchObject({ code: "ADDON_NOT_FOUND" })
    await new AddonsService(database).updatePrice(
      "whatsapp_daily_report",
      { monthlyPriceHalalas: 7000, yearlyPriceHalalas: 75000, isActive: false },
      USER_A
    )
    await expect(
      service.createAddonCheckout(actor(), {
        addonCode: "whatsapp_daily_report",
        interval: "monthly",
      })
    ).rejects.toMatchObject({ code: "ADDON_UNAVAILABLE" })
  })
})
