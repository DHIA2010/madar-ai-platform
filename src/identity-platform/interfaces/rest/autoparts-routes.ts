import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  autoPartSchema,
  autoReminderStatusSchema,
  autoSettingsSchema,
  autoVehicleSchema,
  autoVisitSchema,
} from "../../autoparts/schemas"
import {
  type AutoPartsService,
  DEFAULT_REMINDER_TEXT,
  REMINDER_PLACEHOLDERS,
} from "../../autoparts/service"

type Send = (status: number, body: unknown) => void

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Every /v1/autoparts/* route (the Auto parts plugin). The POS subscription is checked before
// this is reached (subscriptions/app-access.ts); here the plugin must be switched on. Seeing
// takes the cashier or the products; a part's details are changed by whoever may edit products,
// and the cars and reminders by whoever works the cashier.
export async function handleAutoPartsRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: AutoPartsService | null
  isEnabled: (organizationId: string) => Promise<boolean>
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/autoparts/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) {
    return send(503, { code: "AUTOPARTS_UNAVAILABLE", message: "Auto parts is unavailable." })
  }
  if (!(await input.isEnabled(actor.organizationId))) {
    return send(403, {
      code: "AUTOPARTS_PLUGIN_OFF",
      message: "The Auto parts plugin is switched off for this account.",
    })
  }
  const has = (...permissions: string[]) =>
    permissions.some((permission) => actor.modulePermissions.includes(permission))
  const requireView = () => {
    if (!has("pos:view", "pos:manage", "products:view")) throw ERRORS.forbidden()
  }
  const requirePartEdit = () => {
    if (!has("products:edit", "products:create")) throw ERRORS.forbidden()
  }
  // The cashier records the customer's car while selling.
  const requireCounter = () => {
    if (!has("pos:view", "pos:manage")) throw ERRORS.forbidden()
  }
  const requireManage = () => {
    if (!has("pos:manage")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  const path = url.pathname.slice("/v1/autoparts".length)
  const body = () => input.readJsonBody()

  if (path === "/parts" && method === "GET") {
    requireView()
    return send(200, { items: await service.listParts(org) })
  }
  const part = path.match(/^\/parts\/([^/]+)$/)
  if (part) {
    // A product of a connected store (not the cashier's own) carries no part details.
    if (!UUID.test(part[1])) {
      return send(404, { code: "AUTOPARTS_NOT_FOUND", message: "The product was not found." })
    }
    if (method === "GET") {
      requireView()
      return send(200, await service.getPart(org, part[1]))
    }
    if (method === "PUT") {
      requirePartEdit()
      const saved = await service.savePart(
        org,
        part[1],
        autoPartSchema.parse(await body()),
        actor.userId
      )
      return send(200, saved)
    }
  }

  if (path === "/vehicles") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listVehicles(org, url.searchParams.get("search")) })
    }
    if (method === "POST") {
      requireCounter()
      return send(201, await service.saveVehicle(org, null, autoVehicleSchema.parse(await body())))
    }
  }
  const vehicle = path.match(/^\/vehicles\/([^/]+)$/)
  if (vehicle && UUID.test(vehicle[1])) {
    if (method === "GET") {
      requireView()
      return send(200, await service.getVehicle(org, vehicle[1]))
    }
    if (method === "PATCH") {
      requireCounter()
      return send(
        200,
        await service.saveVehicle(org, vehicle[1], autoVehicleSchema.parse(await body()))
      )
    }
  }

  if (path === "/visits" && method === "POST") {
    requireCounter()
    return send(
      201,
      await service.recordVisit(org, actor.userId, autoVisitSchema.parse(await body()))
    )
  }

  if (path === "/reminders" && method === "GET") {
    requireView()
    return send(200, { items: await service.listReminders(org) })
  }
  const reminder = path.match(/^\/reminders\/([^/]+)$/)
  if (reminder && UUID.test(reminder[1]) && method === "PATCH") {
    requireCounter()
    const { status } = autoReminderStatusSchema.parse(await body())
    await service.markReminder(org, reminder[1], status)
    return send(200, { items: await service.listReminders(org) })
  }

  if (path === "/settings") {
    const extras = {
      defaultReminderText: DEFAULT_REMINDER_TEXT,
      placeholders: REMINDER_PLACEHOLDERS,
    }
    if (method === "GET") {
      requireView()
      return send(200, { ...(await service.getSettings(org)), ...extras })
    }
    if (method === "PUT") {
      requireManage()
      const saved = await service.updateSettings(org, autoSettingsSchema.parse(await body()))
      return send(200, { ...saved, ...extras })
    }
  }

  return send(404, { code: "AUTOPARTS_NOT_FOUND", message: "Not found." })
}
