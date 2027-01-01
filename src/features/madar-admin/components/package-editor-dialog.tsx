"use client"

import { useState } from "react"
import { toast } from "sonner"

import {
  AppButton,
  AppDateField,
  AppDialog,
  AppInput,
  AppSwitch,
  AppTextarea,
} from "@/components/app"

import type { AdminPackage, PackageEntitlements, PackageInput } from "../types/platform-admin.types"

const FIELD_LABEL = "mb-1.5 block text-sm font-medium text-foreground"

type EntitlementSwitch =
  | "invoiceReader"
  | "shiftCash"
  | "customRoles"
  | "procurement"
  | "customReports"
  | "invoicing"
  | "whatsappCampaigns"
  | "whatsappAi"
  | "crmPro"
  | "businessPro"
  | "businessAi"
  | "perUser"
  | "businessAgent"
  | "businessSupport"
  | "businessSales"
  | "businessAds"
  | "businessAccounting"
  | "sellsModules"
  | "modulesOnly"

// What only a Madar Business package has (shown when the package is one of its own).
const BUSINESS_SWITCHES: Array<{ key: EntitlementSwitch; label: string; hint: string }> = [
  {
    key: "perUser",
    label: "السعر لكل مستخدم",
    hint: "السعر الشهري والسنوي أعلاه لمستخدم واحد، ويدفع العميل بعدد مستخدميه.",
  },
  {
    key: "businessPro",
    label: "ما بعد إدارة العملاء",
    hint: "أداء الحملات، حملات واتساب، المحادثات، الأتمتة وربط أنظمة CRM الخارجية.",
  },
  {
    key: "businessAi",
    label: "رد الذكاء الاصطناعي",
    hint: "الرد الآلي على العملاء في المحادثات.",
  },
  {
    key: "businessAgent",
    label: "المساعد الذكي: المحادثات ومسارات المحادثة",
    hint: "صندوق المحادثات ومسارات المحادثة. فعّلوا معه «رد الذكاء الاصطناعي».",
  },
  {
    key: "businessSupport",
    label: "دعم العملاء",
    hint: "التذاكر وأتمتة التذاكر ومصادر البيانات.",
  },
  {
    key: "businessSales",
    label: "وحدة المبيعات ضمن الباقة",
    hint: "العملاء المحتملون ومسار المبيعات والصفقات. تُباع أيضًا كوحدة مضافة.",
  },
  {
    key: "businessAds",
    label: "وحدة الإعلانات والتسويق ضمن الباقة",
    hint: "أداء الحملات وإدارتها وحملات واتساب والتقارير.",
  },
  {
    key: "businessAccounting",
    label: "وحدة المحاسبة ضمن الباقة",
    hint: "الفواتير وعروض الأسعار والاشتراكات والمدفوعات والمحاسبة.",
  },
  {
    key: "sellsModules",
    label: "تُباع معها الوحدات",
    hint: "يختار العميل الوحدات مع الباقة ويدفعها في العملية نفسها.",
  },
  {
    key: "modulesOnly",
    label: "باقة بدون المساعد الذكي",
    hint: "الباقة الأساسية لمن يريد الوحدات فقط: لا تُشترى إلا مع وحدة واحدة على الأقل.",
  },
]

// The switches a package can turn on (see the backend's subscriptions/entitlements.ts).
const ENTITLEMENT_SWITCHES: Array<{ key: EntitlementSwitch; label: string; hint: string }> = [
  {
    key: "shiftCash",
    label: "حركات النقد وتقارير الورديات",
    hint: "السحب والإيداع وتقرير الوردية التفصيلي (فتح وإغلاق الوردية متاح للجميع).",
  },
  {
    key: "customRoles",
    label: "الأدوار والصلاحيات المخصصة",
    hint: "إنشاء أدوار مخصصة وتعيينها للأعضاء.",
  },
  {
    key: "procurement",
    label: "الموردون والمشتريات والمصروفات",
    hint: "متاحة بدون اشتراك منفصل فيها.",
  },
  {
    key: "invoiceReader",
    label: "قارئ فواتير المشتريات",
    hint: "قراءة فواتير الموردين بالذكاء الاصطناعي.",
  },
  {
    key: "customReports",
    label: "التقارير المخصصة",
    hint: "منشئ التقارير بدون اشتراك منفصل فيه.",
  },
  {
    key: "invoicing",
    label: "الفواتير وعروض الأسعار",
    hint: "تطبيق فواتير المنشآت وعروض الأسعار بدون اشتراك منفصل فيه.",
  },
  {
    key: "whatsappCampaigns",
    label: "حملات واتساب",
    hint: "إرسال العروض للعملاء من رقم المنشأة (الباقة المتقدمة من مراسلة واتساب).",
  },
  {
    key: "whatsappAi",
    label: "المحادثات والمساعد الذكي ودعم العملاء",
    hint: "صندوق المحادثات والرد الآلي ومسارات المحادثة والتذاكر (باقة الذكاء الاصطناعي من مراسلة واتساب).",
  },
  {
    key: "crmPro",
    label: "إدارة العملاء: الاحترافية",
    hint: "ربط Zoho وHubSpot وأتمتة المبيعات وتحليل العملاء المحتملين والاشتراكات والمدفوعات وتقارير المبيعات.",
  },
]

// The settings this form writes itself; any other one is kept as it was.
const MANAGED = new Set<string>([
  ...ENTITLEMENT_SWITCHES.map(({ key }) => key),
  ...BUSINESS_SWITCHES.map(({ key }) => key),
  "businessEdition",
  "minUsers",
  "includedUsers",
  "extraUserMonthlyHalalas",
  "extraUserYearlyHalalas",
  "aiConversations",
  "maxChannels",
  "bookingProviders",
  "assistantMessages",
  "maxAdPlatforms",
  "maxStores",
])

function riyals(halalas: number | null): string {
  return halalas === null ? "" : String(halalas / 100)
}

function toHalalas(value: string): number | null | "invalid" {
  if (value.trim() === "") return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return "invalid"
  return Math.round(parsed * 100)
}

// Creates or edits one package: its name, description, features (one per line), and a monthly
// and/or yearly price. A package with neither price can't be bought (useful for a "contact us"
// application's descriptive package).
export function PackageEditorDialog({
  open,
  initial,
  applicationLabel,
  onClose,
  onSave,
}: {
  open: boolean
  initial: AdminPackage | null
  applicationLabel: string
  onClose: () => void
  onSave: (input: PackageInput) => Promise<void>
}) {
  const [name, setName] = useState(initial?.name ?? "")
  const [description, setDescription] = useState(initial?.description ?? "")
  const [features, setFeatures] = useState((initial?.features ?? []).join("\n"))
  const [monthly, setMonthly] = useState(riyals(initial?.monthlyPriceHalalas ?? null))
  const [yearly, setYearly] = useState(riyals(initial?.yearlyPriceHalalas ?? null))
  const [includedBranches, setIncludedBranches] = useState(String(initial?.includedBranches ?? 1))
  const [branchMonthly, setBranchMonthly] = useState(
    riyals(initial?.extraBranchMonthlyHalalas ?? null)
  )
  const [branchYearly, setBranchYearly] = useState(
    riyals(initial?.extraBranchYearlyHalalas ?? null)
  )
  const [isRecommended, setIsRecommended] = useState(initial?.isRecommended ?? false)
  const [entitlements, setEntitlements] = useState<PackageEntitlements>(initial?.entitlements ?? {})
  const [maxAdPlatforms, setMaxAdPlatforms] = useState(
    initial?.entitlements?.maxAdPlatforms === undefined
      ? ""
      : String(initial.entitlements.maxAdPlatforms)
  )
  const business = initial?.entitlements?.businessEdition === true
  const [minUsers, setMinUsers] = useState(String(initial?.entitlements?.minUsers ?? 1))
  // A Madar Business package's own numbers (empty: not set). The user's price is in riyals.
  const numberOf = (value: number | undefined, divide = 1) =>
    value === undefined ? "" : String(value / divide)
  const [includedUsers, setIncludedUsers] = useState(numberOf(initial?.entitlements?.includedUsers))
  const [extraUserMonthly, setExtraUserMonthly] = useState(
    numberOf(initial?.entitlements?.extraUserMonthlyHalalas, 100)
  )
  const [extraUserYearly, setExtraUserYearly] = useState(
    numberOf(initial?.entitlements?.extraUserYearlyHalalas, 100)
  )
  const [aiConversations, setAiConversations] = useState(
    numberOf(initial?.entitlements?.aiConversations)
  )
  const [maxChannels, setMaxChannels] = useState(numberOf(initial?.entitlements?.maxChannels))
  // Madar Booking's own limits; shown for a package that carries them.
  const bookingPackage =
    initial?.entitlements?.bookingProviders !== undefined ||
    initial?.entitlements?.assistantMessages !== undefined
  const [bookingProviders, setBookingProviders] = useState(
    numberOf(initial?.entitlements?.bookingProviders)
  )
  const [assistantMessages, setAssistantMessages] = useState(
    numberOf(initial?.entitlements?.assistantMessages)
  )
  const [maxStores, setMaxStores] = useState(
    initial?.entitlements?.maxStores === undefined ? "" : String(initial.entitlements.maxStores)
  )
  const toggleEntitlement = (key: EntitlementSwitch, on: boolean) =>
    setEntitlements((current) => ({ ...current, [key]: on }))
  const [isActive, setIsActive] = useState(initial?.isActive ?? true)
  const [hasOffer, setHasOffer] = useState(Boolean(initial?.offer))
  const [offerTitle, setOfferTitle] = useState(initial?.offer?.title ?? "")
  const [offerPrice, setOfferPrice] = useState(riyals(initial?.offer?.priceHalalas ?? null))
  const [offerYears, setOfferYears] = useState(String(initial?.offer?.years ?? 2))
  const [offerEndsOn, setOfferEndsOn] = useState(initial?.offer?.endsOn ?? "")
  const [saving, setSaving] = useState(false)

  const monthlyHalalas = toHalalas(monthly)
  const yearlyHalalas = toHalalas(yearly)
  const branchMonthlyHalalas = toHalalas(branchMonthly)
  const branchYearlyHalalas = toHalalas(branchYearly)
  const saving12 =
    typeof monthlyHalalas === "number" && typeof yearlyHalalas === "number" && monthlyHalalas > 0
      ? Math.round(((monthlyHalalas * 12 - yearlyHalalas) / (monthlyHalalas * 12)) * 100)
      : null

  async function handleSave() {
    if (!name.trim()) {
      toast.error("يرجى إدخال اسم الباقة.")
      return
    }
    if (
      monthlyHalalas === "invalid" ||
      yearlyHalalas === "invalid" ||
      branchMonthlyHalalas === "invalid" ||
      branchYearlyHalalas === "invalid"
    ) {
      toast.error("يرجى إدخال أسعار صحيحة أو تركها فارغة.")
      return
    }
    const included = Number(includedBranches)
    if (!Number.isInteger(included) || included < 1) {
      toast.error("عدد الفروع المشمولة يجب أن يكون 1 أو أكثر.")
      return
    }
    const offerHalalas = toHalalas(offerPrice)
    const years = Number(offerYears)
    if (hasOffer) {
      if (typeof offerHalalas !== "number" || offerHalalas <= 0) {
        toast.error("يرجى إدخال سعر العرض.")
        return
      }
      if (!Number.isInteger(years) || years < 2 || years > 5) {
        toast.error("مدة العرض من سنتين إلى 5 سنوات.")
        return
      }
      if (typeof yearlyHalalas !== "number") {
        toast.error("العرض يحتاج سعراً سنوياً للباقة، لأن الاشتراك يتجدد به بعد العرض.")
        return
      }
    }
    setSaving(true)
    try {
      await onSave({
        offer:
          hasOffer && typeof offerHalalas === "number"
            ? {
                title: offerTitle.trim(),
                priceHalalas: offerHalalas,
                years,
                endsOn: offerEndsOn || null,
              }
            : null,
        includedBranches: included,
        entitlements: {
          // What this form does not show stays as it was (a setting left out would be lost).
          ...Object.fromEntries(
            Object.entries(initial?.entitlements ?? {}).filter(([key]) => !MANAGED.has(key))
          ),
          ...Object.fromEntries(
            ENTITLEMENT_SWITCHES.filter(({ key }) => entitlements[key]).map(({ key }) => [
              key,
              true,
            ])
          ),
          // Madar Business's plan stays Madar Business's plan, with what only it has.
          ...(business
            ? {
                businessEdition: true,
                ...Object.fromEntries(
                  BUSINESS_SWITCHES.filter(({ key }) => entitlements[key]).map(({ key }) => [
                    key,
                    true,
                  ])
                ),
                ...(entitlements.perUser
                  ? { minUsers: Math.min(1000, Math.max(1, Math.floor(Number(minUsers) || 1))) }
                  : {}),
                ...(includedUsers.trim() === ""
                  ? {}
                  : { includedUsers: Math.max(0, Math.floor(Number(includedUsers) || 0)) }),
                ...(extraUserMonthly.trim() === ""
                  ? {}
                  : { extraUserMonthlyHalalas: Math.round((Number(extraUserMonthly) || 0) * 100) }),
                ...(extraUserYearly.trim() === ""
                  ? {}
                  : { extraUserYearlyHalalas: Math.round((Number(extraUserYearly) || 0) * 100) }),
                ...(maxChannels.trim() === ""
                  ? {}
                  : { maxChannels: Math.max(0, Math.floor(Number(maxChannels) || 0)) }),
              }
            : {}),
          ...(aiConversations.trim() === ""
            ? {}
            : { aiConversations: Math.max(0, Math.floor(Number(aiConversations) || 0)) }),
          ...(bookingProviders.trim() === ""
            ? {}
            : { bookingProviders: Math.max(0, Math.floor(Number(bookingProviders) || 0)) }),
          ...(assistantMessages.trim() === ""
            ? {}
            : { assistantMessages: Math.max(0, Math.floor(Number(assistantMessages) || 0)) }),
          ...(maxAdPlatforms.trim() === "" ? {} : { maxAdPlatforms: Number(maxAdPlatforms) }),
          ...(maxStores.trim() === "" ? {} : { maxStores: Number(maxStores) }),
        },
        name: name.trim(),
        description: description.trim(),
        features: features
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        monthlyPriceHalalas: monthlyHalalas,
        yearlyPriceHalalas: yearlyHalalas,
        extraBranchMonthlyHalalas: branchMonthlyHalalas,
        extraBranchYearlyHalalas: branchYearlyHalalas,
        isRecommended,
        isActive,
      })
      onClose()
    } catch {
      toast.error("تعذر حفظ الباقة.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={<span dir="rtl">{initial ? "تعديل الباقة" : "إضافة باقة جديدة"}</span>}
      description={<span dir="rtl">{applicationLabel}</span>}
      contentClassName="[direction:rtl] max-w-[34rem] gap-5 p-6"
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
            onClick={handleSave}
          >
            حفظ الباقة
          </AppButton>
        </div>
      }
    >
      <div dir="rtl" className="max-h-[62vh] space-y-5 overflow-y-auto">
        <div>
          <label className={FIELD_LABEL}>اسم الباقة</label>
          <AppInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="مثال: Growth"
            className="h-11 rounded-[10px]"
          />
        </div>

        <div>
          <label className={FIELD_LABEL}>وصف مختصر (اختياري)</label>
          <AppInput
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="مثال: للأعمال النامية"
            className="h-11 rounded-[10px]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3.5">
          <div>
            <label className={FIELD_LABEL}>السعر الشهري (SAR)</label>
            <AppInput
              type="number"
              min={0}
              value={monthly}
              onChange={(event) => setMonthly(event.target.value)}
              placeholder="غير متاح"
              className="h-11 rounded-[10px]"
            />
          </div>
          <div>
            <label className={FIELD_LABEL}>السعر السنوي (SAR)</label>
            <AppInput
              type="number"
              min={0}
              value={yearly}
              onChange={(event) => setYearly(event.target.value)}
              placeholder="غير متاح"
              className="h-11 rounded-[10px]"
            />
          </div>
        </div>
        <p className="-mt-3 text-xs text-muted-foreground">
          اترك أي سعر فارغاً لإخفاء تلك المدة.
          {saving12 !== null && saving12 > 0
            ? ` السنوي يوفّر على العميل ${saving12}% مقارنة بالدفع الشهري.`
            : ""}
        </p>

        <div className="rounded-[12px] border border-border p-3.5">
          <p className="text-sm font-semibold text-foreground">الفروع / مساحات العمل</p>
          <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
            عدد الفروع المشمولة في سعر الباقة، وسعر كل فرع إضافي يضيفه العميل. اترك سعر الفرع فارغاً
            إذا كانت الباقة لا تبيع فروعاً. أجهزة الكاشير غير محدودة داخل الفرع.
          </p>
          <div className="mb-3.5">
            <label className={FIELD_LABEL}>الفروع المشمولة</label>
            <AppInput
              type="number"
              min={1}
              value={includedBranches}
              onChange={(event) => setIncludedBranches(event.target.value)}
              className="h-11 rounded-[10px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className={FIELD_LABEL}>للفرع شهرياً (SAR)</label>
              <AppInput
                type="number"
                min={0}
                value={branchMonthly}
                onChange={(event) => setBranchMonthly(event.target.value)}
                placeholder="لا تبيع فروعاً"
                className="h-11 rounded-[10px]"
              />
            </div>
            <div>
              <label className={FIELD_LABEL}>للفرع سنوياً (SAR)</label>
              <AppInput
                type="number"
                min={0}
                value={branchYearly}
                onChange={(event) => setBranchYearly(event.target.value)}
                placeholder="لا تبيع فروعاً"
                className="h-11 rounded-[10px]"
              />
            </div>
          </div>
        </div>

        <div>
          <label className={FIELD_LABEL}>المميزات (ميزة في كل سطر)</label>
          <AppTextarea
            value={features}
            onChange={(event) => setFeatures(event.target.value)}
            rows={5}
            placeholder={"حتى 3 متاجر\nتقارير متقدمة\nدعم أولوية"}
            className="rounded-[10px]"
          />
        </div>

        <div className="space-y-2.5">
          <div className="rounded-[12px] border border-border p-3.5">
            <p className="text-sm font-semibold text-foreground">مزايا الباقة</p>
            <p className="mb-2.5 mt-0.5 text-xs text-muted-foreground">
              ما تفتحه الباقة لمشتركيها -- يمنع الخادم أي ميزة غير مفعّلة هنا.
            </p>
            <div className="space-y-2">
              {ENTITLEMENT_SWITCHES.map(({ key, label, hint }) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-3 rounded-[10px] bg-muted/40 px-3.5 py-2.5"
                >
                  <div>
                    <p className="text-sm font-medium text-foreground">{label}</p>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                  </div>
                  <AppSwitch
                    checked={entitlements[key] === true}
                    onCheckedChange={(on) => toggleEntitlement(key, on)}
                  />
                </div>
              ))}
              {business
                ? BUSINESS_SWITCHES.map(({ key, label, hint }) => (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-[10px] bg-emerald-50 px-3.5 py-2.5"
                    >
                      <div>
                        <p className="text-sm font-medium text-foreground">{label}</p>
                        <p className="text-xs text-muted-foreground">{hint}</p>
                      </div>
                      <AppSwitch
                        checked={entitlements[key] === true}
                        onCheckedChange={(on) => toggleEntitlement(key, on)}
                      />
                    </div>
                  ))
                : null}
              {business && entitlements.perUser ? (
                <div>
                  <label className={FIELD_LABEL}>أقل عدد مستخدمين للباقة</label>
                  <AppInput
                    type="number"
                    min={1}
                    value={minUsers}
                    onChange={(event) => setMinUsers(event.target.value)}
                    className="h-11 rounded-[10px]"
                  />
                </div>
              ) : null}
              {business && !entitlements.perUser ? (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  {(
                    [
                      ["المستخدمون ضمن الباقة", includedUsers, setIncludedUsers, "بدون"],
                      [
                        "سعر المستخدم الإضافي شهريًا (ر.س)",
                        extraUserMonthly,
                        setExtraUserMonthly,
                        "لا يُباع",
                      ],
                      [
                        "سعر المستخدم الإضافي سنويًا (ر.س)",
                        extraUserYearly,
                        setExtraUserYearly,
                        "لا يُباع",
                      ],
                      ["عدد قنوات المحادثة", maxChannels, setMaxChannels, "كل القنوات"],
                    ] as const
                  ).map(([label, value, set, empty]) => (
                    <div key={label}>
                      <label className={FIELD_LABEL}>{label}</label>
                      <AppInput
                        type="number"
                        min={0}
                        value={value}
                        onChange={(event) => set(event.target.value)}
                        placeholder={empty}
                        className="h-11 rounded-[10px]"
                      />
                    </div>
                  ))}
                </div>
              ) : null}
              {bookingPackage ? (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className={FIELD_LABEL}>عدد مقدّمي الخدمة</label>
                    <AppInput
                      type="number"
                      min={0}
                      value={bookingProviders}
                      onChange={(event) => setBookingProviders(event.target.value)}
                      placeholder="بدون حد"
                      className="h-11 rounded-[10px]"
                    />
                  </div>
                  <div>
                    <label className={FIELD_LABEL}>رسائل مساعد مدار شهريًا</label>
                    <AppInput
                      type="number"
                      min={0}
                      value={assistantMessages}
                      onChange={(event) => setAssistantMessages(event.target.value)}
                      placeholder="300"
                      className="h-11 rounded-[10px]"
                    />
                  </div>
                </div>
              ) : null}
              {business || entitlements.whatsappAi || bookingPackage ? (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className={FIELD_LABEL}>المحادثات الآلية شهريًا</label>
                    <AppInput
                      type="number"
                      min={0}
                      value={aiConversations}
                      onChange={(event) => setAiConversations(event.target.value)}
                      placeholder="بدون حد"
                      className="h-11 rounded-[10px]"
                    />
                  </div>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className={FIELD_LABEL}>حد المنصات الإعلانية</label>
                  <AppInput
                    type="number"
                    min={0}
                    value={maxAdPlatforms}
                    onChange={(event) => setMaxAdPlatforms(event.target.value)}
                    placeholder="بدون حد"
                    className="h-11 rounded-[10px]"
                  />
                </div>
                <div>
                  <label className={FIELD_LABEL}>حد المتاجر</label>
                  <AppInput
                    type="number"
                    min={0}
                    value={maxStores}
                    onChange={(event) => setMaxStores(event.target.value)}
                    placeholder="بدون حد"
                    className="h-11 rounded-[10px]"
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="rounded-[12px] border border-border p-3.5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-foreground">عرض لعدة سنوات</p>
                <p className="text-xs text-muted-foreground">
                  يشتري العميل عدة سنوات بسعر واحد، ثم يتجدد اشتراكه بالسعر السنوي العادي.
                </p>
              </div>
              <AppSwitch checked={hasOffer} onCheckedChange={setHasOffer} />
            </div>
            {hasOffer ? (
              <div className="mt-3.5 space-y-3.5">
                <div>
                  <label className={FIELD_LABEL}>عنوان العرض</label>
                  <AppInput
                    value={offerTitle}
                    onChange={(event) => setOfferTitle(event.target.value)}
                    placeholder="عرض السنتين"
                    className="h-11 rounded-[10px]"
                  />
                </div>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className={FIELD_LABEL}>سعر العرض كاملاً (SAR)</label>
                    <AppInput
                      type="number"
                      min={0}
                      value={offerPrice}
                      onChange={(event) => setOfferPrice(event.target.value)}
                      className="h-11 rounded-[10px]"
                    />
                  </div>
                  <div>
                    <label className={FIELD_LABEL}>عدد السنوات</label>
                    <AppInput
                      type="number"
                      min={2}
                      max={5}
                      value={offerYears}
                      onChange={(event) => setOfferYears(event.target.value)}
                      className="h-11 rounded-[10px]"
                    />
                  </div>
                </div>
                <div>
                  <label className={FIELD_LABEL}>آخر يوم للعرض (اختياري)</label>
                  <AppDateField
                    value={offerEndsOn}
                    onChange={setOfferEndsOn}
                    placeholder="بدون تاريخ انتهاء"
                  />
                </div>
                {typeof yearlyHalalas === "number" && Number(offerYears) >= 2 ? (
                  <p className="text-xs text-muted-foreground">
                    السعر العادي لنفس المدة: {(yearlyHalalas * Number(offerYears)) / 100} ر.س.
                    الفروع الإضافية تُحسب بسعرها السنوي عن كل سنة.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between rounded-[10px] bg-muted/40 px-3.5 py-2.5">
            <div>
              <p className="text-sm font-medium text-foreground">الباقة الموصى بها</p>
              <p className="text-xs text-muted-foreground">تظهر بعلامة مميزة ومختارة افتراضياً.</p>
            </div>
            <AppSwitch checked={isRecommended} onCheckedChange={setIsRecommended} />
          </div>
          <div className="flex items-center justify-between rounded-[10px] bg-muted/40 px-3.5 py-2.5">
            <div>
              <p className="text-sm font-medium text-foreground">الباقة مفعلة</p>
              <p className="text-xs text-muted-foreground">
                الباقة المعطلة لا تظهر للعملاء الجدد، ويحتفظ المشتركون الحاليون بها.
              </p>
            </div>
            <AppSwitch checked={isActive} onCheckedChange={setIsActive} />
          </div>
        </div>
      </div>
    </AppDialog>
  )
}
