"use client"

import { useEffect } from "react"

import { useWorkspace } from "@/features/workspace"

// One platform (27 December 2026): Madar Business is part of Madar One, so there is no separate
// menu, look or door any more. The hook stays so older screens keep compiling; it always says
// "Madar One". What used to be Business-only now follows the account's apps (the CRM app, the
// WhatsApp app's AI package).

// What earlier builds kept on the device.
const OLD_KEYS = ["madar-shell", "madar-door"]

export function useBusinessShell() {
  const { currentOrganization } = useWorkspace()

  useEffect(() => {
    try {
      for (const key of OLD_KEYS) window.localStorage.removeItem(key)
    } catch {
      // A browser that keeps nothing has nothing to clear.
    }
  }, [])

  return {
    active: false,
    edition: false,
    loaded: Boolean(currentOrganization),
  }
}
