"use client"

// Madar Business's packages, on a page of their own: three packages priced per user, paid by
// the month or by the year. The company says how large its team is and every package shows what
// that team costs, with the discount a large team gets. Choosing one goes to the card checkout
// with the package, the period and the team already set.
//
// It sits beside the billing page, outside the Madar Business pages themselves, so a company
// whose subscription has ended can still reach it.

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Check, Minus, Plus, Sparkles, UsersRound } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import {
  formatRiyals,
  isPerUser,
  minUsersOf,
  priceFor,
  type PricingPackage,
  purchasablePackages,
  SEAT_DISCOUNTS,
  seatDiscountPercent,
  seatsTotal,
  usePricingCatalog,
} from "@/features/applications"
import { type SeatAllowance, seatAllowanceService } from "@/features/billing"

import { SkeletonBlock } from "./business-ui"

import type { BillingInterval } from "@/application/contracts"
import { useBusinessShell } from "@/hooks/use-business-shell"

const MOST_USERS = 1000
const users = (count: number) =>
  count === 1
    ? "مستخدم واحد"
    : count === 2
      ? "مستخدمان"
      : `${count} ${count <= 10 ? "مستخدمين" : "مستخدمًا"}`

export function BusinessPlansPage() {
  const router = useRouter()
  const { edition, loaded } = useBusinessShell()
  const catalog = usePricingCatalog()
  const [interval, setInterval] = useState<BillingInterval>("monthly")
  // The team the company has and pays for today (null until read; a failed read is no team).
  const [allowance, setAllowance] = useState<SeatAllowance | null>(null)
  // What the person typed; empty until they do, and the team's own size stands in.
  const [typed, setTyped] = useState<number | null>(null)

  // These are Madar Business's packages only.
  const outsider = loaded && !edition
  useEffect(() => {
    if (outsider) router.replace(ROUTES.accountBilling)
  }, [outsider, router])
  useEffect(() => {
    let stale = false
    seatAllowanceService
      .get()
      .then((next) => {
        if (!stale) setAllowance(next)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  const packages = purchasablePackages(
    catalog?.find((entry) => entry.application === "advertising")
  ).filter(isPerUser)
  const team = allowance?.used ?? 1
  const seats = Math.min(MOST_USERS, Math.max(1, typed ?? Math.max(team, allowance?.seats ?? 3)))
  const current = allowance?.subscription?.packageId ?? null
  const yearlySaving = packages[0]
    ? Math.round(
        (1 -
          (packages[0].yearlyPriceHalalas ?? 0) / ((packages[0].monthlyPriceHalalas ?? 1) * 12)) *
          100
      )
    : 0

  function choose(pkg: PricingPackage, count: number) {
    const url = new URLSearchParams({
      application: "advertising",
      packageId: pkg.id,
      interval,
      seats: String(count),
      name: `مدار للأعمال · ${pkg.name}`,
    })
    router.push(`${ROUTES.marketplaceBillingCheckout}?${url.toString()}`)
  }

  if (outsider) return null
  return (
    <div dir="rtl" className="biz-area mx-auto w-full max-w-[1180px] space-y-6 pb-10">
      <div>
        <button
          type="button"
          onClick={() => router.push(ROUTES.accountBilling)}
          className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground hover:text-foreground"
        >
          <ArrowRight className="size-4" />
          الاشتراك والفواتير
        </button>
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
          الباقات والأسعار
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-7 text-muted-foreground">
          السعر لكل مستخدم. اختاروا الباقة وعدد المستخدمين، وأضيفوا مستخدمين في أي وقت وتدفعون عن
          المدة الباقية فقط.
        </p>
      </div>

      <div className="grid gap-4 rounded-2xl border border-border/70 bg-card p-4 shadow-xs md:grid-cols-[auto_1fr] md:items-center md:gap-8 md:p-5">
        <div>
          <p className="mb-2 text-[12.5px] font-bold text-muted-foreground">طريقة الدفع</p>
          <div className="inline-flex rounded-xl border border-border/70 bg-background p-1">
            {(
              [
                ["monthly", "شهري"],
                ["yearly", "سنوي"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={interval === key}
                onClick={() => setInterval(key)}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-4 py-2 text-[13.5px] font-bold transition-colors",
                  interval === key
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
                {key === "yearly" && yearlySaving > 0 ? (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-extrabold",
                      interval === key
                        ? "bg-background/20 text-background"
                        : "bg-primary/10 text-primary"
                    )}
                  >
                    وفّروا {yearlySaving}%
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-bold text-muted-foreground">
            <UsersRound className="size-4" />
            عدد المستخدمين
            {allowance ? (
              <span className="font-semibold">· في فريقكم الآن {users(team)}</span>
            ) : null}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="أقل"
                disabled={seats <= 1}
                onClick={() => setTyped(seats - 1)}
                className="flex size-10 items-center justify-center rounded-xl border border-border/70 text-foreground hover:bg-muted disabled:opacity-40"
              >
                <Minus className="size-4" />
              </button>
              <input
                aria-label="عدد المستخدمين"
                inputMode="numeric"
                dir="ltr"
                value={seats}
                onChange={(event) => {
                  const next = Number(event.target.value.replace(/\D/g, ""))
                  setTyped(next > 0 ? Math.min(MOST_USERS, next) : 1)
                }}
                className="h-10 w-20 rounded-xl border border-border/70 bg-background text-center text-[17px] font-extrabold text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                aria-label="أكثر"
                disabled={seats >= MOST_USERS}
                onClick={() => setTyped(seats + 1)}
                className="flex size-10 items-center justify-center rounded-xl border border-border/70 text-foreground hover:bg-muted disabled:opacity-40"
              >
                <Plus className="size-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[12px] font-bold">
              {[...SEAT_DISCOUNTS].reverse().map((tier) => (
                <span
                  key={tier.from}
                  className={cn(
                    "rounded-full border px-3 py-1",
                    seatDiscountPercent(seats) === tier.percent
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border/70 text-muted-foreground"
                  )}
                >
                  من {tier.from} مستخدمًا: خصم {tier.percent}%
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {catalog === null ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <SkeletonBlock key={index} className="h-[30rem] rounded-3xl" />
          ))}
        </div>
      ) : packages.length === 0 ? (
        <p className="rounded-2xl border border-border/70 bg-card p-10 text-center text-sm text-muted-foreground">
          لا باقات معروضة الآن. تواصلوا معنا لنرتّب اشتراككم.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {packages.map((pkg) => {
            const unit = priceFor(pkg, interval)
            const least = Math.max(minUsersOf(pkg), team)
            const count = Math.max(seats, least)
            const total = unit === null ? null : seatsTotal(unit, count)
            const discount = seatDiscountPercent(count)
            // What one user comes to a month, the team's discount taken off.
            const each = total === null ? null : total / count / (interval === "yearly" ? 12 : 1)
            const mine = current === pkg.id
            return (
              <section
                key={pkg.id}
                className={cn(
                  "relative flex flex-col rounded-3xl border bg-card p-6 shadow-xs",
                  pkg.isRecommended ? "border-primary ring-2 ring-primary/15" : "border-border/70"
                )}
              >
                {pkg.isRecommended ? (
                  <span className="absolute -top-3 start-6 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11.5px] font-extrabold text-primary-foreground">
                    <Sparkles className="size-3.5" />
                    الأكثر اختيارًا
                  </span>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xl font-extrabold text-foreground">{pkg.name}</h2>
                  {mine ? (
                    <span className="rounded-full bg-muted px-2.5 py-1 text-[11.5px] font-bold text-foreground">
                      باقتكم الحالية
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 min-h-10 text-[13px] leading-5 text-muted-foreground">
                  {pkg.description}
                </p>

                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-4xl font-extrabold tracking-tight text-foreground tabular-nums">
                    {each === null ? "—" : formatRiyals(Math.round(each))}
                  </span>
                  <span className="text-[13px] font-semibold text-muted-foreground">
                    ر.س / للمستخدم شهريًا
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  {interval === "yearly" ? "تُدفع سنويًا" : "تُدفع شهريًا"}
                  {discount > 0 ? ` · بعد خصم ${discount}%` : ""}
                  {minUsersOf(pkg) > 1 ? ` · من ${users(minUsersOf(pkg))}` : ""}
                </p>

                <div className="mt-4 rounded-2xl bg-muted/50 p-3.5">
                  <p className="text-[12px] font-semibold text-muted-foreground">
                    الإجمالي لـ {users(count)}
                  </p>
                  <p className="mt-0.5 text-[19px] font-extrabold text-foreground tabular-nums">
                    {total === null ? "—" : formatRiyals(total)}{" "}
                    <span className="text-[12.5px] font-semibold text-muted-foreground">
                      ر.س {interval === "yearly" ? "سنويًا" : "شهريًا"}
                    </span>
                  </p>
                  {count > seats ? (
                    <p className="mt-1 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
                      {minUsersOf(pkg) > team
                        ? `هذه الباقة تبدأ من ${users(minUsersOf(pkg))}.`
                        : `في فريقكم ${users(team)}: الاشتراك يشملهم جميعًا.`}
                    </p>
                  ) : null}
                </div>

                <AppButton
                  className="mt-4 w-full"
                  variant={pkg.isRecommended ? "default" : "outline"}
                  disabled={total === null}
                  onClick={() => choose(pkg, count)}
                >
                  {mine ? "تجديد هذه الباقة" : `اشتركوا في ${pkg.name}`}
                </AppButton>

                <ul className="mt-5 space-y-2.5 border-t border-border/60 pt-5">
                  {pkg.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2 text-[13px] leading-5 text-foreground"
                    >
                      <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                      {feature}
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      <p className="text-center text-[12.5px] leading-6 text-muted-foreground">
        الدفع بالبطاقة (مدى، فيزا، ماستركارد). يتجدد الاشتراك بدفعة جديدة منكم، ولا يُخصم شيء
        تلقائيًا.
      </p>
    </div>
  )
}
