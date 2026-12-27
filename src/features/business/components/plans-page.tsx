"use client"

// Madar Business's packages, on a page of their own. The product is sold around its AI agent:
// the company picks one of the three agent packages (or none), ticks the modules it wants on
// top (sales, ads and marketing, accounting), adds users beyond the package's own, and pays
// the total once. One package holds everything. A company with a running package adds a
// module, or a pack of AI conversations, from the same page.
//
// It sits beside the billing page, outside the Madar Business pages themselves, so a company
// whose subscription has ended can still reach it.

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  ArrowRight,
  Bot,
  Calculator,
  Check,
  Megaphone,
  Minus,
  Plus,
  Sparkles,
  TrendingUp,
  UsersRound,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import {
  extraUserPriceFor,
  formatRiyals,
  includedUsersOf,
  priceFor,
  type PricingPackage,
  purchasablePackages,
  usePricingCatalog,
} from "@/features/applications"
import {
  type AddonOverview,
  addonsService,
  BUSINESS_MODULE_CODES,
  type BusinessModuleCode,
  type SeatAllowance,
  seatAllowanceService,
} from "@/features/billing"

import { SkeletonBlock } from "./business-ui"

import type { BillingInterval } from "@/application/contracts"
import { useBusinessShell } from "@/hooks/use-business-shell"

const MODULES: Record<
  BusinessModuleCode,
  { name: string; line: string; holds: string[]; icon: React.ReactNode; part: string }
> = {
  business_sales: {
    name: "المبيعات",
    line: "من العميل المحتمل إلى الصفقة",
    holds: [
      "العملاء المحتملون ومسار المبيعات والصفقات",
      "صفحة لكل عميل، والمهام والمواعيد",
      "أتمتة المبيعات وربط HubSpot أو Zoho",
    ],
    icon: <TrendingUp />,
    part: "businessSales",
  },
  business_ads: {
    name: "الإعلانات والتسويق",
    line: "أي إعلان جاء بأي صفقة",
    holds: [
      "أداء الحملات حتى الصفقة والإيراد",
      "إدارة الحملات وحملات واتساب",
      "التقارير وتحليلات الموقع",
    ],
    icon: <Megaphone />,
    part: "businessAds",
  },
  business_accounting: {
    name: "المحاسبة",
    line: "الفواتير والمدفوعات والقيود",
    holds: ["عروض الأسعار وفواتير المبيعات", "الاشتراكات والمدفوعات", "المحاسبة والمصروفات"],
    icon: <Calculator />,
    part: "businessAccounting",
  },
}
const AI_PACK = "business_ai_pack"
const MOST_EXTRA_USERS = 500
const users = (count: number) =>
  count === 1
    ? "مستخدم واحد"
    : count === 2
      ? "مستخدمان"
      : `${count} ${count <= 10 ? "مستخدمين" : "مستخدمًا"}`
const day = (instant: string) =>
  new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(instant))

// The package that holds everything, the base one for a company without the AI agent, and the
// agent packages in between.
const isComplete = (pkg: PricingPackage) =>
  Boolean(
    pkg.entitlements?.businessAgent &&
    pkg.entitlements?.businessSales &&
    pkg.entitlements?.businessAds &&
    pkg.entitlements?.businessAccounting
  )
const isBase = (pkg: PricingPackage) => pkg.entitlements?.modulesOnly === true
const isAgent = (pkg: PricingPackage) =>
  pkg.entitlements?.businessAgent === true && !isComplete(pkg)

export function BusinessPlansPage() {
  const router = useRouter()
  const { edition, loaded } = useBusinessShell()
  const catalog = usePricingCatalog()
  const [interval, setInterval] = useState<BillingInterval>("yearly")
  // The users the company has and the package it runs today (null until read).
  const [allowance, setAllowance] = useState<SeatAllowance | null>(null)
  // The modules it runs today, and what each one and the pack cost.
  const [addons, setAddons] = useState<AddonOverview[] | null>(null)
  // What is being put together: a package, modules on top of it, users beyond its own.
  const [chosen, setChosen] = useState<string | null>(null)
  const [picked, setPicked] = useState<BusinessModuleCode[]>([])
  const [extra, setExtra] = useState(0)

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
    addonsService
      .list()
      .then((next) => {
        if (!stale) setAddons(next)
      })
      .catch(() => {
        if (!stale) setAddons([])
      })
    return () => {
      stale = true
    }
  }, [])

  const packages = purchasablePackages(
    catalog?.find((entry) => entry.application === "advertising")
  ).filter((pkg) => includedUsersOf(pkg) !== null)
  const agents = packages.filter(isAgent)
  const base = packages.find(isBase) ?? null
  const complete = packages.find(isComplete) ?? null
  const current = allowance?.subscription?.packageId ?? null
  const running = current !== null && packages.some((pkg) => pkg.id === current)
  const team = allowance?.used ?? 1

  // The package worked with: the one chosen, else the one running, else the recommended one.
  const selected =
    packages.find((pkg) => pkg.id === chosen) ??
    packages.find((pkg) => pkg.id === current) ??
    agents.find((pkg) => pkg.isRecommended) ??
    agents[0] ??
    null
  const moduleOf = (code: string) => addons?.find((entry) => entry.code === code) ?? null
  const modulePrice = (code: string) => {
    const price = moduleOf(code)
    return price
      ? interval === "yearly"
        ? price.yearlyPriceHalalas
        : price.monthlyPriceHalalas
      : null
  }
  const holdsAll = selected ? isComplete(selected) : false
  const modules = holdsAll ? [] : picked
  const own = includedUsersOf(selected) ?? 0
  // The whole team is covered at least.
  const least = Math.max(0, team - own)
  const extraUsers = Math.max(extra, least)
  const each = extraUserPriceFor(selected, interval)
  const basePrice = selected ? priceFor(selected, interval) : null
  const modulesTotal = modules.reduce((sum, code) => sum + (modulePrice(code) ?? 0), 0)
  const total =
    basePrice === null || modules.some((code) => modulePrice(code) === null)
      ? null
      : basePrice + modulesTotal + extraUsers * (each ?? 0)
  const needsModule = selected ? isBase(selected) && modules.length === 0 : false
  const completePrice = complete ? priceFor(complete, interval) : null
  const cheaperComplete =
    !holdsAll && total !== null && completePrice !== null && total >= completePrice
  const period = interval === "yearly" ? "سنويًا" : "شهريًا"
  const packRow = moduleOf(AI_PACK)

  function pay() {
    if (!selected || total === null || needsModule) return
    const url = new URLSearchParams({
      application: "advertising",
      packageId: selected.id,
      interval,
      name: `مدار للأعمال · ${selected.name}`,
      extraUsers: String(extraUsers),
    })
    if (modules.length > 0) url.set("addons", modules.join(","))
    router.push(`${ROUTES.marketplaceBillingCheckout}?${url.toString()}`)
  }
  const buyAddon = (code: string) =>
    router.push(
      `${ROUTES.marketplaceBillingCheckout}?purpose=addon&addon=${code}&interval=${
        allowance?.subscription?.interval ?? interval
      }`
    )

  if (outsider) return null
  const card = (pkg: PricingPackage) => {
    const price = priceFor(pkg, interval)
    const active = selected?.id === pkg.id
    return (
      <button
        key={pkg.id}
        type="button"
        aria-pressed={active}
        onClick={() => setChosen(pkg.id)}
        className={cn(
          "relative flex flex-col rounded-3xl border bg-card p-5 text-start shadow-xs transition",
          active
            ? "border-primary ring-2 ring-primary/20"
            : "border-border/70 hover:border-primary/50"
        )}
      >
        {pkg.isRecommended ? (
          <span className="absolute -top-3 start-5 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11.5px] font-extrabold text-primary-foreground">
            <Sparkles className="size-3.5" />
            الأكثر اختيارًا
          </span>
        ) : null}
        <span className="flex items-center justify-between gap-2">
          <span className="text-[17px] font-extrabold text-foreground">{pkg.name}</span>
          {current === pkg.id ? (
            <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-bold text-foreground">
              باقتكم الحالية
            </span>
          ) : null}
        </span>
        <span className="mt-1 min-h-10 text-[12.5px] leading-5 text-muted-foreground">
          {pkg.description}
        </span>
        <span className="mt-4 flex items-baseline gap-1.5">
          <span className="text-3xl font-extrabold tracking-tight text-foreground tabular-nums">
            {price === null ? "—" : formatRiyals(price)}
          </span>
          <span className="text-[12.5px] font-semibold text-muted-foreground">ر.س {period}</span>
        </span>
        <span className="mt-4 space-y-2 border-t border-border/60 pt-4">
          {pkg.features.map((feature) => (
            <span
              key={feature}
              className="flex items-start gap-2 text-[12.5px] leading-5 text-foreground"
            >
              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
              {feature}
            </span>
          ))}
        </span>
        <span
          className={cn(
            "mt-4 flex h-10 items-center justify-center rounded-xl text-[13px] font-bold",
            active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
          )}
        >
          {active ? "تم الاختيار" : "اختيار"}
        </span>
      </button>
    )
  }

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
          اختاروا باقة المساعد الذكي، وأضيفوا ما تحتاجونه من الوحدات والمستخدمين. تدفعون الإجمالي
          مرة واحدة، وتضيفون وحدة أو مستخدمين في أي وقت.
        </p>
      </div>

      <div className="inline-flex rounded-xl border border-border/70 bg-card p-1">
        {(
          [
            ["yearly", "سنوي"],
            ["monthly", "شهري"],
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
            {key === "yearly" ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-extrabold",
                  interval === key
                    ? "bg-background/20 text-background"
                    : "bg-primary/10 text-primary"
                )}
              >
                شهران مجانًا
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {catalog === null ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <SkeletonBlock key={index} className="h-[26rem] rounded-3xl" />
          ))}
        </div>
      ) : packages.length === 0 ? (
        <p className="rounded-2xl border border-border/70 bg-card p-10 text-center text-sm text-muted-foreground">
          لا باقات معروضة الآن. تواصلوا معنا لنرتّب اشتراككم.
        </p>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-7">
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-foreground">
                <Bot className="size-5 text-primary" />
                1. المساعد الذكي
              </h2>
              <div className="grid gap-4 md:grid-cols-3">{agents.map(card)}</div>
              {base ? (
                <button
                  type="button"
                  aria-pressed={selected?.id === base.id}
                  onClick={() => setChosen(base.id)}
                  className={cn(
                    "flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-4 text-start shadow-xs transition",
                    selected?.id === base.id
                      ? "border-primary ring-2 ring-primary/20"
                      : "border-border/70 hover:border-primary/50"
                  )}
                >
                  <span>
                    <span className="block text-[14.5px] font-extrabold text-foreground">
                      بدون المساعد الذكي
                    </span>
                    <span className="block text-[12.5px] text-muted-foreground">
                      الوحدات وحدها: الأولى ضمن{" "}
                      {formatRiyals(
                        (priceFor(base, interval) ?? 0) + (modulePrice("business_sales") ?? 0)
                      )}{" "}
                      ر.س {period}، وكل وحدة إضافية{" "}
                      {formatRiyals(modulePrice("business_sales") ?? 0)} ·{" "}
                      {users(includedUsersOf(base) ?? 0)}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "rounded-xl px-4 py-2 text-[13px] font-bold",
                      selected?.id === base.id
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground"
                    )}
                  >
                    {selected?.id === base.id ? "تم الاختيار" : "اختيار"}
                  </span>
                </button>
              ) : null}
            </section>

            <section className="space-y-3">
              <h2 className="text-[16px] font-extrabold text-foreground">2. الوحدات</h2>
              {holdsAll ? (
                <p className="rounded-2xl bg-emerald-500/[0.07] px-4 py-3 text-[13px] font-semibold text-emerald-800 dark:text-emerald-200">
                  الباقة الكاملة تشمل الوحدات الثلاث.
                </p>
              ) : (
                <div className="grid gap-4 md:grid-cols-3">
                  {BUSINESS_MODULE_CODES.map((code) => {
                    const info = MODULES[code]
                    const on = modules.includes(code)
                    const price = modulePrice(code)
                    const live = running ? moduleOf(code)?.active : null
                    return (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setPicked((now) =>
                            now.includes(code)
                              ? now.filter((entry) => entry !== code)
                              : [...now, code]
                          )
                        }
                        className={cn(
                          "flex flex-col rounded-3xl border bg-card p-5 text-start shadow-xs transition",
                          on
                            ? "border-primary ring-2 ring-primary/20"
                            : "border-border/70 hover:border-primary/50"
                        )}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary [&>svg]:size-5">
                            {info.icon}
                          </span>
                          <span
                            className={cn(
                              "flex size-6 items-center justify-center rounded-md border",
                              on
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border"
                            )}
                          >
                            {on ? <Check className="size-4" /> : null}
                          </span>
                        </span>
                        <span className="mt-3 text-[15.5px] font-extrabold text-foreground">
                          {info.name}
                        </span>
                        <span className="text-[12.5px] text-muted-foreground">{info.line}</span>
                        <span className="mt-2 text-[14px] font-extrabold text-foreground tabular-nums">
                          + {price === null ? "…" : formatRiyals(price)}{" "}
                          <span className="text-[12px] font-semibold text-muted-foreground">
                            ر.س {period}
                          </span>
                        </span>
                        <span className="mt-3 space-y-1.5 border-t border-border/60 pt-3">
                          {info.holds.map((line) => (
                            <span
                              key={line}
                              className="flex items-start gap-2 text-[12.5px] leading-5 text-foreground"
                            >
                              <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                              {line}
                            </span>
                          ))}
                        </span>
                        {live ? (
                          <span className="mt-3 text-[11.5px] font-bold text-emerald-700 dark:text-emerald-300">
                            مفعّلة عندكم حتى {day(live.currentPeriodEnd)}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-foreground">
                <UsersRound className="size-5 text-primary" />
                3. المستخدمون
              </h2>
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
                <div>
                  <p className="text-[14px] font-bold text-foreground">
                    الباقة تشمل {users(own)}
                    {allowance ? ` · في فريقكم الآن ${users(team)}` : ""}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    كل مستخدم إضافي {each === null ? "—" : formatRiyals(each)} ر.س {period}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="مستخدمون إضافيون أقل"
                    disabled={extraUsers <= least}
                    onClick={() => setExtra(Math.max(least, extraUsers - 1))}
                    className="flex size-10 items-center justify-center rounded-xl border border-border/70 text-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <Minus className="size-4" />
                  </button>
                  <span
                    aria-label="مستخدمون إضافيون"
                    className="min-w-14 text-center text-[17px] font-extrabold text-foreground tabular-nums"
                  >
                    {extraUsers}
                  </span>
                  <button
                    type="button"
                    aria-label="مستخدمون إضافيون أكثر"
                    disabled={extraUsers >= MOST_EXTRA_USERS || each === null}
                    onClick={() => setExtra(extraUsers + 1)}
                    className="flex size-10 items-center justify-center rounded-xl border border-border/70 text-foreground hover:bg-muted disabled:opacity-40"
                  >
                    <Plus className="size-4" />
                  </button>
                </div>
              </div>
            </section>

            {complete ? (
              <section
                className={cn(
                  "flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-5 shadow-xs",
                  holdsAll
                    ? "border-primary bg-primary/[0.04] ring-2 ring-primary/20"
                    : "border-border/70 bg-card"
                )}
              >
                <div className="min-w-0">
                  <p className="text-[16px] font-extrabold text-foreground">{complete.name}</p>
                  <p className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                    {complete.description} · {users(includedUsersOf(complete) ?? 0)}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <p className="text-2xl font-extrabold text-foreground tabular-nums">
                    {completePrice === null ? "—" : formatRiyals(completePrice)}{" "}
                    <span className="text-[12.5px] font-semibold text-muted-foreground">
                      ر.س {period}
                    </span>
                  </p>
                  <AppButton
                    variant={holdsAll ? "default" : "outline"}
                    onClick={() => setChosen(complete.id)}
                  >
                    {holdsAll ? "تم الاختيار" : "اختيار الكاملة"}
                  </AppButton>
                </div>
              </section>
            ) : null}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-24">
            <div className="rounded-3xl border border-border/70 bg-card p-5 shadow-xs">
              <h2 className="text-[15px] font-extrabold text-foreground">ملخص اشتراككم</h2>
              {selected ? (
                <ul className="mt-3 space-y-2 text-[13px]">
                  <li className="flex justify-between gap-3">
                    <span className="text-foreground">{selected.name}</span>
                    <span className="font-bold tabular-nums">
                      {basePrice === null ? "—" : formatRiyals(basePrice)}
                    </span>
                  </li>
                  {modules.map((code) => (
                    <li key={code} className="flex justify-between gap-3">
                      <span className="text-foreground">وحدة {MODULES[code].name}</span>
                      <span className="font-bold tabular-nums">
                        {modulePrice(code) === null ? "…" : formatRiyals(modulePrice(code) ?? 0)}
                      </span>
                    </li>
                  ))}
                  {extraUsers > 0 ? (
                    <li className="flex justify-between gap-3">
                      <span className="text-foreground">مستخدمون إضافيون: {extraUsers}</span>
                      <span className="font-bold tabular-nums">
                        {formatRiyals(extraUsers * (each ?? 0))}
                      </span>
                    </li>
                  ) : null}
                </ul>
              ) : null}
              <div className="mt-4 flex items-baseline justify-between border-t border-border/60 pt-4">
                <span className="text-[13px] font-bold text-muted-foreground">
                  الإجمالي {period}
                </span>
                <span className="text-2xl font-extrabold text-foreground tabular-nums">
                  {total === null ? "—" : formatRiyals(total)}{" "}
                  <span className="text-[12.5px] font-semibold text-muted-foreground">ر.س</span>
                </span>
              </div>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                {users(own + extraUsers)} في الاشتراك
                {selected?.entitlements?.aiConversations
                  ? ` · ${new Intl.NumberFormat("en-US").format(selected.entitlements.aiConversations)} محادثة آلية شهريًا`
                  : ""}
              </p>
              {needsModule ? (
                <p className="mt-3 rounded-xl bg-amber-500/[0.08] px-3 py-2 text-[12.5px] font-semibold text-amber-800 dark:text-amber-200">
                  اختاروا وحدة واحدة على الأقل.
                </p>
              ) : null}
              {cheaperComplete && complete ? (
                <p className="mt-3 rounded-xl bg-emerald-500/[0.07] px-3 py-2 text-[12.5px] font-semibold text-emerald-800 dark:text-emerald-200">
                  الباقة الكاملة أوفر لكم: كل شيء بـ {formatRiyals(completePrice ?? 0)} ر.س.
                </p>
              ) : null}
              <AppButton
                className="mt-4 w-full"
                size="lg"
                disabled={total === null || needsModule}
                onClick={pay}
              >
                {current === selected?.id ? "تجديد الاشتراك" : "متابعة للدفع"}
              </AppButton>
              <p className="mt-3 text-center text-[11.5px] leading-5 text-muted-foreground">
                الدفع بالبطاقة (مدى، فيزا، ماستركارد). يتجدد الاشتراك بدفعة جديدة منكم.
              </p>
            </div>

            {running ? (
              <div className="rounded-3xl border border-border/70 bg-card p-5 shadow-xs">
                <h2 className="text-[15px] font-extrabold text-foreground">
                  أضيفوا لاشتراككم الحالي
                </h2>
                <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                  بلا تغيير الباقة: وحدة جديدة، أو محادثات آلية إضافية لهذا الشهر.
                </p>
                <ul className="mt-3 space-y-2">
                  {BUSINESS_MODULE_CODES.filter((code) => !moduleOf(code)?.active).map((code) => (
                    <li key={code} className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-bold text-foreground">
                        وحدة {MODULES[code].name}
                      </span>
                      <AppButton size="sm" variant="outline" onClick={() => buyAddon(code)}>
                        إضافة
                      </AppButton>
                    </li>
                  ))}
                  {packRow ? (
                    <li className="flex items-center justify-between gap-3">
                      <span className="text-[13px] font-bold text-foreground">
                        1,000 محادثة آلية · {formatRiyals(packRow.yearlyPriceHalalas)} ر.س
                      </span>
                      <AppButton size="sm" variant="outline" onClick={() => buyAddon(AI_PACK)}>
                        شراء
                      </AppButton>
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </aside>
        </div>
      )}
    </div>
  )
}
