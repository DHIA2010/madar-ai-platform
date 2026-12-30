// Which part each CRM, support and inbox page belongs to (the backend's business-routes.ts and
// subscriptions/entitlements.ts hold the same split). Since one platform (27 December 2026) each
// part comes with a Madar One app: the CRM app (and its الاحترافية package), the WhatsApp app's
// AI package, the Ad Campaigns app. A page of a part the account does not have is shown closed,
// with the app that opens it.

import { ROUTES } from "@/constants/routes"

import type { BusinessPart, OrganizationEntitlements } from "@/features/applications"

// The most specific address first: the tickets' and the chat's automation pages sit under the
// sales automation's address.
const PAGE_PARTS: Array<[string, BusinessPart]> = [
  [ROUTES.businessChatFlows, "businessAgent"],
  [ROUTES.businessAutomationTickets, "businessSupport"],
  [ROUTES.businessAutomation, "crmPro"],
  [ROUTES.businessInbox, "businessAgent"],
  [ROUTES.whatsappInbox, "businessAgent"],
  [ROUTES.businessAssistant, "businessAgent"],
  [ROUTES.whatsappAssistant, "businessAgent"],
  [ROUTES.whatsappChatFlows, "businessAgent"],
  [ROUTES.businessTickets, "businessSupport"],
  [ROUTES.businessLeads, "businessSales"],
  [ROUTES.businessInsights, "crmPro"],
  [ROUTES.businessPipeline, "businessSales"],
  [ROUTES.businessDeals, "businessSales"],
  [ROUTES.businessCustomers, "businessSales"],
  [ROUTES.businessAgenda, "businessSales"],
  [ROUTES.businessTeam, "businessSales"],
  [ROUTES.businessInvoices, "businessSales"],
  [ROUTES.businessConnect, "businessSales"],
  [ROUTES.businessSubscriptions, "crmPro"],
  [ROUTES.businessPayments, "crmPro"],
  [ROUTES.businessReports, "crmPro"],
  [ROUTES.businessCampaigns, "businessAds"],
  [ROUTES.businessAnalytics, "businessAds"],
  [ROUTES.businessSearch, "businessAds"],
]

export function partOfPage(pathname: string): BusinessPart | null {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname
  // The performance page (/business) is the CRM's.
  if (path === ROUTES.business) return "businessSales"
  return PAGE_PARTS.find(([page]) => path === page || path.startsWith(`${page}/`))?.[1] ?? null
}

// Whether the account's apps open that part. Unknown until the plan is read: nothing is called
// closed before then.
export const opensPart = (
  entitlements: OrganizationEntitlements | null | undefined,
  part: BusinessPart | null
) => part === null || !entitlements || entitlements[part] === true

// The app (its marketplace page) that opens each part.
const PART_APP: Record<BusinessPart, string> = {
  businessAgent: "whatsapp",
  businessSupport: "whatsapp",
  businessSales: "crm",
  crmPro: "crm",
  businessAds: "advertising-campaigns",
  businessAccounting: "invoicing",
}
export const partApp = (part: BusinessPart) => ROUTES.marketplaceDetails(PART_APP[part])

// What each part is called, and what opens it.
export const PART_WORDS: Record<BusinessPart, { title: string; text: string; cta: string }> = {
  businessAgent: {
    title: "هذه الصفحة ضمن باقة «الذكاء الاصطناعي» من مراسلة واتساب",
    text: "المحادثات ورد المساعد الذكي ومسارات المحادثة تأتي مع باقة «الذكاء الاصطناعي» من تطبيق مراسلة واتساب.",
    cta: "عرض باقات مراسلة واتساب",
  },
  businessSupport: {
    title: "هذه الصفحة ضمن باقة «الذكاء الاصطناعي» من مراسلة واتساب",
    text: "التذاكر ودعم العملاء وأتمتة التذاكر ومصادر البيانات تأتي مع باقة «الذكاء الاصطناعي» من تطبيق مراسلة واتساب.",
    cta: "عرض باقات مراسلة واتساب",
  },
  businessSales: {
    title: "هذه الصفحة ضمن تطبيق إدارة العملاء (CRM)",
    text: "العملاء المحتملون ومسار المبيعات والصفقات والشركات والمهام تأتي مع تطبيق إدارة العملاء.",
    cta: "عرض تطبيق إدارة العملاء",
  },
  crmPro: {
    title: "هذه الصفحة ضمن باقة «الاحترافية» من إدارة العملاء",
    text: "ربط Zoho وHubSpot وأتمتة المبيعات وتحليل العملاء المحتملين والاشتراكات والمدفوعات وتقارير المبيعات تأتي مع باقة «الاحترافية».",
    cta: "عرض باقات إدارة العملاء",
  },
  businessAds: {
    title: "هذه الصفحة ضمن تطبيق الحملات الإعلانية",
    text: "أداء الحملات مقابل العملاء المحتملين وبحث قوقل تأتي مع تطبيق الحملات الإعلانية.",
    cta: "عرض تطبيق الحملات الإعلانية",
  },
  businessAccounting: {
    title: "هذه الصفحة ضمن تطبيق الفواتير",
    text: "عروض الأسعار وفواتير المبيعات تأتي مع تطبيق الفواتير.",
    cta: "عرض تطبيق الفواتير",
  },
}
