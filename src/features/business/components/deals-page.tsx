"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FileSignature, Plus, Undo2, Upload } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppSearchInput, AppTablePagination } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { DealStage, InvoiceStatus, QuoteStatus } from "../types/business.types"
import {
  CRM_NAME,
  DEAL_STEP_LABEL,
  DealStagePill,
  formatDay,
  formatMoney,
  formatNumber,
  INVOICE_STATUS_LABEL,
  InvoiceStatusPill,
  PageHeader,
  Panel,
  SkeletonBlock,
  SourceCell,
} from "./business-ui"
import { Chip } from "./campaigns-page"
import { confirmAction } from "./confirm"
import { DealsBoard } from "./deals-board"
import { QUOTE_STATUS_LABEL, QuoteStatusPill } from "./history"
import { ImportDialog } from "./import-dialog"

const PAGE_SIZE = 25
const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-4 py-3 text-[13px] text-foreground"

function useTypedSearch() {
  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [typed])
  return { typed, setTyped, search }
}

function Summary({
  label,
  amount,
  count,
  unit,
  tone,
}: {
  label: string
  amount: number
  count: number
  unit: string
  tone: string
}) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-muted-foreground">
        <span className={cn("size-2 rounded-full", tone)} />
        {label}
      </div>
      <div className="mt-2 text-2xl font-extrabold tracking-tight text-foreground tabular-nums">
        {formatMoney(amount, "SAR")}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">
        {formatNumber(count)} {unit}
      </div>
    </div>
  )
}

function ListShell({
  loading,
  error,
  empty,
  ready,
  emptyText,
  onRetry,
  children,
}: {
  loading: boolean
  error: boolean
  empty: boolean
  ready: boolean
  emptyText: string
  onRetry: () => void
  children: React.ReactNode
}) {
  if (error && !ready) {
    return (
      <p className="py-14 text-center text-sm text-muted-foreground">
        تعذّر التحميل.{" "}
        <button className="font-bold text-primary" onClick={onRetry}>
          إعادة المحاولة
        </button>
      </p>
    )
  }
  if (!ready) {
    return (
      <div className="space-y-2 p-4">
        {[0, 1, 2, 3, 4].map((index) => (
          <SkeletonBlock key={index} className="h-12 rounded-xl" />
        ))}
      </div>
    )
  }
  if (empty) return <p className="py-16 text-center text-sm text-muted-foreground">{emptyText}</p>
  return (
    <div className={cn("overflow-x-auto transition-opacity", loading && "opacity-60")}>
      {children}
    </div>
  )
}

// The deals, each with the ad that brought its customer.
// The closed, won deals.
export function BusinessDealsPage() {
  return <DealsScreen mode="won" />
}

// The sales pipeline (SQL): the open deals step by step, and the ones that were lost.
export function BusinessPipelinePage() {
  return <DealsScreen mode="pipeline" />
}

function DealsScreen({ mode }: { mode: "pipeline" | "won" }) {
  const { can } = usePermissions()
  const router = useRouter()
  const [page, setPage] = useState(1)
  const [importing, setImporting] = useState(false)
  // The pipeline: its steps side by side, or the deals that were lost as a list.
  const [view, setView] = useState<"board" | "list">("board")
  const won = mode === "won"
  const stage: DealStage = won ? "won" : "lost"
  const listed = won || view === "list"
  const crm = useLoad(() => businessService.crm(), [])
  const outside = crm.data && crm.data.provider !== "madar" ? crm.data.provider : null
  const { typed, setTyped, search } = useTypedSearch()
  const list = useLoad(
    () =>
      businessService.deals({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        stage,
      }),
    [page, search, stage]
  )
  const stages = list.data?.stages
  // A closed deal goes back into the sales pipeline (SQL) with one press. With an outside CRM
  // connected its deals are moved there, not here.
  const canReopen = can("campaigns:manage") && crm.data !== null && outside === null
  const [reopening, setReopening] = useState<string | null>(null)
  async function reopen(id: string, title: string) {
    const sure = await confirmAction({
      title: "إعادة إلى مسار المبيعات؟",
      description: won
        ? `تخرج «${title}» من الصفقات المكسوبة وتعود مفتوحة في أول مرحلة من مسار المبيعات (SQL).`
        : `تعود «${title}» مفتوحة في أول مرحلة من مسار المبيعات (SQL).`,
      confirmLabel: "إعادة إلى المسار",
    })
    if (!sure) return
    setReopening(id)
    try {
      await businessService.patchDeal(id, { stage: "open" })
      toast.success("عادت الصفقة إلى مسار المبيعات")
      await list.reload()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setReopening(null)
    }
  }
  const pages = Math.max(1, Math.ceil((list.data?.pagination.total ?? 0) / PAGE_SIZE))

  return (
    <>
      <PageHeader
        title={won ? "الصفقات" : "مسار المبيعات (SQL)"}
        description={
          won
            ? "الصفقات التي أُغلقت وكُسبت، والحملة التي جاءت بعميل كل واحدة."
            : "من تأهّل للمبيعات: متابعة واجتماعات وعرض سعر وتفاوض، حتى تُغلق الصفقة."
        }
      >
        <div
          className={cn(
            "flex gap-1 rounded-xl border border-border/70 bg-card p-1",
            won && "hidden"
          )}
        >
          {(
            [
              ["board", "المسار"],
              ["list", "الخاسرة"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setView(key)
                setPage(1)
              }}
              className={cn(
                "rounded-lg px-3 py-1.5 text-[13px] font-bold transition-colors",
                view === key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {can("campaigns:manage") ? (
          <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
            استيراد ملف
          </AppButton>
        ) : null}
      </PageHeader>

      <div className={cn("grid gap-4", won ? "sm:grid-cols-1" : "sm:grid-cols-2")}>
        {won ? (
          <Summary
            label="مكسوبة"
            amount={stages?.won.amount ?? 0}
            count={stages?.won.count ?? 0}
            unit="صفقة"
            tone="bg-emerald-500"
          />
        ) : null}
        {won ? null : (
          <Summary
            label="مفتوحة في المسار"
            amount={stages?.open.amount ?? 0}
            count={stages?.open.count ?? 0}
            unit="صفقة"
            tone="bg-sky-500"
          />
        )}
        {won ? null : (
          <Summary
            label="خاسرة"
            amount={stages?.lost.amount ?? 0}
            count={stages?.lost.count ?? 0}
            unit="صفقة"
            tone="bg-rose-500"
          />
        )}
      </div>
      {outside ? (
        <p className="rounded-2xl border border-border/70 bg-muted/40 px-4 py-3 text-[13px] leading-6 text-muted-foreground">
          صفقاتكم تُقرأ من <span className="font-bold text-foreground">{CRM_NAME[outside]}</span>{" "}
          {won
            ? ". إغلاق الصفقة يتم هناك، ويظهر هنا خلال ربع ساعة."
            : "وتُعرض هنا بمراحلها كما هي عندكم. تحريك الصفقة يتم هناك، ويظهر هنا خلال ربع ساعة."}
        </p>
      ) : null}

      {!listed ? (
        <DealsBoard
          canManage={can("campaigns:manage")}
          outside={outside}
          stageNames={(crm.data?.stages.deal ?? [])
            .filter((entry) => entry.stage === "open")
            .map((entry) => entry.label)}
          onChanged={() => void list.reload()}
        />
      ) : null}

      <Panel bodyClassName="p-0" className={listed ? undefined : "hidden"}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-64">
            <AppSearchInput
              placeholder="ابحث باسم الصفقة أو الشركة"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value)
                setPage(1)
              }}
            />
          </div>
        </div>
        <ListShell
          loading={list.loading}
          error={list.error}
          ready={list.data !== null}
          empty={list.data?.items.length === 0}
          emptyText={
            won
              ? "لا صفقات مكسوبة بعد. تظهر هنا كل صفقة تُغلق كمكسوبة من «مسار المبيعات»."
              : "لا صفقات خاسرة."
          }
          onRetry={() => void list.reload()}
        >
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/70 bg-muted/30">
                <th className={HEAD}>الصفقة</th>
                <th className={HEAD}>المصدر</th>
                <th className={HEAD}>المرحلة</th>
                <th className={HEAD}>المبلغ</th>
                <th className={HEAD}>المسؤول</th>
                <th className={HEAD}>فُتحت</th>
                <th className={HEAD}>أُغلقت</th>
                {canReopen ? <th className={HEAD} /> : null}
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((deal) => (
                <tr
                  key={deal.id}
                  onClick={
                    deal.leadId
                      ? () => router.push(ROUTES.businessLead(deal.leadId ?? ""))
                      : undefined
                  }
                  className={cn(
                    "border-b border-border/50 last:border-0",
                    deal.leadId && "cursor-pointer hover:bg-accent/40"
                  )}
                >
                  <td className="max-w-72 px-4 py-3">
                    <div className="truncate text-[13px] font-bold text-foreground" dir="auto">
                      {deal.title}
                    </div>
                    <div className="truncate text-xs text-muted-foreground" dir="auto">
                      {deal.leadName || deal.company || "—"}
                    </div>
                  </td>
                  <td className="max-w-60 px-4 py-3">
                    {deal.platform ? (
                      <SourceCell platform={deal.platform} campaign={deal.campaign} />
                    ) : (
                      <span className="text-xs text-muted-foreground">غير مرتبطة بعميل محتمل</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <DealStagePill stage={deal.stage} />
                    {deal.stage === "open" && deal.step ? (
                      <span className="ms-1.5 text-xs font-semibold text-muted-foreground">
                        {DEAL_STEP_LABEL[deal.step]}
                      </span>
                    ) : null}
                    {deal.stage === "lost" && deal.lostReason ? (
                      <div className="mt-1 text-xs text-muted-foreground" dir="auto">
                        {deal.lostReason}
                      </div>
                    ) : null}
                  </td>
                  <td className={cn(CELL, "font-extrabold tabular-nums")}>
                    {formatMoney(deal.amount, "SAR")}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground")}>{deal.owner || "—"}</td>
                  <td className={cn(CELL, "text-muted-foreground tabular-nums")}>
                    {formatDay(deal.openedAt)}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground tabular-nums")}>
                    {deal.closedAt ? formatDay(deal.closedAt) : "—"}
                  </td>
                  {canReopen ? (
                    // Its own target: it does not open the lead.
                    <td className="px-4 py-3 text-end" onClick={(event) => event.stopPropagation()}>
                      <AppButton
                        size="sm"
                        variant="outline"
                        icon={<Undo2 />}
                        disabled={reopening === deal.id}
                        onClick={() => void reopen(deal.id, deal.title)}
                      >
                        إعادة إلى مسار المبيعات
                      </AppButton>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </ListShell>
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
      <ImportDialog
        kind="deals"
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => void list.reload()}
      />
    </>
  )
}

// The invoices, each with the ad its money traces back to.
// The quotations read from the company's CRM.
function QuotesList() {
  const [status, setStatus] = useState<QuoteStatus | "all">("all")
  const [page, setPage] = useState(1)
  const { typed, setTyped, search } = useTypedSearch()
  const list = useLoad(
    () =>
      businessService.quotes({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        status: status === "all" ? undefined : status,
      }),
    [page, search, status]
  )
  const sums = list.data?.statuses ?? {}
  const pages = Math.max(1, Math.ceil((list.data?.pagination.total ?? 0) / PAGE_SIZE))

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Summary
          label="مقبولة"
          amount={sums.accepted?.amount ?? 0}
          count={sums.accepted?.count ?? 0}
          unit="عرض"
          tone="bg-emerald-500"
        />
        <Summary
          label="بانتظار الرد"
          amount={(sums.sent?.amount ?? 0) + (sums.draft?.amount ?? 0)}
          count={(sums.sent?.count ?? 0) + (sums.draft?.count ?? 0)}
          unit="عرض"
          tone="bg-sky-500"
        />
        <Summary
          label="مرفوضة أو منتهية"
          amount={(sums.declined?.amount ?? 0) + (sums.expired?.amount ?? 0)}
          count={(sums.declined?.count ?? 0) + (sums.expired?.count ?? 0)}
          unit="عرض"
          tone="bg-amber-500"
        />
      </div>
      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-64">
            <AppSearchInput
              placeholder="ابحث برقم العرض أو العميل"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["all", "sent", "accepted", "declined", "expired", "draft"] as const).map((entry) => (
              <Chip
                key={entry}
                active={status === entry}
                onClick={() => {
                  setStatus(entry)
                  setPage(1)
                }}
              >
                {entry === "all" ? "الكل" : QUOTE_STATUS_LABEL[entry]}
              </Chip>
            ))}
          </div>
        </div>
        <ListShell
          loading={list.loading}
          error={list.error}
          ready={list.data !== null}
          empty={list.data?.items.length === 0}
          emptyText="لا عروض أسعار هنا. تُقرأ من نظام المبيعات المربوط عند كل تحديث."
          onRetry={() => void list.reload()}
        >
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/70 bg-muted/30">
                <th className={HEAD}>العرض</th>
                <th className={HEAD}>العميل</th>
                <th className={HEAD}>الحالة</th>
                <th className={HEAD}>المبلغ</th>
                <th className={HEAD}>التاريخ</th>
                <th className={HEAD}>صالح حتى</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((quote) => (
                <tr key={quote.id} className="border-b border-border/50 last:border-0">
                  <td className="max-w-72 px-4 py-3">
                    <div className="truncate text-[13px] font-bold text-foreground" dir="auto">
                      {quote.subject || quote.number || "—"}
                    </div>
                    {quote.subject && quote.number ? (
                      <div className="text-xs text-muted-foreground" dir="ltr">
                        {quote.number}
                      </div>
                    ) : null}
                  </td>
                  <td className="max-w-64 px-4 py-3">
                    {quote.customerId ? (
                      <Link
                        href={ROUTES.businessCustomer(quote.customerId)}
                        className="block truncate text-[13px] font-semibold text-primary hover:underline"
                        dir="auto"
                      >
                        {quote.customer || "—"}
                      </Link>
                    ) : (
                      <span className="block truncate text-[13px] font-semibold" dir="auto">
                        {quote.customer || "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <QuoteStatusPill status={quote.status} />
                  </td>
                  <td className={cn(CELL, "font-extrabold tabular-nums")}>
                    {formatMoney(quote.amount, "SAR")}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground tabular-nums")}>
                    {formatDay(quote.issuedAt)}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground tabular-nums")}>
                    {quote.validUntil ? formatDay(quote.validUntil) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ListShell>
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
    </>
  )
}

export function BusinessInvoicesPage() {
  const [view, setView] = useState<"invoices" | "quotes">("invoices")
  const { can } = usePermissions()
  const [status, setStatus] = useState<InvoiceStatus | "all">("all")
  const [page, setPage] = useState(1)
  const [importing, setImporting] = useState(false)
  const { typed, setTyped, search } = useTypedSearch()
  const list = useLoad(
    () =>
      businessService.invoices({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        status: status === "all" ? undefined : status,
      }),
    [page, search, status]
  )
  const sums = list.data?.statuses ?? {}
  const pages = Math.max(1, Math.ceil((list.data?.pagination.total ?? 0) / PAGE_SIZE))
  const waiting = {
    amount: (sums.sent?.amount ?? 0) + (sums.draft?.amount ?? 0),
    count: (sums.sent?.count ?? 0) + (sums.draft?.count ?? 0),
  }

  return (
    <>
      <PageHeader
        title="الفواتير"
        description="ما فُوتر وما حُصّل، والحملة التي يعود إليها كل مبلغ."
      >
        {can("campaigns:manage") ? (
          <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
            استيراد ملف
          </AppButton>
        ) : null}
        {can("invoicing:create") || can("invoicing:manage") || can("invoicing:view") ? (
          <>
            <AppButton variant="outline" icon={<FileSignature />} asChild>
              <Link href={ROUTES.quotationsNew}>عرض سعر جديد</Link>
            </AppButton>
            <AppButton icon={<Plus />} asChild>
              <Link href={ROUTES.salesInvoicesNew}>إنشاء فاتورة</Link>
            </AppButton>
          </>
        ) : null}
      </PageHeader>

      <div className="flex flex-wrap gap-1.5">
        <Chip active={view === "invoices"} onClick={() => setView("invoices")}>
          الفواتير
        </Chip>
        <Chip active={view === "quotes"} onClick={() => setView("quotes")}>
          عروض الأسعار من نظام المبيعات
        </Chip>
      </div>

      {view === "quotes" ? <QuotesList /> : null}

      <div className={cn("grid gap-4 sm:grid-cols-3", view === "quotes" && "hidden")}>
        <Summary
          label="مدفوعة"
          amount={sums.paid?.amount ?? 0}
          count={sums.paid?.count ?? 0}
          unit="فاتورة"
          tone="bg-emerald-500"
        />
        <Summary
          label="بانتظار الدفع"
          amount={waiting.amount}
          count={waiting.count}
          unit="فاتورة"
          tone="bg-sky-500"
        />
        <Summary
          label="متأخرة"
          amount={sums.overdue?.amount ?? 0}
          count={sums.overdue?.count ?? 0}
          unit="فاتورة"
          tone="bg-amber-500"
        />
      </div>

      <Panel bodyClassName="p-0" className={view === "quotes" ? "hidden" : undefined}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-64">
            <AppSearchInput
              placeholder="ابحث برقم الفاتورة أو العميل"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["all", "paid", "sent", "overdue", "void"] as const).map((entry) => (
              <Chip
                key={entry}
                active={status === entry}
                onClick={() => {
                  setStatus(entry)
                  setPage(1)
                }}
              >
                {entry === "all" ? "الكل" : INVOICE_STATUS_LABEL[entry]}
              </Chip>
            ))}
          </div>
        </div>
        <ListShell
          loading={list.loading}
          error={list.error}
          ready={list.data !== null}
          empty={list.data?.items.length === 0}
          emptyText="لا فواتير هنا. أنشئ فاتورة من مدار أو استورد ملف الفواتير من نظامك لترى ما حُصّل من كل حملة."
          onRetry={() => void list.reload()}
        >
          <table className="w-full">
            <thead>
              <tr className="border-b border-border/70 bg-muted/30">
                <th className={HEAD}>الفاتورة</th>
                <th className={HEAD}>العميل</th>
                <th className={HEAD}>المصدر</th>
                <th className={HEAD}>الحالة</th>
                <th className={HEAD}>المبلغ</th>
                <th className={HEAD}>التاريخ</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((invoice) => (
                <tr key={invoice.id} className="border-b border-border/50 last:border-0">
                  <td className={cn(CELL, "font-bold")}>
                    {invoice.salesInvoiceId ? (
                      <Link
                        href={ROUTES.salesInvoiceDetails(invoice.salesInvoiceId)}
                        className="text-primary hover:underline"
                        dir="ltr"
                      >
                        {invoice.number || "—"}
                      </Link>
                    ) : (
                      <span dir="ltr">{invoice.number || "—"}</span>
                    )}
                    {invoice.salesInvoiceId ? (
                      <span className="mt-0.5 block text-[11px] font-semibold text-muted-foreground">
                        صادرة من مدار
                      </span>
                    ) : null}
                  </td>
                  <td className="max-w-64 px-4 py-3">
                    <div className="truncate text-[13px] font-semibold text-foreground" dir="auto">
                      {invoice.customer || "—"}
                    </div>
                    {invoice.dealTitle ? (
                      <div className="truncate text-xs text-muted-foreground" dir="auto">
                        {invoice.dealTitle}
                      </div>
                    ) : null}
                  </td>
                  <td className="max-w-60 px-4 py-3">
                    {invoice.platform ? (
                      <SourceCell platform={invoice.platform} campaign={invoice.campaign} />
                    ) : (
                      <span className="text-xs text-muted-foreground">غير مرتبطة بصفقة</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <InvoiceStatusPill status={invoice.status} />
                  </td>
                  <td className={cn(CELL, "font-extrabold tabular-nums")}>
                    {formatMoney(invoice.amount, "SAR")}
                  </td>
                  <td className={cn(CELL, "text-muted-foreground tabular-nums")}>
                    {formatDay(invoice.issuedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ListShell>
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
      <ImportDialog
        kind="invoices"
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => void list.reload()}
      />
    </>
  )
}
