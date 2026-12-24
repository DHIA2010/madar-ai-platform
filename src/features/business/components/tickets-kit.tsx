"use client"

// What the tickets list and the ticket page share: the words for a ticket's state, priority,
// kind and door, and their colours.

import { Globe, LayoutGrid, MessageCircle, PenLine } from "lucide-react"

import type {
  Ticket,
  TicketCategory,
  TicketPriority,
  TicketSource,
  TicketStatus,
} from "../types/business.types"
import { formatNumber, Pill } from "./business-ui"

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  new: "جديدة",
  open: "قيد المعالجة",
  waiting: "بانتظار العميل",
  resolved: "محلولة",
  closed: "مغلقة",
}
const STATUS_TONE = {
  new: "info",
  open: "warn",
  waiting: "neutral",
  resolved: "good",
  closed: "neutral",
} as const

export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = {
  urgent: "عاجلة",
  high: "مرتفعة",
  normal: "عادية",
  low: "منخفضة",
}
const PRIORITY_TONE = { urgent: "bad", high: "warn", normal: "neutral", low: "neutral" } as const
// The first answer's time, in hours, by priority (the server's own numbers).
export const FIRST_ANSWER_HOURS: Record<TicketPriority, number> = {
  urgent: 1,
  high: 4,
  normal: 8,
  low: 24,
}

export const TICKET_CATEGORY_LABEL: Record<TicketCategory, string> = {
  complaint: "شكوى",
  technical: "مشكلة تقنية",
  billing: "فاتورة أو دفع",
  order: "طلب أو توصيل",
  account: "حساب",
  request: "طلب خدمة",
  question: "استفسار",
  other: "أخرى",
}

export const TICKET_SOURCE_LABEL: Record<TicketSource, string> = {
  chat: "المحادثات",
  website: "الموقع",
  platform: "المنصة",
  manual: "يدوي",
}
const CHANNEL_WORD: Record<string, string> = {
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
}
const SOURCE_ICON = { chat: MessageCircle, website: Globe, platform: LayoutGrid, manual: PenLine }
const SOURCE_TONE: Record<TicketSource, string> = {
  chat: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  website: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  platform: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  manual: "bg-muted text-muted-foreground",
}

// Where the ticket came from, in words: the channel for a chat.
export const sourceWord = (ticket: Pick<Ticket, "source" | "channel">) =>
  ticket.source === "chat"
    ? (CHANNEL_WORD[ticket.channel ?? ""] ?? "محادثة")
    : TICKET_SOURCE_LABEL[ticket.source]

export function TicketSourceBadge({ ticket }: { ticket: Pick<Ticket, "source" | "channel"> }) {
  const Icon = SOURCE_ICON[ticket.source]
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${SOURCE_TONE[ticket.source]}`}
    >
      <Icon className="size-3.5" />
      {sourceWord(ticket)}
    </span>
  )
}

export const TicketStatusPill = ({ status }: { status: TicketStatus }) => (
  <Pill tone={STATUS_TONE[status]}>{TICKET_STATUS_LABEL[status]}</Pill>
)
export const TicketPriorityPill = ({ priority }: { priority: TicketPriority }) => (
  <Pill tone={PRIORITY_TONE[priority]}>{TICKET_PRIORITY_LABEL[priority]}</Pill>
)

// "منذ 5 دقائق", "منذ 3 ساعات", "منذ يومين".
export function since(instant: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(instant).getTime()) / 60_000))
  if (minutes < 1) return "الآن"
  if (minutes < 60) return `منذ ${formatNumber(minutes)} د`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `منذ ${formatNumber(hours)} س`
  const days = Math.floor(hours / 24)
  if (days === 1) return "منذ يوم"
  if (days === 2) return "منذ يومين"
  return `منذ ${formatNumber(days)} ${days <= 10 ? "أيام" : "يومًا"}`
}

// "ساعة واحدة", "ساعتين", "4 ساعات", "24 ساعة".
export function hoursWord(hours: number) {
  if (hours === 1) return "ساعة واحدة"
  if (hours === 2) return "ساعتين"
  return `${formatNumber(hours)} ${hours <= 10 ? "ساعات" : "ساعة"}`
}

// A wait in minutes as people say it.
export function waitWord(minutes: number) {
  if (minutes < 60) {
    const count = Math.max(1, minutes)
    if (count === 1) return "دقيقة واحدة"
    if (count === 2) return "دقيقتين"
    return `${formatNumber(count)} ${count <= 10 ? "دقائق" : "دقيقة"}`
  }
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hoursWord(hours)
  return `${formatNumber(minutes / 60 / 24, 1)} يوم`
}

export const selectOptions = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }))
