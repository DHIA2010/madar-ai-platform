import type {
  BillingInterval,
  OrganizationSubscriptionState,
  PurchasableApplication,
  SubscriptionPlanTier,
  SubscriptionSource,
  SubscriptionStatus,
} from "./types"

// Pure state transitions for an organization's per-app subscription. Every activation path (trial,
// bank-transfer approval, Moyasar payment, Madar Admin actions) goes through these, so the dates
// and status mean the same thing no matter which path wrote the row.

export function addBillingInterval(fromIso: string, interval: BillingInterval): string {
  const date = new Date(fromIso)
  if (interval === "yearly") date.setUTCFullYear(date.getUTCFullYear() + 1)
  else date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString()
}

// Read-time status: a trial past its end is expired; a paid period past its end is overdue (the
// renewal is due -- access is still on until renewal enforcement lands with reminders/grace).
export function effectiveSubscriptionStatus(
  subscription: Pick<OrganizationSubscriptionState, "status" | "trialEndsAt" | "currentPeriodEnd">,
  nowIso: string
): SubscriptionStatus {
  const now = new Date(nowIso).getTime()
  if (subscription.status === "cancelled") return "cancelled"
  // Lapsed past its grace period and switched off by billing maintenance.
  if (subscription.status === "expired") return "expired"
  if (subscription.status === "trial") {
    return subscription.trialEndsAt && new Date(subscription.trialEndsAt).getTime() <= now
      ? "expired"
      : "trial"
  }
  return subscription.currentPeriodEnd && new Date(subscription.currentPeriodEnd).getTime() <= now
    ? "overdue"
    : "active"
}

interface Identity {
  id: string
  organizationId: string
  application: PurchasableApplication
}

export function startTrial(
  existing: OrganizationSubscriptionState | null,
  input: Identity & { trialEndsAt: string; now: string }
): OrganizationSubscriptionState {
  return {
    id: existing?.id ?? input.id,
    organizationId: input.organizationId,
    application: input.application,
    status: "trial",
    planTier: null,
    packageId: null,
    packageName: null,
    billingInterval: null,
    priceHalalas: null,
    extraBranches: 0,
    currency: "SAR",
    source: "trial",
    startedAt: input.now,
    currentPeriodEnd: null,
    trialEndsAt: input.trialEndsAt,
    cancelledAt: null,
    cancelledByUserId: null,
    createdAt: existing?.createdAt ?? input.now,
    updatedAt: input.now,
  }
}

// A paid activation or renewal. While a paid period is still running, the new period stacks on
// top of it (renewing early never loses days); paying during a free trial starts the paid period
// when the trial would have ended, for the same reason. Otherwise -- an ended trial, a cancelled
// or lapsed subscription -- it starts now.
export function activatePaid(
  existing: OrganizationSubscriptionState | null,
  input: Identity & {
    planTier: SubscriptionPlanTier | null
    // Omitted = keep whatever package the subscription already has (a manual renewal).
    package?: { id: string; name: string } | null
    interval: BillingInterval
    // How many of those periods were paid for at once (a multi-year offer); 1 when omitted.
    periods?: number
    priceHalalas: number | null
    // Omitted = keep the branches the subscription already has (a renewal).
    extraBranches?: number
    // A package sold per user: the users paid for. Omitted = keep what the subscription has (a
    // renewal by hand); null = the package is not sold per user.
    seats?: number | null
    source: SubscriptionSource
    now: string
    // The app's trial end from the account's settings, for an app opened by the bundle's trial:
    // that trial is one subscription (the bundle's), so the app has no trial of its own here.
    trialEndsAt?: string | null
  }
): OrganizationSubscriptionState {
  const nowMs = new Date(input.now).getTime()
  const stillRunning =
    existing?.status === "active" &&
    existing.currentPeriodEnd !== null &&
    new Date(existing.currentPeriodEnd).getTime() > nowMs
  // Paying before a free trial is over doesn't cost the days that are left: the paid period
  // starts when the trial would have ended.
  // Whichever trial runs longest: the app's own, or the one the bundle's trial opened it with
  // (an app can have an own trial that already ended and still be open through the bundle's).
  const trialEnd =
    [existing?.status === "trial" ? existing.trialEndsAt : null, input.trialEndsAt ?? null]
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null
  const trialLeft = trialEnd !== null && new Date(trialEnd).getTime() > nowMs
  const periodStart = stillRunning ? existing.currentPeriodEnd! : trialLeft ? trialEnd : input.now
  return {
    id: existing?.id ?? input.id,
    organizationId: input.organizationId,
    application: input.application,
    status: "active",
    planTier: input.planTier ?? existing?.planTier ?? null,
    packageId:
      input.package === undefined ? (existing?.packageId ?? null) : (input.package?.id ?? null),
    packageName:
      input.package === undefined ? (existing?.packageName ?? null) : (input.package?.name ?? null),
    billingInterval: input.interval,
    priceHalalas: input.priceHalalas,
    extraBranches: input.extraBranches ?? existing?.extraBranches ?? 0,
    seats: input.seats === undefined ? (existing?.seats ?? null) : input.seats,
    currency: "SAR",
    source: input.source,
    startedAt: stillRunning ? existing.startedAt : input.now,
    currentPeriodEnd: Array.from({ length: Math.max(1, input.periods ?? 1) }).reduce<string>(
      (end) => addBillingInterval(end, input.interval),
      periodStart
    ),
    trialEndsAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    createdAt: existing?.createdAt ?? input.now,
    updatedAt: input.now,
  }
}

// When the account's settings say an application's free trial ends -- set for its own trial and
// for one opened by the bundle's. Read BEFORE the settings are patched for a paid activation,
// which clears it.
export function trialEndFromSettings(
  settings: Record<string, unknown> | null | undefined,
  application: PurchasableApplication
): string | null {
  const value = settings?.[`${application}TrialEndsAt`]
  return typeof value === "string" && value ? value : null
}

// A free application: active right away, with no price, until endsAt -- when billing maintenance
// switches it off with no grace period.
export function activateFree(
  existing: OrganizationSubscriptionState | null,
  input: Identity & { endsAt: string; now: string }
): OrganizationSubscriptionState {
  return {
    id: existing?.id ?? input.id,
    organizationId: input.organizationId,
    application: input.application,
    status: "active",
    planTier: null,
    packageId: null,
    packageName: null,
    billingInterval: null,
    priceHalalas: 0,
    extraBranches: 0,
    currency: "SAR",
    source: "free",
    startedAt: input.now,
    currentPeriodEnd: input.endsAt,
    trialEndsAt: null,
    cancelledAt: null,
    cancelledByUserId: null,
    createdAt: existing?.createdAt ?? input.now,
    updatedAt: input.now,
  }
}

export function cancelSubscription(
  existing: OrganizationSubscriptionState,
  input: { cancelledByUserId: string; now: string }
): OrganizationSubscriptionState {
  return {
    ...existing,
    status: "cancelled",
    cancelledAt: input.now,
    cancelledByUserId: input.cancelledByUserId,
    updatedAt: input.now,
  }
}

// Users added to a running per-user subscription mid-period: its dates stay, and its price per
// period becomes what the larger team costs (so the next renewal charges for them too).
export function addSeats(
  existing: OrganizationSubscriptionState,
  input: { count: number; priceHalalas: number; now: string }
): OrganizationSubscriptionState {
  return {
    ...existing,
    seats: (existing.seats ?? 0) + input.count,
    priceHalalas: input.priceHalalas,
    updatedAt: input.now,
  }
}

// Branches added to a running subscription mid-period: its dates stay, its price per period grows
// by what the new branches cost (so the next renewal charges for them too).
export function addExtraBranches(
  existing: OrganizationSubscriptionState,
  input: { count: number; addedPriceHalalas: number; now: string }
): OrganizationSubscriptionState {
  return {
    ...existing,
    extraBranches: existing.extraBranches + input.count,
    priceHalalas:
      existing.priceHalalas === null ? null : existing.priceHalalas + input.addedPriceHalalas,
    updatedAt: input.now,
  }
}
