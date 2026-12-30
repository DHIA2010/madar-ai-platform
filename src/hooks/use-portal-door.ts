"use client"

import { useEffect, useSyncExternalStore } from "react"

import { ROUTES } from "@/constants/routes"

import type { Portal } from "./use-portal"

// Each portal has its own doors: the pages a visitor sees before signing in (sign up, sign in,
// password reset) wear the portal's name and colour. The app cannot know the portal before
// sign-in, so it goes by the door the visitor came through: Madar Booking's own addresses
// (/auth/booking/...) and links carrying ?product=booking, and the device remembers it
// afterwards. A device last used by an account of another portal follows that account (see
// admin-layout).

const KEY = "madar-portal-door"
const listeners = new Set<() => void>()

function fromLink(): Portal | null {
  try {
    if (window.location.pathname.startsWith("/auth/booking")) return "booking"
    const product = new URLSearchParams(window.location.search).get("product")
    return product === "booking" ? "booking" : product === "one" ? "one" : null
  } catch {
    return null
  }
}

// On the way to Madar Admin (Madar's own staff console): no portal's customer is signing in.
function forStaff(): boolean {
  try {
    const next = new URLSearchParams(window.location.search).get("next") ?? ""
    return next.startsWith(ROUTES.madarAdmin)
  } catch {
    return false
  }
}

function read(): Portal {
  if (forStaff()) return "one"
  const linked = fromLink()
  if (linked) return linked
  try {
    return window.localStorage.getItem(KEY) === "booking" ? "booking" : "one"
  } catch {
    return "one"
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

export function rememberPortalDoor(portal: Portal) {
  try {
    if (portal === "one") window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, portal)
  } catch {
    // A browser that keeps nothing: the door then follows the link alone.
  }
  for (const listener of listeners) listener()
}

// The portal whose door this visitor is at.
export function usePortalDoor(): Portal {
  const door = useSyncExternalStore(subscribe, read, () => "one" as Portal)
  useEffect(() => {
    const linked = fromLink()
    if (linked) rememberPortalDoor(linked)
  }, [])
  return door
}

// Whether the sign-in page is Madar's own staff's (no portal is asked of them).
export function usePortalDoorForStaff(): boolean {
  return useSyncExternalStore(subscribe, forStaff, () => false)
}

// A portal's own sign-in and sign-up addresses.
export const PORTAL_DOORS: Record<Portal, { login: string; register: string }> = {
  one: { login: ROUTES.login, register: ROUTES.register },
  booking: { login: ROUTES.bookingLogin, register: ROUTES.bookingRegister },
}
