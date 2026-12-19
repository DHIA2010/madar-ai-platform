import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  menuAvailabilitySchema,
  menuImageSchema,
  menuImportSchema,
  menuItemOrderSchema,
  menuItemSchema,
  menuOrderIdsSchema,
  menuOrderInvoiceSchema,
  menuOrderPaySchema,
  menuOrderListSchema,
  menuOrderStatusSchema,
  menuOverviewSchema,
  menuSectionSchema,
  menuSettingsSchema,
  menuTableSchema,
  menuTablesBulkSchema,
  publicCallSchema,
  publicOrderSchema,
  publicMenuPushSchema,
  publicRatingSchema,
} from "../../menu/schemas"
import type { MenuService } from "../../menu/service"

type Send = (status: number, body: unknown) => void

const query = (url: URL) => Object.fromEntries(url.searchParams.entries())
const unavailable = { code: "MENU_UNAVAILABLE", message: "The menu is unavailable." }
const UUID = "([0-9a-f-]{36})"

// Every /v1/menu/* route (the Electronic Menu app). The subscription itself is checked before
// this is reached (subscriptions/app-access.ts); here it is the person's own permission:
// menu:view to see the menu and work the orders board (accept, ready, served, invoice, answer a
// table's call), menu:manage to change the menu itself, its tables, look and settings.
export async function handleMenuRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: MenuService | null
  // Saves a picture and answers with its address; absent where files cannot be kept.
  uploadImage:
    | ((organizationId: string, body: Buffer, contentType: string) => Promise<string>)
    | null
  // The cashier's enabled payment methods, for an order's invoice.
  listPaymentMethods: (
    organizationId: string,
    workspaceId: string | null
  ) => Promise<Array<{ code: string; name: string; kind: string }>>
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/menu/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  const requireView = () => {
    if (!actor.modulePermissions.includes("menu:view")) throw ERRORS.forbidden()
  }
  const requireManage = () => {
    if (!actor.modulePermissions.includes("menu:manage")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  const path = url.pathname.slice("/v1/menu".length)
  const body = () => input.readJsonBody()

  // A picture for the page or an item. Kept beside the product pictures, a folder the live
  // storage already accepts uploads into.
  if (method === "POST" && path === "/images") {
    requireManage()
    if (!input.uploadImage) {
      return send(503, { code: "MENU_UPLOAD_UNAVAILABLE", message: "Uploads are unavailable." })
    }
    const payload = menuImageSchema.parse(await body())
    const buffer = Buffer.from(payload.dataBase64, "base64")
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return send(422, { code: "MENU_IMAGE_TOO_LARGE", message: "An image of up to 5 MB." })
    }
    return send(201, { url: await input.uploadImage(org, buffer, payload.contentType) })
  }

  if (path === "/settings") {
    if (method === "GET") {
      requireView()
      return send(200, await service.getSettings(org))
    }
    if (method === "PUT") {
      requireManage()
      return send(200, await service.updateSettings(org, menuSettingsSchema.parse(await body())))
    }
  }

  if (method === "GET" && path === "/overview") {
    requireView()
    const { days } = menuOverviewSchema.parse(query(url))
    return send(200, await service.overview(org, days))
  }

  // ---- The menu itself ----
  if (method === "GET" && path === "/menu") {
    requireView()
    return send(200, await service.getMenu(org))
  }

  if (path === "/sections" && method === "POST") {
    requireManage()
    return send(201, await service.createSection(org, menuSectionSchema.parse(await body())))
  }
  if (path === "/sections/order" && method === "POST") {
    requireManage()
    await service.orderSections(org, menuOrderIdsSchema.parse(await body()).ids)
    return send(200, { ok: true })
  }
  const section = path.match(new RegExp(`^/sections/${UUID}$`))
  if (section) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.updateSection(org, section[1], menuSectionSchema.parse(await body()))
      )
    }
    if (method === "DELETE") {
      await service.removeSection(org, section[1])
      return send(200, { ok: true })
    }
  }

  if (path === "/items" && method === "POST") {
    requireManage()
    return send(201, await service.createItem(org, menuItemSchema.parse(await body())))
  }
  if (path === "/items/order" && method === "POST") {
    requireManage()
    const { sectionId, ids } = menuItemOrderSchema.parse(await body())
    await service.orderItems(org, sectionId, ids)
    return send(200, { ok: true })
  }
  const item = path.match(new RegExp(`^/items/${UUID}(/(availability|duplicate))?$`))
  if (item) {
    // "Sold out" is the staff's to press during service, not only the manager's.
    if (method === "POST" && item[3] === "availability") {
      requireView()
      const { isAvailable } = menuAvailabilitySchema.parse(await body())
      return send(200, await service.setAvailability(org, item[1], isAvailable))
    }
    requireManage()
    if (method === "POST" && item[3] === "duplicate") {
      return send(201, await service.duplicateItem(org, item[1]))
    }
    if (method === "PUT" && !item[2]) {
      return send(200, await service.updateItem(org, item[1], menuItemSchema.parse(await body())))
    }
    if (method === "DELETE" && !item[2]) {
      await service.removeItem(org, item[1])
      return send(200, { ok: true })
    }
  }

  // ---- Items from the cashier's products ----
  if (path === "/products" && method === "GET") {
    requireManage()
    return send(200, { items: await service.linkableProducts(org) })
  }
  if (path === "/products/import" && method === "POST") {
    requireManage()
    return send(200, await service.importProducts(org, menuImportSchema.parse(await body())))
  }

  // ---- Tables ----
  if (path === "/tables") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listTables(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.createTable(org, menuTableSchema.parse(await body())))
    }
  }
  if (path === "/tables/bulk" && method === "POST") {
    requireManage()
    return send(200, {
      items: await service.createTables(org, menuTablesBulkSchema.parse(await body())),
    })
  }
  const table = path.match(new RegExp(`^/tables/${UUID}$`))
  if (table) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.updateTable(org, table[1], menuTableSchema.parse(await body()))
      )
    }
    if (method === "DELETE") {
      await service.removeTable(org, table[1])
      return send(200, { ok: true })
    }
  }

  // ---- The orders board ----
  if (method === "GET" && path === "/live") {
    requireView()
    return send(200, await service.live(org))
  }
  // The board's own pause switch: a busy kitchen stops new orders without leaving the board.
  if (method === "POST" && path === "/accepting") {
    requireView()
    const payload = (await body()) as { accepting?: unknown } | null
    const settings = await service.updateSettings(org, {
      acceptingOrders: payload?.accepting === true,
    })
    return send(200, { acceptingOrders: settings.acceptingOrders })
  }
  if (method === "GET" && path === "/orders") {
    requireView()
    const { day } = menuOrderListSchema.parse(query(url))
    return send(200, { items: await service.listDone(org, day) })
  }
  const order = path.match(new RegExp(`^/orders/${UUID}(/(status|invoice|pay))?$`))
  if (order) {
    requireView()
    if (method === "GET" && !order[2]) return send(200, await service.getOrder(org, order[1]))
    if (method === "POST" && order[3] === "status") {
      return send(
        200,
        await service.setStatus(org, order[1], menuOrderStatusSchema.parse(await body()))
      )
    }
    if (method === "POST" && order[3] === "pay") {
      return send(
        200,
        await service.completePayment(org, order[1], menuOrderPaySchema.parse(await body()), {
          userId: actor.userId,
          workspaceId: actor.workspaceId ?? null,
        })
      )
    }
    if (method === "POST" && order[3] === "invoice") {
      return send(
        200,
        await service.issueInvoice(org, order[1], menuOrderInvoiceSchema.parse(await body()), {
          userId: actor.userId,
          workspaceId: actor.workspaceId ?? null,
        })
      )
    }
  }
  if (method === "GET" && path === "/alerts") {
    requireView()
    return send(200, await service.alerts(org))
  }
  if (method === "GET" && path === "/ratings") {
    requireView()
    return send(200, await service.ratings(org))
  }
  if (method === "GET" && path === "/payment-methods") {
    requireView()
    return send(200, { items: await input.listPaymentMethods(org, actor.workspaceId ?? null) })
  }
  const call = path.match(new RegExp(`^/calls/${UUID}/done$`))
  if (call && method === "POST") {
    requireView()
    await service.closeCall(org, call[1])
    return send(200, { ok: true })
  }

  return false
}

// The customer's side: the menu page by its address, sending an order, following it by the
// secret in its link, and a table's call. No session.
export async function handlePublicMenuRoute(input: {
  method: string
  url: URL
  service: MenuService | null
  send: Send
  readJsonBody: () => Promise<unknown>
  limit: (bucket: string, max: number, windowMs: number) => Promise<boolean>
}): Promise<boolean> {
  const { method, url, service } = input
  if (!url.pathname.startsWith("/v1/public/menu/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  const limited = () =>
    send(429, { code: "MENU_RATE_LIMITED", message: "Too many requests. Try again shortly." })
  // A whole restaurant often shares one address (its guests on its own Wi-Fi, each phone asking
  // about its order every few seconds), so the limits are wide.
  if (!(await input.limit("menu_public", 1500, 60_000))) return limited()
  const path = url.pathname.slice("/v1/public/menu".length)

  const page = path.match(
    /^\/pages\/([^/]+)(\/(look|view|orders|calls|items\/[0-9a-f-]{36}\/view))?$/
  )
  if (page) {
    const slug = decodeURIComponent(page[1])
    if (method === "GET" && !page[2]) {
      return send(200, await service.publicPage(slug, url.searchParams.get("t")))
    }
    if (method === "GET" && page[3] === "look") return send(200, await service.publicLook(slug))
    if (method === "POST" && page[3] === "view") {
      await service.recordView(slug)
      return send(200, { ok: true })
    }
    if (method === "POST" && page[3]?.startsWith("items/")) {
      await service.recordItemView(slug, page[3].slice("items/".length, "items/".length + 36))
      return send(200, { ok: true })
    }
    if (method === "POST" && page[3] === "orders") {
      if (!(await input.limit("menu_order", 120, 10 * 60_000))) return limited()
      return send(
        201,
        await service.publicOrder(slug, publicOrderSchema.parse(await input.readJsonBody()))
      )
    }
    if (method === "POST" && page[3] === "calls") {
      if (!(await input.limit("menu_call", 60, 10 * 60_000))) return limited()
      return send(
        200,
        await service.publicCall(slug, publicCallSchema.parse(await input.readJsonBody()))
      )
    }
  }

  // The key a phone needs before it can ask for an order's notifications.
  if (method === "GET" && path === "/push-key") {
    return send(200, { publicKey: await service.publicPushKey() })
  }

  const order = path.match(/^\/orders\/([0-9a-f]{36})(\/(cancel|rating|push))?$/)
  if (order) {
    if (method === "POST" && order[3] === "push") {
      if (!(await input.limit("menu_push", 60, 10 * 60_000))) return limited()
      return send(
        200,
        await service.publicPushOn(order[1], publicMenuPushSchema.parse(await input.readJsonBody()))
      )
    }
    if (method === "GET" && !order[2]) return send(200, await service.publicOrderView(order[1]))
    if (method === "POST" && order[3] === "cancel") {
      return send(200, await service.publicCancel(order[1]))
    }
    if (method === "POST" && order[3] === "rating") {
      return send(
        200,
        await service.publicRate(order[1], publicRatingSchema.parse(await input.readJsonBody()))
      )
    }
  }

  return false
}
