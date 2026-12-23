import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { BranchesLandingPage } from "@/features/marketing-site/campaigns/branches-landing-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Running several branches from Madar One: the offer and a short form, the page its ads open.
const TITLE = "إدارة الفروع من مدار | سجّل الآن"
const DESCRIPTION =
  "نظام سحابي بالعربي لإدارة الفروع: مبيعات كل فرع وتقاريره، مخزون لكل فرع مع التحويل والجرد بالباركود، وصلاحيات الموظفين، كلها في حساب واحد."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    "نظام إدارة الفروع",
    "برنامج إدارة الفروع",
    "نظام نقاط بيع متعدد الفروع",
    "مخزون الفروع",
  ],
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.branchesLanding}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.branchesLanding}/`,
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
  return <BranchesLandingPage topic={typeof lp === "string" ? lp : null} />
}
