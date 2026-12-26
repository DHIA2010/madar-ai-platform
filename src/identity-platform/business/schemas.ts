import { z } from "zod"

import { DEAL_STEPS } from "./crm/flow"
import { DEAL_STAGES, LEAD_PLATFORMS, LEAD_STATUSES } from "./sources"

// What Madar Business's routes accept.

// A cell of a sheet or a form field: trimmed, cut to its column, empty -> null.
const cell = (max: number) =>
  z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((value) => {
      const text = value === null || value === undefined ? "" : String(value).trim()
      return text ? text.slice(0, max) : null
    })

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const businessRangeSchema = z.object({
  startDate: day.optional(),
  endDate: day.optional(),
})

const page = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  // Up to 500: a board shows every open record at once, a list a page of them.
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  search: z.string().trim().max(120).optional(),
}

export const businessTimelineSchema = z.object({
  startDate: day.optional(),
  endDate: day.optional(),
  granularity: z.enum(["day", "week", "month", "year"]).default("day"),
  platform: z.enum(LEAD_PLATFORMS).optional(),
})

// Inside a campaign: its ad groups, or one ad group's ads. The ids are the ad account's rows.
export const businessBreakdownSchema = z.object({
  startDate: day.optional(),
  endDate: day.optional(),
  campaignId: z.string().min(3).max(300),
  adGroupId: z.string().min(3).max(300).optional(),
})

export const businessSearchReportSchema = z.object({
  startDate: day.optional(),
  endDate: day.optional(),
  // ISO 3166-1 alpha-3, lower case ("sau"); absent for every country.
  country: z
    .string()
    .regex(/^[a-z]{3}$/)
    .optional(),
  device: z.enum(["mobile", "desktop", "tablet"]).optional(),
})
export const businessSearchSiteSchema = z.object({ siteUrl: z.string().trim().min(3).max(320) })
export const businessSearchKeywordsSchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
})

// The product a lead of Madar's own came for: Madar One, or Madar Business.
export const LEAD_PRODUCTS = ["one", "business"] as const
export type LeadProduct = (typeof LEAD_PRODUCTS)[number]

export const businessLeadListSchema = z.object({
  ...page,
  status: z.enum(LEAD_STATUSES).optional(),
  // One of the company's own potential-customer stages, by its name (Madar's own CRM).
  stage: z.string().trim().min(1).max(60).optional(),
  // presales: the leads still before the sales pipeline (new up to MQL, and the unqualified).
  scope: z.enum(["presales", "all"]).optional(),
  platform: z.enum(LEAD_PLATFORMS).optional(),
  // Which of Madar's two products the lead asked about (only Madar's own account has these).
  product: z.enum(LEAD_PRODUCTS).optional(),
  // One campaign's leads: its matchable name (campaign_key), with the platform above.
  campaign: z.string().trim().max(120).optional(),
  // One salesperson's leads, by name (an empty value: the leads that name nobody).
  owner: z.string().trim().max(120).optional(),
  startDate: day.optional(),
  endDate: day.optional(),
})

export const businessDealListSchema = z.object({
  ...page,
  stage: z.enum(DEAL_STAGES).optional(),
  // Won and lost together (the closed deals), whatever `stage` says.
  closed: z.enum(["1"]).optional(),
  // One salesperson's deals, by name (an empty value: the deals that name nobody).
  owner: z.string().trim().max(120).optional(),
  platform: z.enum(LEAD_PLATFORMS).optional(),
  product: z.enum(LEAD_PRODUCTS).optional(),
  // By the day it was closed (a closed deal) or opened (an open one).
  startDate: day.optional(),
  endDate: day.optional(),
})

export const businessInvoiceListSchema = z.object({
  ...page,
  status: z.enum(["draft", "sent", "paid", "overdue", "void"]).optional(),
})

const leadFields = {
  externalId: cell(120),
  fullName: cell(160),
  company: cell(160),
  email: cell(254),
  phone: cell(32),
  status: cell(80),
  owner: cell(120),
  utmSource: cell(200),
  utmMedium: cell(200),
  utmCampaign: cell(200),
  utmContent: cell(200),
  utmTerm: cell(200),
  clickId: cell(300),
  clickIdType: cell(20),
  landingPage: cell(300),
  referrer: cell(200),
  notes: cell(2000),
  createdAt: cell(40),
  // When the lead was first contacted, if the file says.
  contactedAt: cell(40),
}

export const businessLeadRowSchema = z.object(leadFields)
export type BusinessLeadRow = z.infer<typeof businessLeadRowSchema>

export const businessDealRowSchema = z.object({
  externalId: cell(120),
  title: cell(200),
  company: cell(160),
  email: cell(254),
  phone: cell(32),
  // The lead's own id in the CRM, when the sheet carries it.
  leadExternalId: cell(120),
  stage: cell(80),
  amount: cell(40),
  owner: cell(120),
  lostReason: cell(200),
  openedAt: cell(40),
  closedAt: cell(40),
  // The customer's own id in the CRM (its account), when the deal comes from one.
  customerExternalId: cell(120),
})
export type BusinessDealRow = z.infer<typeof businessDealRowSchema>

export const businessInvoiceRowSchema = z.object({
  externalId: cell(120),
  number: cell(60),
  customer: cell(160),
  email: cell(254),
  dealExternalId: cell(120),
  amount: cell(40),
  status: cell(80),
  issuedAt: cell(40),
  paidAt: cell(40),
})
export type BusinessInvoiceRow = z.infer<typeof businessInvoiceRowSchema>

export const businessSubscriptionRowSchema = z.object({
  externalId: cell(120),
  customer: cell(160),
  email: cell(254),
  phone: cell(32),
  plan: cell(120),
  amount: cell(40),
  interval: cell(40),
  status: cell(80),
  startedAt: cell(40),
  renewsAt: cell(40),
  cancelledAt: cell(40),
  cancelReason: cell(200),
})
export type BusinessSubscriptionRow = z.infer<typeof businessSubscriptionRowSchema>

export const businessImportSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("leads"), rows: z.array(businessLeadRowSchema).min(1).max(1000) }),
  z.object({ kind: z.literal("deals"), rows: z.array(businessDealRowSchema).min(1).max(1000) }),
  z.object({
    kind: z.literal("invoices"),
    rows: z.array(businessInvoiceRowSchema).min(1).max(1000),
  }),
  z.object({
    kind: z.literal("subscriptions"),
    rows: z.array(businessSubscriptionRowSchema).min(1).max(1000),
  }),
])

const SUBSCRIPTION_STATUS = z.enum(["trial", "active", "past_due", "paused", "cancelled"])
const SUBSCRIPTION_INTERVAL = z.enum(["month", "quarter", "half", "year"])
const amount = z.coerce.number().min(0).max(999_999_999)

export const businessSubscriptionListSchema = z.object({
  ...page,
  status: SUBSCRIPTION_STATUS.optional(),
  // "1": renewing within 30 days.
  renewing: z
    .enum(["1"])
    .optional()
    .transform((value) => value === "1"),
})

export const businessSubscriptionCreateSchema = z.object({
  customer: z.string().trim().min(2).max(160),
  email: cell(254),
  phone: cell(32),
  plan: cell(120),
  amount,
  interval: SUBSCRIPTION_INTERVAL.default("month"),
  status: SUBSCRIPTION_STATUS.default("active"),
  startedAt: cell(40),
  renewsAt: cell(40),
  leadId: z.string().uuid().nullable().optional(),
  notes: cell(2000),
})

export const businessSubscriptionPatchSchema = z.object({
  customer: z.string().trim().min(2).max(160).optional(),
  email: z.string().trim().max(254).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  plan: z.string().trim().max(120).nullable().optional(),
  amount: amount.optional(),
  interval: SUBSCRIPTION_INTERVAL.optional(),
  status: SUBSCRIPTION_STATUS.optional(),
  startedAt: z.string().trim().max(40).nullable().optional(),
  renewsAt: z.string().trim().max(40).nullable().optional(),
  cancelReason: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
})

export const businessPlanSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  amount,
  interval: SUBSCRIPTION_INTERVAL.default("month"),
})

export const businessLeadCreateSchema = z.object({
  fullName: cell(160),
  company: cell(160),
  email: cell(254),
  phone: cell(32),
  utmSource: cell(200),
  utmMedium: cell(200),
  utmCampaign: cell(200),
  notes: cell(2000),
  owner: cell(120),
})

// The company's own pipeline stages, in order: one with an id is kept, one without is new.
export const businessPipelineStagesSchema = z.object({
  stages: z
    .array(
      z.object({
        id: z.string().uuid().nullable().optional(),
        name: z.string().trim().min(1).max(60),
      })
    )
    .min(1)
    .max(12),
})

// The potential customers ticked in the list, to delete together.
export const businessLeadBulkDeleteSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
})

export const businessLeadPatchSchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  // One of the company's own potential-customer stages (Madar's own CRM).
  stageId: z.string().uuid().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  // The salesperson the lead is assigned to (null: nobody).
  owner: z.string().trim().max(120).nullable().optional(),
})

export const businessDealCreateSchema = z.object({
  leadId: z.string().uuid(),
  title: z.string().trim().min(2).max(200),
  amount: z.coerce.number().min(0).max(999_999_999),
  stage: z.enum(DEAL_STAGES).default("open"),
  step: z.enum(DEAL_STEPS).optional(),
})

export const businessDealPatchSchema = z.object({
  stage: z.enum(DEAL_STAGES).optional(),
  // Where the open deal stands in the flow.
  step: z.enum(DEAL_STEPS).optional(),
  // One of the company's own pipeline stages (Madar's own CRM).
  stageId: z.string().uuid().optional(),
  amount: z.coerce.number().min(0).max(999_999_999).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  lostReason: z.string().trim().max(200).nullable().optional(),
  owner: z.string().trim().max(120).nullable().optional(),
})

export const businessTeamMemberSchema = z.object({
  // The salesperson's name (an empty value: the leads and deals that name nobody).
  name: z.string().trim().max(120).default(""),
  startDate: day.optional(),
  endDate: day.optional(),
})

// ---- Customers ----
export const businessCustomerListSchema = z.object({
  ...page,
  // customers: the ones that bought; all: every company, the ones still being sold to too.
  scope: z.enum(["customers", "all"]).default("customers"),
})
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const customerFields = {
  email: optionalText(254),
  phone: optionalText(32),
  website: optionalText(200),
  industry: optionalText(120),
  city: optionalText(120),
  owner: optionalText(120),
  notes: optionalText(4000),
  // The group this customer belongs to (null: none).
  parentId: z.string().uuid().nullable().optional(),
}
export const businessCustomerCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  ...customerFields,
})
export const businessCustomerPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  ...customerFields,
})
// Someone was in touch with the customer, written down in Madar.
export const businessActivitySchema = z.object({
  kind: z.enum(["call", "meeting", "task", "note"]),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().max(4000).nullable().optional(),
  at: z.string().trim().max(40).nullable().optional(),
})
export const businessActivityDoneSchema = z.object({ done: z.boolean() })
export const businessQuoteListSchema = z.object({
  ...page,
  status: z.enum(["draft", "sent", "accepted", "declined", "expired"]).optional(),
})

// The CRMs outside Madar that can be connected (the ones with a connector).
export const businessCrmConnectSchema = z.object({ provider: z.enum(["zoho", "hubspot"]) })

export const businessCrmInterestSchema = z.object({
  crm: z.enum(["zoho", "hubspot", "salesforce", "pipedrive", "odoo", "bitrix24", "dynamics"]),
  interested: z.boolean(),
})

// The website form or a webhook: whatever names the sender uses for the same things. Unknown
// fields are ignored; nothing here fails the request but a body with no person in it.
export const businessCaptureSchema = z.record(z.string(), z.unknown())
