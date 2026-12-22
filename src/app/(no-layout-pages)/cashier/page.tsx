import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { CashierLandingPage } from "@/features/marketing-site/campaigns/cashier-landing-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Madar One's cashier on a page of its own: the offer and a short form, the page its ads open.
const TITLE = "كاشير مدار | سجّل الآن"
const DESCRIPTION =
  "كاشير سحابي بالعربي للمحلات والمطاعم والفروع المتعددة: بيع بالباركود، فاتورة إلكترونية مع QR، ورديات ومخزون لكل فرع، ويعمل بدون إنترنت. جرّبه مجاناً ٧ أيام."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: ["برنامج كاشير", "نظام نقاط بيع", "كاشير سحابي", "كاشير فاتورة إلكترونية"],
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.cashierLanding}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.cashierLanding}/`,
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
  return <CashierLandingPage topic={typeof lp === "string" ? lp : null} />
}
