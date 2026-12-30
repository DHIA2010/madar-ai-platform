// Madar Business: what the server answers with (identity-platform/business/service.ts).

export type LeadPlatform =
  | "google_ads"
  | "meta_ads"
  | "snapchat_ads"
  | "tiktok_ads"
  | "chatgpt_ads"
  | "organic"
  | "social"
  | "email"
  | "referral"
  | "direct"
  | "other"
  | "unknown"

export type LeadStatus = "new" | "contacted" | "mql" | "sql" | "unqualified" | "converted"
export type DealStage = "open" | "won" | "lost"
// Where an open deal stands in Madar's one flow.
export type DealStep = "qualification" | "proposal" | "negotiation"
// The company's CRM: Madar's own, or one outside it that Madar reads.
export type CrmProvider = "madar" | "zoho" | "hubspot" | "salesforce" | "dynamics"
export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "void"
export type ImportKind = "leads" | "deals" | "invoices" | "subscriptions"
export type CrmId =
  | "zoho"
  | "hubspot"
  | "salesforce"
  | "pipedrive"
  | "odoo"
  | "bitrix24"
  | "dynamics"

export interface BusinessRange {
  startDate?: string
  endDate?: string
}

interface Tally {
  leads: number
  // Marketing qualified or further.
  mql: number
  // Sales qualified or further.
  sql: number
  deals: number
  won: number
  lost: number
  revenue: number
  pipeline: number
  collected: number
}

interface Rates {
  // Clicks out of impressions, 0..1.
  ctr: number | null
  costPerLead: number | null
  costPerMql: number | null
  costPerSql: number | null
  costPerWon: number | null
  roas: number | null
}

// What every funnel table shows of a row: the ad numbers, the funnel, the costs.
export interface FunnelRow extends Tally, Rates {
  spend: number | null
  clicks: number
  impressions: number
}

export interface BusinessTotals extends FunnelRow {
  spend: number
  winRate: number | null
}

export interface BusinessCampaignRow extends FunnelRow {
  id: string
  platform: LeadPlatform
  name: string
  campaignKeys: string[]
  inAdAccount: boolean
  adStatus: string | null
}

export interface BusinessPlatformRow extends FunnelRow {
  platform: LeadPlatform
}

export type Granularity = "day" | "week" | "month" | "year"

export interface BusinessTimeline {
  range: { startDate: string; endDate: string }
  granularity: Granularity
  currency: string
  platforms: LeadPlatform[]
  items: Array<FunnelRow & { period: string; spend: number }>
  totals: FunnelRow & { spend: number }
  spendFailed: boolean
}

export interface BusinessBreakdown {
  level: "adGroup" | "ad"
  items: BusinessCampaignRow[]
}

export type BusinessNote =
  | { kind: "spend_without_leads"; name: string; platform: LeadPlatform; spend: number }
  | { kind: "best_return"; name: string; platform: LeadPlatform; roas: number; revenue: number }
  | {
      kind: "cheapest_leads"
      name: string
      platform: LeadPlatform
      costPerLead: number
      leads: number
    }
  | { kind: "unknown_sources"; leads: number; total: number }

export interface BusinessOverview {
  range: { startDate: string; endDate: string }
  currency: string
  totals: BusinessTotals
  previous: BusinessTotals
  platforms: BusinessPlatformRow[]
  trend: Array<{ date: string; spend: number; leads: number; revenue: number }>
  top: BusinessCampaignRow[]
  notes: BusinessNote[]
  tracking: { leads: number; unknown: number; adUnmatched: number }
  spendFailed: boolean
  team: TeamSummary
}

export interface BusinessCampaigns {
  range: { startDate: string; endDate: string }
  currency: string
  totals: BusinessTotals
  items: BusinessCampaignRow[]
  spendFailed: boolean
}

export interface BusinessSetup {
  captureKey: string
  scriptUrl: string
  captureUrl: string
  crmInterest: CrmId[]
  counts: { leads: number; deals: number; invoices: number }
  hasSample: boolean
  adPlatforms: LeadPlatform[]
  currency: string
}

export interface BusinessLead {
  id: string
  origin: string
  externalId: string | null
  fullName: string | null
  company: string | null
  email: string | null
  phone: string | null
  status: LeadStatus
  statusLabel: string | null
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
  platform: LeadPlatform
  notes: string | null
  // Which of Madar's two products it came for (only Madar's own account has these).
  product?: LeadProduct | null
  leadAt: string
}

export type LeadProduct = "one" | "business"

// What is next with a potential customer: the earliest task not done or meeting to come.
export interface FollowUp {
  kind: "task" | "meeting"
  title: string | null
  at: string
  // Its time has passed and it is still waiting.
  late: boolean
}

export interface BusinessLeadListItem extends BusinessLead {
  next: FollowUp | null
  // The last line written about them (a call, a comment, a meeting held).
  lastTouchAt: string | null
  deals: number
  wonAmount: number
  openAmount: number
}

export interface BusinessDeal {
  id: string
  origin: string
  leadId: string | null
  title: string
  company: string | null
  stage: DealStage
  // Set while the deal is open.
  step: DealStep | null
  // The deal's own id in the CRM it was read from.
  externalId: string | null
  stageLabel: string | null
  amount: number
  owner: string | null
  lostReason: string | null
  openedAt: string
  closedAt: string | null
}

// One of the company's own sales pipeline stages (Madar's own CRM), in the company's order.
export interface PipelineStage {
  id: string
  name: string
  // The flow's step a deal in this stage counts under in the reports.
  step: DealStep
}

// One of the company's own potential-customer stages (Madar's own CRM), in its order.
export interface LeadStage {
  id: string
  name: string
  // Madar's own status a lead in this stage counts under in the reports.
  status: LeadStatus
}

export interface BusinessDealListItem extends BusinessDeal {
  leadName: string | null
  platform: LeadPlatform | null
  campaign: string | null
  phone: string | null
  // The product of the lead it came from.
  product?: LeadProduct | null
  next: FollowUp | null
}

// What a list of deals came to, whatever page of it is shown.
export interface DealsSummary {
  won: number
  lost: number
  wonAmount: number
  averageWon: number
  // Won out of the closed ones (null with nothing closed).
  winRate: number | null
  // From opening to winning, in days.
  averageDays: number | null
}

export interface BusinessInvoice {
  id: string
  origin: string
  // Set when the invoice was issued in Madar's own invoicing.
  salesInvoiceId: string | null
  dealId: string | null
  leadId: string | null
  number: string | null
  customer: string | null
  amount: number
  status: InvoiceStatus
  issuedAt: string
  paidAt: string | null
}

export interface BusinessInvoiceListItem extends BusinessInvoice {
  dealTitle: string | null
  platform: LeadPlatform | null
  campaign: string | null
}

// Something still ahead with a potential customer: a meeting to come, a task not done yet.
export interface LeadUpcoming {
  id: string
  at: string
  kind: "meeting" | "task"
  title: string | null
  detail: string | null
  by: string | null
  // Its time has passed.
  late: boolean
  // Written in Madar by hand (can be ticked or removed here).
  own: boolean
}

// The conversations inbox: who wrote to the company's WhatsApp number, and the exchange.
export type InboxFilter = "all" | "waiting" | "unread"
export type InboxChannelFilter = "all" | "whatsapp" | "messenger" | "instagram"
export interface InboxConversation {
  id: string
  channel: "whatsapp" | "messenger" | "instagram"
  // The person's WhatsApp number; on Messenger and Instagram, their id there (not shown).
  phone: string
  name: string | null
  leadId: string | null
  // open: the AI may answer. handoff: waiting for a person. closed: done.
  status: string
  aiEnabled: boolean
  unread: number
  lastText: string | null
  // What the conversation is about, as last read (null: not read).
  intent?: "sales" | "support" | "other" | null
  // Its support ticket: the one being worked on, else the latest.
  ticket?: { id: string; number: number; status: TicketStatus } | null
  // The conversation flow it is in (or was last in), how far, and what the flow gathered.
  flow?: {
    flowId: string
    name: string
    active: boolean
    step: number
    steps: number
    answers: Array<{ label: string; value: string }>
  } | null
  lastMessageAt: string
  // Until when the company can still answer freely (null: WhatsApp's 24 hours have passed).
  replyUntil: string | null
}
export interface InboxMessage {
  id: string
  direction: "in" | "out"
  sender: "customer" | "ai" | "agent"
  senderName: string | null
  body: string
  status: string
  error: string | null
  // A picture or a file: fetched by the message's id when it is shown or opened.
  media: {
    kind: "image" | "document" | "video" | "audio"
    mime: string
    name: string | null
  } | null
  at: string
}
export interface InboxMediaFile {
  mime: string
  name: string | null
  // base64
  content: string
}
export interface InboxThread extends InboxConversation {
  messages: InboxMessage[]
}
// The company's Facebook Page and the Instagram account linked to it, for the inbox.
export interface InboxSocial {
  connected: boolean
  pageName: string | null
  // null: the Page has no Instagram account linked.
  instagram: { username: string | null } | null
  problem: string | null
  // What Meta says it sends Madar for the Page, asked now (null: could not be asked).
  sending?: string[] | null
  // Signed in with several Pages: one is still to be chosen.
  choose: Array<{ id: string; name: string | null; instagram: string | null }>
}
export interface InboxSettings {
  // The Facebook Page (Messenger, and Instagram when linked) is connected.
  social?: boolean
  enabled: boolean
  businessInfo: string
  instructions: string
  // The company's WhatsApp number is connected.
  connected: boolean
  // The server can reach the AI.
  aiAvailable: boolean
  // What the AI may read of the customer's own record (nothing unless the company says so).
  dataKinds: CustomerDataKind[]
  // A customer writing from another number proves theirs with a code sent to it.
  verifyOtherNumber: boolean
  // Where the code's template stands at Meta: APPROVED, PENDING, REJECTED, MISSING, NO_NUMBER,
  // UNKNOWN (null: this server sends no codes).
  codeTemplate: string | null
  // The name the assistant gives when asked who it is ("" keeps "the assistant of <company>").
  assistantName: string
  // How it speaks.
  tone: AssistantTone
  // It helps a customer who wants to buy (the fitting product, its price and link) instead of
  // handing them to a person.
  sells: boolean
  // The assistant has at least one source that is read and switched on.
  hasKnowledge: boolean
  // The month's AI conversations against what the package answers (null: not counted).
  aiUsage?: {
    month: string
    used: number
    included: number | null
    packs: number
    // included + packs (null: no limit).
    limit: number | null
    reached: boolean
  } | null
}
// What the settings page sends back.
export type InboxSettingsInput = Pick<
  InboxSettings,
  | "enabled"
  | "businessInfo"
  | "instructions"
  | "dataKinds"
  | "verifyOtherNumber"
  | "assistantName"
  | "tone"
  | "sells"
>
export type AssistantTone = "friendly" | "formal"

// معرفة المساعد: what the chat assistant learns from, and the questions it could not answer.
export type KnowledgeKind = "website" | "file" | "text" | "qa"
export interface KnowledgeSource {
  id: string
  kind: KnowledgeKind
  // A question-and-answer's title is its question.
  title: string
  url: string | null
  fileName: string | null
  status: "reading" | "ready" | "failed"
  // Why it failed, or a note (the file was long: its start was read), in Arabic.
  detail: string | null
  chars: number
  pages: number
  enabled: boolean
  // Saved from a conversation, not written on the knowledge page.
  learned: boolean
  createdAt: string
  readAt: string | null
}
export interface KnowledgePassage {
  heading: string
  body: string
}
// A source with exactly what the assistant reads of it.
export interface KnowledgeSourceDetail extends KnowledgeSource {
  passages: KnowledgePassage[]
}
export interface KnowledgeList {
  items: KnowledgeSource[]
  chars: number
  maxChars: number
  openGaps: number
  // The server can read PDFs.
  pdf: boolean
}
// A question customers asked that the assistant could not answer.
export interface KnowledgeGap {
  id: string
  conversationId: string | null
  question: string
  asked: number
  lastAskedAt: string
}
// A file for the assistant: its text when the browser read it, its bytes (base64) for a PDF.
export type KnowledgeFileInput = { name: string; text: string } | { name: string; data: string }
// The made-up conversation of the test chat, and what the assistant answered.
export interface AssistantTestMessage {
  from: "customer" | "company"
  text: string
}
export interface AssistantTestReply {
  reply: string
  handoff: boolean
  sources: Array<{ id: string; title: string; kind: KnowledgeKind }>
  // The store data it looked up, by name (null: none).
  asked: string | null
  // The question it had no answer to ("" when it answered).
  unanswered: string
  testsLeft: number
}
// الرسائل التلقائية: the WhatsApp messages a store sends by itself from its own number.
export type StoreMessageKind =
  | "order_confirmed"
  | "order_shipped"
  | "order_delivered"
  | "cart_reminder"
export interface StoreMessage {
  kind: StoreMessageKind
  enabled: boolean
  // How long after a cart is left its reminder goes out (the cart reminder only).
  delayMinutes: number
  category: "UTILITY" | "MARKETING"
  // The message as the customer reads it, with example values.
  preview: string
  footer: string | null
  // Where its template stands at Meta: APPROVED, PENDING, REJECTED, MISSING (not sent yet),
  // PAUSED, DISABLED, UNKNOWN, or NO_NUMBER when no WhatsApp number is connected.
  template: string
  sent30: number
}
export interface StoreMessages {
  connected: boolean
  items: StoreMessage[]
}
// النتائج: what the assistant and the automatic messages brought in over a period.
export interface StoreMessageResults {
  days: number
  assistant: {
    conversations: number
    replies: number
    waitingForPerson: number
    unanswered: number
    learned: number
  }
  orderUpdates: { confirmed: number; shipped: number; delivered: number }
  carts: { left: number; reminded: number; recovered: number; recoveredAmount: number }
  // Store orders placed within 3 days after the assistant answered that customer (SAR).
  afterChat: { orders: number; amount: number }
}
export type CustomerDataKind =
  | "profile"
  | "sales"
  | "subscription"
  | "invoices"
  | "tickets"
  | "history"
  | "platform"

// The ready reports: what each one is, and one of them for a period.
export interface BusinessReportMeta {
  key: string
  title: string
  description: string
  // False: the report shows things as they stand now, whatever the period.
  ranged: boolean
  group: string
  // The key of that group, for the list's category filter.
  category: string
}
export interface BusinessReportColumn {
  key: string
  label: string
  format: "text" | "number" | "money" | "percent" | "days" | "date" | "month" | "platform"
}
export interface BusinessReport {
  key: string
  title: string
  description: string
  ranged: boolean
  range: { startDate: string; endDate: string }
  columns: BusinessReportColumn[]
  rows: Array<Record<string, string | number | null>>
  totals: Record<string, string | number | null> | null
}

// One line of the team's list of what is due.
export interface AgendaItem extends LeadUpcoming {
  lead: { id: string; name: string | null } | null
  customer: { id: string; name: string | null } | null
}

export interface BusinessLeadDetail extends BusinessLead {
  deals: BusinessDeal[]
  invoices: BusinessInvoice[]
  // The customer it became part of, once a deal gave it one.
  customer: { id: string; name: string } | null
  // What the company's own platform last said about this person (the website code's identify).
  platformData?: {
    customerRef: string | null
    name: string | null
    fields: Array<{ name: string; value: string }>
    updatedAt: string
  } | null
  history: CustomerEvent[]
  upcoming: LeadUpcoming[]
  people: Array<{ name: string; touches: number }>
}

export interface Paged<T> {
  items: T[]
  pagination: { page: number; pageSize: number; total: number }
  // Some of the company's leads say which product they came for: the lists offer that filter.
  products?: boolean
}

export interface ImportResult {
  created: number
  updated: number
  invalid: number
  linked?: number
}

// ---- The company's own Google Search Console ----

export interface SearchStatus {
  available: boolean
  connected: boolean
  googleEmail: string | null
  siteUrl: string | null
  sites: string[]
  accessLost: boolean
}

export interface SearchTotals {
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface SearchRow extends SearchTotals {
  key: string
  previousPosition: number | null
  previousClicks: number
}

export interface SearchReport {
  siteUrl: string
  range: { startDate: string; endDate: string }
  totals: SearchTotals
  previousTotals: SearchTotals
  daily: Array<{ date: string } & SearchTotals>
  queries: SearchRow[]
  pages: SearchRow[]
  tracked: Array<{
    id: string
    keyword: string
    current: SearchTotals | null
    previousPosition: number | null
  }>
}

// ---- The subscriptions a company sells to its own customers ----

export type SubscriptionStatus = "trial" | "active" | "past_due" | "paused" | "cancelled"
export type SubscriptionInterval = "month" | "quarter" | "half" | "year"

export interface BusinessSubscription {
  id: string
  origin: string
  leadId: string | null
  customer: string
  email: string | null
  phone: string | null
  plan: string | null
  amount: number
  interval: SubscriptionInterval
  // The amount brought down to one month.
  monthly: number
  status: SubscriptionStatus
  startedAt: string
  renewsAt: string | null
  cancelledAt: string | null
  cancelReason: string | null
  notes: string | null
  platform: LeadPlatform | null
  campaign: string | null
}

export interface BusinessPlan {
  id: string
  name: string
  amount: number
  interval: SubscriptionInterval
}

export interface SubscriptionsOverview {
  currency: string
  total: number
  mrr: number
  arr: number
  active: number
  trial: number
  pastDue: number
  paused: number
  average: number | null
  added: { count: number; mrr: number }
  churned: { count: number; mrr: number }
  churnRate: number | null
  renewals: {
    count: number
    amount: number
    items: Array<{
      id: string
      customer: string
      plan: string | null
      amount: number
      date: string
    }>
  }
  trend: Array<{ month: string; mrr: number; active: number; added: number; churned: number }>
  sources: Array<{ platform: LeadPlatform; subscribers: number; mrr: number; churned: number }>
  campaigns: Array<{ platform: LeadPlatform; campaign: string; subscribers: number; mrr: number }>
  plans: Array<{ plan: string; subscribers: number; mrr: number }>
}

// ---- The sales team ----

export interface TeamMember {
  // The name trimmed and lowercased ("" for the leads and deals that name nobody).
  key: string
  name: string | null
  leads: number
  untouched: number
  // Still new two days or more after arriving.
  waiting: number
  worked: number
  mql: number
  sql: number
  unqualified: number
  converted: number
  deals: number
  open: number
  won: number
  lost: number
  revenue: number
  pipeline: number
  workedRate: number | null
  conversionRate: number | null
  winRate: number | null
  averageDeal: number | null
  daysToWin: number | null
  // Hours to the first contact (the middle value), over the leads where it is known.
  responseHours: number | null
  responseLeads: number
}

export interface TeamNote {
  kind:
    | "unassigned"
    | "waiting"
    | "low_win_rate"
    | "top_closer"
    | "lost_reason"
    | "overloaded"
    | "slow_follow_up"
    | "slow_response"
  name?: string | null
  count?: number
  share?: number
  teamShare?: number
  reason?: string
  hours?: number
  teamHours?: number
}

export interface TeamReport {
  range: { startDate: string; endDate: string }
  totals: TeamMember
  members: TeamMember[]
  unassigned: TeamMember | null
  lostReasons: Array<{ reason: string | null; count: number }>
  notes: TeamNote[]
}

export interface TeamMemberDetail {
  range: { startDate: string; endDate: string }
  member: TeamMember
  team: TeamMember
  sources: Array<{ platform: LeadPlatform; leads: number; converted: number }>
  lostReasons: Array<{ reason: string | null; count: number }>
  weeks: Array<{ week: string; leads: number; won: number; revenue: number }>
  waiting: Array<{
    id: string
    name: string | null
    company: string | null
    platform: LeadPlatform
    leadAt: string
    days: number
  }>
  waitingTotal: number
  openDeals: Array<{
    id: string
    title: string
    company: string | null
    amount: number
    openedAt: string
    days: number
  }>
}

export interface TeamSummary {
  members: Array<{
    key: string
    name: string | null
    leads: number
    won: number
    revenue: number
    conversionRate: number | null
    waiting: number
    responseHours: number | null
  }>
  unassignedLeads: number
  waiting: number
  responseHours: number | null
}

// ---- Leads from Meta's instant forms ----

// The company's CRM and how reading it stands (GET /v1/business/crm).
export interface CrmStatus {
  provider: CrmProvider
  // The outside CRMs that can be connected on this server right now.
  available: CrmProvider[]
  connected: boolean
  account: string | null
  connectedAt: string | null
  syncedAt: string | null
  problem: "not_set_up" | "signed_out" | "refused" | "partial" | null
  detail: string | null
  counts: { leads: number; deals: number; invoices: number }
  // The parts that CRM would not give on the last read, by its own name for each.
  skipped?: string[]
  // Each of that CRM's stage names with what it means in Madar's flow.
  stages: {
    lead: Array<{ label: string; status: LeadStatus }>
    deal: Array<{ label: string; stage: DealStage; step: DealStep | null }>
  }
}

export interface CrmStageChoices {
  lead: Record<string, LeadStatus>
  deal: Record<string, { stage: DealStage; step: DealStep | null }>
}

export interface MetaLeadsStatus {
  // A Meta connection exists / it was granted the permission to read form leads.
  connected: boolean
  permitted: boolean
  syncedAt: string | null
  problem: "not_connected" | "no_permission" | "meta_refused" | null
  detail: string | null
  // Leads that came in this way, in all.
  leads: number
}

export interface MetaLeadsSyncResult extends MetaLeadsStatus {
  ads: number
  fetched: number
  created: number
  updated: number
}

// ---- Customers: the companies behind the deals, each with everything that happened with it ----

export interface CustomerTotals {
  deals: number
  open: number
  openAmount: number
  won: number
  wonAmount: number
  lost: number
  invoiced: number
  paid: number
  mrr: number
  subscriptions: number
}

export interface BusinessCustomer {
  id: string
  origin: string
  externalId: string | null
  name: string
  email: string | null
  phone: string | null
  website: string | null
  industry: string | null
  city: string | null
  owner: string | null
  parentId: string | null
  notes: string | null
  // Null while the company has bought nothing yet (still being sold to).
  customerSince: string | null
  createdAt: string
}

export interface BusinessCustomerListItem extends BusinessCustomer {
  parentName: string | null
  children: number
  totals: CustomerTotals
}

export type QuoteStatus = "draft" | "sent" | "accepted" | "declined" | "expired"
export type ActivityKind = "call" | "meeting" | "task" | "note"

// One line of a customer's history.
export interface CustomerEvent {
  id: string
  at: string
  kind:
    | "lead"
    | "first_contact"
    | "deal_opened"
    | "deal_won"
    | "deal_lost"
    | "quote"
    | "invoice"
    | "invoice_paid"
    | "subscription_started"
    | "subscription_cancelled"
    | "task_done"
    | "whatsapp"
    | ActivityKind
  title: string | null
  detail: string | null
  by: string | null
  amount: number | null
  // Written in Madar by hand (can be removed here).
  own: boolean
}

export interface BusinessCustomerDetail extends BusinessCustomer {
  parent: { id: string; name: string } | null
  children: Array<{
    id: string
    name: string
    customerSince: string | null
    totals: CustomerTotals
  }>
  totals: CustomerTotals
  // This customer's numbers and its children's together.
  groupTotals: CustomerTotals
  // The ad that first brought them.
  source: { platform: LeadPlatform | null; campaign: string | null } | null
  // Who has been in touch, most often first.
  people: Array<{ name: string; touches: number }>
  contacts: Array<{
    id: string
    name: string | null
    title: string | null
    email: string | null
    phone: string | null
    leadId: string | null
  }>
  deals: Array<{
    id: string
    title: string | null
    stage: DealStage
    step: DealStep | null
    stageLabel: string | null
    amount: number
    owner: string | null
    lostReason: string | null
    openedAt: string | null
    closedAt: string | null
  }>
  quotes: Array<{
    id: string
    number: string | null
    subject: string | null
    amount: number
    status: QuoteStatus
    statusLabel: string | null
    issuedAt: string | null
    validUntil: string | null
  }>
  invoices: Array<{
    id: string
    number: string | null
    amount: number
    status: InvoiceStatus
    issuedAt: string | null
    paidAt: string | null
  }>
  subscriptions: Array<{
    id: string
    plan: string | null
    amount: number
    interval: string
    status: string
    startedAt: string | null
    renewsAt: string | null
  }>
  history: CustomerEvent[]
}

export interface CustomerInput {
  name?: string
  email?: string | null
  phone?: string | null
  website?: string | null
  industry?: string | null
  city?: string | null
  owner?: string | null
  notes?: string | null
  parentId?: string | null
}

// A quotation read from the company's CRM.
export interface BusinessQuote {
  id: string
  number: string | null
  subject: string | null
  customer: string | null
  customerId: string | null
  amount: number
  status: QuoteStatus
  statusLabel: string | null
  issuedAt: string
  validUntil: string | null
  origin: string
}

// ---- مسارات المحادثة: conversation flows (the backend's business/chat-flows.ts) ----

// Where an answer leads: the next step when empty, a step by its id, or "end".
export type ChatFlowStep =
  | { id: string; type: "message"; text: string }
  | {
      id: string
      type: "choice"
      text: string
      saveAs?: string | null
      options: Array<{ label: string; goto?: string | null }>
    }
  | { id: string; type: "ask"; text: string; saveAs: string }
  | { id: string; type: "ticket"; subject?: string | null; owner?: string | null }
  | { id: string; type: "lead" }
  // Asks one of the company's data sources; what it answers is kept under each value's name.
  | {
      id: string
      type: "lookup"
      sourceId: string
      // What each value the source needs is filled from ("{رقم الطلب}").
      inputs: Record<string, string>
      notFound?: string | null
    }
  // The AI writes the reply here, from the conversation and what the flow gathered.
  | { id: string; type: "ai"; instruction?: string | null }
  | { id: string; type: "jump"; goto: string }
  | { id: string; type: "handoff"; text?: string | null }
export type ChatFlowStepType = ChatFlowStep["type"]

export interface ChatFlowInput {
  name: string
  trigger: { type: "new_chat" } | { type: "keyword"; words: string[] } | { type: "manual" }
  steps: ChatFlowStep[]
}

export interface ChatFlow extends ChatFlowInput {
  id: string
  enabled: boolean
  createdAt: string
  updatedAt: string
  stats: {
    entered: number
    active: number
    finished: number
    stopped: number
    // How often each answer was chosen, by what the question is kept as.
    answers: Record<string, Record<string, number>>
  }
}

// ---- مصادر البيانات: the company's own system, asked by flows and the AI (the backend's
// business/data-sources.ts) ----

export interface DataSourceInput {
  name: string
  purpose: string
  method: "GET" | "POST"
  url: string
  // Left out: the saved secret stays.
  secret?: string
  inputs: Array<{ key: string; label: string }>
  aiEnabled: boolean
  knownOnly: boolean
  enabled: boolean
}

export interface DataSource extends Omit<DataSourceInput, "secret"> {
  id: string
  hasSecret: boolean
  // The names of what it answered the last time it found something.
  fields: string[]
  lastOutcome: "found" | "not_found" | "failed" | null
  lastDetail: string | null
  lastAt: string | null
}

export interface DataSourceResult {
  outcome: "found" | "not_found" | "failed"
  fields: Array<{ key: string; value: string }>
  detail: string | null
}

// ---- المدفوعات: the payments of subscriptions (the backend's business/billing.ts) ----

export type PaymentMethod = "cash" | "card" | "bank"

export interface BusinessPayment {
  id: string
  origin: "api" | "manual"
  // The number the company's platform has for it.
  reference: string | null
  subscriptionId: string | null
  leadId: string | null
  customer: string | null
  plan: string | null
  // What was paid, VAT included, and the VAT in it.
  amount: number
  tax: number
  method: PaymentMethod
  // pending: sent by the platform and waiting for an employee. rejected: refused, never booked.
  status: "pending" | "paid" | "refunded" | "rejected"
  // The platform reported it refunded, and an employee has not judged that yet.
  refundPending: boolean
  paidAt: string
  refundedAt: string | null
  periodStart: string | null
  periodEnd: string | null
  // Over how many months its revenue is earned (0 or 1: on the day it was paid).
  spreadMonths: number
  invoiceId: string | null
  invoiceError: string | null
}

export interface UpcomingPayment {
  subscriptionId: string
  leadId: string | null
  customer: string | null
  plan: string | null
  amount: number
  interval: "month" | "quarter" | "half" | "year"
  dueAt: string
  overdue: boolean
  daysLate: number
}

export interface PaymentsOverview {
  totals: {
    paidThisMonth: number
    paidLast30: number
    dueNext30: number
    dueNext30Count: number
    overdue: number
    overdueCount: number
  }
  // What waits for an employee: payments the platform sent, and refunds it reported.
  review: BusinessPayment[]
  paid: BusinessPayment[]
  upcoming: UpcomingPayment[]
  // Messages from the company's platform that a person must look at.
  held: Array<{ id: string; eventId: string; type: string; detail: string | null; at: string }>
}

export interface BillingSettings {
  // What the platform sends waits for an employee before it reaches the books.
  reviewFirst: boolean
  // Each payment gets a tax invoice by itself.
  autoInvoice: boolean
  // A plan paid for several months ahead is earned a month at a time.
  spreadRevenue: boolean
  vatRate: number
  pricesIncludeVat: boolean
  // The last characters of the secret key (null: none was made yet).
  keyHint: string | null
  invoicesAvailable: boolean
  // The billing address, before the key.
  billingUrl: string
}

// ---- Automations: when this happens, do these steps ----

export type AutomationCategory =
  | "welcome"
  | "followup"
  | "reminder"
  | "qualify"
  | "renewal"
  | "support"
  | "other"

export type AutomationTrigger =
  | { type: "lead_created" }
  | { type: "lead_stage"; stageId: string }
  | { type: "lead_idle"; days: number }
  | { type: "deal_created" }
  | { type: "deal_stage"; stageId: string }
  | { type: "deal_won" }
  | { type: "deal_lost" }
  | { type: "subscription_ending"; days: number }
  // On support tickets ("all" leaves that side open).
  | {
      type: "ticket_created"
      source: TicketSource | "all"
      category: TicketCategory | "all"
      priority: TicketPriority | "all"
    }
  | { type: "ticket_status"; status: TicketStatus }
  | { type: "ticket_late" }
  | { type: "ticket_waiting"; days: number }
export type AutomationTriggerType = AutomationTrigger["type"]

export type AutomationStep =
  | { id?: string; type: "wait"; amount: number; unit: "minutes" | "hours" | "days" }
  | { id?: string; type: "whatsapp"; offerId: string | null }
  | { id?: string; type: "email"; subject: string; body: string; replyTo?: string | null }
  | { id?: string; type: "task"; subject: string; dueInDays: number; body?: string | null }
  | { id?: string; type: "note"; text: string }
  | { id?: string; type: "lead_stage"; stageId: string | null }
  | { id?: string; type: "deal_stage"; stageId: string | null }
  | { id?: string; type: "to_sales" }
  | { id?: string; type: "assign"; owner: string }
  | { id?: string; type: "tk_status"; status: TicketStatus }
  | { id?: string; type: "tk_priority"; priority: TicketPriority }
  | { id?: string; type: "tk_reply"; text: string }
  | { id?: string; type: "alert"; emails: string; text?: string | null }
export type AutomationStepType = AutomationStep["type"]

export interface AutomationInput {
  name: string
  category: AutomationCategory
  trigger: AutomationTrigger
  steps: AutomationStep[]
  stopWhenMoved: boolean
  stopOnReply: boolean
}

export interface AutomationStats {
  entered: number
  active: number
  finished: number
  stopped: number
  messages: number
  tasks: number
  failed: number
  converted: number
}

export interface Automation extends AutomationInput {
  id: string
  enabled: boolean
  activatedAt: string | null
  createdAt: string
  updatedAt: string
  stats: AutomationStats
}

export interface AutomationList {
  // Automations run for a company that keeps its customers in Madar's own CRM.
  madarCrm: boolean
  summary: {
    total: number
    enabled: number
    // Messages sent by automations in the last 30 days, and in the 30 before.
    sent: number
    sentBefore: number
    entered: number
    converted: number
    conversionRate: number | null
  }
  items: Automation[]
}

export interface AutomationRun {
  id: string
  name: string | null
  leadId: string | null
  ticketId: string | null
  status: "active" | "done" | "stopped" | "failed"
  stopReason: "moved" | "replied" | "gone" | "off" | null
  stepIndex: number
  nextAt: string | null
  startedAt: string
  finishedAt: string | null
}

export interface AutomationLogEntry {
  id: string
  stepType: AutomationStepType
  status: "done" | "skipped" | "failed"
  detail: string | null
  clicks: number
  name: string | null
  leadId: string | null
  ticketId: string | null
  at: string
}

export interface AutomationDetail extends Automation {
  runs: AutomationRun[]
  log: AutomationLogEntry[]
}

export interface AutomationOptions {
  madarCrm: boolean
  whatsappConnected: boolean
  emailAvailable: boolean
  leadStages: Array<{ id: string; name: string }>
  pipelineStages: Array<{ id: string; name: string }>
  offers: Array<{ id: string; title: string; body: string; status: string; hasButton: boolean }>
  owners: string[]
}

// ---- تحليل العملاء المحتملين (the backend's business/lead-insights.ts) ----

export type LeadInsightCategory =
  | "hot_ready"
  | "wants_demo"
  | "needs_quote"
  | "negotiating"
  | "thinking"
  | "price_objection"
  | "no_answer"
  | "call_later"
  | "wrong_number"
  | "not_interested"
  | "not_qualified"
  | "has_other"
  | "untouched"
  | "won"
  | "other"
// 1: act now. 2: follow up soon. 3: later. 4: low. 0: became a customer.
export type LeadInsightPriority = 0 | 1 | 2 | 3 | 4

export interface LeadInsightView {
  leadId: string
  name: string
  company: string | null
  phone: string | null
  status: string
  stageLabel: string
  owner: string | null
  platform: string
  campaign: string | null
  leadAt: string
  lastTouchAt: string | null
  touches: number
  next: FollowUp | null
  openAmount: number
  priority: LeadInsightPriority
  category: LeadInsightCategory
  summary: string
  nextStep: string | null
  // Read by the AI (false: sorted by rule).
  byAi: boolean
  // Something changed on the lead since the AI read it.
  stale: boolean
  // Why the priority differs from what the AI said (a late follow-up, a meeting, silence).
  adjusted: string | null
}

export interface LeadInsights {
  total: number
  waiting: number
  aiAvailable: boolean
  // The company's package includes the AI's reading.
  aiInPlan: boolean
  run: {
    status: "idle" | "running" | "failed"
    startedAt: string | null
    finishedAt: string | null
    done: number
    total: number
    error: string | null
  }
  headline: string | null
  priorities: Array<{
    priority: LeadInsightPriority
    count: number
    openAmount: number
    description: string
    categories: Array<{ category: LeadInsightCategory; count: number }>
  }>
  leads: LeadInsightView[]
}

// ---- التذاكر (the backend's business/tickets.ts) ----

export type TicketSource = "chat" | "website" | "platform" | "manual"
export type TicketStatus = "new" | "open" | "waiting" | "resolved" | "closed"
export type TicketStatusFilter = TicketStatus | "all" | "active" | "late" | "done"
export type TicketPriority = "urgent" | "high" | "normal" | "low"
export type TicketCategory =
  | "complaint"
  | "technical"
  | "billing"
  | "order"
  | "account"
  | "request"
  | "question"
  | "other"

export interface Ticket {
  id: string
  number: number
  source: TicketSource
  // whatsapp | messenger | instagram, for a ticket from a chat.
  channel: string | null
  conversationId: string | null
  leadId: string | null
  contactName: string | null
  contactPhone: string | null
  contactEmail: string | null
  subject: string
  summary: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  owner: string | null
  // ai | rule | customer | agent
  openedBy: string
  // The page it was sent from, the customer's number in the company's platform, an order.
  page: string | null
  customerRef: string | null
  orderRef: string | null
  createdAt: string
  updatedAt: string
  dueAt: string | null
  firstResponseAt: string | null
  lastCustomerAt: string | null
  resolvedAt: string | null
  // Nobody has answered and the first answer's time has passed.
  late: boolean
}

export interface TicketEntry {
  id: string
  // customer | reply | ai | note | created | status | assign | priority
  kind: string
  body: string
  author: string | null
  // chat | email | manual
  via: string | null
  at: string
}

export interface TicketDetail extends Ticket {
  // How an answer written on the ticket reaches the customer.
  replyWay: "chat" | "email" | "manual"
  // A chat answer is free for 24 hours after the customer's last message (null: closed).
  replyUntil: string | null
  timeline: TicketEntry[]
}

export interface TicketList {
  counts: Record<TicketStatusFilter, number>
  sources: Record<TicketSource | "all", number>
  // Every ticket the company has, whatever is chosen.
  total: number
  firstAnswerMinutes: number | null
  owners: string[]
  items: Ticket[]
}

export interface TicketInput {
  subject: string
  details: string
  contactName: string
  contactPhone: string
  contactEmail: string
  category: TicketCategory
  priority: TicketPriority
  owner: string | null
}
export type TicketPatch = Partial<{
  status: TicketStatus
  priority: TicketPriority
  category: TicketCategory
  owner: string | null
  subject: string
}>

// A ticket nobody has touched yet (the count beside «التذاكر» and the note when one arrives).
export interface TicketAlert {
  id: string
  number: number
  subject: string
  source: TicketSource
  channel: string | null
  priority: TicketPriority
  contactName: string | null
}

export interface TicketSettings {
  // A chat read as support opens a ticket by itself.
  chatAuto: boolean
  // The customer is told the ticket's number in the same chat.
  acknowledge: boolean
  defaultOwner: string | null
  // The team hears of a new ticket by email: at these addresses, or everyone when empty.
  alertTeam: boolean
  alertEmails: string | null
  // The AI reads the chats (false: plain rules do).
  aiReads: boolean
  emailAvailable: boolean
  scriptUrl: string
  ticketUrl: string
  captureKey: string
}
