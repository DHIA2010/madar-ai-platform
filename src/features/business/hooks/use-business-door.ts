"use client"

import { useEffect, useSyncExternalStore } from "react"

import { ROUTES } from "@/constants/routes"

// Madar Business is its own product with its own customers, so the pages a visitor sees before
// signing in (sign up, sign in, password reset) wear its brand too. The app cannot know the
// product before sign-in, so it goes by the door the visitor came through: the link from Madar
// Business's site carries ?product=business, and the device remembers it afterwards. A device
// last used by a Madar One account forgets it (see admin-layout).

const KEY = "madar-door"
const listeners = new Set<() => void>()

function fromLink(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("product") === "business"
  } catch {
    return false
  }
}

// On the way to Madar Admin (Madar's own staff console): neither product's customer is signing in,
// so the page keeps Madar's own look whatever account this device was last used by.
function forStaff(): boolean {
  try {
    const next = new URLSearchParams(window.location.search).get("next") ?? ""
    return next.startsWith(ROUTES.madarAdmin)
  } catch {
    return false
  }
}

function read(): boolean {
  if (forStaff()) return false
  if (fromLink()) return true
  try {
    return window.localStorage.getItem(KEY) === "business"
  } catch {
    return false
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

export function rememberBusinessDoor(on: boolean) {
  try {
    if (on) window.localStorage.setItem(KEY, "business")
    else window.localStorage.removeItem(KEY)
  } catch {
    // A browser that keeps nothing: the brand then follows the link alone.
  }
  for (const listener of listeners) listener()
}

// True when this visitor is Madar Business's.
export function useBusinessDoor(): boolean {
  const business = useSyncExternalStore(subscribe, read, () => false)
  useEffect(() => {
    if (fromLink()) rememberBusinessDoor(true)
  }, [])
  return business
}
