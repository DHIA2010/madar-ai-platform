"use client"

// What a customer can do with a booking once it is made: put it in their calendar, find the
// place, write to the business -- and move it to another time themselves.

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { CalendarPlus, Loader2, MapPin, MessageCircle, Phone } from "lucide-react"

import { cn } from "@/lib/utils"

import { addDays, dayOf, today, useBookingFormat } from "../hooks/use-booking"
import { publicBookingService } from "../services/booking.service"
import { whatsAppNumber } from "../services/whatsapp-number"
import type { OpenDay, PublicBooking, Slot } from "../types/booking.types"
import { CARD } from "./public-kit"

const ACTION =
  "flex min-h-[52px] items-center justify-center gap-2 rounded-[14px] border border-[#dfe3ec] bg-white px-3 text-[13.5px] font-bold text-[#101828] transition hover:bg-[#f7f8fa]"

// 2026-12-25T10:00:00.000Z as a calendar wants it: 20261225T100000Z.
const stamp = (instant: string) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "")
const escapeText = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/[,;]/g, (match) => `\\${match}`)

function calendarOf(booking: PublicBooking) {
  const title = `${booking.serviceName} - ${booking.business.name}`
  const where = booking.business.address ?? ""
  const google =
    "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    `&text=${encodeURIComponent(title)}` +
    `&dates=${stamp(booking.startsAt)}/${stamp(booking.endsAt)}` +
    `&location=${encodeURIComponent(where)}`
  const file = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Booking//AR",
    "BEGIN:VEVENT",
    `UID:booking-${booking.number}-${stamp(booking.startsAt)}`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(booking.startsAt)}`,
    `DTEND:${stamp(booking.endsAt)}`,
    `SUMMARY:${escapeText(title)}`,
    where ? `LOCATION:${escapeText(where)}` : null,
    // A nudge an hour before, from the phone's own calendar.
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n")
  return { google, file: `data:text/calendar;charset=utf-8,${encodeURIComponent(file)}` }
}

// After a booking stands: the calendar, the way there, and a word with the business.
export function NextSteps({ booking }: { booking: PublicBooking }) {
  const t = useTranslations("booking.public.next")
  const calendar = calendarOf(booking)
  const whatsapp = booking.business.phone ? whatsAppNumber(booking.business.phone) : null
  // The business's own map link, or a search for its address.
  const map =
    booking.business.mapUrl ??
    (booking.business.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${booking.business.name} ${booking.business.address}`
        )}`
      : null)
  return (
    <div className={cn(CARD, "p-4")}>
      <p className="text-[14px] font-extrabold">{t("title")}</p>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <a className={ACTION} href={calendar.file} download={`booking-${booking.number}.ics`}>
          <CalendarPlus className="size-4 text-[var(--bk-accent)]" />
          {t("calendar")}
        </a>
        <a className={ACTION} href={calendar.google} target="_blank" rel="noopener noreferrer">
          <CalendarPlus className="size-4 text-[var(--bk-accent)]" />
          {t("google")}
        </a>
        {map ? (
          <a className={ACTION} href={map} target="_blank" rel="noopener noreferrer">
            <MapPin className="size-4 text-[var(--bk-accent)]" />
            {t("directions")}
          </a>
        ) : null}
        {whatsapp ? (
          <a
            className={ACTION}
            href={`https://wa.me/${whatsapp}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle className="size-4 text-[#128c4a]" />
            {t("whatsapp")}
          </a>
        ) : booking.business.phone ? (
          <a className={ACTION} href={`tel:${booking.business.phone}`}>
            <Phone className="size-4 text-[var(--bk-accent)]" />
            {t("call")}
          </a>
        ) : null}
      </div>
    </div>
  )
}

// The row of days to pick from. A day known to have no free time is shown faded, with a word
// under it, so nobody opens day after day to find it full.
export function DayStrip({
  days,
  open,
  date,
  onPick,
}: {
  days: string[]
  // What is known of each day's free times (a day not in it yet is shown as any other).
  open?: Map<string, OpenDay>
  date: string
  onPick: (day: string) => void
}) {
  const t = useTranslations("booking.public")
  const format = useBookingFormat()
  return (
    <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1">
      {days.map((entry) => {
        const full = open?.get(entry)?.times === 0
        return (
          <button
            key={entry}
            type="button"
            aria-pressed={date === entry}
            onClick={() => onPick(entry)}
            className={cn(
              "flex h-[72px] w-[62px] shrink-0 flex-col items-center justify-center rounded-[14px] border text-center transition",
              date === entry
                ? "border-[var(--bk-accent)] bg-[var(--bk-accent)] text-white"
                : full
                  ? "border-[#eef1f6] bg-[#f7f9fc] text-[#a3b0c6]"
                  : "border-[#e1e7f0] bg-white text-[#0b1738]"
            )}
          >
            <span className="text-[11.5px] opacity-80">
              {format.weekday(new Date(`${entry}T00:00:00Z`).getUTCDay(), "short")}
            </span>
            <span className="text-[17px] font-extrabold">{Number(entry.slice(8))}</span>
            <span className="h-3 text-[9.5px] font-semibold leading-3">
              {full ? t("dayFull") : ""}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// The customer moves their own booking: a day, a free time on it, and a yes.
export function MovePanel({
  token,
  booking,
  onMoved,
  onClose,
}: {
  token: string
  booking: PublicBooking
  onMoved: (moved: PublicBooking) => void
  onClose: () => void
}) {
  const t = useTranslations("booking.public")
  const format = useBookingFormat()
  const [date, setDate] = useState(() => {
    const day = dayOf(booking.startsAt)
    return day < today() ? today() : day
  })
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  const [slot, setSlot] = useState<Slot | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const days = Array.from({ length: 31 }, (_, index) => addDays(today(), index))

  useEffect(() => {
    let cancelled = false
    setSlots(null)
    setSlot(null)
    setFailed(false)
    publicBookingService
      .moveTimes(token, date)
      .then((found) => {
        if (cancelled) return
        // The time it already has is not a move.
        setSlots(found.filter((entry) => entry.startsAt !== booking.startsAt))
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [token, date, turn, booking.startsAt])

  const move = async () => {
    if (!slot) return
    setBusy(true)
    setProblem(null)
    try {
      onMoved(await publicBookingService.move(token, slot.startsAt))
    } catch (error) {
      const taken = (error as { code?: string }).code === "BOOKING_TIME_TAKEN"
      setProblem(taken ? t("move.taken") : t("move.failed"))
      if (taken) setTurn((now) => now + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn(CARD, "p-4")}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[14.5px] font-extrabold">{t("move.title")}</p>
        <button
          type="button"
          onClick={onClose}
          className="min-h-10 px-1 text-[13px] font-bold text-[#52607a]"
        >
          {t("move.back")}
        </button>
      </div>
      <DayStrip days={days} date={date} onPick={setDate} />
      <p className="mt-3 text-[13px] font-semibold text-[#52607a]">{format.day(date)}</p>
      {failed ? (
        <p className="mt-2 rounded-[12px] bg-[#f7f9fc] px-3 py-4 text-center text-[13.5px] text-[#52607a]">
          {t("timesFailed")}{" "}
          <button
            type="button"
            className="font-bold text-[var(--bk-accent)]"
            onClick={() => setTurn((now) => now + 1)}
          >
            {t("retry")}
          </button>
        </p>
      ) : slots === null ? (
        <p className="flex items-center gap-2 py-5 text-[13.5px] text-[#6b7b96]">
          <Loader2 className="size-4 animate-spin" />
          {t("loadingTimes")}
        </p>
      ) : slots.length === 0 ? (
        <p className="mt-2 rounded-[12px] bg-[#f7f9fc] px-3 py-4 text-center text-[13.5px] text-[#52607a]">
          {t("move.none")}
        </p>
      ) : (
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {slots.map((entry) => (
            <button
              key={entry.startsAt}
              type="button"
              aria-pressed={slot?.startsAt === entry.startsAt}
              onClick={() => setSlot(entry)}
              className={cn(
                "h-12 rounded-[12px] border text-[14px] font-bold transition",
                slot?.startsAt === entry.startsAt
                  ? "border-[var(--bk-accent)] bg-[var(--bk-accent)] text-white"
                  : "border-[#e1e7f0] bg-white text-[#0b1738]"
              )}
            >
              {format.time(entry.startsAt)}
            </button>
          ))}
        </div>
      )}
      {problem ? (
        <p
          role="alert"
          className="mt-3 rounded-[12px] bg-[#fef3f2] px-3 py-2.5 text-[13.5px] text-[#b42318]"
        >
          {problem}
        </p>
      ) : null}
      {slot ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void move()}
          className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--bk-accent)] px-4 py-2 text-[14.5px] font-bold text-white transition hover:brightness-90 disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t("move.confirm", { day: format.day(date), time: format.time(slot.startsAt) })}
        </button>
      ) : null}
    </div>
  )
}
