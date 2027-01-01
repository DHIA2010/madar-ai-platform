"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { ROUTES } from "@/constants/routes"

import { useBusinessShell } from "@/hooks/use-business-shell"
import { usePortal } from "@/hooks/use-portal"

// The event lib/errors/app-error.ts fires (PLAN_FEATURE_REQUIRED_EVENT) -- feature code can't
// import that module, so the name is repeated here.
const PLAN_FEATURE_REQUIRED_EVENT = "madar:plan-feature-required"

const KNOWN_FEATURES = [
  "shiftCash",
  "customRoles",
  "procurement",
  "customReports",
  "maxAdPlatforms",
  "maxStores",
  "bookingProviders",
] as const
type KnownFeature = (typeof KNOWN_FEATURES)[number]

// Madar Business names its own packages, and sends the person to them.
const BUSINESS_FEATURES: Record<string, string> = {
  businessPro: "هذه الميزة ضمن باقة «الاحترافية» وما فوقها.",
  businessAi: "رد الذكاء الاصطناعي ضمن باقة «المؤسسات».",
  customRoles: "الأدوار والصلاحيات المخصصة ضمن باقة «المؤسسات».",
  customReports: "التقارير المخصصة ضمن باقة «الاحترافية» وما فوقها.",
  seats: "اكتمل عدد المستخدمين في اشتراككم. أضيفوا مستخدمين للاشتراك أولًا.",
}

// One notice for every feature the customer's plan doesn't include: whichever screen hit it, the
// server refused it with PLAN_FEATURE_NOT_INCLUDED, and this explains it with a way to upgrade.
export function PlanUpgradeNotifier() {
  const t = useTranslations("applications.planUpgrade")
  const router = useRouter()
  const business = useBusinessShell().active
  // A portal (Madar Booking) has no apps page: its packages are on its billing page.
  const { portal } = usePortal()

  useEffect(() => {
    function onRequired(event: Event) {
      const feature = (event as CustomEvent<{ feature?: string }>).detail?.feature
      if (business) {
        const seats = feature === "seats"
        toast.error(seats ? "اكتمل عدد المستخدمين" : "هذه الميزة ليست في باقتكم الحالية", {
          id: "plan-feature-required",
          description: BUSINESS_FEATURES[feature ?? ""] ?? "غيّروا باقتكم لاستخدام هذه الميزة.",
          action: {
            label: seats ? "إضافة مستخدمين" : "عرض الباقات",
            onClick: () =>
              router.push(
                seats
                  ? `${ROUTES.marketplaceBillingCheckout}?purpose=seats&application=advertising&count=1&name=${encodeURIComponent("مدار للأعمال")}`
                  : ROUTES.businessPlans
              ),
          },
        })
        return
      }
      // Seats are Madar Business's; anything else says nothing here.
      if (feature === "seats") return
      const known = KNOWN_FEATURES.includes(feature as KnownFeature)
        ? (feature as KnownFeature)
        : null
      toast.error(t("title"), {
        id: "plan-feature-required",
        description: known ? t(`features.${known}`) : t("description"),
        action: {
          label: t("cta"),
          onClick: () =>
            router.push(portal ? `${ROUTES.accountBilling}#portal-plans` : ROUTES.marketplace),
        },
      })
    }
    window.addEventListener(PLAN_FEATURE_REQUIRED_EVENT, onRequired)
    return () => window.removeEventListener(PLAN_FEATURE_REQUIRED_EVENT, onRequired)
  }, [t, router, business, portal])

  return null
}
