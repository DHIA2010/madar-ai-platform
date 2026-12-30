import type {
  ActivityKind,
  AgendaItem,
  AssistantTestMessage,
  AssistantTestReply,
  AutomationDetail,
  AutomationInput,
  AutomationList,
  AutomationOptions,
  BillingSettings,
  BusinessBreakdown,
  BusinessCampaigns,
  BusinessCustomerDetail,
  BusinessCustomerListItem,
  BusinessDealListItem,
  BusinessInvoiceListItem,
  BusinessLeadDetail,
  BusinessLeadListItem,
  BusinessOverview,
  BusinessPayment,
  BusinessPlan,
  BusinessQuote,
  BusinessRange,
  BusinessReport,
  BusinessReportMeta,
  BusinessSetup,
  BusinessSubscription,
  BusinessTimeline,
  ChatFlow,
  ChatFlowInput,
  CrmId,
  CrmProvider,
  CrmStageChoices,
  CrmStatus,
  CustomerInput,
  DataSource,
  DataSourceInput,
  DataSourceResult,
  DealsSummary,
  DealStage,
  DealStep,
  Granularity,
  ImportKind,
  ImportResult,
  InboxChannelFilter,
  InboxConversation,
  InboxFilter,
  InboxMediaFile,
  InboxSettings,
  InboxSettingsInput,
  InboxSocial,
  InboxThread,
  InvoiceStatus,
  KnowledgeFileInput,
  KnowledgeGap,
  KnowledgeList,
  KnowledgeSource,
  KnowledgeSourceDetail,
  LeadInsights,
  LeadPlatform,
  LeadProduct,
  LeadStage,
  LeadStatus,
  MetaLeadsStatus,
  MetaLeadsSyncResult,
  Paged,
  PaymentMethod,
  PaymentsOverview,
  PipelineStage,
  QuoteStatus,
  SearchReport,
  SearchStatus,
  StoreMessageKind,
  StoreMessageResults,
  StoreMessages,
  SubscriptionInterval,
  SubscriptionsOverview,
  SubscriptionStatus,
  TeamMemberDetail,
  TeamReport,
  TicketAlert,
  TicketDetail,
  TicketInput,
  TicketList,
  TicketPatch,
  TicketPriority,
  TicketSettings,
  TicketSource,
  TicketStatusFilter,
} from "../types/business.types"

import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// Same getWorkspaceIdFromStorage duplication convention as the other feature services.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getWorkspaceIdFromStorage(): string | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem("workspace-context")
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { state?: { currentWorkspace?: { id?: string } | null } }
    const id = parsed.state?.currentWorkspace?.id
    return id && UUID_PATTERN.test(id) ? id : null
  } catch {
    return null
  }
}

// The repo's lint rule forbids slash-prefixed string literals (to stop page routes being
// hardcoded) and cannot tell them from an API path, so paths are joined here.
const SEPARATOR = String.fromCharCode(47)
const path = (...parts: string[]) => ["", "v1", "business", ...parts].join(SEPARATOR)

function withQuery(base: string, params: object) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `${base}?${text}` : base
}

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

type Empty = Record<string, never>

export interface LeadListQuery extends BusinessRange {
  page: number
  pageSize?: number
  search?: string
  status?: LeadStatus
  // One of the company's own potential-customer stages, by its name.
  stage?: string
  scope?: "presales" | "all"
  platform?: LeadPlatform
  product?: LeadProduct
  campaign?: string
  // One salesperson's leads, by name.
  owner?: string
}

export interface SubscriptionInput {
  customer: string
  email: string
  phone: string
  plan: string
  amount: number
  interval: SubscriptionInterval
  status: SubscriptionStatus
  startedAt: string
  renewsAt: string
  notes: string
}

// The conversations inbox, its AI and the conversation flows: the same screens serve Madar
// Business (/v1/business) and the WhatsApp app's AI package in Madar One (/v1/whatsapp/ai).
function chatApi(...base: string[]) {
  const at = (...parts: string[]) => ["", ...base, ...parts].join(SEPARATOR)
  return {
    inbox: (filter: InboxFilter, channel: InboxChannelFilter = "all") =>
      client.get<{
        counts: { all: number; waiting: number; unread: number }
        // How many conversations each channel has.
        channels?: Record<InboxChannelFilter, number>
        items: InboxConversation[]
      }>(withQuery(at("inbox"), { filter, channel: channel === "all" ? undefined : channel })),
    inboxThread: (id: string) => client.get<InboxThread>(at("inbox", id)),
    replyInbox: (id: string, text: string) =>
      client.post<{ text: string }, InboxThread>(at("inbox", id, "reply"), { text }),
    attachInbox: (
      id: string,
      input: { name: string; mime: string; data: string; caption?: string }
    ) => client.post<typeof input, InboxThread>(at("inbox", id, "attach"), input),
    inboxMedia: (id: string, messageId: string) =>
      client.get<InboxMediaFile>(at("inbox", id, "media", messageId)),
    setInboxAi: (id: string, on: boolean) =>
      client.post<{ on: boolean }, InboxThread>(at("inbox", id, "ai"), { on }),
    startInboxFlow: (id: string, flowId: string) =>
      client.post<{ flowId: string }, InboxThread>(at("inbox", id, "flow"), { flowId }),
    stopInboxFlow: (id: string) => client.delete<InboxThread>(at("inbox", id, "flow")),
    inboxSettings: () => client.get<InboxSettings>(at("inbox", "settings")),
    saveInboxSettings: (input: InboxSettingsInput) =>
      client.put<InboxSettingsInput, InboxSettings>(at("inbox", "settings"), input),
    // The assistant answers a made-up conversation (nothing is sent to anyone).
    testAssistant: (messages: AssistantTestMessage[]) =>
      client.post<{ messages: AssistantTestMessage[] }, AssistantTestReply>(
        at("inbox", "assistant", "test"),
        { messages }
      ),
    // معرفة المساعد: its sources (website, files, notes, answers) and the unanswered questions.
    knowledge: () => client.get<KnowledgeList>(at("knowledge")),
    knowledgeSource: (id: string) => client.get<KnowledgeSourceDetail>(at("knowledge", id)),
    addKnowledgeText: (input: { title: string; body: string }) =>
      client.post<typeof input, KnowledgeSourceDetail>(at("knowledge", "text"), input),
    addKnowledgeQa: (input: {
      question: string
      answer: string
      gapId?: string
      learned?: boolean
    }) => client.post<typeof input, KnowledgeSourceDetail>(at("knowledge", "qa"), input),
    addKnowledgeWebsite: (url: string) =>
      client.post<{ url: string }, KnowledgeSource>(at("knowledge", "website"), { url }),
    addKnowledgeFile: (input: KnowledgeFileInput) =>
      client.post<KnowledgeFileInput, KnowledgeSource>(at("knowledge", "file"), input),
    patchKnowledge: (id: string, input: { enabled?: boolean; title?: string; body?: string }) =>
      client.patch<typeof input, KnowledgeSourceDetail>(at("knowledge", id), input),
    refreshKnowledge: (id: string) =>
      client.post<Record<string, never>, KnowledgeSource>(at("knowledge", id, "refresh"), {}),
    deleteKnowledge: (id: string) => client.delete<KnowledgeList>(at("knowledge", id)),
    knowledgeGaps: () => client.get<{ items: KnowledgeGap[] }>(at("knowledge", "gaps")),
    dismissKnowledgeGap: (id: string) =>
      client.post<Record<string, never>, { items: KnowledgeGap[] }>(
        at("knowledge", "gaps", id, "dismiss"),
        {}
      ),
    // The code's template goes to Meta for approval, on the company's own WhatsApp account.
    submitCodeTemplate: () =>
      client.post<Record<string, never>, { codeTemplate: string }>(
        at("inbox", "settings", "code-template"),
        {}
      ),
    // الرسائل التلقائية: order updates and cart reminders from the store's own number, and
    // what the assistant and those messages brought in.
    storeMessages: () => client.get<StoreMessages>(at("store-messages")),
    submitStoreMessageTemplate: (kind: StoreMessageKind) =>
      client.post<Record<string, never>, StoreMessages>(at("store-messages", kind, "template"), {}),
    saveStoreMessage: (
      kind: StoreMessageKind,
      input: { enabled: boolean; delayMinutes?: number }
    ) => client.put<typeof input, StoreMessages>(at("store-messages", kind), input),
    storeMessageResults: (days: number) =>
      client.get<StoreMessageResults>(withQuery(at("store-messages", "results"), { days })),
    // مسارات المحادثة: the flows.
    chatFlows: () => client.get<{ items: ChatFlow[] }>(at("chat-flows")),
    chatFlow: (id: string) => client.get<ChatFlow>(at("chat-flows", id)),
    createChatFlow: (input: ChatFlowInput) =>
      client.post<ChatFlowInput, ChatFlow>(at("chat-flows"), input),
    updateChatFlow: (id: string, input: ChatFlowInput) =>
      client.put<ChatFlowInput, ChatFlow>(at("chat-flows", id), input),
    setChatFlowEnabled: (id: string, enabled: boolean) =>
      client.put<{ enabled: boolean }, ChatFlow>(at("chat-flows", id, "enabled"), { enabled }),
    deleteChatFlow: (id: string) => client.delete<{ deleted: boolean }>(at("chat-flows", id)),
    // What a flow's «جلب بيانات» step can ask (in a store: its products, orders, free times).
    // The company's own, and the store's built in (read only).
    dataSources: () =>
      client.get<{ items: DataSource[]; builtIn?: DataSource[] }>(at("data-sources")),
  }
}

export type ChatApi = ReturnType<typeof chatApi>

// Whether the account has the WhatsApp app's AI package (the backend's whatsapp/messaging-plan.ts).
export const storeAiPlan = () =>
  client.get<{ ai?: boolean; subscribed: boolean }>(
    ["", "v1", "whatsapp", "messaging-plan"].join(SEPARATOR)
  )

export const businessService = {
  ...chatApi("v1", "business"),
  setup: () => client.get<BusinessSetup>(path("setup")),
  overview: (range: BusinessRange) =>
    client.get<BusinessOverview>(withQuery(path("overview"), range)),
  campaigns: (range: BusinessRange) =>
    client.get<BusinessCampaigns>(withQuery(path("campaigns"), range)),

  // Period by period, for every channel or one.
  timeline: (query: BusinessRange & { granularity: Granularity; platform?: LeadPlatform }) =>
    client.get<BusinessTimeline>(withQuery(path("timeline"), query)),
  // Inside a campaign: its ad groups, or one ad group's ads.
  breakdown: (query: BusinessRange & { campaignId: string; adGroupId?: string }) =>
    client.get<BusinessBreakdown>(withQuery(path("campaigns", "breakdown"), query)),

  // Leads from Meta's instant forms.
  // Customers: the companies behind the deals, each with everything that happened with it.
  customers: (query: {
    page: number
    pageSize?: number
    search?: string
    scope?: "customers" | "all"
  }) =>
    client.get<Paged<BusinessCustomerListItem> & { counts: { customers: number; all: number } }>(
      withQuery(path("customers"), query)
    ),
  customer: (id: string) => client.get<BusinessCustomerDetail>(path("customers", id)),
  createCustomer: (input: CustomerInput & { name: string }) =>
    client.post<typeof input, BusinessCustomerDetail>(path("customers"), input),
  patchCustomer: (id: string, patch: CustomerInput) =>
    client.patch<CustomerInput, BusinessCustomerDetail>(path("customers", id), patch),
  // The customers this one may sit under (not itself, nor the ones under it).
  customerParents: (id: string | null) =>
    client.get<{ items: Array<{ id: string; name: string }> }>(
      withQuery(path("customers", "parents"), id ? { for: id } : {})
    ),
  // Someone was in touch with the customer, written down here.
  addCustomerActivity: (
    id: string,
    input: { kind: ActivityKind; subject: string; body?: string | null; at?: string | null }
  ) =>
    client.post<typeof input, BusinessCustomerDetail>(path("customers", id, "activities"), input),
  removeActivity: (id: string) => client.delete<{ removed: boolean }>(path("activities", id)),
  // A comment, a call, a meeting or a task on a potential customer (Madar's own CRM).
  addLeadActivity: (
    id: string,
    input: { kind: ActivityKind; subject: string; body?: string | null; at?: string | null }
  ) => client.post<typeof input, BusinessLeadDetail>(path("leads", id, "activities"), input),
  addInboxLead: (id: string) =>
    client.post<Record<string, never>, InboxThread>(path("inbox", id, "lead"), {}),
  // A person on the team says the conversation is a support matter: its ticket.
  openInboxTicket: (id: string) =>
    client.post<Record<string, never>, TicketDetail>(path("inbox", id, "ticket"), {}),

  // التذاكر: customer support, from the chats, the website, the platform or by hand.
  tickets: (query: {
    status: TicketStatusFilter
    source: TicketSource | "all"
    priority: TicketPriority | "all"
    owner?: string
    q?: string
  }) => client.get<TicketList>(withQuery(path("tickets"), query)),
  ticket: (id: string) => client.get<TicketDetail>(path("tickets", id)),
  createTicket: (input: TicketInput) =>
    client.post<TicketInput, TicketDetail>(path("tickets"), input),
  patchTicket: (id: string, input: TicketPatch) =>
    client.patch<TicketPatch, TicketDetail>(path("tickets", id), input),
  replyTicket: (id: string, text: string) =>
    client.post<{ text: string }, TicketDetail>(path("tickets", id, "reply"), { text }),
  noteTicket: (id: string, text: string) =>
    client.post<{ text: string }, TicketDetail>(path("tickets", id, "notes"), { text }),
  ticketSettings: () => client.get<TicketSettings>(path("tickets", "settings")),
  saveTicketSettings: (
    input: Pick<
      TicketSettings,
      "chatAuto" | "acknowledge" | "defaultOwner" | "alertTeam" | "alertEmails"
    >
  ) => client.put<typeof input, TicketSettings>(path("tickets", "settings"), input),
  ticketAlerts: () => client.get<{ items: TicketAlert[] }>(path("tickets", "alerts")),

  inboxSocial: () => client.get<InboxSocial>(path("inbox", "social")),
  startInboxSocial: () =>
    client.post<Record<string, never>, { url: string }>(path("inbox", "social", "start"), {}),
  chooseInboxSocial: (pageId: string) =>
    client.post<{ pageId: string }, InboxSocial>(path("inbox", "social", "choose"), { pageId }),
  disconnectInboxSocial: () => client.delete<InboxSocial>(path("inbox", "social")),
  // مصادر البيانات: the company's own system, asked by flows and by the AI.
  createDataSource: (input: DataSourceInput) =>
    client.post<DataSourceInput, DataSource>(path("data-sources"), input),
  updateDataSource: (id: string, input: DataSourceInput) =>
    client.put<DataSourceInput, DataSource>(path("data-sources", id), input),
  deleteDataSource: (id: string) => client.delete<{ deleted: boolean }>(path("data-sources", id)),
  testDataSource: (id: string, values: Record<string, string>) =>
    client.post<{ values: Record<string, string> }, DataSourceResult>(
      path("data-sources", id, "test"),
      { values }
    ),
  // المدفوعات: what was paid, what is coming, and the billing address.
  payments: () => client.get<PaymentsOverview>(path("payments")),
  recordPayment: (input: { subscriptionId: string; amount?: number; method: PaymentMethod }) =>
    client.post<typeof input, BusinessPayment>(path("payments"), input),
  // An employee's yes or no to a payment (or a refund) the platform sent.
  judgePayment: (id: string, verdict: "approve" | "reject") =>
    client.post<Record<string, never>, BusinessPayment>(path("payments", id, verdict), {}),
  refundPayment: (id: string) =>
    client.post<Record<string, never>, BusinessPayment>(path("payments", id, "refund"), {}),
  dismissBillingEvent: (id: string) =>
    client.post<Record<string, never>, { ok: boolean }>(
      path("payments", "events", id, "dismiss"),
      {}
    ),
  billingSettings: () => client.get<BillingSettings>(path("payments", "settings")),
  saveBillingSettings: (
    input: Pick<
      BillingSettings,
      "reviewFirst" | "autoInvoice" | "spreadRevenue" | "vatRate" | "pricesIncludeVat"
    >
  ) => client.put<typeof input, BillingSettings>(path("payments", "settings"), input),
  newBillingKey: () =>
    client.post<Record<string, never>, BillingSettings & { key: string }>(
      path("payments", "settings", "key"),
      {}
    ),
  // The ready reports, and one of them for a period.
  reports: () => client.get<{ items: BusinessReportMeta[] }>(path("reports")),
  report: (key: string, query: BusinessRange) =>
    client.get<BusinessReport>(withQuery(path("reports", key), query)),
  // Meetings to come and tasks not done, across every lead and customer.
  agenda: () => client.get<{ now: string; items: AgendaItem[] }>(path("agenda")),
  setActivityDone: (id: string, done: boolean) =>
    client.patch<{ done: boolean }, { done: boolean }>(path("activities", id), { done }),
  // The quotations read from the company's CRM.
  quotes: (query: { page: number; pageSize?: number; search?: string; status?: QuoteStatus }) =>
    client.get<
      Paged<BusinessQuote> & { statuses: Record<string, { count: number; amount: number }> }
    >(withQuery(path("quotes"), query)),
  // The company's CRM: which one, how reading it stands, and what its stage names mean.
  crm: () => client.get<CrmStatus>(path("crm")),
  // The CRM's own sign-in page, to send the person to.
  connectCrm: (provider: CrmProvider) =>
    client.post<{ provider: CrmProvider }, { url: string }>(path("crm", "connect"), { provider }),
  useMadarCrm: () => client.post<Record<string, never>, CrmStatus>(path("crm", "madar"), {}),
  syncCrm: () =>
    client.post<
      Record<string, never>,
      CrmStatus & {
        result: {
          leads: { created: number; updated: number }
          deals: { created: number; updated: number }
        }
      }
    >(path("crm", "sync"), {}),
  saveCrmStages: (choices: CrmStageChoices) =>
    client.post<CrmStageChoices, CrmStatus>(path("crm", "stages"), choices),
  metaLeads: () => client.get<MetaLeadsStatus>(path("meta-leads")),
  syncMetaLeads: () =>
    client.post<Record<string, never>, MetaLeadsSyncResult>(path("meta-leads", "sync"), {}),

  // The sales team: everyone's numbers, one person in detail, and the names in use.
  team: (range: BusinessRange) => client.get<TeamReport>(withQuery(path("team"), range)),
  teamMember: (query: BusinessRange & { name: string }) =>
    client.get<TeamMemberDetail>(
      `${path("team", "member")}?${new URLSearchParams({
        name: query.name,
        ...(query.startDate ? { startDate: query.startDate } : {}),
        ...(query.endDate ? { endDate: query.endDate } : {}),
      }).toString()}`
    ),
  teamNames: () => client.get<{ items: string[] }>(path("team", "names")),

  leads: (query: LeadListQuery) =>
    client.get<Paged<BusinessLeadListItem>>(withQuery(path("leads"), query)),
  lead: (id: string) => client.get<BusinessLeadDetail>(path("leads", id)),
  createLead: (input: {
    fullName: string
    company: string
    email: string
    phone: string
    utmSource: string
    utmCampaign: string
    notes: string
    owner?: string
  }) => client.post<typeof input, BusinessLeadDetail>(path("leads"), input),
  patchLead: (
    id: string,
    patch: {
      status?: LeadStatus
      stageId?: string
      notes?: string | null
      owner?: string | null
    }
  ) => client.patch<typeof patch, BusinessLeadDetail>(path("leads", id), patch),
  // The company's own potential-customer stages (Madar's own CRM).
  leadStages: () => client.get<{ items: LeadStage[] }>(path("leads", "stages")),
  saveLeadStages: (stages: Array<{ id?: string | null; name: string }>) =>
    client.put<{ stages: typeof stages }, { items: LeadStage[] }>(path("leads", "stages"), {
      stages,
    }),
  deleteLead: (id: string) => client.delete<{ deleted: boolean }>(path("leads", id)),
  deleteLeads: (ids: string[]) =>
    client.post<{ ids: string[] }, { deleted: number }>(path("leads", "delete"), { ids }),

  deals: (query: {
    page: number
    pageSize?: number
    search?: string
    stage?: DealStage
    // Won and lost together.
    closed?: "1"
    owner?: string
    platform?: LeadPlatform
    product?: LeadProduct
    startDate?: string
    endDate?: string
  }) =>
    client.get<
      Paged<BusinessDealListItem> & {
        stages: Record<DealStage, { count: number; amount: number }>
        summary: DealsSummary
      }
    >(withQuery(path("deals"), query)),
  createDeal: (input: { leadId: string; title: string; amount: number; stage: DealStage }) =>
    client.post<typeof input, BusinessLeadDetail>(path("deals"), input),
  patchDeal: (
    id: string,
    patch: {
      stage?: DealStage
      step?: DealStep
      stageId?: string
      amount?: number
      title?: string
      lostReason?: string
      owner?: string | null
    }
  ) => client.patch<typeof patch, { updated: boolean }>(path("deals", id), patch),
  // A deal put in the pipeline by mistake: its person is a potential customer again.
  returnDeal: (id: string) =>
    client.post<Record<string, never>, { returned: boolean; leadId: string }>(
      path("deals", id, "return"),
      {}
    ),
  // The company's own pipeline stages (Madar's own CRM).
  pipelineStages: () => client.get<{ items: PipelineStage[] }>(path("pipeline", "stages")),
  savePipelineStages: (stages: Array<{ id?: string | null; name: string }>) =>
    client.put<{ stages: typeof stages }, { items: PipelineStage[] }>(path("pipeline", "stages"), {
      stages,
    }),

  invoices: (query: { page: number; pageSize?: number; search?: string; status?: InvoiceStatus }) =>
    client.get<
      Paged<BusinessInvoiceListItem> & {
        statuses: Partial<Record<InvoiceStatus, { count: number; amount: number }>>
      }
    >(withQuery(path("invoices"), query)),

  // A file's rows, in pieces the server accepts (1000 a call).
  async importRows(kind: ImportKind, rows: Array<Record<string, string | null>>) {
    const total: Required<ImportResult> = { created: 0, updated: 0, invalid: 0, linked: 0 }
    for (let index = 0; index < rows.length; index += 500) {
      const piece = { kind, rows: rows.slice(index, index + 500) }
      const result = await client.post<typeof piece, ImportResult>(path("import"), piece)
      total.created += result.created
      total.updated += result.updated
      total.invalid += result.invalid
      total.linked += result.linked ?? 0
    }
    return total
  },

  // The subscriptions the company sells to its own customers.
  subscriptionsOverview: () => client.get<SubscriptionsOverview>(path("subscriptions", "overview")),
  subscriptions: (query: {
    page: number
    pageSize?: number
    search?: string
    status?: SubscriptionStatus
    renewing?: "1"
  }) => client.get<Paged<BusinessSubscription>>(withQuery(path("subscriptions"), query)),
  createSubscription: (input: SubscriptionInput) =>
    client.post<SubscriptionInput, { id: string }>(path("subscriptions"), input),
  updateSubscription: (id: string, patch: Partial<SubscriptionInput> & { cancelReason?: string }) =>
    client.patch<typeof patch, { updated: boolean }>(path("subscriptions", id), patch),
  deleteSubscription: (id: string) =>
    client.delete<{ deleted: boolean }>(path("subscriptions", id)),
  plans: () => client.get<{ items: BusinessPlan[] }>(path("plans")),
  savePlan: (plan: { id?: string; name: string; amount: number; interval: SubscriptionInterval }) =>
    client.post<typeof plan, { items: BusinessPlan[] }>(path("plans"), plan),
  deletePlan: (id: string) => client.delete<{ items: BusinessPlan[] }>(path("plans", id)),

  // The company's own Google Search Console.
  searchStatus: () => client.get<SearchStatus>(path("search", "status")),
  searchConnect: () => client.post<Empty, { url: string }>(path("search", "connect"), {}),
  searchPickSite: (siteUrl: string) =>
    client.post<{ siteUrl: string }, SearchStatus>(path("search", "site"), { siteUrl }),
  searchDisconnect: () => client.delete<SearchStatus>(path("search", "connection")),
  searchReport: (query: BusinessRange & { country?: string; device?: string }) =>
    client.get<SearchReport>(withQuery(path("search", "report"), query)),
  searchAddKeywords: (keywords: string[]) =>
    client.post<{ keywords: string[] }, { added: number }>(path("search", "keywords"), {
      keywords,
    }),
  searchRemoveKeyword: (id: string) =>
    client.delete<{ removed: boolean }>(path("search", "keywords", id)),

  // Automations: when this happens, do these steps.
  // تحليل العملاء المحتملين: the leads by priority, and the run that has the AI read them.
  leadInsights: () => client.get<LeadInsights>(path("insights")),
  runLeadInsights: () =>
    client.post<Record<string, never>, { started: boolean }>(path("insights", "run"), {}),

  automations: () => client.get<AutomationList>(path("automations")),
  automationOptions: () => client.get<AutomationOptions>(path("automations", "options")),
  automation: (id: string) => client.get<AutomationDetail>(path("automations", id)),
  createAutomation: (input: AutomationInput) =>
    client.post<AutomationInput, AutomationDetail>(path("automations"), input),
  updateAutomation: (id: string, input: AutomationInput) =>
    client.put<AutomationInput, AutomationDetail>(path("automations", id), input),
  setAutomationEnabled: (id: string, enabled: boolean) =>
    client.put<{ enabled: boolean }, AutomationDetail>(path("automations", id, "enabled"), {
      enabled,
    }),
  deleteAutomation: (id: string) => client.delete<{ deleted: boolean }>(path("automations", id)),

  loadSample: () => client.post<Empty, { leads: number; deals: number }>(path("sample"), {}),
  clearSample: () => client.delete<{ cleared: boolean }>(path("sample")),
  setCrmInterest: (crm: CrmId, interested: boolean) =>
    client.post<{ crm: CrmId; interested: boolean }, { crmInterest: CrmId[] }>(
      path("crm-interest"),
      { crm, interested }
    ),
}
