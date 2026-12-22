"use client"

import Link from "next/link"
import { ArrowRight, Download } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { BusinessReport, BusinessReportColumn, LeadPlatform } from "../types/business.types"
import {
  formatDay,
  formatMoney,
  formatNumber,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  RangePicker,
  SkeletonBlock,
  useBusinessRange,
} from "./business-ui"

// Madar Business: the reports. The ready ones are tables over the sales flow for a chosen period
// (each with its total line and a file to download); the custom ones are built by the company
// itself from the same records.

const MONTH = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
  month: "long",
  year: "numeric",
})

// One cell as the page shows it.
function shown(value: string | number | null, column: BusinessReportColumn): string {
  if (value === null || value === undefined || value === "") return "—"
  switch (column.format) {
    case "money":
      return formatMoney(Number(value), "SAR")
    case "percent":
      return `${formatNumber(Number(value), 1)}%`
    case "days":
      return `${formatNumber(Number(value))} يومًا`
    case "number":
      return formatNumber(Number(value))
    case "date":
      return formatDay(String(value))
    case "month":
      return MONTH.format(new Date(String(value)))
    case "platform":
      return PLATFORM_LABEL[String(value) as LeadPlatform] ?? String(value)
    default:
      return String(value)
  }
}

// The same cell for the downloaded file: plain numbers, so a spreadsheet can add them up.
function filed(value: string | number | null, column: BusinessReportColumn): string {
  if (value === null || value === undefined) return ""
  if (column.format === "platform" || column.format === "month") return shown(value, column)
  return String(value)
}

function download(report: BusinessReport) {
  const cell = (text: string) => `"${text.replace(/"/g, '""')}"`
  const lines = [
    report.columns.map((column) => cell(column.label)).join(","),
    ...report.rows.map((row) =>
      report.columns.map((column) => cell(filed(row[column.key], column))).join(",")
    ),
  ]
  if (report.totals) {
    lines.push(
      report.columns
        .map((column, index) =>
          cell(index === 0 ? "الإجمالي" : filed(report.totals?.[column.key] ?? null, column))
        )
        .join(",")
    )
  }
  // The mark at the start lets Excel read the Arabic.
  const blob = new Blob(["﻿", lines.join("\r\n")], { type: "text/csv;charset=utf-8" })
  const link = document.createElement("a")
  link.href = URL.createObjectURL(blob)
  link.download = `${report.key}-${report.range.startDate}-${report.range.endDate}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

export function BusinessReportPage({ reportKey }: { reportKey: string }) {
  const { range, setRange, query, key } = useBusinessRange(30)
  const report = useLoad(() => businessService.report(reportKey, query), [reportKey, key])
  const data = report.data

  const back = (
    <Link
      href={ROUTES.businessReports}
      className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-semibold text-muted-foreground hover:text-foreground"
    >
      <ArrowRight className="size-3.5" />
      التقارير
    </Link>
  )

  if (report.error && !data) {
    return (
      <>
        {back}
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر فتح التقرير.{" "}
          <button className="font-bold text-primary" onClick={() => void report.reload()}>
            إعادة المحاولة
          </button>
        </p>
      </>
    )
  }

  return (
    <>
      {back}
      <PageHeader title={data?.title ?? "تقرير"} description={data?.description}>
        {data && !data.ranged ? null : <RangePicker range={range} onChange={setRange} />}
        <AppButton
          variant="outline"
          icon={<Download />}
          disabled={!data || data.rows.length === 0}
          onClick={() => (data ? download(data) : undefined)}
        >
          تنزيل ملف
        </AppButton>
      </PageHeader>

      {!data ? (
        <SkeletonBlock className="h-72 rounded-2xl" />
      ) : (
        <Panel bodyClassName="p-0">
          {data.ranged ? null : (
            <p className="border-b border-border/70 px-4 py-2.5 text-xs text-muted-foreground">
              هذا التقرير يعرض الوضع الآن، ولا يتغير بتغيير الفترة.
            </p>
          )}
          {data.rows.length === 0 ? (
            <p className="py-14 text-center text-sm text-muted-foreground">
              لا شيء في هذه الفترة. جرّب فترة أطول.
            </p>
          ) : (
            <div
              className={cn("overflow-x-auto transition-opacity", report.loading && "opacity-60")}
            >
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border/70 bg-muted/30">
                    {data.columns.map((column) => (
                      <th
                        key={column.key}
                        className="whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
                      >
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, index) => (
                    <tr key={index} className="border-b border-border/50 last:border-0">
                      {data.columns.map((column, place) => (
                        <td
                          key={column.key}
                          dir={column.format === "text" ? "auto" : undefined}
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-[13px] tabular-nums text-foreground",
                            place === 0 && "font-bold",
                            column.format === "money" && "font-extrabold"
                          )}
                        >
                          {shown(row[column.key], column)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {data.totals ? (
                  <tfoot>
                    <tr className="border-t-2 border-border bg-muted/40">
                      {data.columns.map((column, place) => (
                        <td
                          key={column.key}
                          className="whitespace-nowrap px-4 py-3 text-[13px] font-extrabold tabular-nums text-foreground"
                        >
                          {place === 0
                            ? "الإجمالي"
                            : shown(data.totals?.[column.key] ?? null, column)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}
        </Panel>
      )}
    </>
  )
}
