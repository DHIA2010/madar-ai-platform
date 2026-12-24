"use client"

// One support ticket: what the customer said and everything that happened since, oldest first,
// with the box the team answers from. An answer goes back the way the ticket came -- into the
// chat for a ticket from a chat, by email for a website or platform ticket that has one -- and
// a note stays among the team.

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  CircleAlert,
  Clock,
  Lock,
  RotateCcw,
  Send,
  StickyNote,
  UserRound,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppTextarea } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  TicketCategory,
  TicketDetail,
  TicketEntry,
  TicketPatch,
  TicketPriority,
  TicketStatus,
} from "../types/business.types"
import { BizSelect, Field } from "./biz-dialog"
import { Panel, SkeletonBlock } from "./business-ui"
import { ReachButtons } from "./crm-kit"
import { OwnerPicker } from "./owner-picker"
import {
  FIRST_ANSWER_HOURS,
  hoursWord,
  selectOptions,
  sourceWord,
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
  TicketPriorityPill,
  TicketSourceBadge,
  TicketStatusPill,
  waitWord,
} from "./tickets-kit"

const REFRESH_MS = 20_000
const STAMP = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
})
const stamp = (instant: string) => STAMP.format(new Date(instant))

const OPENED_BY: Record<string, string> = {
  ai: "فتحها الذكاء الاصطناعي من المحادثة",
  rule: "فُتحت تلقائيًا من المحادثة",
  customer: "أرسلها العميل",
  agent: "فتحها الفريق",
}

// A change of state or hands, as one line.
function changeLine(entry: TicketEntry) {
  const by = entry.author ? ` · ${entry.author}` : ""
  if (entry.kind === "created") return `فُتحت التذكرة${by}`
  if (entry.kind === "status") {
    return entry.body === "reopened"
      ? "عاد العميل فأُعيد فتح التذكرة"
      : `الحالة: ${TICKET_STATUS_LABEL[entry.body as TicketStatus] ?? entry.body}${by}`
  }
  if (entry.kind === "priority") {
    return `الأولوية: ${TICKET_PRIORITY_LABEL[entry.body as TicketPriority] ?? entry.body}${by}`
  }
  if (entry.kind === "assign") {
    return entry.body ? `أُسندت إلى ${entry.body}${by}` : `أُزيل الإسناد${by}`
  }
  return null
}

function Entry({ entry, customer }: { entry: TicketEntry; customer: string }) {
  const line = changeLine(entry)
  if (line) {
    return (
      <li className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border/70" />
        <span>
          {line} · {stamp(entry.at)}
        </span>
        <span className="h-px flex-1 bg-border/70" />
      </li>
    )
  }
  const theirs = entry.kind === "customer"
  const note = entry.kind === "note"
  const Icon = theirs ? UserRound : note ? StickyNote : entry.kind === "ai" ? Bot : Send
  return (
    <li className={cn("flex", theirs ? "justify-start" : "justify-end")}>
      <div
        className={cn(
          "max-w-[88%] rounded-2xl border px-3.5 py-2.5 sm:max-w-[75%]",
          theirs
            ? "border-border/70 bg-card"
            : note
              ? "border-amber-500/30 bg-amber-500/10"
              : "border-primary/20 bg-primary/10"
        )}
      >
        <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-muted-foreground">
          <Icon className="size-3.5" />
          {theirs
            ? customer
            : note
              ? `ملاحظة داخلية${entry.author ? ` · ${entry.author}` : ""}`
              : entry.kind === "ai"
                ? (entry.author ?? "رد آلي")
                : `${entry.author ?? "الفريق"}${entry.via === "email" ? " · بالبريد" : entry.via === "manual" ? " · رد مسجّل" : ""}`}
        </p>
        <p
          className="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-6 text-foreground"
          dir="auto"
        >
          {entry.body}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">{stamp(entry.at)}</p>
      </div>
    </li>
  )
}

export function BusinessTicketPage({ id }: { id: string }) {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const ticket = useLoad(() => businessService.ticket(id), [id])
  const names = useLoad(() => businessService.teamNames(), [])
  const [mode, setMode] = useState<"reply" | "note">("reply")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const data = ticket.data
  const count = data?.timeline.length ?? 0

  // The customer may write again while the page is open.
  const reload = ticket.reload
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [reload])
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" })
  }, [count])

  async function act(work: () => Promise<TicketDetail>, done?: string) {
    setBusy(true)
    try {
      ticket.setData(await work())
      if (done) toast.success(done)
      return true
    } catch (error) {
      const words = error instanceof Error ? error.message : ""
      toast.error(
        /WINDOW_CLOSED|24 hours/i.test(words)
          ? "مرّ أكثر من 24 ساعة على آخر رسالة من العميل، ولا يُسمح بالرد الحر بعدها."
          : /NOT_CONNECTED/i.test(words)
            ? "القناة غير مربوطة الآن. اربطوها من «المحادثات»."
            : /EMAIL_LIMIT/i.test(words)
              ? "بلغتم حد البريد اليومي. حاولوا غدًا."
              : "تعذّر تنفيذ العملية. حاولوا مرة أخرى."
      )
      return false
    } finally {
      setBusy(false)
    }
  }
  const patch = (change: TicketPatch, done?: string) =>
    act(() => businessService.patchTicket(id, change), done)

  async function send() {
    const body = text.trim()
    if (!body) return
    const ok = await act(
      () =>
        mode === "note"
          ? businessService.noteTicket(id, body)
          : businessService.replyTicket(id, body),
      mode === "note" ? "حُفظت الملاحظة" : "أُرسل الرد"
    )
    if (ok) setText("")
  }

  if (ticket.error && !data) {
    return (
      <Panel>
        <p className="py-10 text-center text-sm text-muted-foreground">
          تعذّر فتح التذكرة.{" "}
          <Link href={ROUTES.businessTickets} className="font-bold text-primary">
            العودة إلى التذاكر
          </Link>
        </p>
      </Panel>
    )
  }
  if (!data) return <SkeletonBlock className="h-96 rounded-2xl" />

  const customer = data.contactName ?? "العميل"
  const done = data.status === "resolved" || data.status === "closed"
  const chatShut = data.replyWay === "chat" && data.replyUntil === null
  const way =
    data.replyWay === "chat"
      ? chatShut
        ? `مرّ أكثر من 24 ساعة على آخر رسالة من العميل على ${sourceWord(data)}، فلا يمكن الرد الحر الآن. اكتبوا ملاحظة، أو انتظروا رسالته.`
        : `يُرسل ردكم للعميل في محادثة ${sourceWord(data)} نفسها.`
      : data.replyWay === "email"
        ? `يُرسل ردكم إلى بريد العميل ${data.contactEmail ?? ""}، وجوابه يصل بريدكم.`
        : "لا يوجد بريد لهذا العميل: تواصلوا معه بالجوال، ثم اكتبوا هنا ما قيل له ليُحفظ في التذكرة."

  return (
    <>
      <Link
        href={ROUTES.businessTickets}
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowRight className="size-3.5" />
        التذاكر
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="font-bold tabular-nums">#{data.number}</span>
            <TicketSourceBadge ticket={data} />
            <TicketStatusPill status={data.status} />
            <TicketPriorityPill priority={data.priority} />
            {data.late ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-0.5 text-xs font-bold text-rose-600 dark:text-rose-300">
                <CircleAlert className="size-3.5" />
                تأخّر الرد
              </span>
            ) : null}
          </p>
          <h1
            className="mt-1.5 text-[21px] font-extrabold leading-8 tracking-tight text-foreground"
            dir="auto"
          >
            {data.subject}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {OPENED_BY[data.openedBy] ?? ""} · {stamp(data.createdAt)}
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            {done ? (
              <AppButton
                variant="outline"
                icon={<RotateCcw />}
                disabled={busy}
                onClick={() => void patch({ status: "open" }, "أُعيد فتح التذكرة")}
              >
                إعادة فتح
              </AppButton>
            ) : (
              <>
                {data.status !== "waiting" ? (
                  <AppButton
                    variant="outline"
                    icon={<Clock />}
                    disabled={busy}
                    onClick={() => void patch({ status: "waiting" }, "التذكرة بانتظار العميل")}
                  >
                    بانتظار العميل
                  </AppButton>
                ) : null}
                <AppButton
                  icon={<CheckCircle2 />}
                  disabled={busy}
                  onClick={() => void patch({ status: "resolved" }, "حُلّت التذكرة")}
                >
                  تم الحل
                </AppButton>
              </>
            )}
            {data.status === "resolved" ? (
              <AppButton
                variant="outline"
                icon={<Lock />}
                disabled={busy}
                onClick={() => void patch({ status: "closed" }, "أُغلقت التذكرة")}
              >
                إغلاق نهائي
              </AppButton>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <section className="flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card shadow-xs">
          {data.summary ? (
            <div className="border-b border-border/70 px-5 py-3.5">
              <p className="text-[12px] font-bold text-muted-foreground">ملخص الطلب</p>
              <p className="mt-1 text-[13.5px] leading-6 text-foreground" dir="auto">
                {data.summary}
              </p>
            </div>
          ) : null}
          <ul className="max-h-[34rem] min-h-40 space-y-3 overflow-y-auto bg-muted/30 px-4 py-4">
            {data.timeline.map((entry) => (
              <Entry key={entry.id} entry={entry} customer={customer} />
            ))}
            <div ref={end} />
          </ul>
          {canManage && data.status !== "closed" ? (
            <div className="border-t border-border/70 p-4">
              <div className="mb-2.5 flex flex-wrap gap-2">
                {(
                  [
                    ["reply", "رد على العميل"],
                    ["note", "ملاحظة داخلية"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={mode === key}
                    onClick={() => setMode(key)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-bold transition-colors",
                      mode === key
                        ? "border-foreground bg-foreground text-background"
                        : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <AppTextarea
                rows={3}
                value={text}
                maxLength={3500}
                dir="auto"
                placeholder={
                  mode === "note" ? "ملاحظة يراها الفريق فقط…" : "اكتبوا ردكم على العميل…"
                }
                onChange={(event) => setText(event.target.value)}
              />
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
                  {mode === "note" ? "لا تصل العميل. تبقى في سجل التذكرة." : way}
                </p>
                <AppButton
                  icon={mode === "note" ? <StickyNote /> : <Send />}
                  loading={busy}
                  disabled={!text.trim() || (mode === "reply" && chatShut)}
                  onClick={() => void send()}
                >
                  {mode === "note"
                    ? "حفظ الملاحظة"
                    : data.replyWay === "manual"
                      ? "تسجيل الرد"
                      : "إرسال الرد"}
                </AppButton>
              </div>
            </div>
          ) : null}
        </section>

        <div className="space-y-4">
          <Panel title="التذكرة">
            <div className="space-y-3.5">
              <Field label="الحالة">
                <BizSelect<TicketStatus>
                  value={data.status}
                  ariaLabel="الحالة"
                  onChange={(next) => void patch({ status: next })}
                  options={selectOptions(TICKET_STATUS_LABEL)}
                  className={canManage ? undefined : "pointer-events-none opacity-60"}
                />
              </Field>
              <Field label="الموظف المسؤول">
                <OwnerPicker
                  value={data.owner}
                  names={names.data?.items ?? []}
                  disabled={!canManage || busy}
                  onChange={(next) => void patch({ owner: next })}
                />
              </Field>
              <Field
                label="الأولوية"
                hint={
                  data.firstResponseAt
                    ? `أول رد بعد ${waitWord(
                        Math.round(
                          (new Date(data.firstResponseAt).getTime() -
                            new Date(data.createdAt).getTime()) /
                            60_000
                        )
                      )}`
                    : `أول رد مطلوب خلال ${hoursWord(FIRST_ANSWER_HOURS[data.priority])} من فتحها`
                }
              >
                <BizSelect<TicketPriority>
                  value={data.priority}
                  ariaLabel="الأولوية"
                  onChange={(next) => void patch({ priority: next })}
                  options={selectOptions(TICKET_PRIORITY_LABEL)}
                  className={canManage ? undefined : "pointer-events-none opacity-60"}
                />
              </Field>
              <Field label="النوع">
                <BizSelect<TicketCategory>
                  value={data.category}
                  ariaLabel="النوع"
                  onChange={(next) => void patch({ category: next })}
                  options={selectOptions(TICKET_CATEGORY_LABEL)}
                  className={canManage ? undefined : "pointer-events-none opacity-60"}
                />
              </Field>
            </div>
          </Panel>

          <Panel title="العميل">
            <div className="space-y-2.5 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-bold text-foreground" dir="auto">
                  {data.contactName ?? "عميل بلا اسم"}
                </span>
                <ReachButtons phone={data.contactPhone} />
              </div>
              {data.contactPhone ? (
                <p className="text-muted-foreground" dir="ltr">
                  {data.contactPhone}
                </p>
              ) : null}
              {data.contactEmail ? (
                <p className="truncate text-muted-foreground" dir="ltr">
                  {data.contactEmail}
                </p>
              ) : null}
              {data.customerRef ? (
                <p className="text-muted-foreground">
                  رقمه في منصتكم: <span dir="ltr">{data.customerRef}</span>
                </p>
              ) : null}
              {data.orderRef ? (
                <p className="text-muted-foreground">
                  رقم الطلب: <span dir="ltr">{data.orderRef}</span>
                </p>
              ) : null}
              {data.page ? (
                <p className="truncate text-muted-foreground">
                  أُرسلت من: <span dir="ltr">{data.page}</span>
                </p>
              ) : null}
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                {data.conversationId ? (
                  <Link
                    href={`${ROUTES.businessInbox}?chat=${data.conversationId}`}
                    className="font-semibold text-primary hover:underline"
                  >
                    فتح المحادثة
                  </Link>
                ) : null}
                {data.leadId ? (
                  <Link
                    href={ROUTES.businessLead(data.leadId)}
                    className="font-semibold text-primary hover:underline"
                  >
                    صفحته في المبيعات
                  </Link>
                ) : null}
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </>
  )
}
