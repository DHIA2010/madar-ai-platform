"use client"

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale } from "next-intl"
import { ImagePlus, Loader2, Trash2, UtensilsCrossed } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppSearchableSelect, AppSwitch } from "@/components/app"

import { getActiveApplications } from "@/features/applications"
import { usePermissions } from "@/features/authentication"
import { useWorkspace } from "@/features/workspace"

import { menuService } from "../services/menu.service"

import { type Locale, localeDirection } from "@/i18n/locales"

// The menu screens' look: the same panels, fields and buttons as Madar's other back-office pages.
export const PANEL =
  "rounded-[18px] border border-[#e4e9f2] bg-white shadow-[0_1px_3px_rgba(11,23,56,0.05)]"
export const HEADING = "text-[#0b1738]"
export const MUTED = "text-[#6b7b96]"
export const FIELD =
  "h-11 w-full rounded-[12px] border border-[#e1e7f0] bg-white px-3 text-[13px] text-[#0b1738] outline-none transition placeholder:text-[#a3b0c6] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 disabled:bg-[#f7f9fc]"
export const AREA =
  "min-h-[88px] w-full resize-none rounded-[12px] border border-[#e1e7f0] bg-white px-3 py-2.5 text-[13px] leading-6 text-[#0b1738] outline-none transition placeholder:text-[#a3b0c6] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
export const LABEL = "mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
export const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] bg-[#2563eb] px-5 text-[13.5px] font-bold text-white transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-60"
export const SECONDARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[#e1e7f0] bg-white px-4 text-[13px] font-semibold text-[#0b1738] transition hover:bg-[#f7f9fc] disabled:cursor-not-allowed disabled:opacity-60"
export const DANGER =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[#fecdca] bg-white px-4 text-[13px] font-semibold text-[#b42318] transition hover:bg-[#fef3f2] disabled:cursor-not-allowed disabled:opacity-60"
export const ICON_BUTTON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] text-[#52607a] transition hover:bg-[#eef2f8] hover:text-[#0b1738] disabled:opacity-40"
export const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-10 items-center gap-1.5 rounded-full border px-4 text-[13px] font-semibold transition-colors",
    active
      ? "border-[#2563eb] bg-[#2563eb] text-white"
      : "border-[#e1e7f0] bg-white text-[#0b1738] hover:border-[#c7d2e5]"
  )
const FIELD_TRIGGER = "h-11 w-full rounded-[12px] border-[#e1e7f0] bg-white text-[13px]"

// Whether this organization has the Electronic Menu app, and whether this person may change it.
export function useMenuAccess() {
  const { currentOrganization } = useWorkspace()
  const { can } = usePermissions()
  return {
    enabled: getActiveApplications(currentOrganization?.settings).includes("menu"),
    canManage: can("menu:manage"),
  }
}

// Arabic and English side by side, picked by the reader's language.
export function useTx() {
  const ar = (useLocale() as Locale) === "ar"
  const numbers = ar ? "ar-SA-u-nu-latn" : "en-US"
  return {
    ar,
    tx: (arabic: string, english: string) => (ar ? arabic : english),
    number: (value: number) => new Intl.NumberFormat(numbers).format(value || 0),
    money: (value: number) => {
      const amount = new Intl.NumberFormat(numbers, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(value || 0)
      return ar ? `${amount} ر.س` : `SAR ${amount}`
    },
    time: (value: string) =>
      new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn" : "en-GB", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Riyadh",
      }).format(new Date(value)),
  }
}

// What the app's own lists are called (the server keeps the codes: menu/schemas.ts).
export const ALLERGENS: Record<string, { ar: string; en: string; icon: string }> = {
  gluten: { ar: "جلوتين", en: "Gluten", icon: "🌾" },
  dairy: { ar: "ألبان", en: "Dairy", icon: "🥛" },
  eggs: { ar: "بيض", en: "Eggs", icon: "🥚" },
  nuts: { ar: "مكسرات", en: "Nuts", icon: "🌰" },
  peanuts: { ar: "فول سوداني", en: "Peanuts", icon: "🥜" },
  sesame: { ar: "سمسم", en: "Sesame", icon: "⚪" },
  soy: { ar: "صويا", en: "Soy", icon: "🫘" },
  fish: { ar: "سمك", en: "Fish", icon: "🐟" },
  shellfish: { ar: "قشريات", en: "Shellfish", icon: "🦐" },
  mustard: { ar: "خردل", en: "Mustard", icon: "🟡" },
}
export const TAGS: Record<string, { ar: string; en: string; icon: string; tone: string }> = {
  new: { ar: "جديد", en: "New", icon: "✨", tone: "bg-[#eef4ff] text-[#1d4fd8]" },
  popular: { ar: "الأكثر طلبًا", en: "Popular", icon: "🔥", tone: "bg-[#fff1e5] text-[#c2410c]" },
  signature: { ar: "طبق مميز", en: "Signature", icon: "⭐", tone: "bg-[#fffbeb] text-[#b45309]" },
  spicy: { ar: "حار", en: "Spicy", icon: "🌶️", tone: "bg-[#fef2f2] text-[#b91c1c]" },
  vegetarian: { ar: "نباتي", en: "Vegetarian", icon: "🥬", tone: "bg-[#ecfdf5] text-[#047857]" },
  vegan: { ar: "نباتي صرف", en: "Vegan", icon: "🌱", tone: "bg-[#ecfdf5] text-[#047857]" },
  healthy: { ar: "صحي", en: "Healthy", icon: "💚", tone: "bg-[#f0fdf4] text-[#15803d]" },
  kids: { ar: "للأطفال", en: "Kids", icon: "🧒", tone: "bg-[#f5f3ff] text-[#6d28d9]" },
}

export const ORDER_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  new: { ar: "جديد", en: "New", tone: "bg-[#eef4ff] text-[#1d4fd8]" },
  preparing: { ar: "قيد التحضير", en: "Preparing", tone: "bg-[#fff7ed] text-[#c2410c]" },
  ready: { ar: "جاهز", en: "Ready", tone: "bg-[#ecfdf5] text-[#047857]" },
  served: { ar: "تم التسليم", en: "Handed over", tone: "bg-[#f5f3ff] text-[#6d28d9]" },
  completed: { ar: "مكتمل", en: "Completed", tone: "bg-[#f1f5f9] text-[#475569]" },
  rejected: { ar: "مرفوض", en: "Rejected", tone: "bg-[#fef2f2] text-[#b91c1c]" },
  cancelled: { ar: "ألغاه العميل", en: "Cancelled", tone: "bg-[#f1f5f9] text-[#475569]" },
}

export function StatusBadge({ status }: { status: string }) {
  const { ar } = useTx()
  const meta = ORDER_STATUS[status] ?? ORDER_STATUS.new
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-0.5 text-[11.5px] font-bold whitespace-nowrap",
        meta.tone
      )}
    >
      {ar ? meta.ar : meta.en}
    </span>
  )
}

function Locked() {
  const { tx } = useTx()
  return (
    <div className={cn(PANEL, "mx-auto max-w-xl p-8 text-center")}>
      <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#fff7ed] text-[#c2410c]">
        <UtensilsCrossed className="size-7" />
      </span>
      <h1 className={cn("mt-4 text-xl font-bold", HEADING)}>
        {tx("المنيو الإلكتروني غير مفعّل", "The Electronic Menu isn't switched on")}
      </h1>
      <p className={cn("mt-2 text-sm leading-6", MUTED)}>
        {tx(
          "منيو مطعمك أو كافيهك على جوال العميل برمز QR: أقسام وأصناف بالصور، طلب من الطاولة أو للاستلام، ولوحة طلبات مباشرة.",
          "Your restaurant's or café's menu on the customer's phone by QR code: sections and items with pictures, ordering from the table or for pickup, and a live orders board."
        )}
      </p>
      <Link
        href={ROUTES.marketplaceDetails("menu")}
        className="mt-5 inline-flex h-11 items-center rounded-full bg-[#2563eb] px-6 text-[13.5px] font-bold text-white hover:bg-[#1d4ed8]"
      >
        {tx("تفعيل التطبيق", "Get the app")}
      </Link>
    </div>
  )
}

// The frame every menu screen sits in: the title row, then the screen.
export function MenuPage({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const locale = useLocale() as Locale
  const { enabled } = useMenuAccess()
  return (
    <div dir={localeDirection(locale)} className="flex flex-col gap-4 pb-10">
      {enabled ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className={cn("text-[22px] leading-8 font-extrabold", HEADING)}>{title}</h1>
              {subtitle ? <p className={cn("mt-0.5 text-[13px]", MUTED)}>{subtitle}</p> : null}
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
          </header>
          {children}
        </>
      ) : (
        <Locked />
      )}
    </div>
  )
}

export function Loading() {
  return (
    <div className={cn("flex items-center justify-center py-20", MUTED)}>
      <Loader2 className="size-5 animate-spin" />
    </div>
  )
}

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { tx } = useTx()
  return (
    <div className={cn(PANEL, "flex flex-col items-center gap-3 px-6 py-12 text-center")}>
      <p className={cn("text-[14px] font-semibold", HEADING)}>
        {tx("تعذر تحميل البيانات.", "Couldn't load this.")}
      </p>
      <button type="button" className={SECONDARY} onClick={onRetry}>
        {tx("إعادة المحاولة", "Try again")}
      </button>
    </div>
  )
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      {icon ? (
        <span className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-[#f3f6fb] text-[#52607a]">
          {icon}
        </span>
      ) : null}
      <p className={cn("text-[15px] font-bold", HEADING)}>{title}</p>
      {children ? (
        <div className={cn("mx-auto mt-1.5 max-w-[460px] text-[13px] leading-6", MUTED)}>
          {children}
        </div>
      ) : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  )
}

// Loads something when the screen opens and again whenever asked.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let cancelled = false
    setFailed(false)
    load()
      .then((value) => {
        if (!cancelled) setData(value)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller lists what a reload depends on
  }, [...deps, tick])
  const reload = useCallback(() => setTick((value) => value + 1), [])
  return { data, failed, reload, setData }
}

// The server's error in the reader's language, for the codes the app raises.
export function errorText(error: unknown, ar: boolean): string {
  const code = error && typeof error === "object" ? (error as { code?: string }).code : undefined
  const known: Record<string, [string, string]> = {
    MENU_SLUG_TAKEN: [
      "هذا الرابط مستخدم، اختر رابطًا آخر.",
      "This address is taken. Choose another.",
    ],
    MENU_SLUG_REQUIRED: [
      "اختر رابط المنيو قبل نشره.",
      "Choose the menu's address before publishing.",
    ],
    MENU_WHATSAPP_REQUIRED: [
      "أضف رقم واتساب الذي تصله الطلبات.",
      "Add the WhatsApp number orders are sent to.",
    ],
    MENU_ORDER_TYPE_REQUIRED: [
      "اختر طريقة طلب واحدة على الأقل: من الطاولة أو استلام.",
      "Choose at least one way to order: from the table or pickup.",
    ],
    MENU_SECTION_WINDOW: [
      "حدد وقت البداية والنهاية معًا، أو اتركهما فارغين.",
      "Give both the start and the end time, or neither.",
    ],
    MENU_OPTIONS_INVALID: [
      "راجع الخيارات: يوجد تكرار.",
      "Check the options: something is repeated.",
    ],
    MENU_IMAGE_TOO_LARGE: ["الصورة أكبر من 5 ميجابايت.", "The picture is larger than 5 MB."],
    MENU_TABLES_TOO_MANY: ["حتى 200 طاولة في المرة الواحدة.", "Up to 200 tables at a time."],
    MENU_ORDER_CLOSED: ["هذا الطلب مغلق.", "This order is closed."],
    MENU_ORDER_STATUS: ["الطلب تجاوز هذه المرحلة.", "The order is already past this step."],
    MENU_ORDER_INVOICED: [
      "الطلب مفوتر ولا يمكن رفضه.",
      "This order is invoiced and can't be rejected.",
    ],
    MENU_INVOICING_UNAVAILABLE: [
      "إصدار الفاتورة يحتاج تطبيق نقطة البيع.",
      "Invoices need the cashier app.",
    ],
    POS_INVOICE_INVALID_PAYMENT_METHOD: [
      "اختر طريقة دفع مفعّلة.",
      "Choose an enabled payment method.",
    ],
    VALIDATION_ERROR: ["راجع البيانات المدخلة.", "Check what you entered."],
  }
  const entry = code ? known[code] : undefined
  if (entry) return ar ? entry[0] : entry[1]
  return ar ? "تعذر تنفيذ الطلب. حاول مرة أخرى." : "Something went wrong. Try again."
}

// A labelled field with an optional line of help under it.
export function Field({
  label,
  hint,
  optional,
  className,
  children,
}: {
  label: string
  hint?: string
  optional?: boolean
  className?: string
  children: ReactNode
}) {
  const { tx } = useTx()
  return (
    <label className={cn("block min-w-0", className)}>
      <span className={LABEL}>
        {label}
        {optional ? (
          <span className="ms-1.5 font-normal text-[#98a4b8]">{tx("(اختياري)", "(optional)")}</span>
        ) : null}
      </span>
      {children}
      {hint ? (
        <span className={cn("mt-1 block text-[11.5px] leading-5", MUTED)}>{hint}</span>
      ) : null}
    </label>
  )
}

// A choice from a list, in Madar's own dropdown (the same one the rest of the app uses).
export function Choice({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string
  onChange: (next: string) => void
  options: Array<{ value: string; label: string; hint?: string }>
  placeholder?: string
  ariaLabel?: string
  className?: string
}) {
  const { tx } = useTx()
  return (
    <div className={cn("min-w-0", className)}>
      <AppSearchableSelect
        value={value}
        onChange={onChange}
        options={options}
        ariaLabel={ariaLabel}
        placeholder={placeholder ?? tx("اختر", "Choose")}
        searchPlaceholder={tx("بحث...", "Search...")}
        emptyLabel={tx("لا توجد نتائج", "No results")}
        triggerClassName={FIELD_TRIGGER}
      />
    </div>
  )
}

const pad = (value: number) => String(value).padStart(2, "0")
const QUARTERS = Array.from(
  { length: 96 },
  (_, index) => `${pad(Math.floor(index / 4))}:${pad((index % 4) * 15)}`
)

// "9:30 ص" for "09:30".
export function clockLabel(clock: string, ar: boolean) {
  const [hours, minutes] = clock.split(":").map(Number)
  return new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn" : "en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(2026, 0, 1, hours, minutes))
}

// A time of day from a quarter-hour list (never the browser's own picker). "" for none.
export function TimeChoice({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  ariaLabel?: string
}) {
  const { ar, tx } = useTx()
  return (
    <AppSearchableSelect
      value={value}
      onChange={onChange}
      ariaLabel={ariaLabel}
      options={QUARTERS.map((time) => ({
        value: time,
        label: clockLabel(time, ar),
        keywords: time,
      }))}
      placeholder={placeholder ?? tx("الوقت", "Time")}
      searchPlaceholder={tx("ابحث عن وقت", "Find a time")}
      emptyLabel={tx("لا توجد نتائج", "No results")}
      triggerClassName={FIELD_TRIGGER}
    />
  )
}

// A setting that is on or off, with what it means under it -- Madar's switch, not a checkbox.
export function SwitchRow({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  hint?: string
  disabled?: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-[14px] border border-[#eef2f8] p-3.5">
      <div className="min-w-0">
        <p className={cn("text-[13px] font-bold", HEADING)}>{label}</p>
        {hint ? <p className={cn("mt-0.5 text-[12px] leading-5", MUTED)}>{hint}</p> : null}
      </div>
      <AppSwitch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={label}
      />
    </div>
  )
}

const MAX_SIDE = 1600

// A picture chosen by the staff, made no larger than a phone needs and saved: phone photos are
// several megabytes each, and a menu of them would be slow for every customer.
async function uploadMenuImage(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("image"))
    image.src = URL.createObjectURL(file)
  })
  const scale = Math.min(1, MAX_SIDE / Math.max(source.naturalWidth, source.naturalHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale))
  const pen = canvas.getContext("2d")
  if (!pen) throw new Error("canvas")
  // A white ground, so a see-through logo does not turn black when saved as a photo.
  pen.fillStyle = "#ffffff"
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(source, 0, 0, canvas.width, canvas.height)
  URL.revokeObjectURL(source.src)
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85)
  return menuService.uploadImage({
    contentType: "image/jpeg",
    dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
  })
}

// A picture for the page or an item: shown once chosen, replaced by choosing another, taken off
// with one press.
export function ImageField({
  value,
  onChange,
  label,
  shape = "wide",
  className,
}: {
  value: string | null
  onChange: (next: string | null) => void
  label: string
  // wide: a cover. square: a logo or an item's picture.
  shape?: "wide" | "square"
  className?: string
}) {
  const { tx } = useTx()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const choose = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      onChange(await uploadMenuImage(file))
    } catch {
      toast.error(
        tx("تعذر رفع الصورة. جرّب صورة أخرى.", "Couldn't upload the picture. Try another.")
      )
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ""
    }
  }

  return (
    <div className={className}>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <div
        className={cn(
          "relative overflow-hidden rounded-[14px] border border-dashed border-[#cfd8e6] bg-[#f7f9fc]",
          shape === "wide" ? "aspect-[16/7] w-full" : "aspect-square w-[132px]"
        )}
      >
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- the business's own picture, shown as-is
          <img src={value} alt="" className="size-full object-cover" />
        ) : null}
        <button
          type="button"
          aria-label={label}
          disabled={busy}
          onClick={() => input.current?.click()}
          className={cn(
            "absolute inset-0 flex flex-col items-center justify-center gap-1 px-2 text-center text-[12px] font-semibold transition",
            value
              ? "bg-black/0 text-transparent hover:bg-black/45 hover:text-white"
              : "text-[#52607a] hover:bg-[#eef2f8]"
          )}
        >
          {busy ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
          {value ? tx("تغيير الصورة", "Change") : label}
        </button>
        {value && !busy ? (
          <button
            type="button"
            aria-label={tx("حذف الصورة", "Remove the picture")}
            title={tx("حذف الصورة", "Remove the picture")}
            onClick={() => onChange(null)}
            className="absolute end-2 top-2 flex size-8 items-center justify-center rounded-full bg-white/95 text-[#b42318] shadow"
          >
            <Trash2 className="size-4" />
          </button>
        ) : null}
      </div>
    </div>
  )
}

// The page's own address on this site, with or without a table's code.
export function menuLink(slug: string, tableCode?: string | null) {
  const origin = typeof window === "undefined" ? "" : window.location.origin
  const base = `${origin}${ROUTES.publicMenu(slug)}`
  return tableCode ? `${base}?t=${tableCode}` : base
}
