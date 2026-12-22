"use client"

import Link from "next/link"
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FileBarChart,
  LineChart,
  Sparkles,
  Table2,
} from "lucide-react"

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

export function BusinessReportsPage() {
  const list = useLoad(() => businessService.reports(), [])
  const groups = new Map<string, NonNullable<typeof list.data>["items"]>()
  for (const report of list.data?.items ?? []) {
    groups.set(report.group, [...(groups.get(report.group) ?? []), report])
  }

  return (
    <>
      <PageHeader
        title="التقارير"
        description="تقارير جاهزة عن عملائك المحتملين ومبيعاتك وفريقك، وتقارير تبنيها بنفسك."
      />

      <Panel
        title="تقارير مخصصة"
        hint="اختر ما تريد قياسه من عملائك المحتملين وصفقاتك وعملائك ونشاط فريقك، وكيف يُقسَّم، واحفظه لتعود إليه."
        action={
          <div className="flex flex-wrap gap-2">
            <AppButton variant="outline" size="sm" icon={<LineChart />} asChild>
              <Link href={ROUTES.reportsKpis}>مؤشراتي</Link>
            </AppButton>
            <AppButton size="sm" icon={<Sparkles />} asChild>
              <Link href={ROUTES.reportsCustomNew}>تقرير مخصص جديد</Link>
            </AppButton>
          </div>
        }
      >
        <Link
          href={ROUTES.reports}
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-primary hover:underline"
        >
          فتح تقاريري المخصصة
          <ArrowLeft className="size-3.5" />
        </Link>
      </Panel>

      {list.error && !list.data ? (
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل التقارير.{" "}
          <button className="font-bold text-primary" onClick={() => void list.reload()}>
            إعادة المحاولة
          </button>
        </p>
      ) : !list.data ? (
        <SkeletonBlock className="h-64 rounded-2xl" />
      ) : (
        [...groups.entries()].map(([group, reports]) => (
          <section key={group} className="space-y-3">
            <h2 className="text-[13px] font-bold text-muted-foreground">{group}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {reports.map((report) => (
                <Link
                  key={report.key}
                  href={ROUTES.businessReport(report.key)}
                  className="group flex items-start gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-xs transition-colors hover:border-primary/50"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary [&>svg]:size-5">
                    {report.ranged ? <FileBarChart /> : <Table2 />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-extrabold text-foreground group-hover:text-primary">
                      {report.title}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {report.description}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  )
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
