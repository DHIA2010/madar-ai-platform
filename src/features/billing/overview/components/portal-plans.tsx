"use client"

import { useRouter } from "next/navigation"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { usePricingCatalog } from "@/features/applications"

import type { PurchasableApplication } from "@/application/contracts"

// A portal (Madar Booking) has no apps page: its packages are here, on its billing page. They
// are the packages of the application the portal is built on, as Madar Admin prices them.

const money = (halalas: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(halalas / 100)

export function PortalPlans({
  application,
  productName,
  // The package the account is paying for now, if any.
  currentPackageId,
}: {
  application: PurchasableApplication
  productName: string
  currentPackageId: string | null
}) {
  const router = useRouter()
  const catalog = usePricingCatalog()
  const pricing = catalog?.find((entry) => entry.application === application)
  const packages = pricing
    ? pricing.mode === "fixed"
      ? pricing.packages.slice(0, 1)
      : pricing.packages
    : []
  if (!pricing || pricing.mode === "contact" || pricing.mode === "free" || packages.length === 0) {
    return null
  }

  const buy = (packageId: string, interval: "monthly" | "yearly") => {
    const url = new URLSearchParams({ application, packageId, interval, name: productName })
    router.push(`${ROUTES.marketplaceBillingCheckout}?${url.toString()}`)
  }

  return (
    <section id="portal-plans" className="flex scroll-mt-6 flex-col gap-3" dir="rtl">
      <h2 className="text-[16px] font-bold text-foreground">باقات {productName}</h2>
      <div
        className={cn(
          "grid gap-4",
          packages.length > 1 ? "md:grid-cols-2 xl:grid-cols-3" : "max-w-xl"
        )}
      >
        {packages.map((pkg) => {
          // Sold by the year where the package has a yearly price; by the month otherwise.
          const interval = pkg.yearlyPriceHalalas !== null ? "yearly" : "monthly"
          const price = interval === "yearly" ? pkg.yearlyPriceHalalas : pkg.monthlyPriceHalalas
          if (price === null) return null
          const current = pkg.id === currentPackageId
          return (
            <article
              key={pkg.id}
              className={cn(
                "flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs",
                pkg.isRecommended ? "border-primary ring-1 ring-primary/30" : "border-border"
              )}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[17px] font-extrabold text-foreground">{pkg.name}</h3>
                  {current ? (
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
                      باقتك الحالية
                    </span>
                  ) : null}
                </div>
                {pkg.description ? (
                  <p className="mt-1 text-[13px] leading-6 text-muted-foreground">
                    {pkg.description}
                  </p>
                ) : null}
              </div>
              <p className="flex items-baseline gap-1.5">
                <span className="text-3xl font-black text-foreground tabular-nums">
                  {money(price)}
                </span>
                <span className="text-sm text-muted-foreground">
                  ر.س / {interval === "yearly" ? "سنة" : "شهر"}
                </span>
              </p>
              <ul className="flex flex-1 flex-col gap-2 text-[13.5px] leading-6 text-foreground">
                {pkg.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <Check className="mt-1 size-4 shrink-0 text-primary" />
                    {feature}
                  </li>
                ))}
              </ul>
              <AppButton className="h-11 rounded-xl" onClick={() => buy(pkg.id, interval)}>
                {current ? "تجديد الاشتراك" : "اشترك الآن"}
              </AppButton>
            </article>
          )
        })}
      </div>
    </section>
  )
}
