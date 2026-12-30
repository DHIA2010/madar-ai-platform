"use client"

import { useCallback, useSyncExternalStore } from "react"

import { useWorkspace } from "@/features/workspace"

// Madar's portals: one platform underneath, sold through separate doors (the server's side is
// identity-platform/portals.ts). An organization is in the portals written on it -- the one it
// signed up through, or the ones Madar Admin ticked -- and in Madar One when nothing is written.
// A portal has its own menu, look and sign-in pages; an account of one portal never sees another.
//
//   one      Madar One: the apps platform.
//   booking  Madar Booking (مدار للحجوزات).

export const PORTALS = ["one", "booking"] as const
export type Portal = (typeof PORTALS)[number]

// How each portal is called, and where it opens.
export const PORTAL_NAME: Record<Portal, string> = {
  one: "مدار ون",
  booking: "مدار للحجوزات",
}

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
