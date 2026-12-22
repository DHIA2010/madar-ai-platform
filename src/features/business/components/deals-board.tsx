"use client"

import { type DragEvent, useState } from "react"
import Link from "next/link"
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Settings2,
  ThumbsDown,
  Trophy,
  Undo2,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessDealListItem, CrmProvider, PipelineStage } from "../types/business.types"
import { BizDialog, Field } from "./biz-dialog"
import { CRM_NAME, formatMoney, formatNumber, SkeletonBlock, SourceIcon } from "./business-ui"
import { confirmAction } from "./confirm"
import { STAGE_TONES, StagesDialog } from "./stages-dialog"

// The sales pipeline as a board: the open deals, each in its stage.
//
// In Madar's own CRM the columns are the company's own stages (it adds, renames, reorders and
// deletes them here), and a deal is moved by dragging its card to another column -- or onto
// "won", "lost" or "back to potential customers", which show while a card is being dragged. The
// arrows on a card do the same without dragging (a phone has no drag).
// With an outside CRM connected the columns are that CRM's own open stages, by their own names
// and order; a deal is moved there and shown here where it stands.

const MOST = 100
const TONES = STAGE_TONES

// How long a deal has been in the pipeline, in a word.
function age(openedAt: string) {
  const days = Math.max(0, Math.floor((Date.now() - new Date(openedAt).getTime()) / 86_400_000))
  if (days === 0) return "اليوم"
  if (days === 1) return "منذ يوم"
  if (days === 2) return "منذ يومين"
  return `منذ ${formatNumber(days)} ${days <= 10 ? "أيام" : "يومًا"}`
}

export function DealsBoard({
  canManage,
  // The outside CRM the company's deals are read from, if any.
  outside,
  // That CRM's own open stage names, in its order.
  stageNames = [],
  onChanged,
}: {
  canManage: boolean
  outside: CrmProvider | null
  stageNames?: string[]
  onChanged: () => void
}) {
  const open = useLoad(() => businessService.deals({ page: 1, pageSize: MOST, stage: "open" }), [])
  // The company's own stages: only Madar's own CRM has them.
  const own = useLoad(
    () => (outside ? Promise.resolve({ items: [] }) : businessService.pipelineStages()),
    [outside]
  )
  const [moving, setMoving] = useState<string | null>(null)
  const [losing, setLosing] = useState<BusinessDealListItem | null>(null)
  const [reason, setReason] = useState("")
  const [editing, setEditing] = useState<BusinessDealListItem | null>(null)
  const [draft, setDraft] = useState({ title: "", amount: "" })
  const [arranging, setArranging] = useState(false)
  // The card being dragged, and the column or drop place it is over.
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)

  const patchShown = (id: string, change: Partial<BusinessDealListItem> | null) =>
    open.setData((current) =>
      current
        ? {
            ...current,
            items:
              change === null
                ? current.items.filter((item) => item.id !== id)
                : current.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
          }
        : current
    )

  async function run(dealId: string, work: () => Promise<unknown>, done: string) {
    setMoving(dealId)
    try {
      await work()
      toast.success(done)
      onChanged()
      return true
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
      void open.reload()
      return false
    } finally {
      setMoving(null)
    }
  }

  // Shown at once, then saved; a failed save reloads what is really there.
  function toStage(deal: BusinessDealListItem, stage: PipelineStage) {
    if (deal.stageLabel === stage.name) return
    patchShown(deal.id, { stageLabel: stage.name, step: stage.step })
    void run(
      deal.id,
      () => businessService.patchDeal(deal.id, { stageId: stage.id }),
      `انتقلت الصفقة إلى «${stage.name}»`
    )
  }
  function win(deal: BusinessDealListItem) {
    patchShown(deal.id, null)
    void run(
      deal.id,
      () => businessService.patchDeal(deal.id, { stage: "won" }),
      "مبروك، صفقة مكسوبة"
    )
  }
  async function giveBack(deal: BusinessDealListItem) {
    const sure = await confirmAction({
      title: "إعادة إلى العملاء المحتملين؟",
      description:
        "تخرج هذه الصفقة من مسار المبيعات وتُحذف، ويعود صاحبها عميلًا محتملًا (مؤهل تسويقيًا) بكل ما كُتب عليه. يمكن نقله إلى المسار مرة أخرى متى جهز.",
      confirmLabel: "إعادة إلى العملاء المحتملين",
    })
    if (!sure) return
    patchShown(deal.id, null)
    void run(deal.id, () => businessService.returnDeal(deal.id), "عاد إلى العملاء المحتملين")
  }

  if (open.error && !open.data) {
    return (
      <p className="py-14 text-center text-sm text-muted-foreground">
        تعذّر التحميل.{" "}
        <button className="font-bold text-primary" onClick={() => void open.reload()}>
          إعادة المحاولة
        </button>
      </p>
    )
  }
  if (!open.data || (!outside && !own.data)) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <SkeletonBlock key={index} className="h-72 rounded-2xl" />
        ))}
      </div>
    )
  }

  const deals = open.data.items
  const total = open.data.pagination.total
  const stages = own.data?.items ?? []
  // With an outside CRM: that CRM's own open stages, read-only.
  const named = outside !== null
  type Column = {
    key: string
    title: string
    tone: string
    // The company's own stage this column is (none: an outside CRM's stage).
    stage: PipelineStage | null
    deals: BusinessDealListItem[]
  }
  let columns: Column[]
  if (named) {
    columns = stageNames.map((name, place) => ({
      key: name,
      title: name,
      tone: TONES[place % TONES.length],
      stage: null,
      deals: deals.filter((deal) => deal.stageLabel === name),
    }))
    // A deal whose stage is none of those names (a stage renamed there since).
    const rest = deals.filter((deal) => !stageNames.includes(deal.stageLabel ?? ""))
    if (rest.length > 0 || columns.length === 0) {
      columns.push({ key: "-rest", title: "أخرى", tone: "bg-slate-400", stage: null, deals: rest })
    }
  } else {
    const known = new Set(stages.map((stage) => stage.name))
    columns = stages.map((stage, place) => ({
      key: stage.id,
      title: stage.name,
      tone: TONES[place % TONES.length],
      stage,
      // A deal with no stage of the company's (read from a file, or its stage deleted since)
      // stands in the first stage of the step it is at, else in the first stage.
      deals: deals.filter((deal) => {
        if (known.has(deal.stageLabel ?? "")) return deal.stageLabel === stage.name
        const fallback = stages.findIndex((entry) => entry.step === deal.step)
        return place === Math.max(0, fallback)
      }),
    }))
  }
  const counts = Object.fromEntries(
    columns.filter((column) => column.stage).map((column) => [column.key, column.deals.length])
  )
  const dragged = dragging ? (deals.find((deal) => deal.id === dragging) ?? null) : null
  const zone = (key: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragged) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "move"
      if (over !== key) setOver(key)
    },
    onDragLeave: () => setOver((current) => (current === key ? null : current)),
  })
  const endDrag = () => {
    setDragging(null)
    setOver(null)
  }

  return (
    <>
      {!named && canManage ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            اسحبوا الصفقة إلى المرحلة التي وصلت إليها، أو استخدموا الأسهم في بطاقتها.
          </p>
          <AppButton
            size="sm"
            variant="outline"
            icon={<Settings2 />}
            onClick={() => setArranging(true)}
          >
            تعديل المراحل
          </AppButton>
        </div>
      ) : null}

      <div
        className="grid gap-4 overflow-x-auto pb-1"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(17.5rem, 1fr))` }}
      >
        {columns.map(({ key, title, tone, stage, deals: column }, place) => {
          const sum = column.reduce((value, deal) => value + deal.amount, 0)
          const target = stage !== null && dragged !== null
          return (
            <section
              key={key}
              {...(stage ? zone(key) : {})}
              onDrop={(event) => {
                if (!stage || !dragged) return
                event.preventDefault()
                toStage(dragged, stage)
                endDrag()
              }}
              className={cn(
                "flex min-h-72 flex-col rounded-2xl border bg-muted/30 transition-colors",
                target && over === key
                  ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                  : "border-border/70"
              )}
            >
              <header className="px-4 pb-2 pt-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2 text-[13px] font-extrabold text-foreground">
                    <span className={cn("size-2 shrink-0 rounded-full", tone)} />
                    <span className="truncate" dir="auto">
                      {title}
                    </span>
                    <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-bold text-muted-foreground tabular-nums">
                      {formatNumber(column.length)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-bold text-muted-foreground tabular-nums">
                    {formatMoney(sum, "SAR")}
                  </span>
                </div>
                <div className={cn("mt-2.5 h-1 rounded-full opacity-70", tone)} />
              </header>
              <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
                {column.length === 0 ? (
                  <p className="m-auto px-4 py-8 text-center text-xs leading-6 text-muted-foreground">
                    {target ? "أفلتوا الصفقة هنا" : "لا صفقات في هذه المرحلة"}
                  </p>
                ) : null}
                {column.map((deal) => {
                  // A deal an outside CRM owns is moved there, not here.
                  const read = Boolean(outside && deal.origin === outside)
                  const editable = canManage && !read && !named
                  const busy = moving === deal.id
                  // Only a deal made in Madar goes back to the potential customers.
                  const returnable = deal.origin === "manual" && deal.leadId !== null
                  return (
                    <article
                      key={deal.id}
                      draggable={editable && !busy}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move"
                        event.dataTransfer.setData("text/plain", deal.id)
                        setDragging(deal.id)
                      }}
                      onDragEnd={endDrag}
                      className={cn(
                        "rounded-xl border border-border/70 bg-card p-3 shadow-xs transition",
                        editable && "cursor-grab hover:border-primary/40 hover:shadow-sm",
                        busy && "opacity-60",
                        dragging === deal.id && "opacity-40"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        {deal.leadId ? (
                          <Link
                            href={ROUTES.businessLead(deal.leadId)}
                            draggable={false}
                            className="min-w-0 text-[13px] font-bold leading-5 text-foreground hover:text-primary hover:underline"
                            dir="auto"
                          >
                            {deal.title}
                          </Link>
                        ) : (
                          <p
                            className="min-w-0 text-[13px] font-bold leading-5 text-foreground"
                            dir="auto"
                          >
                            {deal.title}
                          </p>
                        )}
                        {deal.platform ? (
                          <SourceIcon platform={deal.platform} className="size-5 shrink-0" />
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground" dir="auto">
                        {deal.leadName || deal.company || "—"}
                        {deal.owner ? ` · ${deal.owner}` : ""}
                      </p>
                      <div className="mt-2 flex items-end justify-between gap-2">
                        <p className="text-[15px] font-extrabold text-foreground tabular-nums">
                          {formatMoney(deal.amount, "SAR")}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{age(deal.openedAt)}</p>
                      </div>
                      {read && outside && !named ? (
                        <p className="mt-2 truncate rounded-lg bg-muted px-2 py-1 text-[11px] font-semibold text-muted-foreground">
                          {CRM_NAME[outside]}
                          {deal.stageLabel ? ` · ${deal.stageLabel}` : ""}
                        </p>
                      ) : null}
                      {editable ? (
                        <div className="mt-2.5 flex items-center gap-1 border-t border-border/60 pt-2.5">
                          <button
                            type="button"
                            title="المرحلة السابقة"
                            aria-label="المرحلة السابقة"
                            disabled={busy || place === 0}
                            onClick={() => {
                              const previous = columns[place - 1]?.stage
                              if (previous) toStage(deal, previous)
                            }}
                            className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronRight className="size-4" />
                          </button>
                          <button
                            type="button"
                            title="المرحلة التالية"
                            aria-label="المرحلة التالية"
                            disabled={busy || place === columns.length - 1}
                            onClick={() => {
                              const next = columns[place + 1]?.stage
                              if (next) toStage(deal, next)
                            }}
                            className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronLeft className="size-4" />
                          </button>
                          <span className="flex-1" />
                          {returnable ? (
                            <button
                              type="button"
                              title="إعادة إلى العملاء المحتملين"
                              aria-label="إعادة إلى العملاء المحتملين"
                              disabled={busy}
                              onClick={() => void giveBack(deal)}
                              className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted"
                            >
                              <Undo2 className="size-3.5" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            title="تعديل الاسم والمبلغ"
                            aria-label="تعديل الصفقة"
                            disabled={busy}
                            onClick={() => {
                              setDraft({ title: deal.title, amount: String(deal.amount || "") })
                              setEditing(deal)
                            }}
                            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            title="خاسرة"
                            aria-label="إغلاق كخاسرة"
                            disabled={busy}
                            onClick={() => {
                              setReason("")
                              setLosing(deal)
                            }}
                            className="flex size-7 items-center justify-center rounded-lg text-rose-700 transition-colors hover:bg-rose-500/10 dark:text-rose-300"
                          >
                            <ThumbsDown className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => win(deal)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11.5px] font-bold text-white transition-colors hover:bg-emerald-700"
                          >
                            <Trophy className="size-3.5" />
                            مكسوبة
                          </button>
                        </div>
                      ) : null}
                    </article>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>

      {/* Where a dragged card can also go: shown only while one is being dragged. */}
      {dragged ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex flex-wrap justify-center gap-2 rounded-2xl border border-border bg-card/95 p-2 shadow-2xl backdrop-blur">
            {(
              [
                ...(dragged.origin === "manual" && dragged.leadId
                  ? ([
                      [
                        "-back",
                        "إعادة إلى العملاء المحتملين",
                        Undo2,
                        "border-border text-foreground",
                      ],
                    ] as const)
                  : []),
                ["-lost", "خاسرة", ThumbsDown, "border-rose-300 text-rose-700 dark:text-rose-300"],
                [
                  "-won",
                  "مكسوبة",
                  Trophy,
                  "border-emerald-300 text-emerald-700 dark:text-emerald-300",
                ],
              ] as const
            ).map(([key, label, Icon, tone]) => (
              <div
                key={key}
                {...zone(key)}
                onDrop={(event) => {
                  event.preventDefault()
                  const deal = dragged
                  endDrag()
                  if (key === "-won") win(deal)
                  else if (key === "-lost") {
                    setReason("")
                    setLosing(deal)
                  } else void giveBack(deal)
                }}
                className={cn(
                  "flex items-center gap-2 rounded-xl border-2 border-dashed px-5 py-3 text-[13px] font-extrabold transition-colors",
                  tone,
                  over === key && "border-solid bg-muted"
                )}
              >
                <Icon className="size-4" />
                {label}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {total > deals.length ? (
        <p className="text-center text-xs text-muted-foreground">
          تُعرض أحدث {formatNumber(deals.length)} صفقة مفتوحة من {formatNumber(total)}. الباقي في
          القائمة.
        </p>
      ) : null}

      <BizDialog
        open={losing !== null}
        onClose={() => setLosing(null)}
        size="md"
        icon={<ThumbsDown />}
        title="إغلاق الصفقة كخاسرة"
        description="سبب الخسارة يظهر في تحليل فريق المبيعات، فيُعرف أين تضيع الصفقات."
        footer={
          <>
            <AppButton variant="outline" onClick={() => setLosing(null)}>
              إلغاء
            </AppButton>
            <AppButton
              loading={moving !== null}
              onClick={async () => {
                if (!losing) return
                const deal = losing
                const done = await run(
                  deal.id,
                  () =>
                    businessService.patchDeal(deal.id, {
                      stage: "lost",
                      lostReason: reason.trim() || undefined,
                    }),
                  "أُغلقت الصفقة كخاسرة"
                )
                if (done) patchShown(deal.id, null)
                setLosing(null)
              }}
            >
              إغلاق كخاسرة
            </AppButton>
          </>
        }
      >
        <Field label="سبب الخسارة (اختياري)">
          <AppInput
            value={reason}
            maxLength={200}
            placeholder="مثال: السعر، اختار منافسًا، لا ميزانية"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
      </BizDialog>

      <BizDialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        size="md"
        icon={<Pencil />}
        title="تعديل الصفقة"
        footer={
          <>
            <AppButton variant="outline" onClick={() => setEditing(null)}>
              إلغاء
            </AppButton>
            <AppButton
              loading={moving !== null}
              disabled={!draft.title.trim()}
              onClick={async () => {
                if (!editing) return
                const deal = editing
                const title = draft.title.trim()
                const amount = Math.max(0, Number(draft.amount) || 0)
                const done = await run(
                  deal.id,
                  () => businessService.patchDeal(deal.id, { title, amount }),
                  "حُفظت الصفقة"
                )
                if (done) patchShown(deal.id, { title, amount })
                setEditing(null)
              }}
            >
              حفظ
            </AppButton>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="اسم الصفقة">
            <AppInput
              value={draft.title}
              maxLength={200}
              onChange={(event) =>
                setDraft((current) => ({ ...current, title: event.target.value }))
              }
            />
          </Field>
          <Field label="قيمة الصفقة (ر.س)">
            <AppInput
              value={draft.amount}
              inputMode="decimal"
              dir="ltr"
              placeholder="0"
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  amount: event.target.value.replace(/[^\d.]/g, ""),
                }))
              }
            />
          </Field>
        </div>
      </BizDialog>

      {arranging ? (
        <StagesDialog
          open
          title="مراحل مسار المبيعات"
          description="رتّبوا المراحل كما تبيعون أنتم. اسحبوا المرحلة لتغيير ترتيبها."
          noun="صفقة مفتوحة"
          save={businessService.savePipelineStages}
          stages={stages}
          counts={counts}
          onClose={() => setArranging(false)}
          onSaved={(saved) => {
            own.setData({ items: saved })
            void open.reload()
            onChanged()
          }}
        />
      ) : null}
    </>
  )
}
