import { type CrmProvider, type DealStep, FlowReader, PLAIN_FLOW, type StageMap } from "./crm/flow"
import type { CrmAccountRow, CrmActivityRow, CrmContactRow, CrmQuoteRow } from "./crm/connector"
import type { BusinessCrmService } from "./crm/service"
import { BusinessCustomersService } from "./customers"
import { BusinessLeadStagesService, BusinessPipelineService } from "./pipeline"
import type { BusinessAutomationService } from "./automation"
import type { BusinessInboxService } from "./inbox"
import type { BusinessSocialService } from "./social"
import { BusinessReportsService } from "./reports"
import { randomBytes, randomUUID } from "node:crypto"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import { IdentityError } from "../application/errors/IdentityError"
import type {
  CampaignPerformancePlatform,
  CampaignPerformanceRow,
  CampaignsPerformanceAggregationService,
} from "../campaigns/performance-service"
import type { ChannelsAggregationService } from "../channels/channels-service"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { BusinessLeadInsightsService } from "./lead-insights"
import type { BusinessBillingService } from "./billing"
import type { BusinessChatFlowsService } from "./chat-flows"
import type { BusinessDataSourcesService } from "./data-sources"
import type { BusinessKnowledgeService } from "./knowledge"
import type { StoreMessagesService } from "./store-messages"
import type { WhatsAppStoreAssistant } from "../whatsapp/store-assistant"
import type { BusinessCustomerDataService } from "./customer-data"
import type { BusinessTicketsService } from "./tickets"
import {
  type BusinessPart,
  loadOrganizationEntitlements,
  planFeatureNotIncluded,
} from "../subscriptions/entitlements"
import { riyadhToday, toDateString } from "../invoicing/shared"
import { normalizeUtmValue } from "../tracking/utm"
import { type BusinessMetaLeadsService, META_LEADS_ORIGIN } from "./meta-leads"
import { sampleBook } from "./sample"
import type { BusinessSubscriptionsService } from "./subscriptions"
import { BusinessTeamService } from "./team"
import type { BusinessDealRow, BusinessInvoiceRow, BusinessLeadRow, LeadProduct } from "./schemas"
import {
  AD_PLATFORMS,
  amountOf,
  classifySource,
  CLICK_ID_FIELDS,
  dateOf,
  emailKey,
  invoiceStatusOf,
  phoneKey,
  type DealStage,
  type InvoiceStatus,
  type LeadPlatform,
  type LeadStatus,
} from "./sources"

// Madar Business (مدار للأعمال): a company's leads, deals and invoices, set against the ad spend
// Madar already reads from its ad accounts -- which campaign brought leads, which brought deals,
// and what each one cost. A lead is tied to a campaign by its platform (click id, utm_source)
// and its utm_campaign, which may be the campaign's name or its id in the ad account.

const DAY_MS = 24 * 60 * 60 * 1000

interface Range {
  startDate: string
  endDate: string
  start: Date
  // The first moment after the range.
  end: Date
}

function rangeOf(query: { startDate?: string; endDate?: string }, now: Date): Range {
  const endDate = query.endDate ?? now.toISOString().slice(0, 10)
  const startDate =
    query.startDate ??
    new Date(new Date(`${endDate}T00:00:00Z`).getTime() - 29 * DAY_MS).toISOString().slice(0, 10)
  const start = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(new Date(`${endDate}T00:00:00Z`).getTime() + DAY_MS)
  if (end <= start) throw notValid("The range ends before it starts.")
  return { startDate, endDate, start, end }
}

// The same number of days, straight before the range.
function previousOf(range: Range): Range {
  const length = range.end.getTime() - range.start.getTime()
  const start = new Date(range.start.getTime() - length)
  const lastDay = new Date(range.start.getTime() - DAY_MS)
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: lastDay.toISOString().slice(0, 10),
    start,
    end: range.start,
  }
}

const notValid = (message: string) =>
  new IdentityError("BUSINESS_NOT_VALID", 400, "validation", message)
const notFound = () =>
  new IdentityError("BUSINESS_NOT_FOUND", 404, "business", "Not found in this organization.")

const AD_PLATFORM_OF: Record<CampaignPerformancePlatform, LeadPlatform> = {
  "Google Search": "google_ads",
  "Google Display": "google_ads",
  YouTube: "google_ads",
  Meta: "meta_ads",
  TikTok: "tiktok_ads",
  Snapchat: "snapchat_ads",
  ChatGPT: "chatgpt_ads",
}

interface Tally {
  leads: number
  // Marketing qualified or further (MQL, SQL, a deal, a customer).
  mql: number
  // Sales qualified or further (SQL, a deal, a customer).
  sql: number
  deals: number
  won: number
  lost: number
  // Won deals' amounts.
  revenue: number
  // Open deals' amounts.
  pipeline: number
  // Paid invoices' amounts.
  collected: number
}

const emptyTally = (): Tally => ({
  leads: 0,
  mql: 0,
  sql: 0,
  deals: 0,
  won: 0,
  lost: 0,
  revenue: 0,
  pipeline: 0,
  collected: 0,
})

function addTally(into: Tally, from: Tally) {
  into.leads += from.leads
  into.mql += from.mql
  into.sql += from.sql
  into.deals += from.deals
  into.won += from.won
  into.lost += from.lost
  into.revenue += from.revenue
  into.pipeline += from.pipeline
  into.collected += from.collected
}

const money = (value: number) => Math.round(value * 100) / 100
const ratio = (top: number, bottom: number) => (bottom > 0 ? money(top / bottom) : null)

// One lead with what became of it.
interface LeadFact {
  id: string
  platform: LeadPlatform
  campaignKey: string
  campaignName: string | null
  // utm_content and utm_term in their matchable form: the ad and the ad group, by name or id.
  contentKey: string
  termKey: string
  status: LeadStatus
  day: string
  deals: Array<{ stage: DealStage; amount: number }>
  collected: number
}

function countLead(tally: Tally, lead: LeadFact) {
  const hasDeal = lead.deals.length > 0
  tally.leads += 1
  if (hasDeal || lead.status === "sql" || lead.status === "converted") tally.sql += 1
  if (hasDeal || ["mql", "sql", "converted"].includes(lead.status)) tally.mql += 1
  tally.deals += lead.deals.length
  for (const deal of lead.deals) {
    if (deal.stage === "won") {
      tally.won += 1
      tally.revenue += deal.amount
    } else if (deal.stage === "lost") tally.lost += 1
    else tally.pipeline += deal.amount
  }
  tally.collected += lead.collected
}

// The costs and rates of a row, from what was spent and what came of it.
interface Rates {
  // Clicks out of impressions, 0..1.
  ctr: number | null
  costPerLead: number | null
  costPerMql: number | null
  costPerSql: number | null
  costPerWon: number | null
  // Won revenue for each riyal spent.
  roas: number | null
}

function ratesOf(spend: number | null, clicks: number, impressions: number, of: Tally): Rates {
  return {
    ctr: impressions > 0 ? Math.round((clicks / impressions) * 10000) / 10000 : null,
    costPerLead: spend === null ? null : ratio(spend, of.leads),
    costPerMql: spend === null ? null : ratio(spend, of.mql),
    costPerSql: spend === null ? null : ratio(spend, of.sql),
    costPerWon: spend === null ? null : ratio(spend, of.won),
    roas: spend === null ? null : ratio(of.revenue, spend),
  }
}

export interface BusinessCampaignRow extends Tally, Rates {
  id: string
  platform: LeadPlatform
  name: string
  // The leads' utm_campaign values that count for this row (for opening its leads).
  campaignKeys: string[]
  // Found in the connected ad account (so its spend is known).
  inAdAccount: boolean
  adStatus: string | null
  spend: number | null
  clicks: number
  impressions: number
}

export interface BusinessTotals extends Tally, Rates {
  spend: number
  clicks: number
  impressions: number
  // Share of leads that became a won deal, 0..1.
  winRate: number | null
}

interface Book {
  rows: BusinessCampaignRow[]
  totals: BusinessTotals
  // Leads whose source is not known at all.
  unknown: number
  // Leads from an ad platform that no campaign of the ad account could be tied to.
  adUnmatched: number
  spendFailed: boolean
  facts: LeadFact[]
}

function finish(row: Omit<BusinessCampaignRow, keyof Rates>): BusinessCampaignRow {
  return {
    ...row,
    spend: row.spend === null ? null : money(row.spend),
    revenue: money(row.revenue),
    pipeline: money(row.pipeline),
    collected: money(row.collected),
    ...ratesOf(row.spend, row.clicks, row.impressions, row),
  }
}

const CHANNEL_PLATFORM: Record<string, LeadPlatform> = {
  "Google Ads": "google_ads",
  "Meta Ads": "meta_ads",
  "TikTok Ads": "tiktok_ads",
  Snapchat: "snapchat_ads",
}

export type Granularity = "day" | "week" | "month" | "year"

// The period a day falls in: the day itself, its week's Sunday, its month, its year.
function periodOf(day: string, granularity: Granularity) {
  if (granularity === "year") return day.slice(0, 4)
  if (granularity === "month") return day.slice(0, 7)
  if (granularity === "day") return day
  const date = new Date(`${day}T00:00:00Z`)
  return new Date(date.getTime() - date.getUTCDay() * DAY_MS).toISOString().slice(0, 10)
}

// The names a campaign, an ad group or an ad may go by in a UTM tag: its name and its id.
function keysOf(row: CampaignPerformanceRow) {
  const externalId = row.id.split(":").slice(3).join(":")
  return [...new Set([normalizeUtmValue(row.name), normalizeUtmValue(externalId)])].filter(Boolean)
}

const productOf = (value: unknown): LeadProduct | null =>
  value === "one" || value === "business" ? value : null

type LeadRecord = {
  id: string
  origin: string
  external_id: string | null
  full_name: string | null
  company: string | null
  email: string | null
  phone: string | null
  status: LeadStatus
  status_label: string | null
  owner_name: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  campaign_key: string | null
  click_id: string | null
  click_id_type: string | null
  landing_page: string | null
  referrer: string | null
  platform: LeadPlatform
  notes: string | null
  // Which of Madar's two products it came for (Madar's own account only; null elsewhere).
  product?: string | null
  lead_at: Date | string
  created_at: Date | string
}

const iso = (value: Date | string | null) =>
  value === null
    ? null
    : value instanceof Date
      ? value.toISOString()
      : new Date(value).toISOString()

function leadView(row: LeadRecord) {
  return {
    id: row.id,
    origin: row.origin,
    externalId: row.external_id,
    fullName: row.full_name,
    company: row.company,
    email: row.email,
    phone: row.phone,
    status: row.status,
    statusLabel: row.status_label,
    owner: row.owner_name,
    utmSource: row.utm_source,
    utmMedium: row.utm_medium,
    utmCampaign: row.utm_campaign,
    utmContent: row.utm_content,
    utmTerm: row.utm_term,
    clickId: row.click_id,
    clickIdType: row.click_id_type,
    landingPage: row.landing_page,
    referrer: row.referrer,
    platform: row.platform,
    notes: row.notes,
    product: productOf(row.product),
    leadAt: iso(row.lead_at) as string,
  }
}

type DealRecord = {
  id: string
  origin: string
  external_id: string | null
  lead_id: string | null
  title: string
  company: string | null
  stage: DealStage
  // Where an open deal stands (null on a closed one, and on deals from before steps).
  step?: string | null
  stage_label: string | null
  amount: string | number
  owner_name: string | null
  lost_reason: string | null
  opened_at: Date | string
  closed_at: Date | string | null
}

function dealView(row: DealRecord) {
  return {
    id: row.id,
    origin: row.origin,
    externalId: row.external_id,
    step: row.stage === "open" ? ((row.step ?? "qualification") as DealStep) : null,
    leadId: row.lead_id,
    title: row.title,
    company: row.company,
    stage: row.stage,
    stageLabel: row.stage_label,
    amount: Number(row.amount),
    owner: row.owner_name,
    lostReason: row.lost_reason,
    openedAt: iso(row.opened_at) as string,
    closedAt: iso(row.closed_at),
  }
}

const round2 = (value: number) => Math.round(value * 100) / 100

// The buyer written on a sales invoice (kept as JSON).
function partyOf(value: unknown): {
  name: string | null
  email: string | null
  phone: string | null
} {
  let party: Record<string, unknown> = {}
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value
    if (parsed && typeof parsed === "object") party = parsed as Record<string, unknown>
  } catch {
    // Not JSON: no buyer details.
  }
  const text = (entry: unknown) => (typeof entry === "string" && entry.trim() ? entry.trim() : null)
  return { name: text(party.name), email: text(party.email), phone: text(party.phone) }
}

// Invoices issued in Madar's own invoicing (sales_invoices), mirrored into the book.
const MADAR_ORIGIN = "madar"
const MIRROR_EVERY_MS = 30_000

type InvoiceRecord = {
  id: string
  origin: string
  external_id: string | null
  deal_id: string | null
  lead_id: string | null
  invoice_number: string | null
  customer_name: string | null
  amount: string | number
  status: InvoiceStatus
  issued_at: Date | string
  paid_at: Date | string | null
}

function invoiceView(row: InvoiceRecord) {
  return {
    id: row.id,
    origin: row.origin,
    // An invoice issued in Madar's own invoicing: where to open it.
    salesInvoiceId: row.origin === MADAR_ORIGIN ? row.external_id : null,
    dealId: row.deal_id,
    leadId: row.lead_id,
    number: row.invoice_number,
    customer: row.customer_name,
    amount: Number(row.amount),
    status: row.status,
    issuedAt: iso(row.issued_at) as string,
    paidAt: iso(row.paid_at),
  }
}

// What a lead carries when it is saved, whichever door it came through.
interface LeadInput {
  externalId: string | null
  fullName: string | null
  company: string | null
  email: string | null
  phone: string | null
  status: string | null
  owner: string | null
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
  utmContent: string | null
  utmTerm: string | null
  clickId: string | null
  clickIdType: string | null
  landingPage: string | null
  referrer: string | null
  notes: string | null
  leadAt: Date | null
  // The website script saw the visit (so "nothing" means a direct visit, not "unknown").
  hasTracking?: boolean
}

interface LeadIndex {
  byExternal: Map<string, string>
  byEmail: Map<string, string>
  byPhone: Map<string, string>
  // The leads that already carry a CRM's own id.
  linked: Set<string>
}

// What a list of deals is narrowed by, apart from its stage.
function narrowDeals(
  where: string[],
  values: unknown[],
  query: {
    search?: string
    owner?: string
    platform?: LeadPlatform
    product?: LeadProduct
    startDate?: string
    endDate?: string
  }
) {
  if (query.product) {
    values.push(query.product)
    where.push(`l.product = $${values.length}`)
  }
  if (query.search) {
    values.push(`%${query.search}%`)
    const i = values.length
    where.push(
      `(d.title ilike $${i} or d.company ilike $${i} or l.full_name ilike $${i} or l.company ilike $${i} or l.phone ilike $${i})`
    )
  }
  if (query.owner !== undefined) {
    values.push(ownerFilter(query.owner))
    where.push(`lower(coalesce(d.owner_name, '')) = $${values.length}`)
  }
  if (query.platform) {
    values.push(query.platform)
    where.push(`l.platform = $${values.length}`)
  }
  // A closed deal by the day it closed, an open one by the day it opened.
  const when = `coalesce(d.closed_at, d.opened_at)`
  if (query.startDate) {
    values.push(new Date(`${query.startDate}T00:00:00Z`))
    where.push(`${when} >= $${values.length}`)
  }
  if (query.endDate) {
    values.push(new Date(new Date(`${query.endDate}T00:00:00Z`).getTime() + DAY_MS))
    where.push(`${when} < $${values.length}`)
  }
}

// The name a list is narrowed to. "__nobody__" asks for what names nobody: an empty value does
// not survive a web address.
const ownerFilter = (owner: string) => (owner === "__nobody__" ? "" : owner.toLowerCase())

export class BusinessService {
  // The reading of the potential customers by priority (business/lead-insights.ts); set by the
  // server, which holds the key of the model.
  insights: BusinessLeadInsightsService | null = null
  // The subscriptions book: the sample data fills and clears it with the rest.
  subscriptions: BusinessSubscriptionsService | null = null
  // The company's CRM (Madar's own or one outside it), see crm/service.ts.
  crm: BusinessCrmService | null = null
  // The reader of Meta's instant-form leads, when the server has Meta set up.
  metaLeads: BusinessMetaLeadsService | null = null
  // The conversations inbox and its AI (business/inbox.ts); set once the server has the
  // company's WhatsApp connection to give it.
  inbox: BusinessInboxService | null = null
  // The support tickets (business/tickets.ts); set by the server before the inbox.
  tickets: BusinessTicketsService | null = null
  // What the company knows of one customer, for the chat's AI (business/customer-data.ts).
  customerData: BusinessCustomerDataService | null = null
  // The payments of subscriptions and the billing address (business/billing.ts).
  billing: BusinessBillingService | null = null
  // The conversation flows (business/chat-flows.ts); set by the server before the inbox.
  chatFlows: BusinessChatFlowsService | null = null
  dataSources: BusinessDataSourcesService | null = null
  // What the chat assistant learns from (business/knowledge.ts).
  knowledge: BusinessKnowledgeService | null = null
  // A store's automatic WhatsApp messages (business/store-messages.ts).
  storeMessages: StoreMessagesService | null = null
  // The WhatsApp app's AI for Madar One stores (whatsapp/store-assistant.ts).
  storeAssistant: WhatsAppStoreAssistant | null = null
  // The company's Facebook Page and Instagram account, for the inbox (business/social.ts).
  social: BusinessSocialService | null = null
  // The company's automations (business/automation.ts); set by the server with what they send
  // through.
  automations: BusinessAutomationService | null = null

  // Saves what that reader found: one lead per Meta lead, with its campaign, ad set and ad.
  importMetaLeads(organizationId: string, rows: BusinessLeadRow[]) {
    return this.importLeads(organizationId, rows, META_LEADS_ORIGIN)
  }

  constructor(
    private readonly db: PostgresDatabase,
    private readonly performance: CampaignsPerformanceAggregationService | null,
    private readonly channels: ChannelsAggregationService | null,
    private readonly now: () => Date = () => new Date()
  ) {
    this.team = new BusinessTeamService(db, now)
    this.customers = new BusinessCustomersService(db, now)
    this.pipeline = new BusinessPipelineService(db)
    this.leadStages = new BusinessLeadStagesService(db)
    // Made here, not where it is declared: on the server a field's own starting value is set
    // before `db` is, and the reports would be left without a database.
    this.reports = new BusinessReportsService(db, now)
  }

  // The customers, and everything that happened with each one (customers.ts).
  readonly customers: BusinessCustomersService
  // The sales pipeline's stages, as a company on Madar's own CRM named them.
  readonly pipeline: BusinessPipelineService
  // A potential customer's stages before sales, as the company named them.
  readonly leadStages: BusinessLeadStagesService

  // The sales team's numbers (who received, worked and closed what).
  readonly team: BusinessTeamService

  teamReport(organizationId: string, query: { startDate?: string; endDate?: string }) {
    return this.team.report(organizationId, rangeOf(query, this.now()))
  }

  teamMember(
    organizationId: string,
    query: { name: string; startDate?: string; endDate?: string }
  ) {
    return this.team.member(organizationId, query.name, rangeOf(query, this.now()))
  }

  // ---- Setup ----

  private async settings(organizationId: string) {
    const found = await this.db.query<{ capture_key: string; crm_interest: string }>(
      `select capture_key, crm_interest from biz_settings where organization_id = $1`,
      [organizationId]
    )
    if (found.rows[0]) return found.rows[0]
    const captureKey = `mbk_${randomBytes(12).toString("hex")}`
    await this.db.query(
      `insert into biz_settings (organization_id, capture_key) values ($1, $2)
       on conflict (organization_id) do nothing`,
      [organizationId, captureKey]
    )
    const saved = await this.db.query<{ capture_key: string; crm_interest: string }>(
      `select capture_key, crm_interest from biz_settings where organization_id = $1`,
      [organizationId]
    )
    return saved.rows[0]
  }

  private async count(table: string, organizationId: string, sampleOnly = false) {
    const result = await this.db.query<{ total: string | number }>(
      `select count(*) as total from ${table} where organization_id = $1${
        sampleOnly ? " and origin = 'sample'" : ""
      }`,
      [organizationId]
    )
    return Number(result.rows[0]?.total ?? 0)
  }

  async setup(actor: AuthenticatedActor) {
    const org = actor.organizationId
    await this.mirrorSalesInvoices(org)
    const settings = await this.settings(org)
    const [leads, deals, invoices, sample] = await Promise.all([
      this.count("biz_leads", org),
      this.count("biz_deals", org),
      this.count("biz_invoices", org),
      this.count("biz_leads", org, true),
    ])
    // Which ad platforms have campaigns here (the last 90 days).
    const today = this.now()
    const spend = await this.spendRows(actor, {
      startDate: new Date(today.getTime() - 90 * DAY_MS).toISOString().slice(0, 10),
      endDate: today.toISOString().slice(0, 10),
    })
    const adPlatforms = [...new Set(spend.rows.map((row) => AD_PLATFORM_OF[row.platform]))]
    return {
      captureKey: settings.capture_key,
      crmInterest: settings.crm_interest ? settings.crm_interest.split(",") : [],
      counts: { leads, deals, invoices },
      hasSample: sample > 0,
      adPlatforms,
      currency: await this.currency(org),
    }
  }

  async setCrmInterest(organizationId: string, crm: string, interested: boolean) {
    const settings = await this.settings(organizationId)
    const current = new Set(settings.crm_interest ? settings.crm_interest.split(",") : [])
    if (interested) current.add(crm)
    else current.delete(crm)
    await this.db.query(
      `update biz_settings set crm_interest = $2, updated_at = now() where organization_id = $1`,
      [organizationId, [...current].join(",")]
    )
    return { crmInterest: [...current] }
  }

  private async currency(organizationId: string) {
    const found = await this.db.query<{ currency: string | null }>(
      `select currency from organizations where id = $1`,
      [organizationId]
    )
    return found.rows[0]?.currency || "SAR"
  }

  // ---- The numbers ----

  // The ad accounts' campaigns in the range, for the whole organization (every branch).
  private async spendRows(
    actor: AuthenticatedActor,
    range: { startDate: string; endDate: string }
  ): Promise<{ rows: CampaignPerformanceRow[]; failed: boolean }> {
    if (!this.performance) return { rows: [], failed: false }
    try {
      const rows = await this.performance.listAllCampaignRows(
        { ...actor, workspaceId: null },
        { startDate: range.startDate, endDate: range.endDate }
      )
      return { rows, failed: false }
    } catch (error) {
      // The leads and deals still show; the page says the spend could not be read.
      console.error("[business] reading ad spend failed", error)
      return { rows: [], failed: true }
    }
  }

  // The leads of a range, each with its deals and what was collected from it.
  private async facts(organizationId: string, range: Range): Promise<LeadFact[]> {
    await this.mirrorSalesInvoices(organizationId)
    this.metaLeads?.syncIfDue(organizationId)
    this.crm?.syncIfDue(organizationId)
    const [leads, deals, invoices] = await Promise.all([
      this.db.query<{
        id: string
        platform: LeadPlatform
        campaign_key: string | null
        utm_campaign: string | null
        utm_content: string | null
        utm_term: string | null
        status: LeadStatus
        lead_at: Date | string
      }>(
        `select id, platform, campaign_key, utm_campaign, utm_content, utm_term, status, lead_at
         from biz_leads where organization_id = $1 and lead_at >= $2 and lead_at < $3`,
        [organizationId, range.start, range.end]
      ),
      this.db.query<{ id: string; lead_id: string; stage: DealStage; amount: string | number }>(
        `select id, lead_id, stage, amount from biz_deals
         where organization_id = $1 and lead_id is not null`,
        [organizationId]
      ),
      this.db.query<{ lead_id: string | null; deal_id: string | null; amount: string | number }>(
        `select lead_id, deal_id, amount from biz_invoices
         where organization_id = $1 and status = 'paid'`,
        [organizationId]
      ),
    ])
    const dealsOf = new Map<string, Array<{ stage: DealStage; amount: number }>>()
    const leadOfDeal = new Map<string, string>()
    for (const deal of deals.rows) {
      leadOfDeal.set(deal.id, deal.lead_id)
      const list = dealsOf.get(deal.lead_id) ?? []
      list.push({ stage: deal.stage, amount: Number(deal.amount) })
      dealsOf.set(deal.lead_id, list)
    }
    const collectedOf = new Map<string, number>()
    for (const invoice of invoices.rows) {
      const leadId = invoice.lead_id ?? (invoice.deal_id ? leadOfDeal.get(invoice.deal_id) : null)
      if (!leadId) continue
      collectedOf.set(leadId, (collectedOf.get(leadId) ?? 0) + Number(invoice.amount))
    }
    return leads.rows.map((lead) => ({
      id: lead.id,
      platform: lead.platform,
      campaignKey: lead.campaign_key ?? "",
      campaignName: lead.utm_campaign,
      contentKey: lead.utm_content ? normalizeUtmValue(lead.utm_content) : "",
      termKey: lead.utm_term ? normalizeUtmValue(lead.utm_term) : "",
      status: lead.status,
      day: (iso(lead.lead_at) as string).slice(0, 10),
      deals: dealsOf.get(lead.id) ?? [],
      collected: collectedOf.get(lead.id) ?? 0,
    }))
  }

  private async book(actor: AuthenticatedActor, range: Range): Promise<Book> {
    const [facts, spend] = await Promise.all([
      this.facts(actor.organizationId, range),
      this.spendRows(actor, range),
    ])

    // The leads, grouped by where they came from: platform + campaign.
    const groups = new Map<
      string,
      { platform: LeadPlatform; key: string; name: string | null; tally: Tally }
    >()
    let unknown = 0
    for (const lead of facts) {
      const groupKey = `${lead.platform}|${lead.campaignKey}`
      const group = groups.get(groupKey) ?? {
        platform: lead.platform,
        key: lead.campaignKey,
        name: lead.campaignName,
        tally: emptyTally(),
      }
      groups.set(groupKey, group)
      countLead(group.tally, lead)
      if (lead.platform === "unknown") unknown += 1
    }

    // The ad account's campaigns first: each takes the lead groups named after it (by its name
    // or by its id -- both are common in utm_campaign).
    const rows: BusinessCampaignRow[] = []
    const taken = new Set<string>()
    for (const ad of spend.rows) {
      const platform = AD_PLATFORM_OF[ad.platform]
      const keys = keysOf(ad)
      const tally = emptyTally()
      const campaignKeys: string[] = []
      for (const key of keys) {
        const groupKey = `${platform}|${key}`
        const group = groups.get(groupKey)
        if (!group || taken.has(groupKey)) continue
        taken.add(groupKey)
        addTally(tally, group.tally)
        campaignKeys.push(key)
      }
      if (ad.spend <= 0 && tally.leads === 0) continue
      rows.push(
        finish({
          id: ad.id,
          platform,
          name: ad.name,
          campaignKeys: campaignKeys.length > 0 ? campaignKeys : keys,
          inAdAccount: true,
          adStatus: ad.status,
          spend: ad.spend,
          clicks: ad.clicks,
          impressions: ad.impressions,
          ...tally,
        })
      )
    }
    let adUnmatched = 0
    for (const [groupKey, group] of groups) {
      if (taken.has(groupKey)) continue
      if (AD_PLATFORMS.includes(group.platform)) adUnmatched += group.tally.leads
      rows.push(
        finish({
          id: `leads:${groupKey}`,
          platform: group.platform,
          name: group.name ?? "",
          campaignKeys: [group.key],
          inAdAccount: false,
          adStatus: null,
          spend: null,
          clicks: 0,
          impressions: 0,
          ...group.tally,
        })
      )
    }
    rows.sort(
      (a, b) => b.revenue - a.revenue || b.leads - a.leads || (b.spend ?? 0) - (a.spend ?? 0)
    )

    const total = emptyTally()
    for (const group of groups.values()) addTally(total, group.tally)
    const spendTotal = spend.rows.reduce((sum, row) => sum + row.spend, 0)
    const clicks = spend.rows.reduce((sum, row) => sum + row.clicks, 0)
    const impressions = spend.rows.reduce((sum, row) => sum + row.impressions, 0)
    // The cost of a lead counts the leads the ads brought, not every lead.
    const paid = emptyTally()
    for (const group of groups.values()) {
      if (AD_PLATFORMS.includes(group.platform)) addTally(paid, group.tally)
    }
    const totals: BusinessTotals = {
      ...total,
      revenue: money(total.revenue),
      pipeline: money(total.pipeline),
      collected: money(total.collected),
      spend: money(spendTotal),
      clicks,
      impressions,
      ...ratesOf(spendTotal, clicks, impressions, paid),
      winRate: total.leads > 0 ? Math.round((total.won / total.leads) * 1000) / 1000 : null,
    }
    return { rows, totals, unknown, adUnmatched, spendFailed: spend.failed, facts }
  }

  async overview(actor: AuthenticatedActor, query: { startDate?: string; endDate?: string }) {
    const range = rangeOf(query, this.now())
    const [book, before, daily, team] = await Promise.all([
      this.book(actor, range),
      this.book(actor, previousOf(range)),
      this.adDays(actor, range),
      this.team.summary(actor.organizationId, range),
    ])

    const byPlatform = new Map<
      LeadPlatform,
      Tally & { spend: number | null; clicks: number; impressions: number }
    >()
    for (const row of book.rows) {
      const entry = byPlatform.get(row.platform) ?? {
        ...emptyTally(),
        spend: null,
        clicks: 0,
        impressions: 0,
      }
      addTally(entry, row)
      if (row.spend !== null) entry.spend = (entry.spend ?? 0) + row.spend
      entry.clicks += row.clicks
      entry.impressions += row.impressions
      byPlatform.set(row.platform, entry)
    }
    const platforms = [...byPlatform.entries()]
      .map(([platform, entry]) => ({
        platform,
        ...entry,
        spend: entry.spend === null ? null : money(entry.spend),
        revenue: money(entry.revenue),
        pipeline: money(entry.pipeline),
        collected: money(entry.collected),
        ...ratesOf(entry.spend, entry.clicks, entry.impressions, entry),
      }))
      .sort((a, b) => b.leads - a.leads || (b.spend ?? 0) - (a.spend ?? 0))

    // Days up to two weeks, weeks past that: each with what was spent in it, the leads created
    // in it and what they went on to win.
    const days = Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS)
    const trend = this.periods(range, days > 14 ? "week" : "day", daily, book.facts, null).map(
      (period) => ({
        date: period.period < range.startDate ? range.startDate : period.period,
        spend: period.spend,
        leads: period.leads,
        revenue: period.revenue,
      })
    )

    // What stands out, in the order worth acting on. The page words each one.
    const notes: Array<Record<string, string | number>> = []
    const silent = book.rows
      .filter((row) => row.inAdAccount && (row.spend ?? 0) > 0 && row.leads === 0)
      .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0))[0]
    if (silent && book.totals.leads > 0) {
      notes.push({
        kind: "spend_without_leads",
        name: silent.name,
        platform: silent.platform,
        spend: silent.spend ?? 0,
      })
    }
    const best = book.rows
      .filter((row) => (row.roas ?? 0) > 0)
      .sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0))[0]
    if (best) {
      notes.push({
        kind: "best_return",
        name: best.name,
        platform: best.platform,
        roas: best.roas ?? 0,
        revenue: best.revenue,
      })
    }
    const cheapest = book.rows
      .filter((row) => row.costPerLead !== null && row.leads >= 3)
      .sort((a, b) => (a.costPerLead ?? 0) - (b.costPerLead ?? 0))[0]
    if (cheapest && cheapest.id !== best?.id) {
      notes.push({
        kind: "cheapest_leads",
        name: cheapest.name,
        platform: cheapest.platform,
        costPerLead: cheapest.costPerLead ?? 0,
        leads: cheapest.leads,
      })
    }
    const blind = book.unknown + book.adUnmatched
    if (book.totals.leads > 0 && blind / book.totals.leads >= 0.2) {
      notes.push({ kind: "unknown_sources", leads: blind, total: book.totals.leads })
    }

    return {
      range: { startDate: range.startDate, endDate: range.endDate },
      currency: await this.currency(actor.organizationId),
      totals: book.totals,
      previous: before.totals,
      platforms,
      trend,
      top: book.rows.filter((row) => row.leads > 0 || (row.spend ?? 0) > 0).slice(0, 6),
      notes,
      tracking: {
        leads: book.totals.leads,
        unknown: book.unknown,
        adUnmatched: book.adUnmatched,
      },
      spendFailed: book.spendFailed,
      team,
    }
  }

  // What each ad channel spent, day by day (the same source as the channels page).
  private async adDays(actor: AuthenticatedActor, range: Range) {
    if (!this.channels) return { rows: [], failed: false }
    try {
      const rows = await this.channels.getDailyTotals(
        { ...actor, workspaceId: null },
        { startDate: range.startDate, endDate: range.endDate }
      )
      return {
        rows: rows.map((row) => ({ ...row, platform: CHANNEL_PLATFORM[row.channel] })),
        failed: false,
      }
    } catch (error) {
      console.error("[business] reading the daily ad numbers failed", error)
      return { rows: [], failed: true }
    }
  }

  // The range cut into periods, each with its ad numbers and the leads created in it (and what
  // became of them). With a platform: that channel's ads and leads only.
  private periods(
    range: Range,
    granularity: Granularity,
    daily: {
      rows: Array<{
        date: string
        platform: LeadPlatform
        spend: number
        clicks: number
        impressions: number
      }>
    },
    facts: LeadFact[],
    platform: LeadPlatform | null
  ) {
    const buckets = new Map<
      string,
      { spend: number; clicks: number; impressions: number; all: Tally; paid: Tally }
    >()
    const bucket = (day: string) => {
      const period = periodOf(day, granularity)
      const found = buckets.get(period)
      if (found) return found
      const made = { spend: 0, clicks: 0, impressions: 0, all: emptyTally(), paid: emptyTally() }
      buckets.set(period, made)
      return made
    }
    // Every period of the range shows, also the quiet ones.
    for (let time = range.start.getTime(); time < range.end.getTime(); time += DAY_MS) {
      bucket(new Date(time).toISOString().slice(0, 10))
    }
    for (const row of daily.rows) {
      if (platform && row.platform !== platform) continue
      const into = bucket(row.date)
      into.spend += row.spend
      into.clicks += row.clicks
      into.impressions += row.impressions
    }
    for (const lead of facts) {
      if (platform && lead.platform !== platform) continue
      const into = bucket(lead.day)
      countLead(into.all, lead)
      if (AD_PLATFORMS.includes(lead.platform)) countLead(into.paid, lead)
    }
    return [...buckets.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([period, entry]) => ({
        period,
        spend: money(entry.spend),
        clicks: entry.clicks,
        impressions: entry.impressions,
        ...entry.all,
        revenue: money(entry.all.revenue),
        pipeline: money(entry.all.pipeline),
        collected: money(entry.all.collected),
        // Costs count the leads the ads brought.
        ...ratesOf(entry.spend, entry.clicks, entry.impressions, entry.paid),
      }))
  }

  // The whole funnel period by period (day, week, month or year), for every channel or one.
  async timeline(
    actor: AuthenticatedActor,
    query: {
      startDate?: string
      endDate?: string
      granularity: Granularity
      platform?: LeadPlatform
    }
  ) {
    const range = rangeOf(query, this.now())
    const [facts, daily] = await Promise.all([
      this.facts(actor.organizationId, range),
      this.adDays(actor, range),
    ])
    const platform = query.platform ?? null
    const items = this.periods(range, query.granularity, daily, facts, platform)
    const all = emptyTally()
    const paid = emptyTally()
    for (const lead of facts) {
      if (platform && lead.platform !== platform) continue
      countLead(all, lead)
      if (AD_PLATFORMS.includes(lead.platform)) countLead(paid, lead)
    }
    const spend = items.reduce((sum, item) => sum + item.spend, 0)
    const clicks = items.reduce((sum, item) => sum + item.clicks, 0)
    const impressions = items.reduce((sum, item) => sum + item.impressions, 0)
    return {
      range: { startDate: range.startDate, endDate: range.endDate },
      granularity: query.granularity,
      currency: await this.currency(actor.organizationId),
      // The channels with anything in the range, for the filter.
      platforms: [
        ...new Set([
          ...daily.rows.map((row) => row.platform),
          ...facts.map((lead) => lead.platform),
        ]),
      ],
      items,
      totals: {
        spend: money(spend),
        clicks,
        impressions,
        ...all,
        revenue: money(all.revenue),
        pipeline: money(all.pipeline),
        collected: money(all.collected),
        ...ratesOf(spend, clicks, impressions, paid),
      },
      spendFailed: daily.failed,
    }
  }

  async campaigns(actor: AuthenticatedActor, query: { startDate?: string; endDate?: string }) {
    const range = rangeOf(query, this.now())
    const book = await this.book(actor, range)
    return {
      range: { startDate: range.startDate, endDate: range.endDate },
      currency: await this.currency(actor.organizationId),
      totals: book.totals,
      items: book.rows,
      spendFailed: book.spendFailed,
    }
  }

  // Inside one campaign: its ad groups, or -- with an ad group -- that group's ads (creatives),
  // each with what it spent and the leads tagged with it. A lead names its ad and ad group in
  // utm_content / utm_term, by name or by id.
  async breakdown(
    actor: AuthenticatedActor,
    query: { campaignId: string; adGroupId?: string; startDate?: string; endDate?: string }
  ) {
    const range = rangeOf(query, this.now())
    const dates = { startDate: range.startDate, endDate: range.endDate }
    const orgWide = { ...actor, workspaceId: null }
    if (!this.performance) return { level: "adGroup" as const, items: [] }
    const spend = await this.spendRows(actor, range)
    const campaign = spend.rows.find((row) => row.id === query.campaignId)
    if (!campaign) return { level: "adGroup" as const, items: [] }
    const platform = AD_PLATFORM_OF[campaign.platform]
    const campaignKeys = keysOf(campaign)
    let leads = (await this.facts(actor.organizationId, range)).filter(
      (lead) => lead.platform === platform && campaignKeys.includes(lead.campaignKey)
    )
    const tagged = (lead: LeadFact, keys: string[]) =>
      (lead.contentKey !== "" && keys.includes(lead.contentKey)) ||
      (lead.termKey !== "" && keys.includes(lead.termKey))

    const groups = (await this.performance.listAdGroups(orgWide, query.campaignId, dates)).items
    let rows = groups
    let level: "adGroup" | "ad" = "adGroup"
    if (query.adGroupId) {
      const group = groups.find((row) => row.id === query.adGroupId)
      if (!group) return { level: "ad" as const, items: [] }
      const groupKeys = keysOf(group)
      rows = (await this.performance.listAdsOrKeywords(orgWide, query.adGroupId, "ads", dates))
        .items
      level = "ad"
      // The group's own leads -- and, when the group has a single name for all, every lead
      // tagged with one of its ads.
      const adKeys = rows.flatMap(keysOf)
      leads = leads.filter((lead) => tagged(lead, groupKeys) || tagged(lead, adKeys))
    }

    const left = new Set(leads)
    const items = rows
      .map((row) => {
        const keys = keysOf(row)
        const tally = emptyTally()
        for (const lead of [...left]) {
          if (!tagged(lead, keys)) continue
          left.delete(lead)
          countLead(tally, lead)
        }
        return finish({
          id: row.id,
          platform,
          name: row.name,
          campaignKeys: [],
          inAdAccount: true,
          adStatus: row.status,
          spend: row.spend,
          clicks: row.clicks,
          impressions: row.impressions,
          ...tally,
        })
      })
      .filter((row) => (row.spend ?? 0) > 0 || row.leads > 0 || row.impressions > 0)
      .sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || (b.spend ?? 0) - (a.spend ?? 0))
    // Leads of the campaign that name no ad group / ad we know.
    if (left.size > 0) {
      const tally = emptyTally()
      for (const lead of left) countLead(tally, lead)
      items.push(
        finish({
          id: "untagged",
          platform,
          name: "",
          campaignKeys: [],
          inAdAccount: false,
          adStatus: null,
          spend: null,
          clicks: 0,
          impressions: 0,
          ...tally,
        })
      )
    }
    return { level, items }
  }

  // ---- Lists ----

  async listLeads(
    organizationId: string,
    query: {
      page: number
      pageSize: number
      search?: string
      status?: LeadStatus
      stage?: string
      scope?: "presales" | "all"
      platform?: LeadPlatform
      product?: LeadProduct
      campaign?: string
      owner?: string
      startDate?: string
      endDate?: string
    }
  ) {
    this.metaLeads?.syncIfDue(organizationId)
    this.crm?.syncIfDue(organizationId)
    // On Madar's own CRM every potential customer stands in one of the company's own stages.
    if (await this.onMadarCrm(organizationId)) await this.leadStages.settle(organizationId)
    const where = ["organization_id = $1"]
    const values: unknown[] = [organizationId]
    const add = (clause: (index: number) => string, value: unknown) => {
      values.push(value)
      where.push(clause(values.length))
    }
    if (query.status) add((i) => `status = $${i}`, query.status)
    // One of the company's own stages, by its name.
    if (query.stage) {
      add((i) => `status_label = $${i}`, query.stage)
      where.push(`status in ('new', 'contacted', 'mql')`)
    }
    // Before the sales pipeline: a lead that reached sales (SQL) or bought is followed there.
    else if (query.scope === "presales") where.push(`status not in ('sql', 'converted')`)
    if (query.platform) add((i) => `platform = $${i}`, query.platform)
    if (query.product) add((i) => `product = $${i}`, query.product)
    if (query.owner !== undefined) {
      add((i) => `lower(coalesce(owner_name, '')) = $${i}`, ownerFilter(query.owner))
    }
    if (query.campaign !== undefined) {
      const keys = query.campaign.split(",").map((key) => key.trim())
      const marks = keys.map((key) => {
        values.push(key)
        return `$${values.length}`
      })
      where.push(`coalesce(campaign_key, '') in (${marks.join(", ")})`)
    }
    if (query.startDate) add((i) => `lead_at >= $${i}`, new Date(`${query.startDate}T00:00:00Z`))
    if (query.endDate) {
      add(
        (i) => `lead_at < $${i}`,
        new Date(new Date(`${query.endDate}T00:00:00Z`).getTime() + DAY_MS)
      )
    }
    if (query.search) {
      values.push(`%${query.search}%`)
      const i = values.length
      where.push(
        `(full_name ilike $${i} or company ilike $${i} or email ilike $${i} or phone ilike $${i} or utm_campaign ilike $${i})`
      )
    }
    const total = await this.db.query<{ total: string | number }>(
      `select count(*) as total from biz_leads where ${where.join(" and ")}`,
      values
    )
    const rows = await this.db.query<LeadRecord>(
      `select * from biz_leads where ${where.join(" and ")}
       order by lead_at desc, id limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`,
      values
    )
    const shownIds = rows.rows.map((row) => row.id)
    const [deals, follow] = await Promise.all([
      this.dealsOfLeads(organizationId, shownIds),
      this.followUps(organizationId, shownIds),
    ])
    return {
      items: rows.rows.map((row) => {
        const own = deals.filter((deal) => deal.lead_id === row.id)
        return {
          ...leadView(row),
          next: follow.get(row.id)?.next ?? null,
          lastTouchAt: follow.get(row.id)?.lastTouchAt ?? null,
          deals: own.length,
          wonAmount: own
            .filter((deal) => deal.stage === "won")
            .reduce((sum, deal) => sum + Number(deal.amount), 0),
          openAmount: own
            .filter((deal) => deal.stage === "open")
            .reduce((sum, deal) => sum + Number(deal.amount), 0),
        }
      }),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: Number(total.rows[0]?.total ?? 0),
      },
      products: await this.hasProducts(organizationId),
    }
  }

  // Whether any of the company's leads says which product it came for: the screens offer that
  // flag and its filter only then (it is Madar's own account's, nobody else's).
  private async hasProducts(organizationId: string) {
    const found = await this.db.query(
      `select id from biz_leads where organization_id = $1 and product is not null limit 1`,
      [organizationId]
    )
    return found.rows.length > 0
  }

  // What is next with each of these potential customers, and when they were last touched: the
  // earliest task not yet done or meeting still to come, and the last line written about them.
  // A card and a row show it, so nobody is forgotten.
  private async followUps(organizationId: string, leadIds: string[]) {
    const found = new Map<
      string,
      {
        next: { kind: "task" | "meeting"; title: string | null; at: string; late: boolean } | null
        lastTouchAt: string | null
      }
    >()
    const ids = [...new Set(leadIds.filter(Boolean))]
    if (ids.length === 0) return found
    const marks = ids.map((_, index) => `$${index + 2}`).join(", ")
    const rows = await this.db.query<{
      lead_id: string
      kind: string
      subject: string | null
      happened_at: Date | string
      done_at: Date | string | null
      created_at: Date | string
    }>(
      `select lead_id, kind, subject, happened_at, done_at, created_at from biz_activities
       where organization_id = $1 and lead_id in (${marks})`,
      [organizationId, ...ids]
    )
    const now = this.now().getTime()
    for (const row of rows.rows) {
      const entry = found.get(row.lead_id) ?? { next: null, lastTouchAt: null }
      const at = new Date(row.happened_at).getTime()
      const ahead =
        (row.kind === "task" && row.done_at === null) || (row.kind === "meeting" && at > now)
      if (ahead && (!entry.next || at < new Date(entry.next.at).getTime())) {
        entry.next = {
          kind: row.kind === "meeting" ? "meeting" : "task",
          title: row.subject,
          at: new Date(at).toISOString(),
          late: at < now,
        }
      }
      // A line about something already done (not a task still waiting) is a touch.
      if (!ahead) {
        const touched = new Date(Math.min(at, now)).toISOString()
        if (!entry.lastTouchAt || touched > entry.lastTouchAt) entry.lastTouchAt = touched
      }
      found.set(row.lead_id, entry)
    }
    return found
  }

  private async dealsOfLeads(organizationId: string, leadIds: string[]) {
    if (leadIds.length === 0) return []
    const marks = leadIds.map((_, index) => `$${index + 2}`).join(", ")
    const found = await this.db.query<DealRecord>(
      `select * from biz_deals where organization_id = $1 and lead_id in (${marks})
       order by opened_at desc`,
      [organizationId, ...leadIds]
    )
    return found.rows
  }

  // The ready reports over the sales flow's records (business/reports.ts).
  readonly reports: BusinessReportsService

  // Whether the organization signed up to Madar Business (or Madar's staff moved it there).
  // Whether the company's package includes a part of Madar Business (the CRM is in every
  // package; what is beyond it, and the AI replies, are not).
  async planAllows(organizationId: string, feature: "businessPro" | "businessAi" | BusinessPart) {
    return (await loadOrganizationEntitlements(this.db, organizationId))[feature]
  }

  // Refuses a part of Madar Business the company's package and modules do not open. Several
  // parts: any one of them is enough (a page that serves two modules).
  async requirePlan(
    organizationId: string,
    feature: "businessPro" | "businessAi" | BusinessPart | BusinessPart[]
  ) {
    const wanted = Array.isArray(feature) ? feature : [feature]
    const entitlements = await loadOrganizationEntitlements(this.db, organizationId)
    if (wanted.some((part) => entitlements[part])) return
    const words: Record<string, string> = {
      businessAi: "AI replies come with the WhatsApp app's AI package.",
      businessPro: "This is not part of your package.",
      businessAgent: "The conversations inbox comes with the WhatsApp app's AI package.",
      businessSupport: "Tickets and data sources come with the WhatsApp app's AI package.",
      businessSales: "This comes with the CRM app.",
      crmPro: "This comes with the CRM app's professional package.",
      businessAds: "This comes with the Ad Campaigns app.",
      businessAccounting: "This is part of the Accounting module.",
    }
    throw planFeatureNotIncluded(wanted[0], words[wanted[0]] ?? words.businessPro)
  }

  // Asked on every request, so the answer is kept for half a minute.
  private readonly editions = new Map<string, { at: number; business: boolean }>()
  async isBusinessEdition(organizationId: string) {
    const held = this.editions.get(organizationId)
    if (held && Date.now() - held.at < 30_000) return held.business
    const found = await this.db.query<{ settings: Record<string, unknown> | string | null }>(
      `select settings from organizations where id = $1`,
      [organizationId]
    )
    const raw = found.rows[0]?.settings ?? null
    let settings: Record<string, unknown> | null = null
    try {
      settings = typeof raw === "string" ? JSON.parse(raw) : raw
    } catch {
      settings = null
    }
    const business = settings?.edition === "business"
    this.editions.set(organizationId, { at: Date.now(), business })
    return business
  }

  async lead(organizationId: string, id: string) {
    const found = await this.db.query<LeadRecord>(
      `select * from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    await this.mirrorSalesInvoices(organizationId)
    const deals = await this.dealsOfLeads(organizationId, [id])
    const dealIds = deals.map((deal) => deal.id)
    const invoices = await this.db.query<InvoiceRecord>(
      `select * from biz_invoices where organization_id = $1 order by issued_at desc`,
      [organizationId]
    )
    return {
      ...leadView(found.rows[0]),
      // Its history, what is still ahead, who was in touch, and its customer once it has one.
      ...(await this.customers.leadPage(organizationId, id)),
      deals: deals.map(dealView),
      invoices: invoices.rows
        .filter(
          (invoice) =>
            invoice.lead_id === id || (invoice.deal_id && dealIds.includes(invoice.deal_id))
        )
        .map(invoiceView),
    }
  }

  async createLead(
    organizationId: string,
    input: {
      fullName: string | null
      company: string | null
      email: string | null
      phone: string | null
      utmSource: string | null
      utmMedium: string | null
      utmCampaign: string | null
      notes: string | null
      owner: string | null
    }
  ) {
    if (!input.fullName && !input.company && !input.email && !input.phone) {
      throw notValid("A lead needs a name, a company, an email or a phone.")
    }
    const id = await this.insertLead(organizationId, "manual", {
      ...input,
      externalId: null,
      status: null,
      utmContent: null,
      utmTerm: null,
      clickId: null,
      clickIdType: null,
      landingPage: null,
      referrer: null,
      leadAt: null,
    })
    return this.lead(organizationId, id)
  }

  async patchLead(
    organizationId: string,
    id: string,
    input: {
      status?: LeadStatus
      // One of the company's own potential-customer stages (Madar's own CRM).
      stageId?: string
      notes?: string | null
      owner?: string | null
    }
  ) {
    // The stage the lead goes to among the company's own: the one asked for; else, on Madar's
    // own CRM, the stage of the status it is given.
    let place: { name: string; kind: LeadStatus } | null = null
    if (input.stageId) {
      place = await this.leadStages.stage(organizationId, input.stageId)
    } else if (
      (input.status === "new" || input.status === "contacted" || input.status === "mql") &&
      (await this.onMadarCrm(organizationId))
    ) {
      place = await this.leadStages.stageFor(organizationId, input.status)
    }
    // A stage asked for by its id decides the status; a status asked for keeps itself.
    const patch = { ...input, status: input.stageId ? place?.kind : input.status }
    if (patch.status && patch.status !== "new") await this.stampFirstContact(organizationId, id)
    const updated = await this.db.query(
      `update biz_leads set
         status = coalesce($3, status),
         status_label = case when $3::text is null then status_label else $8 end,
         notes = case when $4::boolean then $5 else notes end,
         owner_name = case when $6::boolean then $7 else owner_name end,
         updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        patch.status ?? null,
        patch.notes !== undefined,
        patch.notes ?? null,
        patch.owner !== undefined,
        patch.owner || null,
        place?.name ?? null,
      ]
    )
    if (!updated.rowCount) throw notFound()
    if (patch.status === "sql") await this.enterPipeline(organizationId, id)
    // Put back among the potential customers: it leaves the sales pipeline.
    if (patch.status === "new" || patch.status === "contacted" || patch.status === "mql") {
      await this.leavePipeline(organizationId, id)
    }
    return this.lead(organizationId, id)
  }

  // Whether the company keeps its customers in Madar's own CRM.
  usesMadarCrm(organizationId: string) {
    return this.onMadarCrm(organizationId)
  }

  private async onMadarCrm(organizationId: string) {
    const crm = await this.db.query<{ provider: string }>(
      `select provider from biz_crm where organization_id = $1`,
      [organizationId]
    )
    return (crm.rows[0]?.provider ?? "madar") === "madar"
  }

  // A lead that was handed to sales too early goes back: the open deals Madar made for it are
  // removed (a deal that was won or lost, or came from a file or another system, is history and
  // stays). With another CRM connected the pipeline is that CRM's, so nothing is removed here.
  private async leavePipeline(organizationId: string, leadId: string) {
    if (!(await this.onMadarCrm(organizationId))) return
    const open = await this.db.query<{ id: string }>(
      `select id from biz_deals
       where organization_id = $1 and lead_id = $2 and stage = 'open' and origin = 'manual'`,
      [organizationId, leadId]
    )
    for (const deal of open.rows) await this.removeDeal(organizationId, deal.id)
    if (open.rows.length > 0) await this.customers.link(organizationId)
  }

  private async removeDeal(organizationId: string, dealId: string) {
    for (const table of ["biz_invoices", "biz_quotes", "biz_activities"]) {
      await this.db.query(
        `update ${table} set deal_id = null where organization_id = $1 and deal_id = $2`,
        [organizationId, dealId]
      )
    }
    await this.db.query(`delete from biz_deals where organization_id = $1 and id = $2`, [
      organizationId,
      dealId,
    ])
  }

  // From the pipeline board: this deal was put in the pipeline by mistake. It is removed and
  // its person is a potential customer again (marketing qualified, where they stood before).
  async returnToLeads(organizationId: string, dealId: string) {
    const found = await this.db.query<{ lead_id: string | null; stage: string; origin: string }>(
      `select lead_id, stage, origin from biz_deals where organization_id = $1 and id = $2`,
      [organizationId, dealId]
    )
    const deal = found.rows[0]
    if (!deal) throw notFound()
    if (deal.stage !== "open" || deal.origin !== "manual" || !deal.lead_id) {
      throw new IdentityError(
        "BUSINESS_DEAL_NOT_RETURNABLE",
        409,
        "business",
        "Only an open deal made in Madar can go back to the potential customers."
      )
    }
    await this.patchLead(organizationId, deal.lead_id, { status: "mql" })
    return { returned: true, leadId: deal.lead_id }
  }

  // A lead handed to sales (SQL) in Madar's own CRM takes its place in the sales pipeline: an
  // open deal at the first step, unless it has one already. With another CRM connected the
  // pipeline is that CRM's own deals, so nothing is made here.
  private async enterPipeline(organizationId: string, leadId: string) {
    const crm = await this.db.query<{ provider: string }>(
      `select provider from biz_crm where organization_id = $1`,
      [organizationId]
    )
    if ((crm.rows[0]?.provider ?? "madar") !== "madar") return
    const open = await this.db.query(
      `select id from biz_deals where organization_id = $1 and lead_id = $2 and stage = 'open'`,
      [organizationId, leadId]
    )
    if (open.rows.length > 0) return
    // It was in the pipeline here before: its last deal goes back in, instead of a second one
    // beside the closed one. A deal that came from a file or another system is left as it is.
    const closed = await this.db.query<{ id: string }>(
      `select id from biz_deals
       where organization_id = $1 and lead_id = $2 and origin = 'manual'
       order by closed_at desc limit 1`,
      [organizationId, leadId]
    )
    if (closed.rows[0]) {
      await this.patchDeal(organizationId, closed.rows[0].id, { stage: "open" })
      return
    }
    const lead = await this.db.query<{ full_name: string | null; company: string | null }>(
      `select full_name, company from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, leadId]
    )
    const title = (lead.rows[0]?.company || lead.rows[0]?.full_name || "صفقة جديدة").slice(0, 200)
    await this.createDeal(organizationId, { leadId, title, amount: 0, stage: "open" })
  }

  async deleteLead(organizationId: string, id: string) {
    const removed = await this.db.query(
      `delete from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!removed.rowCount) throw notFound()
    // What was written on it alone goes with it. What reached a customer stays there.
    await this.db.query(
      `delete from biz_activities
       where organization_id = $1 and lead_id = $2 and customer_id is null`,
      [organizationId, id]
    )
    await this.db.query(
      `update biz_activities set lead_id = null where organization_id = $1 and lead_id = $2`,
      [organizationId, id]
    )
    // Its deals stay (they are real money); they just lose their source.
    await this.db.query(
      `update biz_deals set lead_id = null where organization_id = $1 and lead_id = $2`,
      [organizationId, id]
    )
    await this.db.query(
      `update biz_invoices set lead_id = null where organization_id = $1 and lead_id = $2`,
      [organizationId, id]
    )
    // A conversation it was added from goes back to being a conversation only.
    await this.db.query(
      `update biz_conversations set lead_id = null where organization_id = $1 and lead_id = $2`,
      [organizationId, id]
    )
    return { deleted: true }
  }

  // Several at once (the list's "delete the selected"). One that is already gone, or is not
  // this company's, is passed over; the answer says how many really went.
  async deleteLeads(organizationId: string, ids: string[]) {
    let deleted = 0
    for (const id of [...new Set(ids)]) {
      const done = await this.deleteLead(organizationId, id).catch(() => null)
      if (done) deleted += 1
    }
    return { deleted }
  }

  async listDeals(
    organizationId: string,
    query: {
      page: number
      pageSize: number
      search?: string
      stage?: DealStage
      closed?: "1"
      owner?: string
      platform?: LeadPlatform
      product?: LeadProduct
      startDate?: string
      endDate?: string
    }
  ) {
    // Everything the list is narrowed by except the stage: the summary counts the won and the
    // lost of the same deals, whichever of them the rows show.
    const base = ["d.organization_id = $1"]
    const baseValues: unknown[] = [organizationId]
    narrowDeals(base, baseValues, query)
    const where = [...base]
    const values = [...baseValues]
    if (query.closed) where.push(`d.stage in ('won', 'lost')`)
    else if (query.stage) {
      values.push(query.stage)
      where.push(`d.stage = $${values.length}`)
    }
    const joined = `biz_deals d left join biz_leads l on l.id = d.lead_id`
    const total = await this.db.query<{ total: string | number }>(
      `select count(*) as total from ${joined} where ${where.join(" and ")}`,
      values
    )
    const rows = await this.db.query<
      DealRecord & {
        lead_name: string | null
        lead_platform: LeadPlatform | null
        lead_campaign: string | null
        lead_phone: string | null
      }
    >(
      `select d.*, coalesce(l.full_name, l.company) as lead_name, l.platform as lead_platform,
              l.utm_campaign as lead_campaign, l.phone as lead_phone, l.product as lead_product
       from ${joined}
       where ${where.join(" and ")}
       order by coalesce(d.closed_at, d.opened_at) desc, d.id
       limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`,
      values
    )
    return this.dealsAnswer(
      organizationId,
      query,
      rows.rows,
      total.rows[0]?.total,
      base,
      baseValues
    )
  }

  private async dealsAnswer(
    organizationId: string,
    query: { page: number; pageSize: number },
    rows: Array<
      DealRecord & {
        lead_name: string | null
        lead_platform: LeadPlatform | null
        lead_campaign: string | null
        lead_phone: string | null
        lead_product?: string | null
      }
    >,
    total: string | number | undefined,
    where: string[],
    values: unknown[]
  ) {
    const joined = `biz_deals d left join biz_leads l on l.id = d.lead_id`
    const sums = await this.db.query<{
      stage: DealStage
      total: string | number
      n: string | number
    }>(
      `select stage, sum(amount) as total, count(*) as n from biz_deals
       where organization_id = $1 group by stage`,
      [organizationId]
    )
    const stages = {
      open: { count: 0, amount: 0 },
      won: { count: 0, amount: 0 },
      lost: { count: 0, amount: 0 },
    }
    for (const row of sums.rows) {
      stages[row.stage] = { count: Number(row.n), amount: Number(row.total ?? 0) }
    }
    // What the deals asked for came to, whatever page is shown: how many were won and lost, what
    // the won ones were worth, and how long a won deal took from opening to closing.
    const closed = await this.db.query<{
      stage: DealStage
      amount: string | number
      opened_at: Date | string
      closed_at: Date | string | null
    }>(
      `select d.stage, d.amount, d.opened_at, d.closed_at from ${joined}
       where ${where.join(" and ")} and d.stage in ('won', 'lost') limit 5000`,
      values
    )
    const wonRows = closed.rows.filter((row) => row.stage === "won")
    const wonAmount = wonRows.reduce((sum, row) => sum + Number(row.amount), 0)
    const days = wonRows
      .filter((row) => row.closed_at)
      .map((row) =>
        Math.max(
          0,
          (new Date(row.closed_at as string).getTime() - new Date(row.opened_at).getTime()) / DAY_MS
        )
      )
    const follow = await this.followUps(
      organizationId,
      rows.map((row) => row.lead_id ?? "")
    )
    return {
      items: rows.map((row) => ({
        ...dealView(row),
        leadName: row.lead_name,
        platform: row.lead_platform,
        campaign: row.lead_campaign,
        phone: row.lead_phone,
        // The product of the lead it came from.
        product: productOf(row.lead_product),
        next: row.lead_id ? (follow.get(row.lead_id)?.next ?? null) : null,
      })),
      products: await this.hasProducts(organizationId),
      stages,
      summary: {
        won: wonRows.length,
        lost: closed.rows.length - wonRows.length,
        wonAmount: round2(wonAmount),
        averageWon: wonRows.length > 0 ? round2(wonAmount / wonRows.length) : 0,
        winRate: closed.rows.length > 0 ? wonRows.length / closed.rows.length : null,
        averageDays:
          days.length > 0
            ? Math.round((days.reduce((sum, value) => sum + value, 0) / days.length) * 10) / 10
            : null,
      },
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: Number(total ?? 0),
      },
    }
  }

  async createDeal(
    organizationId: string,
    input: { leadId: string; title: string; amount: number; stage: DealStage; step?: DealStep }
  ) {
    const lead = await this.db.query<{
      company: string | null
      email: string | null
      phone: string | null
      owner_name: string | null
    }>(
      `select company, email, phone, owner_name from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, input.leadId]
    )
    if (!lead.rows[0]) throw notFound()
    const now = this.now()
    // An open deal takes its place in the company's own pipeline stages.
    const place =
      input.stage === "open" && (await this.onMadarCrm(organizationId))
        ? await this.pipeline.stageFor(organizationId, input.step ?? null)
        : null
    await this.db.query(
      `insert into biz_deals (id, organization_id, origin, lead_id, title, company, contact_email,
         contact_phone, stage, amount, opened_at, closed_at, owner_name, step, stage_label)
       values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        randomUUID(),
        organizationId,
        input.leadId,
        input.title,
        lead.rows[0].company,
        lead.rows[0].email,
        lead.rows[0].phone,
        input.stage,
        input.amount,
        now,
        input.stage === "open" ? null : now,
        // The deal starts with the lead's salesperson.
        lead.rows[0].owner_name,
        input.stage === "open" ? (place?.kind ?? input.step ?? "qualification") : null,
        place?.name ?? null,
      ]
    )
    await this.liftLead(organizationId, input.leadId, input.stage, true)
    await this.customers.link(organizationId)
    return this.lead(organizationId, input.leadId)
  }

  async patchDeal(
    organizationId: string,
    id: string,
    patch: {
      stage?: DealStage
      step?: DealStep
      // One of the company's own pipeline stages (Madar's own CRM): where the open deal goes.
      stageId?: string
      amount?: number
      title?: string
      lostReason?: string | null
      owner?: string | null
    }
  ) {
    const found = await this.db.query<DealRecord>(
      `select * from biz_deals where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const deal = found.rows[0]
    if (!deal) throw notFound()
    const stage = patch.stage ?? deal.stage
    // Where an open deal stands among the company's own stages: the one asked for; else, for a
    // deal Madar's CRM owns, the stage of its step (a deal put back in the pipeline, or one
    // moved by its step alone).
    let place: { name: string; kind: DealStep } | null = null
    if (stage === "open") {
      if (patch.stageId) {
        place = await this.pipeline.stage(organizationId, patch.stageId)
      } else if (
        deal.origin === "manual" &&
        (patch.step || deal.stage !== "open" || !deal.stage_label) &&
        (await this.onMadarCrm(organizationId))
      ) {
        place = await this.pipeline.stageFor(
          organizationId,
          patch.step ?? (deal.stage === "open" ? (deal.step as DealStep | null) : null) ?? null
        )
      }
    }
    const closedAt = stage === "open" ? null : deal.stage === stage ? deal.closed_at : this.now()
    await this.db.query(
      `update biz_deals set stage = $3, stage_label = $4, amount = $5, lost_reason = $6,
         closed_at = $7, owner_name = $8, step = $9, updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        stage,
        place
          ? place.name
          : (patch.stage && patch.stage !== deal.stage) || (patch.step && patch.step !== deal.step)
            ? null
            : deal.stage_label,
        patch.amount ?? Number(deal.amount),
        stage === "lost"
          ? patch.lostReason !== undefined
            ? patch.lostReason
            : deal.lost_reason
          : null,
        closedAt,
        patch.owner !== undefined ? patch.owner || null : deal.owner_name,
        stage === "open" ? (place?.kind ?? patch.step ?? deal.step ?? "qualification") : null,
      ]
    )
    if (patch.title !== undefined && patch.title.trim()) {
      await this.db.query(
        `update biz_deals set title = $3 where organization_id = $1 and id = $2`,
        [organizationId, id, patch.title.trim().slice(0, 200)]
      )
    }
    if (deal.lead_id) await this.liftLead(organizationId, deal.lead_id, stage, true)
    // A won deal put back in the pipeline: its lead is with sales again, unless another deal of
    // its was won too.
    if (deal.lead_id && deal.stage === "won" && stage !== "won") {
      const won = await this.db.query(
        `select id from biz_deals where organization_id = $1 and lead_id = $2 and stage = 'won'`,
        [organizationId, deal.lead_id]
      )
      if (won.rows.length === 0) {
        await this.db.query(
          `update biz_leads set status = 'sql', status_label = null, updated_at = now()
           where organization_id = $1 and id = $2 and status = 'converted'`,
          [organizationId, deal.lead_id]
        )
      }
    }
    // A deal just won makes its company a customer.
    if (stage !== deal.stage) await this.customers.link(organizationId)
    return { updated: true }
  }

  // A lead with a deal is past "new": sales qualified, and converted once a deal is won.
  // The first contact is the moment a lead stops being "new". Called just before its status
  // changes, so a lead that was already past "new" (an import said so, with no time) is left
  // without one instead of getting today's.
  private async stampFirstContact(organizationId: string, leadId: string) {
    await this.db.query(
      `update biz_leads set first_contact_at = $3
       where organization_id = $1 and id = $2 and status = 'new' and first_contact_at is null`,
      [organizationId, leadId, this.now()]
    )
  }

  // `byHand`: the deal was made or moved inside Madar just now, so a lead still "new" was first
  // contacted now. A deals file says nothing about when, so an import leaves the time alone.
  private async liftLead(organizationId: string, leadId: string, stage: DealStage, byHand = false) {
    if (byHand) await this.stampFirstContact(organizationId, leadId)
    await this.db.query(
      stage === "won"
        ? `update biz_leads set status = 'converted', status_label = null, updated_at = now()
           where organization_id = $1 and id = $2 and status <> 'converted'`
        : `update biz_leads set status = 'sql', status_label = null, updated_at = now()
           where organization_id = $1 and id = $2 and status in ('new', 'contacted', 'mql')`,
      [organizationId, leadId]
    )
  }

  // ---- Invoices issued in Madar's own invoicing ----

  private readonly mirroredAt = new Map<string, number>()

  // Copies the tax invoices issued in Madar's invoicing (sales_invoices) into the book, so they
  // show in the invoices list and count as collected money for the lead's campaign. One row per
  // invoice (external_id = its id): amount is what the customer owes for it in the end (advance
  // payments already invoiced and credit notes taken off, debit notes added), paid once nothing
  // is left to pay. An invoice that was deleted there leaves the book too. Runs before the book
  // is read -- at most once every 30 seconds per organization unless forced.
  private async mirrorSalesInvoices(organizationId: string, force = false) {
    const last = this.mirroredAt.get(organizationId) ?? 0
    if (!force && Date.now() - last < MIRROR_EVERY_MS) return
    this.mirroredAt.set(organizationId, Date.now())
    try {
      await this.mirrorSalesInvoicesNow(organizationId)
    } catch (error) {
      // The book still opens with what it has.
      console.error("[business] mirroring sales invoices failed", error)
    }
  }

  private async mirrorSalesInvoicesNow(organizationId: string) {
    const [source, mirrored] = await Promise.all([
      this.db.query<{
        id: string
        number: string
        status: string
        customer: unknown
        total_amount: string | number
        prepaid_amount: string | number
        amount_due: string | number
        due_date: Date | string | null
        issue_date: Date | string
        issued_at: Date | string | null
      }>(
        `select id, number, status, customer, total_amount, prepaid_amount, amount_due, due_date,
                issue_date, issued_at
         from sales_invoices
         where organization_id = $1 and deleted_at is null and document_type = 'invoice'
           and status in ('issued', 'void') and number is not null`,
        [organizationId]
      ),
      this.db.query<{
        id: string
        external_id: string | null
        lead_id: string | null
        deal_id: string | null
        invoice_number: string | null
        customer_name: string | null
        customer_email: string | null
        amount: string | number
        status: InvoiceStatus
        issued_at: Date | string
        paid_at: Date | string | null
      }>(
        `select id, external_id, lead_id, deal_id, invoice_number, customer_name, customer_email,
                amount, status, issued_at, paid_at
         from biz_invoices where organization_id = $1 and origin = '${MADAR_ORIGIN}'`,
        [organizationId]
      ),
    ])
    if (source.rows.length === 0 && mirrored.rows.length === 0) return

    const [payments, notes] = await Promise.all([
      this.db.query<{ invoice_id: string; amount: string | number; paid_on: Date | string }>(
        `select invoice_id, sum(amount) as amount, max(paid_on) as paid_on
         from sales_invoice_payments where organization_id = $1 group by invoice_id`,
        [organizationId]
      ),
      this.db.query<{
        original_invoice_id: string
        document_type: string
        amount: string | number
      }>(
        `select original_invoice_id, document_type, sum(total_amount) as amount
         from sales_invoices
         where organization_id = $1 and original_invoice_id is not null and status = 'issued'
           and deleted_at is null
         group by original_invoice_id, document_type`,
        [organizationId]
      ),
    ])
    const paidOf = new Map(payments.rows.map((row) => [row.invoice_id, row]))
    const noteOf = new Map<string, number>()
    for (const row of notes.rows) {
      const sign = row.document_type === "credit_note" ? -1 : 1
      noteOf.set(
        row.original_invoice_id,
        (noteOf.get(row.original_invoice_id) ?? 0) + sign * Number(row.amount)
      )
    }

    // Whose invoice it is: the lead with the same email or mobile, else the deal named after
    // the customer. Looked up only when some invoice is still on its own.
    const known = new Map(mirrored.rows.map((row) => [row.external_id ?? "", row]))
    const lonely = source.rows.some((row) => {
      const mirror = known.get(row.id)
      return !mirror || (!mirror.lead_id && !mirror.deal_id)
    })
    const index = lonely ? await this.leadIndex(organizationId) : null
    const dealByName = new Map<string, { id: string; lead_id: string | null }>()
    if (lonely) {
      const deals = await this.db.query<{
        id: string
        lead_id: string | null
        title: string
        company: string | null
      }>(`select id, lead_id, title, company from biz_deals where organization_id = $1`, [
        organizationId,
      ])
      for (const deal of deals.rows) {
        for (const name of [deal.company, deal.title]) {
          if (name) dealByName.set(name.trim().toLowerCase(), deal)
        }
      }
    }

    const today = riyadhToday(this.now())
    const seen = new Set<string>()
    for (const row of source.rows) {
      seen.add(row.id)
      const party = partyOf(row.customer)
      const adjustment = noteOf.get(row.id) ?? 0
      const amount = round2(Number(row.total_amount) - Number(row.prepaid_amount) + adjustment)
      const payment = paidOf.get(row.id)
      const balance = round2(Number(row.amount_due) + adjustment - Number(payment?.amount ?? 0))
      const dueDate = toDateString(row.due_date)
      const status: InvoiceStatus =
        row.status === "void"
          ? "void"
          : balance <= 0.004
            ? "paid"
            : dueDate && dueDate < today
              ? "overdue"
              : "sent"
      const issuedAt = iso(row.issued_at ?? row.issue_date) as string
      const paidAt =
        status === "paid" ? iso(payment?.paid_on ?? row.issued_at ?? row.issue_date) : null
      const mirror = known.get(row.id)
      let leadId = mirror?.lead_id ?? null
      let dealId = mirror?.deal_id ?? null
      if (!leadId && !dealId && index) {
        leadId =
          index.byEmail.get(emailKey(party.email) ?? "") ??
          index.byPhone.get(phoneKey(party.phone) ?? "") ??
          null
        const deal = party.name ? dealByName.get(party.name.trim().toLowerCase()) : undefined
        if (deal && (!leadId || deal.lead_id === leadId)) dealId = deal.id
      }
      if (!mirror) {
        await this.db.query(
          `insert into biz_invoices (id, organization_id, origin, external_id, deal_id, lead_id,
             invoice_number, customer_name, customer_email, amount, status, paid_at, issued_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            randomUUID(),
            organizationId,
            MADAR_ORIGIN,
            row.id,
            dealId,
            leadId,
            row.number,
            party.name,
            party.email,
            amount,
            status,
            paidAt,
            issuedAt,
          ]
        )
        continue
      }
      const same =
        mirror.lead_id === leadId &&
        mirror.deal_id === dealId &&
        mirror.invoice_number === row.number &&
        mirror.customer_name === party.name &&
        mirror.customer_email === party.email &&
        Math.abs(Number(mirror.amount) - amount) < 0.005 &&
        mirror.status === status &&
        iso(mirror.issued_at) === issuedAt &&
        iso(mirror.paid_at) === paidAt
      if (same) continue
      await this.db.query(
        `update biz_invoices set deal_id = $3, lead_id = $4, invoice_number = $5,
           customer_name = $6, customer_email = $7, amount = $8, status = $9, paid_at = $10,
           issued_at = $11, updated_at = now()
         where organization_id = $1 and id = $2`,
        [
          organizationId,
          mirror.id,
          dealId,
          leadId,
          row.number,
          party.name,
          party.email,
          amount,
          status,
          paidAt,
          issuedAt,
        ]
      )
    }
    for (const mirror of mirrored.rows) {
      if (mirror.external_id && seen.has(mirror.external_id)) continue
      await this.db.query(`delete from biz_invoices where organization_id = $1 and id = $2`, [
        organizationId,
        mirror.id,
      ])
    }
  }

  async listInvoices(
    organizationId: string,
    query: { page: number; pageSize: number; search?: string; status?: InvoiceStatus }
  ) {
    await this.mirrorSalesInvoices(organizationId, true)
    const where = ["i.organization_id = $1"]
    const values: unknown[] = [organizationId]
    if (query.status) {
      values.push(query.status)
      where.push(`i.status = $${values.length}`)
    }
    if (query.search) {
      values.push(`%${query.search}%`)
      where.push(
        `(i.invoice_number ilike $${values.length} or i.customer_name ilike $${values.length})`
      )
    }
    const total = await this.db.query<{ total: string | number }>(
      `select count(*) as total from biz_invoices i where ${where.join(" and ")}`,
      values
    )
    const rows = await this.db.query<
      InvoiceRecord & {
        deal_title: string | null
        deal_lead_id: string | null
      }
    >(
      `select i.*, d.title as deal_title, d.lead_id as deal_lead_id
       from biz_invoices i left join biz_deals d on d.id = i.deal_id
       where ${where.join(" and ")}
       order by i.issued_at desc, i.id
       limit ${query.pageSize} offset ${(query.page - 1) * query.pageSize}`,
      values
    )
    // Where each invoice's money came from: its lead's platform and campaign.
    const leadIds = [
      ...new Set(
        rows.rows.map((row) => row.lead_id ?? row.deal_lead_id).filter((id): id is string => !!id)
      ),
    ]
    const leads = new Map<string, { platform: LeadPlatform; utm_campaign: string | null }>()
    if (leadIds.length > 0) {
      const marks = leadIds.map((_, index) => `$${index + 2}`).join(", ")
      const found = await this.db.query<{
        id: string
        platform: LeadPlatform
        utm_campaign: string | null
      }>(
        `select id, platform, utm_campaign from biz_leads
         where organization_id = $1 and id in (${marks})`,
        [organizationId, ...leadIds]
      )
      for (const lead of found.rows) leads.set(lead.id, lead)
    }
    const sums = await this.db.query<{
      status: InvoiceStatus
      total: string | number
      n: string | number
    }>(
      `select status, sum(amount) as total, count(*) as n from biz_invoices
       where organization_id = $1 group by status`,
      [organizationId]
    )
    const statuses: Record<string, { count: number; amount: number }> = {}
    for (const row of sums.rows) {
      statuses[row.status] = { count: Number(row.n), amount: Number(row.total ?? 0) }
    }
    return {
      items: rows.rows.map((row) => {
        const lead = leads.get(row.lead_id ?? row.deal_lead_id ?? "")
        return {
          ...invoiceView(row),
          leadId: row.lead_id ?? row.deal_lead_id,
          dealTitle: row.deal_title,
          platform: lead?.platform ?? null,
          campaign: lead?.utm_campaign ?? null,
        }
      }),
      statuses,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: Number(total.rows[0]?.total ?? 0),
      },
    }
  }

  // ---- Saving leads ----

  private leadColumns(input: LeadInput) {
    const email = emailKey(input.email)
    const phone = phoneKey(input.phone)
    const clickIdType = input.clickId ? (input.clickIdType ?? "").toLowerCase() || null : null
    return {
      emailKey: email,
      phoneKey: phone,
      clickIdType,
      campaignKey: input.utmCampaign ? normalizeUtmValue(input.utmCampaign) || null : null,
      platform: classifySource({
        utmSource: input.utmSource,
        utmMedium: input.utmMedium,
        clickIdType,
        referrer: input.referrer,
        hasTracking: input.hasTracking,
      }),
    }
  }

  private async insertLead(
    organizationId: string,
    origin: string,
    input: LeadInput,
    id: string = randomUUID(),
    flow: FlowReader = PLAIN_FLOW
  ) {
    const derived = this.leadColumns(input)
    await this.db.query(
      `insert into biz_leads (id, organization_id, origin, external_id, full_name, company, email,
         phone, email_key, phone_key, status, status_label, owner_name, utm_source, utm_medium,
         utm_campaign, utm_content, utm_term, campaign_key, click_id, click_id_type, landing_page,
         referrer, platform, notes, lead_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
         $19, $20, $21, $22, $23, $24, $25, $26)`,
      [
        id,
        organizationId,
        origin,
        input.externalId,
        input.fullName,
        input.company,
        input.email,
        input.phone,
        derived.emailKey,
        derived.phoneKey,
        flow.lead(input.status),
        input.status,
        input.owner,
        input.utmSource,
        input.utmMedium,
        input.utmCampaign,
        input.utmContent,
        input.utmTerm,
        derived.campaignKey,
        input.clickId,
        derived.clickIdType,
        input.landingPage,
        input.referrer,
        derived.platform,
        input.notes,
        input.leadAt ?? this.now(),
      ]
    )
    return id
  }

  // The same lead arriving again. `fresh` wins where it says something (a CRM's sheet is the
  // truth about its own leads); with keepSource the first source is kept (the website form:
  // the ad that first brought the person keeps the credit).
  private async mergeLead(
    organizationId: string,
    id: string,
    fresh: LeadInput,
    keepSource: boolean,
    flow: FlowReader = PLAIN_FLOW
  ) {
    const found = await this.db.query<LeadRecord>(
      `select * from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    const old = found.rows[0]
    if (!old) return
    const hadSource = Boolean(old.utm_source || old.utm_campaign || old.click_id)
    const source = keepSource && hadSource ? null : fresh
    const merged: LeadInput = {
      externalId: fresh.externalId ?? old.external_id,
      fullName: fresh.fullName ?? old.full_name,
      company: fresh.company ?? old.company,
      email: fresh.email ?? old.email,
      phone: fresh.phone ?? old.phone,
      status: fresh.status ?? old.status_label,
      owner: fresh.owner ?? old.owner_name,
      utmSource: source?.utmSource ?? old.utm_source,
      utmMedium: source?.utmMedium ?? old.utm_medium,
      utmCampaign: source?.utmCampaign ?? old.utm_campaign,
      utmContent: source?.utmContent ?? old.utm_content,
      utmTerm: source?.utmTerm ?? old.utm_term,
      clickId: source?.clickId ?? old.click_id,
      clickIdType: source?.clickId ? source.clickIdType : old.click_id_type,
      landingPage: source?.landingPage ?? old.landing_page,
      referrer: source?.referrer ?? old.referrer,
      notes: fresh.notes ?? old.notes,
      leadAt: fresh.leadAt,
      hasTracking: fresh.hasTracking || old.platform === "direct",
    }
    const derived = this.leadColumns(merged)
    // A status the sheet states replaces ours; a sheet without one leaves ours alone.
    const status = fresh.status ? flow.lead(fresh.status) : old.status
    await this.db.query(
      `update biz_leads set external_id = $3, full_name = $4, company = $5, email = $6, phone = $7,
         email_key = $8, phone_key = $9, status = $10, status_label = $11, owner_name = $12,
         utm_source = $13, utm_medium = $14, utm_campaign = $15, utm_content = $16, utm_term = $17,
         campaign_key = $18, click_id = $19, click_id_type = $20, landing_page = $21,
         referrer = $22, platform = $23, notes = $24, lead_at = coalesce($25, lead_at),
         updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        merged.externalId,
        merged.fullName,
        merged.company,
        merged.email,
        merged.phone,
        derived.emailKey,
        derived.phoneKey,
        status,
        fresh.status ? fresh.status : old.status_label,
        merged.owner,
        merged.utmSource,
        merged.utmMedium,
        merged.utmCampaign,
        merged.utmContent,
        merged.utmTerm,
        derived.campaignKey,
        merged.clickId,
        derived.clickIdType,
        merged.landingPage,
        merged.referrer,
        derived.platform === "unknown" ? old.platform : derived.platform,
        merged.notes,
        keepSource ? null : fresh.leadAt,
      ]
    )
  }

  private async leadIndex(organizationId: string): Promise<LeadIndex> {
    const found = await this.db.query<{
      id: string
      external_id: string | null
      email_key: string | null
      phone_key: string | null
    }>(`select id, external_id, email_key, phone_key from biz_leads where organization_id = $1`, [
      organizationId,
    ])
    const index: LeadIndex = {
      byExternal: new Map(),
      byEmail: new Map(),
      byPhone: new Map(),
      linked: new Set(),
    }
    for (const row of found.rows) {
      if (row.external_id) {
        index.byExternal.set(row.external_id, row.id)
        index.linked.add(row.id)
      }
      if (row.email_key) index.byEmail.set(row.email_key, row.id)
      if (row.phone_key) index.byPhone.set(row.phone_key, row.id)
    }
    return index
  }

  private static remember(index: LeadIndex, id: string, input: LeadInput) {
    if (input.externalId) {
      index.byExternal.set(input.externalId, id)
      index.linked.add(id)
    }
    const email = emailKey(input.email)
    const phone = phoneKey(input.phone)
    if (email) index.byEmail.set(email, id)
    if (phone) index.byPhone.set(phone, id)
  }

  // `adopt`: the row comes from the company's CRM, read live. A person Madar already caught
  // (the website code, an instant form) and that no CRM record owns yet IS that CRM record:
  // the two are joined, so the lead keeps the ad that brought it and takes the CRM's stage.
  private static known(index: LeadIndex, input: LeadInput, adopt = false) {
    const same =
      index.byEmail.get(emailKey(input.email) ?? "") ??
      index.byPhone.get(phoneKey(input.phone) ?? "") ??
      null
    // A row with its own id is that row and no other, even when two leads share a phone.
    if (input.externalId) {
      const own = index.byExternal.get(input.externalId) ?? null
      if (own || !adopt) return own
      return same && !index.linked.has(same) ? same : null
    }
    return same
  }

  // ---- Import (a file exported from a CRM, read in the browser) ----

  async importRows(
    organizationId: string,
    input:
      | { kind: "leads"; rows: BusinessLeadRow[] }
      | { kind: "deals"; rows: BusinessDealRow[] }
      | { kind: "invoices"; rows: BusinessInvoiceRow[] },
    origin = "import"
  ) {
    if (input.kind === "leads") return this.importLeads(organizationId, input.rows, origin)
    const result =
      input.kind === "deals"
        ? await this.importDeals(organizationId, input.rows, origin)
        : await this.importInvoices(organizationId, input.rows, origin)
    // Each deal and invoice goes to its customer.
    await this.customers.link(organizationId)
    return result
  }

  // What a connected CRM holds, read live (crm/service.ts): the same three imports, read in
  // that company's own stage names, with a lead Madar already caught joined to its CRM record.
  async importCrm(
    organizationId: string,
    provider: CrmProvider,
    map: StageMap,
    read: {
      leads: BusinessLeadRow[]
      deals: BusinessDealRow[]
      invoices: BusinessInvoiceRow[]
      accounts?: CrmAccountRow[]
      contacts?: CrmContactRow[]
      quotes?: CrmQuoteRow[]
      activities?: CrmActivityRow[]
    }
  ) {
    const flow = new FlowReader(provider, map)
    // The companies first, so each deal finds its own.
    await this.customers.saveFromCrm(organizationId, provider, {
      accounts: read.accounts ?? [],
      contacts: read.contacts ?? [],
      quotes: read.quotes ?? [],
      activities: read.activities ?? [],
    })
    const leads = await this.importLeads(organizationId, read.leads, provider, flow, true)
    const deals = await this.importDeals(organizationId, read.deals, provider, flow)
    const invoices = await this.importInvoices(organizationId, read.invoices, provider)
    await this.customers.link(organizationId)
    return { leads, deals, invoices }
  }

  // The company changed what its stage names mean: its CRM's records are read again in the
  // new meaning. Only records that still carry the CRM's own word are touched.
  async rereadStages(organizationId: string, provider: CrmProvider, map: StageMap) {
    const flow = new FlowReader(provider, map)
    const leads = await this.db.query<{ status_label: string }>(
      `select distinct status_label from biz_leads
       where organization_id = $1 and origin = $2 and status_label is not null`,
      [organizationId, provider]
    )
    for (const row of leads.rows) {
      await this.db.query(
        `update biz_leads set status = $4, updated_at = now()
         where organization_id = $1 and origin = $2 and status_label = $3
           and status <> 'converted'`,
        [organizationId, provider, row.status_label, flow.lead(row.status_label)]
      )
    }
    const deals = await this.db.query<{ stage_label: string }>(
      `select distinct stage_label from biz_deals
       where organization_id = $1 and origin = $2 and stage_label is not null`,
      [organizationId, provider]
    )
    for (const row of deals.rows) {
      const place = flow.deal(row.stage_label)
      await this.db.query(
        `update biz_deals set stage = $4, step = $5,
           closed_at = case when $6::boolean then null else coalesce(closed_at, updated_at) end,
           updated_at = now()
         where organization_id = $1 and origin = $2 and stage_label = $3`,
        [organizationId, provider, row.stage_label, place.stage, place.step, place.stage === "open"]
      )
    }
  }

  // The first contact time a file gives; the earliest one known stays.
  private async keepFirstContact(organizationId: string, leadId: string, at: Date | null) {
    if (!at) return
    await this.db.query(
      `update biz_leads set first_contact_at = $3
       where organization_id = $1 and id = $2
         and (first_contact_at is null or first_contact_at > $3)`,
      [organizationId, leadId, at]
    )
  }

  private async importLeads(
    organizationId: string,
    rows: BusinessLeadRow[],
    origin: string,
    flow: FlowReader = PLAIN_FLOW,
    adopt = false
  ) {
    const index = await this.leadIndex(organizationId)
    const result = { created: 0, updated: 0, invalid: 0 }
    for (const row of rows) {
      if (!row.fullName && !row.company && !row.email && !row.phone) {
        result.invalid += 1
        continue
      }
      const input: LeadInput = { ...row, leadAt: dateOf(row.createdAt) }
      const known = BusinessService.known(index, input, adopt)
      const contactedAt = dateOf(row.contactedAt)
      if (known) {
        // A lead joined to its CRM record keeps the source Madar itself saw.
        await this.mergeLead(organizationId, known, input, adopt, flow)
        await this.keepFirstContact(organizationId, known, contactedAt)
        result.updated += 1
      } else {
        const id = await this.insertLead(organizationId, origin, input, randomUUID(), flow)
        await this.keepFirstContact(organizationId, id, contactedAt)
        BusinessService.remember(index, id, input)
        result.created += 1
        continue
      }
      BusinessService.remember(index, known, input)
    }
    return result
  }

  private async importDeals(
    organizationId: string,
    rows: BusinessDealRow[],
    origin: string,
    flow: FlowReader = PLAIN_FLOW
  ) {
    const index = await this.leadIndex(organizationId)
    const existing = await this.db.query<{
      id: string
      external_id: string | null
      title: string
      company: string | null
    }>(`select id, external_id, title, company from biz_deals where organization_id = $1`, [
      organizationId,
    ])
    const byExternal = new Map<string, string>()
    const byTitle = new Map<string, string>()
    const titleKey = (title: string, company: string | null) =>
      `${title.trim().toLowerCase()}|${(company ?? "").trim().toLowerCase()}`
    for (const deal of existing.rows) {
      if (deal.external_id) byExternal.set(deal.external_id, deal.id)
      byTitle.set(titleKey(deal.title, deal.company), deal.id)
    }
    const result = { created: 0, updated: 0, invalid: 0, linked: 0 }
    for (const row of rows) {
      const title = row.title ?? row.company
      if (!title) {
        result.invalid += 1
        continue
      }
      const leadId =
        (row.leadExternalId ? index.byExternal.get(row.leadExternalId) : null) ??
        index.byEmail.get(emailKey(row.email) ?? "") ??
        index.byPhone.get(phoneKey(row.phone) ?? "") ??
        null
      const { stage, step } = flow.deal(row.stage)
      const openedAt = dateOf(row.openedAt)
      const closedAt = stage === "open" ? null : (dateOf(row.closedAt) ?? openedAt ?? this.now())
      const known = row.externalId
        ? byExternal.get(row.externalId)
        : byTitle.get(titleKey(title, row.company))
      const values = [
        row.externalId,
        leadId,
        title,
        row.company,
        row.email,
        row.phone,
        stage,
        row.stage,
        amountOf(row.amount),
        row.owner,
        stage === "lost" ? row.lostReason : null,
        closedAt,
        step,
        row.customerExternalId ?? null,
      ]
      if (known) {
        await this.db.query(
          `update biz_deals set external_id = coalesce($3, external_id),
             lead_id = coalesce($4, lead_id), title = $5, company = coalesce($6, company),
             contact_email = coalesce($7, contact_email),
             contact_phone = coalesce($8, contact_phone), stage = $9, stage_label = $10,
             amount = $11, owner_name = coalesce($12, owner_name), lost_reason = $13,
             closed_at = $14, step = $15,
             customer_external_id = coalesce($16, customer_external_id),
             opened_at = coalesce($17, opened_at), updated_at = now()
           where organization_id = $1 and id = $2`,
          [organizationId, known, ...values, openedAt]
        )
        result.updated += 1
      } else {
        const id = randomUUID()
        await this.db.query(
          `insert into biz_deals (id, organization_id, origin, external_id, lead_id, title,
             company, contact_email, contact_phone, stage, stage_label, amount, owner_name,
             lost_reason, closed_at, step, customer_external_id, opened_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
             $18)`,
          [id, organizationId, origin, ...values, openedAt ?? this.now()]
        )
        if (row.externalId) byExternal.set(row.externalId, id)
        byTitle.set(titleKey(title, row.company), id)
        result.created += 1
      }
      if (leadId) {
        result.linked += 1
        await this.liftLead(organizationId, leadId, stage)
      }
    }
    return result
  }

  private async importInvoices(organizationId: string, rows: BusinessInvoiceRow[], origin: string) {
    const index = await this.leadIndex(organizationId)
    const deals = await this.db.query<{
      id: string
      external_id: string | null
      lead_id: string | null
      title: string
      company: string | null
    }>(
      `select id, external_id, lead_id, title, company from biz_deals where organization_id = $1`,
      [organizationId]
    )
    const dealByExternal = new Map<string, { id: string; lead_id: string | null }>()
    const dealByName = new Map<string, { id: string; lead_id: string | null }>()
    for (const deal of deals.rows) {
      if (deal.external_id) dealByExternal.set(deal.external_id, deal)
      for (const name of [deal.company, deal.title]) {
        if (name) dealByName.set(name.trim().toLowerCase(), deal)
      }
    }
    const existing = await this.db.query<{
      id: string
      external_id: string | null
      invoice_number: string | null
    }>(`select id, external_id, invoice_number from biz_invoices where organization_id = $1`, [
      organizationId,
    ])
    const byExternal = new Map<string, string>()
    const byNumber = new Map<string, string>()
    for (const invoice of existing.rows) {
      if (invoice.external_id) byExternal.set(invoice.external_id, invoice.id)
      if (invoice.invoice_number) byNumber.set(invoice.invoice_number, invoice.id)
    }
    const result = { created: 0, updated: 0, invalid: 0, linked: 0 }
    for (const row of rows) {
      const amount = amountOf(row.amount)
      if (!row.number && !row.externalId && !row.customer) {
        result.invalid += 1
        continue
      }
      const deal =
        (row.dealExternalId ? dealByExternal.get(row.dealExternalId) : null) ??
        (row.customer ? dealByName.get(row.customer.trim().toLowerCase()) : null) ??
        null
      const leadId = deal?.lead_id ?? index.byEmail.get(emailKey(row.email) ?? "") ?? null
      const status = invoiceStatusOf(row.status)
      const issuedAt = dateOf(row.issuedAt)
      const paidAt = status === "paid" ? (dateOf(row.paidAt) ?? issuedAt ?? this.now()) : null
      const known = row.externalId
        ? byExternal.get(row.externalId)
        : row.number
          ? byNumber.get(row.number)
          : undefined
      const values = [
        row.externalId,
        deal?.id ?? null,
        leadId,
        row.number,
        row.customer,
        row.email,
        amount,
        status,
        paidAt,
      ]
      if (known) {
        await this.db.query(
          `update biz_invoices set external_id = coalesce($3, external_id),
             deal_id = coalesce($4, deal_id), lead_id = coalesce($5, lead_id),
             invoice_number = coalesce($6, invoice_number),
             customer_name = coalesce($7, customer_name),
             customer_email = coalesce($8, customer_email), amount = $9, status = $10,
             paid_at = $11, issued_at = coalesce($12, issued_at), updated_at = now()
           where organization_id = $1 and id = $2`,
          [organizationId, known, ...values, issuedAt]
        )
        result.updated += 1
      } else {
        const id = randomUUID()
        await this.db.query(
          `insert into biz_invoices (id, organization_id, origin, external_id, deal_id, lead_id,
             invoice_number, customer_name, customer_email, amount, status, paid_at, issued_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [id, organizationId, origin, ...values, issuedAt ?? this.now()]
        )
        if (row.externalId) byExternal.set(row.externalId, id)
        if (row.number) byNumber.set(row.number, id)
        result.created += 1
      }
      if (deal || leadId) result.linked += 1
    }
    return result
  }

  // ---- The capture address (the website form, a webhook) ----

  // Saves the lead a form or a webhook sent. Answers null when the key names no organization.
  async capture(key: string, body: Record<string, unknown>) {
    const owner = await this.db.query<{ organization_id: string }>(
      `select organization_id from biz_settings where capture_key = $1`,
      [key]
    )
    const organizationId = owner.rows[0]?.organization_id
    if (!organizationId) return null

    // The same field under the names forms and CRMs give it, any letter case.
    const fields = new Map<string, string>()
    for (const [name, value] of Object.entries(body)) {
      if (value === null || value === undefined || typeof value === "object") continue
      const text = String(value).trim()
      if (text) fields.set(name.toLowerCase().replace(/[\s_-]+/g, ""), text)
    }
    const pick = (max: number, ...names: string[]) => {
      for (const name of names) {
        const value = fields.get(name)
        if (value) return value.slice(0, max)
      }
      return null
    }
    const first = pick(80, "firstname", "first")
    const last = pick(80, "lastname", "last")
    let clickId: string | null = null
    let clickIdType: string | null = null
    for (const field of CLICK_ID_FIELDS) {
      const value = pick(300, ...field.names.map((name) => name.replace(/_/g, "")))
      if (value) {
        clickId = value
        clickIdType = field.type
        break
      }
    }
    const input: LeadInput = {
      externalId: pick(120, "externalid", "leadid", "recordid"),
      fullName:
        pick(160, "name", "fullname", "contactname", "الاسم") ??
        ([first, last].filter(Boolean).join(" ") || null),
      company: pick(160, "company", "companyname", "organization", "account", "الشركة"),
      email: pick(254, "email", "emailaddress", "البريد"),
      phone: pick(32, "phone", "mobile", "phonenumber", "mobilephone", "tel", "الجوال"),
      status: pick(80, "status", "leadstatus"),
      owner: pick(120, "owner", "leadowner"),
      utmSource: pick(200, "utmsource", "source"),
      utmMedium: pick(200, "utmmedium", "medium"),
      utmCampaign: pick(200, "utmcampaign", "campaign"),
      utmContent: pick(200, "utmcontent"),
      utmTerm: pick(200, "utmterm"),
      clickId,
      clickIdType,
      landingPage: pick(300, "landingpage", "page", "pageurl", "url"),
      referrer: pick(200, "referrer", "referer"),
      notes: pick(2000, "message", "notes", "note", "comment", "description"),
      leadAt: null,
      hasTracking: fields.has("landingpage") || fields.has("tracked"),
    }
    return this.saveCaptured(organizationId, input)
  }

  // One lead that reached the organization from outside (its form, or Madar itself): merged
  // into the person already known by that email or mobile, or added.
  private async saveCaptured(organizationId: string, input: LeadInput, origin = "form") {
    if (!input.fullName && !input.company && !input.email && !input.phone) {
      throw notValid("The lead has no name, company, email or phone.")
    }
    const email = emailKey(input.email)
    const phone = phoneKey(input.phone)
    const known = await this.db.query<{ id: string }>(
      `select id from biz_leads where organization_id = $1
         and (($2::text is not null and external_id = $2)
           or ($3::text is not null and email_key = $3)
           or ($4::text is not null and phone_key = $4))
       order by lead_at limit 1`,
      [organizationId, input.externalId, email, phone]
    )
    if (known.rows[0]) {
      await this.mergeLead(organizationId, known.rows[0].id, input, true)
      return { id: known.rows[0].id, created: false }
    }
    return { id: await this.insertLead(organizationId, origin, input), created: true }
  }

  // Someone who wrote to the company on WhatsApp: a potential customer from then on (the
  // one already known by that mobile, when there is one). Answers the lead's id.
  async captureChat(
    organizationId: string,
    person: {
      name: string | null
      phone: string | null
      // Where they wrote: whatsapp when not said; on Messenger and Instagram `key` is their id.
      channel?: "whatsapp" | "messenger" | "instagram"
      key?: string
    }
  ) {
    const channel = person.channel ?? "whatsapp"
    const word = { whatsapp: "واتساب", messenger: "ماسنجر", instagram: "إنستغرام" }[channel]
    const saved = await this.saveCaptured(
      organizationId,
      {
        // The same person writing again is the same potential customer.
        externalId: channel === "whatsapp" || !person.key ? null : `${channel}-${person.key}`,
        fullName: person.name ?? (channel === "whatsapp" ? null : `عميل من ${word}`),
        company: null,
        email: null,
        phone: person.phone,
        status: null,
        owner: null,
        utmSource: channel === "messenger" ? "facebook" : channel,
        utmMedium: "chat",
        utmCampaign: null,
        utmContent: null,
        utmTerm: null,
        clickId: null,
        clickIdType: null,
        landingPage: null,
        referrer: null,
        notes: `بدأ محادثة على ${word}`,
        leadAt: null,
      },
      channel
    )
    return saved.id
  }

  // Madar's own leads (its Madar Business contact form, a new Madar Business sign-up), handed
  // to the one Madar Business account Madar itself sells from -- named in Madar Admin by its
  // owner's email. Answers null when no such Madar Business account exists.
  async receiveOwnLead(
    ownerEmail: string,
    lead: {
      fullName: string | null
      company: string | null
      email: string | null
      phone: string | null
      notes: string | null
      attribution: {
        source: string | null
        medium: string | null
        campaign: string | null
        content: string | null
        term: string | null
        clickId: string | null
        clickIdType: string | null
        referrer: string | null
        landingPage: string | null
      } | null
      // When the lead really came (an older one brought over); now when not said.
      leadAt?: Date | null
      // Which of Madar's two products the form or the sign-up was for.
      product?: LeadProduct | null
    }
  ) {
    const email = ownerEmail.trim().toLowerCase()
    if (!email) return null
    const owned = await this.db.query<{ id: string }>(
      `select o.id from organizations o join users u on u.id = o.owner_user_id
       where lower(u.email) = $1 order by o.created_at`,
      [email]
    )
    let organizationId: string | null = null
    for (const row of owned.rows) {
      if (await this.isBusinessEdition(row.id)) {
        organizationId = row.id
        break
      }
    }
    if (!organizationId) return null
    const from = lead.attribution
    const saved = await this.saveCaptured(organizationId, {
      externalId: null,
      fullName: lead.fullName?.slice(0, 160) || null,
      company: lead.company?.slice(0, 160) || null,
      email: lead.email?.slice(0, 254) || null,
      phone: lead.phone?.slice(0, 32) || null,
      status: null,
      owner: null,
      utmSource: from?.source ?? null,
      utmMedium: from?.medium ?? null,
      utmCampaign: from?.campaign ?? null,
      utmContent: from?.content ?? null,
      utmTerm: from?.term ?? null,
      clickId: from?.clickId ?? null,
      clickIdType: from?.clickIdType ?? null,
      landingPage: from?.landingPage ?? null,
      referrer: from?.referrer ?? null,
      notes: lead.notes?.slice(0, 2000) || null,
      leadAt: lead.leadAt ?? null,
      // Madar's own site saw the visit: nothing known means a direct visit.
      hasTracking: from !== null,
    })
    // The product it came for is kept on the lead. The latest form or sign-up wins: it is what
    // the person is asking about now.
    if (lead.product) {
      await this.db.query(
        `update biz_leads set product = $3 where organization_id = $1 and id = $2`,
        [organizationId, saved.id, lead.product]
      )
    }
    return { ...saved, organizationId }
  }

  // What was written about a lead where it was kept before (Madar Admin's CRM): its comments,
  // calls, messages, meetings and tasks, put on the lead's page here so the follow-up goes on
  // from where it stopped. Each line carries the key it had there, so bringing them again adds
  // only what is new. Answers how many were added.
  async addBroughtHistory(
    organizationId: string,
    leadId: string,
    entries: Array<{
      key: string
      kind: "note" | "call" | "meeting" | "task"
      subject: string
      body: string | null
      by: string | null
      at: Date
      doneAt?: Date | null
    }>
  ) {
    if (entries.length === 0) return 0
    const lead = await this.db.query<{ customer_id: string | null }>(
      `select customer_id from biz_leads where organization_id = $1 and id = $2`,
      [organizationId, leadId]
    )
    if (!lead.rows[0]) return 0
    const there = await this.db.query<{ external_id: string | null }>(
      `select external_id from biz_activities where organization_id = $1 and lead_id = $2`,
      [organizationId, leadId]
    )
    const known = new Set(there.rows.map((row) => row.external_id))
    const fresh = entries.filter((entry) => !known.has(entry.key))
    for (const entry of fresh) {
      await this.db.query(
        `insert into biz_activities (id, organization_id, origin, external_id, customer_id,
           lead_id, kind, subject, body, owner_name, happened_at, done_at)
         values ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          randomUUID(),
          organizationId,
          entry.key,
          lead.rows[0].customer_id,
          leadId,
          entry.kind,
          entry.subject.slice(0, 300),
          entry.body?.slice(0, 4000) || null,
          entry.by?.slice(0, 120) || null,
          entry.at,
          entry.doneAt ?? null,
        ]
      )
    }
    // Someone already spoke to them: the first contact is the earliest call or meeting held.
    const now = this.now().getTime()
    const touches = fresh
      .filter(
        (entry) => entry.kind === "call" || (entry.kind === "meeting" && entry.at.getTime() <= now)
      )
      .map((entry) => entry.at.getTime())
    if (touches.length > 0) {
      await this.db.query(
        `update biz_leads set first_contact_at = $3
         where organization_id = $1 and id = $2 and first_contact_at is null`,
        [organizationId, leadId, new Date(Math.min(...touches))]
      )
      await this.db.query(
        `update biz_leads set status = 'contacted', status_label = null, updated_at = now()
         where organization_id = $1 and id = $2 and status = 'new'`,
        [organizationId, leadId]
      )
    }
    return fresh.length
  }

  // ---- Sample data (to see the pages working before the real data is in) ----

  async loadSample(actor: AuthenticatedActor) {
    const org = actor.organizationId
    await this.clearSample(org)
    const today = this.now()
    // Real campaigns of the ad account when there are any, so the spend beside them is real.
    const spend = await this.spendRows(actor, {
      startDate: new Date(today.getTime() - 60 * DAY_MS).toISOString().slice(0, 10),
      endDate: today.toISOString().slice(0, 10),
    })
    const dates = {
      startDate: new Date(today.getTime() - 60 * DAY_MS).toISOString().slice(0, 10),
      endDate: today.toISOString().slice(0, 10),
    }
    const top = spend.rows
      .filter((row) => row.spend > 0)
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 6)
    // With their real ad groups and ads, so the sample leads land on real creatives too.
    const real = []
    for (const row of top) {
      const ads: Array<{ group: string; ad: string }> = []
      try {
        const orgWide = { ...actor, workspaceId: null }
        const groups = (await this.performance?.listAdGroups(orgWide, row.id, dates))?.items ?? []
        for (const group of groups.slice(0, 4)) {
          const leaves =
            (await this.performance?.listAdsOrKeywords(orgWide, group.id, "ads", dates))?.items ??
            []
          for (const leaf of leaves.slice(0, 4)) ads.push({ group: group.name, ad: leaf.name })
          if (leaves.length === 0) ads.push({ group: group.name, ad: "" })
        }
      } catch (error) {
        console.error("[business] reading a campaign's ads for the sample failed", error)
      }
      real.push({ platform: AD_PLATFORM_OF[row.platform], name: row.name, ads })
    }
    const book = sampleBook(today, real)
    await this.importLeads(org, book.leads, "sample")
    await this.importDeals(org, book.deals, "sample")
    await this.importInvoices(org, book.invoices, "sample")
    await this.subscriptions?.importRows(org, book.subscriptions, "sample")
    await this.customers.link(org)
    return { leads: book.leads.length, deals: book.deals.length, invoices: book.invoices.length }
  }

  async clearSample(organizationId: string) {
    await this.subscriptions?.clearSample(organizationId)
    for (const table of ["biz_invoices", "biz_deals", "biz_leads"]) {
      await this.db.query(`delete from ${table} where organization_id = $1 and origin = 'sample'`, [
        organizationId,
      ])
    }
    // The companies that only the sample's deals named go with them.
    await this.customers.link(organizationId)
    return { cleared: true }
  }
}
