import { Suspense } from "react"

import { BusinessLeadsPage } from "@/features/business"

// The page reads the campaign it was opened for from the address.
export default function Page() {
  return (
    <Suspense>
      <BusinessLeadsPage />
    </Suspense>
  )
}
