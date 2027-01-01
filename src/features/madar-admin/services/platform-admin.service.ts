import type {
  AdminAddonPrice,
  AdminApplicationPricing,
  AdminBookingDirectoryRequest,
  AdminCoupon,
  AdminCouponInput,
  AdminCustomer,
  AdminCustomerDetail,
  AdminCustomerFilters,
  AdminCustomerSummary,
  AdminCustomerUtilization,
  AdminFeatureFlag,
  AdminIntegrations,
  AdminOffer,
  AdminOfferInput,
  AdminOverview,
  AdminPackage,
  AdminPage,
  AdminPayment,
  AdminPaymentFilters,
  AdminPaymentSummary,
  AdminPlatformSettings,
  AdminReceipt,
  AdminReceiptDetail,
  AdminStaffMember,
  AdminStaffRole,
  AdminStore,
  AdminStoreFilters,
  AdminStoreSummary,
  AdminSubscriptionFilters,
  AdminSubscriptionRow,
  AdminSubscriptionSummary,
  AdminSubscriptionView,
  AdminSystemHealth,
  AdminTracking,
  AdminUtilization,
  AdminUtilizationFilters,
  AdminUtilizationSort,
  AdminWhatsAppCheck,
  AdminWhatsAppConfig,
  AdminWhatsAppConfigPatch,
  AdminWhatsAppLeadAlertStatus,
  AdminWhatsAppTemplate,
  BillingInterval,
  GrantSubscriptionInput,
  PackageInput,
  PricingMode,
} from "../types/platform-admin.types"

import type { PurchasableApplication } from "@/application/contracts"
import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// The Madar Admin console's backend (/v1/platform-admin/*). Cross-tenant, so no workspace header.
const PATH_SEPARATOR = String.fromCharCode(47)
const ENDPOINT = ["", "v1", "platform-admin"].join(PATH_SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({ getSession: () => sessionManager.restore() })

// Drops empty and "all" filters so the backend only sees real ones.
function toQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === "all") continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ""
}

export const platformAdminService = {
  // Payment receipts aren't public -- staff read them through the backend.
  fetchPrivateFile(url: string): Promise<{ contentType: string; dataBase64: string }> {
    return client.get<{ contentType: string; dataBase64: string }>(
      `${["", "v1", "files", "private"].join(PATH_SEPARATOR)}?url=${encodeURIComponent(url)}`
    )
  },

  listCustomers(
    filters: AdminCustomerFilters,
    page: number,
    pageSize: number
  ): Promise<AdminPage<AdminCustomer>> {
    return client.get(`${ENDPOINT}/customers${toQuery({ ...filters, page, pageSize })}`)
  },

  getCustomerSummary(): Promise<AdminCustomerSummary> {
    return client.get(`${ENDPOINT}/customers/summary`)
  },

  // Usage numbers for every customer matching the filters: `range` is what "in range" covers.
  getUtilization(
    filters: AdminUtilizationFilters,
    options: {
      from: string
      to: string
      sort: AdminUtilizationSort
      direction: "asc" | "desc"
      page: number
      pageSize: number
    }
  ): Promise<AdminUtilization> {
    return client.get(`${ENDPOINT}/utilization${toQuery({ ...filters, ...options })}`)
  },

  getCustomerUtilization(
    organizationId: string,
    range: { from: string; to: string }
  ): Promise<AdminCustomerUtilization> {
    return client.get(
      `${ENDPOINT}/utilization/${encodeURIComponent(organizationId)}${toQuery(range)}`
    )
  },

  getCustomer(organizationId: string): Promise<AdminCustomerDetail> {
    return client.get(`${ENDPOINT}/customers/${encodeURIComponent(organizationId)}`)
  },

  // Which of Madar's portals the customer's organization is in (Madar One, Madar Booking): one
  // or several.
  setCustomerPortals(
    organizationId: string,
    portals: Array<"one" | "booking" | "pos">
  ): Promise<{ organizationId: string; portals: Array<"one" | "booking" | "pos"> }> {
    return client.post(`${ENDPOINT}/customers/${encodeURIComponent(organizationId)}/portals`, {
      portals,
    })
  },

  // Moves the customer's organization to Madar Business, or back to Madar One.
  setCustomerEdition(
    organizationId: string,
    edition: "one" | "business"
  ): Promise<{ organizationId: string; edition: "one" | "business" }> {
    return client.post(`${ENDPOINT}/customers/${encodeURIComponent(organizationId)}/edition`, {
      edition,
    })
  },

  grantSubscription(
    organizationId: string,
    input: GrantSubscriptionInput
  ): Promise<AdminSubscriptionView> {
    return client.post(
      `${ENDPOINT}/customers/${encodeURIComponent(organizationId)}/subscriptions`,
      input
    )
  },

  // Gives a customer one period of a paid add-on (a Madar Business module, or its AI pack).
  grantAddon(
    organizationId: string,
    code: string,
    interval: "monthly" | "yearly"
  ): Promise<unknown> {
    return client.put(
      `${ENDPOINT}/customers/${encodeURIComponent(organizationId)}/addons/${encodeURIComponent(code)}`,
      { interval }
    )
  },

  listSubscriptions(
    filters: AdminSubscriptionFilters,
    page: number,
    pageSize: number
  ): Promise<AdminPage<AdminSubscriptionRow>> {
    return client.get(`${ENDPOINT}/subscriptions${toQuery({ ...filters, page, pageSize })}`)
  },

  getSubscriptionSummary(): Promise<AdminSubscriptionSummary> {
    return client.get(`${ENDPOINT}/subscriptions/summary`)
  },

  renewSubscription(
    subscriptionId: string,
    interval: BillingInterval
  ): Promise<AdminSubscriptionView> {
    return client.post(`${ENDPOINT}/subscriptions/${encodeURIComponent(subscriptionId)}/renew`, {
      interval,
    })
  },

  // Branches beyond the one included -- set by hand (e.g. a customer paying by bank transfer).
  setExtraBranches(subscriptionId: string, extraBranches: number): Promise<AdminSubscriptionView> {
    return client.put(`${ENDPOINT}/subscriptions/${encodeURIComponent(subscriptionId)}/branches`, {
      extraBranches,
    })
  },

  cancelSubscription(subscriptionId: string): Promise<AdminSubscriptionView> {
    return client.post(`${ENDPOINT}/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {})
  },

  getPricing(): Promise<AdminApplicationPricing[]> {
    return client.get(`${ENDPOINT}/pricing`)
  },

  // freeDays: free mode only (required there) -- days a free activation lasts, 1-365.
  setPricingMode(
    application: PurchasableApplication,
    mode: PricingMode,
    freeDays: number | null = null
  ): Promise<unknown> {
    return client.put(`${ENDPOINT}/pricing/${application}/mode`, { mode, freeDays })
  },

  setApplicationVisibility(
    application: PurchasableApplication,
    visible: boolean
  ): Promise<unknown> {
    return client.put(`${ENDPOINT}/pricing/${application}/visibility`, { visible })
  },

  createPackage(application: PurchasableApplication, input: PackageInput): Promise<AdminPackage> {
    return client.post(`${ENDPOINT}/pricing/${application}/packages`, input)
  },

  updatePackage(packageId: string, input: PackageInput): Promise<AdminPackage> {
    return client.patch(`${ENDPOINT}/packages/${encodeURIComponent(packageId)}`, input)
  },

  deletePackage(packageId: string): Promise<unknown> {
    return client.request({
      method: "DELETE",
      path: `${ENDPOINT}/packages/${encodeURIComponent(packageId)}`,
    })
  },

  reorderPackages(application: PurchasableApplication, packageIds: string[]): Promise<unknown> {
    return client.put(`${ENDPOINT}/pricing/${application}/order`, { packageIds })
  },

  listOffers(): Promise<AdminOffer[]> {
    return client
      .get<{ items: AdminOffer[] }>(`${ENDPOINT}/pricing/offers`)
      .then((response) => response.items)
  },

  saveOffer(id: string | null, input: AdminOfferInput): Promise<AdminOffer> {
    return id
      ? client.put(`${ENDPOINT}/pricing/offers/${encodeURIComponent(id)}`, input)
      : client.post(`${ENDPOINT}/pricing/offers`, input)
  },

  deleteOffer(id: string): Promise<{ ok: boolean }> {
    return client.delete(`${ENDPOINT}/pricing/offers/${encodeURIComponent(id)}`)
  },

  listAddons(): Promise<AdminAddonPrice[]> {
    return client.get(`${ENDPOINT}/pricing/addons`)
  },

  updateAddon(
    code: string,
    input: { monthlyPriceHalalas: number; yearlyPriceHalalas: number; isActive: boolean }
  ): Promise<AdminAddonPrice> {
    return client.patch(`${ENDPOINT}/pricing/addons/${encodeURIComponent(code)}`, input)
  },

  // «احجز مع مدار»: the businesses that asked to be listed, and Madar's answer.
  getBookingDirectory(): Promise<{ items: AdminBookingDirectoryRequest[] }> {
    return client.get(`${ENDPOINT}/booking-directory`)
  },

  decideBookingDirectory(
    organizationId: string,
    approve: boolean
  ): Promise<{ items: AdminBookingDirectoryRequest[] }> {
    return client.post(`${ENDPOINT}/booking-directory/${encodeURIComponent(organizationId)}`, {
      approve,
    })
  },

  getSettings(): Promise<AdminPlatformSettings> {
    return client.get(`${ENDPOINT}/settings`)
  },

  updateSettings(patch: Partial<AdminPlatformSettings>): Promise<AdminPlatformSettings> {
    return client.patch(`${ENDPOINT}/settings`, patch)
  },

  // Brings the leads the CRM already holds into the Madar Business account Madar sells from.
  importOwnLeads(): Promise<{ found: number; added: number; comments?: number; ready: boolean }> {
    return client.post(`${ENDPOINT}/settings/own-leads/import`, {})
  },

  getWhatsAppConfig(): Promise<AdminWhatsAppConfig> {
    return client.get(`${ENDPOINT}/settings/whatsapp`)
  },

  updateWhatsAppConfig(patch: AdminWhatsAppConfigPatch): Promise<AdminWhatsAppConfig> {
    return client.patch(`${ENDPOINT}/settings/whatsapp`, patch)
  },

  testWhatsAppConnection(): Promise<{ checks: AdminWhatsAppCheck[] }> {
    return client.post(`${ENDPOINT}/settings/whatsapp/test`, {})
  },

  listWhatsAppTemplates(): Promise<{ items: AdminWhatsAppTemplate[] }> {
    return client.get(`${ENDPOINT}/settings/whatsapp/templates`)
  },

  submitWhatsAppTemplate(name: string): Promise<AdminWhatsAppTemplate> {
    return client.post(`${ENDPOINT}/settings/whatsapp/templates/submit`, { name })
  },

  sendWhatsAppLeadAlertTest(): Promise<{ sent: number; failed: number; direct: number }> {
    return client.post(`${ENDPOINT}/settings/whatsapp/lead-alerts/test`, {})
  },

  getWhatsAppLeadAlertStatus(): Promise<AdminWhatsAppLeadAlertStatus> {
    return client.get(`${ENDPOINT}/settings/whatsapp/lead-alerts`)
  },

  activateWhatsAppWebhook(
    callbackUrl: string
  ): Promise<{ appSubscribed: boolean; accountSubscribed: boolean }> {
    return client.post(`${ENDPOINT}/settings/whatsapp/webhook`, { callbackUrl })
  },

  listCoupons(): Promise<AdminCoupon[]> {
    return client.get(`${ENDPOINT}/coupons`)
  },

  createCoupon(input: AdminCouponInput): Promise<AdminCoupon> {
    return client.post(`${ENDPOINT}/coupons`, input)
  },

  updateCoupon(couponId: string, input: AdminCouponInput): Promise<AdminCoupon> {
    return client.patch(`${ENDPOINT}/coupons/${encodeURIComponent(couponId)}`, input)
  },

  deleteCoupon(couponId: string): Promise<unknown> {
    return client.request({
      method: "DELETE",
      path: `${ENDPOINT}/coupons/${encodeURIComponent(couponId)}`,
    })
  },

  listPayments(
    filters: AdminPaymentFilters,
    page: number,
    pageSize: number
  ): Promise<AdminPage<AdminPayment>> {
    return client.get(`${ENDPOINT}/payments${toQuery({ ...filters, page, pageSize })}`)
  },

  getPaymentSummary(): Promise<AdminPaymentSummary> {
    return client.get(`${ENDPOINT}/payments/summary`)
  },

  listReceipts(
    filters: { search?: string },
    page: number,
    pageSize: number
  ): Promise<AdminPage<AdminReceipt>> {
    return client.get(`${ENDPOINT}/receipts${toQuery({ ...filters, page, pageSize })}`)
  },

  getReceipt(receiptId: string): Promise<AdminReceiptDetail> {
    return client.get(`${ENDPOINT}/receipts/${encodeURIComponent(receiptId)}`)
  },

  listStores(
    filters: AdminStoreFilters,
    page: number,
    pageSize: number
  ): Promise<AdminPage<AdminStore>> {
    return client.get(`${ENDPOINT}/stores${toQuery({ ...filters, page, pageSize })}`)
  },

  getStoreSummary(): Promise<AdminStoreSummary> {
    return client.get(`${ENDPOINT}/stores/summary`)
  },

  getIntegrations(): Promise<AdminIntegrations> {
    return client.get(`${ENDPOINT}/integrations`)
  },

  getTracking(): Promise<AdminTracking> {
    return client.get(`${ENDPOINT}/tracking`)
  },

  getSystemHealth(): Promise<AdminSystemHealth> {
    return client.get(`${ENDPOINT}/system-health`)
  },

  getRolePermissions(): Promise<Record<AdminStaffRole, string[]>> {
    return client.get(`${ENDPOINT}/roles`)
  },

  listStaff(): Promise<AdminStaffMember[]> {
    return client.get(`${ENDPOINT}/staff`)
  },

  addStaff(email: string, role: AdminStaffRole): Promise<unknown> {
    return client.post(`${ENDPOINT}/staff`, { email, role })
  },

  updateStaff(
    userId: string,
    patch: { role?: AdminStaffRole; status?: "active" | "disabled" }
  ): Promise<unknown> {
    return client.patch(`${ENDPOINT}/staff/${encodeURIComponent(userId)}`, patch)
  },

  listFeatureFlags(): Promise<AdminFeatureFlag[]> {
    return client.get(`${ENDPOINT}/feature-flags`)
  },

  createFeatureFlag(input: {
    key: string
    description: string | null
    enabled: boolean
    rolloutPercentage: number | null
  }): Promise<unknown> {
    return client.post(`${ENDPOINT}/feature-flags`, input)
  },

  updateFeatureFlag(
    key: string,
    input: { description: string | null; enabled: boolean; rolloutPercentage: number | null }
  ): Promise<unknown> {
    return client.patch(`${ENDPOINT}/feature-flags/${encodeURIComponent(key)}`, input)
  },

  setFeatureFlagOverride(
    key: string,
    organizationId: string,
    enabled: boolean | null
  ): Promise<unknown> {
    return client.put(`${ENDPOINT}/feature-flags/${encodeURIComponent(key)}/overrides`, {
      organizationId,
      enabled,
    })
  },

  deleteFeatureFlag(key: string): Promise<unknown> {
    return client.request({
      method: "DELETE",
      path: `${ENDPOINT}/feature-flags/${encodeURIComponent(key)}`,
    })
  },

  getOverview(): Promise<AdminOverview> {
    return client.get(`${ENDPOINT}/overview`)
  },
}
