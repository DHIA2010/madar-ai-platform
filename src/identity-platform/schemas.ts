import { z } from "zod"

// Imported rather than restated as local tuples (the pattern the rest of this file uses for
// small closed sets) so the request contract and the service's own rules cannot drift apart:
// adding a product type in one place and forgetting the other would be silently accepted.
import { PRODUCT_STATUSES, PRODUCT_TYPES, PRODUCT_UNITS } from "./products/catalog-types"
import { PAYMENT_KINDS } from "./pos/payment-methods-service"
import { TAX_RATE_TYPES } from "./tax/tax-rates-service"
import {
  BAUD_RATES,
  DEVICE_CONNECTIONS,
  PAPER_WIDTHS,
  PRINT_DENSITIES,
  PRINT_DIRECTIONS,
  PRINTER_CHARSETS,
  PRINTER_ROLES,
  TRAILING_DIGIT_MEANINGS,
  WEIGHT_UNITS,
} from "./pos/device-settings-types"

// Where a visitor came from (see src/lib/attribution.ts), sent with a lead or a sign-up. Lenient:
// a malformed value is dropped rather than failing the form.
const attributionText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => value?.trim() || null)
const attributionTouchSchema = z.object({
  source: attributionText(200),
  medium: attributionText(200),
  campaign: attributionText(200),
  content: attributionText(200),
  term: attributionText(200),
  clickId: attributionText(300),
  clickIdType: attributionText(40),
  referrer: attributionText(200),
  landingPage: attributionText(300),
  at: z.string().datetime({ offset: true }),
})
export const attributionSchema = z
  .object({ first: attributionTouchSchema, last: attributionTouchSchema })
  .nullable()
  .optional()
  .catch(null)
export type LeadAttribution = NonNullable<z.infer<typeof attributionSchema>>

// A phone number as people type it: Arabic digits, spaces and dashes are tidied away first.
const phoneNumberSchema = z
  .string()
  .trim()
  .transform((value) =>
    value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/[\s-]/g, "")
  )
  .pipe(z.string().regex(/^\+?\d{7,15}$/))

export const registerSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(12),
    fullName: z.string().min(2),
    organizationName: z.string().min(2).optional(),
    // Asked for on the sign-up form, for the sales team (it goes on the account's CRM lead).
    phone: phoneNumberSchema.optional(),
    invitationToken: z.string().optional(),
    rememberMe: z.boolean().optional(),
    timezone: z.string().default("UTC"),
    language: z.string().default("en"),
    attribution: attributionSchema,
    // The door they signed up through. "business": from the Madar Business page (an ordinary
    // account). "booking": Madar Booking's own sign-up, the organization opens in that portal.
    product: z.enum(["business", "booking", "pos"]).optional(),
  })
  .refine((value) => Boolean(value.organizationName) || Boolean(value.invitationToken), {
    message: "organizationName is required unless registering via an invitation",
    path: ["organizationName"],
  })

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional(),
  // The portal whose sign-in page this is (identity-platform/portals.ts).
  portal: z.enum(["one", "booking", "pos"]).optional(),
})

export const refreshSchema = z.object({
  refreshToken: z.string().min(24),
})

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
})

export const resetPasswordSchema = z.object({
  token: z.string().min(24),
  password: z.string().min(12),
})

export const verifyEmailSchema = z.object({
  token: z.string().min(24),
})

export const createWorkspaceSchema = z.object({
  organizationId: z.string().uuid(),
  name: z.string().min(2),
  metadata: z.record(z.string(), z.string()).optional(),
  // Previously absent from this schema, so a request that included it (e.g. a branch's initial
  // currency/timezone) had it silently stripped by parse() before the command ever saw it -- the
  // workspace was created with empty settings no matter what the caller sent.
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})

const rolePermissionSchema = z.object({
  module: z.string().min(1).max(50),
  action: z.string().min(1).max(50),
})

export const createTeamSchema = z.object({
  workspaceId: z.string().uuid().optional(),
  name: z.string().min(2).max(200),
  description: z.string().max(2000).optional(),
  color: z.string().max(50).optional(),
  roleReference: z.string().max(64).nullable().optional(),
})

export const addTeamMemberSchema = z.object({
  userId: z.string().uuid(),
})

export const updateTeamSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  description: z.string().max(2000).optional(),
  workspaceId: z.string().uuid().nullable().optional(),
  color: z.string().max(50).optional(),
  roleReference: z.string().max(64).nullable().optional(),
})

export const createCustomRoleSchema = z.object({
  name: z.string().min(2).max(200),
  description: z.string().max(2000).optional(),
  permissions: z.array(rolePermissionSchema),
})

export const updateCustomRoleSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  description: z.string().max(2000).optional(),
  permissions: z.array(rolePermissionSchema).optional(),
})

export const updateWorkspaceSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  status: z.enum(["active", "archived"]).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})

export const switchWorkspaceSchema = z.object({
  workspaceId: z.string().uuid(),
})

export const inviteMemberSchema = z.object({
  organizationId: z.string().uuid(),
  workspaceId: z.string().uuid().optional(),
  email: z.string().email(),
  role: z.enum(["owner", "admin", "manager", "analyst", "viewer"]),
  idempotencyKey: z.string().min(8).max(100).optional(),
})

export const inviteOrganizationMemberSchema = z.object({
  workspaceId: z.string().uuid().optional(),
  email: z.string().email(),
  fullName: z.string().min(2).optional(),
  role: z.enum(["owner", "admin", "manager", "analyst", "viewer"]),
  idempotencyKey: z.string().min(8).max(100).optional(),
})

export const updateOrganizationSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  status: z.enum(["active", "archived", "deleted"]).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  branding: z.record(z.string(), z.string()).optional(),
  logoUrl: z.string().url().nullable().optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  currency: z.string().optional(),
  subscriptionReference: z.string().nullable().optional(),
  settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})

export const createOrganizationSchema = updateOrganizationSchema.extend({
  name: z.string().min(2).max(200),
})

export const assignRoleSchema = z.object({
  role: z.enum(["owner", "admin", "manager", "analyst", "viewer"]),
})

export const assignCustomRoleSchema = z.object({
  customRoleId: z.string().uuid().nullable(),
})

export const setMemberModuleAccessSchema = z.object({
  revoked: z.boolean(),
})

export const suspendMemberSchema = z.object({
  reason: z.string().min(2),
})

export const removeMemberSchema = z.object({
  reason: z.string().min(2),
})

export const updateMemberProfileSchema = z.object({
  // Targets one specific membership (a member has one per workspace) -- omitted, the command
  // falls back to an arbitrary membership in the org, which is only safe for a member who has
  // just one.
  workspaceId: z.string().uuid().nullable().optional(),
  profile: z.record(z.string(), z.string()),
})

export const updateMemberIdentitySchema = z.object({
  fullName: z.string().min(2).optional(),
})

// Admin-on-a-member counterpart to createMemberDirectSchema's password rule and
// registerSchema's own -- 12-char minimum kept consistent across every place a password is set.
export const createMemberDirectSchema = z.object({
  workspaceIds: z.array(z.string().uuid()).optional(),
  email: z.string().email(),
  fullName: z.string().min(2),
  password: z.string().min(12),
})

export const assignUserWorkspacesSchema = z.object({
  workspaceIds: z.array(z.string().uuid()).min(1),
})

export const updateProfileSchema = z.object({
  fullName: z.string().min(2).optional(),
  avatarUrl: z.string().url().nullable().optional(),
  timezone: z.string().optional(),
  language: z.string().optional(),
  preferences: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
})

export const uploadAvatarSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  dataBase64: z.string().min(1),
})

// Same shape as uploadAvatarSchema -- an admin uploading a photo for another member, not the
// caller's own avatar.
export const uploadMemberAvatarSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  dataBase64: z.string().min(1),
})

// Same shape as uploadAvatarSchema (contentType/dataBase64) -- a separate schema rather than
// reusing uploadAvatarSchema by name, since the two uploads are semantically distinct (org logo
// vs. a specific user's avatar) even though the wire shape happens to match today.
export const uploadOrganizationLogoSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  dataBase64: z.string().min(1),
})

// One image at a time, uploaded ahead of the product create/update call -- a product can be
// created with several images, and during creation there is no product id yet to attach to.
export const uploadProductImageSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  dataBase64: z.string().min(1),
})

// Links a native Madar product (or one specific variant of it) to a Salla product -- see
// SallaProductLinksService.upsertLink.
export const upsertSallaProductLinkSchema = z.object({
  variantId: z.string().uuid().nullable().optional().default(null),
  sallaProductId: z.string().min(1),
  sallaProductSku: z.string().nullable().optional().default(null),
  sallaProductName: z.string().nullable().optional().default(null),
})

// Links a native Madar product (or one specific variant of it) to a Zid product -- see
// ZidProductLinksService.upsertLink.
export const upsertZidProductLinkSchema = z.object({
  variantId: z.string().uuid().nullable().optional().default(null),
  zidProductId: z.string().min(1),
  zidProductSku: z.string().nullable().optional().default(null),
  zidProductName: z.string().nullable().optional().default(null),
})

// Bank-transfer receipts are frequently scanned PDFs, not just images -- unlike every other
// upload schema above (logo/avatar/product image), which is image-only.
export const requestApplicationActivationSchema = z.object({
  application: z.enum([
    "advertising",
    "ecommerce",
    "pos",
    "madarApps",
    "procurement",
    "expenses",
    "ai",
    "customReports",
    "promotions",
    "invoicing",
    "accounting",
    "booking",
    "loyalty",
    "menu",
    "whatsapp",
    "crm",
    "madarComplete",
  ]),
  // The package and period chosen -- priced server-side against current Madar Admin pricing.
  packageId: z.string().uuid(),
  interval: z.enum(["monthly", "yearly"]),
  attachmentContentType: z.enum(["image/png", "image/jpeg", "image/webp", "application/pdf"]),
  attachmentDataBase64: z.string().min(1),
})

export const rejectSubscriptionActivationRequestSchema = z.object({
  reason: z.string().min(1).max(1000),
})

// 12-char minimum matches registerSchema's own password rule, for consistency across the app.
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12),
})

export const revokeSessionSchema = z.object({
  sessionId: z.string().uuid(),
})

export const googleOAuthStartSchema = z.object({
  connectionId: z.string().uuid().nullable().optional(),
  workspaceId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  connectionName: z.string().min(1).max(200).nullable().optional(),
  // Shop-scoped providers (Shopify) need this to build a per-store authorize URL. Ignored
  // by every other provider's oauthStart implementation.
  shopDomain: z.string().min(1).max(255).nullable().optional(),
})

export const integrationOAuthStartSchema = googleOAuthStartSchema

export const integrationDirectConnectSchema = z.object({
  workspaceId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  connectionName: z.string().min(1).max(200).nullable().optional(),
  storeId: z.string().min(1).max(100),
  accessToken: z.string().min(10).max(4000),
})

// ChatGPT Ads: an API key from ChatGPT Ads Manager, with no store id (one key = one ad account).
export const chatGptAdsDirectConnectSchema = z.object({
  workspaceId: z.string().uuid().nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  connectionName: z.string().min(1).max(200).nullable().optional(),
  storeId: z.string().max(100).optional().default(""),
  accessToken: z.string().min(10).max(4000),
})

export const googleAdsSyncSchema = z.object({
  connectionId: z.string().uuid(),
  customerId: z.string().min(1).max(64),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  idempotencyKey: z.string().min(8).max(200),
  mode: z.enum(["full", "incremental"]).default("incremental"),
  trigger: z.enum(["manual", "retry", "scheduled"]).default("manual"),
})

export const integrationSyncSchema = googleAdsSyncSchema

export const googleAdsRecordsQuerySchema = z.object({
  connectionId: z.string().uuid(),
  customerId: z.string().min(1).max(64),
  entityType: z
    .enum([
      "customer_account",
      "campaign",
      "campaign_metric",
      "ad_group",
      "ad_group_metric",
      "ad",
      "ad_metric",
      "keyword",
      "keyword_metric",
      "search_term",
      "geo_metric",
      "device_metric",
      "conversion_action",
    ])
    .optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
})

export const integrationRecordsQuerySchema = z.object({
  connectionId: z.string().uuid(),
  customerId: z.string().min(1).max(64),
  entityType: z.string().min(1).max(128).optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
})

export const googleAdsAccountsQuerySchema = z.object({
  connectionId: z.string().uuid(),
})

export const integrationAccountsQuerySchema = googleAdsAccountsQuerySchema

export const googleAdsAccountSelectionSchema = z.object({
  connectionId: z.string().uuid(),
  customerId: z.string().min(1).max(64),
})

export const integrationAccountSelectionSchema = googleAdsAccountSelectionSchema

export const integrationDisconnectSchema = z.object({
  reason: z.string().min(1).max(300).optional(),
})

export const integrationEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

// One line of a formatted POS sale note -- see pos/saved-notes-service.ts. `notes` (plain text)
// stays the flattened mirror of these same lines; this is the structured source of rendering.
// Defined here (above posSettingsUpdateSchema, which also uses it for the receipt title/
// description banner -- see migration 111) rather than down by createSavedNoteSchema, since a
// `const` referenced before its own module-level initializer throws, not just a hoisting quirk.
export const noteLineSchema = z.object({
  text: z.string().max(100),
  bold: z.boolean(),
  align: z.enum(["left", "center", "right"]),
  // Free px size / hex color, both cashier-chosen per line -- see saved-notes-service.ts's own
  // NOTE_LINE_MIN_FONT_SIZE/MAX_FONT_SIZE constants, kept in sync with this range by hand since
  // zod schemas and service-layer constants live in separate files in this codebase.
  fontSize: z.number().int().min(8).max(32),
  color: z.string().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/),
})

export const posSettingsUpdateSchema = z
  .object({
    allowBelowCostSale: z.boolean(),
    allowOutOfStockSale: z.boolean(),
    confirmSale: z.boolean(),
    autoOpenCashDrawer: z.boolean(),
    allowManualPriceEdit: z.boolean(),
    applyDiscounts: z.boolean(),
    defaultPrinterDeviceId: z.string().uuid().nullable(),
    paperWidth: z.enum(["58mm", "80mm"]),
    autoPrintInvoice: z.boolean(),
    printKitchenCopy: z.boolean(),
    copiesCount: z.number().int().min(1).max(5),
    showQuickPaymentScreen: z.boolean(),
    allowSplitPayment: z.boolean(),
    rememberLastPaymentMethod: z.boolean(),
    requirePaymentMethodSelection: z.boolean(),
    showProductImages: z.boolean(),
    useCompactMode: z.boolean(),
    showCategoryPanel: z.boolean(),
    showGridView: z.boolean(),
    showListView: z.boolean(),
    enableBarcodeScanner: z.boolean(),
    playScanSound: z.boolean(),
    offlineModeEnabled: z.boolean(),
    // Receipt content -- see migration 111. receiptTitleLines/receiptDescriptionLines are the
    // same per-line FORMATTED shape (and noteLineSchema) a saved sale note uses, not a plain
    // string -- the merchant edits them with the same FormattedNoteEditor.tsx. orderNumberMaxValue
    // is only meaningful (and required) when orderNumberResetMode is "max_value" -- enforced below
    // rather than at the DB level, same as every other cross-field rule in this codebase's schemas.
    showReceiptTitle: z.boolean(),
    receiptTitleLines: z.array(noteLineSchema).max(10).nullable(),
    receiptDescriptionLines: z.array(noteLineSchema).max(10).nullable(),
    showOrderNumber: z.boolean(),
    orderNumberResetMode: z.enum(["daily", "max_value"]),
    orderNumberMaxValue: z.number().int().min(1).max(999999).nullable(),
    // After a sale: print, send on WhatsApp, or both. Defaults to printing for older clients.
    receiptDelivery: z.enum(["print", "whatsapp", "both"]).default("print"),
    printFormat: z.enum(["thermal", "a4"]).default("thermal"),
  })
  .superRefine((value, ctx) => {
    if (
      value.showOrderNumber &&
      value.orderNumberResetMode === "max_value" &&
      value.orderNumberMaxValue === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderNumberMaxValue"],
        message: "orderNumberMaxValue is required when orderNumberResetMode is 'max_value'.",
      })
    }
  })

const TIME_LOCAL_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

export const saveConnectionSyncScheduleSchema = z
  .object({
    enabled: z.boolean(),
    frequencyMinutes: z
      .union([z.literal(15), z.literal(30), z.literal(60), z.literal(360), z.literal(1440)])
      .nullable(),
    customCron: z.string().trim().min(9).max(100).nullable(),
    activeDays: z.array(z.number().int().min(0).max(6)).max(7),
    startTimeLocal: z.string().regex(TIME_LOCAL_PATTERN, "Expected HH:MM"),
    timezone: z.string().min(1).max(64),
    retryOnConnectionFailure: z.boolean(),
    retryMaxAttempts: z.number().int().min(0).max(10),
    notifyOnFailure: z.boolean(),
  })
  .refine((value) => (value.frequencyMinutes === null) !== (value.customCron === null), {
    message: "Exactly one of frequencyMinutes or customCron must be set.",
  })

const CAMPAIGN_PLATFORM_VALUES = ["google_ads", "meta_ads", "snapchat_ads", "tiktok_ads"] as const
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")

export const createNativeCampaignSchema = z.object({
  displayName: z.string().min(2).max(200),
  objective: z.string().max(200).nullable().optional(),
  budgetCurrency: z.string().length(3).nullable().optional(),
  budgetAmount: z.number().nonnegative().nullable().optional(),
  startDate: dateOnlySchema.nullable().optional(),
  endDate: dateOnlySchema.nullable().optional(),
})

// One image or video for the creative library. Its size on screen (and a video's length) is
// measured in the browser.
export const uploadCreativeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  contentType: z.enum(["image/png", "image/jpeg", "video/mp4"]),
  dataBase64: z.string().min(1),
  width: z.number().positive().max(20000).nullish(),
  height: z.number().positive().max(20000).nullish(),
  durationSeconds: z.number().positive().max(3600).nullish(),
})

export const renameCreativeSchema = z.object({ name: z.string().trim().min(1).max(120) })

// A campaign to publish to an ad platform (campaigns/publishing/service.ts). What every platform
// takes is shared; the text limits are each platform's own. Google is a search campaign: text
// and keywords instead of a creative.
// The tracking words the form's own boxes hold for the link (utm_source and the rest).
const trackingWord = z.string().trim().max(100).nullish()
const linkTrackingSchema = z
  .object({
    source: trackingWord,
    medium: trackingWord,
    campaign: trackingWord,
    content: trackingWord,
  })
  .nullish()
// Where inside the country a Snapchat ad set is shown: Snapchat's own region ids, or the keys of
// the cities Madar offers (campaigns/publishing/snapchat-geo.ts).
const snapchatRegionIds = z
  .array(z.string().regex(/^\d{1,12}$/))
  .max(60)
  .nullish()
const snapchatCityKeys = z
  .array(z.string().regex(/^[a-z_]{2,40}$/))
  .max(40)
  .nullish()
// Who an ad set is shown to beyond age and gender: Snapchat's own language codes and interest
// ids (campaigns/publishing/snapchat-audience.ts).
const snapchatLanguages = z
  .array(z.string().regex(/^[a-z]{2,3}$/))
  .max(30)
  .nullish()
const snapchatInterestIds = z
  .array(z.string().regex(/^SLC_\d{1,6}$/))
  .max(100)
  .nullish()
const snapchatCallToAction = z.enum([
  "MORE",
  "SHOP_NOW",
  "ORDER_NOW",
  "SIGN_UP",
  "BOOK_NOW",
  "GET_NOW",
  "INSTALL_NOW",
  "DOWNLOAD",
  "USE_APP",
])
// The phones an ad set is shown on.
const snapchatDeviceSystem = z.enum(["all", "ios", "android"]).nullish()
const snapchatDeviceConnection = z.enum(["all", "wifi", "cell"]).nullish()
const publishCommon = {
  tracking: linkTrackingSchema,
  connectionId: z.string().uuid(),
  adAccountId: z.string().min(1).max(100),
  name: z.string().trim().min(2).max(120),
  objective: z.enum(["traffic", "leads"]),
  dailyBudget: z.number().positive().max(100000),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema.nullish(),
  countryCode: z.enum(["sa", "ae", "kw", "qa", "bh", "om", "eg", "jo"]),
  // Any adult age. Each platform's own narrower limits are applied when it is published to.
  minAge: z.number().int().min(18).max(65),
  maxAge: z.number().int().min(19).max(65).nullish(),
  gender: z.enum(["all", "male", "female"]),
  url: z.string().trim().url().max(1000),
  startActive: z.boolean(),
}
const shownCallToAction = z.enum([
  "LEARN_MORE",
  "SHOP_NOW",
  "ORDER_NOW",
  "SIGN_UP",
  "BOOK_NOW",
  "CONTACT_US",
])
export const publishCampaignSchema = z.discriminatedUnion("platform", [
  z.object({
    ...publishCommon,
    platform: z.literal("snapchat"),
    // Snapchat's own objectives, and the settings only it is given (campaigns/publishing/
    // snapchat-publisher.ts). Whether they fit together is checked by the service.
    objective: z.enum(["awareness", "traffic", "leads", "sales", "app"]),
    // The app, for the app-promotion objective: its name, its App Store number and/or its
    // Google Play package name, and its icon (a creative from the library).
    app: z
      .object({
        name: z.string().trim().min(1).max(30),
        iosAppId: z
          .string()
          .trim()
          .regex(/^\d{5,15}$/)
          .nullish(),
        androidPackage: z.string().trim().max(150).nullish(),
        iconCreativeId: z.string().uuid(),
      })
      .nullish(),
    goal: z
      .enum([
        "IMPRESSIONS",
        "SWIPES",
        "VIDEO_VIEWS",
        "VIDEO_VIEWS_15_SEC",
        "LANDING_PAGE_VIEW",
        "PIXEL_PAGE_VIEW",
        "PIXEL_SIGNUP",
        "PIXEL_ADD_TO_CART",
        "PIXEL_PURCHASE",
        "APP_INSTALLS",
        "APP_PURCHASE",
        "APP_SIGNUP",
        "APP_ADD_TO_CART",
      ])
      .nullish(),
    conversionWindow: z.enum(["SWIPE_28DAY_VIEW_1DAY", "SWIPE_7DAY"]).nullish(),
    campaignDailyCap: z.number().positive().max(1_000_000).nullish(),
    campaignLifetimeCap: z.number().positive().max(100_000_000).nullish(),
    bidStrategy: z.enum(["auto", "target_cost", "max_bid"]).nullish(),
    bidAmount: z.number().positive().max(100_000).nullish(),
    regionIds: snapchatRegionIds,
    cityKeys: snapchatCityKeys,
    languages: snapchatLanguages,
    interestIds: snapchatInterestIds,
    deviceSystem: snapchatDeviceSystem,
    deviceConnection: snapchatDeviceConnection,
    lifetimeBudget: z.number().positive().max(10000000).nullish(),
    adGroupName: z.string().trim().min(2).max(120).nullish(),
    adName: z.string().trim().min(2).max(120).nullish(),
    // More ad groups and more ads in the same campaign; every ad goes in every ad group.
    moreAdGroups: z
      .array(
        z.object({
          name: z.string().trim().min(2).max(120),
          dailyBudget: z.number().positive().max(100000),
          lifetimeBudget: z.number().positive().max(10000000).nullish(),
          minAge: z.number().int().min(18).max(65),
          maxAge: z.number().int().min(18).max(65).nullish(),
          gender: z.enum(["all", "male", "female"]),
          regionIds: snapchatRegionIds,
          cityKeys: snapchatCityKeys,
          languages: snapchatLanguages,
          interestIds: snapchatInterestIds,
          deviceSystem: snapchatDeviceSystem,
          deviceConnection: snapchatDeviceConnection,
        })
      )
      .max(4)
      .nullish(),
    moreAds: z
      .array(
        z.object({
          name: z.string().trim().min(2).max(120),
          creativeId: z.string().uuid(),
          headline: z.string().trim().min(1).max(34),
          callToAction: snapchatCallToAction,
          url: z.string().trim().min(1).max(2000),
        })
      )
      .max(4)
      .nullish(),
    creativeId: z.string().uuid(),
    brandName: z.string().trim().min(1).max(25),
    headline: z.string().trim().min(1).max(34),
    callToAction: snapchatCallToAction,
  }),
  z.object({
    ...publishCommon,
    platform: z.literal("tiktok"),
    creativeId: z.string().uuid(),
    brandName: z.string().trim().min(1).max(40),
    headline: z.string().trim().min(1).max(100),
    callToAction: shownCallToAction,
  }),
  z.object({
    ...publishCommon,
    platform: z.literal("meta"),
    creativeId: z.string().uuid(),
    headline: z.string().trim().min(1).max(40),
    text: z.string().trim().min(1).max(125),
    callToAction: shownCallToAction,
  }),
  z.object({
    ...publishCommon,
    platform: z.literal("google"),
    headlines: z.array(z.string().trim().min(1).max(30)).min(3).max(15),
    descriptions: z.array(z.string().trim().min(1).max(90)).min(2).max(4),
    keywords: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  }),
])

export const publicationStatusSchema = z.object({ active: z.boolean() })

// A campaign, ad group or ad from the campaigns list to switch or delete (campaigns/control-
// service.ts). The id is the list's own row id.
const campaignControlTarget = {
  id: z.string().min(1).max(300),
  level: z.enum(["campaign", "adGroup", "ad"]),
}
export const campaignControlStatusSchema = z.object({
  ...campaignControlTarget,
  active: z.boolean(),
})
export const campaignControlDeleteSchema = z.object(campaignControlTarget)
// A new ad for an ad group from the campaigns list, and an ad group's new daily budget. What
// each platform needs of the ad's fields is checked by the service.
export const campaignControlAddAdSchema = z.object({
  id: z.string().min(1).max(300),
  name: z.string().trim().min(2).max(120),
  url: z.string().trim().url().max(1000),
  tracking: linkTrackingSchema,
  creativeId: z.string().uuid().nullish(),
  brandName: z.string().trim().max(40).nullish(),
  headline: z.string().trim().max(100).nullish(),
  text: z.string().trim().max(125).nullish(),
  callToAction: z.string().trim().max(32).nullish(),
  headlines: z.array(z.string().trim().min(1).max(30)).max(15).nullish(),
  descriptions: z.array(z.string().trim().min(1).max(90)).max(4).nullish(),
})
export const campaignControlBudgetSchema = z.object({
  id: z.string().min(1).max(300),
  dailyBudget: z.number().positive().max(100000),
})
// Changing or copying a campaign, an ad group or an ad from the campaigns list. A field left
// out stays as it is (for a copy: as the original has it).
const campaignControlChanges = {
  dailyBudget: z.number().positive().max(100000).nullish(),
  minAge: z.number().int().min(13).max(65).nullish(),
  maxAge: z.number().int().min(14).max(65).nullish(),
  gender: z.enum(["all", "male", "female"]).nullish(),
  headline: z.string().trim().max(34).nullish(),
  brandName: z.string().trim().max(25).nullish(),
  callToAction: z.string().trim().max(32).nullish(),
  // An ad's link.
  url: z.string().trim().url().max(1000).nullish(),
  // An ad group's regions or cities; both empty is the whole country.
  regionIds: snapchatRegionIds,
  cityKeys: snapchatCityKeys,
  languages: snapchatLanguages,
  interestIds: snapchatInterestIds,
  deviceSystem: snapchatDeviceSystem,
  deviceConnection: snapchatDeviceConnection,
  lifetimeBudget: z.number().positive().max(10000000).nullish(),
  // An ad group's bid: how Snapchat bids, and the target cost or ceiling for the two that take one.
  bidStrategy: z.enum(["auto", "target_cost", "max_bid"]).nullish(),
  bidAmount: z.number().positive().max(100_000).nullish(),
}
export const campaignControlSettingsSchema = z.object(campaignControlTarget)
export const campaignControlEditSchema = z.object({
  ...campaignControlTarget,
  ...campaignControlChanges,
  name: z.string().trim().min(2).max(120).nullish(),
  // The last day it runs; null removes the end.
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
})
export const campaignControlCloneSchema = z.object({
  ...campaignControlTarget,
  ...campaignControlChanges,
  name: z.string().trim().min(2).max(120),
  // A new ad group in the same campaign: the ad group's settings, without its ads.
  withoutAds: z.boolean().optional(),
})

export const importCampaignsSchema = z.object({
  platform: z.enum(CAMPAIGN_PLATFORM_VALUES),
  connectionId: z.string().uuid().optional(),
})

const trackingTypeSchema = z.enum(["FULL_URL", "SHORT_LINK"])

const utmFieldsSchema = z.object({
  utmSource: z.string().min(1).max(200),
  utmMedium: z.string().min(1).max(200),
  utmCampaign: z.string().min(1).max(200),
  utmContent: z.string().max(200).nullable().optional(),
  utmTerm: z.string().max(200).nullable().optional(),
})

const customParamsSchema = z.record(z.string(), z.string().max(200)).optional()

export const createCampaignLinkSchema = z
  .object({
    campaignId: z.string().uuid(),
    name: z.string().min(2).max(200),
    trackingType: trackingTypeSchema,
    destinationBaseUrl: z.string().url().startsWith("https://"),
    adGroupName: z.string().max(200).nullable().optional(),
    adName: z.string().max(200).nullable().optional(),
    platform: z.enum(CAMPAIGN_PLATFORM_VALUES).nullable().optional(),
    customParams: customParamsSchema,
  })
  .merge(utmFieldsSchema)

export const previewCampaignLinkSchema = createCampaignLinkSchema

// adGroupName/adName are deliberately absent -- like UTM fields, they're tracking identifiers
// fixed at creation, not display metadata.
export const updateCampaignLinkSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  customParams: customParamsSchema,
})

export const matchOrdersSchema = z.object({
  provider: z.enum(["salla", "shopify", "zid"]).optional(),
  connectionId: z.string().uuid().optional(),
})

// The full Madar Tracking SDK event vocabulary (spec section 6) plus two internal-only event
// names the wire payload also uses: "identify" (Madar.identify(customerId)) and "heartbeat"
// (the live-visitor presence ping) -- both flow through the same /v1/tracking/capture endpoint
// rather than needing dedicated routes.
export const TRACKING_EVENT_NAMES = [
  "page_view",
  "product_view",
  "product_list_view",
  "search",
  "add_to_cart",
  "remove_from_cart",
  "cart_view",
  "checkout_started",
  "checkout_completed",
  "purchase",
  "identify",
  "heartbeat",
] as const

const trackingDeviceSchema = z.object({
  type: z.string().max(20).nullable().optional(),
  browser: z.string().max(50).nullable().optional(),
  browserVersion: z.string().max(20).nullable().optional(),
  os: z.string().max(50).nullable().optional(),
  screenWidth: z.number().int().nonnegative().nullable().optional(),
  screenHeight: z.number().int().nonnegative().nullable().optional(),
  language: z.string().max(20).nullable().optional(),
  timezone: z.string().max(100).nullable().optional(),
})

// Public, unauthenticated -- posted by the storefront capture snippet/SDK (tracking/snippet.ts,
// tracking/sdk.ts), not a signed-in user. siteKey (not organizationId) is the tenant identifier;
// see the public_tracking_key column comment in migration 037. `event` defaults to "page_view"
// so an older cached snippet that never sends it keeps behaving exactly as before.
export const captureTrackingEventSchema = z.object({
  siteKey: z.string().min(1).max(100),
  visitorId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  event: z.enum(TRACKING_EVENT_NAMES).default("page_view"),
  eventId: z.string().max(200).nullable().optional(),
  pageUrl: z.string().url(),
  pageTitle: z.string().max(500).nullable().optional(),
  referrerUrl: z.string().max(2000).nullable().optional(),
  utmSource: z.string().max(200).nullable().optional(),
  utmMedium: z.string().max(200).nullable().optional(),
  utmCampaign: z.string().max(200).nullable().optional(),
  utmContent: z.string().max(200).nullable().optional(),
  utmTerm: z.string().max(200).nullable().optional(),
  clickId: z.string().max(200).nullable().optional(),
  clickIdPlatform: z.enum(CAMPAIGN_PLATFORM_VALUES).nullable().optional(),
  platformCampaignId: z.string().max(200).nullable().optional(),
  platformAdgroupId: z.string().max(200).nullable().optional(),
  platformKeyword: z.string().max(200).nullable().optional(),
  platformCreativeId: z.string().max(200).nullable().optional(),
  customerEmail: z.string().email().nullable().optional(),
  // Set by Madar.identify(customerId) -- distinct from customerEmail (best-effort, scraped from
  // the storefront's own checkout globals); this is an explicit, platform-provided identifier.
  customerId: z.string().max(200).nullable().optional(),
  properties: z.record(z.string(), z.unknown()).nullable().optional(),
  device: trackingDeviceSchema.nullable().optional(),
})

export const aggregateCampaignLinksSchema = z.object({
  metricDate: dateOnlySchema.optional(),
})

// --- Native product catalogue (migration 047) ---------------------------------------------
//
// Shape-level validation only. The rules that depend on the chosen product type -- which types
// carry a stock code, which need a price, that a bundle has components and a variable product
// has priced variants -- live in products/catalog-service.ts, because they are business rules
// about a product rather than facts about the request body.

const productMoneySchema = z.number().finite().min(0).max(1_000_000_000)
const productQuantitySchema = z.number().finite().min(0).max(1_000_000_000)

const productComponentSchema = z.object({
  componentRef: z.string().min(1).max(200).nullable().default(null),
  customName: z.string().max(200).nullable().default(null),
  customStock: productQuantitySchema.nullable().default(null),
  requiredQuantity: z.number().finite().positive().max(1_000_000_000),
  requiredUnit: z.enum(PRODUCT_UNITS),
  stockUnit: z.enum(PRODUCT_UNITS),
  conversionFactor: z.number().finite().positive().max(1_000_000).nullable().default(null),
  note: z.string().max(500).nullable().default(null),
})

const productVariantOptionSchema = z.object({
  name: z.string().min(1).max(120),
  values: z.array(z.string().min(1).max(120)).max(50),
})

const productVariantSchema = z.object({
  sku: z.string().max(120).nullable().default(null),
  price: productMoneySchema.nullable().default(null),
  stock: productQuantitySchema.nullable().default(null),
  optionValues: z.array(z.string().min(1).max(120)).max(8),
})

// A closed set rather than free-form jsonb: unknown keys are dropped, so a typo in the client
// cannot quietly persist a field nothing will ever read back.
const productAttributesSchema = z.object({
  unitsPerCarton: productQuantitySchema.nullable().optional(),
  linkedUnitProductId: z.string().max(200).nullable().optional(),
  supplier: z.string().max(200).nullable().optional(),
  stockNotes: z.string().max(500).nullable().optional(),
  stockLocation: z.string().max(200).nullable().optional(),
  batchNumber: z.string().max(120).nullable().optional(),
  brand: z.string().max(200).nullable().optional(),
  model: z.string().max(200).nullable().optional(),
  barcode: z.string().max(120).nullable().optional(),
  countryOfOrigin: z.string().max(200).nullable().optional(),
  minPurchase: productQuantitySchema.nullable().optional(),
  internalNotes: z.string().max(1000).nullable().optional(),
  expiryDate: dateOnlySchema.nullable().optional(),
  pricingType: z.string().max(60).nullable().optional(),
  serviceDuration: productQuantitySchema.nullable().optional(),
  serviceDurationUnit: z.string().max(30).nullable().optional(),
  deliveryMethod: z.string().max(60).nullable().optional(),
  bookingEnabled: z.boolean().nullable().optional(),
  offerPrice: productMoneySchema.nullable().optional(),
  systemRequirements: z.string().max(1000).nullable().optional(),
  productLanguage: z.string().max(60).nullable().optional(),
  preparationMinutes: productQuantitySchema.nullable().optional(),
})

export const createProductSchema = z.object({
  productType: z.enum(PRODUCT_TYPES),
  name: z.string().min(1).max(200),
  sku: z.string().max(120).nullable().optional().default(null),
  category: z.string().max(200).default(""),
  description: z.string().max(2000).default(""),
  status: z.enum(PRODUCT_STATUSES).default("draft"),
  currency: z.string().length(3).default("SAR"),
  baseUnit: z.string().max(60).nullable().optional().default(null),
  sellPrice: productMoneySchema.nullable().optional().default(null),
  costPrice: productMoneySchema.nullable().optional().default(null),
  stockQuantity: productQuantitySchema.nullable().optional().default(null),
  minStock: productQuantitySchema.nullable().optional().default(null),
  // Already-hosted URLs, uploaded separately via POST /v1/products/images -- this schema stores
  // what it is given rather than accepting raw file bytes itself.
  imageUrls: z.array(z.string().url().max(2000)).max(12).default([]),
  attributes: productAttributesSchema.default({}),
  components: z.array(productComponentSchema).max(100).default([]),
  variantOptions: z.array(productVariantOptionSchema).max(8).default([]),
  variants: z.array(productVariantSchema).max(200).default([]),
  // Null means "use the organization's default rate" -- see catalog-types.ts's CreateProductInput.
  taxRateId: z.string().uuid().nullable().optional().default(null),
  priceIncludesTax: z.boolean().default(false),
  // Which workspace (branch) this product belongs to -- the Add Product form makes this a
  // required choice, but it's optional here too so a caller that never sends one (bulk import,
  // an older client) still falls back to the request's own active-workspace context, same as
  // before this field existed. See server.ts's product create route.
  workspaceId: z.string().uuid().nullable().optional().default(null),
})

// A products-list "select several, change their status" quick action -- see
// ProductCatalogService.bulkUpdateStatus.
export const bulkUpdateProductStatusSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(PRODUCT_STATUSES),
})

// A bulk spreadsheet import of native products -- every field is a plain string (or null), exactly like a
// spreadsheet cell, since ProductCatalogService.bulkImport() does the real type coercion and
// per-row validation (the same rules createProductSchema/create() already enforce for one
// product). name is deliberately not required at the schema level -- an invalid row is skipped
// and reported back, not one bad row failing the whole file.
export const bulkImportProductsSchema = z.object({
  products: z
    .array(
      z.object({
        name: z.string().max(200),
        sku: z.string().max(120).nullable().optional().default(null),
        category: z.string().max(200).nullable().optional().default(null),
        productType: z.string().max(40).nullable().optional().default(null),
        status: z.string().max(40).nullable().optional().default(null),
        costPrice: z.string().max(40).nullable().optional().default(null),
        sellPrice: z.string().max(40).nullable().optional().default(null),
        stockQuantity: z.string().max(40).nullable().optional().default(null),
        minStock: z.string().max(40).nullable().optional().default(null),
        baseUnit: z.string().max(60).nullable().optional().default(null),
        description: z.string().max(2000).nullable().optional().default(null),
        ref: z.string().max(120).nullable().optional().default(null),
        options: z.string().max(1000).nullable().optional().default(null),
        variants: z
          .array(
            z.object({
              options: z
                .array(z.object({ name: z.string().max(100), value: z.string().max(100) }))
                .max(5),
              sku: z.string().max(120).nullable().optional().default(null),
              price: z.string().max(40).nullable().optional().default(null),
              stock: z.string().max(40).nullable().optional().default(null),
            })
          )
          .max(200)
          .optional()
          .default([]),
        components: z
          .array(
            z.object({
              component: z.string().max(200),
              quantity: z.string().max(40).nullable().optional().default(null),
              unit: z.string().max(60).nullable().optional().default(null),
              conversionFactor: z.string().max(40).nullable().optional().default(null),
            })
          )
          .max(100)
          .optional()
          .default([]),
        sourceRow: z.number().int().positive().nullable().optional().default(null),
      })
    )
    .min(1)
    .max(1000),
})

// A per-organization named tax rate -- see tax-rates-service.ts and migration 068_tax_rates.sql.
export const createTaxRateSchema = z.object({
  name: z.string().min(1).max(120),
  type: z.enum(TAX_RATE_TYPES),
  ratePercent: z.number().min(0).max(100),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
})

// Every field optional -- an edit only ever sends what actually changed, same convention as
// updateCustomerSchema below.
export const updateTaxRateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  type: z.enum(TAX_RATE_TYPES).optional(),
  ratePercent: z.number().min(0).max(100).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

// Settings -> الضرائب -> "الأسعار تشمل الضريبة", applied to every existing priced product at once
// -- see ProductCatalogService.applyPriceTaxConvention.
export const applyProductsTaxConventionSchema = z.object({
  includeTax: z.boolean(),
})

// A native (Madar-authored) customer -- see native-customers-service.ts and migration
// 060_native_customers.sql.
export const createCustomerSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().max(160).nullable().optional().default(null),
  phone: z.string().max(30).nullable().optional().default(null),
  notes: z.string().max(500).nullable().optional().default(null),
  region: z.string().max(120).nullable().optional().default(null),
  // B2B identity + Saudi National Address, for a VAT-registered business customer -- lets a sale
  // to them carry the BUYER's own VAT number/address on the invoice, the same way the seller's
  // own already does (see migration 067_pos_invoice_zatca.sql). All optional -- a walk-in
  // customer never fills any of this in.
  isBusinessCustomer: z.boolean().optional().default(false),
  vatNumber: z.string().max(30).nullable().optional().default(null),
  commercialRegistration: z.string().max(30).nullable().optional().default(null),
  buildingNumber: z.string().max(10).nullable().optional().default(null),
  secondaryNumber: z.string().max(10).nullable().optional().default(null),
  street: z.string().max(160).nullable().optional().default(null),
  city: z.string().max(120).nullable().optional().default(null),
  district: z.string().max(120).nullable().optional().default(null),
  postalCode: z.string().max(10).nullable().optional().default(null),
  countryCode: z.string().max(3).nullable().optional().default("SA"),
})

// A partial edit of a native customer's own fields -- every field optional, since an edit only
// ever sends what actually changed (see NativeCustomersService.update).
export const updateCustomerSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  email: z.string().max(160).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  region: z.string().max(120).nullable().optional(),
  isBusinessCustomer: z.boolean().optional(),
  vatNumber: z.string().max(30).nullable().optional(),
  commercialRegistration: z.string().max(30).nullable().optional(),
  buildingNumber: z.string().max(10).nullable().optional(),
  secondaryNumber: z.string().max(10).nullable().optional(),
  street: z.string().max(160).nullable().optional(),
  city: z.string().max(120).nullable().optional(),
  district: z.string().max(120).nullable().optional(),
  postalCode: z.string().max(10).nullable().optional(),
  countryCode: z.string().max(3).nullable().optional(),
})

// A bulk CSV import of native customers -- name is deliberately not required at the schema
// level (unlike createCustomerSchema) because an invalid row should be skipped and reported
// back, not fail the whole request; NativeCustomersService.bulkImport does that per-row check.
export const bulkImportCustomersSchema = z.object({
  customers: z
    .array(
      z.object({
        name: z.string().max(120),
        email: z.string().max(160).nullable().optional().default(null),
        phone: z.string().max(30).nullable().optional().default(null),
        region: z.string().max(120).nullable().optional().default(null),
      })
    )
    .min(1)
    .max(1000),
})

// A receipt ("سند قبض" -- also how a wallet top-up now works, since both credit the same real
// account) or payment/disbursement ("سند صرف") against a customer's unified account balance --
// see migration 066_customer_unified_account.sql and
// NativeCustomersService.createAccountTransaction. Attachments are optional and uploaded inline
// with the voucher, same contentType/dataBase64 shape as uploadAvatarSchema, capped at 5MB each
// to match the mockup's stated limit.
export const createBalanceVoucherSchema = z.object({
  amount: z.number().positive(),
  taxInclusive: z.boolean().optional().default(false),
  taxAmount: z.number().nonnegative().optional().default(0),
  paymentMethodCode: z.string().min(1).max(60),
  notes: z.string().max(500).nullable().optional().default(null),
  // The voucher's own recorded date -- defaults to today in the UI, but stays editable (e.g. to
  // backdate a receipt collected earlier and only entered now). Omitted or left empty falls back
  // to the database's own now() default, same as before this field existed.
  transactionDate: z.string().min(1).optional(),
  attachments: z
    .array(
      z.object({
        contentType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
        dataBase64: z.string().min(1),
      })
    )
    .max(5)
    .optional()
    .default([]),
})

// Per-device settings. Keyed to deviceType via the discriminated union below, so a printer's
// settings are actually validated against printer fields instead of silently being checked
// against the scale's shape (and anything that didn't happen to also be a scale field being
// dropped) -- which is what a single shared `settings` schema used to do regardless of the
// row's real deviceType.
const deviceScaleSettingsSchema = z.object({
  defaultWeightUnit: z.enum(WEIGHT_UNITS),
  trailingDigits: z.enum(TRAILING_DIGIT_MEANINGS),
  indicatorStart: z.number().int().min(1).max(255),
  decimals: z.number().int().min(0).max(4),
  autoZero: z.boolean(),
  blockUnstableWeight: z.boolean(),
})

const devicePrinterSettingsSchema = z.object({
  role: z.enum(PRINTER_ROLES),
  paperWidth: z.enum(PAPER_WIDTHS),
  printDirection: z.enum(PRINT_DIRECTIONS),
  printDensity: z.enum(PRINT_DENSITIES),
  charset: z.enum(PRINTER_CHARSETS),
  networkAddress: z.string().max(120).nullable(),
  autoCut: z.boolean(),
  printLogo: z.boolean(),
  extraCopy: z.boolean(),
  footerText: z.string().max(200).nullable(),
})

const baseDeviceFields = {
  name: z.string().min(1).max(120),
  model: z.string().max(120).nullable().default(null),
  description: z.string().max(300).nullable().default(null),
  connection: z.enum(DEVICE_CONNECTIONS),
  // COM3, USB, or an address -- the shape follows the connection, so it stays free text.
  port: z.string().max(60).nullable().default(null),
  baudRate: z
    .number()
    .int()
    .refine((rate) => (BAUD_RATES as readonly number[]).includes(rate), {
      message: "Unsupported baud rate",
    })
    .nullable()
    .default(null),
  enabled: z.boolean().default(true),
}

// Every kind besides scale/receipt_printer stores an empty object rather than a null, so the
// column always holds a readable shape even though nothing has a per-unit setting to put there
// yet.
const emptyDeviceSettingsSchema = z.object({}).default({})

export const posDeviceSchema = z.discriminatedUnion("deviceType", [
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("scale"),
    settings: deviceScaleSettingsSchema.partial().default({}),
  }),
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("receipt_printer"),
    settings: devicePrinterSettingsSchema.partial().default({}),
  }),
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("barcode_scanner"),
    settings: emptyDeviceSettingsSchema,
  }),
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("cash_drawer"),
    settings: emptyDeviceSettingsSchema,
  }),
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("customer_display"),
    settings: emptyDeviceSettingsSchema,
  }),
  z.object({
    ...baseDeviceFields,
    deviceType: z.literal("card_reader"),
    settings: emptyDeviceSettingsSchema,
  }),
])

// A cashier's session at a branch -- opened with a counted starting float, closed with a counted
// ending one. Amounts are counted cash, never negative.
export const openShiftSchema = z.object({
  // Explicit rather than inferred from the caller's own session workspace: this screen manages
  // every branch's shifts at once, and the admin opening one on a cashier's behalf picks which
  // branch it belongs to.
  workspaceId: z.string().uuid(),
  cashierUserId: z.string().uuid(),
  openingCashAmount: z.number().min(0),
  openingNotes: z.string().max(500).nullable().optional().default(null),
})

export const closeShiftSchema = z.object({
  closingCashAmount: z.number().min(0),
  closingNotes: z.string().max(500).nullable().optional().default(null),
})

export const recordCashMovementSchema = z.object({
  type: z.enum(["withdrawal", "deposit"]),
  amount: z.number().positive(),
  note: z.string().max(300).nullable().optional().default(null),
})

// A line item is a snapshot at the moment of sale, not a live reference: productId carries
// whatever id the picker had (a native product's uuid, a synced storefront product's external
// id, or nothing for a hand-typed line), but productName/unitPrice are what the invoice actually
// reads, so a later price change or product deletion never rewrites history.
export const createInvoiceItemSchema = z.object({
  productId: z.string().max(120).nullable().optional().default(null),
  // Which specific combination of a "variable" product (size/color etc.) this line actually is --
  // see PosInvoicesService.computeStockConsumption, which decrements this exact variant's own
  // stock rather than the parent product's.
  variantId: z.string().uuid().nullable().optional().default(null),
  productName: z.string().min(1).max(200),
  unitPrice: z.number().min(0),
  quantity: z.number().positive(),
  // A discount applied to just this line, distinct from the invoice's own order-wide
  // discountAmount below -- see migration 071_pos_invoice_item_discount.sql.
  discountAmount: z.number().min(0).optional().default(0),
  // The automatic promotion applied to this line and its discount (net) -- see migration 156.
  promotionId: z.string().uuid().nullable().optional().default(null),
  promotionDiscountAmount: z.number().min(0).optional().default(0),
})

// One settling line -- an invoice can be paid across more than one of these (see
// PosInvoicesService.create(), migration 062_pos_split_payments.sql).
export const createInvoicePaymentSchema = z.object({
  paymentMethodCode: z.string().min(1).max(60),
  amount: z.number().positive(),
})

export const createSavedNoteSchema = z.object({
  title: z.string().min(1).max(120),
  lines: z.array(noteLineSchema).min(1).max(10),
  isDefault: z.boolean().default(false),
})

export const updateSavedNoteSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  lines: z.array(noteLineSchema).min(1).max(10).optional(),
  isDefault: z.boolean().optional(),
})

export const createInvoiceSchema = z.object({
  // Null customer name is a deliberate value, not a missing field -- it is how "عميل نقدي"
  // (walk-in, no customer) is recorded.
  customerName: z.string().max(120).nullable().optional().default(null),
  customerPhone: z.string().max(30).nullable().optional().default(null),
  // A real customer this sale is attributed to -- required whenever a payment line uses a
  // "credit" (آجل) method, since that amount has to land on an actual account.
  customerId: z.string().uuid().nullable().optional().default(null),
  // The salesperson the sale is credited to -- an active member of the branch (see
  // PosInvoicesService.listSalesPeople).
  salesPersonUserId: z.string().uuid().nullable().optional().default(null),
  payments: z.array(createInvoicePaymentSchema).min(1),
  discountAmount: z.number().min(0).default(0),
  notes: z.string().max(500).nullable().optional().default(null),
  notesLines: z.array(noteLineSchema).max(10).nullable().optional().default(null),
  items: z.array(createInvoiceItemSchema).min(1),
  // The POS offline queue's client-generated uuid for this sale attempt -- see
  // PosInvoicesService.create()'s idempotency check. null/omitted for every ordinary online sale.
  idempotencyKey: z.string().uuid().nullable().optional().default(null),
  // A loyalty reward used on this sale (see invoices-service.ts's InvoiceLoyaltyReward).
  loyaltyReward: z
    .object({
      rewardId: z.string().uuid().nullable().optional(),
      redemptionId: z.string().uuid().nullable().optional(),
      late: z.boolean().optional(),
    })
    .refine((value) => Boolean(value.rewardId) !== Boolean(value.redemptionId))
    .nullable()
    .optional(),
})

// What a sale would come to, before paying (POST /v1/pos/invoices/quote): the items and the
// order discount only.
export const quoteInvoiceSchema = z.object({
  discountAmount: z.number().min(0).default(0),
  items: z.array(createInvoiceItemSchema).min(1),
})

// madar_orders/madar_order_items' money columns are all numeric(12, 2) -- max ~9,999,999,999.99.
// This caps individual inputs well under that (a typo'd or scanned-barcode value like
// "302013937800009" landing in a price field used to reach the INSERT raw and fail with Postgres's
// own "numeric field overflow", surfaced to the user as an opaque generic error). The aggregate
// subtotal/tax/total can still exceed the column even with every field individually under this
// cap (e.g. a huge quantity) -- see MadarOrdersService.create()'s own total-amount guard for that.
const MONEY_FIELD_MAX = 999_999_999.99

// One line item of a Madar-created order -- see createMadarOrderSchema. Distinct from
// createInvoiceItemSchema: adds sku/costPrice/weight, which Salla's External Orders API accepts
// per-product; variantId mirrors createInvoiceItemSchema's own field exactly (stock consumption
// now applies here too -- see MadarOrdersService.create()).
export const createMadarOrderItemSchema = z.object({
  productId: z.string().uuid().nullable().optional().default(null),
  variantId: z.string().uuid().nullable().optional().default(null),
  productName: z.string().min(1).max(200),
  sku: z.string().max(100).nullable().optional().default(null),
  unitPrice: z.number().min(0).max(MONEY_FIELD_MAX),
  quantity: z.number().positive().max(100_000),
  discountAmount: z.number().min(0).max(MONEY_FIELD_MAX).optional().default(0),
  costPrice: z.number().min(0).max(MONEY_FIELD_MAX).nullable().optional().default(null),
  weight: z.number().min(0).max(100_000).nullable().optional().default(null),
})

// The receiver Salla's External Orders API requires -- all four fields are mandatory on Salla's
// side, which is why none of them default to null the way the order-level customer fields do.
export const madarOrderReceiverSchema = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().min(1).max(30),
  countryCode: z.string().min(2).max(3).default("SA"),
  email: z.string().email().nullable().optional().default(null),
  notify: z.boolean().default(true),
})

// Only present when deliveryMethod is 'shipping' -- Salla requires country+city together on its
// own ship_to object, so this whole object is omitted rather than sent half-empty for pickup.
export const madarOrderShipToSchema = z.object({
  country: z.string().min(1).max(100),
  city: z.string().min(1).max(100),
  district: z.string().max(100).nullable().optional().default(null),
  address: z.string().max(300).nullable().optional().default(null),
  postalCode: z.string().max(20).nullable().optional().default(null),
})

// A Madar-created order ("طلب يدوي") -- see MadarOrdersService.create(). Distinct from
// createInvoiceSchema: no payments[]/cashier/shift concepts (this isn't a POS sale), but adds
// the receiver/shipping/discount shape Salla's External Orders API requires for the push that
// follows local creation.
export const createMadarOrderSchema = z.object({
  customerName: z.string().min(1).max(120),
  customerPhone: z.string().max(30).nullable().optional().default(null),
  customerEmail: z.string().email().max(200).nullable().optional().default(null),
  customerId: z.string().uuid().nullable().optional().default(null),
  isGuestCustomer: z.boolean().default(true),
  paymentStatus: z.enum(["paid", "pending"]).default("pending"),
  paymentMethodCode: z.string().min(1).max(60),
  receiver: madarOrderReceiverSchema,
  deliveryMethod: z.enum(["shipping", "pickup"]).nullable().optional().default(null),
  shipTo: madarOrderShipToSchema.nullable().optional().default(null),
  courierId: z.string().max(100).nullable().optional().default(null),
  shippingCost: z.number().min(0).max(MONEY_FIELD_MAX).default(0),
  discountCode: z.string().max(60).nullable().optional().default(null),
  discountAmount: z.number().min(0).max(MONEY_FIELD_MAX).default(0),
  shippingDiscountAmount: z.number().min(0).max(MONEY_FIELD_MAX).default(0),
  notes: z.string().max(500).nullable().optional().default(null),
  items: z.array(createMadarOrderItemSchema).min(1),
})

// A parked cart -- same item/customer/discount/notes shape as createInvoiceSchema, minus a
// payment method (not chosen yet, that only happens at actual checkout). workspaceId travels
// explicitly in the body, the same way openShiftSchema takes it, rather than being inferred.
export const holdOrderSchema = z.object({
  workspaceId: z.string().min(1),
  customerName: z.string().max(120).nullable().optional().default(null),
  customerPhone: z.string().max(30).nullable().optional().default(null),
  discountAmount: z.number().min(0).default(0),
  notes: z.string().max(500).nullable().optional().default(null),
  notesLines: z.array(noteLineSchema).max(10).nullable().optional().default(null),
  items: z.array(createInvoiceItemSchema).min(1),
})

// "returned" is no longer a valid value here -- a return is now its own real, itemized event
// (see createInvoiceReturnSchema below and PosInvoicesService.createReturn()), not a blunt
// whole-invoice status flip.
export const invoiceStatusSchema = z.object({
  status: z.enum(["cancelled"]),
})

// One line of a return -- invoiceItemId names the exact pos_invoice_items row (not just a
// product), since two lines on the same invoice could share a product, and quantity is only ever
// what's actually being returned THIS event (createReturn() itself enforces it can't exceed
// what's still left on that line).
export const createInvoiceReturnItemSchema = z.object({
  invoiceItemId: z.string().uuid(),
  quantity: z.number().positive(),
  // false: it came back damaged and is not put back into stock.
  restock: z.boolean().optional(),
})

// Unlike a sale's own payment lines, amount is optional here -- a single-method refund (the
// common case) always refunds the return's own computed total, so the caller doesn't have to
// already know that total just to ask for it. It becomes required the moment there's more than
// one line (see PosInvoicesService.createReturn()), since a split can't be inferred.
export const createInvoiceReturnPaymentSchema = z.object({
  paymentMethodCode: z.string().min(1).max(60),
  amount: z.number().positive().optional(),
})

export const createInvoiceReturnSchema = z.object({
  items: z.array(createInvoiceReturnItemSchema).min(1),
  // The refund can be split across more than one method (half cash, half store credit, etc.) --
  // every method used must be one this branch has enabled, and once there's more than one line
  // their amounts must sum to exactly what this return actually totals (see
  // PosInvoicesService.createReturn()).
  payments: z.array(createInvoiceReturnPaymentSchema).min(1),
  notes: z.string().max(500).nullable().optional().default(null),
  // Why it came back: size, color, defect or other.
  reason: z.enum(["size", "color", "defect", "other"]).nullable().optional(),
})

// A cashier exchange (PosInvoicesService.createExchange): lines of the original sale coming back,
// the new items going out, and how the difference is settled.
export const createInvoiceExchangeSchema = z.object({
  returnItems: z.array(createInvoiceReturnItemSchema).min(1),
  reason: z.enum(["size", "color", "defect", "other"]),
  notes: z.string().max(500).nullable().optional().default(null),
  items: z.array(createInvoiceItemSchema).min(1),
  discountAmount: z.number().min(0).default(0),
  salesPersonUserId: z.string().uuid().nullable().optional().default(null),
  // What the customer pays when the new items cost more (one line is taken as the whole rest).
  payments: z.array(createInvoicePaymentSchema).default([]),
  // When the new items cost less.
  refund: z
    .union([
      z.object({ paymentMethodCode: z.string().min(1).max(60) }),
      z.object({ toCustomerBalance: z.literal(true) }),
    ])
    .nullable()
    .optional()
    .default(null),
  idempotencyKey: z.string().uuid().nullable().optional().default(null),
})

export const paymentMethodUpdateSchema = z.object({
  enabled: z.boolean(),
  // Percent, not basis points -- the screen and the provider's contract both talk in percent.
  feePercent: z.number().min(0).max(100),
  // Provider-linking fields with no dedicated column -- stored in pos_payment_methods.settings
  // jsonb, the same free-form pattern workspace metadata already uses for branch fields.
  merchantId: z.string().max(120).nullable().default(null),
  apiKey: z.string().max(300).nullable().default(null),
  // Only applied when the target row is a branch's own method -- see save()'s own comment.
  name: z.string().min(1).max(120).optional(),
  subtitle: z.string().max(200).nullable().optional(),
})

export const customPaymentMethodSchema = paymentMethodUpdateSchema.extend({
  // Lowercase, no spaces: the code is how a till refers to the method, not what it displays.
  code: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9_]+$/, "Use lowercase letters, digits and underscores"),
  name: z.string().min(1).max(120),
  subtitle: z.string().max(200).nullable().default(null),
  kind: z.enum(PAYMENT_KINDS),
})

// ZATCA Phase 2 device onboarding -- see zatca-devices-service.ts. Step 1 (no live ZATCA
// dependency): generates a real CSR from these fields.
// Sending a POS invoice to the customer on WhatsApp (whatsapp/invoice-sender.ts checks the number).
export const sendInvoiceWhatsAppSchema = z.object({
  phone: z.string().trim().min(8).max(20),
})

export const createZatcaDeviceSchema = z.object({
  workspaceId: z.string().uuid().nullable().optional().default(null),
  commonName: z.string().min(1).max(120),
  environment: z.enum(["sandbox", "simulation", "production"]),
  vatNumber: z.string().min(15).max(15),
  organizationName: z.string().min(1).max(200),
  organizationUnit: z.string().min(1).max(120),
  egsSerialNumber: z.string().min(1).max(200),
  location: z.string().min(1).max(200),
  industry: z.string().min(1).max(120),
})

// Step 2 -- the one call gated on a real Fatoora-portal OTP the taxpayer supplies themselves.
export const submitZatcaComplianceOtpSchema = z.object({
  otp: z.string().min(1).max(20),
})

// Activating an application Madar Admin sells as free (see activateFreeApplication).
export const activateFreeApplicationSchema = z.object({
  application: z.enum([
    "advertising",
    "ecommerce",
    "pos",
    "madarApps",
    "procurement",
    "expenses",
    "ai",
    "customReports",
    "promotions",
    "invoicing",
    "accounting",
    "booking",
    "loyalty",
    "menu",
    "whatsapp",
    "crm",
    "madarComplete",
  ]),
})

// Free trial -- instant self-service activation (no payment receipt, no staff review), one-time
// per organization+application; "madarComplete" tries every application at once. See
// command-handlers.ts's startApplicationTrial.
export const startApplicationTrialSchema = z.object({
  application: z.enum([
    "advertising",
    "ecommerce",
    "pos",
    "madarApps",
    "procurement",
    "expenses",
    "ai",
    "customReports",
    "promotions",
    "invoicing",
    "accounting",
    "booking",
    "loyalty",
    "menu",
    "whatsapp",
    "crm",
    "madarComplete",
  ]),
})

// AI chat -- a session is scoped to exactly one activated application category (see
// src/identity-platform/ai-chat/guards.ts); the backend only ever offers that category's tools.
export const createChatSessionSchema = z.object({
  applicationCategory: z.enum([
    "advertising",
    "ecommerce",
    "pos",
    "madarApps",
    "procurement",
    "expenses",
  ]),
})

export const sendChatMessageSchema = z.object({
  content: z.string().min(1).max(4000),
})

// Procurement (Suppliers / Purchases / Purchase Returns / Supplier Vouchers) -- see
// src/identity-platform/procurement/. Shapes mirror the frontend's SupplierFormValues/
// PurchaseFormValues/ReturnFormValues/voucher-create inputs 1:1; the forms already collect
// exactly what the backend needs.

const supplierBankDetailsSchema = z.object({
  bankName: z.string().max(200).default(""),
  accountName: z.string().max(200).default(""),
  accountType: z.enum(["savings", "current", "other"]).default("savings"),
  accountNumber: z.string().max(100).default(""),
  // SAR is the only currency procurement supports -- see purchases.currency's own note below.
  currency: z.literal("SAR").default("SAR"),
  swiftIban: z.string().max(100).default(""),
  branchCode: z.string().max(100).default(""),
  bankCity: z.string().max(200).default(""),
  isPrimaryAccount: z.boolean().default(false),
  isDefaultForPayments: z.boolean().default(false),
})

const supplierCompanyDetailsSchema = z.object({
  companyImageUrl: z.string().url().max(2000).nullable().default(null),
  companyName: z.string().max(200).default(""),
  companyEmail: z.string().max(200).default(""),
  companyPhone: z.string().max(60).default(""),
  website: z.string().max(300).default(""),
  address: z.string().max(500).default(""),
  taxNumber: z.string().max(100).default(""),
  vatType: z.enum(["standard", "zero_rated", "exempt", "not_registered"]).nullable().default(null),
  industryType: z.string().max(200).default(""),
})

export const createSupplierSchema = z.object({
  imageUrl: z.string().url().max(2000).nullable().optional().default(null),
  name: z.string().min(1).max(200),
  email: z.string().max(200).default(""),
  phone: z.string().max(60).default(""),
  kind: z.enum(["local", "international"]),
  country: z.string().max(200).default(""),
  city: z.string().max(200).default(""),
  paymentTerms: z
    .enum(["prepaid", "cod", "net15", "net30", "net45", "net60"])
    .nullable()
    .optional()
    .default(null),
  address: z.string().max(500).default(""),
  bankDetails: supplierBankDetailsSchema,
  companyDetails: supplierCompanyDetailsSchema,
})

export const bulkUpdateSupplierStatusSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(["active", "inactive"]),
})

export const uploadSupplierImageSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  dataBase64: z.string().min(1),
})

const purchaseLineItemSchema = z.object({
  productId: z.string().uuid(),
  netUnitCost: productMoneySchema,
  qty: z.number().finite().positive().max(1_000_000),
  discount: productMoneySchema.default(0),
  taxPercent: z.number().finite().min(0).max(100).default(0),
})

export const createPurchaseSchema = z.object({
  supplierId: z.string().uuid(),
  warehouseId: z.string().min(1).max(64),
  date: z.string().min(1),
  dueDate: z.string().nullable().optional().default(null),
  deliveryDate: z.string().nullable().optional().default(null),
  status: z.enum(["received", "pending"]).default("pending"),
  items: z.array(purchaseLineItemSchema).min(1).max(200),
  orderTaxPercent: z.number().finite().min(0).max(100).default(0),
  discountAmount: productMoneySchema.default(0),
  shippingAmount: productMoneySchema.default(0),
  otherCosts: productMoneySchema.default(0),
  // SAR is the only currency procurement supports.
  currency: z.literal("SAR").default("SAR"),
  paymentMethod: z
    .enum(["cash", "bank_transfer", "card", "cheque"])
    .nullable()
    .optional()
    .default(null),
  referenceNumber: z.string().max(200).default(""),
  note: z.string().max(2000).default(""),
  // The supplier's own invoice, uploaded through /v1/purchases/invoice-scan.
  invoiceAttachmentUrl: z.string().url().max(2000).nullable().optional().default(null),
})

// ~8MB of file, base64-encoded.
export const scanSupplierInvoiceSchema = z.object({
  supplierId: z.string().uuid(),
  fileBase64: z.string().min(1).max(11_200_000),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
})

export const rememberSupplierCodesSchema = z.object({
  supplierId: z.string().uuid(),
  links: z
    .array(
      z.object({
        code: z.string().trim().max(200).nullable(),
        name: z.string().trim().min(1).max(300),
        productId: z.string().uuid(),
      })
    )
    .min(1)
    .max(200),
})

const returnLineItemSchema = z.object({
  productId: z.string().uuid(),
  qty: z.number().finite().positive().max(1_000_000),
})

export const createPurchaseReturnSchema = z.object({
  purchaseId: z.string().uuid(),
  warehouseId: z.string().min(1).max(64),
  items: z.array(returnLineItemSchema).min(1).max(200),
  returnDate: z.string().min(1),
  notes: z.string().max(2000).default(""),
})

export const createSupplierVoucherSchema = z.object({
  supplierId: z.string().uuid(),
  purchaseId: z.string().uuid().nullable().optional().default(null),
  type: z.enum(["receipt", "payment"]),
  amount: productMoneySchema,
  taxInclusive: z.boolean().default(false),
  taxAmount: productMoneySchema.default(0),
  paymentMethod: z.enum(["cash", "card", "transfer"]),
  notes: z.string().max(2000).default(""),
  transactionDate: z.string().min(1),
})

export const createExpenseCategorySchema = z.object({
  name: z.string().min(1).max(120),
})

// A receipt or invoice file of an expense.
const expenseAttachmentSchema = z.object({
  contentType: z.enum(["application/pdf", "image/png", "image/jpeg", "image/webp"]),
  dataBase64: z.string().min(1),
})

export const createExpenseSchema = z.object({
  workspaceId: z.string().uuid(),
  categoryId: z.string().uuid(),
  name: z.string().min(1).max(200),
  amount: z.number().finite().positive().max(1_000_000_000),
  paymentMethod: z.enum(["cash", "bank_transfer", "card", "cheque"]),
  taxInclusive: z.boolean().default(false),
  expenseDate: z.string().min(1),
  referenceNumber: z.string().max(200).default(""),
  notes: z.string().max(2000).default(""),
  // The receipt or invoice, attached while adding the expense.
  attachments: z.array(expenseAttachmentSchema).max(5).optional().default([]),
})

export const addExpenseAttachmentsSchema = z.object({
  attachments: z.array(expenseAttachmentSchema).min(1).max(5),
})
export const removeExpenseAttachmentSchema = z.object({ url: z.string().min(1).max(600) })

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A date as YYYY-MM-DD")
// An expense that repeats (expenses/recurrences.ts).
export const createExpenseRecurrenceSchema = z.object({
  workspaceId: z.string().uuid(),
  categoryId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  amount: z.number().finite().positive().max(1_000_000_000),
  paymentMethod: z.enum(["cash", "bank_transfer", "card", "cheque"]),
  taxInclusive: z.boolean().default(false),
  notes: z.string().max(2000).default(""),
  frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]),
  // The first due date.
  startDate: day,
  // The last date it may fall on; none means it goes on until stopped.
  endDate: day.nullable().optional().default(null),
})
export const patchExpenseRecurrenceSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  amount: z.number().finite().positive().max(1_000_000_000).optional(),
  status: z.enum(["active", "paused"]).optional(),
  endDate: day.nullable().optional(),
})

// An e-commerce connection's sync components -- at least one must stay on.
export const syncComponentsSchema = z
  .object({ products: z.boolean(), orders: z.boolean(), customers: z.boolean() })
  .refine((value) => value.products || value.orders || value.customers, {
    message: "Keep at least one component syncing.",
  })

// Products -> Categories (see products/categories-service.ts).
// z.guid() rather than .uuid(): any UUID-shaped id, including hand-made seed ids that aren't
// strictly RFC 4122 (the products table accepts them).
export const markNotificationsReadSchema = z.object({
  ids: z.array(z.guid()).min(1).max(200),
})

export const createStockTransferSchema = z.object({
  fromWorkspaceId: z.guid(),
  toWorkspaceId: z.guid(),
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(1000).default(""),
  items: z
    .array(
      z.object({
        productId: z.guid(),
        quantity: z.number().finite().positive().max(1_000_000),
      })
    )
    .min(1)
    .max(200),
})

const stockCountItemsSchema = z
  .array(
    z.object({
      productId: z.guid(),
      countedQuantity: z.number().finite().min(0).max(100_000_000),
    })
  )
  .max(5000)

export const createStockCountSchema = z.object({
  workspaceId: z.guid(),
  countDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(1000).default(""),
  items: stockCountItemsSchema.default([]),
})

export const updateStockCountSchema = createStockCountSchema.omit({ workspaceId: true })

export const createProductCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
})

export const bulkProductCategoryStatusSchema = z.object({
  names: z.array(z.string().trim().min(1).max(200)).min(1).max(500),
  status: z.enum(["active", "inactive"]),
})

export const bulkDeleteProductCategoriesSchema = z.object({
  names: z.array(z.string().trim().min(1).max(200)).min(1).max(500),
})

export const renameProductCategorySchema = z.object({
  name: z.string().trim().min(1).max(200),
  newName: z.string().trim().min(1).max(80),
})

export const deleteProductCategorySchema = z.object({
  name: z.string().trim().min(1).max(200),
})

export const productCategoryStatusSchema = z.object({
  name: z.string().trim().min(1).max(200),
  status: z.enum(["active", "inactive"]),
})

export const SALES_LEAD_BUSINESS_TYPES = [
  "retail",
  "restaurant",
  "services",
  "ecommerce",
  "other",
  // A company asking about Madar Business (its own contact page).
  "b2b",
] as const
export type SalesLeadBusinessType = (typeof SALES_LEAD_BUSINESS_TYPES)[number]

// madar.my's "talk to sales" form. `website` is a hidden field people never see: a bot that fills
// it is answered as if it worked, and nothing is stored.
export const salesLeadSchema = z.object({
  companyName: z.string().trim().min(2).max(160),
  phone: phoneNumberSchema,
  email: z
    .union([z.literal(""), z.string().trim().toLowerCase().email().max(254)])
    .optional()
    .transform((value) => (value ? value : null)),
  website: z.string().optional(),
  attribution: attributionSchema,
  // What kind of business it is, asked so the team can tell a merchant from someone who isn't
  // one before calling. Optional: a page loaded before the question existed doesn't send it.
  businessType: z.enum(SALES_LEAD_BUSINESS_TYPES).optional(),
  // The person's own name, on forms that ask for it (Madar Business's contact page).
  contactName: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((value) => (value ? value : null)),
})

// The form's last step: which Madar apps the lead is interested in, and anything else in words.
export const salesLeadInterestsSchema = z
  .object({
    interests: z
      .array(z.enum(["advertising", "ecommerce", "pos", "booking"]))
      .max(4)
      .default([]),
    other: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .optional()
      .transform((value) => value || null),
  })
  .refine((value) => value.interests.length > 0 || value.other, "Pick at least one.")

// A phone call the lead picked a time for: in the future, within the next month.
export const salesLeadCallSchema = z.object({
  callAt: z
    .string()
    .datetime({ offset: true })
    .refine((value) => {
      const at = new Date(value).getTime()
      return at > Date.now() - 5 * 60_000 && at < Date.now() + 31 * 86_400_000
    }, "Pick a time in the coming month."),
})

// The demo a lead booked on Cal.com right after the "talk to sales" form.
export const salesLeadMeetingSchema = z.object({
  startTime: z.string().datetime({ offset: true }),
  uid: z.string().max(128).nullable().optional(),
})

// A promotion (Promotions app) -- see promotions/service.ts.
const promotionTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable()
  .optional()
  .default(null)
export const promotionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  discountType: z.enum(["percent", "fixed"]),
  discountValue: z.number().positive(),
  maxDiscountPerUnit: z.number().positive().nullable().optional().default(null),
  amountIncludesTax: z.boolean().optional().default(true),
  scope: z.enum(["all", "products", "categories"]),
  productIds: z.array(z.string().uuid()).max(2000).optional().default([]),
  categories: z.array(z.string().trim().min(1).max(200)).max(500).optional().default([]),
  excludedProductIds: z.array(z.string().uuid()).max(2000).optional().default([]),
  workspaceIds: z.array(z.string().uuid()).max(200).optional().default([]),
  startsAt: z.string().datetime({ offset: true }).nullable().optional().default(null),
  endsAt: z.string().datetime({ offset: true }).nullable().optional().default(null),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional().default([]),
  startTime: promotionTimeSchema,
  endTime: promotionTimeSchema,
  licenceNumber: z.string().trim().max(100).nullable().optional().default(null),
  isPaused: z.boolean().optional().default(false),
})

// How the organization sends WhatsApp to customers -- see whatsapp/merchant-connection.ts.
export const whatsAppSendModeSchema = z.object({ sendMode: z.enum(["web", "business"]) })

// What the browser receives at the end of Meta's Embedded Signup.
export const whatsAppEmbeddedSignupSchema = z.object({
  code: z.string().trim().min(1).max(2000),
  wabaId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/),
  // Meta can leave it out for a number connected from the WhatsApp Business app (coexistence).
  phoneNumberId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/)
    .nullable()
    .optional(),
  // The number stays in use in the WhatsApp Business app on the merchant's phone.
  coexistence: z.boolean().optional().default(false),
})

// The daily store report on WhatsApp -- see whatsapp/daily-report.ts.
const dailyReportTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

// The daily ads report on WhatsApp: on or off, one send time and up to two numbers.
export const adsReportSettingsSchema = z.object({
  enabled: z.boolean(),
  sendTime: dailyReportTimeSchema,
  recipients: z
    .array(
      z.object({
        phone: z.string().trim().min(5).max(30),
        name: z.string().trim().max(80).optional().default(""),
      })
    )
    .max(2)
    .default([]),
})

export const dailyReportSettingsSchema = z.object({
  enabled: z.boolean(),
  // The first send's time -- older clients send only this.
  sendTime: dailyReportTimeSchema.optional(),
  // Up to three sends a day, each with an optional period (both from and to, or neither).
  schedules: z
    .array(
      z.object({
        sendTime: dailyReportTimeSchema,
        from: dailyReportTimeSchema.nullish(),
        to: dailyReportTimeSchema.nullish(),
        // Each end's day relative to the send: 0 the send day, -1 the day before.
        fromDay: z.number().int().min(-1).max(0).nullish(),
        toDay: z.number().int().min(-1).max(0).nullish(),
      })
    )
    .max(3)
    .optional(),
  recipients: z
    .array(
      z.object({
        phone: z.string().trim().min(5).max(30),
        name: z.string().trim().max(80).optional().default(""),
      })
    )
    .max(5)
    .default([]),
})
