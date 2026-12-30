"use client"

// المساعد الذكي ← الرسائل التلقائية: the WhatsApp messages a store sends by itself from its own
// number (order received, shipped, delivered, and a reminder of a cart the customer left).
// Each one is approved by Meta once, then switched on.

import { useEffect, useState } from "react"
import Link from "next/link"
import { ChevronDown, PackageCheck, RefreshCw, Send, ShoppingCart } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppSwitch } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { useChatEdition } from "../services/chat-edition"
import { assistantErrorCode, assistantErrorWord } from "../services/knowledge"
import type { StoreMessage, StoreMessageKind } from "../types/business.types"
import { timesWord } from "./assistant-learning"
import { Panel, Pill, SkeletonBlock } from "./business-ui"

// Meta answers an approval within minutes to hours: the list is asked again while one waits.
const PENDING_MS = 20_000

const ORDER_KINDS: StoreMessageKind[] = ["order_confirmed", "order_shipped", "order_delivered"]
const TITLE: Record<StoreMessageKind, string> = {
  order_confirmed: "تم استلام الطلب",
  order_shipped: "تم شحن الطلب",
  order_delivered: "تم توصيل الطلب",
  cart_reminder: "تذكير بالسلة المتروكة",
}
// How long after the cart is left its reminder goes out.
const DELAYS: Array<{ minutes: number; word: string }> = [
  { minutes: 30, word: "30 دقيقة" },
  { minutes: 60, word: "ساعة" },
  { minutes: 180, word: "3 ساعات" },
  { minutes: 360, word: "6 ساعات" },
]

// "30 دقيقة", "ساعة", "ساعتين", "3 ساعات", "12 ساعة".
export function delayWord(minutes: number) {
  if (minutes % 60 !== 0) return `${minutes} دقيقة`
  const hours = minutes / 60
  if (hours === 1) return "ساعة"
  if (hours === 2) return "ساعتين"
  return `${hours} ${hours <= 10 ? "ساعات" : "ساعة"}`
}

function whenWord(item: StoreMessage) {
  if (item.kind === "order_confirmed") return "تُرسل فور وصول طلب جديد إلى متجركم."
  if (item.kind === "order_shipped") return "تُرسل حين تصير حالة الطلب «تم الشحن»."
  if (item.kind === "order_delivered") return "تُرسل حين تصير حالة الطلب «تم التوصيل»."
  return `تُرسل بعد ${delayWord(item.delayMinutes)} من ترك العميل سلته دون إتمام الطلب.`
}

// Where the message's template stands at Meta, in the store's words.
type ChipTone = "neutral" | "info" | "good" | "warn" | "bad"
const TEMPLATE: Record<string, { word: string; tone: ChipTone; hint: string | null }> = {
  APPROVED: { word: "معتمد من ميتا", tone: "good", hint: null },
  PENDING: {
    word: "بانتظار اعتماد ميتا",
    tone: "warn",
    hint: "تعتمده ميتا عادة خلال دقائق إلى ساعات قليلة.",
  },
  REJECTED: {
    word: "مرفوض من ميتا",
    tone: "bad",
    hint: "رفضته ميتا. أعيدوا إرساله، وإن تكرر الرفض تواصلوا معنا لنراجع السبب.",
  },
  MISSING: {
    word: "لم يُرسل للاعتماد بعد",
    tone: "neutral",
    hint: "أرسلوه لميتا مرة واحدة، ثم شغّلوا الرسالة بعد اعتماده.",
  },
  PAUSED: {
    word: "أوقفته ميتا مؤقتًا",
    tone: "warn",
    hint: "توقف ميتا القالب مؤقتًا حين تكثر الشكاوى منه، وتعيده بنفسها بعد مدة.",
  },
  DISABLED: {
    word: "عطّلته ميتا",
    tone: "bad",
    hint: "عطّلت ميتا هذا القالب. تواصلوا معنا لنراجع السبب.",
  },
  NO_NUMBER: {
    word: "لا يوجد رقم واتساب مربوط",
    tone: "neutral",
    hint: "اربطوا رقم واتساب متجركم أولًا.",
  },
  UNKNOWN: { word: "غير معروف", tone: "neutral", hint: "تعذّرت قراءة حالته من ميتا الآن." },
}

const STEPS = [
  "اعتماد القوالب مرة واحدة: ترسلون كل رسالة لميتا من هنا، فتعتمدها خلال دقائق إلى ساعات قليلة.",
  "تشغيل الرسالة: بعد الاعتماد يظهر مفتاح التشغيل. شغّلوا ما تريدون منها.",
  "مدار يرسلها تلقائيًا من رقمكم عند تغيّر حالة الطلب في سلة أو زد أو شوبيفاي.",
  "ردّ العميل على الرسالة يصل للمساعد الذكي في المحادثات، فيجيبه أو يحوّله لفريقكم.",
]

// What to tell the person when Meta (or the server) refuses.
function refusalWord(error: unknown, fallback: string) {
  const known = assistantErrorWord(error, "")
  if (known) return known
  // Meta's own reason, when the server passed one on.
  const failure = error as { status?: unknown; message?: unknown } | null
  const status = typeof failure?.status === "number" ? failure.status : 0
  const reason = typeof failure?.message === "string" ? failure.message.trim() : ""
  if (assistantErrorCode(error) && status >= 400 && status < 500 && reason) {
    return `${fallback} (${reason})`
  }
  return fallback
}

export function MessagesTab({ canManage }: { canManage: boolean }) {
  const { api, routes } = useChatEdition()
  const messages = useLoad(() => api.storeMessages(), [api])
  const data = messages.data
  const [busy, setBusy] = useState<StoreMessageKind | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [how, setHow] = useState(false)

  const reload = messages.reload
  const pending = data?.items.some((item) => item.template === "PENDING") === true
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => void reload(), PENDING_MS)
    return () => window.clearInterval(timer)
  }, [pending, reload])

  async function refresh() {
    setRefreshing(true)
    await reload()
    setRefreshing(false)
  }

  async function submit(kind: StoreMessageKind) {
    setBusy(kind)
    try {
      messages.setData(await api.submitStoreMessageTemplate(kind))
      toast.success("أُرسل القالب إلى ميتا للاعتماد")
    } catch (error) {
      toast.error(refusalWord(error, "تعذّر إرسال القالب إلى ميتا. حاول مرة أخرى."))
    } finally {
      setBusy(null)
    }
  }

  async function turn(item: StoreMessage, on: boolean) {
    setBusy(item.kind)
    try {
      messages.setData(await api.saveStoreMessage(item.kind, { enabled: on }))
      toast.success(
        !on
          ? "أُوقفت الرسالة"
          : item.kind === "cart_reminder"
            ? "شُغّل التذكير. يُرسل للسلات التي تُترك من الآن."
            : "شُغّلت الرسالة. تُرسل للطلبات الجديدة من الآن."
      )
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر التغيير. حاول مرة أخرى."))
    } finally {
      setBusy(null)
    }
  }

  async function delay(item: StoreMessage, minutes: number) {
    if (minutes === item.delayMinutes) return
    setBusy(item.kind)
    try {
      messages.setData(
        await api.saveStoreMessage(item.kind, { enabled: item.enabled, delayMinutes: minutes })
      )
      toast.success(`يُرسل التذكير بعد ${delayWord(minutes)} من ترك السلة`)
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر الحفظ. حاول مرة أخرى."))
    } finally {
      setBusy(null)
    }
  }

  const card = (item: StoreMessage) => (
    <MessageCard
      key={item.kind}
      item={item}
      connected={data?.connected === true}
      canManage={canManage}
      busy={busy === item.kind}
      refreshing={refreshing}
      onSubmit={() => void submit(item.kind)}
      onTurn={(on) => void turn(item, on)}
      onDelay={(minutes) => void delay(item, minutes)}
      onRefresh={() => void refresh()}
    />
  )
  const orders = ORDER_KINDS.flatMap((kind) => data?.items.find((item) => item.kind === kind) ?? [])
  const carts = data?.items.filter((item) => item.kind === "cart_reminder") ?? []

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-[13px] leading-6 text-muted-foreground">
        رسائل تخرج من رقم واتساب متجركم تلقائيًا دون أن يكتبها أحد. كل رسالة تحتاج اعتماد ميتا مرة
        واحدة، وتحاسبكم ميتا مباشرة عن كل رسالة تُرسل (رسائل تحديث الطلب أقل تكلفة من الرسائل
        التسويقية). بعد التشغيل تُرسل للطلبات والسلات الجديدة فقط، لا لما سبق التشغيل.
      </p>

      {data && !data.connected ? (
        <p
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sky-500/[0.08] px-4 py-3 text-[13px] leading-6 text-foreground"
        >
          لم تربطوا رقم واتساب متجركم بعد. اربطوه أولًا لتتمكنوا من اعتماد هذه الرسائل وتشغيلها.
          <Link href={routes.inbox} className="font-bold text-primary hover:underline">
            ربط رقم واتساب
          </Link>
        </p>
      ) : null}

      {messages.error && !data ? (
        <p className="rounded-2xl border border-border/70 bg-card py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل الرسائل التلقائية.{" "}
          <button
            type="button"
            className="font-bold text-primary"
            onClick={() => void messages.reload()}
          >
            إعادة المحاولة
          </button>
        </p>
      ) : !data ? (
        <div className="space-y-4">
          <SkeletonBlock className="h-72" />
          <SkeletonBlock className="h-56" />
        </div>
      ) : (
        <>
          <Panel
            title="تحديثات الطلب"
            hint="يعرف العميل أين وصل طلبه دون أن يسأل، فتقلّ رسائل «وين طلبي؟» على فريقكم."
          >
            <div className="grid gap-4 lg:grid-cols-3">{orders.map(card)}</div>
          </Panel>
          <Panel
            title="استرجاع السلات المتروكة"
            hint="رسالة تسويقية تذكّر العميل بسلة تركها دون أن يكمل الطلب. لا تُرسل أبدًا لعميل كتب «إيقاف»، ولا يستلمها العميل الواحد أكثر من مرة في الأسبوع."
          >
            <div className="grid gap-4 lg:grid-cols-3">{carts.map(card)}</div>
          </Panel>
        </>
      )}

      <section className="rounded-2xl bg-muted/60">
        <button
          type="button"
          aria-expanded={how}
          aria-controls="store-messages-how"
          onClick={() => setHow((open) => !open)}
          className="flex w-full items-center justify-between gap-3 rounded-2xl px-5 py-3.5 text-start text-[14px] font-bold text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20"
        >
          كيف تعمل؟
          <ChevronDown
            className={cn("size-4 text-muted-foreground transition-transform", how && "rotate-180")}
          />
        </button>
        {how ? (
          <ol
            id="store-messages-how"
            className="list-decimal space-y-1.5 px-5 pb-4 ps-10 text-xs leading-6 text-muted-foreground"
          >
            {STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        ) : null}
      </section>
    </div>
  )
}

function MessageCard({
  item,
  connected,
  canManage,
  busy,
  refreshing,
  onSubmit,
  onTurn,
  onDelay,
  onRefresh,
}: {
  item: StoreMessage
  connected: boolean
  canManage: boolean
  busy: boolean
  refreshing: boolean
  onSubmit: () => void
  onTurn: (on: boolean) => void
  onDelay: (minutes: number) => void
  onRefresh: () => void
}) {
  const title = TITLE[item.kind]
  const state = connected ? item.template : "NO_NUMBER"
  const template = TEMPLATE[state] ?? TEMPLATE.UNKNOWN
  const cart = item.kind === "cart_reminder"
  const Icon = cart ? ShoppingCart : PackageCheck
  // A message left on while its template stopped being approved can still be switched off.
  const switchable = connected && (state === "APPROVED" || item.enabled)

  return (
    <article
      aria-label={title}
      className={cn(
        "flex flex-col gap-3 rounded-2xl border border-border/70 bg-background p-4",
        !connected && "opacity-60"
      )}
    >
      <header className="flex items-start gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-xl",
            cart
              ? "bg-violet-500/10 text-violet-600 dark:text-violet-300"
              : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
          )}
        >
          <Icon className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-extrabold text-foreground">{title}</h3>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{whenWord(item)}</p>
        </div>
        {switchable ? (
          <AppSwitch
            checked={item.enabled}
            disabled={!canManage || busy}
            onCheckedChange={onTurn}
            aria-label={`تشغيل رسالة «${title}»`}
            className="mt-1"
          />
        ) : null}
      </header>

      {/* The message as the customer reads it. */}
      <div className="rounded-xl bg-muted/60 p-3">
        <div className="max-w-[92%] rounded-2xl rounded-ss-md bg-card px-3.5 py-2 shadow-xs">
          <p
            className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground"
            dir="auto"
          >
            {item.preview}
          </p>
          {item.footer ? (
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground" dir="auto">
              {item.footer}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Pill tone={template.tone}>{template.word}</Pill>
        <span className="text-xs text-muted-foreground tabular-nums">
          {item.sent30 > 0
            ? `أُرسلت ${timesWord(item.sent30)} في آخر 30 يومًا`
            : "لم تُرسل في آخر 30 يومًا"}
        </span>
      </div>
      {template.hint && state !== "APPROVED" ? (
        <p className="text-xs leading-5 text-muted-foreground">{template.hint}</p>
      ) : null}

      {cart && state === "APPROVED" ? (
        <div>
          <span id="cart-reminder-delay" className="mb-1.5 block text-[12.5px] font-bold">
            يُرسل التذكير بعد
          </span>
          <div
            role="radiogroup"
            aria-labelledby="cart-reminder-delay"
            className="flex flex-wrap gap-1.5"
          >
            {DELAYS.map((option) => {
              const chosen = item.delayMinutes === option.minutes
              return (
                <button
                  key={option.minutes}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  disabled={!canManage || busy}
                  onClick={() => onDelay(option.minutes)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 disabled:cursor-not-allowed",
                    chosen
                      ? "border-primary bg-primary/[0.08] text-primary"
                      : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {option.word}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {connected && (state === "MISSING" || state === "REJECTED") && canManage ? (
        <AppButton size="sm" icon={<Send />} loading={busy} onClick={onSubmit} className="mt-auto">
          إرسال للاعتماد
        </AppButton>
      ) : null}
      {connected && (state === "PENDING" || state === "UNKNOWN") ? (
        <div className="mt-auto flex flex-wrap items-center gap-2">
          {state === "PENDING" ? (
            <AppButton size="sm" variant="outline" disabled className="flex-1">
              بانتظار الاعتماد
            </AppButton>
          ) : null}
          <AppButton
            size="sm"
            variant="ghost"
            icon={<RefreshCw />}
            loading={refreshing}
            onClick={onRefresh}
          >
            تحديث
          </AppButton>
        </div>
      ) : null}
    </article>
  )
}
