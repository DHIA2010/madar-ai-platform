import { Suspense } from "react"

import { StoreInboxHub } from "@/features/business"

// صندوق الوارد: the conversations, their AI, the tickets, the flows and the tickets' automation
// in one page (its tabs read the address, so a tab can be linked to).
export default function Page() {
  return (
    <Suspense>
      <StoreInboxHub />
    </Suspense>
  )
}
