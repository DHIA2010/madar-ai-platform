"use client"

// المساعد الذكي: everything about the chat assistant in one place. What it knows (its
// sources), how it speaks, the messages the store sends by itself, a test chat, the questions
// it could not answer, and what all of it brought in.

import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  BookOpenText,
  Bot,
  FlaskConical,
  GraduationCap,
  MessagesSquare,
  Palette,
  Send,
  TrendingUp,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppSwitch } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { useChatEdition } from "../services/chat-edition"
import { assistantErrorWord, settingsInput } from "../services/knowledge"
import { QaDialog, type QaDraft, SourceViewer } from "./assistant-kit"
import { KnowledgeTab } from "./assistant-knowledge"
import { LearningTab } from "./assistant-learning"
import { MessagesTab } from "./assistant-messages"
import { ResultsTab } from "./assistant-results"
import { SandboxTab } from "./assistant-sandbox"
import { StyleTab } from "./assistant-style"
import { formatNumber, SkeletonBlock } from "./business-ui"

const TABS = [
  { key: "knowledge", label: "المعرفة", icon: BookOpenText },
  { key: "style", label: "الأسلوب", icon: Palette },
  { key: "messages", label: "الرسائل التلقائية", icon: Send },
  { key: "test", label: "التجربة", icon: FlaskConical },
  { key: "learning", label: "التعلّم", icon: GraduationCap },
  { key: "results", label: "النتائج", icon: TrendingUp },
] as const
type TabKey = (typeof TABS)[number]["key"]
const isTab = (value: string | null): value is TabKey => TABS.some((tab) => tab.key === value)

// A website or a PDF is read in the background: the list is asked again while one is.
const READING_MS = 3_000

export function BusinessAssistantPage() {
  const { can } = usePermissions()
  const edition = useChatEdition()
  const { api } = edition
  const canManage = edition.manage.some((permission) => can(permission))

  // The chosen tab lives in the address, so a refresh (or a shared link) opens the same one.
  const [tab, setTab] = useState<TabKey>("knowledge")
  useEffect(() => {
    const opening = window.setTimeout(() => {
      const asked = new URL(window.location.href).searchParams.get("tab")
      if (isTab(asked)) setTab(asked)
    }, 0)
    return () => window.clearTimeout(opening)
  }, [])
  const choose = (next: TabKey) => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "knowledge") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }
  const tabs = useRef<HTMLDivElement>(null)
  // Arrow keys move between the tabs (the next one is the one after it in reading order).
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = TABS.findIndex((entry) => entry.key === tab)
    const step =
      event.key === "ArrowLeft"
        ? 1
        : event.key === "ArrowRight"
          ? -1
          : event.key === "Home"
            ? -at
            : event.key === "End"
              ? TABS.length - 1 - at
              : 0
    if (step === 0) return
    event.preventDefault()
    const next = TABS[(at + step + TABS.length) % TABS.length].key
    choose(next)
    tabs.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
  }

  const settings = useLoad(() => api.inboxSettings(), [api])
  const knowledge = useLoad(() => api.knowledge(), [api])
  const gaps = useLoad(() => api.knowledgeGaps(), [api])
  const data = settings.data
  const usage = data?.aiUsage ?? null

  const reloadKnowledge = knowledge.reload
  const reloadSettings = settings.reload
  const reading = knowledge.data?.items.some((source) => source.status === "reading") === true
  useEffect(() => {
    if (!reading) return
    const timer = window.setInterval(() => void reloadKnowledge(), READING_MS)
    return () => {
      window.clearInterval(timer)
      // What was being read is read: the assistant may now have something to answer from.
      void reloadSettings()
    }
  }, [reading, reloadKnowledge, reloadSettings])
  const changed = useCallback(() => {
    void reloadKnowledge()
    void reloadSettings()
  }, [reloadKnowledge, reloadSettings])

  const [qa, setQa] = useState<QaDraft | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [styleDirty, setStyleDirty] = useState(false)
  const [switching, setSwitching] = useState(false)

  async function turn(on: boolean) {
    if (!data) return
    setSwitching(true)
    try {
      settings.setData(await api.saveInboxSettings({ ...settingsInput(data), enabled: on }))
      toast.success(
        on ? "المساعد يرد على العملاء الآن" : "أُوقف المساعد. فريقكم يرد على المحادثات."
      )
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر التغيير. حاول مرة أخرى."))
    } finally {
      setSwitching(false)
    }
  }

  const openGaps = gaps.data?.items.length ?? knowledge.data?.openGaps ?? 0
  const on = data?.enabled === true

  return (
    <>
      <div className="flex flex-wrap items-stretch justify-between gap-4">
        <div className="min-w-0 flex-1 basis-80">
          <h1 className="text-[22px] font-extrabold leading-8 tracking-tight text-foreground">
            المساعد الذكي
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm leading-6 text-muted-foreground">
            علّموه عن متجركم مرة واحدة، فيرد على عملائكم في واتساب وماسنجر وإنستغرام على مدار
            الساعة، ويحوّل لفريقكم ما لا يعرفه.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <AppButton size="sm" variant="outline" asChild>
              <Link href={edition.routes.inbox}>
                <MessagesSquare />
                المحادثات
              </Link>
            </AppButton>
            {usage && usage.limit !== null ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums",
                  usage.reached
                    ? "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {formatNumber(usage.used)} / {formatNumber(usage.limit)} محادثة آلية هذا الشهر
              </span>
            ) : null}
            {usage?.reached && canManage ? (
              <Link
                href={edition.routes.morePack}
                className="text-xs font-bold text-primary hover:underline"
              >
                شراء 1,000 محادثة إضافية
              </Link>
            ) : null}
          </div>
        </div>

        {/* On or off, said plainly. */}
        {!data ? (
          <SkeletonBlock className="h-[5.25rem] w-full max-w-sm" />
        ) : (
          <div
            className={cn(
              "flex w-full max-w-sm items-center gap-3.5 self-start rounded-2xl border px-4 py-3.5 shadow-xs transition-colors",
              on ? "border-emerald-500/40 bg-emerald-500/[0.06]" : "border-border/70 bg-card"
            )}
          >
            <span
              className={cn(
                "relative flex size-11 shrink-0 items-center justify-center rounded-xl",
                on ? "bg-emerald-500 text-white" : "bg-muted text-muted-foreground"
              )}
            >
              <Bot className="size-5" />
              {on ? (
                <span className="absolute -end-1 -top-1 flex size-3">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex size-3 rounded-full border-2 border-card bg-emerald-500" />
                </span>
              ) : null}
            </span>
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  "text-[14.5px] font-extrabold",
                  on ? "text-emerald-700 dark:text-emerald-300" : "text-foreground"
                )}
                aria-live="polite"
              >
                {on ? "يرد على العملاء الآن" : "متوقف"}
              </p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {on
                  ? "ردّ أحد فريقكم في محادثة يوقفه فيها تلقائيًا."
                  : data.hasKnowledge || data.businessInfo.trim().length >= 20
                    ? "شغّلوه ليرد فورًا على كل رسالة جديدة."
                    : "أضيفوا مصدر معرفة واحدًا ثم شغّلوه."}
              </p>
            </div>
            <AppSwitch
              checked={on}
              disabled={!canManage || switching}
              onCheckedChange={(next) => void turn(next)}
              aria-label="تشغيل المساعد الذكي"
              className="scale-125"
            />
          </div>
        )}
      </div>

      {settings.error && !data ? (
        <p className="rounded-2xl border border-border/70 bg-card py-6 text-center text-sm text-muted-foreground">
          تعذّر تحميل إعدادات المساعد.{" "}
          <button
            type="button"
            className="font-bold text-primary"
            onClick={() => void settings.reload()}
          >
            إعادة المحاولة
          </button>
        </p>
      ) : null}
      {data && !data.aiAvailable ? (
        <p className="rounded-2xl bg-amber-500/10 px-4 py-3 text-[13px] leading-6 text-amber-800 dark:text-amber-200">
          خدمة الذكاء الاصطناعي غير مفعّلة على الخادم الآن، فلن يرد المساعد حتى تُفعَّل. المحادثات
          تصل وتُحفظ كالمعتاد.
        </p>
      ) : null}
      {data && !data.connected && !data.social ? (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sky-500/[0.08] px-4 py-3 text-[13px] leading-6 text-foreground">
          لم تربطوا قناة بعد. جهّزوا المساعد هنا، ثم اربطوا واتساب أو ماسنجر وإنستغرام ليبدأ الرد.
          <Link href={edition.routes.inbox} className="font-bold text-primary hover:underline">
            ربط قناة
          </Link>
        </p>
      ) : null}

      <div
        ref={tabs}
        role="tablist"
        aria-label="أقسام المساعد الذكي"
        onKeyDown={onTabKey}
        className="flex gap-1 overflow-x-auto border-b border-border/70"
      >
        {TABS.map((entry) => {
          const active = entry.key === tab
          return (
            <button
              key={entry.key}
              type="button"
              role="tab"
              id={`assistant-tab-${entry.key}`}
              data-tab={entry.key}
              aria-selected={active}
              aria-controls={`assistant-panel-${entry.key}`}
              tabIndex={active ? 0 : -1}
              onClick={() => choose(entry.key)}
              className={cn(
                "relative -mb-px flex shrink-0 items-center gap-2 rounded-t-xl border-b-2 px-4 py-3 text-[13.5px] font-bold transition-colors focus-visible:bg-muted focus-visible:outline-none",
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              <entry.icon className="size-4" />
              {entry.label}
              {entry.key === "learning" && openGaps > 0 ? (
                <span
                  className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white tabular-nums"
                  aria-label={`${formatNumber(openGaps)} سؤال بلا جواب`}
                >
                  {formatNumber(openGaps)}
                </span>
              ) : null}
              {entry.key === "style" && styleDirty ? (
                <span className="size-2 rounded-full bg-amber-500" aria-label="تغييرات لم تُحفظ" />
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Every tab stays on the page: a half-written style or a test chat survives a look at
          another tab. */}
      <div
        role="tabpanel"
        id="assistant-panel-knowledge"
        aria-labelledby="assistant-tab-knowledge"
        hidden={tab !== "knowledge"}
      >
        <KnowledgeTab
          knowledge={knowledge.data}
          failed={knowledge.error}
          settings={data}
          canManage={canManage}
          onReload={changed}
          onKnowledge={knowledge.setData}
          onSettings={settings.setData}
          onQa={setQa}
          onView={setViewing}
        />
      </div>
      <div
        role="tabpanel"
        id="assistant-panel-style"
        aria-labelledby="assistant-tab-style"
        hidden={tab !== "style"}
      >
        {data ? (
          <StyleTab
            settings={data}
            canManage={canManage}
            onSaved={settings.setData}
            onDirty={setStyleDirty}
          />
        ) : (
          <div className="space-y-4">
            <SkeletonBlock className="h-64" />
            <SkeletonBlock className="h-40" />
          </div>
        )}
      </div>
      {/* Nothing half-written lives in this tab: it is read fresh each time it is opened. */}
      <div
        role="tabpanel"
        id="assistant-panel-messages"
        aria-labelledby="assistant-tab-messages"
        hidden={tab !== "messages"}
      >
        {tab === "messages" ? <MessagesTab canManage={canManage} /> : null}
      </div>
      <div
        role="tabpanel"
        id="assistant-panel-test"
        aria-labelledby="assistant-tab-test"
        hidden={tab !== "test"}
      >
        <SandboxTab
          assistantName={data?.assistantName ?? ""}
          canManage={canManage}
          aiAvailable={data?.aiAvailable !== false}
          onView={setViewing}
          onQa={setQa}
        />
      </div>
      <div
        role="tabpanel"
        id="assistant-panel-learning"
        aria-labelledby="assistant-tab-learning"
        hidden={tab !== "learning"}
      >
        <LearningTab
          gaps={gaps.data?.items ?? null}
          failed={gaps.error}
          learned={(knowledge.data?.items ?? []).filter((source) => source.learned)}
          canManage={canManage}
          onReload={() => void gaps.reload()}
          onGaps={(items) => gaps.setData({ items })}
          onQa={setQa}
          onView={setViewing}
        />
      </div>
      <div
        role="tabpanel"
        id="assistant-panel-results"
        aria-labelledby="assistant-tab-results"
        hidden={tab !== "results"}
      >
        {tab === "results" ? <ResultsTab onLearning={() => choose("learning")} /> : null}
      </div>

      {qa ? (
        <QaDialog
          draft={qa}
          onClose={() => setQa(null)}
          onSaved={() => {
            setQa(null)
            changed()
            void gaps.reload()
          }}
        />
      ) : null}
      {viewing ? (
        <SourceViewer key={viewing} id={viewing} onClose={() => setViewing(null)} />
      ) : null}
    </>
  )
}
