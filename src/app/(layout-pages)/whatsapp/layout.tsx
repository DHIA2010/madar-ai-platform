import type { ReactNode } from "react"

import { RouteAccessGuard } from "@/features/authentication/components"

// The WhatsApp app's AI package (Madar One): the store's conversations and its flows.
export default function WhatsAppLayout({ children }: { children: ReactNode }) {
  return <RouteAccessGuard permission="customers:view">{children}</RouteAccessGuard>
}
