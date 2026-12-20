"use client"

import { useCallback, useSyncExternalStore } from "react"

import { useWorkspace } from "@/features/workspace"

// Madar Business is the same app under its own menu and look. An organization that signed up
// to it (settings.edition = "business") always opens that way. Any other organization opens it
// on this device by visiting a Madar Business page (/business), and goes back by opening
// /dashboard?one -- there is no link between the two products on screen.

const KEY = "madar-shell"
const listeners = new Set<() => void>()

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY)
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

function write(value: string | null) {
  try {
    if (value) window.localStorage.setItem(KEY, value)
    else window.localStorage.removeItem(KEY)
  } catch {
    // A browser that keeps nothing: the edition then follows the page being viewed.
  }
  for (const listener of listeners) listener()
}

export function useBusinessShell() {
  const { currentOrganization } = useWorkspace()
  const edition = currentOrganization?.settings?.edition === "business"
  const device = useSyncExternalStore(subscribe, read, () => null)
  // Remembered for the organization that opened it: another account signing in on the same
  // browser opens in its own product.
  const mine = currentOrganization ? `business:${currentOrganization.id}` : null
  const enter = useCallback(() => {
    if (mine) write(mine)
  }, [mine])
  const leave = useCallback(() => write(null), [])
  return {
    // The Madar Business menu and look are on.
    active: edition || (mine !== null && device === mine),
    // The organization itself is a Madar Business one (it cannot leave).
    edition,
    // The organization is known (before that, `edition` says nothing yet).
    loaded: Boolean(currentOrganization),
    enter,
    leave,
  }
}
