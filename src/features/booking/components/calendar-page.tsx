"use client"

// The calendar, as a day or as a week.
//
// A day is a column per provider; a week is a column per day (for everyone, or for one provider).
// Either way a column shows the working periods in white, the rest of the day shaded, time off
// hatched, and each booking drawn where it sits -- bookings that overlap stand side by side.
// Pressing a free spot starts a booking there, at the time that was pressed. An open booking can
// be dragged to another time, another provider (in a day) or another day (in a week): it is moved
// only if the time is free, and the move can be taken back. Today has a line where "now" is.

import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import {
  addDays,
  clockOf,
  dayOf,
  instantAt,
  minuteOfDay,
  today,
  useBookingAccess,
  useBookingError,
  useBookingFormat,
  useLoad,
  weekdayOf,
} from "../hooks/use-booking"
import { useBookingBoard } from "../hooks/use-booking-board"
import { bookingService } from "../services/booking.service"
import type { Booking } from "../types/booking.types"
import { BookingPage, Choice, DateField, Empty, LoadFailed, Loading } from "./shell"
import { ICON_BUTTON, MUTED, PANEL, PRIMARY_BUTTON, SECONDARY_BUTTON, STATUS_TINT } from "./styles"

const PIXELS_PER_MINUTE = 1.25
const DAY_MINUTES = 24 * 60
const SNAP_MINUTES = 15
const EVERYONE = "all"

type View = "day" | "week" | "month"
interface Stretch {
  from: number
  to: number
}
// One column of the page: a provider on the day shown, or a day of the week shown.
interface Column {
  key: string
  title: string
  sub: string
  date: string
  // Whose column it is; null for a day of everyone's week.
  providerId: string | null
  open: Stretch[]
  off: Array<Stretch & { id: string }>
  bookings: Booking[]
}

const lengthOf = (booking: Booking) =>
  (new Date(booking.endsAt).getTime() - new Date(booking.startsAt).getTime()) / 60_000

// Where each of a column's bookings is drawn across it: bookings that overlap in time (a group
// session, one taken outside the free times, two providers' bookings in a week's day) stand side
// by side instead of one hiding the other. Each gets the first lane that is free, and a group of
// overlapping bookings shares the column between as many lanes as it needed.
function lanesOf(bookings: Booking[]) {
  const placed = new Map<string, { lane: number; of: number }>()
  const sorted = [...bookings].sort(
    (a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)
  )
  let group: Booking[] = []
  let groupEnd = 0
  let busyUntil: number[] = []
  const close = () => {
    for (const booking of group) {
      const entry = placed.get(booking.id)
      if (entry) entry.of = busyUntil.length
    }
    group = []
    busyUntil = []
  }
  for (const booking of sorted) {
    const start = new Date(booking.startsAt).getTime()
    const end = new Date(booking.endsAt).getTime()
    if (group.length > 0 && start >= groupEnd) close()
    let lane = busyUntil.findIndex((until) => until <= start)
    if (lane === -1) lane = busyUntil.length
    busyUntil[lane] = end
    placed.set(booking.id, { lane, of: 1 })
    group.push(booking)
    groupEnd = Math.max(groupEnd, end)
  }
  close()
  return placed
}

// Several working periods as the stretches they cover together (two providers' hours in a day
// of everyone's week).
function joined(periods: Stretch[]): Stretch[] {
  const merged: Stretch[] = []
  for (const period of [...periods].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1]
    if (last && period.from <= last.to) last.to = Math.max(last.to, period.to)
    else merged.push({ ...period })
  }
  return merged
}

export function BookingCalendarPage() {
  const t = useTranslations("booking.calendar")
  const format = useBookingFormat()
  const errorText = useBookingError()
  const { canManage } = useBookingAccess()
  const board = useBookingBoard()
  const [view, setView] = useState<View>("day")
  const [date, setDate] = useState(today())
  const [who, setWho] = useState(EVERYONE)

  // The days on the page: the one day, or its week from Sunday to Saturday.
  const days = useMemo(() => {
    if (view === "day") return [date]
    if (view === "month") {
      // Whole weeks, from the Sunday on or before the 1st to the Saturday on or after the last.
      const firstOfMonth = `${date.slice(0, 7)}-01`
      const next = new Date(`${firstOfMonth}T00:00:00.000Z`)
      next.setUTCMonth(next.getUTCMonth() + 1)
      const lastOfMonth = addDays(next.toISOString().slice(0, 10), -1)
      const start = addDays(firstOfMonth, -weekdayOf(firstOfMonth))
      const end = addDays(lastOfMonth, 6 - weekdayOf(lastOfMonth))
      const list: string[] = []
      for (let day = start; day <= end; day = addDays(day, 1)) list.push(day)
      return list
    }
    const first = addDays(date, -weekdayOf(date))
    return Array.from({ length: 7 }, (_, index) => addDays(first, index))
  }, [view, date])
  const from = days[0]
  const to = days[days.length - 1]
  const loaded = useLoad(
    () =>
      Promise.all([bookingService.bookings({ from, to }), bookingService.timeOff()]).then(
        ([bookings, timeOff]) => ({ bookings, timeOff, from, to })
      ),
    [from, to, board.version]
  )

  const bookings = useMemo(
    () => (loaded.data?.bookings ?? []).filter((booking) => booking.status !== "cancelled"),
    [loaded.data]
  )
  // Everyone who works, and anyone switched off who still has a booking on the page: a booking
  // is never left without a column to be seen in.
  const providers = useMemo(
    () =>
      board.providers.filter(
        (provider) =>
          provider.isActive || bookings.some((booking) => booking.providerId === provider.id)
      ),
    [board.providers, bookings]
  )
  const chosen = who === EVERYONE ? null : (providers.find((entry) => entry.id === who) ?? null)

  // Where "now" is on today's column, moved along every minute.
  const [nowMinute, setNowMinute] = useState(() => minuteOfDay(new Date().toISOString()))
  useEffect(() => {
    const timer = setInterval(() => setNowMinute(minuteOfDay(new Date().toISOString())), 60_000)
    return () => clearInterval(timer)
  }, [])

  const columns = useMemo<Column[]>(() => {
    const timeOff = loaded.data?.timeOff ?? []
    // The parts of a day someone is off, as minutes of that day. `providerId` null: only what
    // closes the whole business.
    const offOn = (day: string, providerId: string | null) =>
      timeOff
        .filter(
          (entry) =>
            entry.providerId === null || (providerId !== null && entry.providerId === providerId)
        )
        .map((entry) => {
          const startDay = dayOf(entry.startsAt)
          const endDay = dayOf(new Date(new Date(entry.endsAt).getTime() - 1))
          if (startDay > day || endDay < day) return null
          return {
            id: `${entry.id}:${day}`,
            from: startDay < day ? 0 : minuteOfDay(entry.startsAt),
            to: endDay > day ? DAY_MINUTES : minuteOfDay(entry.endsAt) || DAY_MINUTES,
          }
        })
        .filter((entry): entry is Stretch & { id: string } => entry !== null)
    const hoursOn = (day: string, people: typeof providers) =>
      joined(
        people.flatMap((provider) =>
          provider.hours
            .filter((entry) => entry.weekday === weekdayOf(day))
            .map((entry) => ({ from: entry.startMinute, to: entry.endMinute }))
        )
      )
    if (view === "day") {
      return providers.map((provider) => {
        const own = bookings.filter((booking) => booking.providerId === provider.id)
        return {
          key: provider.id,
          title: provider.name,
          sub: t("count", { count: own.length }),
          date,
          providerId: provider.id,
          open: hoursOn(date, [provider]),
          off: offOn(date, provider.id),
          bookings: own,
        }
      })
    }
    return days.map((day) => {
      const own = bookings.filter(
        (booking) =>
          dayOf(booking.startsAt) === day && (!chosen || booking.providerId === chosen.id)
      )
      return {
        key: day,
        title: `${format.weekday(weekdayOf(day), "short")} ${Number(day.slice(8))}`,
        sub: t("count", { count: own.length }),
        date: day,
        providerId: chosen?.id ?? null,
        open: hoursOn(day, chosen ? [chosen] : providers.filter((entry) => entry.isActive)),
        off: offOn(day, chosen?.id ?? null),
        bookings: own,
      }
    })
  }, [view, days, date, providers, chosen, bookings, loaded.data, format, t])

  // The part of the day drawn: from the first working minute to the last, widened to hold any
  // booking outside them, on whole hours.
  const [first, last] = useMemo(() => {
    const starts: number[] = []
    const ends: number[] = []
    for (const column of columns) {
      for (const period of column.open) {
        starts.push(period.from)
        ends.push(period.to)
      }
      for (const booking of column.bookings) {
        const start = minuteOfDay(booking.startsAt)
        starts.push(start)
        ends.push(start + lengthOf(booking))
      }
    }
    if (starts.length === 0) return [9 * 60, 18 * 60]
    return [
      Math.floor(Math.min(...starts) / 60) * 60,
      Math.min(DAY_MINUTES, Math.ceil(Math.max(...ends) / 60) * 60),
    ]
  }, [columns])
  const height = (last - first) * PIXELS_PER_MINUTE
  const top = (minute: number) => (minute - first) * PIXELS_PER_MINUTE
  const hours = Array.from({ length: (last - first) / 60 }, (_, index) => first + index * 60)

  // ---- Dragging a booking to another time ----

  // The booking in hand, and how far down it the hand took hold (so it lands where it is put,
  // not where its top would be).
  const dragged = useRef<{ booking: Booking; grab: number } | null>(null)
  const [held, setHeld] = useState<Booking | null>(null)
  const [target, setTarget] = useState<{ key: string; minute: number } | null>(null)
  const [moving, setMoving] = useState(false)
  // The minute of the day under the hand, in a column, to the quarter hour.
  const minuteAt = (event: React.DragEvent<HTMLDivElement>, length: number) => {
    const raw =
      first +
      (event.clientY - event.currentTarget.getBoundingClientRect().top) / PIXELS_PER_MINUTE -
      (dragged.current?.grab ?? 0)
    const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES
    return Math.min(Math.max(first, snapped), Math.max(first, DAY_MINUTES - length))
  }
  const move = async (booking: Booking, column: Column, minute: number) => {
    const startsAt = instantAt(column.date, clockOf(minute))
    // A day's column is a provider's; a week's day keeps the provider the booking has.
    const providerId = view === "day" ? column.providerId : null
    if (startsAt === booking.startsAt && (!providerId || providerId === booking.providerId)) return
    setMoving(true)
    try {
      await bookingService.reschedule(booking.id, { startsAt, providerId, force: false })
      loaded.reload()
      toast.success(
        t("moved", {
          name: booking.customerName,
          day: format.day(column.date),
          time: format.time(startsAt),
        }),
        {
          // Put back where it was, whatever has been booked there since.
          action: {
            label: t("undo"),
            onClick: () => {
              void bookingService
                .reschedule(booking.id, {
                  startsAt: booking.startsAt,
                  providerId: booking.providerId,
                  force: true,
                })
                .then(() => loaded.reload())
                .catch((error: unknown) => toast.error(errorText(error)))
            },
          },
        }
      )
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setMoving(false)
    }
  }

  const step = view === "day" ? 1 : 7
  // A month back or forward lands on the 1st, so a short month is never skipped.
  const shifted = (months: number) => {
    const moved = new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`)
    moved.setUTCMonth(moved.getUTCMonth() + months)
    return moved.toISOString().slice(0, 10)
  }
  const monthName = new Intl.DateTimeFormat(
    format.locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB",
    { month: "long", year: "numeric", timeZone: "UTC" }
  ).format(new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`))
  const stale = loaded.loading && (loaded.data?.from !== from || loaded.data?.to !== to)

  return (
    <BookingPage
      title={t("title")}
      subtitle={
        view === "day"
          ? format.day(date)
          : view === "month"
            ? monthName
            : `${format.day(from, "short")} – ${format.day(to, "short")}`
      }
      actions={
        <>
          <div className="flex h-10 items-center rounded-[10px] border border-[#e1e7f0] bg-white p-0.5">
            {(["day", "week", "month"] as const).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={view === entry}
                onClick={() => setView(entry)}
                className={cn(
                  "h-full rounded-[8px] px-3 text-[13px] font-semibold transition",
                  view === entry ? "bg-[#6d28d9] text-white" : "text-[#3b4a66] hover:bg-[#f7f9fc]"
                )}
              >
                {t(`view.${entry}`)}
              </button>
            ))}
          </div>
          {view === "week" && providers.length > 1 ? (
            <Choice
              value={chosen ? chosen.id : EVERYONE}
              onChange={setWho}
              ariaLabel={t("whose")}
              className="w-[170px]"
              options={[
                { value: EVERYONE, label: t("everyone") },
                ...providers.map((entry) => ({ value: entry.id, label: entry.name })),
              ]}
            />
          ) : null}
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label={t(
              view === "day" ? "previous" : view === "month" ? "previousMonth" : "previousWeek"
            )}
            onClick={() => setDate(view === "month" ? shifted(-1) : addDays(date, -step))}
          >
            <ChevronRight className="size-4 rtl:rotate-0 ltr:rotate-180" />
          </button>
          <DateField value={date} onChange={setDate} ariaLabel={t("date")} className="w-[172px]" />
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label={t(view === "day" ? "next" : view === "month" ? "nextMonth" : "nextWeek")}
            onClick={() => setDate(view === "month" ? shifted(1) : addDays(date, step))}
          >
            <ChevronLeft className="size-4 rtl:rotate-0 ltr:rotate-180" />
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={days.includes(today())}
            onClick={() => setDate(today())}
          >
            {t("today")}
          </button>
          {canManage && board.services.length > 0 ? (
            <button
              type="button"
              className={PRIMARY_BUTTON}
              onClick={() => board.openNew({ date })}
            >
              <Plus className="size-4" />
              {t("newBooking")}
            </button>
          ) : null}
        </>
      }
    >
      {board.failed || loaded.failed ? (
        <LoadFailed
          onRetry={() => {
            board.reload()
            loaded.reload()
          }}
        />
      ) : !board.ready || loaded.data === null ? (
        <Loading />
      ) : providers.length === 0 ? (
        <div className={PANEL}>
          <Empty title={t("noProvidersTitle")}>{t("noProvidersHint")}</Empty>
        </div>
      ) : view === "month" ? (
        // The month at a glance: each day with how many bookings it has and its first few. A
        // day opens in the day view.
        <div
          className={cn(
            PANEL,
            "overflow-hidden transition-opacity",
            stale ? "pointer-events-none opacity-50" : null
          )}
        >
          <div className="grid grid-cols-7 border-b border-[#e4e9f2] bg-[#f7f9fc]">
            {[0, 1, 2, 3, 4, 5, 6].map((weekday) => (
              <p
                key={weekday}
                className="px-2 py-2 text-center text-[12px] font-bold text-[#52607a]"
              >
                {format.weekday(weekday, "short")}
              </p>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day) => {
              const ofDay = bookings
                .filter((booking) => dayOf(booking.startsAt) === day)
                .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
              const outside = day.slice(0, 7) !== date.slice(0, 7)
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    setDate(day)
                    setView("day")
                  }}
                  className={cn(
                    "flex min-h-[104px] flex-col gap-1 border-b border-s border-[#eef1f6] p-1.5 text-start transition hover:bg-[#faf8ff]",
                    outside && "bg-[#fafbfd]",
                    day === today() && "bg-[#f1ebff]"
                  )}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        "text-[12.5px] font-bold tabular-nums",
                        outside ? "text-[#a3b0c6]" : "text-[#0b1738]"
                      )}
                    >
                      {Number(day.slice(8))}
                    </span>
                    {ofDay.length > 0 ? (
                      <span className="rounded-full bg-[#6d28d9] px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                        {ofDay.length}
                      </span>
                    ) : null}
                  </span>
                  {ofDay.slice(0, 3).map((booking) => (
                    <span
                      key={booking.id}
                      className="hidden truncate rounded-[6px] bg-white px-1.5 py-0.5 text-[11px] text-[#3b4a66] shadow-[0_0_0_1px_#e4e9f2] sm:block"
                    >
                      {format.time(booking.startsAt)} · {booking.customerName}
                    </span>
                  ))}
                  {ofDay.length > 3 ? (
                    <span className="hidden text-[10.5px] font-semibold text-[#6d28d9] sm:block">
                      {t("more", { count: ofDay.length - 3 })}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <>
          {/* Faded while another day is on its way, so its bookings are not taken for this one's. */}
          <div
            className={cn(
              PANEL,
              "overflow-x-auto transition-opacity",
              stale || moving ? "pointer-events-none opacity-50" : null
            )}
          >
            <div
              className="grid"
              style={{
                gridTemplateColumns: `64px repeat(${columns.length}, minmax(${view === "day" ? 170 : 128}px, 1fr))`,
                minWidth: 64 + columns.length * (view === "day" ? 170 : 128),
              }}
            >
              <div className="sticky top-0 z-30 border-b border-[#e4e9f2] bg-[#f7f9fc]" />
              {columns.map((column) => (
                <div
                  key={column.key}
                  className={cn(
                    "sticky top-0 z-30 border-s border-b border-[#e4e9f2] bg-[#f7f9fc] px-3 py-2.5",
                    view === "week" && column.date === today() && "bg-[#f1ebff]"
                  )}
                >
                  {view === "week" ? (
                    // A day of the week opens as a day.
                    <button
                      type="button"
                      className="truncate text-[13.5px] font-bold text-[#0b1738] hover:text-[#6d28d9]"
                      onClick={() => {
                        setDate(column.date)
                        setView("day")
                      }}
                    >
                      {column.title}
                    </button>
                  ) : (
                    <p className="truncate text-[13.5px] font-bold text-[#0b1738]">
                      {column.title}
                    </p>
                  )}
                  <p className={cn("text-[11.5px]", MUTED)}>{column.sub}</p>
                </div>
              ))}

              <div className="relative" style={{ height }}>
                {hours.map((minute) => (
                  <span
                    key={minute}
                    className="absolute start-0 w-full -translate-y-1/2 px-2 text-[11px] text-[#98a2b3]"
                    style={{ top: top(minute) }}
                  >
                    {minute === first ? "" : format.clock(minute)}
                  </span>
                ))}
              </div>
              {columns.map((column) => {
                const lanes = lanesOf(column.bookings)
                return (
                  <div
                    key={column.key}
                    className="relative border-s border-[#e4e9f2] bg-[#f4f6fa]"
                    style={{ height }}
                    onDragOver={(event) => {
                      if (!dragged.current) return
                      event.preventDefault()
                      const minute = minuteAt(event, lengthOf(dragged.current.booking))
                      if (target?.key !== column.key || target.minute !== minute) {
                        setTarget({ key: column.key, minute })
                      }
                    }}
                    onDrop={(event) => {
                      const inHand = dragged.current
                      if (!inHand) return
                      event.preventDefault()
                      const minute = minuteAt(event, lengthOf(inHand.booking))
                      dragged.current = null
                      setHeld(null)
                      setTarget(null)
                      void move(inHand.booking, column, minute)
                    }}
                  >
                    {column.open.map((period) => {
                      const from = Math.max(first, period.from)
                      const until = Math.min(last, period.to)
                      if (until <= from) return null
                      return (
                        <button
                          key={`${period.from}-${period.to}`}
                          type="button"
                          disabled={!canManage}
                          aria-label={t("bookWith", { name: column.title })}
                          title={canManage ? t("bookWith", { name: column.title }) : undefined}
                          onClick={(event) => {
                            // The time that was pressed, to the quarter hour before it.
                            const pressed =
                              from +
                              (event.clientY - event.currentTarget.getBoundingClientRect().top) /
                                PIXELS_PER_MINUTE
                            const minute = Math.max(
                              from,
                              Math.floor(pressed / SNAP_MINUTES) * SNAP_MINUTES
                            )
                            board.openNew({
                              date: column.date,
                              providerId: column.providerId ?? undefined,
                              time: clockOf(minute),
                            })
                          }}
                          className="absolute inset-x-0 bg-white transition enabled:hover:bg-[#faf8ff]"
                          style={{ top: top(from), height: (until - from) * PIXELS_PER_MINUTE }}
                        />
                      )
                    })}
                    {hours.map((minute) => (
                      <span
                        key={minute}
                        className="pointer-events-none absolute inset-x-0 border-t border-[#eef1f6]"
                        style={{ top: top(minute) }}
                      />
                    ))}
                    {column.off.map((off) => {
                      const from = Math.max(first, off.from)
                      const until = Math.min(last, off.to)
                      if (until <= from) return null
                      return (
                        <span
                          key={off.id}
                          className="pointer-events-none absolute inset-x-0 flex items-start justify-center bg-[repeating-linear-gradient(135deg,#eef1f6_0_8px,#f7f9fc_8px_16px)] pt-1 text-[11px] font-semibold text-[#667085]"
                          style={{ top: top(from), height: (until - from) * PIXELS_PER_MINUTE }}
                        >
                          {t("off")}
                        </span>
                      )
                    })}
                    {column.date === today() && nowMinute > first && nowMinute < last ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-[#e11d48]"
                        style={{ top: top(nowMinute) }}
                      />
                    ) : null}
                    {/* Where the booking in hand would land. */}
                    {held && target?.key === column.key ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-1 z-20 rounded-[8px] border-2 border-dashed border-[#6d28d9] bg-[#6d28d9]/10 px-2 pt-0.5 text-[11.5px] font-bold text-[#5b21b6]"
                        style={{
                          top: top(target.minute),
                          height: Math.max(22, lengthOf(held) * PIXELS_PER_MINUTE),
                        }}
                      >
                        {format.clock(target.minute)}
                      </span>
                    ) : null}
                    {column.bookings.map((booking) => {
                      const start = minuteOfDay(booking.startsAt)
                      const { lane, of } = lanes.get(booking.id) ?? { lane: 0, of: 1 }
                      const length = lengthOf(booking)
                      // Only a booking still to be attended can be moved by hand.
                      const movable =
                        canManage &&
                        (booking.status === "pending" || booking.status === "confirmed")
                      return (
                        <button
                          key={booking.id}
                          type="button"
                          draggable={movable}
                          onDragStart={(event) => {
                            dragged.current = {
                              booking,
                              grab:
                                (event.clientY - event.currentTarget.getBoundingClientRect().top) /
                                PIXELS_PER_MINUTE,
                            }
                            // A moment later: a browser drops a drag whose own element
                            // changes while the drag is starting.
                            setTimeout(() => setHeld(booking), 0)
                            event.dataTransfer.effectAllowed = "move"
                            event.dataTransfer.setData("text/plain", booking.id)
                          }}
                          onDragEnd={() => {
                            dragged.current = null
                            setHeld(null)
                            setTarget(null)
                          }}
                          onClick={() => board.openDetails(booking)}
                          title={movable ? t("dragHint") : undefined}
                          className={cn(
                            "absolute z-10 overflow-hidden rounded-[8px] border-s-4 px-2 py-1 text-start shadow-sm transition hover:brightness-95",
                            movable && "cursor-grab active:cursor-grabbing",
                            // The one in hand lets what is under it take the drop.
                            held?.id === booking.id && "opacity-40",
                            held && held.id !== booking.id && "pointer-events-none",
                            STATUS_TINT[booking.status]
                          )}
                          style={{
                            insetInlineStart: `calc(${(lane / of) * 100}% + 3px)`,
                            width: `calc(${100 / of}% - 6px)`,
                            top: top(start) + 1,
                            height: Math.max(26, length * PIXELS_PER_MINUTE - 2),
                            borderInlineStartColor: booking.serviceColor ?? "#6d28d9",
                          }}
                        >
                          <span className="block truncate text-[12.5px] font-bold">
                            {booking.customerName}
                          </span>
                          {length >= 40 ? (
                            <span className="block truncate text-[11.5px] opacity-80">
                              {format.time(booking.startsAt)} ·{" "}
                              {view === "week" && !chosen
                                ? booking.providerName
                                : booking.serviceName}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
          {canManage ? <p className={cn("text-[12px]", MUTED)}>{t("dragNote")}</p> : null}
        </>
      )}
      {board.windows}
    </BookingPage>
  )
}
