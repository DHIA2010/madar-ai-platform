import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  inboxAiSchema,
  inboxAttachSchema,
  inboxReplySchema,
  inboxSettingsSchema,
} from "../../business/inbox"
import {
  type FlowInput,
  flowEnabledSchema,
  flowInputSchema,
  flowStartSchema,
} from "../../business/chat-flows"
import type { BusinessService } from "../../business/service"

type Send = (status: number, body: unknown) => void

const UUID = "([0-9a-f-]{36})"
const unavailable = { code: "WHATSAPP_UNAVAILABLE", message: "WhatsApp is unavailable." }

// A Madar One store has no tickets and no sales pipeline: a flow there cannot open either.
function storeFlow(input: FlowInput): FlowInput {
  const closed = input.steps.find((step) => step.type === "ticket" || step.type === "lead")
  if (closed) {
    throw ERRORS.conflict(
      "WHATSAPP_FLOW_STEP",
      "Tickets and potential customers are Madar Business steps."
    )
  }
  return input
}

// The WhatsApp messaging app's AI package (Madar One): the store's WhatsApp conversations, the
// AI that answers in them from the store's orders, products and bookings, and the conversation
// flows. The same engine as Madar Business's inbox (business/inbox.ts), under /v1/whatsapp/ai
// with the store's own permissions: customers:view to read, customers:edit to answer or change.
export async function handleWhatsAppAiRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: BusinessService | null
  // Refuses a store without the AI package.
  requireAi: ((organizationId: string) => Promise<void>) | null
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/whatsapp/ai/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  const inbox = service?.inbox
  if (!service || !inbox || !input.requireAi) return send(503, unavailable)
  const has = (permission: string) => (actor.modulePermissions as string[]).includes(permission)
  if (!has("customers:view")) throw ERRORS.forbidden()
  const requireEdit = () => {
    if (!has("customers:edit")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  // Madar Business has its own addresses for all this (business-routes.ts).
  if (await service.isBusinessEdition(org)) throw ERRORS.forbidden()
  await input.requireAi(org)
  const path = url.pathname.slice("/v1/whatsapp/ai".length)
  const body = () => input.readJsonBody()

  if (path === "/inbox" || path.startsWith("/inbox/")) {
    if (path === "/inbox" && method === "GET") {
      const filter = url.searchParams.get("filter")
      return send(
        200,
        await inbox.list(org, filter === "waiting" || filter === "unread" ? filter : "all", null)
      )
    }
    const flowIn = path.match(new RegExp(`^/inbox/${UUID}/flow$`))
    if (flowIn && service.chatFlows) {
      requireEdit()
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
    if (path === "/inbox/settings/code-template" && method === "POST") {
      requireEdit()
      return send(200, await inbox.submitCodeTemplate(org))
    }
    if (path === "/inbox/settings") {
      if (method === "GET") return send(200, await inbox.settings(org))
      if (method === "PUT") {
        requireEdit()
        return send(
          200,
          await inbox.saveSettings(org, inboxSettingsSchema.parse(await body()), actor.userId)
        )
      }
    }
    const file = path.match(new RegExp(`^/inbox/${UUID}/media/${UUID}$`))
    if (file && method === "GET") return send(200, await inbox.mediaOf(org, file[1], file[2]))
    const chat = path.match(new RegExp(`^/inbox/${UUID}(/reply|/attach|/ai)?$`))
    if (chat) {
      const [, id, action] = chat
      if (!action && method === "GET") return send(200, await inbox.thread(org, id))
      requireEdit()
      if (action === "/reply" && method === "POST") {
        const { text } = inboxReplySchema.parse(await body())
        return send(201, await inbox.reply(org, id, text, actor.userId))
      }
      if (action === "/attach" && method === "POST") {
        return send(
          201,
          await inbox.attach(org, id, inboxAttachSchema.parse(await body()), actor.userId)
        )
      }
      if (action === "/ai" && method === "POST") {
        const { on } = inboxAiSchema.parse(await body())
        return send(200, await inbox.setAi(org, id, on))
      }
    }
    return false
  }

  const chatFlows = service.chatFlows
  if (path === "/chat-flows" || path.startsWith("/chat-flows/")) {
    if (!chatFlows) return send(503, unavailable)
    if (method === "GET" && path === "/chat-flows") return send(200, await chatFlows.list(org))
    const oneFlow = path.match(new RegExp(`^/chat-flows/${UUID}(/enabled)?$`))
    if (method === "GET" && oneFlow && !oneFlow[2]) {
      return send(200, await chatFlows.get(org, oneFlow[1]))
    }
    requireEdit()
    if (method === "POST" && path === "/chat-flows") {
      return send(201, await chatFlows.create(org, storeFlow(flowInputSchema.parse(await body()))))
    }
    if (oneFlow) {
      if (oneFlow[2] && method === "PUT") {
        const { enabled } = flowEnabledSchema.parse(await body())
        return send(200, await chatFlows.setEnabled(org, oneFlow[1], enabled))
      }
      if (!oneFlow[2] && method === "PUT") {
        return send(
          200,
          await chatFlows.update(org, oneFlow[1], storeFlow(flowInputSchema.parse(await body())))
        )
      }
      if (!oneFlow[2] && method === "DELETE") {
        return send(200, await chatFlows.remove(org, oneFlow[1]))
      }
    }
    return false
  }

  // What a flow's «جلب بيانات» step can ask in a store: its products, an order, free times. Built
  // in (whatsapp/store-assistant.ts), shaped like Madar Business's own data sources.
  if (method === "GET" && path === "/data-sources") {
    const sources = service.storeAssistant ? await service.storeAssistant.sources(org) : []
    return send(200, {
      items: sources.map((source) => ({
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
  return false
}
