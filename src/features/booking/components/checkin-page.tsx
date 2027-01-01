"use client"

// بوابة التحضير: the door. Today's bookings, found by name, phone or number, and one press to
// register that the customer arrived. It does not finish the visit -- that stays with the
// booking itself, where the invoice is issued.

import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, Search, Undo2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppInput } from "@/components/app"

import {
  today,
  useBookingAccess,
  useBookingError,
  useBookingFormat,
  useLoad,
} from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import { BookingPage, Empty, LoadFailed, Loading, StatusPill } from "./shell"
import { FIELD, MUTED, PANEL, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./styles"

export function BookingCheckInPage() {
  const t = useTranslations("booking.checkin")
  const explain = useBookingError()
  const format = useBookingFormat()
  const { canManage } = useBookingAccess()
  const [turn, setTurn] = useState(0)
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const day = today()
  const loaded = useLoad(
    () => bookingService.bookings({ from: day, to: day, status: "all" }),
    [day, turn]
  )

  const open = useMemo(
    () =>
      (loaded.data ?? [])
        .filter((booking) => booking.status !== "cancelled")
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [loaded.data]
  )
  const needle = search.trim().toLowerCase()
  const shown = open.filter(
    (booking) =>
      !needle ||
      booking.customerName.toLowerCase().includes(needle) ||
      (booking.customerPhone ?? "").includes(needle) ||
      String(booking.number) === needle.replace("#", "")
  )
  const arrived = open.filter(
    (booking) => booking.checkedInAt || booking.status === "completed"
  ).length

  const mark = async (id: string, next: boolean) => {
    setBusy(id)
    try {
      await bookingService.checkIn(id, next)
      setTurn((now) => now + 1)
      toast.success(t(next ? "marked" : "unmarked"))
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <BookingPage title={t("title")} subtitle={`${format.day(day)} · ${t("subtitle")}`}>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#98a2b3]" />
          <AppInput
            autoFocus
            className={cn(FIELD, "h-12 ps-9 text-[15px]")}
            placeholder={t("search")}
            aria-label={t("search")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <p
          className={cn(
            PANEL,
            "flex h-12 items-center gap-2 px-4 text-[13.5px] font-bold text-[#0b1738]"
          )}
        >
          <span className="text-[18px] text-[#137a41]">{format.number(arrived)}</span>
          <span className={MUTED}>{t("of", { total: format.number(open.length) })}</span>
        </p>
      </div>
      <div className={cn(PANEL, "overflow-hidden")}>
        {loaded.failed ? (
          <LoadFailed onRetry={loaded.reload} />
        ) : loaded.data === null ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Empty title={t(open.length === 0 ? "emptyTitle" : "noMatch")}>{t("emptyHint")}</Empty>
        ) : (
          <ul className="divide-y divide-[#eef1f6]">
            {shown.map((booking) => {
              const here = Boolean(booking.checkedInAt) || booking.status === "completed"
              const openNow = booking.status === "pending" || booking.status === "confirmed"
              return (
                <li
                  key={booking.id}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-3",
                    here && "bg-[#f3fbf6]"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-4">
                    <span className="w-[74px] shrink-0 text-[15px] font-extrabold text-[#0b1738]">
                      {format.time(booking.startsAt)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[14.5px] font-bold text-[#0b1738]">
                        {booking.customerName}
                        <span className={cn("ms-2 text-[12px] font-normal", MUTED)}>
                          #{booking.number}
                        </span>
                      </span>
                      <span className={cn("block truncate text-[12.5px]", MUTED)}>
                        {booking.serviceName} · {booking.providerName}
                        {booking.customerPhone ? ` · ${booking.customerPhone}` : ""}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={booking.status} />
                    {here ? (
                      <span className="inline-flex items-center gap-1 text-[13px] font-bold text-[#137a41]">
                        <Check className="size-4" />
                        {booking.checkedInAt
                          ? t("arrivedAt", { time: format.time(booking.checkedInAt) })
                          : t("arrived")}
                      </span>
                    ) : null}
                    {canManage && openNow ? (
                      booking.checkedInAt ? (
                        <button
                          type="button"
                          className={cn(SECONDARY_BUTTON, "h-10")}
                          disabled={busy === booking.id}
                          onClick={() => mark(booking.id, false)}
                        >
                          <Undo2 className="size-4" />
                          {t("undo")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={cn(PRIMARY_BUTTON, "h-10")}
                          disabled={busy === booking.id}
                          onClick={() => mark(booking.id, true)}
                        >
                          {busy === booking.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Check className="size-4" />
                          )}
                          {t("mark")}
                        </button>
                      )
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </BookingPage>
  )
}
