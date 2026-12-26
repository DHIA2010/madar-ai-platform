"use client"

// What the three sales places share (potential customers, the sales pipeline, the deals): how a
// person and a follow-up are drawn on a card or a row, the bar of filters above a list, the
// switch between a board and a table, and the choice of what a board's columns are.

import { type ReactNode, useEffect, useRef, useState } from "react"
import { CalendarClock, Clock3, Columns3, MessageCircle, Phone, Rows3 } from "lucide-react"

import { cn } from "@/lib/utils"

import {
  AppSearchInput,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"

import type { FollowUp, LeadPlatform, LeadProduct } from "../types/business.types"
import { formatNumber, PLATFORM_LABEL } from "./business-ui"

export const ALL = "all"
// The leads and deals that name nobody.
export const NOBODY = "__nobody__"
export const PLATFORMS = Object.keys(PLATFORM_LABEL) as LeadPlatform[]

const AVATAR_TONES = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "bg-pink-500/15 text-pink-700 dark:text-pink-300",
  "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
]

// Who is responsible, as their initial in a colour that is always theirs. Nobody: a dashed ring.
export function OwnerAvatar({ name, className }: { name: string | null; className?: string }) {
  if (!name) {
    return (
      <span
        title="غير مُسنَد"
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-[11px] text-muted-foreground",
          className
        )}
      >
        ؟
      </span>
    )
  }
  const tone =
    AVATAR_TONES[
      [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % AVATAR_TONES.length
    ]
  return (
    <span
      title={name}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full text-[12px] font-extrabold",
        tone,
        className
      )}
    >
      {name.trim().charAt(0)}
    </span>
  )
}

const DAY = 86_400_000
// How long ago, in a word ("اليوم", "منذ 3 أيام").
export function ago(instant: string) {
  const days = Math.max(0, Math.floor((Date.now() - new Date(instant).getTime()) / DAY))
  if (days === 0) return "اليوم"
  if (days === 1) return "منذ يوم"
  if (days === 2) return "منذ يومين"
  return `منذ ${formatNumber(days)} ${days <= 10 ? "أيام" : "يومًا"}`
}
// When something to come is, in a word ("اليوم 3:00 م", "غدًا", "بعد 4 أيام", "متأخرة 2 يوم").
export function due(instant: string) {
  const at = new Date(instant)
  const startOf = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((startOf(at) - startOf(new Date())) / DAY)
  const time = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    hour: "numeric",
    minute: "2-digit",
  }).format(at)
  if (days === 0) return `اليوم ${time}`
  if (days === 1) return `غدًا ${time}`
  if (days > 1) return `بعد ${formatNumber(days)} ${days <= 10 ? "أيام" : "يومًا"}`
  if (days === -1) return "أمس"
  return `منذ ${formatNumber(-days)} ${-days <= 10 ? "أيام" : "يومًا"}`
}

// What is next with this person: a task or a meeting, red once its time has passed. Nothing
// planned is said too -- that is the one nobody will remember.
export function FollowUpLine({ next, none = true }: { next: FollowUp | null; none?: boolean }) {
  if (!next) {
    return none ? (
      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
        <Clock3 className="size-3.5 shrink-0" />
        بلا متابعة قادمة
      </p>
    ) : null
  }
  const Icon = next.kind === "meeting" ? CalendarClock : Clock3
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-[11.5px] font-semibold",
        next.late
          ? "text-rose-600 dark:text-rose-300"
          : next.kind === "meeting"
            ? "text-violet-700 dark:text-violet-300"
            : "text-muted-foreground"
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate" dir="auto">
        {next.title || (next.kind === "meeting" ? "اجتماع" : "مهمة")}
      </span>
      <span className="shrink-0 tabular-nums">
        · {next.late ? `متأخرة ${due(next.at)}` : due(next.at)}
      </span>
    </p>
  )
}

// A phone number as WhatsApp wants it, or null.
export function waNumber(phone: string | null) {
  if (!phone) return null
  let digits = phone.replace(/[^\d+]/g, "")
  if (digits.startsWith("+")) digits = digits.slice(1)
  else if (digits.startsWith("00")) digits = digits.slice(2)
  else if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

// Call and WhatsApp, from a card or a row, without opening the person's page.
export function ReachButtons({ phone }: { phone: string | null }) {
  const whatsapp = waNumber(phone)
  if (!phone) return null
  const BUTTON =
    "flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
  return (
    <span className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
      <a
        href={`tel:${phone}`}
        title="اتصال"
        aria-label="اتصال"
        className={BUTTON}
        draggable={false}
      >
        <Phone className="size-3.5" />
      </a>
      {whatsapp ? (
        <a
          href={`https://wa.me/${whatsapp}`}
          target="_blank"
          rel="noreferrer"
          title="واتساب"
          aria-label="واتساب"
          draggable={false}
          className={cn(BUTTON, "text-emerald-600 hover:text-emerald-700")}
        >
          <MessageCircle className="size-3.5" />
        </a>
      ) : null}
    </span>
  )
}

// A number at the top of a list that is also a way to narrow it: pressed, the list shows only
// what the number counts.
export function StatTile({
  label,
  value,
  hint,
  tone = "plain",
  active = false,
  onClick,
}: {
  label: string
  value: string
  hint?: string
  tone?: "plain" | "good" | "warn" | "bad"
  active?: boolean
  onClick?: () => void
}) {
  const Tag = onClick ? "button" : "div"
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-pressed={onClick ? active : undefined}
      className={cn(
        "min-w-0 rounded-2xl border bg-card p-3.5 text-start shadow-xs transition",
        onClick && "hover:border-primary/40",
        active ? "border-primary ring-2 ring-primary/15" : "border-border/70"
      )}
    >
      <p className="truncate text-[12.5px] font-semibold text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 text-[22px] font-extrabold leading-7 tabular-nums",
          tone === "good"
            ? "text-emerald-700 dark:text-emerald-300"
            : tone === "warn"
              ? "text-amber-700 dark:text-amber-300"
              : tone === "bad"
                ? "text-rose-600 dark:text-rose-300"
                : "text-foreground"
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{hint}</p> : null}
    </Tag>
  )
}

export type ListView = "board" | "table"

export function ViewSwitch({
  view,
  onChange,
}: {
  view: ListView
  onChange: (next: ListView) => void
}) {
  return (
    <div className="flex shrink-0 rounded-xl border border-border/70 bg-background p-1">
      {(
        [
          ["board", "لوحة", Columns3],
          ["table", "جدول", Rows3],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() => onChange(key)}
          className={cn(
            "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-bold transition-colors",
            view === key
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Icon className="size-4" />
          {label}
        </button>
      ))}
    </div>
  )
}

// What a board's columns are.
export function GroupChips<T extends string>({
  options,
  value,
  onChange,
  children,
}: {
  options: Array<[T, string]>
  value: T
  onChange: (next: T) => void
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-[12.5px] font-semibold text-muted-foreground">تجميع حسب:</span>
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-bold transition-colors",
            value === key
              ? "border-foreground bg-foreground text-background"
              : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
          )}
        >
          {label}
        </button>
      ))}
      {children ? <span className="ms-auto flex items-center gap-2">{children}</span> : null}
    </div>
  )
}

// Which of Madar's two products a lead came for. Only Madar's own account has leads that say:
// the flag and its filter are drawn nowhere else.
export const PRODUCT_LABEL: Record<LeadProduct, string> = {
  one: "مدار ون",
  business: "مدار للأعمال",
}
const PRODUCT_TONE: Record<LeadProduct, string> = {
  one: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  business: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
}
export function ProductFlag({
  product,
  className,
}: {
  product: LeadProduct | null | undefined
  className?: string
}) {
  if (!product) return null
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold",
        PRODUCT_TONE[product],
        className
      )}
    >
      {PRODUCT_LABEL[product]}
    </span>
  )
}

// The filters every one of the three lists has: a search, who is responsible, where they came
// from. Anything a list adds of its own goes in `children`.
export function FilterBar({
  search,
  onSearch,
  placeholder,
  owner,
  owners,
  onOwner,
  platform,
  onPlatform,
  product,
  onProduct,
  children,
}: {
  search: string
  onSearch: (next: string) => void
  placeholder: string
  owner: string
  owners: string[]
  onOwner: (next: string) => void
  // Left out where the list is already one source's.
  platform?: LeadPlatform | typeof ALL
  onPlatform?: (next: LeadPlatform | typeof ALL) => void
  // Left out where no lead says which product it came for.
  product?: LeadProduct | typeof ALL
  onProduct?: (next: LeadProduct | typeof ALL) => void
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-card p-3 shadow-xs">
      <div className="w-full sm:w-72">
        <AppSearchInput
          placeholder={placeholder}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
      </div>
      <AppSelect value={owner} onValueChange={onOwner}>
        <AppSelectTrigger className="w-44 bg-background" aria-label="المسؤول">
          <AppSelectValue />
        </AppSelectTrigger>
        <AppSelectContent>
          <AppSelectItem value={ALL}>كل المسؤولين</AppSelectItem>
          <AppSelectItem value={NOBODY}>غير مُسنَد</AppSelectItem>
          {owners.map((name) => (
            <AppSelectItem key={name} value={name}>
              {name}
            </AppSelectItem>
          ))}
        </AppSelectContent>
      </AppSelect>
      {platform !== undefined && onPlatform ? (
        <AppSelect
          value={platform}
          onValueChange={(value) => onPlatform(value as LeadPlatform | typeof ALL)}
        >
          <AppSelectTrigger className="w-44 bg-background" aria-label="المصدر">
            <AppSelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <AppSelectItem value={ALL}>كل المصادر</AppSelectItem>
            {PLATFORMS.map((entry) => (
              <AppSelectItem key={entry} value={entry}>
                {PLATFORM_LABEL[entry]}
              </AppSelectItem>
            ))}
          </AppSelectContent>
        </AppSelect>
      ) : null}
      {product !== undefined && onProduct ? (
        <AppSelect
          value={product}
          onValueChange={(value) => onProduct(value as LeadProduct | typeof ALL)}
        >
          <AppSelectTrigger className="w-40 bg-background" aria-label="المنتج">
            <AppSelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <AppSelectItem value={ALL}>كل المنتجات</AppSelectItem>
            {(Object.keys(PRODUCT_LABEL) as LeadProduct[]).map((entry) => (
              <AppSelectItem key={entry} value={entry}>
                {PRODUCT_LABEL[entry]}
              </AppSelectItem>
            ))}
          </AppSelectContent>
        </AppSelect>
      ) : null}
      {children}
    </div>
  )
}

// A screen's choices (board or table, what it is grouped by) kept on this device, so the screen
// opens the way it was left. What was kept is put back after the first paint: the server draws
// the page before any device is known.
export function useKept<T extends object>(key: string, start: T) {
  const [state, setState] = useState(start)
  const put = useRef(setState)
  const opened = useRef(false)
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(key) ?? "null") as Partial<T> | null
      if (kept && typeof kept === "object") put.current((current) => ({ ...current, ...kept }))
    } catch {
      // Nothing usable was kept: the screen opens as usual.
    }
  }, [key])
  const text = JSON.stringify(state)
  useEffect(() => {
    if (!opened.current) {
      opened.current = true
      return
    }
    try {
      window.localStorage.setItem(key, text)
    } catch {
      // Not kept on this device; the screen still works.
    }
  }, [key, text])
  return [
    state,
    (change: Partial<T>) => setState((current) => ({ ...current, ...change })),
  ] as const
}
