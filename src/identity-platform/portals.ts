// Madar's portals: one platform underneath, sold through separate doors. A portal has its own
// sign-up and sign-in pages, its own menu and look, and its own customers. An organization is in
// the portals written on it (settings.portals, their names with commas between: organization
// settings hold plain values) -- the one it signed up through, or the ones Madar Admin ticked --
// and in Madar One when nothing is written.
//
//   one      Madar One: the apps platform.
//   booking  Madar Booking (مدار للحجوزات): the Booking app's features as a product of its own.

export const PORTALS = ["one", "booking"] as const
export type Portal = (typeof PORTALS)[number]

// The application a portal is built on: tried on sign-up, and what its billing page sells.
export const PORTAL_APPLICATION: Partial<Record<Portal, "booking">> = { booking: "booking" }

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
  product?: "booking"
} {
  const portals = portalsOf(settings)
  return portals.length === 1 && portals[0] === "booking" ? { product: "booking" } : {}
}
