// Platform-wide settings edited from Madar Admin's "إعدادات المنصة" and packages pages. Stored as
// one JSON row (platform_settings, id = 1); any key missing there falls back to these defaults.
export interface PlatformSettings {
  platformName: string
  supportEmail: string
  // Shown at the top of every customer's dashboard while non-empty.
  announcementBanner: string
  // Blocks sign-in (and ends existing sessions) for everyone except Madar staff.
  maintenanceMode: boolean
  // Off closes new registrations; existing customers are unaffected.
  newSignupsEnabled: boolean
  // Free-trial length, the same for every application.
  trialDays: number
  // Renewal policy -- used by renewal reminders and lapsed-payment handling.
  renewalReminderDays: number
  gracePeriodDays: number
  // Madar's own details, printed on the quotes and invoices the sales team sends.
  legalName: string
  vatNumber: string
  commercialRegistration: string
  address: string
  // Signs Cal.com's booking webhook (Cal.com → Settings → Developer → Webhooks → Secret).
  calcomWebhookSecret: string
  // Terms and conditions printed on every quote / invoice (each can be changed for one document).
  quoteTerms: string
  invoiceTerms: string
  // Madar logins (emails, one per line) whose Meta connection also asks for the permission to
  // manage ads, so campaigns can be switched or deleted from Madar. A single "*" means everyone.
  // Kept to named accounts until Meta's App Review grants the permission to the app: before
  // that, Meta only gives it to people with a role on Madar's Meta app.
  metaManageAdsEmails: string
  // The same, for reading the leads of Meta's instant forms (Madar Business): these logins'
  // Meta connection also asks for the lead and Page permissions. "*" means everyone, once
  // Meta's App Review has granted them to the app.
  metaLeadFormsEmails: string
  // Madar's own registration with Zoho (api-console.zoho.com, a "server-based
  // application"), for Madar Business companies that connect their Zoho CRM. The accounts
  // address is the Zoho region the registration was made in (https://accounts.zoho.com,
  // https://accounts.zoho.sa ...); empty means .com.
  zohoClientId: string
  zohoClientSecret: string
  zohoAccountsUrl: string
  // Madar's own app in HubSpot (a project-based app with OAuth, in Madar's HubSpot developer
  // account), for Madar Business companies that connect their HubSpot.
  hubspotClientId: string
  hubspotClientSecret: string
  // Madar selling Madar Business from its own Madar Business account: the owner email of that
  // account. Its contact form's requests and its new sign-ups land there as leads too.
  ownLeadsAccountEmail: string
  // The key of Google's Places service, for the sales team's prospect finder (crm/prospects.ts).
  googlePlacesApiKey: string
  // The domain each business's own booking address sits under (lamsa.madar.my when this is
  // madar.my), where Apple Pay is offered on its payments (booking/apple-pay.ts). Empty until
  // the domain's wildcard address and certificate point at the website.
  bookingSitesDomain: string
  // The key of the speech service (OpenAI) that writes down what a person says to «مساعد مدار»
  // (booking/assistant-channels.ts). Empty: the microphone is not offered.
  speechApiKey: string
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  platformName: "مدار",
  supportEmail: "support@madar.my",
  announcementBanner: "",
  maintenanceMode: false,
  newSignupsEnabled: true,
  trialDays: 14,
  renewalReminderDays: 3,
  gracePeriodDays: 7,
  legalName: "",
  vatNumber: "",
  commercialRegistration: "",
  address: "",
  calcomWebhookSecret: "",
  quoteTerms: "",
  invoiceTerms: "",
  metaManageAdsEmails: "",
  metaLeadFormsEmails: "",
  zohoClientId: "",
  zohoClientSecret: "",
  zohoAccountsUrl: "",
  hubspotClientId: "",
  hubspotClientSecret: "",
  ownLeadsAccountEmail: "",
  googlePlacesApiKey: "",
  bookingSitesDomain: "",
  speechApiKey: "",
}

// The subset anyone may read (before signing in, too): what the login/sign-up pages and the
// customer dashboard need to show.
export type PublicPlatformSettings = Pick<
  PlatformSettings,
  "platformName" | "supportEmail" | "announcementBanner" | "maintenanceMode" | "newSignupsEnabled"
>

export function toPublicPlatformSettings(settings: PlatformSettings): PublicPlatformSettings {
  return {
    platformName: settings.platformName,
    supportEmail: settings.supportEmail,
    announcementBanner: settings.announcementBanner,
    maintenanceMode: settings.maintenanceMode,
    newSignupsEnabled: settings.newSignupsEnabled,
  }
}

export interface PlatformSettingsRepository {
  get(): Promise<PlatformSettings>
  update(patch: Partial<PlatformSettings>, updatedByUserId: string): Promise<PlatformSettings>
}
