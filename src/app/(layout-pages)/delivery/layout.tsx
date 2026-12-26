import type { ReactNode } from "react"

import { RouteAccessGuard } from "@/features/authentication/components"

// The add-on «التوصيل والطلب أونلاين»: open to anyone who works the cashier.
export default function DeliveryLayout({ children }: { children: ReactNode }) {
  return <RouteAccessGuard permission="pos:view">{children}</RouteAccessGuard>
}
