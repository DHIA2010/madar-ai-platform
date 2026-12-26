import { Suspense } from "react"

import { BusinessChatFlowEditorPage } from "@/features/business"

// The builder, for a new conversation flow (blank, or from a ready-made one named in the address).
export default function Page() {
  return (
    <Suspense>
      <BusinessChatFlowEditorPage />
    </Suspense>
  )
}
