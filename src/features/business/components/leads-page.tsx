"use client"

// The potential customers: everyone from the first contact until they are ready for sales.
//
// Two ways to look at the same people. The board: a card each, in the company's own stages (or
// by salesperson, source, campaign or week), dragged from column to column. The table: every
// detail in rows, with ticks to delete several together. The numbers on top are also filters:
// pressed, the screen shows only what the number counts (the late follow-ups, the ones nobody
// owns). The view chosen is remembered on this device.

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Plus, Settings2, Trash2, Upload, X } from "lucide-react"
import type { DateRange } from "react-day-picker"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  AppButton,
  AppInput,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
  AppTablePagination,
} from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  BusinessLeadListItem,
  LeadPlatform,
  LeadProduct,
  LeadStatus,
  Paged,
} from "../types/business.types"
import { BizDialog, BizSelect, Field as FormField } from "./biz-dialog"
import {
  CRM_NAME,
  formatMoney,
  formatNumber,
  LEAD_STATUS_LABEL,
  LeadStatusPill,
  PageHeader,
  Panel,
  Pill,
  PLATFORM_LABEL,
  RangePicker,
  SkeletonBlock,
  SourceCell,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"
import {
  ago,
  ALL,
  FilterBar,
  FollowUpLine,
  GroupChips,
  type ListView,
  NOBODY,
  OwnerAvatar,
  ProductFlag,
  ReachButtons,
  StatTile,
  useKept,
  ViewSwitch,
} from "./crm-kit"
import { ImportDialog } from "./import-dialog"
import { LEAD_GROUPS, type LeadGroup, LeadsBoard } from "./leads-board"
import { OwnerPicker } from "./owner-picker"
import { StagesDialog } from "./stages-dialog"

const STATUSES: LeadStatus[] = ["new", "contacted", "mql", "sql", "unqualified", "converted"]
const isStage = (value: string): value is `stage:${string}` => value.startsWith("stage:")
// A company's own stage wears the colour of the status it counts under.
const LEAD_STAGE_TONE = { new: "info", contacted: "neutral", mql: "warn" } as const
const PAGE_SIZE = 25
// The board shows the newest of them; past this the table has the rest.
const BOARD_SIZE = 500
const WEEK_MS = 7 * 86_400_000
const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
const NONE: Paged<BusinessLeadListItem> = {
  items: [],
  pagination: { page: 1, pageSize: BOARD_SIZE, total: 0 },
}

// What a number on top narrows the screen to.
type Focus = "week" | "late" | "none" | "nobody"
const FOCUS: Record<Focus, (lead: BusinessLeadListItem) => boolean> = {
  week: (lead) => Date.now() - new Date(lead.leadAt).getTime() < WEEK_MS,
  late: (lead) => lead.next?.late === true,
  none: (lead) => lead.next === null,
  nobody: (lead) => !lead.owner,
}

export function BusinessLeadsPage() {
  const router = useRouter()
  const params = useSearchParams()
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  // The outside CRM the company's leads are read from, if any.
  const crm = useLoad(() => businessService.crm(), [])
  const outside = crm.data && crm.data.provider !== "madar" ? crm.data.provider : null
  // Opened from a campaign's row: that campaign's leads, in the range it was read by.
  const campaign = params.get("campaign") ?? undefined
  const campaignName = params.get("name")
  const from = params.get("from") ?? undefined
  const to = params.get("to") ?? undefined
  const fixedPlatform = campaign !== undefined ? (params.get("platform") as LeadPlatform) : null
  // Opened from the sales team page: one salesperson's leads, in the range it was read by.
  const fixedOwner = params.get("owner") ?? undefined
  // Such a visit is a list to read, not the working screen: the table only.
  const ranged = campaign !== undefined || fixedOwner !== undefined
  const names = useLoad(() => businessService.teamNames(), [])
  const ownerNames = names.data?.items ?? []

  const [kept, keep] = useKept<{ view: ListView; group: LeadGroup }>("madar-business:leads", {
    view: "board",
    group: "stage",
  })
  const view: ListView = ranged ? "table" : kept.view
  const [search, setSearch] = useState("")
  const [typed, setTyped] = useState("")
  const [owner, setOwner] = useState<string>(ALL)
  const [platform, setPlatform] = useState<LeadPlatform | typeof ALL>(ALL)
  const [product, setProduct] = useState<LeadProduct | typeof ALL>(ALL)
  const [range, setRange] = useState<DateRange | undefined>(undefined)
  const [focus, setFocus] = useState<Focus | null>(null)
  // A status, or (on Madar's own CRM) one of the company's own stages by its name.
  const [status, setStatus] = useState<LeadStatus | "all" | `stage:${string}`>("all")
  // Before the sales pipeline (new up to MQL), or every lead whatever became of it.
  const [scope, setScope] = useState<"presales" | "all">("presales")
  const [page, setPage] = useState(1)
  const [importing, setImporting] = useState(false)
  const [arranging, setArranging] = useState(false)
  const [adding, setAdding] = useState(false)
  // The company's own potential-customer stages: only Madar's own CRM has them.
  const stages = useLoad(() => businessService.leadStages(), [])
  const ownStages = crm.data && !outside ? (stages.data?.items ?? null) : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(typed.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [typed])

  const startDate = ranged ? from : range?.from ? iso(range.from) : undefined
  const endDate = ranged ? to : range?.to ? iso(range.to) : startDate
  const filters = {
    search: search || undefined,
    platform: fixedPlatform ?? (platform === ALL ? undefined : platform),
    product: product === ALL ? undefined : product,
    owner: fixedOwner !== undefined ? fixedOwner || NOBODY : owner === ALL ? undefined : owner,
    campaign,
    startDate,
    endDate,
  }
  const filterKey = JSON.stringify(filters)

  // Everyone still before sales (the newest of them): what the board draws and the numbers on
  // top count.
  const board = useLoad(
    () =>
      ranged
        ? Promise.resolve(NONE)
        : businessService.leads({ ...filters, page: 1, pageSize: BOARD_SIZE, scope: "presales" }),
    [filterKey, ranged]
  )
  // The table's own page of rows.
  const working = scope === "presales" && !ranged && status === "all"
  const list = useLoad(
    () =>
      view === "table"
        ? businessService.leads({
            ...filters,
            page,
            pageSize: PAGE_SIZE,
            status: status === "all" || isStage(status) ? undefined : status,
            stage: isStage(status) ? status.slice("stage:".length) : undefined,
            scope: working ? "presales" : undefined,
          })
        : Promise.resolve(NONE),
    [view, page, status, working, filterKey]
  )
  const reloadAll = () => {
    void board.reload()
    void list.reload()
  }

  const everyone = useMemo(() => board.data?.items ?? [], [board.data])
  const open = useMemo(() => everyone.filter((lead) => lead.status !== "unqualified"), [everyone])
  const count = (key: Focus) => open.filter(FOCUS[key]).length
  // What a pressed number leaves: only the ones still open that it counts.
  const pool = focus ? open.filter(FOCUS[focus]) : everyone
  const more = (board.data?.pagination.total ?? 0) > everyone.length
  const press = (key: Focus) => {
    setFocus((current) => (current === key ? null : key))
    setPage(1)
  }

  // The table reads its own pages from the server, except under a pressed number: those are
  // counted from what the board holds, so the rows are taken from it too.
  const fromPool = view === "table" && focus !== null && working
  const rows = fromPool
    ? pool.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : (list.data?.items ?? [])
  const total = fromPool ? pool.length : (list.data?.pagination.total ?? 0)
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const tableReady = fromPool ? board.data !== null : list.data !== null && view === "table"
  const tableFailed = fromPool ? board.error && !board.data : list.error && !list.data

  // The potential customers ticked in the table, to delete together. Only what is on the page
  // counts: a tick does not follow a row to another page or another filter.
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  // An outside CRM's leads are its own to delete: Madar would only read them again.
  const canSelect = canManage && !outside
  const shownIds = rows.map((lead) => lead.id)
  const picked = shownIds.filter((id) => ticked.has(id))
  async function deletePicked() {
    const sure = await confirmAction({
      title: `حذف ${formatNumber(picked.length)} من العملاء المحتملين؟`,
      description:
        "يُحذفون مع ما كُتب عليهم من تعليقات ومكالمات ومهام. صفقاتهم تبقى، لكن بلا مصدر. لا يمكن التراجع.",
      confirmLabel: "حذف المحدد",
      danger: true,
    })
    if (!sure) return
    setDeleting(true)
    try {
      const done = await businessService.deleteLeads(picked)
      toast.success(`حُذف ${formatNumber(done.deleted)} من العملاء المحتملين`)
      setTicked(new Set())
      reloadAll()
    } catch {
      toast.error("تعذّر الحذف. حاول مرة أخرى.")
    } finally {
      setDeleting(false)
    }
  }
  const narrowed =
    Boolean(search) || owner !== ALL || platform !== ALL || range !== undefined || focus !== null

  return (
    <>
      <PageHeader
        title="العملاء المحتملون"
        description="من التسجيل حتى التأهيل (MQL): تواصلوا وأهّلوا. من يتأهل للمبيعات ينتقل إلى «مسار المبيعات»."
      >
        {canManage ? (
          <>
            {ownStages ? (
              <AppButton variant="outline" icon={<Settings2 />} onClick={() => setArranging(true)}>
                تعديل المراحل
              </AppButton>
            ) : null}
            <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
              استيراد ملف
            </AppButton>
            <AppButton icon={<Plus />} onClick={() => setAdding(true)}>
              إضافة عميل
            </AppButton>
          </>
        ) : null}
      </PageHeader>

      {outside ? (
        <p className="rounded-2xl border border-border/70 bg-muted/40 px-4 py-3 text-[13px] leading-6 text-muted-foreground">
          عملاؤكم المحتملون يُقرؤون من{" "}
          <span className="font-bold text-foreground">{CRM_NAME[outside]}</span>، وكل واحد مربوط
          بالإعلان الذي جاء به. تغيير الحالة يتم هناك، ويظهر هنا خلال ربع ساعة.
        </p>
      ) : null}

      {fixedOwner !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-accent/60 px-4 py-2.5 text-sm">
          <span className="font-semibold text-accent-foreground">
            عملاء الموظف: <span dir="auto">{fixedOwner || "غير مُسنَد"}</span>
          </span>
          <button
            type="button"
            onClick={() => router.push(ROUTES.businessLeads)}
            className="ms-auto inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:bg-muted"
          >
            <X className="size-3.5" />
            عرض الكل
          </button>
        </div>
      ) : null}
      {campaign !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-accent/60 px-4 py-2.5 text-sm">
          <span className="font-semibold text-accent-foreground">
            عملاء حملة: <span dir="auto">{campaignName || "بدون اسم حملة"}</span>
            {fixedPlatform ? ` — ${PLATFORM_LABEL[fixedPlatform]}` : ""}
          </span>
          <button
            type="button"
            onClick={() => router.push(ROUTES.businessLeads)}
            className="ms-auto inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:bg-muted"
          >
            <X className="size-3.5" />
            عرض الكل
          </button>
        </div>
      ) : null}

      {ranged ? null : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatTile
              label="قبل المبيعات"
              value={board.data ? formatNumber(open.length) : "—"}
              hint={more ? `أحدث ${formatNumber(everyone.length)}` : "عملاء مفتوحون الآن"}
              active={focus === null}
              onClick={() => {
                setFocus(null)
                setPage(1)
              }}
            />
            <StatTile
              label="جديد هذا الأسبوع"
              value={board.data ? formatNumber(count("week")) : "—"}
              hint="وصلوا في آخر 7 أيام"
              tone="good"
              active={focus === "week"}
              onClick={() => press("week")}
            />
            <StatTile
              label="متابعات متأخرة"
              value={board.data ? formatNumber(count("late")) : "—"}
              hint="مهمة أو اجتماع فات وقته"
              tone={count("late") > 0 ? "bad" : "plain"}
              active={focus === "late"}
              onClick={() => press("late")}
            />
            <StatTile
              label="بلا متابعة قادمة"
              value={board.data ? formatNumber(count("none")) : "—"}
              hint="لا مهمة ولا اجتماع"
              tone={count("none") > 0 ? "warn" : "plain"}
              active={focus === "none"}
              onClick={() => press("none")}
            />
            <StatTile
              label="بلا مسؤول"
              value={board.data ? formatNumber(count("nobody")) : "—"}
              hint="لم يُسنَدوا لأحد"
              tone={count("nobody") > 0 ? "warn" : "plain"}
              active={focus === "nobody"}
              onClick={() => press("nobody")}
            />
          </div>

          <FilterBar
            search={typed}
            onSearch={setTyped}
            placeholder="ابحث بالاسم أو الشركة أو الجوال أو الحملة"
            owner={owner}
            owners={ownerNames}
            onOwner={(next) => {
              setOwner(next)
              setPage(1)
            }}
            platform={platform}
            onPlatform={(next) => {
              setPlatform(next)
              setPage(1)
            }}
            // Offered only where the leads say which product they came for.
            product={board.data?.products || product !== ALL ? product : undefined}
            onProduct={(next) => {
              setProduct(next)
              setPage(1)
            }}
          >
            <RangePicker
              range={range}
              onChange={(next) => {
                setRange(next)
                setPage(1)
              }}
            />
            {narrowed ? (
              <button
                type="button"
                onClick={() => {
                  setTyped("")
                  setOwner(ALL)
                  setPlatform(ALL)
                  setProduct(ALL)
                  setRange(undefined)
                  setFocus(null)
                  setPage(1)
                }}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
                مسح التصفية
              </button>
            ) : null}
            <span className="ms-auto">
              <ViewSwitch
                view={view}
                onChange={(next) => {
                  keep({ view: next })
                  setPage(1)
                }}
              />
            </span>
          </FilterBar>
        </>
      )}

      {view === "board" ? (
        <>
          <GroupChips
            options={LEAD_GROUPS}
            value={kept.group}
            onChange={(group) => keep({ group })}
          />
          {board.error && !board.data ? (
            <p className="py-14 text-center text-sm text-muted-foreground">
              تعذّر تحميل العملاء.{" "}
              <button className="font-bold text-primary" onClick={() => void board.reload()}>
                إعادة المحاولة
              </button>
            </p>
          ) : !board.data || !crm.data || (!outside && !stages.data) ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((index) => (
                <SkeletonBlock key={index} className="h-96 rounded-2xl" />
              ))}
            </div>
          ) : everyone.length === 0 && !narrowed ? (
            <Panel>
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <p className="text-base font-bold text-foreground">لا عملاء محتملين بعد</p>
                <p className="max-w-sm text-sm leading-6 text-muted-foreground">
                  ارفع ملفًا من نظام إدارة عملائك، أو أضف كود الموقع ليصل كل عميل تلقائيًا.
                </p>
              </div>
            </Panel>
          ) : (
            <div className={cn("space-y-3 transition-opacity", board.loading && "opacity-60")}>
              <LeadsBoard
                leads={pool}
                total={focus ? pool.length : board.data.pagination.total}
                stages={ownStages ?? []}
                owners={ownerNames}
                group={kept.group}
                canManage={canManage && !outside}
                onPatched={(id, change) =>
                  board.setData({
                    ...board.data!,
                    items: everyone.map((lead) => (lead.id === id ? { ...lead, ...change } : lead)),
                  })
                }
                onGone={(id) =>
                  board.setData({
                    ...board.data!,
                    items: everyone.filter((lead) => lead.id !== id),
                    pagination: {
                      ...board.data!.pagination,
                      total: board.data!.pagination.total - 1,
                    },
                  })
                }
                onFailed={() => void board.reload()}
              />
            </div>
          )}
        </>
      ) : (
        <Panel bodyClassName="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
            {ranged ? null : (
              <>
                <Chip
                  active={scope === "presales"}
                  onClick={() => {
                    setScope("presales")
                    setStatus("all")
                    setPage(1)
                  }}
                >
                  قبل المبيعات
                </Chip>
                <Chip
                  active={scope === "all"}
                  onClick={() => {
                    setScope("all")
                    setFocus(null)
                    setPage(1)
                  }}
                >
                  كل العملاء المحتملين
                </Chip>
              </>
            )}
            <AppSelect
              value={status}
              onValueChange={(value) => {
                setStatus(value as LeadStatus | "all" | `stage:${string}`)
                setFocus(null)
                setPage(1)
              }}
            >
              <AppSelectTrigger className="w-40 bg-background" aria-label="المرحلة">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <AppSelectItem value="all">{ownStages ? "كل المراحل" : "كل الحالات"}</AppSelectItem>
                {ownStages
                  ? [
                      ...ownStages.map((stage) => (
                        <AppSelectItem key={stage.id} value={`stage:${stage.name}`}>
                          {stage.name}
                        </AppSelectItem>
                      )),
                      <AppSelectItem key="unqualified" value="unqualified">
                        {LEAD_STATUS_LABEL.unqualified}
                      </AppSelectItem>,
                    ]
                  : STATUSES.map((entry) => (
                      <AppSelectItem key={entry} value={entry}>
                        {LEAD_STATUS_LABEL[entry]}
                      </AppSelectItem>
                    ))}
              </AppSelectContent>
            </AppSelect>
            <span className="ms-auto text-xs font-semibold text-muted-foreground tabular-nums">
              {formatNumber(total)} عميلًا
            </span>
          </div>

          {picked.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 border-b border-border/70 bg-primary/5 px-4 py-2.5">
              <span className="text-[13px] font-bold text-foreground tabular-nums">
                تم تحديد {formatNumber(picked.length)}
              </span>
              <AppButton
                size="sm"
                variant="destructive"
                icon={<Trash2 />}
                loading={deleting}
                onClick={() => void deletePicked()}
              >
                حذف المحدد
              </AppButton>
              <button
                type="button"
                className="text-[13px] font-semibold text-muted-foreground hover:text-foreground"
                onClick={() => setTicked(new Set())}
              >
                إلغاء التحديد
              </button>
            </div>
          ) : null}

          {tableFailed ? (
            <p className="py-14 text-center text-sm text-muted-foreground">
              تعذّر تحميل العملاء.{" "}
              <button className="font-bold text-primary" onClick={reloadAll}>
                إعادة المحاولة
              </button>
            </p>
          ) : !tableReady ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <SkeletonBlock key={index} className="h-12 rounded-xl" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <p className="text-base font-bold text-foreground">لا عملاء محتملين هنا</p>
              <p className="max-w-sm text-sm leading-6 text-muted-foreground">
                {narrowed || status !== "all"
                  ? "لا نتائج بهذه التصفية. جرّب تغييرها."
                  : "ارفع ملفًا من نظام إدارة عملائك، أو أضف كود الموقع ليصل كل عميل تلقائيًا."}
              </p>
            </div>
          ) : (
            <div
              className={cn(
                "overflow-x-auto transition-opacity",
                (fromPool ? board.loading : list.loading) && "opacity-60"
              )}
            >
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border/70 bg-muted/30">
                    {canSelect ? (
                      <th className="w-10 px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label="تحديد كل الصفحة"
                          className="size-4 cursor-pointer accent-[var(--primary)]"
                          checked={shownIds.length > 0 && picked.length === shownIds.length}
                          ref={(box) => {
                            if (box) {
                              box.indeterminate =
                                picked.length > 0 && picked.length < shownIds.length
                            }
                          }}
                          onChange={(event) =>
                            setTicked(event.target.checked ? new Set(shownIds) : new Set())
                          }
                        />
                      </th>
                    ) : null}
                    <th className={HEAD}>العميل</th>
                    <th className={HEAD}>المصدر</th>
                    <th className={HEAD}>المرحلة</th>
                    <th className={HEAD}>المتابعة القادمة</th>
                    <th className={HEAD}>الصفقات</th>
                    <th className={HEAD}>المسؤول</th>
                    <th className={HEAD}>وصل</th>
                    <th className={HEAD} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((lead) => {
                    const before =
                      lead.status === "new" || lead.status === "contacted" || lead.status === "mql"
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => router.push(ROUTES.businessLead(lead.id))}
                        className={cn(
                          "cursor-pointer border-b border-border/50 last:border-0 hover:bg-accent/40",
                          ticked.has(lead.id) && "bg-primary/5"
                        )}
                      >
                        {canSelect ? (
                          // The tick is its own target: it does not open the lead.
                          <td
                            className="w-10 px-4 py-3"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              aria-label="تحديد"
                              className="size-4 cursor-pointer accent-[var(--primary)]"
                              checked={ticked.has(lead.id)}
                              onChange={(event) =>
                                setTicked((current) => {
                                  const next = new Set(current)
                                  if (event.target.checked) next.add(lead.id)
                                  else next.delete(lead.id)
                                  return next
                                })
                              }
                            />
                          </td>
                        ) : null}
                        <td className="max-w-64 px-4 py-3">
                          <div
                            className="truncate text-[13px] font-bold text-foreground"
                            dir="auto"
                          >
                            {lead.fullName || lead.company || lead.email || lead.phone}
                          </div>
                          <div className="truncate text-xs text-muted-foreground" dir="auto">
                            {lead.fullName && lead.company
                              ? lead.company
                              : lead.email || lead.phone}
                          </div>
                        </td>
                        <td className="max-w-56 px-4 py-3">
                          <SourceCell platform={lead.platform} campaign={lead.utmCampaign} />
                          <ProductFlag product={lead.product} className="mt-1" />
                        </td>
                        <td className="px-4 py-3">
                          {ownStages && lead.statusLabel && before ? (
                            <Pill
                              tone={LEAD_STAGE_TONE[lead.status as "new" | "contacted" | "mql"]}
                            >
                              <span dir="auto">{lead.statusLabel}</span>
                            </Pill>
                          ) : (
                            <LeadStatusPill status={lead.status} />
                          )}
                        </td>
                        <td className="min-w-64 max-w-80 px-4 py-3">
                          {before ? (
                            <FollowUpLine next={lead.next} />
                          ) : (
                            <span className="text-[13px] text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[13px] tabular-nums">
                          {lead.wonAmount > 0 ? (
                            <span className="font-bold text-emerald-700 dark:text-emerald-300">
                              {formatMoney(lead.wonAmount, "SAR")} مكسوبة
                            </span>
                          ) : lead.openAmount > 0 ? (
                            <span className="font-semibold text-foreground">
                              {formatMoney(lead.openAmount, "SAR")} مفتوحة
                            </span>
                          ) : lead.deals > 0 ? (
                            <span className="text-muted-foreground">{lead.deals} صفقة</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="flex items-center gap-2 text-[13px] text-foreground">
                            <OwnerAvatar name={lead.owner} className="size-6 text-[11px]" />
                            <span className={lead.owner ? "" : "text-muted-foreground"}>
                              {lead.owner || "غير مُسنَد"}
                            </span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[13px] text-muted-foreground">
                          {ago(lead.leadAt)}
                        </td>
                        <td className="px-4 py-3">
                          <ReachButtons phone={lead.phone} />
                        </td>
                      </tr>
                    )
                  })}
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
      )}

      {arranging && ownStages ? (
        <StagesDialog
          open
          title="مراحل العملاء المحتملين"
          description="المراحل التي يمر بها العميل المحتمل قبل المبيعات. اسحبوا المرحلة لتغيير ترتيبها."
          noun="عميلًا محتملًا"
          save={businessService.saveLeadStages}
          stages={ownStages}
          onClose={() => setArranging(false)}
          onSaved={(saved) => {
            stages.setData({ items: saved })
            setStatus("all")
            reloadAll()
          }}
        />
      ) : null}
      <ImportDialog
        kind="leads"
        open={importing}
        onClose={() => setImporting(false)}
        onImported={reloadAll}
      />
      <AddLeadDialog
        open={adding}
        ownerNames={ownerNames}
        onClose={() => setAdding(false)}
        onAdded={reloadAll}
      />
    </>
  )
}

const NO_SOURCE = "none"
const SOURCE_CHOICES: Array<{ value: string; label: string }> = [
  { value: NO_SOURCE, label: "غير معروف" },
  { value: "google", label: "إعلانات جوجل" },
  { value: "facebook", label: "إعلانات ميتا" },
  { value: "snapchat", label: "إعلانات سناب شات" },
  { value: "tiktok", label: "إعلانات تيك توك" },
]

function AddLeadDialog({
  open,
  ownerNames,
  onClose,
  onAdded,
}: {
  open: boolean
  ownerNames: string[]
  onClose: () => void
  onAdded: () => void
}) {
  const [owner, setOwner] = useState<string | null>(null)
  const blank = {
    fullName: "",
    company: "",
    phone: "",
    email: "",
    utmSource: NO_SOURCE,
    utmCampaign: "",
  }
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const set = (key: keyof typeof blank) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }))
  const ready = Boolean(
    form.fullName.trim() || form.company.trim() || form.phone.trim() || form.email.trim()
  )

  async function save() {
    setBusy(true)
    try {
      await businessService.createLead({
        ...form,
        utmSource: form.utmSource === NO_SOURCE ? "" : form.utmSource,
        notes: "",
        owner: owner ?? "",
      })
      toast.success("أضفنا العميل")
      setForm(blank)
      setOwner(null)
      onAdded()
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. تأكد من البيانات.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      icon={<Plus />}
      title="إضافة عميل محتمل"
      description="أضف عميلًا وصلك خارج النماذج والملفات، مع الإعلان الذي جاء منه إن عرفته."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} disabled={!ready} loading={busy}>
            إضافة العميل
          </AppButton>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="الاسم">
            <AppInput placeholder="اسم الشخص" value={form.fullName} onChange={set("fullName")} />
          </FormField>
          <FormField label="الشركة">
            <AppInput placeholder="اسم الشركة" value={form.company} onChange={set("company")} />
          </FormField>
          <FormField label="الجوال">
            <AppInput
              placeholder="05XXXXXXXX"
              dir="ltr"
              value={form.phone}
              onChange={set("phone")}
            />
          </FormField>
          <FormField label="البريد الإلكتروني">
            <AppInput
              placeholder="name@company.com"
              dir="ltr"
              value={form.email}
              onChange={set("email")}
            />
          </FormField>
        </div>
        <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-2">
          <FormField label="المصدر">
            <BizSelect
              value={form.utmSource}
              onChange={(next) => setForm((current) => ({ ...current, utmSource: next }))}
              options={SOURCE_CHOICES}
              ariaLabel="المصدر"
            />
          </FormField>
          <FormField label="اسم الحملة" hint="اختياري: كما هو مكتوب في الحساب الإعلاني.">
            <AppInput
              placeholder="اسم الحملة"
              value={form.utmCampaign}
              onChange={set("utmCampaign")}
            />
          </FormField>
          <FormField label="الموظف المسؤول" hint="اختياري: من يتابع هذا العميل.">
            <OwnerPicker value={owner} names={ownerNames} onChange={setOwner} />
          </FormField>
        </div>
      </div>
    </BizDialog>
  )
}
