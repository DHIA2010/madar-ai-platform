"use client"

import { useEffect, useState } from "react"
import type { DateRange } from "react-day-picker"

import { cn } from "@/lib/utils"

import { AppDateRangeFilter } from "@/components/app"

import { type RepairReport, repairService } from "../services/repair.service"
import {
  DEVICE_LABEL,
  FAULT_LABEL,
  HEADING,
  Loading,
  MUTED,
  PANEL,
  RepairPage,
  useTx,
} from "./shell"

function defaultRange(): DateRange {
  const to = new Date()
  const from = new Date()
  from.setDate(from.getDate() - 30)
  return { from, to }
}

// A list of names with a bar for how many tickets each had, most first.
function Bars({
  title,
  rows,
  emptyText,
  unit,
}: {
  title: string
  rows: Array<{ name: string; tickets: number }>
  emptyText: string
  unit: string
}) {
  const top = rows[0]?.tickets ?? 0
  return (
    <section className={cn(PANEL, "p-4")}>
      <h3 className={cn("mb-3 text-[13.5px] font-bold", HEADING)}>{title}</h3>
      {rows.length === 0 ? (
        <p className={cn("text-[12.5px]", MUTED)}>{emptyText}</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {rows.map((row) => (
            <div key={row.name}>
              <div className="mb-1 flex justify-between text-[12.5px]">
                <span className={HEADING}>{row.name}</span>
                <span className={MUTED}>
                  {row.tickets} {unit}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#f1f4f9]">
                <div
                  className="h-1.5 rounded-full bg-[#6d28d9]"
                  style={{ width: `${top ? Math.max(4, (row.tickets / top) * 100) : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function RepairReportsPage() {
  const { tx, ar, money } = useTx()
  const [range, setRange] = useState<DateRange | undefined>(defaultRange)
  const [report, setReport] = useState<RepairReport | null>(null)

  useEffect(() => {
    if (!range?.from) return
    const to = new Date(range.to ?? range.from)
    to.setHours(23, 59, 59, 999)
    void repairService
      .report({ from: range.from.toISOString(), to: to.toISOString() })
      .then(setReport)
  }, [range])

  const label =
    (map: Record<string, { ar: string; en: string }>) => (rows: RepairReport["byFault"]) =>
      rows.map((row) => ({
        ...row,
        name: map[row.name] ? (ar ? map[row.name].ar : map[row.name].en) : row.name,
      }))
  const unit = tx("جهاز", "devices")

  return (
    <RepairPage
      title={tx("تقارير الصيانة", "Repair reports")}
      actions={<AppDateRangeFilter value={range} onChange={setRange} />}
    >
      {!report ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              [tx("أجهزة مستلمة", "Devices received"), String(report.tickets)],
              [tx("ما زالت في المحل", "Still in the shop"), String(report.open)],
              [tx("الإيراد المحصّل", "Revenue collected"), money(report.revenue)],
              [tx("مبالغ لم تُحصّل", "Not yet collected"), money(report.outstanding)],
              [tx("أجرة الإصلاح", "Repair labour"), money(report.laborRevenue)],
              [tx("قطع الغيار", "Spare parts"), money(report.partsRevenue)],
              [
                tx("متوسط مدة الإصلاح", "Average turnaround"),
                report.averageTurnaroundHours === null
                  ? "—"
                  : `${report.averageTurnaroundHours} ${tx("ساعة", "h")}`,
              ],
              [tx("في الموعد / متأخرة", "On time / late"), `${report.onTime} / ${report.late}`],
              [tx("بانتظار الموافقة", "Awaiting approval"), String(report.awaitingApproval)],
              [
                tx("وافق / رفض العميل", "Approved / declined"),
                `${report.approved} / ${report.declined}`,
              ],
              [tx("جاهزة ولم تُستلم", "Ready, not collected"), String(report.readyNotCollected)],
              [tx("أُعيدت دون إصلاح", "Returned unrepaired"), String(report.unrepaired)],
            ].map(([title, value]) => (
              <div key={title} className={cn(PANEL, "p-4")}>
                <p className={cn("text-[12px] font-semibold", MUTED)}>{title}</p>
                <p className={cn("mt-1 text-[20px] font-black", HEADING)}>{value}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars
              title={tx("أكثر الأعطال", "Most common faults")}
              rows={label(FAULT_LABEL)(report.byFault)}
              emptyText={tx("لا توجد بيانات.", "No data.")}
              unit={unit}
            />
            <Bars
              title={tx("أنواع الأجهزة", "Device types")}
              rows={label(DEVICE_LABEL)(report.byDevice)}
              emptyText={tx("لا توجد بيانات.", "No data.")}
              unit={unit}
            />
            <Bars
              title={tx("الماركات", "Brands")}
              rows={report.byBrand}
              emptyText={tx("لا توجد بيانات.", "No data.")}
              unit={unit}
            />
            <Bars
              title={tx("الفنيون", "Technicians")}
              rows={report.byTechnician}
              emptyText={tx("لم يُحدد فني بعد.", "No technician set yet.")}
              unit={unit}
            />
          </div>
        </>
      )}
    </RepairPage>
  )
}
