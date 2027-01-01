import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { ExplorePage } from "@/features/marketing-site/campaigns/explore-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// «احجز مع مدار»: the public directory of businesses that take bookings through Madar Booking.
const TITLE = "احجز مع مدار | صالونات وعيادات ومراكز تحجز منها أونلاين"
const DESCRIPTION =
  "اختر مدينتك ونوع النشاط واحجز موعدك في دقيقة: صالونات نسائية، حلاقة رجالية، عيادات، سبا ومراكز رياضية تستقبل حجوزاتها عبر مدار."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.explore}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.explore}/`,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "مدار",
    locale: "ar_SA",
    images: [{ url: "/images/madar-logo.png", width: 778, height: 325, alt: "مدار" }],
  },
}

export default function Page() {
  return <ExplorePage />
}
