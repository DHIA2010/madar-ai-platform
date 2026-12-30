"use client"

// المساعد الذكي: the parts its page and the inbox share. A source's look by its kind, the
// question-and-answer form (written on the page, answered from an unanswered question, or
// taught from a conversation), and the viewer of what the assistant read of a source.

import { useState } from "react"
import {
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  type LucideIcon,
  MessageCircleQuestion,
  NotebookPen,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppInput, AppTextarea } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { useChatEdition } from "../services/chat-edition"
import { assistantErrorWord, wordsOfChars } from "../services/knowledge"
import type { KnowledgeKind, KnowledgeSource } from "../types/business.types"
import { BizDialog, Field } from "./biz-dialog"
import { formatNumber, Pill, SkeletonBlock } from "./business-ui"

export const KIND: Record<
  KnowledgeKind,
  { word: string; many: string; icon: LucideIcon; tone: string }
> = {
  website: {
    word: "موقع إلكتروني",
    many: "المواقع",
    icon: Globe,
    tone: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
  },
  file: {
    word: "ملف",
    many: "الملفات",
    icon: FileText,
    tone: "bg-violet-500/10 text-violet-600 dark:text-violet-300",
  },
  text: {
    word: "نص أو ملاحظة",
    many: "النصوص",
    icon: NotebookPen,
    tone: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
  },
  qa: {
    word: "سؤال وجواب",
    many: "الأسئلة والأجوبة",
    icon: MessageCircleQuestion,
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
  },
}

export function KindIcon({
  kind,
  fileName,
  className,
}: {
  kind: KnowledgeKind
  fileName?: string | null
  className?: string
}) {
  const sheet = kind === "file" && /\.(xlsx?|csv)$/i.test(fileName ?? "")
  const Icon = sheet ? FileSpreadsheet : KIND[kind].icon
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-xl",
        KIND[kind].tone,
        className
      )}
    >
      <Icon className="size-[18px]" />
    </span>
  )
}

export function StatusChip({ status }: { status: KnowledgeSource["status"] }) {
  if (status === "reading") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
        <Loader2 className="size-3 animate-spin" />
        جارٍ القراءة
      </span>
    )
  }
  return status === "ready" ? <Pill tone="good">جاهز</Pill> : <Pill tone="bad">تعذّرت القراءة</Pill>
}

// How much the assistant read of a source: a site by its pages, the rest by their words.
export function sizeOf(source: Pick<KnowledgeSource, "kind" | "pages" | "chars">) {
  const words = `≈ ${formatNumber(wordsOfChars(source.chars))} كلمة`
  if (source.kind === "website" && source.pages > 0) {
    // Arabic counts three to ten in the plural, the rest in the singular.
    const unit = source.pages >= 3 && source.pages <= 10 ? "صفحات" : "صفحة"
    return `${formatNumber(source.pages)} ${unit} · ${words}`
  }
  return words
}

const RELATIVE = new Intl.RelativeTimeFormat("ar-SA-u-nu-latn", { numeric: "auto" })
// "قبل 3 أيام", "أمس", "قبل ساعتين".
export function ago(value: string, now = Date.now()) {
  const minutes = Math.round((new Date(value).getTime() - now) / 60_000)
  if (Math.abs(minutes) < 1) return "الآن"
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, "minute")
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, "hour")
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return RELATIVE.format(days, "day")
  return RELATIVE.format(Math.round(days / 30), "month")
}

// What the question-and-answer form opens with.
export interface QaDraft {
  question: string
  answer: string
  // The unanswered question this answers (closed when saved).
  gapId?: string
  // Saved from a conversation.
  learned?: boolean
  // Editing a saved one.
  sourceId?: string
}

export function QaDialog({
  draft,
  onClose,
  onSaved,
}: {
  draft: QaDraft
  onClose: () => void
  onSaved: () => void
}) {
  const { api } = useChatEdition()
  const [question, setQuestion] = useState(draft.question)
  const [answer, setAnswer] = useState(draft.answer)
  const [busy, setBusy] = useState(false)
  const ready = question.trim().length >= 2 && answer.trim().length >= 1

  async function save() {
    if (!ready) return
    setBusy(true)
    try {
      if (draft.sourceId) {
        await api.patchKnowledge(draft.sourceId, { title: question.trim(), body: answer.trim() })
      } else {
        await api.addKnowledgeQa({
          question: question.trim(),
          answer: answer.trim(),
          ...(draft.gapId ? { gapId: draft.gapId } : {}),
          ...(draft.learned ? { learned: true } : {}),
        })
      }
      toast.success(
        draft.learned ? "تعلّم المساعد هذا الجواب" : "حُفظ الجواب. المساعد يجيب منه من الآن."
      )
      onSaved()
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر الحفظ. حاول مرة أخرى."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open
      onClose={onClose}
      icon={<MessageCircleQuestion />}
      title={
        draft.sourceId ? "تعديل السؤال والجواب" : draft.learned ? "علّم المساعد" : "سؤال وجواب"
      }
      description={
        draft.learned
          ? "يحفظ المساعد هذا الجواب ويرد به حين يسأل عميل آخر السؤال نفسه. عدّلوا الصياغة لتصلح لكل العملاء."
          : "اكتبوا السؤال كما يسأله العملاء، والجواب كما تريدون أن يُقال."
      }
      footer={
        <>
          <AppButton variant="outline" onClick={onClose} disabled={busy}>
            إلغاء
          </AppButton>
          <AppButton onClick={() => void save()} loading={busy} disabled={!ready}>
            {draft.sourceId ? "حفظ التعديل" : "حفظ الجواب"}
          </AppButton>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="السؤال">
          <AppInput
            value={question}
            maxLength={500}
            dir="auto"
            autoFocus={!draft.question}
            placeholder="مثال: كم مدة التوصيل إلى جدة؟"
            aria-label="السؤال"
            onChange={(event) => setQuestion(event.target.value)}
          />
        </Field>
        <Field label="الجواب" hint="المساعد يصوغه بأسلوبه، لكنه لا يضيف معلومة ليست فيه.">
          <AppTextarea
            rows={6}
            value={answer}
            maxLength={4000}
            dir="auto"
            autoFocus={Boolean(draft.question) && !draft.answer}
            placeholder="مثال: التوصيل إلى جدة خلال يومين إلى ثلاثة أيام عمل، ورسومه 25 ريالًا."
            aria-label="الجواب"
            className="leading-6"
            onChange={(event) => setAnswer(event.target.value)}
          />
        </Field>
      </div>
    </BizDialog>
  )
}

// Exactly what the assistant reads of one source.
export function SourceViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const { api } = useChatEdition()
  const source = useLoad(() => api.knowledgeSource(id), [api, id])
  const data = source.data

  return (
    <BizDialog
      open
      onClose={onClose}
      size="xl"
      icon={<FileText />}
      title={data ? data.title : "ما قرأه المساعد"}
      description={
        data
          ? `${KIND[data.kind].word} · ${sizeOf(data)} · هذا بالضبط ما يقرؤه المساعد من هذا المصدر.`
          : "هذا بالضبط ما يقرؤه المساعد من هذا المصدر."
      }
      footer={
        <AppButton variant="outline" onClick={onClose}>
          إغلاق
        </AppButton>
      }
    >
      {source.error && !data ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          تعذّر فتح المصدر.{" "}
          <button
            type="button"
            className="font-bold text-primary"
            onClick={() => void source.reload()}
          >
            إعادة المحاولة
          </button>
        </p>
      ) : !data ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <SkeletonBlock key={index} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          {data.url ? (
            <a
              href={data.url}
              target="_blank"
              rel="noreferrer"
              dir="ltr"
              className="block truncate text-end text-xs font-semibold text-primary hover:underline"
            >
              {data.url}
            </a>
          ) : null}
          {data.detail ? (
            <p
              className={cn(
                "rounded-xl px-3.5 py-2.5 text-xs leading-6",
                data.status === "failed"
                  ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : "bg-amber-500/10 text-amber-800 dark:text-amber-200"
              )}
            >
              {data.detail}
            </p>
          ) : null}
          {data.status === "reading" ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              ما زال المساعد يقرأ هذا المصدر…
            </p>
          ) : data.passages.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              لم يُقرأ شيء من هذا المصدر.
            </p>
          ) : (
            data.passages.map((passage, index) => (
              <article
                key={index}
                className="rounded-xl border border-border/70 bg-background px-4 py-3"
              >
                <p className="flex items-start gap-2 text-[12.5px] font-bold text-foreground">
                  <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">
                    {formatNumber(index + 1)}
                  </span>
                  <span className="min-w-0 break-words" dir="auto">
                    {data.kind === "qa" ? `السؤال: ${passage.heading}` : passage.heading}
                  </span>
                </p>
                <p
                  className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-6 text-muted-foreground"
                  dir="auto"
                >
                  {passage.body}
                </p>
              </article>
            ))
          )}
        </div>
      )}
    </BizDialog>
  )
}
