"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  Copy,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  TrendingUp,
  Workflow,
  Zap,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput, AppSwitch } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  Automation,
  AutomationCategory,
  AutomationDetail,
  AutomationLogEntry,
  AutomationRun,
} from "../types/business.types"
import {
  Badge,
  CATEGORY,
  FlowPreview,
  gapsOf,
  ON_TICKET,
  STEP,
  TEMPLATES,
  TICKET_TEMPLATES,
  TRIGGER,
  triggerLine,
} from "./automation-kit"
import {
  Delta,
  formatFullDay,
  formatNumber,
  Kpi,
  PageHeader,
  Panel,
  Pill,
  SkeletonBlock,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"

// Automations: the company's rules ("when this happens, do these steps"), the ready-made ones to
// start from, and beside the list the chosen rule drawn as a flow with who is inside it.

const ALL = "all"
type StatusFilter = "all" | "on" | "off"

const moment = (value: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))

const STOP_REASON: Record<string, string> = {
  moved: "تحرّك من نفسه",
  replied: "ردّ العميل على واتساب",
  gone: "حُذف السجل",
  off: "حُذفت الأتمتة",
}

function results(rule: Automation) {
  const { stats } = rule
  const parts = [`${formatNumber(stats.entered)} دخلوا`]
  if (stats.messages > 0) parts.push(`${formatNumber(stats.messages)} رسالة`)
  if (stats.tasks > 0) parts.push(`${formatNumber(stats.tasks)} مهمة`)
  if (stats.converted > 0) {
    parts.push(
      `${formatNumber(stats.converted)} ${ON_TICKET.includes(rule.trigger.type) ? "انتهت" : "تحويل"}`
    )
  }
  return parts
}

function RunRow({ run, steps }: { run: AutomationRun; steps: number }) {
  const state =
    run.status === "active"
      ? {
          tone: "info" as const,
          label: `الخطوة ${Math.min(run.stepIndex + 1, steps)} من ${steps}`,
          sub: run.nextAt ? `التالية ${moment(run.nextAt)}` : null,
        }
      : run.status === "done"
        ? { tone: "good" as const, label: "أكملها", sub: null }
        : {
            tone: "neutral" as const,
            label: "توقفت",
            sub: STOP_REASON[run.stopReason ?? ""] ?? null,
          }
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        {run.ticketId || run.leadId ? (
          <Link
            href={
              run.ticketId
                ? ROUTES.businessTicket(run.ticketId)
                : ROUTES.businessLead(run.leadId as string)
            }
            className="block truncate text-[13px] font-bold text-foreground hover:text-primary"
            dir="auto"
          >
            {run.name || "بدون اسم"}
          </Link>
        ) : (
          <p className="truncate text-[13px] font-bold text-foreground" dir="auto">
            {run.name || "بدون اسم"}
          </p>
        )}
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          دخل {moment(run.startedAt)}
          {state.sub ? ` · ${state.sub}` : ""}
        </p>
      </div>
      <Pill tone={state.tone}>{state.label}</Pill>
    </li>
  )
}

function LogRow({ entry }: { entry: AutomationLogEntry }) {
  const mark = STEP[entry.stepType] ?? STEP.note
  return (
    <li className="flex items-start gap-2.5 py-2.5">
      <Badge mark={mark} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-bold text-foreground" dir="auto">
          {entry.status === "done" || !entry.detail
            ? entry.detail || mark.label
            : `${mark.label}: ${entry.detail}`}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          <span dir="auto">{entry.name || "بدون اسم"}</span> · {moment(entry.at)}
          {entry.clicks > 0 ? ` · ${formatNumber(entry.clicks)} ضغطة على الرابط` : ""}
        </p>
      </div>
      {entry.status === "done" ? null : (
        <Pill tone={entry.status === "failed" ? "bad" : "warn"}>
          {entry.status === "failed" ? "فشلت" : "تُخطّيت"}
        </Pill>
      )}
    </li>
  )
}

type DetailTab = "flow" | "people" | "log"

function DetailPanel({
  id,
  canManage,
  options,
  version,
  onToggle,
  onEdit,
  onCopy,
  onDelete,
}: {
  id: string
  canManage: boolean
  options: Awaited<ReturnType<typeof businessService.automationOptions>> | null
  // Bumped when the rule was changed from outside, to read it again.
  version: number
  onToggle: (rule: Automation, on: boolean) => void
  onEdit: (rule: AutomationDetail) => void
  onCopy: (rule: AutomationDetail) => void
  onDelete: (rule: AutomationDetail) => void
}) {
  const detail = useLoad(() => businessService.automation(id), [id, version])
  const [tab, setTab] = useState<DetailTab>("flow")
  const rule = detail.data && detail.data.id === id ? detail.data : null

  if (!rule) {
    return detail.error ? (
      <Panel>
        <p className="py-10 text-center text-sm text-muted-foreground">تعذّر تحميل الأتمتة.</p>
      </Panel>
    ) : (
      <SkeletonBlock className="h-[520px]" />
    )
  }
  const { stats } = rule
  const rate = stats.entered > 0 ? Math.round((stats.converted / stats.entered) * 100) : null
  const tabs: Array<[DetailTab, string]> = [
    ["flow", "المسار"],
    ["people", `من دخلها (${formatNumber(stats.entered)})`],
    ["log", "ما نُفِّذ"],
  ]

  return (
    <section className="rounded-2xl border border-border/70 bg-card shadow-xs">
      <header className="border-b border-border/70 p-4">
        <div className="flex items-start gap-3">
          <Badge mark={TRIGGER[rule.trigger.type]} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-extrabold text-foreground" dir="auto">
              {rule.name}
            </h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {triggerLine(rule.trigger, options)}
            </p>
          </div>
          <label className="flex shrink-0 items-center gap-2">
            <span
              className={cn(
                "text-xs font-bold",
                rule.enabled ? "text-emerald-600" : "text-muted-foreground"
              )}
            >
              {rule.enabled ? "مفعّلة" : "متوقفة"}
            </span>
            <AppSwitch
              checked={rule.enabled}
              disabled={!canManage}
              onCheckedChange={(on) => onToggle(rule, on)}
            />
          </label>
        </div>
        <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
          {[
            ["دخلوا", formatNumber(stats.entered)],
            ["داخلها الآن", formatNumber(stats.active)],
            ["رسائل", formatNumber(stats.messages)],
            ["تحويل", rate === null ? "—" : `${rate}%`],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-muted/50 px-1 py-2">
              <dd className="text-[15px] font-extrabold tabular-nums text-foreground">{value}</dd>
              <dt className="mt-0.5 text-[10.5px] font-semibold text-muted-foreground">{label}</dt>
            </div>
          ))}
        </dl>
        {stats.failed > 0 ? (
          <p className="mt-2 text-[11px] font-semibold text-rose-600">
            {formatNumber(stats.failed)} خطوة لم تنجح. التفاصيل في «ما نُفِّذ».
          </p>
        ) : null}
      </header>

      <div className="flex gap-1 border-b border-border/70 px-3 pt-2">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px border-b-2 px-2.5 pb-2 pt-1 text-[12.5px] font-bold transition-colors",
              tab === key
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="max-h-[560px] overflow-y-auto p-4">
        {tab === "flow" ? (
          <div className="rounded-2xl bg-[radial-gradient(circle,theme(colors.border)_1px,transparent_1px)] p-3 [background-size:14px_14px]">
            <FlowPreview trigger={rule.trigger} steps={rule.steps} options={options} />
          </div>
        ) : tab === "people" ? (
          rule.runs.length === 0 ? (
            <p className="py-10 text-center text-xs leading-6 text-muted-foreground">
              لم يدخلها أحد بعد.
              <br />
              {rule.enabled
                ? "يدخلها كل من ينطبق عليه شرط البداية من الآن."
                : "فعّلها ليدخلها من ينطبق عليه شرط البداية."}
            </p>
          ) : (
            <ul className="divide-y divide-border/60">
              {rule.runs.map((run) => (
                <RunRow key={run.id} run={run} steps={rule.steps.length} />
              ))}
            </ul>
          )
        ) : rule.log.length === 0 ? (
          <p className="py-10 text-center text-xs text-muted-foreground">لم تُنفَّذ خطوة بعد.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rule.log.map((entry) => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </ul>
        )}
      </div>

      {canManage ? (
        <footer className="flex flex-wrap items-center gap-2 border-t border-border/70 p-3">
          <AppButton size="sm" icon={<Pencil />} onClick={() => onEdit(rule)}>
            تعديل
          </AppButton>
          <AppButton size="sm" variant="outline" icon={<Copy />} onClick={() => onCopy(rule)}>
            نسخ
          </AppButton>
          <AppButton
            size="sm"
            variant="outline"
            icon={<Trash2 />}
            className="ms-auto text-rose-600 hover:text-rose-700"
            onClick={() => onDelete(rule)}
          >
            حذف
          </AppButton>
        </footer>
      ) : null}
    </section>
  )
}

// One page for two lists: the rules about sales, and the rules about support tickets. Each list
// has its own rules, its own ready-made ones and its own numbers.
export function BusinessAutomationPage({ scope = "sales" }: { scope?: "sales" | "tickets" }) {
  const onTickets = scope === "tickets"
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const list = useLoad(() => businessService.automations(), [])
  const options = useLoad(() => businessService.automationOptions(), [])
  const [category, setCategory] = useState<AutomationCategory | typeof ALL>(ALL)
  const [status, setStatus] = useState<StatusFilter>("all")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [showAllTemplates, setShowAllTemplates] = useState(false)
  const router = useRouter()
  // The builder is a page of its own: a new rule (blank, from a ready-made one, or as a copy),
  // or one being changed. Coming back from it, the rule that was saved is the one shown.
  const builder = {
    blank: () => router.push(`${ROUTES.businessAutomationNew}?scope=${scope}`),
    template: (key: string) =>
      router.push(`${ROUTES.businessAutomationNew}?scope=${scope}&template=${key}`),
    copy: (id: string) => router.push(`${ROUTES.businessAutomationNew}?scope=${scope}&copy=${id}`),
    edit: (id: string) => router.push(ROUTES.businessAutomationEdit(id)),
  }
  const cameFrom = useSearchParams().get("a")

  const items = (list.data?.items ?? []).filter(
    (item) => ON_TICKET.includes(item.trigger.type) === onTickets
  )
  // The numbers on top count this list's rules alone.
  const entered = items.reduce((sum, item) => sum + item.stats.entered, 0)
  const converted = items.reduce((sum, item) => sum + item.stats.converted, 0)
  const summary = list.data
    ? {
        ...list.data.summary,
        total: items.length,
        enabled: items.filter((item) => item.enabled).length,
        entered,
        converted,
        conversionRate: entered > 0 ? converted / entered : null,
      }
    : undefined
  // The first rule is shown beside the list until another is chosen.
  const first =
    (cameFrom && items.some((item) => item.id === cameFrom) ? cameFrom : null) ??
    items[0]?.id ??
    null
  useEffect(() => {
    if (selected && items.some((item) => item.id === selected)) return
    const timer = setTimeout(() => setSelected(first), 0)
    return () => clearTimeout(timer)
    // Only when the list itself changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, items.length])

  const refresh = async () => {
    await list.reload()
    setVersion((now) => now + 1)
  }

  async function toggle(rule: Automation, on: boolean) {
    if (on) {
      const gaps = gapsOf(rule)
      if (gaps.length > 0) {
        toast.error(gaps[0])
        builder.edit(rule.id)
        return
      }
    }
    try {
      await businessService.setAutomationEnabled(rule.id, on)
      toast.success(on ? "فُعّلت الأتمتة" : "أُوقفت الأتمتة")
      await refresh()
    } catch {
      toast.error(
        on && list.data && !list.data.madarCrm && !ON_TICKET.includes(rule.trigger.type)
          ? "أتمتة المبيعات تعمل مع نظام مدار لإدارة العملاء."
          : "تعذّر الحفظ. حاول مرة أخرى."
      )
    }
  }

  async function remove(rule: AutomationDetail) {
    const yes = await confirmAction({
      title: `حذف «${rule.name}»؟`,
      description:
        rule.stats.active > 0
          ? `داخلها الآن ${formatNumber(rule.stats.active)}، وستتوقف خطواتهم الباقية.`
          : "لن تُنفَّذ بعد الآن. ما أُرسل وما أُنشئ من مهام يبقى في سجل العملاء.",
      confirmLabel: "حذف",
      danger: true,
    })
    if (!yes) return
    try {
      await businessService.deleteAutomation(rule.id)
      toast.success("حُذفت الأتمتة")
      setSelected(null)
      await refresh()
    } catch {
      toast.error("تعذّر الحذف. حاول مرة أخرى.")
    }
  }

  const used = [...new Set(items.map((item) => item.category))]
  const term = search.trim().toLowerCase()
  const shown = items.filter(
    (item) =>
      (category === ALL || item.category === category) &&
      (status === "all" || (status === "on") === item.enabled) &&
      (!term || item.name.toLowerCase().includes(term))
  )
  const pool = onTickets ? TICKET_TEMPLATES : TEMPLATES
  const templates = showAllTemplates ? pool : pool.slice(0, 4)

  return (
    <>
      <PageHeader
        title={onTickets ? "أتمتة التذاكر" : "أتمتة المبيعات"}
        description={
          onTickets
            ? "قواعد تعمل على تذاكر الدعم: توزيع على الموظفين، تصعيد المتأخر، تذكير العميل، وإغلاق ما انتهى."
            : "اكتب القاعدة مرة واحدة: حين يحدث كذا، افعل كذا. ومدار ينفّذها عن فريقك مع كل عميل."
        }
      >
        {canManage ? (
          <AppButton icon={<Plus />} onClick={builder.blank}>
            أتمتة جديدة
          </AppButton>
        ) : null}
      </PageHeader>

      {list.data && !list.data.madarCrm && !onTickets ? (
        <p className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-sm leading-7 text-amber-800 dark:text-amber-200">
          أتمتة المبيعات تعمل حين تكون بيانات عملائك في نظام مدار لإدارة العملاء. أنت الآن على نظام
          خارجي، فتستطيع تجهيز قواعد المبيعات لكنها لا تُفعَّل. أتمتة التذاكر تعمل كما هي.{" "}
          <Link href={ROUTES.businessConnect} className="font-bold underline">
            إعدادات الربط
          </Link>
        </p>
      ) : null}

      {list.error && !list.data ? (
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل الأتمتة.{" "}
          <button className="font-bold text-primary" onClick={() => void list.reload()}>
            إعادة المحاولة
          </button>
        </p>
      ) : !list.data || !summary ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <SkeletonBlock key={index} className="h-28" />
            ))}
          </div>
          <SkeletonBlock className="h-72" />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {onTickets ? (
              <Kpi
                emphasis
                label="تذاكر مرّت بالأتمتة"
                value={formatNumber(summary.entered)}
                icon={<Send />}
                sub="كل تذكرة دخلت قاعدة من هذه القواعد"
              />
            ) : (
              <Kpi
                emphasis
                label="رسائل أُرسلت تلقائيًا"
                value={formatNumber(summary.sent)}
                icon={<Send />}
                delta={<Delta now={summary.sent} before={summary.sentBefore} />}
                sub="واتساب وبريد، في آخر 30 يومًا"
              />
            )}
            <Kpi
              label="إجمالي الأتمتة"
              value={formatNumber(summary.total)}
              icon={<Zap />}
              sub={
                <span className="font-semibold text-emerald-600">
                  {formatNumber(summary.enabled)} مفعّلة
                </span>
              }
            />
            <Kpi
              label={onTickets ? "انتهت محلولة أو مغلقة" : "معدل التحويل"}
              value={
                summary.conversionRate === null
                  ? "—"
                  : `${formatNumber(summary.conversionRate * 100)}%`
              }
              icon={<TrendingUp />}
              sub={
                onTickets
                  ? `${formatNumber(summary.converted)} من ${formatNumber(summary.entered)} تذكرة مرّت بالأتمتة`
                  : summary.entered > 0
                    ? `${formatNumber(summary.converted)} من ${formatNumber(summary.entered)} دخلوا أتمتة ثم تقدّموا في المبيعات`
                    : "من دخلوا أتمتة ثم تقدّموا في المبيعات"
              }
            />
          </div>

          <Panel
            title="قوالب جاهزة"
            hint="ابدأ بقالب لأكثر الحالات شيوعًا، ثم عدّله كما تريد قبل تفعيله."
            action={
              <button
                type="button"
                onClick={() => setShowAllTemplates((now) => !now)}
                className="shrink-0 text-xs font-bold text-primary hover:underline"
              >
                {showAllTemplates ? "عرض أقل" : `عرض الكل (${pool.length})`}
              </button>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {templates.map((template) => (
                <div
                  key={template.key}
                  className="flex flex-col rounded-2xl border border-border/70 bg-background p-3.5"
                >
                  <div className="flex items-center gap-2.5">
                    <Badge mark={{ ...template, label: "", hint: "" }} size="sm" />
                    <p className="text-[13.5px] font-extrabold text-foreground">{template.title}</p>
                  </div>
                  <p className="mt-2 flex-1 text-xs leading-6 text-muted-foreground">
                    {template.text}
                  </p>
                  <AppButton
                    size="sm"
                    variant="outline"
                    className="mt-3 w-full"
                    disabled={!canManage}
                    onClick={() => builder.template(template.key)}
                  >
                    استخدام القالب
                  </AppButton>
                </div>
              ))}
            </div>
          </Panel>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
            <Panel bodyClassName="p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
                <h2 className="flex items-center gap-2 text-[15px] font-bold text-foreground">
                  <Workflow className="size-4 text-primary" />
                  قائمة الأتمتة
                </h2>
                <div className="relative w-full sm:w-60">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <AppInput
                    value={search}
                    placeholder="بحث في الأتمتة…"
                    className="ps-9"
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 px-5 pt-3">
                <Chip active={category === ALL} onClick={() => setCategory(ALL)}>
                  الكل ({formatNumber(items.length)})
                </Chip>
                {used.map((key) => (
                  <Chip key={key} active={category === key} onClick={() => setCategory(key)}>
                    {CATEGORY[key].label}
                  </Chip>
                ))}
                <span className="mx-1 h-5 w-px bg-border" />
                {(
                  [
                    ["all", "كل الحالات"],
                    ["on", "مفعّلة"],
                    ["off", "متوقفة"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatus(key)}
                    className={cn(
                      "h-8 rounded-full px-3 text-xs font-semibold transition-colors",
                      status === key
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {items.length === 0 ? (
                <div className="px-5 py-14 text-center">
                  <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                    <Layers className="size-6" />
                  </span>
                  <p className="mt-3 text-sm font-bold text-foreground">لا توجد أتمتة بعد</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-6 text-muted-foreground">
                    اختر قالبًا جاهزًا من الأعلى، أو ابدأ من الصفر بزر «أتمتة جديدة».
                  </p>
                </div>
              ) : shown.length === 0 ? (
                <p className="px-5 py-12 text-center text-sm text-muted-foreground">
                  لا شيء يطابق البحث.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-border/60 border-t border-border/60">
                  {shown.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "flex items-center gap-3 px-5 py-3 transition-colors",
                        selected === item.id ? "bg-primary/[0.05]" : "hover:bg-muted/40"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelected(item.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-start"
                      >
                        <Badge mark={TRIGGER[item.trigger.type]} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span
                              className="truncate text-[13.5px] font-extrabold text-foreground"
                              dir="auto"
                            >
                              {item.name}
                            </span>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10.5px] font-bold",
                                CATEGORY[item.category].tone
                              )}
                            >
                              {CATEGORY[item.category].label}
                            </span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {triggerLine(item.trigger, options.data)} ·{" "}
                            {formatNumber(item.steps.length)} خطوات
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] font-semibold tabular-nums text-muted-foreground">
                            {results(item).map((part, index) => (
                              <span key={part} className="flex items-center gap-2">
                                {index > 0 ? <span className="h-3 w-px bg-border" /> : null}
                                {part}
                              </span>
                            ))}
                            <span className="h-3 w-px bg-border" />
                            <span>عُدّلت {formatFullDay(item.updatedAt)}</span>
                          </span>
                        </span>
                      </button>
                      <span className="hidden sm:inline-flex">
                        <Pill tone={item.enabled ? "good" : "neutral"}>
                          {item.enabled ? "مفعّلة" : "متوقفة"}
                        </Pill>
                      </span>
                      <AppSwitch
                        checked={item.enabled}
                        disabled={!canManage}
                        aria-label={item.enabled ? "إيقاف" : "تفعيل"}
                        onCheckedChange={(on) => void toggle(item, on)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            {selected ? (
              <DetailPanel
                id={selected}
                canManage={canManage}
                options={options.data}
                version={version}
                onToggle={(rule, on) => void toggle(rule, on)}
                onEdit={(rule) => builder.edit(rule.id)}
                onCopy={(rule) => builder.copy(rule.id)}
                onDelete={(rule) => void remove(rule)}
              />
            ) : (
              <Panel>
                <div className="py-12 text-center">
                  <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                    <ListChecks className="size-6" />
                  </span>
                  <p className="mt-3 text-xs leading-6 text-muted-foreground">
                    اختر أتمتة من القائمة لترى مسارها ومن دخلها.
                  </p>
                </div>
              </Panel>
            )}
          </div>
        </>
      )}
    </>
  )
}
