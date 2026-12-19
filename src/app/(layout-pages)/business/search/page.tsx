import { Suspense } from "react"

import { BusinessSearchPage } from "@/features/business"

// The page reads Google's answer from the address after a sign-in.
export default function Page() {
  return (
    <Suspense>
      <BusinessSearchPage />
    </Suspense>
  )
}
