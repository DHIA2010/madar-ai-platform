import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// What the organization's plans unlock beyond their apps -- mirrors the backend's
// subscriptions/entitlements.ts. For showing what's locked; the server enforces each feature.
export interface OrganizationEntitlements {
  invoiceReader: boolean
  shiftCash: boolean
  customRoles: boolean
  procurement: boolean
  customReports: boolean
  invoicing: boolean
  whatsappCampaigns: boolean
  // Madar Business: what is beyond its CRM, and its AI replies.
  businessPro?: boolean
  businessAi?: boolean
  // Madar Business by its parts: the AI agent (inbox and conversation flows), customer support
  // on top of it (tickets, their automations, data sources), and the three modules.
  businessAgent?: boolean
  businessSupport?: boolean
  businessSales?: boolean
  businessAds?: boolean
  businessAccounting?: boolean
  // The WhatsApp app's AI package, and the CRM app's الاحترافية package.
  whatsappAi?: boolean
  crmPro?: boolean
  // null = no limit.
  maxAdPlatforms: number | null
  maxStores: number | null
  // How many conversations the AI answers in a month (null = no limit).
  aiConversations?: number | null
  maxChannels?: number | null
}

export type BusinessPart =
  | "businessAgent"
  | "businessSupport"
  | "businessSales"
  | "businessAds"
  | "businessAccounting"
  | "crmPro"

const ENTITLEMENTS_ENDPOINT = ["", "v1", "entitlements"].join(String.fromCharCode(47))

const sessionManager = createSessionManager()
const client = createHttpDataClient({ getSession: () => sessionManager.restore() })

export const entitlementsService = {
  get(): Promise<OrganizationEntitlements> {
    return client.get(ENTITLEMENTS_ENDPOINT)
  },
}
