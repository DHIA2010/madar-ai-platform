"use client"

import { type ReactNode, useState } from "react"
import {
  CalendarClock,
  CheckSquare,
  FileSignature,
  Handshake,
  MessageCircle,
  MessageSquarePlus,
  PhoneCall,
  Receipt,
  Repeat,
  StickyNote,
  ThumbsDown,
  Trash2,
  Trophy,
  UserPlus,
  Wallet,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppInput } from "@/components/app"

import type { ActivityKind, CustomerEvent, QuoteStatus } from "../types/business.types"
import { BizDialog, BizSelect, Field } from "./biz-dialog"
import { formatFullDay, formatMoney, Pill } from "./business-ui"

// The history of a customer or of a potential customer, and the form that writes a line of it:
// a comment, a call, a meeting (held or still to come) or a task with its day.

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: "مسودة",
  sent: "مرسل",
  accepted: "مقبول",
  declined: "مرفوض",
  expired: "منتهٍ",
}
const QUOTE_TONE: Record<QuoteStatus, "neutral" | "info" | "good" | "warn" | "bad"> = {
  draft: "neutral",
  sent: "info",
  accepted: "good",
  declined: "bad",
  expired: "warn",
}
export const QuoteStatusPill = ({ status }: { status: QuoteStatus }) => (
  <Pill tone={QUOTE_TONE[status]}>{QUOTE_STATUS_LABEL[status]}</Pill>
)

export const ACTIVITY_LABEL: Record<ActivityKind, string> = {
  note: "تعليق",
  call: "مكالمة",
  meeting: "اجتماع",
  task: "مهمة",
}

// How each line of the history reads: its mark, its colour and its words.
export const EVENT: Record<
  CustomerEvent["kind"],
  { icon: ReactNode; tone: string; label: string }
> = {
  lead: { icon: <UserPlus />, tone: "bg-sky-500/10 text-sky-600", label: "وصل كعميل محتمل" },
  first_contact: {
    icon: <PhoneCall />,
    tone: "bg-sky-500/10 text-sky-600",
    label: "أول تواصل معه",
  },
  deal_opened: {
    icon: <Handshake />,
    tone: "bg-violet-500/10 text-violet-600",
    label: "فُتحت صفقة",
  },
  deal_won: {
    icon: <Trophy />,
    tone: "bg-emerald-500/10 text-emerald-600",
    label: "صفقة مكسوبة",
  },
  deal_lost: { icon: <ThumbsDown />, tone: "bg-rose-500/10 text-rose-600", label: "صفقة خاسرة" },
  quote: {
    icon: <FileSignature />,
    tone: "bg-amber-500/10 text-amber-600",
    label: "عرض سعر",
  },
  invoice: { icon: <Receipt />, tone: "bg-slate-500/10 text-slate-600", label: "فاتورة صادرة" },
  invoice_paid: {
    icon: <Wallet />,
    tone: "bg-emerald-500/10 text-emerald-600",
    label: "فاتورة مدفوعة",
  },
  subscription_started: {
    icon: <Repeat />,
    tone: "bg-emerald-500/10 text-emerald-600",
    label: "بدأ اشتراك",
  },
  subscription_cancelled: {
    icon: <Repeat />,
    tone: "bg-rose-500/10 text-rose-600",
    label: "أُلغي اشتراك",
  },
  call: { icon: <PhoneCall />, tone: "bg-sky-500/10 text-sky-600", label: "مكالمة" },
  meeting: {
    icon: <CalendarClock />,
    tone: "bg-indigo-500/10 text-indigo-600",
    label: "اجتماع",
  },
  task: { icon: <CheckSquare />, tone: "bg-slate-500/10 text-slate-600", label: "مهمة" },
  task_done: {
    icon: <CheckSquare />,
    tone: "bg-emerald-500/10 text-emerald-600",
    label: "أُنجزت مهمة",
  },
  note: { icon: <StickyNote />, tone: "bg-amber-500/10 text-amber-600", label: "تعليق" },
  whatsapp: {
    icon: <MessageCircle />,
    tone: "bg-emerald-500/10 text-emerald-600",
    label: "رسالة حملة واتساب",
  },
}

// The lines themselves, newest first. `onRemove` set: what was written here by hand can go.
export function HistoryList({
  events,
  empty = "لا شيء في السجل بعد.",
  busy = false,
  onRemove,
}: {
  events: CustomerEvent[]
  empty?: string
  busy?: boolean
  onRemove?: (id: string) => void
}) {
  if (events.length === 0) {
    return <p className="py-8 text-center text-xs text-muted-foreground">{empty}</p>
  }
  return (
    <ol className="relative space-y-4 before:absolute before:inset-y-2 before:start-[17px] before:w-px before:bg-border/70">
      {events.map((event) => {
        const look = EVENT[event.kind] ?? EVENT.note
        const plain =
          event.detail &&
          event.kind !== "quote" &&
          event.kind !== "invoice" &&
          event.kind !== "subscription_started"
        return (
          <li key={event.id} className="relative flex gap-3">
            <span
              className={cn(
                "relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full ring-4 ring-card [&>svg]:size-4",
                look.tone
              )}
            >
              {look.icon}
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-[13px] font-bold text-foreground">
                  {look.label}
                  {event.title ? (
                    <span
                      className="ms-1.5 inline-block font-semibold text-muted-foreground"
                      dir="auto"
                    >
                      {event.title}
                    </span>
                  ) : null}
                </p>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatFullDay(event.at)}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {event.by ? (
                  <span>
                    بواسطة <span className="font-semibold text-foreground">{event.by}</span>
                  </span>
                ) : null}
                {event.amount !== null && event.amount > 0 ? (
                  <span className="font-bold text-foreground tabular-nums">
                    {formatMoney(event.amount, "SAR")}
                  </span>
                ) : null}
                {event.kind === "quote" && event.detail ? (
                  <QuoteStatusPill status={event.detail as QuoteStatus} />
                ) : null}
                {event.own && onRemove ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRemove(event.id)}
                    className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:underline disabled:opacity-40"
                  >
                    <Trash2 className="size-3" />
                    حذف
                  </button>
                ) : null}
              </div>
              {plain ? (
                <p
                  className="mt-1 whitespace-pre-line text-xs leading-5 text-muted-foreground"
                  dir="auto"
                >
                  {event.detail}
                </p>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export interface ActivityInput {
  kind: ActivityKind
  subject: string
  body: string | null
  at: string | null
}

const DIALOG: Record<ActivityKind, { title: string; hint: string; subject: string }> = {
  note: {
    title: "إضافة تعليق",
    hint: "يظهر في السجل باسمك وتاريخ اليوم.",
    subject: "مثال: طلب عرضًا للباقة السنوية",
  },
  call: {
    title: "تسجيل مكالمة",
    hint: "مكالمة تمّت. تظهر في السجل باسمك.",
    subject: "مثال: مكالمة تعريفية",
  },
  meeting: {
    title: "جدولة اجتماع",
    hint: "اختر الموعد: القادم يظهر في «القادم»، والماضي يُسجَّل في السجل.",
    subject: "مثال: عرض توضيحي للمنصة",
  },
  task: {
    title: "إضافة مهمة",
    hint: "تبقى في «القادم» حتى تؤشّر عليها كمنجزة.",
    subject: "مثال: إرسال عرض السعر",
  },
}

// The value a "datetime-local" field shows for a moment, in the person's own time.
const localValue = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// Writes one line: the kind is chosen before opening, or inside when `kinds` has several.
export function ActivityDialog({
  open,
  kind: first,
  kinds,
  onClose,
  onSave,
}: {
  open: boolean
  kind: ActivityKind
  // The kinds to choose from inside the form (none: the kind is fixed).
  kinds?: ActivityKind[]
  onClose: () => void
  onSave: (input: ActivityInput) => Promise<void>
}) {
  const [kind, setKind] = useState<ActivityKind>(first)
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  // A meeting or a task starts at tomorrow, ten in the morning.
  const [at, setAt] = useState(() => {
    const next = new Date()
    next.setDate(next.getDate() + 1)
    next.setHours(10, 0, 0, 0)
    return localValue(next)
  })
  const [busy, setBusy] = useState(false)
  const timed = kind === "meeting" || kind === "task"
  const words = DIALOG[kind]

  async function save() {
    setBusy(true)
    try {
      const moment = timed && at ? new Date(at) : null
      await onSave({
        kind,
        subject: subject.trim(),
        body: body.trim() || null,
        at: moment && !Number.isNaN(moment.getTime()) ? moment.toISOString() : null,
      })
      toast.success("حُفظ")
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      size="md"
      icon={<MessageSquarePlus />}
      title={kinds ? "تسجيل تواصل" : words.title}
      description={words.hint}
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} disabled={subject.trim().length === 0} loading={busy}>
            حفظ
          </AppButton>
        </>
      }
    >
      <div className="space-y-4">
        {kinds ? (
          <Field label="النوع">
            <BizSelect
              value={kind}
              onChange={setKind}
              ariaLabel="نوع التواصل"
              options={kinds.map((value) => ({ value, label: ACTIVITY_LABEL[value] }))}
            />
          </Field>
        ) : null}
        <Field label={kind === "note" ? "التعليق" : "العنوان"}>
          <AppInput
            placeholder={words.subject}
            value={subject}
            maxLength={300}
            onChange={(event) => setSubject(event.target.value)}
          />
        </Field>
        {timed ? (
          <Field label={kind === "task" ? "موعد الإنجاز" : "موعد الاجتماع"}>
            <AppInput
              type="datetime-local"
              dir="ltr"
              value={at}
              onChange={(event) => setAt(event.target.value)}
            />
          </Field>
        ) : null}
        <Field label="التفاصيل (اختياري)">
          <textarea
            rows={4}
            value={body}
            maxLength={4000}
            onChange={(event) => setBody(event.target.value)}
            placeholder={
              kind === "meeting" ? "المكان أو الرابط وما سيُناقش" : "ما الذي قيل أو اتُّفق عليه"
            }
            className="w-full resize-none rounded-[10px] border border-border bg-transparent p-3 text-[13px] outline-none focus:border-primary"
          />
        </Field>
      </div>
    </BizDialog>
  )
}
