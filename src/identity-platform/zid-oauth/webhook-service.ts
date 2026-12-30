import type { ZidProductPromotionService } from "../products/zid-product-promotion-service"
import { isZidVariantChild, type ZidProductApiPayload } from "../products/zid-product-mapper"
import { fetchZidProduct } from "./product-fetch"
import { toRecordDate } from "./record-date"
import type { ZidOAuthRepository } from "./repository"
import type { ZidOAuthService } from "./service"
import type { ZidSyncRepository } from "./sync-repository"

const DEFAULT_ZID_API_BASE_URL = "https://api.zid.sa/v1"

// Confirmed live against a real delivery: Zid sends the event name in the `webhook-event` HTTP
// header (e.g. "product.update"), never in the body -- there is no {event, data} envelope at all.
// The body for a product.* event IS the product resource itself (same shape GET /products/{id}/
// returns, id/store_id/... at the top level). A product.stock.* event's body is a completely
// different, smaller shape: {id (the stock entry's own id), location, available_quantity,
// is_infinite, product_id, sale_channels} -- no store_id at all.
export interface ZidWebhookEnvelope {
  event: string
  payload: Record<string, unknown>
  // The `store_id` query param registerZidWebhooks puts on the target URL -- the only way to
  // resolve a customer.* delivery, whose body has no store_id (an order.*/product.* body does).
  storeIdHint?: string | null
}

// Order events whose delivery means the store's stock may have moved: Zid deducts stock when an
// order is created and returns it when one is cancelled, but has no stock webhook of its own.
const STOCK_MOVING_ORDER_EVENTS = new Set(["order.create", "order.status.update"])

// Confirmed real event catalog, https://docs.zid.sa/webhooks. product.delete is handled on its
// own (handleProductDeleted) -- the product is gone, so there is nothing to re-fetch or upsert.
// Everything else maps to the entity type its own record belongs under.
// order.*/customer.* sit on Zid's Merchant API (different auth headers, no confirmed
// single-record GET endpoint) -- but a product.* delivery's own body already turned out to BE
// the canonical resource with no wrapper (confirmed live), so order/customer deliveries are
// assumed to follow the same convention and are trusted directly rather than re-fetched; see
// handleWebhookEvent's orders/customers branch for exactly where that assumption is used.
type ZidWebhookEntityType = "products" | "orders" | "customers"
const ZID_EVENT_TO_ENTITY_TYPE: Record<string, ZidWebhookEntityType> = {
  "product.create": "products",
  "product.update": "products",
  "product.publish": "products",
  "product.stock.create": "products",
  "product.stock.update": "products",
  "product.stock.delete": "products",
  "order.create": "orders",
  "order.status.update": "orders",
  "order.payment_status.update": "orders",
  "customer.create": "customers",
  "customer.update": "customers",
  "customer.merchant.update": "customers",
}

function zidIdOf(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") return String(value) || null
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const id = record.id ?? record.product_id ?? record.uuid
  return typeof id === "string" || typeof id === "number" ? String(id) || null : null
}

function deletedZidProductIds(body: unknown): string[] {
  if (Array.isArray(body)) {
    return [...new Set(body.map(zidIdOf).filter((id): id is string => id !== null))]
  }
  if (!body || typeof body !== "object") return []
  const own = zidIdOf(body)
  if (own) return [own]
  const record = body as Record<string, unknown>
  for (const key of ["ids", "product_ids", "products", "data", "product", "payload"]) {
    if (record[key] !== undefined) {
      const nested = deletedZidProductIds(record[key])
      if (nested.length > 0) return nested
    }
  }
  return []
}

type WebhookTarget = NonNullable<
  Awaited<ReturnType<ZidOAuthRepository["findWebhookTargetByStoreId"]>>
>

function recordDateFor(data: Record<string, unknown>): string {
  return toRecordDate([
    data.updated_at as string | undefined,
    data.created_at as string | undefined,
  ])
}

// What a store's cart reminder is told (business/store-messages.ts).
export interface StoreCartEvents {
  left(
    organizationId: string,
    platform: "salla" | "zid",
    payload: Record<string, unknown>
  ): Promise<void>
  purchased(organizationId: string, platform: "salla" | "zid", cartId: string): Promise<void>
}

export class ZidWebhookService {
  private readonly apiBaseUrl: string

  constructor(
    private readonly oauthRepository: ZidOAuthRepository,
    private readonly syncRepository: ZidSyncRepository,
    private readonly oauthService: ZidOAuthService,
    apiBaseUrl?: string,
    // Optional -- when null, handleWebhookEvent() behaves exactly as it always has: zid_records
    // gets written, no native product is ever created/updated from it.
    private readonly promotionService: ZidProductPromotionService | null = null,
    // Optional -- told of a cart left without paying and of one bought after all, for the
    // store's cart reminder (business/store-messages.ts).
    private readonly carts: StoreCartEvents | null = null
  ) {
    this.apiBaseUrl = apiBaseUrl ?? process.env.ZID_API_BASE_URL ?? DEFAULT_ZID_API_BASE_URL
  }

  async handleWebhookEvent(envelope: ZidWebhookEnvelope): Promise<void> {
    const { event, payload, storeIdHint } = envelope
    // A product.stock.* delivery's own `id` is the stock entry's id, not the product's -- the
    // product itself is `product_id`. Every other mapped event's body is the product resource
    // itself, so `id` at the top level already is the product's id.
    if (event === "product.delete") {
      await this.handleProductDeleteEvent(payload, storeIdHint ?? null)
      return
    }
    if (event.startsWith("abandoned_cart.")) {
      console.log("zid.webhook_received", { event, entityId: String(payload.id ?? "") })
      const storeId = String(payload.store_id ?? storeIdHint ?? "")
      const target = storeId ? await this.oauthRepository.findWebhookTargetByStoreId(storeId) : null
      if (!target || !this.carts) return
      // Whatever the cart's own words for it, "completed" is a cart that became an order.
      if (event === "abandoned_cart.completed") {
        await this.carts.purchased(target.organizationId, "zid", String(payload.id ?? ""))
      } else {
        await this.carts.left(target.organizationId, "zid", payload)
      }
      return
    }

    const isStockEvent = event.startsWith("product.stock.")
    const entityId = String((isStockEvent ? payload.product_id : payload.id) ?? "")

    console.log("zid.webhook_received", { event, entityId })

    const entityType = ZID_EVENT_TO_ENTITY_TYPE[event]
    if (!entityType) {
      console.log("zid.webhook_event_unmapped", { event })
      return
    }
    if (!entityId) return

    // A stock event carries no store_id at all (confirmed live) -- the product it belongs to was
    // already synced earlier via its own product.create/update delivery, so its connection is
    // resolved from that existing record instead of from this payload.
    const storeId = String(payload.store_id ?? storeIdHint ?? "")
    const target = isStockEvent
      ? await this.oauthRepository.findWebhookTargetByZidProductId(entityId)
      : await this.oauthRepository.findWebhookTargetByStoreId(storeId)
    if (!target) {
      console.log("zid.webhook_target_unknown", { event, entityId, storeId })
      return
    }

    // Best-effort: upgrades connections registered before order.*/customer.* existed (a no-op
    // once done) -- see ZidOAuthService.ensureWebhooksRegistered.
    this.oauthService.ensureWebhooksRegistered(target.connectionId).catch((error: unknown) => {
      console.error("zid.webhook_registration_failed", error)
    })

    // A component the merchant turned off isn't updated (an order's stock refresh is a products
    // update, so it's skipped too when products are off).
    const components = await this.syncRepository.findSyncComponents(target.connectionId)
    if (!components[entityType]) {
      console.log("zid.webhook_component_disabled", { event, entityType, entityId })
      return
    }

    if (entityType !== "products") {
      // Orders/customers sit on Zid's Merchant API (different auth headers than products, and
      // no confirmed single-record GET endpoint) -- there is nothing to re-fetch against even if
      // the defensive products pattern below were extended here. Assumed instead (not yet
      // empirically confirmed the way products was) to follow the same convention products
      // turned out to use: the webhook body IS the canonical resource already, trusted directly.
      await this.syncRepository.upsertRecords({
        connectionId: target.connectionId,
        customerId: target.customerId,
        records: [{ entityType, entityId, recordDate: recordDateFor(payload), payload }],
      })
      console.log("zid.webhook_synced", { event, entityType, entityId })

      if (STOCK_MOVING_ORDER_EVENTS.has(event) && components.products) {
        await this.refreshOrderProducts(target, payload)
      }
      return
    }

    await this.syncProduct(target, entityId, event)
  }

  // Found live: a real product.delete delivery has no top-level `id` (unlike product.update), and
  // Zid's docs don't spell its body out -- so the ids are looked for in every shape it plausibly
  // takes (the product itself, a wrapper, or a bulk list), and a body none of them match is logged
  // so the real shape can be read off the logs.
  private async handleProductDeleteEvent(body: unknown, storeIdHint: string | null) {
    const ids = deletedZidProductIds(body)
    console.log("zid.webhook_received", { event: "product.delete", ids })
    if (ids.length === 0) {
      console.log("zid.product_delete_unrecognized", {
        body: JSON.stringify(body).slice(0, 1500),
      })
      return
    }

    const first = (Array.isArray(body) ? body[0] : body) as Record<string, unknown> | undefined
    const storeId = String(
      (first && typeof first === "object" ? first.store_id : undefined) ?? storeIdHint ?? ""
    )
    const target =
      (storeId ? await this.oauthRepository.findWebhookTargetByStoreId(storeId) : null) ??
      (await this.oauthRepository.findWebhookTargetByZidProductId(ids[0]))
    if (!target) {
      console.log("zid.webhook_target_unknown", { event: "product.delete", ids, storeId })
      return
    }
    const components = await this.syncRepository.findSyncComponents(target.connectionId)
    if (!components.products) return

    for (const id of ids) {
      const payload =
        Array.isArray(body) && typeof body[0] === "object"
          ? ((body as Record<string, unknown>[]).find((item) => zidIdOf(item) === id) ?? {})
          : first && typeof first === "object" && zidIdOf(first) === id
            ? first
            : {}
      await this.handleProductDeleted(target, id, payload)
    }
  }

  // Zid's delete body isn't documented field by field, so the record synced earlier -- which
  // carries a parent's variants[] -- is preferred over it for working out which ids go.
  private async handleProductDeleted(
    target: WebhookTarget,
    entityId: string,
    payload: Record<string, unknown>
  ) {
    const saved = await this.syncRepository.findRecordPayload(
      target.connectionId,
      "products",
      entityId
    )
    const product = { ...(saved ?? payload), id: entityId } as ZidProductApiPayload
    if (this.promotionService) {
      await this.promotionService
        .removeDeleted(target.organizationId, product)
        .catch((error: unknown) => {
          console.error("zid.product_delete_failed", { entityId, error })
        })
    }
    if (isZidVariantChild(product)) return
    const childIds = (product.variants ?? []).map((child) => String(child.id))
    await this.syncRepository.deleteRecords(target.connectionId, "products", [
      entityId,
      ...childIds,
    ])
    console.log("zid.webhook_product_deleted", { entityId, children: childIds.length })
  }

  // Re-fetches every product on an order so the stock Zid just deducted (or returned, on a
  // cancellation) reaches zid_records and the linked native product. A line item's `id` is the
  // Zid product id (confirmed against real synced orders); a variant's parent is `parent_id`.
  private async refreshOrderProducts(target: WebhookTarget, order: Record<string, unknown>) {
    const lines = Array.isArray(order.products) ? (order.products as Record<string, unknown>[]) : []
    const productIds = new Set<string>()
    for (const line of lines) {
      const productId = line.parent_id ?? line.id
      if (productId) productIds.add(String(productId))
    }
    for (const productId of productIds) {
      await this.syncProduct(target, productId, "order.stock_refresh").catch((error: unknown) => {
        console.error("zid.order_product_refresh_failed", { productId, error })
      })
    }
  }

  private async syncProduct(target: WebhookTarget, entityId: string, event: string) {
    // Confirmed live (same sandbox store used for every other Zid finding this session):
    // GET /products/{id}/ returns the exact same full shape as the list endpoint's items, so
    // webhook ingestion re-fetches the canonical record rather than trusting whatever shape the
    // event's own payload carries -- the same defensive pattern Salla's webhook needed once its
    // own payload shapes were confirmed to diverge from its REST API's.
    let accessToken: string
    try {
      ;({ accessToken } = await this.oauthService.resolveAccessToken(target.connectionId))
    } catch (error) {
      console.error("zid.webhook_access_token_failed", error)
      return
    }
    const fetchProduct = (productId: string) =>
      fetchZidProduct({
        apiBaseUrl: this.apiBaseUrl,
        storeId: target.customerId,
        accessToken,
        productId,
      })

    const data = await fetchProduct(entityId)
    if (!data) return

    // A variant (Zid "child") is imported as part of its parent: an update to one re-syncs the
    // parent, which carries every variant.
    const product = isZidVariantChild(data) ? await fetchProduct(String(data.parent_id)) : data
    const records = [data, ...(product && product !== data ? [product] : [])]
    for (const child of product?.variants ?? []) {
      if (!records.some((record) => String(record.id) === String(child.id))) {
        records.push(child as typeof data)
      }
    }

    await this.syncRepository.upsertRecords({
      connectionId: target.connectionId,
      customerId: target.customerId,
      records: records.map((record) => ({
        entityType: "products" as const,
        entityId: String(record.id),
        recordDate: recordDateFor(record as Record<string, unknown>),
        payload: record as Record<string, unknown>,
      })),
    })
    console.log("zid.webhook_synced", { event, entityType: "products", entityId })

    // Auto-promotes/reverse-syncs the linked native product (see ZidProductPromotionService) --
    // best-effort, a failure here must never fail the webhook's own 200 ack to Zid.
    if (this.promotionService && product) {
      await this.promotionService
        .promoteOrSync(target.organizationId, target.workspaceId, product)
        .catch((error: unknown) => {
          console.error("zid.product_promotion_failed", { entityId, error })
        })
    }
  }
}
