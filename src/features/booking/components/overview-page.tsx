"use client"

// The booking app's first screen: today's bookings with the one-tap answers a reception desk
// gives all day (confirm, arrived, did not come), the period's figures, and -- for a business
// that has not finished setting up -- the few steps left before it can take a booking.

import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { AlertTriangle, Check, CheckCircle2, Circle, Plus, UserX } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  addDays,
  today,
  useBookingAccess,
  useBookingError,
  useBookingFormat,
  useLoad,
} from "../hooks/use-booking"
import { useBookingBoard } from "../hooks/use-booking-board"
import { bookingService } from "../services/booking.service"
import type { Booking, BookingStatus } from "../types/booking.types"
import { BookingPage, Empty, LoadFailed, Loading, StatusPill } from "./shell"
import { HEADING, MUTED, PANEL, PRIMARY_BUTTON } from "./styles"

const PERIODS = [
  { key: "today", days: 0 },
  { key: "week", days: 6 },
  { key: "month", days: 29 },
] as const
type PeriodKey = (typeof PERIODS)[number]["key"]

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={cn(PANEL, "p-4")}>
      <p className={cn("text-[12.5px]", MUTED)}>{label}</p>
      <p className={cn("mt-1 text-[22px] font-extrabold", HEADING)}>{value}</p>
      {hint ? <p className={cn("mt-0.5 text-[12px]", MUTED)}>{hint}</p> : null}
    </div>
  )
}

export function BookingOverviewPage() {
  const t = useTranslations("booking.overview")
  const format = useBookingFormat()
  const { canManage } = useBookingAccess()
  const board = useBookingBoard()
  const [period, setPeriod] = useState<PeriodKey>("today")
  const days = PERIODS.find((entry) => entry.key === period)?.days ?? 0
  // Today looks at today; the longer periods look back from today.
  const range = { from: addDays(today(), -days), to: today() }
  const overview = useLoad(
    () => bookingService.overview(range),
    [range.from, range.to, board.version]
  )

  const errorText = useBookingError()
  const [acting, setActing] = useState<string | null>(null)
  // One tap on a row of today's list: the booking's next step, without opening it.
  const act = (booking: Booking, status: BookingStatus, done: string) => {
    setActing(booking.id)
    bookingService
      .setStatus(booking.id, status)
      .then(() => {
        toast.success(done)
        overview.reload()
      })
      .catch((error: unknown) => toast.error(errorText(error)))
      .finally(() => setActing(null))
  }
  // A service customers are meant to see, that nobody who works provides: it is not on the
  // page, and nothing else says so.
  const working = board.providers.filter((provider) => provider.isActive)
  const unprovided = board.services.filter(
    (service) =>
      service.isActive &&
      service.visibility === "published" &&
      !working.some((provider) => provider.serviceIds.includes(service.id))
  )

  const steps = board.ready
    ? [
        {
          key: "services",
          // A service that can really be booked: on, and not only kept for the staff.
          done: board.services.some((service) => service.isActive),
          href: ROUTES.bookingServices,
        },
        {
          key: "providers",
          done: working.some(
            (provider) => provider.serviceIds.length > 0 && provider.hours.length > 0
          ),
          href: ROUTES.bookingProviders,
        },
        {
          key: "page",
          done: Boolean(board.settings?.onlineEnabled && board.settings.slug),
          href: ROUTES.bookingSettings,
        },
      ]
    : []
  const settingUp = steps.some((step) => !step.done)
  const data = overview.data
  const busiest = data ? Math.max(...data.hours) : 0
  // Of the bookings whose time came (attended or missed), how many were attended.
  const past = data ? data.totals.completed + data.totals.noShow : 0
  const share = (part: number, whole: number) =>
    whole > 0 ? `${format.number(Math.round((part / whole) * 100))}%` : "—"

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        canManage && board.services.length > 0 ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={() => board.openNew()}>
            <Plus className="size-4" />
            {t("newBooking")}
          </button>
        ) : null
      }
    >
      {board.failed || overview.failed ? (
        <LoadFailed
          onRetry={() => {
            board.reload()
            overview.reload()
          }}
        />
      ) : !board.ready || !data ? (
        <Loading />
      ) : (
        <>
          {settingUp ? (
            <div className={cn(PANEL, "p-5")}>
              <h2 className={cn("text-[16px] font-extrabold", HEADING)}>{t("setup.title")}</h2>
              <p className={cn("mt-1 text-[13px]", MUTED)}>{t("setup.hint")}</p>
              <ol className="mt-4 grid gap-2 md:grid-cols-3">
                {steps.map((step, index) => (
                  <li key={step.key}>
                    <Link
                      href={step.href}
                      className={cn(
                        "flex h-full items-start gap-3 rounded-[14px] border p-4 transition",
                        step.done
                          ? "border-[#d1fadf] bg-[#f6fef9]"
                          : "border-[#e1e7f0] bg-white hover:border-[#6d28d9]/50"
                      )}
                    >
                      {step.done ? (
                        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[#137a41]" />
                      ) : (
                        <Circle className="mt-0.5 size-5 shrink-0 text-[#98a2b3]" />
                      )}
                      <span className="min-w-0">
                        <span className={cn("block text-[14px] font-bold", HEADING)}>
                          {index + 1}. {t(`setup.${step.key}.title`)}
                        </span>
                        <span className={cn("mt-0.5 block text-[12.5px] leading-5", MUTED)}>
                          {t(`setup.${step.key}.hint`)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {unprovided.length > 0 ? (
            <div className="flex items-start gap-3 rounded-[14px] border border-[#fedf89] bg-[#fffaeb] p-4">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#b54708]" />
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-bold text-[#93370d]">{t("warn.title")}</p>
                <p className="mt-0.5 text-[12.5px] leading-5 text-[#93370d]">{t("warn.hint")}</p>
                <p className="mt-1.5 text-[13px] font-semibold text-[#0b1738]">
                  {unprovided.map((service) => service.name).join("، ")}
                </p>
              </div>
              <Link
                href={ROUTES.bookingProviders}
                className="shrink-0 text-[13px] font-bold text-[#6d28d9]"
              >
                {t("warn.fix")}
              </Link>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {PERIODS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setPeriod(entry.key)}
                className={cn(
                  "h-10 rounded-full border px-4 text-[13px] font-semibold transition",
                  period === entry.key
                    ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                    : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:border-[#6d28d9]/40"
                )}
              >
                {t(`periods.${entry.key}`)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure
              label={t("figures.bookings")}
              value={format.number(data.totals.bookings - data.totals.cancelled)}
              hint={t("figures.online", { count: data.totals.online })}
            />
            <Figure
              label={t("figures.revenue")}
              value={format.money(data.totals.revenue)}
              hint={[
                t("figures.expected", { amount: format.money(data.totals.expected) }),
                data.totals.discounts > 0
                  ? t("figures.discounts", { amount: format.money(data.totals.discounts) })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <Figure
              label={t("figures.pending")}
              value={format.number(data.totals.pending)}
              hint={t("figures.pendingHint")}
            />
            <Figure
              label={t("figures.lost")}
              value={format.number(data.totals.cancelled + data.totals.noShow)}
              hint={t("figures.lostHint", {
                cancelled: data.totals.cancelled,
                noShow: data.totals.noShow,
              })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Figure
              label={t("rates.occupancy")}
              value={
                data.totals.occupancy === null
                  ? "—"
                  : `${format.number(Math.round(data.totals.occupancy * 100))}%`
              }
              hint={
                data.totals.occupancy === null
                  ? t("rates.occupancyNone")
                  : t("rates.occupancyHint", {
                      booked: format.duration(data.totals.bookedMinutes),
                      open: format.duration(data.totals.workingMinutes),
                    })
              }
            />
            <Figure
              label={t("rates.customers")}
              value={format.number(data.totals.newCustomers + data.totals.returningCustomers)}
              hint={t("rates.customersHint", {
                fresh: data.totals.newCustomers,
                back: data.totals.returningCustomers,
              })}
            />
            <Figure
              label={t("rates.attended")}
              value={share(data.totals.completed, past)}
              hint={t("rates.attendedHint", { done: data.totals.completed, all: past })}
            />
            <Figure
              label={t("rates.noShow")}
              value={share(data.totals.noShow, data.totals.bookings)}
              hint={t("rates.ofBookings")}
            />
            <Figure
              label={t("rates.cancelled")}
              value={share(data.totals.cancelled, data.totals.bookings)}
              hint={t("rates.ofBookings")}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className={cn(PANEL, "overflow-hidden")}>
              <div className="flex items-center justify-between gap-3 px-5 pt-4">
                <h2 className={cn("text-[16px] font-extrabold", HEADING)}>{t("today.title")}</h2>
                <Link
                  href={ROUTES.bookingCalendar}
                  className="text-[13px] font-semibold text-[#6d28d9]"
                >
                  {t("today.openCalendar")}
                </Link>
              </div>
              {data.today.length === 0 ? (
                <Empty>{t("today.empty")}</Empty>
              ) : (
                <ul className="mt-2 divide-y divide-[#eef1f6]">
                  {data.today.map((booking) => (
                    <li key={booking.id} className="flex items-center gap-2 pe-3">
                      <button
                        type="button"
                        onClick={() => board.openDetails(booking)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-5 py-3 text-start transition hover:bg-[#f7f9fc]"
                      >
                        <span className="w-[76px] shrink-0 text-[13px] font-bold text-[#0b1738]">
                          {format.time(booking.startsAt)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-bold text-[#0b1738]">
                            {booking.customerName}
                          </span>
                          <span className={cn("block truncate text-[12.5px]", MUTED)}>
                            {booking.serviceName} · {booking.providerName}
                          </span>
                        </span>
                        <StatusPill status={booking.status} />
                      </button>
                      {canManage && booking.status === "pending" ? (
                        <button
                          type="button"
                          disabled={acting !== null}
                          onClick={() => act(booking, "confirmed", t("quick.confirmed"))}
                          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] bg-[#6d28d9] px-3 text-[12.5px] font-bold text-white disabled:opacity-60"
                        >
                          <Check className="size-3.5" />
                          {t("quick.confirm")}
                        </button>
                      ) : null}
                      {canManage && booking.status === "confirmed" ? (
                        <>
                          <button
                            type="button"
                            disabled={acting !== null}
                            onClick={() => act(booking, "completed", t("quick.completed"))}
                            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] bg-[#16a34a] px-3 text-[12.5px] font-bold text-white disabled:opacity-60"
                          >
                            <Check className="size-3.5" />
                            {t("quick.arrived")}
                          </button>
                          <button
                            type="button"
                            disabled={acting !== null}
                            aria-label={t("quick.noShow")}
                            title={t("quick.noShow")}
                            onClick={() => act(booking, "no_show", t("quick.missed"))}
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-[#e1e7f0] bg-white text-[#667085] disabled:opacity-60"
                          >
                            <UserX className="size-4" />
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-4">
              <div className={cn(PANEL, "p-5")}>
                <h2 className={cn("text-[15px] font-extrabold", HEADING)}>{t("services.title")}</h2>
                {data.services.length === 0 ? (
                  <p className={cn("mt-3 text-[13px]", MUTED)}>{t("noData")}</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {data.services.map((service) => (
                      <li key={service.name} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-[13.5px] font-semibold text-[#0b1738]">
                          {service.name}
                        </span>
                        <span className={cn("shrink-0 text-[12.5px]", MUTED)}>
                          {t("services.row", {
                            count: service.bookings,
                            amount: format.money(service.value),
                          })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className={cn(PANEL, "p-5")}>
                <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                  {t("providers.title")}
                </h2>
                {data.providers.length === 0 ? (
                  <p className={cn("mt-3 text-[13px]", MUTED)}>{t("noData")}</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {data.providers.map((provider) => (
                      <li key={provider.name} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 truncate text-[13.5px] font-semibold text-[#0b1738]">
                          {provider.name}
                        </span>
                        <span className={cn("shrink-0 text-[12.5px]", MUTED)}>
                          {t("providers.row", {
                            count: provider.bookings,
                            time: format.duration(provider.bookedMinutes),
                          })}
                          {provider.occupancy !== null
                            ? ` · ${t("providers.occupancy", { share: Math.round(provider.occupancy * 100) })}`
                            : ""}
                          {provider.value > 0
                            ? ` · ${t("providers.value", { amount: format.money(provider.value) })}`
                            : ""}
                          {provider.commission > 0
                            ? ` · ${t("providers.commission", { amount: format.money(provider.commission) })}`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <div className={cn(PANEL, "p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>{t("hours.title")}</h2>
            <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>{t("hours.hint")}</p>
            {busiest === 0 ? (
              <p className={cn("mt-3 text-[13px]", MUTED)}>{t("noData")}</p>
            ) : (
              <div className="mt-4 flex h-[120px] items-end gap-1" dir="ltr">
                {data.hours.map((count, hour) => (
                  <div key={hour} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                    <div
                      title={`${format.clock(hour * 60)}: ${count}`}
                      className={cn("rounded-t-[4px]", count ? "bg-[#6d28d9]" : "bg-[#eef1f6]")}
                      style={{ height: `${count ? Math.max(8, (count / busiest) * 100) : 3}%` }}
                    />
                    <span className="mt-1 h-3 whitespace-nowrap text-center text-[9.5px] text-[#98a2b3]">
                      {hour % 4 === 0 ? format.clock(hour * 60) : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
      {board.windows}
    </BookingPage>
  )
}
