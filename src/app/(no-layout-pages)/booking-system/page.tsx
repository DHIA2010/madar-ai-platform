import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { BookingLandingPage } from "@/features/marketing-site/campaigns/booking-landing-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Madar One's booking app on a page of its own: the offer and a short form, the page its ads open.
const TITLE = "نظام حجوزات مدار | سجّل الآن"
const DESCRIPTION =
  "نظام حجوزات سحابي بالعربي للصالونات والعيادات والمراكز وكل نشاط يعمل بالمواعيد: صفحة حجز باسمك، تقويم لكل موظف بدون تعارض، رسائل تأكيد وتذكير على واتساب، باقات وبطاقات هدايا."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: ["نظام حجوزات", "برنامج حجز مواعيد", "نظام حجز صالون", "برنامج صالونات", "حجز أونلاين"],
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.bookingLanding}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.bookingLanding}/`,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "مدار",
    locale: "ar_SA",
    images: [{ url: "/images/madar-logo.png", width: 778, height: 325, alt: "مدار" }],
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
}

// ?lp= names the ad's angle; the page opens with that ad's headline.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ lp?: string | string[] }>
}) {
  const { lp } = await searchParams
  return <BookingLandingPage topic={typeof lp === "string" ? lp : null} />
}
