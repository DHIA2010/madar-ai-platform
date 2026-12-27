import type { BillingInterval, PurchasableApplication } from "@/application/contracts"
import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// Per-application pricing set in Madar Admin (/v1/pricing) -- the only source of every price the
// marketplace shows. Mirrors the backend's src/identity-platform/pricing/types.ts.
export type PricingMode = "packages" | "fixed" | "contact" | "free"

export interface PricingPackage {
  id: string
  application: PurchasableApplication
  name: string
  description: string
  features: string[]
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
  // Branches the package includes; each further branch costs this per period (null = the
  // package doesn't sell branches).
  includedBranches: number
  extraBranchMonthlyHalalas: number | null
  extraBranchYearlyHalalas: number | null
  isRecommended: boolean
  // What the package unlocks, and whether it is sold per user (Madar Business's packages).
  entitlements?: {
    perUser?: boolean
    minUsers?: number
    businessPro?: boolean
    businessAi?: boolean
    customRoles?: boolean
    customReports?: boolean
    // Madar Business's packages around its AI agent (the backend's pricing/types.ts).
    businessAgent?: boolean
    businessSupport?: boolean
    businessSales?: boolean
    businessAds?: boolean
    businessAccounting?: boolean
    sellsModules?: boolean
    modulesOnly?: boolean
    includedUsers?: number
    extraUserMonthlyHalalas?: number
    extraUserYearlyHalalas?: number
    aiConversations?: number
    maxChannels?: number
  }
  // The package's multi-year offer, when Madar Admin has one running: its years for one price,
  // then the subscription renews at the normal yearly price.
  offer?: PackageOffer | null
}

export interface PackageOffer {
  title: string
  priceHalalas: number
  years: number
  endsOn: string | null
}

export interface ApplicationPricing {
  application: PurchasableApplication
  mode: PricingMode
  // false = Madar Admin hid it from the marketplace.
  visible: boolean
  // Free mode: how many days a free activation lasts (1-365); null in every other mode.
  freeDays: number | null
  packages: PricingPackage[]
}

export interface PublicPlatformSettings {
  platformName: string
  supportEmail: string
  announcementBanner: string
  maintenanceMode: boolean
  newSignupsEnabled: boolean
  trialDays: number
}

const PATH_SEPARATOR = String.fromCharCode(47)
const PRICING_ENDPOINT = ["", "v1", "pricing"].join(PATH_SEPARATOR)
const PUBLIC_SETTINGS_ENDPOINT = ["", "v1", "platform", "public-settings"].join(PATH_SEPARATOR)
const COUPON_QUOTE_ENDPOINT = ["", "v1", "billing", "coupons", "quote"].join(PATH_SEPARATOR)

export interface CouponQuote {
  code: string
  originalAmountHalalas: number
  discountHalalas: number
  finalAmountHalalas: number
}

const sessionManager = createSessionManager()
const client = createHttpDataClient({ getSession: () => sessionManager.restore() })

export const pricingService = {
  // `business` = the prices of Madar Business (its one plan) instead of Madar One's.
  getCatalog(business = false): Promise<ApplicationPricing[]> {
    return client.get(business ? `${PRICING_ENDPOINT}?edition=business` : PRICING_ENDPOINT)
  },
  getPublicSettings(): Promise<PublicPlatformSettings> {
    return client.get(PUBLIC_SETTINGS_ENDPOINT)
  },
  // A preview only -- the coupon is checked again when the checkout is created.
  quoteCoupon(input: {
    code: string
    application: PurchasableApplication
    packageId: string
    interval: BillingInterval
    seats?: number
    extraBranches?: number
  }): Promise<CouponQuote> {
    return client.post(COUPON_QUOTE_ENDPOINT, input)
  },
}

// The packages a customer can actually choose: a fixed-price app sells only its first package.
export function purchasablePackages(pricing: ApplicationPricing | undefined): PricingPackage[] {
  if (!pricing || pricing.mode === "contact") return []
  const priced = pricing.packages.filter(
    (pkg) => pkg.monthlyPriceHalalas !== null || pkg.yearlyPriceHalalas !== null
  )
  return pricing.mode === "fixed" ? priced.slice(0, 1) : priced
}

export function priceFor(pkg: PricingPackage, interval: BillingInterval): number | null {
  return interval === "yearly" ? pkg.yearlyPriceHalalas : pkg.monthlyPriceHalalas
}

// One branch beyond the included one, for the period -- null when the package doesn't sell them.
export function extraBranchPriceFor(pkg: PricingPackage, interval: BillingInterval): number | null {
  return interval === "yearly" ? pkg.extraBranchYearlyHalalas : pkg.extraBranchMonthlyHalalas
}

// How much cheaper a year is than 12 monthly payments, as a whole percentage (null when the
// package doesn't offer both, or yearly isn't actually cheaper).
export function yearlySavingPercent(pkg: PricingPackage): number | null {
  if (pkg.monthlyPriceHalalas === null || pkg.yearlyPriceHalalas === null) return null
  const fullYear = pkg.monthlyPriceHalalas * 12
  if (fullYear <= 0 || pkg.yearlyPriceHalalas >= fullYear) return null
  return Math.round(((fullYear - pkg.yearlyPriceHalalas) / fullYear) * 100)
}

// How many months a yearly payment saves over 12 monthly ones, in whole months (e.g. 2 for a year
// priced at 10 months) -- null when the package doesn't offer both or a year isn't cheaper.
export function yearlyFreeMonths(pkg: {
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
}): number | null {
  if (!pkg.monthlyPriceHalalas || pkg.yearlyPriceHalalas === null) return null
  const months = Math.round(
    (pkg.monthlyPriceHalalas * 12 - pkg.yearlyPriceHalalas) / pkg.monthlyPriceHalalas
  )
  return months >= 1 ? months : null
}

// ---- Packages sold per user (the backend's pricing/seats.ts) ----

export const isPerUser = (pkg: PricingPackage | undefined | null) =>
  pkg?.entitlements?.perUser === true
// The fewest users the package is sold for.
export const minUsersOf = (pkg: PricingPackage) => Math.max(1, pkg.entitlements?.minUsers ?? 1)
// A larger team pays less for every user.
export const SEAT_DISCOUNTS = [
  { from: 26, percent: 20 },
  { from: 11, percent: 10 },
]
export const seatDiscountPercent = (seats: number) =>
  SEAT_DISCOUNTS.find((tier) => seats >= tier.from)?.percent ?? 0
// What that many users cost for one period, in halalas.
export const seatsTotal = (unitHalalas: number, seats: number) =>
  Math.round((unitHalalas * seats * (100 - seatDiscountPercent(seats))) / 100)

// ---- Packages with their own users included (Madar Business's AI agent packages) ----

// How many users the package's own price covers (null: not such a package).
export const includedUsersOf = (pkg: PricingPackage | undefined | null): number | null =>
  pkg && !isPerUser(pkg) && (pkg.entitlements?.includedUsers ?? 0) > 0
    ? (pkg.entitlements?.includedUsers ?? null)
    : null
// What each user beyond them costs for the period (null: not sold).
export const extraUserPriceFor = (
  pkg: PricingPackage | undefined | null,
  interval: BillingInterval
): number | null => {
  const price =
    interval === "yearly"
      ? pkg?.entitlements?.extraUserYearlyHalalas
      : pkg?.entitlements?.extraUserMonthlyHalalas
  return typeof price === "number" && price > 0 ? price : null
}

export function formatRiyals(halalas: number): string {
  const riyals = halalas / 100
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: Number.isInteger(riyals) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(riyals)
}
