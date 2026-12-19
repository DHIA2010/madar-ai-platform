"use client"

// تحليل العملاء المحتملين: only the leads that came through the website's form (the campaigns),
// sorted by how urgent they are, each with one line on what happened and what to do next. The
// model reads the stage and the comments logged on a lead; a lead nobody has spoken to yet is
// sorted by plain rules, so it shows the moment it arrives.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowUpLeft, Loader2, Phone, RefreshCw, Search, Sparkles } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { crmService, formatRelative } from "../services"
import type { CrmInsightCategory, CrmInsightPriority, CrmLeadInsights } from "../types"
import { stageMeta } from "./crm-ui"

const PRIORITY: Record<
  CrmInsightPriority,
  { name: string; hint: string; card: string; badge: string; bar: string }
> = {
  1: {
    name: "عاجل",
    hint: "تحرّك الآن",
    card: "border-rose-200 bg-rose-50/60",
    badge: "bg-rose-600 text-white",
    bar: "bg-rose-500",
  },
  2: {
    name: "مهم",
    hint: "تابع قريبًا",
    card: "border-amber-200 bg-amber-50/60",
    badge: "bg-amber-500 text-white",
    bar: "bg-amber-500",
  },
  3: {
    name: "متابعة لاحقة",
    hint: "بلا استعجال",
    card: "border-sky-200 bg-sky-50/60",
    badge: "bg-sky-600 text-white",
    bar: "bg-sky-500",
  },
  4: {
    name: "منخفضة",
    hint: "فرصة ضعيفة",
    card: "border-slate-200 bg-slate-50",
    badge: "bg-slate-500 text-white",
    bar: "bg-slate-400",
  },
  0: {
    name: "اشترك",
    hint: "تم الكسب",
    card: "border-emerald-200 bg-emerald-50/60",
    badge: "bg-emerald-600 text-white",
    bar: "bg-emerald-500",
  },
}

export const INSIGHT_CATEGORY_LABEL: Record<CrmInsightCategory, string> = {
  hot_ready: "مهتم وجاهز للاشتراك",
  wants_demo: "يريد عرضًا أو اجتماعًا",
  in_trial: "يجرّب مدار",
  needs_quote: "ينتظر عرض سعر",
  thinking: "يفكر أو يقارن",
  price_objection: "يرى السعر مرتفعًا",
  no_answer: "لم يرد",
  call_later: "طلب التواصل لاحقًا",
  wrong_number: "رقم خاطئ أو لا يعمل",
  not_interested: "غير مهتم",
  not_qualified: "غير مناسب لمدار",
  has_system: "لديه نظام آخر",
  untouched: "لم يُتواصل معه بعد",
  subscribed: "اشترك",
  other: "أخرى",
}

const label = (priority: CrmInsightPriority) =>
  priority === 0 ? PRIORITY[0].name : `أولوية ${priority} · ${PRIORITY[priority].name}`

const PAGE = 40

export function MadarAdminCrmInsights() {
  const [data, setData] = useState<CrmLeadInsights | null>(null)
  const [failed, setFailed] = useState(false)
  const [priority, setPriority] = useState<CrmInsightPriority | "all">("all")
  const [category, setCategory] = useState<CrmInsightCategory | "all">("all")
  const [search, setSearch] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [starting, setStarting] = useState(false)

  const load = useCallback(
    () =>
      crmService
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

  // While the model is reading, the page follows it.
  const running = data?.run.status === "running"
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [running, load])

  const analyze = async () => {
    setStarting(true)
    try {
      const result = await crmService.runLeadInsights()
      if (!result.started) toast.info("التحليل يعمل الآن بالفعل.")
      await load()
    } catch {
      toast.error("تعذر بدء التحليل.")
    } finally {
      setStarting(false)
    }
  }

  const choose = (next: CrmInsightPriority | "all") => {
    setPriority(next)
    setCategory("all")
    setShown(PAGE)
  }

  const inPriority = useMemo(
    () => (data?.leads ?? []).filter((lead) => priority === "all" || lead.priority === priority),
    [data, priority]
  )
  const categories = useMemo(() => {
    const counts = new Map<CrmInsightCategory, number>()
    for (const lead of inPriority) counts.set(lead.category, (counts.get(lead.category) ?? 0) + 1)
    return [...counts.entries()].sort((left, right) => right[1] - left[1])
  }, [inPriority])
  const leads = useMemo(() => {
    const term = search.trim().toLowerCase()
    return inPriority.filter(
      (lead) =>
        (category === "all" || lead.category === category) &&
        (!term ||
          [lead.companyName, lead.contactName, lead.phone, lead.campaign, lead.leadSource].some(
            (value) => value?.toLowerCase().includes(term)
          ))
    )
  }, [inPriority, category, search])

  return (
    <div dir="rtl" className="flex flex-col gap-4 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">تحليل العملاء المحتملين</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            العملاء القادمون من نموذج الموقع (الحملات) فقط، مرتبون حسب الأولوية مع ما حدث لكل منهم.
          </p>
        </div>
        {data ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted-foreground">
              {running
                ? `جارٍ التحليل ${data.run.done} من ${data.run.total}`
                : data.run.finishedAt
                  ? `آخر تحليل ${formatRelative(data.run.finishedAt)}`
                  : "لم يُشغَّل التحليل بعد"}
            </p>
            <button
              type="button"
              disabled={!data.aiAvailable || running || starting || data.waiting === 0}
              onClick={() => void analyze()}
              className="flex h-10 items-center gap-2 rounded-[10px] bg-[#2563eb] px-4 text-sm font-bold text-white transition hover:bg-[#1d4fd8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running || starting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}
              {running
                ? "جارٍ التحليل"
                : data.waiting > 0
                  ? `حلّل ${data.waiting} عميلًا`
                  : "كل العملاء محلَّلون"}
            </button>
          </div>
        ) : null}
      </div>

      {failed ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/60 bg-card px-6 py-14 text-center shadow-sm">
          <p className="text-sm font-semibold text-foreground">تعذر تحميل التحليل.</p>
          <button
            type="button"
            onClick={() => void load()}
            className="flex h-9 items-center gap-2 rounded-[10px] border border-border/70 px-3 text-sm font-semibold"
          >
            <RefreshCw className="size-4" />
            إعادة المحاولة
          </button>
        </div>
      ) : !data ? (
        <div className="flex justify-center rounded-2xl border border-border/60 bg-card py-20 shadow-sm">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : data.total === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card px-6 py-16 text-center shadow-sm">
          <p className="text-base font-bold text-foreground">لا يوجد عملاء من نموذج الموقع بعد</p>
          <p className="mt-1 text-sm text-muted-foreground">
            عندما يسجّل عميل من نموذج الموقع يظهر هنا مع أولويته.
          </p>
        </div>
      ) : (
        <>
          {!data.aiAvailable ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
              القراءة بالذكاء الاصطناعي غير مفعّلة على هذا الخادم. العملاء مرتبون حسب المرحلة وآخر
              ملاحظة فقط.
            </p>
          ) : data.run.status === "failed" ? (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
              توقف آخر تحليل قبل أن يكتمل. اضغط «حلّل» للمتابعة من حيث توقف.
            </p>
          ) : data.waiting > 0 && !running ? (
            <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800">
              {`${data.waiting} عميلًا عليهم ملاحظات لم تُقرأ بعد أو تغيّرت منذ آخر تحليل. يظهرون الآن حسب مرحلتهم إلى أن تضغط «حلّل».`}
            </p>
          ) : null}

          {data.headline ? (
            <div className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700">
                <Sparkles className="size-4" />
              </span>
              <div>
                <p className="text-xs font-bold text-muted-foreground">الصورة العامة</p>
                <p className="mt-0.5 text-sm leading-7 font-semibold text-foreground">
                  {data.headline}
                </p>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {data.priorities.map((group) => {
              const meta = PRIORITY[group.priority]
              const active = priority === group.priority
              const share = data.total ? Math.round((group.count / data.total) * 100) : 0
              return (
                <button
                  key={group.priority}
                  type="button"
                  onClick={() => choose(active ? "all" : group.priority)}
                  className={cn(
                    "flex flex-col gap-2 rounded-2xl border p-4 text-start transition",
                    meta.card,
                    active ? "ring-2 ring-foreground/70" : "hover:shadow-sm"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("rounded-full px-2.5 py-1 text-xs font-bold", meta.badge)}>
                      {label(group.priority)}
                    </span>
                    <span className="text-xs font-semibold text-muted-foreground">{share}%</span>
                  </div>
                  <p className="text-3xl leading-none font-black text-foreground tabular-nums">
                    {group.count}
                  </p>
                  <p className="text-[13px] leading-6 font-semibold text-foreground/80">
                    {group.description}
                  </p>
                  {group.categories.length > 0 ? (
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      {group.categories.slice(0, 4).map((entry) => (
                        <span
                          key={entry.category}
                          className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-foreground/80 ring-1 ring-black/5"
                        >
                          {INSIGHT_CATEGORY_LABEL[entry.category]} · {entry.count}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </button>
              )
            })}
          </div>

          <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <div className="flex flex-wrap items-center gap-2 border-b border-border/60 p-3">
              <div className="flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-[10px] border border-border/70 px-3">
                <Search className="size-4 text-muted-foreground" />
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value)
                    setShown(PAGE)
                  }}
                  placeholder="ابحث بالاسم أو الجوال أو الحملة"
                  className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", 1, 2, 3, 4, 0] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => choose(key)}
                    className={cn(
                      "h-9 rounded-full px-3 text-[13px] font-bold transition",
                      priority === key
                        ? "bg-foreground text-background"
                        : "border border-border/70 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {key === "all" ? `الكل · ${data.total}` : PRIORITY[key].name}
                  </button>
                ))}
              </div>
            </div>

            {categories.length > 1 ? (
              <div className="flex flex-wrap gap-1.5 border-b border-border/60 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  className={cn(
                    "h-8 rounded-full px-3 text-xs font-bold",
                    category === "all"
                      ? "bg-[#eef4ff] text-[#1d4fd8]"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  كل الفئات
                </button>
                {categories.map(([key, count]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setCategory(category === key ? "all" : key)
                      setShown(PAGE)
                    }}
                    className={cn(
                      "h-8 rounded-full px-3 text-xs font-bold",
                      category === key
                        ? "bg-[#eef4ff] text-[#1d4fd8]"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {INSIGHT_CATEGORY_LABEL[key]} · {count}
                  </button>
                ))}
              </div>
            ) : null}

            {leads.length === 0 ? (
              <p className="px-6 py-14 text-center text-sm text-muted-foreground">
                لا يوجد عملاء بهذا الاختيار.
              </p>
            ) : (
              <ul className="divide-y divide-border/60">
                {leads.slice(0, shown).map((lead) => {
                  const meta = PRIORITY[lead.priority]
                  const stage = stageMeta(lead.stage)
                  return (
                    <li key={lead.leadId} className="flex gap-3 p-4">
                      <span
                        className={cn("mt-1 w-1 shrink-0 self-stretch rounded-full", meta.bar)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <Link
                            href={ROUTES.madarAdminCrmLead(lead.leadId)}
                            className="text-[15px] font-extrabold text-foreground hover:underline"
                          >
                            {lead.companyName}
                          </Link>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-bold",
                              meta.badge
                            )}
                          >
                            {label(lead.priority)}
                          </span>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground/80">
                            {INSIGHT_CATEGORY_LABEL[lead.category]}
                          </span>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                              stage.chip
                            )}
                          >
                            {lead.stageLabel || stage.label}
                          </span>
                          {lead.stale ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                              تغيّر بعد التحليل
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1.5 flex items-start gap-1.5 text-sm leading-7 font-semibold text-foreground/90">
                          {lead.byAi ? (
                            <Sparkles className="mt-1.5 size-3.5 shrink-0 text-violet-600" />
                          ) : null}
                          <span>{lead.summary}</span>
                        </p>
                        {lead.nextStep ? (
                          <p className="mt-0.5 text-[13px] leading-6 text-muted-foreground">
                            <span className="font-bold text-foreground/70">الخطوة التالية: </span>
                            {lead.nextStep}
                          </p>
                        ) : null}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          {lead.phone ? (
                            <a
                              href={`tel:${lead.phone}`}
                              className="flex items-center gap-1 font-semibold text-[#2563eb]"
                            >
                              <Phone className="size-3" />
                              <span dir="ltr">{lead.phone}</span>
                            </a>
                          ) : null}
                          {lead.contactName ? <span>{lead.contactName}</span> : null}
                          {lead.leadSource ? <span>المصدر: {lead.leadSource}</span> : null}
                          {lead.campaign ? <span>الحملة: {lead.campaign}</span> : null}
                          <span>سجّل {formatRelative(lead.createdAt)}</span>
                          <span>
                            {lead.touches > 0
                              ? `${lead.touches} تواصل مسجَّل`
                              : "لا يوجد تواصل مسجَّل"}
                          </span>
                        </div>
                      </div>
                      <Link
                        href={ROUTES.madarAdminCrmLead(lead.leadId)}
                        aria-label="فتح العميل"
                        title="فتح العميل"
                        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <ArrowUpLeft className="size-4" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
            {leads.length > shown ? (
              <div className="border-t border-border/60 p-3 text-center">
                <button
                  type="button"
                  onClick={() => setShown(shown + PAGE)}
                  className="h-9 rounded-[10px] border border-border/70 px-4 text-sm font-semibold hover:bg-muted"
                >
                  {`عرض المزيد (${leads.length - shown})`}
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
