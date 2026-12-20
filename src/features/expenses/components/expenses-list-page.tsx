"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Ban, Download, Loader2, Paperclip, Plus, Repeat, X } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  AppButton,
  AppConfirmDialog,
  AppDateRangeFilter,
  AppSearchableSelect,
  AppSearchInput,
  AppTable,
  AppTableBody,
  AppTableCell,
  AppTableEmpty,
  AppTableHead,
  AppTableHeader,
  AppTableRow,
} from "@/components/app"

import { usePermissions } from "@/features/authentication"
import { useWorkspace } from "@/features/workspace"

import { useExpenseCategories, useExpenses, useExpensesList } from "../hooks"
import { expenseService, exportExpensesToCsv } from "../services"
import { type Expense, EXPENSE_PAYMENT_METHOD_KEYS, EXPENSE_PAYMENT_METHOD_VALUES } from "../types"
import { ExpensePagination, FIELD_CLASS, HEADING, MUTED, PANEL } from "./expense-field"
import { ExpenseReceiptsDialog } from "./expense-receipts-dialog"

import { type Locale, localeDirection } from "@/i18n/locales"

function formatCurrency(value: number, currencyLabel: string) {
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(value))} ${currencyLabel}`
}

export function ExpensesListPage() {
  const t = useTranslations("expenses")
  const tCommon = useTranslations("common")
  const locale = useLocale()
  const currencyLabel = tCommon("currency")
  const paymentMethodLabel: Record<string, string> = Object.fromEntries(
    EXPENSE_PAYMENT_METHOD_VALUES.map((value) => [
      value,
      t(`paymentMethods.${EXPENSE_PAYMENT_METHOD_KEYS[value]}`),
    ])
  )
  const router = useRouter()
  const { expenses, isLoading, refetch } = useExpenses()
  const { categories } = useExpenseCategories()
  const { availableWorkspaces } = useWorkspace()
  const list = useExpensesList(expenses)

  const [pendingCancel, setPendingCancel] = useState<Expense | null>(null)
  // The expense whose receipts are open. Held by id, so the window shows the fresh list after
  // a file is added or taken off.
  const [receiptsOf, setReceiptsOf] = useState<string | null>(null)
  const { can } = usePermissions()
  const canManage = can("expenses:manage")
  const [isCancelling, setIsCancelling] = useState(false)

  async function confirmCancel() {
    if (!pendingCancel) return
    setIsCancelling(true)
    try {
      await expenseService.cancel(pendingCancel.id)
      toast.success(t("toasts.cancelSuccess"))
      setPendingCancel(null)
      await refetch()
    } catch {
      toast.error(t("toasts.cancelError"))
    } finally {
      setIsCancelling(false)
    }
  }

  return (
    <div dir={localeDirection(locale as Locale)} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={cn("text-2xl font-bold", HEADING)}>{t("listHeading")}</h1>
          <p className={cn("mt-1 text-sm", MUTED)}>{t("listSubheading")}</p>
        </div>
        <AppButton
          icon={
            <span className="flex size-5 items-center justify-center rounded-full bg-white/20">
              <Plus className="size-3.5" strokeWidth={2.5} />
            </span>
          }
          className="h-11 gap-2 rounded-full bg-[#2878ff] px-5 text-[13.5px] font-bold text-white shadow-[0_6px_16px_rgba(40,120,255,0.28)] transition-all hover:-translate-y-px hover:bg-[#1f63d6]"
          onClick={() => router.push(ROUTES.expensesAdd)}
        >
          {t("addExpense")}
        </AppButton>
      </div>

      <div className={cn(PANEL, "flex flex-wrap items-center justify-between gap-3 p-4")}>
        <AppSearchInput
          placeholder={t("filters.searchPlaceholder")}
          value={list.search}
          onChange={(event) => list.setSearch(event.target.value)}
          wrapperClassName="w-full sm:w-64"
          className={FIELD_CLASS}
        />

        <div className="flex flex-wrap items-center gap-2">
          <AppSearchableSelect
            value={list.categoryId}
            options={[
              { value: "all", label: t("filters.allCategories") },
              ...categories.map((category) => ({ value: category.id, label: category.name })),
            ]}
            onChange={(value) => list.setCategoryId(value)}
            placeholder={t("filters.category")}
            ariaLabel={t("filters.category")}
            triggerClassName="w-[160px]"
          />
          <AppSearchableSelect
            value={list.workspaceId}
            options={[
              { value: "all", label: t("filters.allBranches") },
              ...availableWorkspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              })),
            ]}
            onChange={(value) => list.setWorkspaceId(value)}
            placeholder={t("filters.branch")}
            ariaLabel={t("filters.branch")}
            triggerClassName="w-[160px]"
          />
          <AppSearchableSelect
            value={list.paymentMethod}
            options={[
              { value: "all", label: t("filters.allPaymentMethods") },
              ...EXPENSE_PAYMENT_METHOD_VALUES.map((value) => ({
                value,
                label: t(`paymentMethods.${EXPENSE_PAYMENT_METHOD_KEYS[value]}`),
              })),
            ]}
            onChange={(value) => list.setPaymentMethod(value as typeof list.paymentMethod)}
            placeholder={t("filters.paymentMethod")}
            ariaLabel={t("filters.paymentMethod")}
            triggerClassName="w-[160px]"
          />
          <AppDateRangeFilter value={list.dateRange} onChange={list.setDateRange} />
          {list.hasActiveFilters ? (
            <AppButton
              variant="outline"
              icon={<X className="size-3.5" />}
              className="h-11 shrink-0 gap-1.5 rounded-[12px] border-[#e8edf3] px-3 text-[12.5px] font-semibold text-[#5b6b85]"
              onClick={list.resetFilters}
            >
              {t("filters.clearFilters")}
            </AppButton>
          ) : null}
          <AppButton
            variant="outline"
            icon={<Download className="size-4" />}
            className="h-11 gap-2 rounded-[12px] border-[#c4d5f0] bg-white px-4 text-[12.5px] font-semibold text-[#2878ff] hover:bg-[#eef4ff]"
            onClick={() => exportExpensesToCsv(list.filteredExpenses)}
          >
            {tCommon("export")}
          </AppButton>
        </div>
      </div>

      <div className={cn(PANEL, "overflow-hidden")}>
        <AppTable>
          <AppTableHeader>
            <AppTableRow>
              <AppTableHead>{t("table.category")}</AppTableHead>
              <AppTableHead>{t("table.branch")}</AppTableHead>
              <AppTableHead>{t("table.amount")}</AppTableHead>
              <AppTableHead>{t("table.paymentMethod")}</AppTableHead>
              <AppTableHead>{t("table.tax")}</AppTableHead>
              <AppTableHead>{t("table.date")}</AppTableHead>
              <AppTableHead>{t("receipts.column")}</AppTableHead>
              <AppTableHead>{t("table.status")}</AppTableHead>
              <AppTableHead>{t("table.actions")}</AppTableHead>
            </AppTableRow>
          </AppTableHeader>
          <AppTableBody>
            {list.rows.map((expense) => {
              const isCancelled = expense.status === "cancelled"
              return (
                <AppTableRow key={expense.id} className={isCancelled ? "opacity-60" : undefined}>
                  <AppTableCell
                    className={cn("font-medium text-black", isCancelled && "line-through")}
                  >
                    {expense.name}
                    {expense.recurrenceId ? (
                      <span className="ms-2 inline-flex items-center gap-1 rounded-full bg-[#eef4ff] px-2 py-0.5 align-middle text-[10.5px] font-semibold text-[#2878ff] no-underline">
                        <Repeat className="size-3" />
                        {t("recurringTag")}
                      </span>
                    ) : null}
                  </AppTableCell>
                  <AppTableCell className="text-black">{expense.categoryName}</AppTableCell>
                  <AppTableCell className="text-black">{expense.workspaceName}</AppTableCell>
                  <AppTableCell className="font-medium text-black">
                    {formatCurrency(expense.amount, currencyLabel)}
                  </AppTableCell>
                  <AppTableCell className="text-black">
                    {paymentMethodLabel[expense.paymentMethod] ?? expense.paymentMethod}
                  </AppTableCell>
                  <AppTableCell className="text-black">
                    {expense.taxInclusive ? t("taxInclusive") : t("taxExclusive")}
                  </AppTableCell>
                  <AppTableCell className="text-black">{expense.expenseDate}</AppTableCell>
                  <AppTableCell>
                    <button
                      type="button"
                      aria-label={t("receipts.title")}
                      title={t("receipts.title")}
                      onClick={() => setReceiptsOf(expense.id)}
                      className={cn(
                        "inline-flex h-8 items-center gap-1 rounded-[8px] border px-2 text-[11.5px] font-semibold transition-colors",
                        expense.attachmentUrls.length > 0
                          ? "border-[#c4d5f0] bg-[#eef4ff] text-[#2878ff] hover:bg-[#e2ecff]"
                          : "border-[#e1e7f0] bg-white text-[#95a4bd] hover:text-[#0b1738]"
                      )}
                    >
                      <Paperclip className="size-3.5" />
                      {expense.attachmentUrls.length > 0 ? expense.attachmentUrls.length : null}
                    </button>
                  </AppTableCell>
                  <AppTableCell>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                        isCancelled ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-600"
                      )}
                    >
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          isCancelled ? "bg-rose-500" : "bg-emerald-500"
                        )}
                      />
                      {isCancelled ? t("statusCancelled") : t("statusActive")}
                    </span>
                  </AppTableCell>
                  <AppTableCell>
                    {isCancelled ? null : (
                      <AppButton
                        size="sm"
                        variant="ghost"
                        icon={<Ban className="size-3.5" />}
                        className="h-8 gap-1.5 rounded-[8px] border border-rose-100 bg-rose-50 px-2.5 text-[11.5px] font-semibold text-rose-600 hover:bg-rose-100"
                        onClick={() => setPendingCancel(expense)}
                      >
                        {tCommon("cancel")}
                      </AppButton>
                    )}
                  </AppTableCell>
                </AppTableRow>
              )
            })}
          </AppTableBody>
        </AppTable>

        {isLoading ? (
          <div className={cn("flex items-center justify-center gap-2 py-16 text-[13px]", MUTED)}>
            <Loader2 className="size-4 animate-spin" />
            {tCommon("loading")}
          </div>
        ) : list.rows.length === 0 ? (
          <AppTableEmpty title={t("emptyTitle")} description={t("emptyDescription")} />
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e1e7f0] px-4 py-3">
          <p className={cn("shrink-0 text-sm whitespace-nowrap", MUTED)}>
            {t("showingCount", { shown: list.rows.length, total: list.totalCount })}
          </p>
          <ExpensePagination
            page={list.page}
            totalPages={list.totalPages}
            onPageChange={list.setPage}
          />
        </div>
      </div>

      <ExpenseReceiptsDialog
        expense={expenses.find((expense) => expense.id === receiptsOf) ?? null}
        canManage={canManage}
        onClose={() => setReceiptsOf(null)}
        onChanged={() => void refetch()}
      />

      <AppConfirmDialog
        open={pendingCancel !== null}
        onOpenChange={(open) => {
          if (!isCancelling && !open) setPendingCancel(null)
        }}
        title={t("cancelDialog.title")}
        description={
          pendingCancel ? t("cancelDialog.description", { name: pendingCancel.name }) : ""
        }
        cancelLabel={t("cancelDialog.cancelLabel")}
        confirmLabel={t("cancelDialog.confirmLabel")}
        confirmTone="destructive"
        loading={isCancelling}
        onCancel={() => {
          if (!isCancelling) setPendingCancel(null)
        }}
        onConfirm={() => {
          void confirmCancel()
        }}
      />
    </div>
  )
}
