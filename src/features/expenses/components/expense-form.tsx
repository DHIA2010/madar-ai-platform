"use client"

import { type FormEvent, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Paperclip, Plus, X } from "lucide-react"
import { toast } from "sonner"

import { toLocalDay } from "@/lib/local-day"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppDateField, AppForm, AppInput, AppSearchableSelect } from "@/components/app"

import { useWorkspace } from "@/features/workspace"

import { useExpenseCategories } from "../hooks"
import { expenseCategoryService, expenseRecurrenceService, expenseService } from "../services"
import {
  EMPTY_EXPENSE_FORM_VALUES,
  EXPENSE_FREQUENCIES,
  EXPENSE_PAYMENT_METHOD_KEYS,
  EXPENSE_PAYMENT_METHOD_VALUES,
  EXPENSE_RECEIPT_MAX_FILES,
  EXPENSE_RECEIPT_TYPES,
  type ExpenseFormValues,
  type ExpenseFrequency,
} from "../types"
import { ExpenseField, FIELD_CLASS, MUTED, PANEL } from "./expense-field"
import { acceptReceipts } from "./expense-receipts-dialog"

import { type Locale, localeDirection } from "@/i18n/locales"

export function ExpenseForm() {
  const t = useTranslations("expenses")
  const tCommon = useTranslations("common")
  const locale = useLocale()
  const router = useRouter()
  const { availableWorkspaces } = useWorkspace()
  const { categories, refetch: refetchCategories } = useExpenseCategories()

  const [values, setValues] = useState<ExpenseFormValues>(() => ({
    ...EMPTY_EXPENSE_FORM_VALUES,
    expenseDate: toLocalDay(),
  }))
  const [submitting, setSubmitting] = useState(false)
  // Whether it repeats (rent, salaries, a subscription): then Madar adds it on each due date.
  // The recurring page's own button opens this form with ?repeat=monthly.
  const asked = useSearchParams().get("repeat")
  const [chosenRepeat, setRepeat] = useState<ExpenseFrequency | "none" | null>(null)
  const repeat: ExpenseFrequency | "none" =
    chosenRepeat ??
    (EXPENSE_FREQUENCIES.includes(asked as ExpenseFrequency) ? (asked as ExpenseFrequency) : "none")
  const [repeatEnd, setRepeatEnd] = useState("")
  // The receipt or invoice files picked for this expense.
  const [receipts, setReceipts] = useState<File[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const repeatOptions = [
    { value: "none", label: t("form.repeatNone") },
    ...EXPENSE_FREQUENCIES.map((value) => ({ value, label: t(`frequencies.${value}`) })),
  ]

  function pickReceipts(picked: FileList | null) {
    if (!picked) return
    const { files, problem } = acceptReceipts(
      [...picked],
      EXPENSE_RECEIPT_MAX_FILES - receipts.length
    )
    if (problem) toast.error(t(`receipts.${problem}`))
    if (files.length > 0) setReceipts((current) => [...current, ...files])
    if (picker.current) picker.current.value = ""
  }

  const paymentMethods = EXPENSE_PAYMENT_METHOD_VALUES.map((value) => ({
    value,
    label: t(`paymentMethods.${EXPENSE_PAYMENT_METHOD_KEYS[value]}`),
  }))
  const taxOptions = [
    { value: "exclusive", label: t("taxExclusive") },
    { value: "inclusive", label: t("taxInclusive") },
  ]

  function set<K extends keyof ExpenseFormValues>(key: K, value: ExpenseFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  async function handleCreateCategory(draft: string) {
    try {
      const category = await expenseCategoryService.create(draft)
      await refetchCategories()
      set("categoryId", category.id)
      toast.success(t("toasts.categoryCreated", { name: category.name }))
    } catch {
      toast.error(t("toasts.categoryCreateError"))
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (
      !values.name.trim() ||
      !values.categoryId ||
      !values.workspaceId ||
      !values.expenseDate.trim()
    ) {
      toast.error(t("toasts.validationRequired"))
      return
    }
    if (!values.amount || values.amount <= 0) {
      toast.error(t("toasts.validationAmount"))
      return
    }

    setSubmitting(true)
    try {
      if (repeat === "none") {
        await expenseService.create(values, receipts)
        toast.success(t("toasts.createSuccess"))
        router.push(ROUTES.expenses)
      } else {
        // The first one falls on the date above; Madar adds it and every later one itself.
        await expenseRecurrenceService.create(values, repeat, repeatEnd || null)
        toast.success(t("recurring.created"))
        router.push(ROUTES.expensesRecurring)
      }
    } catch {
      toast.error(t("toasts.createError"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AppForm dir={localeDirection(locale as Locale)} onSubmit={handleSubmit} className="space-y-5">
      <section className={cn(PANEL, "p-4 md:p-5")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <ExpenseField label={t("form.nameLabel")} required>
            <AppInput
              value={values.name}
              onChange={(event) => set("name", event.target.value)}
              placeholder={t("form.namePlaceholder")}
              className={FIELD_CLASS}
            />
          </ExpenseField>

          <ExpenseField label={t("form.categoryLabel")} required>
            <AppSearchableSelect
              value={values.categoryId}
              options={categories.map((category) => ({ value: category.id, label: category.name }))}
              onChange={(value) => set("categoryId", value)}
              onCreate={handleCreateCategory}
              createLabel={(draft) => t("form.createCategoryLabel", { draft })}
              placeholder={t("form.categoryPlaceholder")}
              searchPlaceholder={t("form.categorySearchPlaceholder")}
              emptyLabel={t("form.categoryEmptyLabel")}
              ariaLabel={t("form.categoryLabel")}
            />
          </ExpenseField>

          <ExpenseField label={t("form.branchLabel")} required>
            <AppSearchableSelect
              value={values.workspaceId}
              options={availableWorkspaces.map((workspace) => ({
                value: workspace.id,
                label: workspace.name,
              }))}
              onChange={(value) => set("workspaceId", value)}
              placeholder={t("form.branchPlaceholder")}
              searchPlaceholder={t("form.branchSearchPlaceholder")}
              emptyLabel={t("form.branchEmptyLabel")}
              ariaLabel={t("form.branchLabel")}
            />
          </ExpenseField>

          <ExpenseField label={t("form.amountLabel")} required>
            <AppInput
              type="number"
              min={0}
              step="any"
              value={values.amount || ""}
              onChange={(event) => set("amount", Number(event.target.value) || 0)}
              placeholder="0.00"
              className={FIELD_CLASS}
            />
          </ExpenseField>

          <ExpenseField label={t("form.paymentMethodLabel")} required>
            <AppSearchableSelect
              value={values.paymentMethod}
              options={paymentMethods}
              onChange={(value) =>
                set("paymentMethod", value as ExpenseFormValues["paymentMethod"])
              }
              placeholder={t("form.paymentMethodPlaceholder")}
              ariaLabel={t("form.paymentMethodLabel")}
            />
          </ExpenseField>

          <ExpenseField label={t("form.taxLabel")} required>
            <AppSearchableSelect
              value={values.taxInclusive ? "inclusive" : "exclusive"}
              options={taxOptions}
              onChange={(value) => set("taxInclusive", value === "inclusive")}
              placeholder={t("form.taxPlaceholder")}
              ariaLabel={t("form.taxLabel")}
            />
          </ExpenseField>

          <ExpenseField label={t("form.dateLabel")} required>
            <AppDateField
              value={values.expenseDate}
              onChange={(value) => set("expenseDate", value)}
            />
          </ExpenseField>

          <ExpenseField label={t("form.referenceLabel")}>
            <AppInput
              value={values.referenceNumber}
              onChange={(event) => set("referenceNumber", event.target.value)}
              placeholder={t("form.referencePlaceholder")}
              className={FIELD_CLASS}
            />
          </ExpenseField>

          <ExpenseField label={t("form.repeatLabel")}>
            <AppSearchableSelect
              value={repeat}
              options={repeatOptions}
              onChange={(value) => setRepeat(value as ExpenseFrequency | "none")}
              placeholder={t("form.repeatNone")}
              ariaLabel={t("form.repeatLabel")}
            />
          </ExpenseField>

          {repeat === "none" ? null : (
            <ExpenseField label={t("form.repeatEndLabel")}>
              <AppDateField value={repeatEnd} onChange={setRepeatEnd} />
            </ExpenseField>
          )}
        </div>

        {repeat === "none" ? null : (
          <p className={cn("mt-2 text-[11.5px] leading-5", MUTED)}>{t("form.repeatHint")}</p>
        )}

        <div className="mt-4">
          <ExpenseField label={t("form.receiptLabel")}>
            {repeat === "none" ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  accept={EXPENSE_RECEIPT_TYPES.join(",")}
                  onChange={(event) => pickReceipts(event.target.files)}
                />
                {receipts.map((file, index) => (
                  <span
                    key={`${file.name}-${index}`}
                    className="inline-flex max-w-56 items-center gap-1.5 rounded-full border border-[#e1e7f0] bg-[#f7f9fd] py-1 ps-3 pe-1.5 text-[12px] font-semibold text-[#0b1738]"
                  >
                    <span className="truncate" dir="auto">
                      {file.name}
                    </span>
                    <button
                      type="button"
                      aria-label={t("receipts.remove")}
                      onClick={() =>
                        setReceipts((current) => current.filter((_, at) => at !== index))
                      }
                      className="flex size-5 items-center justify-center rounded-full text-[#6b7b96] hover:bg-white hover:text-rose-600"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {receipts.length < EXPENSE_RECEIPT_MAX_FILES ? (
                  <AppButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={<Paperclip className="size-3.5" />}
                    onClick={() => picker.current?.click()}
                  >
                    {t("form.receiptPick")}
                  </AppButton>
                ) : null}
                <span className={cn("text-[11.5px]", MUTED)}>{t("form.receiptHint")}</span>
              </div>
            ) : (
              <p className={cn("text-[12px] leading-5", MUTED)}>{t("form.receiptRecurringHint")}</p>
            )}
          </ExpenseField>
        </div>

        <div className="mt-4">
          <ExpenseField label={t("form.notesLabel")}>
            <textarea
              value={values.notes}
              onChange={(event) => set("notes", event.target.value)}
              placeholder={t("form.notesPlaceholder")}
              rows={3}
              className={cn(
                "w-full resize-none p-3 outline-none focus:border-[#2878ff]",
                FIELD_CLASS,
                "h-auto rounded-[12px] border"
              )}
            />
          </ExpenseField>
        </div>
      </section>

      <div className="flex items-center justify-end gap-2">
        <AppButton
          type="button"
          variant="outline"
          className="h-11 rounded-[12px] border-[#c4d5f0] px-6 text-[13.5px] font-semibold text-[#2878ff] hover:bg-[#eef4ff]"
          onClick={() => router.push(ROUTES.expenses)}
        >
          {tCommon("cancel")}
        </AppButton>
        <AppButton
          type="submit"
          loading={submitting}
          icon={
            <span className="flex size-5 items-center justify-center rounded-full bg-white/20">
              <Plus className="size-3.5" strokeWidth={2.5} />
            </span>
          }
          className="h-11 gap-2 rounded-full bg-[#2878ff] px-6 text-[13.5px] font-bold text-white shadow-[0_6px_16px_rgba(40,120,255,0.28)] transition-all hover:-translate-y-px hover:bg-[#1f63d6] hover:shadow-[0_8px_20px_rgba(40,120,255,0.34)] active:translate-y-0"
        >
          {repeat === "none" ? t("form.submit") : t("form.submitRecurring")}
        </AppButton>
      </div>
    </AppForm>
  )
}
