import { randomUUID, timingSafeEqual } from "node:crypto"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { URL } from "node:url"
import { z } from "zod"

import {
  createIdentityPlatform,
  type IdentityPlatformContainer,
} from "../../bootstrap/create-identity-platform"
import { GoogleOAuthController } from "../../google-oauth/controller"
import { GoogleOAuthConnectionDeletionService } from "../../google-oauth/connection-deletion-service"
import { GoogleOAuthRepository } from "../../google-oauth/repository"
import { GoogleOAuthService } from "../../google-oauth/service"
import { SnapchatOAuthConnectionDeletionService } from "../../snapchat-oauth/connection-deletion-service"
import { SnapchatOAuthRepository } from "../../snapchat-oauth/repository"
import { SnapchatOAuthService } from "../../snapchat-oauth/service"
import { MetaOAuthConnectionDeletionService } from "../../meta-oauth/connection-deletion-service"
import { MetaOAuthRepository } from "../../meta-oauth/repository"
import { MetaOAuthService } from "../../meta-oauth/service"
import { SallaOAuthConnectionDeletionService } from "../../salla-oauth/connection-deletion-service"
import { parseJsonPreservingBigInts } from "../../salla-oauth/parse-json-preserving-big-ints"
import { requirePlatformPermission } from "../../platform-admin/guard"
import { PlatformGovernanceService } from "../../platform-admin/governance-service"
import { PlatformOperationsService } from "../../platform-admin/operations-service"
import { PlatformAdminService } from "../../platform-admin/service"
import { PlatformOffersService } from "../../pricing/offers"
import { activeOffer, PricingService } from "../../pricing/service"
import { CouponService } from "../../coupons/service"
import { ReceiptService } from "../../billing/receipts"
import { runBillingMaintenance } from "../../subscriptions/maintenance"
import { toPublicPlatformSettings } from "../../platform-settings/types"
import { handlePlatformAdminRoute } from "./platform-admin-routes"
import { handlePublicOutreachRoute } from "./crm-outreach-routes"
import {
  ClaudeLeadAnalyst,
  LeadInsightsService,
  registerLeadInsights,
} from "../../crm/lead-insights"
import {
  BusinessLeadInsightsService,
  ClaudeBizLeadAnalyst,
  registerBusinessLeadInsights,
} from "../../business/lead-insights"
import { CrmOutreach } from "../../crm/outreach"
import {
  CrmPlacesDirectory,
  isPlacesWorkflow,
  placesBatchSchema,
  placesCompleteSchema,
} from "../../crm/places"
import { CrmProspectFinder } from "../../crm/prospects"
import { handleAccountingRoute } from "./accounting-routes"
import { handleBookingRoute, handlePublicBookingRoute } from "./booking-routes"
import { handleLoyaltyRoute, handlePublicLoyaltyRoute } from "./loyalty-routes"
import { handleBusinessRoute, handlePublicBusinessRoute } from "./business-routes"
import { handleMenuRoute, handlePublicMenuRoute } from "./menu-routes"
import { handleHomeTargetRoute } from "./home-target-routes"
import { handleLaundryRoute } from "./laundry-routes"
import { handleRepairRoute } from "./repair-routes"
import { handleAutoPartsRoute } from "./autoparts-routes"
import { handleDeliveryRoute, handlePublicDeliveryRoute } from "./delivery-routes"
import { DeliveryService } from "../../delivery/service"
import { DeliveryAccounts } from "../../delivery/accounts"
import { handleWhatsAppCampaignRoute } from "./whatsapp-campaign-routes"
import { handlePluginRoute } from "./plugin-routes"
import { PluginsService } from "../../plugins/service"
import { LaundryService } from "../../laundry/service"
import { LaundryMessenger } from "../../laundry/messenger"
import { ChatGptAdsService } from "../../chatgpt-ads/service"
import { IntegrationProviderError } from "../../integrations/provider-error"
import { RepairService } from "../../repair/service"
import { AutoPartsService } from "../../autoparts/service"
import { RepairMessenger } from "../../repair/messenger"
import { HomeTargets } from "../../home-targets/service"
import { handleInvoicingRoute, handlePublicInvoicingRoute } from "./invoicing-routes"
import { AccountingService } from "../../accounting/service"
import {
  BookingInvoicer,
  BookingCodeSender,
  BookingMessenger,
  registerBookingMessenger,
} from "../../booking/automation"
import { BookingAccounts, registerBookingAccounts } from "../../booking/accounts"
import { BookingApplePay } from "../../booking/apple-pay"
import { BookingAssistant } from "../../booking/assistant"
import { AssistantSpeech, AssistantWhatsApp } from "../../booking/assistant-channels"
import { BookingCashier } from "../../booking/cashier"
import { BookingDirectory } from "../../booking/directory"
import { BookingPayments } from "../../booking/payments"
import { BookingService } from "../../booking/service"
import { LoyaltyCampaigns, registerLoyaltyCampaigns } from "../../loyalty/campaigns"
import { LoyaltyPush, registerLoyaltyPush } from "../../loyalty/push"
import { MenuPush, registerMenuPush } from "../../menu/push"
import { BusinessSearchService } from "../../business/search"
import { BusinessService } from "../../business/service"
import { BusinessCrmService } from "../../business/crm/service"
import { APPLICATIONS_KEPT_ON_WEBSITE, isPortalProduct, PORTAL_BRAND_AR } from "../../portals"
import { HubSpotCrmConnector } from "../../business/crm/hubspot"
import { BusinessAutomationService, registerBusinessAutomations } from "../../business/automation"
import { BusinessInboxService, ClaudeReplyWriter } from "../../business/inbox"
import { BusinessKnowledgeService, ClaudeFileReader } from "../../business/knowledge"
import {
  leftCartFrom,
  registeredStoreMessages,
  registerStoreMessages,
  StoreMessagesService,
} from "../../business/store-messages"
import { BusinessCustomerDataService } from "../../business/customer-data"
import { BusinessBillingService } from "../../business/billing"
import { BusinessChatFlowsService } from "../../business/chat-flows"
import { BusinessDataSourcesService } from "../../business/data-sources"
import { BusinessAiUsageService } from "../../business/ai-usage"
import { WhatsAppStoreAssistant } from "../../whatsapp/store-assistant"
import { invoiceInputSchema, noteInputSchema } from "../../invoicing/schemas"
import { BusinessTicketsService, ClaudeTicketReader } from "../../business/tickets"
import { BusinessSocialService, SOCIAL_STATE_PREFIX } from "../../business/social"
import { ZohoCrmConnector } from "../../business/crm/zoho"
import { BusinessMetaLeadsService } from "../../business/meta-leads"
import { BusinessSubscriptionsService } from "../../business/subscriptions"
import { MenuService } from "../../menu/service"
import { LoyaltyService } from "../../loyalty/service"
import { LoyaltyWallet, walletConfigFromEnv } from "../../loyalty/wallet"
import { SalesInvoicesService } from "../../invoicing/invoices-service"
import { QuotationsService } from "../../invoicing/quotations-service"
import { SallaOAuthRepository } from "../../salla-oauth/repository"
import { SallaOAuthService } from "../../salla-oauth/service"
import { resolveSallaWebhookCredentials } from "../../salla-oauth/salla-credentials"
import { SallaSyncRepository } from "../../salla-oauth/sync-repository"
import { verifySallaWebhookSignature } from "../../salla-oauth/webhook-verification"
import { SallaWebhookService, type SallaWebhookPayload } from "../../salla-oauth/webhook-service"
import { SallaMarketplaceAutoProvisionService } from "../../salla-oauth/auto-provision-service"
import { googleSignInRedirectPath, GoogleSignInService } from "../../google-sign-in/service"
import { LoginLinkService } from "../../login-links/service"
import { mapSallaAppEvent, type SallaAppEventBody } from "../../tracking/salla-app-events"
import { ShopifyOAuthConnectionDeletionService } from "../../shopify-oauth/connection-deletion-service"
import { ShopifyOAuthRepository } from "../../shopify-oauth/repository"
import { GoogleAnalyticsOAuthConnectionDeletionService } from "../../google-analytics-oauth/connection-deletion-service"
import { GoogleAnalyticsOAuthRepository } from "../../google-analytics-oauth/repository"
import { ZidOAuthConnectionDeletionService } from "../../zid-oauth/connection-deletion-service"
import { ZidMarketplaceAutoProvisionService } from "../../zid-oauth/auto-provision-service"
import {
  connectionBelongsToOrganization,
  type EcommerceSyncProvider,
  loadSyncComponents,
  saveSyncComponents,
} from "../../integrations/sync-components"
import { ZidOAuthRepository } from "../../zid-oauth/repository"
import { ZidOAuthService } from "../../zid-oauth/service"
import { ZidOrderPushService } from "../../orders/zid-order-push-service"
import { ZidSyncRepository } from "../../zid-oauth/sync-repository"
import { ZidWebhookService } from "../../zid-oauth/webhook-service"
import { verifyZidWebhookBasicAuth } from "../../zid-oauth/webhook-verification"
import { resolveZidWebhookCredentials } from "../../zid-oauth/zid-credentials"
import { TikTokAdsOAuthConnectionDeletionService } from "../../tiktok-ads-oauth/connection-deletion-service"
import { TikTokAdsOAuthRepository } from "../../tiktok-ads-oauth/repository"
import { TikTokAdsOAuthService } from "../../tiktok-ads-oauth/service"
import { PosDevicesService } from "../../pos/devices-service"
import { PosHeldOrdersService } from "../../pos/held-orders-service"
import { PosInvoicesService, type InvoiceStatus } from "../../pos/invoices-service"
import { PosZatcaReporting } from "../../pos/zatca-reporting"
import { PosSalesAnalyticsEngine } from "../../pos/sales-analytics-engine"
import { PosPaymentMethodsService } from "../../pos/payment-methods-service"
import { PosSavedNotesService } from "../../pos/saved-notes-service"
import { PosShiftsService } from "../../pos/shifts-service"
import { ProductsAggregationService } from "../../products/service"
import { ProductCatalogRepository } from "../../products/catalog-repository"
import { ProductCatalogService, toNormalizedProduct } from "../../products/catalog-service"
import { countUncategorized, ProductCategoriesService } from "../../products/categories-service"
import { SallaProductCreatePushService } from "../../products/salla-product-create-push-service"
import { ZidProductCreatePushService } from "../../products/zid-product-create-push-service"
import { ZidProductDeletePushService } from "../../products/zid-product-delete-push-service"
import { ZidProductLinksService } from "../../products/zid-product-links-service"
import { ZidProductPromotionService } from "../../products/zid-product-promotion-service"
import { SallaProductLinksService } from "../../products/salla-product-links-service"
import { SallaProductPromotionService } from "../../products/salla-product-promotion-service"
import { SallaStockPushService } from "../../products/salla-stock-push-service"
import { ZidProductStockPushService } from "../../products/zid-product-stock-push-service"
import { requireProcurementEnabled } from "../../procurement/guards"
import { requireCustomReportsEnabled } from "../../reports/custom-reports-guard"
import { SuppliersService } from "../../procurement/suppliers-service"
import { StockCountsService } from "../../inventory/stock-counts-service"
import { notify, NotificationsService } from "../../notifications/service"
import { BillingOverviewService } from "../../billing/overview-service"
import { BUSINESS_TYPE_LABEL, SalesLeadService } from "../../sales-leads/service"
import {
  activatePendingInvoices,
  type CustomerAccountActivator,
  SalesDocumentsService,
} from "../../crm/sales-documents"
import { publicInvoiceConfirmSchema, publicInvoiceCouponSchema } from "../../crm/schemas"
import { parseCalcomBooking, verifyCalcomSignature } from "../../crm/calcom-webhook"
import {
  crmBookingReceived,
  CrmService,
  crmFromSignup,
  markLeadInterest,
  crmPaymentReceived,
} from "../../crm/service"
import { provisionOwnerAccount } from "../../accounts/provision"
import { StockTransfersService } from "../../inventory/transfers-service"
import { ClaudeInvoiceExtractor } from "../../procurement/invoice-reader"
import { PurchasesService } from "../../procurement/purchases-service"
import { SupplierInvoicesService } from "../../procurement/supplier-invoices-service"
import { ReturnsService } from "../../procurement/returns-service"
import { VouchersService } from "../../procurement/vouchers-service"
import { ExpenseCategoriesService } from "../../expenses/expense-categories-service"
import { PromotionsService } from "../../promotions/service"
import { ExpensesService } from "../../expenses/expenses-service"
import { TaxRatesService } from "../../tax/tax-rates-service"
import { ZatcaDevicesService } from "../../zatca/zatca-devices-service"
import { getPhoneNumber, subscribeAppWebhook } from "../../whatsapp/cloud-api"
import { AwsSecretsWhatsAppCredentialsSource } from "../../whatsapp/credentials"
import { applyWhatsAppStatuses, WhatsAppInvoiceSender } from "../../whatsapp/invoice-sender"
import { LOGIN_CODE_TEMPLATE, WhatsAppTemplatesService } from "../../whatsapp/templates"
import {
  getTemplateStatus,
  sendDirectMessage,
  sendTemplateMessage,
  submitTemplate,
} from "../../whatsapp/messaging"
import { registerLeadAlertsService, WhatsAppLeadAlertsService } from "../../whatsapp/lead-alerts"
import {
  decryptSecret,
  encryptSecret,
  verifyWhatsAppSignature,
  WhatsAppPlatformService,
} from "../../whatsapp/platform-config"
import { PosSettingsService } from "../../pos/pos-settings-service"
import { ConnectionSyncScheduleRepository } from "../../integrations/scheduling/schedule-repository"
import { ConnectionSyncScheduleService } from "../../integrations/scheduling/schedule-service"
import { ReportsService } from "../../reports/service"
import { normalizeTimeGrouping } from "../../reports/ready-reports-repository"
import { ReadyReportsService } from "../../reports/ready-reports-service"
import type { ReportLevelFilter } from "../../reports/types"
import { AiChatService, ChatTurnCancelledError } from "../../ai-chat/service"
import { AiChatLlmClient } from "../../ai-chat/llm-client"
import type { ApplicationCategoryId as AiChatApplicationCategoryId } from "../../ai-chat/types"
import { ApplicationAccessService } from "../../subscriptions/app-access"
import { invoiceIdFromLinkToken, invoiceWhatsAppLink } from "../../whatsapp/invoice-links"
import { registerDailyReportService, WhatsAppDailyReportService } from "../../whatsapp/daily-report"
import { registerAdsReportService, WhatsAppAdsReportService } from "../../whatsapp/ads-report"
import { WhatsAppMerchantConnectionService } from "../../whatsapp/merchant-connection"
import { registerWhatsAppCampaigns, WhatsAppCampaignsService } from "../../whatsapp/campaigns"
import { AddonsService } from "../../subscriptions/addons"
import { WhatsAppMessagingAccess } from "../../whatsapp/messaging-plan"
import { WhatsAppCustomTextsService } from "../../whatsapp/custom-texts"
import {
  loadOrganizationEntitlements,
  PackageEntitlementsService,
} from "../../subscriptions/entitlements"
import { BranchAllowanceService } from "../../subscriptions/branches"
import { SeatAllowanceService } from "../../subscriptions/seats"
import { MoyasarBillingService } from "../../billing/moyasar/service"
import { MoyasarBillingRepository } from "../../billing/moyasar/repository"
import { resolveMoyasarCredentials } from "../../billing/moyasar/credentials"
import { verifyMoyasarWebhookSecret } from "../../billing/moyasar/webhook-verification"
import {
  confirmCheckoutSchema,
  couponQuoteSchema,
  createBranchCheckoutSchema,
  createSeatCheckoutSchema,
  createAddonCheckoutSchema,
  createOfferCheckoutSchema,
  createCheckoutIntentSchema,
} from "../../billing/moyasar/schemas"
import type { MoyasarWebhookPayload } from "../../billing/moyasar/types"
import { CampaignAnalyticsEngine } from "../../campaigns/analytics-engine"
import { CustomersAggregationService } from "../../customers/service"
import {
  NativeCustomersService,
  toNormalizedCustomer,
  toNormalizedCustomerDetail,
} from "../../customers/native-customers-service"
import { OrdersAggregationService } from "../../orders/service"
import { MadarOrdersService } from "../../orders/madar-orders-service"
import { SallaOrderPushService } from "../../orders/salla-order-push-service"
import { StoresAggregationService } from "../../stores/service"
import { CampaignRepository } from "../../campaigns/repository"
import { CampaignService } from "../../campaigns/service"
import {
  CampaignsPerformanceAggregationService,
  type CampaignPerformancePlatform,
  type CampaignPerformanceQuery,
} from "../../campaigns/performance-service"
import { AdChangeTracker, registerAdChangeTracker } from "../../campaigns/ad-changes"
import { BlogAgent, ClaudeBlogWriter, formatPrices, registerBlogAgent } from "../../blog/agent"
import { BlogService } from "../../blog/service"
import { handleAdminBlogRoute, handlePublicBlogRoute } from "./blog-routes"
import {
  ClaudeInstagramWriter,
  InstagramAgent,
  registerInstagramAgent,
} from "../../instagram/agent"
import { InstagramGraph } from "../../instagram/graph"
import { INSTAGRAM_REDIRECT_URI, whatsAppMetaApp } from "../../instagram/meta-app"
import {
  InstagramConnector,
  InstagramPublisher,
  registerInstagramPublisher,
} from "../../instagram/publisher"
import { InstagramService } from "../../instagram/service"
import { handleAdminInstagramRoute } from "./instagram-routes"
import { ClaudeOccasionResearcher, saudiOccasionsSource } from "../../marketing/saudi-calendar"
import { SearchConsoleClient } from "../../seo/search-console"
import { SeoService } from "../../seo/service"
import { handleAdminSeoRoute } from "./seo-routes"
import { AdHistory } from "../../campaigns/ad-history"
import { CampaignCheckupService, registerCheckupSources } from "../../campaigns/checkup"
import {
  GoogleCampaignControl,
  MetaCampaignControl,
  TikTokCampaignControl,
} from "../../campaigns/control-platforms"
import { CampaignControlService } from "../../campaigns/control-service"
import { GoogleAdsAuthProvider } from "../../google-ads/auth-provider"
import { GoogleAdsClient } from "../../google-ads/client"
import { CreativeImportService } from "../../campaigns/creative-import"
import { CreativeInsightsService } from "../../campaigns/creative-insights"
import { CampaignCreativesService } from "../../campaigns/creatives"
import { CampaignPublishingService } from "../../campaigns/publishing/service"
import { GoogleSearchCampaignPublisher } from "../../campaigns/publishing/google-publisher"
import { MetaCampaignPublisher } from "../../campaigns/publishing/meta-publisher"
import { SnapchatCampaignPublisher } from "../../campaigns/publishing/snapchat-publisher"
import { TikTokCampaignPublisher } from "../../campaigns/publishing/tiktok-publisher"
import { CampaignJourneyService } from "../../campaigns/journey-service"
import { ChannelsAggregationService } from "../../channels/channels-service"
import { countConnectedPlatforms } from "../../organizations/connected-platforms"
import { CampaignLinkRepository } from "../../campaign-links/repository"
import { CampaignLinkService } from "../../campaign-links/service"
import { extractPlatformSignals } from "../../tracking/platform-macros"
import { TrackingRepository } from "../../tracking/repository"
import { TRACKING_SNIPPET_JS } from "../../tracking/snippet"
import { SALLA_APP_SNIPPET_JS } from "../../tracking/salla-app-snippet"
import { ZID_APP_SNIPPET_JS } from "../../tracking/zid-app-snippet"
import { TRACKING_SDK_JS_BY_VERSION } from "../../tracking/sdk"
import { TrackingService, toTrackingEventType } from "../../tracking/service"
import { hashCustomerEmail } from "../../tracking/customer-ref"
import { classifyReferrer } from "../../tracking/config"
import { GeoIpService } from "../../geo/service"
import { resolveGeoIpDbPath } from "../../geo/resolve-db-path"
import { AttributionRepository } from "../../attribution/repository"
import { OrderAttributionService } from "../../attribution/service"
import { ORDER_PROVIDERS, type OrderProvider } from "../../attribution/types"
import { AggregationRepository } from "../../aggregation/repository"
import { AggregationService } from "../../aggregation/service"
import { GoogleAnalyticsIntegrationProvider } from "../../integrations/google-analytics/provider"
import type { IntegrationProvider } from "../../integrations/provider-contracts"
import {
  beginGoogleAdsSyncRequestTrace,
  endGoogleAdsSyncRequestTrace,
} from "../../google-ads/client"
import { ERRORS, IdentityError } from "../../application/errors/IdentityError"
import { EnvironmentFirstMetaAdsCredentialsProvider } from "../../meta-ads/credentials"
import { createMetaGraphApiClient, runMetaConnectionDiagnostics } from "../../meta-ads/diagnostics"
import { createRequestContext, mapIdentityError } from "../middleware"
import {
  addTeamMemberSchema,
  assignCustomRoleSchema,
  assignRoleSchema,
  createCustomRoleSchema,
  createOrganizationSchema,
  createTeamSchema,
  createWorkspaceSchema,
  createNativeCampaignSchema,
  createCampaignLinkSchema,
  createProductSchema,
  bulkImportProductsSchema,
  bulkUpdateProductStatusSchema,
  createTaxRateSchema,
  updateTaxRateSchema,
  applyProductsTaxConventionSchema,
  customPaymentMethodSchema,
  paymentMethodUpdateSchema,
  posDeviceSchema,
  openShiftSchema,
  closeShiftSchema,
  recordCashMovementSchema,
  createInvoiceSchema,
  quoteInvoiceSchema,
  createMadarOrderSchema,
  createBalanceVoucherSchema,
  bulkImportCustomersSchema,
  createCustomerSchema,
  updateCustomerSchema,
  holdOrderSchema,
  createSavedNoteSchema,
  updateSavedNoteSchema,
  invoiceStatusSchema,
  createInvoiceExchangeSchema,
  createInvoiceReturnSchema,
  createZatcaDeviceSchema,
  submitZatcaComplianceOtpSchema,
  previewCampaignLinkSchema,
  updateCampaignLinkSchema,
  importCampaignsSchema,
  matchOrdersSchema,
  aggregateCampaignLinksSchema,
  captureTrackingEventSchema,
  assignUserWorkspacesSchema,
  createMemberDirectSchema,
  forgotPasswordSchema,
  integrationAccountSelectionSchema,
  integrationAccountsQuerySchema,
  integrationDirectConnectSchema,
  chatGptAdsDirectConnectSchema,
  integrationDisconnectSchema,
  integrationEventsQuerySchema,
  integrationOAuthStartSchema,
  integrationRecordsQuerySchema,
  integrationSyncSchema,
  inviteOrganizationMemberSchema,
  posSettingsUpdateSchema,
  promotionSchema,
  adsReportSettingsSchema,
  publicationStatusSchema,
  publishCampaignSchema,
  renameCreativeSchema,
  campaignControlAddAdSchema,
  campaignControlBudgetSchema,
  campaignControlCloneSchema,
  campaignControlDeleteSchema,
  campaignControlEditSchema,
  campaignControlSettingsSchema,
  campaignControlStatusSchema,
  uploadCreativeSchema,
  dailyReportSettingsSchema,
  whatsAppEmbeddedSignupSchema,
  whatsAppSendModeSchema,
  saveConnectionSyncScheduleSchema,
  loginSchema,
  removeMemberSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
  revokeSessionSchema,
  setMemberModuleAccessSchema,
  suspendMemberSchema,
  switchWorkspaceSchema,
  updateCustomRoleSchema,
  updateMemberIdentitySchema,
  updateMemberProfileSchema,
  updateOrganizationSchema,
  updateProfileSchema,
  updateTeamSchema,
  updateWorkspaceSchema,
  uploadAvatarSchema,
  uploadMemberAvatarSchema,
  uploadOrganizationLogoSchema,
  uploadProductImageSchema,
  upsertSallaProductLinkSchema,
  upsertZidProductLinkSchema,
  changePasswordSchema,
  verifyEmailSchema,
  requestApplicationActivationSchema,
  rejectSubscriptionActivationRequestSchema,
  createChatSessionSchema,
  sendChatMessageSchema,
  startApplicationTrialSchema,
  syncComponentsSchema,
  createProductCategorySchema,
  createStockCountSchema,
  createStockTransferSchema,
  markNotificationsReadSchema,
  salesLeadCallSchema,
  salesLeadInterestsSchema,
  salesLeadMeetingSchema,
  salesLeadSchema,
  updateStockCountSchema,
  productCategoryStatusSchema,
  renameProductCategorySchema,
  bulkProductCategoryStatusSchema,
  bulkDeleteProductCategoriesSchema,
  deleteProductCategorySchema,
  activateFreeApplicationSchema,
  createSupplierSchema,
  bulkUpdateSupplierStatusSchema,
  uploadSupplierImageSchema,
  createPurchaseSchema,
  rememberSupplierCodesSchema,
  scanSupplierInvoiceSchema,
  createPurchaseReturnSchema,
  createSupplierVoucherSchema,
  createExpenseCategorySchema,
  addExpenseAttachmentsSchema,
  createExpenseRecurrenceSchema,
  createExpenseSchema,
  patchExpenseRecurrenceSchema,
  removeExpenseAttachmentSchema,
  sendInvoiceWhatsAppSchema,
} from "../../schemas"
import type { LeadAttribution } from "../../schemas"

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {}
) {
  response.writeHead(status, {
    "content-type": "application/json",
    ...headers,
  })
  response.end(JSON.stringify(body))
}

function getLogoutCookieHeaders(): Record<string, string[]> {
  const expiredAttributes =
    "Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax"
  const names = [
    "madar_access_token",
    "madar_refresh_token",
    "madar_session",
    "accessToken",
    "refreshToken",
    "session",
  ]
  return {
    "set-cookie": names.map((name) => `${name}=; ${expiredAttributes}`),
  }
}

// Cost-control limits for /v1/ai/sessions/:id/messages (see that route) -- generous defaults so
// normal use is never blocked, overridable per-environment without a code change.
const AI_CHAT_USER_MESSAGES_PER_MINUTE = Number(
  process.env.IDENTITY_PLATFORM_AI_CHAT_USER_MESSAGES_PER_MINUTE ?? 20
)
const AI_CHAT_ORG_MESSAGES_PER_DAY = Number(
  process.env.IDENTITY_PLATFORM_AI_CHAT_ORG_MESSAGES_PER_DAY ?? 300
)

const CAMPAIGN_PERFORMANCE_PLATFORMS = new Set<CampaignPerformancePlatform>([
  "Google Search",
  "Google Display",
  "YouTube",
  "Meta",
  "TikTok",
  "Snapchat",
  "ChatGPT",
])

function parsePerformanceQuery(url: URL): CampaignPerformanceQuery {
  const platform = url.searchParams.get("platform")
  return {
    startDate: url.searchParams.get("startDate") ?? undefined,
    endDate: url.searchParams.get("endDate") ?? undefined,
    platform:
      platform && CAMPAIGN_PERFORMANCE_PLATFORMS.has(platform as CampaignPerformancePlatform)
        ? (platform as CampaignPerformancePlatform)
        : undefined,
    status: url.searchParams.get("status") ?? undefined,
    objective: url.searchParams.get("objective") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
  }
}

function parseChannelsQuery(url: URL): { startDate?: string; endDate?: string } {
  return {
    startDate: url.searchParams.get("startDate") ?? undefined,
    endDate: url.searchParams.get("endDate") ?? undefined,
  }
}

// A ceiling on what one request may send, so a few oversized requests can't exhaust the task's
// memory. Set well above the largest legitimate body: a voucher with five 5MB attachments is about
// 34MB once base64-encoded (createBalanceVoucherSchema), a scanned supplier invoice about 11MB.
const MAX_BODY_BYTES = 64 * 1024 * 1024

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const declared = Number(request.headers["content-length"] ?? 0)
  if (declared > MAX_BODY_BYTES) throw ERRORS.payloadTooLarge()
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw ERRORS.payloadTooLarge()
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const body = await readBody(request)
  if (body.length === 0) {
    return {}
  }
  try {
    return JSON.parse(body.toString("utf8"))
  } catch {
    // The caller's mistake, not a server fault.
    throw ERRORS.invalidJson()
  }
}

// The exact raw bytes, with no JSON.parse -- an HMAC-signature-verified webhook (Salla's) needs
// what the sender signed, not a round-tripped re-serialization of the parsed object, which can
// differ in key order/whitespace and would make a correct signature fail to verify. Only used by
// the Salla webhook route; readJsonBody is used for every other caller (including Moyasar's
// webhook, whose secret is a plain field inside the JSON body, not a signature over the raw
// bytes).
function readRawBody(request: IncomingMessage): Promise<Buffer> {
  return readBody(request)
}

function mapZodError(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    code: issue.code,
    message: issue.message,
  }))
}

function isPostgresLikeError(error: unknown) {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  )
}

function classifyAuthFailure(error: unknown) {
  if (isPostgresLikeError(error)) {
    const code = (error as { code: string }).code
    if (code === "42P01")
      return { category: "database", code, exceptionType: "PostgresError", shouldLogStack: true }
    if (code === "42703")
      return { category: "database", code, exceptionType: "PostgresError", shouldLogStack: true }
    if (code === "23505")
      return { category: "database", code, exceptionType: "PostgresError", shouldLogStack: true }
    if (code === "08001" || code === "08006" || code.startsWith("08")) {
      return {
        category: "infrastructure",
        code,
        exceptionType: "PostgresError",
        shouldLogStack: true,
      }
    }
    if (code === "42501")
      return { category: "security", code, exceptionType: "PostgresError", shouldLogStack: true }
  }

  if (error instanceof z.ZodError) {
    return {
      category: "validation",
      code: "VALIDATION_ERROR",
      exceptionType: error.name,
      shouldLogStack: false,
    }
  }

  if (error instanceof Error) {
    return {
      category: "bug",
      code: "INTERNAL_ERROR",
      exceptionType: error.name,
      shouldLogStack: true,
    }
  }

  return {
    category: "bug",
    code: "INTERNAL_ERROR",
    exceptionType: typeof error,
    shouldLogStack: true,
  }
}

function logAuthFailure(input: {
  error: unknown
  requestId: string
  correlationId: string
  endpoint: string
  method: string
}) {
  const classification = classifyAuthFailure(input.error)
  const stackTrace =
    classification.shouldLogStack && input.error instanceof Error ? input.error.stack : undefined

  console.error(
    JSON.stringify({
      level: "error",
      service: "identity-platform",
      timestamp: new Date().toISOString(),
      event: "auth.error",
      requestId: input.requestId,
      correlationId: input.correlationId,
      endpoint: input.endpoint,
      method: input.method,
      category: classification.category,
      code: classification.code,
      exceptionType: classification.exceptionType,
      stackTrace,
      message: input.error instanceof Error ? input.error.message : "Unexpected error.",
    })
  )
}

function getBearerToken(request: IncomingMessage): string | null {
  const authorization = request.headers.authorization
  if (!authorization) {
    return null
  }
  const [scheme, token] = authorization.split(" ")
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    return null
  }
  return token
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {}
  const cookies: Record<string, string> = {}
  for (const part of header.split(";")) {
    const separatorIndex = part.indexOf("=")
    if (separatorIndex === -1) continue
    const name = part.slice(0, separatorIndex).trim()
    const value = part.slice(separatorIndex + 1).trim()
    if (name) cookies[name] = decodeURIComponent(value)
  }
  return cookies
}

function classifyDeviceType(userAgent: string | undefined): string | null {
  if (!userAgent) return null
  if (/mobile/i.test(userAgent)) return "mobile"
  if (/tablet|ipad/i.test(userAgent)) return "tablet"
  return "desktop"
}

function parsePage(value: string | null, fallback: number) {
  const parsed = Number(value ?? fallback)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function toOrigin(value: string) {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function getCorsOrigins() {
  const configured = [process.env.NEXT_PUBLIC_APP_URL, process.env.APP_URL]
    .filter((value): value is string => Boolean(value && value.trim().length > 0))
    .map((value) => toOrigin(value))
    .filter((value): value is string => Boolean(value))

  const allowListFromEnv = (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => toOrigin(value))
    .filter((value): value is string => Boolean(value))

  // madar.my is served by the same frontend as the app; its "talk to sales" form posts here.
  const defaults = ["http://localhost:3000", "https://madar.my", "https://www.madar.my"]
  if (process.env.NODE_ENV !== "production") {
    defaults.push("http://localhost:3001")
  }

  return new Set<string>([...defaults, ...configured, ...allowListFromEnv])
}

function getCorsHeaders(request: IncomingMessage): Record<string, string> {
  const origin = request.headers.origin
  const allowedOrigins = getCorsOrigins()

  if (origin && allowedOrigins.has(origin)) {
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-correlation-id, x-request-id, x-workspace-id, x-request-timeout-ms",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      vary: "Origin",
    }
  }

  return {}
}

// The storefront capture/resolve/config routes (tracking/snippet.ts and the Salla/Zid app
// snippets) call these from an arbitrary merchant origin, which getCorsHeaders()'s allowlist can
// never contain by design (it's scoped to MADAR's own dashboard origins). A wildcard is safe
// specifically here: every route it's applied to is either write-only or returns nothing more
// sensitive than a revocable site key (see migration 037), and never reads MADAR-domain cookies,
// so no access-control-allow-credentials is needed (which is what makes "*" unsafe elsewhere).
// The public origin this API was actually reached on, for building URLs that point back at
// endpoints this same server serves. Behind the ALB/CloudFront the connection itself is plain
// HTTP, so the scheme has to come from x-forwarded-proto rather than the socket -- a URL built
// as http:// would be blocked as mixed content on an https storefront. Falls back to https,
// since every deployed environment terminates TLS upstream; only a bare local http host, which
// never has the header, is treated as http.
function publicRequestOrigin(request: IncomingMessage): string {
  const forwardedProto = request.headers["x-forwarded-proto"]
  const proto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)
    ?.split(",")[0]
    ?.trim()
  const host = request.headers.host ?? "localhost"
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)
  return `${proto || (isLocalHost ? "http" : "https")}://${host}`
}

const PUBLIC_CAPTURE_CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
}

// Providers signal that a connectionId isn't theirs by throwing an Error whose
// message ends in "_CONNECTION_NOT_FOUND" (e.g. GOOGLE_OAUTH_CONNECTION_NOT_FOUND,
// SNAPCHAT_OAUTH_CONNECTION_NOT_FOUND) -- this lets connection-lifecycle routes try
// every registered provider in turn without bespoke per-connector wiring here, so a
// new connector gets pause/resume/disconnect/reconnect/events automatically once it
// implements the IntegrationProvider methods.
// ZATCA devices sign the cashier's invoices and the Invoicing app's alike, so whoever manages
// either may onboard one.
function canManageZatcaDevices(modulePermissions: readonly string[]): boolean {
  return modulePermissions.includes("pos:manage") || modulePermissions.includes("invoicing:manage")
}

function isConnectionNotFoundError(error: unknown) {
  return error instanceof Error && /_CONNECTION_NOT_FOUND$/.test(error.message)
}

async function dispatchToProviders<T>(
  providers: IntegrationProvider[],
  attempt: (provider: IntegrationProvider) => Promise<T> | undefined
): Promise<{ found: true; value: T } | { found: false }> {
  for (const provider of providers) {
    const call = attempt(provider)
    if (call === undefined) continue
    try {
      return { found: true, value: await call }
    } catch (error) {
      if (!isConnectionNotFoundError(error)) throw error
    }
  }
  return { found: false }
}

const whatsAppCustomTextSchema = z.object({ body: z.string().max(2000) })

export function createIdentityApiServer(
  container: IdentityPlatformContainer = createIdentityPlatform()
) {
  const googleOAuthService = container.infrastructure.database
    ? new GoogleOAuthService(
        new GoogleOAuthRepository(container.infrastructure.database),
        undefined,
        container.infrastructure.googleIdentityCredentialsProvider
      )
    : null
  const googleOAuthController = googleOAuthService
    ? new GoogleOAuthController(googleOAuthService)
    : null

  // Pausing/resuming connections on org/workspace archive is a best-effort
  // side effect -- the archive/restore itself has already succeeded by the
  // time this runs, so a failure here must never turn a successful response
  // into an error.
  async function runConnectionCascade(run: () => Promise<unknown> | undefined) {
    try {
      await run()
    } catch (error) {
      console.error("connection lifecycle cascade failed", error)
    }
  }
  const googleOAuthDeletionService = container.infrastructure.database
    ? new GoogleOAuthConnectionDeletionService(
        new GoogleOAuthRepository(container.infrastructure.database)
      )
    : null
  const snapchatOAuthDeletionService = container.infrastructure.database
    ? new SnapchatOAuthConnectionDeletionService(
        new SnapchatOAuthRepository(container.infrastructure.database)
      )
    : null
  const metaOAuthDeletionService = container.infrastructure.database
    ? new MetaOAuthConnectionDeletionService(
        new MetaOAuthRepository(container.infrastructure.database)
      )
    : null
  const sallaOAuthDeletionService = container.infrastructure.database
    ? new SallaOAuthConnectionDeletionService(
        new SallaOAuthRepository(container.infrastructure.database)
      )
    : null
  const shopifyOAuthDeletionService = container.infrastructure.database
    ? new ShopifyOAuthConnectionDeletionService(
        new ShopifyOAuthRepository(container.infrastructure.database)
      )
    : null
  const metaAdsCredentialsProvider = new EnvironmentFirstMetaAdsCredentialsProvider()
  const googleAnalyticsOAuthDeletionService = container.infrastructure.database
    ? new GoogleAnalyticsOAuthConnectionDeletionService(
        new GoogleAnalyticsOAuthRepository(container.infrastructure.database)
      )
    : null
  const zidOAuthDeletionService = container.infrastructure.database
    ? new ZidOAuthConnectionDeletionService(
        new ZidOAuthRepository(container.infrastructure.database)
      )
    : null
  // Standalone instance for the marketplace-install routes below (getPendingInstallSummary/
  // claimInstall) -- these are Zid-only, not part of the generic IntegrationProvider interface
  // every other :provider/oauth/* route dispatches through via container.infrastructure.integrations.
  const zidOAuthMarketplaceService = container.infrastructure.database
    ? new ZidOAuthService(new ZidOAuthRepository(container.infrastructure.database))
    : null
  // Standalone instance for the auto-login consume route below, mirroring
  // zidOAuthMarketplaceService's own pattern -- unavailable (and that route 503s) in memory mode,
  // same as every other database-backed Zid service here.
  const zidAutoProvisionService =
    container.infrastructure.database &&
    container.zidAutoProvisionDeps &&
    zidOAuthMarketplaceService
      ? new ZidMarketplaceAutoProvisionService(
          new ZidOAuthRepository(container.infrastructure.database),
          zidOAuthMarketplaceService,
          {
            ...container.zidAutoProvisionDeps,
            loginUrl: `${(process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/auth/basic/login`,
          }
        )
      : null
  const tiktokAdsOAuthDeletionService = container.infrastructure.database
    ? new TikTokAdsOAuthConnectionDeletionService(
        new TikTokAdsOAuthRepository(container.infrastructure.database)
      )
    : null
  // ChatGPT Ads (chatgpt-ads/): deleting a connection, and the key the campaign switches use.
  const chatGptAdsService = container.infrastructure.database
    ? new ChatGptAdsService(container.infrastructure.database)
    : null
  const productsAggregationService = container.infrastructure.database
    ? new ProductsAggregationService(container.infrastructure.database)
    : null
  const pricingService = container.infrastructure.database
    ? new PricingService(container.infrastructure.database)
    : null
  const couponService = container.infrastructure.database
    ? new CouponService(container.infrastructure.database)
    : null
  const applicationAccess = container.infrastructure.database
    ? new ApplicationAccessService(container.infrastructure.database)
    : null
  const packageEntitlements = container.infrastructure.database
    ? new PackageEntitlementsService(container.infrastructure.database)
    : null
  const branchAllowanceService =
    container.infrastructure.database && pricingService
      ? new BranchAllowanceService(container.infrastructure.database, pricingService)
      : null
  // The users a per-user package was bought for (subscriptions/seats.ts).
  const seatAllowanceService =
    container.infrastructure.database && pricingService
      ? new SeatAllowanceService(container.infrastructure.database, pricingService)
      : null
  // Offers (العروض): limited-time deals Madar Admin switches on and off (pricing/offers.ts).
  const platformOffers =
    container.infrastructure.database && pricingService
      ? new PlatformOffersService(container.infrastructure.database, pricingService)
      : null
  const moyasarBillingService =
    container.infrastructure.database && pricingService && couponService
      ? new MoyasarBillingService(
          container.infrastructure.database,
          new MoyasarBillingRepository(container.infrastructure.database),
          pricingService,
          couponService,
          platformOffers
        )
      : null
  const platformAdminService =
    container.infrastructure.database && pricingService && couponService
      ? new PlatformAdminService(
          container.infrastructure.database,
          pricingService,
          container.platformSettings,
          couponService,
          new ReceiptService(container.infrastructure.database),
          () =>
            runBillingMaintenance({
              db: container.infrastructure.database!,
              settings: container.platformSettings,
              emailGateway: container.emailGateway,
              appUrl: container.config.appUrl,
            })
        )
      : null
  const platformOperationsService = container.infrastructure.database
    ? new PlatformOperationsService(
        container.infrastructure.database,
        container.infrastructure.cache
          ? () => container.infrastructure.cache!.healthCheck().then((result) => result.ok)
          : null
      )
    : null
  const platformGovernanceService = container.infrastructure.database
    ? new PlatformGovernanceService(
        container.infrastructure.database,
        container.platformStaff,
        container.config.platformAdminEmails
      )
    : null
  // The CRM's lead owners: active Super Admins and Sales staff.
  const crmService =
    container.infrastructure.database && platformGovernanceService
      ? new CrmService(container.infrastructure.database, async () =>
          (await platformGovernanceService.listStaff())
            .filter(
              (member) =>
                member.userId &&
                member.status === "active" &&
                (member.role === "super_admin" || member.role === "sales")
            )
            .map((member) => ({
              id: member.userId as string,
              name: member.name || member.email,
              email: member.email,
            }))
        )
      : null
  const crmProspectFinder = container.infrastructure.database
    ? new CrmProspectFinder(container.infrastructure.database, container.platformSettings)
    : null
  const crmPlacesDirectory = container.infrastructure.database
    ? new CrmPlacesDirectory(container.infrastructure.database)
    : null
  // What the model reads in the leads that came through the website's form.
  const leadInsights = container.infrastructure.database
    ? new LeadInsightsService(
        container.infrastructure.database,
        container.config.anthropicApiKey
          ? new ClaudeLeadAnalyst(
              container.config.anthropicApiKey,
              process.env.CRM_ANALYST_MODEL ?? container.config.invoiceReaderModel
            )
          : null
      )
    : null
  registerLeadInsights(leadInsights)
  // WhatsApp messages the sales team sends by hand from the CRM, with a counted link in each.
  const crmOutreach = container.infrastructure.database
    ? new CrmOutreach(container.infrastructure.database)
    : null
  // "تفعيل الحساب" on a paid sales invoice: the customer's Madar account (found by email, or made
  // like a registration) and the welcome email with a set-password link that lasts 7 days.
  const provisionDeps = container.zidAutoProvisionDeps
  const customerAccountActivator: CustomerAccountActivator | null = provisionDeps
    ? {
        findOrCreate: async (input) => {
          const existing = await provisionDeps.users.findByEmail(input.email)
          if (existing) {
            if (!existing.primaryOrganizationId) {
              throw ERRORS.validation({ email: "This email's account has no organization." })
            }
            return {
              userId: existing.id,
              organizationId: existing.primaryOrganizationId,
              newAccount: false,
            }
          }
          const created = await provisionOwnerAccount(provisionDeps, {
            email: input.email,
            fullName: input.fullName,
            organizationName: input.companyName,
            emailVerified: true,
          })
          return {
            userId: created.userId,
            organizationId: created.organizationId,
            newAccount: true,
          }
        },
        welcome: async (input) => {
          const base = container.config.appUrl.replace(/\/$/, "")
          const actionUrl = input.newAccount
            ? `${base}/auth/basic/reset-password?token=${encodeURIComponent(
                await container.commands.issuePasswordSetupToken(
                  input.userId,
                  7 * 24 * 60 * 60 * 1000
                )
              )}`
            : `${base}/auth/basic/login`
          await container.emailGateway.sendAccountActivatedEmail({
            email: input.email,
            fullName: input.fullName,
            companyName: input.companyName,
            applications: input.applications,
            newAccount: input.newAccount,
            actionUrl,
          })
        },
      }
    : null
  // Quotes and invoices the CRM sends, and the customer's pay page for them.
  const salesDocumentsService =
    container.infrastructure.database && pricingService
      ? new SalesDocumentsService(
          container.infrastructure.database,
          pricingService,
          container.platformSettings,
          customerAccountActivator
        )
      : null
  const posDevicesService = container.infrastructure.database
    ? new PosDevicesService(container.infrastructure.database)
    : null
  const posPaymentMethodsService = container.infrastructure.database
    ? new PosPaymentMethodsService(container.infrastructure.database)
    : null
  const taxRatesService = container.infrastructure.database
    ? new TaxRatesService(container.infrastructure.database)
    : null
  const whatsAppPlatformService = container.infrastructure.database
    ? new WhatsAppPlatformService(
        container.infrastructure.database,
        new AwsSecretsWhatsAppCredentialsSource()
      )
    : null
  const zatcaDevicesService = container.infrastructure.database
    ? new ZatcaDevicesService(container.infrastructure.database)
    : null
  const posSettingsService = container.infrastructure.database
    ? new PosSettingsService(container.infrastructure.database)
    : null
  const accountingService = container.infrastructure.database
    ? new AccountingService(container.infrastructure.database)
    : null
  // The Loyalty app: one points programme per business, which the Booking app and the cashier
  // both earn into. Wallet cards are there only where a pass certificate is set up.
  const homeTargets = container.infrastructure.database
    ? new HomeTargets(container.infrastructure.database)
    : null
  const loyaltyService = container.infrastructure.database
    ? new LoyaltyService(container.infrastructure.database)
    : null
  const loyaltyWalletConfig = walletConfigFromEnv()
  const loyaltyWallet =
    container.infrastructure.database && loyaltyService && loyaltyWalletConfig
      ? new LoyaltyWallet(container.infrastructure.database, loyaltyService, loyaltyWalletConfig)
      : null
  if (loyaltyService && loyaltyWallet) {
    loyaltyService.onCardChanged = (memberId) => loyaltyWallet.cardChanged(memberId)
  }
  // Notifications for cards saved to a phone's home screen.
  const loyaltyPush =
    container.infrastructure.database && loyaltyService
      ? new LoyaltyPush(container.infrastructure.database, loyaltyService)
      : null
  registerLoyaltyPush(loyaltyPush)
  // Internal campaigns: messages to a chosen group of members, sent now or at a set time.
  const loyaltyCampaigns =
    container.infrastructure.database && loyaltyPush
      ? new LoyaltyCampaigns(container.infrastructure.database, loyaltyPush)
      : null
  registerLoyaltyCampaigns(loyaltyCampaigns)
  if (loyaltyService && loyaltyPush) {
    loyaltyService.onNotice = (memberId, notice) => {
      void loyaltyPush
        .notify(memberId, notice)
        .catch((error: unknown) => console.error("loyalty.push_notify_failed", { memberId, error }))
    }
  }
  const bookingService = container.infrastructure.database
    ? new BookingService(container.infrastructure.database, undefined, loyaltyService ?? undefined)
    : null
  // Online payment for bookings, through each business's own Moyasar account.
  const bookingPayments =
    container.infrastructure.database && bookingService
      ? new BookingPayments(container.infrastructure.database, bookingService)
      : null
  // Apple Pay on those payments, on each business's own address.
  const bookingApplePay = container.infrastructure.database
    ? new BookingApplePay(container.infrastructure.database, container.platformSettings)
    : null
  // «احجز مع مدار»: Madar's public directory of booking businesses.
  const bookingDirectory = container.infrastructure.database
    ? new BookingDirectory(container.infrastructure.database)
    : null
  // «مساعد مدار» in Madar Booking. Without an AI key the page says it is not available.
  const bookingAssistant =
    container.infrastructure.database && bookingService
      ? new BookingAssistant(
          container.infrastructure.database,
          bookingService,
          container.config.anthropicApiKey
            ? new AiChatLlmClient(container.config.anthropicApiKey, container.config.aiChatModel)
            : null,
          container.config.aiChatModel
        )
      : null
  // What the business's booking package covers: working service providers, and the assistant's
  // messages a month.
  if (container.infrastructure.database && bookingService) {
    const limitsDatabase = container.infrastructure.database
    bookingService.providerLimit = async (organizationId) =>
      (await loadOrganizationEntitlements(limitsDatabase, organizationId)).bookingProviders
    if (bookingAssistant) {
      bookingAssistant.messageLimit = async (organizationId) =>
        (await loadOrganizationEntitlements(limitsDatabase, organizationId)).assistantMessages
    }
  }
  const invoicingServices = {
    database: container.infrastructure.database ?? null,
    devices: zatcaDevicesService,
    quotations: container.infrastructure.database
      ? new QuotationsService(container.infrastructure.database)
      : null,
    invoices: container.infrastructure.database
      ? new SalesInvoicesService(container.infrastructure.database, zatcaDevicesService)
      : null,
  }
  const connectionSyncScheduleService =
    container.infrastructure.database && container.infrastructure.integrations
      ? new ConnectionSyncScheduleService(
          new ConnectionSyncScheduleRepository(container.infrastructure.database),
          container.infrastructure.integrations
        )
      : null
  const reportsService = container.infrastructure.database
    ? new ReportsService(container.infrastructure.database)
    : null
  const readyReportsService = container.infrastructure.database
    ? new ReadyReportsService(container.infrastructure.database)
    : null
  const suppliersService = container.infrastructure.database
    ? new SuppliersService(container.infrastructure.database)
    : null
  const purchasesService = container.infrastructure.database
    ? new PurchasesService(container.infrastructure.database)
    : null
  const supplierInvoicesService = container.infrastructure.database
    ? new SupplierInvoicesService(
        container.infrastructure.database,
        container.infrastructure.objectStorage ?? null,
        container.config.anthropicApiKey
          ? new ClaudeInvoiceExtractor(
              container.config.anthropicApiKey,
              container.config.invoiceReaderModel
            )
          : null
      )
    : null
  const returnsService = container.infrastructure.database
    ? new ReturnsService(container.infrastructure.database)
    : null
  const vouchersService = container.infrastructure.database
    ? new VouchersService(container.infrastructure.database)
    : null
  const expenseCategoriesService = container.infrastructure.database
    ? new ExpenseCategoriesService(container.infrastructure.database)
    : null
  const promotionsService = container.infrastructure.database
    ? new PromotionsService(container.infrastructure.database)
    : null
  const expensesService = container.infrastructure.database
    ? new ExpensesService(container.infrastructure.database)
    : null
  const sallaProductLinksService = container.infrastructure.database
    ? new SallaProductLinksService(
        container.infrastructure.database,
        new SallaOAuthRepository(container.infrastructure.database)
      )
    : null
  const zidProductLinksService = container.infrastructure.database
    ? new ZidProductLinksService(
        container.infrastructure.database,
        new ZidOAuthRepository(container.infrastructure.database)
      )
    : null
  const sallaStockPushService =
    container.infrastructure.database && sallaProductLinksService
      ? new SallaStockPushService(
          new SallaOAuthService(new SallaOAuthRepository(container.infrastructure.database)),
          new SallaOAuthRepository(container.infrastructure.database),
          sallaProductLinksService,
          container.infrastructure.database
        )
      : null
  const zidStockPushService =
    container.infrastructure.database && zidProductLinksService
      ? new ZidProductStockPushService(
          new ZidOAuthService(new ZidOAuthRepository(container.infrastructure.database)),
          new ZidOAuthRepository(container.infrastructure.database),
          zidProductLinksService,
          container.infrastructure.database
        )
      : null
  const sallaProductCreatePushService = container.infrastructure.database
    ? new SallaProductCreatePushService(
        new SallaOAuthService(new SallaOAuthRepository(container.infrastructure.database))
      )
    : null
  const zidProductCreatePushService = container.infrastructure.database
    ? new ZidProductCreatePushService(
        new ZidOAuthService(new ZidOAuthRepository(container.infrastructure.database))
      )
    : null
  const zidProductDeletePushService = container.infrastructure.database
    ? new ZidProductDeletePushService(
        container.infrastructure.database,
        new ZidOAuthRepository(container.infrastructure.database),
        new ZidOAuthService(new ZidOAuthRepository(container.infrastructure.database))
      )
    : null
  const zatcaReporting =
    container.infrastructure.database && zatcaDevicesService
      ? new PosZatcaReporting(container.infrastructure.database, zatcaDevicesService)
      : null
  const posInvoicesService =
    container.infrastructure.database && posPaymentMethodsService && taxRatesService
      ? new PosInvoicesService(
          container.infrastructure.database,
          posPaymentMethodsService,
          taxRatesService,
          zatcaDevicesService,
          posSettingsService,
          sallaStockPushService,
          zidStockPushService,
          zatcaReporting
        )
      : null
  // A cashier sale to a known customer earns them loyalty points.
  if (posInvoicesService && loyaltyService) posInvoicesService.loyalty = loyaltyService
  const whatsAppTemplatesService = whatsAppPlatformService
    ? new WhatsAppTemplatesService(whatsAppPlatformService)
    : null
  // Alerts Madar's own team on WhatsApp when a new lead arrives (sales form or a new account).
  const whatsAppLeadAlerts =
    container.infrastructure.database && whatsAppPlatformService && whatsAppTemplatesService
      ? new WhatsAppLeadAlertsService(
          container.infrastructure.database,
          whatsAppPlatformService,
          whatsAppTemplatesService
        )
      : null
  registerLeadAlertsService(whatsAppLeadAlerts)
  const whatsAppMerchantConnections =
    container.infrastructure.database && whatsAppPlatformService
      ? new WhatsAppMerchantConnectionService(
          container.infrastructure.database,
          whatsAppPlatformService
        )
      : null
  // The WhatsApp messaging app: what automatic sending, the custom reports and campaigns need.
  const whatsAppMessagingAccess = container.infrastructure.database
    ? new WhatsAppMessagingAccess(
        container.infrastructure.database,
        new AddonsService(container.infrastructure.database)
      )
    : null
  // A business's own wording for Madar's customer messages, on its own number.
  const whatsAppCustomTexts =
    container.infrastructure.database && whatsAppMerchantConnections
      ? new WhatsAppCustomTextsService(
          container.infrastructure.database,
          whatsAppMerchantConnections,
          whatsAppMessagingAccess
        )
      : null
  // Marketing campaigns to a business's own customers, from its own connected number.
  const whatsAppCampaigns =
    container.infrastructure.database && whatsAppMerchantConnections
      ? new WhatsAppCampaignsService(container.infrastructure.database, whatsAppMerchantConnections)
      : null
  registerWhatsAppCampaigns(whatsAppCampaigns)
  const whatsAppInvoiceSender =
    container.infrastructure.database &&
    whatsAppPlatformService &&
    whatsAppTemplatesService &&
    posInvoicesService &&
    posPaymentMethodsService
      ? new WhatsAppInvoiceSender(
          container.infrastructure.database,
          whatsAppPlatformService,
          whatsAppTemplatesService,
          posInvoicesService,
          posPaymentMethodsService,
          posSettingsService,
          whatsAppMerchantConnections,
          whatsAppMessagingAccess,
          whatsAppCustomTexts
        )
      : null
  // What the Booking app does on its own: WhatsApp confirmations and reminders, and an invoice
  // for a finished visit (booking/automation.ts). Each is there only where its parts are.
  const bookingMessenger =
    container.infrastructure.database &&
    bookingService &&
    whatsAppPlatformService &&
    whatsAppTemplatesService
      ? new BookingMessenger(
          container.infrastructure.database,
          bookingService,
          whatsAppPlatformService,
          whatsAppTemplatesService,
          whatsAppMerchantConnections,
          whatsAppCustomTexts
        )
      : null
  registerBookingMessenger(bookingMessenger)
  const bookingInvoicer =
    container.infrastructure.database &&
    bookingService &&
    posInvoicesService &&
    posPaymentMethodsService &&
    taxRatesService
      ? new BookingInvoicer(
          container.infrastructure.database,
          bookingService,
          posInvoicesService,
          posPaymentMethodsService,
          taxRatesService
        )
      : null
  // The customer's own account on a booking page, and who is told about what happens to a
  // booking: the staff's bell and that account (booking/accounts.ts).
  const bookingAccounts =
    container.infrastructure.database && bookingService
      ? new BookingAccounts(container.infrastructure.database, bookingService)
      : null
  registerBookingAccounts(bookingAccounts)
  // Signing in to that account by phone needs WhatsApp to send the code.
  if (
    bookingAccounts &&
    container.infrastructure.database &&
    whatsAppPlatformService &&
    whatsAppTemplatesService
  ) {
    bookingAccounts.codeSender = new BookingCodeSender(
      container.infrastructure.database,
      whatsAppPlatformService,
      whatsAppTemplatesService,
      whatsAppMerchantConnections
    )
  }
  // «مساعد مدار» by voice and on WhatsApp. On WhatsApp the person writes to Madar's own number;
  // what they may do is looked up again at every message, and only while Booking is switched on.
  const bookingAssistantSpeech = new AssistantSpeech(container.platformSettings)
  const madarWhatsAppNumber = { value: null as string | null, at: 0 }
  const bookingAssistantCodes =
    container.infrastructure.database && whatsAppPlatformService && whatsAppTemplatesService
      ? new BookingCodeSender(
          container.infrastructure.database,
          whatsAppPlatformService,
          whatsAppTemplatesService,
          whatsAppMerchantConnections
        )
      : null
  const bookingAssistantWhatsApp =
    container.infrastructure.database &&
    bookingAssistant &&
    whatsAppPlatformService &&
    bookingAssistantCodes
      ? new AssistantWhatsApp(container.infrastructure.database, bookingAssistant, {
          phoneNumberId: async () => (await whatsAppPlatformService.sendingContext()).phoneNumberId,
          displayNumber: async () => {
            if (Date.now() - madarWhatsAppNumber.at < 60 * 60_000) return madarWhatsAppNumber.value
            const context = await whatsAppPlatformService.sendingContext()
            const number = await getPhoneNumber(context.phoneNumberId, context.auth)
            madarWhatsAppNumber.value = number.display_phone_number ?? null
            madarWhatsAppNumber.at = Date.now()
            return madarWhatsAppNumber.value
          },
          sendCode: (organizationId, to, code) =>
            bookingAssistantCodes.send(organizationId, to, code),
          sendText: async (to, body, choices) => {
            const context = await whatsAppPlatformService.sendingContext()
            await sendDirectMessage(context.auth, context.phoneNumberId, { to, body, choices })
          },
          permissionsOf: async (userId, organizationId) => {
            const organization = await container.infrastructure.database!.query<{
              settings: Record<string, unknown> | null
            }>("SELECT settings FROM organizations WHERE id = $1", [organizationId])
            if (organization.rows[0]?.settings?.bookingEnabled !== true) return null
            return container.queries.memberModulePermissions(userId, organizationId)
          },
        })
      : null
  if (bookingService) {
    bookingService.hooks = {
      event: async (event) => {
        await bookingAccounts?.handle(event)
      },
      confirmed: async (organizationId, bookingId) => {
        await bookingMessenger?.confirm(organizationId, bookingId)
      },
      // Only where the business asked for an invoice with every finished visit. A visit with
      // nothing to invoice (a package visit, a free one) is simply left.
      completed: async (organizationId, bookingId, userId) => {
        // The customer is asked how the visit went at once (where the business switched it on);
        // a message that cannot go never stops the visit from being finished.
        await bookingMessenger
          ?.reviewAfterCompletion(organizationId)
          .catch((error: unknown) => console.error("booking.review_after_completion_failed", error))
        if (!bookingInvoicer) return
        const settings = await bookingService.getSettings(organizationId)
        if (!settings.invoiceOnCompletion) return
        await bookingInvoicer.issue(organizationId, bookingId, userId).catch((error: unknown) => {
          const code = (error as { code?: string }).code
          if (code !== "BOOKING_INVOICE_NOTHING") throw error
        })
      },
    }
  }
  const posShiftsService =
    container.infrastructure.database && posInvoicesService && posPaymentMethodsService
      ? new PosShiftsService(
          container.infrastructure.database,
          posInvoicesService,
          posPaymentMethodsService
        )
      : null
  const posHeldOrdersService = container.infrastructure.database
    ? new PosHeldOrdersService(container.infrastructure.database)
    : null
  const posSavedNotesService = container.infrastructure.database
    ? new PosSavedNotesService(container.infrastructure.database)
    : null
  const productCatalogService =
    container.infrastructure.database && taxRatesService
      ? new ProductCatalogService(
          new ProductCatalogRepository(container.infrastructure.database),
          taxRatesService
        )
      : null
  // The Electronic Menu: a served order becomes a tax invoice where the cashier is there.
  const menuService = container.infrastructure.database
    ? new MenuService(
        container.infrastructure.database,
        posInvoicesService && taxRatesService
          ? { invoices: posInvoicesService, taxRates: taxRatesService }
          : null
      )
    : null
  if (menuService && container.infrastructure.database) {
    menuService.push = new MenuPush(container.infrastructure.database)
  }
  registerMenuPush(menuService?.push ?? null)
  // A booking service made from a "service" product follows that product's name and price, and
  // a menu item made from a product follows its price.
  if (productCatalogService) {
    productCatalogService.onChanged = (organizationId, productId) => {
      if (bookingService) {
        void bookingService
          .productChanged(organizationId, productId)
          .catch((error: unknown) =>
            console.error("booking.product_changed_failed", { productId, error })
          )
      }
      if (menuService) {
        void menuService
          .productChanged(organizationId, productId)
          .catch((error: unknown) =>
            console.error("menu.product_changed_failed", { productId, error })
          )
      }
    }
  }
  const salesLeadService = container.infrastructure.database
    ? new SalesLeadService(
        container.infrastructure.database,
        container.emailGateway,
        container.config.salesLeadsEmail,
        whatsAppLeadAlerts
      )
    : null
  // Madar's own Madar Business leads, handed to the Madar Business account named in Madar Admin
  // (see BusinessService.receiveOwnLead). Never throws, and nothing waits for it.
  let ownLeadsTarget: BusinessService | null = null
  const sendOwnLead = async (lead: {
    fullName: string | null
    company: string | null
    email: string | null
    phone: string | null
    notes: string | null
    attribution: LeadAttribution | null
    // When the lead really came (an older one being brought over); now when not said.
    leadAt?: Date | null
    // Which of Madar's two products it came for.
    product: "one" | "business"
  }) => {
    try {
      const account = (await container.platformSettings.get()).ownLeadsAccountEmail
      if (!account || !ownLeadsTarget) return null
      // The ad that first brought them, when the site knew one.
      const first = lead.attribution?.first ?? null
      const last = lead.attribution?.last ?? null
      const touch = first?.source || first?.clickId ? first : (last ?? first)
      return await ownLeadsTarget.receiveOwnLead(account, { ...lead, attribution: touch })
    } catch (error) {
      console.error("business.own_lead_failed", {
        message: error instanceof Error ? error.message : String(error),
      })
      return null
    }
  }
  // The leads Madar Admin's CRM already holds from the site's forms and sign-ups, brought into
  // the account Madar sells from (asked for from Madar Admin). A lead already there by its
  // mobile or email is not added twice.
  const importOwnLeads = async () => {
    const database = container.infrastructure.database
    const account = (await container.platformSettings.get()).ownLeadsAccountEmail
    if (!database || !account || !ownLeadsTarget) {
      return { found: 0, added: 0, comments: 0, ready: false }
    }
    const rows = await database.query<{
      id: string
      company_name: string | null
      contact_name: string | null
      phone: string | null
      email: string | null
      source: string
      tags: unknown
      attribution: unknown
      created_at: string | Date
    }>(
      `SELECT id, company_name, contact_name, phone, email, source, tags, attribution, created_at
       FROM crm_leads WHERE source IN ('website', 'signup')
       ORDER BY created_at LIMIT 5000`
    )
    // What the team wrote about each of them there: comments, calls, messages and meetings,
    // and the follow-up tasks (done or still waiting), each with who wrote it.
    type Brought = Parameters<NonNullable<typeof ownLeadsTarget>["addBroughtHistory"]>[2][number]
    const history = new Map<string, Brought[]>()
    const keep = (leadId: string, entry: Brought) =>
      history.set(leadId, [...(history.get(leadId) ?? []), entry])
    // One line of text as a title, and the whole of it under the title when it is longer.
    const titled = (text: string, prefix = "") => {
      const whole = text.trim()
      const first = whole.split("\n")[0].trim()
      const short = first.length <= 200 && first === whole
      return {
        subject: `${prefix}${short ? whole : `${first.slice(0, 120)}${first.length > 120 ? "…" : ""}`}`,
        body: short ? null : whole,
      }
    }
    const written = await database.query<{
      id: string
      lead_id: string
      kind: string
      body: string | null
      created_at: string | Date
      by: string | null
    }>(
      `SELECT a.id, a.lead_id, a.kind, a.body, a.created_at, u.full_name AS by
       FROM crm_activities a
       JOIN crm_leads l ON l.id = a.lead_id
       LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE l.source IN ('website', 'signup')
         AND a.kind IN ('note', 'call', 'whatsapp', 'email', 'meeting')
       ORDER BY a.created_at LIMIT 50000`
    )
    const WORD: Record<string, string> = {
      call: "مكالمة",
      whatsapp: "رسالة واتساب",
      email: "بريد إلكتروني",
      meeting: "اجتماع",
    }
    for (const row of written.rows) {
      const text = row.body?.trim() ?? ""
      const kind =
        row.kind === "call" ? "call" : row.kind === "meeting" ? "meeting" : ("note" as const)
      // A message sent is kept as a comment that says how it was sent.
      const prefix = row.kind === "whatsapp" || row.kind === "email" ? `${WORD[row.kind]}: ` : ""
      keep(row.lead_id, {
        key: `madar-admin:${row.id}`,
        kind,
        ...(text ? titled(text, prefix) : { subject: WORD[row.kind] ?? "تعليق", body: null }),
        by: row.by,
        at: new Date(row.created_at),
      })
    }
    const tasks = await database.query<{
      id: string
      lead_id: string
      title: string
      due_at: string | Date
      done_at: string | Date | null
      by: string | null
    }>(
      `SELECT t.id, t.lead_id, t.title, t.due_at, t.done_at,
              coalesce(a.full_name, c.full_name) AS by
       FROM crm_tasks t
       JOIN crm_leads l ON l.id = t.lead_id
       LEFT JOIN users a ON a.id = t.assignee_user_id
       LEFT JOIN users c ON c.id = t.created_by_user_id
       WHERE l.source IN ('website', 'signup')
       ORDER BY t.created_at LIMIT 50000`
    )
    for (const row of tasks.rows) {
      keep(row.lead_id, {
        key: `madar-admin-task:${row.id}`,
        kind: "task",
        ...titled(row.title),
        by: row.by,
        at: new Date(row.due_at),
        doneAt: row.done_at ? new Date(row.done_at) : null,
      })
    }
    const parsed = <T>(value: unknown, fallback: T): T => {
      if (value === null || value === undefined) return fallback
      if (typeof value !== "string") return value as T
      try {
        return JSON.parse(value) as T
      } catch {
        return fallback
      }
    }
    let added = 0
    let comments = 0
    for (const row of rows.rows) {
      const tags = parsed<string[]>(row.tags, [])
      const business = tags.includes(BUSINESS_TYPE_LABEL.b2b)
      const saved = await sendOwnLead({
        fullName: row.contact_name,
        company: row.company_name,
        email: row.email,
        phone: row.phone,
        notes: `${business ? "مدار للأعمال" : "مدار ون"}: ${
          row.source === "signup" ? "سجّل حسابًا جديدًا" : "طلب تواصل من الموقع"
        }${tags.length > 0 ? ` (${tags.join(" · ").slice(0, 300)})` : ""}`,
        attribution: parsed<LeadAttribution | null>(row.attribution, null),
        leadAt: new Date(row.created_at),
        product: business ? "business" : "one",
      })
      if (saved?.created) added += 1
      const lines = history.get(row.id)
      if (saved && lines) {
        comments += await ownLeadsTarget.addBroughtHistory(saved.organizationId, saved.id, lines)
      }
    }
    return { found: rows.rows.length, added, comments, ready: true }
  }
  const billingOverviewService = container.infrastructure.database
    ? new BillingOverviewService(container.infrastructure.database)
    : null
  const notificationsService = container.infrastructure.database
    ? new NotificationsService(container.infrastructure.database)
    : null
  const stockTransfersService = container.infrastructure.database
    ? new StockTransfersService(container.infrastructure.database)
    : null
  const stockCountsService = container.infrastructure.database
    ? new StockCountsService(container.infrastructure.database)
    : null
  const productCategoriesService = container.infrastructure.database
    ? new ProductCategoriesService(container.infrastructure.database)
    : null
  // The daily store report on WhatsApp -- built here (it needs the shifts service), and handed to
  // the backend's scheduled pass (server.ts).
  const whatsAppDailyReportService =
    container.infrastructure.database && whatsAppPlatformService && whatsAppTemplatesService
      ? new WhatsAppDailyReportService(
          container.infrastructure.database,
          whatsAppPlatformService,
          whatsAppTemplatesService,
          posShiftsService ?? null,
          new AddonsService(container.infrastructure.database),
          whatsAppMessagingAccess
        )
      : null
  registerDailyReportService(whatsAppDailyReportService)

  // The one product list every surface shows: products authored here plus each connected store's
  // synced products. A promoted/linked native row stays a real, editable, stock-tracked product
  // (isNative: true, untouched) -- only its displayed `platform` changes, from "Madar" to wherever
  // it actually came from, so it reads as what it is instead of looking indistinguishable from a
  // product authored directly in Madar. Shared by GET /v1/products and the categories routes, so a
  // category's product count and source always match the products list.
  // allBranches: the Products page lists every branch's products (with each one's branch); the
  // cashier and everything else keep only the current branch's.
  async function listMergedProducts(
    actor: Parameters<ProductsAggregationService["listProducts"]>[0],
    options: { allBranches?: boolean } = {}
  ) {
    if (!productsAggregationService || !productCatalogService) return []
    const [synced, native, sallaLinkedProductIds, zidLinkedProductIds] = await Promise.all([
      productsAggregationService.listProducts(actor),
      productCatalogService.list(
        actor.organizationId,
        options.allBranches ? null : actor.workspaceId
      ),
      productsAggregationService.fetchLinkedNativeProductIds(
        "salla_product_links",
        actor.organizationId
      ),
      productsAggregationService.fetchLinkedNativeProductIds(
        "zid_product_links",
        actor.organizationId
      ),
    ])
    const nativeItems = native.map(toNormalizedProduct).map((item) => {
      if (sallaLinkedProductIds.has(item.id)) return { ...item, platform: "Salla" as const }
      if (zidLinkedProductIds.has(item.id)) return { ...item, platform: "Zid" as const }
      return item
    })
    return [...nativeItems, ...synced].sort((left, right) =>
      right.activityDate.localeCompare(left.activityDate)
    )
  }
  const customersAggregationService = container.infrastructure.database
    ? new CustomersAggregationService(container.infrastructure.database)
    : null
  const nativeCustomersService =
    container.infrastructure.database && posPaymentMethodsService
      ? new NativeCustomersService(container.infrastructure.database, posPaymentMethodsService)
      : null
  const ordersAggregationService = container.infrastructure.database
    ? new OrdersAggregationService(container.infrastructure.database)
    : null
  const madarOrdersService =
    container.infrastructure.database && taxRatesService
      ? new MadarOrdersService(
          container.infrastructure.database,
          taxRatesService,
          new SallaOAuthRepository(container.infrastructure.database),
          new SallaOrderPushService(
            new SallaOAuthService(new SallaOAuthRepository(container.infrastructure.database))
          ),
          sallaStockPushService,
          zidStockPushService,
          container.infrastructure.database
            ? new ZidOAuthRepository(container.infrastructure.database)
            : null,
          new ZidOrderPushService(
            new ZidOAuthService(new ZidOAuthRepository(container.infrastructure.database))
          ),
          zidProductLinksService,
          posSettingsService
        )
      : null
  const campaignsPerformanceAggregationService = container.infrastructure.database
    ? new CampaignsPerformanceAggregationService(container.infrastructure.database)
    : null
  // Madar's own log of what was changed in campaigns and ad sets, and the day-by-day numbers:
  // the check-up reads both (ad stages, change notes), the backend's timer fills the log.
  const checkupSources = container.infrastructure.database
    ? {
        tracker: new AdChangeTracker(container.infrastructure.database),
        history: new AdHistory(container.infrastructure.database),
      }
    : null
  registerCheckupSources(checkupSources)
  registerAdChangeTracker(checkupSources?.tracker ?? null)
  // Madar's blog, and the agent that writes its weekly drafts (needs the AI key).
  // Saudi occasions for the blog and Instagram agents (calendar + one web search a day).
  const saudiOccasions = saudiOccasionsSource(
    container.config.anthropicApiKey
      ? new ClaudeOccasionResearcher(
          container.config.anthropicApiKey,
          process.env.INSTAGRAM_AGENT_MODEL ?? container.config.invoiceReaderModel
        )
      : null
  )
  // Madar's own Google search numbers (Search Console, read with a service account).
  const seoService = container.infrastructure.database
    ? new SeoService(
        container.infrastructure.database,
        (key) => new SearchConsoleClient(key),
        encryptSecret,
        decryptSecret
      )
    : null
  // Madar Business: the subscriptions a company sells to its own customers.
  const businessSubscriptionsService = container.infrastructure.database
    ? new BusinessSubscriptionsService(container.infrastructure.database)
    : null
  // Madar Business: a company's own Search Console, read with its Google sign-in.
  const businessSearchService =
    container.infrastructure.database && seoService
      ? new BusinessSearchService(
          container.infrastructure.database,
          seoService,
          encryptSecret,
          decryptSecret
        )
      : null
  const blogService = container.infrastructure.database
    ? new BlogService(container.infrastructure.database)
    : null
  const blogAgent =
    blogService && container.config.anthropicApiKey && container.infrastructure.database
      ? new BlogAgent(
          container.infrastructure.database,
          blogService,
          new ClaudeBlogWriter(
            container.config.anthropicApiKey,
            process.env.BLOG_AGENT_MODEL ?? container.config.invoiceReaderModel
          ),
          async () =>
            pricingService
              ? formatPrices(await pricingService.getCatalog({ includeInactive: false }))
              : formatPrices([]),
          async (text) => {
            await whatsAppLeadAlerts?.notifyTeamText(text)
          },
          undefined,
          undefined,
          async () => (seoService ? seoService.searchSignals() : null),
          saudiOccasions
        )
      : null
  registerBlogAgent(blogAgent)
  // Madar's own Instagram: the connected account, publishing and the weekly agent.
  const instagramService = container.infrastructure.database
    ? new InstagramService(container.infrastructure.database)
    : null
  const instagramGraph = new InstagramGraph()
  // Connected with Madar's own Meta app (the WhatsApp one); see instagram/meta-app.ts.
  const instagramMetaApp = whatsAppPlatformService
    ? () => whatsAppMetaApp(whatsAppPlatformService)
    : null
  const instagramConnector =
    instagramService && instagramMetaApp
      ? new InstagramConnector(instagramService, instagramGraph, instagramMetaApp)
      : null
  const instagramPublisher =
    instagramService && instagramMetaApp
      ? new InstagramPublisher(
          instagramService,
          instagramGraph,
          async () => (await instagramMetaApp()).open,
          async (text) => {
            await whatsAppLeadAlerts?.notifyTeamText(text)
          }
        )
      : null
  registerInstagramPublisher(instagramPublisher)
  const instagramAgent =
    instagramService && container.config.anthropicApiKey && container.infrastructure.database
      ? new InstagramAgent(
          container.infrastructure.database,
          instagramService,
          blogService,
          new ClaudeInstagramWriter(
            container.config.anthropicApiKey,
            process.env.INSTAGRAM_AGENT_MODEL ?? container.config.invoiceReaderModel
          ),
          async () =>
            pricingService
              ? formatPrices(await pricingService.getCatalog({ includeInactive: false }))
              : formatPrices([]),
          async (text) => {
            await whatsAppLeadAlerts?.notifyTeamText(text)
          },
          undefined,
          undefined,
          saudiOccasions
        )
      : null
  registerInstagramAgent(instagramAgent)
  const campaignCheckupService = campaignsPerformanceAggregationService
    ? new CampaignCheckupService(campaignsPerformanceAggregationService, undefined, checkupSources)
    : null
  // The daily ads report on WhatsApp -- built here (it needs the check-up), and handed to the
  // backend's scheduled pass (server.ts).
  const whatsAppAdsReportService =
    container.infrastructure.database &&
    whatsAppPlatformService &&
    whatsAppTemplatesService &&
    campaignCheckupService
      ? new WhatsAppAdsReportService(
          container.infrastructure.database,
          whatsAppPlatformService,
          whatsAppTemplatesService,
          campaignCheckupService,
          // The same plan as the cashier's daily report.
          new AddonsService(container.infrastructure.database),
          whatsAppMessagingAccess
        )
      : null
  registerAdsReportService(whatsAppAdsReportService)
  const channelsAggregationService = container.infrastructure.database
    ? new ChannelsAggregationService(container.infrastructure.database)
    : null
  // Madar Business: a company's leads, deals and invoices against its ad spend.
  const businessService = container.infrastructure.database
    ? new BusinessService(
        container.infrastructure.database,
        campaignsPerformanceAggregationService,
        channelsAggregationService
      )
    : null
  if (businessService) businessService.subscriptions = businessSubscriptionsService
  ownLeadsTarget = businessService
  // تحليل العملاء المحتملين: the company's leads by priority, read by the model where the server
  // has its key.
  if (businessService && container.infrastructure.database) {
    businessService.insights = new BusinessLeadInsightsService(
      container.infrastructure.database,
      container.config.anthropicApiKey
        ? new ClaudeBizLeadAnalyst(
            container.config.anthropicApiKey,
            process.env.BUSINESS_ANALYST_MODEL ?? container.config.invoiceReaderModel
          )
        : null
    )
    registerBusinessLeadInsights(businessService.insights)
  }
  // The support tickets: from the website and the platform always, and from the chats once the
  // inbox below is there (every customer message is then read as sales or support first).
  if (businessService && container.infrastructure.database) {
    const ticketMail = container.emailGateway
    businessService.tickets = new BusinessTicketsService(container.infrastructure.database, {
      reader: container.config.anthropicApiKey
        ? new ClaudeTicketReader(
            container.config.anthropicApiKey,
            process.env.BUSINESS_TICKETS_MODEL ?? container.config.invoiceReaderModel
          )
        : null,
      chat: null,
      sendEmail: ticketMail.sendBusinessMessageEmail
        ? (input) => ticketMail.sendBusinessMessageEmail!(input)
        : null,
      appUrl: container.config.appUrl,
    })
  }
  // What the company knows of one customer, and what its platform tells Madar about who is
  // signed in: read by the chat's AI when the company allows it.
  if (businessService && container.infrastructure.database) {
    businessService.customerData = new BusinessCustomerDataService(
      container.infrastructure.database
    )
  }
  // The payments of subscriptions: recorded by hand or sent by the company's platform, with a
  // tax invoice of their own where the company asked for one.
  if (businessService && container.infrastructure.database) {
    const database = container.infrastructure.database
    const salesInvoices = invoicingServices.invoices
    // An invoice is written in someone's name: the company's owner.
    const ownerOf = async (organizationId: string) => {
      const found = await database.query<{ owner_user_id: string }>(
        `select owner_user_id from organizations where id = $1`,
        [organizationId]
      )
      const owner = found.rows[0]?.owner_user_id
      if (!owner) throw new Error("The organization has no owner.")
      return owner
    }
    businessService.billing = new BusinessBillingService(database, {
      invoices: salesInvoices
        ? {
            issuePaid: async (organizationId, input) => {
              const userId = await ownerOf(organizationId)
              const draft = await salesInvoices.create(
                organizationId,
                null,
                userId,
                invoiceInputSchema.parse({
                  customer: { name: input.customerName, email: input.email, phone: input.phone },
                  taxType: "simplified",
                  issueDate: input.date,
                  reference: input.reference,
                  paymentMeans:
                    input.method === "cash" ? "10" : input.method === "card" ? "48" : "42",
                  lines: [
                    {
                      description: input.description,
                      quantity: 1,
                      unitPrice: input.net,
                      taxRate: input.vatRate,
                    },
                  ],
                })
              )
              try {
                const issued = await salesInvoices.issue(organizationId, draft.id)
                await salesInvoices.addPayment(organizationId, userId, draft.id, {
                  amount: issued.totalAmount,
                  paidOn: input.date,
                  method:
                    input.method === "cash"
                      ? "cash"
                      : input.method === "card"
                        ? "card"
                        : "bank_transfer",
                  reference: input.reference,
                  notes: null,
                })
              } catch (error) {
                // Not issued: no half-made invoice is left behind, and the payment is kept in
                // the books without one.
                await salesInvoices.remove(organizationId, draft.id).catch(() => undefined)
                throw error
              }
              return draft.id
            },
            credit: async (organizationId, invoiceId) => {
              const userId = await ownerOf(organizationId)
              const invoice = await salesInvoices.get(organizationId, invoiceId)
              const note = await salesInvoices.createNote(
                organizationId,
                userId,
                invoiceId,
                noteInputSchema.parse({
                  documentType: "credit_note",
                  reasonCode: "refund",
                  reason: "استرداد دفعة اشتراك",
                  lines: invoice.lines
                    .filter((line) => line.lineType === "item")
                    .map((line) => ({
                      description: line.description,
                      quantity: line.quantity,
                      unitPrice: line.unitPrice,
                      taxRate: line.taxRate,
                    })),
                })
              )
              await salesInvoices.issue(organizationId, note.id)
              return note.id
            },
          }
        : null,
    })
  }
  // The conversations inbox: the company's own WhatsApp number, answered by people or by AI.
  if (businessService && container.infrastructure.database && whatsAppMerchantConnections) {
    const business = businessService
    // Where the code's template stands on each company's account, remembered for a minute so a
    // busy conversation does not ask Meta on every message.
    const codeStatus = new Map<string, { at: number; status: string }>()
    const codeTemplateStatus = async (organizationId: string) => {
      const kept = codeStatus.get(organizationId)
      if (kept && Date.now() - kept.at < 60_000) return kept.status
      const own = await whatsAppMerchantConnections.sendingContext(organizationId)
      const status = own
        ? (
            await getTemplateStatus(
              own.auth,
              own.wabaId,
              LOGIN_CODE_TEMPLATE.name,
              LOGIN_CODE_TEMPLATE.language
            )
          ).status
        : "NO_NUMBER"
      codeStatus.set(organizationId, { at: Date.now(), status })
      return status
    }
    // The company's Facebook Page and Instagram account, signed in with Madar's own Meta app
    // (the WhatsApp one), coming back to the address that app already knows.
    const platform = whatsAppPlatformService
    business.social = platform
      ? new BusinessSocialService(
          container.infrastructure.database,
          async () => {
            const [app, { apiVersion }] = await Promise.all([
              whatsAppMetaApp(platform),
              platform.appCredentials(),
            ])
            return { ...app, graphUrl: `https://graph.facebook.com/${apiVersion}` }
          },
          {
            // Pages' and Instagram accounts' messages come to the address WhatsApp's do.
            appWebhooks: async () => {
              const [{ appId, appSecret, apiVersion }, verifyToken] = await Promise.all([
                platform.appCredentials(),
                platform.verifyToken(),
              ])
              const callbackUrl = `${new URL(INSTAGRAM_REDIRECT_URI).origin}/v1/public/webhooks/whatsapp`
              for (const object of ["page", "instagram"]) {
                await subscribeAppWebhook({
                  appId,
                  appSecret,
                  callbackUrl,
                  verifyToken,
                  version: apiVersion,
                  object,
                  fields: "messages",
                })
              }
            },
          }
        )
      : null
    const tickets = business.tickets
    // The conversation flows speak through the inbox, which is made just below.
    const flows = new BusinessChatFlowsService(container.infrastructure.database, {
      chat: null,
      openTicket: tickets
        ? (organizationId, conversationId, ticket) =>
            tickets.openFromFlow(organizationId, conversationId, ticket)
        : undefined,
    })
    business.chatFlows = flows
    // The company's own system, asked about one thing (an order, a booking...) by a flow's
    // step or by the AI.
    const sources = new BusinessDataSourcesService(container.infrastructure.database)
    business.dataSources = sources
    // One inbox for every account (one platform, 27 December 2026). What it does follows what
    // the account has: tickets with the support desk (the WhatsApp app's AI package), "add as a
    // potential customer" with the CRM app; the AI reads the store's own orders, products and
    // bookings (whatsapp/store-assistant.ts) and the company's records and data sources.
    const database = container.infrastructure.database
    const storeAssistant = new WhatsAppStoreAssistant(
      database,
      bookingService
        ? {
            availability: (organizationId, query, options) =>
              bookingService.availability(organizationId, query, options),
          }
        : null
    )
    business.storeAssistant = storeAssistant
    // What the chat assistant learns from: the company's website, files, notes and answers.
    const knowledge = new BusinessKnowledgeService(database, {
      files: container.config.anthropicApiKey
        ? new ClaudeFileReader(
            container.config.anthropicApiKey,
            process.env.BUSINESS_INBOX_MODEL ?? container.config.invoiceReaderModel
          )
        : null,
    })
    business.knowledge = knowledge
    void knowledge.closeStale().catch(() => undefined)
    const has = async (organizationId: string, part: "businessSupport" | "businessSales") =>
      (await loadOrganizationEntitlements(database, organizationId))[part]
    business.inbox = new BusinessInboxService(database, {
      tickets: tickets
        ? {
            incoming: async (organizationId, conversationId, plain) => {
              if (await has(organizationId, "businessSupport")) {
                await tickets.incoming(organizationId, conversationId, plain)
              }
            },
            answered: async (organizationId, conversationId) => {
              if (await has(organizationId, "businessSupport")) {
                await tickets.answered(organizationId, conversationId)
              }
            },
            byConversation: async (organizationId) =>
              (await has(organizationId, "businessSupport"))
                ? tickets.byConversation(organizationId)
                : new Map(),
          }
        : null,
      flows,
      knowledge,
      sources: {
        // The store's own (built in) and the company's own system, when it has the support desk.
        forAi: async (organizationId) => [
          ...(await storeAssistant.sources(organizationId)),
          ...((await has(organizationId, "businessSupport"))
            ? await sources.forAi(organizationId)
            : []),
        ],
        run: async (organizationId, id, values, context) =>
          id.startsWith("store:")
            ? storeAssistant.run(organizationId, id, values, { phone: context.phone })
            : sources.run(organizationId, id, values, context),
      },
      aiUsage: new BusinessAiUsageService(container.infrastructure.database),
      social: business.social,
      sendingContext: (organizationId) =>
        whatsAppMerchantConnections.sendingContext(organizationId),
      // The inbox is open to an account with the AI package (or that was Madar Business).
      isBusiness: async (organizationId) =>
        (await loadOrganizationEntitlements(database, organizationId)).businessAgent,
      captureLead: async (organizationId, person) =>
        (await has(organizationId, "businessSales"))
          ? business.captureChat(organizationId, person)
          : null,
      writer: container.config.anthropicApiKey
        ? new ClaudeReplyWriter(
            container.config.anthropicApiKey,
            process.env.BUSINESS_INBOX_MODEL ?? container.config.invoiceReaderModel
          )
        : null,
      customerData: {
        // The store's records always; the company's record in the kinds it chose.
        context: async (organizationId, person, kinds) => {
          const [store, company] = await Promise.all([
            storeAssistant.context(organizationId, person),
            kinds.length > 0
              ? business.customerData!.context(organizationId, person, kinds)
              : Promise.resolve({ known: false, text: "" }),
          ])
          return {
            known: store.known || company.known,
            text: [store.text, company.text].filter(Boolean).join("\n"),
          }
        },
        knows: async (organizationId, phone) =>
          (await storeAssistant.knows(organizationId, phone)) ||
          (await business.customerData!.knows(organizationId, phone)),
        always: async () => true,
      },
      // The code goes out from the company's own number only, with the template approved on
      // the company's own account: never from Madar's number.
      codes: {
        status: codeTemplateStatus,
        submit: async (organizationId) => {
          const own = await whatsAppMerchantConnections.sendingContext(organizationId)
          if (!own) return "NO_NUMBER"
          await submitTemplate(own.auth, {
            wabaId: own.wabaId,
            appId: own.appId,
            template: LOGIN_CODE_TEMPLATE,
          })
          codeStatus.delete(organizationId)
          return codeTemplateStatus(organizationId)
        },
        send: async (organizationId, to, code) => {
          const own = await whatsAppMerchantConnections.sendingContext(organizationId)
          if (!own) throw new Error("The company's WhatsApp number is not connected.")
          await sendTemplateMessage(own.auth, own.phoneNumberId, {
            to,
            templateName: LOGIN_CODE_TEMPLATE.name,
            language: LOGIN_CODE_TEMPLATE.language,
            bodyParameters: [code],
            codeButton: code,
          })
        },
      },
    })
    const inbox = business.inbox
    // A store's automatic messages (order updates, cart reminders) from its own number; they
    // come with the package whose assistant answers customers.
    const storeMessages = new StoreMessagesService(database, {
      sendingContext: (organizationId) =>
        whatsAppMerchantConnections.sendingContext(organizationId),
      allowed: async (organizationId) =>
        (await loadOrganizationEntitlements(database, organizationId)).businessAgent,
      recordSent: (organizationId, message) => inbox.recordSent(organizationId, message),
    })
    business.storeMessages = storeMessages
    registerStoreMessages(storeMessages)
    flows.setChat({
      say: (organizationId, conversationId, text) =>
        inbox.notice(organizationId, conversationId, text),
      choices: (organizationId, conversationId, text, options) =>
        inbox.choices(organizationId, conversationId, text, options),
      handOver: (organizationId, conversationId) => inbox.handOver(organizationId, conversationId),
      addLead: (organizationId, conversationId) => inbox.addLead(organizationId, conversationId),
      aiSay: (organizationId, conversationId, brief) =>
        inbox.aiSay(organizationId, conversationId, brief),
      lookup: (organizationId, conversationId, sourceId, values) =>
        inbox.lookup(organizationId, conversationId, sourceId, values, "flow"),
    })
    tickets?.setChat({
      reply: (organizationId, conversationId, text, userId) =>
        inbox.reply(organizationId, conversationId, text, userId),
      notice: (organizationId, conversationId, text) =>
        inbox.notice(organizationId, conversationId, text),
    })
  }
  // The company's automations: what they send goes out through the company's own WhatsApp
  // number (its approved offers) and Madar's mail.
  if (businessService && container.infrastructure.database) {
    const business = businessService
    const mail = container.emailGateway
    business.automations = new BusinessAutomationService(container.infrastructure.database, {
      leadStages: business.leadStages,
      pipeline: business.pipeline,
      onMadarCrm: (organizationId) => business.usesMadarCrm(organizationId),
      moveLead: (organizationId, leadId, patch) =>
        business.patchLead(organizationId, leadId, patch),
      moveDeal: (organizationId, dealId, patch) =>
        business.patchDeal(organizationId, dealId, patch),
      canSendWhatsApp: async (organizationId) =>
        whatsAppMerchantConnections
          ? (await whatsAppMerchantConnections.sendingContext(organizationId)) !== null
          : false,
      sendOffer: (organizationId, offerId, to, token) => {
        if (!whatsAppCampaigns) throw new Error("WhatsApp is not set up on this server.")
        return whatsAppCampaigns.sendOffer(organizationId, offerId, to, token)
      },
      sendEmail: mail.sendBusinessMessageEmail
        ? (input) => mail.sendBusinessMessageEmail!(input)
        : null,
      tickets: () => business.tickets,
    })
    registerBusinessAutomations(business.automations)
  }
  // The company's CRM: Madar's own by default, or Zoho read with the company's sign-in.
  let zohoAccountsUrl = "https://accounts.zoho.com"
  if (businessService && container.infrastructure.database) {
    const settings = container.platformSettings
    businessService.crm = new BusinessCrmService(
      container.infrastructure.database,
      encryptSecret,
      decryptSecret,
      async (provider) => {
        const loaded = await settings.get()
        if (provider === "zoho") {
          return loaded.zohoClientId && loaded.zohoClientSecret
            ? { clientId: loaded.zohoClientId, clientSecret: loaded.zohoClientSecret }
            : null
        }
        if (provider === "hubspot") {
          return loaded.hubspotClientId && loaded.hubspotClientSecret
            ? { clientId: loaded.hubspotClientId, clientSecret: loaded.hubspotClientSecret }
            : null
        }
        return null
      },
      { zoho: new ZohoCrmConnector(() => zohoAccountsUrl), hubspot: new HubSpotCrmConnector() },
      businessService
    )
    // The Zoho region of Madar's registration, kept fresh from the settings.
    const refreshZoho = () =>
      settings
        .get()
        .then((loaded) => {
          zohoAccountsUrl = loaded.zohoAccountsUrl || "https://accounts.zoho.com"
        })
        .catch(() => {})
    void refreshZoho()
    setInterval(refreshZoho, 60_000).unref()
  }
  // Leads from Meta's instant forms, read with the organization's own Meta connection.
  if (businessService && container.infrastructure.database) {
    businessService.metaLeads = new BusinessMetaLeadsService(
      container.infrastructure.database,
      new MetaOAuthService(new MetaOAuthRepository(container.infrastructure.database)),
      (organizationId, rows) => businessService.importMetaLeads(organizationId, rows)
    )
  }
  const storesAggregationService = container.infrastructure.database
    ? new StoresAggregationService(container.infrastructure.database)
    : null
  // null-gated on config.anthropicApiKey like every other optional external-dependency feature
  // here -- no key configured means ai-chat routes return 503, same as every other feature
  // module whose gate is missing. All 7 tool-backing services above are built from `database`
  // alone (or from other database-only services), so in practice this is true whenever
  // database + anthropicApiKey are both present.
  const aiChatService =
    container.infrastructure.database &&
    container.config.anthropicApiKey &&
    campaignsPerformanceAggregationService &&
    channelsAggregationService &&
    ordersAggregationService &&
    storesAggregationService &&
    posInvoicesService &&
    posShiftsService &&
    reportsService
      ? new AiChatService(
          container.infrastructure.database,
          {
            db: container.infrastructure.database,
            campaignPerformanceService: campaignsPerformanceAggregationService,
            channelsService: channelsAggregationService,
            campaignAnalyticsEngine: new CampaignAnalyticsEngine(
              campaignsPerformanceAggregationService,
              channelsAggregationService,
              container.infrastructure.cache
            ),
            ordersAggregationService,
            storesAggregationService,
            posInvoicesService,
            posShiftsService,
            posSalesAnalyticsEngine: new PosSalesAnalyticsEngine(posInvoicesService),
            reportsService,
          },
          new AiChatLlmClient(container.config.anthropicApiKey, container.config.aiChatModel),
          container.config.aiChatModel
        )
      : null
  // The creative library and publishing a campaign to an ad platform (campaigns/creatives.ts,
  // campaigns/publishing).
  const campaignCreativesService = container.infrastructure.database
    ? new CampaignCreativesService(
        container.infrastructure.database,
        container.infrastructure.objectStorage ?? null
      )
    : null
  // Bringing the creatives of ads that already run on Snapchat into the library.
  const creativeImportService =
    container.infrastructure.database && campaignCreativesService
      ? new CreativeImportService(container.infrastructure.database, campaignCreativesService, {
          snapchat: {
            access: new SnapchatOAuthService(
              new SnapchatOAuthRepository(container.infrastructure.database)
            ),
            api: new SnapchatCampaignPublisher(),
          },
        })
      : null
  const campaignPublishingService =
    container.infrastructure.database && campaignCreativesService
      ? new CampaignPublishingService(
          container.infrastructure.database,
          campaignCreativesService,
          new SnapchatOAuthService(new SnapchatOAuthRepository(container.infrastructure.database)),
          new SnapchatCampaignPublisher(),
          undefined,
          {
            tiktok: {
              access: new TikTokAdsOAuthService(
                new TikTokAdsOAuthRepository(container.infrastructure.database)
              ),
              api: new TikTokCampaignPublisher(),
            },
            // Answers only for a connection that was granted the permission to manage ads.
            meta: {
              access: new MetaOAuthService(
                new MetaOAuthRepository(container.infrastructure.database)
              ),
              api: new MetaCampaignPublisher(),
            },
            // The same settings the Google Ads sync is built with.
            google: {
              api: new GoogleSearchCampaignPublisher(
                new GoogleAdsClient(
                  new GoogleAdsAuthProvider(container.infrastructure.database, {
                    tokenEndpoint:
                      process.env.IDENTITY_PLATFORM_GOOGLE_ADS_TOKEN_ENDPOINT ??
                      "https://oauth2.googleapis.com/token",
                    encryptionKey:
                      process.env.IDENTITY_PLATFORM_GOOGLE_OAUTH_TOKEN_ENCRYPTION_KEY ??
                      process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
                      "",
                  }),
                  {
                    apiBaseUrl:
                      process.env.IDENTITY_PLATFORM_GOOGLE_ADS_API_BASE_URL ??
                      "https://googleads.googleapis.com/v25",
                    developerToken:
                      process.env.IDENTITY_PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN ??
                      process.env.GOOGLE_ADS_DEVELOPER_TOKEN ??
                      "",
                    loginCustomerId: process.env.IDENTITY_PLATFORM_GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                    maxRetries: 0,
                    minRequestIntervalMs: Number(
                      process.env.IDENTITY_PLATFORM_GOOGLE_ADS_RATE_LIMIT_MS ?? "75"
                    ),
                  }
                )
              ),
            },
          }
        )
      : null
  // The Google Ads client that adds an ad from the campaigns list: the same settings the
  // Google Ads sync is built with (dependency-injection/container.ts).
  const campaignControlGoogleClient = (
    database: NonNullable<typeof container.infrastructure.database>
  ) =>
    new GoogleAdsClient(
      new GoogleAdsAuthProvider(database, {
        tokenEndpoint:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_TOKEN_ENDPOINT ??
          "https://oauth2.googleapis.com/token",
        encryptionKey:
          process.env.IDENTITY_PLATFORM_GOOGLE_OAUTH_TOKEN_ENCRYPTION_KEY ??
          process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
          "",
      }),
      {
        apiBaseUrl:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_API_BASE_URL ??
          "https://googleads.googleapis.com/v25",
        developerToken:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN ??
          process.env.GOOGLE_ADS_DEVELOPER_TOKEN ??
          "",
        loginCustomerId: process.env.IDENTITY_PLATFORM_GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        maxRetries: 0,
        minRequestIntervalMs: Number(
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_RATE_LIMIT_MS ?? "75"
        ),
      }
    )
  // Switching or deleting a campaign, ad group or ad from the campaigns list.
  const campaignControlService = container.infrastructure.database
    ? new CampaignControlService(
        container.infrastructure.database,
        {
          // ChatGPT Ads: on/off with the connection's own API key.
          ...(chatGptAdsService
            ? { chatgpt: { access: chatGptAdsService, api: chatGptAdsService.api } }
            : {}),
          snapchat: {
            access: new SnapchatOAuthService(
              new SnapchatOAuthRepository(container.infrastructure.database)
            ),
            api: new SnapchatCampaignPublisher(),
          },
          tiktok: {
            access: new TikTokAdsOAuthService(
              new TikTokAdsOAuthRepository(container.infrastructure.database)
            ),
            api: new TikTokCampaignControl(),
            adder: new TikTokCampaignPublisher(),
          },
          // Ready for when Meta grants Madar the permission to manage ads: the connection asks
          // for read access only today (meta-oauth/service.ts), so Meta refuses these calls and
          // the campaigns list keeps Meta's controls hidden.
          meta: {
            access: new MetaOAuthService(
              new MetaOAuthRepository(container.infrastructure.database)
            ),
            api: new MetaCampaignControl(),
            adder: new MetaCampaignPublisher(),
          },
          // The same settings the Google Ads sync is built with (dependency-injection/container.ts).
          google: {
            api: new GoogleCampaignControl(
              new GoogleAdsClient(
                new GoogleAdsAuthProvider(container.infrastructure.database, {
                  tokenEndpoint:
                    process.env.IDENTITY_PLATFORM_GOOGLE_ADS_TOKEN_ENDPOINT ??
                    "https://oauth2.googleapis.com/token",
                  encryptionKey:
                    process.env.IDENTITY_PLATFORM_GOOGLE_OAUTH_TOKEN_ENCRYPTION_KEY ??
                    process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
                    "",
                }),
                {
                  apiBaseUrl:
                    process.env.IDENTITY_PLATFORM_GOOGLE_ADS_API_BASE_URL ??
                    "https://googleads.googleapis.com/v25",
                  developerToken:
                    process.env.IDENTITY_PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN ??
                    process.env.GOOGLE_ADS_DEVELOPER_TOKEN ??
                    "",
                  loginCustomerId: process.env.IDENTITY_PLATFORM_GOOGLE_ADS_LOGIN_CUSTOMER_ID,
                  maxRetries: 0,
                  minRequestIntervalMs: Number(
                    process.env.IDENTITY_PLATFORM_GOOGLE_ADS_RATE_LIMIT_MS ?? "75"
                  ),
                }
              )
            ),
            adder: new GoogleSearchCampaignPublisher(
              campaignControlGoogleClient(container.infrastructure.database)
            ),
          },
        },
        campaignCreativesService
      )
    : null
  const campaignRepositoryForLinks = container.infrastructure.database
    ? new CampaignRepository(container.infrastructure.database)
    : null
  const campaignService = campaignRepositoryForLinks
    ? new CampaignService(campaignRepositoryForLinks)
    : null
  const campaignLinkService =
    container.infrastructure.database && campaignRepositoryForLinks
      ? new CampaignLinkService(
          new CampaignLinkRepository(container.infrastructure.database),
          campaignRepositoryForLinks,
          container.infrastructure.database,
          container.config.shortLinkBaseUrl,
          async (displayId: string) => {
            await container.infrastructure.cache?.delete(`campaign-link:redirect:${displayId}`)
          }
        )
      : null
  // GEOIP_DB_PATH (local dev override) or a MaxMind license key (env var / Secrets Manager,
  // see geo/maxmind-credentials.ts) must resolve before geo lookups mean anything; both fail
  // open to null geo. warmUp() starts that resolution now rather than on the first real
  // tracking request -- see src/identity-platform/geo/service.ts.
  const geoIpService = new GeoIpService(resolveGeoIpDbPath)
  geoIpService.warmUp()
  const trackingService =
    container.infrastructure.database && campaignLinkService
      ? new TrackingService(
          new CampaignLinkRepository(container.infrastructure.database),
          new TrackingRepository(container.infrastructure.database),
          container.infrastructure.cache
        )
      : null
  // Standalone instances for the Salla/Zid App Snippets' resolution routes below -- every other
  // SallaOAuthRepository/ZidOAuthRepository use in this file is scoped inline to a single service.
  const sallaOAuthRepositoryForTracking = container.infrastructure.database
    ? new SallaOAuthRepository(container.infrastructure.database)
    : null
  const zidOAuthRepositoryForTracking = container.infrastructure.database
    ? new ZidOAuthRepository(container.infrastructure.database)
    : null
  const sallaProductPromotionService =
    container.infrastructure.database && productCatalogService && sallaProductLinksService
      ? new SallaProductPromotionService(productCatalogService, sallaProductLinksService)
      : null
  // Standalone instance for the marketplace-install routes below (connect-intents/
  // pending-installs/claim) -- same reasoning as zidOAuthMarketplaceService above: these are
  // Salla-only, not part of the generic IntegrationProvider interface, and also the instance
  // sallaWebhookService's app.store.authorize handling delegates into.
  const sallaOAuthMarketplaceService = container.infrastructure.database
    ? new SallaOAuthService(
        sallaOAuthRepositoryForTracking ??
          new SallaOAuthRepository(container.infrastructure.database)
      )
    : null
  const appUrl = (
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    "http://localhost:3000"
  ).replace(/\/$/, "")
  // One-click sign-in links for accounts set up on a merchant's behalf -- see LoginLinkService.
  const loginLinkService =
    container.infrastructure.database && container.zidAutoProvisionDeps
      ? new LoginLinkService(
          container.infrastructure.database,
          container.zidAutoProvisionDeps,
          appUrl
        )
      : null
  // "Continue with Google" on the sign-in and register pages -- see GoogleSignInService.
  const googleSignInService =
    loginLinkService &&
    container.zidAutoProvisionDeps &&
    container.infrastructure.googleIdentityCredentialsProvider
      ? new GoogleSignInService({
          ...container.zidAutoProvisionDeps,
          credentials: container.infrastructure.googleIdentityCredentialsProvider,
          stateSecret: container.config.tokenHashSecret,
          createSignInLink: ({ created, ...account }) =>
            loginLinkService.create({
              ...account,
              redirectPath: googleSignInRedirectPath(created),
              singleUse: true,
              ttlMs: 5 * 60 * 1000,
            }),
          onAccountCreated: async (account) => {
            if (!container.infrastructure.database) return
            const leadId = await crmFromSignup(container.infrastructure.database, {
              organizationId: account.organizationId,
              companyName: account.name,
              contactName: account.name,
              email: account.email,
            })
            void salesLeadService?.notifySignup({ name: account.name, email: account.email })
            if (leadId) await activatePendingInvoices(container.infrastructure.database, leadId)
          },
        })
      : null
  // A Salla App Store install becomes a Madar account (or links to the merchant's existing one)
  // with the store connected and syncing -- reuses the same account repositories, password hasher
  // and email gateway Zid's auto-provisioning gets from the container.
  const sallaAutoProvisionService =
    container.infrastructure.database &&
    container.zidAutoProvisionDeps &&
    sallaOAuthMarketplaceService
      ? new SallaMarketplaceAutoProvisionService(sallaOAuthMarketplaceService, {
          ...container.zidAutoProvisionDeps,
          loginUrl: `${(process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/auth/basic/login`,
          createLoginLink: loginLinkService
            ? (input) =>
                loginLinkService.create({
                  userId: input.userId,
                  organizationId: input.organizationId,
                  redirectPath: `/integrations/${input.connectionId}`,
                })
            : undefined,
          scheduleSync: async (input) => {
            await new ConnectionSyncScheduleRepository(container.infrastructure.database!).upsert({
              organizationId: input.organizationId,
              workspaceId: input.workspaceId,
              providerId: "salla",
              connectionId: input.connectionId,
              enabled: true,
              frequencyMinutes: 30,
              customCron: null,
              activeDays: [0, 1, 2, 3, 4, 5, 6],
              startTimeLocal: "00:00",
              timezone: "Asia/Riyadh",
              retryOnConnectionFailure: true,
              retryMaxAttempts: 3,
              notifyOnFailure: true,
              // Due now: the scheduler's next tick runs the first sync.
              nextRunAt: new Date().toISOString(),
              actorUserId: input.userId,
            })
          },
        })
      : null
  // A cart a store's platform says was left (or bought after all), handed to the store's cart
  // reminder when this server runs it.
  const storeCartEvents = {
    left: async (
      organizationId: string,
      platform: "salla" | "zid",
      payload: Record<string, unknown>
    ) => {
      const cart = leftCartFrom(platform, payload)
      const service = registeredStoreMessages()
      if (cart && service) await service.recordCart(organizationId, platform, cart)
    },
    purchased: async (organizationId: string, platform: "salla" | "zid", cartId: string) => {
      await registeredStoreMessages()?.cartPurchased(organizationId, platform, cartId)
    },
  }
  const sallaWebhookService = container.infrastructure.database
    ? new SallaWebhookService(
        sallaOAuthRepositoryForTracking ??
          new SallaOAuthRepository(container.infrastructure.database),
        new SallaSyncRepository(container.infrastructure.database),
        sallaOAuthMarketplaceService ??
          new SallaOAuthService(
            sallaOAuthRepositoryForTracking ??
              new SallaOAuthRepository(container.infrastructure.database)
          ),
        undefined,
        sallaProductPromotionService,
        sallaAutoProvisionService,
        storeCartEvents
      )
    : null
  const zidProductPromotionService =
    container.infrastructure.database && productCatalogService && zidProductLinksService
      ? new ZidProductPromotionService(productCatalogService, zidProductLinksService)
      : null
  const zidWebhookService = container.infrastructure.database
    ? new ZidWebhookService(
        zidOAuthRepositoryForTracking ?? new ZidOAuthRepository(container.infrastructure.database),
        new ZidSyncRepository(container.infrastructure.database),
        new ZidOAuthService(
          zidOAuthRepositoryForTracking ?? new ZidOAuthRepository(container.infrastructure.database)
        ),
        undefined,
        zidProductPromotionService,
        storeCartEvents
      )
    : null
  // Shared between OrderAttributionService and CampaignJourneyService below -- both read
  // order_attributions, one writing matches, the other aggregating them per campaign.
  const attributionRepository = container.infrastructure.database
    ? new AttributionRepository(container.infrastructure.database)
    : null
  const orderAttributionService =
    container.infrastructure.database && attributionRepository
      ? new OrderAttributionService(
          attributionRepository,
          new CampaignLinkRepository(container.infrastructure.database),
          campaignService ?? undefined
        )
      : null
  const campaignJourneyService =
    campaignsPerformanceAggregationService && campaignRepositoryForLinks && attributionRepository
      ? new CampaignJourneyService(
          campaignsPerformanceAggregationService,
          campaignRepositoryForLinks,
          attributionRepository
        )
      : null
  const aggregationService = container.infrastructure.database
    ? new AggregationService(new AggregationRepository(container.infrastructure.database))
    : null
  // No Meta Graph API version was in use anywhere in this codebase prior to this endpoint
  // (confirmed by inspection -- only Google/Snapchat connectors exist), so this default is a
  // new choice, not a change to an existing pinned version. Override via env if needed.
  const metaGraphApiBaseUrl =
    process.env.IDENTITY_PLATFORM_META_GRAPH_API_BASE_URL?.trim() ||
    "https://graph.facebook.com/v21.0"

  // The sector plugins (plugins/): helpers that complete the cashier, switched on per business.
  const pluginsService = container.infrastructure.database
    ? new PluginsService(container.infrastructure.database)
    : null
  if (whatsAppCustomTexts && pluginsService) {
    whatsAppCustomTexts.pluginEnabled = (organizationId, plugin) =>
      pluginsService.isEnabled(organizationId, plugin)
  }

  // The Laundry plugin (laundry/): orders, the price list, payments and invoices, subscriptions,
  // delivery, and the "ready" WhatsApp message.
  const laundryService =
    container.infrastructure.database &&
    posInvoicesService &&
    nativeCustomersService &&
    taxRatesService
      ? new LaundryService(
          container.infrastructure.database,
          posInvoicesService,
          nativeCustomersService,
          taxRatesService
        )
      : null
  if (laundryService && container.infrastructure.database && whatsAppTemplatesService) {
    laundryService.messenger = new LaundryMessenger(
      container.infrastructure.database,
      whatsAppTemplatesService,
      whatsAppMerchantConnections,
      whatsAppMessagingAccess,
      whatsAppCustomTexts
    )
  }

  // The add-on «التوصيل والطلب أونلاين» (delivery/): the shop's public page over the cashier's
  // products and stock, its orders, and the invoice made when an order is paid.
  const deliveryService = container.infrastructure.database
    ? new DeliveryService(
        container.infrastructure.database,
        posInvoicesService && taxRatesService
          ? { invoices: posInvoicesService, taxRates: taxRatesService }
          : null,
        (organizationId) =>
          pluginsService
            ? pluginsService.isEnabled(organizationId, "delivery")
            : Promise.resolve(false)
      )
    : null

  // The customer's own account on a shop's page: their details, their orders, and signing in
  // on another device with a WhatsApp code (the booking page's own code sender).
  const deliveryAccounts =
    deliveryService && container.infrastructure.database
      ? new DeliveryAccounts(container.infrastructure.database, deliveryService)
      : null
  if (deliveryService && deliveryAccounts) deliveryService.accounts = deliveryAccounts
  if (
    deliveryAccounts &&
    container.infrastructure.database &&
    whatsAppPlatformService &&
    whatsAppTemplatesService
  ) {
    deliveryAccounts.codeSender = new BookingCodeSender(
      container.infrastructure.database,
      whatsAppPlatformService,
      whatsAppTemplatesService,
      whatsAppMerchantConnections
    )
  }

  // The Device repair plugin (repair/): tickets through their stages, the price the customer
  // approves, spare parts from stock, the invoice at pickup, and the customer messages.
  const repairService =
    container.infrastructure.database &&
    posInvoicesService &&
    nativeCustomersService &&
    taxRatesService
      ? new RepairService(
          container.infrastructure.database,
          posInvoicesService,
          nativeCustomersService,
          taxRatesService,
          (organizationId, workspaceId) =>
            posInvoicesService.listSalesPeople(organizationId, workspaceId)
        )
      : null
  if (repairService && container.infrastructure.database && whatsAppTemplatesService) {
    repairService.messenger = new RepairMessenger(
      container.infrastructure.database,
      whatsAppTemplatesService,
      whatsAppMerchantConnections,
      whatsAppMessagingAccess,
      whatsAppCustomTexts
    )
  }

  // The Auto parts plugin (autoparts/): a part's numbers and the cars it fits beside the
  // product, the customer's car on a sale, and the next oil change to remind of.
  const autoPartsService = container.infrastructure.database
    ? new AutoPartsService(container.infrastructure.database)
    : null

  return createServer(async (request, response) => {
    const method = request.method ?? "GET"
    const url = new URL(request.url ?? "/", "http://localhost")
    const context = createRequestContext(request)
    const requestStartedAt = Date.now()
    // A business's own booking address (booking/apple-pay.ts) is a website of its own, and its
    // pages ask the public booking routes from there: those routes carry no session, so the
    // address is answered without credentials.
    const corsHeaders =
      url.pathname.startsWith("/v1/public/booking/") &&
      (await bookingApplePay?.isBookingSite(request.headers.origin).catch(() => false))
        ? {
            "access-control-allow-origin": String(request.headers.origin),
            "access-control-allow-headers": "content-type",
            "access-control-allow-methods": "GET,POST,OPTIONS",
            vary: "Origin",
          }
        : getCorsHeaders(request)
    const send = (
      status: number,
      body: unknown,
      headers: Record<string, string | string[]> = {}
    ) => {
      container.infrastructure.metrics?.recordHistogram(
        "organization_api_latency",
        Date.now() - requestStartedAt,
        {
          path: url.pathname,
          method,
        }
      )
      return json(response, status, body, { ...corsHeaders, ...headers })
    }

    try {
      if (method === "OPTIONS" && url.pathname === "/v1/tracking/capture") {
        return send(204, null, PUBLIC_CAPTURE_CORS_HEADERS)
      }
      if (method === "OPTIONS" && url.pathname.startsWith("/v1/public/business/")) {
        return send(204, null, PUBLIC_CAPTURE_CORS_HEADERS)
      }

      if (method === "OPTIONS") {
        return send(204, null)
      }

      if (method === "GET" && url.pathname === "/live") {
        return send(200, { status: "live", service: "identity-platform" })
      }

      if (method === "GET" && url.pathname === "/health") {
        const databaseHealth = container.infrastructure.database
          ? await container.infrastructure.database.healthCheck()
          : { ok: true, message: "memory mode" }
        const cacheHealth = container.infrastructure.cache
          ? await container.infrastructure.cache.healthCheck()
          : { ok: true, message: "memory mode" }
        return send(200, {
          status: databaseHealth.ok && cacheHealth.ok ? "ok" : "degraded",
          service: "identity-platform",
          // Only whether each dependency answers: this route is public, and the raw failure text
          // (a database error message) belongs in the logs, not in what anyone can read.
          checks: { database: { ok: databaseHealth.ok }, cache: { ok: cacheHealth.ok } },
        })
      }

      if (method === "GET" && url.pathname === "/ready") {
        const databaseHealth = container.infrastructure.database
          ? await container.infrastructure.database.healthCheck()
          : { ok: true, message: "memory mode" }
        const cacheHealth = container.infrastructure.cache
          ? await container.infrastructure.cache.healthCheck()
          : { ok: true, message: "memory mode" }
        const ready = databaseHealth.ok && cacheHealth.ok
        return send(ready ? 200 : 503, {
          status: ready ? "ready" : "not_ready",
          service: "identity-platform",
          // Only whether each dependency answers: this route is public, and the raw failure text
          // (a database error message) belongs in the logs, not in what anyone can read.
          checks: { database: { ok: databaseHealth.ok }, cache: { ok: cacheHealth.ok } },
        })
      }

      if (method === "POST" && url.pathname === "/v1/auth/register") {
        const command = registerSchema.parse(await readJsonBody(request))
        const registered = await container.commands.register(command, context)
        // A brand-new account (not someone joining by invitation) is a CRM lead: a trial.
        if (container.infrastructure.database && !command.invitationToken) {
          const leadId = await crmFromSignup(container.infrastructure.database, {
            organizationId: registered.organizationId,
            companyName: command.organizationName ?? command.fullName,
            contactName: command.fullName,
            email: command.email,
            phone: command.phone ?? null,
            attribution: command.attribution ?? null,
          })
          void salesLeadService?.notifySignup({
            name: command.organizationName ?? command.fullName,
            email: command.email,
            phone: command.phone ?? null,
            attribution: command.attribution ?? null,
          })
          // Invoices it paid before it had an account switch their apps on now.
          if (leadId) await activatePendingInvoices(container.infrastructure.database, leadId)
          // Signed up through a portal's own door (Madar Booking, Madar POS): the lead says so,
          // for the sales team.
          if (leadId && isPortalProduct(command.product)) {
            await markLeadInterest(container.infrastructure.database, leadId, command.product)
          }
          // A new account, of either product, is a lead of the account Madar sells from.
          void sendOwnLead({
            fullName: command.fullName,
            company: command.organizationName ?? null,
            email: command.email,
            phone: command.phone ?? null,
            notes:
              command.product === "business"
                ? "مدار للأعمال: سجّل حسابًا جديدًا (تجربة مجانية)"
                : isPortalProduct(command.product)
                  ? `${PORTAL_BRAND_AR[command.product]}: سجّل حسابًا جديدًا (تجربة مجانية)`
                  : "مدار ون: سجّل حسابًا جديدًا (تجربة مجانية)",
            attribution: command.attribution ?? null,
            product: command.product === "business" ? "business" : "one",
          })
        }
        return send(201, registered)
      }

      if (method === "POST" && url.pathname === "/v1/auth/verify-email") {
        await container.commands.verifyEmail(
          verifyEmailSchema.parse(await readJsonBody(request)),
          context
        )
        return send(200, { verified: true })
      }

      if (method === "POST" && url.pathname === "/v1/auth/login") {
        return send(
          200,
          await container.commands.login(loginSchema.parse(await readJsonBody(request)), context)
        )
      }

      if (method === "POST" && url.pathname === "/v1/auth/refresh") {
        return send(
          200,
          await container.commands.refresh(
            refreshSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      if (method === "POST" && url.pathname === "/v1/auth/password/forgot") {
        return send(
          202,
          await container.commands.createPasswordReset(
            forgotPasswordSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      if (method === "POST" && url.pathname === "/v1/auth/password/reset") {
        await container.commands.resetPassword(
          resetPasswordSchema.parse(await readJsonBody(request)),
          context
        )
        return send(200, { reset: true })
      }

      if (method === "GET" && url.pathname === "/v1/integrations/google/oauth/callback") {
        if (!googleOAuthController) {
          return send(503, {
            code: "GOOGLE_OAUTH_UNAVAILABLE",
            message: "Google OAuth is unavailable in memory mode.",
          })
        }

        const callbackResult = await googleOAuthController.callback(request, url.searchParams)
        response.writeHead(callbackResult.status, callbackResult.headers)
        response.end()
        return
      }

      // Back from Meta's sign-in when Madar Admin connects Madar's own Instagram.
      if (method === "GET" && url.pathname === "/v1/public/instagram/oauth/callback") {
        // The same address serves a Madar Business company connecting its Page to the inbox.
        const state = url.searchParams.get("state") ?? ""
        if (state.startsWith(SOCIAL_STATE_PREFIX)) {
          const outcome = businessService?.social
            ? await businessService.social
                .complete(url.searchParams.get("code"), state)
                .catch(() => "failed")
            : "unavailable"
          const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://app.madar.my").replace(
            /\/$/,
            ""
          )
          response.writeHead(302, {
            location: `${appUrl}/business/inbox?social=${encodeURIComponent(outcome)}`,
          })
          response.end()
          return
        }
        const outcome = instagramConnector
          ? await instagramConnector
              .complete(url.searchParams.get("code"), url.searchParams.get("state") ?? "")
              .catch(() => "failed")
          : "unavailable"
        const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://app.madar.my").replace(
          /\/$/,
          ""
        )
        response.writeHead(302, {
          location: `${appUrl}/madar-admin/instagram?connect=${encodeURIComponent(outcome)}`,
        })
        response.end()
        return
      }

      const providerOauthCallbackMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/oauth\/callback$/
      )
      if (method === "GET" && providerOauthCallbackMatch) {
        const provider = container.infrastructure.integrations?.find(providerOauthCallbackMatch[1])
        if (!provider || !provider.oauthCallback) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        const callbackResult = await provider.oauthCallback(request, url.searchParams)
        response.writeHead(callbackResult.status, callbackResult.headers)
        response.end()
        return
      }

      // Unauthenticated, verified via secret_token instead of a bearer token -- Moyasar calls this
      // directly, server-to-server, with no MADAR session (https://docs.moyasar.com/api/webhooks).
      // Placed before the bearer-token resolution below, same as the Zid marketplace routes above.
      if (method === "POST" && url.pathname === "/v1/billing/moyasar/webhook") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }

        const credentials = await resolveMoyasarCredentials()
        if (!credentials?.webhookSecret) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is not configured.",
          })
        }

        const payload = (await readJsonBody(request)) as MoyasarWebhookPayload
        if (!verifyMoyasarWebhookSecret(payload?.secret_token, credentials.webhookSecret)) {
          return send(401, {
            code: "MOYASAR_WEBHOOK_INVALID_SECRET",
            message: "Invalid webhook secret.",
          })
        }

        // Only payment_paid moves money into a subscription flip -- every other event type
        // (refunded, voided, authorized, etc.) is acknowledged but not actionable here yet.
        if (payload.type === "payment_paid") {
          // An invoice the sales team sent is settled by its own flow; anything else is a
          // marketplace checkout.
          const handledAsInvoice = salesDocumentsService
            ? await salesDocumentsService.handleMoyasarWebhook(payload.data)
            : false
          if (!handledAsInvoice) await moyasarBillingService.handleWebhookEvent(payload)
        }
        return send(200, { received: true })
      }

      // Unauthenticated, verified via an HMAC-SHA256-of-the-raw-body signature instead of a
      // bearer token -- Salla calls this directly, server-to-server, with no MADAR session
      // (https://docs.salla.dev/webhooks). Placed in the same unauthenticated zone as the
      // Moyasar webhook above, before the bearer-token resolution below. Reads the raw body (not
      // readJsonBody) since the signature is computed over the exact bytes Salla sent, not a
      // round-tripped re-serialization of the parsed object.
      if (method === "POST" && url.pathname === "/v1/integrations/salla/webhook") {
        if (!sallaWebhookService) {
          return send(503, {
            code: "SALLA_WEBHOOK_UNAVAILABLE",
            message: "Salla webhooks are unavailable in memory mode.",
          })
        }

        const credentials = await resolveSallaWebhookCredentials()
        if (!credentials?.webhookSecret) {
          return send(503, {
            code: "SALLA_WEBHOOK_UNAVAILABLE",
            message: "Salla webhook verification is not configured.",
          })
        }

        const rawBody = await readRawBody(request)
        const signatureHeader = request.headers["x-salla-signature"]
        if (!verifySallaWebhookSignature(rawBody, signatureHeader, credentials.webhookSecret)) {
          return send(401, {
            code: "SALLA_WEBHOOK_INVALID_SIGNATURE",
            message: "Invalid webhook signature.",
          })
        }

        let payload: SallaWebhookPayload
        try {
          // Not plain JSON.parse: some Salla ids exceed Number.MAX_SAFE_INTEGER and would be
          // rounded to an id that 404s on re-fetch (see parse-json-preserving-big-ints.ts).
          payload = parseJsonPreservingBigInts(rawBody.toString("utf8")) as SallaWebhookPayload
        } catch {
          return send(400, { code: "SALLA_WEBHOOK_INVALID_BODY", message: "Invalid JSON body." })
        }

        await sallaWebhookService.handleWebhookEvent(payload)
        return send(200, { received: true })
      }

      if (method === "POST" && url.pathname === "/v1/integrations/zid/webhook") {
        if (!zidWebhookService) {
          return send(503, {
            code: "ZID_WEBHOOK_UNAVAILABLE",
            message: "Zid webhooks are unavailable in memory mode.",
          })
        }

        const credentials = await resolveZidWebhookCredentials()
        if (!credentials) {
          return send(503, {
            code: "ZID_WEBHOOK_UNAVAILABLE",
            message: "Zid webhook verification is not configured.",
          })
        }

        // Unlike Salla's HMAC-over-raw-body scheme, Zid's delivery auth (Basic, over a fixed
        // header) doesn't need the raw bytes -- readJsonBody is fine here.
        const authenticated = verifyZidWebhookBasicAuth(
          request.headers.authorization,
          credentials.username,
          credentials.password
        )

        let payload: Record<string, unknown>
        try {
          payload = (await readJsonBody(request)) as Record<string, unknown>
        } catch {
          return send(400, { code: "ZID_WEBHOOK_INVALID_BODY", message: "Invalid JSON body." })
        }

        // Zid's App Events (docs.zid.sa/doc-878234) -- subscribed in the Partner Dashboard rather
        // than per store, named in the body's event_name. Only the uninstall acts; the delivery
        // may come without our credentials, which handleAppUninstall makes up for by checking
        // with Zid that the store's access is really gone.
        const appEvent = typeof payload.event_name === "string" ? payload.event_name : ""
        if (appEvent.startsWith("app.market.")) {
          if (appEvent === "app.market.application.uninstall" && zidOAuthMarketplaceService) {
            const result = await zidOAuthMarketplaceService.handleAppUninstall({
              storeIds: [payload.store_id, payload.store_uuid]
                .filter((value) => value !== undefined && value !== null)
                .map(String),
              verified: authenticated,
              details: {
                appId: payload.app_id ?? null,
                planName: payload.plan_name ?? null,
                storeUrl: payload.store_url ?? null,
              },
            })
            console.log("zid.app_uninstall", result)
          }
          return send(200, { received: true })
        }
        if (!authenticated) {
          return send(401, {
            code: "ZID_WEBHOOK_INVALID_AUTH",
            message: "Invalid webhook credentials.",
          })
        }

        // Confirmed live: Zid sends the event name in this header, never in the body -- there is
        // no {event, data} envelope (see webhook-service.ts's ZidWebhookEnvelope comment).
        const event = Array.isArray(request.headers["webhook-event"])
          ? request.headers["webhook-event"][0]
          : (request.headers["webhook-event"] ?? "")

        await zidWebhookService.handleWebhookEvent({
          event,
          payload,
          storeIdHint: url.searchParams.get("store_id"),
        })
        return send(200, { received: true })
      }

      // Unauthenticated: the anonymous-visitor equivalent of the oauth/start route above, for a
      // provider whose own app-store "Activate" button sends a merchant straight to a URL of
      // ours before any MADAR session exists (first added for Zid -- see
      // zid-oauth/controller.ts's startMarketplace for why this route has to exist at all).
      const providerOauthMarketplaceStartMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/start$/
      )
      if (method === "GET" && providerOauthMarketplaceStartMatch) {
        const provider = container.infrastructure.integrations?.find(
          providerOauthMarketplaceStartMatch[1]
        )
        if (!provider || !provider.oauthMarketplaceStart) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        const startResult = await provider.oauthMarketplaceStart()
        response.writeHead(startResult.status, startResult.headers)
        response.end()
        return
      }

      const zidInstallSummaryMatch = url.pathname.match(
        /^\/v1\/integrations\/zid\/install\/([^/]+)$/
      )
      if (method === "GET" && zidInstallSummaryMatch) {
        if (!zidOAuthMarketplaceService) {
          return send(503, {
            code: "ZID_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Zid marketplace install is unavailable in memory mode.",
          })
        }

        const decision = await container.infrastructure.rateLimiter?.check(
          `zid_install_lookup:${context.ipAddress}`,
          30,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, {
            code: "ZID_MARKETPLACE_INSTALL_RATE_LIMITED",
            message: "Too many requests.",
          })
        }

        try {
          const summary = await zidOAuthMarketplaceService.getPendingInstallSummary(
            decodeURIComponent(zidInstallSummaryMatch[1])
          )
          return send(200, summary)
        } catch {
          return send(404, {
            code: "ZID_MARKETPLACE_INSTALL_NOT_FOUND",
            message: "Install not found or expired.",
          })
        }
      }

      // Unauthenticated, same reasoning as the Zid install-summary route above -- the claim page
      // needs to show "connect store {name}" before the merchant has necessarily logged into
      // MADAR yet.
      const sallaInstallSummaryMatch = url.pathname.match(
        /^\/v1\/integrations\/salla\/pending-installs\/([^/]+)$/
      )
      if (method === "GET" && sallaInstallSummaryMatch) {
        if (!sallaOAuthMarketplaceService) {
          return send(503, {
            code: "SALLA_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Salla marketplace install is unavailable in memory mode.",
          })
        }

        const decision = await container.infrastructure.rateLimiter?.check(
          `salla_install_lookup:${context.ipAddress}`,
          30,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, {
            code: "SALLA_MARKETPLACE_INSTALL_RATE_LIMITED",
            message: "Too many requests.",
          })
        }

        try {
          const summary = await sallaOAuthMarketplaceService.getPendingInstallSummary(
            decodeURIComponent(sallaInstallSummaryMatch[1])
          )
          return send(200, summary)
        } catch {
          return send(404, {
            code: "SALLA_MARKETPLACE_INSTALL_NOT_FOUND",
            message: "Install not found or expired.",
          })
        }
      }

      // Public and unauthenticated on purpose -- this handoff token *is* the login mechanism for
      // a merchant auto-provisioned during a Zid marketplace install (see
      // ZidMarketplaceAutoProvisionService). Single-use and short-lived, same threat model as the
      // claim token above.
      // Public on purpose -- the token in an e-mailed sign-in link *is* the credential (see
      // LoginLinkService). Signs in whichever account the link belongs to.
      // Public, server-to-server: Cal.com's booking webhook. A booked demo becomes (or updates) a
      // CRM lead in "اجتماع محجوز" (or a cancelled one taken off it). Signed with the secret in
      // Madar Admin's settings (or IDENTITY_PLATFORM_CALCOM_WEBHOOK_SECRET); without one, it's off.
      if (method === "POST" && url.pathname === "/v1/public/webhooks/calcom") {
        const secret =
          process.env.IDENTITY_PLATFORM_CALCOM_WEBHOOK_SECRET ||
          (await container.platformSettings.get()).calcomWebhookSecret
        if (!secret || !container.infrastructure.database) {
          return send(503, { code: "CALCOM_WEBHOOK_UNAVAILABLE", message: "Unavailable." })
        }
        const rawBody = await readRawBody(request)
        if (!verifyCalcomSignature(rawBody, request.headers["x-cal-signature-256"], secret)) {
          return send(401, { code: "INVALID_SIGNATURE", message: "Invalid signature." })
        }
        let parsed: unknown = null
        try {
          parsed = JSON.parse(rawBody.toString("utf8"))
        } catch {
          return send(400, { code: "INVALID_JSON", message: "Invalid JSON." })
        }
        const booking = parseCalcomBooking(parsed)
        const leadId = booking
          ? await crmBookingReceived(container.infrastructure.database, booking)
          : null
        return send(200, { ok: true, leadId })
      }

      // Server-to-server: the monthly load of the free directory of Saudi businesses, sent by
      // Madar's own GitHub workflow (crm/places.ts). The caller proves itself with the identity
      // token GitHub signs for that workflow's run; anyone else gets 401.
      if (url.pathname.startsWith("/v1/public/crm-places/")) {
        if (!crmPlacesDirectory) {
          return send(503, { code: "CRM_PLACES_UNAVAILABLE", message: "Unavailable." })
        }
        if (!(await isPlacesWorkflow(request.headers.authorization))) {
          return send(401, { code: "CRM_PLACES_UNAUTHORIZED", message: "Unauthorized." })
        }
        if (method === "GET" && url.pathname === "/v1/public/crm-places/state") {
          return send(200, await crmPlacesDirectory.loadState())
        }
        if (method === "POST" && url.pathname === "/v1/public/crm-places/batch") {
          const batch = placesBatchSchema.parse(await readJsonBody(request))
          return send(200, await crmPlacesDirectory.loadBatch(batch.release, batch.rows))
        }
        if (method === "POST" && url.pathname === "/v1/public/crm-places/complete") {
          const { release } = placesCompleteSchema.parse(await readJsonBody(request))
          return send(200, await crmPlacesDirectory.loadComplete(release))
        }
      }

      // Public, server-to-server: Meta's WhatsApp webhook. GET is Meta checking the URL (echo the
      // challenge when the verify token matches); POST is an event, signed with the app secret.
      if (
        url.pathname === "/v1/public/webhooks/whatsapp" &&
        (method === "GET" || method === "POST")
      ) {
        if (!whatsAppPlatformService) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "Unavailable." })
        }
        if (method === "GET") {
          const verifyToken = await whatsAppPlatformService.verifyToken()
          if (
            url.searchParams.get("hub.mode") === "subscribe" &&
            url.searchParams.get("hub.verify_token") === verifyToken
          ) {
            response.writeHead(200, { "content-type": "text/plain" })
            response.end(url.searchParams.get("hub.challenge") ?? "")
            return
          }
          return send(403, { code: "INVALID_VERIFY_TOKEN", message: "Invalid verify token." })
        }
        const appSecret = await whatsAppPlatformService.appSecret()
        if (!appSecret)
          return send(503, { code: "WHATSAPP_NOT_CONFIGURED", message: "Unavailable." })
        const rawBody = await readRawBody(request)
        if (!verifyWhatsAppSignature(rawBody, request.headers["x-hub-signature-256"], appSecret)) {
          // Said in the log: a delivery refused here is otherwise invisible.
          console.warn(
            JSON.stringify({ event: "meta.webhook_bad_signature", bytes: rawBody.length })
          )
          return send(401, { code: "INVALID_SIGNATURE", message: "Invalid signature." })
        }
        let payload: unknown = null
        try {
          payload = JSON.parse(rawBody.toString("utf8"))
        } catch {
          return send(400, { code: "INVALID_JSON", message: "Invalid JSON." })
        }
        // A Facebook Page's or an Instagram account's messages come to the same address, from
        // the same app: they go to the company's inbox and nowhere else.
        const object = (payload as { object?: string } | null)?.object
        if (object === "page" || object === "instagram") {
          await businessService?.inbox
            ?.handleSocialWebhook(payload)
            .catch((error: unknown) => console.error("business.social_webhook_failed", error))
          return send(200, { ok: true })
        }
        await whatsAppPlatformService.recordWebhookEvent(payload)
        if (container.infrastructure.database) {
          await applyWhatsAppStatuses(container.infrastructure.database, payload)
        }
        // A team number writing to Madar's number opens its 24 hours of direct lead alerts.
        await whatsAppLeadAlerts?.recordReplies(payload)
        // A member of a business's staff writing to «مساعد مدار» from their linked number: the
        // assistant answers, and those messages go no further (not a campaign reply, not a
        // chat in anyone's inbox).
        const rest =
          (await bookingAssistantWhatsApp?.handleWebhook(payload).catch((error: unknown) => {
            console.error("booking.assistant_webhook_failed", error)
            return payload
          })) ?? payload
        // Campaign messages' statuses, customers' replies and opt-outs.
        await whatsAppCampaigns
          ?.handleWebhook(rest)
          .catch((error: unknown) => console.error("whatsapp.campaign_webhook_failed", error))
        // Madar Business: the message lands in the company's inbox, and its AI may answer.
        await businessService?.inbox
          ?.handleWebhook(rest)
          .catch((error: unknown) => console.error("business.inbox_webhook_failed", error))
        return send(200, { ok: true })
      }

      // Public: a campaign message's button -- counted, then on to the business's own link.
      const whatsAppCampaignLinkMatch = url.pathname.match(/^\/v1\/public\/w\/([A-Za-z0-9]{6,16})$/)
      if (whatsAppCampaignLinkMatch && method === "GET") {
        // A campaign's link, or one an automation sent.
        const target =
          (whatsAppCampaigns
            ? await whatsAppCampaigns.click(whatsAppCampaignLinkMatch[1])
            : null) ??
          (await businessService?.automations
            ?.click(whatsAppCampaignLinkMatch[1])
            .catch(() => null)) ??
          null
        response.writeHead(target ? 302 : 404, {
          location: target ?? "https://www.madar.my",
          "cache-control": "no-store",
        })
        response.end()
        return
      }

      // Public: madar.my's "talk to sales" form.
      if (method === "POST" && url.pathname === "/v1/public/sales-leads") {
        if (!salesLeadService) {
          return send(503, { code: "SALES_LEADS_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `sales_lead:${context.ipAddress}`,
          5,
          10 * 60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "SALES_LEADS_RATE_LIMITED", message: "Too many requests." })
        }
        const body = salesLeadSchema.parse(await readJsonBody(request))
        // The hidden field is only ever filled by bots: answer as if it worked, store nothing.
        const id = body.website
          ? randomUUID()
          : await salesLeadService.submit(
              {
                companyName: body.companyName,
                phone: body.phone,
                email: body.email,
                attribution: body.attribution ?? null,
                businessType: body.businessType ?? null,
                contactName: body.contactName ?? null,
              },
              { ipAddress: context.ipAddress, userAgent: context.userAgent }
            )
        // Madar's own forms, of either product, also land in the account Madar sells from.
        if (!body.website) {
          void sendOwnLead({
            fullName: body.contactName ?? null,
            company: body.companyName,
            email: body.email,
            phone: body.phone,
            notes:
              body.businessType === "b2b"
                ? "مدار للأعمال: طلب تواصل من النموذج"
                : `مدار ون: طلب تواصل من الموقع${
                    body.businessType ? ` (${BUSINESS_TYPE_LABEL[body.businessType]})` : ""
                  }`,
            attribution: body.attribution ?? null,
            product: body.businessType === "b2b" ? "business" : "one",
          })
        }
        return send(201, { ok: true, id })
      }

      // Public: the meeting that lead then booked on Cal.com. The lead's id is an unguessable
      // uuid handed only to the browser that submitted it; an unknown id is ignored silently.
      const salesLeadMeetingMatch = url.pathname.match(
        /^\/v1\/public\/sales-leads\/([0-9a-f-]{36})\/meeting$/
      )
      if (method === "POST" && salesLeadMeetingMatch) {
        if (!salesLeadService) {
          return send(503, { code: "SALES_LEADS_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `sales_lead_meeting:${context.ipAddress}`,
          10,
          10 * 60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "SALES_LEADS_RATE_LIMITED", message: "Too many requests." })
        }
        const meeting = salesLeadMeetingSchema.parse(await readJsonBody(request))
        await salesLeadService.recordMeeting(salesLeadMeetingMatch[1], {
          startTime: meeting.startTime,
          uid: meeting.uid ?? null,
        })
        return send(204, null)
      }

      // Public: what that lead is interested in, the form's last step (same id rule).
      const salesLeadInterestsMatch = url.pathname.match(
        /^\/v1\/public\/sales-leads\/([0-9a-f-]{36})\/interests$/
      )
      if (method === "POST" && salesLeadInterestsMatch) {
        if (!salesLeadService) {
          return send(503, { code: "SALES_LEADS_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `sales_lead_interests:${context.ipAddress}`,
          10,
          10 * 60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "SALES_LEADS_RATE_LIMITED", message: "Too many requests." })
        }
        const body = salesLeadInterestsSchema.parse(await readJsonBody(request))
        await salesLeadService.recordInterests(salesLeadInterestsMatch[1], body)
        return send(204, null)
      }

      // Public: or, instead of a meeting, the phone call that lead asked for (same id rule).
      const salesLeadCallMatch = url.pathname.match(
        /^\/v1\/public\/sales-leads\/([0-9a-f-]{36})\/call$/
      )
      if (method === "POST" && salesLeadCallMatch) {
        if (!salesLeadService) {
          return send(503, { code: "SALES_LEADS_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `sales_lead_call:${context.ipAddress}`,
          10,
          10 * 60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "SALES_LEADS_RATE_LIMITED", message: "Too many requests." })
        }
        const { callAt } = salesLeadCallSchema.parse(await readJsonBody(request))
        await salesLeadService.recordCallRequest(salesLeadCallMatch[1], callAt)
        return send(204, null)
      }

      // Public: a quote from Madar's sales team, opened from the link sent with it (the secret
      // token is the key).
      const publicQuoteMatch = url.pathname.match(
        /^\/v1\/public\/crm-quotes\/([A-Za-z0-9_-]{20,64})$/
      )
      if (publicQuoteMatch && method === "GET") {
        if (!salesDocumentsService) {
          return send(503, { code: "QUOTES_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `public_quote:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "QUOTES_RATE_LIMITED", message: "Too many requests." })
        }
        return send(200, await salesDocumentsService.publicQuote(publicQuoteMatch[1]))
      }

      // Public: an invoice from Madar's sales team, opened from the link in it (the secret token
      // is the key), and paying it by card.
      const publicInvoiceMatch = url.pathname.match(
        /^\/v1\/public\/invoices\/([A-Za-z0-9_-]{20,64})(\/checkout|\/confirm|\/coupon)?$/
      )
      if (publicInvoiceMatch) {
        if (!salesDocumentsService) {
          return send(503, { code: "INVOICES_UNAVAILABLE", message: "Unavailable." })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `public_invoice:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "INVOICES_RATE_LIMITED", message: "Too many requests." })
        }
        const [, token, action] = publicInvoiceMatch
        if (!action && method === "GET") {
          return send(200, await salesDocumentsService.publicInvoice(token))
        }
        if (action === "/checkout" && method === "POST") {
          return send(200, await salesDocumentsService.publicCheckout(token))
        }
        if (action === "/confirm" && method === "POST") {
          const body = publicInvoiceConfirmSchema.parse(await readJsonBody(request))
          return send(200, await salesDocumentsService.publicConfirm(token, body.moyasarPaymentId))
        }
        if (action === "/coupon" && (method === "POST" || method === "DELETE")) {
          // Tighter than the page itself: codes shouldn't be guessable by trying many.
          const attempts = await container.infrastructure.rateLimiter?.check(
            `public_invoice_coupon:${context.ipAddress}`,
            10,
            10 * 60_000
          )
          if (attempts && !attempts.allowed) {
            return send(429, { code: "COUPON_RATE_LIMITED", message: "Too many attempts." })
          }
          if (method === "DELETE") {
            return send(200, await salesDocumentsService.removeCoupon(token))
          }
          const body = publicInvoiceCouponSchema.parse(await readJsonBody(request))
          return send(200, await salesDocumentsService.applyCoupon(token, body.code))
        }
      }

      // Public: the Invoicing app's customer links -- a quotation to accept or decline, an issued
      // invoice (and its ZATCA XML).
      const sendRaw = (status: number, body: string, headers: Record<string, string>) => {
        response.writeHead(status, { ...corsHeaders, ...headers })
        response.end(body)
      }
      if (
        url.pathname.startsWith("/v1/public/quotations/") ||
        url.pathname.startsWith("/v1/public/sales-invoices/")
      ) {
        const handled = await handlePublicInvoicingRoute({
          method,
          url,
          services: invoicingServices,
          send,
          sendRaw,
          readJsonBody: () => readJsonBody(request),
        })
        if (handled) return
      }

      // Public: a repair customer's link (app.madar.my/rp/<token>) -- the repair price to approve
      // or decline, like a quotation's link (RepairService.getPublic / respondPublic).
      const publicRepairMatch = url.pathname.match(/^\/v1\/public\/repair\/([^/]+)(\/respond)?$/)
      if (publicRepairMatch) {
        if (!repairService) {
          return send(503, { code: "REPAIR_UNAVAILABLE", message: "Repair is unavailable." })
        }
        const token = decodeURIComponent(publicRepairMatch[1])
        if (method === "GET" && !publicRepairMatch[2]) {
          return send(200, await repairService.getPublic(token))
        }
        if (method === "POST" && publicRepairMatch[2]) {
          const body = z
            .object({
              action: z.enum(["approve", "decline"]),
              reason: z.string().trim().max(500).nullable().optional(),
            })
            .parse(await readJsonBody(request))
          return send(
            200,
            await repairService.respondPublic(token, body.action, body.reason ?? null)
          )
        }
      }

      // Public: the prices madar.my shows -- the same catalog the marketplace shows signed-in
      // customers, limited to what's on sale.
      // Public: a POS invoice's PDF behind the signed link shared on WhatsApp
      // (whatsapp/invoice-links.ts). The app serves it at /i/<token>.
      const publicInvoicePdfMatch = url.pathname.match(/^\/v1\/public\/pos-invoices\/([^/]+)\/pdf$/)
      if (method === "GET" && publicInvoicePdfMatch) {
        const invoiceId = invoiceIdFromLinkToken(decodeURIComponent(publicInvoicePdfMatch[1]))
        const rendered =
          invoiceId && whatsAppInvoiceSender
            ? await whatsAppInvoiceSender.renderPdfById(invoiceId)
            : null
        if (!rendered) {
          return send(404, { code: "INVOICE_NOT_FOUND", message: "Invoice not found." })
        }
        response.writeHead(200, {
          "content-type": "application/pdf",
          "content-disposition": `inline; filename="${rendered.filename}"`,
          "cache-control": "private, max-age=300",
        })
        response.end(rendered.pdf)
        return
      }

      // Public: joining a loyalty programme, a member's own card, and what a phone's wallet asks.
      if (url.pathname.startsWith("/v1/public/loyalty/")) {
        const handled = await handlePublicLoyaltyRoute({
          method,
          url,
          service: loyaltyService,
          wallet: loyaltyWallet,
          push: loyaltyPush,
          authorization: request.headers.authorization ?? null,
          send,
          sendRaw: (status, body, headers) => {
            response.writeHead(status, { ...corsHeaders, ...headers })
            response.end(body)
          },
          readJsonBody: () => readJsonBody(request),
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: Madar's blog articles and what readers do on them.
      if (url.pathname.startsWith("/v1/public/blog/")) {
        const handled = await handlePublicBlogRoute({
          method,
          pathname: url.pathname,
          blog: blogService,
          readJsonBody: () => readJsonBody(request),
          send: (status, body) => {
            send(status, body)
            return true
          },
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: the link inside a WhatsApp message sent from the CRM -- its card and its taps.
      if (url.pathname.startsWith("/v1/public/outreach/")) {
        const handled = await handlePublicOutreachRoute({
          method,
          pathname: url.pathname,
          outreach: crmOutreach,
          send: (status, body) => {
            send(status, body)
            return true
          },
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: Madar Business's website script, and the address a company's form sends a
      // lead to.
      if (url.pathname.startsWith("/v1/public/business/")) {
        const handled = await handlePublicBusinessRoute({
          method,
          url,
          service: businessService,
          search: businessSearchService,
          redirect: (location) => {
            response.writeHead(302, { location, "cache-control": "no-store" })
            response.end()
          },
          send,
          sendScript: (body, headers) => {
            response.writeHead(200, {
              "content-type": "application/javascript; charset=utf-8",
              ...headers,
            })
            response.end(body)
          },
          readJsonBody: () => readJsonBody(request),
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: a restaurant's menu page, a customer's order and a table's call.
      if (url.pathname.startsWith("/v1/public/menu/")) {
        const handled = await handlePublicMenuRoute({
          method,
          url,
          service: menuService,
          send,
          readJsonBody: () => readJsonBody(request),
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: a shop's ordering page, a customer's order and its link.
      if (url.pathname.startsWith("/v1/public/shop/")) {
        const handled = await handlePublicDeliveryRoute({
          method,
          url,
          service: deliveryService,
          accounts: deliveryAccounts,
          send,
          readJsonBody: () => readJsonBody(request),
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      // Public: a business's booking page, and a customer's own booking by its link.
      if (url.pathname.startsWith("/v1/public/booking/")) {
        const handled = await handlePublicBookingRoute({
          method,
          url,
          service: bookingService,
          payments: bookingPayments,
          applePay: bookingApplePay,
          directory: bookingDirectory,
          accounts: bookingAccounts,
          database: container.infrastructure.database ?? null,
          send,
          sendRaw: (status, body, headers) => {
            response.writeHead(status, { ...corsHeaders, ...headers })
            response.end(body)
          },
          readJsonBody: () => readJsonBody(request),
          limit: async (bucket, max, windowMs) => {
            const decision = await container.infrastructure.rateLimiter?.check(
              `${bucket}:${context.ipAddress}`,
              max,
              windowMs
            )
            return !decision || decision.allowed
          },
        })
        if (handled) return
      }

      if (method === "GET" && url.pathname === "/v1/public/pricing") {
        if (!pricingService) {
          return send(503, { code: "PRICING_UNAVAILABLE", message: "Pricing is unavailable." })
        }
        // Madar One is sold by the year: the public prices show no monthly price beside one.
        const catalog = pricingService.yearlyOnly(
          await pricingService.getCatalog({ includeInactive: false })
        )
        return send(
          200,
          catalog
            .filter(
              (entry) => entry.visible || APPLICATIONS_KEPT_ON_WEBSITE.includes(entry.application)
            )
            .map((entry) => ({
              application: entry.application,
              mode: entry.mode,
              freeDays: entry.freeDays,
              packages: entry.packages.map((pkg) => ({
                name: pkg.name,
                description: pkg.description,
                features: pkg.features,
                monthlyPriceHalalas: pkg.monthlyPriceHalalas,
                yearlyPriceHalalas: pkg.yearlyPriceHalalas,
                includedBranches: pkg.includedBranches,
                extraBranchMonthlyHalalas: pkg.extraBranchMonthlyHalalas,
                extraBranchYearlyHalalas: pkg.extraBranchYearlyHalalas,
                isRecommended: pkg.isRecommended,
                offer: activeOffer(pkg),
              })),
            }))
        )
      }

      // Public: starts and finishes "Continue with Google". Both end in a browser redirect -- to
      // Google, then to a one-time sign-in link (or back to sign-in with an error).
      if (method === "GET" && url.pathname === "/v1/auth/google/start") {
        if (!googleSignInService) {
          response.writeHead(302, {
            location: `${appUrl}/auth/basic/login?error=google_unavailable`,
          })
          response.end()
          return
        }
        const startUrl = await googleSignInService.startUrl().catch((error: unknown) => {
          console.error("google_sign_in.start_failed", {
            message: error instanceof Error ? error.message : String(error),
          })
          return `${appUrl}/auth/basic/login?error=google_unavailable`
        })
        response.writeHead(302, { location: startUrl })
        response.end()
        return
      }
      if (method === "GET" && url.pathname === "/v1/auth/google/callback") {
        const outcome = googleSignInService
          ? await googleSignInService.callback({
              code: url.searchParams.get("code"),
              state: url.searchParams.get("state"),
            })
          : ({ status: "error", reason: "google" } as const)
        response.writeHead(302, {
          location:
            outcome.status === "ok"
              ? outcome.signInUrl
              : `${appUrl}/auth/basic/login?error=google_${outcome.reason}`,
        })
        response.end()
        return
      }

      const loginLinkConsumeMatch = url.pathname.match(
        /^\/v1\/auth\/login-links\/([^/]+)\/consume$/
      )
      if (method === "POST" && loginLinkConsumeMatch) {
        if (!loginLinkService) {
          return send(503, {
            code: "LOGIN_LINK_UNAVAILABLE",
            message: "Sign-in links are unavailable in memory mode.",
          })
        }
        const decision = await container.infrastructure.rateLimiter?.check(
          `login_link_consume:${context.ipAddress}`,
          20,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, { code: "LOGIN_LINK_RATE_LIMITED", message: "Too many requests." })
        }
        const outcome = await loginLinkService.consume(
          decodeURIComponent(loginLinkConsumeMatch[1]),
          { ipAddress: context.ipAddress, userAgent: context.userAgent }
        )
        if (outcome.status === "invalid") {
          return send(404, {
            code: "LOGIN_LINK_INVALID",
            message: "This sign-in link has expired or is no longer valid.",
          })
        }
        return send(200, { ...outcome.result, redirectUrl: outcome.redirectPath })
      }

      const zidAutoLoginConsumeMatch = url.pathname.match(
        /^\/v1\/integrations\/zid\/auto-login\/([^/]+)\/consume$/
      )
      if (method === "POST" && zidAutoLoginConsumeMatch) {
        if (!zidAutoProvisionService) {
          return send(503, {
            code: "ZID_AUTO_LOGIN_UNAVAILABLE",
            message: "Zid auto-login is unavailable in memory mode.",
          })
        }

        const decision = await container.infrastructure.rateLimiter?.check(
          `zid_auto_login_consume:${context.ipAddress}`,
          20,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(429, {
            code: "ZID_AUTO_LOGIN_RATE_LIMITED",
            message: "Too many requests.",
          })
        }

        const outcome = await zidAutoProvisionService.consumeAutoLogin(
          decodeURIComponent(zidAutoLoginConsumeMatch[1]),
          { ipAddress: context.ipAddress, userAgent: context.userAgent }
        )
        if (outcome.status === "invalid") {
          return send(404, {
            code: "ZID_AUTO_LOGIN_INVALID",
            message: "Auto-login token not found, expired, or already used.",
          })
        }

        return send(200, {
          ...outcome.result,
          redirectUrl: outcome.redirectUrl,
        })
      }

      const shortLinkRedirectMatch = url.pathname.match(/^\/m\/([^/]+)$/)
      if (method === "GET" && shortLinkRedirectMatch) {
        const displayId = decodeURIComponent(shortLinkRedirectMatch[1])
        const link = trackingService ? await trackingService.resolveLink(displayId) : null
        if (!link) {
          return send(404, { code: "CAMPAIGN_LINK_NOT_FOUND", message: "Link not found." })
        }
        if (!link.enabled) {
          return send(410, {
            code: "CAMPAIGN_LINK_DISABLED",
            message: "This link is no longer active.",
          })
        }

        const cookies = parseCookies(request.headers.cookie)
        const visitorId = cookies.madar_visitor_id ?? randomUUID()
        const sessionId = cookies.madar_session_id ?? randomUUID()
        const cookieBaseAttributes = "Path=/; HttpOnly; Secure; SameSite=Lax"
        const setCookieHeaders: string[] = []
        if (!cookies.madar_visitor_id) {
          setCookieHeaders.push(
            `madar_visitor_id=${visitorId}; Max-Age=31536000; ${cookieBaseAttributes}`
          )
        }
        if (!cookies.madar_session_id) {
          setCookieHeaders.push(
            `madar_session_id=${sessionId}; Max-Age=1800; ${cookieBaseAttributes}`
          )
        }

        // The redirect fires before anything else -- event/attribution recording below must
        // never delay or be able to fail it.
        response.writeHead(302, {
          location: link.finalUrl,
          ...(setCookieHeaders.length ? { "set-cookie": setCookieHeaders } : {}),
        })
        response.end()

        if (trackingService) {
          const referrerHeader = request.headers.referer
          const platformSignals = extractPlatformSignals(url.searchParams)
          trackingService
            .recordEvent({
              organizationId: link.organizationId,
              campaignId: link.campaignId,
              campaignLinkId: link.campaignLinkId,
              eventType: "CLICK",
              visitorId,
              sessionId,
              utmSource: link.utmSource,
              utmMedium: link.utmMedium,
              utmCampaign: link.utmCampaign,
              utmContent: link.utmContent,
              utmTerm: link.utmTerm,
              landingUrl: link.finalUrl,
              referrerUrl: Array.isArray(referrerHeader)
                ? (referrerHeader[0] ?? null)
                : (referrerHeader ?? null),
              deviceType: classifyDeviceType(request.headers["user-agent"]),
              customerRef: null,
              ...platformSignals,
            })
            .catch((error: unknown) => {
              container.infrastructure.metrics?.incrementCounter(
                "campaign_link_click_record_failed",
                1
              )
              console.error("campaign_link.click_record_failed", error)
            })
        }

        return
      }

      if (method === "GET" && url.pathname === "/v1/tracking/snippet.js") {
        response.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "public, max-age=300",
        })
        response.end(TRACKING_SNIPPET_JS)
        return
      }

      if (method === "GET" && url.pathname === "/v1/tracking/salla-app-snippet.js") {
        // The literal URL registered once in the Salla Partners Portal (App -> Snippet) -- Salla
        // injects it app-wide into every merchant storefront where the app is installed, no
        // merchant action needed. See tracking/salla-app-snippet.ts.
        response.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "public, max-age=300",
        })
        response.end(SALLA_APP_SNIPPET_JS)
        return
      }

      if (method === "GET" && url.pathname === "/v1/tracking/zid-app-snippet.js") {
        // The literal URL registered once in the Zid Partner Dashboard (App Scripts / Custom
        // Snippets) -- Zid injects it app-wide into every merchant storefront where the app is
        // installed, no merchant action needed. See tracking/zid-app-snippet.ts.
        response.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "public, max-age=300",
        })
        response.end(ZID_APP_SNIPPET_JS)
        return
      }

      const sdkVersionMatch = url.pathname.match(/^\/v1\/tracking\/sdk-v([\w.]+)\.js$/)
      if (method === "GET" && sdkVersionMatch) {
        const sdkJs = TRACKING_SDK_JS_BY_VERSION[sdkVersionMatch[1]]
        if (!sdkJs) {
          return send(404, {
            code: "TRACKING_SDK_VERSION_NOT_FOUND",
            message: "Unknown SDK version.",
          })
        }
        response.writeHead(200, {
          "content-type": "application/javascript; charset=utf-8",
          // Versioned filename -- once published, a version's content never changes, so this is
          // safe to cache far longer than the loader itself.
          "cache-control": "public, max-age=86400, immutable",
        })
        response.end(sdkJs)
        return
      }

      const trackingConfigMatch = url.pathname.match(/^\/v1\/tracking\/config\/([^/]+)$/)
      if (method === "GET" && trackingConfigMatch) {
        if (!trackingService) {
          return send(
            503,
            {
              code: "TRACKING_UNAVAILABLE",
              message: "Tracking capture is unavailable in memory mode.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }
        const siteKey = decodeURIComponent(trackingConfigMatch[1])
        const organizationId = await trackingService.resolveOrganizationBySiteKey(siteKey)
        if (!organizationId) {
          return send(
            404,
            { code: "TRACKING_SITE_KEY_NOT_FOUND", message: "Unknown site key." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }
        return send(
          200,
          await trackingService.getTrackingConfig(organizationId),
          PUBLIC_CAPTURE_CORS_HEADERS
        )
      }

      const sallaStoreResolveMatch = url.pathname.match(/^\/v1\/tracking\/resolve\/salla\/([^/]+)$/)
      if (method === "GET" && sallaStoreResolveMatch) {
        if (!trackingService || !sallaOAuthRepositoryForTracking) {
          return send(
            503,
            {
              code: "TRACKING_UNAVAILABLE",
              message: "Tracking capture is unavailable in memory mode.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        // Called by the Salla-injected app snippet on every storefront page load -- same
        // public/unauthenticated/IP-rate-limited trust model as /v1/tracking/capture, since a
        // Salla store ID identifies a tenant no more sensitively than the mtk_ site key this
        // returns (already documented as "public, revocable" in migration 037). Same CORS
        // headers as /v1/tracking/capture -- this route is fetched cross-origin from the
        // merchant's own storefront, which can never be in the dashboard-origin allowlist.
        const decision = await container.infrastructure.rateLimiter?.check(
          `salla_store_resolve:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(
            429,
            { code: "TRACKING_CAPTURE_RATE_LIMITED", message: "Too many requests." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const storeId = decodeURIComponent(sallaStoreResolveMatch[1])
        const organizationId =
          await sallaOAuthRepositoryForTracking.findOrganizationIdByStoreId(storeId)
        if (!organizationId) {
          return send(
            404,
            {
              code: "SALLA_STORE_NOT_CONNECTED",
              message: "No connected Salla store with this ID.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        return send(
          200,
          { siteKey: await trackingService.ensureSiteKey(organizationId) },
          PUBLIC_CAPTURE_CORS_HEADERS
        )
      }

      // Salla customer events (checkout started, order completed) forwarded by Madar's Salla App
      // Function -- server to server, authenticated by a key shared with that function. Off until
      // SALLA_APP_FUNCTION_KEY is set. See tracking/salla-app-events.ts.
      if (method === "POST" && url.pathname === "/v1/tracking/salla/app-events") {
        const expectedKey = process.env.SALLA_APP_FUNCTION_KEY
        if (!trackingService || !sallaOAuthRepositoryForTracking || !expectedKey) {
          return send(503, {
            code: "SALLA_APP_EVENTS_UNAVAILABLE",
            message: "Salla app events are not configured.",
          })
        }
        const providedKey = request.headers["x-madar-key"]
        if (
          typeof providedKey !== "string" ||
          providedKey.length !== expectedKey.length ||
          !timingSafeEqual(Buffer.from(providedKey), Buffer.from(expectedKey))
        ) {
          return send(401, { code: "UNAUTHORIZED", message: "Invalid key." })
        }

        const mapped = mapSallaAppEvent((await readJsonBody(request)) as SallaAppEventBody)
        if (!mapped) return send(202, { recorded: false, reason: "unsupported_event" })
        const organizationId = await sallaOAuthRepositoryForTracking.findOrganizationIdByStoreId(
          mapped.storeId
        )
        if (!organizationId) return send(202, { recorded: false, reason: "store_not_connected" })

        try {
          await trackingService.recordEvent({
            organizationId,
            campaignId: null,
            campaignLinkId: null,
            eventType: mapped.eventType,
            eventId: mapped.eventId,
            visitorId: mapped.sessionId,
            sessionId: mapped.sessionId,
            utmSource: null,
            utmMedium: null,
            utmCampaign: null,
            utmContent: null,
            utmTerm: null,
            landingUrl: null,
            referrerUrl: null,
            deviceType: null,
            clickId: null,
            clickIdPlatform: null,
            platformCampaignId: null,
            platformAdgroupId: null,
            platformKeyword: null,
            platformCreativeId: null,
            customerRef: null,
            properties: mapped.properties,
            serverSide: true,
          })
        } catch (error) {
          // The same checkout/order delivered twice -- already recorded once.
          if ((error as { code?: string })?.code === "23505") {
            return send(200, { recorded: false, reason: "duplicate" })
          }
          throw error
        }
        return send(200, { recorded: true })
      }

      // Matched before the domain route below. The two are unambiguous (this one has an extra
      // "store" path segment, and the domain route's ([^/]+)$ can't span a slash), but ordering
      // them this way keeps that independent of the domain regex staying single-segment.
      const zidStoreIdResolveMatch = url.pathname.match(
        /^\/v1\/tracking\/resolve\/zid\/store\/([^/]+)$/
      )
      if (method === "GET" && zidStoreIdResolveMatch) {
        if (!trackingService || !zidOAuthRepositoryForTracking) {
          return send(
            503,
            {
              code: "TRACKING_UNAVAILABLE",
              message: "Tracking capture is unavailable in memory mode.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        // The Zid Custom Snippet passes the storefront's own {{store.id}}, so unlike the domain
        // route this resolves on a value Zid itself supplies rather than one we captured at
        // connect time and hoped still matches. Same public/unauthenticated/IP-rate-limited trust
        // model and same cross-origin CORS reasoning as every other resolve route here.
        const decision = await container.infrastructure.rateLimiter?.check(
          `zid_store_resolve:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(
            429,
            { code: "TRACKING_CAPTURE_RATE_LIMITED", message: "Too many requests." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const storeId = decodeURIComponent(zidStoreIdResolveMatch[1])
        const organizationId =
          await zidOAuthRepositoryForTracking.findOrganizationIdByStoreId(storeId)
        if (!organizationId) {
          return send(
            404,
            {
              code: "ZID_STORE_NOT_CONNECTED",
              message: "No connected Zid store with this ID.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        return send(
          200,
          { siteKey: await trackingService.ensureSiteKey(organizationId) },
          PUBLIC_CAPTURE_CORS_HEADERS
        )
      }

      const zidStoreResolveMatch = url.pathname.match(/^\/v1\/tracking\/resolve\/zid\/([^/]+)$/)
      if (method === "GET" && zidStoreResolveMatch) {
        if (!trackingService || !zidOAuthRepositoryForTracking) {
          return send(
            503,
            {
              code: "TRACKING_UNAVAILABLE",
              message: "Tracking capture is unavailable in memory mode.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        // Called by the Zid-injected app snippet on every storefront page load, same trust
        // model and same cross-origin CORS reasoning as the Salla resolve route above.
        const decision = await container.infrastructure.rateLimiter?.check(
          `zid_store_resolve:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(
            429,
            { code: "TRACKING_CAPTURE_RATE_LIMITED", message: "Too many requests." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const domain = decodeURIComponent(zidStoreResolveMatch[1]).toLowerCase()
        const organizationId =
          await zidOAuthRepositoryForTracking.findOrganizationIdByDomain(domain)
        if (!organizationId) {
          return send(
            404,
            {
              code: "ZID_STORE_NOT_CONNECTED",
              message: "No connected Zid store with this domain.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        return send(
          200,
          { siteKey: await trackingService.ensureSiteKey(organizationId) },
          PUBLIC_CAPTURE_CORS_HEADERS
        )
      }

      if (method === "POST" && url.pathname === "/v1/tracking/capture") {
        if (!trackingService) {
          return send(
            503,
            {
              code: "TRACKING_UNAVAILABLE",
              message: "Tracking capture is unavailable in memory mode.",
            },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const decision = await container.infrastructure.rateLimiter?.check(
          `tracking_capture:${context.ipAddress}`,
          60,
          60_000
        )
        if (decision && !decision.allowed) {
          return send(
            429,
            { code: "TRACKING_CAPTURE_RATE_LIMITED", message: "Too many requests." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const payload = captureTrackingEventSchema.parse(await readJsonBody(request))
        const organizationId = await trackingService.resolveOrganizationBySiteKey(payload.siteKey)
        if (!organizationId) {
          return send(
            404,
            { code: "TRACKING_SITE_KEY_NOT_FOUND", message: "Unknown site key." },
            PUBLIC_CAPTURE_CORS_HEADERS
          )
        }

        const geo = await geoIpService.lookup(context.ipAddress)
        const { referrerDomain, trafficSource } = classifyReferrer(payload.referrerUrl ?? null)

        try {
          await trackingService.recordEvent({
            organizationId,
            campaignId: null,
            campaignLinkId: null,
            eventType: toTrackingEventType(payload.event),
            eventId: payload.eventId ?? null,
            visitorId: payload.visitorId,
            sessionId: payload.sessionId,
            utmSource: payload.utmSource ?? null,
            utmMedium: payload.utmMedium ?? null,
            utmCampaign: payload.utmCampaign ?? null,
            utmContent: payload.utmContent ?? null,
            utmTerm: payload.utmTerm ?? null,
            landingUrl: payload.pageUrl,
            referrerUrl: payload.referrerUrl ?? null,
            deviceType: payload.device?.type ?? classifyDeviceType(request.headers["user-agent"]),
            clickId: payload.clickId ?? null,
            clickIdPlatform: payload.clickIdPlatform ?? null,
            platformCampaignId: payload.platformCampaignId ?? null,
            platformAdgroupId: payload.platformAdgroupId ?? null,
            platformKeyword: payload.platformKeyword ?? null,
            platformCreativeId: payload.platformCreativeId ?? null,
            customerRef: hashCustomerEmail(payload.customerEmail ?? null),
            customerId: payload.customerId ?? null,
            properties: (payload.properties as Record<string, unknown> | null | undefined) ?? null,
            page: {
              // pageUrl is already zod-validated as a well-formed URL, so this can't throw.
              url: payload.pageUrl,
              path: new URL(payload.pageUrl).pathname,
              title: payload.pageTitle ?? null,
              referrer: payload.referrerUrl ?? null,
            },
            device: payload.device
              ? {
                  type: payload.device.type ?? null,
                  browser: payload.device.browser ?? null,
                  browserVersion: payload.device.browserVersion ?? null,
                  os: payload.device.os ?? null,
                  screenWidth: payload.device.screenWidth ?? null,
                  screenHeight: payload.device.screenHeight ?? null,
                  language: payload.device.language ?? null,
                  timezone: payload.device.timezone ?? null,
                }
              : null,
            geo,
            trafficSource,
            referrerDomain,
          })
        } catch (error) {
          // A retried request with the same client-generated eventId (network blip after the
          // server already persisted it) hits the unique (organization_id, event_id) index --
          // that's a successful idempotent replay, not a real failure, so it still returns 200
          // rather than surfacing a 500 to a client that did nothing wrong.
          if (!isPostgresLikeError(error) || (error as { code: string }).code !== "23505") {
            throw error
          }
        }

        return send(200, { ok: true }, PUBLIC_CAPTURE_CORS_HEADERS)
      }

      // Public: what the sign-in / sign-up pages and every customer dashboard need before (or
      // regardless of) authentication -- the announcement banner, maintenance and sign-up state.
      if (method === "GET" && url.pathname === "/v1/platform/public-settings") {
        const settings = await container.platformSettings.get()
        return send(200, { ...toPublicPlatformSettings(settings), trialDays: settings.trialDays })
      }

      const token = getBearerToken(request)
      if (!token) {
        return send(401, { code: "AUTH_TOKEN_MISSING", message: "Authentication required." })
      }

      // The workspace this tab/device is working in, when it says so (see resolveActor...).
      const requestedWorkspace = request.headers["x-workspace-id"]
      const actor = await container.commands.resolveActorFromAccessToken(
        token,
        typeof requestedWorkspace === "string" ? requestedWorkspace : null
      )

      const handledByBlog = await handleAdminBlogRoute({
        method,
        url,
        actor,
        blog: blogService,
        agent: blogAgent,
        readJsonBody: () => readJsonBody(request),
        send: (status, body) => {
          send(status, body)
          return true
        },
      })
      if (handledByBlog) return

      const handledByInstagram = await handleAdminInstagramRoute({
        method,
        url,
        actor,
        service: instagramService,
        connector: instagramConnector,
        publisher: instagramPublisher,
        agent: instagramAgent,
        // Beside the campaign creatives, a folder the live storage already accepts.
        uploadImage: container.infrastructure.objectStorage
          ? (body, key) =>
              container.infrastructure.objectStorage!.uploadPublicObject({
                key: `campaign-creatives/instagram/${key}`,
                body,
                contentType: "image/jpeg",
              })
          : null,
        // Reels: beside the post images, in the folder the live storage already accepts.
        uploadVideo: container.infrastructure.objectStorage
          ? (body, key) =>
              container.infrastructure.objectStorage!.uploadPublicObject({
                key: `campaign-creatives/instagram/${key}`,
                body,
                contentType: "video/mp4",
              })
          : null,
        readJsonBody: () => readJsonBody(request),
        send: (status, body) => {
          send(status, body)
          return true
        },
      })
      if (handledByInstagram) return

      const handledBySeo = await handleAdminSeoRoute({
        method,
        url,
        actor,
        service: seoService,
        readJsonBody: () => readJsonBody(request),
        send: (status, body) => {
          send(status, body)
          return true
        },
      })
      if (handledBySeo) return

      const handledByPlatformAdmin = await handlePlatformAdminRoute({
        method,
        url,
        actor,
        service: platformAdminService,
        operations: platformOperationsService,
        governance: platformGovernanceService,
        crm: crmService,
        bookingDirectory,
        leadInsights,
        outreach: crmOutreach,
        // Kept beside the campaign creatives, a folder the live storage already accepts.
        uploadOutreachImage: container.infrastructure.objectStorage
          ? (body, contentType) => {
              const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]
              return container.infrastructure.objectStorage!.uploadPublicObject({
                key: `campaign-creatives/outreach/${randomUUID()}.${extension}`,
                body,
                contentType,
              })
            }
          : null,
        prospects: crmProspectFinder,
        places: crmPlacesDirectory,
        importOwnLeads,
        salesDocuments: salesDocumentsService,
        whatsapp: whatsAppPlatformService,
        whatsappTemplates: whatsAppTemplatesService,
        whatsappLeadAlerts: whatsAppLeadAlerts,
        send,
        readJsonBody: () => readJsonBody(request),
      })
      if (handledByPlatformAdmin) return

      // The home page's targets (home-targets/): before the subscription check, since the
      // tabs it serves are already shown only for the applications the organization has.
      if (
        await handleHomeTargetRoute({
          method,
          url,
          actor,
          service: homeTargets,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // POS, Ads and E-commerce answer only for an organization subscribed to them
      // (subscriptions/app-access.ts).
      await applicationAccess?.requireForPath(actor.organizationId, url.pathname)

      // Invoicing & Quotations (invoicing/): quotations, tax invoices, notes, payments.
      if (
        await handleInvoicingRoute({
          method,
          url,
          actor,
          services: invoicingServices,
          send,
          sendRaw,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // The sector plugins: the list and switching one on or off.
      if (
        await handlePluginRoute({
          method,
          url,
          actor,
          service: pluginsService,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // WhatsApp campaigns (whatsapp/campaigns.ts): offers, groups of customers, sending, results.
      if (
        await handleWhatsAppCampaignRoute({
          method,
          url,
          actor,
          service: whatsAppCampaigns,
          requireCampaigns: whatsAppMessagingAccess
            ? (organizationId) => whatsAppMessagingAccess.requireCampaigns(organizationId)
            : undefined,
          uploadImage: container.infrastructure.objectStorage
            ? (organizationId, body, contentType) =>
                // Beside the product pictures: a folder the live storage already accepts.
                container.infrastructure.objectStorage!.uploadPublicObject({
                  key: `products/${organizationId}/offer-${randomUUID()}.${contentType === "image/png" ? "png" : "jpg"}`,
                  body,
                  contentType,
                })
            : null,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Laundry (laundry/): orders, prices, subscriptions, delivery and reports.
      if (
        await handleLaundryRoute({
          method,
          url,
          actor,
          service: laundryService,
          isEnabled: (organizationId) =>
            pluginsService
              ? pluginsService.isEnabled(organizationId, "laundry")
              : Promise.resolve(false),
          listPaymentMethods: async (organizationId, workspaceId) =>
            posPaymentMethodsService
              ? (await posPaymentMethodsService.list(organizationId, workspaceId))
                  .filter((entry) => entry.enabled && !["credit", "prepaid"].includes(entry.kind))
                  .map((entry) => ({ code: entry.code, name: entry.name, kind: entry.kind }))
              : [],
          listStaff: (organizationId, workspaceId) =>
            posInvoicesService
              ? posInvoicesService.listSalesPeople(organizationId, workspaceId)
              : Promise.resolve([]),
          uploadImage: container.infrastructure.objectStorage
            ? (organizationId, body, contentType) => {
                const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]
                // Beside the product pictures: a folder the live storage already accepts.
                return container.infrastructure.objectStorage!.uploadPublicObject({
                  key: `products/${organizationId}/laundry-${randomUUID()}.${extension}`,
                  body,
                  contentType,
                })
              }
            : null,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Online orders (delivery/): the shop page's settings and the orders board.
      if (
        await handleDeliveryRoute({
          method,
          url,
          actor,
          service: deliveryService,
          isEnabled: (organizationId) =>
            pluginsService
              ? pluginsService.isEnabled(organizationId, "delivery")
              : Promise.resolve(false),
          listPaymentMethods: async (organizationId, workspaceId) =>
            posPaymentMethodsService
              ? (await posPaymentMethodsService.list(organizationId, workspaceId))
                  .filter((entry) => entry.enabled && !["credit", "prepaid"].includes(entry.kind))
                  .map((entry) => ({ code: entry.code, name: entry.name, kind: entry.kind }))
              : [],
          uploadImage: container.infrastructure.objectStorage
            ? (organizationId, body, contentType) => {
                const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]
                return container.infrastructure.objectStorage!.uploadPublicObject({
                  key: `products/${organizationId}/${randomUUID()}.${extension}`,
                  body,
                  contentType,
                })
              }
            : null,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Auto parts (autoparts/): part details, customers' cars and oil change reminders.
      if (
        await handleAutoPartsRoute({
          method,
          url,
          actor,
          service: autoPartsService,
          isEnabled: (organizationId) =>
            pluginsService
              ? pluginsService.isEnabled(organizationId, "autoparts")
              : Promise.resolve(false),
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Device repair (repair/): tickets, approval, parts, pickup and reports.
      if (
        await handleRepairRoute({
          method,
          url,
          actor,
          service: repairService,
          isEnabled: (organizationId) =>
            pluginsService
              ? pluginsService.isEnabled(organizationId, "repair")
              : Promise.resolve(false),
          listPaymentMethods: async (organizationId, workspaceId) =>
            posPaymentMethodsService
              ? (await posPaymentMethodsService.list(organizationId, workspaceId))
                  .filter((entry) => entry.enabled && !["credit", "prepaid"].includes(entry.kind))
                  .map((entry) => ({ code: entry.code, name: entry.name, kind: entry.kind }))
              : [],
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Loyalty (loyalty/): the points programme, its rewards and its members.
      if (
        await handleLoyaltyRoute({
          method,
          url,
          actor,
          service: loyaltyService,
          wallet: loyaltyWallet,
          push: loyaltyPush,
          campaigns: loyaltyCampaigns,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Booking (booking/): services, providers, the calendar and the bookings themselves.
      if (
        await handleBookingRoute({
          method,
          url,
          actor,
          service: bookingService,
          invoicer: bookingInvoicer,
          payments: bookingPayments,
          applePay: bookingApplePay,
          assistant: bookingAssistant,
          cashier: bookingService
            ? new BookingCashier(bookingService, bookingInvoicer, undefined, posShiftsService)
            : null,
          directory: bookingDirectory,
          assistantSpeech: bookingAssistantSpeech,
          assistantWhatsApp: bookingAssistantWhatsApp,
          database: container.infrastructure.database ?? null,
          uploadImage: container.infrastructure.objectStorage
            ? (organizationId, body, contentType) => {
                const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]
                return container.infrastructure.objectStorage!.uploadPublicObject({
                  key: `products/${organizationId}/${randomUUID()}.${extension}`,
                  body,
                  contentType,
                })
              }
            : null,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Madar Business (business/): leads, deals and invoices against the ad spend.
      if (
        await handleBusinessRoute({
          method,
          url,
          actor,
          service: businessService,
          search: businessSearchService,
          subscriptions: businessSubscriptionsService,
          publicOrigin: publicRequestOrigin(request),
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // The Electronic Menu (menu/): the menu, its tables, and the orders board.
      if (
        await handleMenuRoute({
          method,
          url,
          actor,
          service: menuService,
          listPaymentMethods: async (organizationId, workspaceId) =>
            posPaymentMethodsService
              ? (await posPaymentMethodsService.list(organizationId, workspaceId))
                  .filter((entry) => entry.enabled && !["credit", "prepaid"].includes(entry.kind))
                  .map((entry) => ({ code: entry.code, name: entry.name, kind: entry.kind }))
              : [],
          uploadImage: container.infrastructure.objectStorage
            ? (organizationId, body, contentType) => {
                const extension = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1]
                return container.infrastructure.objectStorage!.uploadPublicObject({
                  key: `products/${organizationId}/${randomUUID()}.${extension}`,
                  body,
                  contentType,
                })
              }
            : null,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // Accounting (accounting/): chart of accounts, journal, statements.
      if (
        await handleAccountingRoute({
          method,
          url,
          actor,
          service: accountingService,
          send,
          readJsonBody: () => readJsonBody(request),
        })
      ) {
        return
      }

      // The feature flags Madar Admin has switched on for this customer (override, else the global
      // switch narrowed by its rollout percentage).
      if (method === "GET" && url.pathname === "/v1/feature-flags") {
        return send(
          200,
          platformGovernanceService
            ? await platformGovernanceService.evaluateFlags(actor.organizationId)
            : {}
        )
      }

      // The marketplace's prices: every application's mode and its active packages. Any signed-in
      // customer may read it -- it's the same information the marketplace shows.
      if (method === "GET" && url.pathname === "/v1/pricing") {
        if (!pricingService) {
          return send(503, { code: "PRICING_UNAVAILABLE", message: "Pricing is unavailable." })
        }
        // An offer past its last day isn't shown to customers. One platform: every account sees
        // Madar One's apps (Madar Business's old packages are shown to nobody).
        const listed = await pricingService.getCatalog({ includeInactive: false, audience: "one" })
        // Madar One is sold by the year; a customer renewing a monthly subscription still sees
        // that app's monthly price.
        const catalog = pricingService.yearlyOnly(
          listed,
          await pricingService.monthlyRenewals(actor.organizationId)
        )
        return send(
          200,
          catalog.map((entry) => ({
            ...entry,
            packages: entry.packages.map((pkg) => ({ ...pkg, offer: activeOffer(pkg) })),
          }))
        )
      }

      // The offers on the apps page right now (switched on, not over, their package on sale).
      if (method === "GET" && url.pathname === "/v1/offers") {
        if (!platformOffers) return send(200, { items: [] })
        return send(200, { items: await platformOffers.list({ availableOnly: true }) })
      }

      // Lets the checkout page show a coupon's effect before paying. The same check runs again
      // when the checkout itself is created, so this is only ever a preview.
      if (method === "POST" && url.pathname === "/v1/billing/coupons/quote") {
        if (!pricingService || !couponService) {
          return send(503, { code: "PRICING_UNAVAILABLE", message: "Pricing is unavailable." })
        }
        const body = couponQuoteSchema.parse(await readJsonBody(request))
        const purchase = await pricingService.resolvePurchase({
          ...body,
          organizationId: actor.organizationId,
        })
        return send(
          200,
          await couponService.quote({
            code: body.code,
            application: body.application,
            packageId: purchase.package.id,
            interval: purchase.interval,
            amountHalalas: purchase.amountHalalas,
          })
        )
      }

      const zidInstallClaimMatch = url.pathname.match(
        /^\/v1\/integrations\/zid\/install\/([^/]+)\/claim$/
      )
      if (method === "POST" && zidInstallClaimMatch) {
        if (!zidOAuthMarketplaceService) {
          return send(503, {
            code: "ZID_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Zid marketplace install is unavailable in memory mode.",
          })
        }
        // Zid's app-activation policy requires the merchant to continue straight through to
        // "service ready" after claiming, not land on a generic page -- redirectUrl reuses the
        // exact same success-URL builder a direct Zid connect already uses (buildSuccessRedirect),
        // so a marketplace-claimed install lands on the identical "connection successful" screen.
        const claimResult = await zidOAuthMarketplaceService.claimInstall(
          actor,
          decodeURIComponent(zidInstallClaimMatch[1])
        )
        return send(200, {
          ...claimResult,
          redirectUrl: zidOAuthMarketplaceService.buildSuccessRedirect(claimResult),
        })
      }

      // Created the moment a logged-in merchant clicks Connect for Salla, just before the
      // frontend opens the App Store install URL in a new tab -- see
      // SallaOAuthService.createConnectIntent's own comment for why this exists at all (Salla's
      // install URL has no query-param passthrough to correlate any other way).
      // Connecting, pausing, resuming, retrying, scheduling or removing an integration changes the
      // workspace's connections: it needs a connections permission beyond view.
      if (
        url.pathname.startsWith("/v1/integrations/") &&
        method !== "GET" &&
        ![
          "connections:create",
          "connections:edit",
          "connections:delete",
          "connections:manage",
        ].some((permission) => actor.modulePermissions.includes(permission))
      ) {
        throw ERRORS.forbidden()
      }

      if (method === "POST" && url.pathname === "/v1/integrations/salla/connect-intents") {
        if (!sallaOAuthMarketplaceService) {
          return send(503, {
            code: "SALLA_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Salla marketplace install is unavailable in memory mode.",
          })
        }
        return send(200, await sallaOAuthMarketplaceService.createConnectIntent(actor))
      }

      const sallaConnectIntentStatusMatch = url.pathname.match(
        /^\/v1\/integrations\/salla\/connect-intents\/([^/]+)\/status$/
      )
      if (method === "GET" && sallaConnectIntentStatusMatch) {
        if (!sallaOAuthMarketplaceService) {
          return send(503, {
            code: "SALLA_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Salla marketplace install is unavailable in memory mode.",
          })
        }
        try {
          return send(
            200,
            await sallaOAuthMarketplaceService.getConnectIntentStatus(
              actor,
              decodeURIComponent(sallaConnectIntentStatusMatch[1])
            )
          )
        } catch {
          return send(404, {
            code: "SALLA_CONNECT_INTENT_NOT_FOUND",
            message: "Connect intent not found or expired.",
          })
        }
      }

      const sallaInstallClaimMatch = url.pathname.match(
        /^\/v1\/integrations\/salla\/pending-installs\/([^/]+)\/claim$/
      )
      if (method === "POST" && sallaInstallClaimMatch) {
        if (!sallaOAuthMarketplaceService) {
          return send(503, {
            code: "SALLA_MARKETPLACE_INSTALL_UNAVAILABLE",
            message: "Salla marketplace install is unavailable in memory mode.",
          })
        }
        const claimResult = await sallaOAuthMarketplaceService.claimMarketplaceInstall(
          actor,
          decodeURIComponent(sallaInstallClaimMatch[1])
        )
        return send(200, claimResult)
      }

      if (method === "GET" && url.pathname === "/v1/auth/session") {
        return send(200, await container.queries.getSession(actor))
      }

      if (method === "POST" && url.pathname === "/v1/auth/logout") {
        await container.commands.logout({ sessionId: actor.sessionId }, context, actor)
        return send(200, { loggedOut: true }, getLogoutCookieHeaders())
      }

      if (method === "POST" && url.pathname === "/v1/auth/sessions/revoke") {
        await container.commands.revokeSession(
          revokeSessionSchema.parse(await readJsonBody(request)),
          context,
          actor
        )
        return send(200, { revoked: true })
      }

      if (method === "GET" && url.pathname === "/v1/identity/profile") {
        return send(200, await container.queries.getProfile(actor))
      }

      if (method === "PATCH" && url.pathname === "/v1/identity/profile") {
        return send(
          200,
          await container.commands.updateProfile(
            actor,
            updateProfileSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      // Which components (products/orders/customers) an e-commerce connection keeps syncing --
      // see integrations/sync-components.ts.
      const syncComponentsMatch = url.pathname.match(
        /^\/v1\/integrations\/(salla|zid|shopify)\/connections\/([^/]+)\/sync-components$/
      )
      if (syncComponentsMatch && (method === "GET" || method === "PUT")) {
        const database = container.infrastructure.database
        if (!database) {
          return send(503, {
            code: "SYNC_COMPONENTS_UNAVAILABLE",
            message: "Sync settings are unavailable in memory mode.",
          })
        }
        const provider = syncComponentsMatch[1] as EcommerceSyncProvider
        const connectionId = syncComponentsMatch[2]
        if (
          !z.string().uuid().safeParse(connectionId).success ||
          !(await connectionBelongsToOrganization(
            database,
            provider,
            connectionId,
            actor.organizationId
          ))
        ) {
          throw ERRORS.notFound("Connection")
        }
        if (method === "PUT") {
          if (!actor.modulePermissions.includes("connections:manage")) {
            throw ERRORS.forbidden()
          }
          const settings = syncComponentsSchema.parse(await readJsonBody(request))
          await saveSyncComponents(database, {
            provider,
            connectionId,
            settings,
            userId: actor.userId,
          })
        }
        return send(200, await loadSyncComponents(database, provider, connectionId))
      }

      // The Website analytics page. Open to the same apps as the rest of /v1/integrations/
      // (advertising or e-commerce -- see subscriptions/app-access.ts).
      if (method === "GET" && url.pathname === "/v1/integrations/google-analytics/insights") {
        const provider = container.infrastructure.integrations?.find("google-analytics")
        if (!(provider instanceof GoogleAnalyticsIntegrationProvider)) {
          return send(503, {
            code: "GOOGLE_ANALYTICS_OAUTH_UNAVAILABLE",
            message: "Google Analytics insights are unavailable.",
          })
        }
        if (!actor.modulePermissions.includes("dashboard:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, await provider.getInsights(actor, parseChannelsQuery(url)))
      }

      if (method === "GET" && url.pathname === "/v1/integrations/meta-ads/diagnostics") {
        if (!actor.modulePermissions.includes("connections:manage")) {
          throw ERRORS.forbidden()
        }

        let accessToken: string
        try {
          accessToken = (await metaAdsCredentialsProvider.load()).accessToken
        } catch {
          // Never echo the underlying error -- it may include partial secret material from a
          // malformed AWS Secrets Manager payload. The message here is deliberately generic.
          return send(400, {
            code: "META_ADS_NOT_CONFIGURED",
            message:
              "No Meta access token is configured. Set META_ACCESS_TOKEN or the AWS secret at " +
              "madar/prod/connectors/meta before running diagnostics.",
          })
        }

        const client = createMetaGraphApiClient({
          accessToken,
          apiBaseUrl: metaGraphApiBaseUrl,
        })
        return send(200, await runMetaConnectionDiagnostics(client))
      }

      if (method === "POST" && url.pathname === "/v1/identity/profile/avatar") {
        return send(
          200,
          await container.commands.uploadAvatar(
            actor,
            uploadAvatarSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      if (method === "DELETE" && url.pathname === "/v1/identity/profile/avatar") {
        return send(
          200,
          await container.commands.updateProfile(actor, { avatarUrl: null }, context)
        )
      }

      if (method === "POST" && url.pathname === "/v1/identity/profile/password") {
        return send(
          200,
          await container.commands.changePassword(
            actor,
            changePasswordSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      if (method === "POST" && url.pathname === "/v1/integrations/google/oauth/start") {
        if (!googleOAuthController) {
          return send(503, {
            code: "GOOGLE_OAUTH_UNAVAILABLE",
            message: "Google OAuth is unavailable in memory mode.",
          })
        }

        const payload = integrationOAuthStartSchema.parse(await readJsonBody(request))
        // Plans limit how many ad platforms can be connected (subscriptions/entitlements.ts).
        await packageEntitlements?.requireRoomToConnect(
          actor.organizationId,
          "google-ads",
          payload.workspaceId ?? actor.workspaceId ?? null
        )
        return send(200, await googleOAuthController.start(actor, payload))
      }

      if (method === "POST" && url.pathname === "/v1/integrations/google-ads/oauth/start") {
        if (!googleOAuthController) {
          return send(503, {
            code: "GOOGLE_OAUTH_UNAVAILABLE",
            message: "Google OAuth is unavailable in memory mode.",
          })
        }

        const payload = integrationOAuthStartSchema.parse(await readJsonBody(request))
        // Plans limit how many ad platforms can be connected (subscriptions/entitlements.ts).
        await packageEntitlements?.requireRoomToConnect(
          actor.organizationId,
          "google-ads",
          payload.workspaceId ?? actor.workspaceId ?? null
        )
        return send(200, await googleOAuthController.start(actor, payload))
      }

      const providerOauthStartMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/oauth\/start$/
      )
      if (method === "POST" && providerOauthStartMatch) {
        const provider = container.infrastructure.integrations?.find(providerOauthStartMatch[1])
        if (!provider || !provider.oauthStart) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        const payload = integrationOAuthStartSchema.parse(await readJsonBody(request))
        // Plans limit how many ad platforms / stores can be connected.
        await packageEntitlements?.requireRoomToConnect(
          actor.organizationId,
          providerOauthStartMatch[1],
          payload.workspaceId ?? actor.workspaceId ?? null
        )
        return send(200, await provider.oauthStart(actor, payload))
      }

      const providerDirectConnectMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/direct-connect$/
      )
      if (method === "POST" && providerDirectConnectMatch) {
        const provider = container.infrastructure.integrations?.find(providerDirectConnectMatch[1])
        if (!provider || !provider.connectDirect) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        // ChatGPT Ads takes only an API key; every other direct connect also names its store.
        const payload = (
          providerDirectConnectMatch[1] === "chatgpt-ads"
            ? chatGptAdsDirectConnectSchema
            : integrationDirectConnectSchema
        ).parse(await readJsonBody(request))
        await packageEntitlements?.requireRoomToConnect(
          actor.organizationId,
          providerDirectConnectMatch[1],
          payload.workspaceId ?? actor.workspaceId ?? null
        )
        return send(200, await provider.connectDirect(actor, payload))
      }

      if (method === "GET" && url.pathname === "/v1/integrations/google/connection") {
        if (!googleOAuthController) {
          return send(503, {
            code: "GOOGLE_OAUTH_UNAVAILABLE",
            message: "Google OAuth is unavailable in memory mode.",
          })
        }
        return send(200, await googleOAuthController.getActiveConnection(actor))
      }

      const providerConnectionMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/connection$/
      )
      if (method === "GET" && providerConnectionMatch) {
        const provider = container.infrastructure.integrations?.find(providerConnectionMatch[1])
        if (!provider || !provider.getActiveConnection) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        return send(200, await provider.getActiveConnection(actor))
      }

      const pauseIntegrationMatch = url.pathname.match(/^\/v1\/integrations\/([^/]+)\/pause$/)
      if (method === "POST" && pauseIntegrationMatch) {
        const connectionId = pauseIntegrationMatch[1]

        if (googleOAuthController) {
          try {
            return send(200, await googleOAuthController.pause(actor, connectionId))
          } catch (error) {
            if (!isConnectionNotFoundError(error)) throw error
          }
        }

        const dispatched = await dispatchToProviders(
          container.infrastructure.integrations?.list() ?? [],
          (provider) => provider.pause?.(actor, { connectionId })
        )
        if (dispatched.found) {
          return send(200, dispatched.value)
        }

        return send(404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found." })
      }

      const resumeIntegrationMatch = url.pathname.match(/^\/v1\/integrations\/([^/]+)\/resume$/)
      if (method === "POST" && resumeIntegrationMatch) {
        const connectionId = resumeIntegrationMatch[1]

        if (googleOAuthController) {
          try {
            return send(200, await googleOAuthController.resume(actor, connectionId))
          } catch (error) {
            if (!isConnectionNotFoundError(error)) throw error
          }
        }

        const dispatched = await dispatchToProviders(
          container.infrastructure.integrations?.list() ?? [],
          (provider) => provider.resume?.(actor, { connectionId })
        )
        if (dispatched.found) {
          return send(200, dispatched.value)
        }

        return send(404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found." })
      }

      const disconnectIntegrationMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/disconnect$/
      )
      if (method === "POST" && disconnectIntegrationMatch) {
        const connectionId = disconnectIntegrationMatch[1]
        const payload = integrationDisconnectSchema.parse(await readJsonBody(request))

        if (googleOAuthController) {
          try {
            return send(
              200,
              await googleOAuthController.disconnect(actor, {
                connectionId,
                reason: payload.reason,
              })
            )
          } catch (error) {
            if (!isConnectionNotFoundError(error)) throw error
          }
        }

        const dispatched = await dispatchToProviders(
          container.infrastructure.integrations?.list() ?? [],
          (provider) => provider.disconnect?.(actor, { connectionId, reason: payload.reason })
        )
        if (dispatched.found) {
          return send(200, dispatched.value)
        }

        return send(404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found." })
      }

      const reconnectIntegrationMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/reconnect$/
      )
      if (method === "POST" && reconnectIntegrationMatch) {
        const connectionId = reconnectIntegrationMatch[1]

        if (googleOAuthController) {
          try {
            return send(200, await googleOAuthController.reconnect(actor, connectionId))
          } catch (error) {
            if (!isConnectionNotFoundError(error)) throw error
          }
        }

        const dispatched = await dispatchToProviders(
          container.infrastructure.integrations?.list() ?? [],
          (provider) => provider.reconnect?.(actor, { connectionId })
        )
        if (dispatched.found) {
          return send(200, dispatched.value)
        }

        return send(404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found." })
      }

      const retryStatusIntegrationMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/retry-status$/
      )
      if (method === "GET" && retryStatusIntegrationMatch) {
        const provider = container.infrastructure.integrations?.find("google-ads")
        if (!provider || !provider.getRetryStatus) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        return send(
          200,
          await provider.getRetryStatus(actor, { connectionId: retryStatusIntegrationMatch[1] })
        )
      }

      const retryIntegrationMatch = url.pathname.match(/^\/v1\/integrations\/([^/]+)\/retry$/)
      if (method === "POST" && retryIntegrationMatch) {
        const provider = container.infrastructure.integrations?.find("google-ads")
        if (!provider || !provider.retry) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        return send(200, await provider.retry(actor, { connectionId: retryIntegrationMatch[1] }))
      }

      const integrationEventsMatch = url.pathname.match(/^\/v1\/integrations\/([^/]+)\/events$/)
      if (method === "GET" && integrationEventsMatch) {
        const connectionId = integrationEventsMatch[1]
        const query = integrationEventsQuerySchema.parse(
          Object.fromEntries(url.searchParams.entries())
        )

        if (googleOAuthController) {
          try {
            return send(
              200,
              await googleOAuthController.listRecentEvents(actor, {
                connectionId,
                limit: query.limit,
              })
            )
          } catch (error) {
            if (!isConnectionNotFoundError(error)) throw error
          }
        }

        const dispatched = await dispatchToProviders(
          container.infrastructure.integrations?.list() ?? [],
          (provider) => provider.listEvents?.(actor, { connectionId, limit: query.limit })
        )
        if (dispatched.found) {
          return send(200, dispatched.value)
        }

        return send(404, { code: "CONNECTION_NOT_FOUND", message: "Connection not found." })
      }

      if (method === "GET" && url.pathname === "/v1/integrations/schedules") {
        if (!connectionSyncScheduleService) {
          return send(200, [])
        }
        return send(200, await connectionSyncScheduleService.listSchedulesForOrganization(actor))
      }

      const connectionScheduleMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/([^/]+)\/schedule$/
      )
      if (connectionScheduleMatch) {
        if (!connectionSyncScheduleService) {
          return send(503, {
            code: "SCHEDULE_UNAVAILABLE",
            message: "Sync scheduling is unavailable in memory mode.",
          })
        }
        const [, providerId, connectionId] = connectionScheduleMatch

        if (method === "GET") {
          return send(
            200,
            await connectionSyncScheduleService.getSchedule(actor, providerId, connectionId)
          )
        }

        if (method === "PUT") {
          const payload = saveConnectionSyncScheduleSchema.parse(await readJsonBody(request))
          return send(
            200,
            await connectionSyncScheduleService.saveSchedule(
              actor,
              providerId,
              connectionId,
              payload
            )
          )
        }
      }

      if (reportsService) {
        // The CRM's sales flow is a source with the CRM app.
        const inBusiness = async () =>
          (
            await loadOrganizationEntitlements(
              container.infrastructure.database!,
              actor.organizationId
            )
          ).businessSales
        if (method === "GET" && url.pathname === "/v1/reports/catalog") {
          return send(200, reportsService.getCatalogFor(await inBusiness()))
        }

        if (method === "GET" && url.pathname === "/v1/reports/kpis") {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          const business = await inBusiness()
          return send(
            200,
            (await reportsService.listKpis(actor)).filter((kpi) =>
              reportsService.kpiAllowed(kpi.dataSource, business)
            )
          )
        }

        if (method === "POST" && url.pathname === "/v1/reports/kpis") {
          if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
          const payload = (await readJsonBody(request)) as Parameters<
            ReportsService["createKpi"]
          >[1]
          return send(201, await reportsService.createKpi(actor, payload))
        }

        if (method === "POST" && url.pathname === "/v1/reports/kpis/preview") {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          const payload = (await readJsonBody(request)) as Parameters<
            ReportsService["previewKpi"]
          >[1]
          return send(200, await reportsService.previewKpi(actor, payload))
        }

        if (method === "GET" && url.pathname === "/v1/reports/catalog/filter-values") {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          const dataSource = url.searchParams.get("dataSource")
          const field = url.searchParams.get("field")
          if (!dataSource || !field) {
            throw new IdentityError(
              "REPORT_DEFINITION_INVALID",
              400,
              "validation",
              "dataSource and field query params are required"
            )
          }
          const workspaceId = url.searchParams.get("workspaceId")
          return send(
            200,
            await reportsService.getFilterFieldValues(actor, dataSource, field, workspaceId)
          )
        }

        const kpiMatch = url.pathname.match(/^\/v1\/reports\/kpis\/([^/]+)$/)
        if (kpiMatch) {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          const kpiId = decodeURIComponent(kpiMatch[1])
          if (method === "GET") {
            return send(200, await reportsService.getKpi(actor, kpiId))
          }
          if (method === "PATCH") {
            if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
            const payload = (await readJsonBody(request)) as Parameters<
              ReportsService["updateKpi"]
            >[2]
            return send(200, await reportsService.updateKpi(actor, kpiId, payload))
          }
          if (method === "DELETE") {
            if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
            await reportsService.deleteKpi(actor, kpiId)
            return send(200, { deleted: true })
          }
        }

        if (method === "GET" && url.pathname === "/v1/reports/custom") {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          // The ready-made (system) reports are in every plan; the organization's own custom
          // reports need custom reports (its own subscription, or an احترافي plan) -- see
          // reports/custom-reports-guard.ts.
          const isSystem = url.searchParams.get("isSystem") === "true"
          if (!isSystem) {
            await requireCustomReportsEnabled(
              container.infrastructure.database!,
              actor.organizationId
            )
          }
          return send(200, await reportsService.listCustomReports(actor, isSystem))
        }

        if (method === "POST" && url.pathname === "/v1/reports/custom") {
          if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
          await requireCustomReportsEnabled(
            container.infrastructure.database!,
            actor.organizationId
          )
          const payload = (await readJsonBody(request)) as Parameters<
            ReportsService["createCustomReport"]
          >[1]
          return send(201, await reportsService.createCustomReport(actor, payload))
        }

        const reportDataMatch = url.pathname.match(/^\/v1\/reports\/custom\/([^/]+)\/data$/)
        if (method === "GET" && reportDataMatch) {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          await requireCustomReportsEnabled(
            container.infrastructure.database!,
            actor.organizationId
          )
          const from = url.searchParams.get("from") ?? undefined
          const to = url.searchParams.get("to") ?? undefined
          const filtersParam = url.searchParams.get("filters")
          let filters: ReportLevelFilter[] | undefined
          try {
            filters = filtersParam ? (JSON.parse(filtersParam) as ReportLevelFilter[]) : undefined
          } catch {
            throw new IdentityError(
              "REPORT_DEFINITION_INVALID",
              400,
              "validation",
              "Invalid filters query parameter -- must be JSON."
            )
          }
          return send(
            200,
            await reportsService.runCustomReport(actor, decodeURIComponent(reportDataMatch[1]), {
              from,
              to,
              filters,
            })
          )
        }

        const reportMatch = url.pathname.match(/^\/v1\/reports\/custom\/([^/]+)$/)
        if (reportMatch) {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()
          await requireCustomReportsEnabled(
            container.infrastructure.database!,
            actor.organizationId
          )
          const reportId = decodeURIComponent(reportMatch[1])
          if (method === "GET") {
            return send(200, await reportsService.getCustomReport(actor, reportId))
          }
          if (method === "PATCH") {
            if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
            const payload = (await readJsonBody(request)) as Parameters<
              ReportsService["updateCustomReport"]
            >[2]
            return send(200, await reportsService.updateCustomReport(actor, reportId, payload))
          }
          if (method === "DELETE") {
            if (!actor.modulePermissions.includes("reports:manage")) throw ERRORS.forbidden()
            await reportsService.deleteCustomReport(actor, reportId)
            return send(200, { deleted: true })
          }
        }
      }

      // Ready reports: 9 bespoke dashboards (Net Income, Sales by User & Payment Method, Sales by
      // Customer, Sales by Product, Sales by Invoice Source, VAT Return, Purchase Invoices, Daily
      // Sales Movement, Sales by Branch) -- hand-written SQL in
      // src/identity-platform/reports/ready-reports-*.ts, not the generic KPI catalog/query-
      // builder (which only supports one groupByDimension and a single-aggregate trend, neither
      // of which fits these). "Sales by Invoice Source" reuses the same
      // sales-by-user-payment-method endpoint -- the frontend groups the same flat rows two ways.
      if (readyReportsService) {
        if (url.pathname.startsWith("/v1/reports/ready/")) {
          if (!actor.modulePermissions.includes("reports:view")) throw ERRORS.forbidden()

          const from = url.searchParams.get("from")
          const to = url.searchParams.get("to")
          if (!from || !to) {
            throw new IdentityError(
              "REPORT_DEFINITION_INVALID",
              400,
              "validation",
              "from and to query params are required"
            )
          }
          const workspaceId = url.searchParams.get("workspaceId") || null
          const range = { organizationId: actor.organizationId, workspaceId, from, to }

          if (method === "GET" && url.pathname === "/v1/reports/ready/net-income") {
            // Net income surfaces expense totals -- requires expenses:view alongside reports:view.
            if (!actor.modulePermissions.includes("expenses:view")) throw ERRORS.forbidden()
            const timeGrouping = normalizeTimeGrouping(url.searchParams.get("timeGrouping"))
            return send(200, await readyReportsService.netIncome(range, timeGrouping))
          }

          if (
            method === "GET" &&
            url.pathname === "/v1/reports/ready/sales-by-user-payment-method"
          ) {
            return send(200, await readyReportsService.salesByUserAndPaymentMethod(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/sales-by-customer") {
            const customerId = url.searchParams.get("customerId") || null
            return send(200, await readyReportsService.salesByCustomer(range, customerId))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/sales-by-product") {
            return send(200, await readyReportsService.salesByProduct(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/vat-return") {
            // Surfaces expense and purchase totals alongside sales -- requires both modules'
            // view permission too, same pairing rule as net-income's expenses:view requirement.
            if (!actor.modulePermissions.includes("expenses:view")) throw ERRORS.forbidden()
            if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
            return send(200, await readyReportsService.vatReturn(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/purchase-invoices") {
            if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
            // This report is specifically purchases data (unlike vat-return/net-income above,
            // which only surface a purchases total as one ingredient among several) -- gated on
            // the same procurement subscription as the rest of Supply & Purchase.
            await requireProcurementEnabled(
              container.infrastructure.database!,
              actor.organizationId
            )
            return send(200, await readyReportsService.purchaseInvoices(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/sales-movement") {
            return send(200, await readyReportsService.salesMovement(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/sales-by-branch") {
            return send(200, await readyReportsService.salesByBranch(range))
          }

          if (method === "GET" && url.pathname === "/v1/reports/ready/pos-summary") {
            return send(200, await readyReportsService.posSummary(range))
          }
        }
      }

      if (aiChatService) {
        if (method === "POST" && url.pathname === "/v1/ai/sessions") {
          if (!actor.modulePermissions.includes("ai:view")) throw ERRORS.forbidden()
          const payload = createChatSessionSchema.parse(await readJsonBody(request))
          return send(
            201,
            await aiChatService.createSession(
              actor,
              payload.applicationCategory as AiChatApplicationCategoryId
            )
          )
        }

        if (method === "GET" && url.pathname === "/v1/ai/sessions") {
          if (!actor.modulePermissions.includes("ai:view")) throw ERRORS.forbidden()
          return send(200, { items: await aiChatService.listSessions(actor) })
        }

        if (method === "GET" && url.pathname === "/v1/ai/recommendations") {
          if (!actor.modulePermissions.includes("ai:view")) throw ERRORS.forbidden()
          const requested = Number(url.searchParams.get("days"))
          const days = [7, 30, 90].includes(requested) ? requested : 30
          return send(200, await aiChatService.getRecommendations(actor, days))
        }

        // Cost control (section 25): each message send is a real, billed Anthropic call, up to
        // AI_CHAT_MAX_TOOL_ROUNDS rounds -- unlike every other route's rate limit (abuse
        // prevention), this one exists specifically to bound spend. Two windows: a per-user burst
        // limit (catches a runaway frontend retry loop) and a coarser per-organization daily cap
        // (catches sustained heavy use before it becomes a surprise bill). Shared by both the
        // buffered JSON route and the SSE streaming route below -- a client bypassing one must
        // not bypass the spend guard.
        const checkAiChatRateLimits = async (): Promise<{
          status: number
          body: unknown
        } | null> => {
          const userDecision = await container.infrastructure.rateLimiter?.check(
            `ai_chat_send_user:${actor.userId}`,
            AI_CHAT_USER_MESSAGES_PER_MINUTE,
            60_000
          )
          if (userDecision && !userDecision.allowed) {
            return {
              status: 429,
              body: {
                code: "AI_CHAT_RATE_LIMITED",
                message: "لقد أرسلت عدة رسائل خلال وقت قصير. حاول مرة أخرى بعد قليل.",
              },
            }
          }
          const orgDecision = await container.infrastructure.rateLimiter?.check(
            `ai_chat_send_org:${actor.organizationId}`,
            AI_CHAT_ORG_MESSAGES_PER_DAY,
            24 * 60 * 60 * 1000
          )
          if (orgDecision && !orgDecision.allowed) {
            return {
              status: 429,
              body: {
                code: "AI_CHAT_DAILY_LIMIT_REACHED",
                message: "تم الوصول إلى الحد اليومي لعدد رسائل المساعد الذكي لمؤسستك.",
              },
            }
          }
          return null
        }

        // SSE streaming route -- matched before the plain /messages route below since its path
        // is a strict suffix of it. See ai-chat/service.ts's sendMessageStream and
        // ai-chat/llm-client.ts's runChatTurnStreaming for the actual streaming mechanics; this
        // route is purely transport: open an event stream, forward each backend event as an SSE
        // frame, and tear the model call down if the client disconnects.
        const aiSessionStreamMatch = url.pathname.match(
          /^\/v1\/ai\/sessions\/([^/]+)\/messages\/stream$/
        )
        if (method === "POST" && aiSessionStreamMatch) {
          if (!actor.modulePermissions.includes("ai:view")) throw ERRORS.forbidden()
          const sessionId = decodeURIComponent(aiSessionStreamMatch[1])

          const limited = await checkAiChatRateLimits()
          if (limited) {
            return send(limited.status, limited.body)
          }

          const payload = sendChatMessageSchema.parse(await readJsonBody(request))

          response.writeHead(200, {
            ...corsHeaders,
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache, no-transform",
            connection: "keep-alive",
            // Disables buffering on nginx-style reverse proxies -- otherwise chunks sit in a
            // proxy buffer and the "progressive" rendering this whole route exists for never
            // reaches the browser until the connection closes.
            "x-accel-buffering": "no",
          })
          const emit = (event: string, data: unknown) => {
            response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          }

          // The client disconnecting (navigated away, cancelled) is the ONLY way this backend
          // learns a stream is no longer wanted -- raw node:http gives no other signal. Aborting
          // this controller tears down the in-flight Anthropic request (runChatTurnStreaming
          // passes it straight through as the SDK call's own `signal`) rather than letting a
          // model generation nobody is listening to run to completion and get billed anyway.
          const abortController = new AbortController()
          request.on("close", () => abortController.abort())

          // Part 11/12 diagnostics: enough to reconstruct what happened and how long each phase
          // took without a dedicated APM pipeline (none exists in this codebase yet) -- never
          // sent to the client, console only, same JSON-line shape logAuthFailure already uses
          // elsewhere in this file.
          const streamStartedAt = Date.now()
          let firstTokenAt: number | null = null
          let toolCallCount = 0
          const logStreamOutcome = (
            outcome: "completed" | "cancelled" | "error",
            error?: unknown
          ) => {
            console.log(
              JSON.stringify({
                level: outcome === "error" ? "error" : "info",
                service: "identity-platform",
                timestamp: new Date().toISOString(),
                event: "ai_chat.stream",
                requestId: context.requestId,
                correlationId: context.correlationId,
                sessionId,
                userId: actor.userId,
                organizationId: actor.organizationId,
                outcome,
                totalLatencyMs: Date.now() - streamStartedAt,
                timeToFirstTokenMs: firstTokenAt ? firstTokenAt - streamStartedAt : null,
                toolCallCount,
                llmProvider: "anthropic",
                errorMessage: error instanceof Error ? error.message : undefined,
              })
            )
          }

          try {
            const message = await aiChatService.sendMessageStream(
              actor,
              sessionId,
              payload.content,
              {
                signal: abortController.signal,
                onEvent: (event) => {
                  if (event.type === "text_delta") {
                    if (firstTokenAt === null) firstTokenAt = Date.now()
                    emit("text_delta", { delta: event.delta })
                  } else if (event.type === "status") {
                    toolCallCount += 1
                    emit("status", { stage: event.stage, tool: event.tool })
                  } else if (event.type === "structured") {
                    // Genie-level quality audit section 21: sent once, as soon as it's ready --
                    // normally right alongside the first text_delta, often before the narration
                    // finishes streaming -- so the frontend can render KPI cards/drivers/charts
                    // progressively instead of waiting for message_complete at the very end.
                    // message_complete still carries the same structured payload too, for the
                    // persisted message's own sake -- this is forwarded, not replaces, that.
                    emit("structured", event.data)
                  }
                },
              }
            )
            emit("message_complete", message)
            logStreamOutcome("completed")
          } catch (error) {
            if (error instanceof ChatTurnCancelledError || abortController.signal.aborted) {
              emit("cancelled", {})
              logStreamOutcome("cancelled")
            } else {
              emit("error", {
                message:
                  error instanceof IdentityError
                    ? error.message
                    : "تعذر إكمال الإجابة. حاول مرة أخرى.",
              })
              logStreamOutcome("error", error)
            }
          } finally {
            response.end()
          }
          return
        }

        const aiSessionMessagesMatch = url.pathname.match(/^\/v1\/ai\/sessions\/([^/]+)\/messages$/)
        if (aiSessionMessagesMatch) {
          if (!actor.modulePermissions.includes("ai:view")) throw ERRORS.forbidden()
          const sessionId = decodeURIComponent(aiSessionMessagesMatch[1])
          if (method === "GET") {
            return send(200, { items: await aiChatService.listMessages(actor, sessionId) })
          }
          if (method === "POST") {
            const limited = await checkAiChatRateLimits()
            if (limited) {
              return send(limited.status, limited.body)
            }

            const payload = sendChatMessageSchema.parse(await readJsonBody(request))
            return send(201, await aiChatService.sendMessage(actor, sessionId, payload.content))
          }
        }
      }

      const deleteIntegrationMatch = url.pathname.match(/^\/v1\/integrations\/([^/]+)$/)
      if (method === "DELETE" && deleteIntegrationMatch) {
        if (
          !googleOAuthDeletionService &&
          !snapchatOAuthDeletionService &&
          !metaOAuthDeletionService &&
          !sallaOAuthDeletionService &&
          !shopifyOAuthDeletionService &&
          !googleAnalyticsOAuthDeletionService &&
          !zidOAuthDeletionService &&
          !tiktokAdsOAuthDeletionService &&
          !chatGptAdsService
        ) {
          return send(503, {
            code: "INTEGRATION_OAUTH_UNAVAILABLE",
            message: "Integration OAuth is unavailable in memory mode.",
          })
        }

        let deleted = false

        if (googleOAuthDeletionService) {
          try {
            await googleOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "GOOGLE_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && snapchatOAuthDeletionService) {
          try {
            await snapchatOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "SNAPCHAT_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && metaOAuthDeletionService) {
          try {
            await metaOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "META_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && sallaOAuthDeletionService) {
          try {
            await sallaOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "SALLA_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && shopifyOAuthDeletionService) {
          try {
            await shopifyOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "SHOPIFY_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && googleAnalyticsOAuthDeletionService) {
          try {
            await googleAnalyticsOAuthDeletionService.deleteConnection(
              actor,
              deleteIntegrationMatch[1]
            )
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError &&
              error.code === "GOOGLE_ANALYTICS_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && zidOAuthDeletionService) {
          try {
            await zidOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError && error.code === "ZID_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && tiktokAdsOAuthDeletionService) {
          try {
            await tiktokAdsOAuthDeletionService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IdentityError &&
              error.code === "TIKTOK_ADS_OAUTH_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted && chatGptAdsService) {
          try {
            await chatGptAdsService.deleteConnection(actor, deleteIntegrationMatch[1])
            deleted = true
          } catch (error) {
            const isNotFound =
              error instanceof IntegrationProviderError &&
              error.code === "CHATGPT_ADS_CONNECTION_NOT_FOUND"
            if (!isNotFound) {
              throw error
            }
          }
        }

        if (!deleted) {
          return send(404, {
            code: "CONNECTION_NOT_FOUND",
            message: "Connection not found.",
          })
        }

        response.writeHead(204, corsHeaders)
        response.end()
        return
      }

      const integrationSelectedAccountMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/accounts\/selected$/
      )
      if (method === "GET" && integrationSelectedAccountMatch) {
        const provider = container.infrastructure.integrations?.find(
          integrationSelectedAccountMatch[1]
        )
        if (!provider || !provider.getSelectedAccount) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        const query = integrationAccountsQuerySchema.parse(
          Object.fromEntries(url.searchParams.entries())
        )
        return send(200, { item: await provider.getSelectedAccount(actor, query) })
      }

      const integrationSelectAccountMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/accounts\/select$/
      )
      if (method === "POST" && integrationSelectAccountMatch) {
        const provider = container.infrastructure.integrations?.find(
          integrationSelectAccountMatch[1]
        )
        if (!provider || !provider.selectAccount) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        const payload = integrationAccountSelectionSchema.parse(await readJsonBody(request))
        return send(200, await provider.selectAccount(actor, payload))
      }

      const integrationMatch = url.pathname.match(
        /^\/v1\/integrations\/([^/]+)\/(sync|records|accounts)$/
      )
      if (integrationMatch) {
        const providerId = integrationMatch[1]
        const action = integrationMatch[2]
        const provider = container.infrastructure.integrations?.find(providerId)

        if (!provider) {
          return send(404, { code: "PROVIDER_NOT_FOUND", message: "Provider not found." })
        }

        if (action === "sync" && method === "POST" && provider.sync) {
          const payload = integrationSyncSchema.parse(await readJsonBody(request))
          const loginCustomerId =
            process.env.IDENTITY_PLATFORM_GOOGLE_ADS_LOGIN_CUSTOMER_ID?.trim() || null

          console.info(
            JSON.stringify({
              level: "info",
              service: "identity-platform",
              event: "google_ads.sync_request",
              endpoint: url.pathname,
              handler: "server.integration.sync",
              connectionId: payload.connectionId,
              customerId: payload.customerId,
              loginCustomerId,
              timestamp: new Date().toISOString(),
            })
          )

          beginGoogleAdsSyncRequestTrace({
            endpoint: url.pathname,
            handler: "server.integration.sync",
            connectionId: payload.connectionId,
            customerId: payload.customerId,
          })

          try {
            const syncResult = await provider.sync(actor, payload)

            // Fire-and-forget: an attribution failure must never surface as a sync failure, and
            // must never delay the sync response either.
            if (
              orderAttributionService &&
              (ORDER_PROVIDERS as readonly string[]).includes(providerId)
            ) {
              orderAttributionService
                .matchOrders(actor.organizationId, actor.workspaceId, {
                  provider: providerId as OrderProvider,
                })
                .catch((error: unknown) => {
                  container.infrastructure.metrics?.incrementCounter(
                    "order_attribution_match_failed",
                    1
                  )
                  console.error("order_attribution.match_failed", error)
                })
            }

            return send(200, syncResult)
          } finally {
            endGoogleAdsSyncRequestTrace()
          }
        }

        if (action === "records" && method === "GET" && provider.listRecords) {
          const query = integrationRecordsQuerySchema.parse(
            Object.fromEntries(url.searchParams.entries())
          )
          return send(200, { items: await provider.listRecords(actor, query) })
        }

        if (action === "accounts" && method === "GET" && provider.listAccounts) {
          const query = integrationAccountsQuerySchema.parse(
            Object.fromEntries(url.searchParams.entries())
          )
          return send(200, { items: await provider.listAccounts(actor, query) })
        }
      }

      const invitationAcceptMatch = url.pathname.match(
        /^\/v1\/organizations\/invitations\/([^/]+)\/accept$/
      )
      if (method === "POST" && invitationAcceptMatch) {
        return send(
          200,
          await container.commands.acceptInvitation(
            actor,
            { token: invitationAcceptMatch[1] },
            context
          )
        )
      }

      const invitationDeclineMatch = url.pathname.match(
        /^\/v1\/organizations\/invitations\/([^/]+)\/decline$/
      )
      if (method === "POST" && invitationDeclineMatch) {
        return send(
          200,
          await container.commands.declineInvitation(
            actor,
            { token: invitationDeclineMatch[1] },
            context
          )
        )
      }

      const invitationCancelMatch = url.pathname.match(
        /^\/v1\/organizations\/invitations\/([^/]+)\/cancel$/
      )
      if (method === "POST" && invitationCancelMatch) {
        return send(
          200,
          await container.commands.cancelInvitation(
            actor,
            { invitationId: invitationCancelMatch[1] },
            context
          )
        )
      }

      const invitationResendMatch = url.pathname.match(
        /^\/v1\/organizations\/invitations\/([^/]+)\/resend$/
      )
      if (method === "POST" && invitationResendMatch) {
        return send(
          200,
          await container.commands.resendInvitation(
            actor,
            { invitationId: invitationResendMatch[1] },
            context
          )
        )
      }

      if (method === "POST" && url.pathname === "/v1/organizations") {
        return send(
          201,
          await container.commands.createOrganization(
            actor,
            createOrganizationSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      if (method === "GET" && url.pathname === "/v1/organizations") {
        return send(
          200,
          await container.queries.listOrganizations(actor, {
            page: parsePage(url.searchParams.get("page"), 1),
            pageSize: Math.min(parsePage(url.searchParams.get("pageSize"), 20), 100),
            status:
              (url.searchParams.get("status") as "active" | "archived" | "deleted" | null) ??
              undefined,
            sort:
              (url.searchParams.get("sort") as
                | "createdAt:asc"
                | "createdAt:desc"
                | "name:asc"
                | "name:desc"
                | null) ?? undefined,
          })
        )
      }

      const organizationMembersMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/members$/)
      if (method === "GET" && organizationMembersMatch) {
        return send(
          200,
          await container.queries.listOrganizationMembers(actor, organizationMembersMatch[1])
        )
      }
      if (method === "POST" && organizationMembersMatch) {
        const payload = createMemberDirectSchema.parse(await readJsonBody(request))
        // A per-user subscription takes one more person only while a paid user is free.
        if (organizationMembersMatch[1] === actor.organizationId) {
          await seatAllowanceService?.assertCanAddUser(actor.organizationId)
        }
        return send(
          201,
          await container.commands.createMemberDirect(
            actor,
            {
              organizationId: organizationMembersMatch[1],
              workspaceIds: payload.workspaceIds,
              email: payload.email,
              fullName: payload.fullName,
              password: payload.password,
            },
            context
          )
        )
      }

      const memberWorkspacesMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/members\/([^/]+)\/workspaces$/
      )
      if (method === "POST" && memberWorkspacesMatch) {
        const payload = assignUserWorkspacesSchema.parse(await readJsonBody(request))
        return send(
          200,
          await container.commands.assignUserWorkspaces(
            actor,
            {
              organizationId: memberWorkspacesMatch[1],
              userId: memberWorkspacesMatch[2],
              workspaceIds: payload.workspaceIds,
            },
            context
          )
        )
      }

      const organizationSessionsMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/sessions$/
      )
      if (method === "GET" && organizationSessionsMatch) {
        const result = await container.queries.getOrganizationSessions(
          actor,
          organizationSessionsMatch[1]
        )
        // Resolved per unique IP rather than per session -- several sessions commonly share one
        // IP (same office/device), and a lookup can mean a real network round trip the first
        // time (see GeoIpService's own comment).
        const uniqueIps = [...new Set(result.items.map((session) => session.ipAddress))]
        const geoByIp = new Map(
          await Promise.all(
            uniqueIps.map(async (ip) => [ip, await geoIpService.lookup(ip)] as const)
          )
        )
        return send(200, {
          ...result,
          items: result.items.map((session) => {
            const geo = geoByIp.get(session.ipAddress)
            const location =
              geo?.city && geo?.countryCode
                ? `${geo.city}, ${geo.countryCode}`
                : (geo?.countryCode ?? null)
            return { ...session, location }
          }),
        })
      }

      const organizationTeamsMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/teams$/)
      if (method === "GET" && organizationTeamsMatch) {
        return send(200, await container.queries.listTeams(actor, organizationTeamsMatch[1]))
      }
      if (method === "POST" && organizationTeamsMatch) {
        const payload = createTeamSchema.parse(await readJsonBody(request))
        return send(
          201,
          await container.commands.createTeam(
            actor,
            {
              organizationId: organizationTeamsMatch[1],
              workspaceId: payload.workspaceId,
              name: payload.name,
              description: payload.description,
              color: payload.color,
              roleReference: payload.roleReference,
            },
            context
          )
        )
      }

      const teamMembersMatch = url.pathname.match(/^\/v1\/organizations\/teams\/([^/]+)\/members$/)
      if (method === "GET" && teamMembersMatch) {
        return send(200, await container.queries.listTeamMembers(actor, teamMembersMatch[1]))
      }
      if (method === "POST" && teamMembersMatch) {
        const payload = addTeamMemberSchema.parse(await readJsonBody(request))
        return send(
          201,
          await container.commands.addTeamMember(
            actor,
            { teamId: teamMembersMatch[1], userId: payload.userId },
            context
          )
        )
      }

      const teamMemberMatch = url.pathname.match(
        /^\/v1\/organizations\/teams\/([^/]+)\/members\/([^/]+)$/
      )
      if (method === "DELETE" && teamMemberMatch) {
        return send(
          200,
          await container.commands.removeTeamMember(
            actor,
            { teamId: teamMemberMatch[1], userId: teamMemberMatch[2] },
            context
          )
        )
      }

      const teamMatch = url.pathname.match(/^\/v1\/organizations\/teams\/([^/]+)$/)
      if (method === "PATCH" && teamMatch) {
        const payload = updateTeamSchema.parse(await readJsonBody(request))
        return send(
          200,
          await container.commands.updateTeam(
            actor,
            {
              teamId: teamMatch[1],
              name: payload.name,
              description: payload.description,
              workspaceId: payload.workspaceId,
              color: payload.color,
              roleReference: payload.roleReference,
            },
            context
          )
        )
      }
      if (method === "DELETE" && teamMatch) {
        return send(
          200,
          await container.commands.deleteTeam(actor, { teamId: teamMatch[1] }, context)
        )
      }

      const organizationRolesMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/roles$/)
      if (method === "GET" && organizationRolesMatch) {
        return send(200, await container.queries.listRoles(actor, organizationRolesMatch[1]))
      }
      if (method === "POST" && organizationRolesMatch) {
        // Custom roles and permissions come with the نمو / احترافي plans.
        await packageEntitlements?.require(organizationRolesMatch[1], "customRoles")
        const payload = createCustomRoleSchema.parse(await readJsonBody(request))
        return send(
          201,
          await container.commands.createCustomRole(
            actor,
            {
              organizationId: organizationRolesMatch[1],
              name: payload.name,
              description: payload.description,
              permissions: payload.permissions,
            },
            context
          )
        )
      }

      const customRoleMatch = url.pathname.match(/^\/v1\/organizations\/roles\/([^/]+)$/)
      if (method === "PATCH" && customRoleMatch) {
        await packageEntitlements?.require(actor.organizationId, "customRoles")
        const payload = updateCustomRoleSchema.parse(await readJsonBody(request))
        return send(
          200,
          await container.commands.updateCustomRole(
            actor,
            {
              roleId: customRoleMatch[1],
              name: payload.name,
              description: payload.description,
              permissions: payload.permissions,
            },
            context
          )
        )
      }
      if (method === "DELETE" && customRoleMatch) {
        return send(
          200,
          await container.commands.deleteCustomRole(actor, { roleId: customRoleMatch[1] }, context)
        )
      }

      const organizationInvitationsMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/invitations$/
      )
      if (organizationInvitationsMatch && method === "POST") {
        const payload = inviteOrganizationMemberSchema.parse(await readJsonBody(request))
        if (organizationInvitationsMatch[1] === actor.organizationId) {
          await seatAllowanceService?.assertCanAddUser(actor.organizationId)
        }
        return send(
          201,
          await container.commands.inviteMember(
            actor,
            {
              organizationId: organizationInvitationsMatch[1],
              workspaceId: payload.workspaceId,
              email: payload.email,
              fullName: payload.fullName,
              role: payload.role,
              idempotencyKey: payload.idempotencyKey,
            },
            context
          )
        )
      }
      if (organizationInvitationsMatch && method === "GET") {
        return send(
          200,
          await container.queries.listOrganizationInvitations(
            actor,
            organizationInvitationsMatch[1],
            {
              page: parsePage(url.searchParams.get("page"), 1),
              pageSize: Math.min(parsePage(url.searchParams.get("pageSize"), 20), 100),
              status:
                (url.searchParams.get("status") as
                  | "pending"
                  | "accepted"
                  | "declined"
                  | "canceled"
                  | "expired"
                  | null) ?? undefined,
            }
          )
        )
      }

      const organizationArchiveMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/archive$/)
      if (method === "POST" && organizationArchiveMatch) {
        return send(
          200,
          await container.commands.archiveOrganization(
            actor,
            { organizationId: organizationArchiveMatch[1] },
            context
          )
        )
      }

      const organizationRestoreMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/restore$/)
      if (method === "POST" && organizationRestoreMatch) {
        return send(
          200,
          await container.commands.restoreOrganization(
            actor,
            { organizationId: organizationRestoreMatch[1] },
            context
          )
        )
      }

      const organizationDeleteMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/delete$/)
      if (method === "POST" && organizationDeleteMatch) {
        return send(
          200,
          await container.commands.deleteOrganization(
            actor,
            { organizationId: organizationDeleteMatch[1] },
            context
          )
        )
      }

      const organizationItemMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)$/)
      if (organizationItemMatch && method === "GET") {
        return send(200, await container.queries.getOrganization(actor, organizationItemMatch[1]))
      }
      if (organizationItemMatch && method === "PATCH") {
        return send(
          200,
          await container.commands.updateOrganization(
            actor,
            organizationItemMatch[1],
            updateOrganizationSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      const organizationConnectedPlatformsMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/connected-platforms$/
      )
      if (organizationConnectedPlatformsMatch && method === "GET") {
        if (!container.infrastructure.database) {
          return send(503, {
            code: "ORGANIZATION_CONNECTED_PLATFORMS_UNAVAILABLE",
            message: "Unavailable in memory mode.",
          })
        }
        // Verifies actor membership in the requested org (throws forbidden/not-found), same
        // check GET /v1/organizations/:id itself already relies on.
        await container.queries.getOrganization(actor, organizationConnectedPlatformsMatch[1])
        const [platforms, members] = await Promise.all([
          countConnectedPlatforms(
            container.infrastructure.database,
            organizationConnectedPlatformsMatch[1],
            actor.workspaceId ?? null
          ),
          container.queries.listOrganizationMembers(actor, organizationConnectedPlatformsMatch[1]),
        ])
        // userCount rides along on this same response rather than needing a separate frontend
        // call/service chain -- the Settings page needs both numbers together and nothing else
        // in this codebase currently exposes a lighter-weight member *count* than the full
        // member list this already fetches.
        return send(200, { ...platforms, userCount: members.members.length })
      }

      const organizationLogoMatch = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/logo$/)
      if (organizationLogoMatch && method === "POST") {
        if (!container.infrastructure.objectStorage) {
          return send(503, {
            code: "ORGANIZATION_LOGO_UPLOAD_UNAVAILABLE",
            message: "Logo uploads are not available right now.",
          })
        }

        const organizationId = organizationLogoMatch[1]
        const payload = uploadOrganizationLogoSchema.parse(await readJsonBody(request))
        const buffer = Buffer.from(payload.dataBase64, "base64")
        const MAX_LOGO_BYTES = 3 * 1024 * 1024
        if (buffer.length === 0 || buffer.length > MAX_LOGO_BYTES) {
          throw ERRORS.validation({ logo: "Image must be between 1 byte and 3MB." })
        }

        // requireOrganizationWriteAccess (write-access check + audit log) already lives inside
        // updateOrganization below -- this route deliberately doesn't duplicate that check, it
        // just uploads the file and then delegates the actual organization mutation to the
        // existing, already-tested command, exactly like uploadAvatar does for user avatars but
        // reusing updateOrganization instead of introducing a second organization-mutating
        // command.
        const extension =
          payload.contentType.split("/")[1] === "jpeg" ? "jpg" : payload.contentType.split("/")[1]
        const key = `org-logos/${organizationId}/${randomUUID()}.${extension}`
        const logoUrl = await container.infrastructure.objectStorage.uploadPublicObject({
          key,
          body: buffer,
          contentType: payload.contentType,
        })

        return send(
          200,
          await container.commands.updateOrganization(actor, organizationId, { logoUrl }, context)
        )
      }

      // Cross-tenant, platform-admin only -- must be checked before the org-scoped
      // subscription-requests routes below, since this segment isn't an organizationId.
      if (url.pathname === "/v1/subscription-requests" && method === "GET") {
        const status = url.searchParams.get("status") as "pending" | "approved" | "rejected" | null
        return send(
          200,
          await container.queries.listSubscriptionActivationRequests(
            actor,
            status ? { status } : {}
          )
        )
      }

      const subscriptionRequestActionMatch = url.pathname.match(
        /^\/v1\/subscription-requests\/([^/]+)\/(approve|reject)$/
      )
      if (subscriptionRequestActionMatch && method === "POST") {
        requirePlatformPermission(actor, "requests:manage")
        const requestId = subscriptionRequestActionMatch[1]
        const action = subscriptionRequestActionMatch[2]
        const decided =
          action === "approve"
            ? await container.commands.approveSubscriptionActivationRequest(
                actor,
                requestId,
                context
              )
            : await container.commands.rejectSubscriptionActivationRequest(
                actor,
                requestId,
                rejectSubscriptionActivationRequestSchema.parse(await readJsonBody(request)),
                context
              )
        // Tells the customer's owners/admins how their activation request went.
        if (container.infrastructure.database) {
          await notify(container.infrastructure.database, {
            organizationId: decided.organizationId,
            type: action === "approve" ? "activation_approved" : "activation_rejected",
            audience: "admin",
            params: {
              application: decided.application,
              packageName: decided.packageName,
              reason: decided.rejectionReason,
            },
            link: "/marketplace",
            dedupeKey: `activation:${decided.id}`,
          })
          // A paid bank transfer wins the account's CRM lead.
          if (action === "approve") {
            await crmPaymentReceived(container.infrastructure.database, {
              organizationId: decided.organizationId,
              amountHalalas: decided.priceHalalas ?? 0,
              application: decided.application,
            })
          }
        }
        return send(200, decided)
      }

      const organizationSubscriptionRequestsMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/subscription-requests$/
      )
      if (organizationSubscriptionRequestsMatch && method === "GET") {
        return send(
          200,
          await container.queries.listMyOrganizationSubscriptionRequests(
            actor,
            organizationSubscriptionRequestsMatch[1]
          )
        )
      }
      if (organizationSubscriptionRequestsMatch && method === "POST") {
        if (!container.infrastructure.objectStorage) {
          return send(503, {
            code: "SUBSCRIPTION_REQUEST_ATTACHMENT_UNAVAILABLE",
            message: "Attachment uploads are not available right now.",
          })
        }
        const organizationId = organizationSubscriptionRequestsMatch[1]
        const payload = requestApplicationActivationSchema.parse(await readJsonBody(request))
        if (!pricingService) {
          return send(503, {
            code: "PRICING_UNAVAILABLE",
            message: "Pricing is unavailable in memory mode.",
          })
        }
        // Priced now, against current pricing; the request keeps this snapshot for approval.
        const purchase = await pricingService.resolvePurchase({
          application: payload.application,
          packageId: payload.packageId,
          interval: payload.interval,
          organizationId,
        })
        await pricingService.assertPurchaseAllowed(organizationId, purchase)
        // A package sold per user is paid by card, where the team's size is chosen: a transfer
        // request carries no number of users.
        if (purchase.seats !== null) {
          throw ERRORS.conflict(
            "PACKAGE_NOT_PURCHASABLE",
            "This package is paid by card -- choose the number of users at checkout."
          )
        }
        const buffer = Buffer.from(payload.attachmentDataBase64, "base64")
        const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
        if (buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
          throw ERRORS.validation({
            attachment: "The receipt must be between 1 byte and 5MB.",
          })
        }
        const extension =
          payload.attachmentContentType === "application/pdf"
            ? "pdf"
            : payload.attachmentContentType.split("/")[1] === "jpeg"
              ? "jpg"
              : payload.attachmentContentType.split("/")[1]
        const key = `subscription-receipts/${organizationId}/${randomUUID()}.${extension}`
        const attachmentUrl = await container.infrastructure.objectStorage.uploadPublicObject({
          key,
          body: buffer,
          contentType: payload.attachmentContentType,
        })
        return send(
          201,
          await container.commands.requestApplicationActivation(
            actor,
            organizationId,
            {
              application: payload.application,
              planTier: purchase.package.legacyPlanTier,
              package: { id: purchase.package.id, name: purchase.package.name },
              billingInterval: purchase.interval,
              priceHalalas: purchase.amountHalalas,
              attachmentUrl,
              attachmentContentType: payload.attachmentContentType,
            },
            context
          )
        )
      }

      // Self-serve Moyasar checkout for starter/growth/pro -- the real-payment alternative to the
      // manual bank-transfer-receipt flow above. Same "settings:edit" permission as
      // requestApplicationActivation, since starting a checkout is "editing this organization's
      // subscription," just via a different payment rail.
      if (url.pathname === "/v1/billing/moyasar/checkout" && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        return send(
          201,
          await moyasarBillingService.createCheckoutIntent(
            actor,
            createCheckoutIntentSchema.parse(await readJsonBody(request))
          )
        )
      }

      // One of Madar Admin's offers (pricing/offers.ts), priced from the offer.
      if (url.pathname === "/v1/billing/moyasar/offer-checkout" && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        return send(
          201,
          await moyasarBillingService.createOfferCheckout(
            actor,
            createOfferCheckoutSchema.parse(await readJsonBody(request))
          )
        )
      }

      // A period of a paid add-on (subscriptions/addons.ts), e.g. the WhatsApp daily report's
      // paid plan.
      if (url.pathname === "/v1/billing/moyasar/addon-checkout" && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        return send(
          201,
          await moyasarBillingService.createAddonCheckout(
            actor,
            createAddonCheckoutSchema.parse(await readJsonBody(request))
          )
        )
      }

      // The paid add-ons, their prices, and the organization's own while they run.
      if (url.pathname === "/v1/addons" && method === "GET") {
        if (!container.infrastructure.database) return send(200, { items: [] })
        return send(200, {
          items: await new AddonsService(container.infrastructure.database).overview(
            actor.organizationId
          ),
        })
      }

      // Users added to the running per-user subscription (see subscriptions/seats.ts).
      if (url.pathname === "/v1/billing/moyasar/seats/checkout" && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        return send(
          201,
          await moyasarBillingService.createSeatCheckout(
            actor,
            createSeatCheckoutSchema.parse(await readJsonBody(request))
          )
        )
      }

      // Branches added to the running POS / Madar Complete subscription (see subscriptions/branches.ts).
      if (url.pathname === "/v1/billing/moyasar/branches/checkout" && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        return send(
          201,
          await moyasarBillingService.createBranchCheckout(
            actor,
            createBranchCheckoutSchema.parse(await readJsonBody(request))
          )
        )
      }

      const moyasarCheckoutConfirmMatch = url.pathname.match(
        /^\/v1\/billing\/moyasar\/checkout\/([^/]+)\/confirm$/
      )
      if (moyasarCheckoutConfirmMatch && method === "POST") {
        if (!moyasarBillingService) {
          return send(503, {
            code: "MOYASAR_BILLING_UNAVAILABLE",
            message: "Moyasar billing is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("settings:edit")) {
          throw ERRORS.forbidden()
        }
        const { moyasarPaymentId } = confirmCheckoutSchema.parse(await readJsonBody(request))
        return send(
          200,
          await moyasarBillingService.confirmCheckout(actor, {
            checkoutId: moyasarCheckoutConfirmMatch[1],
            moyasarPaymentId,
          })
        )
      }

      const freeActivationMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/free-activations$/
      )
      if (freeActivationMatch && method === "POST") {
        const { application } = activateFreeApplicationSchema.parse(await readJsonBody(request))
        const pricing = pricingService
          ? (await pricingService.getCatalog({ includeInactive: false })).find(
              (entry) => entry.application === application
            )
          : undefined
        if (!pricing || !pricing.visible || pricing.mode !== "free" || !pricing.freeDays) {
          throw ERRORS.conflict("APPLICATION_NOT_FREE", "This application isn't free right now.")
        }
        return send(
          201,
          await container.commands.activateFreeApplication(
            actor,
            freeActivationMatch[1],
            { application, freeDays: pricing.freeDays },
            context
          )
        )
      }

      const applicationTrialMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/application-trials$/
      )
      if (applicationTrialMatch && method === "POST") {
        const payload = startApplicationTrialSchema.parse(await readJsonBody(request))
        if (
          pricingService &&
          payload.application !== "madarApps" &&
          !(await pricingService.isVisible(payload.application))
        ) {
          throw ERRORS.conflict(
            "APPLICATION_UNAVAILABLE",
            "This application isn't available right now."
          )
        }
        return send(
          201,
          await container.commands.startApplicationTrial(
            actor,
            applicationTrialMatch[1],
            payload,
            context
          )
        )
      }

      const memberActionMatch = url.pathname.match(
        /^\/v1\/organizations\/([^/]+)\/members\/([^/]+)\/(suspend|reactivate|remove|transfer-ownership|roles|custom-role|module-access|profile|identity|avatar|password-reset)$/
      )
      if (memberActionMatch && method === "POST") {
        const organizationId = memberActionMatch[1]
        const memberUserId = memberActionMatch[2]
        const action = memberActionMatch[3]
        if (action === "suspend") {
          return send(
            200,
            await container.commands.suspendMember(
              actor,
              {
                organizationId,
                memberUserId,
                reason: suspendMemberSchema.parse(await readJsonBody(request)).reason,
              },
              context
            )
          )
        }
        if (action === "reactivate") {
          if (organizationId === actor.organizationId) {
            await seatAllowanceService?.assertCanReactivate(organizationId, memberUserId)
          }
          return send(
            200,
            await container.commands.reactivateMember(
              actor,
              { organizationId, memberUserId },
              context
            )
          )
        }
        if (action === "remove") {
          return send(
            200,
            await container.commands.removeMember(
              actor,
              {
                organizationId,
                memberUserId,
                reason: removeMemberSchema.parse(await readJsonBody(request)).reason,
              },
              context
            )
          )
        }
        if (action === "transfer-ownership") {
          return send(
            200,
            await container.commands.transferOwnership(
              actor,
              {
                organizationId,
                newOwnerUserId: memberUserId,
              },
              context
            )
          )
        }
        if (action === "roles") {
          return send(
            200,
            await container.commands.assignMemberRole(
              actor,
              {
                organizationId,
                memberUserId,
                role: assignRoleSchema.parse(await readJsonBody(request)).role,
              },
              context
            )
          )
        }
        if (action === "custom-role") {
          const { customRoleId } = assignCustomRoleSchema.parse(await readJsonBody(request))
          // Assigning a custom role needs the plan; taking one off never does.
          if (customRoleId) await packageEntitlements?.require(organizationId, "customRoles")
          return send(
            200,
            await container.commands.assignMemberCustomRole(
              actor,
              { organizationId, memberUserId, customRoleId },
              context
            )
          )
        }
        if (action === "module-access") {
          // Cutting a member off from every module (or giving access back) is basic member
          // management -- every plan can, unlike custom roles.
          const { revoked } = setMemberModuleAccessSchema.parse(await readJsonBody(request))
          return send(
            200,
            await container.commands.setMemberModuleAccess(
              actor,
              { organizationId, memberUserId, revoked },
              context
            )
          )
        }
        if (action === "profile") {
          const profilePayload = updateMemberProfileSchema.parse(await readJsonBody(request))
          return send(
            200,
            await container.commands.updateMemberProfile(
              actor,
              {
                organizationId,
                memberUserId,
                workspaceId: profilePayload.workspaceId,
                profile: profilePayload.profile,
              },
              context
            )
          )
        }
        if (action === "identity") {
          const identityPayload = updateMemberIdentitySchema.parse(await readJsonBody(request))
          return send(
            200,
            await container.commands.updateMemberIdentity(
              actor,
              { organizationId, memberUserId, fullName: identityPayload.fullName },
              context
            )
          )
        }
        if (action === "avatar") {
          const avatarPayload = uploadMemberAvatarSchema.parse(await readJsonBody(request))
          return send(
            200,
            await container.commands.uploadMemberAvatar(
              actor,
              {
                organizationId,
                memberUserId,
                contentType: avatarPayload.contentType,
                dataBase64: avatarPayload.dataBase64,
              },
              context
            )
          )
        }
        if (action === "password-reset") {
          return send(
            200,
            await container.commands.sendMemberPasswordReset(
              actor,
              { organizationId, memberUserId },
              context
            )
          )
        }
      }

      if (method === "POST" && url.pathname === "/v1/workspaces") {
        const payload = createWorkspaceSchema.parse(await readJsonBody(request))
        // Every package includes one branch; more are an add-on (subscriptions/branches.ts).
        await branchAllowanceService?.assertCanAddBranch(payload.organizationId)
        return send(201, await container.commands.createWorkspace(actor, payload, context))
      }

      // How many users the subscription covers, how many it has, and what one more costs.
      if (method === "GET" && url.pathname === "/v1/seats/allowance") {
        if (!seatAllowanceService) {
          return send(200, {
            enforced: false,
            used: 0,
            members: 0,
            invitations: 0,
            seats: null,
            subscription: null,
            seatPriceHalalas: null,
            discountPercent: 0,
            canBuySeats: false,
            proratedHalalasPerSeat: null,
          })
        }
        const allowance = await seatAllowanceService.get(actor.organizationId)
        // ?add=N: what adding that many users costs right now.
        const adding = Math.floor(Number(url.searchParams.get("add")))
        const quote =
          Number.isFinite(adding) && adding >= 1 && adding <= 500
            ? await seatAllowanceService.quoteMore(actor.organizationId, adding).catch(() => null)
            : null
        return send(200, {
          ...allowance,
          add: quote
            ? {
                count: adding,
                amountHalalas: quote.amountHalalas,
                periodHalalas: quote.periodHalalas,
              }
            : null,
        })
      }

      // How many branches the subscription allows, how many are in use, and what one more costs.
      if (method === "GET" && url.pathname === "/v1/branches/allowance") {
        if (!branchAllowanceService) {
          return send(200, {
            enforced: false,
            used: 0,
            allowed: null,
            subscription: null,
            extraBranchPriceHalalas: null,
            canBuyBranches: false,
            proratedHalalasPerBranch: null,
          })
        }
        return send(200, await branchAllowanceService.get(actor.organizationId))
      }

      if (method === "GET" && url.pathname === "/v1/workspaces") {
        return send(200, { items: await container.queries.listWorkspaces(actor) })
      }

      if (method === "POST" && url.pathname === "/v1/workspaces/switch") {
        return send(
          200,
          await container.commands.switchWorkspace(
            actor,
            switchWorkspaceSchema.parse(await readJsonBody(request)),
            context
          )
        )
      }

      const workspaceArchiveMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/archive$/)
      if (method === "POST" && workspaceArchiveMatch) {
        const result = await container.commands.archiveWorkspace(
          actor,
          { workspaceId: workspaceArchiveMatch[1] },
          context
        )
        // archiveWorkspace already verified membership/authorization for this
        // workspace's organization -- scope the cascade actor to it, since it
        // may differ from the actor's active session organization.
        const archiveCascadeActor = { ...actor, organizationId: result.organizationId }
        await runConnectionCascade(() =>
          googleOAuthService?.pauseConnectionsForWorkspace(
            archiveCascadeActor,
            workspaceArchiveMatch[1]
          )
        )
        for (const provider of container.infrastructure.integrations?.list() ?? []) {
          await runConnectionCascade(() =>
            provider.pauseAllForWorkspace?.(archiveCascadeActor, workspaceArchiveMatch[1])
          )
        }
        return send(200, result)
      }

      const workspaceRestoreMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/restore$/)
      if (method === "POST" && workspaceRestoreMatch) {
        await branchAllowanceService?.assertCanReactivate(workspaceRestoreMatch[1])
        const result = await container.commands.restoreWorkspace(
          actor,
          { workspaceId: workspaceRestoreMatch[1] },
          context
        )
        const restoreCascadeActor = { ...actor, organizationId: result.organizationId }
        await runConnectionCascade(() =>
          googleOAuthService?.resumeConnectionsForWorkspace(
            restoreCascadeActor,
            workspaceRestoreMatch[1]
          )
        )
        for (const provider of container.infrastructure.integrations?.list() ?? []) {
          await runConnectionCascade(() =>
            provider.resumeAllForWorkspace?.(restoreCascadeActor, workspaceRestoreMatch[1])
          )
        }
        return send(200, result)
      }

      const workspaceMembersMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)\/members$/)
      if (method === "GET" && workspaceMembersMatch) {
        return send(
          200,
          await container.queries.listWorkspaceMembers(actor, workspaceMembersMatch[1])
        )
      }

      const workspaceItemMatch = url.pathname.match(/^\/v1\/workspaces\/([^/]+)$/)
      if (workspaceItemMatch && method === "GET") {
        return send(200, await container.queries.getWorkspace(actor, workspaceItemMatch[1]))
      }
      if (workspaceItemMatch && method === "PATCH") {
        const payload = updateWorkspaceSchema.parse(await readJsonBody(request))
        if (payload.status === "active") {
          await branchAllowanceService?.assertCanReactivate(workspaceItemMatch[1])
        }
        return send(
          200,
          await container.commands.updateWorkspace(actor, workspaceItemMatch[1], payload, context)
        )
      }

      if (url.pathname === "/v1/pos/payment-methods") {
        if (!posPaymentMethodsService) {
          return send(503, {
            code: "POS_PAYMENT_METHODS_UNAVAILABLE",
            message: "Payment methods are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, {
            items: await posPaymentMethodsService.list(actor.organizationId, actor.workspaceId),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = customPaymentMethodSchema.parse(await readJsonBody(request))
          return send(201, {
            items: await posPaymentMethodsService.createCustom({
              organizationId: actor.organizationId,
              workspaceId: actor.workspaceId,
              updatedBy: actor.userId,
              method: payload,
            }),
          })
        }
      }

      const paymentMethodMatch = url.pathname.match(/^\/v1\/pos\/payment-methods\/([^/]+)$/)
      if (paymentMethodMatch && (method === "PATCH" || method === "DELETE")) {
        if (!posPaymentMethodsService) {
          return send(503, {
            code: "POS_PAYMENT_METHODS_UNAVAILABLE",
            message: "Payment methods are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        if (method === "DELETE") {
          await posPaymentMethodsService.deleteCustom(actor.organizationId, paymentMethodMatch[1])
          return send(204, null)
        }

        const payload = paymentMethodUpdateSchema.parse(await readJsonBody(request))
        return send(200, {
          items: await posPaymentMethodsService.save({
            organizationId: actor.organizationId,
            workspaceId: actor.workspaceId,
            updatedBy: actor.userId,
            code: paymentMethodMatch[1],
            update: payload,
          }),
        })
      }

      // A small reusable library of formatted sale notes -- see saved-notes-service.ts. Gated the
      // same as payment methods above (pos:view to read/pick, pos:manage to maintain the library).
      if (url.pathname === "/v1/pos/saved-notes") {
        if (!posSavedNotesService) {
          return send(503, {
            code: "POS_SAVED_NOTES_UNAVAILABLE",
            message: "Saved notes are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, { items: await posSavedNotesService.list(actor.organizationId) })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = createSavedNoteSchema.parse(await readJsonBody(request))
          return send(201, await posSavedNotesService.create(actor.organizationId, payload))
        }
      }

      // Checked before the /v1/pos/saved-notes/:id PATCH/DELETE block below, same defensive
      // ordering as other "named action, not an :id" routes in this file -- "clear-default" must
      // never be read as a saved note id.
      if (method === "POST" && url.pathname === "/v1/pos/saved-notes/clear-default") {
        if (!posSavedNotesService) {
          return send(503, {
            code: "POS_SAVED_NOTES_UNAVAILABLE",
            message: "Saved notes are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        await posSavedNotesService.clearDefault(actor.organizationId)
        return send(200, { ok: true })
      }

      const savedNoteItemMatch = url.pathname.match(/^\/v1\/pos\/saved-notes\/([^/]+)$/)
      if (savedNoteItemMatch) {
        if (!posSavedNotesService) {
          return send(503, {
            code: "POS_SAVED_NOTES_UNAVAILABLE",
            message: "Saved notes are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        if (method === "PATCH") {
          const payload = updateSavedNoteSchema.parse(await readJsonBody(request))
          return send(
            200,
            await posSavedNotesService.update(actor.organizationId, savedNoteItemMatch[1], payload)
          )
        }

        if (method === "DELETE") {
          await posSavedNotesService.delete(actor.organizationId, savedNoteItemMatch[1])
          return send(200, { ok: true })
        }
      }

      if (url.pathname === "/v1/pos/devices") {
        if (!posDevicesService) {
          return send(503, {
            code: "POS_DEVICES_UNAVAILABLE",
            message: "Point-of-sale devices are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, {
            items: await posDevicesService.list(actor.organizationId, actor.workspaceId),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = posDeviceSchema.parse(await readJsonBody(request))
          return send(
            201,
            await posDevicesService.create({
              organizationId: actor.organizationId,
              workspaceId: actor.workspaceId,
              createdBy: actor.userId,
              device: payload,
            })
          )
        }
      }

      if (url.pathname === "/v1/pos/settings") {
        if (!posSettingsService) {
          return send(503, {
            code: "POS_SETTINGS_UNAVAILABLE",
            message: "Point-of-sale settings are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, await posSettingsService.get(actor.organizationId, actor.workspaceId))
        }

        if (method === "PUT") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = posSettingsUpdateSchema.parse(await readJsonBody(request))
          return send(
            200,
            await posSettingsService.update(
              actor.organizationId,
              actor.workspaceId,
              actor.userId,
              payload
            )
          )
        }
      }

      // Checked before the /:id match below so "counts-by-workspace" is never read as a device id.
      if (method === "GET" && url.pathname === "/v1/pos/devices/counts-by-workspace") {
        if (!posDevicesService) {
          return send(503, {
            code: "POS_DEVICES_UNAVAILABLE",
            message: "Point-of-sale devices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()

        return send(200, {
          counts: await posDevicesService.countByWorkspace(actor.organizationId),
        })
      }

      const posDeviceMatch = url.pathname.match(/^\/v1\/pos\/devices\/([^/]+)$/)
      if (posDeviceMatch && method === "GET") {
        if (!posDevicesService) {
          return send(503, {
            code: "POS_DEVICES_UNAVAILABLE",
            message: "Point-of-sale devices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()

        return send(200, await posDevicesService.getById(actor.organizationId, posDeviceMatch[1]))
      }

      if (posDeviceMatch && (method === "PATCH" || method === "DELETE")) {
        if (!posDevicesService) {
          return send(503, {
            code: "POS_DEVICES_UNAVAILABLE",
            message: "Point-of-sale devices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        if (method === "DELETE") {
          await posDevicesService.delete(actor.organizationId, posDeviceMatch[1])
          return send(204, null)
        }

        const payload = posDeviceSchema.parse(await readJsonBody(request))
        return send(
          200,
          await posDevicesService.update({
            organizationId: actor.organizationId,
            id: posDeviceMatch[1],
            device: payload,
          })
        )
      }

      if (url.pathname === "/v1/pos/shifts") {
        if (!posShiftsService) {
          return send(503, {
            code: "POS_SHIFTS_UNAVAILABLE",
            message: "Point-of-sale shifts are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          // Every branch, not just the caller's current workspace -- a manager reviewing history
          // needs the whole organization's shifts, the same reasoning devices' countByWorkspace
          // already applies.
          return send(200, { items: await posShiftsService.list(actor.organizationId, null) })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = openShiftSchema.parse(await readJsonBody(request))
          return send(
            201,
            await posShiftsService.open({
              organizationId: actor.organizationId,
              workspaceId: payload.workspaceId,
              cashierUserId: payload.cashierUserId,
              openedBy: actor.userId,
              openingCashAmount: payload.openingCashAmount,
              openingNotes: payload.openingNotes,
            })
          )
        }
      }

      // Checked before a generic /:id match would exist, the same way counts-by-workspace is
      // checked before the device /:id route -- "close" must never be read as a shift id.
      const shiftCloseMatch = url.pathname.match(/^\/v1\/pos\/shifts\/([^/]+)\/close$/)
      if (shiftCloseMatch && method === "PATCH") {
        if (!posShiftsService) {
          return send(503, {
            code: "POS_SHIFTS_UNAVAILABLE",
            message: "Point-of-sale shifts are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        const payload = closeShiftSchema.parse(await readJsonBody(request))
        return send(
          200,
          await posShiftsService.close({
            organizationId: actor.organizationId,
            id: shiftCloseMatch[1],
            closedBy: actor.userId,
            closingCashAmount: payload.closingCashAmount,
            closingNotes: payload.closingNotes,
          })
        )
      }

      const shiftCashMovementsMatch = url.pathname.match(
        /^\/v1\/pos\/shifts\/([^/]+)\/cash-movements$/
      )
      if (shiftCashMovementsMatch) {
        if (!posShiftsService) {
          return send(503, {
            code: "POS_SHIFTS_UNAVAILABLE",
            message: "Point-of-sale shifts are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, {
            items: await posShiftsService.listCashMovements(
              actor.organizationId,
              shiftCashMovementsMatch[1]
            ),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          // Cash movements come with the نمو / احترافي plans (opening/closing shifts doesn't).
          await packageEntitlements?.require(actor.organizationId, "shiftCash")
          const payload = recordCashMovementSchema.parse(await readJsonBody(request))
          return send(
            201,
            await posShiftsService.recordCashMovement({
              organizationId: actor.organizationId,
              shiftId: shiftCashMovementsMatch[1],
              type: payload.type,
              amount: payload.amount,
              note: payload.note,
              createdBy: actor.userId,
            })
          )
        }
      }

      // Checked before the plain /v1/pos/shifts/:id match below so "detail" is never read as a
      // shift id, the same defensive ordering devices' counts-by-workspace already uses.
      const shiftDetailMatch = url.pathname.match(/^\/v1\/pos\/shifts\/([^/]+)\/detail$/)
      if (shiftDetailMatch && method === "GET") {
        if (!posShiftsService) {
          return send(503, {
            code: "POS_SHIFTS_UNAVAILABLE",
            message: "Point-of-sale shifts are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        // The detailed shift report comes with the نمو / احترافي plans.
        await packageEntitlements?.require(actor.organizationId, "shiftCash")

        return send(
          200,
          await posShiftsService.getDetail(actor.organizationId, shiftDetailMatch[1])
        )
      }

      const shiftByIdMatch = url.pathname.match(/^\/v1\/pos\/shifts\/([^/]+)$/)
      if (shiftByIdMatch && method === "GET") {
        if (!posShiftsService) {
          return send(503, {
            code: "POS_SHIFTS_UNAVAILABLE",
            message: "Point-of-sale shifts are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()

        return send(200, await posShiftsService.getById(actor.organizationId, shiftByIdMatch[1]))
      }

      // Checked before the /v1/pos/invoices GET/POST block below so "summary" is never read as
      // an invoice id, the same defensive ordering devices' counts-by-workspace already uses.
      if (method === "GET" && url.pathname === "/v1/pos/invoices/summary") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()

        return send(
          200,
          await posInvoicesService.summary(actor.organizationId, {
            workspaceId: url.searchParams.get("workspaceId"),
            status: url.searchParams.get("status") as InvoiceStatus | null,
            paymentMethodCode: url.searchParams.get("paymentMethodCode"),
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            channel: url.searchParams.get("channel") as "online" | "offline" | null,
          })
        )
      }

      // What the items in a cart come to, by the sale's own arithmetic, saving nothing -- the
      // mobile cashier shows this total and pays exactly it.
      if (method === "POST" && url.pathname === "/v1/pos/invoices/quote") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        const payload = quoteInvoiceSchema.parse(await readJsonBody(request))
        return send(
          200,
          await posInvoicesService.quote({
            organizationId: actor.organizationId,
            workspaceId: actor.workspaceId,
            discountAmount: payload.discountAmount,
            items: payload.items,
          })
        )
      }

      if (url.pathname === "/v1/pos/invoices") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, {
            items: await posInvoicesService.list(actor.organizationId, {
              workspaceId: url.searchParams.get("workspaceId"),
              status: url.searchParams.get("status") as InvoiceStatus | null,
              paymentMethodCode: url.searchParams.get("paymentMethodCode"),
              from: url.searchParams.get("from"),
              to: url.searchParams.get("to"),
              search: url.searchParams.get("search"),
              channel: url.searchParams.get("channel") as "online" | "offline" | null,
            }),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = createInvoiceSchema.parse(await readJsonBody(request))
          return send(
            201,
            await posInvoicesService.create({
              organizationId: actor.organizationId,
              workspaceId: actor.workspaceId,
              cashierUserId: actor.userId,
              customerName: payload.customerName,
              customerPhone: payload.customerPhone,
              customerId: payload.customerId,
              salesPersonUserId: payload.salesPersonUserId,
              payments: payload.payments,
              discountAmount: payload.discountAmount,
              notes: payload.notes,
              notesLines: payload.notesLines,
              items: payload.items,
              idempotencyKey: payload.idempotencyKey,
              loyaltyReward: payload.loyaltyReward ?? null,
            })
          )
        }
      }

      const invoiceStatusMatch = url.pathname.match(/^\/v1\/pos\/invoices\/([^/]+)\/status$/)
      if (invoiceStatusMatch && method === "PATCH") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        const payload = invoiceStatusSchema.parse(await readJsonBody(request))
        return send(
          200,
          await posInvoicesService.setStatus(
            actor.organizationId,
            invoiceStatusMatch[1],
            payload.status,
            actor.userId
          )
        )
      }

      // Checked before the /v1/pos/invoices/:id/returns POST block below, same defensive
      // ordering as "summary" above -- "returns" must never be read as an invoice id.
      if (method === "GET" && url.pathname === "/v1/pos/invoices/returns") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()

        return send(200, {
          items: await posInvoicesService.listReturns(actor.organizationId, {
            workspaceId: url.searchParams.get("workspaceId"),
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
          }),
        })
      }

      // Cashier exchanges: the list behind the exchanges page (before the :id routes, like
      // "returns" above), and making one from a sale.
      if (method === "GET" && url.pathname === "/v1/pos/invoices/exchanges") {
        if (!posInvoicesService) {
          return send(503, { code: "POS_INVOICES_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        return send(200, {
          items: await posInvoicesService.listExchanges(actor.organizationId, {
            workspaceId: url.searchParams.get("workspaceId"),
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
          }),
        })
      }
      const invoiceExchangeMatch = url.pathname.match(/^\/v1\/pos\/invoices\/([^/]+)\/exchanges$/)
      if (invoiceExchangeMatch && method === "POST") {
        if (!posInvoicesService) {
          return send(503, { code: "POS_INVOICES_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
        const payload = createInvoiceExchangeSchema.parse(await readJsonBody(request))
        return send(
          201,
          await posInvoicesService.createExchange({
            organizationId: actor.organizationId,
            invoiceId: invoiceExchangeMatch[1],
            workspaceId: actor.workspaceId ?? null,
            cashierUserId: actor.userId,
            ...payload,
          })
        )
      }

      const invoiceReturnsMatch = url.pathname.match(/^\/v1\/pos\/invoices\/([^/]+)\/returns$/)
      if (invoiceReturnsMatch && method === "POST") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        const payload = createInvoiceReturnSchema.parse(await readJsonBody(request))
        return send(
          201,
          await posInvoicesService.createReturn(
            actor.organizationId,
            invoiceReturnsMatch[1],
            {
              items: payload.items,
              payments: payload.payments,
              notes: payload.notes,
              reason: payload.reason ?? null,
            },
            actor.userId
          )
        )
      }

      // Promotions app: the cashier's automatic discounts. GET /v1/pos/promotions is what the
      // cashier caches and applies (anyone who can sell); managing them takes pos:manage. Every
      // route also needs the Promotions subscription (promotions/guards.ts).
      if (method === "GET" && url.pathname === "/v1/pos/promotions") {
        if (!promotionsService) {
          return send(503, { code: "PROMOTIONS_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        return send(200, {
          items: await promotionsService.listForCashier(actor.organizationId, actor.workspaceId),
        })
      }

      if (url.pathname === "/v1/promotions") {
        if (!promotionsService) {
          return send(503, { code: "PROMOTIONS_UNAVAILABLE", message: "Unavailable." })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          return send(200, { items: await promotionsService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = promotionSchema.parse(await readJsonBody(request))
          return send(
            201,
            await promotionsService.create(actor.organizationId, actor.userId, payload)
          )
        }
      }

      const promotionMatch = url.pathname.match(/^\/v1\/promotions\/([^/]+)$/)
      if (promotionMatch && (method === "PUT" || method === "DELETE")) {
        if (!promotionsService) {
          return send(503, { code: "PROMOTIONS_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
        if (method === "DELETE") {
          await promotionsService.remove(actor.organizationId, promotionMatch[1])
          return send(204, null)
        }
        const payload = promotionSchema.parse(await readJsonBody(request))
        return send(
          200,
          await promotionsService.update(actor.organizationId, promotionMatch[1], payload)
        )
      }

      // Who a sale can be credited to in the cashier: the branch's active members.
      if (method === "GET" && url.pathname === "/v1/pos/sales-people") {
        if (!posInvoicesService) {
          return send(503, { code: "POS_INVOICES_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        return send(200, {
          items: await posInvoicesService.listSalesPeople(actor.organizationId, actor.workspaceId),
        })
      }

      // The sale's receipt to the customer on WhatsApp, as a PDF -- see whatsapp/invoice-sender.ts.
      // Anyone who can see the invoice can send it; GET lists what was sent and its status.
      // The sale shared from the merchant's own WhatsApp: the customer's number and a ready message
      // with a link to the invoice PDF (whatsapp/invoice-links.ts) -- the app opens WhatsApp with it.
      const invoiceWhatsAppLinkMatch = url.pathname.match(
        /^\/v1\/pos\/invoices\/([^/]+)\/whatsapp-link$/
      )
      if (invoiceWhatsAppLinkMatch && method === "GET") {
        if (!posInvoicesService) {
          return send(503, { code: "POS_INVOICES_UNAVAILABLE", message: "Unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        const invoice = await posInvoicesService.get(
          actor.organizationId,
          invoiceWhatsAppLinkMatch[1]
        )
        if (!invoice) return send(404, { code: "POS_INVOICE_NOT_FOUND", message: "Not found." })
        return send(200, invoiceWhatsAppLink(invoice, appUrl))
      }

      const invoiceWhatsAppMatch = url.pathname.match(/^\/v1\/pos\/invoices\/([^/]+)\/whatsapp$/)
      if (invoiceWhatsAppMatch && (method === "GET" || method === "POST")) {
        if (!whatsAppInvoiceSender) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
        if (method === "GET") {
          return send(200, {
            items: await whatsAppInvoiceSender.listSends(
              actor.organizationId,
              invoiceWhatsAppMatch[1]
            ),
          })
        }
        const { phone } = sendInvoiceWhatsAppSchema.parse(await readJsonBody(request))
        return send(
          201,
          await whatsAppInvoiceSender.sendInvoice({
            organizationId: actor.organizationId,
            invoiceId: invoiceWhatsAppMatch[1],
            phone,
            actorUserId: actor.userId,
          })
        )
      }

      // "الإبلاغ إلى الهيئة" on one return (credit note) -- see PosInvoicesService.
      const returnZatcaReportMatch = url.pathname.match(
        /^\/v1\/pos\/invoices\/returns\/([^/]+)\/zatca-report$/
      )
      if (returnZatcaReportMatch && method === "POST") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
        return send(
          200,
          await posInvoicesService.reportReturnToZatca(
            actor.organizationId,
            returnZatcaReportMatch[1]
          )
        )
      }

      // Signed sales and returns ZATCA hasn't accepted yet, and "report them all" -- see
      // pos/zatca-reporting.ts.
      if (
        url.pathname === "/v1/zatca/unreported" ||
        url.pathname === "/v1/zatca/unreported/report-all"
      ) {
        if (!zatcaReporting) {
          return send(503, {
            code: "ZATCA_DEVICES_UNAVAILABLE",
            message: "ZATCA reporting is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
        if (url.pathname === "/v1/zatca/unreported" && method === "GET") {
          return send(200, { items: await zatcaReporting.listUnreported(actor.organizationId) })
        }
        if (url.pathname === "/v1/zatca/unreported/report-all" && method === "POST") {
          return send(200, await zatcaReporting.reportAll(actor.organizationId))
        }
      }

      // "الإبلاغ إلى الهيئة" on one sale -- every signed sale is already reported automatically
      // right after it's saved; this sends it again on demand.
      const zatcaReportMatch = url.pathname.match(/^\/v1\/pos\/invoices\/([^/]+)\/zatca-report$/)
      if (zatcaReportMatch && method === "POST") {
        if (!posInvoicesService) {
          return send(503, {
            code: "POS_INVOICES_UNAVAILABLE",
            message: "Point-of-sale invoices are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        return send(
          200,
          await posInvoicesService.reportToZatca(actor.organizationId, zatcaReportMatch[1])
        )
      }

      // ZATCA Phase 2 device onboarding -- see zatca-devices-service.ts.
      if (url.pathname === "/v1/zatca/devices") {
        if (!zatcaDevicesService) {
          return send(503, {
            code: "ZATCA_DEVICES_UNAVAILABLE",
            message: "ZATCA device management is unavailable in memory mode.",
          })
        }
        if (!canManageZatcaDevices(actor.modulePermissions)) throw ERRORS.forbidden()

        const testEmails = container.config.zatcaTestEnvironmentEmails
        if (method === "GET") {
          return send(200, {
            items: await zatcaDevicesService.list(actor.organizationId),
            allowedEnvironments: await zatcaDevicesService.allowedEnvironments(
              actor.userId,
              testEmails
            ),
          })
        }
        if (method === "POST") {
          const payload = createZatcaDeviceSchema.parse(await readJsonBody(request))
          await zatcaDevicesService.requireAllowedEnvironment(
            actor.userId,
            testEmails,
            payload.environment
          )
          return send(
            201,
            await zatcaDevicesService.createDevice(actor.organizationId, {
              workspaceId: payload.workspaceId,
              commonName: payload.commonName,
              environment: payload.environment,
              vatNumber: payload.vatNumber,
              organizationName: payload.organizationName,
              organizationUnit: payload.organizationUnit,
              egsSerialNumber: payload.egsSerialNumber,
              // Standard (B2B, cleared) and simplified (B2C, reported) invoices.
              invoiceTypeBitmask: "1100",
              location: payload.location,
              industry: payload.industry,
            })
          )
        }
      }

      // Removing a device: deleted when it never signed an invoice, stopped otherwise -- see
      // ZatcaDevicesService.removeDevice().
      const zatcaDeviceMatch = url.pathname.match(/^\/v1\/zatca\/devices\/([^/]+)$/)
      if (zatcaDeviceMatch && method === "DELETE") {
        if (!zatcaDevicesService) {
          return send(503, {
            code: "ZATCA_DEVICES_UNAVAILABLE",
            message: "ZATCA device management is unavailable in memory mode.",
          })
        }
        if (!canManageZatcaDevices(actor.modulePermissions)) throw ERRORS.forbidden()
        return send(
          200,
          await zatcaDevicesService.removeDevice(actor.organizationId, zatcaDeviceMatch[1])
        )
      }

      const zatcaDeviceActionMatch = url.pathname.match(
        /^\/v1\/zatca\/devices\/([^/]+)\/(compliance|compliance-checks|production)$/
      )
      if (zatcaDeviceActionMatch && method === "POST") {
        if (!zatcaDevicesService) {
          return send(503, {
            code: "ZATCA_DEVICES_UNAVAILABLE",
            message: "ZATCA device management is unavailable in memory mode.",
          })
        }
        if (!canManageZatcaDevices(actor.modulePermissions)) throw ERRORS.forbidden()

        const [, deviceId, action] = zatcaDeviceActionMatch
        if (action === "compliance") {
          const payload = submitZatcaComplianceOtpSchema.parse(await readJsonBody(request))
          return send(
            200,
            await zatcaDevicesService.submitCompliance(actor.organizationId, deviceId, payload.otp)
          )
        }
        if (action === "compliance-checks") {
          return send(200, {
            results: await zatcaDevicesService.runComplianceChecks(actor.organizationId, deviceId),
          })
        }
        if (action === "production") {
          return send(
            200,
            await zatcaDevicesService.exchangeProduction(actor.organizationId, deviceId)
          )
        }
      }

      if (url.pathname === "/v1/pos/held-orders") {
        if (!posHeldOrdersService) {
          return send(503, {
            code: "POS_HELD_ORDERS_UNAVAILABLE",
            message: "Held orders are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("pos:view")) throw ERRORS.forbidden()
          const workspaceId = url.searchParams.get("workspaceId")
          if (!workspaceId) throw ERRORS.validation({ workspaceId: "Required." })
          return send(200, {
            items: await posHeldOrdersService.list(actor.organizationId, workspaceId, actor.userId),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
          const payload = holdOrderSchema.parse(await readJsonBody(request))
          return send(
            201,
            await posHeldOrdersService.hold({
              organizationId: actor.organizationId,
              workspaceId: payload.workspaceId,
              cashierUserId: actor.userId,
              customerName: payload.customerName,
              customerPhone: payload.customerPhone,
              discountAmount: payload.discountAmount,
              notes: payload.notes,
              notesLines: payload.notesLines,
              items: payload.items,
            })
          )
        }
      }

      // The POS scan box's own fast path only ever matches a PARENT sku against the already-
      // loaded product list (a variable product's own combinations carry their own sku the list
      // never includes) -- this is what it falls back to when that local match misses, so
      // scanning e.g. a specific size/color's own code resolves straight to that exact variant
      // instead of only ever working for the parent code. Checked ahead of nativeProductMatch's
      // `/v1/products/:id` regex below, which would otherwise treat "lookup-by-sku" as an id.
      if (method === "GET" && url.pathname === "/v1/products/lookup-by-sku") {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product aggregation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:view")) {
          throw ERRORS.forbidden()
        }

        const sku = url.searchParams.get("sku")?.trim()
        if (!sku) throw ERRORS.validation({ sku: "sku is required." })

        const match = await productCatalogService.lookupBySku(actor.organizationId, sku)
        if (!match) {
          return send(404, {
            code: "PRODUCT_SKU_NOT_FOUND",
            message: "No product or variant matches this stock code.",
          })
        }
        return send(200, match)
      }

      const heldOrderMatch = url.pathname.match(/^\/v1\/pos\/held-orders\/([^/]+)$/)
      if (heldOrderMatch && method === "DELETE") {
        if (!posHeldOrdersService) {
          return send(503, {
            code: "POS_HELD_ORDERS_UNAVAILABLE",
            message: "Held orders are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        return send(200, await posHeldOrdersService.remove(actor.organizationId, heldOrderMatch[1]))
      }

      if (url.pathname === "/v1/products") {
        if (!productsAggregationService || !productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product aggregation is unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("products:view")) {
            throw ERRORS.forbidden()
          }

          // Products authored here and products synced from a storefront are one list to the
          // user, so both sources are merged and re-sorted by activity rather than returned as
          // two separate feeds the client would have to stitch together.
          const allBranches = url.searchParams.get("scope") === "all"
          const items = await listMergedProducts(actor, { allBranches })
          if (allBranches && container.infrastructure.database) {
            const branches = await container.infrastructure.database.query<{
              id: string
              name: string
            }>("SELECT id, name FROM workspaces WHERE organization_id = $1", [actor.organizationId])
            const nameById = new Map(branches.rows.map((row) => [row.id, row.name]))
            for (const item of items) {
              if (item.workspaceId) item.workspaceName = nameById.get(item.workspaceId) ?? null
            }
          }

          return send(200, { items })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("products:create")) {
            throw ERRORS.forbidden()
          }

          const payload = createProductSchema.parse(await readJsonBody(request))
          return send(
            201,
            await productCatalogService.create({
              organizationId: actor.organizationId,
              // The Add Product form makes this a required, explicit choice -- actor.workspaceId
              // (the request's own active-workspace context) only backfills a caller that never
              // sends one at all (bulk import, an older client).
              workspaceId: payload.workspaceId ?? actor.workspaceId,
              createdBy: actor.userId,
              product: payload,
            })
          )
        }
      }

      // Products -> Categories: every category the workspace's products carry plus the ones created
      // here, with each one's status (inactive ones are hidden from the cashier). See
      // products/categories-service.ts.
      // "الفوترة": the organization's subscriptions and payments (owners and admins).
      if (method === "GET" && url.pathname === "/v1/billing/overview") {
        if (!billingOverviewService) {
          return send(503, { code: "BILLING_UNAVAILABLE", message: "Billing is unavailable." })
        }
        return send(200, await billingOverviewService.overview(actor))
      }

      // The bell: this person's notifications, and marking them read.
      if (url.pathname === "/v1/notifications" || url.pathname.startsWith("/v1/notifications/")) {
        if (!notificationsService) {
          return send(200, { items: [], unreadCount: 0 })
        }
        if (method === "GET" && url.pathname === "/v1/notifications") {
          return send(200, await notificationsService.list(actor))
        }
        if (method === "POST" && url.pathname === "/v1/notifications/read") {
          const { ids } = markNotificationsReadSchema.parse(await readJsonBody(request))
          await notificationsService.markRead(actor, ids)
          return send(200, { ok: true })
        }
        if (method === "POST" && url.pathname === "/v1/notifications/read-all") {
          await notificationsService.markAllRead(actor)
          return send(200, { ok: true })
        }
      }

      // Inventory -> stock transfers between branches, and stock takes.
      if (url.pathname.startsWith("/v1/inventory/")) {
        if (!stockTransfersService || !stockCountsService) {
          return send(503, {
            code: "INVENTORY_UNAVAILABLE",
            message: "Inventory is unavailable in memory mode.",
          })
        }
        if (method === "GET" && url.pathname === "/v1/inventory/transfers") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          return send(200, { items: await stockTransfersService.list(actor.organizationId) })
        }
        if (method === "POST" && url.pathname === "/v1/inventory/transfers") {
          if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
          const payload = createStockTransferSchema.parse(await readJsonBody(request))
          return send(
            201,
            await stockTransfersService.create(actor.organizationId, actor.userId, payload)
          )
        }
        if (url.pathname === "/v1/inventory/stock-counts") {
          if (method === "GET") {
            if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
            return send(200, { items: await stockCountsService.list(actor.organizationId) })
          }
          if (method === "POST") {
            if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
            const payload = createStockCountSchema.parse(await readJsonBody(request))
            return send(
              201,
              await stockCountsService.create(actor.organizationId, actor.userId, payload)
            )
          }
        }
        const stockCountMatch = url.pathname.match(
          /^\/v1\/inventory\/stock-counts\/([0-9a-f-]{36})(\/complete)?$/i
        )
        if (stockCountMatch) {
          const [, countId, completing] = stockCountMatch
          if (method === "GET" && !completing) {
            if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
            return send(200, await stockCountsService.get(actor.organizationId, countId))
          }
          if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
          if (method === "PATCH" && !completing) {
            const payload = updateStockCountSchema.parse(await readJsonBody(request))
            return send(
              200,
              await stockCountsService.update(actor.organizationId, countId, payload)
            )
          }
          if (method === "DELETE" && !completing) {
            await stockCountsService.remove(actor.organizationId, countId)
            return send(200, { ok: true })
          }
          if (method === "POST" && completing) {
            return send(
              200,
              await stockCountsService.complete(actor.organizationId, actor.userId, countId)
            )
          }
        }
        if (method === "GET" && url.pathname === "/v1/inventory/branches") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          return send(200, { items: await stockTransfersService.branches(actor.organizationId) })
        }
        if (method === "GET" && url.pathname === "/v1/inventory/branch-stock") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          const workspaceId = url.searchParams.get("workspaceId") ?? ""
          if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) {
            throw ERRORS.validation({ workspaceId: "A branch is required." })
          }
          return send(200, {
            items: await stockTransfersService.branchStock(actor.organizationId, workspaceId),
          })
        }
      }

      if (
        url.pathname === "/v1/product-categories" ||
        url.pathname.startsWith("/v1/product-categories/")
      ) {
        if (!productCategoriesService) {
          return send(503, {
            code: "PRODUCT_CATEGORIES_UNAVAILABLE",
            message: "Product categories are unavailable in memory mode.",
          })
        }
        const scope = { organizationId: actor.organizationId, workspaceId: actor.workspaceId }
        if (method === "GET" && url.pathname === "/v1/product-categories") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          const products = await listMergedProducts(actor)
          return send(200, {
            items: await productCategoriesService.list(
              scope.organizationId,
              scope.workspaceId,
              products
            ),
            uncategorizedCount: countUncategorized(products),
          })
        }
        if (method === "POST" && url.pathname === "/v1/product-categories") {
          if (!actor.modulePermissions.includes("products:create")) throw ERRORS.forbidden()
          const { name } = createProductCategorySchema.parse(await readJsonBody(request))
          return send(
            201,
            await productCategoriesService.create({
              ...scope,
              name,
              userId: actor.userId,
              products: await listMergedProducts(actor),
            })
          )
        }
        if (method === "PATCH" && url.pathname === "/v1/product-categories/status") {
          if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
          const { name, status } = productCategoryStatusSchema.parse(await readJsonBody(request))
          await productCategoriesService.setStatus({
            ...scope,
            name,
            status,
            userId: actor.userId,
            products: await listMergedProducts(actor),
          })
          return send(200, { ok: true })
        }
        if (method === "POST" && url.pathname === "/v1/product-categories/bulk-status") {
          if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
          const { names, status } = bulkProductCategoryStatusSchema.parse(
            await readJsonBody(request)
          )
          return send(
            200,
            await productCategoriesService.setStatusMany({
              ...scope,
              names,
              status,
              userId: actor.userId,
              products: await listMergedProducts(actor),
            })
          )
        }
        if (method === "POST" && url.pathname === "/v1/product-categories/bulk-delete") {
          if (!actor.modulePermissions.includes("products:delete")) throw ERRORS.forbidden()
          const { names } = bulkDeleteProductCategoriesSchema.parse(await readJsonBody(request))
          return send(
            200,
            await productCategoriesService.removeMany({
              ...scope,
              names,
              products: await listMergedProducts(actor),
            })
          )
        }
        if (method === "PATCH" && url.pathname === "/v1/product-categories/rename") {
          if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()
          const { name, newName } = renameProductCategorySchema.parse(await readJsonBody(request))
          await productCategoriesService.rename({
            ...scope,
            name,
            newName,
            products: await listMergedProducts(actor),
          })
          return send(200, { ok: true })
        }
        if (method === "POST" && url.pathname === "/v1/product-categories/delete") {
          if (!actor.modulePermissions.includes("products:delete")) throw ERRORS.forbidden()
          const { name } = deleteProductCategorySchema.parse(await readJsonBody(request))
          await productCategoriesService.remove({
            ...scope,
            name,
            products: await listMergedProducts(actor),
          })
          return send(200, { ok: true })
        }
      }

      // A CSV import -- parsed client-side into plain rows, so this only ever validates shape
      // (schemas.ts) and per-row business rules (see ProductCatalogService.bulkImport for why a
      // bad row is skipped and reported, not rejected outright). "products:import" is a real,
      // already-defined permission distinct from "products:create" (see system-roles.ts) -- an
      // owner has both by default, but a custom role could reasonably grant one without the other.
      if (method === "POST" && url.pathname === "/v1/products/bulk-import") {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product import is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:import")) {
          throw ERRORS.forbidden()
        }

        const payload = bulkImportProductsSchema.parse(await readJsonBody(request))
        const result = await productCatalogService.bulkImport({
          organizationId: actor.organizationId,
          workspaceId: actor.workspaceId,
          createdBy: actor.userId,
          rows: payload.products,
        })
        return send(200, result)
      }

      // The products-page export: every native product of every branch in full (variants, bundle
      // components), which the client writes into the same workbook the import reads -- so a
      // merchant can export, edit and import back. GET /v1/products only carries the flattened
      // list row, not the variant matrix or recipe.
      if (method === "GET" && url.pathname === "/v1/products/catalog-export") {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product export is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:export")) {
          throw ERRORS.forbidden()
        }

        return send(200, {
          products: await productCatalogService.list(actor.organizationId, null),
        })
      }

      // Products list -- "select several, change their status" quick action (see
      // ProductCatalogService.bulkUpdateStatus). Same permission as a single edit; a synced
      // storefront product's id never matches any row this organization owns here, so it is
      // silently skipped rather than erroring the whole batch.
      if (method === "PATCH" && url.pathname === "/v1/products/status") {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Products are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:edit")) throw ERRORS.forbidden()

        const payload = bulkUpdateProductStatusSchema.parse(await readJsonBody(request))
        const updated = await productCatalogService.bulkUpdateStatus(
          actor.organizationId,
          payload.ids,
          payload.status
        )
        return send(200, { updated })
      }

      // Settings -> الضرائب -> "الأسعار تشمل الضريبة" applied to every existing priced product at
      // once (the dialog's "جميع المنتجات الحالية" choice) -- "المنتجات الجديدة فقط" never calls
      // this route, it only changes the organization's own default going forward. Gated the same
      // as every other tax-configuration write (tax:manage), not products:create/update, since
      // this isn't editing one product -- it's a catalogue-wide pricing policy change.
      if (method === "POST" && url.pathname === "/v1/products/apply-tax-convention") {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Products are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("tax:manage")) throw ERRORS.forbidden()

        const payload = applyProductsTaxConventionSchema.parse(await readJsonBody(request))
        const result = await productCatalogService.applyPriceTaxConvention(
          actor.organizationId,
          payload.includeTax
        )
        return send(200, result)
      }

      // Configurable tax rates -- what invoices-service.ts's create() actually charges (see
      // TaxRatesService.getDefaultRatePercent), replacing the old hardcoded 15% VAT_RATE constant.
      if (url.pathname === "/v1/tax-rates") {
        if (!taxRatesService) {
          return send(503, {
            code: "TAX_RATES_UNAVAILABLE",
            message: "Tax rates are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("tax:view")) throw ERRORS.forbidden()
          return send(200, { items: await taxRatesService.list(actor.organizationId) })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("tax:manage")) throw ERRORS.forbidden()
          const payload = createTaxRateSchema.parse(await readJsonBody(request))
          return send(201, await taxRatesService.create(actor.organizationId, payload))
        }
      }

      const taxRateItemMatch = url.pathname.match(/^\/v1\/tax-rates\/([^/]+)$/)
      if (taxRateItemMatch) {
        if (!taxRatesService) {
          return send(503, {
            code: "TAX_RATES_UNAVAILABLE",
            message: "Tax rates are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("tax:manage")) throw ERRORS.forbidden()

        if (method === "PATCH") {
          const payload = updateTaxRateSchema.parse(await readJsonBody(request))
          return send(
            200,
            await taxRatesService.update(actor.organizationId, taxRateItemMatch[1], payload)
          )
        }

        if (method === "DELETE") {
          await taxRatesService.delete(actor.organizationId, taxRateItemMatch[1])
          return send(200, { ok: true })
        }
      }

      if (method === "POST" && url.pathname === "/v1/products/images") {
        if (
          !actor.modulePermissions.includes("products:create") &&
          !actor.modulePermissions.includes("products:edit")
        ) {
          throw ERRORS.forbidden()
        }
        if (!container.infrastructure.objectStorage) {
          return send(503, {
            code: "PRODUCT_IMAGE_UPLOAD_UNAVAILABLE",
            message: "Image uploads are not available right now.",
          })
        }

        const payload = uploadProductImageSchema.parse(await readJsonBody(request))
        const buffer = Buffer.from(payload.dataBase64, "base64")
        const MAX_PRODUCT_IMAGE_BYTES = 10 * 1024 * 1024
        if (buffer.length === 0 || buffer.length > MAX_PRODUCT_IMAGE_BYTES) {
          throw ERRORS.validation({ image: "Image must be between 1 byte and 10MB." })
        }

        const extension =
          payload.contentType.split("/")[1] === "jpeg" ? "jpg" : payload.contentType.split("/")[1]
        const key = `products/${actor.organizationId}/${randomUUID()}.${extension}`
        const imageUrl = await container.infrastructure.objectStorage.uploadPublicObject({
          key,
          body: buffer,
          contentType: payload.contentType,
        })

        return send(201, { url: imageUrl })
      }

      // Candidates for the "link to Salla product" picker -- checked ahead of the
      // `/v1/products/:id` regex below, same reasoning as lookup-by-sku above.
      if (method === "GET" && url.pathname === "/v1/products/salla-linkable") {
        if (!sallaProductLinksService) {
          return send(503, {
            code: "SALLA_PRODUCT_LINKS_UNAVAILABLE",
            message: "Salla product linking is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()

        const search = url.searchParams.get("search")?.trim() || null
        const products = await sallaProductLinksService.listLinkableSallaProducts(
          actor.organizationId,
          actor.workspaceId,
          search
        )
        return send(200, { products })
      }

      const sallaProductLinkMatch = url.pathname.match(/^\/v1\/products\/([^/]+)\/salla-link$/)
      if (sallaProductLinkMatch) {
        if (!sallaProductLinksService) {
          return send(503, {
            code: "SALLA_PRODUCT_LINKS_UNAVAILABLE",
            message: "Salla product linking is unavailable in memory mode.",
          })
        }
        const productId = sallaProductLinkMatch[1]

        if (method === "GET") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          const link = await sallaProductLinksService.findLinkForLine(actor.organizationId, {
            productId,
          })
          return send(200, { link })
        }

        if (
          !actor.modulePermissions.includes("products:create") &&
          !actor.modulePermissions.includes("products:edit")
        ) {
          throw ERRORS.forbidden()
        }

        if (method === "PUT") {
          const payload = upsertSallaProductLinkSchema.parse(await readJsonBody(request))
          await sallaProductLinksService.upsertLink(
            actor.organizationId,
            {
              productId,
              variantId: payload.variantId,
              sallaProductId: payload.sallaProductId,
              sallaProductSku: payload.sallaProductSku,
              sallaProductName: payload.sallaProductName,
            },
            actor.userId
          )
          return send(200, { linked: true })
        }

        if (method === "DELETE") {
          const variantId = url.searchParams.get("variantId")
          await sallaProductLinksService.removeLink(actor.organizationId, {
            productId,
            variantId: variantId || null,
          })
          return send(200, { linked: false })
        }
      }

      // Madar-first merchant: pushes a native product that has no existing Salla link to Salla
      // as a brand-new product (POST /products, confirmed real endpoint) -- the reverse of the
      // manual-link picker above, which only ever links to a Salla product that already exists.
      const pushToSallaMatch = url.pathname.match(/^\/v1\/products\/([^/]+)\/push-to-salla$/)
      if (method === "POST" && pushToSallaMatch) {
        if (!productCatalogService || !sallaProductLinksService || !sallaProductCreatePushService) {
          return send(503, {
            code: "SALLA_PRODUCT_PUSH_UNAVAILABLE",
            message: "Pushing products to Salla is unavailable in memory mode.",
          })
        }
        if (
          !actor.modulePermissions.includes("products:create") &&
          !actor.modulePermissions.includes("products:edit")
        ) {
          throw ERRORS.forbidden()
        }
        const productId = pushToSallaMatch[1]

        const product = await productCatalogService.getById(actor.organizationId, productId)
        if (product.imageUrls.length === 0) {
          throw ERRORS.validation({
            imageUrls: "Add at least one image before listing this product on Salla.",
          })
        }

        const connection = await new SallaOAuthRepository(
          container.infrastructure.database!
        ).findActiveConnection(actor.organizationId, actor.workspaceId)
        if (!connection) {
          return send(409, {
            code: "SALLA_NO_ACTIVE_CONNECTION",
            message: "No connected Salla store was found to push this product to.",
          })
        }

        const result = await sallaProductCreatePushService.pushProduct(connection.id, product)
        await sallaProductLinksService.upsertLink(
          actor.organizationId,
          {
            productId,
            variantId: null,
            sallaProductId: result.sallaProductId,
            sallaProductSku: product.sku,
            sallaProductName: product.name,
          },
          actor.userId
        )
        return send(200, { sallaProductId: result.sallaProductId })
      }

      if (method === "GET" && url.pathname === "/v1/products/zid-linkable") {
        if (!zidProductLinksService) {
          return send(503, {
            code: "ZID_PRODUCT_LINKS_UNAVAILABLE",
            message: "Zid product linking is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()

        const search = url.searchParams.get("search")?.trim() || null
        const products = await zidProductLinksService.listLinkableZidProducts(
          actor.organizationId,
          actor.workspaceId,
          search
        )
        return send(200, { products })
      }

      const zidProductLinkMatch = url.pathname.match(/^\/v1\/products\/([^/]+)\/zid-link$/)
      if (zidProductLinkMatch) {
        if (!zidProductLinksService) {
          return send(503, {
            code: "ZID_PRODUCT_LINKS_UNAVAILABLE",
            message: "Zid product linking is unavailable in memory mode.",
          })
        }
        const productId = zidProductLinkMatch[1]

        if (method === "GET") {
          if (!actor.modulePermissions.includes("products:view")) throw ERRORS.forbidden()
          const link = await zidProductLinksService.findLinkForLine(actor.organizationId, {
            productId,
          })
          return send(200, { link })
        }

        if (
          !actor.modulePermissions.includes("products:create") &&
          !actor.modulePermissions.includes("products:edit")
        ) {
          throw ERRORS.forbidden()
        }

        if (method === "PUT") {
          const payload = upsertZidProductLinkSchema.parse(await readJsonBody(request))
          await zidProductLinksService.upsertLink(
            actor.organizationId,
            {
              productId,
              variantId: payload.variantId,
              zidProductId: payload.zidProductId,
              zidProductSku: payload.zidProductSku,
              zidProductName: payload.zidProductName,
            },
            actor.userId
          )
          return send(200, { linked: true })
        }

        if (method === "DELETE") {
          const variantId = url.searchParams.get("variantId")
          await zidProductLinksService.removeLink(actor.organizationId, {
            productId,
            variantId: variantId || null,
          })
          return send(200, { linked: false })
        }
      }

      // Madar-first merchant: pushes a native product that has no existing Zid link to Zid as a
      // brand-new product (POST /products/, confirmed real endpoint) -- the reverse of the
      // manual-link picker above, which only ever links to a Zid product that already exists.
      const pushToZidMatch = url.pathname.match(/^\/v1\/products\/([^/]+)\/push-to-zid$/)
      if (method === "POST" && pushToZidMatch) {
        if (!productCatalogService || !zidProductLinksService || !zidProductCreatePushService) {
          return send(503, {
            code: "ZID_PRODUCT_PUSH_UNAVAILABLE",
            message: "Pushing products to Zid is unavailable in memory mode.",
          })
        }
        if (
          !actor.modulePermissions.includes("products:create") &&
          !actor.modulePermissions.includes("products:edit")
        ) {
          throw ERRORS.forbidden()
        }
        const productId = pushToZidMatch[1]

        const product = await productCatalogService.getById(actor.organizationId, productId)

        const zidRepositoryForPush = new ZidOAuthRepository(container.infrastructure.database!)
        const connection = await zidRepositoryForPush.findActiveConnection(
          actor.organizationId,
          actor.workspaceId
        )
        if (!connection) {
          return send(409, {
            code: "ZID_NO_ACTIVE_CONNECTION",
            message: "No connected Zid store was found to push this product to.",
          })
        }
        const storeId = await zidRepositoryForPush.findSelectedStoreAccountId(connection.id)
        if (!storeId) {
          return send(409, {
            code: "ZID_NO_ACTIVE_CONNECTION",
            message: "No connected Zid store was found to push this product to.",
          })
        }

        const result = await zidProductCreatePushService.pushProduct(
          connection.id,
          storeId,
          product
        )
        await zidProductLinksService.upsertLink(
          actor.organizationId,
          {
            productId,
            variantId: null,
            zidProductId: result.zidProductId,
            zidProductSku: product.sku,
            zidProductName: product.name,
          },
          actor.userId
        )
        return send(200, { zidProductId: result.zidProductId })
      }

      const nativeProductMatch = url.pathname.match(/^\/v1\/products\/([^/]+)$/)
      if (method === "PATCH" && nativeProductMatch) {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product aggregation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:edit")) {
          throw ERRORS.forbidden()
        }

        const payload = createProductSchema.parse(await readJsonBody(request))
        return send(
          200,
          await productCatalogService.update({
            organizationId: actor.organizationId,
            id: nativeProductMatch[1],
            updatedBy: actor.userId,
            product: payload,
          })
        )
      }

      if (method === "DELETE" && nativeProductMatch) {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product aggregation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:delete")) {
          throw ERRORS.forbidden()
        }

        // Zid first: a refusal there keeps the product here too (see ZidProductDeletePushService).
        await zidProductDeletePushService?.deleteLinkedProduct(
          actor.organizationId,
          nativeProductMatch[1]
        )
        await productCatalogService.delete(actor.organizationId, nativeProductMatch[1])
        return send(204, null)
      }

      if (method === "GET" && nativeProductMatch) {
        if (!productCatalogService) {
          return send(503, {
            code: "PRODUCTS_UNAVAILABLE",
            message: "Product aggregation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("products:view")) {
          throw ERRORS.forbidden()
        }

        return send(
          200,
          await productCatalogService.getById(actor.organizationId, nativeProductMatch[1])
        )
      }

      // Procurement: Suppliers / Purchases / Purchase Returns / Supplier Vouchers -- see
      // src/identity-platform/procurement/. "purchases:*" covers purchases+returns+vouchers as
      // one module, same granularity as "pos" already covering invoices+shifts+devices.

      if (url.pathname === "/v1/suppliers") {
        if (!suppliersService) {
          return send(503, {
            code: "SUPPLIERS_UNAVAILABLE",
            message: "Suppliers are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("suppliers:view")) throw ERRORS.forbidden()
          return send(200, { items: await suppliersService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("suppliers:manage")) throw ERRORS.forbidden()
          const payload = createSupplierSchema.parse(await readJsonBody(request))
          return send(
            201,
            await suppliersService.create(actor.organizationId, actor.workspaceId, payload)
          )
        }
      }

      if (method === "PATCH" && url.pathname === "/v1/suppliers/status") {
        if (!suppliersService) {
          return send(503, {
            code: "SUPPLIERS_UNAVAILABLE",
            message: "Suppliers are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("suppliers:manage")) throw ERRORS.forbidden()
        const payload = bulkUpdateSupplierStatusSchema.parse(await readJsonBody(request))
        const updated = await suppliersService.setStatus(
          actor.organizationId,
          payload.ids,
          payload.status
        )
        return send(200, { updated })
      }

      if (method === "POST" && url.pathname === "/v1/suppliers/images") {
        if (!actor.modulePermissions.includes("suppliers:manage")) throw ERRORS.forbidden()
        if (!container.infrastructure.objectStorage) {
          return send(503, {
            code: "SUPPLIER_IMAGE_UPLOAD_UNAVAILABLE",
            message: "Image uploads are not available right now.",
          })
        }

        const payload = uploadSupplierImageSchema.parse(await readJsonBody(request))
        const buffer = Buffer.from(payload.dataBase64, "base64")
        const MAX_SUPPLIER_IMAGE_BYTES = 10 * 1024 * 1024
        if (buffer.length === 0 || buffer.length > MAX_SUPPLIER_IMAGE_BYTES) {
          throw ERRORS.validation({ image: "Image must be between 1 byte and 10MB." })
        }
        const extension =
          payload.contentType.split("/")[1] === "jpeg" ? "jpg" : payload.contentType.split("/")[1]
        const key = `suppliers/${actor.organizationId}/${randomUUID()}.${extension}`
        const imageUrl = await container.infrastructure.objectStorage.uploadPublicObject({
          key,
          body: buffer,
          contentType: payload.contentType,
        })
        return send(201, { url: imageUrl })
      }

      const supplierMatch = url.pathname.match(/^\/v1\/suppliers\/([^/]+)$/)
      if (supplierMatch) {
        if (!suppliersService) {
          return send(503, {
            code: "SUPPLIERS_UNAVAILABLE",
            message: "Suppliers are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("suppliers:view")) throw ERRORS.forbidden()
          return send(200, await suppliersService.getById(actor.organizationId, supplierMatch[1]))
        }
        if (method === "PATCH") {
          if (!actor.modulePermissions.includes("suppliers:manage")) throw ERRORS.forbidden()
          const payload = createSupplierSchema.parse(await readJsonBody(request))
          return send(
            200,
            await suppliersService.update(actor.organizationId, supplierMatch[1], payload)
          )
        }
        if (method === "DELETE") {
          if (!actor.modulePermissions.includes("suppliers:manage")) throw ERRORS.forbidden()
          await suppliersService.delete(actor.organizationId, supplierMatch[1])
          return send(204, null)
        }
      }

      if (url.pathname === "/v1/purchases") {
        if (!purchasesService) {
          return send(503, {
            code: "PURCHASES_UNAVAILABLE",
            message: "Purchases are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
          return send(200, { items: await purchasesService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
          const payload = createPurchaseSchema.parse(await readJsonBody(request))
          return send(
            201,
            await purchasesService.create(actor.organizationId, actor.workspaceId, payload)
          )
        }
      }

      // Supplier invoices, subscription payment receipts and customer voucher attachments are not
      // public in the bucket (only images are) -- each is read through here, by someone it belongs
      // to: the file's organization, or Madar staff for payment receipts they review.
      if (method === "GET" && url.pathname === "/v1/files/private") {
        const storage = container.infrastructure.objectStorage
        if (!storage?.keyFromUrl || !storage.readObject) {
          return send(503, { code: "FILES_UNAVAILABLE", message: "Files are not available." })
        }
        const key = storage.keyFromUrl(url.searchParams.get("url") ?? "")
        if (!key) throw ERRORS.notFound("File")
        const [folder, owner = ""] = key.split("/")
        let allowed = false
        if (folder === "purchase-invoices") {
          allowed =
            owner === actor.organizationId && actor.modulePermissions.includes("purchases:view")
        } else if (folder === "subscription-receipts") {
          allowed = owner === actor.organizationId || actor.isPlatformAdmin === true
        } else if (folder === "voucher-attachments" && container.infrastructure.database) {
          allowed =
            actor.isPlatformAdmin === true ||
            (/^[0-9a-f-]{36}$/i.test(owner) &&
              (
                await container.infrastructure.database.query(
                  "SELECT id FROM customers WHERE id = $1 AND organization_id = $2",
                  [owner, actor.organizationId]
                )
              ).rows.length > 0)
          // An expense's receipts are kept in the same folder, under the expense's own id.
          if (
            !allowed &&
            /^[0-9a-f-]{36}$/i.test(owner) &&
            actor.modulePermissions.includes("expenses:view")
          ) {
            allowed =
              (
                await container.infrastructure.database.query(
                  "SELECT id FROM expenses WHERE id = $1 AND organization_id = $2",
                  [owner, actor.organizationId]
                )
              ).rows.length > 0
          }
        }
        if (!allowed) throw ERRORS.forbidden()
        const file = await storage.readObject(key)
        if (!file) throw ERRORS.notFound("File")
        return send(200, {
          contentType: file.contentType,
          dataBase64: file.body.toString("base64"),
        })
      }

      if (method === "POST" && url.pathname === "/v1/purchases/invoice-scan") {
        if (!supplierInvoicesService) {
          return send(503, {
            code: "PURCHASES_UNAVAILABLE",
            message: "Purchases are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
        // Comes with the نمو / احترافي packages (subscriptions/entitlements.ts).
        await packageEntitlements?.require(actor.organizationId, "invoiceReader")
        const payload = scanSupplierInvoiceSchema.parse(await readJsonBody(request))
        return send(
          200,
          await supplierInvoicesService.scan({ organizationId: actor.organizationId, ...payload })
        )
      }

      // How the organization sends WhatsApp to its customers (whatsapp/merchant-connection.ts):
      // through its own WhatsApp Web, or automatically from its own business number connected with
      // Meta's Embedded Signup.
      // The business's own wording for Madar's customer messages (whatsapp/custom-texts.ts).
      if (url.pathname === "/v1/whatsapp/texts" || url.pathname.startsWith("/v1/whatsapp/texts/")) {
        if (!whatsAppCustomTexts) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (method === "GET" && url.pathname === "/v1/whatsapp/texts") {
          return send(200, await whatsAppCustomTexts.list(actor.organizationId))
        }
        if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
        const textMatch = url.pathname.match(/^\/v1\/whatsapp\/texts\/([a-z_]+)$/)
        if (textMatch && method === "PUT") {
          const { body } = whatsAppCustomTextSchema.parse(await readJsonBody(request))
          return send(
            200,
            await whatsAppCustomTexts.save(actor.organizationId, textMatch[1], body, actor.userId)
          )
        }
        if (textMatch && method === "DELETE") {
          return send(200, await whatsAppCustomTexts.remove(actor.organizationId, textMatch[1]))
        }
      }

      if (url.pathname.startsWith("/v1/whatsapp/connection")) {
        if (!whatsAppMerchantConnections) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (method === "GET" && url.pathname === "/v1/whatsapp/connection") {
          return send(200, await whatsAppMerchantConnections.get(actor.organizationId))
        }
        if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
        if (method === "PUT" && url.pathname === "/v1/whatsapp/connection") {
          const { sendMode } = whatsAppSendModeSchema.parse(await readJsonBody(request))
          return send(
            200,
            await whatsAppMerchantConnections.setMode(actor.organizationId, sendMode)
          )
        }
        if (method === "DELETE" && url.pathname === "/v1/whatsapp/connection") {
          return send(200, await whatsAppMerchantConnections.disconnect(actor.organizationId))
        }
        if (method === "POST" && url.pathname === "/v1/whatsapp/connection/embedded-signup") {
          const payload = whatsAppEmbeddedSignupSchema.parse(await readJsonBody(request))
          return send(
            200,
            await whatsAppMerchantConnections.completeEmbeddedSignup({
              organizationId: actor.organizationId,
              actorUserId: actor.userId,
              ...payload,
            })
          )
        }
      }

      // The daily store report on WhatsApp (whatsapp/daily-report.ts): the organization's choice of
      // time and numbers, a preview of today's report, and a test send.
      if (url.pathname === "/v1/whatsapp/daily-report") {
        if (!whatsAppDailyReportService) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (method === "GET") {
          const [settings, preview] = await Promise.all([
            whatsAppDailyReportService.getSettings(actor.organizationId),
            whatsAppDailyReportService.preview(actor.organizationId),
          ])
          return send(200, { settings, preview })
        }
        if (method === "PUT") {
          if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
          const payload = dailyReportSettingsSchema.parse(await readJsonBody(request))
          return send(
            200,
            await whatsAppDailyReportService.updateSettings(
              actor.organizationId,
              actor.userId,
              payload
            )
          )
        }
      }
      if (method === "POST" && url.pathname === "/v1/whatsapp/daily-report/test") {
        if (!whatsAppDailyReportService) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
        const window = await whatsAppDailyReportService.windowNow(actor.organizationId)
        return send(200, await whatsAppDailyReportService.send(actor.organizationId, window))
      }

      // The daily ads report on WhatsApp (whatsapp/ads-report.ts): the organization's choice of time
      // and numbers, a preview of the report, and a test send.
      if (url.pathname === "/v1/whatsapp/ads-report") {
        if (!whatsAppAdsReportService) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          const [settings, preview] = await Promise.all([
            whatsAppAdsReportService.getSettings(actor.organizationId),
            whatsAppAdsReportService.preview(actor.organizationId),
          ])
          return send(200, { settings, preview })
        }
        if (method === "PUT") {
          if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
          const payload = adsReportSettingsSchema.parse(await readJsonBody(request))
          return send(
            200,
            await whatsAppAdsReportService.updateSettings(
              actor.organizationId,
              actor.userId,
              payload
            )
          )
        }
      }
      if (method === "POST" && url.pathname === "/v1/whatsapp/ads-report/test") {
        if (!whatsAppAdsReportService) {
          return send(503, { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." })
        }
        if (!actor.modulePermissions.includes("settings:edit")) throw ERRORS.forbidden()
        return send(
          200,
          await whatsAppAdsReportService.send(
            actor.organizationId,
            await whatsAppAdsReportService.build(actor.organizationId)
          )
        )
      }

      // What the WhatsApp messaging app opens for this organization (whatsapp/messaging-plan.ts).
      if (method === "GET" && url.pathname === "/v1/whatsapp/messaging-plan") {
        if (!whatsAppMessagingAccess) {
          return send(200, {
            subscribed: true,
            autoSend: true,
            customReports: true,
            campaigns: true,
            ai: true,
            addonUntil: null,
            graceUntil: null,
          })
        }
        return send(200, await whatsAppMessagingAccess.plan(actor.organizationId))
      }

      // What the organization's plans unlock (subscriptions/entitlements.ts) -- for the app to show
      // locked features; the server enforces each one on its own route.
      if (method === "GET" && url.pathname === "/v1/entitlements") {
        if (!packageEntitlements) {
          return send(200, {
            invoiceReader: true,
            shiftCash: true,
            customRoles: true,
            procurement: true,
            customReports: true,
            invoicing: true,
            whatsappCampaigns: true,
            maxAdPlatforms: null,
            maxStores: null,
          })
        }
        return send(200, await packageEntitlements.get(actor.organizationId))
      }

      // Whether this organization's package includes the purchase-invoice reader.
      if (method === "GET" && url.pathname === "/v1/purchases/invoice-reader/access") {
        return send(200, {
          allowed: packageEntitlements
            ? await packageEntitlements.has(actor.organizationId, "invoiceReader")
            : true,
        })
      }

      if (method === "POST" && url.pathname === "/v1/purchases/supplier-codes") {
        if (!supplierInvoicesService) {
          return send(503, {
            code: "PURCHASES_UNAVAILABLE",
            message: "Purchases are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
        const payload = rememberSupplierCodesSchema.parse(await readJsonBody(request))
        return send(
          200,
          await supplierInvoicesService.rememberCodes({
            organizationId: actor.organizationId,
            ...payload,
          })
        )
      }

      const purchaseMatch = url.pathname.match(/^\/v1\/purchases\/([^/]+)$/)
      if (purchaseMatch) {
        if (!purchasesService) {
          return send(503, {
            code: "PURCHASES_UNAVAILABLE",
            message: "Purchases are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
          return send(200, await purchasesService.getById(actor.organizationId, purchaseMatch[1]))
        }
        if (method === "PATCH") {
          if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
          const payload = createPurchaseSchema.parse(await readJsonBody(request))
          return send(
            200,
            await purchasesService.update(actor.organizationId, purchaseMatch[1], payload)
          )
        }
      }

      if (url.pathname === "/v1/purchase-returns") {
        if (!returnsService) {
          return send(503, {
            code: "RETURNS_UNAVAILABLE",
            message: "Purchase returns are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
          return send(200, { items: await returnsService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
          const payload = createPurchaseReturnSchema.parse(await readJsonBody(request))
          return send(
            201,
            await returnsService.create(actor.organizationId, actor.workspaceId, payload)
          )
        }
      }

      const returnMatch = url.pathname.match(/^\/v1\/purchase-returns\/([^/]+)$/)
      if (returnMatch && method === "GET") {
        if (!returnsService) {
          return send(503, {
            code: "RETURNS_UNAVAILABLE",
            message: "Purchase returns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
        return send(200, await returnsService.getById(actor.organizationId, returnMatch[1]))
      }

      if (url.pathname === "/v1/supplier-vouchers") {
        if (!vouchersService) {
          return send(503, {
            code: "VOUCHERS_UNAVAILABLE",
            message: "Supplier vouchers are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("purchases:view")) throw ERRORS.forbidden()
          return send(200, { items: await vouchersService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("purchases:manage")) throw ERRORS.forbidden()
          const payload = createSupplierVoucherSchema.parse(await readJsonBody(request))
          return send(
            201,
            await vouchersService.create(actor.organizationId, actor.workspaceId, payload)
          )
        }
      }

      // Expenses: see src/identity-platform/expenses/. Categories list+create only -- no
      // edit/delete, matching the frontend's inline "add new category" flow and nothing more.
      if (url.pathname === "/v1/expense-categories") {
        if (!expenseCategoriesService) {
          return send(503, {
            code: "EXPENSES_UNAVAILABLE",
            message: "Expenses are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("expenses:view")) throw ERRORS.forbidden()
          return send(200, { items: await expenseCategoriesService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("expenses:manage")) throw ERRORS.forbidden()
          const payload = createExpenseCategorySchema.parse(await readJsonBody(request))
          return send(
            201,
            await expenseCategoriesService.create(actor.organizationId, payload.name)
          )
        }
      }

      // Saves an expense's receipt files (private: read back through /v1/files/private). They
      // go under the folder the server may already write to, in a folder named by the expense.
      const saveExpenseReceipts = async (
        expenseId: string,
        files: Array<{ contentType: string; dataBase64: string }>
      ): Promise<string[]> => {
        const storage = container.infrastructure.objectStorage
        if (!storage) {
          throw new IdentityError(
            "EXPENSE_ATTACHMENTS_UNAVAILABLE",
            503,
            "business",
            "File uploads are not available right now."
          )
        }
        const MAX_BYTES = 5 * 1024 * 1024
        const saved: string[] = []
        for (const file of files) {
          const buffer = Buffer.from(file.dataBase64, "base64")
          if (buffer.length === 0 || buffer.length > MAX_BYTES) {
            throw ERRORS.validation({ attachments: "Each file must be between 1 byte and 5MB." })
          }
          const extension =
            file.contentType === "application/pdf"
              ? "pdf"
              : file.contentType === "image/jpeg"
                ? "jpg"
                : file.contentType.split("/")[1]
          saved.push(
            await storage.uploadPublicObject({
              key: `voucher-attachments/${expenseId}/${randomUUID()}.${extension}`,
              body: buffer,
              contentType: file.contentType,
            })
          )
        }
        return saved
      }

      if (url.pathname === "/v1/expenses") {
        if (!expensesService) {
          return send(503, {
            code: "EXPENSES_UNAVAILABLE",
            message: "Expenses are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("expenses:view")) throw ERRORS.forbidden()
          return send(200, { items: await expensesService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("expenses:manage")) throw ERRORS.forbidden()
          const { attachments, ...payload } = createExpenseSchema.parse(await readJsonBody(request))
          const created = await expensesService.create(actor.organizationId, payload)
          if (attachments.length === 0) return send(201, created)
          const urls = await saveExpenseReceipts(created.id, attachments)
          return send(
            201,
            await expensesService.addAttachments(actor.organizationId, created.id, urls)
          )
        }
      }

      // An expense's receipt files: added later (a repeating expense's receipt arrives after the
      // expense does), and taken off.
      const expenseAttachmentsMatch = url.pathname.match(
        /^\/v1\/expenses\/([0-9a-f-]{36})\/attachments(\/remove)?$/i
      )
      if (expenseAttachmentsMatch && method === "POST") {
        if (!expensesService) {
          return send(503, {
            code: "EXPENSES_UNAVAILABLE",
            message: "Expenses are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("expenses:manage")) throw ERRORS.forbidden()
        const expenseId = expenseAttachmentsMatch[1]
        if (expenseAttachmentsMatch[2]) {
          const { url: fileUrl } = removeExpenseAttachmentSchema.parse(await readJsonBody(request))
          return send(
            200,
            await expensesService.removeAttachment(actor.organizationId, expenseId, fileUrl)
          )
        }
        const { attachments } = addExpenseAttachmentsSchema.parse(await readJsonBody(request))
        // Not this organization's expense: refused before anything is saved.
        await expensesService.find(actor.organizationId, expenseId)
        const urls = await saveExpenseReceipts(expenseId, attachments)
        return send(
          200,
          await expensesService.addAttachments(actor.organizationId, expenseId, urls)
        )
      }

      // Expenses that repeat (rent, salaries, a subscription).
      const expenseRecurrenceMatch = url.pathname.match(
        /^\/v1\/expense-recurrences(?:\/([0-9a-f-]{36}))?$/i
      )
      if (expenseRecurrenceMatch) {
        if (!expensesService) {
          return send(503, {
            code: "EXPENSES_UNAVAILABLE",
            message: "Expenses are unavailable in memory mode.",
          })
        }
        const recurrenceId = expenseRecurrenceMatch[1]
        if (method === "GET" && !recurrenceId) {
          if (!actor.modulePermissions.includes("expenses:view")) throw ERRORS.forbidden()
          return send(200, { items: await expensesService.listRecurrences(actor.organizationId) })
        }
        if (!actor.modulePermissions.includes("expenses:manage")) throw ERRORS.forbidden()
        if (method === "POST" && !recurrenceId) {
          const payload = createExpenseRecurrenceSchema.parse(await readJsonBody(request))
          return send(201, await expensesService.createRecurrence(actor.organizationId, payload))
        }
        if (method === "PATCH" && recurrenceId) {
          const payload = patchExpenseRecurrenceSchema.parse(await readJsonBody(request))
          return send(
            200,
            await expensesService.patchRecurrence(actor.organizationId, recurrenceId, payload)
          )
        }
        if (method === "DELETE" && recurrenceId) {
          await expensesService.removeRecurrence(actor.organizationId, recurrenceId)
          return send(200, { removed: true })
        }
      }

      const cancelExpenseMatch = url.pathname.match(/^\/v1\/expenses\/([^/]+)\/cancel$/)
      if (cancelExpenseMatch && method === "POST") {
        if (!expensesService) {
          return send(503, {
            code: "EXPENSES_UNAVAILABLE",
            message: "Expenses are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("expenses:manage")) throw ERRORS.forbidden()
        return send(200, await expensesService.cancel(actor.organizationId, cancelExpenseMatch[1]))
      }

      const NATIVE_CUSTOMER_ID_PATTERN =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

      // Customers are read by the Customers page and also by the apps that pick a customer
      // (cashier, quotes/invoices, bookings, loyalty) -- any of those permissions may read; adding
      // one is allowed from those same screens.
      const holdsAny = (permissions: string[]) =>
        permissions.some((permission) => actor.modulePermissions.includes(permission))
      const CUSTOMER_READERS = [
        "customers:view",
        "pos:view",
        "invoicing:view",
        "booking:view",
        "loyalty:view",
        "orders:view",
      ]
      const CUSTOMER_CREATORS = [
        "customers:create",
        "pos:view",
        "invoicing:manage",
        "booking:manage",
      ]
      const isCustomersPath =
        url.pathname === "/v1/customers" || url.pathname.startsWith("/v1/customers/")
      if (isCustomersPath && method === "GET" && !holdsAny(CUSTOMER_READERS)) {
        throw ERRORS.forbidden()
      }

      if (url.pathname === "/v1/customers") {
        if (method === "GET") {
          if (!customersAggregationService) {
            return send(503, {
              code: "CUSTOMERS_UNAVAILABLE",
              message: "Customer aggregation is unavailable in memory mode.",
            })
          }

          // Native (Madar-authored) customers merged in alongside the synced-storefront
          // aggregation, same pattern GET /v1/products already uses for native vs. synced
          // products -- one list, not two feeds the client has to stitch together.
          const [synced, native] = await Promise.all([
            customersAggregationService.listCustomers(actor),
            nativeCustomersService
              ? nativeCustomersService.list(actor.organizationId, actor.workspaceId)
              : Promise.resolve([]),
          ])
          const items = [...native.map(toNormalizedCustomer), ...synced].sort((left, right) =>
            right.createdAt.localeCompare(left.createdAt)
          )
          return send(200, { items })
        }

        if (method === "POST") {
          if (!holdsAny(CUSTOMER_CREATORS)) throw ERRORS.forbidden()
          if (!nativeCustomersService) {
            return send(503, {
              code: "CUSTOMERS_UNAVAILABLE",
              message: "Customer creation is unavailable in memory mode.",
            })
          }

          const payload = createCustomerSchema.parse(await readJsonBody(request))
          const created = await nativeCustomersService.create({
            organizationId: actor.organizationId,
            workspaceId: actor.workspaceId,
            createdBy: actor.userId,
            name: payload.name,
            email: payload.email,
            phone: payload.phone,
            notes: payload.notes,
            region: payload.region,
            isBusinessCustomer: payload.isBusinessCustomer,
            vatNumber: payload.vatNumber,
            commercialRegistration: payload.commercialRegistration,
            buildingNumber: payload.buildingNumber,
            secondaryNumber: payload.secondaryNumber,
            street: payload.street,
            city: payload.city,
            district: payload.district,
            postalCode: payload.postalCode,
            countryCode: payload.countryCode,
          })
          return send(201, toNormalizedCustomer(created))
        }
      }

      // A CSV import -- parsed client-side into plain rows, so this only ever validates shape
      // (schemas.ts) and per-row business rules (a name-less row is skipped, not rejected
      // outright); see NativeCustomersService.bulkImport for why the whole file never fails
      // over one bad row.
      if (method === "POST" && url.pathname === "/v1/customers/bulk-import") {
        if (!actor.modulePermissions.includes("customers:import")) throw ERRORS.forbidden()
        if (!nativeCustomersService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer import is unavailable in memory mode.",
          })
        }

        const payload = bulkImportCustomersSchema.parse(await readJsonBody(request))
        const result = await nativeCustomersService.bulkImport(
          actor.organizationId,
          actor.workspaceId,
          actor.userId,
          payload.customers
        )
        return send(200, result)
      }

      const customerDetailMatch = url.pathname.match(/^\/v1\/customers\/([^/]+)$/)
      if (method === "GET" && customerDetailMatch) {
        const customerId = decodeURIComponent(customerDetailMatch[1])

        // A native customer's id is a plain uuid; a synced customer's id is always
        // "provider:entityId" -- checked first, and returned as 404 rather than falling through
        // when not found, so a native id never reaches the provider-only aggregation lookup
        // below, which would otherwise reject it as an invalid (not merely missing) customer id.
        if (nativeCustomersService && NATIVE_CUSTOMER_ID_PATTERN.test(customerId)) {
          const native = await nativeCustomersService.getById(actor.organizationId, customerId)
          if (native) return send(200, toNormalizedCustomerDetail(native))
          return send(404, { code: "CUSTOMER_NOT_FOUND", message: "Customer not found." })
        }

        if (!customersAggregationService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer aggregation is unavailable in memory mode.",
          })
        }

        const customer = await customersAggregationService.getCustomer(actor, customerId)
        if (!customer) {
          return send(404, { code: "CUSTOMER_NOT_FOUND", message: "Customer not found." })
        }

        return send(200, customer)
      }

      if (method === "PATCH" && customerDetailMatch) {
        if (!nativeCustomersService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer edits are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("customers:edit")) throw ERRORS.forbidden()

        const customerId = decodeURIComponent(customerDetailMatch[1])
        const payload = updateCustomerSchema.parse(await readJsonBody(request))
        const updated = await nativeCustomersService.update(
          actor.organizationId,
          customerId,
          payload
        )
        return send(200, toNormalizedCustomer(updated))
      }

      if (method === "DELETE" && customerDetailMatch) {
        if (!nativeCustomersService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer deletion is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("customers:delete")) throw ERRORS.forbidden()

        const customerId = decodeURIComponent(customerDetailMatch[1])
        await nativeCustomersService.delete(actor.organizationId, customerId)
        return send(204, null)
      }

      // A "سند قبض" (receipt -- real money collected, credits the account) or "سند صرف"
      // (payment voucher -- the business handing money/credit to the customer, debits the
      // account). A wallet top-up used to be its own separate action; it is the exact same real
      // event as a receipt (money credited to the account), so it now goes through this same
      // route instead of a second near-identical one.
      const customerAccountTransactionMatch = url.pathname.match(
        /^\/v1\/customers\/([^/]+)\/(receipt|payment)-vouchers$/
      )
      if (method === "POST" && customerAccountTransactionMatch) {
        if (!nativeCustomersService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer account transactions are unavailable in memory mode.",
          })
        }
        // Same gate as recording a sale (POS_INVOICE routes) -- moving real money against a
        // customer's account is at least as sensitive as completing a checkout.
        if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()

        const customerId = decodeURIComponent(customerAccountTransactionMatch[1])
        const transactionType = customerAccountTransactionMatch[2] as "receipt" | "payment"
        const payload = createBalanceVoucherSchema.parse(await readJsonBody(request))

        let attachmentUrls: string[] = []
        if (payload.attachments.length > 0) {
          if (!container.infrastructure.objectStorage) {
            return send(503, {
              code: "VOUCHER_ATTACHMENTS_UNAVAILABLE",
              message: "Voucher attachment uploads are not available right now.",
            })
          }
          const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
          attachmentUrls = await Promise.all(
            payload.attachments.map(async (attachment) => {
              const buffer = Buffer.from(attachment.dataBase64, "base64")
              if (buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
                throw ERRORS.validation({
                  attachments: "Each file must be between 1 byte and 5MB.",
                })
              }
              const extension =
                attachment.contentType === "application/pdf"
                  ? "pdf"
                  : attachment.contentType.split("/")[1] === "jpeg"
                    ? "jpg"
                    : attachment.contentType.split("/")[1]
              const key = `voucher-attachments/${customerId}/${randomUUID()}.${extension}`
              return container.infrastructure.objectStorage!.uploadPublicObject({
                key,
                body: buffer,
                contentType: attachment.contentType,
              })
            })
          )
        }

        const updated = await nativeCustomersService.createAccountTransaction(
          actor.organizationId,
          actor.workspaceId,
          customerId,
          transactionType,
          payload.amount,
          payload.taxInclusive,
          payload.taxAmount,
          payload.paymentMethodCode,
          payload.notes,
          attachmentUrls,
          actor.userId,
          payload.transactionDate
        )
        return send(201, toNormalizedCustomer(updated))
      }

      const customerAccountTransactionsListMatch = url.pathname.match(
        /^\/v1\/customers\/([^/]+)\/account-transactions$/
      )
      if (method === "GET" && customerAccountTransactionsListMatch) {
        if (!nativeCustomersService) {
          return send(503, {
            code: "CUSTOMERS_UNAVAILABLE",
            message: "Customer account transactions are unavailable in memory mode.",
          })
        }

        const customerId = decodeURIComponent(customerAccountTransactionsListMatch[1])
        const typeParam = url.searchParams.get("type")
        const validTypes = ["receipt", "payment", "sale", "return"]
        const statement = await nativeCustomersService.listAccountTransactions(
          actor.organizationId,
          customerId,
          {
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            type: validTypes.includes(typeParam ?? "")
              ? (typeParam as "receipt" | "payment" | "sale" | "return")
              : null,
          }
        )
        return send(200, statement)
      }

      // Orders feed the Orders page and the dashboard/reports summaries.
      const ORDER_READERS = ["orders:view", "dashboard:view", "reports:view"]
      if (
        (url.pathname === "/v1/orders" || url.pathname.startsWith("/v1/orders/")) &&
        method === "GET" &&
        !ORDER_READERS.some((permission) => actor.modulePermissions.includes(permission))
      ) {
        throw ERRORS.forbidden()
      }

      if (method === "GET" && url.pathname === "/v1/orders/by-store") {
        if (!ordersAggregationService) {
          return send(503, {
            code: "ORDERS_UNAVAILABLE",
            message: "Order aggregation is unavailable in memory mode.",
          })
        }
        const result = await ordersAggregationService.getSalesByConnection(actor, {
          startDate: url.searchParams.get("startDate") ?? undefined,
          endDate: url.searchParams.get("endDate") ?? undefined,
        })
        return send(200, { items: result })
      }

      if (url.pathname === "/v1/orders") {
        if (method === "GET") {
          if (!ordersAggregationService) {
            return send(503, {
              code: "ORDERS_UNAVAILABLE",
              message: "Order aggregation is unavailable in memory mode.",
            })
          }

          const result = await ordersAggregationService.listOrders(actor, {
            startDate: url.searchParams.get("startDate") ?? undefined,
            endDate: url.searchParams.get("endDate") ?? undefined,
          })
          return send(200, result)
        }

        if (method === "POST") {
          if (!madarOrdersService) {
            return send(503, {
              code: "MADAR_ORDERS_UNAVAILABLE",
              message: "Order creation is unavailable in memory mode.",
            })
          }
          if (!actor.modulePermissions.includes("orders:manage")) throw ERRORS.forbidden()

          const payload = createMadarOrderSchema.parse(await readJsonBody(request))
          const order = await madarOrdersService.create({
            organizationId: actor.organizationId,
            workspaceId: actor.workspaceId,
            createdByUserId: actor.userId,
            customerName: payload.customerName,
            customerPhone: payload.customerPhone,
            customerEmail: payload.customerEmail,
            customerId: payload.customerId,
            isGuestCustomer: payload.isGuestCustomer,
            paymentStatus: payload.paymentStatus,
            paymentMethodCode: payload.paymentMethodCode,
            receiver: payload.receiver,
            deliveryMethod: payload.deliveryMethod,
            shipTo: payload.shipTo,
            courierId: payload.courierId,
            shippingCost: payload.shippingCost,
            discountCode: payload.discountCode,
            discountAmount: payload.discountAmount,
            shippingDiscountAmount: payload.shippingDiscountAmount,
            notes: payload.notes,
            items: payload.items,
          })
          return send(201, order)
        }
      }

      const orderRetryPushMatch = url.pathname.match(/^\/v1\/orders\/([^/]+)\/retry-push$/)
      if (method === "POST" && orderRetryPushMatch) {
        if (!madarOrdersService) {
          return send(503, {
            code: "MADAR_ORDERS_UNAVAILABLE",
            message: "Order creation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("orders:manage")) throw ERRORS.forbidden()

        const orderId = decodeURIComponent(orderRetryPushMatch[1])
        const platform = url.searchParams.get("platform") === "zid" ? "zid" : "salla"
        const order = await madarOrdersService.retryPush(actor, orderId, platform)
        return send(200, order)
      }

      const orderDetailMatch = url.pathname.match(/^\/v1\/orders\/([^/]+)\/details$/)
      if (method === "GET" && orderDetailMatch) {
        if (!ordersAggregationService) {
          return send(503, {
            code: "ORDERS_UNAVAILABLE",
            message: "Order aggregation is unavailable in memory mode.",
          })
        }

        const orderId = decodeURIComponent(orderDetailMatch[1])

        // Madar-created orders have no OAuth connection to resolve and no live provider to fetch
        // from -- Madar already has the full order locally, so this branches before
        // resolveOrderConnection (which only ever knows about salla:/shopify:/zid: ids anyway).
        if (orderId.startsWith("madar:")) {
          if (!madarOrdersService) {
            return send(503, {
              code: "MADAR_ORDERS_UNAVAILABLE",
              message: "Order creation is unavailable in memory mode.",
            })
          }
          const detail = await madarOrdersService.getDetailView(
            actor,
            orderId.slice("madar:".length)
          )
          if (!detail) {
            return send(404, { code: "ORDER_NOT_FOUND", message: "Order not found." })
          }
          return send(200, detail)
        }

        const connectionRef = await ordersAggregationService.resolveOrderConnection(actor, orderId)
        if (!connectionRef) {
          return send(404, { code: "ORDER_NOT_FOUND", message: "Order not found." })
        }

        const provider = container.infrastructure.integrations?.find(connectionRef.platform)
        if (!provider || !provider.getOrderDetail) {
          return send(501, {
            code: "ORDER_DETAILS_UNSUPPORTED",
            message: "Detailed order line items aren't available for this platform yet.",
          })
        }

        const detail = await provider.getOrderDetail(actor, {
          connectionId: connectionRef.connectionId,
          orderId: connectionRef.entityId,
        })
        return send(200, detail)
      }

      if (method === "GET" && url.pathname === "/v1/stores") {
        if (!storesAggregationService) {
          return send(503, {
            code: "STORES_UNAVAILABLE",
            message: "Store aggregation is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("stores:view")) {
          throw ERRORS.forbidden()
        }

        return send(200, { items: await storesAggregationService.listStores(actor) })
      }

      if (method === "GET" && url.pathname === "/v1/campaigns") {
        if (!campaignService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          items: await campaignService.list(actor.organizationId, actor.workspaceId),
        })
      }

      if (method === "POST" && url.pathname === "/v1/campaigns") {
        if (!campaignService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:create")) {
          throw ERRORS.forbidden()
        }
        const payload = createNativeCampaignSchema.parse(await readJsonBody(request))
        return send(
          201,
          await campaignService.createNative(actor.organizationId, actor.workspaceId, {
            displayName: payload.displayName,
            objective: payload.objective ?? null,
            budgetCurrency: payload.budgetCurrency ?? null,
            budgetAmount: payload.budgetAmount ?? null,
            startDate: payload.startDate ?? null,
            endDate: payload.endDate ?? null,
          })
        )
      }

      // The creative library: the organization's ad images and videos.
      if (url.pathname === "/v1/campaigns/creatives") {
        if (!campaignCreativesService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (method === "GET") {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          return send(200, { items: await campaignCreativesService.list(actor.organizationId) })
        }
        if (method === "POST") {
          if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
          const payload = uploadCreativeSchema.parse(await readJsonBody(request))
          return send(
            201,
            await campaignCreativesService.upload({
              organizationId: actor.organizationId,
              workspaceId: actor.workspaceId ?? null,
              userId: actor.userId,
              ...payload,
            })
          )
        }
      }
      // What each creative has done: the campaigns it was used in, its numbers and its rank.
      if (method === "GET" && url.pathname === "/v1/campaigns/creatives/insights") {
        if (!container.infrastructure.database) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
        return send(200, {
          items: await new CreativeInsightsService(
            container.infrastructure.database
          ).forOrganization(actor.organizationId),
        })
      }
      // The creatives of ads already on the ad platform (campaigns/creative-import.ts): which ad
      // shows which library creative, one ad's creative, and bringing the next few in.
      if (
        url.pathname === "/v1/campaigns/creatives/ads" ||
        url.pathname === "/v1/campaigns/creatives/of-ad" ||
        url.pathname === "/v1/campaigns/creatives/import"
      ) {
        if (!creativeImportService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
        if (method === "GET" && url.pathname.endsWith("/ads")) {
          return send(200, { items: await creativeImportService.adCreatives(actor) })
        }
        if (method === "GET" && url.pathname.endsWith("/of-ad")) {
          const id = (url.searchParams.get("id") ?? "").slice(0, 300)
          return send(200, { creative: await creativeImportService.forAd(actor, id) })
        }
        if (method === "POST" && url.pathname.endsWith("/import")) {
          return send(200, await creativeImportService.importNext(actor))
        }
      }
      const campaignCreativeMatch = url.pathname.match(/^\/v1\/campaigns\/creatives\/([^/]+)$/)
      if (campaignCreativeMatch && method === "PATCH") {
        if (!campaignCreativesService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
        const payload = renameCreativeSchema.parse(await readJsonBody(request))
        return send(
          200,
          await campaignCreativesService.rename(
            actor.organizationId,
            campaignCreativeMatch[1],
            payload.name
          )
        )
      }
      if (campaignCreativeMatch && method === "DELETE") {
        if (!campaignCreativesService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
        await campaignCreativesService.remove(actor.organizationId, campaignCreativeMatch[1])
        return send(200, { ok: true })
      }

      // Publishing a campaign to an ad platform: what can be published to, the campaigns
      // published so far, a new publish (answered at once, finished in the background), one
      // campaign's progress, and its on/off switch.
      if (
        url.pathname === "/v1/campaigns/publish/options" ||
        url.pathname === "/v1/campaigns/publish/locations" ||
        url.pathname === "/v1/campaigns/publish/audiences" ||
        url.pathname.startsWith("/v1/campaigns/publications")
      ) {
        if (!campaignPublishingService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (method === "GET" && url.pathname === "/v1/campaigns/publish/options") {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          return send(200, await campaignPublishingService.options(actor))
        }
        // The regions and cities of a country, for narrowing a Snapchat campaign's audience.
        if (method === "GET" && url.pathname === "/v1/campaigns/publish/locations") {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          const country = (url.searchParams.get("country") ?? "").toLowerCase()
          if (!/^[a-z]{2}$/.test(country)) {
            throw ERRORS.validation({ country: "A two-letter country code is needed." })
          }
          return send(
            200,
            await campaignPublishingService.locations(
              actor,
              url.searchParams.get("connectionId") ?? "",
              country
            )
          )
        }
        // The languages and interests a Snapchat campaign's audience can be narrowed to.
        if (method === "GET" && url.pathname === "/v1/campaigns/publish/audiences") {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          const country = (url.searchParams.get("country") ?? "").toLowerCase()
          if (!/^[a-z]{2}$/.test(country)) {
            throw ERRORS.validation({ country: "A two-letter country code is needed." })
          }
          return send(
            200,
            await campaignPublishingService.audiences(
              actor,
              url.searchParams.get("connectionId") ?? "",
              country
            )
          )
        }
        if (url.pathname === "/v1/campaigns/publications") {
          if (method === "GET") {
            if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
            return send(200, {
              items: await campaignPublishingService.list(actor.organizationId),
            })
          }
          if (method === "POST") {
            if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
            const payload = publishCampaignSchema.parse(await readJsonBody(request))
            return send(202, await campaignPublishingService.publish(actor, payload))
          }
        }
        const publicationMatch = url.pathname.match(
          /^\/v1\/campaigns\/publications\/([^/]+)(\/status)?$/
        )
        if (publicationMatch && method === "GET" && !publicationMatch[2]) {
          if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
          return send(
            200,
            await campaignPublishingService.get(actor.organizationId, publicationMatch[1])
          )
        }
        if (publicationMatch && method === "DELETE" && !publicationMatch[2]) {
          if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
          await campaignPublishingService.remove(actor, publicationMatch[1])
          return send(204, null)
        }
        if (publicationMatch && method === "POST" && publicationMatch[2]) {
          if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
          const payload = publicationStatusSchema.parse(await readJsonBody(request))
          return send(
            200,
            await campaignPublishingService.setActive(actor, publicationMatch[1], payload.active)
          )
        }
      }

      // The settings of a campaign, ad group or ad from the campaigns list.
      if (method === "GET" && url.pathname === "/v1/campaigns/control/settings") {
        if (!campaignControlService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) throw ERRORS.forbidden()
        const target = campaignControlSettingsSchema.parse({
          id: url.searchParams.get("id") ?? "",
          level: url.searchParams.get("level") ?? "",
        })
        return send(200, await campaignControlService.settings(actor, target.id, target.level))
      }

      // The campaigns list's own controls: switch a campaign, ad group or ad on or off on its
      // ad platform, or delete it there.
      if (
        method === "POST" &&
        (url.pathname === "/v1/campaigns/control/status" ||
          url.pathname === "/v1/campaigns/control/edit" ||
          url.pathname === "/v1/campaigns/control/clone" ||
          url.pathname === "/v1/campaigns/control/delete" ||
          url.pathname === "/v1/campaigns/control/ads" ||
          url.pathname === "/v1/campaigns/control/budget")
      ) {
        if (!campaignControlService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:create")) throw ERRORS.forbidden()
        // A new ad in an ad group that already exists, and an ad group's daily budget.
        if (url.pathname.endsWith("/ads")) {
          const { id, ...ad } = campaignControlAddAdSchema.parse(await readJsonBody(request))
          return send(201, await campaignControlService.addAd(actor, id, ad))
        }
        // Changing its settings, or making a copy of it (with what is under it).
        if (url.pathname.endsWith("/edit")) {
          const { id, level, ...changes } = campaignControlEditSchema.parse(
            await readJsonBody(request)
          )
          return send(200, await campaignControlService.edit(actor, id, level, changes))
        }
        if (url.pathname.endsWith("/clone")) {
          const { id, level, ...copy } = campaignControlCloneSchema.parse(
            await readJsonBody(request)
          )
          return send(201, await campaignControlService.clone(actor, id, level, copy))
        }
        if (url.pathname.endsWith("/budget")) {
          const payload = campaignControlBudgetSchema.parse(await readJsonBody(request))
          return send(
            200,
            await campaignControlService.setDailyBudget(actor, payload.id, payload.dailyBudget)
          )
        }
        if (url.pathname.endsWith("/status")) {
          const payload = campaignControlStatusSchema.parse(await readJsonBody(request))
          return send(
            200,
            await campaignControlService.setActive(actor, payload.id, payload.level, payload.active)
          )
        }
        const payload = campaignControlDeleteSchema.parse(await readJsonBody(request))
        await campaignControlService.remove(actor, payload.id, payload.level)
        return send(200, { ok: true })
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/imported") {
        if (!campaignService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        const platform = url.searchParams.get("platform")
        return send(200, {
          items: await campaignService.listImported(
            actor.organizationId,
            (platform as Parameters<typeof campaignService.listImported>[1]) ?? undefined
          ),
        })
      }

      if (method === "POST" && url.pathname === "/v1/campaigns/sync") {
        if (!campaignService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:manage")) {
          throw ERRORS.forbidden()
        }
        const payload = importCampaignsSchema.parse(await readJsonBody(request))
        return send(200, await campaignService.importFromPlatform(actor.organizationId, payload))
      }

      if (method === "POST" && url.pathname === "/v1/campaigns/attribution/match-orders") {
        if (!orderAttributionService) {
          return send(503, {
            code: "CAMPAIGNS_UNAVAILABLE",
            message: "Campaigns are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:manage")) {
          throw ERRORS.forbidden()
        }
        const payload = matchOrdersSchema.parse(await readJsonBody(request))
        return send(
          200,
          await orderAttributionService.matchOrders(actor.organizationId, actor.workspaceId, {
            provider: payload.provider,
          })
        )
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/summary") {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await campaignsPerformanceAggregationService.getSummary(actor, parsePerformanceQuery(url))
        )
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/platforms") {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          items: await campaignsPerformanceAggregationService.getPlatformBreakdown(
            actor,
            parsePerformanceQuery(url)
          ),
        })
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/objectives") {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          items: await campaignsPerformanceAggregationService.getObjectiveBreakdown(
            actor,
            parsePerformanceQuery(url)
          ),
        })
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/campaigns") {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        const page = Number(url.searchParams.get("page") ?? "1")
        const pageSize = Number(url.searchParams.get("pageSize") ?? "20")
        return send(
          200,
          await campaignsPerformanceAggregationService.listCampaigns(actor, {
            ...parsePerformanceQuery(url),
            page: Number.isFinite(page) ? page : 1,
            pageSize: Number.isFinite(pageSize) ? pageSize : 20,
          })
        )
      }

      // The ad account check-up: campaign states, the funnel and findings with their evidence.
      if (method === "GET" && url.pathname === "/v1/campaigns/performance/checkup") {
        if (!campaignCheckupService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, await campaignCheckupService.run(actor, parsePerformanceQuery(url)))
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/journey") {
        if (!campaignJourneyService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          items: await campaignJourneyService.getJourney(actor, parsePerformanceQuery(url)),
        })
      }

      if (method === "GET" && url.pathname === "/v1/campaigns/performance/ad-groups") {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        const campaignId = url.searchParams.get("campaignId")
        if (!campaignId) {
          return send(400, {
            code: "CAMPAIGN_ID_REQUIRED",
            message: "campaignId is required.",
          })
        }
        return send(
          200,
          await campaignsPerformanceAggregationService.listAdGroups(
            actor,
            campaignId,
            parsePerformanceQuery(url)
          )
        )
      }

      if (
        method === "GET" &&
        (url.pathname === "/v1/campaigns/performance/ads" ||
          url.pathname === "/v1/campaigns/performance/keywords")
      ) {
        if (!campaignsPerformanceAggregationService) {
          return send(503, {
            code: "CAMPAIGNS_PERFORMANCE_UNAVAILABLE",
            message: "Campaign performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        const adGroupId = url.searchParams.get("adGroupId")
        if (!adGroupId) {
          return send(400, {
            code: "AD_GROUP_ID_REQUIRED",
            message: "adGroupId is required.",
          })
        }
        const level = url.pathname.endsWith("/keywords") ? "keywords" : "ads"
        return send(
          200,
          await campaignsPerformanceAggregationService.listAdsOrKeywords(
            actor,
            adGroupId,
            level,
            parsePerformanceQuery(url)
          )
        )
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/summary") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await channelsAggregationService.getSummary(actor, parseChannelsQuery(url))
        )
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/breakdown") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await channelsAggregationService.getChannelBreakdown(actor, parseChannelsQuery(url))
        )
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/trend") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await channelsAggregationService.getPerformanceTrend(actor, parseChannelsQuery(url))
        )
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/alerts") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, await channelsAggregationService.getAlerts(actor))
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/stores") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await channelsAggregationService.getStoresBreakdown(actor, parseChannelsQuery(url))
        )
      }

      if (method === "GET" && url.pathname === "/v1/channels/performance/products") {
        if (!channelsAggregationService) {
          return send(503, {
            code: "CHANNELS_PERFORMANCE_UNAVAILABLE",
            message: "Channel performance is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(
          200,
          await channelsAggregationService.getTopProducts(actor, parseChannelsQuery(url))
        )
      }

      if (url.pathname === "/v1/campaign-links") {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }

        if (method === "GET") {
          if (!actor.modulePermissions.includes("campaigns:view")) {
            throw ERRORS.forbidden()
          }
          return send(200, {
            items: await campaignLinkService.list(actor.organizationId, actor.workspaceId),
          })
        }

        if (method === "POST") {
          if (!actor.modulePermissions.includes("campaigns:create")) {
            throw ERRORS.forbidden()
          }
          const payload = createCampaignLinkSchema.parse(await readJsonBody(request))
          return send(
            201,
            await campaignLinkService.create(
              actor.organizationId,
              actor.workspaceId,
              actor.userId,
              {
                campaignId: payload.campaignId,
                name: payload.name,
                trackingType: payload.trackingType,
                destinationBaseUrl: payload.destinationBaseUrl,
                utmSource: payload.utmSource,
                utmMedium: payload.utmMedium,
                utmCampaign: payload.utmCampaign,
                utmContent: payload.utmContent ?? null,
                utmTerm: payload.utmTerm ?? null,
                adGroupName: payload.adGroupName ?? null,
                adName: payload.adName ?? null,
                platform: payload.platform ?? null,
                customParams: payload.customParams,
              }
            )
          )
        }
      }

      if (method === "POST" && url.pathname === "/v1/campaign-links/preview") {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:create")) {
          throw ERRORS.forbidden()
        }
        const payload = previewCampaignLinkSchema.parse(await readJsonBody(request))
        return send(
          200,
          campaignLinkService.preview({
            campaignId: payload.campaignId,
            name: payload.name,
            trackingType: payload.trackingType,
            destinationBaseUrl: payload.destinationBaseUrl,
            utmSource: payload.utmSource,
            utmMedium: payload.utmMedium,
            utmCampaign: payload.utmCampaign,
            utmContent: payload.utmContent ?? null,
            utmTerm: payload.utmTerm ?? null,
            adGroupName: payload.adGroupName ?? null,
            adName: payload.adName ?? null,
            platform: payload.platform ?? null,
            customParams: payload.customParams,
          })
        )
      }

      if (method === "GET" && url.pathname === "/v1/tracking/site-key") {
        if (!trackingService) {
          return send(503, {
            code: "TRACKING_UNAVAILABLE",
            message: "Tracking capture is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          siteKey: await trackingService.ensureSiteKey(actor.organizationId),
          // Derived from this request's own origin, because snippet.js is served by THIS server
          // and nothing else can be assumed about where that is. This previously used
          // shortLinkBaseUrl, which falls back to appUrl when unset -- and it is unset in
          // production, so every merchant was handed https://app.madar.my/v1/tracking/snippet.js:
          // the dashboard frontend, which 404s. shortLinkBaseUrl exists for /m/:displayId short
          // links and is a different concept that only coincidentally looked like a base URL.
          // Deriving it here also means the value is correct in every environment with no new
          // configuration to keep in sync.
          snippetUrl: `${publicRequestOrigin(request)}/v1/tracking/snippet.js`,
        })
      }

      if (method === "GET" && url.pathname === "/v1/tracking/live-visitors") {
        if (!trackingService) {
          return send(503, {
            code: "TRACKING_UNAVAILABLE",
            message: "Tracking capture is unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("liveVisitors:view")) {
          throw ERRORS.forbidden()
        }
        const visitors = await trackingService.getLiveVisitors(actor.organizationId)
        return send(200, { totalLiveVisitors: visitors.length, visitors })
      }

      if (method === "GET" && url.pathname === "/v1/tracking/live-dashboard") {
        if (!trackingService) {
          return send(503, {
            code: "TRACKING_UNAVAILABLE",
            message: "Tracking capture is unavailable in memory mode.",
          })
        }
        // Same permission as /v1/tracking/live-visitors above -- a wider read of the identical
        // data, not a new class of access.
        if (!actor.modulePermissions.includes("liveVisitors:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, await trackingService.getLiveDashboard(actor.organizationId))
      }

      if (method === "GET" && url.pathname === "/v1/campaign-links/summary") {
        if (!aggregationService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        return send(200, {
          items: await aggregationService.getCampaignLinksSummary(
            actor.organizationId,
            actor.workspaceId,
            {
              startDate: url.searchParams.get("startDate") ?? undefined,
              endDate: url.searchParams.get("endDate") ?? undefined,
            }
          ),
        })
      }

      if (method === "POST" && url.pathname === "/v1/campaign-links/aggregate") {
        if (!aggregationService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:manage")) {
          throw ERRORS.forbidden()
        }
        const body = aggregateCampaignLinksSchema.parse(await readJsonBody(request))
        return send(
          200,
          await aggregationService.rollupDaily(actor.organizationId, body.metricDate)
        )
      }

      const campaignLinkAttributionMatch = url.pathname.match(
        /^\/v1\/campaign-links\/([^/]+)\/attribution$/
      )
      if (method === "GET" && campaignLinkAttributionMatch) {
        if (!aggregationService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:view")) {
          throw ERRORS.forbidden()
        }
        const linkId = decodeURIComponent(campaignLinkAttributionMatch[1])
        return send(
          200,
          await aggregationService.getLinkAttributionDetail(actor.organizationId, linkId)
        )
      }

      const campaignLinkMatch = url.pathname.match(/^\/v1\/campaign-links\/([^/]+)$/)
      if (campaignLinkMatch && (method === "GET" || method === "PATCH")) {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        const linkId = decodeURIComponent(campaignLinkMatch[1])

        if (method === "GET") {
          if (!actor.modulePermissions.includes("campaigns:view")) {
            throw ERRORS.forbidden()
          }
          return send(200, await campaignLinkService.getById(actor.organizationId, linkId))
        }

        if (!actor.modulePermissions.includes("campaigns:edit")) {
          throw ERRORS.forbidden()
        }
        const payload = updateCampaignLinkSchema.parse(await readJsonBody(request))
        return send(
          200,
          await campaignLinkService.update(
            actor.organizationId,
            actor.workspaceId,
            actor.userId,
            linkId,
            payload
          )
        )
      }

      const campaignLinkEnableMatch = url.pathname.match(/^\/v1\/campaign-links\/([^/]+)\/enable$/)
      if (method === "POST" && campaignLinkEnableMatch) {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:manage")) {
          throw ERRORS.forbidden()
        }
        const linkId = decodeURIComponent(campaignLinkEnableMatch[1])
        return send(
          200,
          await campaignLinkService.setEnabled(
            actor.organizationId,
            actor.workspaceId,
            actor.userId,
            linkId,
            true
          )
        )
      }

      const campaignLinkDisableMatch = url.pathname.match(
        /^\/v1\/campaign-links\/([^/]+)\/disable$/
      )
      if (method === "POST" && campaignLinkDisableMatch) {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:manage")) {
          throw ERRORS.forbidden()
        }
        const linkId = decodeURIComponent(campaignLinkDisableMatch[1])
        return send(
          200,
          await campaignLinkService.setEnabled(
            actor.organizationId,
            actor.workspaceId,
            actor.userId,
            linkId,
            false
          )
        )
      }

      const campaignLinkArchiveMatch = url.pathname.match(
        /^\/v1\/campaign-links\/([^/]+)\/archive$/
      )
      if (method === "POST" && campaignLinkArchiveMatch) {
        if (!campaignLinkService) {
          return send(503, {
            code: "CAMPAIGN_LINKS_UNAVAILABLE",
            message: "Campaign links are unavailable in memory mode.",
          })
        }
        if (!actor.modulePermissions.includes("campaigns:delete")) {
          throw ERRORS.forbidden()
        }
        const linkId = decodeURIComponent(campaignLinkArchiveMatch[1])
        await campaignLinkService.archive(
          actor.organizationId,
          actor.workspaceId,
          actor.userId,
          linkId
        )
        return send(200, { archived: true })
      }

      if (method === "GET" && url.pathname === "/v1/audit-logs") {
        return send(200, {
          items: await container.queries.getAuditLogs(actor, {
            page: parsePage(url.searchParams.get("page"), 1),
            pageSize: Math.min(parsePage(url.searchParams.get("pageSize"), 20), 100),
            actorUserId: url.searchParams.get("actorUserId") ?? undefined,
          }),
        })
      }

      return send(404, { code: "NOT_FOUND", message: "Endpoint not found." })
    } catch (error) {
      if (error instanceof z.ZodError) {
        return send(400, {
          code: "VALIDATION_ERROR",
          category: "validation",
          message: "Request validation failed.",
          details: mapZodError(error),
        })
      }

      const mapped = mapIdentityError(error)
      if (mapped.status >= 500) {
        logAuthFailure({
          error,
          requestId: context.requestId,
          correlationId: context.correlationId,
          endpoint: url.pathname,
          method,
        })
      }
      return send(mapped.status, mapped.body)
    }
  })
}
