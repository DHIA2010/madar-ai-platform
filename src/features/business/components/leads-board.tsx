"use client"

// The potential customers as a board: everyone still before sales, each on a card.
//
// The columns are what the board is grouped by. By stage (the company's own stages, in its
// order) a card is dragged from one stage to the next; by salesperson, dragging hands the person
// to someone else. By source, campaign or week the board is for looking, not moving. While a
// card is in hand two more places show at the foot of the screen: "to the sales pipeline" and
// "not qualified". The arrows on a card move it a stage without dragging (a phone has no drag).

import { type DragEvent, useState } from "react"
import Link from "next/link"
import { Ban, ChevronLeft, ChevronRight, Kanban } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { businessService } from "../services/business.service"
import type { BusinessLeadListItem, LeadStage } from "../types/business.types"
import { formatNumber, PLATFORM_LABEL, SourceIcon } from "./business-ui"
import { ago, FollowUpLine, NOBODY, OwnerAvatar, ProductFlag, ReachButtons } from "./crm-kit"
import { STAGE_TONES } from "./stages-dialog"

export type LeadGroup = "stage" | "owner" | "platform" | "campaign" | "week"
export const LEAD_GROUPS: Array<[LeadGroup, string]> = [
  ["stage", "المرحلة"],
  ["owner", "المسؤول"],
  ["platform", "المصدر"],
  ["campaign", "الحملة"],
  ["week", "أسبوع الوصول"],
]

const PRESALES = ["new", "contacted", "mql"]
const OUT = "-out"
const REST = "-rest"

interface Column {
  key: string
  title: string
  tone: string
  // What dropping a card here does (none: the column is for looking).
  drop: ((lead: BusinessLeadListItem) => void) | null
  leads: BusinessLeadListItem[]
}

const pad = (value: number) => String(value).padStart(2, "0")
// The Sunday a day's week starts on, as a key that sorts.
function weekOf(instant: string) {
  const date = new Date(instant)
  date.setDate(date.getDate() - date.getDay())
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const WEEK = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  day: "numeric",
  month: "long",
})

export function LeadsBoard({
  leads,
  total,
  stages,
  owners,
  group,
  canManage,
  onPatched,
  onGone,
  onFailed,
}: {
  leads: BusinessLeadListItem[]
  // How many there are in all, when the board holds only the newest of them.
  total: number
  // The company's own stages (Madar's own CRM); empty with an outside CRM.
  stages: LeadStage[]
  owners: string[]
  group: LeadGroup
  // False for a viewer, and for leads an outside CRM owns.
  canManage: boolean
  // Shown at once, then saved.
  onPatched: (id: string, change: Partial<BusinessLeadListItem>) => void
  // The lead left the potential customers (handed to sales).
  onGone: (id: string) => void
  // A save failed: what is really there has to be read again.
  onFailed: () => void
}) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function save(lead: BusinessLeadListItem, work: () => Promise<unknown>, done: string) {
    setBusy(lead.id)
    try {
      await work()
      toast.success(done)
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
      onFailed()
    } finally {
      setBusy(null)
    }
  }
  const who = (lead: BusinessLeadListItem) => lead.fullName || lead.company || "العميل"

  function toStage(lead: BusinessLeadListItem, stage: LeadStage) {
    if (PRESALES.includes(lead.status) && lead.statusLabel === stage.name) return
    onPatched(lead.id, { status: stage.status, statusLabel: stage.name })
    void save(
      lead,
      () => businessService.patchLead(lead.id, { stageId: stage.id }),
      `انتقل ${who(lead)} إلى «${stage.name}»`
    )
  }
  function toOwner(lead: BusinessLeadListItem, owner: string | null) {
    if ((lead.owner ?? null) === owner) return
    onPatched(lead.id, { owner })
    void save(
      lead,
      () => businessService.patchLead(lead.id, { owner }),
      owner ? `أُسند ${who(lead)} إلى ${owner}` : `${who(lead)} بلا مسؤول الآن`
    )
  }
  function toSales(lead: BusinessLeadListItem) {
    onGone(lead.id)
    void save(
      lead,
      () => businessService.patchLead(lead.id, { status: "sql" }),
      `انتقل ${who(lead)} إلى مسار المبيعات`
    )
  }
  function ruleOut(lead: BusinessLeadListItem) {
    if (lead.status === "unqualified") return
    onPatched(lead.id, { status: "unqualified", statusLabel: null })
    void save(
      lead,
      () => businessService.patchLead(lead.id, { status: "unqualified" }),
      `${who(lead)} غير مؤهل`
    )
  }

  // ---- What the columns are ----
  const open = leads.filter((lead) => PRESALES.includes(lead.status))
  const out = leads.filter((lead) => lead.status === "unqualified")
  let columns: Column[]
  if (group === "stage" && stages.length > 0) {
    const known = new Set(stages.map((stage) => stage.name))
    columns = stages.map((stage, place) => ({
      key: stage.id,
      title: stage.name,
      tone: STAGE_TONES[place % STAGE_TONES.length],
      drop: canManage ? (lead) => toStage(lead, stage) : null,
      // A lead that names none of the company's stages stands in the first stage of its status.
      leads: open.filter((lead) => {
        if (known.has(lead.statusLabel ?? "")) return lead.statusLabel === stage.name
        return (
          place ===
          Math.max(
            0,
            stages.findIndex((entry) => entry.status === lead.status)
          )
        )
      }),
    }))
    columns.push({
      key: OUT,
      title: "غير مؤهل",
      tone: "bg-slate-400",
      drop: canManage ? ruleOut : null,
      leads: out,
    })
  } else if (group === "stage") {
    // An outside CRM: its own status names, as they arrive.
    const names = [...new Set(leads.map((lead) => lead.statusLabel ?? REST))]
    columns = names.map((name, place) => ({
      key: name,
      title: name === REST ? "بدون حالة" : name,
      tone: STAGE_TONES[place % STAGE_TONES.length],
      drop: null,
      leads: leads.filter((lead) => (lead.statusLabel ?? REST) === name),
    }))
  } else if (group === "owner") {
    const names = [...new Set([...owners, ...leads.map((lead) => lead.owner).filter(Boolean)])]
    columns = [
      {
        key: NOBODY,
        title: "غير مُسنَد",
        tone: "bg-slate-400",
        drop: canManage ? (lead) => toOwner(lead, null) : null,
        leads: leads.filter((lead) => !lead.owner),
      },
      ...(names as string[]).map((name, place) => ({
        key: name,
        title: name,
        tone: STAGE_TONES[place % STAGE_TONES.length],
        drop: canManage ? (lead: BusinessLeadListItem) => toOwner(lead, name) : null,
        leads: leads.filter((lead) => lead.owner === name),
      })),
    ]
  } else {
    const keyOf = (lead: BusinessLeadListItem) =>
      group === "platform"
        ? lead.platform
        : group === "campaign"
          ? lead.utmCampaign || REST
          : weekOf(lead.leadAt)
    const counted = new Map<string, number>()
    for (const lead of leads) counted.set(keyOf(lead), (counted.get(keyOf(lead)) ?? 0) + 1)
    const keys =
      group === "week"
        ? // Newest week first.
          [...counted.keys()].sort().reverse()
        : // The biggest first, "none" last.
          [...counted.entries()]
            .sort((a, b) => (a[0] === REST ? 1 : b[0] === REST ? -1 : b[1] - a[1]))
            .map(([key]) => key)
    columns = keys.slice(0, 12).map((key, place) => ({
      key,
      title:
        group === "platform"
          ? PLATFORM_LABEL[key as keyof typeof PLATFORM_LABEL]
          : group === "campaign"
            ? key === REST
              ? "بدون حملة"
              : key
            : `أسبوع ${WEEK.format(new Date(`${key}T12:00:00`))}`,
      tone: STAGE_TONES[place % STAGE_TONES.length],
      drop: null,
      leads: leads.filter((lead) => keyOf(lead) === key),
    }))
  }

  const dragged = dragging ? (leads.find((lead) => lead.id === dragging) ?? null) : null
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
  const movable = columns.some((column) => column.drop)

  return (
    <>
      <div className="w-0 min-w-full overflow-x-auto pb-2">
        <div
          className="grid gap-3"
          style={{
            // At least four tracks, so one or two columns stay card-width.
            gridTemplateColumns: `repeat(${Math.max(columns.length, 4)}, minmax(16.5rem, 1fr))`,
          }}
        >
          {columns.map((column, place) => {
            const target = column.drop !== null && dragged !== null
            return (
              <section
                key={column.key}
                {...(column.drop ? zone(column.key) : {})}
                onDrop={(event) => {
                  if (!column.drop || !dragged) return
                  event.preventDefault()
                  column.drop(dragged)
                  endDrag()
                }}
                className={cn(
                  "flex min-h-[26rem] flex-col rounded-2xl border bg-muted/30 transition-colors",
                  target && over === column.key
                    ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                    : "border-border/70",
                  column.key === OUT && "bg-muted/60"
                )}
              >
                <header className="px-4 pb-2 pt-3.5">
                  <div className="flex items-center gap-2 text-[13px] font-extrabold text-foreground">
                    <span className={cn("size-2 shrink-0 rounded-full", column.tone)} />
                    <span className="min-w-0 truncate" dir="auto">
                      {column.title}
                    </span>
                    <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-bold text-muted-foreground tabular-nums">
                      {formatNumber(column.leads.length)}
                    </span>
                    {column.leads.some((lead) => lead.next?.late) ? (
                      <span
                        title="متابعات متأخرة في هذا العمود"
                        className="ms-auto rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-600 tabular-nums dark:text-rose-300"
                      >
                        {formatNumber(column.leads.filter((lead) => lead.next?.late).length)} متأخرة
                      </span>
                    ) : null}
                  </div>
                  <div className={cn("mt-2.5 h-1 rounded-full opacity-70", column.tone)} />
                </header>
                <div className="flex flex-1 flex-col gap-2 px-3 pb-3">
                  {column.leads.length === 0 ? (
                    <p className="m-auto px-4 py-8 text-center text-xs leading-6 text-muted-foreground">
                      {target ? "أفلتوا البطاقة هنا" : "لا أحد هنا"}
                    </p>
                  ) : null}
                  {column.leads.map((lead) => {
                    const waiting = busy === lead.id
                    const ruledOut = lead.status === "unqualified"
                    // Only by stage do the arrows mean something: the stage before and after.
                    const before = group === "stage" ? columns[place - 1] : undefined
                    const after = group === "stage" ? columns[place + 1] : undefined
                    return (
                      <article
                        key={lead.id}
                        draggable={movable && !waiting}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move"
                          event.dataTransfer.setData("text/plain", lead.id)
                          setDragging(lead.id)
                        }}
                        onDragEnd={endDrag}
                        className={cn(
                          "rounded-xl border border-border/70 bg-card p-3 shadow-xs transition",
                          movable && "cursor-grab hover:border-primary/40 hover:shadow-sm",
                          waiting && "opacity-60",
                          dragging === lead.id && "opacity-40",
                          ruledOut && "opacity-80"
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <Link
                              href={ROUTES.businessLead(lead.id)}
                              draggable={false}
                              className="block truncate text-[13.5px] font-extrabold leading-5 text-foreground hover:text-primary hover:underline"
                              dir="auto"
                            >
                              {lead.fullName || lead.company || lead.email || lead.phone}
                            </Link>
                            <p className="truncate text-xs text-muted-foreground" dir="auto">
                              {lead.fullName && lead.company
                                ? lead.company
                                : lead.phone || lead.email || "—"}
                            </p>
                          </div>
                          <OwnerAvatar name={lead.owner} />
                        </div>

                        <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <SourceIcon platform={lead.platform} className="size-4 shrink-0" />
                          <span className="min-w-0 truncate" dir="auto">
                            {lead.utmCampaign || PLATFORM_LABEL[lead.platform]}
                          </span>
                          <ProductFlag product={lead.product} />
                          {group !== "stage" &&
                          PRESALES.includes(lead.status) &&
                          lead.statusLabel ? (
                            <span className="ms-auto shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-bold text-foreground">
                              {lead.statusLabel}
                            </span>
                          ) : null}
                        </div>

                        {ruledOut ? null : (
                          <div className="mt-2">
                            <FollowUpLine next={lead.next} />
                          </div>
                        )}

                        <p className="mt-2 truncate text-[11px] text-muted-foreground">
                          وصل {ago(lead.leadAt)}
                          {lead.lastTouchAt ? ` · آخر تواصل ${ago(lead.lastTouchAt)}` : ""}
                        </p>
                        <div className="mt-2 flex items-center gap-1 border-t border-border/60 pt-2.5">
                          <ReachButtons phone={lead.phone} />
                          <span className="flex-1" />
                          {canManage && group === "stage" && stages.length > 0 ? (
                            <>
                              <button
                                type="button"
                                title="المرحلة السابقة"
                                aria-label="المرحلة السابقة"
                                disabled={waiting || !before?.drop}
                                onClick={() => before?.drop?.(lead)}
                                className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                              >
                                <ChevronRight className="size-4" />
                              </button>
                              <button
                                type="button"
                                title="المرحلة التالية"
                                aria-label="المرحلة التالية"
                                disabled={waiting || !after?.drop || after.key === OUT}
                                onClick={() => after?.drop?.(lead)}
                                className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
                              >
                                <ChevronLeft className="size-4" />
                              </button>
                              {ruledOut ? null : (
                                <button
                                  type="button"
                                  disabled={waiting}
                                  onClick={() => toSales(lead)}
                                  title="نقل إلى مسار المبيعات (SQL)"
                                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-[11.5px] font-bold text-primary-foreground transition-opacity hover:opacity-90"
                                >
                                  <Kanban className="size-3.5" />
                                  للمبيعات
                                </button>
                              )}
                            </>
                          ) : null}
                        </div>
                      </article>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      </div>

      {/* Where a dragged card can also go: shown only while one is being dragged. */}
      {dragged && canManage && stages.length > 0 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <div className="pointer-events-auto flex flex-wrap justify-center gap-2 rounded-2xl border border-border bg-card/95 p-2 shadow-2xl backdrop-blur">
            {(
              [
                ["-rule-out", "غير مؤهل", Ban, "border-border text-muted-foreground"],
                ["-sales", "نقل إلى مسار المبيعات (SQL)", Kanban, "border-primary/50 text-primary"],
              ] as const
            ).map(([key, label, Icon, tone]) => (
              <div
                key={key}
                {...zone(key)}
                onDrop={(event) => {
                  event.preventDefault()
                  const lead = dragged
                  endDrag()
                  if (key === "-sales") toSales(lead)
                  else ruleOut(lead)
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

      <p className="text-xs text-muted-foreground">
        {movable
          ? "اسحبوا البطاقة إلى العمود المناسب، أو استخدموا الأسهم في بطاقتها."
          : "هذا التجميع للعرض فقط. للنقل اختاروا «المرحلة» أو «المسؤول»."}
        {total > leads.length
          ? ` تُعرض أحدث ${formatNumber(leads.length)} من ${formatNumber(total)}؛ الباقي في الجدول.`
          : ""}
      </p>
    </>
  )
}
