import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { loadOrganizationEntitlements, planFeatureNotIncluded } from "./entitlements"

// Server-side app access for POS, Ads and E-commerce: their routes answer only for an
// organization subscribed to the app they belong to (organizations.settings `{app}Enabled`, with
// a lapsed trial counting as off) -- the same flags the app's sidebar shows them by, so the two
// always agree. Invoicing also opens through a plan that includes it (POS احترافي, Madar Complete --
// see entitlements.ts), without a subscription of its own. Apps with their own guards (Supplies, Expenses, Promotions, Custom reports, AI)
// keep them; everything not listed here (auth, settings, administration, reports, billing) is
// open to any organization.
//
// Several screens serve more than one app (invoices for POS and E-commerce, products for POS,
// E-commerce and Supplies), so a rule lists every app that may use it -- any one is enough.

type GatedApplication =
  | "pos"
  | "ecommerce"
  | "advertising"
  | "procurement"
  | "invoicing"
  | "accounting"
  | "booking"
  | "loyalty"
  | "menu"
  | "whatsapp"
  | "crm"

interface AccessRule {
  prefix: string
  applications: GatedApplication[]
}

// Most specific prefixes first: the first match decides.
const RULES: AccessRule[] = [
  // Shared by the invoices page (POS and E-commerce). Booking has it too: a finished visit is
  // invoiced through the same invoices, so its business sees them, returns them and links its
  // ZATCA device -- without the cashier itself, which stays behind "/v1/pos/" below.
  { prefix: "/v1/pos/invoices", applications: ["pos", "ecommerce", "booking"] },
  { prefix: "/v1/pos/payment-methods", applications: ["pos", "ecommerce", "booking"] },
  { prefix: "/v1/pos/settings", applications: ["pos", "ecommerce", "booking"] },
  // The booking cashier opens and closes its drawer with the same shifts.
  { prefix: "/v1/pos/shifts", applications: ["pos", "booking"] },
  { prefix: "/v1/pos/", applications: ["pos"] },
  { prefix: "/v1/zatca/", applications: ["pos", "ecommerce", "invoicing", "booking"] },
  // WhatsApp campaigns: the WhatsApp app sells them, and the CRM's audiences use them.
  {
    prefix: "/v1/customers/campaigns",
    applications: ["pos", "ecommerce", "invoicing", "booking", "whatsapp", "crm"],
  },
  { prefix: "/v1/customers", applications: ["pos", "ecommerce", "invoicing", "booking"] },
  // Purchases need the product list and stock too; quotations and invoices pick products.
  // Booking sells products at its cashier beside its services (1 January 2027).
  {
    prefix: "/v1/products",
    applications: ["pos", "ecommerce", "procurement", "invoicing", "booking"],
  },
  {
    prefix: "/v1/product-categories",
    applications: ["pos", "ecommerce", "procurement", "invoicing", "booking"],
  },
  { prefix: "/v1/invoicing/", applications: ["invoicing"] },
  { prefix: "/v1/accounting/", applications: ["accounting"] },
  { prefix: "/v1/booking/", applications: ["booking"] },
  { prefix: "/v1/loyalty/", applications: ["loyalty"] },
  { prefix: "/v1/menu/", applications: ["menu"] },
  // The sector plugins (laundry...) complete the cashier: they come with POS and are switched on
  // or off by the business itself (plugins/service.ts).
  { prefix: "/v1/laundry/", applications: ["pos"] },
  { prefix: "/v1/repair/", applications: ["pos"] },
  { prefix: "/v1/delivery/", applications: ["pos"] },
  { prefix: "/v1/autoparts/", applications: ["pos"] },
  { prefix: "/v1/plugins", applications: ["pos"] },
  { prefix: "/v1/inventory/", applications: ["pos", "ecommerce", "procurement", "booking"] },
  { prefix: "/v1/orders", applications: ["ecommerce"] },
  { prefix: "/v1/stores", applications: ["ecommerce"] },
  { prefix: "/v1/tracking/live-", applications: ["ecommerce"] },
  { prefix: "/v1/campaigns", applications: ["advertising"] },
  // /v1/business/* (the CRM, the support desk, the inbox) is checked per part in
  // business-routes.ts: each opens with its own app or package.
  { prefix: "/v1/campaign-links", applications: ["advertising"] },
  { prefix: "/v1/channels/", applications: ["advertising", "ecommerce"] },
  { prefix: "/v1/integrations/", applications: ["advertising", "ecommerce"] },
]

// Linking a store installed from Salla's / Zid's app market into an organization is how a merchant
// signs up -- always allowed; the store's data stays behind the E-commerce subscription.
const EXEMPT = [
  /^\/v1\/integrations\/zid\/install\/[^/]+\/claim$/,
  /^\/v1\/integrations\/salla\/pending-installs\/[^/]+\/claim$/,
  /^\/v1\/integrations\/salla\/connect-intents(\/[^/]+\/status)?$/,
]

export function applicationsForPath(pathname: string): GatedApplication[] | null {
  if (EXEMPT.some((pattern) => pattern.test(pathname))) return null
  // A prefix ending in "/" or "-" matches anything under it; otherwise the path itself or what's
  // under it ("/v1/products" matches "/v1/products/x", not "/v1/products-x").
  const rule = RULES.find(({ prefix }) =>
    /[/-]$/.test(prefix)
      ? pathname.startsWith(prefix) || pathname === prefix.slice(0, -1)
      : pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
  return rule?.applications ?? null
}

function isOn(settings: Record<string, unknown>, application: GatedApplication): boolean {
  if (settings[`${application}Enabled`] !== true) return false
  const trialEndsAt = settings[`${application}TrialEndsAt`]
  return !(
    typeof trialEndsAt === "string" &&
    trialEndsAt !== "" &&
    new Date(trialEndsAt).getTime() <= Date.now()
  )
}

export class ApplicationAccessService {
  constructor(private readonly db: PostgresDatabase) {}

  // Refuses a route of an app the organization isn't subscribed to.
  async requireForPath(organizationId: string, pathname: string): Promise<void> {
    const applications = applicationsForPath(pathname)
    if (!applications) return
    const result = await this.db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM organizations WHERE id = $1 AND deleted_at IS NULL",
      [organizationId]
    )
    const settings = result.rows[0]?.settings ?? {}
    // Madar Business reaches the ad campaigns' own screens through its Ads and marketing
    // module (the rest of Madar Business has its own check, business-routes.ts).
    if (
      settings.edition === "business" &&
      isOn(settings, "advertising") &&
      (pathname === "/v1/campaigns" ||
        pathname.startsWith("/v1/campaigns/") ||
        pathname.startsWith("/v1/campaign-links"))
    ) {
      if ((await loadOrganizationEntitlements(this.db, organizationId)).businessAds) return
      throw planFeatureNotIncluded("businessAds", "This is part of the Ads and marketing module.")
    }
    if (applications.some((application) => isOn(settings, application))) return
    // Madar Business (an organization that signed up to that edition) comes with quotations,
    // invoices and accounting: they run on the same subscription as its ad campaigns. (Expenses
    // come with it too; their own guard, expenses/guards.ts, holds that rule.)
    if (
      settings.edition === "business" &&
      isOn(settings, "advertising") &&
      applications.some(
        (application) => application === "invoicing" || application === "accounting"
      )
    ) {
      // They are its Accounting module: in the packages that include it, or added to any.
      if ((await loadOrganizationEntitlements(this.db, organizationId)).businessAccounting) return
      throw planFeatureNotIncluded("businessAccounting", "This is part of the Accounting module.")
    }
    if (
      applications.includes("invoicing") &&
      (await loadOrganizationEntitlements(this.db, organizationId)).invoicing
    ) {
      return
    }
    throw new IdentityError(
      "APPLICATION_NOT_SUBSCRIBED",
      403,
      "business",
      "Your organization isn't subscribed to this application.",
      { applications }
    )
  }
}
