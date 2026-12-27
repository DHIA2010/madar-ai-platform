import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../../infrastructure/postgres/database"

import type {
  MoyasarApplication,
  MoyasarPaymentRecord,
  MoyasarPaymentStatus,
  MoyasarSelfServePlanTier,
} from "./types"

// The modules bought with a package, as stored (a list of add-on codes).
function parseAddons(value: unknown): string[] {
  let list: unknown = value
  if (typeof value === "string") {
    try {
      list = JSON.parse(value)
    } catch {
      list = []
    }
  }
  return Array.isArray(list) ? list.filter((entry) => typeof entry === "string") : []
}

function mapPayment(row: Record<string, unknown>): MoyasarPaymentRecord {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    requestedByUserId: String(row.requested_by_user_id),
    application: row.application as MoyasarApplication,
    planTier: (row.plan_tier as MoyasarSelfServePlanTier | null) ?? null,
    packageId: (row.package_id as string | null) ?? null,
    billingInterval: (row.billing_interval as MoyasarPaymentRecord["billingInterval"]) ?? "monthly",
    purpose: (row.purpose as MoyasarPaymentRecord["purpose"]) ?? "subscription",
    addonCode: (row.addon_code as string | null) ?? null,
    extraBranches: Number(row.extra_branches ?? 0),
    seats: row.seats === null || row.seats === undefined ? null : Number(row.seats),
    addons: parseAddons(row.addons),
    offerYears: row.offer_years ? Number(row.offer_years) : null,
    offerId: (row.offer_id as string | null) ?? null,
    couponId: (row.coupon_id as string | null) ?? null,
    originalAmount:
      row.original_amount === null || row.original_amount === undefined
        ? null
        : Number(row.original_amount),
    discountHalalas:
      row.discount_halalas === null || row.discount_halalas === undefined
        ? null
        : Number(row.discount_halalas),
    amount: Number(row.amount),
    currency: String(row.currency),
    moyasarPaymentId: (row.moyasar_payment_id as string | null) ?? null,
    status: row.status as MoyasarPaymentStatus,
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  }
}

export class MoyasarBillingRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async createCheckout(input: {
    organizationId: string
    requestedByUserId: string
    application: MoyasarApplication
    planTier: MoyasarSelfServePlanTier | null
    packageId: string | null
    billingInterval: MoyasarPaymentRecord["billingInterval"]
    purpose?: MoyasarPaymentRecord["purpose"]
    extraBranches?: number
    seats?: number | null
    offerYears?: number | null
    offerId?: string | null
    addonCode?: string | null
    addons?: string[] | null
    coupon: { id: string; originalAmount: number; discountHalalas: number } | null
    amount: number
    currency: string
  }): Promise<MoyasarPaymentRecord> {
    const id = randomUUID()
    const result = await this.db.query(
      `INSERT INTO billing_moyasar_payments (
         id, organization_id, requested_by_user_id, application, plan_tier, amount, currency,
         package_id, billing_interval, coupon_id, original_amount, discount_halalas, purpose,
         extra_branches, addon_code, offer_years, offer_id, seats, addons
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                 $18, $19::jsonb)
       RETURNING *`,
      [
        id,
        input.organizationId,
        input.requestedByUserId,
        input.application,
        input.planTier,
        input.amount,
        input.currency,
        input.packageId,
        input.billingInterval,
        input.coupon?.id ?? null,
        input.coupon?.originalAmount ?? null,
        input.coupon?.discountHalalas ?? null,
        input.purpose ?? "subscription",
        input.extraBranches ?? 0,
        input.addonCode ?? null,
        input.offerYears ?? null,
        input.offerId ?? null,
        input.seats ?? null,
        input.addons && input.addons.length > 0 ? JSON.stringify(input.addons) : null,
      ]
    )
    return mapPayment(result.rows[0])
  }

  async findById(id: string): Promise<MoyasarPaymentRecord | null> {
    const result = await this.db.query(
      "SELECT * FROM billing_moyasar_payments WHERE id = $1 LIMIT 1",
      [id]
    )
    return result.rows[0] ? mapPayment(result.rows[0]) : null
  }

  async findByMoyasarPaymentId(moyasarPaymentId: string): Promise<MoyasarPaymentRecord | null> {
    const result = await this.db.query(
      "SELECT * FROM billing_moyasar_payments WHERE moyasar_payment_id = $1 LIMIT 1",
      [moyasarPaymentId]
    )
    return result.rows[0] ? mapPayment(result.rows[0]) : null
  }

  // Claims the payment for whoever resolves it first: null when it was already marked paid. The
  // browser's confirm call and Moyasar's webhook routinely arrive together, and without the claim
  // both would go on to apply the purchase (two periods, or the extra branches twice, for one
  // payment).
  async markResolved(input: {
    id: string
    moyasarPaymentId: string
    status: "paid" | "failed"
    rawPayload: unknown
  }): Promise<MoyasarPaymentRecord | null> {
    const result = await this.db.query(
      `UPDATE billing_moyasar_payments
       SET moyasar_payment_id = $2, status = $3, raw_payload = $4, updated_at = now()
       WHERE id = $1 AND status <> 'paid'
       RETURNING *`,
      [input.id, input.moyasarPaymentId, input.status, JSON.stringify(input.rawPayload)]
    )
    return result.rows[0] ? mapPayment(result.rows[0]) : null
  }

  // Read-then-write top-level merge -- the SQL equivalent of OrganizationEntity.update's
  // `{ ...this.state.settings, ...payload.settings }` (see domain/entities/index.ts), done in JS
  // rather than via jsonb's `||` operator since that path isn't reliably supported by pg-mem (this
  // module's test harness -- see tests/billing-moyasar.test.ts) even though it's valid real
  // Postgres. Used instead of going through IdentityCommandHandlers because that handler requires
  // an interactive actor issuing a command, and a Moyasar webhook has none (see
  // zid-oauth/auto-provision-service.ts for the established precedent of a standalone module
  // writing organizations.settings directly).
  async applySettingsPatch(organizationId: string, patch: Record<string, unknown>): Promise<void> {
    // FOR UPDATE: this always runs inside resolvePayment's withTransaction -- locks the row so a
    // webhook and a concurrent synchronous confirm racing on the same organization can't
    // interleave their read-merge-write and silently drop one side's patch.
    const existing = await this.db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM organizations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [organizationId]
    )
    const merged = { ...(existing.rows[0]?.settings ?? {}), ...patch }
    await this.db.query(
      "UPDATE organizations SET settings = $2::jsonb, updated_at = now() WHERE id = $1",
      [organizationId, JSON.stringify(merged)]
    )
  }
}
