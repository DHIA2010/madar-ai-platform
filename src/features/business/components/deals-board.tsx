"use client"

import { useState } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, ThumbsDown, Trophy } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessDealListItem, CrmProvider, DealStep } from "../types/business.types"
import { BizDialog, Field } from "./biz-dialog"
import {
  CRM_NAME,
  DEAL_STEP_LABEL,
  DEAL_STEPS,
  formatMoney,
  formatNumber,
  SkeletonBlock,
  SourceIcon,
} from "./business-ui"

// The open deals side by side. In Madar's own CRM the columns are the flow's three steps and a
// deal is moved here. With an outside CRM connected the columns are that CRM's own open stages,
// by their own names and order, and a deal is moved there and shown here where it stands.

const MOST = 100
const NAMED_TONES = ["bg-sky-500", "bg-violet-500", "bg-amber-500", "bg-teal-500", "bg-pink-500"]
const TONE: Record<DealStep, string> = {
  qualification: "bg-sky-500",
  proposal: "bg-violet-500",
  negotiation: "bg-amber-500",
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
  const [moving, setMoving] = useState<string | null>(null)
  const [losing, setLosing] = useState<BusinessDealListItem | null>(null)
  const [reason, setReason] = useState("")

  async function change(
    deal: BusinessDealListItem,
    patch: { step?: DealStep; stage?: "won" | "lost"; lostReason?: string },
    done: string
  ) {
    setMoving(deal.id)
    try {
      await businessService.patchDeal(deal.id, patch)
      // Shown at once; the list behind catches up.
      open.setData((current) =>
        current
          ? {
              ...current,
              items: patch.stage
                ? current.items.filter((item) => item.id !== deal.id)
                : current.items.map((item) =>
                    item.id === deal.id ? { ...item, step: patch.step ?? item.step } : item
                  ),
            }
          : current
      )
      toast.success(done)
      onChanged()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setMoving(null)
    }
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
  if (!open.data) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        {DEAL_STEPS.map((step) => (
          <SkeletonBlock key={step} className="h-72 rounded-2xl" />
        ))}
      </div>
    )
  }

  const deals = open.data.items
  const total = open.data.pagination.total
  // The columns: that CRM's own open stages when it names any, else the flow's three steps.
  const named = outside !== null && stageNames.length > 0
  type Column = {
    key: string
    title: string
    tone: string
    // Its place among the flow's steps (none: a named stage, moved in that CRM).
    index: number | null
    deals: BusinessDealListItem[]
  }
  const columns: Column[] = named
    ? stageNames.map((name, place) => ({
        key: name,
        title: name,
        tone: NAMED_TONES[place % NAMED_TONES.length],
        index: null,
        deals: deals.filter((deal) => deal.stageLabel === name),
      }))
    : DEAL_STEPS.map((step, index) => ({
        key: step,
        title: DEAL_STEP_LABEL[step],
        tone: TONE[step],
        index,
        deals: deals.filter((deal) => (deal.step ?? "qualification") === step),
      }))
  if (named) {
    // A deal whose stage is none of those names (added in Madar, or a stage renamed since).
    const rest = deals.filter((deal) => !stageNames.includes(deal.stageLabel ?? ""))
    if (rest.length > 0) {
      columns.push({ key: "-rest", title: "أخرى", tone: "bg-slate-400", index: null, deals: rest })
    }
  }
  return (
    <>
      <div
        className="grid gap-4 overflow-x-auto pb-1"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(17rem, 1fr))` }}
      >
        {columns.map(({ key, title, tone, index, deals: column }) => {
          const sum = column.reduce((value, deal) => value + deal.amount, 0)
          return (
            <section
              key={key}
              className="flex min-h-64 flex-col rounded-2xl border border-border/70 bg-muted/30"
            >
              <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
                <span className="flex items-center gap-2 text-[13px] font-extrabold text-foreground">
                  <span className={cn("size-2 shrink-0 rounded-full", tone)} />
                  <span dir="auto">{title}</span>
                  <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-bold text-muted-foreground tabular-nums">
                    {formatNumber(column.length)}
                  </span>
                </span>
                <span className="text-xs font-bold text-muted-foreground tabular-nums">
                  {formatMoney(sum, "SAR")}
                </span>
              </header>
              <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
                {column.length === 0 ? (
                  <p className="m-auto px-4 py-8 text-center text-xs leading-6 text-muted-foreground">
                    لا صفقات في هذه المرحلة
                  </p>
                ) : null}
                {column.map((deal) => {
                  // A deal an outside CRM owns is moved there, not here.
                  const read = Boolean(outside && deal.origin === outside)
                  const editable = canManage && !read
                  const busy = moving === deal.id
                  return (
                    <article
                      key={deal.id}
                      className={cn(
                        "rounded-xl border border-border/70 bg-card p-3 shadow-xs transition-opacity",
                        busy && "opacity-60"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        {deal.leadId ? (
                          <Link
                            href={ROUTES.businessLead(deal.leadId)}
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
                      <p className="mt-2 text-[15px] font-extrabold text-foreground tabular-nums">
                        {formatMoney(deal.amount, "SAR")}
                      </p>
                      {read && outside && !named ? (
                        <p className="mt-2 truncate rounded-lg bg-muted px-2 py-1 text-[11px] font-semibold text-muted-foreground">
                          {CRM_NAME[outside]}
                          {deal.stageLabel ? ` · ${deal.stageLabel}` : ""}
                        </p>
                      ) : null}
                      {editable ? (
                        <div className="mt-2.5 flex items-center gap-1.5 border-t border-border/60 pt-2.5">
                          <button
                            type="button"
                            title="المرحلة السابقة"
                            aria-label="المرحلة السابقة"
                            disabled={busy || index === null || index === 0}
                            onClick={() =>
                              change(
                                deal,
                                { step: DEAL_STEPS[(index ?? 1) - 1] },
                                "أُعيدت الصفقة مرحلة"
                              )
                            }
                            className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronRight className="size-4" />
                          </button>
                          <button
                            type="button"
                            title="المرحلة التالية"
                            aria-label="المرحلة التالية"
                            disabled={busy || index === null || index === DEAL_STEPS.length - 1}
                            onClick={() =>
                              change(
                                deal,
                                { step: DEAL_STEPS[(index ?? 0) + 1] },
                                "تقدّمت الصفقة مرحلة"
                              )
                            }
                            className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                          >
                            <ChevronLeft className="size-4" />
                          </button>
                          <span className="flex-1" />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setReason("")
                              setLosing(deal)
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-bold text-rose-700 transition-colors hover:bg-rose-500/10 dark:text-rose-300"
                          >
                            <ThumbsDown className="size-3.5" />
                            خاسرة
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => change(deal, { stage: "won" }, "مبروك، صفقة مكسوبة")}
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
                await change(
                  losing,
                  { stage: "lost", lostReason: reason.trim() || undefined },
                  "أُغلقت الصفقة كخاسرة"
                )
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
    </>
  )
}
