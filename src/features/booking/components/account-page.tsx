"use client"

// The customer's own account on a business's page.
//
// Who they are (a name they can change, their number, whether it was proved), a few numbers
// about them, and their things under tabs: the bookings still to come -- each with what can be
// done to it there and then (pay, change the time, cancel) --, the visits behind them (review,
// book the same again), their packages, their place on the waiting list, and what they were
// told. A browser that has no account yet signs in with a code on WhatsApp.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import {
  Bell,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  Check,
  CircleCheck,
  CreditCard,
  Hourglass,
  Loader2,
  LogOut,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Star,
  Ticket,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { dayOf, useBookingFormat } from "../hooks/use-booking"
import { accountMemory } from "../services/account-memory"
import { publicBookingService } from "../services/booking.service"
import type {
  AccountNoticeKind,
  PublicAccount,
  PublicAccountBooking,
  PublicBookingPage,
} from "../types/booking.types"
import { AccountSignIn } from "./account-sign-in"
import { BUTTON, CARD, GHOST, INPUT, MUTED, PublicShell, SOFT } from "./public-kit"
import { STATUS_TINT } from "./styles"

// How often the account looks for news while it is open.
const REFRESH_MS = 30_000

const NOTICE_LOOK: Record<AccountNoticeKind, { icon: typeof Bell; tone: string }> = {
  confirmed: { icon: CircleCheck, tone: "bg-[#e7f8ee] text-[#137a41]" },
  cancelled: { icon: CalendarX, tone: "bg-[#fef3f2] text-[#b42318]" },
  rescheduled: { icon: CalendarClock, tone: "bg-[#eef4ff] text-[#1d4fd8]" },
  completed: { icon: CalendarCheck, tone: "bg-[#f1f4f9] text-[#344054]" },
  waitlist_booked: { icon: CircleCheck, tone: "bg-[#e7f8ee] text-[#137a41]" },
  waitlist_removed: { icon: Hourglass, tone: "bg-[#fff7e6] text-[#b54708]" },
}

type Tab = "upcoming" | "past" | "plans" | "waitlist" | "notices"
const SMALL =
  "inline-flex h-10 items-center justify-center gap-1.5 rounded-[12px] border border-[#dfe3ec] bg-white px-3.5 text-[13px] font-bold text-[#101828] transition hover:bg-[#f7f8fa] disabled:opacity-50"

// One booking as a card: when it is (the day as a small calendar leaf), what and with whom, and
// what the customer can do with it from here.
function BookingCard({
  booking,
  slug,
  onChanged,
}: {
  booking: PublicAccountBooking
  slug: string
  onChanged: () => void
}) {
  const t = useTranslations("booking.account")
  const status = useTranslations("booking.status")
  const page = useTranslations("booking.public")
  const format = useBookingFormat()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(false)
  const day = dayOf(booking.startsAt)
  const open = booking.status === "pending" || booking.status === "confirmed"
  const link = ROUTES.publicBookingManage(booking.token)

  const cancel = async () => {
    setBusy(true)
    setProblem(false)
    try {
      await publicBookingService.cancel(booking.token)
      setAsking(false)
      onChanged()
    } catch {
      setProblem(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={cn(CARD, "p-3.5 sm:p-4")}>
      <div className="flex items-start gap-3.5">
        <span
          className={cn(
            "flex w-[58px] shrink-0 flex-col items-center overflow-hidden rounded-[14px] border border-[#e9ecf2] text-center",
            open ? "" : "opacity-70"
          )}
        >
          <span className="w-full bg-[var(--bk-accent)] py-0.5 text-[10.5px] font-bold text-white">
            {format.weekday(new Date(`${day}T00:00:00Z`).getUTCDay(), "short")}
          </span>
          <span className="pt-1 text-[20px] leading-6 font-black">{Number(day.slice(8))}</span>
          <span className={cn("pb-1 text-[10.5px] font-semibold", MUTED)}>
            {new Intl.DateTimeFormat(
              format.locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB",
              {
                month: "short",
                timeZone: "UTC",
              }
            ).format(new Date(`${day}T00:00:00Z`))}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15.5px] font-extrabold">{booking.serviceName}</h3>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[11.5px] font-bold",
                STATUS_TINT[booking.status]
              )}
            >
              {status(booking.status)}
            </span>
          </div>
          <p className={cn("mt-0.5 text-[13px]", MUTED)}>
            {format.time(booking.startsAt)} – {format.time(booking.endsAt)} ·{" "}
            {booking.providerName ?? page("providerOnArrival")}
          </p>
          <p className="mt-0.5 text-[13px] font-bold">
            {format.money(booking.price)}
            <span className={cn("ms-2 font-semibold", MUTED)}>
              {t("number", { number: booking.number })}
            </span>
          </p>
          {booking.rating ? (
            <p className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-bold text-[#b45309]">
              <Star className="size-3.5 fill-[#f59e0b] text-[#f59e0b]" />
              {t("yourRating", { rating: booking.rating })}
            </p>
          ) : null}
        </div>
      </div>

      {asking ? (
        <div className="mt-3 rounded-[14px] bg-[#fef3f2] p-3">
          <p className="text-[13.5px] font-extrabold text-[#b42318]">{t("cancelAsk")}</p>
          {problem ? (
            <p className="mt-1 text-[12.5px] font-semibold text-[#b42318]">{t("cancelFailed")}</p>
          ) : null}
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void cancel()}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#d92d20] text-[13.5px] font-bold text-white disabled:opacity-60"
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("cancelYes")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setAsking(false)}
              className={cn(SMALL, "flex-1")}
            >
              {t("cancelNo")}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {booking.needsPayment ? (
            <Link
              href={link}
              className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[#b54708] px-3.5 text-[13px] font-bold text-white"
            >
              <CreditCard className="size-4" />
              {t("pay")}
            </Link>
          ) : null}
          <Link href={link} className={SMALL}>
            {t("details")}
          </Link>
          {booking.canMove ? (
            <Link href={`${link}#move`} className={SMALL}>
              <CalendarClock className="size-4 text-[var(--bk-accent)]" />
              {t("move")}
            </Link>
          ) : null}
          {booking.canCancel ? (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className={cn(SMALL, "text-[#b42318]")}
            >
              <X className="size-4" />
              {t("cancel")}
            </button>
          ) : null}
          {booking.canReview ? (
            <Link
              href={link}
              className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[#fff7e6] px-3.5 text-[13px] font-bold text-[#b45309]"
            >
              <Star className="size-4" />
              {t("review")}
            </Link>
          ) : null}
          {!open ? (
            <Link
              href={`${ROUTES.publicBookingPage(slug)}?service=${booking.serviceId}`}
              className={SMALL}
            >
              <RotateCcw className="size-4 text-[var(--bk-accent)]" />
              {t("again")}
            </Link>
          ) : null}
        </div>
      )}
    </article>
  )
}

function EmptyNote({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className={cn(CARD, "px-5 py-10 text-center")}>
      <p className={cn("text-[14px]", MUTED)}>{children}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  )
}

export function PublicBookingAccountView({ slug }: { slug: string }) {
  const t = useTranslations("booking.account")
  const format = useBookingFormat()
  const [page, setPage] = useState<PublicBookingPage | null>(null)
  const [account, setAccount] = useState<PublicAccount | null>(null)
  // loading, then: ready (an account is shown), none (this browser has no account), closed.
  const [state, setState] = useState<"loading" | "ready" | "none" | "closed">("loading")
  // Whether the page can send a sign-in code on WhatsApp, and whether its form is open.
  const [signInOffered, setSignInOffered] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [tab, setTab] = useState<Tab>("upcoming")
  // The name being changed, while it is.
  const [naming, setNaming] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const token = accountMemory.read(slug)
    if (!token) {
      setState("none")
      return
    }
    try {
      const found = await publicBookingService.account(slug, token)
      setAccount(found)
      setState("ready")
    } catch (error) {
      // The account is gone on the server: this browser lets go of it.
      if ((error as { code?: string }).code === "BOOKING_NOT_FOUND") accountMemory.forget(slug)
      setState((current) => (current === "ready" ? "ready" : "none"))
    }
  }, [slug])

  useEffect(() => {
    publicBookingService
      .page(slug)
      .then(setPage)
      .catch(() => setState("closed"))
    publicBookingService
      .signInOffered(slug)
      .then((answer) => setSignInOffered(answer.offered))
      .catch(() => {})
    // Asked for a moment after the page is up, then again every so often for news.
    const first = setTimeout(() => void load(), 0)
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [slug, load])

  // What they were told counts as read once they have looked at it.
  const unread = account?.unread ?? 0
  useEffect(() => {
    if (tab !== "notices" || unread === 0) return
    const token = accountMemory.read(slug)
    if (token) void publicBookingService.markAccountRead(slug, token).catch(() => {})
  }, [tab, unread, slug])

  const rename = async () => {
    const token = accountMemory.read(slug)
    const name = (naming ?? "").trim()
    if (!token || name.length < 2) return
    setSaving(true)
    try {
      await publicBookingService.renameAccount(slug, token, name)
      setNaming(null)
      await load()
    } catch {
      // Left open, to be tried again.
    } finally {
      setSaving(false)
    }
  }

  const noticeText = (
    kind: AccountNoticeKind,
    params: PublicAccount["notices"][number]["params"]
  ) =>
    t(`notices.${kind}`, {
      service: params.serviceName ?? "",
      when: params.startsAt
        ? `${format.day(dayOf(params.startsAt))} ${format.time(params.startsAt)}`
        : params.date
          ? format.day(params.date)
          : "",
    })

  const bookLink = ROUTES.publicBookingPage(slug)
  const bookButton = (
    <Link href={bookLink} className={cn(BUTTON, "w-auto px-6")}>
      <CalendarPlus className="size-[18px]" />
      {t("bookAnother")}
    </Link>
  )
  const next = account?.upcoming[0] ?? null
  const tabs: Array<{ id: Tab; label: string; count: number; show: boolean }> = account
    ? [
        { id: "upcoming", label: t("tabs.upcoming"), count: account.upcoming.length, show: true },
        { id: "past", label: t("tabs.past"), count: account.past.length, show: true },
        {
          id: "plans",
          label: t("tabs.plans"),
          count: account.plans.length,
          show: account.plans.length > 0,
        },
        {
          id: "waitlist",
          label: t("tabs.waitlist"),
          count: account.waitlist.length,
          show: account.waitlist.length > 0,
        },
        { id: "notices", label: t("tabs.notices"), count: account.unread, show: true },
      ]
    : []

  return (
    <PublicShell accent={page?.accentColor} business={page} slug={slug}>
      {state === "loading" ? (
        <p className={cn("flex items-center justify-center gap-2 py-24 text-[14px]", MUTED)}>
          <Loader2 className="size-4 animate-spin" />
          {t("loading")}
        </p>
      ) : state === "closed" ? (
        <div className={cn(CARD, "px-6 py-14 text-center")}>
          <p className="text-[16px] font-extrabold">{t("closed")}</p>
        </div>
      ) : state === "none" || !account ? (
        <div className={cn(CARD, "px-5 py-10 text-center sm:px-8")}>
          <span
            className={cn(
              "mx-auto flex size-16 items-center justify-center rounded-full text-[var(--bk-accent)]",
              SOFT
            )}
          >
            <Smartphone className="size-7" />
          </span>
          <h1 className="mt-4 text-[20px] font-black">
            {signInOffered ? t("signIn.title") : t("noneTitle")}
          </h1>
          <p className={cn("mx-auto mt-1.5 max-w-[420px] text-[13.5px] leading-7", MUTED)}>
            {signInOffered ? t("signIn.hint") : t("noneHint")}
          </p>
          {signInOffered ? (
            <div className="mx-auto mt-5 max-w-[380px]">
              <AccountSignIn slug={slug} onSignedIn={() => void load()} />
            </div>
          ) : null}
          <div className="mt-5 flex justify-center">
            <Link href={bookLink} className={cn(GHOST, "px-6")}>
              <CalendarPlus className="size-[18px] text-[var(--bk-accent)]" />
              {t("bookAnother")}
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Who they are. */}
          <section className={cn(CARD, "overflow-hidden")}>
            <div className="flex items-center gap-3.5 p-4">
              <span
                className={cn(
                  "flex size-14 shrink-0 items-center justify-center rounded-full text-[22px] font-black text-[var(--bk-accent)]",
                  SOFT
                )}
              >
                {account.name.trim().charAt(0)}
              </span>
              <div className="min-w-0 flex-1">
                {naming === null ? (
                  <p className="flex items-center gap-1.5">
                    <span className="truncate text-[18px] font-black">{account.name}</span>
                    <button
                      type="button"
                      aria-label={t("editName")}
                      title={t("editName")}
                      onClick={() => setNaming(account.name)}
                      className="flex size-8 shrink-0 items-center justify-center rounded-full text-[#667085] hover:bg-[#f2f4f7]"
                    >
                      <Pencil className="size-4" />
                    </button>
                  </p>
                ) : (
                  <form
                    className="flex items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void rename()
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={t("editName")}
                      className={cn(INPUT, "h-11")}
                      maxLength={120}
                      value={naming}
                      onChange={(event) => setNaming(event.target.value)}
                    />
                    <button
                      type="submit"
                      disabled={saving || naming.trim().length < 2}
                      aria-label={t("save")}
                      className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--bk-accent)] text-white disabled:opacity-50"
                    >
                      {saving ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Check className="size-5" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={t("cancelNo")}
                      onClick={() => setNaming(null)}
                      className="flex size-11 shrink-0 items-center justify-center rounded-[12px] border border-[#dfe3ec]"
                    >
                      <X className="size-4" />
                    </button>
                  </form>
                )}
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                  {account.phone ? (
                    <span dir="ltr" className={MUTED}>
                      {account.phone}
                    </span>
                  ) : null}
                  {account.verified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#e7f8ee] px-2 py-0.5 text-[11.5px] font-bold text-[#137a41]">
                      <ShieldCheck className="size-3.5" />
                      {t("verified")}
                    </span>
                  ) : null}
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-3 divide-x divide-[#eef1f6] border-t border-[#eef1f6] text-center rtl:divide-x-reverse">
              {[
                [t("stats.upcoming"), format.number(account.upcoming.length)],
                [t("stats.visits"), format.number(account.visits)],
                [
                  t("stats.since"),
                  // The month and the year: short enough for a third of a phone's width.
                  new Intl.DateTimeFormat(
                    format.locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB",
                    { month: "short", year: "numeric", timeZone: "UTC" }
                  ).format(new Date(`${dayOf(account.memberSince)}T00:00:00Z`)),
                ],
              ].map(([label, value]) => (
                <div key={label} className="px-2 py-3">
                  <dd className="truncate text-[16px] font-black">{value}</dd>
                  <dt className={cn("mt-0.5 text-[11.5px] font-semibold", MUTED)}>{label}</dt>
                </div>
              ))}
            </dl>
          </section>

          {/* The next visit, said plainly at the top. */}
          {next ? (
            <Link
              href={ROUTES.publicBookingManage(next.token)}
              className="flex items-center gap-3 rounded-[20px] bg-[var(--bk-accent)] p-4 text-white shadow-[0_12px_28px_color-mix(in_srgb,var(--bk-accent)_30%,transparent)]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15">
                <CalendarCheck className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-semibold text-white/85">
                  {t("nextVisit")}
                </span>
                <span className="block truncate text-[16px] font-extrabold">
                  {next.serviceName}
                </span>
                <span className="block truncate text-[13.5px] font-semibold text-white/90">
                  {format.day(dayOf(next.startsAt))} · {format.time(next.startsAt)}
                </span>
              </span>
            </Link>
          ) : null}

          {signInOffered && !account.verified ? (
            <div className={cn(CARD, "p-4")}>
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#e7f8ee] text-[#137a41]">
                  <Smartphone className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-extrabold">
                    {t("signIn.confirmTitle")}
                  </span>
                  <span className={cn("block text-[13px] leading-6", MUTED)}>
                    {t("signIn.confirmHint")}
                  </span>
                </span>
              </div>
              <div className="mt-3">
                {signingIn ? (
                  <AccountSignIn
                    slug={slug}
                    phone={account.phone}
                    onSignedIn={() => {
                      setSigningIn(false)
                      void load()
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setSigningIn(true)}
                    className={cn(GHOST, "w-full text-[var(--bk-accent)]")}
                  >
                    {t("signIn.confirmButton")}
                  </button>
                )}
              </div>
            </div>
          ) : null}

          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {tabs
              .filter((entry) => entry.show)
              .map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={tab === entry.id}
                  onClick={() => setTab(entry.id)}
                  className={cn(
                    "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[13.5px] font-bold transition",
                    tab === entry.id
                      ? "border-[#101828] bg-[#101828] text-white"
                      : "border-[#e1e5ed] bg-white text-[#344054]"
                  )}
                >
                  {entry.label}
                  {entry.count > 0 ? (
                    <span
                      className={cn(
                        "flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-black",
                        entry.id === "notices"
                          ? "bg-[#e11d48] text-white"
                          : tab === entry.id
                            ? "bg-white/20 text-white"
                            : "bg-[#eceff4] text-[#475467]"
                      )}
                    >
                      {entry.count}
                    </span>
                  ) : null}
                </button>
              ))}
          </div>

          {tab === "upcoming" ? (
            account.upcoming.length === 0 ? (
              <EmptyNote action={bookButton}>{t("upcomingEmpty")}</EmptyNote>
            ) : (
              <>
                {account.upcoming.map((booking) => (
                  <BookingCard
                    key={booking.token}
                    booking={booking}
                    slug={slug}
                    onChanged={() => void load()}
                  />
                ))}
                <div className="flex justify-center pt-1">{bookButton}</div>
              </>
            )
          ) : null}

          {tab === "past" ? (
            account.past.length === 0 ? (
              <EmptyNote>{t("pastEmpty")}</EmptyNote>
            ) : (
              account.past.map((booking) => (
                <BookingCard
                  key={booking.token}
                  booking={booking}
                  slug={slug}
                  onChanged={() => void load()}
                />
              ))
            )
          ) : null}

          {tab === "plans"
            ? account.plans.map((plan) => {
                const used =
                  plan.usesTotal && plan.usesLeft !== null
                    ? Math.min(
                        100,
                        Math.round(((plan.usesTotal - plan.usesLeft) / plan.usesTotal) * 100)
                      )
                    : null
                return (
                  <article key={plan.id} className={cn(CARD, "p-4")}>
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          "flex size-11 shrink-0 items-center justify-center rounded-[14px] text-[var(--bk-accent)]",
                          SOFT
                        )}
                      >
                        <Ticket className="size-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[15.5px] font-extrabold">{plan.name}</h3>
                        <p className={cn("text-[12.5px]", MUTED)}>
                          {t("plans.until", { day: format.day(plan.expiresOn) })}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-1 text-[11.5px] font-bold",
                          plan.usable
                            ? "bg-[#e7f8ee] text-[#137a41]"
                            : "bg-[#f1f4f9] text-[#667085]"
                        )}
                      >
                        {plan.usable ? t("plans.usable") : t("plans.ended")}
                      </span>
                    </div>
                    {plan.usesTotal && plan.usesLeft !== null ? (
                      <>
                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#eceff4]">
                          <div
                            className="h-full rounded-full bg-[var(--bk-accent)]"
                            style={{ width: `${used ?? 0}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-[12.5px] font-bold">
                          {t("plans.left", { left: plan.usesLeft, total: plan.usesTotal })}
                        </p>
                      </>
                    ) : (
                      <p className="mt-2 text-[12.5px] font-bold">{t("plans.open")}</p>
                    )}
                  </article>
                )
              })
            : null}

          {tab === "waitlist" ? (
            <section className={cn(CARD, "overflow-hidden")}>
              <ul className="divide-y divide-[#eef1f6]">
                {account.waitlist.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 px-4 py-3.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-extrabold">{entry.serviceName}</span>
                      <span className={cn("block text-[13px]", MUTED)}>
                        {format.day(entry.preferredDate)}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[12px] font-bold",
                        entry.status === "waiting"
                          ? "bg-[#fff7e6] text-[#b54708]"
                          : entry.status === "booked"
                            ? "bg-[#e7f8ee] text-[#137a41]"
                            : "bg-[#f1f4f9] text-[#667085]"
                      )}
                    >
                      {t(`waitStatus.${entry.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {tab === "notices" ? (
            account.notices.length === 0 ? (
              <EmptyNote>{t("noticesEmpty")}</EmptyNote>
            ) : (
              <section className={cn(CARD, "overflow-hidden")}>
                <ul className="divide-y divide-[#eef1f6]">
                  {account.notices.map((notice) => {
                    const look = NOTICE_LOOK[notice.kind] ?? NOTICE_LOOK.completed
                    const Icon = look.icon
                    return (
                      <li
                        key={notice.id}
                        className={cn(
                          "flex items-start gap-3 px-4 py-3",
                          notice.read ? "" : "bg-[#fffdf5]"
                        )}
                      >
                        <span
                          className={cn(
                            "flex size-9 shrink-0 items-center justify-center rounded-full",
                            look.tone
                          )}
                        >
                          <Icon className="size-4.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14px] leading-6 font-semibold">
                            {noticeText(notice.kind, notice.params)}
                          </span>
                          <span className={cn("block text-[12px]", MUTED)}>
                            {format.day(dayOf(notice.createdAt), "short")} ·{" "}
                            {format.time(notice.createdAt)}
                          </span>
                        </span>
                        {notice.read ? null : (
                          <span className="mt-2 size-2 shrink-0 rounded-full bg-[#e11d48]" />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          ) : null}

          <p className="px-2 pt-2 text-center text-[12px] leading-6 text-[#98a2b3]">
            {account.verified ? t("signIn.verifiedNote") : t("deviceNote")}
          </p>
          {/* Only where signing back in is possible: an account never proved lives on this
              device alone, and leaving it would lose it. */}
          {account.verified ? (
            <button
              type="button"
              onClick={() => {
                accountMemory.forget(slug)
                setAccount(null)
                setState("none")
              }}
              className={cn(
                "mx-auto flex items-center gap-1.5 text-[13px] font-bold underline-offset-4 hover:underline",
                MUTED
              )}
            >
              <LogOut className="size-4" />
              {t("signIn.signOut")}
            </button>
          ) : null}
        </>
      )}
    </PublicShell>
  )
}
