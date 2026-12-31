"use client"

import { useCallback, useSyncExternalStore } from "react"

import { ROUTES } from "@/constants/routes"

import { useWorkspace } from "@/features/workspace"

// Madar's portals: one platform underneath, sold through separate doors (the server's side is
// identity-platform/portals.ts). An organization is in the portals written on it -- the one it
// signed up through, or the ones Madar Admin ticked -- and in Madar One when nothing is written.
// A portal has its own menu, look and sign-in pages; an account of one portal never sees another.
//
//   one      Madar One: the apps platform.
//   booking  Madar Booking (مدار للحجوزات).
//   pos      Madar POS (مدار لنقاط البيع).

export const PORTALS = ["one", "booking", "pos"] as const
export type Portal = (typeof PORTALS)[number]
// A portal that is a product of its own (every one but Madar One).
export type PortalProduct = Exclude<Portal, "one">

// How each portal is called.
export const PORTAL_NAME: Record<Portal, string> = {
  one: "مدار ون",
  booking: "مدار للحجوزات",
  pos: "مدار لنقاط البيع",
}

// Where each portal opens.
export const PORTAL_HOME: Record<Portal, string> = {
  one: ROUTES.dashboard,
  booking: ROUTES.booking,
  pos: ROUTES.dashboard,
}

// What a portal of its own says on the pages around it: beside Madar's mark, on its sign-in and
// sign-up pages, and to a new account.
export const PORTAL_PRODUCT: Record<
  PortalProduct,
  {
    // Beside Madar's mark: «مدار» + this.
    badge: string
    alt: string
    // The application its billing page sells (the server's PORTAL_APPLICATION).
    application: "booking" | "pos"
    // Its own colour over Madar's design (a class on <html>), when it has one.
    lookClassName: string | null
    loginHeading: string
    loginSubheading: string
    signupSubheading: string
    companyLabel: string
    companyPlaceholder: string
    welcome: string
  }
> = {
  booking: {
    badge: "للحجوزات",
    alt: "مدار للحجوزات Madar Booking",
    application: "booking",
    lookClassName: "madar-booking",
    loginHeading: "مرحباً بك في مدار للحجوزات",
    loginSubheading: "سجّل الدخول لإدارة حجوزاتك ومواعيدك.",
    signupSubheading: "أنشئ حساب نشاطك وابدأ باستقبال الحجوزات خلال دقائق.",
    companyLabel: "اسم النشاط",
    companyPlaceholder: "اسم صالونك أو عيادتك أو مركزك",
    welcome:
      "حسابك في مدار للحجوزات جاهز، وتجربتك المجانية بدأت. أضف خدماتك ومقدميها وافتح صفحة الحجز لعملائك.",
  },
  pos: {
    badge: "لنقاط البيع",
    alt: "مدار لنقاط البيع Madar POS",
    application: "pos",
    lookClassName: null,
    loginHeading: "مرحباً بك في مدار لنقاط البيع",
    loginSubheading: "سجّل الدخول لإدارة مبيعاتك ومخزونك وفروعك.",
    signupSubheading: "أنشئ حساب نشاطك وابدأ البيع من الكاشير خلال دقائق.",
    companyLabel: "اسم النشاط",
    companyPlaceholder: "اسم متجرك أو مطعمك أو مقهاك",
    welcome:
      "حسابك في مدار لنقاط البيع جاهز، وتجربتك المجانية بدأت. أضف منتجاتك وافتح الكاشير وابدأ البيع.",
  },
}
export const portalProductOf = (portal: Portal) =>
  portal === "one" ? null : PORTAL_PRODUCT[portal]

export function portalsOfSettings(settings: { portals?: string } | null | undefined): Portal[] {
  const written = typeof settings?.portals === "string" ? settings.portals.split(",") : []
  const kept = PORTALS.filter((portal) => written.includes(portal))
  return kept.length > 0 ? kept : ["one"]
}

// An organization in several portals: the one this device last opened it in.
const KEY = "madar-portal"
const listeners = new Set<() => void>()

function chosen(organizationId: string | undefined): string | null {
  if (!organizationId) return null
  try {
    return window.localStorage.getItem(`${KEY}:${organizationId}`)
  } catch {
    return null
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

export function usePortal() {
  const { currentOrganization } = useWorkspace()
  const organizationId = currentOrganization?.id
  const portals = portalsOfSettings(currentOrganization?.settings)
  const kept = useSyncExternalStore(
    subscribe,
    () => chosen(organizationId),
    () => null
  )
  const portal: Portal = portals.find((entry) => entry === kept) ?? portals[0]

  const switchTo = useCallback(
    (next: Portal) => {
      if (!organizationId) return
      try {
        window.localStorage.setItem(`${KEY}:${organizationId}`, next)
      } catch {
        // A browser that keeps nothing stays in the organization's first portal.
      }
      for (const listener of listeners) listener()
    },
    [organizationId]
  )

  return {
    // The portal whose menu and look are on.
    portal,
    // Every portal the organization is in (more than one only when Madar Admin gave it).
    portals,
    // The organization is known (before that, `portal` says nothing yet).
    loaded: Boolean(currentOrganization),
    switchTo,
  }
}
