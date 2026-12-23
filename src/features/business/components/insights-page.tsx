"use client"

// تحليل العملاء المحتملين: every potential customer of the company, the most urgent first, each
// with what kind of case it is, one line on what happened, and what to do next.
//
// The cards on top are the priorities (and filters); under them the kinds of cases inside the
// chosen priority, then the people. A lead nobody has written about is sorted by plain rules and
// shows at once; one with comments on it is read by the AI when «حلّل» is pressed -- only what
// is new or changed since the last reading. Where a follow-up is late or a meeting is close the
// page raises the priority itself and says why.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowUpLeft, CircleAlert, Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppSearchInput } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { businessService } from "../services/business.service"
import type {
  LeadInsightCategory,
  LeadInsightPriority,
  LeadInsights,
  LeadPlatform,
} from "../types/business.types"
import {
  formatMoney,
  formatNumber,
  PageHeader,
  PLATFORM_LABEL,
  SkeletonBlock,
  SourceIcon,
} from "./business-ui"
import { ago, FollowUpLine, OwnerAvatar, ReachButtons } from "./crm-kit"

const PRIORITY: Record<
  LeadInsightPriority,
  { name: string; card: string; pill: string; bar: string }
> = {
  1: {
    name: "عاجل",
    card: "border-rose-300/70 bg-rose-500/[0.04]",
    pill: "bg-rose-600 text-white",
    bar: "bg-rose-500",
  },
  2: {
    name: "مهم",
    card: "border-amber-300/70 bg-amber-500/[0.05]",
    pill: "bg-amber-500 text-white",
    bar: "bg-amber-500",
  },
  3: {
    name: "متابعة لاحقة",
    card: "border-sky-300/70 bg-sky-500/[0.04]",
    pill: "bg-sky-600 text-white",
    bar: "bg-sky-500",
  },
  4: {
    name: "منخفضة",
    card: "border-border/70 bg-card",
    pill: "bg-slate-500 text-white",
    bar: "bg-slate-400",
  },
  0: {
    name: "أصبح عميلًا",
    card: "border-emerald-300/70 bg-emerald-500/[0.05]",
    pill: "bg-emerald-600 text-white",
    bar: "bg-emerald-500",
  },
}
const CATEGORY_LABEL: Record<LeadInsightCategory, string> = {
  hot_ready: "مهتم وجاهز للشراء",
  wants_demo: "يريد عرضًا أو اجتماعًا",
  needs_quote: "ينتظر عرض سعر",
  negotiating: "في التفاوض",
  thinking: "يفكر أو يقارن",
  price_objection: "يرى السعر مرتفعًا",
  no_answer: "لم يرد",
  call_later: "طلب التواصل لاحقًا",
  wrong_number: "رقم خاطئ أو لا يعمل",
  not_interested: "غير مهتم",
  not_qualified: "غير مناسب",
  has_other: "يتعامل مع مزوّد آخر",
  untouched: "لم يُتواصل معه بعد",
  won: "أصبح عميلًا",
  other: "أخرى",
}
const label = (priority: LeadInsightPriority) =>
  priority === 0 ? PRIORITY[0].name : `أولوية ${priority} · ${PRIORITY[priority].name}`
const PAGE = 40

export function BusinessInsightsPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const [data, setData] = useState<LeadInsights | null>(null)
  const [failed, setFailed] = useState(false)
  const [priority, setPriority] = useState<LeadInsightPriority | "all">("all")
  const [category, setCategory] = useState<LeadInsightCategory | "all">("all")
  const [search, setSearch] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [starting, setStarting] = useState(false)

  const load = useCallback(
    () =>
      businessService
        .leadInsights()
        .then((result) => {
          setData(result)
          setFailed(false)
        })
        .catch(() => setFailed(true)),
    []
  )
  useEffect(() => {
    void load()
  }, [load])

  // While the AI is reading, the page follows it.
  const running = data?.run.status === "running"
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [running, load])

  async function analyze() {
    setStarting(true)
    try {
      const result = await businessService.runLeadInsights()
      if (!result.started) toast.info("التحليل يعمل الآن بالفعل.")
      await load()
    } catch {
      // A package without the AI says so itself (the plan notice).
      toast.error("تعذّر بدء التحليل.")
    } finally {
      setStarting(false)
    }
  }

  function choose(next: LeadInsightPriority | "all") {
    setPriority(next)
    setCategory("all")
    setShown(PAGE)
  }

  const inPriority = useMemo(
    () => (data?.leads ?? []).filter((lead) => priority === "all" || lead.priority === priority),
    [data, priority]
  )
  const categories = useMemo(() => {
    const counts = new Map<LeadInsightCategory, number>()
    for (const lead of inPriority) counts.set(lead.category, (counts.get(lead.category) ?? 0) + 1)
    return [...counts.entries()].sort((left, right) => right[1] - left[1])
  }, [inPriority])
  const leads = useMemo(() => {
    const term = search.trim().toLowerCase()
    return inPriority.filter(
      (lead) =>
        (category === "all" || lead.category === category) &&
        (!term ||
          [lead.name, lead.company, lead.phone, lead.campaign, lead.owner].some((value) =>
            value?.toLowerCase().includes(term)
          ))
    )
  }, [inPriority, category, search])

  const waiting = data?.waiting ?? 0
  const canRun = canManage && data?.aiAvailable === true && data.aiInPlan
  return (
    <>
      <PageHeader
        title="تحليل العملاء المحتملين"
        description="كل عميل محتمل بحسب أولويته: ماذا حدث معه، وما الخطوة التالية. الأكثر استعجالًا أولًا."
      >
        {data ? (
          <>
            <span className="text-xs text-muted-foreground">
              {running
                ? `يقرأ الذكاء الاصطناعي ${formatNumber(data.run.done)} من ${formatNumber(data.run.total)}`
                : data.run.finishedAt
                  ? `آخر تحليل ${ago(data.run.finishedAt)}`
                  : "لم يُشغَّل التحليل بعد"}
            </span>
            {canRun ? (
              <AppButton
                icon={running ? <Loader2 className="animate-spin" /> : <Sparkles />}
                loading={starting}
                disabled={running || waiting === 0}
                onClick={() => void analyze()}
              >
                {running
                  ? "جارٍ التحليل"
                  : waiting > 0
                    ? `حلّل ${formatNumber(waiting)} عميلًا`
                    : "كل شيء محلَّل"}
              </AppButton>
            ) : null}
          </>
        ) : null}
      </PageHeader>

      {failed && !data ? (
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل التحليل.{" "}
          <button className="font-bold text-primary" onClick={() => void load()}>
            إعادة المحاولة
          </button>
        </p>
      ) : !data ? (
        <div className="space-y-4">
          <SkeletonBlock className="h-20 rounded-2xl" />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[0, 1, 2, 3, 4].map((index) => (
              <SkeletonBlock key={index} className="h-40 rounded-2xl" />
            ))}
          </div>
          <SkeletonBlock className="h-80 rounded-2xl" />
        </div>
      ) : data.total === 0 ? (
        <div className="rounded-2xl border border-border/70 bg-card px-6 py-16 text-center">
          <p className="text-base font-bold text-foreground">لا عملاء محتملين بعد</p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted-foreground">
            حين يصل أول عميل محتمل يظهر هنا بأولويته وما يجب فعله معه.
          </p>
        </div>
      ) : (
        <>
          {/* What the page can and cannot read right now, said plainly. */}
          {!data.aiInPlan ? (
            <Notice>
              قراءة الذكاء الاصطناعي لما كُتب عن كل عميل ضمن باقة «المؤسسات». ترتيب هذه الصفحة الآن
              بحسب المرحلة والمتابعات وآخر ما دُوِّن.{" "}
              <Link href={ROUTES.businessPlans} className="font-bold text-primary hover:underline">
                عرض الباقات
              </Link>
            </Notice>
          ) : !data.aiAvailable ? (
            <Notice>
              قراءة الذكاء الاصطناعي غير متاحة الآن. ترتيب الصفحة بحسب المرحلة والمتابعات وآخر ما
              دُوِّن.
            </Notice>
          ) : data.run.status === "failed" ? (
            <Notice tone="bad">
              توقف التحليل الأخير قبل أن يكتمل. ما قُرئ محفوظ. اضغطوا «حلّل» للمتابعة.
            </Notice>
          ) : waiting > 0 && !running ? (
            <Notice>
              {formatNumber(waiting)} عميلًا عليهم ملاحظات لم تُقرأ بعد أو تغيّرت منذ آخر تحليل.
              يظهرون الآن بحسب مرحلتهم إلى أن تضغطوا «حلّل».
            </Notice>
          ) : null}

          {data.headline ? (
            <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-xs">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Sparkles className="size-4.5" />
              </span>
              <div>
                <p className="text-xs font-bold text-muted-foreground">الصورة العامة</p>
                <p className="mt-0.5 text-sm leading-7 text-foreground">{data.headline}</p>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {data.priorities.map((group) => {
              const look = PRIORITY[group.priority]
              const share = data.total > 0 ? Math.round((group.count / data.total) * 100) : 0
              const active = priority === group.priority
              return (
                <button
                  key={group.priority}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose(active ? "all" : group.priority)}
                  className={cn(
                    "flex flex-col rounded-2xl border p-4 text-start transition",
                    look.card,
                    active ? "ring-2 ring-primary/40" : "hover:shadow-sm"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11.5px] font-extrabold",
                        look.pill
                      )}
                    >
                      {label(group.priority)}
                    </span>
                    <span className="text-[11.5px] font-semibold text-muted-foreground tabular-nums">
                      {share}%
                    </span>
                  </div>
                  <p className="mt-2 text-3xl font-extrabold text-foreground tabular-nums">
                    {formatNumber(group.count)}
                  </p>
                  {group.openAmount > 0 ? (
                    <p className="text-[11.5px] font-bold text-foreground tabular-nums">
                      صفقات مفتوحة {formatMoney(group.openAmount, "SAR")}
                    </p>
                  ) : null}
                  <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-5 text-muted-foreground">
                    {group.description}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-1 pt-3">
                    {group.categories.slice(0, 4).map((entry) => (
                      <span
                        key={entry.category}
                        className="rounded-full border border-border/70 bg-background/70 px-2 py-0.5 text-[10.5px] font-semibold text-muted-foreground"
                      >
                        {CATEGORY_LABEL[entry.category]} · {formatNumber(entry.count)}
                      </span>
                    ))}
                  </div>
                </button>
              )
            })}
          </div>

          <div className="rounded-2xl border border-border/70 bg-card shadow-xs">
            <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-3">
              <div className="w-full sm:w-72">
                <AppSearchInput
                  placeholder="ابحث بالاسم أو الجوال أو الحملة"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value)
                    setShown(PAGE)
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip active={priority === "all"} onClick={() => choose("all")}>
                  الكل · {formatNumber(data.total)}
                </Chip>
                {data.priorities.map((group) => (
                  <Chip
                    key={group.priority}
                    active={priority === group.priority}
                    onClick={() => choose(group.priority)}
                  >
                    {PRIORITY[group.priority].name}
                  </Chip>
                ))}
              </div>
            </div>
            {categories.length > 1 ? (
              <div className="flex flex-wrap gap-1.5 border-b border-border/70 px-3 py-2.5">
                <Tag
                  active={category === "all"}
                  onClick={() => {
                    setCategory("all")
                    setShown(PAGE)
                  }}
                >
                  كل الحالات
                </Tag>
                {categories.map(([key, count]) => (
                  <Tag
                    key={key}
                    active={category === key}
                    onClick={() => {
                      setCategory(key)
                      setShown(PAGE)
                    }}
                  >
                    {CATEGORY_LABEL[key]} · {formatNumber(count)}
                  </Tag>
                ))}
              </div>
            ) : null}

            {leads.length === 0 ? (
              <p className="py-14 text-center text-sm text-muted-foreground">
                لا عملاء بهذه التصفية.
              </p>
            ) : (
              <ul>
                {leads.slice(0, shown).map((lead) => {
                  const look = PRIORITY[lead.priority]
                  return (
                    <li
                      key={lead.leadId}
                      className="relative flex gap-3 border-b border-border/60 p-4 last:border-0"
                    >
                      <span
                        className={cn("absolute inset-y-3 start-0 w-1 rounded-e-full", look.bar)}
                      />
                      <div className="min-w-0 flex-1 ps-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                          <Link
                            href={ROUTES.businessLead(lead.leadId)}
                            className="text-[15px] font-extrabold text-foreground hover:text-primary hover:underline"
                            dir="auto"
                          >
                            {lead.name}
                          </Link>
                          {lead.company ? (
                            <span className="text-xs text-muted-foreground" dir="auto">
                              {lead.company}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-extrabold",
                              look.pill
                            )}
                          >
                            {label(lead.priority)}
                          </span>
                          <span className="rounded-full border border-border/70 px-2 py-0.5 text-[11px] font-bold text-foreground">
                            {CATEGORY_LABEL[lead.category]}
                          </span>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                            {lead.stageLabel}
                          </span>
                          {lead.adjusted ? (
                            <span
                              title="رُفعت أو خُفضت الأولوية بسبب أمر مؤكد في سجل العميل"
                              className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300"
                            >
                              <CircleAlert className="size-3" />
                              {lead.adjusted}
                            </span>
                          ) : null}
                          {lead.stale ? (
                            <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                              تغيّر منذ آخر تحليل
                            </span>
                          ) : null}
                        </div>

                        <p className="mt-2 text-[13.5px] leading-6 text-foreground" dir="auto">
                          {lead.summary}
                        </p>
                        {lead.nextStep ? (
                          <p className="mt-0.5 text-[13px] leading-6 text-muted-foreground">
                            <span className="font-bold text-foreground">الخطوة التالية: </span>
                            <span dir="auto">{lead.nextStep}</span>
                          </p>
                        ) : null}

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground">
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <SourceIcon
                              platform={lead.platform as LeadPlatform}
                              className="size-4 shrink-0"
                            />
                            <span className="truncate" dir="auto">
                              {lead.campaign ||
                                PLATFORM_LABEL[lead.platform as LeadPlatform] ||
                                "غير معروف"}
                            </span>
                          </span>
                          <span>وصل {ago(lead.leadAt)}</span>
                          <span>
                            {lead.lastTouchAt
                              ? `آخر تواصل ${ago(lead.lastTouchAt)} · ${formatNumber(lead.touches)} مرة`
                              : "لا تواصل مسجّل"}
                          </span>
                          {lead.openAmount > 0 ? (
                            <span className="font-bold text-foreground tabular-nums">
                              صفقة مفتوحة {formatMoney(lead.openAmount, "SAR")}
                            </span>
                          ) : null}
                          {lead.next ? <FollowUpLine next={lead.next} /> : null}
                          <span>{lead.byAi ? "قراءة الذكاء الاصطناعي" : "ترتيب تلقائي"}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-2">
                        <OwnerAvatar name={lead.owner} />
                        <ReachButtons phone={lead.phone} />
                        <Link
                          href={ROUTES.businessLead(lead.leadId)}
                          title="فتح صفحة العميل"
                          aria-label="فتح صفحة العميل"
                          className="flex size-7 items-center justify-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <ArrowUpLeft className="size-3.5" />
                        </Link>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            {leads.length > shown ? (
              <div className="border-t border-border/70 p-3 text-center">
                <AppButton variant="outline" onClick={() => setShown((count) => count + PAGE)}>
                  عرض المزيد ({formatNumber(leads.length - shown)})
                </AppButton>
              </div>
            ) : null}
          </div>
        </>
      )}
    </>
  )
}

function Notice({
  tone = "plain",
  children,
}: {
  tone?: "plain" | "bad"
  children: React.ReactNode
}) {
  return (
    <p
      className={cn(
        "rounded-2xl border px-4 py-3 text-[13px] leading-6",
        tone === "bad"
          ? "border-rose-300/70 bg-rose-500/5 text-rose-700 dark:text-rose-300"
          : "border-primary/25 bg-primary/5 text-foreground"
      )}
    >
      {children}
    </p>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-9 rounded-full border px-3.5 text-[12.5px] font-bold transition-colors",
        active
          ? "border-foreground bg-foreground text-background"
          : "border-border/70 bg-background text-muted-foreground hover:text-foreground"
      )}
    >
      {children}
    </button>
  )
}

function Tag({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-2.5 py-1 text-[11.5px] font-bold transition-colors",
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"
      )}
    >
      {children}
    </button>
  )
}
