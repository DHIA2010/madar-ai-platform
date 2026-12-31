// Madar's portals: one platform underneath, sold through separate doors. A portal has its own
// sign-up and sign-in pages, its own menu and look, and its own customers. An organization is in
// the portals written on it (settings.portals, their names with commas between: organization
// settings hold plain values) -- the one it signed up through, or the ones Madar Admin ticked --
// and in Madar One when nothing is written.
//
//   one      Madar One: the apps platform.
//   booking  Madar Booking (مدار للحجوزات): the Booking app's features as a product of its own.
//   pos      Madar POS (مدار لنقاط البيع): the cashier and everything that comes with it.

export const PORTALS = ["one", "booking", "pos"] as const
export type Portal = (typeof PORTALS)[number]
// A portal that is a product of its own (every one but Madar One).
export type PortalProduct = Exclude<Portal, "one">

// The application a portal is built on: tried on sign-up, and what its billing page sells.
export const PORTAL_APPLICATION: Record<PortalProduct, "booking" | "pos"> = {
  booking: "booking",
  pos: "pos",
}
// The applications that are a portal's own product: off Madar One's apps page, still sold (on
// the portal's billing page, and by Madar's sales team in a quote).
export const PORTAL_APPLICATIONS: readonly string[] = Object.values(PORTAL_APPLICATION)
export const portalApplicationOf = (portal: Portal) =>
  portal === "one" ? undefined : PORTAL_APPLICATION[portal]

// How a portal is called in an email, and to Madar's own sales team.
export const PORTAL_BRAND: Record<PortalProduct, string> = {
  booking: "Madar Booking",
  pos: "Madar POS",
}
export const PORTAL_BRAND_AR: Record<PortalProduct, string> = {
  booking: "مدار للحجوزات",
  pos: "مدار لنقاط البيع",
}
export const isPortalProduct = (value: unknown): value is PortalProduct =>
  isPortal(value) && value !== "one"

// A portal's application is off Madar One's apps page. The cashier's prices stay on Madar's
// website all the same (its buttons there lead to Madar POS's own sign-up): it is what most
// visitors come for.
export const APPLICATIONS_KEPT_ON_WEBSITE: readonly string[] = ["pos"]

export const isPortal = (value: unknown): value is Portal =>
  typeof value === "string" && (PORTALS as readonly string[]).includes(value)

// The portals an organization is in, in Madar's own order. Never empty.
export function portalsOf(settings: Record<string, unknown> | null | undefined): Portal[] {
  const written = typeof settings?.portals === "string" ? settings.portals.split(",") : []
  const kept = PORTALS.filter((portal) => written.includes(portal))
  return kept.length > 0 ? kept : ["one"]
}

// As it is written on the organization.
export const portalsSetting = (portals: readonly Portal[]) =>
  PORTALS.filter((portal) => portals.includes(portal)).join(",")

// The name an email to this organization's people wears: a portal's own when the organization is
// in that portal alone, Madar's otherwise.
export function emailProductOf(settings: Record<string, unknown> | null | undefined): {
  product?: PortalProduct
} {
  const portals = portalsOf(settings)
  const only = portals.length === 1 ? portals[0] : "one"
  return only === "one" ? {} : { product: only }
}
