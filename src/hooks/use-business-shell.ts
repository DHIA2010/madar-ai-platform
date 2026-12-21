"use client"

import { useEffect } from "react"

import { useWorkspace } from "@/features/workspace"

// Madar Business is its own product: only an organization that signed up to it (settings.edition
// = "business") is in it. A Madar One organization never opens it, whatever address is typed.

// What an earlier build kept on the device to let any account open Madar Business by its address.
const OLD_KEY = "madar-shell"

export function useBusinessShell() {
  const { currentOrganization } = useWorkspace()
  const edition = currentOrganization?.settings?.edition === "business"

  useEffect(() => {
    try {
      window.localStorage.removeItem(OLD_KEY)
    } catch {
      // A browser that keeps nothing has nothing to clear.
    }
  }, [])

  return {
    // The Madar Business menu and look are on.
    active: edition,
    // The organization itself is a Madar Business one.
    edition,
    // The organization is known (before that, `edition` says nothing yet).
    loaded: Boolean(currentOrganization),
  }
}
