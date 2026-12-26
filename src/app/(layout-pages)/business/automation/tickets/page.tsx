import { Suspense } from "react"

import { BusinessAutomationPage } from "@/features/business"

// The rules that work on support tickets (the same page as the sales rules, on its own list).
export default function Page() {
  return (
    <Suspense>
      <BusinessAutomationPage scope="tickets" />
    </Suspense>
  )
}
