import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import type { BusinessPart } from "../../subscriptions/entitlements"
import { ERRORS } from "../../application/errors/IdentityError"
import { automationEnabledSchema, automationInputSchema } from "../../business/automation"
import { BUSINESS_CAPTURE_JS } from "../../business/capture-script"
import {
  businessActivityDoneSchema,
  businessActivitySchema,
  businessCaptureSchema,
  businessCustomerCreateSchema,
  businessCustomerListSchema,
  businessCustomerPatchSchema,
  businessQuoteListSchema,
  businessCrmConnectSchema,
  businessCrmInterestSchema,
  businessDealCreateSchema,
  businessDealListSchema,
  businessDealPatchSchema,
  businessImportSchema,
  businessInvoiceListSchema,
  businessLeadCreateSchema,
  businessLeadListSchema,
  businessLeadBulkDeleteSchema,
  businessPipelineStagesSchema,
  businessLeadPatchSchema,
  businessBreakdownSchema,
  businessPlanSchema,
  businessRangeSchema,
  businessSearchKeywordsSchema,
  businessSearchReportSchema,
  businessSearchSiteSchema,
  businessSubscriptionCreateSchema,
  businessSubscriptionListSchema,
  businessSubscriptionPatchSchema,
  businessTeamMemberSchema,
  businessTimelineSchema,
} from "../../business/schemas"
import {
  inboxAiSchema,
  inboxAttachSchema,
  inboxReplySchema,
  inboxSocialChooseSchema,
  inboxSettingsSchema,
  assistantTestSchema,
} from "../../business/inbox"
import { flowEnabledSchema, flowInputSchema, flowStartSchema } from "../../business/chat-flows"
import { dataSourceInputSchema, dataSourceTestSchema } from "../../business/data-sources"
import { isStoreMessageKind, storeMessageSaveSchema } from "../../business/store-messages"
import {
  knowledgeFileSchema,
  knowledgePatchSchema,
  knowledgeQaSchema,
  knowledgeTextSchema,
  knowledgeWebsiteSchema,
} from "../../business/knowledge"
import {
  billingEventSchema,
  billingSettingsSchema,
  paymentRecordSchema,
} from "../../business/billing"
import {
  ticketCreateSchema,
  ticketListSchema,
  ticketPatchSchema,
  ticketSettingsSchema,
  ticketSubmitSchema,
  ticketTextSchema,
} from "../../business/tickets"
import type { BusinessSearchService } from "../../business/search"
import type { BusinessService } from "../../business/service"
import type { BusinessSubscriptionsService } from "../../business/subscriptions"

type Send = (status: number, body: unknown, headers?: Record<string, string>) => void

const query = (url: URL) => Object.fromEntries(url.searchParams.entries())
const unavailable = { code: "BUSINESS_UNAVAILABLE", message: "Madar Business is unavailable." }
const UUID = "([0-9a-f-]{36})"
// A company's own stage as the screens take it: the pipeline's with its step, a potential
// customer's with its status.
const stageView = (stage: { id: string; name: string; kind: string }) => ({
  id: stage.id,
  name: stage.name,
  step: stage.kind,
})
const leadStageView = (stage: { id: string; name: string; kind: string }) => ({
  id: stage.id,
  name: stage.name,
  status: stage.kind,
})

// The website script and the capture address are called from the company's own website.
const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
}

// Public (no sign-in): the website script, and the address a form or a webhook sends a lead to.
// The key in the address names the organization.
export async function handlePublicBusinessRoute(input: {
  method: string
  url: URL
  service: BusinessService | null
  search: BusinessSearchService | null
  // Sends the browser on to another address (the way back from Google).
  redirect: (location: string) => void
  send: Send
  sendScript: (body: string, headers: Record<string, string>) => void
  readJsonBody: () => Promise<unknown>
  limit: (bucket: string, max: number, windowMs: number) => Promise<boolean>
}): Promise<boolean> {
  const { method, url, service } = input
  if (!url.pathname.startsWith("/v1/public/business/")) return false
  const path = url.pathname.slice("/v1/public/business".length)
  const send = (status: number, body: unknown) => {
    input.send(status, body, CORS)
    return true
  }
  if (method === "OPTIONS") return send(204, null)
  if (method === "GET" && path === "/capture.js") {
    input.sendScript(BUSINESS_CAPTURE_JS, { ...CORS, "cache-control": "public, max-age=300" })
    return true
  }
  // A CRM's answer to its sign-in page: always ends on the app's own page.
  if (method === "GET" && path === "/crm/callback") {
    if (!service?.crm) return send(503, unavailable)
    input.redirect(await service.crm.callback(Object.fromEntries(url.searchParams.entries())))
    return true
  }
  // Google's answer to a Search Console sign-in: always ends on the app's own page.
  if (method === "GET" && path === "/search/callback") {
    if (!input.search) return send(503, unavailable)
    input.redirect(
      await input.search.callback({
        code: url.searchParams.get("code") ?? undefined,
        state: url.searchParams.get("state") ?? undefined,
        error: url.searchParams.get("error") ?? undefined,
      })
    )
    return true
  }
  const lead = path.match(/^\/leads\/(mbk_[0-9a-f]{24})$/)
  if (method === "POST" && lead) {
    if (!service) return send(503, unavailable)
    if (!(await input.limit("business_capture", 60, 60_000))) {
      return send(429, { code: "BUSINESS_RATE_LIMITED", message: "Too many requests." })
    }
    const saved = await service.capture(
      lead[1],
      businessCaptureSchema.parse(await input.readJsonBody())
    )
    if (!saved) return send(404, { code: "BUSINESS_KEY_UNKNOWN", message: "Unknown key." })
    return send(saved.created ? 201 : 200, { ok: true, id: saved.id })
  }
  // A support ticket from the company's website or platform, sent with its website key.
  const ticket = path.match(/^\/tickets\/(mbk_[0-9a-f]{24})$/)
  if (method === "POST" && ticket) {
    if (!service?.tickets) return send(503, unavailable)
    if (!(await input.limit("business_ticket", 20, 60_000))) {
      return send(429, { code: "BUSINESS_RATE_LIMITED", message: "Too many requests." })
    }
    const saved = await service.tickets.submit(
      ticket[1],
      ticketSubmitSchema.parse(await input.readJsonBody())
    )
    if (!saved) return send(404, { code: "BUSINESS_KEY_UNKNOWN", message: "Unknown key." })
    return send(saved.created ? 201 : 200, { ok: true, id: saved.id, number: saved.number })
  }
  // The billing address: the company's platform says a subscription started, was paid, was
  // refunded or ended. The secret key in the address names the company; a message is taken in
  // once, by its own id.
  const billing = path.match(/^\/billing\/(mbs_[0-9a-f]{48})$/)
  if (method === "POST" && billing) {
    if (!service?.billing) return send(503, unavailable)
    if (!(await input.limit("business_billing", 300, 60_000))) {
      return send(429, { code: "BUSINESS_RATE_LIMITED", message: "Too many requests." })
    }
    const organizationId = await service.billing.organizationOf(billing[1])
    if (!organizationId) return send(404, { code: "BUSINESS_KEY_UNKNOWN", message: "Unknown key." })
    const taken = await service.billing.ingest(
      organizationId,
      billingEventSchema.parse(await input.readJsonBody())
    )
    return send(taken.status === "error" ? 500 : 200, { ok: taken.status !== "error", ...taken })
  }
  // Who is signed in to the company's platform, with the facts it chose to send about them.
  const person = path.match(/^\/identify\/(mbk_[0-9a-f]{24})$/)
  if (method === "POST" && person) {
    if (!service?.customerData) return send(503, unavailable)
    if (!(await input.limit("business_identify", 120, 60_000))) {
      return send(429, { code: "BUSINESS_RATE_LIMITED", message: "Too many requests." })
    }
    const kept = await service.customerData.identify(
      person[1],
      ticketSubmitSchema.parse(await input.readJsonBody())
    )
    return send(kept ? 200 : 404, kept ? { ok: true } : { code: "BUSINESS_KEY_UNKNOWN" })
  }
  return false
}

// Which part each group of routes belongs to (subscriptions/entitlements.ts). Since one platform
// (27 December 2026): businessSales and crmPro come with the CRM app, businessAgent and
// businessSupport with the WhatsApp app's AI package, businessAds with the Ad Campaigns app. A
// group that serves two parts opens with either. Every route is listed: nothing is open to an
// account without one of its parts.
const PART_OF: Array<[string, BusinessPart | BusinessPart[]]> = [
  ["/inbox", "businessAgent"],
  ["/chat-flows", "businessAgent"],
  ["/tickets", "businessSupport"],
  ["/data-sources", "businessSupport"],
  ["/knowledge", "businessAgent"],
  ["/store-messages", "businessAgent"],
  ["/automations", ["crmPro", "businessSupport"]],
  ["/team", ["businessSales", "businessSupport", "businessAgent"]],
  ["/setup", ["businessSales", "businessSupport", "businessAds", "businessAgent"]],
  ["/leads", "businessSales"],
  ["/pipeline", "businessSales"],
  ["/deals", "businessSales"],
  ["/customers", "businessSales"],
  ["/agenda", "businessSales"],
  ["/import", "businessSales"],
  ["/meta-leads", "businessSales"],
  ["/activities", "businessSales"],
  ["/crm", "businessSales"],
  ["/sample", "businessSales"],
  ["/crm-interest", "businessSales"],
  ["/invoices", "businessSales"],
  ["/quotes", "businessSales"],
  ["/insights", "crmPro"],
  ["/subscriptions", "crmPro"],
  ["/plans", "crmPro"],
  ["/payments", "crmPro"],
  ["/overview", ["businessSales", "businessAds", "businessAgent"]],
  ["/campaigns", "businessAds"],
  ["/timeline", "businessAds"],
  ["/search", "businessAds"],
  ["/reports", ["crmPro", "businessAds"]],
  ["/goals", ["businessSales", "businessAds"]],
]

// Every /v1/business/* route. The subscription is checked before this (app-access.ts: it comes
// with the Ad Campaigns app); here it is the person's own permission -- campaigns:view to read,
// campaigns:manage to import, add, change or remove.
export async function handleBusinessRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: BusinessService | null
  search: BusinessSearchService | null
  subscriptions: BusinessSubscriptionsService | null
  // Where this server is reached from outside, for the website script's address.
  publicOrigin: string
  send: (status: number, body: unknown) => void
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/business/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  // Read with the customers' or the campaigns' permission, change with their edit permission
  // (the roles a store has, and the ones an account that was Madar Business has).
  const has = (permission: string) => (actor.modulePermissions as string[]).includes(permission)
  if (!has("customers:view") && !has("campaigns:view")) throw ERRORS.forbidden()
  const requireManage = () => {
    if (!has("customers:edit") && !has("campaigns:manage")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  const path = url.pathname.slice("/v1/business".length)
  const body = () => input.readJsonBody()
  // Each group of routes opens with the package or the module it belongs to.
  const part = PART_OF.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))
  if (!part) return send(404, { code: "NOT_FOUND", message: "Not found." })
  await service.requirePlan(org, part[1])

  // The company's own Google Search Console.
  if (path.startsWith("/search")) {
    const search = input.search
    if (!search) return send(503, unavailable)
    if (method === "GET" && path === "/search/status") return send(200, await search.status(org))
    if (method === "GET" && path === "/search/report") {
      return send(200, await search.report(org, businessSearchReportSchema.parse(query(url))))
    }
    requireManage()
    if (method === "POST" && path === "/search/connect") {
      return send(200, await search.start(org, actor.userId))
    }
    if (method === "POST" && path === "/search/site") {
      const { siteUrl } = businessSearchSiteSchema.parse(await body())
      return send(200, await search.pickSite(org, siteUrl))
    }
    if (method === "DELETE" && path === "/search/connection") {
      return send(200, await search.disconnect(org))
    }
    if (method === "POST" && path === "/search/keywords") {
      const { keywords } = businessSearchKeywordsSchema.parse(await body())
      return send(200, await search.addKeywords(org, keywords))
    }
    const keyword = path.match(new RegExp(`^/search/keywords/${UUID}$`))
    if (method === "DELETE" && keyword) {
      return send(200, await search.removeKeyword(org, keyword[1]))
    }
    return false
  }

  if (method === "GET" && path === "/setup") {
    const setup = await service.setup(actor)
    return send(200, {
      ...setup,
      scriptUrl: `${input.publicOrigin}/v1/public/business/capture.js`,
      captureUrl: `${input.publicOrigin}/v1/public/business/leads/${setup.captureKey}`,
    })
  }
  if (method === "GET" && path === "/overview") {
    return send(200, await service.overview(actor, businessRangeSchema.parse(query(url))))
  }
  if (method === "GET" && path === "/timeline") {
    return send(200, await service.timeline(actor, businessTimelineSchema.parse(query(url))))
  }
  if (method === "GET" && path === "/campaigns/breakdown") {
    return send(200, await service.breakdown(actor, businessBreakdownSchema.parse(query(url))))
  }
  if (method === "GET" && path === "/campaigns") {
    return send(200, await service.campaigns(actor, businessRangeSchema.parse(query(url))))
  }

  // The company's CRM: Madar's own, or one outside it that Madar reads (crm/service.ts).
  if (path === "/crm" || path.startsWith("/crm/")) {
    const crm = service.crm
    if (!crm) return send(503, unavailable)
    if (method === "GET" && path === "/crm") return send(200, await crm.status(org))
    requireManage()
    if (method === "POST" && path === "/crm/connect") {
      const { provider } = businessCrmConnectSchema.parse(await body())
      // An outside CRM (Zoho, HubSpot) comes with the CRM app's الاحترافية package.
      await service.requirePlan(org, "crmPro")
      return send(200, await crm.start(org, actor.userId, provider, input.publicOrigin))
    }
    if (method === "POST" && path === "/crm/madar") return send(200, await crm.useMadar(org))
    if (method === "POST" && path === "/crm/sync") {
      const result = await crm.sync(org)
      return send(200, { result, ...(await crm.status(org)) })
    }
    if (method === "POST" && path === "/crm/stages") {
      return send(200, await crm.saveStages(org, await body()))
    }
  }

  // Customers: the companies behind the deals, each with everything that happened with it.
  if (path === "/customers") {
    if (method === "GET") {
      return send(
        200,
        await service.customers.list(org, businessCustomerListSchema.parse(query(url)))
      )
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.customers.create(org, businessCustomerCreateSchema.parse(await body()))
      )
    }
  }
  if (method === "GET" && path === "/customers/parents") {
    const id = url.searchParams.get("for")
    return send(200, await service.customers.parentChoices(org, id))
  }
  const customer = path.match(new RegExp(`^/customers/${UUID}(/activities)?$`))
  if (customer) {
    const [, id, activities] = customer
    if (activities && method === "POST") {
      requireManage()
      return send(
        201,
        await service.customers.addActivity(
          org,
          id,
          businessActivitySchema.parse(await body()),
          actor.userId
        )
      )
    }
    if (!activities && method === "GET") return send(200, await service.customers.detail(org, id))
    if (!activities && method === "PATCH") {
      requireManage()
      return send(
        200,
        await service.customers.patch(org, id, businessCustomerPatchSchema.parse(await body()))
      )
    }
  }
  // Automations: when this happens, do these steps (business/automation.ts).
  if (path === "/automations" || path.startsWith("/automations/")) {
    const automations = service.automations
    if (!automations) return send(503, unavailable)
    if (path === "/automations" && method === "GET") return send(200, await automations.list(org))
    if (path === "/automations/options" && method === "GET") {
      return send(200, await automations.options(org))
    }
    if (path === "/automations" && method === "POST") {
      requireManage()
      return send(201, await automations.create(org, automationInputSchema.parse(await body())))
    }
    const one = path.match(new RegExp(`^/automations/${UUID}(/enabled)?$`))
    if (one) {
      const [, id, action] = one
      if (!action && method === "GET") return send(200, await automations.get(org, id))
      requireManage()
      if (!action && method === "PUT") {
        return send(
          200,
          await automations.update(org, id, automationInputSchema.parse(await body()))
        )
      }
      if (!action && method === "DELETE") return send(200, await automations.remove(org, id))
      if (action && method === "PUT") {
        const { enabled } = automationEnabledSchema.parse(await body())
        return send(200, await automations.setEnabled(org, id, enabled))
      }
    }
  }
  // What is due: meetings to come and tasks not done, across every lead and customer.
  if (method === "GET" && path === "/agenda") {
    return send(200, await service.customers.agenda(org))
  }
  const activity = path.match(new RegExp(`^/activities/${UUID}$`))
  if (activity && method === "PATCH") {
    requireManage()
    const { done } = businessActivityDoneSchema.parse(await body())
    return send(200, await service.customers.setActivityDone(org, activity[1], done))
  }
  if (activity && method === "DELETE") {
    requireManage()
    return send(200, await service.customers.removeActivity(org, activity[1]))
  }
  // The quotations read from the company's CRM.
  if (method === "GET" && path === "/quotes") {
    return send(200, await service.customers.quotes(org, businessQuoteListSchema.parse(query(url))))
  }

  // Leads from Meta's instant forms: where it stands, and "read now".
  if (path === "/meta-leads" || path === "/meta-leads/sync") {
    if (!service.metaLeads) return send(503, unavailable)
    if (method === "GET" && path === "/meta-leads") {
      return send(200, await service.metaLeads.status(org))
    }
    if (method === "POST" && path === "/meta-leads/sync") {
      requireManage()
      const result = await service.metaLeads.sync(org)
      return send(200, { ...result, ...(await service.metaLeads.status(org)) })
    }
  }

  // The sales team: everyone's numbers, one person in detail, and the names in use.
  if (method === "GET" && path === "/team") {
    return send(200, await service.teamReport(org, businessRangeSchema.parse(query(url))))
  }
  if (method === "GET" && path === "/team/member") {
    return send(200, await service.teamMember(org, businessTeamMemberSchema.parse(query(url))))
  }
  // The conversations inbox: the company's WhatsApp chats, and the AI that answers in them.
  if (path === "/inbox" || path.startsWith("/inbox/")) {
    const inbox = service.inbox
    if (!inbox) return send(503, unavailable)
    if (path === "/inbox" && method === "GET") {
      const filter = url.searchParams.get("filter")
      const channel = url.searchParams.get("channel")
      return send(
        200,
        await inbox.list(
          org,
          filter === "waiting" || filter === "unread" ? filter : "all",
          channel === "whatsapp" || channel === "messenger" || channel === "instagram"
            ? channel
            : null
        )
      )
    }
    // An employee starts a flow in a conversation, or ends the one running there.
    const flowIn = path.match(new RegExp(`^/inbox/${UUID}/flow$`))
    if (flowIn && service.chatFlows) {
      requireManage()
      if (method === "POST") {
        const { flowId } = flowStartSchema.parse(await body())
        await service.chatFlows.start(org, flowIn[1], flowId)
        return send(200, await inbox.thread(org, flowIn[1]))
      }
      if (method === "DELETE") {
        await service.chatFlows.stop(org, flowIn[1])
        return send(200, await inbox.thread(org, flowIn[1]))
      }
    }
    // The code that proves a customer's number: its template goes to Meta for approval.
    if (path === "/inbox/settings/code-template" && method === "POST") {
      requireManage()
      return send(200, await inbox.submitCodeTemplate(org))
    }
    // The assistant answers a made-up conversation from its settings page (nothing is sent).
    if (path === "/inbox/assistant/test" && method === "POST") {
      requireManage()
      return send(200, await inbox.tryOut(org, assistantTestSchema.parse(await body())))
    }
    if (path === "/inbox/settings") {
      if (method === "GET") return send(200, await inbox.settings(org))
      if (method === "PUT") {
        requireManage()
        const settings = inboxSettingsSchema.parse(await body())
        // The AI answers customers in the top package only; turning it off is always allowed.
        if (settings.enabled) await service.requirePlan(org, "businessAi")
        return send(200, await inbox.saveSettings(org, settings, actor.userId))
      }
    }
    // The company's Facebook Page and Instagram account, for Messenger and Instagram messages.
    if (path === "/inbox/social" || path.startsWith("/inbox/social/")) {
      const social = service.social
      if (!social) return send(503, unavailable)
      if (path === "/inbox/social" && method === "GET") return send(200, await social.status(org))
      requireManage()
      if (path === "/inbox/social/start" && method === "POST") {
        return send(200, { url: await social.start(org, actor.userId) })
      }
      if (path === "/inbox/social/choose" && method === "POST") {
        const { pageId } = inboxSocialChooseSchema.parse(await body())
        return send(200, await social.choose(org, pageId, actor.userId))
      }
      if (path === "/inbox/social" && method === "DELETE") {
        return send(200, await social.disconnect(org))
      }
    }
    // The picture or file of one message.
    const file = path.match(new RegExp(`^/inbox/${UUID}/media/${UUID}$`))
    if (file && method === "GET") {
      return send(200, await inbox.mediaOf(org, file[1], file[2]))
    }
    // A person on the team says this conversation is a support matter.
    const toTicket = path.match(new RegExp(`^/inbox/${UUID}/ticket$`))
    if (toTicket && method === "POST") {
      if (!service.tickets) return send(503, unavailable)
      requireManage()
      return send(201, await service.tickets.openForConversation(org, toTicket[1], actor.userId))
    }
    const chat = path.match(new RegExp(`^/inbox/${UUID}(/reply|/attach|/ai|/lead)?$`))
    if (chat) {
      const [, id, action] = chat
      if (!action && method === "GET") return send(200, await inbox.thread(org, id))
      if (action === "/reply" && method === "POST") {
        requireManage()
        const { text } = inboxReplySchema.parse(await body())
        return send(201, await inbox.reply(org, id, text, actor.userId))
      }
      if (action === "/attach" && method === "POST") {
        requireManage()
        return send(
          201,
          await inbox.attach(org, id, inboxAttachSchema.parse(await body()), actor.userId)
        )
      }
      if (action === "/lead" && method === "POST") {
        requireManage()
        return send(200, await inbox.addLead(org, id))
      }
      if (action === "/ai" && method === "POST") {
        requireManage()
        const { on } = inboxAiSchema.parse(await body())
        if (on) await service.requirePlan(org, "businessAi")
        return send(200, await inbox.setAi(org, id, on))
      }
    }
  }

  // التذاكر: customer support. What came in by chat, the website, the platform or by hand.
  if (path === "/tickets" || path.startsWith("/tickets/")) {
    const tickets = service.tickets
    if (!tickets) return send(503, unavailable)
    if (path === "/tickets" && method === "GET") {
      return send(200, await tickets.list(org, ticketListSchema.parse(query(url))))
    }
    if (path === "/tickets" && method === "POST") {
      requireManage()
      return send(
        201,
        await tickets.create(org, ticketCreateSchema.parse(await body()), actor.userId)
      )
    }
    if (path === "/tickets/alerts" && method === "GET") {
      return send(200, await tickets.fresh(org))
    }
    if (path === "/tickets/settings") {
      if (method === "GET") {
        const setup = await service.setup(actor)
        return send(200, {
          ...(await tickets.settings(org)),
          // What the company's website and platform send tickets with.
          scriptUrl: `${input.publicOrigin}/v1/public/business/capture.js`,
          ticketUrl: `${input.publicOrigin}/v1/public/business/tickets/${setup.captureKey}`,
          captureKey: setup.captureKey,
        })
      }
      if (method === "PUT") {
        requireManage()
        return send(200, await tickets.saveSettings(org, ticketSettingsSchema.parse(await body())))
      }
    }
    const one = path.match(new RegExp(`^/tickets/${UUID}(/reply|/notes)?$`))
    if (one) {
      const [, id, action] = one
      if (!action && method === "GET") return send(200, await tickets.get(org, id))
      requireManage()
      if (!action && method === "PATCH") {
        return send(
          200,
          await tickets.patch(org, id, ticketPatchSchema.parse(await body()), actor.userId)
        )
      }
      if (action === "/reply" && method === "POST") {
        const { text } = ticketTextSchema.parse(await body())
        return send(201, await tickets.reply(org, id, text, actor.userId))
      }
      if (action === "/notes" && method === "POST") {
        const { text } = ticketTextSchema.parse(await body())
        return send(201, await tickets.note(org, id, text, actor.userId))
      }
    }
    return false
  }

  // تحليل العملاء المحتملين: every potential customer by priority, and the run that has the
  // model read what changed (the model's part is in the top package).
  if (path === "/insights" && method === "GET") {
    if (!service.insights) return send(503, unavailable)
    return send(200, {
      ...(await service.insights.report(org)),
      aiInPlan: await service.planAllows(org, "crmPro"),
    })
  }
  if (path === "/insights/run" && method === "POST") {
    if (!service.insights) return send(503, unavailable)
    requireManage()
    await service.requirePlan(org, "crmPro")
    return send(200, await service.insights.start(org))
  }

  // The ready reports: the list of them, and one for a period.
  if (method === "GET" && path === "/reports") {
    return send(200, { items: service.reports.list() })
  }
  const report = path.match(/^\/reports\/([a-z-]{3,40})$/)
  if (method === "GET" && report) {
    return send(
      200,
      await service.reports.run(org, report[1], businessRangeSchema.parse(query(url)))
    )
  }
  if (method === "GET" && path === "/team/names") {
    return send(200, { items: await service.team.names(org) })
  }

  if (path === "/leads") {
    if (method === "GET") {
      return send(200, await service.listLeads(org, businessLeadListSchema.parse(query(url))))
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.createLead(org, businessLeadCreateSchema.parse(await body())))
    }
  }
  if (path === "/leads/delete" && method === "POST") {
    requireManage()
    const { ids } = businessLeadBulkDeleteSchema.parse(await body())
    return send(200, await service.deleteLeads(org, ids))
  }
  const leadActivity = path.match(new RegExp(`^/leads/${UUID}/activities$`))
  if (leadActivity && method === "POST") {
    requireManage()
    await service.customers.addLeadActivity(
      org,
      leadActivity[1],
      businessActivitySchema.parse(await body()),
      actor.userId
    )
    return send(201, await service.lead(org, leadActivity[1]))
  }
  const lead = path.match(new RegExp(`^/leads/${UUID}$`))
  if (lead) {
    if (method === "GET") {
      const detail = (await service.lead(org, lead[1])) as Record<string, unknown>
      const who = (detail.lead ?? detail) as { phone?: string | null; email?: string | null }
      return send(200, {
        ...detail,
        // What the company's own platform last said about this person (`platform` is already
        // the ad platform the lead came from).
        platformData:
          (await service.customerData
            ?.platformProfile(org, who.phone ?? null, who.email ?? null)
            .catch(() => null)) ?? null,
      })
    }
    requireManage()
    if (method === "PATCH") {
      return send(
        200,
        await service.patchLead(org, lead[1], businessLeadPatchSchema.parse(await body()))
      )
    }
    if (method === "DELETE") return send(200, await service.deleteLead(org, lead[1]))
  }

  if (path === "/deals") {
    if (method === "GET") {
      return send(200, await service.listDeals(org, businessDealListSchema.parse(query(url))))
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.createDeal(org, businessDealCreateSchema.parse(await body())))
    }
  }
  // The company's own pipeline stages (Madar's own CRM).
  if (path === "/pipeline/stages") {
    if (method === "GET") {
      await service.pipeline.settle(org)
      return send(200, { items: (await service.pipeline.stages(org)).map(stageView) })
    }
    if (method === "PUT") {
      requireManage()
      const { stages } = businessPipelineStagesSchema.parse(await body())
      return send(200, { items: (await service.pipeline.save(org, stages)).map(stageView) })
    }
  }
  // The company's own potential-customer stages (Madar's own CRM).
  if (path === "/leads/stages") {
    if (method === "GET") {
      return send(200, { items: (await service.leadStages.stages(org)).map(leadStageView) })
    }
    if (method === "PUT") {
      requireManage()
      const { stages } = businessPipelineStagesSchema.parse(await body())
      return send(200, { items: (await service.leadStages.save(org, stages)).map(leadStageView) })
    }
  }
  // A deal put in the pipeline by mistake: its person is a potential customer again.
  const dealBack = path.match(new RegExp(`^/deals/${UUID}/return$`))
  if (dealBack && method === "POST") {
    requireManage()
    return send(200, await service.returnToLeads(org, dealBack[1]))
  }
  const deal = path.match(new RegExp(`^/deals/${UUID}$`))
  if (deal && method === "PATCH") {
    requireManage()
    return send(
      200,
      await service.patchDeal(org, deal[1], businessDealPatchSchema.parse(await body()))
    )
  }

  if (method === "GET" && path === "/invoices") {
    return send(200, await service.listInvoices(org, businessInvoiceListSchema.parse(query(url))))
  }

  if (method === "POST" && path === "/import") {
    requireManage()
    const sheet = businessImportSchema.parse(await body())
    if (sheet.kind === "subscriptions") {
      if (!input.subscriptions) return send(503, unavailable)
      return send(200, await input.subscriptions.importRows(org, sheet.rows))
    }
    return send(200, await service.importRows(org, sheet))
  }

  // مسارات المحادثة: the paths the company draws for its conversations.
  const chatFlows = service.chatFlows
  if (path === "/chat-flows" || path.startsWith("/chat-flows/")) {
    if (!chatFlows) return send(503, unavailable)
    if (method === "GET" && path === "/chat-flows") return send(200, await chatFlows.list(org))
    const oneFlow = path.match(new RegExp(`^/chat-flows/${UUID}(/enabled)?$`))
    if (method === "GET" && oneFlow && !oneFlow[2]) {
      return send(200, await chatFlows.get(org, oneFlow[1]))
    }
    requireManage()
    if (method === "POST" && path === "/chat-flows") {
      return send(201, await chatFlows.create(org, flowInputSchema.parse(await body())))
    }
    if (oneFlow) {
      if (oneFlow[2] && method === "PUT") {
        const { enabled } = flowEnabledSchema.parse(await body())
        return send(200, await chatFlows.setEnabled(org, oneFlow[1], enabled))
      }
      if (!oneFlow[2] && method === "PUT") {
        return send(
          200,
          await chatFlows.update(org, oneFlow[1], flowInputSchema.parse(await body()))
        )
      }
      if (!oneFlow[2] && method === "DELETE") {
        return send(200, await chatFlows.remove(org, oneFlow[1]))
      }
    }
    return false
  }
  // رسائل المتجر التلقائية: order updates and cart reminders from the store's own number, and
  // what the assistant earned.
  const storeMessages = service.storeMessages
  if (path === "/store-messages" || path.startsWith("/store-messages/")) {
    if (!storeMessages) return send(503, unavailable)
    if (method === "GET" && path === "/store-messages") {
      return send(200, await storeMessages.settings(org))
    }
    if (method === "GET" && path === "/store-messages/results") {
      const days = Number(url.searchParams.get("days") ?? "30")
      return send(200, await storeMessages.results(org, Number.isFinite(days) ? days : 30))
    }
    const one = path.match(/^\/store-messages\/([a-z_]+)(\/template)?$/)
    if (one && isStoreMessageKind(one[1])) {
      requireManage()
      if (one[2] && method === "POST") {
        return send(200, await storeMessages.submitTemplate(org, one[1]))
      }
      if (!one[2] && method === "PUT") {
        return send(
          200,
          await storeMessages.save(
            org,
            one[1],
            storeMessageSaveSchema.parse(await body()),
            actor.userId
          )
        )
      }
    }
    return false
  }
  // معرفة المساعد: what the chat assistant learns from (its website, files, notes, answers),
  // and the questions it could not answer.
  const knowledge = service.knowledge
  if (path === "/knowledge" || path.startsWith("/knowledge/")) {
    if (!knowledge) return send(503, unavailable)
    if (method === "GET" && path === "/knowledge") return send(200, await knowledge.list(org))
    if (method === "GET" && path === "/knowledge/gaps") return send(200, await knowledge.gaps(org))
    const source = path.match(new RegExp(`^/knowledge/${UUID}(/refresh)?$`))
    if (source && !source[2] && method === "GET") {
      return send(200, await knowledge.one(org, source[1]))
    }
    requireManage()
    if (method === "POST" && path === "/knowledge/text") {
      return send(
        201,
        await knowledge.addText(org, knowledgeTextSchema.parse(await body()), actor.userId)
      )
    }
    if (method === "POST" && path === "/knowledge/qa") {
      return send(
        201,
        await knowledge.addQa(org, knowledgeQaSchema.parse(await body()), actor.userId)
      )
    }
    if (method === "POST" && path === "/knowledge/website") {
      return send(
        201,
        await knowledge.addWebsite(org, knowledgeWebsiteSchema.parse(await body()), actor.userId)
      )
    }
    if (method === "POST" && path === "/knowledge/file") {
      return send(
        201,
        await knowledge.addFile(org, knowledgeFileSchema.parse(await body()), actor.userId)
      )
    }
    const gap = path.match(new RegExp(`^/knowledge/gaps/${UUID}/dismiss$`))
    if (gap && method === "POST") {
      await knowledge.dismissGap(org, gap[1])
      return send(200, await knowledge.gaps(org))
    }
    if (source) {
      if (source[2] && method === "POST") return send(200, await knowledge.refresh(org, source[1]))
      if (!source[2] && method === "PATCH") {
        return send(
          200,
          await knowledge.update(org, source[1], knowledgePatchSchema.parse(await body()))
        )
      }
      if (!source[2] && method === "DELETE") {
        await knowledge.remove(org, source[1])
        return send(200, await knowledge.list(org))
      }
    }
    return false
  }
  // مصادر البيانات: the addresses on the company's own system that flows and the AI ask.
  const dataSources = service.dataSources
  if (path === "/data-sources" || path.startsWith("/data-sources/")) {
    if (!dataSources) return send(503, unavailable)
    if (method === "GET" && path === "/data-sources") {
      // With the store's own, built in (whatsapp/store-assistant.ts): its products, an order,
      // free times. Read only; a flow's «جلب بيانات» step picks from both.
      const builtIn = service.storeAssistant ? await service.storeAssistant.sources(org) : []
      return send(200, {
        ...(await dataSources.list(org)),
        builtIn: builtIn.map((source) => ({
          id: source.id,
          name: source.name,
          purpose: source.purpose,
          method: "GET",
          url: "",
          hasSecret: false,
          inputs: source.inputs,
          fields: source.fields,
          aiEnabled: true,
          knownOnly: source.knownOnly,
          enabled: true,
          lastOutcome: null,
          lastDetail: null,
          lastAt: null,
        })),
      })
    }
    requireManage()
    if (method === "POST" && path === "/data-sources") {
      return send(201, await dataSources.create(org, dataSourceInputSchema.parse(await body())))
    }
    const oneSource = path.match(new RegExp(`^/data-sources/${UUID}(/test)?$`))
    if (oneSource) {
      if (oneSource[2] && method === "POST") {
        const { values } = dataSourceTestSchema.parse(await body())
        return send(200, await dataSources.test(org, oneSource[1], values))
      }
      if (!oneSource[2] && method === "PUT") {
        return send(
          200,
          await dataSources.update(org, oneSource[1], dataSourceInputSchema.parse(await body()))
        )
      }
      if (!oneSource[2] && method === "DELETE") {
        return send(200, await dataSources.remove(org, oneSource[1]))
      }
    }
    return false
  }
  // المدفوعات: what was paid, what is coming, and the settings of the billing address.
  const billing = service.billing
  if (billing && (path === "/payments" || path.startsWith("/payments/"))) {
    if (method === "GET" && path === "/payments") return send(200, await billing.overview(org))
    if (path === "/payments/settings") {
      if (method === "GET") {
        return send(200, {
          ...(await billing.settings(org)),
          billingUrl: `${input.publicOrigin}/v1/public/business/billing/`,
        })
      }
      requireManage()
      if (method === "PUT") {
        return send(200, await billing.saveSettings(org, billingSettingsSchema.parse(await body())))
      }
    }
    requireManage()
    if (method === "POST" && path === "/payments/settings/key") {
      return send(200, await billing.newKey(org))
    }
    if (method === "POST" && path === "/payments") {
      return send(
        201,
        await billing.record(org, paymentRecordSchema.parse(await body()), actor.userId)
      )
    }
    const judged = path.match(new RegExp(`^/payments/${UUID}/(approve|reject)$`))
    if (method === "POST" && judged) {
      return send(
        200,
        judged[2] === "approve"
          ? await billing.approve(org, judged[1], actor.userId)
          : await billing.reject(org, judged[1], actor.userId)
      )
    }
    const refund = path.match(new RegExp(`^/payments/${UUID}/refund$`))
    if (method === "POST" && refund) return send(200, await billing.refund(org, refund[1]))
    const held = path.match(new RegExp(`^/payments/events/${UUID}/dismiss$`))
    if (method === "POST" && held) return send(200, await billing.dismiss(org, held[1]))
  }
  // The subscriptions the company sells to its own customers.
  if (path.startsWith("/subscriptions") || path.startsWith("/plans")) {
    const subscriptions = input.subscriptions
    if (!subscriptions) return send(503, unavailable)
    if (method === "GET" && path === "/subscriptions/overview") {
      return send(200, await subscriptions.overview(org))
    }
    if (method === "GET" && path === "/subscriptions") {
      return send(
        200,
        await subscriptions.list(org, businessSubscriptionListSchema.parse(query(url)))
      )
    }
    if (method === "GET" && path === "/plans") return send(200, await subscriptions.plans(org))
    requireManage()
    if (method === "POST" && path === "/subscriptions") {
      return send(
        201,
        await subscriptions.create(org, businessSubscriptionCreateSchema.parse(await body()))
      )
    }
    const one = path.match(new RegExp(`^/subscriptions/${UUID}$`))
    if (one && method === "PATCH") {
      return send(
        200,
        await subscriptions.update(org, one[1], businessSubscriptionPatchSchema.parse(await body()))
      )
    }
    if (one && method === "DELETE") return send(200, await subscriptions.remove(org, one[1]))
    if (method === "POST" && path === "/plans") {
      return send(200, await subscriptions.savePlan(org, businessPlanSchema.parse(await body())))
    }
    const plan = path.match(new RegExp(`^/plans/${UUID}$`))
    if (plan && method === "DELETE") return send(200, await subscriptions.removePlan(org, plan[1]))
    return false
  }
  if (path === "/sample") {
    requireManage()
    if (method === "POST") return send(200, await service.loadSample(actor))
    if (method === "DELETE") return send(200, await service.clearSample(org))
  }
  if (method === "POST" && path === "/crm-interest") {
    requireManage()
    const { crm, interested } = businessCrmInterestSchema.parse(await body())
    return send(200, await service.setCrmInterest(org, crm, interested))
  }
  return false
}
