"use client"

// المساعد الذكي ← التجربة: the owner writes as a customer would and reads what the assistant
// answers, with where each answer came from. Nothing is sent to anyone, and nothing is kept:
// the conversation lives in this page's memory only.

import { useEffect, useRef, useState } from "react"
import {
  Bot,
  DatabaseZap,
  FlaskConical,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  UserRoundCheck,
} from "lucide-react"

import { cn } from "@/lib/utils"

import { AppButton } from "@/components/app"

import { useChatEdition } from "../services/chat-edition"
import { assistantErrorCode, assistantErrorWord } from "../services/knowledge"
import type { AssistantTestReply } from "../types/business.types"
import { KIND, type QaDraft } from "./assistant-kit"
import { formatNumber } from "./business-ui"

type Turn =
  | { id: number; from: "customer"; text: string }
  | { id: number; from: "company"; text: string; reply: AssistantTestReply }

const STARTERS = [
  "كم مدة التوصيل وكم تكلفته؟",
  "هل أقدر أرجّع المنتج إذا ما ناسبني؟",
  "أبغى هدية مناسبة، وش تنصحني؟",
  "ما طرق الدفع المتاحة عندكم؟",
]
// The server reads the last 30 lines of the made-up conversation.
const MAX_LINES = 30

// What sits under an answer: where it came from, and what would have happened for real.
function ReplyNotes({
  reply,
  canAdd,
  onView,
  onQa,
}: {
  reply: AssistantTestReply
  canAdd: boolean
  onView: (id: string) => void
  onQa: (draft: QaDraft) => void
}) {
  if (reply.sources.length === 0 && !reply.asked && !reply.handoff) return null
  return (
    <div className="mt-1.5 max-w-[92%] space-y-1.5">
      {reply.sources.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-muted-foreground">أجاب من:</span>
          {reply.sources.map((source) => {
            const Icon = KIND[source.kind]?.icon ?? KIND.text.icon
            return (
              <button
                key={source.id}
                type="button"
                onClick={() => onView(source.id)}
                title="عرض ما قرأه المساعد من هذا المصدر"
                className="inline-flex max-w-[13rem] items-center gap-1 rounded-full border border-border/70 bg-card px-2 py-0.5 text-[11px] font-semibold text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:border-primary focus-visible:outline-none"
              >
                <Icon className="size-3 shrink-0" />
                <span className="truncate" dir="auto">
                  {source.title}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
      {reply.asked ? (
        <p className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
          <DatabaseZap className="size-3" />
          بحث في بيانات المتجر: {reply.asked}
        </p>
      ) : null}
      {reply.handoff ? (
        <div
          role="note"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200"
        >
          <p className="flex items-center gap-1.5 font-bold">
            <UserRoundCheck className="size-3.5 shrink-0" />
            هنا كان سيحوّل المحادثة لموظف
          </p>
          {reply.unanswered ? (
            <>
              <p className="mt-0.5" dir="auto">
                لم يجد جوابًا عن: «{reply.unanswered}»
              </p>
              {canAdd ? (
                <button
                  type="button"
                  onClick={() => onQa({ question: reply.unanswered, answer: "" })}
                  className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11.5px] font-bold text-white transition-colors hover:bg-amber-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-amber-500/40"
                >
                  <Plus className="size-3" />
                  أضف الجواب
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function SandboxTab({
  assistantName,
  canManage,
  aiAvailable,
  onView,
  onQa,
}: {
  assistantName: string
  canManage: boolean
  aiAvailable: boolean
  onView: (id: string) => void
  onQa: (draft: QaDraft) => void
}) {
  const { api } = useChatEdition()
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState("")
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testsLeft, setTestsLeft] = useState<number | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const nextId = useRef(1)
  // A reset while an answer is on its way: that answer belongs to no conversation.
  const run = useRef(0)
  const name = assistantName.trim() || "المساعد الذكي"
  const spent = testsLeft !== null && testsLeft <= 0

  useEffect(() => {
    const box = scroller.current
    if (box) box.scrollTop = box.scrollHeight
  }, [turns.length, waiting, error])

  async function ask(conversation: Turn[]) {
    const mine = run.current
    setWaiting(true)
    setError(null)
    try {
      const reply = await api.testAssistant(
        conversation.slice(-MAX_LINES).map((turn) => ({ from: turn.from, text: turn.text }))
      )
      if (mine !== run.current) return
      setTestsLeft(reply.testsLeft)
      setTurns((now) => [
        ...now,
        { id: nextId.current++, from: "company", text: reply.reply, reply },
      ])
    } catch (failure) {
      if (mine !== run.current) return
      if (assistantErrorCode(failure) === "BUSINESS_AI_TESTS_USED") setTestsLeft(0)
      setError(assistantErrorWord(failure, "تعذّر الحصول على رد المساعد. حاول مرة أخرى."))
    } finally {
      if (mine === run.current) setWaiting(false)
    }
  }

  function send(value: string) {
    const body = value.trim().slice(0, 2000)
    if (!body || waiting || spent || !canManage) return
    const conversation: Turn[] = [...turns, { id: nextId.current++, from: "customer", text: body }]
    setTurns(conversation)
    setText("")
    void ask(conversation)
  }

  function reset() {
    run.current += 1
    setTurns([])
    setText("")
    setError(null)
    setWaiting(false)
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
      {/* The phone. */}
      <div className="mx-auto w-full max-w-[25rem] rounded-[2.25rem] border border-border bg-foreground/[0.04] p-2 shadow-xl">
        <div className="flex h-[36rem] max-h-[calc(100svh-14rem)] min-h-[26rem] flex-col overflow-hidden rounded-[1.75rem] border border-border/70 bg-card">
          <header className="flex items-center gap-3 border-b border-border/70 px-4 py-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
              <Bot className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-extrabold text-foreground" dir="auto">
                {name}
              </p>
              <p className="text-[11px] text-muted-foreground">
                محادثة تجريبية · لا يُرسل شيء لأي عميل
              </p>
            </div>
            <button
              type="button"
              onClick={reset}
              disabled={turns.length === 0 && !error}
              title="محادثة جديدة"
              aria-label="محادثة جديدة"
              className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 disabled:opacity-40"
            >
              <RotateCcw className="size-4" />
            </button>
          </header>

          <div
            ref={scroller}
            role="log"
            aria-label="المحادثة التجريبية"
            aria-live="polite"
            className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-muted/40 px-3.5 py-4"
          >
            {turns.length === 0 && !waiting ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
                <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <FlaskConical className="size-6" />
                </span>
                <p className="text-sm font-bold text-foreground">اكتبوا كأنكم عميل</p>
                <p className="text-xs leading-5 text-muted-foreground">
                  اسألوا المساعد ما يسأله عملاؤكم، وشاهدوا كيف يرد ومن أين جاء بالجواب.
                </p>
              </div>
            ) : null}
            {turns.map((turn) =>
              turn.from === "customer" ? (
                <div key={turn.id} className="flex justify-end">
                  <p
                    className="max-w-[82%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-md bg-primary px-3.5 py-2 text-[13px] leading-6 text-primary-foreground shadow-xs"
                    dir="auto"
                  >
                    {turn.text}
                  </p>
                </div>
              ) : (
                <div key={turn.id} className="flex flex-col items-start">
                  <p
                    className="max-w-[86%] whitespace-pre-wrap break-words rounded-2xl rounded-ss-md bg-card px-3.5 py-2 text-[13px] leading-6 text-foreground shadow-xs"
                    dir="auto"
                  >
                    {turn.text}
                  </p>
                  <ReplyNotes reply={turn.reply} canAdd={canManage} onView={onView} onQa={onQa} />
                </div>
              )
            )}
            {waiting ? (
              <div className="flex justify-start">
                <span
                  role="status"
                  aria-label="المساعد يكتب"
                  className="flex items-center gap-1 rounded-2xl rounded-ss-md bg-card px-4 py-3 shadow-xs"
                >
                  {[0, 150, 300].map((delay) => (
                    <span
                      key={delay}
                      className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </span>
              </div>
            ) : null}
            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-700 dark:text-rose-300"
              >
                {error}
                {!spent && turns.length > 0 && turns[turns.length - 1].from === "customer" ? (
                  <button
                    type="button"
                    className="ms-1.5 font-bold underline"
                    onClick={() => void ask(turns)}
                  >
                    إعادة المحاولة
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <form
            className="flex items-end gap-2 border-t border-border/70 p-2.5"
            onSubmit={(event) => {
              event.preventDefault()
              send(text)
            }}
          >
            <textarea
              rows={1}
              value={text}
              maxLength={2000}
              dir="auto"
              disabled={!canManage || spent}
              aria-label="رسالة العميل"
              placeholder={
                !canManage
                  ? "التجربة لمن يملك صلاحية إدارة المحادثات."
                  : spent
                    ? "انتهت تجارب اليوم."
                    : "اكتبوا رسالة كعميل…"
              }
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  send(text)
                }
              }}
              className="max-h-28 min-h-[42px] flex-1 resize-none rounded-[14px] border border-border bg-transparent px-3 py-2.5 text-[13px] leading-5 outline-none focus:border-primary disabled:opacity-60"
            />
            <AppButton
              type="submit"
              size="icon"
              aria-label="إرسال"
              title="إرسال"
              disabled={!text.trim() || waiting || spent || !canManage}
              className="rounded-full"
            >
              <Send className="rtl:-scale-x-100" />
            </AppButton>
          </form>
        </div>
      </div>

      {/* Beside it: what this is, and questions to start from. */}
      <div className="space-y-5">
        <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
          <h2 className="flex items-center gap-2 text-[15px] font-bold text-foreground">
            <Sparkles className="size-4 text-primary" />
            جرّبوا المساعد قبل عملائكم
          </h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
            يرد المساعد هنا كما سيرد على واتساب تمامًا: من مصادركم وبياناتكم وبالأسلوب الذي
            اخترتموه. تحت كل رد ترون من أين جاء، ومتى كان سيحوّل المحادثة لموظف.
          </p>
          {aiAvailable ? null : (
            <p className="mt-3 rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs leading-6 text-amber-800 dark:text-amber-200">
              خدمة الذكاء الاصطناعي غير مفعّلة على الخادم الآن، فقد لا تعمل التجربة.
            </p>
          )}
          <p className="mt-4 text-[12.5px] font-bold text-foreground">ابدؤوا بسؤال</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {STARTERS.map((starter) => (
              <button
                key={starter}
                type="button"
                disabled={waiting || spent || !canManage}
                onClick={() => send(starter)}
                className="rounded-xl border border-border/70 px-3.5 py-2.5 text-start text-[13px] font-semibold leading-5 text-foreground transition-colors hover:border-primary hover:bg-primary/[0.04] focus-visible:border-primary focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
              >
                {starter}
              </button>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <AppButton
              variant="outline"
              size="sm"
              icon={<RotateCcw />}
              disabled={turns.length === 0 && !error}
              onClick={reset}
            >
              محادثة جديدة
            </AppButton>
            {testsLeft !== null ? (
              <span
                className={cn(
                  "text-xs tabular-nums",
                  spent ? "font-semibold text-rose-600" : "text-muted-foreground"
                )}
              >
                {spent
                  ? "انتهت تجارب اليوم. تعود غدًا."
                  : `بقي ${formatNumber(testsLeft)} تجربة اليوم`}
              </span>
            ) : null}
          </div>
        </section>
        <ul className="space-y-2 text-xs leading-6 text-muted-foreground">
          <li className="flex items-start gap-2">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-emerald-500" />
            لا يُرسل شيء لأي عميل، ولا تُحفظ المحادثة بعد إغلاق الصفحة.
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-500" />
            لا يُقرأ هنا سجل أي عميل، فأسئلة مثل «وين طلبي؟» تُجرَّب من محادثة حقيقية.
          </li>
        </ul>
      </div>
    </div>
  )
}
