"use client"

// الفواتير المرتجعة -- every real return event (إشعار دائن / credit note) recorded through
// PosInvoicesService.createReturn(), listed on its own so a return stays findable as a document
// in its own right instead of only visible as a status badge buried in the main invoices table.
// Nothing here is ever deleted from /invoices -- the original sale stays listed there exactly as
// before (its status just reflects the return); this page only ever ADDS a second, focused view
// of the return events themselves.

import { useEffect, useMemo, useState } from "react"
import { createPortal, flushSync } from "react-dom"
import Link from "next/link"
import { format } from "date-fns"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, FileText, Loader2, Printer, Search, X } from "lucide-react"
import type { DateRange } from "react-day-picker"

import { AppError } from "@/lib/errors/app-error"
import { printA4Invoice, printThermalReceipt } from "@/lib/print-thermal-receipt"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"
import { localeDirection, type Locale } from "@/i18n/locales"
import { useWorkspace } from "@/features/workspace"
import {
  posInvoicesService,
  type InvoiceReturn,
} from "@/features/pos/services/pos-invoices.service"
import { posPaymentMethodsService } from "@/features/pos/services/pos-payment-methods.service"
import { CreditNoteReceipt } from "@/app/(layout-pages)/pos/CreditNoteReceipt"
import { A4CreditNoteSheet } from "@/app/(layout-pages)/pos/A4InvoiceSheet"
import {
  ZatcaDetailRows,
  ZatcaReportButton,
  ZatcaStatusBadge,
  ZatcaUnreportedBanner,
  type ZatcaFields,
} from "@/app/(layout-pages)/invoices/zatca-status"

import { Input } from "@/components/ui/input"
import {
  AppDateRangeFilter,
  AppDropdownMenu,
  AppDropdownMenuContent,
  AppDropdownMenuItem,
  AppDropdownMenuTrigger,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"

const PANEL =
  "rounded-2xl border border-[#e8edf3] bg-white shadow-[0_1px_4px_rgba(15,30,62,0.07),0_0_1px_rgba(15,30,62,0.05)]"
const HEADING = "text-[#0d1b3e]"
const MUTED = "text-[#8098b4]"
const FIELD_CLASS =
  "h-11 rounded-[10px] border-[#e8edf3] bg-white text-[13px] text-[#0d1b3e] placeholder:text-[#8098b4]"

function amountFormatter(locale: Locale) {
  return new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
function formatAmount(value: number, locale: Locale): string {
  const amount = amountFormatter(locale).format(value)
  return locale === "ar" ? `${amount} ر.س` : `SAR ${amount}`
}

function dateTimeFormatter(locale: Locale) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}
function formatDateTime(value: string, locale: Locale): string {
  return dateTimeFormatter(locale).format(new Date(value))
}

export default function ReturnedInvoicesPage() {
  const t = useTranslations("invoices.returns")
  const tZatca = useTranslations("invoices.zatca")
  const locale = useLocale() as Locale
  const { availableWorkspaces, currentOrganization } = useWorkspace()

  const workspaceName = useMemo(() => {
    const map = new Map(availableWorkspaces.map((workspace) => [workspace.id, workspace.name]))
    return (id: string) => map.get(id) ?? "—"
  }, [availableWorkspaces])

  const [returns, setReturns] = useState<InvoiceReturn[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [workspaceFilter, setWorkspaceFilter] = useState("all")
  const [dateRange, setDateRange] = useState<DateRange | undefined>()
  const [search, setSearch] = useState("")

  const [paymentMethods, setPaymentMethods] = useState<Array<{ code: string; name: string }>>([])
  // The paper a credit note is printed on from here: a thermal receipt or an A4 page.
  const [printPaper, setPrintPaper] = useState<"thermal" | "a4">("thermal")
  const printReturn = (paper: "thermal" | "a4") => {
    flushSync(() => setPrintPaper(paper))
    if (paper === "a4") printA4Invoice()
    else printThermalReceipt("return-print-target")
  }
  const printPaymentMethodNames = useMemo(
    () => Object.fromEntries(paymentMethods.map((method) => [method.code, method.name])),
    [paymentMethods]
  )
  useEffect(() => {
    void posPaymentMethodsService
      .list()
      .then((methods) => setPaymentMethods(methods.map((m) => ({ code: m.code, name: m.name }))))
      .catch(() => {
        // The table just falls back to showing the raw code -- not worth blocking the page over.
      })
  }, [])
  const paymentMethodName = useMemo(() => {
    const map = new Map<string, string>([
      ...paymentMethods.map((method) => [method.code, method.name] as const),
      // An exchange's internal methods.
      ["exchange_credit", locale === "ar" ? "رصيد استبدال" : "Exchange credit"],
      ["exchange_balance", locale === "ar" ? "رصيد العميل" : "Customer balance"],
      // The part of a booking's invoice paid with a gift card.
      ["gift_card", locale === "ar" ? "بطاقة هدية" : "Gift card"],
    ])
    return (code: string) => map.get(code) ?? code
  }, [paymentMethods, locale])
  // A split refund shows every real method it actually used ("نقدي، شبكة"), not the backend's own
  // internal "split" sentinel code -- same reasoning as InvoicesPage.tsx's own paymentMethodLabel.
  function refundPaymentLabel(item: InvoiceReturn): string {
    if (item.payments.length > 1) {
      return item.payments.map((payment) => paymentMethodName(payment.paymentMethodCode)).join("، ")
    }
    return item.refundPaymentMethodCode ? paymentMethodName(item.refundPaymentMethodCode) : "—"
  }

  const load = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setReturns(
        await posInvoicesService.listReturns({
          workspaceId: workspaceFilter === "all" ? undefined : workspaceFilter,
          from: dateRange?.from ? format(dateRange.from, "yyyy-MM-dd") : undefined,
          to: dateRange?.to ? format(dateRange.to, "yyyy-MM-dd") : undefined,
        })
      )
    } catch (error) {
      const status = error instanceof AppError ? error.status : undefined
      setLoadError(status === 403 ? t("loadError.forbidden") : t("loadError.generic"))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceFilter, dateRange])

  const filteredReturns = useMemo(() => {
    const query = search.trim()
    if (!query) return returns
    return returns.filter(
      (item) => item.returnNumber.includes(query) || item.invoiceNumber.includes(query)
    )
  }, [returns, search])

  const [selectedReturn, setSelectedReturn] = useState<InvoiceReturn | null>(null)

  // Merges a new ZATCA status into both the list row and the open detail panel.
  function patchReturn(id: string, patch: Partial<ZatcaFields>) {
    setReturns((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    setSelectedReturn((current) =>
      current && current.id === id ? { ...current, ...patch } : current
    )
  }

  return (
    <div dir={localeDirection(locale)} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <Link
              href={ROUTES.invoices}
              className={cn("flex items-center gap-1 text-[12px] font-semibold", MUTED)}
            >
              <ArrowLeft className="size-3.5 rtl:rotate-180" />
              {t("backToInvoices")}
            </Link>
          </div>
          <h1 className={cn("text-[22px] font-extrabold", HEADING)}>{t("title")}</h1>
          <p className={cn("mt-1 text-[12.5px]", MUTED)}>{t("subtitle")}</p>
        </div>
      </div>

      <ZatcaUnreportedBanner kind="return" />

      <div className={cn("grid gap-5", selectedReturn ? "lg:grid-cols-[minmax(0,1fr)_360px]" : "")}>
        <section className={cn(PANEL, "p-5")}>
          <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("searchPlaceholder")}
                className={cn(FIELD_CLASS, "ps-9")}
              />
            </div>
            <AppDateRangeFilter value={dateRange} onChange={setDateRange} />
            <div className="w-full sm:w-[160px]">
              <AppSelect value={workspaceFilter} onValueChange={setWorkspaceFilter}>
                <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                  <AppSelectValue />
                </AppSelectTrigger>
                <AppSelectContent>
                  <AppSelectItem value="all">{t("allWorkspaces")}</AppSelectItem>
                  {availableWorkspaces.map((workspace) => (
                    <AppSelectItem key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </AppSelectItem>
                  ))}
                </AppSelectContent>
              </AppSelect>
            </div>
          </div>

          {loading ? (
            <div className={cn("flex items-center gap-2 p-8 text-[13px]", MUTED)}>
              <Loader2 className="size-4 animate-spin" />
              {t("loading")}
            </div>
          ) : loadError ? (
            <p className={cn("p-8 text-center text-[13px]", MUTED)}>{loadError}</p>
          ) : filteredReturns.length === 0 ? (
            <div
              className={cn(
                "rounded-[12px] border border-dashed border-[#e8edf3] px-4 py-10 text-center text-[12.5px]",
                MUTED
              )}
            >
              {t("empty")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-center">
                <thead>
                  <tr>
                    {[
                      {
                        key: "returnNumber",
                        label: t("table.columns.returnNumber"),
                        align: "text-right",
                      },
                      { key: "invoiceNumber", label: t("table.columns.invoiceNumber") },
                      { key: "date", label: t("table.columns.date") },
                      { key: "workspace", label: t("table.columns.workspace") },
                      { key: "items", label: t("table.columns.items") },
                      { key: "quantity", label: t("table.columns.quantity") },
                      { key: "paymentMethod", label: t("table.columns.paymentMethod") },
                      { key: "amount", label: t("table.columns.amount") },
                      { key: "zatca", label: tZatca("column") },
                    ].map((column) => (
                      <th
                        key={column.key}
                        className={cn(
                          "border-b border-[#eef2f8] bg-[#f4f7fc] px-3 py-3 text-[11px] font-semibold",
                          MUTED,
                          column.align ?? "text-center"
                        )}
                      >
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredReturns.map((item, index) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedReturn(item)}
                      className={cn(
                        "cursor-pointer border-b border-[#f4f7fb] last:border-b-0 hover:bg-[#f7faff]",
                        selectedReturn?.id === item.id
                          ? "bg-[#eff6ff]"
                          : index % 2 === 0
                            ? "bg-white"
                            : "bg-[#fafbfd]"
                      )}
                    >
                      <td className={cn("px-3 py-3.5 text-right text-[12.5px] font-bold", HEADING)}>
                        {item.returnNumber}
                        {item.exchangeId ? (
                          <span className="ms-1.5 rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10.5px] font-bold text-[#1d4fd8]">
                            {locale === "ar" ? "استبدال" : "Exchange"}
                          </span>
                        ) : null}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {item.invoiceNumber}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {formatDateTime(item.createdAt, locale)}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {workspaceName(item.workspaceId)}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {item.items.length}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {item.items.reduce((sum, line) => sum + line.quantity, 0)}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px]", HEADING)}>
                        {refundPaymentLabel(item)}
                      </td>
                      <td className={cn("px-3 py-3.5 text-[12px] font-semibold", HEADING)}>
                        {formatAmount(item.totalAmount, locale)}
                      </td>
                      <td className="px-3 py-3.5">
                        <ZatcaStatusBadge document={item} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selectedReturn ? (
          <section className={cn(PANEL, "flex h-fit flex-col gap-4 p-5")}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className={cn("text-[15px] font-extrabold", HEADING)}>
                  #{selectedReturn.returnNumber}
                </p>
                <p className={cn("mt-1 text-[11.5px]", MUTED)}>
                  {t("detail.creditNoteFor", { number: selectedReturn.invoiceNumber })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReturn(null)}
                aria-label={t("detail.closeAriaLabel")}
                className="flex size-8 items-center justify-center rounded-lg text-[#8098b4] hover:bg-[#f2f5fa]"
              >
                <X className="size-4" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-y-2.5 text-[12px]">
              <dt className={MUTED}>{t("detail.dateTime")}</dt>
              <dd className={cn("text-right font-semibold", HEADING)}>
                {formatDateTime(selectedReturn.createdAt, locale)}
              </dd>
              <dt className={MUTED}>{t("detail.workspace")}</dt>
              <dd className={cn("text-right font-semibold", HEADING)}>
                {workspaceName(selectedReturn.workspaceId)}
              </dd>
              <dt className={MUTED}>{t("detail.paymentMethod")}</dt>
              <dd className={cn("text-right font-semibold", HEADING)}>
                {refundPaymentLabel(selectedReturn)}
              </dd>
              <ZatcaDetailRows document={selectedReturn} labelClassName={MUTED} />
            </dl>

            <div className="border-t border-[#eef2f8] pt-3">
              <p className={cn("mb-2 text-[12.5px] font-bold", HEADING)}>
                {t("detail.itemsCount", { count: selectedReturn.items.length })}
              </p>
              <div className="flex flex-col gap-2.5">
                {selectedReturn.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between text-[12px]">
                    <div>
                      <p className={cn("font-semibold", HEADING)}>{item.productName}</p>
                      <p className={MUTED}>
                        {item.quantity} ×{" "}
                        {formatAmount(
                          item.quantity > 0 ? item.netAmount / item.quantity : 0,
                          locale
                        )}
                      </p>
                    </div>
                    <p className={cn("font-semibold", HEADING)}>
                      {formatAmount(item.netAmount + item.taxAmount, locale)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 border-t border-[#eef2f8] pt-3 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className={MUTED}>{t("detail.taxableAmount")}</span>
                <span className={HEADING}>
                  {formatAmount(selectedReturn.subtotalAmount, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={MUTED}>{t("detail.discount")}</span>
                <span className={HEADING}>
                  -{formatAmount(selectedReturn.discountAmount, locale)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={MUTED}>{t("detail.vat")}</span>
                <span className={HEADING}>{formatAmount(selectedReturn.taxAmount, locale)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between rounded-[10px] bg-[#f4f7fc] px-3 py-2.5 text-[14px] font-extrabold">
                <span className={HEADING}>{t("detail.totalReturned")}</span>
                <span className="text-[#b45309]">
                  {formatAmount(selectedReturn.totalAmount, locale)}
                </span>
              </div>
            </div>

            <ZatcaReportButton
              document={selectedReturn}
              report={() => posInvoicesService.reportReturnToZatca(selectedReturn.id)}
              onChange={(patch) => patchReturn(selectedReturn.id, patch)}
            />

            {/* Not modal: a modal menu that opens the print dialog can leave the page unclickable. */}
            <AppDropdownMenu modal={false}>
              <AppDropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-10 items-center justify-center gap-2 rounded-[10px] border border-[#e8edf3] text-[12.5px] font-semibold text-[#5b6b85] hover:border-[#c7d9ff] hover:text-[#0d1b3e]"
                >
                  <Printer className="size-4" />
                  {t("detail.printButton")}
                </button>
              </AppDropdownMenuTrigger>
              <AppDropdownMenuContent align="end" className="min-w-[180px] rounded-[12px] p-1.5">
                <AppDropdownMenuItem
                  className="flex h-11 cursor-pointer items-center gap-2.5 rounded-[8px] px-3 text-[13px] font-semibold text-[#0b1738]"
                  onSelect={() => window.setTimeout(() => printReturn("thermal"), 0)}
                >
                  <Printer className="size-4 text-[#6b7b96]" />
                  {t("detail.printThermal")}
                </AppDropdownMenuItem>
                <AppDropdownMenuItem
                  className="flex h-11 cursor-pointer items-center gap-2.5 rounded-[8px] px-3 text-[13px] font-semibold text-[#0b1738]"
                  onSelect={() => window.setTimeout(() => printReturn("a4"), 0)}
                >
                  <FileText className="size-4 text-[#6b7b96]" />
                  {t("detail.printA4")}
                </AppDropdownMenuItem>
              </AppDropdownMenuContent>
            </AppDropdownMenu>
          </section>
        ) : null}
      </div>

      {/* Same hidden-portal print pattern InvoicesPage.tsx and CashierPage.tsx already use -- see
          either for why this has to be portaled straight to <body> rather than rendered in place. */}
      {selectedReturn &&
        typeof document !== "undefined" &&
        createPortal(
          <div id="return-print-target" data-paper={printPaper} className="hidden print:block">
            {/* Both stay mounted so each one's QR is ready; printPaper picks the one shown. */}
            <div className={printPaper === "thermal" ? undefined : "hidden"}>
              <CreditNoteReceipt
                creditNote={selectedReturn}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                paymentMethodNames={printPaymentMethodNames}
              />
            </div>
            <div className={printPaper === "a4" ? undefined : "hidden"}>
              <A4CreditNoteSheet
                creditNote={selectedReturn}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                paymentMethodNames={printPaymentMethodNames}
              />
            </div>
          </div>,
          document.body
        )}
      <style>{`
        @media print {
          body > *:not(#return-print-target) { display: none !important; }
          html, body { background: #ffffff !important; }
          #return-print-target[data-paper="thermal"] { width: 72mm; }
          #return-print-target[data-paper="a4"] { width: 100%; }
        }
        /* The @page height is set dynamically by printThermalReceipt() right before printing --
           see src/lib/print-thermal-receipt.ts for why a fixed height doesn't work reliably. */
      `}</style>
    </div>
  )
}
