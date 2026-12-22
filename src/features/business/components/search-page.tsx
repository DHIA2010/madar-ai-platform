"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowDown,
  ArrowUp,
  Eye,
  ListOrdered,
  MousePointerClick,
  Percent,
  Plus,
  Search,
  X,
} from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { SearchReport, SearchRow, SearchStatus } from "../types/business.types"
import {
  Delta,
  formatCompact,
  formatDay,
  formatNumber,
  formatPercent,
  Kpi,
  PageHeader,
  Panel,
  RangePicker,
  SkeletonBlock,
  useBusinessRange,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"

const GOOGLE_RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "تم الربط مع Google Search Console" },
  declined: { ok: false, text: "لم يكتمل الربط: لم تُمنح صلاحية قراءة Search Console." },
  expired: { ok: false, text: "انتهت مهلة الربط. حاول مرة أخرى." },
  failed: { ok: false, text: "تعذّر الربط مع جوجل. حاول مرة أخرى." },
}

// A property as people know it: "sc-domain:firm.sa" -> "firm.sa".
const siteName = (url: string) =>
  url
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "")

// The company's own Google Search Console: how its site shows in Google search.
export function BusinessSearchPage() {
  const router = useRouter()
  const params = useSearchParams()
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const status = useLoad(() => businessService.searchStatus(), [])
  const [busy, setBusy] = useState(false)

  // Back from Google: say what happened, once, and clean the address.
  const result = params.get("google")
  useEffect(() => {
    if (!result) return
    const view = GOOGLE_RESULT[result]
    if (view) (view.ok ? toast.success : toast.error)(view.text)
    router.replace(ROUTES.businessSearch)
  }, [result, router])

  async function connect() {
    setBusy(true)
    try {
      const { url } = await businessService.searchConnect()
      window.location.assign(url)
    } catch {
      toast.error("تعذّر بدء الربط مع جوجل.")
      setBusy(false)
    }
  }

  async function pick(siteUrl: string) {
    setBusy(true)
    try {
      status.setData(await businessService.searchPickSite(siteUrl))
    } catch {
      toast.error("تعذّر اختيار الموقع.")
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    const sure = await confirmAction({
      title: "إلغاء ربط Search Console؟",
      description: "تتوقف قراءة ظهور موقعكم في بحث جوجل. يمكنكم ربطه من جديد في أي وقت.",
      confirmLabel: "إلغاء الربط",
      danger: true,
    })
    if (!sure) return
    setBusy(true)
    try {
      status.setData(await businessService.searchDisconnect())
    } catch {
      toast.error("تعذّر إلغاء الربط.")
    } finally {
      setBusy(false)
    }
  }

  const data = status.data
  return (
    <>
      {!data ? (
        <>
          <PageHeader title="الظهور في بحث جوجل" />
          {status.error ? (
            <Panel>
              <p className="py-10 text-center text-sm text-muted-foreground">
                تعذّر التحميل.{" "}
                <button className="font-bold text-primary" onClick={() => void status.reload()}>
                  إعادة المحاولة
                </button>
              </p>
            </Panel>
          ) : (
            <SkeletonBlock className="h-72" />
          )}
        </>
      ) : data.connected && data.siteUrl && !data.accessLost ? (
        <Report
          status={data}
          canManage={canManage}
          onDisconnect={disconnect}
          onLost={() => void status.reload()}
        />
      ) : (
        <>
          <PageHeader
            title="الظهور في بحث جوجل"
            description="اربط Google Search Console لترى كيف يظهر موقعك في بحث جوجل: الكلمات التي يبحث بها الناس، ترتيبك فيها، والصفحات التي تجلب الزيارات."
          />
          <Connect
            status={data}
            canManage={canManage}
            busy={busy}
            onConnect={connect}
            onPick={pick}
            onDisconnect={disconnect}
          />
        </>
      )}
    </>
  )
}

function Connect({
  status,
  canManage,
  busy,
  onConnect,
  onPick,
  onDisconnect,
}: {
  status: SearchStatus
  canManage: boolean
  busy: boolean
  onConnect: () => void
  onPick: (siteUrl: string) => void
  onDisconnect: () => void
}) {
  const choosing = status.connected && !status.accessLost
  return (
    <div className="rounded-3xl border border-border/70 bg-card p-6 text-center shadow-xs md:p-10">
      <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Search className="size-7" />
      </span>
      {choosing ? (
        <>
          <h2 className="mt-5 text-xl font-extrabold text-foreground">اختر موقعك</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-muted-foreground">
            {status.sites.length > 0
              ? `هذه المواقع التي يستطيع حساب ${status.googleEmail ?? "جوجل"} قراءتها. اختر الموقع الذي تريد متابعته.`
              : `حساب ${status.googleEmail ?? "جوجل"} لا يملك أي موقع في Search Console. أضف موقعك هناك أولًا، أو اربط حسابًا آخر.`}
          </p>
          <div className="mx-auto mt-5 flex max-w-md flex-col gap-2">
            {status.sites.map((site) => (
              <button
                key={site}
                type="button"
                disabled={!canManage || busy}
                onClick={() => onPick(site)}
                dir="ltr"
                className="rounded-xl border border-border bg-background px-4 py-3 text-sm font-bold text-foreground transition-colors hover:border-primary hover:bg-accent"
              >
                {siteName(site)}
              </button>
            ))}
          </div>
          {canManage ? (
            <AppButton variant="ghost" size="sm" className="mt-4" onClick={onDisconnect}>
              ربط حساب جوجل آخر
            </AppButton>
          ) : null}
        </>
      ) : (
        <>
          <h2 className="mt-5 text-xl font-extrabold text-foreground">
            {status.accessLost ? "انقطع الربط مع جوجل" : "اربط Google Search Console"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-muted-foreground">
            {status.accessLost
              ? "لم يعد جوجل يسمح بقراءة البيانات (ربما أُلغيت الصلاحية من حساب جوجل). اربطه من جديد."
              : "تسجّل الدخول بحساب جوجل الذي يملك موقعك في Search Console وتوافق على القراءة فقط. لا نغيّر شيئًا في موقعك أو حسابك."}
          </p>
          {status.available ? (
            <AppButton
              size="lg"
              className="mt-6"
              disabled={!canManage}
              loading={busy}
              onClick={onConnect}
            >
              الربط بحساب جوجل
            </AppButton>
          ) : (
            <p className="mx-auto mt-6 max-w-sm rounded-xl bg-muted/60 px-4 py-3 text-xs leading-6 text-muted-foreground">
              الربط مع جوجل غير مفعّل على هذا الخادم بعد.
            </p>
          )}
        </>
      )}
    </div>
  )
}

const COUNTRIES: Array<{ key: string; label: string }> = [
  { key: "", label: "كل الدول" },
  { key: "sau", label: "السعودية" },
  { key: "are", label: "الإمارات" },
  { key: "kwt", label: "الكويت" },
  { key: "egy", label: "مصر" },
]
const DEVICES: Array<{ key: "" | "mobile" | "desktop"; label: string }> = [
  { key: "", label: "كل الأجهزة" },
  { key: "mobile", label: "الجوال" },
  { key: "desktop", label: "الكمبيوتر" },
]

function Report({
  status,
  canManage,
  onDisconnect,
  onLost,
}: {
  status: SearchStatus
  canManage: boolean
  onDisconnect: () => void
  onLost: () => void
}) {
  const { range, setRange, query, key } = useBusinessRange(28)
  const [country, setCountry] = useState("")
  const [device, setDevice] = useState<"" | "mobile" | "desktop">("")
  const [keyword, setKeyword] = useState("")
  const report = useLoad(
    () =>
      businessService.searchReport({
        ...query,
        country: country || undefined,
        device: device || undefined,
      }),
    [key, country, device]
  )
  const data = report.data

  async function follow(values: string[]) {
    try {
      await businessService.searchAddKeywords(values)
      setKeyword("")
      await report.reload()
    } catch {
      toast.error("تعذّرت إضافة الكلمة. الحد الأقصى 50 كلمة.")
    }
  }
  async function unfollow(id: string) {
    try {
      await businessService.searchRemoveKeyword(id)
      await report.reload()
    } catch {
      toast.error("تعذّر الحذف.")
    }
  }

  const followed = new Set((data?.tracked ?? []).map((entry) => entry.keyword))
  return (
    <>
      <PageHeader
        title="الظهور في بحث جوجل"
        description={`من Google Search Console للموقع ${siteName(status.siteUrl ?? "")}. أرقام جوجل تتأخر نحو يومين.`}
      >
        <RangePicker range={range} onChange={setRange} />
        {canManage ? (
          <AppButton variant="outline" onClick={onDisconnect}>
            إلغاء الربط
          </AppButton>
        ) : null}
      </PageHeader>

      <div className="flex flex-wrap items-center gap-1.5">
        {COUNTRIES.map((entry) => (
          <Chip
            key={entry.key}
            active={country === entry.key}
            onClick={() => setCountry(entry.key)}
          >
            {entry.label}
          </Chip>
        ))}
        <span className="mx-1 h-5 w-px bg-border" />
        {DEVICES.map((entry) => (
          <Chip key={entry.key} active={device === entry.key} onClick={() => setDevice(entry.key)}>
            {entry.label}
          </Chip>
        ))}
      </div>

      {report.error && !data ? (
        <Panel>
          <p className="py-10 text-center text-sm text-muted-foreground">
            تعذّرت قراءة البيانات من جوجل.{" "}
            <button
              className="font-bold text-primary"
              onClick={() => {
                void report.reload()
                onLost()
              }}
            >
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : !data ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((index) => (
              <SkeletonBlock key={index} className="h-[112px]" />
            ))}
          </div>
          <SkeletonBlock className="h-72" />
        </div>
      ) : (
        <div className={cn("space-y-5 transition-opacity", report.loading && "opacity-60")}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              label="النقرات"
              value={formatNumber(data.totals.clicks)}
              delta={<Delta now={data.totals.clicks} before={data.previousTotals.clicks} />}
              sub="زيارات جاءت من نتائج البحث"
              icon={<MousePointerClick />}
            />
            <Kpi
              label="مرات الظهور"
              value={formatNumber(data.totals.impressions)}
              delta={
                <Delta now={data.totals.impressions} before={data.previousTotals.impressions} />
              }
              sub="كم مرة ظهر موقعك في النتائج"
              icon={<Eye />}
            />
            <Kpi
              label="نسبة النقر"
              value={formatPercent(data.totals.ctr)}
              delta={<Delta now={data.totals.ctr} before={data.previousTotals.ctr} />}
              sub="من كل من رأى موقعك"
              icon={<Percent />}
            />
            <Kpi
              label="متوسط الترتيب"
              value={data.totals.position ? formatNumber(data.totals.position, 1) : "—"}
              delta={
                <Delta
                  now={data.totals.position}
                  before={data.previousTotals.position}
                  goodWhenDown
                />
              }
              sub="كلما قلّ الرقم كان أفضل"
              icon={<ListOrdered />}
            />
          </div>

          <Panel title="يومًا بيوم" hint="النقرات ومرات الظهور لكل يوم في الفترة.">
            <div className="space-y-5">
              <DailyChart data={data} metric="clicks" title="النقرات" color="var(--chart-1)" />
              <DailyChart
                data={data}
                metric="impressions"
                title="مرات الظهور"
                color="var(--chart-2)"
              />
            </div>
          </Panel>

          <Panel
            title="كلمات تتابعها"
            hint="ترتيب موقعك في الكلمات المهمة لك، ومقارنته بالفترة السابقة."
          >
            {canManage ? (
              <form
                className="mb-4 flex flex-wrap gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  const values = keyword
                    .split(/[\n,،]/)
                    .map((value) => value.trim())
                    .filter(Boolean)
                  if (values.length > 0) void follow(values)
                }}
              >
                <div className="min-w-56 flex-1">
                  <AppInput
                    placeholder="اكتب كلمة بحث لتتابعها (افصل بفاصلة لأكثر من كلمة)"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                  />
                </div>
                <AppButton type="submit" icon={<Plus />} disabled={!keyword.trim()}>
                  متابعة
                </AppButton>
              </form>
            ) : null}
            {data.tracked.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                لا كلمات بعد. أضف كلمة، أو اضغط «تابِع» بجانب أي كلمة في الجدول أدناه.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {data.tracked.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-bold text-foreground" dir="auto">
                        {entry.keyword}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {entry.current
                          ? `${formatNumber(entry.current.clicks)} نقرة · ${formatNumber(entry.current.impressions)} ظهور`
                          : "لا ظهور في هذه الفترة"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Position
                        now={entry.current?.position ?? null}
                        before={entry.previousPosition}
                      />
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => void unfollow(entry.id)}
                          aria-label="إيقاف المتابعة"
                          className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <div className="grid gap-5 xl:grid-cols-2">
            <Panel
              title="كلمات البحث"
              hint="ما يكتبه الناس في جوجل فيظهر موقعك."
              bodyClassName="px-0 pb-2"
            >
              <Rows
                rows={data.queries.slice(0, 25)}
                first="الكلمة"
                action={
                  canManage
                    ? (row) =>
                        followed.has(row.key.toLowerCase()) ? null : (
                          <button
                            type="button"
                            onClick={() => void follow([row.key])}
                            className="rounded-full border border-border px-2 py-0.5 text-[11px] font-bold text-muted-foreground hover:border-primary hover:text-primary"
                          >
                            تابِع
                          </button>
                        )
                    : undefined
                }
              />
            </Panel>
            <Panel title="الصفحات" hint="صفحات موقعك الأكثر ظهورًا." bodyClassName="px-0 pb-2">
              <Rows
                rows={data.pages.slice(0, 25).map((row) => ({ ...row, key: pagePath(row.key) }))}
                first="الصفحة"
                ltr
              />
            </Panel>
          </div>
        </div>
      )}
    </>
  )
}

function pagePath(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname) || url
  } catch {
    return url
  }
}

// A position with how it moved: up the page is good.
function Position({ now, before }: { now: number | null; before: number | null }) {
  if (now === null || now === 0) return <span className="text-sm text-muted-foreground">—</span>
  const moved = before && before > 0 ? before - now : 0
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-base font-extrabold text-foreground tabular-nums">
        {formatNumber(now, 1)}
      </span>
      {Math.abs(moved) >= 0.1 ? (
        <span
          className={cn(
            "inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
            moved > 0
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
          )}
          title={moved > 0 ? "تقدّم عن الفترة السابقة" : "تراجع عن الفترة السابقة"}
        >
          {moved > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
          {formatNumber(Math.abs(moved), 1)}
        </span>
      ) : null}
    </span>
  )
}

const HEAD = "whitespace-nowrap px-5 py-2.5 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-5 py-2.5 text-[13px] text-foreground tabular-nums"

function Rows({
  rows,
  first,
  ltr = false,
  action,
}: {
  rows: SearchRow[]
  first: string
  ltr?: boolean
  action?: (row: SearchRow) => React.ReactNode
}) {
  if (rows.length === 0) {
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
            <th className={HEAD}>{first}</th>
            <th className={HEAD}>النقرات</th>
            <th className={HEAD}>الظهور</th>
            <th className={HEAD}>نسبة النقر</th>
            <th className={HEAD}>الترتيب</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-border/50 last:border-0">
              <td className="max-w-64 px-5 py-2.5">
                <div className="flex items-center gap-2">
                  <span
                    className="truncate text-[13px] font-semibold text-foreground"
                    dir={ltr ? "ltr" : "auto"}
                    title={row.key}
                  >
                    {row.key}
                  </span>
                  {action?.(row)}
                </div>
              </td>
              <td className={cn(CELL, "font-bold")}>{formatNumber(row.clicks)}</td>
              <td className={CELL}>{formatNumber(row.impressions)}</td>
              <td className={CELL}>{formatPercent(row.ctr, 1)}</td>
              <td className={CELL}>
                <Position now={row.position} before={row.previousPosition} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DailyChart({
  data,
  metric,
  title,
  color,
}: {
  data: SearchReport
  metric: "clicks" | "impressions"
  title: string
  color: string
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-2 text-[13px] font-bold text-foreground">
          <span className="size-2.5 rounded-[3px]" style={{ background: color }} />
          {title}
        </span>
        <span className="text-[13px] font-bold text-foreground tabular-nums">
          {formatNumber(data.totals[metric])}
        </span>
      </div>
      <div className="h-[132px]" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data.daily}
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
                      {formatDay(point.date)}
                    </div>
                    <div className="mt-0.5 text-sm font-extrabold text-foreground tabular-nums">
                      {formatNumber(point[metric])} {title}
                    </div>
                  </div>
                )
              }}
            />
            <Bar dataKey={metric} fill={color} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
