"use client"

import { type ReactNode, useMemo, useState } from "react"
import {
  ArrowDownRight,
  ArrowUpRight,
  CircleHelp,
  Link2,
  Mail,
  MousePointerClick,
  Search,
  Share2,
  Tag,
} from "lucide-react"
import type { DateRange } from "react-day-picker"

import { cn } from "@/lib/utils"

import { AppDateRangeFilter } from "@/components/app"

import type {
  CrmProvider,
  DealStage,
  DealStep,
  InvoiceStatus,
  LeadPlatform,
  LeadStatus,
} from "../types/business.types"

import { PlatformBadge } from "@/components/platform-badge"

// The words and small parts every Madar Business page shares.

export const PLATFORM_LABEL: Record<LeadPlatform, string> = {
  google_ads: "إعلانات جوجل",
  meta_ads: "إعلانات ميتا",
  snapchat_ads: "إعلانات سناب شات",
  tiktok_ads: "إعلانات تيك توك",
  chatgpt_ads: "إعلانات ChatGPT",
  organic: "بحث مجاني",
  social: "تواصل اجتماعي",
  email: "بريد إلكتروني",
  referral: "إحالة من موقع",
  direct: "زيارة مباشرة",
  other: "مصدر آخر",
  unknown: "غير معروف",
}

export const AD_PLATFORMS: LeadPlatform[] = [
  "google_ads",
  "meta_ads",
  "snapchat_ads",
  "tiktok_ads",
  "chatgpt_ads",
]

// The names PlatformBadge knows each ad platform's logo by.
const PLATFORM_LOGO: Partial<Record<LeadPlatform, string>> = {
  google_ads: "Google Ads",
  meta_ads: "Meta",
  snapchat_ads: "Snapchat",
  tiktok_ads: "TikTok",
  chatgpt_ads: "ChatGPT",
}

const PLATFORM_GLYPH: Partial<Record<LeadPlatform, typeof Search>> = {
  organic: Search,
  social: Share2,
  email: Mail,
  referral: Link2,
  direct: MousePointerClick,
  other: Tag,
  unknown: CircleHelp,
}

export function SourceIcon({
  platform,
  className,
}: {
  platform: LeadPlatform
  className?: string
}) {
  const logo = PLATFORM_LOGO[platform]
  if (logo) return <PlatformBadge platform={logo} className={cn("size-7", className)} />
  const Glyph = PLATFORM_GLYPH[platform] ?? CircleHelp
  return (
    <span
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground",
        platform === "unknown" && "bg-amber-500/10 text-amber-600 dark:text-amber-400",
        className
      )}
    >
      <Glyph className="size-3.5" />
    </span>
  )
}

// A source as a table cell: the platform, and under it the campaign when there is one.
export function SourceCell({
  platform,
  campaign,
}: {
  platform: LeadPlatform | null
  campaign?: string | null
}) {
  if (!platform) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <SourceIcon platform={platform} />
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold text-foreground">
          {PLATFORM_LABEL[platform]}
        </div>
        {campaign ? (
          <div className="truncate text-xs text-muted-foreground" dir="auto" title={campaign}>
            {campaign}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: "جديد",
  contacted: "تم التواصل",
  mql: "مؤهل تسويقيًا (MQL)",
  sql: "مؤهل للمبيعات (SQL)",
  unqualified: "غير مؤهل",
  converted: "أصبح عميلًا",
}
export const DEAL_STAGE_LABEL: Record<DealStage, string> = {
  open: "مفتوحة",
  won: "مكسوبة",
  lost: "خاسرة",
}
// The steps an open deal moves through, the same whatever CRM it lives in.
export const DEAL_STEP_LABEL: Record<DealStep, string> = {
  qualification: "تأهيل",
  proposal: "عرض سعر",
  negotiation: "تفاوض",
}
export const DEAL_STEPS: DealStep[] = ["qualification", "proposal", "negotiation"]
export const CRM_NAME: Record<CrmProvider, string> = {
  madar: "مدار CRM",
  zoho: "Zoho CRM",
  hubspot: "HubSpot",
  salesforce: "Salesforce",
  dynamics: "Microsoft Dynamics",
}
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "مسودة",
  sent: "مرسلة",
  paid: "مدفوعة",
  overdue: "متأخرة",
  void: "ملغاة",
}

type Tone = "neutral" | "info" | "good" | "warn" | "bad"

const TONE: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warn: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  bad: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
}

export function Pill({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold",
        TONE[tone]
      )}
    >
      <span className="size-1.5 rounded-full bg-current opacity-70" />
      {children}
    </span>
  )
}

const LEAD_TONE: Record<LeadStatus, Tone> = {
  new: "info",
  contacted: "neutral",
  mql: "warn",
  sql: "warn",
  unqualified: "bad",
  converted: "good",
}
const DEAL_TONE: Record<DealStage, Tone> = { open: "info", won: "good", lost: "bad" }
const INVOICE_TONE: Record<InvoiceStatus, Tone> = {
  draft: "neutral",
  sent: "info",
  paid: "good",
  overdue: "warn",
  void: "bad",
}

export const LeadStatusPill = ({ status }: { status: LeadStatus }) => (
  <Pill tone={LEAD_TONE[status]}>{LEAD_STATUS_LABEL[status]}</Pill>
)
export const DealStagePill = ({ stage }: { stage: DealStage }) => (
  <Pill tone={DEAL_TONE[stage]}>{DEAL_STAGE_LABEL[stage]}</Pill>
)
export const InvoiceStatusPill = ({ status }: { status: InvoiceStatus }) => (
  <Pill tone={INVOICE_TONE[status]}>{INVOICE_STATUS_LABEL[status]}</Pill>
)

// ---- Numbers and dates (Latin digits, the way the rest of Madar writes them) ----

export const formatNumber = (value: number, digits = 0) =>
  value.toLocaleString("en-US", { maximumFractionDigits: digits })

export function formatMoney(value: number | null, currency: string, digits = 0) {
  if (value === null) return "—"
  const unit = currency === "SAR" ? "ر.س" : currency
  return `${formatNumber(value, digits)} ${unit}`
}

export const formatPercent = (value: number | null, digits = 2) =>
  value === null ? "—" : `${formatNumber(value * 100, digits)}%`

// A campaign's name inside an Arabic sentence: kept in its own direction, in quotes.
export const quoted = (name: string) => `«\u2068${name}\u2069»`

// A large amount in few characters: 128,400 -> 128.4 ألف.
export function formatCompact(value: number) {
  // A no-break space keeps the number and its unit on one line (a chart axis breaks on spaces).
  if (Math.abs(value) >= 1_000_000) return `${formatNumber(value / 1_000_000, 1)}\u00a0مليون`
  if (Math.abs(value) >= 10_000) return `${formatNumber(value / 1_000, 1)}\u00a0ألف`
  return formatNumber(value)
}

// "3.3×", kept left-to-right inside Arabic text (the marks around it isolate its direction).
export const formatRoas = (value: number | null) =>
  value === null ? "—" : `\u2066${formatNumber(value, value >= 10 ? 0 : 1)}×\u2069`

const DAY = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  day: "numeric",
  month: "short",
})
const FULL_DAY = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  day: "numeric",
  month: "long",
  year: "numeric",
})
const DAY_WITH_YEAR = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  day: "numeric",
  month: "short",
  year: "numeric",
})
// A day in few characters; the year shows when it is not this year (a renewal next December
// must not read as this December).
export function formatDay(value: string) {
  const date = new Date(value)
  return date.getFullYear() === new Date().getFullYear()
    ? DAY.format(date)
    : DAY_WITH_YEAR.format(date)
}
export const formatFullDay = (value: string) => FULL_DAY.format(new Date(value))

// ---- The date range every page reads by ----

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

export function useBusinessRange(days = 30) {
  const [range, setRange] = useState<DateRange | undefined>(() => {
    const to = new Date()
    const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - (days - 1))
    return { from, to }
  })
  const query = useMemo(
    () => ({
      startDate: range?.from ? iso(range.from) : undefined,
      endDate: range?.to ? iso(range.to) : range?.from ? iso(range.from) : undefined,
    }),
    [range]
  )
  return { range, setRange, query, key: `${query.startDate}|${query.endDate}` }
}

export function RangePicker({
  range,
  onChange,
}: {
  range: DateRange | undefined
  onChange: (next: DateRange | undefined) => void
}) {
  return (
    <AppDateRangeFilter
      value={range}
      onChange={onChange}
      triggerClassName="min-w-[17rem] bg-card"
    />
  )
}

// ---- Page furniture ----

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[22px] font-extrabold leading-8 tracking-tight text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="mt-0.5 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  )
}

export function Panel({
  title,
  hint,
  action,
  className,
  bodyClassName,
  children,
}: {
  title?: string
  hint?: string
  action?: ReactNode
  className?: string
  bodyClassName?: string
  children: ReactNode
}) {
  return (
    <section className={cn("rounded-2xl border border-border/70 bg-card shadow-xs", className)}>
      {title ? (
        <header className="flex items-start justify-between gap-3 px-5 pt-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-foreground">{title}</h2>
            {hint ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className={cn("p-5", title && "pt-4", bodyClassName)}>{children}</div>
    </section>
  )
}

// How a number moved against the period before. `goodWhenDown` for costs.
export function Delta({
  now,
  before,
  goodWhenDown = false,
}: {
  now: number | null
  before: number | null
  goodWhenDown?: boolean
}) {
  if (now === null || before === null || before === 0) return null
  const change = (now - before) / before
  if (Math.abs(change) < 0.005) return null
  const up = change > 0
  const good = up !== goodWhenDown
  const Arrow = up ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
        good
          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
      )}
      title="مقارنة بالفترة السابقة المماثلة"
    >
      <Arrow className="size-3" />
      {formatNumber(Math.abs(change) * 100)}%
    </span>
  )
}

export function Kpi({
  label,
  value,
  sub,
  delta,
  icon,
  emphasis = false,
}: {
  label: string
  value: string
  sub?: ReactNode
  delta?: ReactNode
  icon?: ReactNode
  emphasis?: boolean
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border border-border/70 bg-card p-4 shadow-xs",
        emphasis && "border-primary/25 bg-gradient-to-br from-primary/[0.07] to-card"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-muted-foreground">{label}</span>
        {icon ? (
          <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-4">
            {icon}
          </span>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-2">
        <span className="text-[26px] font-extrabold leading-8 tracking-tight text-foreground tabular-nums">
          {value}
        </span>
        {delta}
      </div>
      {sub ? <div className="mt-1 text-xs leading-5 text-muted-foreground">{sub}</div> : null}
    </div>
  )
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-2xl bg-muted/70", className)} />
}
