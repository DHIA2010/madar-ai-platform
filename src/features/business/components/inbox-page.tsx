"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  Bot,
  Download,
  FileText,
  MessageCircle,
  Paperclip,
  Play,
  Plug,
  Send,
  Settings2,
  UserRound,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService, type ChatApi } from "../services/business.service"
import { useChatEdition } from "../services/chat-edition"
import type {
  CustomerDataKind,
  InboxChannelFilter,
  InboxConversation,
  InboxFilter,
  InboxMessage,
  InboxSettings,
  InboxSocial,
  InboxThread,
} from "../types/business.types"
import { BizDialog, Field } from "./biz-dialog"
import { formatNumber, PageHeader, Panel, Pill, SkeletonBlock } from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"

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

// What the team may attach, and how big: WhatsApp's own limits.
const ATTACHABLE =
  "image/jpeg,image/png,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,video/mp4"
const IMAGE_MAX = 5_000_000
const FILE_MAX = 16_000_000
const KIND_WORD = { image: "صورة", document: "ملف", video: "فيديو", audio: "مقطع صوتي" } as const

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// Files already fetched in this visit, so the page's refresh doesn't fetch them again.
const fetched = new Map<string, Promise<string>>()
function fileUrl(api: ChatApi, chatId: string, messageId: string) {
  const known = fetched.get(messageId)
  if (known) return known
  const loading = api
    .inboxMedia(chatId, messageId)
    .then((file) => `data:${file.mime};base64,${file.content}`)
  fetched.set(messageId, loading)
  loading.catch(() => fetched.delete(messageId))
  return loading
}

// A message's picture or file. A picture shows by itself; the rest is fetched when asked for.
function MessageMedia({ chatId, message }: { chatId: string; message: InboxMessage }) {
  const { api } = useChatEdition()
  const media = message.media
  const [url, setUrl] = useState<string | null>(null)
  const [state, setState] = useState<"idle" | "loading" | "gone">("idle")
  const isImage = media?.kind === "image"
  const messageId = message.id

  useEffect(() => {
    if (!isImage) return
    let live = true
    fileUrl(api, chatId, messageId)
      .then((found) => {
        if (live) setUrl(found)
      })
      .catch(() => {
        if (live) setState("gone")
      })
    return () => {
      live = false
    }
  }, [api, chatId, messageId, isImage])

  if (!media) return null
  const name = media.name || KIND_WORD[media.kind]
  if (state === "gone") {
    return (
      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        {KIND_WORD[media.kind]} لم يعد متاحًا (واتساب يحتفظ بالملفات 30 يومًا).
      </p>
    )
  }
  const open = async (save: boolean) => {
    setState("loading")
    try {
      const found = await fileUrl(api, chatId, messageId)
      if (save) {
        const link = document.createElement("a")
        link.href = found
        link.download = name
        link.click()
      } else {
        setUrl(found)
      }
      setState("idle")
    } catch {
      setState("gone")
    }
  }

  if (isImage) {
    return url ? (
      <button type="button" className="block" title="حفظ الصورة" onClick={() => void open(true)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: address, not a file of ours */}
        <img src={url} alt={name} className="max-h-64 max-w-full rounded-lg object-contain" />
      </button>
    ) : (
      <div className="h-40 w-56 max-w-full animate-pulse rounded-lg bg-muted" />
    )
  }
  if (url && media.kind === "audio") return <audio controls src={url} className="max-w-full" />
  if (url && media.kind === "video") {
    return <video controls src={url} className="max-h-72 max-w-full rounded-lg" />
  }
  const playable = media.kind === "audio" || media.kind === "video"
  return (
    <button
      type="button"
      disabled={state === "loading"}
      onClick={() => void open(!playable)}
      className="flex max-w-full items-center gap-2.5 rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-start hover:bg-background disabled:opacity-60"
    >
      {playable ? (
        <Play className="size-4 shrink-0 text-primary" />
      ) : (
        <FileText className="size-4 shrink-0 text-primary" />
      )}
      <span
        className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-foreground"
        dir="auto"
      >
        {name}
      </span>
      {playable ? null : <Download className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>
  )
}

// What the AI may read of the customer's own record: the kind, its name, and what it holds.
const DATA_KINDS: Array<[CustomerDataKind, string, string]> = [
  ["profile", "من هو", "اسمه ومنشأته وحالته والموظف المسؤول عنه."],
  ["subscription", "الاشتراك", "الباقة وحالتها وموعد التجديد."],
  ["invoices", "الفواتير", "آخر فواتيره وهل هي مدفوعة."],
  ["tickets", "تذاكر الدعم", "تذاكره وحالة كل واحدة ومن يتابعها."],
  ["sales", "الصفقات", "صفقاته المفتوحة ومرحلتها."],
  ["platform", "بيانات منصتكم", "ما يرسله كود منصتكم عن العميل (الباقة، آخر طلب...)."],
  ["history", "ملاحظات الفريق", "ليفهم الوضع فقط. لا ينقلها للعميل أبدًا."],
]
// Where the code's template stands at Meta, in the company's words.
const CODE_TEMPLATE: Record<
  string,
  { word: string; tone: string; hint: string | null; submit: boolean }
> = {
  APPROVED: { word: "معتمد", tone: "text-emerald-600", hint: null, submit: false },
  PENDING: {
    word: "قيد المراجعة",
    tone: "text-amber-600",
    hint: "تعتمده ميتا عادة خلال دقائق إلى ساعات.",
    submit: false,
  },
  REJECTED: {
    word: "مرفوض",
    tone: "text-rose-600",
    hint: "رفضته ميتا. تواصلوا معنا لنراجع السبب.",
    submit: false,
  },
  MISSING: {
    word: "لم يُرسل بعد",
    tone: "text-foreground",
    hint: "أرسلوه مرة واحدة، ولن يعمل التحقق قبل اعتماده.",
    submit: true,
  },
  NO_NUMBER: {
    word: "لا يوجد رقم واتساب مربوط",
    tone: "text-foreground",
    hint: "اربطوا رقم واتساب الشركة أولًا.",
    submit: false,
  },
  UNKNOWN: {
    word: "غير معروف",
    tone: "text-foreground",
    hint: "تعذّر قراءة حالته الآن.",
    submit: false,
  },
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
  const { api, store } = useChatEdition()
  const [enabled, setEnabled] = useState(settings.enabled)
  const [businessInfo, setBusinessInfo] = useState(settings.businessInfo)
  const [instructions, setInstructions] = useState(settings.instructions)
  const [dataKinds, setDataKinds] = useState<CustomerDataKind[]>(settings.dataKinds ?? [])
  const [verifyOtherNumber, setVerifyOtherNumber] = useState(settings.verifyOtherNumber === true)
  const [codeTemplate, setCodeTemplate] = useState(settings.codeTemplate)
  const [submitting, setSubmitting] = useState(false)
  const [busy, setBusy] = useState(false)
  const short = enabled && businessInfo.trim().length < 20

  async function save() {
    setBusy(true)
    try {
      onSaved(
        await api.saveInboxSettings({
          enabled,
          businessInfo: businessInfo.trim(),
          instructions: instructions.trim(),
          dataKinds,
          verifyOtherNumber,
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

  async function submitTemplate() {
    setSubmitting(true)
    try {
      const sent = await api.submitCodeTemplate()
      setCodeTemplate(sent.codeTemplate)
      toast.success("أُرسل القالب إلى ميتا للاعتماد")
    } catch {
      toast.error("تعذّر إرسال القالب. حاول مرة أخرى.")
    } finally {
      setSubmitting(false)
    }
  }
  const toggleKind = (kind: CustomerDataKind) =>
    setDataKinds((now) => (now.includes(kind) ? now.filter((k) => k !== kind) : [...now, kind]))
  const template = CODE_TEMPLATE[codeTemplate ?? "UNKNOWN"] ?? CODE_TEMPLATE.UNKNOWN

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
              store
                ? "اكتبوا ما يسأل عنه العملاء عادة:\n- من أنتم وماذا تبيعون\n- مدة التوصيل وتكلفته والمدن\n- سياسة الاستبدال والاسترجاع\n- طرق الدفع وأوقات العمل\n- أسئلة متكررة وإجاباتها\n(الطلبات والمنتجات والمواعيد يقرؤها المساعد بنفسه من مدار)"
                : "اكتبوا كل ما يسأل عنه العملاء عادة:\n- من أنتم وماذا تقدمون\n- الخدمات وأسعارها\n- أوقات العمل والعنوان\n- طرق الدفع والحجز\n- أسئلة متكررة وإجاباتها"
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
        {store ? (
          <div className="rounded-xl border border-border/70 p-3.5">
            <p className="text-[13.5px] font-bold text-foreground">ما يقرؤه المساعد من مدار</p>
            <ul className="mt-1.5 list-disc space-y-0.5 ps-5 text-xs leading-6 text-muted-foreground">
              <li>طلبات العميل نفسه في سلة وزد وحالتها (بحسب رقم جواله فقط).</li>
              <li>منتجاتكم وأسعارها والمتوفر منها، مع رابط المنتج أو رابط متجركم.</li>
              <li>مواعيد العميل في الحجوزات، والمواعيد المتاحة ورابط الحجز.</li>
            </ul>
          </div>
        ) : (
          <div className="rounded-xl border border-border/70 p-3.5">
            <p className="text-[13.5px] font-bold text-foreground">
              بيانات العميل التي يقرؤها المساعد
            </p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              حين يكتب لكم عميل، يقرأ المساعد سجل هذا العميل وحده (بحسب رقم جواله) ليجيبه عن اشتراكه
              أو طلبه أو تذكرته. اختاروا ما يُسمح له بقراءته. لا يقرأ شيئًا ما لم تختاروه.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {DATA_KINDS.map(([kind, label, hint]) => (
                <label
                  key={kind}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/60 p-2.5"
                >
                  <input
                    type="checkbox"
                    checked={dataKinds.includes(kind)}
                    onChange={() => toggleKind(kind)}
                    className="mt-0.5 size-4 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block text-[12.5px] font-bold text-foreground">{label}</span>
                    <span className="block text-[11px] leading-5 text-muted-foreground">
                      {hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl border border-border/70 p-3.5">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={verifyOtherNumber}
              disabled={!store && dataKinds.length === 0}
              onChange={(event) => setVerifyOtherNumber(event.target.checked)}
              className="mt-1 size-4 accent-[var(--primary)]"
            />
            <span>
              <span className="block text-[13.5px] font-bold text-foreground">
                عميل يكتب من رقم غير المسجل: تحقق برمز
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                يطلب منه المساعد رقم جواله المسجل لديكم، فيصل ذلك الرقم رمز تحقق على واتساب من
                رقمكم. بعد أن يكتب الرمز في المحادثة يجيبه المساعد من سجله. بلا رمز صحيح لا يُعرض
                شيء.
              </span>
            </span>
          </label>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2.5">
            <p className="text-xs leading-5 text-muted-foreground">
              قالب رمز التحقق عند ميتا: <b className={template.tone}>{template.word}</b>
              {template.hint ? <span className="block">{template.hint}</span> : null}
            </p>
            {template.submit ? (
              <AppButton size="sm" variant="outline" onClick={submitTemplate} loading={submitting}>
                إرسال القالب للاعتماد
              </AppButton>
            ) : null}
          </div>
        </div>

        <div className="rounded-xl bg-muted/60 px-3.5 py-3 text-xs leading-6 text-muted-foreground">
          <p className="font-bold text-foreground">قواعد ثابتة يلتزم بها المساعد دائمًا</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            <li>يجيب من معلوماتكم فقط، ولا يخترع سعرًا أو موعدًا أو خدمة.</li>
            <li>لا يقدّم تشخيصًا طبيًا ولا رأيًا قانونيًا أو ماليًا.</li>
            <li>يحوّل المحادثة لموظف إذا لم يعرف الجواب، أو طلب العميل موظفًا، أو اشتكى.</li>
            <li>الصور والرسائل الصوتية تُحوَّل لموظف مباشرة.</li>
            <li>لا يعطي عميلًا بيانات عميل آخر، ولا ينقل ملاحظات فريقكم الداخلية.</li>
          </ul>
        </div>
      </div>
    </BizDialog>
  )
}

// Where a conversation is, in a word and a colour.
const CHANNEL = {
  whatsapp: { word: "واتساب", tone: "bg-emerald-500/10 text-emerald-600" },
  messenger: { word: "ماسنجر", tone: "bg-blue-500/10 text-blue-600" },
  instagram: { word: "إنستغرام", tone: "bg-pink-500/10 text-pink-600" },
} as const
const channelOf = (chat: { channel: string }) =>
  CHANNEL[chat.channel as keyof typeof CHANNEL] ?? CHANNEL.whatsapp
// Who it is: their name, else their WhatsApp number, else the channel they wrote on.
const titleOf = (chat: InboxConversation) =>
  chat.name || (chat.channel === "whatsapp" ? `+${chat.phone}` : `عميل من ${channelOf(chat).word}`)

// What came back from Facebook's sign-in, for the person who started it.
const SIGNIN_WORD: Record<string, string> = {
  connected: "تم ربط الصفحة. رسائل ماسنجر وإنستغرام تصل هنا من الآن.",
  choose: "اختاروا الصفحة التي تريدون ربطها.",
  cancelled: "أُغلقت نافذة فيسبوك قبل الإكمال.",
  no_pages: "هذا الحساب لا يدير أي صفحة فيسبوك.",
  page_taken: "هذه الصفحة مربوطة بحساب آخر في مدار.",
  state_invalid: "انتهت مهلة الربط. حاولوا مرة أخرى.",
  token_failed: "رفض فيسبوك تسجيل الدخول. حاولوا مرة أخرى.",
}

// The channels the inbox reads: the company's WhatsApp number, and its Facebook Page with the
// Instagram account linked to it.
function ChannelsDialog({
  open,
  onClose,
  whatsapp,
  canManage,
  onChanged,
}: {
  open: boolean
  onClose: () => void
  whatsapp: boolean
  canManage: boolean
  onChanged: () => void
}) {
  const social = useLoad(() => businessService.inboxSocial(), [])
  const [busy, setBusy] = useState(false)
  const data = social.data

  async function run(work: () => Promise<InboxSocial | void>, failed: string) {
    setBusy(true)
    try {
      const next = await work()
      if (next) social.setData(next)
      onChanged()
    } catch {
      toast.error(failed)
    } finally {
      setBusy(false)
    }
  }
  const signIn = () =>
    run(async () => {
      const { url } = await businessService.startInboxSocial()
      window.location.assign(url)
    }, "تعذّر فتح تسجيل الدخول إلى فيسبوك.")

  const row =
    "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 px-4 py-3"
  return (
    <BizDialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={<Plug />}
      title="قنوات المحادثات"
      description="من أين تصل الرسائل إلى هذا الصندوق."
    >
      <div className="space-y-3">
        <div className={row}>
          <div>
            <p className="text-[13.5px] font-extrabold text-foreground">واتساب</p>
            <p className="mt-0.5 text-xs text-muted-foreground">رقم واتساب الخاص بمنشأتكم.</p>
          </div>
          {whatsapp ? (
            <Pill tone="good">مربوط</Pill>
          ) : (
            <AppButton size="sm" variant="outline" asChild>
              <Link href={ROUTES.settingsWhatsApp}>ربط الرقم</Link>
            </AppButton>
          )}
        </div>

        <div className={cn(row, "items-start")}>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-extrabold text-foreground">ماسنجر وإنستغرام</p>
            {!data ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {social.error ? "تعذّر التحميل." : "…"}
              </p>
            ) : data.connected ? (
              <div className="mt-1 space-y-1 text-xs leading-5 text-muted-foreground">
                <p>
                  صفحة فيسبوك: <b className="text-foreground">{data.pageName || "—"}</b> — رسائل
                  ماسنجر تصل هنا.
                </p>
                <p>
                  {data.instagram ? (
                    <>
                      إنستغرام:{" "}
                      <b className="text-foreground" dir="ltr">
                        {data.instagram.username ? `@${data.instagram.username}` : "مربوط"}
                      </b>{" "}
                      — الرسائل الخاصة تصل هنا.
                    </>
                  ) : (
                    "لا يوجد حساب إنستغرام مهني مربوط بهذه الصفحة. اربطوه بالصفحة من إعدادات فيسبوك ثم أعيدوا الربط هنا."
                  )}
                </p>
                {data.problem ? (
                  <p className="text-amber-700 dark:text-amber-300" dir="auto">
                    {data.problem.startsWith("missing permissions")
                      ? `لم تُمنح كل الصلاحيات عند تسجيل الدخول، فلن تصل بعض الرسائل. افصلوا الصفحة واربطوها من جديد ووافقوا على كل الصلاحيات. (${data.problem})`
                      : `لم يكتمل الاشتراك في رسائل الصفحة: ${data.problem}`}
                  </p>
                ) : null}
                {data.sending && !data.sending.includes("messages") ? (
                  <p className="text-amber-700 dark:text-amber-300">
                    Meta لا ترسل رسائل هذه الصفحة إلى مدار حاليًا. افصلوا الصفحة واربطوها من جديد.
                  </p>
                ) : null}
              </div>
            ) : data.choose.length > 0 ? (
              <div className="mt-2 space-y-1.5">
                <p className="text-xs text-muted-foreground">اختاروا الصفحة:</p>
                {data.choose.map((page) => (
                  <button
                    key={page.id}
                    type="button"
                    disabled={busy || !canManage}
                    onClick={() =>
                      void run(
                        () => businessService.chooseInboxSocial(page.id),
                        "تعذّر ربط الصفحة. قد تكون مربوطة بحساب آخر، أو انتهت المهلة."
                      )
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-start text-[12.5px] hover:bg-accent/40 disabled:opacity-60"
                  >
                    <span className="truncate font-bold text-foreground" dir="auto">
                      {page.name || page.id}
                    </span>
                    <span className="shrink-0 text-muted-foreground" dir="ltr">
                      {page.instagram ? `@${page.instagram}` : "بلا إنستغرام"}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                سجّلوا الدخول إلى فيسبوك واختاروا صفحة المنشأة. تصل رسائل ماسنجر، ومعها الرسائل
                الخاصة لحساب إنستغرام المهني المربوط بالصفحة.
              </p>
            )}
          </div>
          {data && canManage ? (
            data.connected ? (
              <AppButton
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const sure = await confirmAction({
                    title: "فصل صفحة فيسبوك؟",
                    description:
                      "تتوقف رسائل ماسنجر وإنستغرام عن الوصول إلى هذا الصندوق. المحادثات السابقة تبقى، ويمكن الربط من جديد في أي وقت.",
                    confirmLabel: "فصل الصفحة",
                    danger: true,
                  })
                  if (sure) {
                    void run(() => businessService.disconnectInboxSocial(), "تعذّر الفصل.")
                  }
                }}
              >
                فصل
              </AppButton>
            ) : (
              <AppButton size="sm" loading={busy} onClick={() => void signIn()}>
                {data.choose.length > 0 ? "تسجيل الدخول من جديد" : "ربط عبر فيسبوك"}
              </AppButton>
            )
          ) : null}
        </div>
      </div>
    </BizDialog>
  )
}

// A ticket still being worked on.
const LIVE_TICKET = ["new", "open", "waiting"]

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
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-full",
          channelOf(chat).tone
        )}
        title={channelOf(chat).word}
      >
        <MessageCircle className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-bold text-foreground" dir="auto">
            {titleOf(chat)}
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
        {chat.status === "handoff" ||
        chat.channel !== "whatsapp" ||
        chat.ticket ||
        chat.flow?.active ||
        chat.intent === "sales" ? (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {chat.channel !== "whatsapp" ? (
              <Pill tone="neutral">{channelOf(chat).word}</Pill>
            ) : null}
            {chat.ticket ? (
              <Pill tone={LIVE_TICKET.includes(chat.ticket.status) ? "bad" : "neutral"}>
                تذكرة #{chat.ticket.number}
              </Pill>
            ) : chat.intent === "sales" ? (
              <Pill tone="good">مبيعات</Pill>
            ) : null}
            {chat.flow?.active ? (
              <Pill tone="info">
                مسار: {chat.flow.name} · الخطوة {formatNumber(chat.flow.step)} من{" "}
                {formatNumber(chat.flow.steps)}
              </Pill>
            ) : null}
            {chat.status === "handoff" ? <Pill tone="warn">بانتظار موظف</Pill> : null}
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
  const { api, store } = useChatEdition()
  const thread = useLoad(() => api.inboxThread(id), [api, id])
  // The flows an employee may start here: the ones that are switched on.
  const flowList = useLoad(() => api.chatFlows().catch(() => ({ items: [] })), [api])
  const flows = (flowList.data?.items ?? []).filter((flow) => flow.enabled)
  const [pickingFlow, setPickingFlow] = useState(false)
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const picker = useRef<HTMLInputElement>(null)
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

  function pick(chosen: File | undefined) {
    if (!chosen) return
    const max = chosen.type.startsWith("image/") ? IMAGE_MAX : FILE_MAX
    if (chosen.size > max) {
      toast.error(
        chosen.type.startsWith("image/")
          ? "الصورة أكبر من 5 ميجابايت، وهو حد واتساب."
          : "الملف أكبر من 16 ميجابايت، وهو حد واتساب."
      )
      return
    }
    setFile(chosen)
  }

  async function act(work: () => Promise<InboxThread>, done?: string) {
    setBusy(true)
    try {
      thread.setData(await work())
      onChanged()
      if (done) toast.success(done)
      return true
    } catch (error) {
      const closed = error instanceof Error && /WINDOW_CLOSED|24 hours/i.test(error.message)
      const kind = error instanceof Error && /FILE_TYPE|kind of file/i.test(error.message)
      toast.error(
        closed
          ? "مرّ أكثر من 24 ساعة على آخر رسالة من العميل، وواتساب لا يسمح بالرد الحر بعدها."
          : kind
            ? "واتساب لا يقبل هذا النوع من الملفات. جرّب صورة (JPG أو PNG) أو PDF أو ملف أوفيس."
            : "تعذّر الإرسال. حاول مرة أخرى."
      )
      return false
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
            {titleOf(data)}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            {data.channel === "whatsapp" ? (
              <span dir="ltr">+{data.phone}</span>
            ) : (
              <span>{channelOf(data).word}</span>
            )}
            {store ? null : data.leadId ? (
              <Link
                href={ROUTES.businessLead(data.leadId)}
                className="font-semibold text-primary hover:underline"
              >
                صفحة العميل المحتمل
              </Link>
            ) : canManage ? (
              <button
                type="button"
                disabled={busy}
                className="font-semibold text-primary hover:underline disabled:opacity-60"
                onClick={() =>
                  void act(() => businessService.addInboxLead(id), "أُضيف إلى العملاء المحتملين")
                }
              >
                + إضافة كعميل محتمل
              </button>
            ) : null}
            {data.ticket ? (
              <Link
                href={ROUTES.businessTicket(data.ticket.id)}
                className="font-semibold text-primary hover:underline"
              >
                التذكرة #{data.ticket.number}
              </Link>
            ) : null}
            {canManage && !store && (!data.ticket || !LIVE_TICKET.includes(data.ticket.status)) ? (
              <button
                type="button"
                disabled={busy}
                className="font-semibold text-primary hover:underline disabled:opacity-60"
                onClick={() =>
                  void act(async () => {
                    await businessService.openInboxTicket(id)
                    return api.inboxThread(id)
                  }, "فُتحت تذكرة دعم لهذه المحادثة")
                }
              >
                + فتح تذكرة دعم
              </button>
            ) : null}
            {canManage && data.flow?.active ? (
              <button
                type="button"
                disabled={busy}
                className="font-semibold text-rose-600 hover:underline disabled:opacity-60"
                onClick={() =>
                  void act(() => api.stopInboxFlow(id), "أُوقف المسار في هذه المحادثة")
                }
              >
                إيقاف المسار
              </button>
            ) : canManage && flows.length > 0 ? (
              <button
                type="button"
                disabled={busy}
                className="font-semibold text-primary hover:underline disabled:opacity-60"
                onClick={() => setPickingFlow((now) => !now)}
              >
                تشغيل مسار
              </button>
            ) : null}
          </p>
          {pickingFlow && !data.flow?.active ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {flows.map((flow) => (
                <button
                  key={flow.id}
                  type="button"
                  disabled={busy}
                  className="rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-bold text-foreground hover:border-primary disabled:opacity-60"
                  onClick={() => {
                    setPickingFlow(false)
                    void act(() => api.startInboxFlow(id, flow.id), `بدأ مسار «${flow.name}»`)
                  }}
                >
                  {flow.name}
                </button>
              ))}
            </div>
          ) : null}
          {data.flow ? (
            <div className="mt-2 rounded-xl bg-sky-500/[0.06] px-3 py-2 text-xs leading-6 text-muted-foreground">
              <b className="text-foreground">
                مسار «{data.flow.name}»
                {data.flow.active
                  ? ` · الخطوة ${formatNumber(data.flow.step)} من ${formatNumber(data.flow.steps)}`
                  : " · انتهى"}
              </b>
              {data.flow.answers.length > 0 ? (
                <span className="block" dir="auto">
                  ما جمعه المسار:{" "}
                  {data.flow.answers
                    .map((answer) => `${answer.label}: ${answer.value}`)
                    .join(" · ")}
                </span>
              ) : null}
            </div>
          ) : null}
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
                  () => api.setInboxAi(id, !data.aiEnabled),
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
                {message.media ? <MessageMedia chatId={id} message={message} /> : null}
                {message.body ? (
                  <p
                    className={cn(
                      "whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground",
                      message.media && "mt-1.5"
                    )}
                    dir="auto"
                  >
                    {message.body}
                  </p>
                ) : null}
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
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const body = text.trim()
                if (!body && !file) return
                const sending = file
                void act(async () =>
                  sending
                    ? api.attachInbox(id, {
                        name: sending.name,
                        mime: sending.type || "application/octet-stream",
                        data: await readBase64(sending),
                        caption: body || undefined,
                      })
                    : api.replyInbox(id, body)
                ).then((sent) => {
                  if (!sent) return
                  setText("")
                  setFile(null)
                })
              }}
            >
              {file ? (
                <p className="flex w-full items-center gap-2 rounded-lg bg-muted px-3 py-1.5 text-xs text-foreground">
                  <Paperclip className="size-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate font-semibold" dir="auto">
                    {file.name}
                  </span>
                  <button
                    type="button"
                    aria-label="إزالة المرفق"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => setFile(null)}
                  >
                    <X className="size-3.5" />
                  </button>
                </p>
              ) : null}
              <input
                ref={picker}
                type="file"
                accept={ATTACHABLE}
                className="hidden"
                onChange={(event) => {
                  pick(event.target.files?.[0])
                  event.target.value = ""
                }}
              />
              {/* Sending files is on WhatsApp conversations for now. */}
              {data.channel === "whatsapp" ? (
                <AppButton
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="إرفاق صورة أو ملف"
                  title="إرفاق صورة أو ملف"
                  disabled={busy}
                  onClick={() => picker.current?.click()}
                >
                  <Paperclip />
                </AppButton>
              ) : null}
              <textarea
                rows={2}
                value={text}
                maxLength={3500}
                onChange={(event) => setText(event.target.value)}
                placeholder={
                  file
                    ? "اكتب سطرًا مع المرفق (اختياري)."
                    : "اكتب ردك. إرسالك يوقف الرد الآلي لهذه المحادثة."
                }
                className="min-h-[44px] flex-1 resize-none rounded-[12px] border border-border bg-transparent px-3 py-2.5 text-[13px] outline-none focus:border-primary"
              />
              <AppButton
                type="submit"
                icon={<Send />}
                loading={busy}
                disabled={!text.trim() && !file}
              >
                إرسال
              </AppButton>
            </form>
          ) : (
            <p className="rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs leading-6 text-amber-800 dark:text-amber-200">
              {data.channel === "whatsapp"
                ? "مرّ أكثر من 24 ساعة على آخر رسالة من هذا العميل. واتساب يسمح بالرد الحر خلال 24 ساعة فقط، وبعدها يلزم إرسال قالب معتمد (من «حملات واتساب»). إذا كتب العميل مجددًا يُفتح الرد."
                : `مرّ أكثر من 24 ساعة على آخر رسالة من هذا العميل، و${channelOf(data).word} يسمح بالرد خلال 24 ساعة فقط. إذا كتب العميل مجددًا يُفتح الرد.`}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}

// The filters a person left the inbox on, kept on this device so it opens the same way.
const FILTERS_KEY = "madar-business-inbox-filters"
const STATUS_FILTERS: InboxFilter[] = ["all", "waiting", "unread"]
const CHANNEL_FILTERS: InboxChannelFilter[] = ["all", "whatsapp", "messenger", "instagram"]
function savedFilters(): { filter: InboxFilter; channel: InboxChannelFilter } {
  try {
    const saved = JSON.parse(window.localStorage.getItem(FILTERS_KEY) ?? "{}") as {
      filter?: InboxFilter
      channel?: InboxChannelFilter
    }
    return {
      filter: STATUS_FILTERS.includes(saved.filter as InboxFilter)
        ? (saved.filter as InboxFilter)
        : "all",
      channel: CHANNEL_FILTERS.includes(saved.channel as InboxChannelFilter)
        ? (saved.channel as InboxChannelFilter)
        : "all",
    }
  } catch {
    return { filter: "all", channel: "all" }
  }
}

export function BusinessInboxPage() {
  const { can } = usePermissions()
  const edition = useChatEdition()
  const { api, store } = edition
  const canManage = can(edition.manage)
  const [filter, setFilter] = useState<InboxFilter>("all")
  const [channel, setChannel] = useState<InboxChannelFilter>("all")
  // What was chosen last time, read once the page is in the browser.
  const [remembered, setRemembered] = useState(false)
  useEffect(() => {
    const opening = window.setTimeout(() => {
      const saved = savedFilters()
      setFilter(saved.filter)
      setChannel(saved.channel)
      setRemembered(true)
    }, 0)
    return () => window.clearTimeout(opening)
  }, [])
  useEffect(() => {
    if (!remembered) return
    try {
      window.localStorage.setItem(FILTERS_KEY, JSON.stringify({ filter, channel }))
    } catch {
      // Private window or blocked storage: the filters simply aren't remembered.
    }
  }, [filter, channel, remembered])
  const [openId, setOpenId] = useState<string | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const [channels, setChannels] = useState(false)
  // Back from Facebook's sign-in: say what happened, and show the channels.
  useEffect(() => {
    const url = new URL(window.location.href)
    // A ticket's link to its conversation.
    const chat = url.searchParams.get("chat")
    if (chat) window.setTimeout(() => setOpenId(chat), 0)
    const outcome = url.searchParams.get("social")
    if (!outcome) return
    url.searchParams.delete("social")
    window.history.replaceState(null, "", url)
    const word = SIGNIN_WORD[outcome] ?? "تعذّر ربط الصفحة. حاولوا مرة أخرى."
    if (outcome === "connected") toast.success(word)
    else if (outcome === "choose") toast.message(word)
    else toast.error(word)
    window.setTimeout(() => setChannels(true), 0)
  }, [])
  const settings = useLoad(() => api.inboxSettings(), [api])
  const usage = settings.data?.aiUsage ?? null
  // A store's conversations are WhatsApp only.
  const list = useLoad(
    () => api.inbox(filter, store ? "all" : channel),
    [api, store, filter, channel]
  )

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
        description={
          store
            ? "كل من يراسل متجركم على واتساب في مكان واحد. المساعد الذكي يرد من طلبات العميل ومنتجاتكم ومواعيده، ويحوّل لفريقكم متى لزم."
            : "كل من يراسل منشأتكم على واتساب وماسنجر وإنستغرام في مكان واحد، بردّ فريقكم أو بالرد الآلي."
        }
      >
        {settings.data ? (
          <Pill tone={settings.data.enabled ? "good" : "neutral"}>
            {settings.data.enabled ? "الرد الآلي يعمل" : "الرد الآلي متوقف"}
          </Pill>
        ) : null}
        {usage && usage.limit !== null ? (
          <Pill tone={usage.reached ? "bad" : "neutral"}>
            {formatNumber(usage.used)} / {formatNumber(usage.limit)} محادثة آلية هذا الشهر
          </Pill>
        ) : null}
        {store ? null : (
          <AppButton variant="outline" icon={<Plug />} onClick={() => setChannels(true)}>
            القنوات
          </AppButton>
        )}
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

      {/* The month's AI conversations, shown once most of them are used: when they run out
          the team answers by hand until a pack is bought or the month ends. */}
      {usage && usage.limit !== null && usage.used >= usage.limit * 0.8 ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3",
            usage.reached
              ? "border-rose-500/30 bg-rose-500/[0.06]"
              : "border-amber-500/30 bg-amber-500/[0.06]"
          )}
        >
          <p className="text-[13px] font-semibold leading-6 text-foreground">
            {usage.reached
              ? `انتهت محادثات المساعد الذكي لهذا الشهر (${formatNumber(usage.used)} من ${formatNumber(usage.limit)}). المحادثات الجديدة يرد عليها فريقكم حتى بداية الشهر القادم أو شراء محادثات إضافية.`
              : `استخدمتم ${formatNumber(usage.used)} من ${formatNumber(usage.limit)} محادثة آلية هذا الشهر.`}
          </p>
          {canManage ? (
            <AppButton size="sm" variant={usage.reached ? "default" : "outline"} asChild>
              <Link href={edition.routes.morePack}>
                {store ? "شراء 1,000 محادثة إضافية" : "محادثات إضافية أو باقة أكبر"}
              </Link>
            </AppButton>
          ) : null}
        </div>
      ) : null}

      {settings.data && !settings.data.connected && !settings.data.social ? (
        <Panel>
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
              <MessageCircle className="size-7" />
            </span>
            <p className="text-base font-extrabold text-foreground">اربطوا قناة أولًا</p>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              {store
                ? "المحادثات تصل من رقم واتساب متجركم. بعد الربط تظهر هنا كل رسالة تصل، ويرد عليها المساعد الذكي."
                : "المحادثات تصل من رقم واتساب منشأتكم، ومن صفحتكم على فيسبوك وحسابكم على إنستغرام. بعد الربط تظهر هنا كل رسالة تصل، ويمكن للمساعد الآلي الرد عليها."}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <AppButton asChild>
                <Link href={ROUTES.settingsWhatsApp}>ربط رقم واتساب</Link>
              </AppButton>
              {store ? null : (
                <AppButton variant="outline" onClick={() => setChannels(true)}>
                  ربط ماسنجر وإنستغرام
                </AppButton>
              )}
            </div>
          </div>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {(store
              ? []
              : ([
                  ["all", "كل القنوات"],
                  ["whatsapp", "واتساب"],
                  ["messenger", "ماسنجر"],
                  ["instagram", "إنستغرام"],
                ] as const)
            ).map(([key, label]) => {
              const count = list.data?.channels?.[key]
              return (
                <Chip key={key} active={channel === key} onClick={() => setChannel(key)}>
                  {label}
                  {count !== undefined ? ` (${formatNumber(count)})` : ""}
                </Chip>
              )
            })}
            {store ? null : <span className="mx-1 h-5 w-px bg-border" aria-hidden />}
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
                  {filter !== "all"
                    ? "لا محادثات بهذه التصفية."
                    : channel !== "all"
                      ? "لا محادثات في هذه القناة بعد."
                      : "لا محادثات بعد. أول رسالة تصل إلى منشأتكم تظهر هنا."}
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

      <ChannelsDialog
        key={channels ? "channels-open" : "channels-closed"}
        open={channels && !store}
        onClose={() => setChannels(false)}
        whatsapp={settings.data?.connected === true}
        canManage={canManage}
        onChanged={() => void settings.reload()}
      />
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
