import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { parseEntitlements } from "../pricing/service"
import type { PackageEntitlements } from "../pricing/types"
import { BUSINESS_MODULES, isBusinessModule } from "./addons"
import { effectiveSubscriptionStatus } from "./lifecycle"
import type { StoredSubscriptionStatus } from "./types"

// Features that come with certain plans rather than being apps of their own (platform_packages
// .entitlements, edited in Madar Admin). Read from the package of every running subscription the
// organization has, so a package edited in Madar Admin applies to everyone on it right away.
//
//   - A switch is on when any running plan turns it on.
//   - A limit comes from the plan of the app it belongs to (ad platforms from the Ads plan,
//     stores from the E-commerce plan, or Madar Complete); the most generous one wins, and no
//     such plan means no limit here (the app itself is off then).
//   - A free trial has no package yet: it unlocks everything that app's plans can include (a POS
//     trial unlocks the POS features, an Ads trial doesn't), so the customer sees the full app.

export type EntitlementSwitch =
  | "invoiceReader"
  | "shiftCash"
  | "customRoles"
  | "procurement"
  | "customReports"
  | "invoicing"
  | "whatsappCampaigns"
  | "whatsappAi"
  | "businessPro"
  | "businessAi"
  | "businessAgent"
  | "businessSupport"
  | "businessSales"
  | "businessAds"
  | "businessAccounting"
  | "crmPro"

// The parts behind the CRM, the support desk and the AI agent (migration 250). Since one platform
// (27 December 2026) they come with Madar One's apps: the CRM app opens businessSales (and
// crmPro in its الاحترافية package), the WhatsApp app's AI package opens businessAgent and
// businessSupport, the Ad Campaigns app opens businessAds. An account that signed up to Madar
// Business before keeps what it had.
export type BusinessPart =
  | "businessAgent"
  | "businessSupport"
  | "businessSales"
  | "businessAds"
  | "businessAccounting"
  | "crmPro"
export const BUSINESS_PARTS: BusinessPart[] = [
  "businessAgent",
  "businessSupport",
  "businessSales",
  "businessAds",
  "businessAccounting",
  "crmPro",
]
// How many conversations the AI answers in a month of a free trial.
export const TRIAL_AI_CONVERSATIONS = 100
// How many it answers in a month of a paid booking subscription (Madar Booking comes with the
// WhatsApp chat and its AI): the same as the WhatsApp app's own AI package, until Madar
// Booking's packages are set.
export const BOOKING_AI_CONVERSATIONS = 500
// Madar Assistant's messages a month where the booking package doesn't say (and on a trial).
export const BOOKING_ASSISTANT_MESSAGES = 300

export interface OrganizationEntitlements {
  invoiceReader: boolean
  shiftCash: boolean
  customRoles: boolean
  procurement: boolean
  customReports: boolean
  invoicing: boolean
  whatsappCampaigns: boolean
  // The WhatsApp app's AI package (Madar One): the chat inbox, AI replies, conversation flows.
  whatsappAi: boolean
  // Madar Business beyond the CRM, and its AI replies (see pricing/types.ts).
  businessPro: boolean
  businessAi: boolean
  // Madar Business by its parts: the AI agent (inbox and conversation flows), customer support
  // on top of it (tickets, their automations, data sources), and the three modules.
  businessAgent: boolean
  businessSupport: boolean
  businessSales: boolean
  businessAds: boolean
  businessAccounting: boolean
  // The CRM app's الاحترافية package: outside CRMs, sales automation, AI lead insights,
  // subscriptions and payments, the CRM reports.
  crmPro: boolean
  // null = no limit.
  maxAdPlatforms: number | null
  maxStores: number | null
  // How many conversations the AI answers in a month (null = no limit).
  aiConversations: number | null
  // How many conversation channels can be connected (null = all).
  maxChannels: number | null
  // Madar Booking: working service providers the package covers (null = no limit).
  bookingProviders: number | null
  // Madar Booking: Madar Assistant's messages a month (null = no booking package decides it).
  assistantMessages: number | null
}

const SWITCHES: EntitlementSwitch[] = [
  "invoiceReader",
  "shiftCash",
  "customRoles",
  "procurement",
  "customReports",
  "invoicing",
  "whatsappCampaigns",
  "whatsappAi",
  "businessPro",
  "businessAi",
  "businessAgent",
  "businessSupport",
  "businessSales",
  "businessAds",
  "businessAccounting",
  "crmPro",
]
const LIVE = new Set(["active", "trial", "overdue"])
// What a trial of each app unlocks: everything its own plans can include.
const TRIAL_GRANTS: Record<string, EntitlementSwitch[]> = {
  pos: ["invoiceReader", "shiftCash", "customRoles", "procurement", "customReports", "invoicing"],
  madarComplete: [
    "invoiceReader",
    "shiftCash",
    "customRoles",
    "procurement",
    "customReports",
    "invoicing",
    "whatsappCampaigns",
  ],
  // The ad campaigns (what its packages can include), with their leads-and-spend pages.
  advertising: ["customRoles", "customReports", "businessAds"],
  // A trial of the CRM app shows all of it.
  crm: ["businessSales", "crmPro"],
  ecommerce: ["customRoles", "customReports"],
  booking: ["customRoles", "customReports"],
  // A trial of the WhatsApp app shows its AI and the support desk too, for a small number of
  // conversations.
  whatsapp: ["whatsappCampaigns", "whatsappAi"],
}
// What a Madar Business trial showed (an account that signed up to Madar Business before).
const BUSINESS_TRIAL: EntitlementSwitch[] = [
  "customRoles",
  "customReports",
  "businessPro",
  "businessAi",
  "businessAgent",
  "businessSupport",
  "businessSales",
  "businessAds",
  "businessAccounting",
  "crmPro",
]
const LIMIT_SOURCES: Record<"maxAdPlatforms" | "maxStores", string[]> = {
  maxAdPlatforms: ["advertising", "madarComplete"],
  maxStores: ["ecommerce", "madarComplete"],
}

const toIso = (value: unknown) =>
  value === null || value === undefined
    ? null
    : (value instanceof Date ? value : new Date(String(value))).toISOString()

// Plain-db (no pricing service), so the per-app guards can use it too.
export async function loadOrganizationEntitlements(
  db: PostgresDatabase,
  organizationId: string
): Promise<OrganizationEntitlements> {
  const result = await db.query<{
    application: string
    status: StoredSubscriptionStatus
    trial_ends_at: unknown
    current_period_end: unknown
    package_id: string | null
    entitlements: unknown
  }>(
    `SELECT s.application, s.status, s.trial_ends_at, s.current_period_end, s.package_id,
            p.entitlements
       FROM organization_subscriptions s
       LEFT JOIN platform_packages p ON p.id = s.package_id
      WHERE s.organization_id = $1`,
    [organizationId]
  )
  const now = new Date().toISOString()
  const organization = await db.query<{ settings: Record<string, unknown> | string | null }>(
    "SELECT settings FROM organizations WHERE id = $1",
    [organizationId]
  )
  const rawSettings = organization.rows[0]?.settings ?? null
  let settings: Record<string, unknown> | null = null
  try {
    settings = typeof rawSettings === "string" ? JSON.parse(rawSettings) : rawSettings
  } catch {
    settings = null
  }
  const wasBusiness = settings?.edition === "business"
  // Whether Madar Admin shows the CRM app (asked only when it matters).
  const crmShown = async () =>
    (
      await db.query<{ is_visible: boolean }>(
        "SELECT is_visible FROM platform_app_pricing WHERE application = 'crm'"
      )
    ).rows[0]?.is_visible === true
  const merged: OrganizationEntitlements = {
    invoiceReader: false,
    shiftCash: false,
    customRoles: false,
    procurement: false,
    customReports: false,
    invoicing: false,
    whatsappCampaigns: false,
    whatsappAi: false,
    businessPro: false,
    businessAi: false,
    businessAgent: false,
    businessSupport: false,
    businessSales: false,
    businessAds: false,
    businessAccounting: false,
    crmPro: false,
    maxAdPlatforms: null,
    maxStores: null,
    aiConversations: null,
    maxChannels: null,
    bookingProviders: null,
    assistantMessages: null,
  }
  const limits: Record<"maxAdPlatforms" | "maxStores", number[]> = {
    maxAdPlatforms: [],
    maxStores: [],
  }
  // What each running Madar Business plan allows the AI and the channels (Infinity: no limit).
  const aiLimits: number[] = []
  const channelLimits: number[] = []
  // What each running booking subscription allows.
  const providerLimits: number[] = []
  const assistantLimits: number[] = []
  let businessRunning = false
  for (const row of result.rows) {
    const status = effectiveSubscriptionStatus(
      {
        status: row.status,
        trialEndsAt: toIso(row.trial_ends_at),
        currentPeriodEnd: toIso(row.current_period_end),
      },
      now
    )
    if (!LIVE.has(status)) continue
    // A trial (no package bought yet) unlocks what that app's plans can include.
    const onTrial = status === "trial" && !row.package_id
    const entitlements: PackageEntitlements = onTrial ? {} : parseEntitlements(row.entitlements)
    // A paid Ad Campaigns subscription with no package at all is one Madar opened by hand
    // before packages were chosen: it keeps everything Madar Business has.
    const byHand = !onTrial && !row.package_id && row.application === "advertising"
    const trialGrants = onTrial
      ? row.application === "advertising" && wasBusiness
        ? BUSINESS_TRIAL
        : (TRIAL_GRANTS[row.application] ?? [])
      : byHand && wasBusiness
        ? ([
            "customRoles",
            "customReports",
            "businessPro",
            "businessAi",
            ...BUSINESS_PARTS,
          ] as EntitlementSwitch[])
        : []
    for (const key of SWITCHES) {
      if (trialGrants.includes(key) || entitlements[key]) merged[key] = true
    }
    // The WhatsApp app's AI package answers its package's conversations a month (500 when
    // sold, decided 27 December 2026); a trial answers a few conversations.
    if (row.application === "whatsapp" && (onTrial || entitlements.whatsappAi)) {
      aiLimits.push(onTrial ? TRIAL_AI_CONVERSATIONS : (entitlements.aiConversations ?? Infinity))
      // The AI package is the support desk too: the inbox with Messenger and Instagram, the
      // conversation flows, tickets and their automations, data sources.
      merged.businessAgent = true
      merged.businessSupport = true
      merged.businessAi = true
      channelLimits.push(Infinity)
    }
    // Madar Booking comes with the WhatsApp chat and its AI assistant (31 December 2026): what
    // the WhatsApp app's AI package opens, on the booking subscription itself.
    if (row.application === "booking") {
      merged.whatsappCampaigns = true
      merged.whatsappAi = true
      merged.businessAgent = true
      merged.businessSupport = true
      merged.businessAi = true
      // Its cashier opens and closes a drawer like any other (1 January 2027).
      merged.shiftCash = true
      // Each booking package says how many conversations the AI answers, how many service
      // providers work and how much Madar Assistant answers (2 January 2027). A trial tries
      // the product whole: no limit on providers.
      aiLimits.push(
        onTrial
          ? TRIAL_AI_CONVERSATIONS
          : (entitlements.aiConversations ?? BOOKING_AI_CONVERSATIONS)
      )
      channelLimits.push(Infinity)
      providerLimits.push(onTrial ? Infinity : (entitlements.bookingProviders ?? Infinity))
      assistantLimits.push(
        onTrial
          ? BOOKING_ASSISTANT_MESSAGES
          : (entitlements.assistantMessages ?? BOOKING_ASSISTANT_MESSAGES)
      )
    }
    // Suppliers, purchases and expenses are part of every cashier package, whatever it is
    // (decided 28 December 2026): they are no longer apps of their own.
    if (row.application === "pos") merged.procurement = true
    // The CRM app: Madar's own CRM and everything sales; its الاحترافية package says crmPro.
    if (row.application === "crm") merged.businessSales = true
    // Madar Complete is every app, the CRM's الاحترافية with them -- once the CRM is shown
    // (Madar Admin hides an app until it is sold).
    if (row.application === "madarComplete") {
      merged.businessAds = true
      if (await crmShown()) {
        merged.businessSales = true
        merged.crmPro = true
      }
    }
    // Madar One's Ad Campaigns app: the pages that set leads against the ad spend.
    if (row.application === "advertising" && !wasBusiness) merged.businessAds = true
    if (row.application === "advertising" && wasBusiness) {
      // A Madar Business package sold before the packages around the AI agent says only
      // "professional" or not: it keeps what it had. Its CRM, invoices and accounting were in
      // every package; the rest came from الاحترافية up.
      const older =
        entitlements.businessEdition === true &&
        !BUSINESS_PARTS.some((part) => entitlements[part]) &&
        entitlements.modulesOnly !== true
      if (older) {
        merged.businessSales = true
        merged.businessAccounting = true
        merged.crmPro = true
        if (entitlements.businessPro) {
          merged.businessAds = true
          merged.businessAgent = true
          merged.businessSupport = true
        }
      }
      if (onTrial || byHand || entitlements.businessEdition === true) businessRunning = true
      aiLimits.push(
        onTrial
          ? TRIAL_AI_CONVERSATIONS
          : byHand || older
            ? Infinity
            : (entitlements.aiConversations ?? (entitlements.businessAi ? Infinity : 0))
      )
      channelLimits.push(
        onTrial || byHand || older ? Infinity : (entitlements.maxChannels ?? Infinity)
      )
    }
    for (const key of ["maxAdPlatforms", "maxStores"] as const) {
      if (!LIMIT_SOURCES[key].includes(row.application)) continue
      limits[key].push(onTrial ? Infinity : (entitlements[key] ?? Infinity))
    }
  }
  // Madar Business before its packages: a company whose Ad Campaigns app is on with no
  // subscription written for it yet (they are written by a pass that runs every few minutes,
  // subscriptions/reconcile.ts), or one that pays for a plan that is not one of Madar
  // Business's own (a Madar One package bought before the account became Madar Business). It
  // is not closed out of anything it had.
  const adsRows = result.rows.filter((row) => row.application === "advertising")
  const liveAds = adsRows.filter((row) =>
    LIVE.has(
      effectiveSubscriptionStatus(
        {
          status: row.status,
          trialEndsAt: toIso(row.trial_ends_at),
          currentPeriodEnd: toIso(row.current_period_end),
        },
        now
      )
    )
  )
  const onOtherPlan = liveAds.some(
    (row) => row.package_id && parseEntitlements(row.entitlements).businessEdition !== true
  )
  if (wasBusiness && (adsRows.length === 0 || onOtherPlan)) {
    if (settings && (onOtherPlan || settings.advertisingEnabled === true)) {
      const trialEnd = settings.advertisingTrialEndsAt
      const onTrial = !onOtherPlan && typeof trialEnd === "string" && trialEnd !== ""
      merged.customRoles = true
      merged.customReports = true
      merged.businessPro = true
      merged.businessAi = true
      for (const part of BUSINESS_PARTS) merged[part] = true
      businessRunning = true
      aiLimits.push(onTrial ? TRIAL_AI_CONVERSATIONS : Infinity)
      channelLimits.push(Infinity)
    }
  }
  // The modules bought on top of a running Madar Business package (subscriptions/addons.ts).
  if (businessRunning) {
    const modules = await db.query<{ addon_code: string; current_period_end: unknown }>(
      `SELECT addon_code, current_period_end FROM organization_addons WHERE organization_id = $1`,
      [organizationId]
    )
    for (const row of modules.rows) {
      const end = toIso(row.current_period_end)
      if (!end || end <= now || !isBusinessModule(row.addon_code)) continue
      merged[BUSINESS_MODULES[row.addon_code]] = true
    }
  }
  // Accounting brings its invoices and quotations; anything of Madar Business beyond the bare
  // account counts as "professional" where older code still asks that.
  if (merged.businessAccounting) merged.invoicing = true
  // An account that was Madar Business had the automation, insights, subscriptions and payments
  // in its Sales and Accounting modules: they are the CRM's الاحترافية now.
  if (wasBusiness && (merged.businessSales || merged.businessAccounting)) merged.crmPro = true
  if (BUSINESS_PARTS.some((part) => merged[part])) merged.businessPro = true
  const aiBest = aiLimits.length > 0 ? Math.max(...aiLimits) : Infinity
  merged.aiConversations = Number.isFinite(aiBest) ? aiBest : null
  const channelBest = channelLimits.length > 0 ? Math.max(...channelLimits) : Infinity
  merged.maxChannels = Number.isFinite(channelBest) ? channelBest : null
  const providerBest = providerLimits.length > 0 ? Math.max(...providerLimits) : Infinity
  merged.bookingProviders = Number.isFinite(providerBest) ? providerBest : null
  merged.assistantMessages = assistantLimits.length > 0 ? Math.max(...assistantLimits) : null
  for (const key of ["maxAdPlatforms", "maxStores"] as const) {
    const best = limits[key].length > 0 ? Math.max(...limits[key]) : Infinity
    merged[key] = Number.isFinite(best) ? best : null
  }
  return merged
}

// What each switch is called in errors -- the frontend shows its own wording per code.
const SWITCH_LABEL: Record<EntitlementSwitch, string> = {
  invoiceReader: "the purchase-invoice reader",
  shiftCash: "cash movements and shift reports",
  customRoles: "custom roles and permissions",
  procurement: "suppliers, purchases and expenses",
  customReports: "custom reports",
  invoicing: "invoicing and quotations",
  whatsappCampaigns: "WhatsApp campaigns",
  whatsappAi: "the WhatsApp app's AI chatting",
  businessPro: "the Madar Business professional package",
  businessAi: "AI replies",
  businessAgent: "the AI agent",
  businessSupport: "tickets, automation and data sources",
  businessSales: "the Sales module",
  businessAds: "the Ads and marketing module",
  businessAccounting: "the Accounting module",
  crmPro: "the CRM app's professional package",
}

export function planFeatureNotIncluded(feature: string, message: string): IdentityError {
  return new IdentityError("PLAN_FEATURE_NOT_INCLUDED", 403, "business", message, { feature })
}

export class PackageEntitlementsService {
  constructor(private readonly db: PostgresDatabase) {}

  get(organizationId: string): Promise<OrganizationEntitlements> {
    return loadOrganizationEntitlements(this.db, organizationId)
  }

  async has(organizationId: string, feature: EntitlementSwitch): Promise<boolean> {
    return (await this.get(organizationId))[feature]
  }

  // Refuses a feature the organization's plans don't include.
  async require(organizationId: string, feature: EntitlementSwitch): Promise<void> {
    if (await this.has(organizationId, feature)) return
    if (feature === "invoiceReader") {
      // Kept for the purchases screen, which already shows its own message for this code.
      throw new IdentityError(
        "INVOICE_READER_NOT_INCLUDED",
        403,
        "business",
        "The purchase-invoice reader comes with the Growth and Pro packages."
      )
    }
    throw planFeatureNotIncluded(feature, `Your plan doesn't include ${SWITCH_LABEL[feature]}.`)
  }

  // Refuses connecting one more ad platform or store past the plan's limit. Reconnecting one that's
  // already connected is always allowed. Other providers (e.g. Google Analytics) aren't limited.
  async requireRoomToConnect(
    organizationId: string,
    providerId: string,
    workspaceId: string | null
  ): Promise<void> {
    const kind = AD_PROVIDER_TABLES[providerId]
      ? "maxAdPlatforms"
      : STORE_PROVIDER_TABLES[providerId]
        ? "maxStores"
        : null
    if (!kind) return
    const max = (await this.get(organizationId))[kind]
    if (max === null) return
    if (kind === "maxAdPlatforms") {
      // Counted per platform: Meta, Google Ads, TikTok and Snapchat, connected anywhere in the account.
      const connected = await connectedProviders(this.db, organizationId, AD_PROVIDER_TABLES)
      if (connected.has(providerId)) return
      return this.refuse(kind, max, connected.size)
    }
    // Counted per store: every connected Salla / Zid / Shopify store in the account.
    const stores = await connectedStores(this.db, organizationId)
    if (
      stores.some((store) => store.providerId === providerId && store.workspaceId === workspaceId)
    ) {
      return
    }
    return this.refuse(kind, max, stores.length)
  }

  private refuse(limit: "maxAdPlatforms" | "maxStores", max: number, connected: number) {
    if (connected >= max) {
      throw planFeatureNotIncluded(
        limit,
        limit === "maxAdPlatforms"
          ? `Your plan connects up to ${max} ad platforms -- upgrade to connect more.`
          : `Your plan connects up to ${max} store(s) -- upgrade to connect more.`
      )
    }
  }
}

// Where each ad platform's and store's connections live. Google Ads keeps its status in the
// shared integration_connections registry (see organizations/connected-platforms.ts).
const AD_PROVIDER_TABLES: Record<string, string> = {
  "meta-ads": "meta_oauth_connections",
  "tiktok-ads": "tiktok_ads_oauth_connections",
  "snapchat-ads": "snapchat_oauth_connections",
  "google-ads": "integration_connections",
  "chatgpt-ads": "chatgpt_ads_connections",
}
const STORE_PROVIDER_TABLES: Record<string, string> = {
  salla: "salla_oauth_connections",
  zid: "zid_oauth_connections",
  shopify: "shopify_oauth_connections",
}

async function connectedRows(
  db: PostgresDatabase,
  organizationId: string,
  providerId: string,
  table: string
): Promise<Array<{ workspace_id: string | null }>> {
  const result = await db.query<{ workspace_id: string | null }>(
    table === "integration_connections"
      ? `SELECT workspace_id FROM integration_connections
          WHERE organization_id = $1 AND provider_id = $2 AND status = 'connected'
            AND deleted_at IS NULL`
      : `SELECT workspace_id FROM ${table}
          WHERE organization_id = $1 AND status = 'connected' AND deleted_at IS NULL`,
    table === "integration_connections" ? [organizationId, providerId] : [organizationId]
  )
  return result.rows
}

async function connectedProviders(
  db: PostgresDatabase,
  organizationId: string,
  tables: Record<string, string>
): Promise<Set<string>> {
  const connected = new Set<string>()
  for (const [providerId, table] of Object.entries(tables)) {
    if ((await connectedRows(db, organizationId, providerId, table)).length > 0) {
      connected.add(providerId)
    }
  }
  return connected
}

async function connectedStores(
  db: PostgresDatabase,
  organizationId: string
): Promise<Array<{ providerId: string; workspaceId: string | null }>> {
  const stores: Array<{ providerId: string; workspaceId: string | null }> = []
  for (const [providerId, table] of Object.entries(STORE_PROVIDER_TABLES)) {
    for (const row of await connectedRows(db, organizationId, providerId, table)) {
      stores.push({ providerId, workspaceId: row.workspace_id })
    }
  }
  return stores
}
