"use client"

import { Fragment, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, ChevronLeft, CircleAlert, Download, Users } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppSearchInput } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessCampaignRow, FunnelRow, LeadPlatform } from "../types/business.types"
import {
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  RangePicker,
  SkeletonBlock,
  SourceIcon,
  useBusinessRange,
} from "./business-ui"
import {
  downloadFunnelCsv,
  FUNNEL_COLUMNS,
  FunnelCells,
  FunnelFirstCell,
  FunnelHead,
  type FunnelKey,
} from "./funnel-table"

const isAd = (platform: LeadPlatform) => platform.endsWith("_ads")

const NOTHING_OPEN: Record<string, Branch> = {}
const NO_PLATFORMS: LeadPlatform[] = []

const per = (cost: number | null, count: number) =>
  cost !== null && count > 0 ? cost / count : null

// A platform's own line: its campaigns added up, with the costs and rates worked out again from
// the sums (an average of the campaigns' rates would weigh a small campaign like a large one).
function sumRows(rows: BusinessCampaignRow[]): FunnelRow {
  const sum = (pick: (row: BusinessCampaignRow) => number) =>
    rows.reduce((total, row) => total + pick(row), 0)
  const spent = rows.filter((row) => row.spend !== null)
  const spend = spent.length > 0 ? spent.reduce((total, row) => total + (row.spend ?? 0), 0) : null
  const impressions = sum((row) => row.impressions)
  const clicks = sum((row) => row.clicks)
  const leads = sum((row) => row.leads)
  const mql = sum((row) => row.mql)
  const sql = sum((row) => row.sql)
  const won = sum((row) => row.won)
  const revenue = sum((row) => row.revenue)
  return {
    spend,
    impressions,
    clicks,
    leads,
    mql,
    sql,
    deals: sum((row) => row.deals),
    won,
    lost: sum((row) => row.lost),
    revenue,
    pipeline: sum((row) => row.pipeline),
    collected: sum((row) => row.collected),
    ctr: impressions > 0 ? clicks / impressions : null,
    costPerLead: per(spend, leads),
    costPerMql: per(spend, mql),
    costPerSql: per(spend, sql),
    costPerWon: per(spend, won),
    roas: spend !== null && spend > 0 ? revenue / spend : null,
  }
}

interface Branch {
  loading: boolean
  items: BusinessCampaignRow[] | null
}

// The whole funnel -- what the ad did, who came, what each stage cost, what came back -- one
// layer at a time: the platform first, then its campaigns, a campaign's ad groups, an ad
// group's ads (creatives).
export function BusinessCampaignsPage() {
  const router = useRouter()
  const { range, setRange, query, key } = useBusinessRange()
  const { data, loading, error, reload } = useLoad(() => businessService.campaigns(query), [key])
  const [platform, setPlatform] = useState<LeadPlatform | "all">("all")
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<{ key: FunnelKey; down: boolean }>({
    key: "revenue",
    down: true,
  })
  // What is open: a campaign's ad groups (by its id), an ad group's ads (campaign > group).
  // It belongs to the range it was opened under: another range starts closed.
  const [opened, setOpened] = useState<{ key: string; branches: Record<string, Branch> }>({
    key,
    branches: {},
  })
  const open = opened.key === key ? opened.branches : NOTHING_OPEN
  const setOpen = (change: (current: Record<string, Branch>) => Record<string, Branch>) =>
    setOpened((current) => ({
      key,
      branches: change(current.key === key ? current.branches : {}),
    }))

  // The platforms opened to show their campaigns (kept with the range, like the branches).
  const [shown, setShown] = useState<{ key: string; platforms: LeadPlatform[] }>({
    key,
    platforms: [],
  })
  const shownPlatforms = shown.key === key ? shown.platforms : NO_PLATFORMS
  const togglePlatform = (entry: LeadPlatform) =>
    setShown((current) => {
      const now = current.key === key ? current.platforms : []
      return {
        key,
        platforms: now.includes(entry) ? now.filter((name) => name !== entry) : [...now, entry],
      }
    })

  const platforms = useMemo(
    () => [...new Set((data?.items ?? []).map((row) => row.platform))],
    [data]
  )
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const shown = (data?.items ?? []).filter(
      (row) =>
        (platform === "all" || row.platform === platform) &&
        (!needle || row.name.toLowerCase().includes(needle))
    )
    // Rows with nothing to compare (no spend, so no cost) go last whichever way it is sorted.
    return [...shown].sort((a, b) => {
      const left = a[sort.key]
      const right = b[sort.key]
      if (left === null && right === null) return b.leads - a.leads
      if (left === null) return 1
      if (right === null) return -1
      return sort.down ? right - left : left - right
    })
  }, [data, platform, search, sort])

  // The first layer: each platform with its campaigns under it, the platforms in the same order
  // the table is sorted by.
  const groups = useMemo(() => {
    const byPlatform = new Map<LeadPlatform, BusinessCampaignRow[]>()
    for (const row of rows) {
      byPlatform.set(row.platform, [...(byPlatform.get(row.platform) ?? []), row])
    }
    return [...byPlatform.entries()]
      .map(([name, campaigns]) => ({ platform: name, campaigns, total: sumRows(campaigns) }))
      .sort((a, b) => {
        const left = a.total[sort.key]
        const right = b.total[sort.key]
        if (left === null && right === null) return b.total.leads - a.total.leads
        if (left === null) return 1
        if (right === null) return -1
        return sort.down ? right - left : left - right
      })
  }, [rows, sort])
  // A search, or one platform picked above, shows the campaigns without another click.
  const allOpen = search.trim() !== "" || platform !== "all"

  async function toggle(branchKey: string, campaignId: string, adGroupId?: string) {
    if (open[branchKey]) {
      setOpen((current) => {
        const next = { ...current }
        // Closing a campaign closes what is open inside it.
        for (const name of Object.keys(next)) {
          if (name === branchKey || name.startsWith(`${branchKey}>`)) delete next[name]
        }
        return next
      })
      return
    }
    setOpen((current) => ({ ...current, [branchKey]: { loading: true, items: null } }))
    try {
      const result = await businessService.breakdown({ ...query, campaignId, adGroupId })
      setOpen((current) =>
        current[branchKey]
          ? { ...current, [branchKey]: { loading: false, items: result.items } }
          : current
      )
    } catch {
      setOpen((current) =>
        current[branchKey] ? { ...current, [branchKey]: { loading: false, items: [] } } : current
      )
    }
  }

  function openLeads(row: BusinessCampaignRow) {
    const params = new URLSearchParams({ platform: row.platform })
    params.set("campaign", row.campaignKeys.join(","))
    if (row.name) params.set("name", row.name)
    if (query.startDate) params.set("from", query.startDate)
    if (query.endDate) params.set("to", query.endDate)
    router.push(`${ROUTES.businessLeads}?${params.toString()}`)
  }

  const currency = data?.currency ?? "SAR"
  const width = FUNNEL_COLUMNS.length + 2

  function children(branchKey: string, campaign: BusinessCampaignRow, depth: 1 | 2) {
    const branch = open[branchKey]
    if (!branch) return null
    if (branch.loading) {
      return (
        <tr className="border-b border-border/50">
          <td colSpan={width} className="px-4 py-3">
            <SkeletonBlock className="h-8 rounded-lg" />
          </td>
        </tr>
      )
    }
    if (!branch.items || branch.items.length === 0) {
      return (
        <tr className="border-b border-border/50 bg-muted/20">
          <td colSpan={width} className="px-4 py-3 text-xs text-muted-foreground">
            <span className="sticky start-4">
              {depth === 1
                ? "لا مجموعات إعلانية لهذه الحملة في هذه الفترة."
                : "لا إعلانات لهذه المجموعة في هذه الفترة."}
            </span>
          </td>
        </tr>
      )
    }
    return branch.items.map((row) => {
      const untagged = row.id === "untagged"
      const childKey = `${branchKey}>${row.id}`
      const canOpen = depth === 1 && !untagged
      return (
        <Fragment key={row.id}>
          <tr
            className={cn(
              "group border-b border-border/50",
              depth === 1 ? "bg-muted/25" : "bg-muted/45"
            )}
          >
            <FunnelFirstCell className="bg-muted">
              <div
                className="flex min-w-0 max-w-80 items-center gap-2"
                style={{ paddingInlineStart: depth === 1 ? 52 : 78 }}
              >
                {canOpen ? (
                  <button
                    type="button"
                    onClick={() => void toggle(childKey, campaign.id, row.id)}
                    className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-background"
                    aria-label="عرض الإعلانات"
                  >
                    {open[childKey] ? (
                      <ChevronDown className="size-4" />
                    ) : (
                      <ChevronLeft className="size-4" />
                    )}
                  </button>
                ) : (
                  <span className="size-6 shrink-0" />
                )}
                <div className="min-w-0">
                  <div
                    className="truncate text-[13px] font-semibold text-foreground"
                    dir="auto"
                    title={row.name}
                  >
                    {untagged
                      ? depth === 1
                        ? "عملاء لم يُذكر معهم اسم المجموعة"
                        : "عملاء لم يُذكر معهم اسم الإعلان"
                      : row.name || "بدون اسم"}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {untagged
                      ? "أضف utm_content و utm_term إلى رابط الإعلان"
                      : depth === 1
                        ? "مجموعة إعلانية"
                        : "إعلان"}
                  </div>
                </div>
              </div>
            </FunnelFirstCell>
            <FunnelCells row={row} currency={currency} />
            <td />
          </tr>
          {canOpen ? children(childKey, campaign, 2) : null}
        </Fragment>
      )
    })
  }

  return (
    <>
      <PageHeader
        title="أداء الحملات"
        description="القمع كاملًا لكل منصة: من الظهور والنقرة حتى الصفقة المكسوبة وتكلفة كل مرحلة. افتح المنصة لترى حملاتها، ثم الحملة لترى مجموعاتها الإعلانية وإعلاناتها."
      >
        <RangePicker range={range} onChange={setRange} />
        <AppButton
          variant="outline"
          icon={<Download />}
          disabled={rows.length === 0}
          onClick={() =>
            downloadFunnelCsv(
              `madar-campaigns-${query.startDate}-${query.endDate}.csv`,
              "الحملة",
              rows.map((row) => ({
                label: `${PLATFORM_LABEL[row.platform]} - ${row.name || "—"}`,
                row,
              }))
            )
          }
        >
          تصدير
        </AppButton>
      </PageHeader>

      {data?.spendFailed ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-800 dark:text-rose-200">
          <CircleAlert className="size-4.5 shrink-0" />
          تعذّرت قراءة الإنفاق الإعلاني الآن، فأعمدة التكلفة والعائد غير مكتملة.
        </div>
      ) : null}

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-64">
            <AppSearchInput
              placeholder="ابحث باسم الحملة"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip active={platform === "all"} onClick={() => setPlatform("all")}>
              كل القنوات
            </Chip>
            {platforms.map((entry) => (
              <Chip key={entry} active={platform === entry} onClick={() => setPlatform(entry)}>
                {PLATFORM_LABEL[entry]}
              </Chip>
            ))}
          </div>
        </div>

        {error && !data ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            تعذّر تحميل الحملات.{" "}
            <button className="font-bold text-primary" onClick={() => void reload()}>
              إعادة المحاولة
            </button>
          </p>
        ) : !data ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <SkeletonBlock key={index} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            لا حملات مطابقة في هذه الفترة.
          </p>
        ) : (
          <div className={cn("overflow-x-auto transition-opacity", loading && "opacity-60")}>
            <table className="w-full">
              <FunnelHead
                first="المنصة / الحملة"
                sort={sort}
                trailing
                onSort={(column) =>
                  setSort((current) => ({
                    key: column,
                    down: current.key === column ? !current.down : true,
                  }))
                }
              />
              <tbody>
                {groups.map((group) => {
                  // A source with no campaigns of its own (organic search, direct...) is one line.
                  const lone =
                    group.campaigns.length === 1 &&
                    !group.campaigns[0].name &&
                    !isAd(group.platform)
                  const isOpen = !lone && (allOpen || shownPlatforms.includes(group.platform))
                  return (
                    <Fragment key={group.platform}>
                      <tr className="group border-b border-border/60 bg-muted/40">
                        <FunnelFirstCell className="bg-muted">
                          <div className="flex min-w-0 max-w-80 items-center gap-2">
                            {lone ? (
                              <span className="size-6 shrink-0" />
                            ) : (
                              <button
                                type="button"
                                onClick={() => togglePlatform(group.platform)}
                                disabled={allOpen}
                                className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-background disabled:opacity-40"
                                aria-label="عرض حملات المنصة"
                              >
                                {isOpen ? (
                                  <ChevronDown className="size-4" />
                                ) : (
                                  <ChevronLeft className="size-4" />
                                )}
                              </button>
                            )}
                            <SourceIcon platform={group.platform} />
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-extrabold text-foreground">
                                {PLATFORM_LABEL[group.platform]}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {lone
                                  ? "كل العملاء من هذا المصدر"
                                  : `${group.campaigns.length} حملة`}
                              </div>
                            </div>
                          </div>
                        </FunnelFirstCell>
                        <FunnelCells row={group.total} currency={currency} bold />
                        <td className="pe-3">
                          {lone && group.total.leads > 0 ? (
                            <button
                              type="button"
                              onClick={() => openLeads(group.campaigns[0])}
                              title="عرض عملاء المصدر"
                              aria-label="عرض عملاء المصدر"
                              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                            >
                              <Users className="size-4" />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                      {isOpen
                        ? group.campaigns.map((row) => (
                            <Fragment key={row.id}>
                              <tr className="group border-b border-border/50 bg-muted/10">
                                <FunnelFirstCell>
                                  <div
                                    className="flex min-w-0 max-w-80 items-center gap-2"
                                    style={{ paddingInlineStart: 26 }}
                                  >
                                    {row.inAdAccount ? (
                                      <button
                                        type="button"
                                        onClick={() => void toggle(row.id, row.id)}
                                        className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-background"
                                        aria-label="عرض المجموعات الإعلانية"
                                      >
                                        {open[row.id] ? (
                                          <ChevronDown className="size-4" />
                                        ) : (
                                          <ChevronLeft className="size-4" />
                                        )}
                                      </button>
                                    ) : (
                                      <span className="size-6 shrink-0" />
                                    )}
                                    <SourceIcon platform={row.platform} />
                                    <div className="min-w-0">
                                      <div
                                        className="truncate text-[13px] font-bold text-foreground"
                                        dir="auto"
                                        title={row.name}
                                      >
                                        {row.name ||
                                          (isAd(row.platform)
                                            ? "بدون اسم حملة"
                                            : PLATFORM_LABEL[row.platform])}
                                      </div>
                                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                        {row.name || isAd(row.platform)
                                          ? PLATFORM_LABEL[row.platform]
                                          : "كل العملاء من هذا المصدر"}
                                        {!row.inAdAccount && isAd(row.platform) ? (
                                          <span
                                            className="rounded bg-amber-500/10 px-1.5 py-px text-[10.5px] font-bold text-amber-700 dark:text-amber-300"
                                            title="جاء العملاء بهذا الاسم في utm_campaign، ولم نجد حملة بالاسم نفسه في الحساب الإعلاني المرتبط، فلا نعرف إنفاقها."
                                          >
                                            غير موجودة في الحساب الإعلاني
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  </div>
                                </FunnelFirstCell>
                                <FunnelCells row={row} currency={currency} />
                                <td className="pe-3">
                                  {row.leads > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => openLeads(row)}
                                      title="عرض عملاء الحملة"
                                      aria-label="عرض عملاء الحملة"
                                      className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                                    >
                                      <Users className="size-4" />
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                              {children(row.id, row, 1)}
                            </Fragment>
                          ))
                        : null}
                    </Fragment>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-border bg-muted/40">
                  <td className="sticky start-0 z-10 bg-muted px-3.5 py-3 text-[13px] font-bold text-foreground">
                    الإجمالي
                  </td>
                  <FunnelCells row={data.totals} currency={currency} bold />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Panel>
      <p className="text-xs leading-6 text-muted-foreground">
        MQL: عميل مؤهل تسويقيًا أو أبعد. SQL: عميل قبلته المبيعات أو أبعد. الأرقام لعملاء سجّلوا في
        الفترة المختارة وما آل إليه أمرهم، وتكاليف صف الإجمالي تُحسب على عملاء الإعلانات فقط.
      </p>
    </>
  )
}

export function Chip({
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
      onClick={onClick}
      className={cn(
        "h-9 rounded-full border px-4 text-[12.5px] font-semibold transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      {children}
    </button>
  )
}
