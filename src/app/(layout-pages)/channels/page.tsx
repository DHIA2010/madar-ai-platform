import { ROUTES } from "@/constants/routes"

import { NotInBusiness } from "@/features/business"

import ChannelsDashboard from "./ChannelsDashboard"

// Madar Business reads its channels on its own campaign performance page, by platform.
export default function Page() {
  return (
    <NotInBusiness to={ROUTES.businessCampaigns}>
      <ChannelsDashboard />
    </NotInBusiness>
  )
}
