import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

export const MARKETING_SITE_URL = "https://www.madar.my"
export const MADAR_APP_URL = "https://app.madar.my"
export const MADAR_CONTACT_EMAIL = "support@madar.my"
// Madar's support WhatsApp number, in the form wa.me links take (country code, no + or zeros).
export const MADAR_SUPPORT_WHATSAPP = "966535033146"

export const MADAR_REGISTER_URL = `${MADAR_APP_URL}${ROUTES.register}`
export const MADAR_LOGIN_URL = `${MADAR_APP_URL}${ROUTES.login}`
// Madar POS's own sign-up: where the cashier's prices and pages lead.
export const MADAR_POS_REGISTER_URL = `${MADAR_APP_URL}${ROUTES.posRegister}`

// The product a page of the website is about, when it is one with doors of its own (Madar
// Booking, Madar POS): every sign-up and sign-in link on that page leads to that product's own
// pages, not Madar One's, and "talk to sales" opens that product's own page (its form reaches the
// sales team marked with the product), and "the blog" is that product's own sections of it.
export type MarketingDoor = "booking" | "pos"
export function marketingDoorUrls(door?: MarketingDoor | null) {
  if (door === "booking") {
    return {
      register: `${MADAR_APP_URL}${ROUTES.bookingRegister}`,
      login: `${MADAR_APP_URL}${ROUTES.bookingLogin}`,
      sales: ROUTES.bookingLanding,
      blog: ROUTES.blogProduct("booking"),
    }
  }
  if (door === "pos") {
    return {
      register: MADAR_POS_REGISTER_URL,
      login: `${MADAR_APP_URL}${ROUTES.posLogin}`,
      sales: ROUTES.cashierLanding,
      blog: ROUTES.blogProduct("pos"),
    }
  }
  return {
    register: MADAR_REGISTER_URL,
    login: MADAR_LOGIN_URL,
    sales: ROUTES.contactSales,
    blog: ROUTES.blog,
  }
}
// Madar's demo meeting on Cal.com, booked right after the "talk to sales" form.
export const MADAR_DEMO_CAL_LINK = "madar/30min"
// Madar's Google Tag Manager container (ad pixels and conversion tracking): on the whole marketing
// site, and in the app on the sign-up pages only (see SignUpFunnelTagManager).
export const MARKETING_GTM_CONTAINER_ID = "GTM-TWXLZT69"

// madar.my and www.madar.my resolve to the same frontend service as app.madar.my (same ALB,
// host-header routed) -- this is the single source of truth for which hostnames get the public
// marketing experience instead of the product. Shared between the root layout (html lang/dir)
// and the root page (marketing homepage vs. redirect into the app).
const MARKETING_HOSTNAMES = new Set(["madar.my", "www.madar.my"])

export function isMarketingHostname(rawHost: string): boolean {
  const host = rawHost.split(":")[0]?.toLowerCase() ?? ""
  return MARKETING_HOSTNAMES.has(host)
}

// The product's own host (app.madar.my), where sign-up happens.
export function isMadarAppHostname(rawHost: string): boolean {
  const host = rawHost.split(":")[0]?.toLowerCase() ?? ""
  return host === new URL(MADAR_APP_URL).hostname
}

// Homepage-relative (not bare "#...") so these still resolve from /privacy and /terms too.
export const MARKETING_NAV_LINKS = [
  { label: "الحلول", href: ROUTES.marketing.product },
  { label: "المزايا", href: ROUTES.marketing.features },
  { label: "التكاملات", href: ROUTES.marketing.integrations },
  { label: "الأسعار", href: ROUTES.marketing.pricing },
  { label: "الأسئلة الشائعة", href: ROUTES.marketing.faq },
  { label: "المدونة", href: ROUTES.blog },
] as const

export type IntegrationCategory = "stores" | "ads" | "analytics"

export interface IntegrationEntry {
  name: string
  logo: string
  category: IntegrationCategory
  description: string
}

export const INTEGRATION_CATEGORY_LABEL: Record<IntegrationCategory, string> = {
  stores: "متاجر",
  ads: "إعلانات",
  analytics: "التحليلات",
}

export const MARKETING_INTEGRATIONS: IntegrationEntry[] = [
  {
    name: "سلة",
    logo: ASSETS.platforms.salla,
    category: "stores",
    description:
      "المنتجات والطلبات والعملاء تتزامن تلقائيًا، ويمكن تثبيت مدار من متجر تطبيقات سلة.",
  },
  {
    name: "زد",
    logo: ASSETS.platforms.zid,
    category: "stores",
    description: "ربط متجرك على زد بضغطات، ويمكن تثبيت مدار مباشرة من سوق تطبيقات زد.",
  },
  {
    name: "Shopify",
    logo: ASSETS.platforms.shopify,
    category: "stores",
    description: "مزامنة المنتجات والطلبات والعملاء من متجرك على شوبيفاي.",
  },
  {
    name: "Google Ads",
    logo: ASSETS.platforms.googleAds,
    category: "ads",
    description: "أداء الحملات والإنفاق والنقرات والعائد على الإنفاق الإعلاني.",
  },
  {
    name: "Meta",
    logo: ASSETS.platforms.meta,
    category: "ads",
    description: "حملات فيسبوك وإنستغرام وإعلاناتها وأداؤها في مكان واحد.",
  },
  {
    name: "Snapchat",
    logo: ASSETS.platforms.snapchat,
    category: "ads",
    description: "أداء الحملات والمجموعات الإعلانية والإعلانات على سناب شات.",
  },
  {
    name: "TikTok",
    logo: ASSETS.platforms.tiktok,
    category: "ads",
    description: "تحليلات وتقارير حملاتك الإعلانية على تيك توك.",
  },
  {
    name: "Google Analytics",
    logo: ASSETS.platforms.googleAnalytics,
    category: "analytics",
    description: "الزيارات والتفاعل والأحداث والتحويلات في موقعك.",
  },
]
