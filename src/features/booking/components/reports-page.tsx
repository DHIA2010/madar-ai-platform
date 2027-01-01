"use client"

// تقارير الحجوزات: what a period came to -- its figures, then the same bookings seen by
// service, by staff member (with commissions), by customer, by offer and coupon, and by the way
// they were paid. Each table can be taken out as a file Excel opens.

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Download } from "lucide-react"

import { cn } from "@/lib/utils"

import { today, useBookingFormat, useLoad } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { Booking } from "../types/booking.types"
import { BookingPage, DateField, Empty, LoadFailed, Loading } from "./shell"
import { MUTED, PANEL, SECONDARY_BUTTON, TD, TH } from "./styles"

const TABS = ["services", "staff", "customers", "offers", "payments"] as const
type Tab = (typeof TABS)[number]

interface Line {
  name: string
  bookings: number
  income: number
  extra: number
}

const cell = (value: string | number) => {
  const text = String(value ?? "")
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
}
const round = (value: number) => Math.round(value * 100) / 100

// The bookings that count as sales: neither cancelled nor missed.
const sold = (booking: Booking) => booking.status !== "cancelled" && booking.status !== "no_show"

function grouped(
  bookings: Booking[],
  key: (booking: Booking) => string | null,
  extra: (booking: Booking) => number
) {
  const lines = new Map<string, Line>()
  for (const booking of bookings) {
    const name = key(booking)
    if (!name) continue
    const line = lines.get(name) ?? { name, bookings: 0, income: 0, extra: 0 }
    line.bookings += 1
    line.income += booking.price
    line.extra += extra(booking)
    lines.set(name, line)
  }
  return [...lines.values()]
    .map((line) => ({ ...line, income: round(line.income), extra: round(line.extra) }))
    .sort((a, b) => b.income - a.income)
}

export function BookingReportsPage() {
  const t = useTranslations("booking.reports")
  const format = useBookingFormat()
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`)
  const [to, setTo] = useState(today())
  const [tab, setTab] = useState<Tab>("services")
  const loaded = useLoad(() => bookingService.bookings({ from, to, status: "all" }), [from, to])

  const figures = useMemo(() => {
    const all = loaded.data ?? []
    const live = all.filter(sold)
    const count = (status: Booking["status"]) => all.filter((one) => one.status === status).length
    return {
      bookings: all.length,
      completed: count("completed"),
      cancelled: count("cancelled"),
      noShow: count("no_show"),
      income: round(live.reduce((sum, one) => sum + one.price, 0)),
      paid: round(
        live.filter((one) => one.paymentStatus === "paid").reduce((sum, one) => sum + one.price, 0)
      ),
      online: round(live.reduce((sum, one) => sum + one.paidOnline, 0)),
      discounts: round(live.reduce((sum, one) => sum + one.discount, 0)),
    }
  }, [loaded.data])

  const lines = useMemo(() => {
    const live = (loaded.data ?? []).filter(sold)
    if (tab === "services")
      return grouped(
        live,
        (one) => one.serviceName,
        (one) => one.discount
      )
    if (tab === "staff")
      return grouped(
        live,
        (one) => one.providerName,
        (one) => one.commissionAmount
      )
    if (tab === "customers") {
      return grouped(
        live,
        (one) => one.customerPhone ?? one.customerName,
        () => 0
      ).map((line) => ({
        ...line,
        name:
          live.find((one) => (one.customerPhone ?? one.customerName) === line.name)?.customerName ??
          line.name,
      }))
    }
    if (tab === "offers") {
      return grouped(
        live.filter((one) => one.promotionName || one.couponCode),
        (one) => one.promotionName ?? one.couponCode,
        (one) => one.discount
      )
    }
    return grouped(
      live.filter((one) => one.paymentStatus === "paid"),
      (one) => (one.paidOnline > 0 ? "online" : (one.paymentMethod ?? "other")),
      () => 0
    )
  }, [loaded.data, tab])

  const extraLabel =
    tab === "staff"
      ? t("columns.commission")
      : tab === "services" || tab === "offers"
        ? t("columns.discount")
        : null
  const nameOf = (line: Line) =>
    tab === "payments"
      ? t.has(`methods.${line.name}`)
        ? t(`methods.${line.name}`)
        : line.name
      : line.name

  const download = () => {
    const header = [
      t(`tabs.${tab}`),
      t("columns.bookings"),
      t("columns.income"),
      ...(extraLabel ? [extraLabel] : []),
    ]
    const rows = lines.map((line) =>
      [nameOf(line), line.bookings, line.income, ...(extraLabel ? [line.extra] : [])]
        .map(cell)
        .join(",")
    )
    const file = new Blob(["﻿" + [header.map(cell).join(","), ...rows].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(file)
    link.download = `booking-${tab}-${from}-${to}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const cards: Array<[string, string]> = [
    [t("figures.bookings"), format.number(figures.bookings)],
    [t("figures.completed"), format.number(figures.completed)],
    [t("figures.cancelled"), format.number(figures.cancelled)],
    [t("figures.noShow"), format.number(figures.noShow)],
    [t("figures.income"), format.money(figures.income)],
    [t("figures.paid"), format.money(figures.paid)],
    [t("figures.online"), format.money(figures.online)],
    [t("figures.discounts"), format.money(figures.discounts)],
  ]

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        <>
          <DateField
            value={from}
            ariaLabel={t("from")}
            className="w-[172px]"
            onChange={(next) => {
              setFrom(next)
              if (next > to) setTo(next)
            }}
          />
          <DateField
            value={to}
            ariaLabel={t("to")}
            className="w-[172px]"
            onChange={(next) => {
              setTo(next)
              if (next < from) setFrom(next)
            }}
          />
        </>
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : loaded.data === null ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {cards.map(([label, value]) => (
              <div key={label} className={cn(PANEL, "p-4")}>
                <p className={cn("text-[12.5px] font-semibold", MUTED)}>{label}</p>
                <p className="mt-1 text-[20px] font-extrabold text-[#0b1738]">{value}</p>
              </div>
            ))}
          </div>
          <div className={cn(PANEL, "overflow-hidden")}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e9f2] p-3">
              <div role="tablist" className="flex gap-1.5 overflow-x-auto">
                {TABS.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    role="tab"
                    aria-selected={tab === entry}
                    onClick={() => setTab(entry)}
                    className={cn(
                      "h-9 shrink-0 rounded-full border px-3 text-[12.5px] font-semibold whitespace-nowrap transition",
                      tab === entry
                        ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                        : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
                    )}
                  >
                    {t(`tabs.${entry}`)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={cn(SECONDARY_BUTTON, "h-9")}
                disabled={lines.length === 0}
                onClick={download}
              >
                <Download className="size-4" />
                {t("export")}
              </button>
            </div>
            {lines.length === 0 ? (
              <Empty title={t("emptyTitle")}>{t("emptyHint")}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse">
                  <thead>
                    <tr>
                      <th className={TH}>{t(`tabs.${tab}`)}</th>
                      <th className={TH}>{t("columns.bookings")}</th>
                      <th className={TH}>{t("columns.income")}</th>
                      {extraLabel ? <th className={TH}>{extraLabel}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr key={line.name} className="border-b border-[#eef1f6]">
                        <td className={cn(TD, "font-semibold")}>{nameOf(line)}</td>
                        <td className={cn(TD, "tabular-nums")}>{format.number(line.bookings)}</td>
                        <td className={cn(TD, "whitespace-nowrap")}>{format.money(line.income)}</td>
                        {extraLabel ? (
                          <td className={cn(TD, "whitespace-nowrap")}>
                            {format.money(line.extra)}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </BookingPage>
  )
}
