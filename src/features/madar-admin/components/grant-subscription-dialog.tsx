"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

import {
  AppButton,
  AppDialog,
  AppInput,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"

import { APPLICATION_LABEL, platformAdminService } from "../services"
import type {
  AdminAddonPrice,
  AdminApplicationPricing,
  BillingInterval,
} from "../types/platform-admin.types"

import type { PurchasableApplication } from "@/application/contracts"

const NO_PACKAGE = "none"
// Madar Business's modules, opened with a package.
const BUSINESS_MODULES: Array<[AdminAddonPrice["code"], string]> = [
  ["business_sales", "المبيعات"],
  ["business_ads", "الإعلانات والتسويق"],
  ["business_accounting", "المحاسبة"],
]
const FIELD_LABEL = "mb-1.5 block text-sm font-medium text-foreground"

function riyalsInput(halalas: number | null): string {
  return halalas === null ? "" : String(halalas / 100)
}

// Turns an application (or the Madar Complete bundle) on for one customer from Madar Admin -- a
// deal agreed outside checkout, or a goodwill extension. Choosing a package prefills its price for
// the chosen period; clearing the price makes the subscription complimentary.
export function GrantSubscriptionDialog({
  customer,
  onClose,
  onGranted,
}: {
  customer: { id: string; name: string } | null
  onClose: () => void
  onGranted: () => void
}) {
  const [pricing, setPricing] = useState<AdminApplicationPricing[] | null>(null)
  const [application, setApplication] = useState<PurchasableApplication>("advertising")
  const [packageId, setPackageId] = useState<string>(NO_PACKAGE)
  const [interval, setBillingInterval] = useState<BillingInterval>("monthly")
  const [price, setPrice] = useState("")
  const [extraBranches, setExtraBranches] = useState("0")
  const [saving, setSaving] = useState(false)
  // A Madar Business package: the modules opened with it, and users beyond its own.
  const [modules, setModules] = useState<string[]>([])
  const [extraUsers, setExtraUsers] = useState("0")
  const [addonPrices, setAddonPrices] = useState<AdminAddonPrice[]>([])

  useEffect(() => {
    if (!customer || pricing) return
    platformAdminService
      .getPricing()
      .then(setPricing)
      .catch(() => toast.error("تعذر تحميل الباقات."))
    platformAdminService
      .listAddons()
      .then(setAddonPrices)
      .catch(() => undefined)
  }, [customer, pricing])

  const packages = useMemo(
    () => pricing?.find((entry) => entry.application === application)?.packages ?? [],
    [pricing, application]
  )

  const selectedPackage = packages.find((entry) => entry.id === packageId) ?? null
  const sellsBranches =
    selectedPackage !== null &&
    (selectedPackage.extraBranchMonthlyHalalas !== null ||
      selectedPackage.extraBranchYearlyHalalas !== null)

  const sellsModules = selectedPackage?.entitlements?.sellsModules === true
  const includesUsers = (selectedPackage?.entitlements?.includedUsers ?? 0) > 0

  // The package's price plus its extra branches, modules and users, for the chosen period.
  function prefillPrice(
    nextPackageId: string,
    nextInterval: BillingInterval,
    branches = Number(extraBranches) || 0,
    nextModules = modules,
    nextUsers = Number(extraUsers) || 0
  ) {
    const pkg = packages.find((entry) => entry.id === nextPackageId)
    const base = pkg
      ? nextInterval === "yearly"
        ? pkg.yearlyPriceHalalas
        : pkg.monthlyPriceHalalas
      : null
    const branchPrice = pkg
      ? nextInterval === "yearly"
        ? pkg.extraBranchYearlyHalalas
        : pkg.extraBranchMonthlyHalalas
      : null
    const yearly = nextInterval === "yearly"
    const modulesTotal = pkg?.entitlements?.sellsModules
      ? nextModules.reduce((sum, code) => {
          const row = addonPrices.find((entry) => entry.code === code)
          return sum + (row ? (yearly ? row.yearlyPriceHalalas : row.monthlyPriceHalalas) : 0)
        }, 0)
      : 0
    const userPrice =
      (yearly
        ? pkg?.entitlements?.extraUserYearlyHalalas
        : pkg?.entitlements?.extraUserMonthlyHalalas) ?? 0
    setPrice(
      riyalsInput(
        base === null
          ? null
          : base + branches * (branchPrice ?? 0) + modulesTotal + nextUsers * userPrice
      )
    )
  }

  async function handleGrant() {
    if (!customer) return
    const priceRiyals = price.trim() === "" ? null : Number(price)
    if (priceRiyals !== null && (!Number.isFinite(priceRiyals) || priceRiyals < 0)) {
      toast.error("يرجى إدخال سعر صحيح أو تركه فارغاً.")
      return
    }
    setSaving(true)
    try {
      await platformAdminService.grantSubscription(customer.id, {
        application,
        packageId: packageId === NO_PACKAGE ? null : packageId,
        interval,
        priceHalalas: priceRiyals === null ? null : Math.round(priceRiyals * 100),
        extraBranches: sellsBranches ? Math.max(0, Math.floor(Number(extraBranches) || 0)) : 0,
        ...(includesUsers ? { seats: Math.max(0, Math.floor(Number(extraUsers) || 0)) } : {}),
      })
      // The modules run for the same period as the package.
      if (sellsModules) {
        for (const code of modules) {
          await platformAdminService.grantAddon(customer.id, code, interval)
        }
      }
      toast.success(`تم تفعيل ${APPLICATION_LABEL[application]} لـ ${customer.name}.`)
      setPrice("")
      setPackageId(NO_PACKAGE)
      setModules([])
      setExtraUsers("0")
      onGranted()
      onClose()
    } catch {
      toast.error("تعذر تفعيل الاشتراك.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open={customer !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={<span dir="rtl">تفعيل اشتراك</span>}
      description={
        <span dir="rtl">
          تفعيل تطبيق لـ {customer?.name} مباشرة من إدارة مدار. اترك السعر فارغاً ليكون مجانياً.
        </span>
      }
      contentClassName="[direction:rtl] max-w-[32rem] gap-5 p-6"
      footer={
        <div className="flex w-full gap-2">
          <AppButton
            variant="outline"
            className="h-12 flex-1 rounded-[10px] text-[14px] font-semibold"
            onClick={onClose}
          >
            إلغاء
          </AppButton>
          <AppButton
            className="h-12 flex-1 rounded-[10px] text-[14px] font-bold shadow-sm"
            loading={saving}
            onClick={handleGrant}
          >
            تفعيل الاشتراك
          </AppButton>
        </div>
      }
    >
      <div dir="rtl" className="space-y-5">
        <div>
          <label className={FIELD_LABEL}>التطبيق</label>
          <AppSelect
            value={application}
            onValueChange={(value) => {
              setApplication(value as PurchasableApplication)
              setPackageId(NO_PACKAGE)
              setPrice("")
            }}
          >
            <AppSelectTrigger className="h-11 w-full rounded-[10px]">
              <AppSelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              {(Object.keys(APPLICATION_LABEL) as PurchasableApplication[]).map((key) => (
                <AppSelectItem key={key} value={key}>
                  {APPLICATION_LABEL[key]}
                </AppSelectItem>
              ))}
            </AppSelectContent>
          </AppSelect>
        </div>

        <div className="grid grid-cols-2 gap-3.5">
          <div>
            <label className={FIELD_LABEL}>الباقة</label>
            <AppSelect
              value={packageId}
              onValueChange={(value) => {
                setPackageId(value)
                prefillPrice(value, interval)
              }}
            >
              <AppSelectTrigger className="h-11 w-full rounded-[10px]">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <AppSelectItem value={NO_PACKAGE}>بدون باقة</AppSelectItem>
                {packages.map((pkg) => (
                  <AppSelectItem key={pkg.id} value={pkg.id}>
                    {pkg.name}
                    {pkg.isActive ? "" : " (معطلة)"}
                  </AppSelectItem>
                ))}
              </AppSelectContent>
            </AppSelect>
          </div>
          <div>
            <label className={FIELD_LABEL}>مدة الاشتراك</label>
            <AppSelect
              value={interval}
              onValueChange={(value) => {
                setBillingInterval(value as BillingInterval)
                if (packageId !== NO_PACKAGE) prefillPrice(packageId, value as BillingInterval)
              }}
            >
              <AppSelectTrigger className="h-11 w-full rounded-[10px]">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <AppSelectItem value="monthly">شهري</AppSelectItem>
                <AppSelectItem value="yearly">سنوي</AppSelectItem>
              </AppSelectContent>
            </AppSelect>
          </div>
        </div>

        {sellsBranches ? (
          <div>
            <label className={FIELD_LABEL}>الفروع الإضافية</label>
            <AppInput
              type="number"
              min={0}
              value={extraBranches}
              onChange={(event) => {
                setExtraBranches(event.target.value)
                prefillPrice(packageId, interval, Number(event.target.value) || 0)
              }}
              className="h-11 rounded-[10px]"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              الباقة تشمل {selectedPackage?.includedBranches ?? 1} -- إجمالي الفروع:{" "}
              {(selectedPackage?.includedBranches ?? 1) + (Number(extraBranches) || 0)}
            </p>
          </div>
        ) : null}

        {sellsModules ? (
          <div>
            <label className={FIELD_LABEL}>الوحدات مع الباقة</label>
            <div className="flex flex-wrap gap-2">
              {BUSINESS_MODULES.map(([code, label]) => {
                const on = modules.includes(code)
                return (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const next = on
                        ? modules.filter((entry) => entry !== code)
                        : [...modules, code]
                      setModules(next)
                      prefillPrice(packageId, interval, undefined, next)
                    }}
                    className={
                      on
                        ? "rounded-[10px] border border-primary bg-primary/10 px-3.5 py-2 text-sm font-semibold text-primary"
                        : "rounded-[10px] border border-border px-3.5 py-2 text-sm font-medium text-foreground"
                    }
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
        {includesUsers ? (
          <div>
            <label className={FIELD_LABEL}>مستخدمون إضافيون</label>
            <AppInput
              type="number"
              min={0}
              value={extraUsers}
              onChange={(event) => {
                setExtraUsers(event.target.value)
                prefillPrice(
                  packageId,
                  interval,
                  undefined,
                  modules,
                  Number(event.target.value) || 0
                )
              }}
              className="h-11 rounded-[10px]"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              الباقة تشمل {selectedPackage?.entitlements?.includedUsers ?? 0} -- إجمالي المستخدمين:{" "}
              {(selectedPackage?.entitlements?.includedUsers ?? 0) + (Number(extraUsers) || 0)}
            </p>
          </div>
        ) : null}

        <div>
          <label className={FIELD_LABEL}>السعر (SAR) — اختياري</label>
          <AppInput
            type="number"
            min={0}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="مجاني"
            className="h-11 rounded-[10px]"
          />
        </div>
      </div>
    </AppDialog>
  )
}
