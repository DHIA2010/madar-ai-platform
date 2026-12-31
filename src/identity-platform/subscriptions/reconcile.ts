import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { PostgresOrganizationSubscriptionRepository } from "./repository"
import {
  INCLUDED_APPLICATIONS,
  MADAR_COMPLETE,
  SUBSCRIPTION_APPLICATIONS,
  type SubscriptionApplication,
  type SubscriptionPlanTier,
} from "./types"

const PLAN_TIERS = new Set(["starter", "growth", "pro", "enterprise"])
// Every trial started before subscriptions were recorded ran for exactly this long (the fixed
// TRIAL_DURATION_DAYS at the time), so its real start date can be recovered from its end.
const LEGACY_TRIAL_DAYS = 7

// Gives every application an organization has switched on in organizations.settings a
// subscription row, if it doesn't have one yet -- the lazy backfill for apps activated before
// organization_subscriptions existed (or by any path that only sets the flag, e.g. a Zid install
// that provisions ecommerce). Insert-only and idempotent: a row that already exists is never
// touched, so dates written by a real trial/payment/approval always win. Done here rather than in
// the migration because every migration replays on every boot and pg-mem has no gen_random_uuid().
export async function reconcileSubscriptionsFromSettings(db: PostgresDatabase): Promise<number> {
  const organizations = await db.query<{ id: string; settings: Record<string, unknown> | null }>(
    "SELECT id, settings FROM organizations WHERE deleted_at IS NULL"
  )
  const existing = await db.query<{
    organization_id: string
    application: string
    status: string
    trial_ends_at: unknown
  }>("SELECT organization_id, application, status, trial_ends_at FROM organization_subscriptions")
  const have = new Set(existing.rows.map((row) => `${row.organization_id}:${row.application}`))
  // An application that came with another one's subscription (Loyalty with Booking) is on because of that subscription: it gets no row of its own, or it would stay on
  // after the subscription that brought it ends.
  const broughtAlong = new Set<string>()
  for (const row of existing.rows) {
    if (row.status !== "trial" && row.status !== "active") continue
    for (const app of INCLUDED_APPLICATIONS[row.application as SubscriptionApplication] ?? []) {
      broughtAlong.add(`${row.organization_id}:${app}`)
    }
  }
  // When each organization's Madar Complete trial ends (or ended): the applications that trial
  // opened carry the same date and are already recorded by the bundle's own row.
  const bundleTrialEnd = new Map<string, number>()
  for (const row of existing.rows) {
    if (row.application !== MADAR_COMPLETE || !row.trial_ends_at) continue
    const endsAt = row.trial_ends_at instanceof Date ? row.trial_ends_at : String(row.trial_ends_at)
    bundleTrialEnd.set(row.organization_id, new Date(endsAt).getTime())
  }
  const repository = new PostgresOrganizationSubscriptionRepository(db)
  const now = new Date().toISOString()
  let created = 0

  for (const organization of organizations.rows) {
    const settings = organization.settings ?? {}
    for (const application of SUBSCRIPTION_APPLICATIONS) {
      if (settings[`${application}Enabled`] !== true) continue
      if (have.has(`${organization.id}:${application}`)) continue
      if (broughtAlong.has(`${organization.id}:${application}`)) continue

      const trialEndsAt = settings[`${application}TrialEndsAt`]
      const isTrial = typeof trialEndsAt === "string" && trialEndsAt.length > 0
      if (isTrial && new Date(trialEndsAt).getTime() === bundleTrialEnd.get(organization.id)) {
        continue
      }
      const tier = settings.currentPlanTier
      await repository.save({
        id: randomUUID(),
        organizationId: organization.id,
        application,
        status: isTrial ? "trial" : "active",
        planTier:
          !isTrial && typeof tier === "string" && PLAN_TIERS.has(tier)
            ? (tier as SubscriptionPlanTier)
            : null,
        packageId: null,
        packageName: null,
        billingInterval: null,
        priceHalalas: null,
        extraBranches: 0,
        currency: "SAR",
        source: isTrial ? "trial" : "existing",
        // A pre-existing paid activation's start is unknown ("existing" tells the UI not to show
        // it); a trial's is its end minus the fixed trial length.
        startedAt: isTrial
          ? new Date(
              new Date(trialEndsAt).getTime() - LEGACY_TRIAL_DAYS * 24 * 60 * 60 * 1000
            ).toISOString()
          : now,
        currentPeriodEnd: null,
        trialEndsAt: isTrial ? new Date(trialEndsAt).toISOString() : null,
        cancelledAt: null,
        cancelledByUserId: null,
        createdAt: now,
        updatedAt: now,
      })
      created += 1
    }
  }
  return created
}

// Accounting came to the booking package on 31 December 2026 (INCLUDED_APPLICATIONS). A new trial
// or payment opens it by itself; this opens it, once per environment, for the organizations whose
// booking subscription was already running: on until that subscription ends, a trial's end
// carried over. One that already has Accounting some other way is left as it is. Done here rather
// than in a migration because pg-mem cannot build the settings change in SQL. Safe to run from
// several backend tasks at once: the change is the same whoever makes it.
const BOOKING_ACCOUNTING_LAUNCH = "booking_accounting"
export async function openAccountingForRunningBookings(db: PostgresDatabase): Promise<number> {
  const done = await db.query("SELECT key FROM platform_launches WHERE key = $1", [
    BOOKING_ACCOUNTING_LAUNCH,
  ])
  if (done.rows.length > 0) return 0
  const running = await db.query<{
    organization_id: string
    status: string
    trial_ends_at: unknown
  }>(
    `SELECT organization_id, status, trial_ends_at FROM organization_subscriptions
      WHERE application = 'booking' AND status IN ('trial', 'active')`
  )
  let opened = 0
  for (const row of running.rows) {
    const found = await db.query<{ settings: Record<string, unknown> | null }>(
      "SELECT settings FROM organizations WHERE id = $1 AND deleted_at IS NULL",
      [row.organization_id]
    )
    if (found.rows.length === 0) continue
    const settings = found.rows[0].settings ?? {}
    if (settings.accountingEnabled === true) continue
    const trialEndsAt =
      row.status === "trial" && row.trial_ends_at
        ? new Date(
            row.trial_ends_at instanceof Date ? row.trial_ends_at : String(row.trial_ends_at)
          ).toISOString()
        : ""
    await db.query("UPDATE organizations SET settings = $2::jsonb WHERE id = $1", [
      row.organization_id,
      JSON.stringify({
        ...settings,
        accountingEnabled: true,
        accountingTrialEndsAt: trialEndsAt,
        ...(trialEndsAt ? { accountingTrialUsed: true } : {}),
      }),
    ])
    opened += 1
  }
  await db.query("INSERT INTO platform_launches (key) VALUES ($1) ON CONFLICT (key) DO NOTHING", [
    BOOKING_ACCOUNTING_LAUNCH,
  ])
  return opened
}
