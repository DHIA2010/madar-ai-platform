"use client"

import { useState } from "react"
import Link from "next/link"
import {
  ArrowLeft,
  BadgeCheck,
  Banknote,
  CircleAlert,
  Coins,
  FlaskConical,
  Lightbulb,
  PlugZap,
  Radar,
  Sparkles,
  TrendingUp,
  Trophy,
  Upload,
  Users,
  Wallet,
} from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { HomeTargetCard } from "@/features/home-targets"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessNote, BusinessOverview, BusinessSetup } from "../types/business.types"
import {
  Delta,
  formatCompact,
  formatDay,
  formatMoney,
  formatNumber,
  formatPercent,
  formatRoas,
  Kpi,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  quoted,
  RangePicker,
  SkeletonBlock,
  SourceCell,
  SourceIcon,
  useBusinessRange,
} from "./business-ui"

export function BusinessOverviewPage() {
  const { range, setRange, query, key } = useBusinessRange()
  const setup = useLoad(() => businessService.setup(), [])
  const overview = useLoad(() => businessService.overview(query), [key])
  const [working, setWorking] = useState(false)

  async function sample(load: boolean) {
    setWorking(true)
    try {
      if (load) await businessService.loadSample()
      else await businessService.clearSample()
      await Promise.all([setup.reload(), overview.reload()])
      toast.success(load ? "أضفنا البيانات التجريبية" : "أزلنا البيانات التجريبية")
    } catch {
      toast.error("تعذّر تنفيذ الطلب. حاول مرة أخرى.")
    } finally {
      setWorking(false)
    }
  }

  const data = overview.data
  const empty = setup.data !== null && setup.data.counts.leads === 0

  return (
    <>
      <PageHeader
        title="نظرة عامة"
        description="من ريال الإعلان إلى ريال الإيراد: ماذا أنفقت، وكم عميلًا وصفقة عاد عليك."
      >
        <RangePicker range={range} onChange={setRange} />
      </PageHeader>

      {setup.data?.hasSample ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-800 dark:text-amber-200">
            <FlaskConical className="size-4.5 shrink-0" />
            تعرض الصفحات الآن بيانات تجريبية لتجربة المنصة. أزلها عند إدخال بياناتك.
          </div>
          <AppButton variant="outline" size="sm" onClick={() => sample(false)} loading={working}>
            إزالة البيانات التجريبية
          </AppButton>
        </div>
      ) : null}

      {overview.error && !data ? (
        <Panel>
          <p className="py-10 text-center text-sm text-muted-foreground">
            تعذّر تحميل الأرقام.{" "}
            <button className="font-bold text-primary" onClick={() => void overview.reload()}>
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : empty ? (
        <GetStarted setup={setup.data} onSample={() => sample(true)} working={working} />
      ) : !data ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <SkeletonBlock key={index} className="h-[118px]" />
            ))}
          </div>
          <SkeletonBlock className="h-80" />
        </div>
      ) : (
        <Dashboard data={data} loading={overview.loading} />
      )}
    </>
  )
}

function Dashboard({ data, loading }: { data: BusinessOverview; loading: boolean }) {
  const { totals, previous, currency } = data
  return (
    <div className={cn("space-y-5 transition-opacity", loading && "opacity-60")}>
      {data.spendFailed ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-800 dark:text-rose-200">
          <CircleAlert className="size-4.5 shrink-0" />
          تعذّرت قراءة الإنفاق الإعلاني الآن، فالتكاليف والعائد غير مكتملة. بقية الأرقام صحيحة.
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="الإنفاق الإعلاني"
          value={formatMoney(totals.spend, currency)}
          delta={<Delta now={totals.spend} before={previous.spend} goodWhenDown />}
          sub={`${formatNumber(totals.clicks)} نقرة على الإعلانات`}
          icon={<Wallet />}
        />
        <Kpi
          label="العملاء المحتملون"
          value={formatNumber(totals.leads)}
          delta={<Delta now={totals.leads} before={previous.leads} />}
          sub={
            totals.costPerLead === null
              ? `${formatNumber(totals.sql)} منهم مؤهلون للمبيعات`
              : `تكلفة العميل ${formatMoney(totals.costPerLead, currency)}`
          }
          icon={<Users />}
        />
        <Kpi
          label="الإيراد من الصفقات المكسوبة"
          value={formatMoney(totals.revenue, currency)}
          delta={<Delta now={totals.revenue} before={previous.revenue} />}
          sub={`${formatNumber(totals.won)} صفقة مكسوبة`}
          icon={<Trophy />}
        />
        <Kpi
          emphasis
          label="العائد على الإنفاق الإعلاني"
          value={formatRoas(totals.roas)}
          delta={<Delta now={totals.roas} before={previous.roas} />}
          sub={
            totals.roas === null
              ? "يظهر عند وجود إنفاق وصفقات مكسوبة"
              : `كل ريال إعلان عاد بـ ${formatNumber(totals.roas, 1)} ريال`
          }
          icon={<TrendingUp />}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <SmallStat
          icon={<Coins />}
          label="تكلفة العميل المؤهل تسويقيًا (MQL)"
          value={formatMoney(totals.costPerMql, currency)}
        />
        <SmallStat
          icon={<Coins />}
          label="تكلفة العميل المؤهل للمبيعات (SQL)"
          value={formatMoney(totals.costPerSql, currency)}
        />
        <SmallStat
          icon={<BadgeCheck />}
          label="تكلفة الصفقة المكسوبة"
          value={formatMoney(totals.costPerWon, currency)}
        />
        <SmallStat
          icon={<Radar />}
          label="فرص مفتوحة قيد التفاوض"
          value={formatMoney(totals.pipeline, currency)}
        />
        <SmallStat
          icon={<Banknote />}
          label="المحصّل من الفواتير"
          value={formatMoney(totals.collected, currency)}
        />
      </div>

      {/* The team's goal for one of these numbers over the chosen period; each number keeps its own. */}
      <HomeTargetCard
        scope="business"
        defaultKpi="revenue"
        kpis={[
          {
            key: "revenue",
            label: "الإيراد من الصفقات المكسوبة",
            value: totals.revenue,
            format: "currency",
          },
          { key: "won", label: "الصفقات المكسوبة", value: totals.won, format: "count" },
          { key: "leads", label: "العملاء المحتملون", value: totals.leads, format: "count" },
          { key: "mql", label: "المؤهلون تسويقيًا (MQL)", value: totals.mql, format: "count" },
          { key: "sql", label: "المؤهلون للمبيعات (SQL)", value: totals.sql, format: "count" },
          {
            key: "winRate",
            label: "نسبة كسب الصفقات",
            value: (totals.winRate ?? 0) * 100,
            format: "percent",
          },
          {
            key: "pipeline",
            label: "فرص مفتوحة في المسار",
            value: totals.pipeline,
            format: "currency",
          },
          {
            key: "collected",
            label: "المحصّل من الفواتير",
            value: totals.collected,
            format: "currency",
          },
          {
            key: "roas",
            label: "العائد على الإنفاق الإعلاني",
            value: totals.roas ?? 0,
            format: "ratio",
          },
          {
            key: "spend",
            label: "الإنفاق الإعلاني",
            value: totals.spend,
            format: "currency",
            lowerIsBetter: true,
          },
          {
            key: "costPerLead",
            label: "تكلفة العميل المحتمل",
            value: totals.costPerLead ?? 0,
            format: "currency",
            lowerIsBetter: true,
          },
          {
            key: "costPerWon",
            label: "تكلفة الصفقة المكسوبة",
            value: totals.costPerWon ?? 0,
            format: "currency",
            lowerIsBetter: true,
          },
        ]}
      />

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel
          className="xl:col-span-3"
          title="الإنفاق والعملاء عبر الوقت"
          hint="كل عمود فترة واحدة: ما صُرف فيها، وعدد العملاء المحتملين الذين سجّلوا خلالها."
        >
          <div className="space-y-5">
            <TrendChart
              title="الإنفاق الإعلاني"
              data={data.trend}
              dataKey="spend"
              color="var(--chart-2)"
              format={(value) => formatMoney(value, currency)}
            />
            <TrendChart
              title="العملاء المحتملون"
              data={data.trend}
              dataKey="leads"
              color="var(--chart-1)"
              format={(value) => `${formatNumber(value)} عميلًا`}
            />
          </div>
        </Panel>
        <Panel
          className="xl:col-span-2"
          title="القمع: من الظهور إلى الصفقة"
          hint="ما فعله الإعلان، ثم العملاء المحتملون في هذه الفترة وما آل إليه أمرهم."
        >
          <Funnel data={data} />
        </Panel>
      </div>

      <Panel
        title="المصادر"
        hint="كل مصدر وما جاء به. الإنفاق يظهر لمنصات الإعلان المرتبطة فقط."
        bodyClassName="px-0 pb-2"
        action={
          <AppButton variant="ghost" size="sm" asChild>
            <Link href={ROUTES.businessAnalytics}>
              التحليل التفصيلي
              <ArrowLeft className="size-4" />
            </Link>
          </AppButton>
        }
      >
        <PlatformTable data={data} />
      </Panel>

      {data.team.members.length > 0 ? (
        <Panel
          title="فريق المبيعات"
          hint="إيراد كل مندوب من صفقات هذه الفترة، وعملاؤه وتحويله."
          action={
            <AppButton variant="ghost" size="sm" asChild>
              <Link href={ROUTES.businessTeam}>
                تفاصيل الفريق
                <ArrowLeft className="size-4" />
              </Link>
            </AppButton>
          }
        >
          <TeamSnapshot team={data.team} />
        </Panel>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-5">
        <Panel
          className="xl:col-span-3"
          title="أفضل الحملات"
          hint="مرتبة بالإيراد ثم بعدد العملاء."
          bodyClassName="px-0 pb-2"
        >
          <TopCampaigns data={data} />
        </Panel>
        <div className="space-y-5 xl:col-span-2">
          <Panel title="ما يستحق انتباهك">
            <Notes notes={data.notes} currency={currency} />
          </Panel>
          <Panel title="جودة التتبع" hint="نسبة العملاء الذين نعرف من أين جاؤوا.">
            <TrackingHealth data={data} />
          </Panel>
        </div>
      </div>
    </div>
  )
}

// Who closed what, at a glance; the details are on the sales team page.
function TeamSnapshot({ team }: { team: BusinessOverview["team"] }) {
  const top = Math.max(...team.members.map((member) => member.revenue), 0)
  const topLeads = Math.max(...team.members.map((member) => member.leads), 1)
  return (
    <div>
      <ul className="space-y-3">
        {team.members.map((member) => (
          <li
            key={member.key}
            className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 sm:grid-cols-[8.5rem_1fr_auto]"
          >
            <span className="truncate text-[13px] font-semibold text-foreground" dir="auto">
              {member.name}
            </span>
            <span className="relative h-6 rounded-md bg-muted/60">
              <span
                className="absolute inset-y-0 start-0 rounded-md bg-[var(--chart-1)]"
                style={{
                  width: `${
                    top > 0
                      ? Math.max((member.revenue / top) * 100, member.revenue > 0 ? 1.5 : 0)
                      : (member.leads / topLeads) * 100
                  }%`,
                }}
              />
            </span>
            <span className="text-end text-xs text-muted-foreground tabular-nums">
              <span className="block text-[13px] font-extrabold text-foreground">
                {top > 0
                  ? formatMoney(member.revenue, "SAR")
                  : `${formatNumber(member.leads)} عميل`}
              </span>
              {formatNumber(member.leads)} عميل · {formatNumber(member.won)} رابحة · تحويل{" "}
              {formatPercent(member.conversionRate, 0)}
            </span>
          </li>
        ))}
      </ul>
      {team.waiting > 0 || team.unassignedLeads > 0 ? (
        <p className="mt-4 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
          {team.waiting > 0
            ? `${formatNumber(team.waiting)} من العملاء الجدد ينتظرون المتابعة منذ يومين أو أكثر. `
            : ""}
          {team.unassignedLeads > 0
            ? `${formatNumber(team.unassignedLeads)} من العملاء بلا مندوب مسؤول.`
            : ""}
        </p>
      ) : null}
    </div>
  )
}

function SmallStat({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 shadow-xs">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary [&>svg]:size-[18px]">
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs font-semibold text-muted-foreground">{label}</div>
        <div className="text-base font-extrabold text-foreground tabular-nums">{value}</div>
      </div>
    </div>
  )
}

// One measure over time. Spend and leads get a chart each (their scales have nothing in
// common), stacked so the same period lines up.
function TrendChart({
  title,
  data,
  dataKey,
  color,
  format,
}: {
  title: string
  data: BusinessOverview["trend"]
  dataKey: "spend" | "leads"
  color: string
  format: (value: number) => string
}) {
  const total = data.reduce((sum, point) => sum + point[dataKey], 0)
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-2 text-[13px] font-bold text-foreground">
          <span className="size-2.5 rounded-[3px]" style={{ background: color }} />
          {title}
        </span>
        <span className="text-[13px] font-bold text-foreground tabular-nums">{format(total)}</span>
      </div>
      <div className="h-[132px]" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 6, right: 0, left: 0, bottom: 0 }}
            barCategoryGap="24%"
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="date"
              reversed
              tickFormatter={formatDay}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              interval="preserveStartEnd"
              minTickGap={28}
            />
            <YAxis
              orientation="right"
              width={56}
              tickLine={false}
              axisLine={false}
              tickCount={3}
              allowDecimals={false}
              tickFormatter={(value: number) => formatCompact(value)}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={({ active, payload }) => {
                const point = active ? payload?.[0]?.payload : null
                if (!point) return null
                return (
                  <div
                    dir="rtl"
                    className="rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-lg"
                  >
                    <div className="font-semibold text-muted-foreground">
                      {data.length > 14 ? "الأسبوع من " : ""}
                      {formatDay(point.date)}
                    </div>
                    <div className="mt-0.5 text-sm font-extrabold text-foreground tabular-nums">
                      {format(point[dataKey])}
                    </div>
                  </div>
                )
              }}
            />
            <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={26} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function Funnel({ data }: { data: BusinessOverview }) {
  const { totals } = data
  // The ad's two numbers stand as figures (a click is a sliver of an impression: a bar would
  // show nothing); the sales stages are bars against the leads.
  const stages = [
    { label: "عملاء محتملون", value: totals.leads },
    { label: "مؤهلون تسويقيًا (MQL)", value: totals.mql },
    { label: "مؤهلون للمبيعات (SQL)", value: totals.sql },
    { label: "لهم صفقات", value: totals.deals },
    { label: "صفقات مكسوبة", value: totals.won },
  ]
  const top = Math.max(stages[0].value, 1)
  const clickToLead = totals.clicks > 0 ? (totals.leads / totals.clicks) * 100 : null
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "الظهور", value: formatCompact(totals.impressions) },
          { label: "النقرات", value: formatCompact(totals.clicks) },
          { label: "نسبة النقر", value: formatPercent(totals.ctr) },
        ].map((figure) => (
          <div key={figure.label} className="rounded-xl bg-muted/50 px-3 py-2">
            <div className="text-[11px] font-semibold text-muted-foreground">{figure.label}</div>
            <div className="text-[15px] font-extrabold text-foreground tabular-nums">
              {figure.value}
            </div>
          </div>
        ))}
      </div>
      {stages.map((stage, index) => {
        const before = index > 0 ? stages[index - 1].value : null
        const rate =
          index === 0
            ? clickToLead === null
              ? null
              : `${formatNumber(clickToLead, 2)}% من النقرات`
            : before
              ? `${Math.round((stage.value / before) * 100)}% من السابق`
              : null
        return (
          <div key={stage.label}>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-semibold text-foreground">{stage.label}</span>
              <span className="flex items-baseline gap-2">
                {rate ? (
                  <span className="text-[11px] font-semibold text-muted-foreground">{rate}</span>
                ) : null}
                <span className="text-base font-extrabold text-foreground tabular-nums">
                  {formatNumber(stage.value)}
                </span>
              </span>
            </div>
            <div className="h-6 overflow-hidden rounded-lg bg-muted/60">
              <div
                className="h-full rounded-lg bg-[var(--chart-1)] transition-[width] duration-500"
                style={{
                  width: `${Math.max((stage.value / top) * 100, stage.value > 0 ? 3 : 0)}%`,
                }}
              />
            </div>
          </div>
        )
      })}
      <div className="grid grid-cols-2 gap-2 text-[13px]">
        <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2">
          <span className="font-semibold text-muted-foreground">صفقات خاسرة</span>
          <span className="font-extrabold text-foreground tabular-nums">
            {formatNumber(totals.lost)}
          </span>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2">
          <span className="font-semibold text-muted-foreground">التحول إلى مكسوبة</span>
          <span className="font-extrabold text-foreground tabular-nums">
            {totals.winRate === null ? "—" : `${formatNumber(totals.winRate * 100, 1)}%`}
          </span>
        </div>
      </div>
    </div>
  )
}

const HEAD = "whitespace-nowrap px-5 py-2.5 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-5 py-3 text-[13px] text-foreground tabular-nums"

function PlatformTable({ data }: { data: BusinessOverview }) {
  const most = Math.max(...data.platforms.map((row) => row.leads), 1)
  if (data.platforms.length === 0) {
    return (
      <p className="px-5 py-8 text-center text-sm text-muted-foreground">
        لا بيانات في هذه الفترة.
      </p>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border/70">
            <th className={HEAD}>المصدر</th>
            <th className={HEAD}>الإنفاق</th>
            <th className={cn(HEAD, "min-w-44")}>العملاء المحتملون</th>
            <th className={HEAD}>SQL</th>
            <th className={HEAD}>صفقات مكسوبة</th>
            <th className={HEAD}>الإيراد</th>
            <th className={HEAD}>تكلفة العميل</th>
            <th className={HEAD}>العائد</th>
          </tr>
        </thead>
        <tbody>
          {data.platforms.map((row) => (
            <tr key={row.platform} className="border-b border-border/50 last:border-0">
              <td className="px-5 py-3">
                <SourceCell platform={row.platform} />
              </td>
              <td className={CELL}>{formatMoney(row.spend, data.currency)}</td>
              <td className={CELL}>
                <div className="flex items-center gap-2.5">
                  <span className="w-8 font-bold">{formatNumber(row.leads)}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted/70">
                    <span
                      className="block h-full rounded-full bg-[var(--chart-1)]"
                      style={{ width: `${(row.leads / most) * 100}%` }}
                    />
                  </span>
                </div>
              </td>
              <td className={CELL}>{formatNumber(row.sql)}</td>
              <td className={CELL}>{formatNumber(row.won)}</td>
              <td className={cn(CELL, "font-bold")}>{formatMoney(row.revenue, data.currency)}</td>
              <td className={CELL}>{formatMoney(row.costPerLead, data.currency)}</td>
              <td className={cn(CELL, "font-bold")}>{formatRoas(row.roas)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TopCampaigns({ data }: { data: BusinessOverview }) {
  if (data.top.length === 0) {
    return (
      <p className="px-5 py-8 text-center text-sm text-muted-foreground">لا حملات في هذه الفترة.</p>
    )
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border/70">
            <th className={HEAD}>الحملة</th>
            <th className={HEAD}>الإنفاق</th>
            <th className={HEAD}>عملاء</th>
            <th className={HEAD}>الإيراد</th>
            <th className={HEAD}>العائد</th>
          </tr>
        </thead>
        <tbody>
          {data.top.map((row) => (
            <tr key={row.id} className="border-b border-border/50 last:border-0">
              <td className="max-w-64 px-5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <SourceIcon platform={row.platform} />
                  <span className="truncate text-[13px] font-semibold text-foreground" dir="auto">
                    {row.name || PLATFORM_LABEL[row.platform]}
                  </span>
                </div>
              </td>
              <td className={CELL}>{formatMoney(row.spend, data.currency)}</td>
              <td className={CELL}>{formatNumber(row.leads)}</td>
              <td className={cn(CELL, "font-bold")}>{formatMoney(row.revenue, data.currency)}</td>
              <td className={cn(CELL, "font-bold")}>{formatRoas(row.roas)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Notes({ notes, currency }: { notes: BusinessNote[]; currency: string }) {
  if (notes.length === 0) {
    return (
      <p className="text-sm leading-6 text-muted-foreground">
        لا ملاحظات الآن. ستظهر هنا أبرز ما في أرقامك عند توفر إنفاق وعملاء.
      </p>
    )
  }
  return (
    <ul className="space-y-3">
      {notes.map((note) => {
        const view = wordNote(note, currency)
        return (
          <li key={note.kind} className="flex gap-3">
            <span
              className={cn(
                "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg [&>svg]:size-4",
                view.warn
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              )}
            >
              {view.warn ? <CircleAlert /> : <Lightbulb />}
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

function wordNote(note: BusinessNote, currency: string) {
  switch (note.kind) {
    case "spend_without_leads":
      return {
        warn: true,
        title: "إنفاق بلا عملاء",
        text: `حملة ${quoted(note.name)} صرفت ${formatMoney(note.spend, currency)} ولم يسجَّل منها أي عميل محتمل في هذه الفترة.`,
      }
    case "best_return":
      return {
        warn: false,
        title: "أفضل عائد",
        text: `${quoted(note.name || PLATFORM_LABEL[note.platform])}: كل ريال عاد بـ ${formatNumber(note.roas, 1)} ريال، بإيراد ${formatMoney(note.revenue, currency)}.`,
      }
    case "cheapest_leads":
      return {
        warn: false,
        title: "أرخص عملاء",
        text: `${quoted(note.name || PLATFORM_LABEL[note.platform])} جاءت بـ ${formatNumber(note.leads)} عميلًا بتكلفة ${formatMoney(note.costPerLead, currency)} للعميل.`,
      }
    case "unknown_sources":
      return {
        warn: true,
        title: "عملاء لا نعرف حملتهم",
        text: `${formatNumber(note.leads)} من ${formatNumber(note.total)} عميلًا بلا حملة معروفة. أضف كود التتبع إلى موقعك لتظهر مصادرهم.`,
      }
  }
}

function TrackingHealth({ data }: { data: BusinessOverview }) {
  const { leads, unknown, adUnmatched } = data.tracking
  const known = leads > 0 ? Math.round(((leads - unknown) / leads) * 100) : null
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-3xl font-extrabold text-foreground tabular-nums">
          {known === null ? "—" : `${known}%`}
        </span>
        <span className="text-xs font-semibold text-muted-foreground">معروف المصدر</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted/70">
        <div
          className="h-full rounded-full bg-[var(--chart-1)]"
          style={{ width: `${known ?? 0}%` }}
        />
      </div>
      <dl className="mt-3 space-y-1.5 text-[13px]">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">بلا مصدر</dt>
          <dd className="font-bold text-foreground tabular-nums">{formatNumber(unknown)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">من إعلان لم نجد حملته</dt>
          <dd className="font-bold text-foreground tabular-nums">{formatNumber(adUnmatched)}</dd>
        </div>
      </dl>
      <AppButton variant="outline" size="sm" className="mt-3 w-full" asChild>
        <Link href={ROUTES.businessConnect}>تحسين التتبع</Link>
      </AppButton>
    </div>
  )
}

function GetStarted({
  setup,
  onSample,
  working,
}: {
  setup: BusinessSetup | null
  onSample: () => void
  working: boolean
}) {
  const connected = (setup?.adPlatforms.length ?? 0) > 0
  const steps = [
    {
      icon: PlugZap,
      title: "اربط منصات الإعلان",
      text: "جوجل، ميتا، سناب شات، تيك توك. نقرأ الإنفاق والحملات تلقائيًا.",
      done: connected,
      href: ROUTES.businessConnect,
      action: connected ? "مرتبطة" : "اربط الآن",
    },
    {
      icon: Upload,
      title: "أدخل عملاءك المحتملين",
      text: "ارفع ملفًا من نظام إدارة عملائك، أو أضف كود الموقع ليصل كل عميل تلقائيًا.",
      done: false,
      href: ROUTES.businessConnect,
      action: "أدخل البيانات",
    },
    {
      icon: Sparkles,
      title: "شاهد العائد الحقيقي",
      text: "تكلفة كل عميل وكل صفقة، وأي حملة تربح وأيها تخسر.",
      done: false,
      href: null,
      action: null,
    },
  ]
  return (
    <div className="rounded-3xl border border-border/70 bg-card p-6 shadow-xs md:p-10">
      <div className="mx-auto max-w-2xl text-center">
        <h2 className="text-2xl font-extrabold tracking-tight text-foreground">
          ثلاث خطوات لتعرف أي إعلان يجلب الصفقات
        </h2>
        <p className="mt-2 text-sm leading-7 text-muted-foreground">
          لم تصلنا بيانات بعد. ابدأ بالخطوتين الأوليين، أو جرّب المنصة الآن ببيانات تجريبية.
        </p>
      </div>
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {steps.map((step, index) => (
          <div
            key={step.title}
            className="relative rounded-2xl border border-border/70 bg-background p-5"
          >
            <div className="flex items-center justify-between">
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <step.icon className="size-5" />
              </span>
              <span className="text-3xl font-black text-muted-foreground/25 tabular-nums">
                {index + 1}
              </span>
            </div>
            <p className="mt-4 text-[15px] font-bold text-foreground">{step.title}</p>
            <p className="mt-1.5 min-h-12 text-[13px] leading-6 text-muted-foreground">
              {step.text}
            </p>
            {step.href && step.action ? (
              <AppButton
                variant={step.done ? "outline" : "default"}
                size="sm"
                className="mt-4"
                asChild
              >
                <Link href={step.href}>{step.action}</Link>
              </AppButton>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-7 flex justify-center">
        <AppButton variant="outline" onClick={onSample} loading={working} icon={<FlaskConical />}>
          جرّب ببيانات تجريبية
        </AppButton>
      </div>
    </div>
  )
}
