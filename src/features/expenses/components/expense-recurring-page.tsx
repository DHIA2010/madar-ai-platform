"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Pause, Play, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  AppButton,
  AppConfirmDialog,
  AppTable,
  AppTableBody,
  AppTableCell,
  AppTableEmpty,
  AppTableHead,
  AppTableHeader,
  AppTableRow,
} from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { expenseRecurrenceService } from "../services"
import type { ExpenseRecurrence } from "../types"
import { HEADING, MUTED, PANEL } from "./expense-field"

import { type Locale, localeDirection } from "@/i18n/locales"

const STATUS_TONE: Record<ExpenseRecurrence["status"], string> = {
  active: "bg-emerald-50 text-emerald-600",
  paused: "bg-amber-50 text-amber-700",
  ended: "bg-slate-100 text-slate-500",
}
const STATUS_KEY = {
  active: "statusActive",
  paused: "statusPaused",
  ended: "statusEnded",
} as const

// The expenses that repeat: each is written once and Madar adds an expense on every due date.
export function ExpenseRecurringPage() {
  const t = useTranslations("expenses")
  const tCommon = useTranslations("common")
  const locale = useLocale()
  const router = useRouter()
  const { can } = usePermissions()
  const canManage = can("expenses:manage")
  const [items, setItems] = useState<ExpenseRecurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ExpenseRecurrence | null>(null)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      setItems(await expenseRecurrenceService.list())
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const money = (value: number) =>
    `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value)} ${tCommon("currency")}`

  async function setStatus(item: ExpenseRecurrence, status: "active" | "paused") {
    setBusy(item.id)
    try {
      const next = await expenseRecurrenceService.setStatus(item.id, status)
      setItems((current) => current?.map((entry) => (entry.id === next.id ? next : entry)) ?? null)
      toast.success(t(status === "paused" ? "recurring.paused" : "recurring.resumed"))
    } catch {
      toast.error(t("recurring.error"))
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (!removing) return
    setBusy(removing.id)
    try {
      await expenseRecurrenceService.remove(removing.id)
      setItems((current) => current?.filter((entry) => entry.id !== removing.id) ?? null)
      toast.success(t("recurring.removed"))
      setRemoving(null)
    } catch {
      toast.error(t("recurring.error"))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div dir={localeDirection(locale as Locale)} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={cn("text-2xl font-bold", HEADING)}>{t("recurringHeading")}</h1>
          <p className={cn("mt-1 text-sm", MUTED)}>{t("recurringSubheading")}</p>
        </div>
        {canManage ? (
          <AppButton
            icon={
              <span className="flex size-5 items-center justify-center rounded-full bg-white/20">
                <Plus className="size-3.5" strokeWidth={2.5} />
              </span>
            }
            className="h-11 gap-2 rounded-full bg-[#2878ff] px-5 text-[13.5px] font-bold text-white shadow-[0_6px_16px_rgba(40,120,255,0.28)] hover:bg-[#1f63d6]"
            onClick={() => router.push(`${ROUTES.expensesAdd}?repeat=monthly`)}
          >
            {t("addRecurring")}
          </AppButton>
        ) : null}
      </div>

      <div className={cn(PANEL, "overflow-hidden")}>
        <AppTable>
          <AppTableHeader>
            <AppTableRow>
              <AppTableHead>{t("table.name")}</AppTableHead>
              <AppTableHead>{t("table.category")}</AppTableHead>
              <AppTableHead>{t("table.branch")}</AppTableHead>
              <AppTableHead>{t("table.amount")}</AppTableHead>
              <AppTableHead>{t("recurring.frequency")}</AppTableHead>
              <AppTableHead>{t("recurring.next")}</AppTableHead>
              <AppTableHead>{t("recurring.added")}</AppTableHead>
              <AppTableHead>{t("table.status")}</AppTableHead>
              {canManage ? <AppTableHead>{t("table.actions")}</AppTableHead> : null}
            </AppTableRow>
          </AppTableHeader>
          <AppTableBody>
            {(items ?? []).map((item) => (
              <AppTableRow key={item.id} className={item.status === "ended" ? "opacity-60" : ""}>
                <AppTableCell className="font-medium text-black">{item.name}</AppTableCell>
                <AppTableCell className="text-black">{item.categoryName}</AppTableCell>
                <AppTableCell className="text-black">{item.workspaceName}</AppTableCell>
                <AppTableCell className="font-medium text-black">{money(item.amount)}</AppTableCell>
                <AppTableCell className="text-black">
                  {t(`frequencies.${item.frequency}`)}
                  {item.endDate ? (
                    <span className={cn("block text-[11px]", MUTED)}>
                      {t("recurring.until", { date: item.endDate })}
                    </span>
                  ) : null}
                </AppTableCell>
                <AppTableCell className="text-black">{item.nextDate ?? "—"}</AppTableCell>
                <AppTableCell className="text-black">
                  {t("recurring.addedCount", { count: item.added })}
                </AppTableCell>
                <AppTableCell>
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold",
                      STATUS_TONE[item.status]
                    )}
                  >
                    {t(`recurring.${STATUS_KEY[item.status]}`)}
                  </span>
                </AppTableCell>
                {canManage ? (
                  <AppTableCell>
                    <div className="flex items-center gap-1.5">
                      {item.status === "ended" ? null : (
                        <AppButton
                          size="sm"
                          variant="ghost"
                          loading={busy === item.id}
                          icon={
                            item.status === "paused" ? (
                              <Play className="size-3.5" />
                            ) : (
                              <Pause className="size-3.5" />
                            )
                          }
                          className="h-8 gap-1.5 rounded-[8px] border border-[#e1e7f0] bg-white px-2.5 text-[11.5px] font-semibold text-[#0b1738] hover:bg-[#f7f9fd]"
                          onClick={() =>
                            void setStatus(item, item.status === "paused" ? "active" : "paused")
                          }
                        >
                          {item.status === "paused" ? t("recurring.resume") : t("recurring.pause")}
                        </AppButton>
                      )}
                      <button
                        type="button"
                        aria-label={t("recurring.remove")}
                        title={t("recurring.remove")}
                        disabled={busy !== null}
                        onClick={() => setRemoving(item)}
                        className="flex size-8 items-center justify-center rounded-[8px] border border-rose-100 bg-rose-50 text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-40"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </AppTableCell>
                ) : null}
              </AppTableRow>
            ))}
          </AppTableBody>
        </AppTable>

        {items === null && !failed ? (
          <div className={cn("flex items-center justify-center gap-2 py-16 text-[13px]", MUTED)}>
            <Loader2 className="size-4 animate-spin" />
            {tCommon("loading")}
          </div>
        ) : failed ? (
          <div className={cn("py-14 text-center text-[13px]", MUTED)}>
            {t("recurring.loadError")}{" "}
            <button type="button" className="font-bold text-[#2878ff]" onClick={() => void load()}>
              {t("recurring.retry")}
            </button>
          </div>
        ) : items?.length === 0 ? (
          <AppTableEmpty
            title={t("recurring.emptyTitle")}
            description={t("recurring.emptyDescription")}
          />
        ) : null}
      </div>

      <AppConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && busy === null) setRemoving(null)
        }}
        title={t("recurring.removeTitle")}
        description={removing ? t("recurring.removeDescription", { name: removing.name }) : ""}
        cancelLabel={t("recurring.removeCancel")}
        confirmLabel={t("recurring.removeConfirm")}
        confirmTone="destructive"
        loading={busy !== null}
        onCancel={() => {
          if (busy === null) setRemoving(null)
        }}
        onConfirm={() => {
          void remove()
        }}
      />
    </div>
  )
}
