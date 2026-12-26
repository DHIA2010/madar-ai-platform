import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  deliveryImageSchema,
  deliveryPaySchema,
  deliverySettingsSchema,
  deliveryStatusSchema,
  publicAccountPatchSchema,
  publicDeliveryOrderSchema,
  publicSignInFinishSchema,
  publicSignInStartSchema,
} from "../../delivery/schemas"
import type { DeliveryAccounts } from "../../delivery/accounts"
import type { DeliveryService } from "../../delivery/service"

type Send = (status: number, body: unknown) => void

const unavailable = { code: "DELIVERY_UNAVAILABLE", message: "Online orders are unavailable." }
const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"

// Every /v1/delivery/* route (the add-on «التوصيل والطلب أونلاين»). The POS subscription is
// checked before this is reached (subscriptions/app-access.ts); here the add-on must be switched
// on, and the person's own cashier permission decides: pos:view works the orders, pos:manage
// changes the shop page and its settings.
export async function handleDeliveryRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: DeliveryService | null
  isEnabled: (organizationId: string) => Promise<boolean>
  // The branch's enabled payment methods (money only), for closing an order as paid.
  listPaymentMethods: (
    organizationId: string,
    workspaceId: string | null
  ) => Promise<Array<{ code: string; name: string; kind: string }>>
  uploadImage:
    | ((organizationId: string, body: Buffer, contentType: string) => Promise<string>)
    | null
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/delivery/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  if (!(await input.isEnabled(actor.organizationId))) {
    return send(403, {
      code: "DELIVERY_PLUGIN_OFF",
      message: "The online orders add-on is switched off for this account.",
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
  const path = url.pathname.slice("/v1/delivery".length)
  const body = () => input.readJsonBody()

  if (path === "/settings") {
    if (method === "GET") {
      requireView()
      return send(200, {
        ...(await service.getSettings(org)),
        branches: await service.branches(org),
      })
    }
    if (method === "PUT") {
      requireManage()
      return send(200, {
        ...(await service.updateSettings(org, deliverySettingsSchema.parse(await body()))),
        branches: await service.branches(org),
      })
    }
  }
  // A picture for the shop page (its logo). Kept beside the product pictures, a folder the
  // live storage already accepts uploads into.
  if (method === "POST" && path === "/images") {
    requireManage()
    if (!input.uploadImage) {
      return send(503, { code: "DELIVERY_UPLOAD_UNAVAILABLE", message: "Uploads are unavailable." })
    }
    const payload = deliveryImageSchema.parse(await body())
    const buffer = Buffer.from(payload.dataBase64, "base64")
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return send(422, { code: "DELIVERY_IMAGE_TOO_LARGE", message: "An image of up to 5 MB." })
    }
    return send(201, { url: await input.uploadImage(org, buffer, payload.contentType) })
  }
  if (method === "GET" && path === "/products") {
    requireView()
    return send(200, await service.products(org, url.searchParams.get("branch")))
  }
  if (method === "GET" && path === "/live") {
    requireView()
    return send(200, await service.live(org))
  }
  if (method === "GET" && path === "/alerts") {
    requireView()
    return send(200, await service.alerts(org))
  }
  if (method === "GET" && path === "/overview") {
    requireView()
    return send(200, await service.overview(org, Number(url.searchParams.get("days") ?? 14)))
  }
  if (method === "GET" && path === "/orders") {
    requireView()
    return send(200, { items: await service.listDone(org) })
  }
  if (method === "GET" && path === "/payment-methods") {
    requireView()
    return send(200, {
      items: await input.listPaymentMethods(org, url.searchParams.get("branch")),
    })
  }
  const order = path.match(new RegExp(`^/orders/${UUID}(/(status|pay))?$`))
  if (order) {
    requireView()
    if (method === "GET" && !order[2]) return send(200, await service.getOrder(org, order[1]))
    if (method === "POST" && order[3] === "status") {
      return send(
        200,
        await service.setStatus(org, order[1], deliveryStatusSchema.parse(await body()))
      )
    }
    if (method === "POST" && order[3] === "pay") {
      const { paymentMethodCode } = deliveryPaySchema.parse(await body())
      return send(
        200,
        await service.completePayment(
          org,
          order[1],
          { paymentMethodCode: paymentMethodCode ?? null },
          { userId: actor.userId }
        )
      )
    }
  }
  return false
}

// The customer's side: a shop's page, sending an order, and following it. No sign-in.
export async function handlePublicDeliveryRoute(input: {
  method: string
  url: URL
  service: DeliveryService | null
  accounts: DeliveryAccounts | null
  send: Send
  readJsonBody: () => Promise<unknown>
  limit: (bucket: string, max: number, windowMs: number) => Promise<boolean>
}): Promise<boolean> {
  const { method, url, service } = input
  if (!url.pathname.startsWith("/v1/public/shop/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  const limited = () =>
    send(429, { code: "DELIVERY_RATE_LIMITED", message: "Too many requests. Try again shortly." })
  if (!(await input.limit("shop_public", 600, 60_000))) return limited()
  const path = url.pathname.slice("/v1/public/shop".length)

  const page = path.match(/^\/pages\/([^/]+)(\/(look|view|orders))?$/)
  if (page) {
    const slug = decodeURIComponent(page[1])
    if (method === "GET" && !page[2]) {
      return send(200, await service.publicPage(slug, url.searchParams.get("b")))
    }
    if (method === "GET" && page[3] === "look") return send(200, await service.publicLook(slug))
    if (method === "POST" && page[3] === "view") {
      await service.recordView(slug)
      return send(200, { ok: true })
    }
    if (method === "POST" && page[3] === "orders") {
      // One address sends few orders: a wide door is a door for nuisance orders.
      if (!(await input.limit("shop_order", 20, 10 * 60_000))) return limited()
      return send(
        201,
        await service.publicOrder(slug, publicDeliveryOrderSchema.parse(await input.readJsonBody()))
      )
    }
  }
  // The customer's own account on the shop's page: who they are, where their orders go, their
  // orders, and signing in on another device with a code sent to their mobile.
  const account = path.match(/^\/pages\/([^/]+)\/(account|sign-in|sign-in\/start|sign-in\/finish)$/)
  if (account) {
    const accounts = input.accounts
    if (!accounts) return send(503, unavailable)
    const slug = decodeURIComponent(account[1])
    if (account[2] === "account") {
      if (method === "GET") {
        return send(200, await accounts.account(slug, url.searchParams.get("a") ?? ""))
      }
      if (method === "PUT") {
        const { accountToken, ...patch } = publicAccountPatchSchema.parse(
          await input.readJsonBody()
        )
        return send(200, await accounts.update(slug, accountToken, patch))
      }
    }
    if (account[2] === "sign-in" && method === "GET") {
      return send(200, { offered: await accounts.offered(slug) })
    }
    if (account[2] === "sign-in/start" && method === "POST") {
      // A code costs a message: one address asks for few.
      if (!(await input.limit("shop_code", 8, 10 * 60_000))) return limited()
      const { phone } = publicSignInStartSchema.parse(await input.readJsonBody())
      return send(200, await accounts.startSignIn(slug, phone))
    }
    if (account[2] === "sign-in/finish" && method === "POST") {
      if (!(await input.limit("shop_code_try", 30, 10 * 60_000))) return limited()
      return send(
        200,
        await accounts.finishSignIn(
          slug,
          publicSignInFinishSchema.parse(await input.readJsonBody())
        )
      )
    }
  }
  const order = path.match(/^\/orders\/([0-9a-f]{36})(\/cancel)?$/)
  if (order) {
    if (method === "GET" && !order[2]) return send(200, await service.publicOrderView(order[1]))
    if (method === "POST" && order[2]) return send(200, await service.publicCancel(order[1]))
  }
  return false
}
