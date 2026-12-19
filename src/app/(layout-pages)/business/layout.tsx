import type { ReactNode } from "react"

import { BusinessArea } from "@/features/business"
import { RouteAccessGuard } from "@/features/authentication/components"

// Madar Business: open to anyone who may see the ad campaigns it is built on.
export default function BusinessLayout({ children }: { children: ReactNode }) {
  return (
    <RouteAccessGuard permission="campaigns:view">
      <BusinessArea>{children}</BusinessArea>
    </RouteAccessGuard>
  )
}
