import type { ReactNode } from "react"

import { RouteAccessGuard } from "@/features/authentication/components"

// The Electronic Menu app: open to anyone who may see the menu and work its orders.
export default function MenuLayout({ children }: { children: ReactNode }) {
  return <RouteAccessGuard permission="menu:view">{children}</RouteAccessGuard>
}
