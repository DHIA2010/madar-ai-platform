import { randomUUID } from "node:crypto"

import { ERRORS, IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import {
  type BillingInterval,
  PURCHASABLE_APPLICATIONS,
  type PurchasableApplication,
  type SubscriptionPlanTier,
} from "../subscriptions/types"
import { defaultPricingFor } from "./defaults"
import type {
  ApplicationPricing,
  PackageEntitlements,
  PackageInput,
  PackageOffer,
  PlatformPackage,
  PricingMode,
  ResolvedPurchase,
} from "./types"
import { AddonsService, isBusinessModule } from "../subscriptions/addons"
import { extraUserPrice, includesUsers, isPerUser, MAX_SEATS, minSeats, seatsTotal } from "./seats"
import { portalApplicationOf, portalsOf } from "../portals"

// Only the known keys, with the right types -- anything else stored there is ignored.
export function parseEntitlements(value: unknown): PackageEntitlements {
  const raw =
    typeof value === "string"
      ? (() => {
          try {
            return JSON.parse(value) as Record<string, unknown>
          } catch {
            return {}
          }
        })()
      : ((value ?? {}) as Record<string, unknown>)
  const entitlements: PackageEntitlements = {}
  for (const key of [
    "invoiceReader",
    "shiftCash",
    "customRoles",
    "procurement",
    "customReports",
    "invoicing",
    "whatsappCampaigns",
    "whatsappAi",
    "businessEdition",
    "businessPro",
    "businessAi",
    "businessAgent",
    "businessSupport",
    "businessSales",
    "businessAds",
    "businessAccounting",
    "crmPro",
    "sellsModules",
    "modulesOnly",
    "perUser",
  ] as const) {
    if (raw[key] === true) entitlements[key] = true
  }
  for (const key of [
    "maxAdPlatforms",
    "maxStores",
    "minUsers",
    "includedUsers",
    "extraUserMonthlyHalalas",
    "extraUserYearlyHalalas",
    "aiConversations",
    "maxChannels",
    "bookingProviders",
    "assistantMessages",
  ] as const) {
    const limit = Number(raw[key])
    if (raw[key] !== undefined && raw[key] !== null && Number.isInteger(limit) && limit >= 0) {
      entitlements[key] = limit
    }
  }
  return entitlements
}

function mapPackage(row: Record<string, unknown>): PlatformPackage {
  const toPrice = (value: unknown) => (value === null || value === undefined ? null : Number(value))
  return {
    id: String(row.id),
    application: row.application as PurchasableApplication,
    name: String(row.name),
    description: String(row.description ?? ""),
    features: Array.isArray(row.features) ? (row.features as unknown[]).map(String) : [],
    monthlyPriceHalalas: toPrice(row.monthly_price_halalas),
    yearlyPriceHalalas: toPrice(row.yearly_price_halalas),
    includedBranches: Math.max(1, Number(row.included_branches ?? 1)),
    entitlements: parseEntitlements(row.entitlements),
    extraBranchMonthlyHalalas: toPrice(row.extra_branch_monthly_halalas),
    extraBranchYearlyHalalas: toPrice(row.extra_branch_yearly_halalas),
    isRecommended: row.is_recommended === true,
    isActive: row.is_active === true,
    sortOrder: Number(row.sort_order ?? 0),
    legacyPlanTier: (row.legacy_plan_tier as SubscriptionPlanTier | null) ?? null,
    offer: mapOffer(row),
  }
}

function mapOffer(row: Record<string, unknown>): PackageOffer | null {
  const price = Number(row.offer_price_halalas)
  const years = Number(row.offer_years)
  if (!row.offer_price_halalas || !Number.isInteger(years) || years < 2 || !(price > 0)) return null
  const endsOn = row.offer_ends_on
  return {
    title: String(row.offer_title ?? ""),
    priceHalalas: price,
    years,
    endsOn:
      endsOn instanceof Date
        ? endsOn.toISOString().slice(0, 10)
        : endsOn
          ? String(endsOn).slice(0, 10)
          : null,
  }
}

// The package's offer if it can be bought right now: it needs a yearly price to renew at, and
// must not be past its last day (Riyadh time).
export function activeOffer(pkg: PlatformPackage, now: Date = new Date()): PackageOffer | null {
  if (!pkg.offer || pkg.yearlyPriceHalalas === null) return null
  const today = new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10)
  if (pkg.offer.endsOn && pkg.offer.endsOn < today) return null
  return pkg.offer
}

// Applications written hidden when first seeded (Madar Admin can show them later).
// Booking is a product of its own, Madar Booking (identity-platform/portals.ts, migration 258):
// its packages are sold on that portal's billing page, not on Madar One's apps page.
const HIDDEN_AT_START = new Set<string>([
  "crm",
  "procurement",
  "expenses",
  "invoicing",
  "booking",
  "pos",
])

const purchaseUnavailable = (message: string) => ERRORS.conflict("PACKAGE_NOT_PURCHASABLE", message)

// What one branch beyond the included one costs on this package for the period -- null when the
// package doesn't sell branches.
export function extraBranchPrice(pkg: PlatformPackage, interval: BillingInterval): number | null {
  return interval === "yearly" ? pkg.extraBranchYearlyHalalas : pkg.extraBranchMonthlyHalalas
}

// Per-application pricing (modes + packages), edited from Madar Admin and read by the customer
// marketplace, Moyasar checkout, and bank-transfer requests -- the single source of every price.
export class PricingService {
  private seeded = false

  constructor(private readonly db: PostgresDatabase) {}

  // Writes the default pricing for any application that has none yet (first read after deploy,
  // or a newly added application). Insert-only: never touches pricing an admin has edited.
  private async ensureSeeded() {
    if (this.seeded) return
    const existing = await this.db.query<{ application: string }>(
      "SELECT application FROM platform_app_pricing"
    )
    const have = new Set(existing.rows.map((row) => row.application))
    for (const application of PURCHASABLE_APPLICATIONS) {
      if (have.has(application)) continue
      const defaults = defaultPricingFor(application)
      await this.db.withTransaction(async () => {
        await this.db.query(
          `INSERT INTO platform_app_pricing (application, pricing_mode, is_visible) VALUES ($1, $2, $3)
           ON CONFLICT (application) DO NOTHING`,
          // The CRM app starts hidden (the user's decision, 27 December 2026): Madar Admin shows
          // it when it is ready to sell. Suppliers & purchases, expenses and business invoices
          // come with the cashier's packages instead (28 December 2026).
          [application, defaults.mode, !HIDDEN_AT_START.has(application)]
        )
        for (const [index, pkg] of defaults.packages.entries()) {
          await this.db.query(
            `INSERT INTO platform_packages (
               id, application, name, description, features, monthly_price_halalas,
               yearly_price_halalas, is_recommended, is_active, sort_order, legacy_plan_tier,
               extra_branch_monthly_halalas, extra_branch_yearly_halalas, included_branches,
               entitlements, offer_price_halalas, offer_years, offer_title
             ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, true, $9, $10, $11, $12, $13, $14::jsonb,
                       $15, $16, $17)`,
            [
              randomUUID(),
              application,
              pkg.name,
              pkg.description,
              JSON.stringify(pkg.features),
              pkg.monthlyPriceHalalas,
              pkg.yearlyPriceHalalas,
              pkg.isRecommended,
              index,
              pkg.legacyPlanTier,
              pkg.extraBranchMonthlyHalalas ?? null,
              pkg.extraBranchYearlyHalalas ?? null,
              pkg.includedBranches ?? 1,
              JSON.stringify(pkg.entitlements ?? {}),
              pkg.offer?.priceHalalas ?? null,
              pkg.offer?.years ?? null,
              pkg.offer?.title ?? null,
            ]
          )
        }
      })
    }
    this.seeded = true
  }

  // Madar Business's old packages (marked businessEdition) are shown to nobody since one
  // platform; `audience` says who is looking -- "all" for Madar Admin and for pricing a purchase.
  async getCatalog(options: {
    includeInactive: boolean
    audience?: "one" | "business" | "all"
  }): Promise<ApplicationPricing[]> {
    const audience = options.audience ?? (options.includeInactive ? "all" : "one")
    const shown = (pkg: PlatformPackage) => {
      if (audience === "all") return true
      const business = pkg.entitlements.businessEdition === true
      if (audience === "one") return !business
      return pkg.application === "advertising" ? business : true
    }
    await this.ensureSeeded()
    const modes = await this.db.query<{
      application: string
      pricing_mode: string
      is_visible: boolean
      free_days: number | null
    }>("SELECT application, pricing_mode, is_visible, free_days FROM platform_app_pricing")
    const packages = await this.db.query<Record<string, unknown>>(
      "SELECT * FROM platform_packages ORDER BY sort_order, created_at"
    )
    const byApp = new Map(modes.rows.map((row) => [row.application, row]))
    return PURCHASABLE_APPLICATIONS.map((application) => ({
      application,
      mode: (byApp.get(application)?.pricing_mode ?? "contact") as PricingMode,
      visible: byApp.get(application)?.is_visible ?? true,
      freeDays: byApp.get(application)?.free_days ?? null,
      packages: packages.rows
        .map(mapPackage)
        .filter((pkg) => pkg.application === application)
        .filter((pkg) => options.includeInactive || pkg.isActive)
        .filter(shown),
    }))
  }

  private async portalsOfOrganization(organizationId: string) {
    const result = await this.db.query<{ settings: Record<string, unknown> | string | null }>(
      `select settings from organizations where id = $1`,
      [organizationId]
    )
    const raw = result.rows[0]?.settings ?? null
    try {
      return portalsOf(typeof raw === "string" ? JSON.parse(raw) : raw)
    } catch {
      return portalsOf(null)
    }
  }

  async isBusinessOrganization(organizationId: string): Promise<boolean> {
    const result = await this.db.query<{ edition: string | null }>(
      `select settings->>'edition' as edition from organizations where id = $1`,
      [organizationId]
    )
    return result.rows[0]?.edition === "business"
  }

  // Madar One is sold by the year (decided 27 December 2026): a package with a yearly price is
  // not bought monthly any more, except by a customer renewing a monthly subscription of that
  // app, who keeps it until they change. The applications that customer still renews monthly.
  async monthlyRenewals(organizationId: string): Promise<Set<string>> {
    const rows = await this.db.query<{ application: string }>(
      `SELECT application FROM organization_subscriptions
        WHERE organization_id = $1 AND billing_interval = 'monthly' AND status <> 'cancelled'`,
      [organizationId]
    )
    return new Set(rows.rows.map((row) => row.application))
  }

  // The catalog as Madar One's customers see it: no monthly price on a package that has a
  // yearly one (its branches too), save for the apps the customer renews monthly. Madar
  // Business keeps both.
  yearlyOnly(catalog: ApplicationPricing[], keepMonthly: Set<string> = new Set()) {
    return catalog.map((entry) => ({
      ...entry,
      packages: entry.packages.map((pkg) =>
        pkg.entitlements.businessEdition === true ||
        pkg.yearlyPriceHalalas === null ||
        keepMonthly.has(entry.application)
          ? pkg
          : { ...pkg, monthlyPriceHalalas: null, extraBranchMonthlyHalalas: null }
      ),
    }))
  }

  // A Madar Business organization subscribes to Madar Business's plan, not to Madar One's
  // cheaper Ad Campaigns packages (the application underneath is the same).
  async assertPurchaseAllowed(organizationId: string, purchase: ResolvedPurchase) {
    if (
      purchase.interval === "monthly" &&
      purchase.package.entitlements.businessEdition !== true &&
      purchase.package.yearlyPriceHalalas !== null &&
      !(await this.monthlyRenewals(organizationId)).has(purchase.application)
    ) {
      throw ERRORS.conflict("YEARLY_ONLY", "This package is sold by the year.")
    }
    // Madar Business's own packages are no longer sold (one platform, 27 December 2026): an
    // account already on one may renew it; every account buys Madar One's apps.
    if (purchase.package.entitlements.businessEdition === true) {
      const current = await this.db.query<{ package_id: string | null }>(
        `SELECT package_id FROM organization_subscriptions
          WHERE organization_id = $1 AND application = $2`,
        [organizationId, purchase.application]
      )
      if (current.rows[0]?.package_id !== purchase.package.id) {
        throw purchaseUnavailable("This plan is no longer sold.")
      }
    }
  }

  async getPackage(packageId: string): Promise<PlatformPackage> {
    const result = await this.db.query<Record<string, unknown>>(
      "SELECT * FROM platform_packages WHERE id = $1",
      [packageId]
    )
    if (!result.rows[0]) throw ERRORS.notFound("Package")
    return mapPackage(result.rows[0])
  }

  // Validates a purchase against current pricing and returns the amount to charge.
  async resolvePurchase(input: {
    application: PurchasableApplication
    packageId: string
    interval: BillingInterval
    extraBranches?: number
    // true = buy the package's multi-year offer instead of one ordinary period.
    offer?: boolean
    // A package sold per user: how many users to pay for. A package with its own users
    // included: how many more.
    seats?: number | null
    // Modules bought with the package (add-on codes).
    addons?: string[] | null
    // The buyer: an application Madar Admin hid is still renewed by an account already on it.
    organizationId?: string
  }): Promise<ResolvedPurchase> {
    const pricing = (await this.getCatalog({ includeInactive: false, audience: "all" })).find(
      (entry) => entry.application === input.application
    )
    const hiddenButHeld =
      pricing !== undefined &&
      !pricing.visible &&
      input.organizationId !== undefined &&
      (
        await this.db.query(
          `SELECT 1 FROM organization_subscriptions WHERE organization_id = $1 AND application = $2`,
          [input.organizationId, input.application]
        )
      ).rows.length > 0
    // An application that is a portal's own product (Booking, for Madar Booking) is sold to the
    // accounts of that portal, on its billing page, however Madar One's apps page stands.
    const portalOwn =
      pricing !== undefined &&
      !pricing.visible &&
      input.organizationId !== undefined &&
      (await this.portalsOfOrganization(input.organizationId)).some(
        (portal) => portalApplicationOf(portal) === input.application
      )
    if (
      !pricing ||
      (!pricing.visible && !hiddenButHeld && !portalOwn) ||
      pricing.mode === "contact"
    ) {
      throw purchaseUnavailable("This application isn't sold online -- contact Madar.")
    }
    if (pricing.mode === "free") {
      throw purchaseUnavailable("This application is free -- activate it instead.")
    }
    const purchasable = pricing.mode === "fixed" ? pricing.packages.slice(0, 1) : pricing.packages
    const pkg = purchasable.find((entry) => entry.id === input.packageId)
    if (!pkg) throw purchaseUnavailable("This package isn't available for this application.")
    const amount = input.interval === "yearly" ? pkg.yearlyPriceHalalas : pkg.monthlyPriceHalalas
    if (amount === null) {
      throw purchaseUnavailable(`This package has no ${input.interval} price.`)
    }
    // Modules bought with a Madar Business package: each at its add-on price for the period.
    const wanted = [...new Set(input.addons ?? [])]
    if (wanted.length > 0 && pkg.entitlements.sellsModules !== true) {
      throw purchaseUnavailable("This package isn't sold with modules.")
    }
    if (pkg.entitlements.modulesOnly === true && wanted.length === 0) {
      throw new IdentityError(
        "MODULE_REQUIRED",
        409,
        "business",
        "Choose at least one module with this package."
      )
    }
    let addonsHalalas = 0
    if (wanted.length > 0) {
      if (input.offer) throw purchaseUnavailable("This package has no offer available right now.")
      const prices = await new AddonsService(this.db).prices()
      for (const code of wanted) {
        const price = prices.find((entry) => entry.code === code)
        const each =
          input.interval === "yearly" ? price?.yearlyPriceHalalas : price?.monthlyPriceHalalas
        if (!price || !price.isActive || !isBusinessModule(code) || !each || each <= 0) {
          throw purchaseUnavailable("One of the modules isn't on sale right now.")
        }
        addonsHalalas += each
      }
    }
    if (includesUsers(pkg)) {
      // The price covers the package's own users; each one beyond them is paid for.
      const extra = Math.floor(input.seats ?? 0)
      const each = extraUserPrice(pkg, input.interval)
      if (!Number.isFinite(extra) || extra < 0 || extra > MAX_SEATS || (extra > 0 && !each)) {
        throw new IdentityError(
          "SEATS_OUT_OF_RANGE",
          409,
          "business",
          "This package doesn't sell that many extra users.",
          { minUsers: 0, maxUsers: MAX_SEATS }
        )
      }
      if (input.offer) throw purchaseUnavailable("This package has no offer available right now.")
      return {
        application: input.application,
        package: pkg,
        interval: input.interval,
        extraBranches: 0,
        extraBranchesHalalas: 0,
        amountHalalas: amount + extra * (each ?? 0) + addonsHalalas,
        seats: extra,
        addons: wanted,
        addonsHalalas,
        offerYears: null,
        renewalHalalas: null,
      }
    }
    if (isPerUser(pkg)) {
      // The price is for one user: the team's size sets the amount, and its discount.
      const seats = Math.floor(input.seats ?? minSeats(pkg))
      if (!Number.isFinite(seats) || seats < minSeats(pkg) || seats > MAX_SEATS) {
        throw new IdentityError(
          "SEATS_OUT_OF_RANGE",
          409,
          "business",
          `This package is sold for ${minSeats(pkg)} users or more.`,
          { minUsers: minSeats(pkg), maxUsers: MAX_SEATS }
        )
      }
      if (input.offer) throw purchaseUnavailable("This package has no offer available right now.")
      return {
        application: input.application,
        package: pkg,
        interval: input.interval,
        extraBranches: 0,
        extraBranchesHalalas: 0,
        amountHalalas: seatsTotal(amount, seats),
        seats,
        addons: [],
        addonsHalalas: 0,
        offerYears: null,
        renewalHalalas: null,
      }
    }
    const extraBranches = Math.max(0, Math.floor(input.extraBranches ?? 0))
    const branchPrice = extraBranchPrice(pkg, input.interval)
    if (extraBranches > 0 && branchPrice === null) {
      throw purchaseUnavailable("This package doesn't sell extra branches.")
    }
    if (input.offer) {
      // The offer: its years at its one price; extra branches are paid for every one of those
      // years. Renewal afterwards is one ordinary year.
      const offer = activeOffer(pkg)
      if (!offer || input.interval !== "yearly") {
        throw purchaseUnavailable("This package has no offer available right now.")
      }
      const branchesPerYear = extraBranches * (branchPrice ?? 0)
      return {
        application: input.application,
        package: pkg,
        interval: "yearly",
        extraBranches,
        extraBranchesHalalas: branchesPerYear * offer.years,
        amountHalalas: offer.priceHalalas + branchesPerYear * offer.years,
        seats: null,
        addons: [],
        addonsHalalas: 0,
        offerYears: offer.years,
        renewalHalalas: amount + branchesPerYear,
      }
    }
    const extraBranchesHalalas = extraBranches * (branchPrice ?? 0)
    return {
      application: input.application,
      package: pkg,
      interval: input.interval,
      extraBranches,
      extraBranchesHalalas,
      amountHalalas: amount + extraBranchesHalalas,
      seats: null,
      addons: [],
      addonsHalalas: 0,
      offerYears: null,
      renewalHalalas: null,
    }
  }

  // freeDays only applies to free mode (1-365 days); other modes clear it.
  async setMode(
    application: PurchasableApplication,
    mode: PricingMode,
    freeDays: number | null = null
  ): Promise<void> {
    await this.ensureSeeded()
    await this.db.query(
      `UPDATE platform_app_pricing SET pricing_mode = $2, free_days = $3, updated_at = now()
        WHERE application = $1`,
      [application, mode, mode === "free" ? freeDays : null]
    )
  }

  async isVisible(application: PurchasableApplication): Promise<boolean> {
    const result = await this.db.query<{ is_visible: boolean }>(
      "SELECT is_visible FROM platform_app_pricing WHERE application = $1",
      [application]
    )
    return result.rows[0]?.is_visible ?? true
  }

  async setVisibility(application: PurchasableApplication, visible: boolean): Promise<void> {
    await this.ensureSeeded()
    await this.db.query(
      "UPDATE platform_app_pricing SET is_visible = $2, updated_at = now() WHERE application = $1",
      [application, visible]
    )
  }

  async createPackage(
    application: PurchasableApplication,
    input: PackageInput
  ): Promise<PlatformPackage> {
    await this.ensureSeeded()
    const order = await this.db.query<{ next: number | null }>(
      "SELECT MAX(sort_order) + 1 AS next FROM platform_packages WHERE application = $1",
      [application]
    )
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO platform_packages (
         id, application, name, description, features, monthly_price_halalas,
         yearly_price_halalas, is_recommended, is_active, sort_order,
         extra_branch_monthly_halalas, extra_branch_yearly_halalas, included_branches,
         entitlements, offer_price_halalas, offer_years, offer_title, offer_ends_on
       ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb,
                 $15, $16, $17, $18::date)`,
      [
        id,
        application,
        input.name,
        input.description,
        JSON.stringify(input.features),
        input.monthlyPriceHalalas,
        input.yearlyPriceHalalas,
        input.isRecommended,
        input.isActive,
        Number(order.rows[0]?.next ?? 0),
        input.extraBranchMonthlyHalalas,
        input.extraBranchYearlyHalalas,
        input.includedBranches,
        JSON.stringify(input.entitlements ?? {}),
        input.offer?.priceHalalas ?? null,
        input.offer?.years ?? null,
        input.offer?.title ?? null,
        input.offer?.endsOn ?? null,
      ]
    )
    return this.getPackage(id)
  }

  async updatePackage(packageId: string, input: PackageInput): Promise<PlatformPackage> {
    const current = await this.getPackage(packageId)
    // An editor that doesn't send the offer leaves it alone.
    const offer = input.offer === undefined ? current.offer : input.offer
    await this.db.query(
      `UPDATE platform_packages
          SET name = $2, description = $3, features = $4::jsonb, monthly_price_halalas = $5,
              yearly_price_halalas = $6, is_recommended = $7, is_active = $8,
              extra_branch_monthly_halalas = $9, extra_branch_yearly_halalas = $10,
              included_branches = $11, entitlements = $12::jsonb,
              offer_price_halalas = $13, offer_years = $14, offer_title = $15,
              offer_ends_on = $16::date, updated_at = now()
        WHERE id = $1`,
      [
        packageId,
        input.name,
        input.description,
        JSON.stringify(input.features),
        input.monthlyPriceHalalas,
        input.yearlyPriceHalalas,
        input.isRecommended,
        input.isActive,
        input.extraBranchMonthlyHalalas,
        input.extraBranchYearlyHalalas,
        input.includedBranches,
        JSON.stringify(input.entitlements ?? {}),
        offer?.priceHalalas ?? null,
        offer?.years ?? null,
        offer?.title ?? null,
        offer?.endsOn ?? null,
      ]
    )
    return this.getPackage(packageId)
  }

  // A package someone is subscribed to can't be deleted (their subscription would point at
  // nothing) -- switch it off instead, which stops new purchases but keeps current subscribers.
  async deletePackage(packageId: string): Promise<void> {
    await this.getPackage(packageId)
    const inUse = await this.db.query(
      `SELECT 1 FROM organization_subscriptions
        WHERE package_id = $1 AND status <> 'cancelled' LIMIT 1`,
      [packageId]
    )
    if (inUse.rows.length > 0) {
      throw ERRORS.conflict(
        "PACKAGE_IN_USE",
        "Customers are subscribed to this package -- deactivate it instead of deleting it."
      )
    }
    await this.db.query("DELETE FROM platform_packages WHERE id = $1", [packageId])
  }

  async reorderPackages(application: PurchasableApplication, packageIds: string[]): Promise<void> {
    await this.db.withTransaction(async () => {
      for (const [index, packageId] of packageIds.entries()) {
        await this.db.query(
          "UPDATE platform_packages SET sort_order = $3 WHERE id = $1 AND application = $2",
          [packageId, application, index]
        )
      }
    })
  }

  // Customers currently on each package (running trials/paid, not cancelled), for Madar Admin.
  async countSubscribersByPackage(): Promise<Record<string, number>> {
    const result = await this.db.query<{ package_id: string; total: unknown }>(
      `SELECT package_id, COUNT(*) AS total FROM organization_subscriptions
        WHERE package_id IS NOT NULL AND status <> 'cancelled'
        GROUP BY package_id`
    )
    return Object.fromEntries(result.rows.map((row) => [row.package_id, Number(row.total)]))
  }
}
