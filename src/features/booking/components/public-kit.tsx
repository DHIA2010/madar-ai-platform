"use client"

// The look every customer-facing page of a business shares: one top bar with the business's
// own logo and the way into the customer's account, the same surfaces, buttons and fields, and
// the business's colour as the accent. A page made of these reads as one website, whichever of
// its screens the customer is on.

import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowRight, CalendarCheck, UserRound } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { cairo } from "@/components/design/fonts"
import { type Locale, localeDirection } from "@/i18n/locales"

export const DEFAULT_ACCENT = "#0b46b8"

// Surfaces and controls.
export const CARD = "rounded-[20px] border border-[#e9ecf2] bg-white"
export const SOFT = "bg-[color-mix(in_srgb,var(--bk-accent)_8%,white)]"
export const INPUT =
  "h-[52px] w-full rounded-[14px] border border-[#dfe3ec] bg-white px-4 text-[15px] text-[#101828] outline-none transition placeholder:text-[#a0a8b8] focus:border-[var(--bk-accent)] focus:ring-4 focus:ring-[color-mix(in_srgb,var(--bk-accent)_14%,transparent)]"
export const BUTTON =
  "inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--bk-accent)] px-5 text-[15.5px] font-extrabold text-white shadow-[0_8px_20px_color-mix(in_srgb,var(--bk-accent)_28%,transparent)] transition hover:brightness-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
export const GHOST =
  "inline-flex h-[48px] items-center justify-center gap-2 rounded-[14px] border border-[#dfe3ec] bg-white px-4 text-[14.5px] font-bold text-[#101828] transition hover:bg-[#f7f8fa] disabled:opacity-50"
export const MUTED = "text-[#667085]"

// The business's logo, or its initial on its colour when it has none.
export function Logo({
  name,
  logoUrl,
  className,
}: {
  name: string
  logoUrl: string | null
  className?: string
}) {
  return logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- the business's own logo, shown as-is
    <img src={logoUrl} alt="" className={cn("shrink-0 object-cover", className)} />
  ) : (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center bg-[var(--bk-accent)] text-white",
        className
      )}
    >
      {name.trim().charAt(0) || <CalendarCheck className="size-1/2" />}
    </span>
  )
}

// The frame of a customer-facing page: the bar on top, the page under it, the small print at
// the bottom. `back` shows a way back in place of the logo's link (a step inside the page).
export function PublicShell({
  accent,
  business,
  slug,
  account,
  back,
  width = "narrow",
  flush = false,
  children,
}: {
  accent?: string | null
  business?: { name: string; logoUrl: string | null } | null
  slug?: string | null
  // Who this browser is on the page, once known; null shows "sign in".
  account?: { name: string; unread: number } | null
  back?: { label: string; onClick: () => void }
  width?: "narrow" | "wide"
  // The page draws its own top section edge to edge (the shop front's cover).
  flush?: boolean
  children: React.ReactNode
}) {
  const locale = useLocale() as Locale
  const t = useTranslations("booking.store")
  const wrap = cn(
    "mx-auto w-full px-4 sm:px-6",
    width === "wide" ? "max-w-[1120px]" : "max-w-[600px]"
  )
  const home = slug ? ROUTES.publicBookingPage(slug) : null
  return (
    <div
      dir={localeDirection(locale)}
      style={{ "--bk-accent": accent ?? DEFAULT_ACCENT } as React.CSSProperties}
      className={cn(cairo.className, "flex min-h-dvh flex-col bg-[#f6f7f9] text-[#101828]")}
    >
      <header className="sticky top-0 z-40 border-b border-[#e9ecf2] bg-white/90 backdrop-blur">
        <div className={cn(wrap, "flex h-[60px] items-center justify-between gap-3")}>
          {back ? (
            <button
              type="button"
              onClick={back.onClick}
              className="-ms-2 inline-flex h-10 items-center gap-1.5 rounded-[12px] px-2 text-[14px] font-bold text-[#344054] hover:bg-[#f2f4f7]"
            >
              <ArrowRight className="size-[18px] ltr:rotate-180" />
              {back.label}
            </button>
          ) : business ? (
            home ? (
              <Link href={home} className="flex min-w-0 items-center gap-2.5">
                <Logo
                  name={business.name}
                  logoUrl={business.logoUrl}
                  className="size-9 rounded-[10px] text-[15px] font-black"
                />
                <span className="truncate text-[15.5px] font-black">{business.name}</span>
              </Link>
            ) : (
              <span className="flex min-w-0 items-center gap-2.5">
                <Logo
                  name={business.name}
                  logoUrl={business.logoUrl}
                  className="size-9 rounded-[10px] text-[15px] font-black"
                />
                <span className="truncate text-[15.5px] font-black">{business.name}</span>
              </span>
            )
          ) : (
            <span />
          )}
          {slug && account !== undefined ? (
            <Link
              href={ROUTES.publicBookingAccount(slug)}
              className="relative inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-[#e9ecf2] bg-white ps-1.5 pe-3.5 text-[13.5px] font-bold transition hover:bg-[#f7f8fa]"
            >
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full text-[12.5px] font-black text-[var(--bk-accent)]",
                  SOFT
                )}
              >
                {account ? account.name.trim().charAt(0) : <UserRound className="size-4" />}
              </span>
              {account ? t("myBookings") : t("signIn")}
              {account && account.unread > 0 ? (
                <span className="absolute -end-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#e11d48] px-1 text-[10.5px] font-black text-white">
                  {account.unread}
                </span>
              ) : null}
            </Link>
          ) : null}
        </div>
      </header>
      <main className={cn("flex-1", flush ? "" : cn(wrap, "space-y-4 py-5"))}>{children}</main>
      <footer className="py-8 text-center text-[12px] text-[#98a2b3]">{t("poweredBy")}</footer>
    </div>
  )
}

// Where the customer is in making a booking: the steps, the done ones ticked.
export function Steps({ labels, at }: { labels: string[]; at: number }) {
  return (
    <ol className="flex items-center gap-2">
      {labels.map((label, index) => (
        <li key={label} className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-black",
              index < at
                ? "bg-[var(--bk-accent)] text-white"
                : index === at
                  ? "bg-[var(--bk-accent)] text-white ring-4 ring-[color-mix(in_srgb,var(--bk-accent)_18%,transparent)]"
                  : "bg-[#eceff4] text-[#98a2b3]"
            )}
          >
            {index < at ? "✓" : index + 1}
          </span>
          <span
            className={cn(
              "truncate text-[12.5px] font-bold",
              index <= at ? "text-[#101828]" : "text-[#98a2b3]"
            )}
          >
            {label}
          </span>
          {index < labels.length - 1 ? (
            <span
              className={cn(
                "h-0.5 min-w-3 flex-1 rounded-full",
                index < at ? "bg-[var(--bk-accent)]" : "bg-[#eceff4]"
              )}
            />
          ) : null}
        </li>
      ))}
    </ol>
  )
}
