import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { StoreChatLandingPage } from "@/features/marketing-site/campaigns/store-chat-landing-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Madar's AI chat assistant for online stores: the offer and a short form, the page its ads open.
const TITLE = "مساعد محادثات ذكي لمتاجر سلة وزد وشوبيفاي | مدار"
const DESCRIPTION =
  "مساعد ذكي يرد على عملاء متجرك بالعربي على واتساب وإنستغرام وماسنجر: حالة الطلب، المنتجات، سياسات المتجر، تحديثات الطلب وتذكير السلة المتروكة."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    "شات بوت سلة",
    "شات بوت زد",
    "مساعد ذكي للمتاجر الإلكترونية",
    "رد آلي واتساب للمتجر",
    "السلات المتروكة",
  ],
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.storeChatLanding}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.storeChatLanding}/`,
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
  return <StoreChatLandingPage topic={typeof lp === "string" ? lp : null} />
}
