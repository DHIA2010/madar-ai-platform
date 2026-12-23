import { Suspense } from "react"

import { BusinessAutomationPage } from "@/features/business"

// Reads the address (the automation just saved in the builder), so it waits for it.
export default function Page() {
  return (
    <Suspense>
      <BusinessAutomationPage />
    </Suspense>
  )
}
