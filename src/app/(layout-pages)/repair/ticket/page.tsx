import { Suspense } from "react"

import { RepairTicketPage } from "@/features/repair"

// ?id= read on the client.
export default function Page() {
  return (
    <Suspense>
      <RepairTicketPage />
    </Suspense>
  )
}
