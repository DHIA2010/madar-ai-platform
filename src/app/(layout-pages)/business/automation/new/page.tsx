import { Suspense } from "react"

import { BusinessAutomationEditorPage } from "@/features/business"

// The builder, for a new automation (blank, from a ready-made one, or as a copy: the address
// says which).
export default function Page() {
  return (
    <Suspense>
      <BusinessAutomationEditorPage />
    </Suspense>
  )
}
