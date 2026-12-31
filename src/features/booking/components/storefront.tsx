"use client"

// The business's public page before a service is chosen: its own small website. The cover
// picture across the top, the business's card over it (logo, name, rating, where it is and the
// ways to reach it), then one page to scroll: the services as a tidy list to book from, what the
// business says about itself with its pictures and its team, and what customers said. A bar at
// the foot of a phone's screen keeps "book now" in reach.

import { useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import {
  AtSign,
  CalendarDays,
  Check,
  ChevronLeft,
  Clock,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Share2,
  Sparkles,
  Star,
  Users,
} from "lucide-react"

import { cn } from "@/lib/utils"

import { useBookingFormat } from "../hooks/use-booking"
import { whatsAppNumber } from "../services/whatsapp-number"
import type { PublicBookingPage } from "../types/booking.types"
import { CARD, DEFAULT_ACCENT, Logo, MUTED, PublicShell, SOFT } from "./public-kit"

import type { Locale } from "@/i18n/locales"

export { DEFAULT_ACCENT }
const WRAP = "mx-auto w-full max-w-[1120px] px-4 sm:px-6"
const ALL = "__all__"

type Service = PublicBookingPage["services"][number]
type Part = "services" | "about" | "reviews"

function Stars({ rating, size = "size-4" }: { rating: number; size?: string }) {
  return (
    <span className="inline-flex gap-0.5" dir="ltr" aria-label={`${rating}/5`}>
      {[1, 2, 3, 4, 5].map((value) => (
        <Star
          key={value}
          className={cn(
            size,
            value <= Math.round(rating) ? "fill-[#f59e0b] text-[#f59e0b]" : "text-[#d9dee8]"
          )}
        />
      ))}
    </span>
  )
}

// A service as one row: its picture (or a mark in the business's colour), what it is, how long
// and how much, and the way to book it. The whole row is the button.
function ServiceRow({ service, onPick }: { service: Service; onPick: () => void }) {
  const t = useTranslations("booking.store")
  const format = useBookingFormat()
  const price =
    service.options.length > 0
      ? t("from", {
          amount: format.money(Math.min(...service.options.map((option) => option.price))),
        })
      : format.money(service.price)
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn(
        CARD,
        "group flex w-full items-center gap-3.5 p-3 text-start transition hover:border-[color-mix(in_srgb,var(--bk-accent)_45%,white)] hover:shadow-[0_10px_28px_rgba(16,24,40,0.07)] sm:p-3.5"
      )}
    >
      <span
        className={cn(
          "relative flex size-[72px] shrink-0 items-center justify-center overflow-hidden rounded-[16px] text-[var(--bk-accent)] sm:size-[84px]",
          SOFT
        )}
      >
        {service.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the business's own picture, shown as-is
          <img src={service.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <Sparkles className="size-7 opacity-70" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] font-extrabold text-[#101828]">
          {service.name}
        </span>
        {service.description ? (
          <span className={cn("mt-0.5 line-clamp-1 block text-[13px]", MUTED)}>
            {service.description}
          </span>
        ) : null}
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] font-semibold text-[#475467]">
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5" />
            {format.duration(service.durationMinutes)}
          </span>
          {service.capacity > 1 ? (
            <span className="inline-flex items-center gap-1">
              <Users className="size-3.5" />
              {t("group", { count: service.capacity })}
            </span>
          ) : null}
        </span>
        {service.offer && service.offer.daysOfWeek.length > 0 ? (
          <span className="mt-1 block text-[12px] font-bold text-[#be123c]">
            {t("offerDays", {
              days: [6, 0, 1, 2, 3, 4, 5]
                .filter((day) => service.offer?.daysOfWeek.includes(day))
                .map((day) => format.weekday(day))
                .join("، "),
            })}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-2">
        {service.offer ? (
          <span
            className="rounded-full bg-[#fff1f2] px-2.5 py-1 text-[11.5px] font-extrabold text-[#be123c]"
            title={service.offer.name}
          >
            {t("offer", {
              value:
                service.offer.kind === "percent"
                  ? `${service.offer.value}%`
                  : format.money(service.offer.value),
            })}
          </span>
        ) : null}
        <span className="text-[15px] font-black text-[#101828]">{price}</span>
        <span className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--bk-accent)] px-4 text-[13px] font-extrabold text-white transition group-hover:brightness-95">
          {t("book")}
          <ChevronLeft className="size-3.5 ltr:rotate-180" />
        </span>
      </span>
    </button>
  )
}

function Heading({ children, note }: { children: React.ReactNode; note?: string | null }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <h2 className="text-[20px] font-black sm:text-[22px]">{children}</h2>
      {note ? <span className={cn("text-[13px] font-semibold", MUTED)}>{note}</span> : null}
    </div>
  )
}

export function Storefront({
  page,
  slug,
  onPick,
  account,
}: {
  page: PublicBookingPage
  slug: string
  onPick: (service: Service) => void
  // Who this browser is on the page, once it has booked here before.
  account: { name: string; unread: number } | null
}) {
  const t = useTranslations("booking.store")
  const locale = useLocale() as Locale
  const [category, setCategory] = useState(ALL)
  const [copied, setCopied] = useState(false)
  const parts = useRef<Record<Part, HTMLElement | null>>({
    services: null,
    about: null,
    reviews: null,
  })
  const categories = useMemo(
    () => [
      ...new Set(page.services.map((service) => service.category).filter(Boolean) as string[]),
    ],
    [page.services]
  )
  const shown =
    category === ALL
      ? page.services
      : page.services.filter((service) => service.category === category)
  // Under each kind's own name when everything is shown and the business sorted its services.
  const groups =
    category === ALL && categories.length > 1
      ? [
          ...categories.map((name) => ({
            name,
            services: page.services.filter((service) => service.category === name),
          })),
          {
            name: t("other"),
            services: page.services.filter((service) => !service.category),
          },
        ].filter((group) => group.services.length > 0)
      : [{ name: null, services: shown }]
  const reviews = page.reviews && page.reviews.count > 0 ? page.reviews : null
  const hasAbout = Boolean(page.description) || page.gallery.length > 0 || page.providers.length > 0
  const dateOf = (instant: string) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(instant))

  const go = (part: Part) =>
    parts.current[part]?.scrollIntoView({ behavior: "smooth", block: "start" })
  const share = async () => {
    const link = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: page.name, url: link })
        return
      }
      await navigator.clipboard.writeText(link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      // The share sheet was closed, or copying is not allowed here: nothing to say.
    }
  }
  const whatsapp = page.phone ? whatsAppNumber(page.phone) : null
  const map =
    page.mapUrl ??
    (page.address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${page.name} ${page.address}`)}`
      : null)
  const TILE =
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-1.5 rounded-[16px] border border-[#e9ecf2] bg-white px-2 py-3 text-[12.5px] font-bold text-[#344054] transition hover:bg-[#f7f8fa]"
  const TAB =
    "h-11 shrink-0 border-b-2 border-transparent px-1 text-[14px] font-bold text-[#475467] transition hover:text-[#101828]"

  return (
    <PublicShell
      accent={page.accentColor}
      business={page}
      slug={slug}
      account={account}
      width="wide"
      flush
    >
      {/* The cover: the business's own picture, or its colour. */}
      <div className="relative h-[190px] overflow-hidden bg-[var(--bk-accent)] sm:h-[280px]">
        {page.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the business's own cover picture
          <img src={page.coverUrl} alt="" className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_85%_0%,color-mix(in_srgb,var(--bk-accent)_55%,white)_0%,transparent_55%),linear-gradient(135deg,var(--bk-accent),color-mix(in_srgb,var(--bk-accent)_55%,#0b1220))]" />
        )}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(11,18,32,0)_35%,rgba(11,18,32,0.55)_100%)]" />
      </div>

      <div className={WRAP}>
        {/* The business's card, over the cover's foot. */}
        <section
          className={cn(
            CARD,
            "relative -mt-14 p-4 shadow-[0_18px_44px_rgba(16,24,40,0.10)] sm:-mt-20 sm:p-6"
          )}
        >
          <div className="flex items-start gap-4">
            <Logo
              name={page.name}
              logoUrl={page.logoUrl}
              className="-mt-10 size-[76px] rounded-[22px] text-[30px] font-black shadow-[0_10px_24px_rgba(16,24,40,0.18)] ring-4 ring-white sm:-mt-14 sm:size-[104px] sm:rounded-[28px]"
            />
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] leading-9 font-black sm:text-[28px] sm:leading-[44px]">
                {page.name}
              </h1>
              {page.tagline ? (
                <p className={cn("text-[14px] leading-6 sm:text-[15px]", MUTED)}>{page.tagline}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => go("services")}
              className="hidden h-12 shrink-0 items-center gap-2 rounded-[14px] bg-[var(--bk-accent)] px-6 text-[15px] font-extrabold text-white shadow-[0_8px_20px_color-mix(in_srgb,var(--bk-accent)_28%,transparent)] transition hover:brightness-95 sm:inline-flex"
            >
              <CalendarDays className="size-[18px]" />
              {t("bookNow")}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13.5px] font-semibold text-[#475467]">
            {reviews ? (
              <button
                type="button"
                onClick={() => go("reviews")}
                className="inline-flex items-center gap-1.5"
              >
                <Star className="size-4 fill-[#f59e0b] text-[#f59e0b]" />
                <span className="font-black text-[#101828]">{reviews.average?.toFixed(1)}</span>
                <span>({t("reviewCount", { count: reviews.count })})</span>
              </button>
            ) : null}
            {page.address ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="size-4 text-[var(--bk-accent)]" />
                {page.address}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="size-4 text-[var(--bk-accent)]" />
              {t("serviceCount", { count: page.services.length })}
            </span>
          </div>

          <div className="mt-4 flex gap-2">
            {page.phone ? (
              <a href={`tel:${page.phone}`} className={TILE}>
                <Phone className="size-5 text-[var(--bk-accent)]" />
                {t("call")}
              </a>
            ) : null}
            {whatsapp ? (
              <a
                href={`https://wa.me/${whatsapp}`}
                target="_blank"
                rel="noreferrer"
                className={TILE}
              >
                <MessageCircle className="size-5 text-[#16a34a]" />
                {t("whatsapp")}
              </a>
            ) : null}
            {map ? (
              <a href={map} target="_blank" rel="noreferrer" className={TILE}>
                <Navigation className="size-5 text-[var(--bk-accent)]" />
                {t("directions")}
              </a>
            ) : null}
            {page.instagramUrl ? (
              <a href={page.instagramUrl} target="_blank" rel="noreferrer" className={TILE}>
                <AtSign className="size-5 text-[#c026d3]" />
                {t("instagram")}
              </a>
            ) : null}
            <button type="button" className={TILE} onClick={() => void share()}>
              {copied ? (
                <Check className="size-5 text-[#16a34a]" />
              ) : (
                <Share2 className="size-5 text-[#344054]" />
              )}
              {copied ? t("linkCopied") : t("share")}
            </button>
          </div>
        </section>

        {/* Where to on the page. */}
        {hasAbout || reviews ? (
          <nav className="sticky top-[60px] z-30 -mx-4 mt-4 flex gap-5 overflow-x-auto border-b border-[#e9ecf2] bg-[#f6f7f9]/95 px-4 backdrop-blur sm:mx-0 sm:px-1">
            <button
              type="button"
              className={cn(TAB, "border-[var(--bk-accent)] text-[var(--bk-accent)]")}
              onClick={() => go("services")}
            >
              {t("tabServices")}
            </button>
            {hasAbout ? (
              <button type="button" className={TAB} onClick={() => go("about")}>
                {t("tabAbout")}
              </button>
            ) : null}
            {reviews ? (
              <button type="button" className={TAB} onClick={() => go("reviews")}>
                {t("tabReviews")}
              </button>
            ) : null}
          </nav>
        ) : null}

        <section
          ref={(node) => {
            parts.current.services = node
          }}
          className="scroll-mt-[120px] pt-6"
        >
          <Heading note={t("serviceCount", { count: page.services.length })}>
            {t("services")}
          </Heading>
          {categories.length > 1 ? (
            <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {[ALL, ...categories].map((entry) => (
                <button
                  key={entry}
                  type="button"
                  aria-pressed={category === entry}
                  onClick={() => setCategory(entry)}
                  className={cn(
                    "h-9 shrink-0 rounded-full border px-4 text-[13px] font-bold transition",
                    category === entry
                      ? "border-[#101828] bg-[#101828] text-white"
                      : "border-[#e1e5ed] bg-white text-[#344054] hover:bg-[#f7f8fa]"
                  )}
                >
                  {entry === ALL ? t("all") : entry}
                </button>
              ))}
            </div>
          ) : null}
          {page.services.length === 0 ? (
            <p className={cn(CARD, "mt-4 px-5 py-14 text-center text-[14px]", MUTED)}>
              {t("noServices")}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.name ?? "all"} className="mt-4">
                {group.name ? (
                  <h3 className="mb-2 text-[14px] font-extrabold text-[#475467]">{group.name}</h3>
                ) : null}
                <div className="grid gap-2.5 lg:grid-cols-2">
                  {group.services.map((service) => (
                    <ServiceRow key={service.id} service={service} onPick={() => onPick(service)} />
                  ))}
                </div>
              </div>
            ))
          )}
        </section>

        {hasAbout ? (
          <section
            ref={(node) => {
              parts.current.about = node
            }}
            className="scroll-mt-[120px] pt-10"
          >
            <Heading>{t("about")}</Heading>
            {page.description ? (
              <p
                className={cn(
                  CARD,
                  "mt-3 p-4 text-[14.5px] leading-8 whitespace-pre-line text-[#344054] sm:p-5"
                )}
              >
                {page.description}
              </p>
            ) : null}
            {page.gallery.length > 0 ? (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {page.gallery.map((picture, index) => (
                  <a
                    key={`${index}:${picture}`}
                    href={picture}
                    target="_blank"
                    rel="noreferrer"
                    className="block aspect-square overflow-hidden rounded-[16px] bg-[#eceff4]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- the business's own picture */}
                    <img
                      src={picture}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover transition hover:scale-105"
                    />
                  </a>
                ))}
              </div>
            ) : null}
            {page.providers.length > 0 ? (
              <>
                <h3 className="mt-6 text-[16px] font-extrabold">{t("team")}</h3>
                <div className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
                  {page.providers.map((provider) => (
                    <div
                      key={provider.id}
                      className={cn(CARD, "flex w-[132px] shrink-0 flex-col items-center p-4")}
                    >
                      <span
                        className={cn(
                          "flex size-14 items-center justify-center rounded-full text-[20px] font-black text-[var(--bk-accent)]",
                          SOFT
                        )}
                      >
                        {provider.name.trim().charAt(0)}
                      </span>
                      <span className="mt-2 w-full truncate text-center text-[14px] font-extrabold">
                        {provider.name}
                      </span>
                      {provider.title ? (
                        <span className={cn("w-full truncate text-center text-[12px]", MUTED)}>
                          {provider.title}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </section>
        ) : null}

        {reviews ? (
          <section
            ref={(node) => {
              parts.current.reviews = node
            }}
            className="scroll-mt-[120px] pt-10"
          >
            <Heading>{t("reviews")}</Heading>
            <div className="mt-3 grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
              <div className={cn(CARD, "flex flex-col items-center justify-center p-6")}>
                <span className="text-[44px] leading-none font-black">
                  {reviews.average?.toFixed(1)}
                </span>
                <span className="mt-2">
                  <Stars rating={reviews.average ?? 0} size="size-5" />
                </span>
                <span className={cn("mt-1.5 text-[13px] font-semibold", MUTED)}>
                  {t("reviewCount", { count: reviews.count })}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {reviews.latest.map((review, index) => (
                  <figure key={index} className={cn(CARD, "p-4")}>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={cn(
                          "flex size-9 items-center justify-center rounded-full text-[14px] font-black text-[var(--bk-accent)]",
                          SOFT
                        )}
                      >
                        {review.customerName.trim().charAt(0)}
                      </span>
                      <figcaption className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-extrabold">
                          {review.customerName}
                        </span>
                        <span className={cn("block truncate text-[12px]", MUTED)}>
                          {review.serviceName ? `${review.serviceName} · ` : ""}
                          {dateOf(review.createdAt)}
                        </span>
                      </figcaption>
                      <Stars rating={review.rating} size="size-3.5" />
                    </div>
                    {review.comment ? (
                      <blockquote className="mt-2.5 text-[13.5px] leading-7 text-[#344054]">
                        {review.comment}
                      </blockquote>
                    ) : null}
                  </figure>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* Room for the bar at the foot of a phone's screen. */}
        <div className="h-20 sm:hidden" />
      </div>

      {page.services.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e9ecf2] bg-white/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
          <button
            type="button"
            onClick={() => go("services")}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--bk-accent)] text-[15.5px] font-extrabold text-white shadow-[0_8px_20px_color-mix(in_srgb,var(--bk-accent)_28%,transparent)]"
          >
            <CalendarDays className="size-[18px]" />
            {t("bookNow")}
          </button>
        </div>
      ) : null}
    </PublicShell>
  )
}
