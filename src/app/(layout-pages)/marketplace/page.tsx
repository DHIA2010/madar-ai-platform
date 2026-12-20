import { Suspense } from "react"

import { ROUTES } from "@/constants/routes"

import { ApplicationsMarketplace } from "@/features/applications"
import { NotInBusiness } from "@/features/business"

// ?section= read on the client.
export default function Page() {
  return (
    <Suspense>
      <NotInBusiness to={ROUTES.accountBilling}>
        <ApplicationsMarketplace />
      </NotInBusiness>
    </Suspense>
  )
}
