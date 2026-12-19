"use client"

import { ArrowDown, ArrowUp } from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import type { FunnelRow } from "../types/business.types"
import { formatMoney, formatNumber, formatPercent, formatRoas } from "./business-ui"

// The columns every funnel table shares, in the order money travels: what the ad did, who came,
// what each stage cost, what came back.

export type FunnelKey =
  | "impressions"
  | "clicks"
  | "ctr"
  | "spend"
  | "leads"
  | "mql"
  | "sql"
  | "deals"
  | "won"
  | "lost"
  | "costPerLead"
  | "costPerMql"
  | "costPerSql"
  | "costPerWon"
  | "revenue"
  | "roas"

type Kind = "count" | "money" | "percent" | "roas"

export const FUNNEL_COLUMNS: Array<{
  key: FunnelKey
  label: string
  group: string
  kind: Kind
  strong?: boolean
}> = [
  { key: "impressions", label: "الظهور", group: "الإعلان", kind: "count" },
  { key: "clicks", label: "النقرات", group: "الإعلان", kind: "count" },
  { key: "ctr", label: "نسبة النقر", group: "الإعلان", kind: "percent" },
  { key: "spend", label: "التكلفة", group: "الإعلان", kind: "money", strong: true },
  { key: "leads", label: "عملاء محتملون", group: "القمع", kind: "count", strong: true },
  { key: "mql", label: "MQL", group: "القمع", kind: "count" },
  { key: "sql", label: "SQL", group: "القمع", kind: "count" },
  { key: "deals", label: "صفقات", group: "القمع", kind: "count" },
  { key: "won", label: "مكسوبة", group: "القمع", kind: "count", strong: true },
  { key: "lost", label: "خاسرة", group: "القمع", kind: "count" },
  { key: "costPerLead", label: "تكلفة العميل", group: "تكلفة كل مرحلة", kind: "money" },
  { key: "costPerMql", label: "تكلفة MQL", group: "تكلفة كل مرحلة", kind: "money" },
  { key: "costPerSql", label: "تكلفة SQL", group: "تكلفة كل مرحلة", kind: "money" },
  { key: "costPerWon", label: "تكلفة الصفقة المكسوبة", group: "تكلفة كل مرحلة", kind: "money" },
  { key: "revenue", label: "الإيراد", group: "العائد", kind: "money", strong: true },
  { key: "roas", label: "العائد على الإنفاق", group: "العائد", kind: "roas", strong: true },
]

export const FUNNEL_GROUPS = FUNNEL_COLUMNS.reduce<Array<{ group: string; span: number }>>(
  (groups, column) => {
    const last = groups.at(-1)
    if (last?.group === column.group) last.span += 1
    else groups.push({ group: column.group, span: 1 })
    return groups
  },
  []
)

export function formatFunnel(row: FunnelRow, key: FunnelKey, currency: string) {
  const column = FUNNEL_COLUMNS.find((entry) => entry.key === key)
  const value = row[key]
  if (value === null) return "—"
  if (column?.kind === "money") return formatMoney(value, currency)
  if (column?.kind === "percent") return formatPercent(value)
  if (column?.kind === "roas") return formatRoas(value)
  return formatNumber(value)
}

const HEAD =
  "whitespace-nowrap px-3.5 py-2.5 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-3.5 py-3 text-[13px] text-foreground tabular-nums"
// A soft line where one group of columns ends and the next begins.
const edge = (index: number) =>
  index > 0 && FUNNEL_COLUMNS[index].group !== FUNNEL_COLUMNS[index - 1].group
    ? "border-s border-border/60"
    : ""

export function FunnelHead({
  first,
  sort,
  onSort,
  trailing = false,
}: {
  first: string
  sort?: { key: FunnelKey; down: boolean }
  onSort?: (key: FunnelKey) => void
  trailing?: boolean
}) {
  return (
    <thead>
      <tr className="bg-muted/40">
        <th className="sticky start-0 z-20 bg-muted" />
        {FUNNEL_GROUPS.map((entry, index) => (
          <th
            key={entry.group}
            colSpan={entry.span}
            className={cn(
              "px-3.5 pt-2.5 text-start text-[11px] font-bold tracking-wide text-foreground/70",
              index > 0 && "border-s border-border/60"
            )}
          >
            {entry.group}
          </th>
        ))}
        {trailing ? <th /> : null}
      </tr>
      <tr className="border-b border-border/70 bg-muted/40">
        <th className={cn(HEAD, "sticky start-0 z-20 min-w-56 bg-muted")}>{first}</th>
        {FUNNEL_COLUMNS.map((column, index) => (
          <th key={column.key} className={cn(HEAD, edge(index))}>
            {onSort ? (
              <button
                type="button"
                onClick={() => onSort(column.key)}
                className={cn(
                  "inline-flex items-center gap-1 hover:text-foreground",
                  sort?.key === column.key && "text-foreground"
                )}
              >
                {column.label}
                {sort?.key === column.key ? (
                  sort.down ? (
                    <ArrowDown className="size-3.5" />
                  ) : (
                    <ArrowUp className="size-3.5" />
                  )
                ) : null}
              </button>
            ) : (
              column.label
            )}
          </th>
        ))}
        {trailing ? <th className="w-10" /> : null}
      </tr>
    </thead>
  )
}

export function FunnelCells({
  row,
  currency,
  bold = false,
}: {
  row: FunnelRow
  currency: string
  bold?: boolean
}) {
  return (
    <>
      {FUNNEL_COLUMNS.map((column, index) => (
        <td
          key={column.key}
          className={cn(CELL, edge(index), (bold || column.strong) && "font-bold")}
        >
          {formatFunnel(row, column.key, currency)}
        </td>
      ))}
    </>
  )
}

// The first cell of a row: stays in place while the numbers scroll sideways.
export function FunnelFirstCell({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <td className={cn("sticky start-0 z-10 bg-card px-3.5 py-2.5 group-hover:bg-muted", className)}>
      {children}
    </td>
  )
}

// A table's rows as a CSV file the browser saves (opens in Excel with Arabic intact).
export function downloadFunnelCsv(
  fileName: string,
  firstLabel: string,
  rows: Array<{ label: string; row: FunnelRow }>
) {
  const quote = (value: string | number | null) => `"${String(value ?? "").replace(/"/g, '""')}"`
  const lines = [
    [firstLabel, ...FUNNEL_COLUMNS.map((column) => column.label)].map(quote).join(","),
    ...rows.map(({ label, row }) =>
      [label, ...FUNNEL_COLUMNS.map((column) => row[column.key])].map(quote).join(",")
    ),
  ]
  const blob = new Blob(["﻿", lines.join("\n")], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}
