import type { ReactNode } from "react"

import { BusinessArea } from "@/features/business"
import { RouteAccessGuard } from "@/features/authentication/components"

// The CRM, the support desk and the ads-and-leads pages: each opens with its app (BusinessArea).
export default function BusinessLayout({ children }: { children: ReactNode }) {
  return (
    <RouteAccessGuard permission="customers:view">
      <BusinessArea>{children}</BusinessArea>
    </RouteAccessGuard>
  )
}
