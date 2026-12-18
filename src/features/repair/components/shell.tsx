"use client"

import { type ReactNode, useRef, useState } from "react"
import Link from "next/link"
import { useLocale } from "next-intl"
import { Check, Loader2, Plus, Smartphone, X } from "lucide-react"
import { toast } from "sonner"

import { createScanKeyBuffer, hasArabic } from "@/lib/scanner-keys"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppDateField, AppSearchableSelect, AppSwitch } from "@/components/app"

import { getActiveApplications } from "@/features/applications"
import { usePermissions } from "@/features/authentication"
import { usePluginEnabled } from "@/features/plugins"
import { useWorkspace } from "@/features/workspace"

import { type Locale, localeDirection } from "@/i18n/locales"

// The repair screens' look: the same panels as the other back-office pages.
export const ACCENT = "#2563eb"
export const PANEL =
  "rounded-[18px] border border-[#e4e9f2] bg-white shadow-[0_1px_3px_rgba(11,23,56,0.05)]"
export const HEADING = "text-[#0b1738]"
export const MUTED = "text-[#6b7b96]"
export const FIELD =
  "h-11 w-full rounded-[12px] border border-[#e1e7f0] bg-white px-3 text-[13px] text-[#0b1738] outline-none transition placeholder:text-[#a3b0c6] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 disabled:bg-[#f7f9fc]"
export const LABEL = "mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
export const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] bg-[#2563eb] px-5 text-[13.5px] font-bold text-white transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-60"
export const SECONDARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[#e1e7f0] bg-white px-4 text-[13px] font-semibold text-[#0b1738] transition hover:bg-[#f7f9fc] disabled:cursor-not-allowed disabled:opacity-60"
export const DANGER =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[#fecdca] bg-white px-4 text-[13px] font-semibold text-[#b42318] transition hover:bg-[#fef3f2] disabled:cursor-not-allowed disabled:opacity-60"
export const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-10 items-center rounded-full border px-4 text-[13px] font-semibold transition-colors",
    active ? "border-[#2563eb] bg-[#2563eb] text-white" : "border-[#e1e7f0] bg-white text-[#0b1738]"
  )

// Whether this organization has the Device repair plugin on, and whether this person may change
// things.
export function useRepairAccess() {
  const { currentOrganization } = useWorkspace()
  const { can } = usePermissions()
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  const pluginOn = usePluginEnabled("repair", hasPos)
  return {
    // null while it is still being checked.
    enabled: hasPos ? pluginOn : false,
    canManage: can("pos:manage"),
  }
}

// Arabic and English side by side, picked by the reader's language.
export function useTx() {
  const ar = (useLocale() as Locale) === "ar"
  return {
    ar,
    tx: (arabic: string, english: string) => (ar ? arabic : english),
    money: (value: number) => {
      const amount = new Intl.NumberFormat(ar ? "ar-SA-u-nu-latn" : "en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value)
      return ar ? `${amount} ر.س` : `SAR ${amount}`
    },
    dateTime: (value: string | null) =>
      value
        ? new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "numeric",
            minute: "2-digit",
          }).format(new Date(value))
        : "—",
  }
}

export const STATUS_LABEL: Record<string, { ar: string; en: string; tone: string }> = {
  received: { ar: "مستلم", en: "Received", tone: "bg-[#eef2ff] text-[#3730a3]" },
  diagnosing: { ar: "قيد الفحص", en: "Checking", tone: "bg-[#f5f3ff] text-[#6d28d9]" },
  awaiting_approval: {
    ar: "بانتظار موافقة العميل",
    en: "Awaiting approval",
    tone: "bg-[#fffbeb] text-[#b45309]",
  },
  repairing: { ar: "قيد الإصلاح", en: "Repairing", tone: "bg-[#fff7ed] text-[#c2410c]" },
  ready: { ar: "جاهز للتسليم", en: "Ready", tone: "bg-[#ecfdf5] text-[#047857]" },
  delivered: { ar: "تم التسليم", en: "Collected", tone: "bg-[#f1f5f9] text-[#475569]" },
  cancelled: { ar: "ملغي", en: "Cancelled", tone: "bg-[#fef2f2] text-[#b91c1c]" },
}

// The stages in the order a device goes through them (the board's columns and filters).
export const STAGES = ["received", "diagnosing", "awaiting_approval", "repairing", "ready"] as const

export const DEVICE_LABEL: Record<string, { ar: string; en: string }> = {
  phone: { ar: "جوال", en: "Phone" },
  tablet: { ar: "جهاز لوحي", en: "Tablet" },
  laptop: { ar: "لابتوب", en: "Laptop" },
  computer: { ar: "كمبيوتر", en: "Computer" },
  watch: { ar: "ساعة ذكية", en: "Smartwatch" },
  console: { ar: "جهاز ألعاب", en: "Game console" },
  other: { ar: "أخرى", en: "Other" },
}

export const FAULT_LABEL: Record<string, { ar: string; en: string }> = {
  screen: { ar: "الشاشة", en: "Screen" },
  battery: { ar: "البطارية", en: "Battery" },
  charging: { ar: "الشحن", en: "Charging" },
  software: { ar: "السوفتوير", en: "Software" },
  water: { ar: "دخول ماء", en: "Water damage" },
  camera: { ar: "الكاميرا", en: "Camera" },
  audio: { ar: "السماعة والمايك", en: "Speaker and mic" },
  buttons: { ar: "الأزرار", en: "Buttons" },
  motherboard: { ar: "اللوحة الأم", en: "Motherboard" },
  other: { ar: "أخرى", en: "Other" },
}

export const ACCESSORY_LABEL: Record<string, { ar: string; en: string }> = {
  charger: { ar: "شاحن", en: "Charger" },
  cable: { ar: "كيبل", en: "Cable" },
  case: { ar: "كفر", en: "Case" },
  sim: { ar: "شريحة", en: "SIM card" },
  memory_card: { ar: "بطاقة ذاكرة", en: "Memory card" },
  stylus: { ar: "قلم", en: "Stylus" },
  box: { ar: "العلبة", en: "Box" },
}

// An entry of the business's lists (settings): a built-in code in the reader's language, or the
// business's own name as written.
export function entryLabel(
  labels: Record<string, { ar: string; en: string }>,
  value: string,
  ar: boolean
): string {
  const known = Object.hasOwn(labels, value) ? labels[value] : undefined
  return known ? (ar ? known.ar : known.en) : value
}

// A ticket number as the receipt's code scans it: "REP-00012" (or the start of one).
const TICKET_NUMBER = /^REP-?\d*$/i

// The repair search box. A receipt's code scanned with the keyboard set to Arabic arrives as
// Arabic letters ("REP-1" → Arabic); when the keys pressed spell a ticket number, the box shows
// that number instead (lib/scanner-keys). Arabic names typed by hand stay as they are.
export function ScanSearchInput({
  value,
  onChange,
  placeholder,
  className,
  autoFocus,
}: {
  value: string
  onChange: (next: string) => void
  placeholder: string
  className?: string
  autoFocus?: boolean
}) {
  const keys = useRef(createScanKeyBuffer())
  const asTicket = (typed: string) => {
    const latin = keys.current.text()
    return hasArabic(typed) && latin.length >= 3 && TICKET_NUMBER.test(latin)
      ? latin.toUpperCase()
      : typed
  }
  return (
    <input
      value={value}
      onKeyDown={(event) => {
        if (event.key === "Enter") return
        keys.current.key(event)
      }}
      onChange={(event) => {
        const typed = event.target.value
        if (!typed) keys.current.reset()
        onChange(asTicket(typed))
      }}
      placeholder={placeholder}
      className={className}
      autoFocus={autoFocus}
    />
  )
}

// One entry of the business's lists on the intake page: pick it, or drop it from the list (×).
export function EntryChip({
  active,
  onSelect,
  onRemove,
  children,
}: {
  active: boolean
  onSelect: () => void
  onRemove?: () => void
  children: ReactNode
}) {
  const { tx } = useTx()
  return (
    <span className={cn(CHIP(active), "inline-flex items-center gap-1.5", onRemove && "pe-2")}>
      <button type="button" onClick={onSelect}>
        {children}
      </button>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={tx("حذف من القائمة", "Remove from the list")}
          title={tx("حذف من القائمة", "Remove from the list")}
          className="rounded-full p-0.5 opacity-50 transition hover:bg-black/10 hover:opacity-100"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  )
}

// A text box with the business's own list under it (e.g. brands): pick one, drop one from the
// list (×), or type a new one -- which the page saves to the list.
export function ListInput({
  value,
  onChange,
  entries,
  onRemove,
  placeholder,
}: {
  value: string
  onChange: (next: string) => void
  entries: string[]
  onRemove?: (entry: string) => void
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const term = value.trim().toLowerCase()
  const shown = entries.filter((entry) => !term || entry.toLowerCase().includes(term))
  return (
    <div className="relative">
      <input
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false)
        }}
        autoComplete="off"
        placeholder={placeholder}
        className={FIELD}
      />
      {open && shown.length > 0 ? (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-[12px] border border-[#e1e7f0] bg-white py-1 shadow-lg">
          {shown.map((entry) => (
            <div key={entry} className="flex items-center hover:bg-[#f7f9fc]">
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(entry)
                  setOpen(false)
                }}
                className="min-w-0 flex-1 truncate py-2 ps-4 text-start text-[13px] font-semibold text-[#0b1738]"
              >
                {entry}
              </button>
              {onRemove ? (
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onRemove(entry)}
                  className={cn(
                    "mx-2 rounded-full p-1 hover:bg-[#fee4e2] hover:text-[#b42318]",
                    MUTED
                  )}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// A «+ إضافة» chip at the end of a list that turns into a box to type a new entry's name.
export function AddEntryChip({
  onAdd,
  disabled,
}: {
  onAdd: (name: string) => void | Promise<void>
  disabled?: boolean
}) {
  const { tx } = useTx()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const submit = async () => {
    if (!name.trim()) return
    await onAdd(name.trim())
    setName("")
    setOpen(false)
  }
  if (!open) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-dashed border-[#2563eb] px-4 text-[13px] font-semibold text-[#2563eb] disabled:opacity-50"
      >
        <Plus className="size-4" />
        {tx("إضافة", "Add")}
      </button>
    )
  }
  return (
    <span className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#2563eb] bg-white ps-4 pe-1.5">
      <input
        autoFocus
        value={name}
        maxLength={60}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            void submit()
          }
          if (event.key === "Escape") setOpen(false)
        }}
        placeholder={tx("الاسم", "Name")}
        className="h-full w-40 bg-transparent text-[13px] outline-none"
      />
      <button
        type="button"
        onClick={() => void submit()}
        className="flex size-7 items-center justify-center rounded-full bg-[#2563eb] text-white"
        aria-label={tx("إضافة", "Add")}
      >
        <Check className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className={cn("flex size-7 items-center justify-center rounded-full", MUTED)}
        aria-label={tx("إلغاء", "Cancel")}
      >
        <X className="size-4" />
      </button>
    </span>
  )
}

// Adds an entry to one of the lists, unless one by the same name (in either language) is there.
export function withEntry(
  labels: Record<string, { ar: string; en: string }>,
  current: string[],
  name: string
): { list: string[]; entry: string } {
  const wanted = name.trim().toLowerCase()
  const existing = current.find((entry) =>
    [entry, entryLabel(labels, entry, true), entryLabel(labels, entry, false)].some(
      (label) => label.toLowerCase() === wanted
    )
  )
  return existing
    ? { list: current, entry: existing }
    : { list: [...current, name.trim()], entry: name.trim() }
}

// "Apple iPhone 13", or the kind of device when nothing more is known.
export function deviceTitle(
  ticket: { deviceType: string; brand: string | null; model: string | null },
  ar: boolean
): string {
  const name = [ticket.brand, ticket.model].filter(Boolean).join(" ")
  if (name) return name
  return entryLabel(DEVICE_LABEL, ticket.deviceType || "other", ar)
}

export function StatusBadge({ status }: { status: string }) {
  const { ar } = useTx()
  const meta = STATUS_LABEL[status] ?? STATUS_LABEL.received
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
      <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#f5f3ff] text-[#6d28d9]">
        <Smartphone className="size-7" />
      </span>
      <h1 className={cn("mt-4 text-xl font-bold", HEADING)}>
        {tx("إضافة صيانة الأجهزة موقوفة", "The Device repair plugin is off")}
      </h1>
      <p className={cn("mt-2 text-sm leading-6", MUTED)}>
        {tx(
          "فعّلها مجانًا من «الإضافات». تعمل مع نقطة البيع: استلام الأجهزة برقم تذكرة، مراحل الإصلاح، موافقة العميل على السعر، قطع الغيار من مخزونك، والفاتورة عند التسليم.",
          "Switch it on for free in Plugins. It works with the cashier: intake with a ticket number, repair stages, the customer's price approval, spare parts from your stock and the invoice at pickup."
        )}
      </p>
      <Link
        href={ROUTES.plugins}
        className="mt-5 inline-flex h-11 items-center rounded-full bg-[#2563eb] px-6 text-[13.5px] font-bold text-white hover:bg-[#1d4ed8]"
      >
        {tx("الإضافات", "Plugins")}
      </Link>
    </div>
  )
}

// The frame every repair screen sits in: the title row, then the screen.
export function RepairPage({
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
  const { enabled } = useRepairAccess()
  return (
    <div dir={localeDirection(locale)} className="flex flex-col gap-4 pb-10">
      {enabled === null ? (
        <Loading />
      ) : enabled ? (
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

// The server's error in the reader's language, for the codes the app raises.
export function errorText(error: unknown, ar: boolean): string {
  const code = error && typeof error === "object" ? (error as { code?: string }).code : undefined
  const known: Record<string, [string, string]> = {
    REPAIR_CUSTOMER_REQUIRED: ["أدخل جوال العميل للعربون.", "Enter the customer's mobile."],
    REPAIR_DEPOSIT_INVALID: [
      "أدخل مبلغ العربون وطريقة الدفع.",
      "Enter the deposit and how it was paid.",
    ],
    REPAIR_TICKET_INVOICED: ["الطلب مفوتر.", "This ticket is invoiced."],
    REPAIR_TICKET_CLOSED: ["الطلب مغلق.", "This ticket is closed."],
    REPAIR_PAYMENT_REQUIRED: ["اختر طريقة دفع المبلغ المتبقي.", "Choose how the rest is paid."],
    REPAIR_TECHNICIAN_INVALID: ["اختر فنيًا من موظفي الفرع.", "Pick a member of this branch."],
    REPAIR_PART_VARIABLE: [
      "اختر منتجًا بلا مقاسات أو ألوان.",
      "Pick a product without sizes or colours.",
    ],
    REPAIR_PART_PRICE_REQUIRED: ["أدخل سعر القطعة.", "Enter the part's price."],
    REPAIR_PLUGIN_OFF: ["إضافة الصيانة موقوفة.", "The repair plugin is off."],
    POS_INVOICE_OUT_OF_STOCK_SALE_NOT_ALLOWED: [
      "إحدى القطع غير متوفرة في مخزون الفرع.",
      "A part is out of stock in this branch.",
    ],
    POS_INVOICE_INSUFFICIENT_WALLET_BALANCE: [
      "رصيد العميل لا يكفي لخصم العربون.",
      "The customer's balance doesn't cover the deposit.",
    ],
    POS_INVOICE_INVALID_PAYMENT_METHOD: [
      "اختر طريقة دفع مفعّلة.",
      "Choose an enabled payment method.",
    ],
  }
  const entry = code ? known[code] : undefined
  if (entry) return ar ? entry[0] : entry[1]
  return ar ? "تعذر تنفيذ الطلب. حاول مرة أخرى." : "Something went wrong. Try again."
}

const FIELD_TRIGGER = "h-11 w-full rounded-[12px] border-[#e1e7f0] bg-white text-[13px]"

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

// A date and a time: Madar's calendar for the day and a quarter-hour list for the time (never
// the browser's own pickers). The value is an ISO instant, or "" for none.
export function DateTimeField({
  value,
  onChange,
  clearable = true,
}: {
  value: string
  onChange: (next: string) => void
  clearable?: boolean
}) {
  const { ar, tx } = useTx()
  const date = value ? new Date(value) : null
  const day = date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : ""
  const clock = date
    ? `${pad(date.getHours())}:${pad(Math.floor(date.getMinutes() / 15) * 15)}`
    : ""
  const label = (time: string) => {
    const [hours, minutes] = time.split(":").map(Number)
    return new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn" : "en-GB", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(2026, 0, 1, hours, minutes))
  }
  const times = Array.from(
    { length: 96 },
    (_, index) => `${pad(Math.floor(index / 4))}:${pad((index % 4) * 15)}`
  )
  const build = (nextDay: string, nextClock: string) => {
    if (!nextDay) return ""
    const [year, month, dayOfMonth] = nextDay.split("-").map(Number)
    const [hours, minutes] = (nextClock || "12:00").split(":").map(Number)
    return new Date(year, month - 1, dayOfMonth, hours, minutes).toISOString()
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-2">
      <AppDateField
        value={day}
        clearable={clearable}
        onChange={(next) => onChange(build(next, clock))}
        triggerClassName={FIELD_TRIGGER}
      />
      <AppSearchableSelect
        value={clock}
        onChange={(next) => {
          const today = new Date()
          onChange(
            build(
              day || `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`,
              next
            )
          )
        }}
        options={times.map((time) => ({ value: time, label: label(time), keywords: time }))}
        placeholder={tx("الوقت", "Time")}
        searchPlaceholder={tx("ابحث عن وقت", "Find a time")}
        emptyLabel={tx("لا توجد نتائج", "No results")}
        triggerClassName={FIELD_TRIGGER}
      />
    </div>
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

// What to tell the staff when a message could not go out on its own, with where to fix it. The
// free way is always there: "From WhatsApp" opens WhatsApp Web on the number they choose.
export function autoSendProblem(
  result: string | undefined,
  tx: (arabic: string, english: string) => string
): { message: string; action: { label: string; href: string } } | null {
  if (result === "not_subscribed") {
    return {
      message: tx(
        "الإرسال التلقائي يحتاج تفعيل تطبيق «مراسلة واتساب» أولًا، ولم تُرسل الرسالة. الطريقة المجانية: اختر «من واتساب» في الإعدادات لترسلها من واتساب ويب.",
        "Automatic sending needs the WhatsApp Messaging app switched on first, so the message wasn't sent. The free way: choose From WhatsApp in the settings to send it from WhatsApp Web."
      ),
      action: {
        label: tx("فعّل «مراسلة واتساب»", "Get WhatsApp Messaging"),
        href: ROUTES.marketplaceDetails("whatsapp"),
      },
    }
  }
  if (result === "no_own_number") {
    return {
      message: tx(
        "الإرسال التلقائي من رقمك التجاري فقط، ورقمك غير مربوط، فلم تُرسل الرسالة. اربطه، أو اختر «من واتساب» المجاني في الإعدادات.",
        "Automatic sending is only from your own number, which isn't connected, so the message wasn't sent. Connect it, or choose the free From WhatsApp in the settings."
      ),
      action: { label: tx("ربط رقمي", "Connect my number"), href: ROUTES.settingsWhatsApp },
    }
  }
  if (result === "not_approved") {
    return {
      message: tx(
        "نص هذه الرسالة بانتظار موافقة ميتا على رقمك، فلم تُرسل. أرسلها هذه المرة من واتساب.",
        "This message's text is waiting for Meta's approval on your number, so it wasn't sent. Send it from WhatsApp this time."
      ),
      action: { label: tx("نصوص الرسائل", "Message texts"), href: ROUTES.settingsWhatsApp },
    }
  }
  return null
}

// Shows that problem, with a button to where it is fixed. True when there was one.
export function showAutoSendProblem(
  result: string | undefined,
  tx: (arabic: string, english: string) => string
): boolean {
  const problem = autoSendProblem(result, tx)
  if (!problem) return false
  toast.info(problem.message, {
    duration: 12000,
    action: {
      label: problem.action.label,
      onClick: () => window.location.assign(problem.action.href),
    },
  })
  return true
}

// Settings → how the messages are sent: with "automatic" chosen, what it still needs.
export function AutoSendNotice({
  status,
  onUseWhatsApp,
}: {
  status: { subscribed: boolean; ownNumber: boolean } | undefined
  onUseWhatsApp?: () => void
}) {
  const { tx } = useTx()
  if (!status || (status.subscribed && status.ownNumber)) return null
  return (
    <div className="flex flex-col gap-2 rounded-[12px] border border-[#fedf89] bg-[#fffaeb] p-3 text-[12.5px] leading-6 text-[#93370d]">
      <p>
        {!status.subscribed
          ? tx(
              "«تلقائي» يحتاج تفعيل تطبيق «مراسلة واتساب» أولًا، ولن تُرسل أي رسالة قبل تفعيله. الطريقة المجانية: «من واتساب»، وتُرسل من واتساب ويب بالرقم الذي تختاره.",
              "Automatic needs the WhatsApp Messaging app switched on first; no message goes out until then. The free way: From WhatsApp, sent from WhatsApp Web on the number you choose."
            )
          : tx(
              "«تلقائي» يرسل من رقمك التجاري فقط، ورقمك غير مربوط بعد. اربطه من إعدادات واتساب، أو استخدم «من واتساب» المجاني.",
              "Automatic sends only from your own number, which isn't connected yet. Connect it in the WhatsApp settings, or use the free From WhatsApp."
            )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link
          href={status.subscribed ? ROUTES.settingsWhatsApp : ROUTES.marketplaceDetails("whatsapp")}
          className="inline-flex h-9 items-center rounded-[10px] bg-[#b54708] px-3 text-[12.5px] font-bold text-white"
        >
          {status.subscribed
            ? tx("ربط رقمي", "Connect my number")
            : tx("فعّل «مراسلة واتساب»", "Get WhatsApp Messaging")}
        </Link>
        {onUseWhatsApp ? (
          <button
            type="button"
            onClick={onUseWhatsApp}
            className="inline-flex h-9 items-center rounded-[10px] border border-[#fec84b] bg-white px-3 text-[12.5px] font-bold text-[#93370d]"
          >
            {tx("استخدم «من واتساب» المجاني", "Use the free From WhatsApp")}
          </button>
        ) : null}
      </div>
    </div>
  )
}
