"use client"

import { getActiveApplications } from "@/features/applications"
import { PluginsPage } from "@/features/plugins"
import { useWorkspace } from "@/features/workspace"

// الإضافات as a page of its own: the cashier's plugins as small tiles, each with its switch. For
// a portal with no Apps page (Madar POS); Madar One has them inside its Apps page.
export default function Page() {
  const { currentOrganization } = useWorkspace()
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  return <PluginsPage compact hasPos={hasPos} />
}
