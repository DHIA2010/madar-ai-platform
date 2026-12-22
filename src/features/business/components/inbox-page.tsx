"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Bot, MessageCircle, Send, Settings2, UserRound } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  InboxConversation,
  InboxFilter,
  InboxSettings,
  InboxThread,
} from "../types/business.types"
import { BizDialog, Field } from "./biz-dialog"
import { formatNumber, PageHeader, Panel, Pill, SkeletonBlock } from "./business-ui"
import { Chip } from "./campaigns-page"

// Madar Business: the conversations inbox. Everyone who writes to the company's WhatsApp number
// is here, with the whole exchange; the AI answers when the company turned it on, and a person
// takes any conversation over by answering it.

const REFRESH_MS = 8_000

const CLOCK = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  hour: "numeric",
  minute: "2-digit",
})
const DAY = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  day: "numeric",
  month: "short",
})
// Today's messages by their hour, older ones by their day.
function when(value: string) {
  const at = new Date(value)
  const today = new Date()
  const same =
    at.getFullYear() === today.getFullYear() &&
    at.getMonth() === today.getMonth() &&
    at.getDate() === today.getDate()
  return same ? CLOCK.format(at) : `${DAY.format(at)} ${CLOCK.format(at)}`
}

const STATUS_WORD: Record<string, string> = {
  sent: "أُرسلت",
  delivered: "وصلت",
  read: "قُرئت",
  failed: "لم تصل",
}

function SettingsDialog({
  settings,
  open,
  onClose,
  onSaved,
}: {
  settings: InboxSettings
  open: boolean
  onClose: () => void
  onSaved: (next: InboxSettings) => void
}) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [businessInfo, setBusinessInfo] = useState(settings.businessInfo)
  const [instructions, setInstructions] = useState(settings.instructions)
  const [busy, setBusy] = useState(false)
  const short = enabled && businessInfo.trim().length < 20

  async function save() {
    setBusy(true)
    try {
      onSaved(
        await businessService.saveInboxSettings({
          enabled,
          businessInfo: businessInfo.trim(),
          instructions: instructions.trim(),
        })
      )
      toast.success("حُفظت الإعدادات")
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  const area =
    "w-full resize-y rounded-[10px] border border-border bg-transparent p-3 text-[13px] leading-6 outline-none focus:border-primary"
  return (
    <BizDialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={<Bot />}
      title="الرد الآلي"
      description="مساعد يرد على عملائكم في واتساب من المعلومات التي تكتبونها هنا، ويحوّل المحادثة لموظف متى لزم."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} loading={busy} disabled={short}>
            حفظ
          </AppButton>
        </>
      }
    >
      <div className="space-y-4">
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border/70 p-3.5">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
            className="mt-1 size-4 accent-[var(--primary)]"
          />
          <span>
            <span className="block text-[13.5px] font-bold text-foreground">
              تشغيل الرد الآلي على واتساب
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
              يرد فورًا على كل رسالة جديدة. يمكنكم إيقافه لأي محادثة بعينها، والرد بأنفسكم يوقفه
              فيها تلقائيًا.
            </span>
          </span>
        </label>
        {settings.aiAvailable ? null : (
          <p className="rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs leading-6 text-amber-800 dark:text-amber-200">
            خدمة الذكاء الاصطناعي غير مفعّلة على الخادم الآن، فلن يرد المساعد حتى تُفعَّل. المحادثات
            تصل وتُحفظ كالمعتاد.
          </p>
        )}
        <Field label="ما الذي يعرفه المساعد عن منشأتكم">
          <textarea
            rows={9}
            value={businessInfo}
            maxLength={12000}
            onChange={(event) => setBusinessInfo(event.target.value)}
            placeholder={
              "اكتبوا كل ما يسأل عنه العملاء عادة:\n- من أنتم وماذا تقدمون\n- الخدمات وأسعارها\n- أوقات العمل والعنوان\n- طرق الدفع والحجز\n- أسئلة متكررة وإجاباتها"
            }
            className={area}
          />
        </Field>
        {short ? (
          <p className="text-xs font-semibold text-rose-600">
            اكتبوا معلومات المنشأة أولًا: المساعد لا يجيب إلا منها.
          </p>
        ) : null}
        <Field label="تعليمات إضافية (اختياري)">
          <textarea
            rows={3}
            value={instructions}
            maxLength={3000}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="مثال: خاطب العميل بلهجة سعودية ودودة، واعرض حجز موعد في نهاية كل إجابة."
            className={area}
          />
        </Field>
        <div className="rounded-xl bg-muted/60 px-3.5 py-3 text-xs leading-6 text-muted-foreground">
          <p className="font-bold text-foreground">قواعد ثابتة يلتزم بها المساعد دائمًا</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            <li>يجيب من معلوماتكم فقط، ولا يخترع سعرًا أو موعدًا أو خدمة.</li>
            <li>لا يقدّم تشخيصًا طبيًا ولا رأيًا قانونيًا أو ماليًا.</li>
            <li>يحوّل المحادثة لموظف إذا لم يعرف الجواب، أو طلب العميل موظفًا، أو اشتكى.</li>
            <li>الصور والرسائل الصوتية تُحوَّل لموظف مباشرة.</li>
          </ul>
        </div>
      </div>
    </BizDialog>
  )
}

function ConversationRow({
  chat,
  active,
  onOpen,
}: {
  chat: InboxConversation
  active: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full items-start gap-3 border-b border-border/50 px-4 py-3 text-start transition-colors last:border-0",
        active ? "bg-primary/10" : "hover:bg-accent/40"
      )}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
        <MessageCircle className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-bold text-foreground" dir="auto">
            {chat.name || `+${chat.phone}`}
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {when(chat.lastMessageAt)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted-foreground" dir="auto">
            {chat.lastText || "—"}
          </span>
          {chat.unread > 0 ? (
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground tabular-nums">
              {formatNumber(chat.unread)}
            </span>
          ) : null}
        </span>
        {chat.status === "handoff" ? (
          <span className="mt-1.5 inline-block">
            <Pill tone="warn">بانتظار موظف</Pill>
          </span>
        ) : null}
      </span>
    </button>
  )
}

function Thread({
  id,
  canManage,
  onChanged,
}: {
  id: string
  canManage: boolean
  onChanged: () => void
}) {
  const thread = useLoad(() => businessService.inboxThread(id), [id])
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const data = thread.data
  const count = data?.messages.length ?? 0

  // New messages arrive while the page is open.
  const reload = thread.reload
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [reload])
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [count, id])

  async function act(work: () => Promise<InboxThread>, done?: string) {
    setBusy(true)
    try {
      thread.setData(await work())
      onChanged()
      if (done) toast.success(done)
    } catch (error) {
      const closed = error instanceof Error && /WINDOW_CLOSED|24 hours/i.test(error.message)
      toast.error(
        closed
          ? "مرّ أكثر من 24 ساعة على آخر رسالة من العميل، وواتساب لا يسمح بالرد الحر بعدها."
          : "تعذّر الإرسال. حاول مرة أخرى."
      )
    } finally {
      setBusy(false)
    }
  }

  if (thread.error && !data) {
    return (
      <p className="m-auto py-14 text-center text-sm text-muted-foreground">
        تعذّر فتح المحادثة.{" "}
        <button className="font-bold text-primary" onClick={() => void thread.reload()}>
          إعادة المحاولة
        </button>
      </p>
    )
  }
  if (!data) return <SkeletonBlock className="m-4 h-72 rounded-2xl" />

  const open = data.replyUntil !== null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-extrabold text-foreground" dir="auto">
            {data.name || `+${data.phone}`}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            <span dir="ltr">+{data.phone}</span>
            {data.leadId ? (
              <Link
                href={ROUTES.businessLead(data.leadId)}
                className="font-semibold text-primary hover:underline"
              >
                صفحة العميل المحتمل
              </Link>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.status === "handoff" ? <Pill tone="warn">بانتظار موظف</Pill> : null}
          {canManage ? (
            <AppButton
              size="sm"
              variant={data.aiEnabled ? "outline" : "default"}
              icon={<Bot />}
              disabled={busy}
              onClick={() =>
                act(
                  () => businessService.setInboxAi(id, !data.aiEnabled),
                  data.aiEnabled ? "أُوقف الرد الآلي لهذه المحادثة" : "عاد الرد الآلي لهذه المحادثة"
                )
              }
            >
              {data.aiEnabled ? "إيقاف الرد الآلي هنا" : "إعادة الرد الآلي"}
            </AppButton>
          ) : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-muted/30 px-4 py-4">
        {data.messages.map((message) => {
          const ours = message.direction === "out"
          return (
            <div key={message.id} className={cn("flex", ours ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[78%] rounded-2xl px-3.5 py-2 shadow-xs",
                  ours ? "bg-primary/10" : "bg-card"
                )}
              >
                {ours ? (
                  <p className="mb-0.5 flex items-center gap-1 text-[11px] font-bold text-primary">
                    {message.sender === "ai" ? (
                      <Bot className="size-3" />
                    ) : (
                      <UserRound className="size-3" />
                    )}
                    {message.sender === "ai" ? "المساعد الآلي" : message.senderName || "الفريق"}
                  </p>
                ) : null}
                <p
                  className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground"
                  dir="auto"
                >
                  {message.body}
                </p>
                <p className="mt-0.5 text-end text-[10.5px] text-muted-foreground tabular-nums">
                  {when(message.at)}
                  {ours && STATUS_WORD[message.status] ? ` · ${STATUS_WORD[message.status]}` : ""}
                </p>
              </div>
            </div>
          )
        })}
        <div ref={end} />
      </div>

      {canManage ? (
        <div className="border-t border-border/70 p-3">
          {open ? (
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const body = text.trim()
                if (!body) return
                void act(() => businessService.replyInbox(id, body)).then(() => setText(""))
              }}
            >
              <textarea
                rows={2}
                value={text}
                maxLength={3500}
                onChange={(event) => setText(event.target.value)}
                placeholder="اكتب ردك. إرسالك يوقف الرد الآلي لهذه المحادثة."
                className="min-h-[44px] flex-1 resize-none rounded-[12px] border border-border bg-transparent px-3 py-2.5 text-[13px] outline-none focus:border-primary"
              />
              <AppButton type="submit" icon={<Send />} loading={busy} disabled={!text.trim()}>
                إرسال
              </AppButton>
            </form>
          ) : (
            <p className="rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs leading-6 text-amber-800 dark:text-amber-200">
              مرّ أكثر من 24 ساعة على آخر رسالة من هذا العميل. واتساب يسمح بالرد الحر خلال 24 ساعة
              فقط، وبعدها يلزم إرسال قالب معتمد (من «حملات واتساب»). إذا كتب العميل مجددًا يُفتح
              الرد.
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function BusinessInboxPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const [filter, setFilter] = useState<InboxFilter>("all")
  const [openId, setOpenId] = useState<string | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const settings = useLoad(() => businessService.inboxSettings(), [])
  const list = useLoad(() => businessService.inbox(filter), [filter])

  const reload = list.reload
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [reload])

  const counts = list.data?.counts
  const items = list.data?.items ?? []
  const shown = openId && items.some((chat) => chat.id === openId) ? openId : null

  return (
    <>
      <PageHeader
        title="المحادثات"
        description="كل من يراسل رقم واتساب منشأتكم في مكان واحد، بردّ فريقكم أو بالرد الآلي."
      >
        {settings.data ? (
          <Pill tone={settings.data.enabled ? "good" : "neutral"}>
            {settings.data.enabled ? "الرد الآلي يعمل" : "الرد الآلي متوقف"}
          </Pill>
        ) : null}
        {canManage ? (
          <AppButton
            variant="outline"
            icon={<Settings2 />}
            disabled={!settings.data}
            onClick={() => setConfiguring(true)}
          >
            إعدادات الرد الآلي
          </AppButton>
        ) : null}
      </PageHeader>

      {settings.data && !settings.data.connected ? (
        <Panel>
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
              <MessageCircle className="size-7" />
            </span>
            <p className="text-base font-extrabold text-foreground">
              اربطوا رقم واتساب المنشأة أولًا
            </p>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              المحادثات تصل من رقم واتساب الخاص بمنشأتكم. بعد ربطه تظهر هنا كل رسالة تصل إليه، ويمكن
              للمساعد الآلي الرد عليها.
            </p>
            <AppButton asChild>
              <Link href={ROUTES.settingsWhatsApp}>ربط الرقم</Link>
            </AppButton>
          </div>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "الكل", counts?.all],
                ["waiting", "بانتظار موظف", counts?.waiting],
                ["unread", "غير مقروءة", counts?.unread],
              ] as const
            ).map(([key, label, count]) => (
              <Chip key={key} active={filter === key} onClick={() => setFilter(key)}>
                {label}
                {count !== undefined ? ` (${formatNumber(count)})` : ""}
              </Chip>
            ))}
          </div>

          <div className="grid h-[calc(100svh-17rem)] min-h-[28rem] gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
            <Panel bodyClassName="p-0 h-full overflow-y-auto" className="min-h-0 overflow-hidden">
              {list.error && !list.data ? (
                <p className="py-14 text-center text-sm text-muted-foreground">
                  تعذّر التحميل.{" "}
                  <button className="font-bold text-primary" onClick={() => void list.reload()}>
                    إعادة المحاولة
                  </button>
                </p>
              ) : !list.data ? (
                <div className="space-y-2 p-4">
                  {[0, 1, 2, 3].map((index) => (
                    <SkeletonBlock key={index} className="h-14 rounded-xl" />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <p className="px-6 py-14 text-center text-sm leading-6 text-muted-foreground">
                  {filter === "all"
                    ? "لا محادثات بعد. أول رسالة تصل إلى رقم واتساب المنشأة تظهر هنا."
                    : "لا محادثات بهذه التصفية."}
                </p>
              ) : (
                items.map((chat) => (
                  <ConversationRow
                    key={chat.id}
                    chat={chat}
                    active={chat.id === shown}
                    onOpen={() => setOpenId(chat.id)}
                  />
                ))
              )}
            </Panel>
            <Panel bodyClassName="p-0 h-full" className="min-h-0 overflow-hidden">
              {shown ? (
                <Thread
                  key={shown}
                  id={shown}
                  canManage={canManage}
                  onChanged={() => void list.reload()}
                />
              ) : (
                <p className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
                  اختر محادثة من القائمة لقراءتها والرد عليها.
                </p>
              )}
            </Panel>
          </div>
        </>
      )}

      {settings.data ? (
        <SettingsDialog
          key={configuring ? "open" : "closed"}
          settings={settings.data}
          open={configuring}
          onClose={() => setConfiguring(false)}
          onSaved={(next) => settings.setData(next)}
        />
      ) : null}
    </>
  )
}
