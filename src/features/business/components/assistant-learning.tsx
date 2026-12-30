"use client"

// المساعد الذكي ← التعلّم: the questions customers asked that the assistant had no answer to
// (most asked first), each answered here once, and what it was taught from conversations.

import { useState } from "react"
import Link from "next/link"
import { CircleCheckBig, GraduationCap, MessageCircleQuestion, PenLine } from "lucide-react"
import { toast } from "sonner"

import { AppButton } from "@/components/app"

import { useChatEdition } from "../services/chat-edition"
import { assistantErrorWord } from "../services/knowledge"
import type { KnowledgeGap, KnowledgeSource } from "../types/business.types"
import { ago, KindIcon, type QaDraft, StatusChip } from "./assistant-kit"
import { formatNumber, Panel, SkeletonBlock } from "./business-ui"

// "مرة واحدة", "مرتين", "5 مرات", "12 مرة".
export function timesWord(count: number) {
  if (count <= 1) return "مرة واحدة"
  if (count === 2) return "مرتين"
  return `${formatNumber(count)} ${count <= 10 ? "مرات" : "مرة"}`
}

export function LearningTab({
  gaps,
  failed,
  learned,
  canManage,
  onReload,
  onGaps,
  onQa,
  onView,
}: {
  gaps: KnowledgeGap[] | null
  failed: boolean
  // The sources saved from conversations.
  learned: KnowledgeSource[]
  canManage: boolean
  onReload: () => void
  // The list after one was dismissed.
  onGaps: (items: KnowledgeGap[]) => void
  onQa: (draft: QaDraft) => void
  onView: (id: string) => void
}) {
  const { api, routes } = useChatEdition()
  const [busyId, setBusyId] = useState<string | null>(null)

  async function dismiss(gap: KnowledgeGap) {
    setBusyId(gap.id)
    try {
      onGaps((await api.dismissKnowledgeGap(gap.id)).items)
      toast.success("تم تجاهل السؤال")
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر التجاهل. حاول مرة أخرى."))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-5">
      <Panel
        title="أسئلة بلا جواب"
        hint="أسئلة سألها عملاؤكم ولم يجد المساعد جوابها فحوّل المحادثة لموظف. اكتبوا الجواب مرة واحدة، ويجيب به بنفسه من الآن."
        bodyClassName="p-0"
      >
        {failed && !gaps ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            تعذّر تحميل الأسئلة.{" "}
            <button type="button" className="font-bold text-primary" onClick={onReload}>
              إعادة المحاولة
            </button>
          </p>
        ) : !gaps ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2].map((index) => (
              <SkeletonBlock key={index} className="h-16 rounded-xl" />
            ))}
          </div>
        ) : gaps.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
              <CircleCheckBig className="size-7" />
            </span>
            <p className="text-base font-extrabold text-foreground">لا توجد أسئلة بلا جواب</p>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              حين يسأل عميل شيئًا لا يعرفه المساعد يظهر السؤال هنا، لتعلّموه الجواب بضغطة.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border/60 border-t border-border/60">
            {gaps.map((gap) => (
              <li
                key={gap.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 transition-colors hover:bg-muted/30"
              >
                <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-300">
                    <MessageCircleQuestion className="size-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <p
                      className="break-words text-[13.5px] font-bold leading-6 text-foreground"
                      dir="auto"
                    >
                      {gap.question}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        سُئل {timesWord(gap.asked)}
                      </span>
                      <span>· آخر مرة {ago(gap.lastAskedAt)}</span>
                      {gap.conversationId ? (
                        <Link
                          href={`${routes.inbox}?chat=${gap.conversationId}`}
                          className="font-semibold text-primary hover:underline"
                        >
                          فتح المحادثة
                        </Link>
                      ) : null}
                    </p>
                  </div>
                </div>
                {canManage ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <AppButton
                      size="sm"
                      icon={<PenLine />}
                      disabled={busyId === gap.id}
                      onClick={() => onQa({ question: gap.question, answer: "", gapId: gap.id })}
                    >
                      اكتب الجواب
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="outline"
                      loading={busyId === gap.id}
                      onClick={() => void dismiss(gap)}
                    >
                      تجاهل
                    </AppButton>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="ما تعلّمه من المحادثات"
        hint="ردود فريقكم التي حفظتموها بزر «علّم المساعد» من صفحة المحادثات."
        bodyClassName="p-0"
      >
        {learned.length === 0 ? (
          <p className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm leading-6 text-muted-foreground">
            <GraduationCap className="size-6 text-muted-foreground/70" />
            لم يتعلّم شيئًا من المحادثات بعد. في صفحة المحادثات، اضغطوا «علّم المساعد» تحت أي رد
            كتبه أحد فريقكم.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border/60 border-t border-border/60">
            {learned.map((source) => (
              <li key={source.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                <KindIcon kind={source.kind} fileName={source.fileName} />
                <button
                  type="button"
                  onClick={() => onView(source.id)}
                  className="min-w-0 flex-1 basis-56 text-start"
                >
                  <span
                    className="block truncate text-[13.5px] font-bold text-foreground hover:text-primary"
                    dir="auto"
                  >
                    {source.title}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    أُضيف {ago(source.createdAt)}
                    {source.enabled ? "" : " · متوقف"}
                  </span>
                </button>
                <StatusChip status={source.status} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
