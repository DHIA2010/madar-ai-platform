import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { MadarBusinessContactPage } from "@/features/marketing-site/business/madar-business-contact-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// Madar Business's contact form: the page its ads open.
const TITLE = "اطلب عرضًا توضيحيًا | مدار للأعمال"
const DESCRIPTION =
  "اترك بياناتك وسيتواصل معك فريق مدار للأعمال ليريك كيف تربط إنفاقك الإعلاني بالعملاء المحتملين والصفقات."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.businessContact}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.businessContact}/`,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "مدار للأعمال",
    locale: "ar_SA",
  },
}

// ?lp= names the ad's angle; the page opens with that ad's headline.
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ lp?: string | string[] }>
}) {
  const { lp } = await searchParams
  return <MadarBusinessContactPage topic={typeof lp === "string" ? lp : null} />
}
