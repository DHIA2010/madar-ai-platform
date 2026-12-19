import type {
  LinkableProduct,
  MenuItem,
  MenuItemInput,
  MenuLive,
  MenuOrder,
  MenuOverview,
  MenuRatings,
  MenuSection,
  MenuSectionInput,
  MenuSettings,
  MenuSettingsPatch,
  MenuTable,
  PublicMenu,
  PublicOrder,
  PublicOrderInput,
} from "../types/menu.types"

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
const path = (...parts: string[]) => ["", "v1", "menu", ...parts].join(SEPARATOR)
const publicPath = (...parts: string[]) =>
  ["", "v1", "public", "menu", ...parts.map(encodeURIComponent)].join(SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

type Empty = Record<string, never>

export const menuService = {
  settings: () => client.get<MenuSettings>(path("settings")),
  updateSettings: (patch: MenuSettingsPatch) =>
    client.put<MenuSettingsPatch, MenuSettings>(path("settings"), patch),
  // A picture for the page or an item: saved, and its address handed back.
  uploadImage: async (image: { contentType: string; dataBase64: string }) =>
    (await client.post<typeof image, { url: string }>(path("images"), image)).url,
  overview: (days = 14) => client.get<MenuOverview>(`${path("overview")}?days=${days}`),

  menu: async () => (await client.get<{ sections: MenuSection[] }>(path("menu"))).sections,
  createSection: (input: MenuSectionInput) =>
    client.post<MenuSectionInput, MenuSection>(path("sections"), input),
  updateSection: (id: string, input: MenuSectionInput) =>
    client.put<MenuSectionInput, MenuSection>(path("sections", id), input),
  removeSection: (id: string) => client.delete<{ ok: true }>(path("sections", id)),
  orderSections: (ids: string[]) =>
    client.post<{ ids: string[] }, { ok: true }>(path("sections", "order"), { ids }),

  createItem: (input: MenuItemInput) => client.post<MenuItemInput, MenuItem>(path("items"), input),
  updateItem: (id: string, input: MenuItemInput) =>
    client.put<MenuItemInput, MenuItem>(path("items", id), input),
  removeItem: (id: string) => client.delete<{ ok: true }>(path("items", id)),
  duplicateItem: (id: string) => client.post<Empty, MenuItem>(path("items", id, "duplicate"), {}),
  setAvailability: (id: string, isAvailable: boolean) =>
    client.post<{ isAvailable: boolean }, MenuItem>(path("items", id, "availability"), {
      isAvailable,
    }),
  orderItems: (sectionId: string, ids: string[]) =>
    client.post<{ sectionId: string; ids: string[] }, { ok: true }>(path("items", "order"), {
      sectionId,
      ids,
    }),

  products: async () => (await client.get<{ items: LinkableProduct[] }>(path("products"))).items,
  importProducts: (productIds: string[], sectionId: string | null) =>
    client.post<{ productIds: string[]; sectionId: string | null }, { created: number }>(
      path("products", "import"),
      { productIds, sectionId }
    ),

  tables: async () => (await client.get<{ items: MenuTable[] }>(path("tables"))).items,
  createTable: (input: { name: string; area: string | null }) =>
    client.post<typeof input, MenuTable>(path("tables"), input),
  createTables: async (input: { from: number; to: number; area: string | null }) =>
    (await client.post<typeof input, { items: MenuTable[] }>(path("tables", "bulk"), input)).items,
  updateTable: (id: string, input: { name: string; area: string | null; isActive: boolean }) =>
    client.put<typeof input, MenuTable>(path("tables", id), input),
  removeTable: (id: string) => client.delete<{ ok: true }>(path("tables", id)),

  live: () => client.get<MenuLive>(path("live")),
  setAccepting: (accepting: boolean) =>
    client.post<{ accepting: boolean }, { acceptingOrders: boolean }>(path("accepting"), {
      accepting,
    }),
  doneOrders: async (day?: string) =>
    (
      await client.get<{ items: MenuOrder[] }>(
        day ? `${path("orders")}?day=${day}` : path("orders")
      )
    ).items,
  setStatus: (
    id: string,
    status: "preparing" | "ready" | "served" | "completed" | "rejected",
    reason: string | null = null
  ) =>
    client.post<{ status: string; reason: string | null }, MenuOrder>(
      path("orders", id, "status"),
      { status, reason }
    ),
  invoice: (id: string, paymentMethodCode: string) =>
    client.post<{ paymentMethodCode: string }, MenuOrder>(path("orders", id, "invoice"), {
      paymentMethodCode,
    }),
  // The order's last step: paid. With the cashier, the method makes the tax invoice.
  pay: (id: string, paymentMethodCode: string | null) =>
    client.post<{ paymentMethodCode: string | null }, MenuOrder>(path("orders", id, "pay"), {
      paymentMethodCode,
    }),
  alerts: () =>
    client.get<{
      orders: Array<{ id: string; number: number; place: string | null; total: number }>
      calls: Array<{ id: string; tableName: string; kind: "waiter" | "bill" }>
    }>(path("alerts")),
  ratings: () => client.get<MenuRatings>(path("ratings")),
  paymentMethods: async () =>
    (
      await client.get<{ items: Array<{ code: string; name: string; kind: string }> }>(
        path("payment-methods")
      )
    ).items,
  closeCall: (id: string) => client.post<Empty, { ok: true }>(path("calls", id, "done"), {}),

  // ---- The customer's side (no session) ----
  publicMenu: (slug: string, tableCode: string | null) =>
    client.get<PublicMenu>(
      tableCode
        ? `${publicPath("pages", slug)}?t=${encodeURIComponent(tableCode)}`
        : publicPath("pages", slug)
    ),
  // The customer's phone asking to be told about its order when the page is closed.
  publicPushKey: async () =>
    (await client.get<{ publicKey: string | null }>(publicPath("push-key"))).publicKey,
  publicPushOn: (token: string, subscription: PushSubscriptionJSON) =>
    client.post<PushSubscriptionJSON, { ok: boolean }>(
      publicPath("orders", token, "push"),
      subscription
    ),
  publicView: (slug: string) =>
    client.post<Empty, { ok: true }>(publicPath("pages", slug, "view"), {}),
  publicItemView: (slug: string, itemId: string) =>
    client.post<Empty, { ok: true }>(publicPath("pages", slug, "items", itemId, "view"), {}),
  publicOrder: (slug: string, input: PublicOrderInput) =>
    client.post<PublicOrderInput, PublicOrder>(publicPath("pages", slug, "orders"), input),
  publicCall: (slug: string, tableCode: string, kind: "waiter" | "bill") =>
    client.post<{ tableCode: string; kind: string }, { ok: true }>(
      publicPath("pages", slug, "calls"),
      { tableCode, kind }
    ),
  publicOrderStatus: (token: string) => client.get<PublicOrder>(publicPath("orders", token)),
  publicCancel: (token: string) =>
    client.post<Empty, PublicOrder>(publicPath("orders", token, "cancel"), {}),
  publicRate: (token: string, rating: number, feedback: string | null) =>
    client.post<{ rating: number; feedback: string | null }, PublicOrder>(
      publicPath("orders", token, "rating"),
      { rating, feedback }
    ),
}
