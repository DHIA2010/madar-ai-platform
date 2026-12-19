import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { MadarBusinessLandingPage } from "@/features/marketing-site/business/madar-business-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Madar Business's public page: ad spend against leads, deals and invoices, for companies.
const TITLE = "مدار للأعمال | اعرف أي إعلان جاب لك صفقات"
const DESCRIPTION =
  "مدار للأعمال يربط إنفاقك على جوجل وميتا وسناب شات وتيك توك بالعملاء المحتملين والصفقات والفواتير، فترى تكلفة كل عميل وكل صفقة والعائد الحقيقي لكل حملة."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.businessLanding}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.businessLanding}/`,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "مدار للأعمال",
    locale: "ar_SA",
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
}

export default function Page() {
  return <MadarBusinessLandingPage />
}
