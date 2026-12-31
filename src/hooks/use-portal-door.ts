"use client"

import { useEffect, useSyncExternalStore } from "react"

import { ROUTES } from "@/constants/routes"

import { type Portal, PORTALS } from "./use-portal"

// Each portal has its own doors: the pages a visitor sees before signing in (sign up, sign in,
// password reset) wear the portal's name and colour. The app cannot know the portal before
// sign-in, so it goes by the door the visitor came through: Madar Booking's own addresses
// (/auth/booking/...), Madar One's own sign-in and sign-up addresses, and links carrying
// ?product=..., and the device remembers it afterwards for the pages every portal shares
// (password reset, email confirmation) and for where a signed-out visitor is sent. A device last
// used by an account of another portal follows that account (see portal-shell).

const KEY = "madar-portal-door"
const listeners = new Set<() => void>()

function fromLink(): Portal | null {
  try {
    const product = new URLSearchParams(window.location.search).get("product")
    const named = PORTALS.find((portal) => portal === product)
    if (named) return named
    const path = window.location.pathname.replace(/\/+$/, "")
    if (path.startsWith("/auth/booking")) return "booking"
    if (path.startsWith("/auth/pos")) return "pos"
    // Madar One's own addresses are Madar One's, whatever this device opened last: a portal's
    // name on another portal's address leaves its accounts with no page to sign in at.
    return path === ROUTES.login || path === ROUTES.register ? "one" : null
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
  return remembered()
}

// The portal this device was last used in.
function remembered(): Portal {
  try {
    const kept = window.localStorage.getItem(KEY)
    return PORTALS.find((portal) => portal === kept) ?? "one"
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
  pos: { login: ROUTES.posLogin, register: ROUTES.posRegister },
}

// The sign-in page of the door this visitor is at (for the links back to it).
export function usePortalLogin(): string {
  return PORTAL_DOORS[usePortalDoor()].login
}

// Where a visitor who is signed out of a page of the app is sent to sign in: the portal this
// device was last used in (Madar's own staff console has no portal).
export function signInPathFrom(pathname: string): string {
  if (pathname.startsWith(ROUTES.madarAdmin)) return ROUTES.login
  return PORTAL_DOORS[remembered()].login
}
