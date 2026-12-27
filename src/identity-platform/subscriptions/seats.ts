import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import {
  extraUserPrice,
  includedUsers,
  includesUsers,
  isPerUser,
  MAX_SEATS,
  minSeats,
  seatDiscountPercent,
  seatPrice,
  seatsTotal,
} from "../pricing/seats"
import type { PricingService } from "../pricing/service"
import type { PlatformPackage, ResolvedPurchase } from "../pricing/types"
import { effectiveSubscriptionStatus } from "./lifecycle"
import { PostgresOrganizationSubscriptionRepository } from "./repository"
import type { BillingInterval, OrganizationSubscriptionState } from "./types"

// The users a Madar Business company pays for.
//
// A package sold per user (pricing/seats.ts) is bought for a number of users, kept on the
// subscription as its seats. Everyone who can sign in to the company takes one: each member
// who is active or invited (a suspended or removed one does not), and each invitation still
// waiting. Adding a person past the seats is refused until more are bought:
// more seats are sold in the middle of a period for the share of it that is left, and the next
// renewal charges for the larger team.
//
// A free trial, and the one-price plan sold before the per-user packages, have no seats: the
// team is not limited there.

const LIVE = new Set(["active", "overdue"])

export interface SeatAllowance {
  // false = the company is not on a per-user package: nothing is counted against it.
  enforced: boolean
  used: number
  members: number
  invitations: number
  seats: number | null
  subscription: {
    id: string
    packageId: string
    packageName: string | null
    interval: BillingInterval | null
    currentPeriodEnd: string | null
    minUsers: number
  } | null
  // What one user costs for a full period before the team's discount, and the discount the
  // team has now.
  seatPriceHalalas: number | null
  discountPercent: number
  // More users can be bought now (a paid period is running), and what ONE more costs for what
  // is left of it.
  canBuySeats: boolean
  proratedHalalasPerSeat: number | null
}

function periodStart(periodEnd: string, interval: BillingInterval): Date {
  const date = new Date(periodEnd)
  if (interval === "yearly") date.setUTCFullYear(date.getUTCFullYear() - 1)
  else date.setUTCMonth(date.getUTCMonth() - 1)
  return date
}

// The share of the running period still ahead (0 to 1).
function shareLeft(periodEnd: string, interval: BillingInterval, now: Date): number {
  const end = new Date(periodEnd).getTime()
  const start = periodStart(periodEnd, interval).getTime()
  return Math.min(1, Math.max(0, (end - now.getTime()) / (end - start)))
}

export const seatLimitReached = (seats: number) =>
  new IdentityError(
    "SEAT_LIMIT_REACHED",
    409,
    "business",
    `Your subscription covers ${seats} user(s) -- add users to it first.`,
    { seats }
  )

export class SeatAllowanceService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly pricing: PricingService
  ) {}

  // Everyone who takes a seat: the members who can sign in or were invited, and the invitations
  // still open to someone who is not a member yet.
  async usage(organizationId: string): Promise<{ members: number; invitations: number }> {
    // Counted here, not in SQL: a person holds one row per branch, and an invitation to
    // someone who is a member already is not a second person.
    const members = await this.db.query<{ user_id: string; email: string | null }>(
      `SELECT m.user_id, u.email FROM memberships m LEFT JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = $1 AND m.deleted_at IS NULL
          AND m.status IN ('active', 'invited')`,
      [organizationId]
    )
    const invitations = await this.db.query<{ email: string }>(
      `SELECT email FROM organization_invitations
        WHERE organization_id = $1 AND status = 'pending' AND deleted_at IS NULL
          AND expires_at > $2`,
      [organizationId, new Date()]
    )
    const people = new Set(members.rows.map((row) => row.user_id))
    const emails = new Set(
      members.rows.map((row) => row.email?.toLowerCase()).filter((email) => Boolean(email))
    )
    const invited = new Set(
      invitations.rows.map((row) => row.email.toLowerCase()).filter((email) => !emails.has(email))
    )
    return { members: people.size, invitations: invited.size }
  }

  // The company's running per-user subscription, with its package.
  private async perUserSubscription(organizationId: string): Promise<{
    subscription: OrganizationSubscriptionState
    pkg: PlatformPackage
  } | null> {
    const subscription = await new PostgresOrganizationSubscriptionRepository(
      this.db
    ).findByOrganizationAndApplication(organizationId, "advertising")
    if (!subscription?.packageId) return null
    if (!LIVE.has(effectiveSubscriptionStatus(subscription, new Date().toISOString()))) return null
    const pkg = await this.pricing.getPackage(subscription.packageId).catch(() => null)
    // Sold per user, or with its own users included and more of them sold on top.
    return pkg && (isPerUser(pkg) || includesUsers(pkg)) ? { subscription, pkg } : null
  }

  async get(organizationId: string): Promise<SeatAllowance> {
    const [usage, chosen] = await Promise.all([
      this.usage(organizationId),
      this.perUserSubscription(organizationId),
    ])
    const used = usage.members + usage.invitations
    if (!chosen) {
      return {
        enforced: false,
        used,
        ...usage,
        seats: null,
        subscription: null,
        seatPriceHalalas: null,
        discountPercent: 0,
        canBuySeats: false,
        proratedHalalasPerSeat: null,
      }
    }
    const { subscription, pkg } = chosen
    // A package with its own users: they are covered, and the subscription keeps how many were
    // added to them.
    const own = includesUsers(pkg) ? (includedUsers(pkg) ?? 0) : null
    const seats =
      own !== null ? own + (subscription.seats ?? 0) : (subscription.seats ?? minSeats(pkg))
    const interval = subscription.billingInterval
    const price = interval
      ? own !== null
        ? extraUserPrice(pkg, interval)
        : seatPrice(pkg, interval)
      : null
    const now = new Date()
    const runningPaid =
      subscription.status === "active" &&
      !!subscription.currentPeriodEnd &&
      new Date(subscription.currentPeriodEnd).getTime() > now.getTime()
    const canBuySeats = runningPaid && price !== null && interval !== null && seats < MAX_SEATS
    return {
      enforced: true,
      used,
      ...usage,
      seats,
      subscription: {
        id: subscription.id,
        packageId: pkg.id,
        packageName: subscription.packageName,
        interval,
        currentPeriodEnd: subscription.currentPeriodEnd,
        minUsers: own ?? minSeats(pkg),
      },
      seatPriceHalalas: price,
      discountPercent: own !== null ? 0 : seatDiscountPercent(seats),
      canBuySeats,
      proratedHalalasPerSeat: canBuySeats
        ? (this.topUp({ subscription, pkg }, 1, now)?.amountHalalas ?? null)
        : null,
    }
  }

  // What adding `count` users now costs, and what the subscription's period will cost after.
  // The added users are charged at the price of the team they make (a team that crosses into a
  // discount pays the lower price for them), for the share of the period that is left; at least
  // 1 SAR.
  private topUp(
    chosen: { subscription: OrganizationSubscriptionState; pkg: PlatformPackage },
    count: number,
    now: Date
  ): { amountHalalas: number; periodHalalas: number; interval: BillingInterval } | null {
    const { subscription, pkg } = chosen
    const interval = subscription.billingInterval
    if (interval && includesUsers(pkg)) {
      // Each added user at the package's price for one more, for what is left of the period.
      const each = extraUserPrice(pkg, interval)
      if (each === null || !subscription.currentPeriodEnd) return null
      const share = shareLeft(subscription.currentPeriodEnd, interval, now)
      return {
        amountHalalas: Math.max(100, Math.round(each * count * share)),
        periodHalalas: (subscription.priceHalalas ?? 0) + each * count,
        interval,
      }
    }
    const price = interval ? seatPrice(pkg, interval) : null
    if (!interval || price === null || !subscription.currentPeriodEnd) return null
    const seats = (subscription.seats ?? minSeats(pkg)) + count
    const each = Math.round((price * (100 - seatDiscountPercent(seats))) / 100)
    const share = shareLeft(subscription.currentPeriodEnd, interval, now)
    return {
      amountHalalas: Math.max(100, Math.round(each * count * share)),
      periodHalalas: seatsTotal(price, seats),
      interval,
    }
  }

  // The price of adding users to the running subscription now. Refused without a running paid
  // period: there the customer renews for the team it wants instead.
  async quoteMore(
    organizationId: string,
    count: number
  ): Promise<{
    subscription: OrganizationSubscriptionState
    pkg: PlatformPackage
    amountHalalas: number
    periodHalalas: number
    interval: BillingInterval
  }> {
    const chosen = await this.perUserSubscription(organizationId)
    const allowance = await this.get(organizationId)
    const quote = chosen && allowance.canBuySeats ? this.topUp(chosen, count, new Date()) : null
    if (!chosen || !quote || (allowance.seats ?? 0) + count > MAX_SEATS) {
      throw new IdentityError(
        "SEATS_NOT_PURCHASABLE",
        409,
        "business",
        "Users can be added to a running paid per-user subscription only."
      )
    }
    return { ...chosen, ...quote }
  }

  // Refuses one more person past the users paid for.
  async assertCanAddUser(organizationId: string, adding = 1): Promise<void> {
    const allowance = await this.get(organizationId)
    if (
      allowance.enforced &&
      allowance.seats !== null &&
      allowance.used + adding > allowance.seats
    ) {
      throw seatLimitReached(allowance.seats)
    }
  }

  // Bringing a suspended or removed member back takes a seat like a new one does.
  async assertCanReactivate(organizationId: string, userId: string): Promise<void> {
    const taking = await this.db.query(
      `SELECT 1 FROM memberships WHERE organization_id = $1 AND user_id = $2
          AND deleted_at IS NULL AND status IN ('active', 'invited') LIMIT 1`,
      [organizationId, userId]
    )
    if (taking.rows.length === 0) await this.assertCanAddUser(organizationId)
  }

  // A per-user package is never bought for fewer users than the company already has.
  async assertCoversTeam(organizationId: string, purchase: ResolvedPurchase): Promise<void> {
    if (purchase.seats === null) return
    const usage = await this.usage(organizationId)
    const used = usage.members + usage.invitations
    // A package with its own users covers them plus the ones being added.
    const covered = includesUsers(purchase.package)
      ? (includedUsers(purchase.package) ?? 0) + purchase.seats
      : purchase.seats
    if (covered < used) {
      throw new IdentityError(
        "SEATS_BELOW_TEAM",
        409,
        "business",
        `Your team has ${used} user(s) -- subscribe for at least that many, or remove users first.`,
        { used }
      )
    }
  }
}
