"use client"

import { useState } from "react"
import { CircleAlert, Download } from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { cn } from "@/lib/utils"

import {
  AppButton,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessTimeline, Granularity, LeadPlatform } from "../types/business.types"
import {
  formatCompact,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  RangePicker,
  SkeletonBlock,
  SourceCell,
  useBusinessRange,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import {
  downloadFunnelCsv,
  formatFunnel,
  FUNNEL_COLUMNS,
  FunnelCells,
  FunnelFirstCell,
  FunnelHead,
  type FunnelKey,
} from "./funnel-table"

const GRAINS: Array<{ key: Granularity; label: string; days: number }> = [
  { key: "day", label: "يومي", days: 30 },
  { key: "week", label: "أسبوعي", days: 84 },
  { key: "month", label: "شهري", days: 365 },
  { key: "year", label: "سنوي", days: 365 * 3 },
]

const MONTH = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  month: "long",
  year: "numeric",
})
const DAY = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  day: "numeric",
  month: "short",
})

function periodLabel(period: string, granularity: Granularity, short = false) {
  if (granularity === "year") return period
  if (granularity === "month") {
    const label = MONTH.format(new Date(`${period}-01T00:00:00`))
    return short ? label.replace(/\s\d{4}$/, "") : label
  }
  const day = DAY.format(new Date(`${period}T00:00:00`))
  return granularity === "week" && !short ? `أسبوع ${day}` : day
}

// The ad's own numbers and its costs wear the "spent" colour; what came back wears the other.
const SPENT: FunnelKey[] = [
  "impressions",
  "clicks",
  "ctr",
  "spend",
  "costPerLead",
  "costPerMql",
  "costPerSql",
  "costPerWon",
]

// The whole funnel, period by period (day, week, month, year) or channel by channel.
export function BusinessAnalyticsPage() {
  const { range, setRange, query, key } = useBusinessRange()
  const [view, setView] = useState<"time" | "channel">("time")
  const [granularity, setGranularity] = useState<Granularity>("day")
  const [platform, setPlatform] = useState<LeadPlatform | "all">("all")
  const [metric, setMetric] = useState<FunnelKey>("leads")

  const timeline = useLoad(
    () =>
      businessService.timeline({
        ...query,
        granularity,
        platform: platform === "all" ? undefined : platform,
      }),
    [key, granularity, platform]
  )
  const channels = useLoad(() => businessService.overview(query), [key])

  // A coarser grain needs a longer range to say anything: widen it with the grain.
  function pickGrain(next: (typeof GRAINS)[number]) {
    setGranularity(next.key)
    const to = new Date()
    setRange({
      from: new Date(to.getFullYear(), to.getMonth(), to.getDate() - (next.days - 1)),
      to,
    })
  }

  const data = timeline.data
  const currency = data?.currency ?? channels.data?.currency ?? "SAR"

  function exportRows() {
    if (view === "time" && data) {
      downloadFunnelCsv(
        `madar-${granularity}-${query.startDate}-${query.endDate}.csv`,
        "الفترة",
        data.items.map((row) => ({ label: row.period, row }))
      )
    } else if (view === "channel" && channels.data) {
      downloadFunnelCsv(
        `madar-channels-${query.startDate}-${query.endDate}.csv`,
        "القناة",
        channels.data.platforms.map((row) => ({ label: PLATFORM_LABEL[row.platform], row }))
      )
    }
  }

  return (
    <>
      <PageHeader
        title="التحليل التفصيلي"
        description="القمع كاملًا بالأرقام: الظهور والنقرات والتكلفة، ثم العملاء و MQL و SQL والصفقات، وتكلفة كل مرحلة. اعرضه حسب الفترة أو حسب القناة."
      >
        <RangePicker range={range} onChange={setRange} />
        <AppButton variant="outline" icon={<Download />} onClick={exportRows}>
          تصدير
        </AppButton>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { key: "time", label: "حسب الفترة" },
            { key: "channel", label: "حسب القناة" },
          ]}
        />
        {view === "time" ? (
          <>
            <Segmented
              value={granularity}
              onChange={(next) =>
                pickGrain(GRAINS.find((grain) => grain.key === next) ?? GRAINS[0])
              }
              options={GRAINS}
            />
            <div className="flex flex-wrap gap-1.5">
              <Chip active={platform === "all"} onClick={() => setPlatform("all")}>
                كل القنوات
              </Chip>
              {(data?.platforms ?? []).map((entry) => (
                <Chip key={entry} active={platform === entry} onClick={() => setPlatform(entry)}>
                  {PLATFORM_LABEL[entry]}
                </Chip>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {(view === "time" ? data?.spendFailed : channels.data?.spendFailed) ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-800 dark:text-rose-200">
          <CircleAlert className="size-4.5 shrink-0" />
          تعذّرت قراءة أرقام الإعلانات الآن، فأعمدة الإعلان والتكلفة غير مكتملة.
        </div>
      ) : null}

      {view === "time" ? (
        timeline.error && !data ? (
          <Retry onRetry={() => void timeline.reload()} />
        ) : !data ? (
          <Loading />
        ) : (
          <div className={cn("space-y-5 transition-opacity", timeline.loading && "opacity-60")}>
            <Panel
              title="عبر الوقت"
              hint="اختر المقياس الذي تريد رؤيته. كل عمود فترة واحدة."
              action={
                <AppSelect value={metric} onValueChange={(value) => setMetric(value as FunnelKey)}>
                  <AppSelectTrigger className="w-52 bg-background">
                    <AppSelectValue />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {FUNNEL_COLUMNS.map((column) => (
                      <AppSelectItem key={column.key} value={column.key}>
                        {column.label}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              }
            >
              <MetricChart data={data} metric={metric} currency={currency} />
            </Panel>

            <Panel bodyClassName="p-0">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <FunnelHead first="الفترة" />
                  <tbody>
                    {[...data.items].reverse().map((row) => (
                      <tr key={row.period} className="group border-b border-border/50">
                        <FunnelFirstCell>
                          <span className="whitespace-nowrap text-[13px] font-bold text-foreground">
                            {periodLabel(row.period, data.granularity)}
                          </span>
                        </FunnelFirstCell>
                        <FunnelCells row={row} currency={currency} />
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-border bg-muted/40">
                      <td className="sticky start-0 z-10 bg-muted px-3.5 py-3 text-[13px] font-bold text-foreground">
                        الإجمالي
                      </td>
                      <FunnelCells row={data.totals} currency={currency} bold />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Panel>
          </div>
        )
      ) : channels.error && !channels.data ? (
        <Retry onRetry={() => void channels.reload()} />
      ) : !channels.data ? (
        <Loading />
      ) : (
        <Panel bodyClassName="p-0">
          <div
            className={cn("overflow-x-auto transition-opacity", channels.loading && "opacity-60")}
          >
            <table className="w-full">
              <FunnelHead first="القناة" />
              <tbody>
                {channels.data.platforms.map((row) => (
                  <tr key={row.platform} className="group border-b border-border/50">
                    <FunnelFirstCell>
                      <SourceCell platform={row.platform} />
                    </FunnelFirstCell>
                    <FunnelCells row={row} currency={currency} />
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border bg-muted/40">
                  <td className="sticky start-0 z-10 bg-muted px-3.5 py-3 text-[13px] font-bold text-foreground">
                    الإجمالي
                  </td>
                  <FunnelCells row={channels.data.totals} currency={currency} bold />
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      )}
      <p className="text-xs leading-6 text-muted-foreground">
        MQL: عميل مؤهل تسويقيًا أو أبعد. SQL: عميل قبلته المبيعات أو أبعد. كل فترة تعرض إنفاقها
        والعملاء الذين سجّلوا خلالها وما آل إليه أمرهم. التكاليف تُحسب على عملاء الإعلانات فقط.
      </p>
    </>
  )
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (next: T) => void
  options: Array<{ key: T; label: string }>
}) {
  return (
    <div className="inline-flex rounded-xl border border-border bg-card p-1">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={() => onChange(option.key)}
          className={cn(
            "h-8 rounded-lg px-4 text-[13px] font-bold transition-colors",
            value === option.key
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function MetricChart({
  data,
  metric,
  currency,
}: {
  data: BusinessTimeline
  metric: FunnelKey
  currency: string
}) {
  const color = SPENT.includes(metric) ? "var(--chart-2)" : "var(--chart-1)"
  const points = data.items.map((row) => ({ ...row, value: row[metric] ?? 0 }))
  const label = FUNNEL_COLUMNS.find((column) => column.key === metric)?.label ?? ""
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 text-[13px] font-bold text-foreground">
          <span className="size-2.5 rounded-[3px]" style={{ background: color }} />
          {label}
        </span>
        <span className="text-[13px] font-bold text-foreground tabular-nums">
          {formatFunnel(data.totals, metric, currency)}
        </span>
      </div>
      <div className="h-64" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={points}
            margin={{ top: 6, right: 0, left: 0, bottom: 0 }}
            barCategoryGap="22%"
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="period"
              reversed
              tickFormatter={(period: string) => periodLabel(period, data.granularity, true)}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
              interval="preserveStartEnd"
              minTickGap={28}
            />
            <YAxis
              orientation="right"
              width={58}
              tickLine={false}
              axisLine={false}
              tickCount={4}
              tickFormatter={(value: number) =>
                metric === "ctr" ? `${(value * 100).toFixed(1)}%` : formatCompact(value)
              }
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
                      {periodLabel(point.period, data.granularity)}
                    </div>
                    <div className="mt-0.5 text-sm font-extrabold text-foreground tabular-nums">
                      {formatFunnel(point, metric, currency)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{label}</div>
                  </div>
                )
              }}
            />
            <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={34} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function Loading() {
  return (
    <div className="space-y-5">
      <SkeletonBlock className="h-72" />
      <SkeletonBlock className="h-80" />
    </div>
  )
}

function Retry({ onRetry }: { onRetry: () => void }) {
  return (
    <Panel>
      <p className="py-10 text-center text-sm text-muted-foreground">
        تعذّر تحميل الأرقام.{" "}
        <button className="font-bold text-primary" onClick={onRetry}>
          إعادة المحاولة
        </button>
      </p>
    </Panel>
  )
}
