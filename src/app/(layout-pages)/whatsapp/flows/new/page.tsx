import { Suspense } from "react"

import { StoreChatFlowEditorPage } from "@/features/business"

// The builder, for a new flow (blank, or from a ready-made one named in the address).
export default function Page() {
  return (
    <Suspense>
      <StoreChatFlowEditorPage />
    </Suspense>
  )
}
