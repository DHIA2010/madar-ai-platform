"use client"

// Every booking in a period, to find one by customer, phone, number, state or provider.

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Download, Plus, Search } from "lucide-react"

import { cn } from "@/lib/utils"

import { AppInput } from "@/components/app"

import {
  addDays,
  dayOf,
  today,
  useBookingAccess,
  useBookingFormat,
  useLoad,
} from "../hooks/use-booking"
import { useBookingBoard } from "../hooks/use-booking-board"
import { bookingService } from "../services/booking.service"
import { type Booking, BOOKING_STATUSES, type BookingStatus } from "../types/booking.types"
import { BookingPage, Choice, DateField, Empty, LoadFailed, Loading, StatusPill } from "./shell"
import { FIELD, MUTED, PANEL, PRIMARY_BUTTON, SECONDARY_BUTTON, TD, TH } from "./styles"

// The tabs over the list: every state, plus the bookings still to come and the ones whose
// customer asked to cancel.
type Tab = BookingStatus | "all" | "upcoming" | "cancelRequest"
const inTab = (booking: Booking, tab: Tab, now: number) =>
  tab === "all"
    ? true
    : tab === "upcoming"
      ? (booking.status === "pending" || booking.status === "confirmed") &&
        new Date(booking.startsAt).getTime() > now
      : tab === "cancelRequest"
        ? booking.cancelRequest === "requested" &&
          (booking.status === "pending" || booking.status === "confirmed")
        : booking.status === tab

// A cell for a spreadsheet: quoted, and never read as a formula.
const cell = (value: string | number) => {
  const text = String(value ?? "")
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
}

export function BookingListPage() {
  const t = useTranslations("booking.list")
  const status = useTranslations("booking.status")
  const format = useBookingFormat()
  const { canManage } = useBookingAccess()
  const board = useBookingBoard()
  const [from, setFrom] = useState(addDays(today(), -7))
  const [to, setTo] = useState(addDays(today(), 30))
  const [tab, setTab] = useState<Tab>("all")
  // "Upcoming" is measured from when the list was opened.
  const [now] = useState(() => Date.now())
  const [providerId, setProviderId] = useState("all")
  const [search, setSearch] = useState("")
  const [needle, setNeedle] = useState("")

  const bookings = useLoad(
    () =>
      bookingService.bookings({
        from,
        to,
        status: "all",
        providerId: providerId === "all" ? undefined : providerId,
        search: needle || undefined,
      }),
    [from, to, providerId, needle, board.version]
  )
  // Every tab with how many bookings it holds, and the ones on show.
  const tabs = useMemo(() => {
    const all = bookings.data ?? []
    const keys: Tab[] = ["all", "upcoming", "cancelRequest", ...BOOKING_STATUSES]
    return keys.map((key) => ({
      key,
      count: all.filter((booking) => inTab(booking, key, now)).length,
    }))
  }, [bookings.data, now])
  const shown = useMemo(
    () => (bookings.data ?? []).filter((booking) => inTab(booking, tab, now)),
    [bookings.data, tab, now]
  )

  // The bookings on show as a file Excel opens (with Arabic read correctly).
  const download = () => {
    const header = [
      t("columns.number"),
      t("columns.when"),
      t("columns.customer"),
      t("phone"),
      t("columns.service"),
      t("columns.provider"),
      t("columns.price"),
      t("paid"),
      t("columns.status"),
    ]
    const lines = shown.map((booking) =>
      [
        booking.number,
        `${dayOf(booking.startsAt)} ${format.time(booking.startsAt)}`,
        booking.customerName,
        booking.customerPhone ?? "",
        booking.serviceName,
        booking.providerName,
        booking.price,
        booking.paymentStatus === "paid" ? t("paid") : "",
        status(booking.status),
      ]
        .map(cell)
        .join(",")
    )
    const file = new Blob(["\uFEFF" + [header.map(cell).join(","), ...lines].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(file)
    link.download = `bookings-${from}-${to}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        <>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={shown.length === 0}
            onClick={download}
          >
            <Download className="size-4" />
            {t("export")}
          </button>
          {canManage && board.services.length > 0 ? (
            <button type="button" className={PRIMARY_BUTTON} onClick={() => board.openNew()}>
              <Plus className="size-4" />
              {t("newBooking")}
            </button>
          ) : null}
        </>
      }
    >
      <div className={cn(PANEL, "p-4")}>
        <div role="tablist" aria-label={t("status")} className="mb-3 flex gap-1.5 overflow-x-auto">
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={tab === entry.key}
              onClick={() => setTab(entry.key)}
              className={cn(
                "flex h-9 shrink-0 items-center gap-2 rounded-full border px-3 text-[12.5px] font-semibold whitespace-nowrap transition",
                tab === entry.key
                  ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                  : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
              )}
            >
              {entry.key === "all" || entry.key === "upcoming" || entry.key === "cancelRequest"
                ? t(`tabs.${entry.key}`)
                : status(entry.key)}
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11px] tabular-nums",
                  tab === entry.key ? "bg-white/20" : "bg-[#f1f4f9] text-[#52607a]",
                  entry.key === "cancelRequest" &&
                    entry.count > 0 &&
                    tab !== entry.key &&
                    "bg-[#fef0c7] text-[#93370d]"
                )}
              >
                {entry.count}
              </span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <form
            className="relative"
            onSubmit={(event) => {
              event.preventDefault()
              setNeedle(search.trim())
            }}
          >
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#98a2b3]" />
            <AppInput
              className={cn(FIELD, "ps-9")}
              placeholder={t("search")}
              aria-label={t("search")}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                if (!event.target.value) setNeedle("")
              }}
              onBlur={() => setNeedle(search.trim())}
            />
          </form>
          <Choice
            value={providerId}
            onChange={setProviderId}
            ariaLabel={t("provider")}
            options={[
              { value: "all", label: t("allProviders") },
              ...board.providers.map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
          <DateField
            value={from}
            ariaLabel={t("from")}
            onChange={(next) => {
              setFrom(next)
              if (next > to) setTo(next)
            }}
          />
          <DateField
            value={to}
            ariaLabel={t("to")}
            onChange={(next) => {
              setTo(next)
              if (next < from) setFrom(next)
            }}
          />
        </div>
      </div>

      {needle ? <p className={cn("text-[12.5px]", MUTED)}>{t("searchAll")}</p> : null}
      <div className={cn(PANEL, "overflow-hidden")}>
        {bookings.failed ? (
          <LoadFailed onRetry={bookings.reload} />
        ) : bookings.data === null ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty title={t("emptyTitle")}>{t("emptyHint")}</Empty>
        ) : (
          // Faded while the answer to a new filter is on its way.
          <div
            className={cn("overflow-x-auto transition-opacity", bookings.loading && "opacity-50")}
          >
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>{t("columns.number")}</th>
                  <th className={TH}>{t("columns.when")}</th>
                  <th className={TH}>{t("columns.customer")}</th>
                  <th className={TH}>{t("columns.service")}</th>
                  <th className={TH}>{t("columns.provider")}</th>
                  <th className={TH}>{t("columns.price")}</th>
                  <th className={TH}>{t("columns.status")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((booking) => (
                  <tr
                    key={booking.id}
                    tabIndex={0}
                    onClick={() => board.openDetails(booking)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") board.openDetails(booking)
                    }}
                    className="cursor-pointer border-b border-[#eef1f6] transition hover:bg-[#f7f9fc] focus:bg-[#f7f9fc] focus:outline-none"
                  >
                    <td className={cn(TD, "tabular-nums")}>#{booking.number}</td>
                    <td className={TD}>
                      <span className="block font-semibold">
                        {format.day(dayOf(booking.startsAt), "short")}
                      </span>
                      <span className={cn("block text-[12.5px]", MUTED)}>
                        {format.time(booking.startsAt)}
                      </span>
                    </td>
                    <td className={TD}>
                      <span className="block font-semibold">{booking.customerName}</span>
                      {booking.customerPhone ? (
                        <span className={cn("block text-[12.5px]", MUTED)} dir="ltr">
                          {booking.customerPhone}
                        </span>
                      ) : null}
                    </td>
                    <td className={TD}>{booking.serviceName}</td>
                    <td className={TD}>{booking.providerName}</td>
                    <td className={cn(TD, "whitespace-nowrap")}>
                      {format.money(booking.price)}
                      {booking.paymentStatus === "paid" ? (
                        <span className="ms-2 rounded-full bg-[#e7f8ee] px-2 py-0.5 text-[11px] font-bold text-[#137a41]">
                          {t("paid")}
                        </span>
                      ) : null}
                    </td>
                    <td className={TD}>
                      <StatusPill status={booking.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {board.windows}
    </BookingPage>
  )
}
