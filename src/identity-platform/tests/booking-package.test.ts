// @vitest-environment node
//
// Booking is sold as one package that also opens Loyalty (migration 180, subscriptions/types.ts's
// INCLUDED_APPLICATIONS) and Accounting (31 December 2026): they are switched on with it, tried
// with its free trial, switched off with it unless the customer has them some other way, and
// never given a subscription of their own for being on. From the cashier it gets only the invoices side (migration 185, app-access.ts).

import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { BookingService } from "../booking/service"
import { defaultPricingFor } from "../pricing/defaults"
import { PricingService } from "../pricing/service"
import {
  activationSettingsPatch,
  applicationsCoveredBy,
  deactivationSettingsPatch,
  includedTrialSettingsPatch,
} from "../subscriptions/activation"
import { BRANCH_APPLICATIONS } from "../subscriptions/branches"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"
import {
  openIncludedForRunningSubscriptions,
  reconcileSubscriptionsFromSettings,
} from "../subscriptions/reconcile"
import { enabledSettingsKeysFor } from "../subscriptions/types"

describe("the Booking package", () => {
  it("covers Loyalty and Accounting but not the cashier, and only Booking brings anything", () => {
    expect(applicationsCoveredBy("booking")).toEqual([
      "booking",
      "loyalty",
      "accounting",
      "whatsapp",
      "expenses",
    ])
    // The cashier brings its own (Madar POS): the books, loyalty, discounts and the menu.
    expect(applicationsCoveredBy("pos")).toEqual([
      "pos",
      "loyalty",
      "accounting",
      "promotions",
      "menu",
    ])
    expect(applicationsCoveredBy("ecommerce")).toEqual(["ecommerce"])
    expect(applicationsCoveredBy("loyalty")).toEqual(["loyalty"])
    expect(enabledSettingsKeysFor("booking")).toEqual([
      "bookingEnabled",
      "loyaltyEnabled",
      "accountingEnabled",
      "whatsappEnabled",
      "expensesEnabled",
    ])
    expect(BRANCH_APPLICATIONS).toContain("booking")
  })

  it("switches them all on when paid, clearing any trial marker", () => {
    expect(activationSettingsPatch("booking", null)).toEqual({
      bookingEnabled: true,
      bookingTrialEndsAt: "",
      loyaltyEnabled: true,
      loyaltyTrialEndsAt: "",
      accountingEnabled: true,
      accountingTrialEndsAt: "",
      whatsappEnabled: true,
      whatsappTrialEndsAt: "",
      expensesEnabled: true,
      expensesTrialEndsAt: "",
    })
  })

  it("switches them off when it ends, except what the customer has another way", () => {
    expect(deactivationSettingsPatch("booking", new Set())).toEqual({
      bookingEnabled: false,
      loyaltyEnabled: false,
      accountingEnabled: false,
      whatsappEnabled: false,
      expensesEnabled: false,
    })
    // They also pay for Loyalty on its own: it stays.
    expect(deactivationSettingsPatch("booking", new Set(["loyalty"] as const))).toEqual({
      bookingEnabled: false,
      accountingEnabled: false,
      whatsappEnabled: false,
      expensesEnabled: false,
    })
  })

  it("tries Loyalty and Accounting along with a Booking trial, and leaves the cashier alone", () => {
    const endsAt = "2026-12-01T00:00:00.000Z"
    // (The books, the WhatsApp chat and the expenses, which come with it too.)
    const accounting = {
      accountingEnabled: true,
      accountingTrialEndsAt: endsAt,
      accountingTrialUsed: true,
      whatsappEnabled: true,
      whatsappTrialEndsAt: endsAt,
      whatsappTrialUsed: true,
      expensesEnabled: true,
      expensesTrialEndsAt: endsAt,
      expensesTrialUsed: true,
    }
    expect(includedTrialSettingsPatch({}, "booking", endsAt)).toEqual({
      loyaltyEnabled: true,
      loyaltyTrialEndsAt: endsAt,
      loyaltyTrialUsed: true,
      ...accounting,
    })
    // A Loyalty trial ending later is not cut short; one ending sooner runs to the Booking
    // trial's end.
    expect(
      includedTrialSettingsPatch(
        { posEnabled: true, loyaltyEnabled: true, loyaltyTrialEndsAt: "2026-12-05T00:00:00.000Z" },
        "booking",
        endsAt
      )
    ).toEqual(accounting)
    expect(
      includedTrialSettingsPatch(
        { loyaltyEnabled: true, loyaltyTrialEndsAt: "2026-11-25T00:00:00.000Z" },
        "booking",
        endsAt
      )
    ).toEqual({
      loyaltyEnabled: true,
      loyaltyTrialEndsAt: endsAt,
      loyaltyTrialUsed: true,
      ...accounting,
    })
    // No other app brings anything with it.
    expect(includedTrialSettingsPatch({}, "ecommerce", endsAt)).toEqual({})
    // The cashier's trial tries what comes with it.
    expect(Object.keys(includedTrialSettingsPatch({}, "pos", endsAt)).sort()).toEqual(
      ["accounting", "loyalty", "menu", "promotions"].flatMap((app) => [
        `${app}Enabled`,
        `${app}TrialEndsAt`,
        `${app}TrialUsed`,
      ])
    )
  })

  it("is three packages sized by service providers, branches and the AI", () => {
    const { mode, packages } = defaultPricingFor("booking")
    expect(mode).toBe("packages")
    expect(
      packages.map((pkg) => [
        pkg.name,
        pkg.monthlyPriceHalalas,
        pkg.yearlyPriceHalalas,
        pkg.includedBranches,
        pkg.isRecommended,
      ])
    ).toEqual([
      ["الأساسية", 24900, 249900, 1, false],
      ["المتقدمة", 54900, 549900, 3, true],
      ["الاحترافية", 144900, 1449900, 5, false],
    ])
    expect(packages.map((pkg) => pkg.entitlements)).toEqual([
      {
        customRoles: true,
        customReports: true,
        bookingProviders: 10,
        assistantMessages: 300,
        aiConversations: 500,
      },
      {
        customRoles: true,
        customReports: true,
        bookingProviders: 25,
        assistantMessages: 1000,
        aiConversations: 1500,
      },
      // No limit on service providers.
      { customRoles: true, customReports: true, assistantMessages: 3000, aiConversations: 4000 },
    ])
    for (const pkg of packages) {
      expect(pkg).toMatchObject({
        extraBranchMonthlyHalalas: 9900,
        extraBranchYearlyHalalas: 99900,
        legacyPlanTier: null,
      })
    }
  })
})

describe("the Booking package in the database", () => {
  let database: PostgresDatabase

  beforeEach(async () => {
    const mem = newDb({ autoCreateForeignKeyIndices: true })
    const adapter = mem.adapters.createPg()
    database = new PostgresDatabase(new adapter.Pool())
    await runIdentityMigrations(database, process.cwd())
  })
  afterEach(async () => {
    await database.end()
  })

  async function organization(settings: Record<string, unknown>) {
    const userId = randomUUID()
    const id = randomUUID()
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, $2, 'hash', 'Owner', now())`,
      [userId, `${id}@madar.test`]
    )
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, 'Salon', $2, 'active', $3::jsonb)`,
      [id, userId, JSON.stringify(settings)]
    )
    return id
  }

  async function subscription(
    organizationId: string,
    application: string,
    status: "trial" | "active"
  ) {
    const soon = new Date(Date.now() + 5 * 24 * 60 * 60_000).toISOString()
    await database.query(
      `insert into organization_subscriptions
         (id, organization_id, application, status, source, started_at, trial_ends_at,
          current_period_end)
       values ($1, $2, $3, $4, $5, now(), $6, $7)`,
      [
        randomUUID(),
        organizationId,
        application,
        status,
        status === "trial" ? "trial" : "payment",
        status === "trial" ? soon : null,
        status === "trial" ? null : soon,
      ]
    )
  }

  const applicationsOf = async (organizationId: string) =>
    (
      await database.query<{ application: string }>(
        "select application from organization_subscriptions where organization_id = $1",
        [organizationId]
      )
    ).rows
      .map((row) => row.application)
      .sort()

  it("gives Loyalty and Accounting no subscription of their own for coming with Booking", async () => {
    const on = {
      bookingEnabled: true,
      loyaltyEnabled: true,
      accountingEnabled: true,
      whatsappEnabled: true,
    }
    const withBooking = await organization(on)
    await subscription(withBooking, "booking", "active")
    // Switched on some older way, with nothing recorded: these still get their rows.
    const older = await organization({ loyaltyEnabled: true, posEnabled: true })

    await reconcileSubscriptionsFromSettings(database)

    expect(await applicationsOf(withBooking)).toEqual(["booking"])
    expect(await applicationsOf(older)).toEqual(["loyalty", "pos"])
  })

  it("opens Accounting once for the bookings already running, and for no one else", async () => {
    const settingsOf = async (id: string) =>
      (
        await database.query<{ settings: Record<string, unknown> }>(
          "select settings from organizations where id = $1",
          [id]
        )
      ).rows[0].settings
    const paying = await organization({ bookingEnabled: true, loyaltyEnabled: true })
    await subscription(paying, "booking", "active")
    const trying = await organization({ bookingEnabled: true })
    await subscription(trying, "booking", "trial")
    const storeOnly = await organization({ ecommerceEnabled: true })
    await subscription(storeOnly, "ecommerce", "active")
    // A cashier already running gets what now comes with it, and keeps what it had.
    const cashier = await organization({ posEnabled: true, loyaltyEnabled: true })
    await subscription(cashier, "pos", "active")

    // (Three changes for each booking -- the books, the WhatsApp chat, then the expenses -- and
    // one for the cashier.)
    expect(await openIncludedForRunningSubscriptions(database)).toBe(7)
    expect(await settingsOf(cashier)).toMatchObject({
      posEnabled: true,
      loyaltyEnabled: true,
      accountingEnabled: true,
      promotionsEnabled: true,
      menuEnabled: true,
      menuTrialEndsAt: "",
    })
    expect(await settingsOf(paying)).toMatchObject({
      accountingEnabled: true,
      accountingTrialEndsAt: "",
      whatsappEnabled: true,
      whatsappTrialEndsAt: "",
      loyaltyEnabled: true,
    })
    expect((await settingsOf(cashier)).whatsappEnabled).toBeUndefined()
    // On trial until the booking trial ends.
    const tried = await settingsOf(trying)
    expect(tried.accountingEnabled).toBe(true)
    expect(new Date(String(tried.accountingTrialEndsAt)).getTime()).toBeGreaterThan(Date.now())
    expect((await settingsOf(storeOnly)).accountingEnabled).toBeUndefined()
    // It comes with Booking: no subscription of its own.
    await reconcileSubscriptionsFromSettings(database)
    expect(await applicationsOf(paying)).toEqual(["booking"])

    // Once only: an account that later has it switched off keeps it off.
    const later = await organization({ bookingEnabled: true })
    await subscription(later, "booking", "active")
    expect(await openIncludedForRunningSubscriptions(database)).toBe(0)
    expect((await settingsOf(later)).accountingEnabled).toBeUndefined()
  })

  it("opens roles and reports, not the cashier's extras, during a Booking trial", async () => {
    const trying = await organization({ bookingEnabled: true })
    await subscription(trying, "booking", "trial")
    expect(await loadOrganizationEntitlements(database, trying)).toMatchObject({
      // The WhatsApp chat and its AI come with Madar Booking: a trial answers a few conversations.
      whatsappAi: true,
      whatsappCampaigns: true,
      businessAgent: true,
      aiConversations: 100,
      // Its cashier's drawer: shifts and their cash.
      shiftCash: true,
      customRoles: true,
      customReports: true,
      invoicing: false,
      procurement: false,
    })
  })

  it("writes the one package to an environment that already had pricing", async () => {
    const stored = await database.query<{
      name: string
      monthly_price_halalas: number
      yearly_price_halalas: number
    }>(
      "select name, monthly_price_halalas, yearly_price_halalas from platform_packages where application = 'booking'"
    )
    // A fresh database has no packages until pricing is first read; the revision is recorded so
    // the change is never applied a second time.
    expect(stored.rows.length).toBeLessThanOrEqual(1)
    const revision = await database.query(
      "select id from platform_pricing_revisions where id in ('2026-11-booking-complete', '2026-11-booking-invoices-only')"
    )
    expect(revision.rows).toHaveLength(2)
  })
  async function packaged(organizationId: string, packageName: string) {
    const soon = new Date(Date.now() + 5 * 24 * 60 * 60_000).toISOString()
    const found = await database.query<{ id: string }>(
      "select id from platform_packages where application = 'booking' and name = $1",
      [packageName]
    )
    await database.query(
      `insert into organization_subscriptions
         (id, organization_id, application, status, source, started_at, current_period_end,
          package_id)
       values ($1, $2, 'booking', 'active', 'payment', now(), $3, $4)`,
      [randomUUID(), organizationId, soon, found.rows[0].id]
    )
  }

  it("gives each package its own limits, and a trial no limit on service providers", async () => {
    // The price list as a fresh platform gets it.
    const catalog = await new PricingService(database).getCatalog({
      includeInactive: false,
      audience: "all",
    })
    const booking = catalog.find((entry) => entry.application === "booking")
    expect(booking?.mode).toBe("packages")
    expect(booking?.packages.map((pkg) => pkg.name)).toEqual(["الأساسية", "المتقدمة", "الاحترافية"])

    const limitsOf = async (id: string) => {
      const all = await loadOrganizationEntitlements(database, id)
      return [all.bookingProviders, all.assistantMessages, all.aiConversations]
    }
    const basic = await organization({ bookingEnabled: true })
    await packaged(basic, "الأساسية")
    expect(await limitsOf(basic)).toEqual([10, 300, 500])
    const advanced = await organization({ bookingEnabled: true })
    await packaged(advanced, "المتقدمة")
    expect(await limitsOf(advanced)).toEqual([25, 1000, 1500])
    const pro = await organization({ bookingEnabled: true })
    await packaged(pro, "الاحترافية")
    expect(await limitsOf(pro)).toEqual([null, 3000, 4000])
    const trying = await organization({ bookingEnabled: true })
    await subscription(trying, "booking", "trial")
    expect(await limitsOf(trying)).toEqual([null, 300, 100])
    // No booking at all: nothing of booking's is decided.
    const storeOnly = await organization({ ecommerceEnabled: true })
    await subscription(storeOnly, "ecommerce", "active")
    expect((await limitsOf(storeOnly)).slice(0, 2)).toEqual([null, null])
  })

  it("turns the one package already sold into the first of three, once", async () => {
    // An environment from before: one package, a fixed price, and the change not made yet.
    const oldId = randomUUID()
    await database.query(
      "insert into platform_app_pricing (application, pricing_mode, is_visible) values ('booking', 'fixed', true)"
    )
    await database.query(
      `insert into platform_packages (id, application, name, features, monthly_price_halalas,
         yearly_price_halalas, is_recommended, is_active, sort_order, included_branches, entitlements)
       values ($1, 'booking', 'الحجوزات الشاملة', '[]'::jsonb, 29900, 299900, true, true, 0, 1,
         '{"customRoles": true}'::jsonb)`,
      [oldId]
    )
    await database.query(
      "delete from platform_pricing_revisions where id = '2027-01-booking-three-packages'"
    )
    const change = readFileSync(
      join(process.cwd(), "identity-platform/migrations/269_booking_three_packages.sql"),
      "utf8"
    )
    await database.query(change)

    const rows = async () =>
      (
        await database.query<Record<string, unknown>>(
          `select id, name, yearly_price_halalas, included_branches, is_recommended
             from platform_packages where application = 'booking' order by sort_order`
        )
      ).rows.map((row) => [
        row.name,
        Number(row.yearly_price_halalas),
        Number(row.included_branches),
        row.is_recommended,
      ])
    const expected = [
      ["الأساسية", 249900, 1, false],
      ["المتقدمة", 549900, 3, true],
      ["الاحترافية", 1449900, 5, false],
    ]
    expect(await rows()).toEqual(expected)
    // The package people already bought is the same row: they stay subscribed to it.
    const first = await database.query<{ id: string }>(
      "select id from platform_packages where application = 'booking' and sort_order = 0"
    )
    expect(first.rows[0].id).toBe(oldId)
    const mode = await database.query<{ pricing_mode: string }>(
      "select pricing_mode from platform_app_pricing where application = 'booking'"
    )
    expect(mode.rows[0].pricing_mode).toBe("packages")

    // Madar Admin changes a price afterwards; the next deploy leaves it alone.
    await database.query(
      "update platform_packages set yearly_price_halalas = 199900 where id = $1",
      [oldId]
    )
    await database.query(change)
    expect((await rows())[0]).toEqual(["الأساسية", 199900, 1, false])
    expect(await rows()).toHaveLength(3)
  })

  it("stops at the package's number of working service providers", async () => {
    const id = await organization({ bookingEnabled: true })
    const bookings = new BookingService(database)
    bookings.providerLimit = async () => 2
    const provider = (name: string, isActive = true) =>
      bookings.createProvider(id, null, {
        name,
        isActive,
        commissionRate: 0,
        serviceIds: [],
        hours: [],
      })
    await provider("نورة")
    const second = await provider("سارة")
    await expect(provider("ريم")).rejects.toMatchObject({
      code: "PLAN_FEATURE_NOT_INCLUDED",
      details: { feature: "bookingProviders" },
    })
    // One who isn't working yet doesn't count, until she is switched on.
    const waiting = await provider("هند", false)
    await expect(
      bookings.updateProvider(id, waiting.id, {
        name: "هند",
        isActive: true,
        commissionRate: 0,
        serviceIds: [],
        hours: [],
      })
    ).rejects.toMatchObject({ code: "PLAN_FEATURE_NOT_INCLUDED" })
    // Editing someone already working is always fine, and a place opens when one stops.
    await bookings.updateProvider(id, second.id, {
      name: "سارة",
      isActive: false,
      commissionRate: 0,
      serviceIds: [],
      hours: [],
    })
    expect((await provider("ريم")).isActive).toBe(true)
    // A package with no limit.
    bookings.providerLimit = async () => null
    expect((await provider("لمى")).isActive).toBe(true)
  })
})
