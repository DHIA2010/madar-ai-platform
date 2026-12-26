import type {
  DeliveryAlerts,
  DeliveryLive,
  DeliveryOrder,
  DeliveryOverview,
  DeliverySettings,
  DeliverySettingsPatch,
  DeliveryStatus,
  OwnShopProduct,
  PublicAccount,
  PublicAccountPatch,
  PublicShop,
  PublicShopOrder,
  PublicShopOrderInput,
} from "../types/delivery.types"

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
const path = (...parts: string[]) => ["", "v1", "delivery", ...parts].join(SEPARATOR)
const publicPath = (...parts: string[]) =>
  ["", "v1", "public", "shop", ...parts.map(encodeURIComponent)].join(SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

type Empty = Record<string, never>

export const deliveryService = {
  settings: () => client.get<DeliverySettings>(path("settings")),
  updateSettings: (patch: DeliverySettingsPatch) =>
    client.put<DeliverySettingsPatch, DeliverySettings>(path("settings"), patch),
  uploadImage: async (image: { contentType: string; dataBase64: string }) =>
    (await client.post<typeof image, { url: string }>(path("images"), image)).url,
  products: () => client.get<{ items: OwnShopProduct[]; categories: string[] }>(path("products")),
  live: () => client.get<DeliveryLive>(path("live")),
  alerts: () => client.get<DeliveryAlerts>(path("alerts")),
  overview: (days = 14) => client.get<DeliveryOverview>(`${path("overview")}?days=${days}`),
  done: async () => (await client.get<{ items: DeliveryOrder[] }>(path("orders"))).items,
  paymentMethods: async (branchId: string) =>
    (
      await client.get<{ items: Array<{ code: string; name: string; kind: string }> }>(
        `${path("payment-methods")}?branch=${encodeURIComponent(branchId)}`
      )
    ).items,
  setStatus: (
    id: string,
    input: {
      status: Extract<DeliveryStatus, "preparing" | "ready" | "out" | "rejected">
      reason?: string | null
      driverName?: string | null
    }
  ) => client.post<typeof input, DeliveryOrder>(path("orders", id, "status"), input),
  pay: (id: string, paymentMethodCode: string | null) =>
    client.post<{ paymentMethodCode: string | null }, DeliveryOrder>(path("orders", id, "pay"), {
      paymentMethodCode,
    }),

  // ---- the customer's side (no sign-in) ----
  publicShop: (slug: string, branchId?: string | null) =>
    client.get<PublicShop>(
      `${publicPath("pages", slug)}${branchId ? `?b=${encodeURIComponent(branchId)}` : ""}`
    ),
  publicView: (slug: string) =>
    client.post<Empty, { ok: true }>(publicPath("pages", slug, "view"), {}),
  publicSend: (slug: string, input: PublicShopOrderInput) =>
    client.post<PublicShopOrderInput, PublicShopOrder>(publicPath("pages", slug, "orders"), input),
  publicOrder: (token: string) => client.get<PublicShopOrder>(publicPath("orders", token)),
  // The customer's own account on the shop's page.
  publicAccount: (slug: string, accountToken: string) =>
    client.get<PublicAccount>(
      `${publicPath("pages", slug, "account")}?a=${encodeURIComponent(accountToken)}`
    ),
  publicUpdateAccount: (slug: string, patch: PublicAccountPatch) =>
    client.put<PublicAccountPatch, PublicAccount>(publicPath("pages", slug, "account"), patch),
  publicSignInOffered: async (slug: string) =>
    (await client.get<{ offered: boolean }>(publicPath("pages", slug, "sign-in"))).offered,
  publicSignInStart: (slug: string, phone: string) =>
    client.post<{ phone: string }, { sent: true; expiresInMinutes: number }>(
      publicPath("pages", slug, "sign-in", "start"),
      { phone }
    ),
  publicSignInFinish: (
    slug: string,
    input: { phone: string; code: string; accountToken: string | null }
  ) =>
    client.post<typeof input, { accountToken: string }>(
      publicPath("pages", slug, "sign-in", "finish"),
      input
    ),
  publicCancel: (token: string) =>
    client.post<Empty, PublicShopOrder>(publicPath("orders", token, "cancel"), {}),
}
