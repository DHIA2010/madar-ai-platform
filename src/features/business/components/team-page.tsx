"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import {
  ArrowLeft,
  CircleAlert,
  Clock3,
  Handshake,
  Lightbulb,
  PhoneCall,
  Timer,
  Trophy,
  UserRoundCheck,
  Users,
  Wallet,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppDrawer } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  BusinessRange,
  TeamMember,
  TeamMemberDetail,
  TeamNote,
  TeamReport,
} from "../types/business.types"
import {
  formatDay,
  formatMoney,
  formatNumber,
  formatPercent,
  Kpi,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  quoted,
  RangePicker,
  SkeletonBlock,
  SourceIcon,
  useBusinessRange,
} from "./business-ui"
import { Chip } from "./campaigns-page"

// The sales team: what each salesperson received, followed up and closed -- and where leads are
// lost on the way. A lead belongs to the person named on it («المسؤول»), a deal to the person
// named on it or to its lead's person.

const CURRENCY = "SAR"
const NOBODY = "غير مُسنَد"
const percent = (value: number | null) => formatPercent(value, 0)
const nameOf = (member: { name: string | null }) => member.name ?? NOBODY

// Hours in the unit that reads best: minutes under an hour, days from two days up.
function hoursText(hours: number | null) {
  if (hours === null) return "—"
  if (hours < 1) return `${formatNumber(Math.max(Math.round(hours * 60), 1))} دقيقة`
  if (hours < 48) return `${formatNumber(hours, hours < 10 ? 1 : 0)} ساعة`
  return `${formatNumber(hours / 24, 1)} يوم`
}

const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-4 py-3 text-[13px] text-foreground tabular-nums"

type Metric = "revenue" | "leads" | "conversionRate" | "winRate" | "workedRate"

const METRICS: Array<{ key: Metric; label: string; hint: string }> = [
  { key: "revenue", label: "الإيراد", hint: "قيمة الصفقات الرابحة" },
  { key: "leads", label: "العملاء المستلَمون", hint: "العملاء المحتملون المُسنَدون له" },
  { key: "workedRate", label: "نسبة المتابعة", hint: "من عملائه، كم خرج من حالة «جديد»" },
  { key: "conversionRate", label: "التحويل إلى عميل", hint: "من عملائه، كم أصبح عميلًا فعليًا" },
  { key: "winRate", label: "نسبة الفوز", hint: "الرابحة من الصفقات المغلقة" },
]

function metricText(metric: Metric, value: number | null) {
  if (metric === "revenue") return formatMoney(value ?? 0, CURRENCY)
  if (metric === "leads") return formatNumber(value ?? 0)
  return percent(value)
}

export function BusinessTeamPage() {
  const { range, setRange, query, key } = useBusinessRange()
  const report = useLoad(() => businessService.team(query), [key])
  const [opened, setOpened] = useState<string | null>(null)
  const data = report.data
  const empty = data !== null && data.totals.leads === 0 && data.totals.deals === 0
  const nobodyNamed = data !== null && !empty && data.members.length === 0

  return (
    <>
      <PageHeader
        title="فريق المبيعات"
        description="ما استلمه كل مندوب، ما تابعه وما أغلقه، وأين يضيع العملاء في الطريق."
      >
        <RangePicker range={range} onChange={setRange} />
      </PageHeader>

      {report.error && !data ? (
        <Panel>
          <p className="py-10 text-center text-sm text-muted-foreground">
            تعذّر التحميل.{" "}
            <button className="font-bold text-primary" onClick={() => void report.reload()}>
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : !data ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
              <SkeletonBlock key={index} className="h-28" />
            ))}
          </div>
          <SkeletonBlock className="h-72" />
        </div>
      ) : empty ? (
        <Panel>
          <EmptyState
            title="لا عملاء ولا صفقات في هذه الفترة"
            text="وسّع الفترة، أو استورد العملاء والصفقات من نظامك ومعها عمود «المسؤول» ليظهر أداء كل مندوب."
          />
        </Panel>
      ) : (
        <div className={cn("space-y-5 transition-opacity", report.loading && "opacity-60")}>
          <TeamKpis totals={data.totals} />
          {nobodyNamed ? (
            <Panel>
              <EmptyState
                title="لا أحد مُسنَد إليه عملاء بعد"
                text="افتح أي عميل محتمل واختر المندوب المسؤول عنه، أو استورد ملف العملاء ومعه عمود «المسؤول»."
              />
            </Panel>
          ) : (
            <>
              <div className="grid gap-5 xl:grid-cols-5">
                <Compare className="xl:col-span-3" members={data.members} totals={data.totals} />
                <Panel
                  className="xl:col-span-2"
                  title="أين يضيع العملاء"
                  hint="أبرز ما في أرقام الفريق في هذه الفترة."
                >
                  <Notes notes={data.notes} />
                </Panel>
              </div>
              <Panel
                title="تفاصيل كل مندوب"
                hint="اضغط على أي مندوب لترى قمعه، مصادر عملائه، وما ينتظره الآن."
                bodyClassName="px-0 pb-2"
              >
                <MembersTable data={data} onOpen={setOpened} />
              </Panel>
              <LostReasons reasons={data.lostReasons} lost={data.totals.lost} />
            </>
          )}
        </div>
      )}

      <MemberDrawer memberKey={opened} query={query} onClose={() => setOpened(null)} />
    </>
  )
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <UserRoundCheck className="size-6" />
      </span>
      <p className="mt-4 text-[15px] font-bold text-foreground">{title}</p>
      <p className="mt-1 text-[13px] leading-6 text-muted-foreground">{text}</p>
      <AppButton variant="outline" className="mt-4" asChild>
        <Link href={ROUTES.businessLeads}>
          العملاء المحتملون
          <ArrowLeft className="size-4" />
        </Link>
      </AppButton>
    </div>
  )
}

function TeamKpis({ totals }: { totals: TeamMember }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi
        label="العملاء المستلَمون"
        value={formatNumber(totals.leads)}
        sub={`${formatNumber(totals.deals)} صفقة فُتحت في الفترة`}
        icon={<Users />}
      />
      <Kpi
        label="نسبة المتابعة"
        value={percent(totals.workedRate)}
        sub={`${formatNumber(totals.untouched)} ما زالوا في حالة «جديد»`}
        icon={<PhoneCall />}
      />
      <Kpi
        label="زمن أول تواصل"
        value={hoursText(totals.responseHours)}
        sub={
          totals.responseLeads > 0
            ? `الوسيط من وصول العميل إلى أول تواصل · ${formatNumber(totals.responseLeads)} عميل`
            : "يُسجَّل من الآن: لحظة خروج العميل من حالة «جديد»"
        }
        icon={<Timer />}
      />
      <Kpi
        label="بانتظار المتابعة"
        value={formatNumber(totals.waiting)}
        sub="جدد منذ يومين أو أكثر بلا أي متابعة"
        icon={<Clock3 />}
      />
      <Kpi
        label="التحويل إلى عميل"
        value={percent(totals.conversionRate)}
        sub={`${formatNumber(totals.converted)} أصبحوا عملاء فعليين`}
        icon={<UserRoundCheck />}
      />
      <Kpi
        label="نسبة الفوز بالصفقات"
        value={percent(totals.winRate)}
        sub={`${formatNumber(totals.won)} رابحة · ${formatNumber(totals.lost)} خاسرة · ${formatNumber(totals.open)} مفتوحة`}
        icon={<Handshake />}
      />
      <div className="sm:col-span-2 [&>div]:h-full">
        <Kpi
          label="الإيراد"
          value={formatMoney(totals.revenue, CURRENCY)}
          sub={
            totals.averageDeal === null
              ? "لا صفقات رابحة بعد"
              : `متوسط الصفقة ${formatMoney(totals.averageDeal, CURRENCY)}${
                  totals.daysToWin === null
                    ? ""
                    : ` · تُغلق في ${formatNumber(totals.daysToWin, 1)} يوم`
                }`
          }
          icon={<Wallet />}
          emphasis
        />
      </div>
    </div>
  )
}

// One measure, everyone side by side. A line marks the team's own figure on the rate measures.
function Compare({
  members,
  totals,
  className,
}: {
  members: TeamMember[]
  totals: TeamMember
  className?: string
}) {
  const [metric, setMetric] = useState<Metric>("revenue")
  const chosen = METRICS.find((entry) => entry.key === metric) ?? METRICS[0]
  const isRate = metric !== "revenue" && metric !== "leads"
  const rows = [...members].sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1))
  const top = Math.max(...rows.map((row) => row[metric] ?? 0), isRate ? (totals[metric] ?? 0) : 0)
  const teamAt = isRate && top > 0 && totals[metric] !== null ? (totals[metric] ?? 0) / top : null
  return (
    <Panel className={className} title="مقارنة الفريق" hint={chosen.hint}>
      <div className="mb-4 flex flex-wrap gap-1.5">
        {METRICS.map((entry) => (
          <Chip key={entry.key} active={metric === entry.key} onClick={() => setMetric(entry.key)}>
            {entry.label}
          </Chip>
        ))}
      </div>
      <ul className="space-y-3">
        {rows.map((row) => {
          const value = row[metric]
          const width = top > 0 && value ? Math.max((value / top) * 100, 1.5) : 0
          return (
            <li key={row.key} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3">
              <span className="truncate text-[13px] font-semibold text-foreground" dir="auto">
                {nameOf(row)}
              </span>
              <span className="relative h-6 rounded-md bg-muted/60">
                <span
                  className="absolute inset-y-0 start-0 rounded-md bg-[var(--chart-1)]"
                  style={{ width: `${width}%` }}
                />
                {teamAt !== null ? (
                  <span
                    className="absolute -inset-y-1 w-0.5 rounded bg-foreground/70"
                    style={{ insetInlineStart: `${teamAt * 100}%` }}
                    title={`متوسط الفريق ${percent(totals[metric])}`}
                  />
                ) : null}
              </span>
              <span className="min-w-16 text-end text-[13px] font-bold text-foreground tabular-nums">
                {metricText(metric, value)}
              </span>
            </li>
          )
        })}
      </ul>
      {teamAt !== null ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-3.5 w-0.5 rounded bg-foreground/70" />
          الخط يمثل متوسط الفريق: {percent(totals[metric])}
        </p>
      ) : null}
    </Panel>
  )
}

function wordNote(note: TeamNote) {
  const who = note.name ? quoted(note.name) : NOBODY
  const count = formatNumber(note.count ?? 0)
  const part = percent(note.share ?? null)
  const team = percent(note.teamShare ?? null)
  switch (note.kind) {
    case "unassigned":
      return {
        warn: true,
        title: "عملاء بلا مندوب",
        text: `${count} من العملاء (${part}) لم يُسنَدوا لأحد، فلا أحد مسؤول عن متابعتهم.`,
      }
    case "waiting":
      return {
        warn: true,
        title: "عملاء ينتظرون المتابعة",
        text: `لدى ${who} ${count} من العملاء الجدد منذ يومين أو أكثر بلا أي متابعة.`,
      }
    case "slow_follow_up":
      return {
        warn: true,
        title: "متابعة أقل من الفريق",
        text: `${who} تابع ${part} من عملائه، ومتوسط الفريق ${team}.`,
      }
    case "slow_response":
      return {
        warn: true,
        title: "تواصل أبطأ من الفريق",
        text: `${who} يتواصل مع العميل الجديد بعد ${hoursText(note.hours ?? null)}، والفريق بعد ${hoursText(note.teamHours ?? null)}.`,
      }
    case "low_win_rate":
      return {
        warn: true,
        title: "نسبة فوز أقل من الفريق",
        text: `${who} يفوز بـ ${part} من صفقاته المغلقة، ومتوسط الفريق ${team}.`,
      }
    case "overloaded":
      return {
        warn: true,
        title: "توزيع غير متوازن",
        text: `${who} استلم ${count} من العملاء (${part} من الكل). توزيع أعدل يسرّع المتابعة.`,
      }
    case "lost_reason":
      return {
        warn: true,
        title: "أكثر سبب للخسارة",
        text: `${quoted(note.reason ?? "")} سبب ${count} من الصفقات الخاسرة (${part}).`,
      }
    default:
      return {
        warn: false,
        title: "الأفضل تحويلًا",
        text: `${who} حوّل ${part} من عملائه إلى عملاء فعليين، ومتوسط الفريق ${team}.`,
      }
  }
}

function Notes({ notes }: { notes: TeamNote[] }) {
  if (notes.length === 0) {
    return (
      <p className="text-sm leading-6 text-muted-foreground">
        لا ملاحظات الآن. تظهر هنا الفجوات عند توفر عملاء وصفقات كافية للمقارنة.
      </p>
    )
  }
  return (
    <ul className="space-y-3">
      {notes.map((note) => {
        const view = wordNote(note)
        return (
          <li key={`${note.kind}-${note.name ?? ""}`} className="flex gap-3">
            <span
              className={cn(
                "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4",
                view.warn
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              )}
            >
              {view.warn ? (
                <CircleAlert />
              ) : note.kind === "top_closer" ? (
                <Trophy />
              ) : (
                <Lightbulb />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-foreground">{view.title}</p>
              <p className="mt-0.5 text-[13px] leading-6 text-muted-foreground">{view.text}</p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function MembersTable({ data, onOpen }: { data: TeamReport; onOpen: (key: string) => void }) {
  const rows = data.unassigned ? [...data.members, data.unassigned] : data.members
  const cells = (row: TeamMember) => (
    <>
      <td className={CELL}>{formatNumber(row.leads)}</td>
      <td className={CELL}>
        <span className="inline-flex items-baseline gap-2">
          {formatNumber(row.worked)}
          <span className="text-xs text-muted-foreground">{percent(row.workedRate)}</span>
        </span>
      </td>
      <td className={cn(CELL, row.waiting > 0 && "font-bold text-amber-600 dark:text-amber-400")}>
        {formatNumber(row.waiting)}
      </td>
      <td className={CELL}>{hoursText(row.responseHours)}</td>
      <td className={CELL}>{formatNumber(row.sql)}</td>
      <td className={CELL}>{formatNumber(row.deals)}</td>
      <td className={CELL}>{formatNumber(row.won)}</td>
      <td className={CELL}>{formatNumber(row.lost)}</td>
      <td className={CELL}>{percent(row.winRate)}</td>
      <td className={CELL}>{percent(row.conversionRate)}</td>
      <td className={cn(CELL, "font-extrabold")}>{formatMoney(row.revenue, CURRENCY)}</td>
      <td className={CELL}>{formatMoney(row.pipeline, CURRENCY)}</td>
      <td className={CELL}>
        {row.daysToWin === null ? "—" : `${formatNumber(row.daysToWin, 1)} يوم`}
      </td>
    </>
  )
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border/70 bg-muted/30">
            <th className={HEAD}>المندوب</th>
            <th className={HEAD}>العملاء</th>
            <th className={HEAD}>تمت متابعتهم</th>
            <th className={HEAD}>بانتظار المتابعة</th>
            <th className={HEAD}>زمن أول تواصل</th>
            <th className={HEAD}>مؤهلون للبيع</th>
            <th className={HEAD}>الصفقات</th>
            <th className={HEAD}>رابحة</th>
            <th className={HEAD}>خاسرة</th>
            <th className={HEAD}>نسبة الفوز</th>
            <th className={HEAD}>التحويل إلى عميل</th>
            <th className={HEAD}>الإيراد</th>
            <th className={HEAD}>صفقات مفتوحة</th>
            <th className={HEAD}>مدة الإغلاق</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              onClick={() => onOpen(row.key)}
              className="cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/40"
            >
              <td className="px-4 py-3">
                <span className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-extrabold",
                      row.name ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {row.name ? row.name.slice(0, 1) : "؟"}
                  </span>
                  <span
                    className={cn(
                      "text-[13px] font-bold",
                      row.name ? "text-foreground" : "text-muted-foreground"
                    )}
                    dir="auto"
                  >
                    {nameOf(row)}
                  </span>
                </span>
              </td>
              {cells(row)}
            </tr>
          ))}
          <tr className="bg-muted/30 font-bold">
            <td className="px-4 py-3 text-[13px] font-extrabold text-foreground">الفريق كله</td>
            {cells(data.totals)}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function ReasonBars({
  reasons,
  total,
}: {
  reasons: Array<{ reason: string | null; count: number }>
  total: number
}) {
  const top = Math.max(...reasons.map((entry) => entry.count), 1)
  return (
    <ul className="space-y-2.5">
      {reasons.map((entry) => (
        <li
          key={entry.reason ?? "none"}
          className="grid grid-cols-[9rem_1fr_auto] items-center gap-3"
        >
          <span className="truncate text-[13px] font-semibold text-foreground" dir="auto">
            {entry.reason ?? "بلا سبب مكتوب"}
          </span>
          <span className="relative h-5 rounded-md bg-muted/60">
            <span
              className="absolute inset-y-0 start-0 rounded-md bg-[var(--chart-2)]"
              style={{ width: `${Math.max((entry.count / top) * 100, 2)}%` }}
            />
          </span>
          <span className="min-w-20 text-end text-[13px] font-bold text-foreground tabular-nums">
            <span className="inline-flex items-baseline gap-2">
              {formatNumber(entry.count)}
              <span className="text-xs font-normal text-muted-foreground">
                {percent(total > 0 ? entry.count / total : null)}
              </span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function LostReasons({ reasons, lost }: { reasons: TeamReport["lostReasons"]; lost: number }) {
  if (reasons.length === 0) return null
  return (
    <Panel title="أسباب خسارة الصفقات" hint="من الصفقات التي فُتحت في هذه الفترة وأُغلقت خاسرة.">
      <ReasonBars reasons={reasons} total={lost} />
    </Panel>
  )
}

// ---- One salesperson ----

function MemberDrawer({
  memberKey,
  query,
  onClose,
}: {
  memberKey: string | null
  query: BusinessRange
  onClose: () => void
}) {
  // The answer is kept with the request it answers, so another person or range never shows the
  // previous one's numbers.
  const [loaded, setLoaded] = useState<{
    request: string
    detail: TeamMemberDetail | null
  } | null>(null)
  const { startDate, endDate } = query
  const request = `${memberKey}|${startDate}|${endDate}`
  const detail = loaded?.request === request ? loaded.detail : null
  const failed = loaded?.request === request && loaded.detail === null

  useEffect(() => {
    if (memberKey === null) return
    let live = true
    const asked = `${memberKey}|${startDate}|${endDate}`
    businessService
      .teamMember({ name: memberKey, startDate, endDate })
      .then((result) => {
        if (live) setLoaded({ request: asked, detail: result })
      })
      .catch(() => {
        if (live) setLoaded({ request: asked, detail: null })
      })
    return () => {
      live = false
    }
  }, [memberKey, startDate, endDate])

  const leadsLink = () => {
    const params = new URLSearchParams({ owner: detail?.member.name ?? "" })
    if (startDate) params.set("from", startDate)
    if (endDate) params.set("to", endDate)
    return `${ROUTES.businessLeads}?${params.toString()}`
  }

  return (
    <AppDrawer
      open={memberKey !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      side="right"
      contentClassName="biz-area w-full overflow-y-auto sm:max-w-xl"
      title={detail ? nameOf(detail.member) : "المندوب"}
      description="أرقامه في الفترة المختارة مقارنة بمتوسط الفريق."
    >
      {failed ? (
        <p className="py-10 text-center text-sm text-muted-foreground">تعذّر التحميل.</p>
      ) : !detail ? (
        <div className="space-y-3 pt-4">
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-48" />
          <SkeletonBlock className="h-32" />
        </div>
      ) : (
        <div dir="rtl" className="space-y-6 pt-2">
          <div className="grid grid-cols-2 gap-3">
            <Stat
              label="الإيراد"
              value={formatMoney(detail.member.revenue, CURRENCY)}
              sub={`${formatNumber(detail.member.won)} صفقة رابحة`}
            />
            <Stat
              label="صفقات مفتوحة"
              value={formatMoney(detail.member.pipeline, CURRENCY)}
              sub={`${formatNumber(detail.member.open)} صفقة`}
            />
            <Stat
              label="نسبة الفوز"
              value={percent(detail.member.winRate)}
              sub={`الفريق ${percent(detail.team.winRate)}`}
              low={isLow(detail.member.winRate, detail.team.winRate)}
            />
            <Stat
              label="زمن أول تواصل"
              value={hoursText(detail.member.responseHours)}
              sub={
                detail.team.responseHours === null
                  ? "لا تواصل مسجَّل بعد"
                  : `الفريق ${hoursText(detail.team.responseHours)}`
              }
              low={
                detail.member.responseHours !== null &&
                detail.team.responseHours !== null &&
                detail.member.responseHours > detail.team.responseHours * 1.25
              }
            />
            <Stat
              label="نسبة المتابعة"
              value={percent(detail.member.workedRate)}
              sub={`الفريق ${percent(detail.team.workedRate)}`}
              low={isLow(detail.member.workedRate, detail.team.workedRate)}
            />
            <Stat
              label="مدة إغلاق الصفقة"
              value={
                detail.member.daysToWin === null
                  ? "—"
                  : `${formatNumber(detail.member.daysToWin, 1)} يوم`
              }
              sub={
                detail.team.daysToWin === null
                  ? "لا صفقات رابحة للمقارنة"
                  : `الفريق ${formatNumber(detail.team.daysToWin, 1)} يوم`
              }
            />
          </div>

          <section>
            <SectionTitle
              title="القمع: من الاستلام إلى العميل"
              hint="كل خطوة كنسبة من عملائه، وبجانبها نسبة الفريق. الخطوة التي يهبط فيها عن الفريق هي الفجوة."
            />
            <FunnelSteps member={detail.member} team={detail.team} />
          </section>

          {detail.waitingTotal > 0 ? (
            <section>
              <SectionTitle
                title={`ينتظرون متابعته الآن (${formatNumber(detail.waitingTotal)})`}
                hint="عملاء جدد منذ يومين أو أكثر، الأقدم أولًا."
              />
              <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
                {detail.waiting.map((lead) => (
                  <li key={lead.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <SourceIcon platform={lead.platform} />
                      <span className="min-w-0">
                        <span
                          className="block truncate text-[13px] font-semibold text-foreground"
                          dir="auto"
                        >
                          {lead.name || lead.company || "عميل محتمل"}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {PLATFORM_LABEL[lead.platform]} · {formatDay(lead.leadAt)}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-bold text-amber-600 tabular-nums dark:text-amber-400">
                      منذ {formatNumber(lead.days)} يوم
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.weeks.length > 0 ? (
            <section>
              <SectionTitle
                title="أسبوعًا بأسبوع"
                hint="العملاء الذين استلمهم والصفقات التي ربحها."
              />
              <Weeks weeks={detail.weeks} />
            </section>
          ) : null}

          {detail.sources.length > 0 ? (
            <section>
              <SectionTitle
                title="من أين يأتي عملاؤه"
                hint="وكم منهم أصبح عميلًا فعليًا من كل مصدر."
              />
              <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
                {detail.sources.map((source) => (
                  <li
                    key={source.platform}
                    className="flex items-center justify-between gap-3 px-3 py-2.5"
                  >
                    <span className="flex items-center gap-2.5 text-[13px] font-semibold text-foreground">
                      <SourceIcon platform={source.platform} />
                      {PLATFORM_LABEL[source.platform]}
                    </span>
                    <span className="text-[13px] text-muted-foreground tabular-nums">
                      <span className="font-bold text-foreground">
                        {formatNumber(source.leads)}
                      </span>{" "}
                      عميل · تحويل{" "}
                      <span className="font-bold text-foreground">
                        {percent(source.leads > 0 ? source.converted / source.leads : null)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.lostReasons.length > 0 ? (
            <section>
              <SectionTitle title="لماذا يخسر صفقاته" />
              <ReasonBars reasons={detail.lostReasons} total={detail.member.lost} />
            </section>
          ) : null}

          {detail.openDeals.length > 0 ? (
            <section>
              <SectionTitle
                title="صفقاته المفتوحة"
                hint="الأقدم أولًا: كلما طالت قلّ احتمال إغلاقها."
              />
              <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
                {detail.openDeals.map((deal) => (
                  <li key={deal.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <span className="min-w-0">
                      <span
                        className="block truncate text-[13px] font-semibold text-foreground"
                        dir="auto"
                      >
                        {deal.title}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        مفتوحة منذ {formatNumber(deal.days)} يوم
                      </span>
                    </span>
                    <span className="shrink-0 text-[13px] font-extrabold text-foreground tabular-nums">
                      {formatMoney(deal.amount, CURRENCY)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {detail.member.name ? (
            <AppButton variant="outline" className="w-full" asChild>
              <Link href={leadsLink()}>
                عرض عملائه المحتملين
                <ArrowLeft className="size-4" />
              </Link>
            </AppButton>
          ) : null}
        </div>
      )}
    </AppDrawer>
  )
}

// Clearly under the team's figure (by a fifth or more).
const isLow = (mine: number | null, team: number | null) =>
  mine !== null && team !== null && team > 0 && mine < team * 0.8

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-2.5">
      <h3 className="text-[13.5px] font-bold text-foreground">{title}</h3>
      {hint ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function Stat({
  label,
  value,
  sub,
  low = false,
}: {
  label: string
  value: string
  sub: string
  low?: boolean
}) {
  return (
    <div className="rounded-xl border border-border/70 p-3">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-extrabold leading-7 text-foreground tabular-nums">{value}</p>
      <p
        className={cn(
          "mt-0.5 text-xs",
          low ? "font-bold text-amber-600 dark:text-amber-400" : "text-muted-foreground"
        )}
      >
        {sub}
      </p>
    </div>
  )
}

function FunnelSteps({ member, team }: { member: TeamMember; team: TeamMember }) {
  const steps = [
    { label: "استلمهم", mine: member.leads, all: team.leads },
    { label: "تابعهم", mine: member.worked, all: team.worked },
    { label: "مؤهلون تسويقيًا", mine: member.mql, all: team.mql },
    { label: "مؤهلون للبيع", mine: member.sql, all: team.sql },
    { label: "أصبحوا عملاء", mine: member.converted, all: team.converted },
  ]
  return (
    <ul className="space-y-2.5">
      {steps.map((step, index) => {
        const mine = member.leads > 0 ? step.mine / member.leads : null
        const all = team.leads > 0 ? step.all / team.leads : null
        const low = index > 0 && isLow(mine, all)
        return (
          <li key={step.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-semibold text-foreground">{step.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                <span className="text-[13px] font-bold text-foreground">
                  {formatNumber(step.mine)}
                </span>
                {index > 0 ? (
                  <>
                    {" "}
                    · {percent(mine)} ·{" "}
                    <span className={cn(low && "font-bold text-amber-600 dark:text-amber-400")}>
                      الفريق {percent(all)}
                    </span>
                  </>
                ) : null}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-muted/60">
              <div
                className={cn("h-full rounded-full", low ? "bg-amber-500" : "bg-[var(--chart-1)]")}
                style={{ width: `${Math.max((mine ?? 0) * 100, step.mine > 0 ? 2 : 0)}%` }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Weeks({ weeks }: { weeks: TeamMemberDetail["weeks"] }) {
  const top = Math.max(...weeks.map((week) => week.leads), 1)
  return (
    <ul className="space-y-2">
      {weeks.map((week) => (
        <li key={week.week} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3">
          <span className="text-xs text-muted-foreground tabular-nums">{formatDay(week.week)}</span>
          <span className="relative h-4 rounded bg-muted/60">
            <span
              className="absolute inset-y-0 start-0 rounded bg-[var(--chart-1)]"
              style={{ width: `${(week.leads / top) * 100}%` }}
            />
          </span>
          <span className="min-w-28 text-end text-xs text-muted-foreground tabular-nums">
            <span className="font-bold text-foreground">{formatNumber(week.leads)}</span> عميل ·{" "}
            <span className="font-bold text-foreground">{formatNumber(week.won)}</span> رابحة
          </span>
        </li>
      ))}
    </ul>
  )
}
