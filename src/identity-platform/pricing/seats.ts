import type { BillingInterval } from "../subscriptions/types"
import type { PlatformPackage } from "./types"

// A package sold per user: its monthly and yearly prices are for ONE user, and the customer
// pays for as many users as the team has. A larger team pays less for every user.

// From how many users each discount starts, most generous first.
export const SEAT_DISCOUNTS: Array<{ from: number; percent: number }> = [
  { from: 26, percent: 20 },
  { from: 11, percent: 10 },
]
export const MAX_SEATS = 1000

export const isPerUser = (pkg: Pick<PlatformPackage, "entitlements">) =>
  pkg.entitlements.perUser === true

// The fewest users the package is sold for.
export const minSeats = (pkg: Pick<PlatformPackage, "entitlements">) =>
  Math.max(1, pkg.entitlements.minUsers ?? 1)

export function seatDiscountPercent(seats: number): number {
  return SEAT_DISCOUNTS.find((tier) => seats >= tier.from)?.percent ?? 0
}

// What one user costs for the period before any discount (null: not sold for that period).
export function seatPrice(pkg: PlatformPackage, interval: BillingInterval): number | null {
  return interval === "yearly" ? pkg.yearlyPriceHalalas : pkg.monthlyPriceHalalas
}

// What that many users cost for one period, the team's discount taken off every one of them.
// Whole halalas.
export function seatsTotal(unitHalalas: number, seats: number): number {
  return Math.round((unitHalalas * seats * (100 - seatDiscountPercent(seats))) / 100)
}

// A package with its own users included (Madar Business's AI agent packages): its price covers
// that many, and each one beyond them is paid for. The subscription's seats are how many were
// added, not the whole team.
export const includedUsers = (pkg: Pick<PlatformPackage, "entitlements">): number | null =>
  typeof pkg.entitlements.includedUsers === "number" && pkg.entitlements.includedUsers > 0
    ? Math.floor(pkg.entitlements.includedUsers)
    : null

export const includesUsers = (pkg: Pick<PlatformPackage, "entitlements">) =>
  !isPerUser(pkg) && includedUsers(pkg) !== null

// What one user beyond the included ones costs for the period (null: not sold).
export function extraUserPrice(
  pkg: Pick<PlatformPackage, "entitlements">,
  interval: BillingInterval
): number | null {
  const price =
    interval === "yearly"
      ? pkg.entitlements.extraUserYearlyHalalas
      : pkg.entitlements.extraUserMonthlyHalalas
  return typeof price === "number" && price > 0 ? Math.round(price) : null
}
