"use client"

// What a customer sees, with no login: a business's booking page (service, who, day, time, name
// and phone), and their own booking by its link -- to check it or cancel it within the business's
// deadline.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, Star, Users } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { addDays, dayOf, today, useBookingFormat } from "../hooks/use-booking"
import { accountMemory } from "../services/account-memory"
import { publicBookingService } from "../services/booking.service"
import { removeMoyasarForm, showMoyasarForm } from "../services/moyasar-form"
import { normalPhone } from "../services/phone"
import { loadBookingPixels, trackBooking } from "../services/pixels"
import type {
  BookingQuote,
  OpenDay,
  PublicBooking,
  PublicBookingPage,
  Slot,
} from "../types/booking.types"
import { BUTTON, CARD, INPUT, PublicShell, Steps } from "./public-kit"
import { DayStrip, MovePanel, NextSteps } from "./public-next"
import { Storefront } from "./storefront"
import { STATUS_TINT } from "./styles"

const ANYONE = "any"

type Top = { name: string; logoUrl: string | null }

// Every one of these pages sits in the business's own frame: its bar on top, its colour.
function Frame({
  children,
  accent,
  top,
  slug,
  account,
  back,
}: {
  children: React.ReactNode
  accent?: string | null
  top?: Top | null
  slug?: string | null
  account?: { name: string; unread: number } | null
  back?: { label: string; onClick: () => void }
}) {
  return (
    <PublicShell accent={accent} business={top} slug={slug} account={account} back={back}>
      {children}
    </PublicShell>
  )
}

function Message({
  title,
  hint,
  action,
}: {
  title: string
  hint?: string
  action?: { label: string; onClick: () => void }
}) {
  return (
    <Frame>
      <div className={cn(CARD, "px-6 py-14 text-center")}>
        <p className="text-[17px] font-extrabold">{title}</p>
        {hint ? <p className="mt-2 text-[13.5px] leading-6 text-[#52607a]">{hint}</p> : null}
        {action ? (
          <button
            type="button"
            onClick={action.onClick}
            className={cn(BUTTON, "mx-auto mt-5 w-auto")}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </Frame>
  )
}

// A page the server says is not there is "missing"; a request that never got an answer (a weak
// connection) or was asked to wait is "failed", and can be tried again.
const isMissing = (error: unknown) => {
  const code = (error as { code?: string }).code
  return Boolean(code) && code !== "BOOKING_RATE_LIMITED"
}

// What the customer typed is kept for this visit, so going back a step does not lose it.
const detailsKey = (slug: string) => `bk:details:${slug}`

// The summary of a booking, as the customer keeps it.
function Summary({ booking }: { booking: PublicBooking }) {
  const t = useTranslations("booking.public")
  const status = useTranslations("booking.status")
  const format = useBookingFormat()
  const rows: Array<[string, string]> = [
    [
      t("summary.service"),
      [
        booking.serviceName + (booking.optionName ? ` - ${booking.optionName}` : ""),
        booking.partySize > 1 ? `× ${booking.partySize}` : null,
        ...booking.addons.map((addon) => `+ ${addon}`),
      ]
        .filter(Boolean)
        .join(" "),
    ],
    [t("summary.day"), format.day(dayOf(booking.startsAt))],
    [t("summary.time"), `${format.time(booking.startsAt)} – ${format.time(booking.endsAt)}`],
    [t("summary.provider"), booking.providerName ?? t("providerOnArrival")],
    ...(booking.reduction > 0
      ? ([[t("summary.reduction"), `−${format.money(booking.reduction)}`]] as Array<
          [string, string]
        >)
      : []),
    [t("summary.price"), format.money(booking.price)],
  ]
  return (
    <div className={cn(CARD, "p-5")}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[15px] font-extrabold">
          {t("summary.title", { number: booking.number })}
        </p>
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-[12px] font-bold",
            STATUS_TINT[booking.status]
          )}
        >
          {status(booking.status)}
        </span>
      </div>
      <dl className="mt-3 divide-y divide-[#eef1f6]">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-4 py-2.5">
            <dt className="text-[13px] text-[#6b7b96]">{label}</dt>
            <dd className="text-end text-[14px] font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function PublicBookingPageView({ slug }: { slug: string }) {
  const t = useTranslations("booking.public")
  const format = useBookingFormat()
  const [page, setPage] = useState<PublicBookingPage | null>(null)
  const [missing, setMissing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [pageTurn, setPageTurn] = useState(0)
  // The business's own advertising pixels, once the page is known.
  const pixels = page?.pixels
  useEffect(() => {
    loadBookingPixels(pixels)
  }, [pixels])
  // Asked for again when a time turned out to be taken, or after a failed load.
  const [turn, setTurn] = useState(0)
  const [slotsFailed, setSlotsFailed] = useState(false)
  // What is known of the coming days' free times, and whether the customer chose the day.
  const [openDays, setOpenDays] = useState<Map<string, OpenDay>>(new Map())
  const pickedDay = useRef(false)
  const [serviceId, setServiceId] = useState<string | null>(null)
  const [providerId, setProviderId] = useState(ANYONE)
  const [date, setDate] = useState(today())
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [slot, setSlot] = useState<Slot | null>(null)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [notes, setNotes] = useState("")
  const [people, setPeople] = useState(1)
  const [website, setWebsite] = useState("")
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [optionId, setOptionId] = useState<string | null>(null)
  const [addonIds, setAddonIds] = useState<string[]>([])
  const [codesOpen, setCodesOpen] = useState(false)
  const [couponCode, setCouponCode] = useState("")
  const [giftCode, setGiftCode] = useState("")
  const [quote, setQuote] = useState<BookingQuote | null>(null)
  const [codeProblem, setCodeProblem] = useState<string | null>(null)
  // The waiting list, offered on a day with no free time.
  const [waiting, setWaiting] = useState<"closed" | "open" | "sending" | "done">("closed")
  const [done, setDone] = useState<{ token: string | null; booking: PublicBooking | null } | null>(
    null
  )
  // Who this browser is on the page, once it has booked here before.
  const [account, setAccount] = useState<{ name: string; unread: number } | null>(null)

  // Coming from a gift card's page: its code is already written in.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("gift")
    if (!code) return
    setGiftCode(code.slice(0, 40))
    setCodesOpen(true)
  }, [])

  useEffect(() => {
    const token = accountMemory.read(slug)
    if (!token) return
    publicBookingService
      .accountBrief(slug, token)
      .then((brief) => {
        setAccount(brief)
        // Their name and phone are already known: the form starts filled in.
        setName((current) => current || brief.name)
        setPhone((current) => current || (brief.phone ?? ""))
      })
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === "BOOKING_NOT_FOUND") accountMemory.forget(slug)
      })
  }, [slug])

  useEffect(() => {
    setFailed(false)
    publicBookingService
      .page(slug)
      .then((found) => {
        setPage(found)
        // A service named in the address ("book this again") opens straight on its times.
        const wanted = new URLSearchParams(window.location.search).get("service")
        const entry = found.services.find((service) => service.id === wanted)
        if (entry) {
          setServiceId((current) => current ?? entry.id)
          setOptionId((current) => current ?? entry.options[0]?.id ?? null)
        }
      })
      .catch((error: unknown) => (isMissing(error) ? setMissing(true) : setFailed(true)))
  }, [slug, pageTurn])

  // The phone's back button goes back to the list of services, not off the page.
  useEffect(() => {
    const back = () => setServiceId(null)
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [])

  // The name, phone and note typed so far are kept for this visit.
  useEffect(() => {
    try {
      const kept = JSON.parse(window.sessionStorage.getItem(detailsKey(slug)) ?? "null") as {
        name?: string
        phone?: string
        notes?: string
      } | null
      if (!kept) return
      setName((current) => current || (kept.name ?? ""))
      setPhone((current) => current || (kept.phone ?? ""))
      setNotes((current) => current || (kept.notes ?? ""))
    } catch {
      // Nothing kept, or storage is closed to the page: the form simply starts empty.
    }
  }, [slug])
  useEffect(() => {
    try {
      window.sessionStorage.setItem(detailsKey(slug), JSON.stringify({ name, phone, notes }))
    } catch {
      // As above.
    }
  }, [slug, name, phone, notes])

  const service = page?.services.find((entry) => entry.id === serviceId) ?? null
  const able = useMemo(
    () =>
      page && service
        ? page.providers.filter((entry) => service.providerIds.includes(entry.id))
        : [],
    [page, service]
  )
  const days = useMemo(
    () =>
      Array.from({ length: Math.min(page?.advanceDays ?? 14, 90) + 1 }, (_, index) =>
        addDays(today(), index)
      ),
    [page?.advanceDays]
  )

  useEffect(() => {
    if (!serviceId) return
    let cancelled = false
    setSlots(null)
    setSlot(null)
    setSlotsFailed(false)
    setWaiting("closed")
    publicBookingService
      .availability(slug, {
        serviceId,
        date,
        providerId: providerId === ANYONE ? null : providerId,
        partySize: people,
        optionId,
        addonIds,
      })
      .then((found) => {
        if (!cancelled) setSlots(found)
      })
      .catch(() => {
        // Not "no times": the answer never came.
        if (!cancelled) setSlotsFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [slug, serviceId, date, providerId, people, optionId, addonIds, turn])

  // Which of the coming days have a free time, so the full ones are shown as full and the page
  // opens on the first day worth opening.
  const daysKey = addonIds.join(",")
  useEffect(() => {
    if (!serviceId) return
    let cancelled = false
    setOpenDays(new Map())
    publicBookingService
      .openDays(slug, {
        serviceId,
        providerId: providerId === ANYONE ? null : providerId,
        partySize: people,
        optionId,
        addonIds: daysKey ? daysKey.split(",") : [],
      })
      .then((found) => {
        if (cancelled) return
        setOpenDays(new Map(found.map((entry) => [entry.date, entry])))
        const first = found.find((entry) => entry.times > 0)
        if (first && !pickedDay.current) setDate(first.date)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [slug, serviceId, providerId, people, optionId, daysKey, turn])

  // The price as it stands, asked for again a moment after anything it depends on changes.
  const addonKey = addonIds.join(",")
  useEffect(() => {
    if (!serviceId) {
      setQuote(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      publicBookingService
        .quote(slug, {
          serviceId,
          partySize: people,
          optionId,
          addonIds: addonKey ? addonKey.split(",") : [],
          couponCode: couponCode.trim() || null,
          giftCode: giftCode.trim() || null,
          customerPhone: normalPhone(phone),
          date,
        })
        .then((found) => {
          if (cancelled) return
          setQuote(found)
          setCodeProblem(null)
        })
        .catch((error: unknown) => {
          if (cancelled) return
          const code = (error as { code?: string }).code
          setCodeProblem(
            code === "BOOKING_COUPON_INVALID"
              ? t("errors.coupon")
              : code === "BOOKING_GIFT_INVALID"
                ? t("errors.gift")
                : code === "BOOKING_RATE_LIMITED"
                  ? t("errors.limited")
                  : null
          )
        })
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [slug, serviceId, people, optionId, addonKey, couponCode, giftCode, phone, date, t])

  if (missing) return <Message title={t("closedTitle")} hint={t("closedHint")} />
  if (failed && !page) {
    return (
      <Message
        title={t("loadFailed")}
        hint={t("loadFailedHint")}
        action={{ label: t("retry"), onClick: () => setPageTurn((now) => now + 1) }}
      />
    )
  }
  if (!page) {
    return (
      <Frame>
        <p className="flex items-center justify-center gap-2 py-24 text-[14px] text-[#6b7b96]">
          <Loader2 className="size-4 animate-spin" />
          {t("loading")}
        </p>
      </Frame>
    )
  }

  const phoneValue = normalPhone(phone)
  const send = async () => {
    if (!service || !slot || !phoneValue) return
    setSending(true)
    setProblem(null)
    try {
      const result = await publicBookingService.create(slug, {
        serviceId: service.id,
        providerId: providerId === ANYONE ? null : providerId,
        startsAt: slot.startsAt,
        customerName: name.trim(),
        customerPhone: phoneValue,
        partySize: people,
        notes: notes.trim() || null,
        website: website || undefined,
        optionId,
        addonIds,
        couponCode: couponCode.trim() || null,
        giftCode: giftCode.trim() || null,
        accountToken: accountMemory.read(slug),
      })
      accountMemory.keep(slug, result.accountToken)
      // The business's own ad pixels hear of the booking.
      trackBooking(page?.pixels, result.booking?.price ?? 0)
      // Something is due online: the customer's own booking page takes the payment.
      if (result.token && result.booking?.payment) {
        window.location.assign(ROUTES.publicBookingManage(result.token))
        return
      }
      setDone(result)
    } catch (error) {
      const code = (error as { code?: string }).code
      setProblem(
        code === "BOOKING_TIME_TAKEN" || code === "BOOKING_TOO_SOON"
          ? t("errors.taken")
          : code === "BOOKING_COUPON_INVALID"
            ? t("errors.coupon")
            : code === "BOOKING_GIFT_INVALID"
              ? t("errors.gift")
              : code === "BOOKING_RATE_LIMITED"
                ? t("errors.limited")
                : t("errors.generic")
      )
      // The times are asked for again as they were: same person, same length of visit.
      if (code === "BOOKING_TIME_TAKEN" || code === "BOOKING_TOO_SOON") setTurn((now) => now + 1)
    } finally {
      setSending(false)
    }
  }

  if (done) {
    return (
      <Frame accent={page.accentColor} top={page} slug={slug} account={account}>
        <div className={cn(CARD, "p-6 text-center")}>
          <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-[#e7f8ee] text-[#137a41]">
            <Check className="size-7" />
          </span>
          <p className="mt-3 text-[19px] font-extrabold">
            {done.booking?.status === "pending" ? t("done.pendingTitle") : t("done.title")}
          </p>
          <p className="mt-1.5 text-[13.5px] leading-6 text-[#52607a]">
            {done.booking?.status === "pending" ? t("done.pendingHint") : t("done.hint")}
          </p>
        </div>
        {done.booking ? <Summary booking={done.booking} /> : null}
        {done.booking && done.booking.status !== "cancelled" ? (
          <NextSteps booking={done.booking} />
        ) : null}
        {done.token ? (
          <Link href={ROUTES.publicBookingManage(done.token)} className={BUTTON}>
            {t("done.manage")}
          </Link>
        ) : null}
        <Link
          href={ROUTES.publicBookingAccount(slug)}
          className="flex h-12 w-full items-center justify-center rounded-[12px] border border-[#e1e7f0] bg-white text-[15px] font-bold"
        >
          {t("done.account")}
        </Link>
      </Frame>
    )
  }

  const ready = Boolean(slot && name.trim().length >= 2 && phoneValue && !codeProblem)
  // Said only once enough is typed to tell it is wrong, not while the number is still short.
  const phoneWrong = phone.trim().length >= 9 && !phoneValue
  const firstOpen = [...openDays.values()].find((entry) => entry.times > 0) ?? null
  const chosenOption = service?.options.find((entry) => entry.id === optionId) ?? null

  // Back to the list of services: the step the phone's back button undoes, when it was one.
  const leaveService = () =>
    (window.history.state as { bkService?: boolean } | null)?.bkService
      ? window.history.back()
      : setServiceId(null)

  // Before a service is chosen the page is the business's shop front.
  if (!service) {
    return (
      <Storefront
        page={page}
        slug={slug}
        account={account}
        onPick={(entry) => {
          pickedDay.current = false
          setDate(today())
          // A step the phone's back button can undo.
          window.history.pushState({ bkService: true }, "")
          setServiceId(entry.id)
          setProviderId(ANYONE)
          setPeople(1)
          setOptionId(entry.options[0]?.id ?? null)
          setAddonIds([])
          window.scrollTo({ top: 0 })
        }}
      />
    )
  }

  return (
    <Frame
      accent={page.accentColor}
      top={page}
      slug={slug}
      account={account}
      back={{ label: t("allServices"), onClick: leaveService }}
    >
      <Steps labels={[t("steps.service"), t("steps.time"), t("steps.details")]} at={slot ? 2 : 1} />
      <div className={cn(CARD, "flex items-center gap-3 p-4")}>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-extrabold">{service.name}</p>
          <p className="text-[12.5px] text-[#52607a]">
            {format.duration(
              quote?.durationMinutes ?? chosenOption?.durationMinutes ?? service.durationMinutes
            )}
            {" · "}
            {format.money(quote?.subtotal ?? chosenOption?.price ?? service.price)}
          </p>
        </div>
        <button
          type="button"
          onClick={leaveService}
          className="h-10 shrink-0 rounded-[12px] border border-[#e1e5ed] px-3.5 text-[13px] font-bold text-[var(--bk-accent)]"
        >
          {t("change")}
        </button>
      </div>

      {service.options.length > 0 ? (
        <div className={cn(CARD, "p-4")}>
          <p className="text-[14px] font-extrabold">{t("chooseOption")}</p>
          <div className="mt-2.5 space-y-2">
            {service.options.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={optionId === option.id}
                onClick={() => setOptionId(option.id)}
                className={cn(
                  "flex min-h-12 w-full items-center justify-between gap-3 rounded-[12px] border px-4 py-2 text-start transition",
                  optionId === option.id
                    ? "border-[var(--bk-accent)] bg-[color-mix(in_srgb,var(--bk-accent)_8%,white)]"
                    : "border-[#e1e7f0] bg-white"
                )}
              >
                <span>
                  <span className="block text-[14px] font-bold">{option.name}</span>
                  <span className="block text-[12.5px] text-[#52607a]">
                    {format.duration(option.durationMinutes)}
                  </span>
                </span>
                <span className="shrink-0 text-[14px] font-extrabold text-[var(--bk-accent)]">
                  {format.money(option.price)}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {service.addons.length > 0 ? (
        <div className={cn(CARD, "p-4")}>
          <p className="text-[14px] font-extrabold">{t("chooseAddons")}</p>
          <div className="mt-2.5 space-y-2">
            {service.addons.map((addon) => {
              const on = addonIds.includes(addon.id)
              return (
                <button
                  key={addon.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() =>
                    setAddonIds(
                      on ? addonIds.filter((id) => id !== addon.id) : [...addonIds, addon.id]
                    )
                  }
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-[12px] border px-4 py-2 text-start transition",
                    on
                      ? "border-[var(--bk-accent)] bg-[color-mix(in_srgb,var(--bk-accent)_8%,white)]"
                      : "border-[#e1e7f0] bg-white"
                  )}
                >
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-[6px] border",
                      on
                        ? "border-[var(--bk-accent)] bg-[var(--bk-accent)] text-white"
                        : "border-[#c4cddb]"
                    )}
                  >
                    {on ? <Check className="size-3.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 text-[14px] font-semibold">{addon.name}</span>
                  <span className="shrink-0 text-[13.5px] font-bold text-[var(--bk-accent)]">
                    +{format.money(addon.price)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {able.length > 1 ? (
        <div className={cn(CARD, "p-4")}>
          <p className="text-[14px] font-extrabold">{t("chooseProvider")}</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {[
              { id: ANYONE, name: t("anyProvider"), title: t("anyProviderHint"), imageUrl: null },
              ...able,
            ].map((entry) => {
              const picked = providerId === entry.id
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => setProviderId(entry.id)}
                  className={cn(
                    "flex items-center gap-3 rounded-[16px] border p-3 text-start transition",
                    picked
                      ? "border-[var(--bk-accent)] bg-[color-mix(in_srgb,var(--bk-accent)_8%,white)]"
                      : "border-[#e1e7f0] bg-white hover:border-[#c4cddb]"
                  )}
                >
                  <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--bk-accent)_14%,white)] text-[16px] font-extrabold text-[var(--bk-accent)]">
                    {entry.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- the provider's own uploaded picture
                      <img src={entry.imageUrl} alt="" className="size-full object-cover" />
                    ) : entry.id === ANYONE ? (
                      <Users className="size-5" />
                    ) : (
                      entry.name.trim().charAt(0)
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-extrabold text-[#0b1738]">
                      {entry.name}
                    </span>
                    {entry.title ? (
                      <span className="block truncate text-[12.5px] text-[#6b7b96]">
                        {entry.title}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border",
                      picked
                        ? "border-[var(--bk-accent)] bg-[var(--bk-accent)] text-white"
                        : "border-[#c4cddb]"
                    )}
                  >
                    {picked ? <Check className="size-3.5" /> : null}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {service.capacity > 1 ? (
        <div className={cn(CARD, "flex items-center justify-between gap-3 p-4")}>
          <p className="text-[14px] font-extrabold">{t("people")}</p>
          <div className="flex items-center gap-3" dir="ltr">
            <button
              type="button"
              aria-label={t("fewer")}
              disabled={people <= 1}
              onClick={() => setPeople(people - 1)}
              className="size-11 rounded-full border border-[#e1e7f0] text-[18px] font-bold disabled:opacity-40"
            >
              −
            </button>
            <span className="w-6 text-center text-[16px] font-extrabold">{people}</span>
            <button
              type="button"
              aria-label={t("more")}
              disabled={people >= service.capacity}
              onClick={() => setPeople(people + 1)}
              className="size-11 rounded-full border border-[#e1e7f0] text-[18px] font-bold disabled:opacity-40"
            >
              +
            </button>
          </div>
        </div>
      ) : null}

      <div className={cn(CARD, "p-4")}>
        <p className="text-[14px] font-extrabold">{t("chooseDay")}</p>
        <DayStrip
          days={days}
          open={openDays}
          date={date}
          onPick={(entry) => {
            pickedDay.current = true
            setDate(entry)
          }}
        />
        <p className="mt-3 text-[13px] font-semibold text-[#52607a]">{format.day(date)}</p>
        {slotsFailed ? (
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
          <div className="mt-2 rounded-[12px] bg-[#f7f9fc] px-3 py-4 text-center">
            <p className="text-[13.5px] text-[#52607a]">{t("noTimes")}</p>
            {firstOpen && firstOpen.date !== date ? (
              <button
                type="button"
                className="mt-2 min-h-11 rounded-[12px] bg-[var(--bk-accent)] px-4 text-[13.5px] font-bold text-white"
                onClick={() => {
                  pickedDay.current = true
                  setDate(firstOpen.date)
                }}
              >
                {t("firstFree", { day: format.day(firstOpen.date) })}
              </button>
            ) : null}
            {waiting === "done" ? (
              <p className="mt-3 text-[13.5px] font-bold text-[#137a41]">{t("wait.done")}</p>
            ) : waiting === "closed" ? (
              <button
                type="button"
                className="mt-2 min-h-11 text-[13.5px] font-bold text-[var(--bk-accent)]"
                onClick={() => setWaiting("open")}
              >
                {t("wait.offer")}
              </button>
            ) : (
              <form
                className="mt-3 space-y-2 text-start"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (name.trim().length < 2 || !phoneValue) return
                  setWaiting("sending")
                  publicBookingService
                    .joinWaitlist(slug, {
                      serviceId: service.id,
                      providerId: providerId === ANYONE ? null : providerId,
                      customerName: name.trim(),
                      customerPhone: phoneValue,
                      preferredDate: date,
                      website: website || undefined,
                      accountToken: accountMemory.read(slug),
                    })
                    .then((joined) => {
                      accountMemory.keep(slug, joined.accountToken)
                      setWaiting("done")
                    })
                    .catch(() => setWaiting("open"))
                }}
              >
                <p className="text-[13px] leading-6 text-[#52607a]">{t("wait.hint")}</p>
                <input
                  className={INPUT}
                  aria-label={t("name")}
                  placeholder={t("name")}
                  autoComplete="name"
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <input
                  className={INPUT}
                  dir="ltr"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-label={t("phone")}
                  placeholder="05xxxxxxxx"
                  maxLength={30}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                <button type="submit" className={BUTTON} disabled={waiting === "sending"}>
                  {waiting === "sending" ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t("wait.join")}
                </button>
              </form>
            )}
          </div>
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
      </div>

      {slot ? (
        <form
          id="bk-details"
          className={cn(CARD, "space-y-3 p-4")}
          onSubmit={(event) => {
            event.preventDefault()
            if (ready) void send()
          }}
        >
          <p className="text-[14px] font-extrabold">{t("yourDetails")}</p>
          <div>
            <label
              className="mb-1.5 block text-[13px] font-semibold text-[#344054]"
              htmlFor="public-name"
            >
              {t("name")}
            </label>
            <input
              id="public-name"
              className={INPUT}
              autoComplete="name"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div>
            <label
              className="mb-1.5 block text-[13px] font-semibold text-[#344054]"
              htmlFor="public-phone"
            >
              {t("phone")}
            </label>
            <input
              id="public-phone"
              className={INPUT}
              dir="ltr"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={30}
              placeholder="05xxxxxxxx"
              aria-invalid={phoneWrong}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
            {phoneWrong ? (
              <p role="alert" className="mt-1.5 text-[12.5px] font-semibold text-[#b42318]">
                {t("errors.phone")}
              </p>
            ) : null}
          </div>
          <div>
            <label
              className="mb-1.5 block text-[13px] font-semibold text-[#344054]"
              htmlFor="public-notes"
            >
              {t("notes")}
            </label>
            <textarea
              id="public-notes"
              rows={2}
              maxLength={500}
              className={cn(INPUT, "h-auto py-2.5")}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {/* A field people never see or fill in; a filled one marks an automated sender. */}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="hidden"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
          {codesOpen ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  className="mb-1.5 block text-[13px] font-semibold text-[#344054]"
                  htmlFor="public-coupon"
                >
                  {t("coupon")}
                </label>
                <input
                  id="public-coupon"
                  className={INPUT}
                  dir="ltr"
                  maxLength={40}
                  autoCapitalize="characters"
                  value={couponCode}
                  onChange={(event) => setCouponCode(event.target.value)}
                />
              </div>
              <div>
                <label
                  className="mb-1.5 block text-[13px] font-semibold text-[#344054]"
                  htmlFor="public-gift"
                >
                  {t("giftCard")}
                </label>
                <input
                  id="public-gift"
                  className={INPUT}
                  dir="ltr"
                  maxLength={40}
                  autoCapitalize="characters"
                  value={giftCode}
                  onChange={(event) => setGiftCode(event.target.value)}
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="min-h-11 text-[13px] font-bold text-[var(--bk-accent)]"
              onClick={() => setCodesOpen(true)}
            >
              {t("haveCode")}
            </button>
          )}
          {codeProblem ? (
            <p
              role="alert"
              className="rounded-[12px] bg-[#fef3f2] px-3 py-2.5 text-[13.5px] text-[#b42318]"
            >
              {codeProblem}
            </p>
          ) : null}
          <div className="rounded-[12px] bg-[color-mix(in_srgb,var(--bk-accent)_8%,white)] px-3 py-2.5 text-[#101828]">
            <p className="text-[13.5px] font-semibold">
              {t("confirmLine", {
                service: service.name + (chosenOption ? ` - ${chosenOption.name}` : ""),
                day: format.day(date),
                time: format.time(slot.startsAt),
              })}
            </p>
            {quote ? (
              <dl className="mt-2 space-y-1 border-t border-[#e1e5ed] pt-2 text-[13px]">
                {quote.subtotal !== quote.total ? (
                  <>
                    <div className="flex justify-between">
                      <dt>{t("price.before")}</dt>
                      <dd>{format.money(quote.subtotal)}</dd>
                    </div>
                    {quote.promotion && quote.promotionDiscount > 0 ? (
                      <div className="flex justify-between font-semibold text-[#137a41]">
                        <dt>{t("price.offer", { name: quote.promotion.name })}</dt>
                        <dd>−{format.money(quote.promotionDiscount)}</dd>
                      </div>
                    ) : null}
                    {quote.discount > quote.promotionDiscount ? (
                      <div className="flex justify-between">
                        <dt>{t("price.coupon")}</dt>
                        <dd>−{format.money(quote.discount - quote.promotionDiscount)}</dd>
                      </div>
                    ) : null}
                    {quote.giftAmount > 0 ? (
                      <div className="flex justify-between">
                        <dt>{t("price.gift")}</dt>
                        <dd>−{format.money(quote.giftAmount)}</dd>
                      </div>
                    ) : null}
                  </>
                ) : null}
                <div className="flex justify-between text-[15px] font-extrabold">
                  <dt>{t("price.total")}</dt>
                  <dd>{format.money(quote.total)}</dd>
                </div>
              </dl>
            ) : null}
          </div>
          {problem ? (
            <p
              role="alert"
              className="rounded-[12px] bg-[#fef3f2] px-3 py-2.5 text-[13.5px] text-[#b42318]"
            >
              {problem}
            </p>
          ) : null}
          <button
            type="submit"
            className={cn(BUTTON, "hidden sm:inline-flex")}
            disabled={!ready || sending}
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("book")}
          </button>
          {page.cancellationAllowed ? (
            <p className="text-center text-[12px] leading-5 text-[#6b7b96]">{t("cancelNote")}</p>
          ) : null}
        </form>
      ) : null}
      {/* On a phone the booking is confirmed from a bar that stays at the foot of the screen,
          with the time chosen and what it costs. */}
      {slot ? (
        <>
          <div className="h-16 sm:hidden" />
          <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-[#e9ecf2] bg-white/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12.5px] font-semibold text-[#667085]">
                {format.day(date, "short")} · {format.time(slot.startsAt)}
              </p>
              <p className="text-[16px] font-black">
                {format.money(quote?.total ?? chosenOption?.price ?? service.price)}
              </p>
            </div>
            <button
              type="submit"
              form="bk-details"
              className={cn(BUTTON, "w-auto px-7")}
              disabled={!ready || sending}
            >
              {sending ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("book")}
            </button>
          </div>
        </>
      ) : null}
    </Frame>
  )
}

// Whether this device and browser can pay with Apple Pay at all (Safari on Apple devices).
function canUseApplePay(): boolean {
  const session = (window as Window & { ApplePaySession?: { canMakePayments?: () => boolean } })
    .ApplePaySession
  try {
    return Boolean(session?.canMakePayments?.())
  } catch {
    return false
  }
}

export function PublicBookingManageView({ token }: { token: string }) {
  const t = useTranslations("booking.public")
  const format = useBookingFormat()
  const [booking, setBooking] = useState<PublicBooking | null>(null)
  const [missing, setMissing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const payForm = useRef<HTMLDivElement>(null)
  const [paying, setPaying] = useState<"idle" | "checking" | "paid" | "refunded" | "failed">("idle")
  // Apple Pay for this payment: undefined until asked, null where the business does not take it.
  const [applePay, setApplePay] = useState<{ host: string; home: string } | null | undefined>(
    undefined
  )
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState("")
  const [reviewed, setReviewed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  const [moving, setMoving] = useState(false)
  const [moved, setMoved] = useState(false)

  useEffect(() => {
    setFailed(false)
    publicBookingService
      .booking(token)
      .then((found) => {
        setBooking(found)
        setRating(found.review?.rating ?? 0)
        setComment(found.review?.comment ?? "")
        // Opened from "change the time" on the customer's account.
        if (found.canMove && window.location.hash === "#move") setMoving(true)
      })
      .catch((error: unknown) => (isMissing(error) ? setMissing(true) : setFailed(true)))
  }, [token, turn])

  // Back from Moyasar's form: the address carries the payment's id, which the server checks.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const paymentId = query.get("id")
    if (!paymentId) return
    window.history.replaceState(null, "", window.location.pathname)
    if (query.get("status") && query.get("status") !== "paid") {
      setPaying("failed")
      return
    }
    setPaying("checking")
    publicBookingService
      .confirmPayment(token, paymentId)
      .then((result) => {
        setBooking(result.booking)
        setPaying(result.outcome)
      })
      .catch(() => setPaying("failed"))
  }, [token])

  // Apple shows its button only on the business's own address, so that is asked for first.
  useEffect(() => {
    publicBookingService
      .applePay(token)
      .then((found) => setApplePay(found.applePay))
      .catch(() => setApplePay(null))
  }, [token])

  // The payment form, while something is still due.
  const due = booking?.payment ?? null
  const dueKey = due ? `${due.bookingId}:${due.amount}` : ""
  const applePayHost = applePay?.host ?? null
  useEffect(() => {
    if (!due || !payForm.current || paying === "checking" || applePay === undefined) return
    const onOwnAddress = applePayHost !== null && window.location.hostname === applePayHost
    // A device that can pay with Apple Pay goes to the business's own address to pay; every
    // other device pays by card right here.
    if (applePayHost && !onOwnAddress && canUseApplePay()) {
      window.location.replace(`https://${applePayHost}${window.location.pathname}`)
      return
    }
    const withApplePay = onOwnAddress && canUseApplePay()
    const callback = `${window.location.origin}${window.location.pathname}`
    showMoyasarForm({
      element: payForm.current,
      publishable_api_key: due.publishableKey,
      amount: Math.round(due.amount * 100),
      currency: "SAR",
      description: `${booking?.business.name ?? ""} - ${booking?.serviceName ?? ""}`.slice(0, 200),
      callback_url: callback,
      metadata: { booking_id: due.bookingId },
      on_failure: () => setPaying("failed"),
      ...(withApplePay
        ? {
            methods: ["applepay", "creditcard"] as Array<"applepay" | "creditcard">,
            apple_pay: {
              country: "SA",
              label: (booking?.business.name ?? "").slice(0, 64) || applePayHost,
              validate_merchant_url: publicBookingService.applePaySessionUrl(token),
            },
          }
        : {}),
    }).catch(() => setPaying("failed"))
    return removeMoyasarForm
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redrawn only when what is due changes
  }, [dueKey, paying === "checking", applePay === undefined, applePayHost])

  // Paid on the business's own address: back to Madar's booking pages, where the customer's
  // account and the rest of the booking live.
  const applePayHome = applePay?.home ?? null
  const settled = Boolean(booking) && !due && paying !== "checking" && paying !== "failed"
  useEffect(() => {
    if (!settled || !applePayHost || !applePayHome) return
    if (window.location.hostname !== applePayHost) return
    const timer = setTimeout(
      () => window.location.replace(`${applePayHome}${window.location.pathname}`),
      paying === "idle" ? 0 : 1500
    )
    return () => clearTimeout(timer)
  }, [settled, applePayHost, applePayHome, paying])

  if (missing) return <Message title={t("manage.missingTitle")} hint={t("manage.missingHint")} />
  if (failed && !booking) {
    return (
      <Message
        title={t("loadFailed")}
        hint={t("loadFailedHint")}
        action={{ label: t("retry"), onClick: () => setTurn((now) => now + 1) }}
      />
    )
  }
  if (!booking) {
    return (
      <Frame>
        <p className="flex items-center justify-center gap-2 py-24 text-[14px] text-[#6b7b96]">
          <Loader2 className="size-4 animate-spin" />
          {t("loading")}
        </p>
      </Frame>
    )
  }

  const cancel = async () => {
    setBusy(true)
    setProblem(null)
    try {
      setBooking(await publicBookingService.cancel(token))
      setConfirming(false)
    } catch {
      setProblem(t("manage.cancelFailed"))
    } finally {
      setBusy(false)
    }
  }
  const requestCancel = async () => {
    setBusy(true)
    setProblem(null)
    try {
      setBooking(await publicBookingService.requestCancel(token))
    } catch {
      setProblem(t("manage.cancelFailed"))
    } finally {
      setBusy(false)
    }
  }
  const open = booking.status === "pending" || booking.status === "confirmed"

  return (
    <Frame
      accent={booking.business.accentColor}
      top={booking.business}
      slug={booking.business.slug}
    >
      {booking.business.slug ? (
        <Link
          href={ROUTES.publicBookingAccount(booking.business.slug)}
          className="flex h-11 w-full items-center justify-center rounded-[12px] border border-[#e1e7f0] bg-white text-[14px] font-bold"
        >
          {t("allMine")}
        </Link>
      ) : null}
      <p className="px-1 text-[14px] font-semibold text-[#52607a]">
        {t("manage.greeting", { name: booking.customerName })}
      </p>
      <Summary booking={booking} />
      {moved ? (
        <p className="rounded-[12px] bg-[#e7f8ee] px-3 py-3 text-center text-[14px] font-bold text-[#137a41]">
          {t("move.done")}
        </p>
      ) : null}
      {open && !due ? <NextSteps booking={booking} /> : null}
      {paying === "checking" ? (
        <p className="flex items-center justify-center gap-2 py-4 text-[14px] text-[#52607a]">
          <Loader2 className="size-4 animate-spin" />
          {t("pay.checking")}
        </p>
      ) : null}
      {paying === "paid" ? (
        <p className="rounded-[12px] bg-[#e7f8ee] px-3 py-3 text-center text-[14px] font-bold text-[#137a41]">
          {t("pay.paid")}
        </p>
      ) : null}
      {paying === "refunded" ? (
        <p className="rounded-[12px] bg-[#fff7e6] px-3 py-3 text-center text-[13.5px] leading-6 font-semibold text-[#93370d]">
          {t("pay.refunded")}
        </p>
      ) : null}
      {paying === "failed" ? (
        <p
          role="alert"
          className="rounded-[12px] bg-[#fef3f2] px-3 py-3 text-center text-[13.5px] text-[#b42318]"
        >
          {t("pay.failed")}
        </p>
      ) : null}
      {due && paying !== "checking" ? (
        <div className={cn(CARD, "space-y-3 p-4")}>
          <p className="text-[15px] font-extrabold">
            {due.full ? t("pay.titleFull") : t("pay.titleDeposit")}
          </p>
          <p className="text-[13.5px] leading-6 text-[#52607a]">
            {t("pay.amount", { amount: format.money(due.amount) })}
            {due.expiresAt ? ` ${t("pay.until", { time: format.time(due.expiresAt) })}` : ""}
          </p>
          <div ref={payForm} dir="ltr" />
          <p className="text-center text-[12px] leading-5 text-[#6b7b96]">{t("pay.secure")}</p>
        </div>
      ) : null}
      {!due && booking.paidOnline > 0 ? (
        booking.status === "cancelled" ? (
          // Cancelled with money paid: said plainly, with who to ask for it.
          <p className="rounded-[12px] bg-[#fff7e6] px-3 py-3 text-[13.5px] leading-6 font-semibold text-[#93370d]">
            {t("pay.cancelledPaid", { amount: format.money(booking.paidOnline) })}
          </p>
        ) : (
          <p className="px-1 text-[13px] text-[#137a41]">
            {t("pay.received", { amount: format.money(booking.paidOnline) })}
          </p>
        )
      ) : null}
      {problem ? (
        <p
          role="alert"
          className="rounded-[12px] bg-[#fef3f2] px-3 py-2.5 text-[13.5px] text-[#b42318]"
        >
          {problem}
        </p>
      ) : null}
      {booking.canReview ? (
        <div className={cn(CARD, "space-y-3 p-4")}>
          <p className="text-[14.5px] font-extrabold">
            {booking.review ? t("review.yours") : t("review.title")}
          </p>
          <div className="flex justify-center gap-1.5" dir="ltr">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                type="button"
                aria-label={t("review.stars", { count: value })}
                aria-pressed={rating === value}
                onClick={() => {
                  setRating(value)
                  setReviewed(false)
                }}
                className="flex size-12 items-center justify-center"
              >
                <Star
                  className={cn(
                    "size-9",
                    value <= rating ? "fill-[#f59e0b] text-[#f59e0b]" : "text-[#d5dce8]"
                  )}
                />
              </button>
            ))}
          </div>
          <textarea
            rows={3}
            maxLength={600}
            aria-label={t("review.comment")}
            placeholder={t("review.comment")}
            className={cn(INPUT, "h-auto py-2.5")}
            value={comment}
            onChange={(event) => {
              setComment(event.target.value)
              setReviewed(false)
            }}
          />
          <button
            type="button"
            className={BUTTON}
            disabled={busy || rating === 0 || reviewed}
            onClick={() => {
              setBusy(true)
              setProblem(null)
              publicBookingService
                .review(token, { rating, comment: comment.trim() || null })
                .then((saved) => {
                  setBooking(saved)
                  setReviewed(true)
                })
                .catch(() => setProblem(t("review.failed")))
                .finally(() => setBusy(false))
            }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {reviewed ? t("review.thanks") : t("review.send")}
          </button>
        </div>
      ) : null}
      {booking.canMove && moving ? (
        <MovePanel
          token={token}
          booking={booking}
          onClose={() => setMoving(false)}
          onMoved={(next) => {
            setBooking(next)
            setMoving(false)
            setMoved(true)
          }}
        />
      ) : null}
      {booking.canMove && !moving && !confirming ? (
        <button
          type="button"
          onClick={() => {
            setMoved(false)
            setMoving(true)
          }}
          className="h-12 w-full rounded-[12px] border border-[#e1e7f0] bg-white text-[14.5px] font-bold text-[var(--bk-accent)]"
        >
          {t("move.button")}
        </button>
      ) : null}
      {moving ? null : booking.canCancel ? (
        confirming ? (
          <div className={cn(CARD, "space-y-3 p-4")}>
            <p className="text-[14.5px] font-extrabold">{t("manage.confirmTitle")}</p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void cancel()}
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#d92d20] text-[14.5px] font-bold text-white disabled:opacity-60"
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t("manage.confirmCancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming(false)}
                className="h-12 flex-1 rounded-[12px] border border-[#e1e7f0] bg-white text-[14.5px] font-semibold"
              >
                {t("manage.keep")}
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="h-12 w-full rounded-[12px] border border-[#fecdca] bg-white text-[14.5px] font-bold text-[#b42318]"
            >
              {t("manage.cancel")}
            </button>
            <p className="text-center text-[12px] leading-5 text-[#6b7b96]">
              {t(booking.canMove ? "move.until" : "manage.until", {
                day: format.day(dayOf(booking.cancelDeadline)),
                time: format.time(booking.cancelDeadline),
              })}
            </p>
          </>
        )
      ) : open && booking.cancelRequest === "requested" ? (
        <p className="rounded-[12px] bg-[#fff7e6] px-3 py-3 text-center text-[13.5px] leading-6 font-semibold text-[#93370d]">
          {t("manage.requestSent")}
        </p>
      ) : open && booking.cancelRequest === "rejected" ? (
        <p className="rounded-[12px] bg-[#f7f9fc] px-3 py-3 text-center text-[13.5px] leading-6 text-[#52607a]">
          {t("manage.requestRejected")}
        </p>
      ) : open && booking.canRequestCancel ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void requestCancel()}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] border border-[#fecdca] bg-white text-[14.5px] font-bold text-[#b42318] disabled:opacity-60"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("manage.requestCancel")}
          </button>
          <p className="text-center text-[12px] leading-5 text-[#6b7b96]">
            {t("manage.requestHint")}
          </p>
        </>
      ) : open ? (
        <p className="rounded-[12px] bg-[#f7f9fc] px-3 py-3 text-center text-[13.5px] leading-6 text-[#52607a]">
          {t("manage.closed")}
        </p>
      ) : null}
      {booking.business.slug ? (
        <Link
          href={ROUTES.publicBookingPage(booking.business.slug)}
          className="block text-center text-[13.5px] font-bold text-[var(--bk-accent)]"
        >
          {t("manage.bookAgain")}
        </Link>
      ) : null}
    </Frame>
  )
}
