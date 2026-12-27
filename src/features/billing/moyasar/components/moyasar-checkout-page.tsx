"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Minus,
  Plus,
  TicketPercent,
  UsersRound,
  X,
} from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import {
  type CouponQuote,
  extraBranchPriceFor,
  extraUserPriceFor,
  formatRiyals,
  includedUsersOf,
  isPerUser,
  minUsersOf,
  priceFor,
  pricingService,
  seatDiscountPercent,
  seatsTotal,
  usePricingCatalog,
} from "@/features/applications"

import {
  type BranchAllowance,
  branchAllowanceService,
  type SeatAllowance,
  seatAllowanceService,
} from "../services"
import { type AddonOverview, addonsService, BUSINESS_MODULE_CODES } from "../services"
import type { MoyasarPurchase } from "../types"
import { MoyasarAddonCheckout } from "./moyasar-addon-checkout"
import { MoyasarOfferCheckout } from "./moyasar-offer-checkout"
import { MoyasarPaymentPanel } from "./moyasar-payment-panel"

import type { BillingInterval, PurchasableApplication } from "@/application/contracts"
import { useBusinessShell } from "@/hooks/use-business-shell"
import { type Locale, localeDirection } from "@/i18n/locales"

const VALID_APPLICATIONS: ReadonlySet<string> = new Set<PurchasableApplication>([
  "advertising",
  "ecommerce",
  "pos",
  "madarApps",
  "procurement",
  "expenses",
  "ai",
  "customReports",
  "promotions",
  "invoicing",
  "accounting",
  "booking",
  "loyalty",
  "menu",
  "whatsapp",
  "madarComplete",
])
const VALID_INTERVALS: ReadonlySet<string> = new Set<BillingInterval>(["monthly", "yearly"])
// Branches are sold with POS and the Madar Complete bundle.
const BRANCH_APPLICATIONS: ReadonlySet<string> = new Set([
  "pos",
  "madarComplete",
  "advertising",
  "ecommerce",
])
// Ads and E-commerce call the same add-on a workspace; POS calls it a branch.
const WORKSPACE_APPLICATIONS: ReadonlySet<string> = new Set(["advertising", "ecommerce"])

const clampCount = (value: string | null, min: number, max = 100) =>
  Math.min(max, Math.max(min, Math.floor(Number(value) || min)))
// Madar Business's modules, as the summary names them.
const BUSINESS_MODULE_NAMES: Record<string, string> = {
  business_sales: "وحدة المبيعات",
  business_ads: "وحدة الإعلانات والتسويق",
  business_accounting: "وحدة المحاسبة",
}
const MOST_USERS = 1000
// A number of users, in words that agree with it.
const usersWord = (count: number) =>
  count === 1
    ? "مستخدم واحد"
    : count === 2
      ? "مستخدمان"
      : `${count} ${count <= 10 ? "مستخدمين" : "مستخدمًا"}`

function Stepper({
  value,
  min,
  max = 100,
  onChange,
}: {
  value: number
  min: number
  max?: number
  onChange: (next: number) => void
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label="-"
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        className="flex size-9 items-center justify-center rounded-[9px] border border-[#e1e7f0] text-[#0b1738] hover:bg-[#f7f9fc] disabled:opacity-40"
      >
        <Minus className="size-4" />
      </button>
      <span className="w-9 text-center text-[16px] font-extrabold text-[#0b1738]">{value}</span>
      <button
        type="button"
        aria-label="+"
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className="flex size-9 items-center justify-center rounded-[9px] border border-[#e1e7f0] text-[#0b1738] hover:bg-[#f7f9fc] disabled:opacity-40"
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}

// The checkout page: a paid add-on (purpose=addon, e.g. the WhatsApp daily report's paid plan) has
// its own screen; everything else buys a package or adds branches.
export function MoyasarCheckoutPage() {
  const searchParams = useSearchParams()
  if (searchParams.get("purpose") === "addon") {
    const interval = searchParams.get("interval")
    return (
      <MoyasarAddonCheckout
        code={searchParams.get("addon") ?? ""}
        initialInterval={interval === "yearly" ? "yearly" : "monthly"}
      />
    )
  }
  if (searchParams.get("purpose") === "offer") {
    return <MoyasarOfferCheckout offerId={searchParams.get("offerId") ?? ""} />
  }
  return <PackageCheckoutPage />
}

// A dedicated, unconstrained page for the Moyasar checkout form -- see moyasar-payment-panel.tsx's
// own comment for why this moved out of the activation dialog's modal. The amount shown here is
// for the customer's information only; what's charged is priced server-side from the package.
function PackageCheckoutPage() {
  const t = useTranslations("billing.moyasar.checkoutPage")
  const tCommon = useTranslations("billing.moyasar.common")
  const tDialog = useTranslations("applications.requestDialog")
  const locale = useLocale() as Locale
  const router = useRouter()
  const searchParams = useSearchParams()
  const catalog = usePricingCatalog()
  const business = useBusinessShell().active
  const backTo = business ? ROUTES.accountBilling : ROUTES.marketplace
  const backLabel = business ? "العودة إلى الاشتراك" : tCommon("backToMarketplace")
  const application = searchParams.get("application")
  const packageId = searchParams.get("packageId")
  const interval = searchParams.get("interval")
  const applicationName = searchParams.get("name")
  // purpose=branches: add branches to the running subscription instead of buying a package.
  const addingBranches = searchParams.get("purpose") === "branches"
  // purpose=seats: add users to the running per-user subscription (Madar Business).
  const addingSeats = searchParams.get("purpose") === "seats"
  const [seatCount, setSeatCount] = useState(() =>
    clampCount(searchParams.get("seats"), 1, MOST_USERS)
  )
  const [addSeatCount, setAddSeatCount] = useState(() => clampCount(searchParams.get("count"), 1))
  const [seatAllowance, setSeatAllowance] = useState<SeatAllowance | null>(null)
  useEffect(() => {
    if (!addingSeats) return
    let stale = false
    seatAllowanceService
      .get(addSeatCount)
      .then((next) => {
        if (!stale) setSeatAllowance(next)
      })
      .catch(() => {
        if (!stale) setSeatAllowance(null)
      })
    return () => {
      stale = true
    }
  }, [addingSeats, addSeatCount])
  // Total branches for a new subscription (the package includes one), or branches to add.
  // Branches on top of those the package includes.
  const [extraCount, setExtraCount] = useState(() => clampCount(searchParams.get("extra"), 0))
  const [addCount, setAddCount] = useState(() => clampCount(searchParams.get("count"), 1))
  const [allowance, setAllowance] = useState<BranchAllowance | null>(null)

  useEffect(() => {
    if (!addingBranches) return
    branchAllowanceService
      .get()
      .then(setAllowance)
      .catch(() => setAllowance(null))
  }, [addingBranches])
  const [couponInput, setCouponInput] = useState("")
  const [coupon, setCoupon] = useState<CouponQuote | null>(null)
  const [couponError, setCouponError] = useState<string | null>(null)
  const [checkingCoupon, setCheckingCoupon] = useState(false)

  const isWorkspaceUnit = Boolean(application && WORKSPACE_APPLICATIONS.has(application))
  const unitKey = isWorkspaceUnit ? "workspaces" : "branches"
  const addKey = isWorkspaceUnit ? "addWorkspaces" : "addBranches"
  const isValid = addingSeats
    ? application === "advertising" && Boolean(applicationName)
    : addingBranches
      ? Boolean(application && BRANCH_APPLICATIONS.has(application)) &&
        Boolean(interval && VALID_INTERVALS.has(interval)) &&
        Boolean(applicationName)
      : Boolean(application && VALID_APPLICATIONS.has(application)) &&
        Boolean(packageId) &&
        Boolean(interval && VALID_INTERVALS.has(interval)) &&
        Boolean(applicationName)

  const pkg = catalog
    ?.find((entry) => entry.application === application)
    ?.packages.find((entry) => entry.id === packageId)
  const branchPrice = pkg && interval ? extraBranchPriceFor(pkg, interval as BillingInterval) : null
  const includedBranches = pkg?.includedBranches ?? 1
  // offer=1: the package's multi-year offer -- its years for one price, branches paid for each
  // of those years, no coupon. Only while Madar Admin still has the offer running.
  const offer =
    !addingBranches && searchParams.get("offer") === "1" && interval === "yearly"
      ? (pkg?.offer ?? null)
      : null
  const extraBranches = !addingBranches && branchPrice !== null ? extraCount : 0
  // A package sold per user: the team's size sets the amount.
  const perUser = !addingSeats && !addingBranches && (searchParams.has("seats") || isPerUser(pkg))
  // A Madar Business package with its own users: modules bought with it, and users beyond its
  // own. Both come from the packages page and are priced again by the server.
  const moduleCodes = useMemo(
    () =>
      (searchParams.get("addons") ?? "")
        .split(",")
        .filter((code) => (BUSINESS_MODULE_CODES as readonly string[]).includes(code)),
    [searchParams]
  )
  const extraUsers =
    !addingSeats && !addingBranches && !perUser && includedUsersOf(pkg) !== null
      ? clampCount(searchParams.get("extraUsers"), 0, MOST_USERS)
      : null
  const [addonPrices, setAddonPrices] = useState<AddonOverview[] | null>(null)
  useEffect(() => {
    if (moduleCodes.length === 0) return
    let stale = false
    addonsService
      .list()
      .then((next) => {
        if (!stale) setAddonPrices(next)
      })
      .catch(() => {
        if (!stale) setAddonPrices([])
      })
    return () => {
      stale = true
    }
  }, [moduleCodes])
  const seats = perUser ? Math.max(seatCount, pkg ? minUsersOf(pkg) : 1) : extraUsers

  const purchase = useMemo<MoyasarPurchase | null>(
    () =>
      isValid
        ? {
            application: application as PurchasableApplication,
            packageId: (packageId ?? "") as string,
            interval: (addingSeats
              ? (seatAllowance?.subscription?.interval ?? "monthly")
              : interval) as BillingInterval,
            ...(addingSeats
              ? { addSeats: addSeatCount }
              : addingBranches
                ? { addBranches: addCount }
                : { extraBranches }),
            ...(seats !== null ? { seats } : {}),
            ...(moduleCodes.length > 0 ? { addons: moduleCodes } : {}),
            ...(offer ? { offer: true } : {}),
          }
        : null,
    [
      isValid,
      application,
      packageId,
      interval,
      addingBranches,
      addCount,
      extraBranches,
      offer,
      addingSeats,
      addSeatCount,
      seatAllowance?.subscription?.interval,
      seats,
      moduleCodes,
    ]
  )

  // The checkout (and its Moyasar form) is re-created whenever the coupon changes, so the amount
  // the customer sees is always the one charged.
  const purchaseWithCoupon = useMemo<MoyasarPurchase | null>(
    () => (purchase ? { ...purchase, couponCode: coupon?.code ?? null } : null),
    [purchase, coupon]
  )

  async function applyCoupon() {
    if (!purchase || !couponInput.trim()) return
    setCheckingCoupon(true)
    setCouponError(null)
    try {
      setCoupon(
        await pricingService.quoteCoupon({
          code: couponInput.trim(),
          application: purchase.application,
          packageId: purchase.packageId,
          interval: purchase.interval,
          extraBranches: purchase.extraBranches ?? 0,
          ...(purchase.seats ? { seats: purchase.seats } : {}),
        })
      )
    } catch (error) {
      const code = (error as { code?: string })?.code ?? ""
      setCoupon(null)
      setCouponError(
        t.has(`couponErrors.${code}` as "couponErrors.generic")
          ? t(`couponErrors.${code}` as "couponErrors.generic")
          : t("couponErrors.generic")
      )
    } finally {
      setCheckingCoupon(false)
    }
  }

  if (!purchase || !purchaseWithCoupon) {
    return (
      <div
        dir={localeDirection(locale)}
        className="flex min-h-[70vh] items-center justify-center p-6"
      >
        <div className="w-full max-w-[26rem] rounded-[16px] border border-[#e1e7f0] bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto size-12 text-[#d97706]" />
          <p className="mt-4 text-[15px] font-extrabold text-[#0b1738]">{t("invalidLink.title")}</p>
          <p className="mt-1.5 text-[12.5px] text-[#6b7b96]">{t("invalidLink.description")}</p>
          <AppButton
            className="mt-5 h-11 w-full rounded-[10px] text-[13.5px] font-bold"
            onClick={() => router.push(backTo)}
          >
            {backLabel}
          </AppButton>
        </div>
      </div>
    )
  }

  const basePrice = pkg ? priceFor(pkg, purchase.interval) : null
  // The modules bought with the package, each at its price for the period.
  const moduleLines = moduleCodes.map((code) => {
    const price = addonPrices?.find((entry) => entry.code === code)
    return {
      code,
      halalas: price
        ? purchase.interval === "yearly"
          ? price.yearlyPriceHalalas
          : price.monthlyPriceHalalas
        : null,
    }
  })
  const extraUserPrice = extraUserPriceFor(pkg, purchase.interval)
  const amount = addingSeats
    ? (seatAllowance?.add?.amountHalalas ?? null)
    : extraUsers !== null
      ? basePrice === null || moduleLines.some((line) => line.halalas === null)
        ? null
        : basePrice +
          extraUsers * (extraUserPrice ?? 0) +
          moduleLines.reduce((sum, line) => sum + (line.halalas ?? 0), 0)
      : seats !== null
        ? basePrice === null
          ? null
          : seatsTotal(basePrice, seats)
        : addingBranches
          ? allowance?.proratedHalalasPerBranch != null
            ? allowance.proratedHalalasPerBranch * addCount
            : null
          : offer
            ? offer.priceHalalas + extraBranches * (branchPrice ?? 0) * offer.years
            : basePrice === null
              ? null
              : basePrice + extraBranches * (branchPrice ?? 0)
  const longDay = (instant: string) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(instant))
  const periodEnd = allowance?.subscription?.currentPeriodEnd
    ? longDay(allowance.subscription.currentPeriodEnd)
    : null
  const seatPeriodEnd = seatAllowance?.subscription?.currentPeriodEnd
    ? longDay(seatAllowance.subscription.currentPeriodEnd)
    : null
  const seatDiscount = seats !== null ? seatDiscountPercent(seats) : 0

  return (
    <div dir={localeDirection(locale)} className="mx-auto max-w-[32rem] p-6">
      <button
        type="button"
        onClick={() => router.push(backTo)}
        className="mb-4 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#6b7b96] hover:text-[#0b1738]"
      >
        <ArrowLeft className="size-3.5 rtl:rotate-180" />
        {backLabel}
      </button>

      <div className="rounded-[16px] border border-[#e1e7f0] bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center justify-between border-b border-[#eef1f6] pb-5">
          <div>
            <p className="text-[16px] font-extrabold text-[#0b1738]">{applicationName}</p>
            <p className="text-[12px] text-[#6b7b96]">
              {addingSeats
                ? `إضافة ${usersWord(addSeatCount)}`
                : addingBranches
                  ? t(`${addKey}.subtitle`, { count: addCount })
                  : t("planLabel", { tier: pkg?.name ?? "…" })}{" "}
              ·{" "}
              {offer
                ? offer.title || tDialog("offer.defaultTitle", { years: offer.years })
                : purchase.interval === "yearly"
                  ? tDialog("billingYearly")
                  : tDialog("billingMonthly")}
            </p>
          </div>
          {amount !== null ? (
            <div className="text-end">
              {coupon ? (
                <p className="text-[12.5px] font-semibold text-[#95a4bd] line-through">
                  SAR {formatRiyals(coupon.originalAmountHalalas)}
                </p>
              ) : null}
              <p className="text-[18px] font-extrabold text-[#2878ff]">
                SAR {formatRiyals(coupon ? coupon.finalAmountHalalas : amount)}{" "}
                {addingBranches || addingSeats ? null : (
                  <span className="text-[12px] font-semibold text-[#6b7b96]">
                    {offer
                      ? tDialog("offer.duration", { years: offer.years })
                      : purchase.interval === "yearly"
                        ? tDialog("perYear")
                        : tDialog("perMonth")}
                  </span>
                )}
              </p>
            </div>
          ) : null}
        </div>

        {addingSeats ? (
          <div className="mb-5 rounded-[12px] border border-[#e1e7f0] p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[13px] font-bold text-[#0b1738]">
                <UsersRound className="size-4 text-[#2878ff]" />
                مستخدمون إضافيون
              </p>
              <Stepper value={addSeatCount} min={1} onChange={setAddSeatCount} />
            </div>
            <p className="mt-2.5 text-[12px] leading-5 text-[#6b7b96]">
              {seatAllowance?.add && seatPeriodEnd
                ? `تدفعون الآن عن المدة الباقية حتى ${seatPeriodEnd} فقط. بعدها يصبح اشتراككم ${formatRiyals(seatAllowance.add.periodHalalas)} ر.س ${seatAllowance.subscription?.interval === "yearly" ? "سنويًا" : "شهريًا"} عن ${(seatAllowance.seats ?? 0) + seatAllowance.add.count} مستخدمًا.`
                : seatAllowance && !seatAllowance.canBuySeats
                  ? "يمكن إضافة المستخدمين لاشتراك مدفوع جارٍ فقط. جدّدوا الاشتراك بعدد المستخدمين الذي تريدون."
                  : "…"}
            </p>
          </div>
        ) : extraUsers !== null && pkg && basePrice !== null ? (
          <div className="mb-5 rounded-[12px] border border-[#e1e7f0] p-4">
            <p className="mb-2.5 text-[13px] font-bold text-[#0b1738]">تفاصيل الاشتراك</p>
            <ul className="space-y-1.5 text-[12.5px] text-[#475467]">
              <li className="flex justify-between gap-3">
                <span>
                  {pkg.name} ({usersWord(includedUsersOf(pkg) ?? 0)})
                </span>
                <span className="font-semibold tabular-nums">{formatRiyals(basePrice)} ر.س</span>
              </li>
              {moduleLines.map((line) => (
                <li key={line.code} className="flex justify-between gap-3">
                  <span>{BUSINESS_MODULE_NAMES[line.code] ?? line.code}</span>
                  <span className="font-semibold tabular-nums">
                    {line.halalas === null ? "…" : `${formatRiyals(line.halalas)} ر.س`}
                  </span>
                </li>
              ))}
              {extraUsers > 0 && extraUserPrice !== null ? (
                <li className="flex justify-between gap-3">
                  <span>مستخدمون إضافيون: {extraUsers}</span>
                  <span className="font-semibold tabular-nums">
                    {formatRiyals(extraUsers * extraUserPrice)} ر.س
                  </span>
                </li>
              ) : null}
            </ul>
          </div>
        ) : seats !== null && pkg && basePrice !== null ? (
          <div className="mb-5 rounded-[12px] border border-[#e1e7f0] p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[13px] font-bold text-[#0b1738]">
                <UsersRound className="size-4 text-[#2878ff]" />
                عدد المستخدمين
              </p>
              <Stepper
                value={seats}
                min={minUsersOf(pkg)}
                max={MOST_USERS}
                onChange={(next) => {
                  setSeatCount(next)
                  setCoupon(null)
                }}
              />
            </div>
            <p className="mt-2.5 text-[12px] leading-5 text-[#6b7b96]">
              {`${usersWord(seats)} × ${formatRiyals(basePrice)} ر.س`}
              {seatDiscount > 0 ? ` − خصم الفرق الكبيرة ${seatDiscount}%` : ""}
              {minUsersOf(pkg) > 1 ? ` · هذه الباقة تبدأ من ${minUsersOf(pkg)} مستخدمين` : ""}
            </p>
          </div>
        ) : addingBranches ? (
          <div className="mb-5 rounded-[12px] border border-[#e1e7f0] p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[13px] font-bold text-[#0b1738]">
                <Building2 className="size-4 text-[#2878ff]" />
                {t(`${addKey}.label`)}
              </p>
              <Stepper value={addCount} min={1} onChange={setAddCount} />
            </div>
            <p className="mt-2.5 text-[12px] leading-5 text-[#6b7b96]">
              {allowance?.proratedHalalasPerBranch != null && periodEnd
                ? t(`${addKey}.hint`, {
                    price: formatRiyals(allowance.proratedHalalasPerBranch),
                    date: periodEnd,
                    full: formatRiyals(allowance.extraBranchPriceHalalas ?? 0),
                  })
                : allowance && !allowance.canBuyBranches
                  ? t(`${addKey}.unavailable`)
                  : "…"}
            </p>
          </div>
        ) : branchPrice !== null && basePrice !== null ? (
          <div className="mb-5 rounded-[12px] border border-[#e1e7f0] p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[13px] font-bold text-[#0b1738]">
                <Building2 className="size-4 text-[#2878ff]" />
                {t(`${unitKey}.label`)}
              </p>
              <Stepper
                value={includedBranches + extraCount}
                min={includedBranches}
                onChange={(next) => {
                  setExtraCount(Math.max(0, next - includedBranches))
                  setCoupon(null)
                }}
              />
            </div>
            <p className="mt-2.5 text-[12px] leading-5 text-[#6b7b96]">
              {t(`${unitKey}.hint`, {
                included: includedBranches,
                price: formatRiyals(branchPrice),
              })}
            </p>
            {extraBranches > 0 ? (
              <p className="mt-1.5 text-[12px] font-semibold text-[#0b1738]">
                {t(`${unitKey}.breakdown`, {
                  base: formatRiyals(basePrice),
                  count: extraBranches,
                  price: formatRiyals(branchPrice),
                })}
              </p>
            ) : null}
          </div>
        ) : null}

        {offer && pkg?.yearlyPriceHalalas != null ? (
          <p className="mb-5 rounded-[12px] border border-[#f6caca] bg-[#fff8f8] p-3.5 text-[12px] leading-5 text-[#334155]">
            {tDialog("offer.renewal", {
              amount: formatRiyals(pkg.yearlyPriceHalalas + extraBranches * (branchPrice ?? 0)),
            })}{" "}
            {tDialog("offer.noCoupon")}
          </p>
        ) : null}

        <div className={addingBranches || addingSeats || offer ? "hidden" : "mb-5"}>
          <label className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0b1738]">
            <TicketPercent className="size-4 text-[#2878ff]" />
            {t("couponLabel")}
          </label>
          {coupon ? (
            <div className="flex items-center justify-between rounded-[10px] border border-[#bbf7d0] bg-[#f0fdf4] px-3.5 py-2.5">
              <div>
                <p className="text-[12.5px] font-bold text-[#15803d]">
                  {t("couponApplied", { code: coupon.code })}
                </p>
                <p className="text-[11.5px] text-[#15803d]">
                  {t("couponDiscount")}: SAR {formatRiyals(coupon.discountHalalas)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCoupon(null)
                  setCouponInput("")
                }}
                className="flex items-center gap-1 text-[12px] font-semibold text-[#15803d] hover:underline"
              >
                <X className="size-3.5" />
                {t("couponRemove")}
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <AppInput
                  value={couponInput}
                  onChange={(event) => setCouponInput(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void applyCoupon()
                  }}
                  placeholder={t("couponPlaceholder")}
                  dir="ltr"
                  className="h-11 flex-1 rounded-[10px] font-mono"
                />
                <AppButton
                  variant="outline"
                  className="h-11 rounded-[10px] px-5 font-semibold"
                  loading={checkingCoupon}
                  disabled={!couponInput.trim()}
                  onClick={applyCoupon}
                >
                  {t("couponApply")}
                </AppButton>
              </div>
              {couponError ? (
                <p className="mt-1.5 text-[12px] font-medium text-[#dc2626]">{couponError}</p>
              ) : null}
            </>
          )}
        </div>

        <MoyasarPaymentPanel
          key={`${purchase.application}:${purchase.packageId}:${purchase.interval}:${coupon?.code ?? ""}:${purchase.extraBranches ?? 0}:${purchase.addBranches ?? 0}:${purchase.seats ?? 0}:${purchase.addSeats ?? 0}`}
          purchase={purchaseWithCoupon}
          applicationName={applicationName as string}
        />
      </div>
    </div>
  )
}
