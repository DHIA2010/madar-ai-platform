// Which part of Madar Business each page belongs to (the backend's subscriptions/
// entitlements.ts and business-routes.ts hold the same split): the AI agent, customer support
// on top of it, or one of the three modules. A page of a part the company has not bought is
// shown closed, with what opens it.

import { ROUTES } from "@/constants/routes"

import type { BusinessPart, OrganizationEntitlements } from "@/features/applications"

// The most specific address first: the tickets' and the chat's automation pages sit under the
// sales automation's address.
const PAGE_PARTS: Array<[string, BusinessPart]> = [
  [ROUTES.businessChatFlows, "businessAgent"],
  [ROUTES.businessAutomationTickets, "businessSupport"],
  [ROUTES.businessAutomation, "businessSales"],
  [ROUTES.businessInbox, "businessAgent"],
  [ROUTES.businessTickets, "businessSupport"],
  [ROUTES.businessLeads, "businessSales"],
  [ROUTES.businessInsights, "businessSales"],
  [ROUTES.businessPipeline, "businessSales"],
  [ROUTES.businessDeals, "businessSales"],
  [ROUTES.businessCustomers, "businessSales"],
  [ROUTES.businessAgenda, "businessSales"],
  [ROUTES.businessTeam, "businessSales"],
  [ROUTES.businessCampaigns, "businessAds"],
  [ROUTES.businessAnalytics, "businessAds"],
  [ROUTES.businessReports, "businessAds"],
  [ROUTES.businessWhatsApp, "businessAds"],
  [ROUTES.businessSearch, "businessAds"],
  [ROUTES.campaigns, "businessAds"],
  [ROUTES.websiteAnalytics, "businessAds"],
  [ROUTES.businessSubscriptions, "businessAccounting"],
  [ROUTES.businessPayments, "businessAccounting"],
  [ROUTES.businessInvoices, "businessAccounting"],
  [ROUTES.quotations, "businessAccounting"],
  [ROUTES.salesInvoices, "businessAccounting"],
  [ROUTES.accounting, "businessAccounting"],
  [ROUTES.expenses, "businessAccounting"],
]

export function partOfPage(pathname: string): BusinessPart | null {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname
  return PAGE_PARTS.find(([page]) => path === page || path.startsWith(`${page}/`))?.[1] ?? null
}

// Whether the company's package and modules open that part. Unknown until the plan is read:
// nothing is called closed before then.
export const opensPart = (
  entitlements: OrganizationEntitlements | null | undefined,
  part: BusinessPart | null
) => part === null || !entitlements || entitlements[part] === true

// What each part is called, and what opens it.
export const PART_WORDS: Record<BusinessPart, { title: string; text: string }> = {
  businessAgent: {
    title: "هذه الصفحة ضمن باقات المساعد الذكي",
    text: "المحادثات ورد المساعد الذكي ومسارات المحادثة تأتي مع أي باقة من باقات المساعد الذكي.",
  },
  businessSupport: {
    title: "هذه الصفحة ضمن باقة المساعد الذكي «الاحترافية»",
    text: "التذاكر وإدارة دعم العملاء وأتمتة التذاكر ومصادر البيانات تأتي مع باقة المساعد الذكي «الاحترافية» وما فوقها.",
  },
  businessSales: {
    title: "هذه الصفحة ضمن وحدة المبيعات",
    text: "العملاء المحتملون ومسار المبيعات والصفقات والمهام وأتمتة المبيعات تأتي مع وحدة المبيعات. أضيفوها لباقتكم من صفحة الباقات.",
  },
  businessAds: {
    title: "هذه الصفحة ضمن وحدة الإعلانات والتسويق",
    text: "أداء الحملات وإدارتها وحملات واتساب والتقارير وتحليلات الموقع تأتي مع وحدة الإعلانات والتسويق. أضيفوها لباقتكم من صفحة الباقات.",
  },
  businessAccounting: {
    title: "هذه الصفحة ضمن وحدة المحاسبة",
    text: "عروض الأسعار وفواتير المبيعات والاشتراكات والمدفوعات والمحاسبة والمصروفات تأتي مع وحدة المحاسبة. أضيفوها لباقتكم من صفحة الباقات.",
  },
}
