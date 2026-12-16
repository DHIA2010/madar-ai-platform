import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  repairApproveSchema,
  repairCollectSchema,
  repairMessageSchema,
  repairPartSchema,
  repairQuoteSchema,
  repairSettingsSchema,
  repairStatusSchema,
  repairTicketPatchSchema,
  repairTicketSchema,
  repairUnrepairedSchema,
} from "../../repair/schemas"
import { REPAIR_STATUSES, type RepairService, type RepairStatus } from "../../repair/service"

type Send = (status: number, body: unknown) => void

const STATUS_FILTERS: string[] = [...REPAIR_STATUSES, "open", "unclaimed", "late"]

// Every /v1/repair/* route (the Device repair plugin). The POS subscription is checked before
// this is reached (subscriptions/app-access.ts); here the plugin must be switched on, and the
// person's own cashier permission decides: pos:view to see, pos:manage to change anything.
export async function handleRepairRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: RepairService | null
  isEnabled: (organizationId: string) => Promise<boolean>
  // The branch's enabled payment methods (money only), for taking payments in the app.
  listPaymentMethods: (
    organizationId: string,
    workspaceId: string | null
  ) => Promise<Array<{ code: string; name: string; kind: string }>>
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/repair/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, { code: "REPAIR_UNAVAILABLE", message: "Repair is unavailable." })
  if (!(await input.isEnabled(actor.organizationId))) {
    return send(403, {
      code: "REPAIR_PLUGIN_OFF",
      message: "The Device repair plugin is switched off for this account.",
    })
  }
  const requireView = () => {
    if (
      !actor.modulePermissions.includes("pos:view") &&
      !actor.modulePermissions.includes("pos:manage")
    ) {
      throw ERRORS.forbidden()
    }
  }
  const requireManage = () => {
    if (!actor.modulePermissions.includes("pos:manage")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  const who = actor.userId
  const path = url.pathname.slice("/v1/repair".length)
  const body = () => input.readJsonBody()
  const query = (key: string) => url.searchParams.get(key)

  if (path === "/settings") {
    // With what sending the messages on their own needs, for the page to say what is missing.
    if (method === "GET") {
      requireView()
      return send(200, {
        ...(await service.getSettings(org)),
        autoSend: await service.messagingStatus(org),
      })
    }
    if (method === "PUT") {
      requireManage()
      const saved = await service.updateSettings(org, repairSettingsSchema.parse(await body()))
      return send(200, { ...saved, autoSend: await service.messagingStatus(org) })
    }
  }

  // The technicians to pick from, and how a payment can be taken.
  if (path === "/staff" && method === "GET") {
    requireView()
    return send(200, { items: await service.listStaff(org, actor.workspaceId ?? null) })
  }
  // The business's customers, to pick the ticket's customer at intake.
  if (path === "/customers" && method === "GET") {
    requireView()
    return send(200, { items: await service.searchCustomers(org, query("search") ?? "") })
  }
  if (path === "/payment-methods" && method === "GET") {
    requireView()
    return send(200, { items: await input.listPaymentMethods(org, actor.workspaceId ?? null) })
  }

  if (path === "/tickets") {
    if (method === "GET") {
      requireView()
      const status = query("status")
      return send(200, {
        items: await service.listTickets(org, {
          status:
            status && STATUS_FILTERS.includes(status)
              ? (status as RepairStatus | "open" | "unclaimed" | "late")
              : null,
          search: query("search"),
          technicianUserId: query("technicianUserId"),
          workspaceId: query("workspaceId"),
          from: query("from"),
          to: query("to"),
        }),
      })
    }
    if (method === "POST") {
      requireManage()
      const payload = repairTicketSchema.parse(await body())
      return send(
        201,
        await service.createTicket(org, { ...payload, workspaceId: actor.workspaceId ?? null }, who)
      )
    }
  }

  const ticketMatch = path.match(/^\/tickets\/([0-9a-f-]{36})(\/.*)?$/)
  if (ticketMatch) {
    const id = ticketMatch[1]
    const rest = ticketMatch[2] ?? ""
    if (rest === "" && method === "GET") {
      requireView()
      return send(200, await service.getTicket(org, id))
    }
    if (rest === "" && method === "PATCH") {
      requireManage()
      return send(
        200,
        await service.updateTicket(org, id, repairTicketPatchSchema.parse(await body()), who)
      )
    }
    if (rest === "/status" && method === "POST") {
      requireManage()
      const { status } = repairStatusSchema.parse(await body())
      return send(200, await service.setStatus(org, id, status, who))
    }
    if (rest === "/quote" && method === "POST") {
      requireManage()
      return send(200, await service.setQuote(org, id, repairQuoteSchema.parse(await body()), who))
    }
    if (rest === "/approve" && method === "POST") {
      requireManage()
      const { via } = repairApproveSchema.parse(await body())
      return send(200, await service.approve(org, id, via, who))
    }
    if (rest === "/unrepaired" && method === "POST") {
      requireManage()
      return send(
        200,
        await service.returnUnrepaired(org, id, repairUnrepairedSchema.parse(await body()), who)
      )
    }
    if (rest === "/parts" && method === "POST") {
      requireManage()
      return send(201, await service.addPart(org, id, repairPartSchema.parse(await body()), who))
    }
    const partMatch = rest.match(/^\/parts\/([0-9a-f-]{36})$/)
    if (partMatch && method === "DELETE") {
      requireManage()
      return send(200, await service.removePart(org, id, partMatch[1], who))
    }
    if (rest === "/collect" && method === "POST") {
      requireManage()
      const { paymentMethodCode, payments } = repairCollectSchema.parse(await body())
      return send(200, await service.collect(org, id, paymentMethodCode ?? null, who, payments))
    }
    if (rest === "/cancel" && method === "POST") {
      requireManage()
      return send(200, await service.cancel(org, id, who))
    }
    // The staff opened a message in their own WhatsApp: record it.
    if (rest === "/notified" && method === "POST") {
      requireManage()
      const { kind } = repairMessageSchema.parse(await body())
      return send(200, await service.markNotified(org, id, kind, who))
    }
    // Send a message on its own now (the WhatsApp messaging app).
    if (rest === "/send" && method === "POST") {
      requireManage()
      const { kind } = repairMessageSchema.parse(await body())
      return send(200, await service.sendMessage(org, id, kind, who))
    }
  }

  if (path === "/report" && method === "GET") {
    requireView()
    const to = query("to") ?? new Date().toISOString()
    const from = query("from") ?? new Date(Date.now() - 30 * 86_400_000).toISOString()
    return send(200, await service.report(org, { from, to, workspaceId: query("workspaceId") }))
  }

  return false
}
