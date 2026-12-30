"use client"

// المساعد الذكي ← المعرفة: what the assistant answers from. The store adds its website, its
// files, notes and ready answers; each is shown with how its reading went and exactly what was
// read of it.

import { type DragEvent, type ReactNode, useRef, useState } from "react"
import {
  BookOpenText,
  ChevronDown,
  Eye,
  FileUp,
  Globe,
  GraduationCap,
  Loader2,
  type LucideIcon,
  MessageCircleQuestion,
  MoreVertical,
  NotebookPen,
  Pencil,
  RefreshCw,
  Trash2,
  UploadCloud,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import {
  AppButton,
  AppDropdownMenu,
  AppDropdownMenuContent,
  AppDropdownMenuItem,
  AppDropdownMenuSeparator,
  AppDropdownMenuTrigger,
  AppInput,
  AppSwitch,
  AppTextarea,
} from "@/components/app"

import { useChatEdition } from "../services/chat-edition"
import {
  assistantErrorWord,
  KNOWLEDGE_ACCEPT,
  noteBody,
  readKnowledgeFile,
  settingsInput,
  wordsOfChars,
} from "../services/knowledge"
import type {
  InboxSettings,
  KnowledgeKind,
  KnowledgeList,
  KnowledgeSource,
  KnowledgeSourceDetail,
} from "../types/business.types"
import { KIND, KindIcon, type QaDraft, sizeOf, StatusChip } from "./assistant-kit"
import { BizDialog, Field } from "./biz-dialog"
import { formatNumber, Panel, SkeletonBlock } from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"

function WebsiteDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { api } = useChatEdition()
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const ready = url.trim().length >= 3

  async function add() {
    if (!ready) return
    setBusy(true)
    try {
      await api.addKnowledgeWebsite(url.trim())
      toast.success("بدأ المساعد قراءة الموقع. تظهر الصفحات هنا خلال دقائق.")
      onAdded()
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّرت إضافة الموقع. حاول مرة أخرى."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open
      onClose={onClose}
      size="md"
      icon={<Globe />}
      title="إضافة موقع إلكتروني"
      description="يقرأ المساعد صفحات موقعكم (حتى 25 صفحة): من نحن، الأسئلة الشائعة، سياسة الشحن والاسترجاع وغيرها."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose} disabled={busy}>
            إلغاء
          </AppButton>
          <AppButton onClick={() => void add()} loading={busy} disabled={!ready}>
            قراءة الموقع
          </AppButton>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <Field
          label="عنوان الموقع"
          hint="ضعوا رابط الصفحة الرئيسية، أو صفحة بعينها مثل صفحة الأسئلة الشائعة."
        >
          <AppInput
            dir="ltr"
            autoFocus
            value={url}
            maxLength={500}
            inputMode="url"
            placeholder="https://example.com"
            aria-label="عنوان الموقع"
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>
      </form>
    </BizDialog>
  )
}

// A note: new, or a saved one being changed.
function NoteDialog({
  source,
  onClose,
  onSaved,
}: {
  source: KnowledgeSourceDetail | null
  onClose: () => void
  onSaved: () => void
}) {
  const { api } = useChatEdition()
  const [title, setTitle] = useState(source?.title ?? "")
  const [body, setBody] = useState(source ? noteBody(source.title, source.passages) : "")
  const [busy, setBusy] = useState(false)
  const ready = title.trim().length >= 1 && body.trim().length >= 1

  async function save() {
    if (!ready) return
    setBusy(true)
    try {
      const input = { title: title.trim(), body: body.trim() }
      if (source) await api.patchKnowledge(source.id, input)
      else await api.addKnowledgeText(input)
      toast.success("حُفظ النص. المساعد يجيب منه من الآن.")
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
      icon={<NotebookPen />}
      title={source ? "تعديل النص" : "نص أو ملاحظة"}
      description="أي معلومة تريدون أن يعرفها المساعد: سياسة الاسترجاع، أوقات العمل، عرض هذا الأسبوع."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose} disabled={busy}>
            إلغاء
          </AppButton>
          <AppButton onClick={() => void save()} loading={busy} disabled={!ready}>
            حفظ
          </AppButton>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="العنوان">
          <AppInput
            value={title}
            maxLength={200}
            dir="auto"
            autoFocus={!source}
            placeholder="مثال: سياسة الاستبدال والاسترجاع"
            aria-label="العنوان"
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field
          label="النص"
          hint={`${formatNumber(body.length)} / ${formatNumber(60_000)} حرف. سطر يبدأ بـ ## يصير عنوانًا فرعيًا.`}
        >
          <AppTextarea
            rows={10}
            value={body}
            maxLength={60_000}
            dir="auto"
            placeholder="اكتبوا أو الصقوا النص هنا."
            aria-label="النص"
            className="leading-6"
            onChange={(event) => setBody(event.target.value)}
          />
        </Field>
      </div>
    </BizDialog>
  )
}

function AddCard({
  icon: Icon,
  tone,
  title,
  hint,
  busy = false,
  onClick,
}: {
  icon: LucideIcon
  tone: string
  title: string
  hint: ReactNode
  busy?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="group flex min-h-[7.5rem] flex-col items-start gap-3 rounded-2xl border border-border/70 bg-card p-4 text-start shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus-visible:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:opacity-70"
    >
      <span className={cn("flex size-11 items-center justify-center rounded-xl", tone)}>
        {busy ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-5" />}
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-extrabold text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{hint}</span>
      </span>
    </button>
  )
}

function SourceRow({
  source,
  canManage,
  busy,
  onToggle,
  onView,
  onEdit,
  onRefresh,
  onRemove,
}: {
  source: KnowledgeSource
  canManage: boolean
  busy: boolean
  onToggle: (enabled: boolean) => void
  onView: () => void
  onEdit: () => void
  onRefresh: () => void
  onRemove: () => void
}) {
  const under =
    source.kind === "website" ? source.url : source.kind === "file" ? source.fileName : null
  const editable = source.kind === "text" || source.kind === "qa"
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 transition-colors hover:bg-muted/30",
        !source.enabled && "opacity-70"
      )}
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <KindIcon kind={source.kind} fileName={source.fileName} />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onView}
            className="block max-w-full truncate text-start text-[13.5px] font-bold text-foreground hover:text-primary hover:underline"
            dir="auto"
            title={source.title}
          >
            {source.title}
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{KIND[source.kind].word}</span>
            {under && under !== source.title ? (
              <span className="max-w-[18rem] truncate" dir="ltr">
                {under}
              </span>
            ) : null}
            {source.status === "ready" ? (
              <span className="tabular-nums">· {sizeOf(source)}</span>
            ) : null}
          </p>
          {source.detail ? (
            <p
              className={cn(
                "mt-1 text-xs leading-5",
                source.status === "failed"
                  ? "text-rose-600 dark:text-rose-300"
                  : "text-amber-700 dark:text-amber-300"
              )}
            >
              {source.detail}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {source.learned ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-violet-500/10 px-2.5 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
            <GraduationCap className="size-3" />
            تعلّمه من محادثة
          </span>
        ) : null}
        <StatusChip status={source.status} />
        <AppSwitch
          checked={source.enabled}
          disabled={!canManage || busy}
          onCheckedChange={onToggle}
          aria-label={source.enabled ? `إيقاف «${source.title}»` : `تشغيل «${source.title}»`}
          title={source.enabled ? "المساعد يجيب من هذا المصدر" : "المساعد لا يقرأ هذا المصدر"}
        />
        {/* Not modal: its items open a window, and a modal menu closing under a window leaves the
            page ignoring every click until it is reloaded. */}
        <AppDropdownMenu dir="rtl" modal={false}>
          <AppDropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`خيارات «${source.title}»`}
              className="flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20"
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <MoreVertical className="size-4" />
              )}
            </button>
          </AppDropdownMenuTrigger>
          <AppDropdownMenuContent align="end" className="biz-area min-w-44">
            <AppDropdownMenuItem onSelect={onView}>
              <Eye />
              عرض ما قُرئ
            </AppDropdownMenuItem>
            {canManage && editable ? (
              <AppDropdownMenuItem onSelect={onEdit}>
                <Pencil />
                تعديل
              </AppDropdownMenuItem>
            ) : null}
            {canManage && source.kind === "website" && source.status !== "reading" ? (
              <AppDropdownMenuItem onSelect={onRefresh}>
                <RefreshCw />
                إعادة القراءة
              </AppDropdownMenuItem>
            ) : null}
            {canManage ? (
              <>
                <AppDropdownMenuSeparator />
                <AppDropdownMenuItem
                  className="text-rose-600 focus:bg-rose-500/10 focus:text-rose-600"
                  onSelect={onRemove}
                >
                  <Trash2 />
                  حذف
                </AppDropdownMenuItem>
              </>
            ) : null}
          </AppDropdownMenuContent>
        </AppDropdownMenu>
      </div>
    </li>
  )
}

// The free text the old settings had: still read by the assistant, still editable here.
function BasicInfoCard({
  settings,
  canManage,
  onSaved,
}: {
  settings: InboxSettings
  canManage: boolean
  onSaved: (next: InboxSettings) => void
}) {
  const { api } = useChatEdition()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(settings.businessInfo)
  const [busy, setBusy] = useState(false)
  const changed = text.trim() !== settings.businessInfo.trim()

  async function save() {
    setBusy(true)
    try {
      const next = await api.saveInboxSettings({
        ...settingsInput(settings),
        businessInfo: text.trim(),
      })
      onSaved(next)
      setText(next.businessInfo)
      toast.success("حُفظت المعلومات الأساسية")
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر الحفظ. حاول مرة أخرى."))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-border/70 bg-card shadow-xs">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="assistant-basic-info"
        onClick={() => setOpen((now) => !now)}
        className="flex w-full items-center gap-3 rounded-2xl px-5 py-4 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <BookOpenText className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-bold text-foreground">معلومات أساسية مكتوبة</span>
          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
            {settings.businessInfo.trim()
              ? `≈ ${formatNumber(wordsOfChars(settings.businessInfo.trim().length))} كلمة كتبتموها من قبل. يقرؤها المساعد مع كل المصادر.`
              : "نبذة قصيرة عن المتجر يقرؤها المساعد دائمًا: من أنتم، أوقات العمل، طرق الدفع."}
            {changed ? <b className="text-amber-600"> · تغييرات لم تُحفظ</b> : null}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open ? (
        <div id="assistant-basic-info" className="space-y-3 border-t border-border/70 px-5 py-4">
          <AppTextarea
            rows={9}
            value={text}
            maxLength={12_000}
            dir="auto"
            disabled={!canManage}
            aria-label="معلومات أساسية مكتوبة"
            className="leading-6"
            placeholder={
              "اكتبوا ما يسأل عنه العملاء عادة:\n- من أنتم وماذا تقدمون أو تبيعون\n- مدة التوصيل وتكلفته\n- أوقات العمل والعنوان وطرق الدفع\n- سياسة الاستبدال والاسترجاع\n(الطلبات والمنتجات والمواعيد يقرؤها المساعد بنفسه من مدار)"
            }
            onChange={(event) => setText(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatNumber(text.length)} / {formatNumber(12_000)} حرف
            </span>
            {canManage ? (
              <AppButton size="sm" onClick={() => void save()} loading={busy} disabled={!changed}>
                حفظ المعلومات
              </AppButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

type KindFilter = KnowledgeKind | "all"
const KIND_ORDER: KnowledgeKind[] = ["website", "file", "text", "qa"]

export function KnowledgeTab({
  knowledge,
  failed,
  settings,
  canManage,
  onReload,
  onKnowledge,
  onSettings,
  onQa,
  onView,
}: {
  knowledge: KnowledgeList | null
  failed: boolean
  settings: InboxSettings | null
  canManage: boolean
  // Something was added or changed: the list (and whether the assistant has knowledge) again.
  onReload: () => void
  onKnowledge: (next: KnowledgeList) => void
  onSettings: (next: InboxSettings) => void
  onQa: (draft: QaDraft) => void
  onView: (id: string) => void
}) {
  const { api } = useChatEdition()
  const picker = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<KindFilter>("all")
  const [addingSite, setAddingSite] = useState(false)
  // undefined: closed. null: a new note.
  const [note, setNote] = useState<KnowledgeSourceDetail | null | undefined>(undefined)
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const pdf = knowledge?.pdf !== false
  const items = knowledge?.items ?? []
  const shown = filter === "all" ? items : items.filter((source) => source.kind === filter)

  async function upload(files: File[]) {
    if (!canManage || files.length === 0 || uploading) return
    setUploading(true)
    let added = 0
    for (const file of files) {
      try {
        const sent = await api.addKnowledgeFile(await readKnowledgeFile(file, { pdf }))
        added += 1
        toast.success(
          sent.status === "reading"
            ? `بدأ المساعد قراءة «${file.name}»`
            : `أُضيف «${file.name}» إلى معرفة المساعد`
        )
      } catch (error) {
        toast.error(
          `${file.name}: ${assistantErrorWord(error, "تعذّرت إضافة الملف. حاول مرة أخرى.")}`
        )
      }
    }
    setUploading(false)
    if (added > 0) onReload()
  }

  async function act(source: KnowledgeSource, work: () => Promise<unknown>, failedWord: string) {
    setBusyId(source.id)
    try {
      await work()
    } catch (error) {
      toast.error(assistantErrorWord(error, failedWord))
    } finally {
      setBusyId(null)
    }
  }

  const toggle = (source: KnowledgeSource, enabled: boolean) =>
    act(
      source,
      async () => {
        await api.patchKnowledge(source.id, { enabled })
        onReload()
      },
      "تعذّر التغيير. حاول مرة أخرى."
    )
  const edit = (source: KnowledgeSource) =>
    act(
      source,
      async () => {
        const detail = await api.knowledgeSource(source.id)
        if (detail.kind === "qa") {
          onQa({
            sourceId: detail.id,
            question: detail.title,
            answer: detail.passages.map((passage) => passage.body).join("\n\n"),
          })
        } else {
          setNote(detail)
        }
      },
      "تعذّر فتح المصدر. حاول مرة أخرى."
    )
  const refresh = (source: KnowledgeSource) =>
    act(
      source,
      async () => {
        await api.refreshKnowledge(source.id)
        toast.success("بدأ المساعد قراءة الموقع من جديد")
        onReload()
      },
      "تعذّرت إعادة القراءة. حاول مرة أخرى."
    )
  async function remove(source: KnowledgeSource) {
    const sure = await confirmAction({
      title: `حذف «${source.title}»؟`,
      description: "لن يجيب المساعد من هذا المصدر بعد الحذف. لا يمكن التراجع.",
      confirmLabel: "حذف",
      danger: true,
    })
    if (!sure) return
    await act(
      source,
      async () => {
        onKnowledge(await api.deleteKnowledge(source.id))
        toast.success("حُذف المصدر")
        onReload()
      },
      "تعذّر الحذف. حاول مرة أخرى."
    )
  }

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files")
  const used = knowledge ? Math.min(1, knowledge.chars / Math.max(1, knowledge.maxChars)) : 0

  return (
    <div
      className="relative space-y-5"
      onDragOver={(event) => {
        if (!canManage || !hasFiles(event)) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(event) => {
        if (!canManage || !hasFiles(event)) return
        event.preventDefault()
        setDragging(false)
        void upload(Array.from(event.dataTransfer.files))
      }}
    >
      {dragging ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-start justify-center rounded-2xl border-2 border-dashed border-primary bg-primary/[0.06] pt-16 backdrop-blur-[1px]">
          <p className="flex items-center gap-2 rounded-full bg-card px-4 py-2 text-sm font-bold text-primary shadow-md">
            <UploadCloud className="size-4" />
            أفلتوا الملف هنا ليقرأه المساعد
          </p>
        </div>
      ) : null}

      {canManage ? (
        <section aria-label="إضافة مصدر معرفة">
          <h2 className="mb-3 text-[15px] font-bold text-foreground">ماذا تريدون أن يتعلّم؟</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <AddCard
              icon={Globe}
              tone={KIND.website.tone}
              title="موقع إلكتروني"
              hint="رابط متجركم أو موقعكم، ويقرأ المساعد صفحاته."
              onClick={() => setAddingSite(true)}
            />
            <AddCard
              icon={FileUp}
              tone={KIND.file.tone}
              title={pdf ? "ملف PDF أو Excel" : "ملف Excel أو CSV"}
              busy={uploading}
              hint={
                uploading ? (
                  "جارٍ قراءة الملف…"
                ) : pdf ? (
                  "كتالوج، قائمة أسعار، سياسة. أو اسحبوا الملف إلى الصفحة."
                ) : (
                  <>
                    قائمة أسعار أو جدول. <b>قراءة PDF غير متاحة حاليًا</b>، فالصقوا نصه كملاحظة.
                  </>
                )
              }
              onClick={() => picker.current?.click()}
            />
            <AddCard
              icon={NotebookPen}
              tone={KIND.text.tone}
              title="نص أو ملاحظة"
              hint="اكتبوا أو الصقوا أي معلومة: سياسة، عرض، تنبيه."
              onClick={() => setNote(null)}
            />
            <AddCard
              icon={MessageCircleQuestion}
              tone={KIND.qa.tone}
              title="سؤال وجواب"
              hint="سؤال يتكرر من العملاء، والجواب كما تريدونه."
              onClick={() => onQa({ question: "", answer: "" })}
            />
          </div>
          <input
            ref={picker}
            type="file"
            multiple
            accept={pdf ? KNOWLEDGE_ACCEPT : KNOWLEDGE_ACCEPT.replace(".pdf,", "")}
            className="hidden"
            aria-label="اختيار ملف"
            onChange={(event) => {
              void upload(Array.from(event.target.files ?? []))
              event.target.value = ""
            }}
          />
        </section>
      ) : null}

      <Panel bodyClassName="p-0">
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 pt-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-foreground">مصادر المعرفة</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              المساعد يجيب من المصادر الجاهزة والمفعّلة فقط.
            </p>
          </div>
          {knowledge ? (
            <div className="w-full max-w-xs">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>المساحة المستخدمة</span>
                <span className="font-semibold text-foreground tabular-nums">
                  ≈ {formatNumber(wordsOfChars(knowledge.chars))} من{" "}
                  {formatNumber(wordsOfChars(knowledge.maxChars))} كلمة
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="المساحة المستخدمة من معرفة المساعد"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(used * 100)}
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    used >= 1 ? "bg-rose-500" : used >= 0.8 ? "bg-amber-500" : "bg-primary"
                  )}
                  style={{ width: `${Math.max(used * 100, knowledge.chars > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
          ) : null}
        </header>

        {items.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-5 pt-4">
            <Chip active={filter === "all"} onClick={() => setFilter("all")}>
              الكل ({formatNumber(items.length)})
            </Chip>
            {KIND_ORDER.map((kind) => {
              const count = items.filter((source) => source.kind === kind).length
              return count > 0 || filter === kind ? (
                <Chip key={kind} active={filter === kind} onClick={() => setFilter(kind)}>
                  {KIND[kind].many} ({formatNumber(count)})
                </Chip>
              ) : null
            })}
          </div>
        ) : null}

        {failed && !knowledge ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            تعذّر تحميل المصادر.{" "}
            <button type="button" className="font-bold text-primary" onClick={onReload}>
              إعادة المحاولة
            </button>
          </p>
        ) : !knowledge ? (
          <div className="space-y-2 p-5">
            {[0, 1, 2].map((index) => (
              <SkeletonBlock key={index} className="h-16 rounded-xl" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <GraduationCap className="size-7" />
            </span>
            <p className="text-base font-extrabold text-foreground">لم يتعلّم المساعد شيئًا بعد</p>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              المساعد يجيب عملاءكم من مصادركم فقط ولا يخترع جوابًا، فكلما عرف أكثر قلّ ما يحوّله
              لموظف.{" "}
              {canManage
                ? "ابدؤوا من البطاقات أعلاه: رابط موقعكم يكفي كبداية."
                : "يضيف المصادر من يملك صلاحية إدارة المحادثات."}
            </p>
          </div>
        ) : shown.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            لا مصادر من هذا النوع بعد.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border/60 border-t border-border/60">
            {shown.map((source) => (
              <SourceRow
                key={source.id}
                source={source}
                canManage={canManage}
                busy={busyId === source.id}
                onToggle={(enabled) => void toggle(source, enabled)}
                onView={() => onView(source.id)}
                onEdit={() => void edit(source)}
                onRefresh={() => void refresh(source)}
                onRemove={() => void remove(source)}
              />
            ))}
          </ul>
        )}
      </Panel>

      {settings ? (
        <BasicInfoCard settings={settings} canManage={canManage} onSaved={onSettings} />
      ) : null}

      {addingSite ? (
        <WebsiteDialog
          onClose={() => setAddingSite(false)}
          onAdded={() => {
            setAddingSite(false)
            onReload()
          }}
        />
      ) : null}
      {note !== undefined ? (
        <NoteDialog
          key={note?.id ?? "new"}
          source={note}
          onClose={() => setNote(undefined)}
          onSaved={() => {
            setNote(undefined)
            onReload()
          }}
        />
      ) : null}
    </div>
  )
}
