import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { UnifiedInventoryLandingPage } from "@/features/marketing-site/campaigns/unified-inventory-page"
import { MARKETING_SITE_URL } from "@/features/marketing-site/marketing-constants"

// The "مخزون واحد" ad's landing page: one stock for the shop and the online store.
const TITLE = "مخزون واحد لمحلك ومتجرك الإلكتروني | مدار"
const DESCRIPTION =
  "اربط كاشير محلك مع متجرك على سلة أو زد: كل بيع في المحل يحدّث مخزون المتجر تلقائياً، فلا تبيع أونلاين منتجاً خلص في المحل. جرّب مدار مجاناً ٧ أيام."

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: [
    "ربط مخزون المحل مع المتجر الإلكتروني",
    "ربط سلة مع الكاشير",
    "مزامنة المخزون سلة",
    "ربط زد مع نقاط البيع",
  ],
  alternates: { canonical: `${MARKETING_SITE_URL}${ROUTES.unifiedInventory}/` },
  openGraph: {
    type: "website",
    url: `${MARKETING_SITE_URL}${ROUTES.unifiedInventory}/`,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "مدار",
    locale: "ar_SA",
    images: [{ url: "/images/madar-logo.png", width: 778, height: 325, alt: "مدار" }],
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
}

export default function Page() {
  return <UnifiedInventoryLandingPage />
}
