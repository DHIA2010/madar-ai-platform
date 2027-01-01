// Mirrors the backend's /v1/platform-admin/* contracts (src/identity-platform/platform-admin/
// types.ts) -- frontend code doesn't import backend modules, so they're restated here.

import type { PlanTier } from "./madar-admin.types"

import type { PurchasableApplication } from "@/application/contracts/workspace.contracts"

export type AdminSubscriptionStatus = "active" | "trial" | "overdue" | "expired" | "cancelled"
export type AdminCustomerStatus = AdminSubscriptionStatus | "none"
export type BillingInterval = "monthly" | "yearly"
export type SubscriptionSource =
  | "trial"
  | "payment"
  | "bank_transfer"
  | "admin"
  | "existing"
  | "free"
export type AdminStorePlatform = "salla" | "zid" | "shopify"

export interface AdminPage<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface AdminSubscriptionView {
  id: string
  organizationId: string
  application: PurchasableApplication
  status: AdminSubscriptionStatus
  planTier: PlanTier | null
  packageId: string | null
  packageName: string | null
  billingInterval: BillingInterval | null
  priceHalalas: number | null
  // Branches paid for beyond the one included.
  extraBranches: number
  currency: string
  source: SubscriptionSource
  startedAt: string
  currentPeriodEnd: string | null
  trialEndsAt: string | null
  cancelledAt: string | null
}

export interface AdminCustomer {
  id: string
  name: string
  createdAt: string
  owner: { userId: string; name: string; email: string } | null
  status: AdminCustomerStatus
  planTier: PlanTier | null
  subscriptions: AdminSubscriptionView[]
  monthlyRevenueHalalas: number
  storeCount: number
  platforms: AdminStorePlatform[]
  // Madar's portals the organization is in (Madar One, Madar Booking).
  portals?: Array<"one" | "booking" | "pos">
  lastActivityAt: string | null
}

export interface AdminCustomerDetail extends AdminCustomer {
  // From the sign-up form; null for accounts created before it asked for a number.
  phone: string | null
  members: Array<{ userId: string; name: string; email: string; role: string; status: string }>
  payments: Array<{
    id: string
    application: string
    planTier: string
    amountHalalas: number
    currency: string
    status: string
    createdAt: string
  }>
  activity: Array<{ action: string; actorName: string | null; createdAt: string }>
}

export interface AdminCustomerFilters {
  search?: string
  status?: AdminCustomerStatus | "all"
  planTier?: PlanTier | "all"
  platform?: AdminStorePlatform | "all"
  application?: PurchasableApplication | "all"
}

export interface AdminCustomerSummary {
  total: number
  active: number
  trial: number
  overdue: number
  renewingSoon: number
}

export interface AdminSubscriptionRow extends AdminSubscriptionView {
  // Branches the subscribed package includes (total = this + extraBranches).
  includedBranches: number
  organizationName: string
  ownerEmail: string | null
  paymentMethod: string | null
}

export interface AdminSubscriptionFilters {
  search?: string
  status?: AdminSubscriptionStatus | "all"
  planTier?: PlanTier | "all"
  application?: PurchasableApplication | "all"
}

export interface AdminSubscriptionSummary {
  total: number
  active: number
  trial: number
  overdue: number
  expired: number
  cancelled: number
}

export interface GrantSubscriptionInput {
  application: PurchasableApplication
  packageId: string | null
  interval: BillingInterval
  priceHalalas: number | null
  // Branches beyond the one included (packages that sell branches).
  extraBranches?: number
  // Users: the whole team of a per-user package, or the ones beyond a package's own.
  seats?: number
}

export type PricingMode = "packages" | "fixed" | "contact" | "free"

export interface PackageEntitlements {
  invoiceReader?: boolean
  shiftCash?: boolean
  customRoles?: boolean
  procurement?: boolean
  customReports?: boolean
  invoicing?: boolean
  whatsappCampaigns?: boolean
  // Madar Business's own plan.
  businessEdition?: boolean
  // Madar Business: what is beyond its CRM, its AI replies, and a price per user.
  businessPro?: boolean
  businessAi?: boolean
  perUser?: boolean
  minUsers?: number
  // Madar Business's packages around its AI agent (the backend's pricing/types.ts).
  businessAgent?: boolean
  businessSupport?: boolean
  businessSales?: boolean
  businessAds?: boolean
  businessAccounting?: boolean
  whatsappAi?: boolean
  crmPro?: boolean
  sellsModules?: boolean
  modulesOnly?: boolean
  includedUsers?: number
  extraUserMonthlyHalalas?: number
  extraUserYearlyHalalas?: number
  aiConversations?: number
  maxChannels?: number
  // Madar Booking: working service providers, and Madar Assistant's messages a month.
  bookingProviders?: number
  assistantMessages?: number
  maxAdPlatforms?: number
  maxStores?: number
}

export interface AdminPackage {
  id: string
  application: PurchasableApplication
  name: string
  description: string
  features: string[]
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
  // Branches the package includes, and each further one (null = the package doesn't sell them).
  includedBranches: number
  // What the package unlocks beyond its app (switches; absent limit = no limit).
  entitlements: PackageEntitlements
  extraBranchMonthlyHalalas: number | null
  extraBranchYearlyHalalas: number | null
  isRecommended: boolean
  isActive: boolean
  sortOrder: number
  subscriberCount: number
  // The package's multi-year offer (null = none).
  offer: PackageOffer | null
}

// Several years of a package for one price; afterwards it renews at the normal yearly price.
export interface PackageOffer {
  title: string
  priceHalalas: number
  years: number
  // The last day it can be bought (YYYY-MM-DD); null = until removed.
  endsOn: string | null
}

export interface AdminApplicationPricing {
  application: PurchasableApplication
  mode: PricingMode
  // false = hidden from the customer marketplace (can't be bought or trialled).
  visible: boolean
  // Free mode: how many days a free activation lasts (1-365); null in every other mode.
  freeDays: number | null
  packages: AdminPackage[]
}

export interface PackageInput {
  name: string
  description: string
  features: string[]
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
  // Branches the package includes, and each further one (null = the package doesn't sell them).
  includedBranches: number
  // What the package unlocks beyond its app (switches; absent limit = no limit).
  entitlements: PackageEntitlements
  extraBranchMonthlyHalalas: number | null
  extraBranchYearlyHalalas: number | null
  isRecommended: boolean
  isActive: boolean
  // Omitted = leave the offer as it is; null = remove it.
  offer?: PackageOffer | null
}

// A paid add-on bought on its own, independent of any package (backend: subscriptions/addons.ts).
export interface AdminAddonPrice {
  code:
    | "whatsapp_daily_report"
    | "business_sales"
    | "business_ads"
    | "business_accounting"
    | "business_ai_pack"
  monthlyPriceHalalas: number
  yearlyPriceHalalas: number
  isActive: boolean
}

export interface AdminPlatformSettings {
  platformName: string
  supportEmail: string
  announcementBanner: string
  maintenanceMode: boolean
  newSignupsEnabled: boolean
  trialDays: number
  renewalReminderDays: number
  gracePeriodDays: number
  legalName: string
  vatNumber: string
  commercialRegistration: string
  address: string
  calcomWebhookSecret: string
  quoteTerms: string
  invoiceTerms: string
  metaManageAdsEmails: string
  metaLeadFormsEmails: string
  // Madar's registration with Zoho, for Madar Business companies that connect Zoho CRM.
  zohoClientId: string
  zohoClientSecret: string
  zohoAccountsUrl: string
  hubspotClientId: string
  hubspotClientSecret: string
  ownLeadsAccountEmail: string
  googlePlacesApiKey: string
  // The domain businesses' own booking addresses sit under (Apple Pay on bookings).
  bookingSitesDomain: string
  // The speech service's key, for the microphone in «مساعد مدار».
  speechApiKey: string
}

// A business that asked to be listed in «احجز مع مدار».
export interface AdminBookingDirectoryRequest {
  organizationId: string
  name: string
  slug: string | null
  pageOpen: boolean
  status: "pending" | "approved" | "rejected"
  city: string | null
  category: string
  requestedAt: string | null
}

export type AdminCouponStatus = "active" | "disabled" | "expired" | "exhausted"

export interface AdminCoupon {
  id: string
  code: string
  discountType: "percentage" | "fixed"
  // Whole percent, or halalas for a fixed discount.
  discountValue: number
  // Empty = every application.
  applications: PurchasableApplication[]
  // Empty = any package of those applications.
  packageIds: string[]
  billingIntervals: BillingInterval[]
  usageLimit: number | null
  usedCount: number
  expiresAt: string | null
  isActive: boolean
  status: AdminCouponStatus
  createdAt: string
}

export interface AdminCouponInput {
  code: string
  discountType: "percentage" | "fixed"
  discountValue: number
  applications: PurchasableApplication[]
  packageIds: string[]
  billingIntervals: BillingInterval[]
  usageLimit: number | null
  // YYYY-MM-DD, the last day it works; null = no expiry.
  expiresOn: string | null
  isActive: boolean
}

export interface AdminPayment {
  id: string
  method: "card" | "bank_transfer"
  organizationId: string
  organizationName: string
  application: PurchasableApplication
  packageName: string | null
  billingInterval: BillingInterval | null
  amountHalalas: number
  originalAmountHalalas: number | null
  discountHalalas: number | null
  couponCode: string | null
  status: "initiated" | "paid" | "failed"
  cardBrand: string | null
  reference: string | null
  receiptId: string | null
  createdAt: string
}

export interface AdminPaymentFilters {
  search?: string
  status?: AdminPayment["status"] | "all"
  method?: AdminPayment["method"] | "all"
  application?: PurchasableApplication | "all"
  from?: string
  to?: string
}

export interface AdminPaymentSummary {
  collectedHalalas: number
  collectedThisMonthHalalas: number
  paidCount: number
  failedCount: number
  discountsHalalas: number
}

export interface AdminReceipt {
  id: string
  number: string
  organizationId: string
  sourceType: "card" | "bank_transfer"
  application: PurchasableApplication
  packageName: string | null
  billingInterval: BillingInterval | null
  amountHalalas: number
  originalAmountHalalas: number | null
  discountHalalas: number | null
  couponCode: string | null
  currency: string
  paymentMethod: string | null
  paymentReference: string | null
  customer: {
    name: string
    email: string | null
    taxNumber: string | null
    commercialRegistration: string | null
    phone: string | null
    address: string | null
  }
  paidAt: string
}

export interface AdminReceiptDetail extends AdminReceipt {
  seller: { name: string; email: string }
}

export type AdminProviderKey =
  | "google_ads"
  | "meta_ads"
  | "snapchat_ads"
  | "tiktok_ads"
  | "google_analytics"
  | "salla"
  | "zid"
  | "shopify"

export interface AdminStore {
  id: string
  platform: AdminStorePlatform
  accountId: string
  accountName: string | null
  organizationId: string
  organizationName: string
  connectionStatus: string
  isSelected: boolean
  lastSyncAt: string | null
  lastSyncStatus: string | null
  lastSyncError: string | null
}

export interface AdminStoreFilters {
  search?: string
  platform?: AdminStorePlatform | "all"
  status?: string
}

export interface AdminStoreSummary {
  total: number
  connected: number
  syncErrors: number
  byPlatform: Record<AdminStorePlatform, number>
}

export interface AdminIntegrations {
  providers: Array<{
    provider: AdminProviderKey
    category: "ads" | "analytics" | "ecommerce"
    total: number
    connected: number
    errored: number
    disconnected: number
    syncsLast24h: number
    failedSyncsLast24h: number
    lastSyncAt: string | null
  }>
  recentFailures: Array<{
    provider: AdminProviderKey
    connectionId: string
    organizationId: string
    organizationName: string
    errorMessage: string | null
    failedAt: string
  }>
}

export interface AdminTracking {
  eventsToday: number
  purchasesToday: number
  liveVisitorsNow: number
  trackingCustomersToday: number
  eventsByTypeToday: Record<string, number>
  last7Days: Array<{ day: string; events: number; purchases: number }>
  topCustomersToday: Array<{ organizationId: string; organizationName: string; events: number }>
}

export interface AdminSystemHealth {
  checkedAt: string
  database: { ok: boolean; latencyMs: number }
  cache: { ok: boolean | null }
  server: { uptimeSeconds: number; memoryMb: number; nodeVersion: string; version: string | null }
  outbox: { pending: number; oldestPendingAt: string | null; failed: number }
  scheduleFailuresLast7Days: number
  syncsLast24h: Array<{
    provider: AdminProviderKey
    total: number
    failed: number
    successRate: number | null
  }>
}

export type AdminStaffRole = "super_admin" | "operations" | "finance" | "support" | "sales"

export interface AdminStaffMember {
  userId: string | null
  name: string | null
  email: string
  role: AdminStaffRole
  status: "active" | "disabled"
  isOwner: boolean
  addedAt: string | null
}

export interface AdminFeatureFlag {
  key: string
  description: string | null
  enabled: boolean
  rolloutPercentage: number | null
  overrides: Array<{ organizationId: string; organizationName: string; enabled: boolean }>
  updatedAt: string | null
}

export interface AdminOverview {
  kpis: {
    customers: { value: number; deltaPct: number | null }
    stores: { value: number; deltaPct: number | null }
    activeSubscriptions: { value: number; deltaPct: number | null }
    mrrHalalas: { value: number; deltaPct: number | null }
    liveVisitors: { value: number; deltaPct: number | null }
  }
  trend: Array<{ month: string; revenueHalalas: number; newSubscriptions: number }>
  subscriptionsByApplication: Array<{ application: PurchasableApplication; count: number }>
  subscriptionStatus: Array<{ status: AdminSubscriptionStatus; count: number }>
  storesByPlatform: Array<{ platform: AdminStorePlatform; count: number }>
  today: {
    events: number
    purchases: number
    newCustomers: number
    paymentsToday: number
    integrationErrors: number
  }
  recentCustomers: Array<{
    id: string
    name: string
    createdAt: string
    status: AdminCustomerStatus
    platforms: AdminStorePlatform[]
  }>
  recentActivity: Array<{
    action: string
    organizationName: string | null
    actorName: string | null
    metadata: Record<string, unknown>
    createdAt: string
  }>
}

// Madar Admin -> settings -> WhatsApp: Madar's WhatsApp Business Platform setup. The app secret
// and System User token are write-only -- only whether they're set comes back.
export interface AdminWhatsAppConfig {
  appId: string
  embeddedSignupConfigId: string
  madarWabaId: string
  madarPhoneNumberId: string
  apiVersion: string
  hasAppSecret: boolean
  hasSystemUserToken: boolean
  systemUserTokenHint: string | null
  // Values taken from AWS Secrets Manager (madar/Whatsapp/production) -- read-only here.
  fromAws: Array<
    "appId" | "appSecret" | "systemUserToken" | "madarWabaId" | "madarPhoneNumberId" | "apiVersion"
  >
  webhookVerifyToken: string
  // Madar's own team numbers alerted on WhatsApp when a new lead arrives (9665XXXXXXXX).
  leadAlertPhones: string[]
  updatedAt: string | null
}

export interface AdminWhatsAppConfigPatch {
  appId?: string
  embeddedSignupConfigId?: string
  madarWabaId?: string
  madarPhoneNumberId?: string
  appSecret?: string
  systemUserToken?: string
  leadAlertPhones?: string[]
}

export interface AdminWhatsAppCheck {
  key: "token" | "tokenExpiry" | "permissions" | "account" | "phoneNumbers" | "configuredNumber"
  ok: boolean
  detail: string
}

// For each of the team's alert numbers: until when its lead alerts go out as a direct message,
// which Meta always delivers (null: with a template, which Meta may hold back). A number gets 24
// hours of direct alerts each time it writes to Madar's number or taps a button on a message.
export interface AdminWhatsAppLeadAlertStatus {
  numbers: Array<{ phone: string; directUntil: string | null }>
}

// A WhatsApp message template Madar sends with, and where Meta's review of it stands.
export interface AdminWhatsAppTemplate {
  name: string
  language: string
  category: string
  // APPROVED, PENDING, REJECTED, PAUSED, DISABLED -- or MISSING when never submitted.
  status: string
  rejectedReason: string | null
  // How Meta itself filed it, null when never submitted. MARKETING messages are capped per
  // recipient, so some never arrive.
  metaCategory?: string | null
}

// ---- Utilization: how much each customer actually uses Madar ----

export type AdminUtilizationMetric =
  | "products"
  | "posInvoices"
  | "salesInvoices"
  | "quotations"
  | "orders"
  | "customers"
  | "purchases"
  | "expenses"
export type AdminUtilizationCounts = Record<AdminUtilizationMetric, number>
// active: created something inside the range. idle: has data, but nothing inside the range.
// never: has not created anything at all.
export type AdminUsageLevel = "active" | "idle" | "never"
export type AdminUtilizationSort =
  | AdminUtilizationMetric
  | "activity"
  | "createdAt"
  | "lastUsedAt"
  | "name"

export interface AdminUtilizationFilters {
  search?: string
  status?: AdminCustomerStatus | "all"
  application?: PurchasableApplication | "all"
  platform?: AdminStorePlatform | "all"
  usage?: AdminUsageLevel | "all"
  // When the customer signed up (yyyy-mm-dd, inclusive).
  createdFrom?: string
  createdTo?: string
}

export interface AdminUtilizationRow {
  id: string
  name: string
  createdAt: string
  owner: { userId: string; name: string; email: string } | null
  status: AdminCustomerStatus
  platforms: AdminStorePlatform[]
  storeCount: number
  applications: PurchasableApplication[]
  members: number
  branches: number
  totals: AdminUtilizationCounts
  inRange: AdminUtilizationCounts
  activityInRange: number
  usage: AdminUsageLevel
  lastAt: Record<AdminUtilizationMetric, string | null>
  lastUsedAt: string | null
}

export type AdminUtilizationDailyPoint = {
  date: string
  activeCustomers: number
} & AdminUtilizationCounts

export interface AdminUtilization {
  from: string
  to: string
  summary: {
    customers: number
    active: number
    idle: number
    never: number
    totals: AdminUtilizationCounts
    inRange: AdminUtilizationCounts
  }
  daily: AdminUtilizationDailyPoint[]
  page: AdminPage<AdminUtilizationRow>
}

export interface AdminCustomerUtilization {
  from: string
  to: string
  customer: AdminUtilizationRow
  subscriptions: AdminSubscriptionView[]
  daily: AdminUtilizationDailyPoint[]
}

// An offer (العروض): several years of a package for one price, with other apps and add-ons
// included free for the same years -- switched on and off in Madar Admin.
export interface AdminOfferInput {
  title: string
  subtitle: string | null
  application: PurchasableApplication
  packageId: string | null
  priceHalalas: number
  years: number
  bonusApplications: PurchasableApplication[]
  bonusAddons: string[]
  features: string[]
  isActive: boolean
  endsOn: string | null
}

export interface AdminOffer extends AdminOfferInput {
  id: string
  sortOrder: number
  package: { id: string; name: string; yearlyPriceHalalas: number | null } | null
  regularHalalas: number
  available: boolean
}
