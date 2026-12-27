import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { AddonsService } from "../subscriptions/addons"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"

// What the WhatsApp messaging app (مراسلة واتساب, application "whatsapp") opens for an
// organization:
//   - basic package: the invoice sent automatically from the merchant's own number after a sale,
//     and the custom daily and ads reports (more numbers, more sends, a chosen period)
//   - advanced package: the same plus WhatsApp campaigns (entitlement whatsappCampaigns)
// Madar Complete includes the app. The daily report's old paid add-on, while it runs, counts as
// the basic package (it is no longer sold). Merchants who used automatic sending or campaigns
// before the app existed keep both free until their grace date (migration 208).
//
// Always free: the basic daily report (one number, once a day), sending an invoice by hand
// through WhatsApp, and the booking and laundry messages that come with their own apps.

// The old add-on (same code as whatsapp/daily-report.ts DAILY_REPORT_ADDON).
const DAILY_REPORT_ADDON = "whatsapp_daily_report"

export interface WhatsAppMessagingPlan {
  // Subscribed to the app (or Madar Complete), trial included.
  subscribed: boolean
  // Automatic invoice sending from the merchant's own number.
  autoSend: boolean
  // The custom daily and ads reports.
  customReports: boolean
  // WhatsApp campaigns.
  campaigns: boolean
  // The AI package: the chat inbox, the AI's replies and the conversation flows.
  ai: boolean
  // The old add-on still running: when it ends.
  addonUntil: string | null
  // Free use from before the app: when it ends (null when none, or it has ended).
  graceUntil: string | null
}

const toIso = (value: unknown) =>
  (value instanceof Date ? value : new Date(String(value))).toISOString()

export const WHATSAPP_ERRORS = {
  appRequired: () =>
    new IdentityError(
      "WHATSAPP_MESSAGING_REQUIRED",
      403,
      "business",
      "Sending from your own WhatsApp number needs the WhatsApp messaging app.",
      { application: "whatsapp" }
    ),
  aiRequired: () =>
    new IdentityError(
      "WHATSAPP_AI_REQUIRED",
      403,
      "business",
      "The chat inbox and its AI are in the AI package of the WhatsApp messaging app.",
      { application: "whatsapp" }
    ),
  campaignsRequired: () =>
    new IdentityError(
      "WHATSAPP_CAMPAIGNS_REQUIRED",
      403,
      "business",
      "WhatsApp campaigns are in the advanced package of the WhatsApp messaging app.",
      { application: "whatsapp" }
    ),
}

function appOn(settings: Record<string, unknown>): boolean {
  if (settings.whatsappEnabled !== true) return false
  const trialEndsAt = settings.whatsappTrialEndsAt
  return !(
    typeof trialEndsAt === "string" &&
    trialEndsAt !== "" &&
    new Date(trialEndsAt).getTime() <= Date.now()
  )
}

export class WhatsAppMessagingAccess {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly addons: AddonsService | null = null
  ) {}

  async plan(organizationId: string, now = new Date()): Promise<WhatsAppMessagingPlan> {
    const [settingsRow, graceRow, addon] = await Promise.all([
      this.db.query<{ settings: Record<string, unknown> | null }>(
        "SELECT settings FROM organizations WHERE id = $1 AND deleted_at IS NULL",
        [organizationId]
      ),
      this.db.query<{ until: unknown }>(
        "SELECT until FROM whatsapp_messaging_grace WHERE organization_id = $1",
        [organizationId]
      ),
      this.addons
        ? this.addons.active(organizationId, DAILY_REPORT_ADDON, now).catch(() => null)
        : Promise.resolve(null),
    ])
    const subscribed = appOn(settingsRow.rows[0]?.settings ?? {})
    const graceEnd = graceRow.rows[0] ? toIso(graceRow.rows[0].until) : null
    const graceUntil = graceEnd && new Date(graceEnd).getTime() > now.getTime() ? graceEnd : null
    const entitlements = subscribed
      ? await loadOrganizationEntitlements(this.db, organizationId)
      : null
    const advanced = entitlements?.whatsappCampaigns === true
    const ai = entitlements?.whatsappAi === true
    return {
      subscribed,
      autoSend: subscribed || addon !== null || graceUntil !== null,
      customReports: subscribed || addon !== null,
      // Madar Business has them in its packages from الاحترافية up.
      campaigns:
        advanced ||
        graceUntil !== null ||
        (settingsRow.rows[0]?.settings?.edition === "business" &&
          (await loadOrganizationEntitlements(this.db, organizationId)).businessPro),
      ai,
      addonUntil: addon?.currentPeriodEnd ?? null,
      graceUntil,
    }
  }

  async requireAutoSend(organizationId: string): Promise<void> {
    if (!(await this.plan(organizationId)).autoSend) throw WHATSAPP_ERRORS.appRequired()
  }

  async requireAi(organizationId: string): Promise<void> {
    if (!(await this.plan(organizationId)).ai) throw WHATSAPP_ERRORS.aiRequired()
  }

  async requireCampaigns(organizationId: string): Promise<void> {
    if (!(await this.plan(organizationId)).campaigns) throw WHATSAPP_ERRORS.campaignsRequired()
  }
}
