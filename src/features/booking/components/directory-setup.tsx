"use client"

// «احجز مع مدار» in booking settings: the business asks to be shown in Madar's public directory
// (its city and kind), and sees where its request stands. It shows once Madar approves it.

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { ExternalLink, Loader2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppInput, AppSwitch } from "@/components/app"

import { useBookingError } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { BookingDirectoryListing } from "../types/booking.types"
import { Choice } from "./shell"
import { FIELD, FIELD_LABEL, MUTED, PRIMARY_BUTTON } from "./styles"

const CATEGORIES = ["salon", "barber", "clinic", "spa", "sports", "other"] as const

export function DirectorySetup({ canManage }: { canManage: boolean }) {
  const t = useTranslations("booking.settings.directory")
  const explain = useBookingError()
  const [listing, setListing] = useState<BookingDirectoryListing | null>(null)
  const [draft, setDraft] = useState<BookingDirectoryListing | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    bookingService
      .directory()
      .then((found) => {
        setListing(found)
        setDraft(found)
      })
      .catch(() => undefined)
  }, [])

  if (!listing || !draft) return null
  const changed =
    draft.listed !== listing.listed ||
    (draft.city ?? "") !== (listing.city ?? "") ||
    draft.category !== listing.category

  const save = async () => {
    setBusy(true)
    try {
      const saved = await bookingService.saveDirectory({
        listed: draft.listed,
        city: draft.city,
        category: draft.category,
      })
      setListing(saved)
      setDraft(saved)
      toast.success(t(saved.listed ? "asked" : "left"))
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 rounded-[14px] border border-[#e4e9f2] bg-[#fbfcfe] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-extrabold text-[#0b1738]">{t("title")}</h3>
          <p className={cn("mt-0.5 text-[13px] leading-6", MUTED)}>{t("hint")}</p>
        </div>
        <a
          href={ROUTES.explore}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#6d28d9] underline-offset-4 hover:underline"
        >
          <ExternalLink className="size-3.5" />
          {t("open")}
        </a>
      </div>
      {!listing.pageOpen ? (
        <p className="rounded-[12px] bg-[#fff7e6] px-3 py-2.5 text-[12.5px] leading-6 text-[#93370d]">
          {t("pageClosed")}
        </p>
      ) : null}
      {listing.listed && listing.status ? (
        <p
          className={cn(
            "rounded-[12px] px-3 py-2.5 text-[12.5px] leading-6 font-semibold",
            listing.status === "approved"
              ? "bg-[#e7f8ee] text-[#137a41]"
              : listing.status === "rejected"
                ? "bg-[#fef3f2] text-[#b42318]"
                : "bg-[#eef4ff] text-[#1d4fd8]"
          )}
        >
          {t(`status.${listing.status}`)}
        </p>
      ) : null}
      <label className="flex items-start gap-3">
        <AppSwitch
          checked={draft.listed}
          onCheckedChange={(next) => setDraft({ ...draft, listed: next })}
          disabled={!canManage || !listing.pageOpen}
          aria-label={t("switch")}
        />
        <span>
          <span className="block text-[13.5px] font-bold text-[#0b1738]">{t("switch")}</span>
          <span className={cn("block text-[12.5px]", MUTED)}>{t("switchHint")}</span>
        </span>
      </label>
      {draft.listed ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={FIELD_LABEL} htmlFor="directory-city">
              {t("city")}
            </label>
            <AppInput
              id="directory-city"
              className={FIELD}
              maxLength={60}
              placeholder={t("cityPlaceholder")}
              value={draft.city ?? ""}
              onChange={(event) => setDraft({ ...draft, city: event.target.value })}
            />
          </div>
          <div>
            <span className={FIELD_LABEL}>{t("category")}</span>
            <Choice
              value={draft.category}
              ariaLabel={t("category")}
              onChange={(next) =>
                setDraft({ ...draft, category: next as BookingDirectoryListing["category"] })
              }
              options={CATEGORIES.map((key) => ({ value: key, label: t(`categories.${key}`) }))}
            />
          </div>
        </div>
      ) : null}
      {canManage && changed ? (
        <button type="button" className={cn(PRIMARY_BUTTON, "h-10")} disabled={busy} onClick={save}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {t(draft.listed ? "save" : "saveLeave")}
        </button>
      ) : null}
    </div>
  )
}
