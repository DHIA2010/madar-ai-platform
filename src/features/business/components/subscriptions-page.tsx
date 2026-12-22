"use client"

import { useEffect, useState } from "react"
import {
  CalendarClock,
  CircleDollarSign,
  ListChecks,
  Plus,
  Repeat,
  Trash2,
  TrendingDown,
  Upload,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import {
  AppButton,
  AppDateField,
  AppInput,
  AppSearchInput,
  AppTablePagination,
} from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService, type SubscriptionInput } from "../services/business.service"
import type {
  BusinessPlan,
  BusinessSubscription,
  SubscriptionInterval,
  SubscriptionsOverview,
  SubscriptionStatus,
} from "../types/business.types"
import { BizDialog, BizSelect, Field } from "./biz-dialog"
import {
  formatCompact,
  formatDay,
  formatFullDay,
  formatMoney,
  formatNumber,
  formatPercent,
  Kpi,
  PageHeader,
  Panel,
  Pill,
  SkeletonBlock,
  SourceCell,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"
import { ImportDialog } from "./import-dialog"

const STATUS_LABEL: Record<SubscriptionStatus, string> = {
  active: "نشط",
  trial: "تجربة",
  past_due: "متأخر السداد",
  paused: "متوقف مؤقتًا",
  cancelled: "ملغى",
}
const STATUS_TONE: Record<SubscriptionStatus, "good" | "info" | "warn" | "neutral" | "bad"> = {
  active: "good",
  trial: "info",
  past_due: "warn",
  paused: "neutral",
  cancelled: "bad",
}
const INTERVAL_LABEL: Record<SubscriptionInterval, string> = {
  month: "شهريًا",
  quarter: "كل 3 أشهر",
  half: "كل 6 أشهر",
  year: "سنويًا",
}
const STATUSES = Object.keys(STATUS_LABEL) as SubscriptionStatus[]
const INTERVALS = Object.keys(INTERVAL_LABEL) as SubscriptionInterval[]
const PAGE_SIZE = 20
const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-4 py-3 text-[13px] text-foreground"

const MONTH = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { month: "short" })
const monthLabel = (month: string) => MONTH.format(new Date(`${month}-01T00:00:00`))

// The subscriptions a company sells to its own customers: recurring revenue, renewals, who
// left, and the ad each subscriber came from.
export function BusinessSubscriptionsPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const [filter, setFilter] = useState<SubscriptionStatus | "all" | "renewing">("all")
  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<BusinessSubscription | "new" | null>(null)
  const [plansOpen, setPlansOpen] = useState(false)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(typed.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [typed])

  const book = useLoad(() => businessService.subscriptionsOverview(), [])
  const plans = useLoad(() => businessService.plans(), [])
  const list = useLoad(
    () =>
      businessService.subscriptions({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        status: filter === "all" || filter === "renewing" ? undefined : filter,
        renewing: filter === "renewing" ? "1" : undefined,
      }),
    [page, search, filter]
  )
  const refresh = () => {
    void book.reload()
    void list.reload()
  }
  const data = book.data
  const currency = data?.currency ?? "SAR"
  const pages = Math.max(1, Math.ceil((list.data?.pagination.total ?? 0) / PAGE_SIZE))

  return (
    <>
      <PageHeader
        title="الاشتراكات"
        description="اشتراكات عملائك في مكان واحد: الإيراد الشهري المتكرر، التجديدات القادمة، من ألغى، والإعلان الذي جاء بكل مشترك."
      >
        {canManage ? (
          <>
            <AppButton variant="outline" icon={<ListChecks />} onClick={() => setPlansOpen(true)}>
              الباقات
            </AppButton>
            <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
              استيراد ملف
            </AppButton>
            <AppButton icon={<Plus />} onClick={() => setEditing("new")}>
              إضافة اشتراك
            </AppButton>
          </>
        ) : null}
      </PageHeader>

      {book.error && !data ? (
        <Panel>
          <p className="py-10 text-center text-sm text-muted-foreground">
            تعذّر تحميل الاشتراكات.{" "}
            <button className="font-bold text-primary" onClick={refresh}>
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
      ) : data.total === 0 ? (
        <div className="rounded-3xl border border-border/70 bg-card p-8 text-center shadow-xs md:p-12">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Repeat className="size-7" />
          </span>
          <h2 className="mt-5 text-xl font-extrabold text-foreground">لا اشتراكات بعد</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-muted-foreground">
            أضف اشتراكات عملائك يدويًا أو ارفع ملفًا من نظام الفوترة لديك. يحسب مدار الإيراد الشهري
            المتكرر والتجديدات والإلغاءات، ويربط كل مشترك بالإعلان الذي جاء به.
          </p>
          {canManage ? (
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <AppButton icon={<Plus />} onClick={() => setEditing("new")}>
                إضافة اشتراك
              </AppButton>
              <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
                استيراد ملف
              </AppButton>
            </div>
          ) : null}
        </div>
      ) : (
        <div className={cn("space-y-5 transition-opacity", book.loading && "opacity-60")}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi
              emphasis
              label="الإيراد الشهري المتكرر (MRR)"
              value={formatMoney(data.mrr, currency)}
              sub={`سنويًا ${formatMoney(data.arr, currency)}`}
              icon={<CircleDollarSign />}
            />
            <Kpi
              label="مشتركون نشطون"
              value={formatNumber(data.active)}
              sub={
                data.average === null
                  ? "لا مشتركين الآن"
                  : `متوسط المشترك ${formatMoney(data.average, currency)} شهريًا`
              }
              icon={<Users />}
            />
            <Kpi
              label="تجديدات خلال 30 يومًا"
              value={formatNumber(data.renewals.count)}
              sub={`بقيمة ${formatMoney(data.renewals.amount, currency)}`}
              icon={<CalendarClock />}
            />
            <Kpi
              label="معدل الإلغاء (آخر 30 يومًا)"
              value={formatPercent(data.churnRate, 1)}
              sub="من كانوا مشتركين قبل 30 يومًا"
              icon={<TrendingDown />}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Mini
              icon={<UserPlus />}
              label="جدد هذا الشهر"
              value={`${formatNumber(data.added.count)} مشتركًا`}
              sub={`+${formatMoney(data.added.mrr, currency)} شهريًا`}
            />
            <Mini
              icon={<UserMinus />}
              label="ألغوا هذا الشهر"
              value={`${formatNumber(data.churned.count)} مشتركًا`}
              sub={`-${formatMoney(data.churned.mrr, currency)} شهريًا`}
            />
            <Mini
              icon={<CalendarClock />}
              label="متأخرو السداد"
              value={formatNumber(data.pastDue)}
              sub="ما زالوا محسوبين في الإيراد المتكرر"
            />
            <Mini
              icon={<Repeat />}
              label="في التجربة أو متوقفون مؤقتًا"
              value={formatNumber(data.trial + data.paused)}
              sub="غير محسوبين في الإيراد المتكرر"
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-5">
            <Panel
              className="xl:col-span-3"
              title="الإيراد الشهري المتكرر خلال 12 شهرًا"
              hint="في نهاية كل شهر: مجموع ما يدفعه المشتركون القائمون شهريًا."
            >
              <MrrChart data={data} />
            </Panel>
            <Panel
              className="xl:col-span-2"
              title="تجديدات قادمة"
              hint="أقرب الاشتراكات التي تتجدد خلال 30 يومًا."
            >
              {data.renewals.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">لا تجديدات خلال 30 يومًا.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {data.renewals.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-bold text-foreground" dir="auto">
                          {item.customer}
                        </p>
                        <p className="truncate text-xs text-muted-foreground" dir="auto">
                          {item.plan || "بدون باقة"}
                        </p>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className="text-[13px] font-extrabold tabular-nums">
                          {formatMoney(item.amount, currency)}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatDay(item.date)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <div className="grid gap-5 xl:grid-cols-5">
            <Panel
              className="xl:col-span-3"
              title="من أين جاء المشتركون"
              hint="مصدر العميل المحتمل الذي صار مشتركًا: أي قناة تجلب إيرادًا يتكرر."
              bodyClassName="px-0 pb-2"
            >
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border/70">
                      <th className={HEAD}>المصدر</th>
                      <th className={HEAD}>مشتركون نشطون</th>
                      <th className={HEAD}>الإيراد الشهري</th>
                      <th className={HEAD}>ألغوا</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.map((row) => (
                      <tr key={row.platform} className="border-b border-border/50 last:border-0">
                        <td className="px-4 py-2.5">
                          <SourceCell platform={row.platform} />
                        </td>
                        <td className={cn(CELL, "font-bold tabular-nums")}>
                          {formatNumber(row.subscribers)}
                        </td>
                        <td className={cn(CELL, "font-extrabold tabular-nums")}>
                          {formatMoney(row.mrr, currency)}
                        </td>
                        <td className={cn(CELL, "tabular-nums text-muted-foreground")}>
                          {formatNumber(row.churned)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.campaigns.length > 0 ? (
                <div className="border-t border-border/70 px-5 pt-4">
                  <p className="mb-2 text-xs font-bold text-muted-foreground">
                    أكثر الحملات جلبًا للإيراد المتكرر
                  </p>
                  <ul className="space-y-2 pb-3">
                    {data.campaigns.map((row) => (
                      <li
                        key={`${row.platform}|${row.campaign}`}
                        className="flex items-center justify-between gap-3"
                      >
                        <SourceCell platform={row.platform} campaign={row.campaign} />
                        <span className="shrink-0 text-[13px] font-extrabold tabular-nums">
                          {formatMoney(row.mrr, currency)}
                          <span className="ms-2 text-xs font-semibold text-muted-foreground">
                            {formatNumber(row.subscribers)} مشتركًا
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Panel>
            <Panel
              className="xl:col-span-2"
              title="حسب الباقة"
              hint="المشتركون النشطون وإيرادهم الشهري."
            >
              <PlanBars data={data} />
            </Panel>
          </div>

          <Panel bodyClassName="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
              <div className="w-full sm:w-64">
                <AppSearchInput
                  placeholder="ابحث بالعميل أو الباقة"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", "renewing", ...STATUSES] as const).map((entry) => (
                  <Chip
                    key={entry}
                    active={filter === entry}
                    onClick={() => {
                      setFilter(entry)
                      setPage(1)
                    }}
                  >
                    {entry === "all"
                      ? "الكل"
                      : entry === "renewing"
                        ? "تتجدد قريبًا"
                        : STATUS_LABEL[entry]}
                  </Chip>
                ))}
              </div>
            </div>
            {!list.data ? (
              <div className="space-y-2 p-4">
                {[0, 1, 2, 3].map((index) => (
                  <SkeletonBlock key={index} className="h-12 rounded-xl" />
                ))}
              </div>
            ) : list.data.items.length === 0 ? (
              <p className="py-14 text-center text-sm text-muted-foreground">
                لا اشتراكات بهذه التصفية.
              </p>
            ) : (
              <div
                className={cn("overflow-x-auto transition-opacity", list.loading && "opacity-60")}
              >
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border/70 bg-muted/30">
                      <th className={HEAD}>العميل</th>
                      <th className={HEAD}>الباقة</th>
                      <th className={HEAD}>المبلغ</th>
                      <th className={HEAD}>الحالة</th>
                      <th className={HEAD}>التجديد القادم</th>
                      <th className={HEAD}>المصدر</th>
                      <th className={HEAD}>بدأ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => (canManage ? setEditing(row) : undefined)}
                        className={cn(
                          "border-b border-border/50 last:border-0",
                          canManage && "cursor-pointer hover:bg-accent/40"
                        )}
                      >
                        <td className="max-w-60 px-4 py-3">
                          <div
                            className="truncate text-[13px] font-bold text-foreground"
                            dir="auto"
                          >
                            {row.customer}
                          </div>
                          <div className="truncate text-xs text-muted-foreground" dir="ltr">
                            {row.email || row.phone || ""}
                          </div>
                        </td>
                        <td className={cn(CELL, "max-w-44 truncate")} dir="auto">
                          {row.plan || "—"}
                        </td>
                        <td className={CELL}>
                          <span className="font-extrabold tabular-nums">
                            {formatMoney(row.amount, currency)}
                          </span>
                          <span className="ms-1.5 text-xs text-muted-foreground">
                            {INTERVAL_LABEL[row.interval]}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Pill tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Pill>
                        </td>
                        <td className={cn(CELL, "tabular-nums text-muted-foreground")}>
                          {row.status === "cancelled"
                            ? row.cancelledAt
                              ? `أُلغي ${formatDay(row.cancelledAt)}`
                              : "—"
                            : row.renewsAt
                              ? formatDay(row.renewsAt)
                              : "—"}
                        </td>
                        <td className="max-w-56 px-4 py-3">
                          <SourceCell platform={row.platform} campaign={row.campaign} />
                        </td>
                        <td className={cn(CELL, "tabular-nums text-muted-foreground")}>
                          {formatFullDay(row.startedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pages > 1 ? (
              <div className="border-t border-border/70 p-3">
                <AppTablePagination
                  page={page}
                  totalPages={pages}
                  onPageChange={setPage}
                  previousLabel="السابق"
                  nextLabel="التالي"
                />
              </div>
            ) : null}
          </Panel>
        </div>
      )}

      {editing ? (
        <SubscriptionDialog
          key={editing === "new" ? "new" : editing.id}
          subscription={editing === "new" ? null : editing}
          plans={plans.data?.items ?? []}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      ) : null}
      <PlansDialog
        open={plansOpen}
        plans={plans.data?.items ?? []}
        currency={currency}
        onClose={() => setPlansOpen(false)}
        onChanged={(items) => plans.setData({ items })}
      />
      <ImportDialog
        kind="subscriptions"
        open={importing}
        onClose={() => setImporting(false)}
        onImported={refresh}
      />
    </>
  )
}

function Mini({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub: string
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 shadow-xs">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary [&>svg]:size-[18px]">
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs font-semibold text-muted-foreground">{label}</div>
        <div className="text-base font-extrabold text-foreground tabular-nums">{value}</div>
        <div className="truncate text-[11px] text-muted-foreground">{sub}</div>
      </div>
    </div>
  )
}

function MrrChart({ data }: { data: SubscriptionsOverview }) {
  return (
    <div className="h-64" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data.trend}
          margin={{ top: 6, right: 0, left: 0, bottom: 0 }}
          barCategoryGap="22%"
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="month"
            reversed
            tickFormatter={monthLabel}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            interval={0}
          />
          <YAxis
            orientation="right"
            width={58}
            tickLine={false}
            axisLine={false}
            tickCount={4}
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
                    {monthLabel(point.month)}
                  </div>
                  <div className="mt-0.5 text-sm font-extrabold text-foreground tabular-nums">
                    {formatMoney(point.mrr, data.currency)}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {formatNumber(point.active)} مشتركًا · +{formatNumber(point.added)} جدد · -
                    {formatNumber(point.churned)} ألغوا
                  </div>
                </div>
              )
            }}
          />
          <Bar dataKey="mrr" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={34} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function PlanBars({ data }: { data: SubscriptionsOverview }) {
  const top = Math.max(...data.plans.map((plan) => plan.mrr), 1)
  if (data.plans.length === 0) {
    return <p className="text-sm text-muted-foreground">لا مشتركين نشطين.</p>
  }
  return (
    <div className="space-y-3.5">
      {data.plans.map((plan) => (
        <div key={plan.plan}>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span className="truncate text-[13px] font-semibold text-foreground" dir="auto">
              {plan.plan || "بدون باقة"}
            </span>
            <span className="shrink-0 text-[13px] font-extrabold tabular-nums">
              {formatMoney(plan.mrr, data.currency)}
              <span className="ms-2 text-xs font-semibold text-muted-foreground">
                {formatNumber(plan.subscribers)} مشتركًا
              </span>
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-muted/70">
            <div
              className="h-full rounded-full bg-[var(--chart-1)]"
              style={{ width: `${Math.max((plan.mrr / top) * 100, 2)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

const day = (value: string | null) => (value ? value.slice(0, 10) : "")
const INTERVAL_OPTIONS = INTERVALS.map((value) => ({ value, label: INTERVAL_LABEL[value] }))

function SubscriptionDialog({
  subscription,
  plans,
  onClose,
  onSaved,
}: {
  subscription: BusinessSubscription | null
  plans: BusinessPlan[]
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState<SubscriptionInput>({
    customer: subscription?.customer ?? "",
    email: subscription?.email ?? "",
    phone: subscription?.phone ?? "",
    plan: subscription?.plan ?? "",
    amount: subscription?.amount ?? 0,
    interval: subscription?.interval ?? "month",
    status: subscription?.status ?? "active",
    startedAt: day(subscription?.startedAt ?? new Date().toISOString()),
    renewsAt: day(subscription?.renewsAt ?? null),
    notes: subscription?.notes ?? "",
  })
  const [reason, setReason] = useState(subscription?.cancelReason ?? "")
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof SubscriptionInput>(key: K, value: SubscriptionInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  // A plan of the price list fills the amount and the billing cycle; "other" leaves them free.
  const planChoice = plans.some((plan) => plan.name === form.plan) ? form.plan : OTHER_PLAN
  function pickPlan(name: string) {
    const plan = plans.find((entry) => entry.name === name)
    setForm((current) =>
      plan
        ? { ...current, plan: plan.name, amount: plan.amount, interval: plan.interval }
        : { ...current, plan: "" }
    )
  }

  async function save() {
    setBusy(true)
    try {
      if (subscription) {
        await businessService.updateSubscription(subscription.id, {
          ...form,
          cancelReason: form.status === "cancelled" ? reason : undefined,
        })
      } else {
        await businessService.createSubscription(form)
      }
      toast.success("تم الحفظ")
      onSaved()
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. تأكد من البيانات.")
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!subscription) return
    const sure = await confirmAction({
      title: "حذف هذا الاشتراك؟",
      description: "يُحذف نهائيًا ويخرج من أرقام الاشتراكات والإيراد الشهري.",
      confirmLabel: "حذف الاشتراك",
      danger: true,
    })
    if (!sure) return
    setBusy(true)
    try {
      await businessService.deleteSubscription(subscription.id)
      onSaved()
      onClose()
    } catch {
      toast.error("تعذّر الحذف.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open
      onClose={onClose}
      icon={<Repeat />}
      title={subscription ? "تعديل الاشتراك" : "إضافة اشتراك"}
      description={
        subscription
          ? "عدّل بيانات الاشتراك أو حالته."
          : "سجّل اشتراك عميل ليدخل في الإيراد الشهري المتكرر والتجديدات."
      }
      footer={
        <>
          {subscription ? (
            <AppButton
              variant="ghost"
              className="me-auto text-destructive hover:text-destructive"
              icon={<Trash2 />}
              disabled={busy}
              onClick={remove}
            >
              حذف الاشتراك
            </AppButton>
          ) : null}
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} loading={busy} disabled={form.customer.trim().length < 2}>
            {subscription ? "حفظ التعديلات" : "إضافة الاشتراك"}
          </AppButton>
        </>
      }
    >
      <div className="space-y-5">
        <section>
          <h3 className="mb-3 text-xs font-bold tracking-wide text-muted-foreground">العميل</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="اسم العميل أو الشركة" wide>
              <AppInput
                placeholder="مثال: شركة الأفق للمقاولات"
                value={form.customer}
                onChange={(event) => set("customer", event.target.value)}
              />
            </Field>
            <Field label="البريد الإلكتروني">
              <AppInput
                dir="ltr"
                placeholder="name@company.com"
                value={form.email}
                onChange={(event) => set("email", event.target.value)}
              />
            </Field>
            <Field label="الجوال">
              <AppInput
                dir="ltr"
                placeholder="05XXXXXXXX"
                value={form.phone}
                onChange={(event) => set("phone", event.target.value)}
              />
            </Field>
          </div>
        </section>

        <section className="border-t border-border/70 pt-5">
          <h3 className="mb-3 text-xs font-bold tracking-wide text-muted-foreground">الاشتراك</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {plans.length > 0 ? (
              <Field label="الباقة" wide={planChoice !== OTHER_PLAN}>
                <BizSelect
                  value={planChoice}
                  onChange={pickPlan}
                  ariaLabel="الباقة"
                  options={[
                    ...plans.map((plan) => ({ value: plan.name, label: plan.name })),
                    { value: OTHER_PLAN, label: "باقة أخرى" },
                  ]}
                />
              </Field>
            ) : null}
            {planChoice === OTHER_PLAN ? (
              <Field label={plans.length > 0 ? "اسم الباقة" : "الباقة"} wide={plans.length === 0}>
                <AppInput
                  placeholder="اسم الباقة (اختياري)"
                  value={form.plan}
                  onChange={(event) => set("plan", event.target.value)}
                />
              </Field>
            ) : null}
            <Field label="المبلغ لكل دورة">
              <AppInput
                dir="ltr"
                inputMode="decimal"
                placeholder="0"
                value={String(form.amount || "")}
                onChange={(event) => set("amount", Number(event.target.value) || 0)}
              />
            </Field>
            <Field label="دورة الفوترة">
              <BizSelect
                value={form.interval}
                onChange={(next) => set("interval", next)}
                options={INTERVAL_OPTIONS}
                ariaLabel="دورة الفوترة"
              />
            </Field>
            <Field label="تاريخ البدء">
              <AppDateField
                value={form.startedAt}
                onChange={(next) => set("startedAt", next)}
                clearable={false}
                triggerClassName="h-10 w-full"
              />
            </Field>
            <Field
              label="تاريخ التجديد القادم"
              hint="اختياري: يُحسب من تاريخ البدء إن تُرك فارغًا."
            >
              <AppDateField
                value={form.renewsAt}
                onChange={(next) => set("renewsAt", next)}
                placeholder="يُحسب تلقائيًا"
                triggerClassName="h-10 w-full"
              />
            </Field>
            <Field label="الحالة" wide>
              <div className="flex flex-wrap gap-1.5">
                {STATUSES.map((entry) => (
                  <Chip
                    key={entry}
                    active={form.status === entry}
                    onClick={() => set("status", entry)}
                  >
                    {STATUS_LABEL[entry]}
                  </Chip>
                ))}
              </div>
            </Field>
            {form.status === "cancelled" && subscription ? (
              <Field label="سبب الإلغاء" wide>
                <AppInput
                  placeholder="مثال: السعر، لم يعد يحتاج الخدمة"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            ) : null}
          </div>
        </section>

        {!subscription ? (
          <p className="rounded-xl bg-accent/60 px-3.5 py-2.5 text-xs leading-5 text-accent-foreground">
            إن كان لهذا العميل سجل في العملاء المحتملين بالبريد أو الجوال نفسه، فسيُربط به تلقائيًا
            ويظهر الإعلان الذي جاء به.
          </p>
        ) : null}
      </div>
    </BizDialog>
  )
}

const OTHER_PLAN = "__other__"

function PlansDialog({
  open,
  plans,
  currency,
  onClose,
  onChanged,
}: {
  open: boolean
  plans: BusinessPlan[]
  currency: string
  onClose: () => void
  onChanged: (plans: BusinessPlan[]) => void
}) {
  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [interval, setCycle] = useState<SubscriptionInterval>("month")
  const [busy, setBusy] = useState(false)

  async function add() {
    setBusy(true)
    try {
      const result = await businessService.savePlan({
        name: name.trim(),
        amount: Number(amount) || 0,
        interval,
      })
      onChanged(result.items)
      setName("")
      setAmount("")
    } catch {
      toast.error("تعذّر حفظ الباقة.")
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    try {
      onChanged((await businessService.deletePlan(id)).items)
    } catch {
      toast.error("تعذّر الحذف.")
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      icon={<ListChecks />}
      title="الباقات"
      description="قائمة أسعارك. اختيار باقة عند إضافة اشتراك يملأ المبلغ ودورة الفوترة."
      footer={<AppButton onClick={onClose}>تم</AppButton>}
    >
      <div className="space-y-5">
        {plans.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            لا باقات بعد. أضف أول باقة من الأسفل.
          </p>
        ) : (
          <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
            {plans.map((plan) => (
              <li key={plan.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="truncate text-sm font-bold text-foreground" dir="auto">
                  {plan.name}
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-sm font-extrabold tabular-nums">
                    {formatMoney(plan.amount, currency)}
                    <span className="ms-1.5 text-xs font-semibold text-muted-foreground">
                      {INTERVAL_LABEL[plan.interval]}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void remove(plan.id)}
                    aria-label="حذف الباقة"
                    className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <section className="rounded-xl bg-muted/50 p-4">
          <h3 className="mb-3 text-xs font-bold tracking-wide text-muted-foreground">باقة جديدة</h3>
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem_9rem_auto] sm:items-end">
            <Field label="اسم الباقة">
              <AppInput
                placeholder="مثال: الباقة الاحترافية"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="السعر">
              <AppInput
                placeholder="0"
                dir="ltr"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </Field>
            <Field label="دورة الفوترة">
              <BizSelect
                value={interval}
                onChange={setCycle}
                options={INTERVAL_OPTIONS}
                ariaLabel="دورة الفوترة"
              />
            </Field>
            <AppButton
              onClick={add}
              loading={busy}
              disabled={name.trim().length < 2}
              icon={<Plus />}
            >
              إضافة
            </AppButton>
          </div>
        </section>
      </div>
    </BizDialog>
  )
}
