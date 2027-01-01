"use client"

// الظهور في البحث والبكسلات: how findable the booking page is and what it still lacks, the
// wording search engines show for it, and the business's own advertising pixels on it.

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, X } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppInput } from "@/components/app"

import { useBookingAccess, useBookingError } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { BookingPageExtras } from "../types/booking.types"
import { BookingPage, LoadFailed, Loading } from "./shell"
import { FIELD, FIELD_LABEL, MUTED, PANEL, PRIMARY_BUTTON, TEXTAREA } from "./styles"

const CHECKS = [
  "name",
  "description",
  "logo",
  "cover",
  "address",
  "phone",
  "map",
  "services",
] as const
const PIXELS = [
  ["meta", "1234567890123456"],
  ["snap", "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"],
  ["tiktok", "CXXXXXXXXXXXXXXXXXXX"],
  ["ga", "G-XXXXXXXXXX"],
  ["gtm", "GTM-XXXXXXX"],
] as const

export function BookingSeoPage() {
  const t = useTranslations("booking.seo")
  const explain = useBookingError()
  const { canManage } = useBookingAccess()
  const [loaded, setLoaded] = useState<BookingPageExtras | null>(null)
  const [draft, setDraft] = useState<BookingPageExtras | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    bookingService
      .pageExtras()
      .then((found) => {
        setLoaded(found)
        setDraft(found)
      })
      .catch(() => setFailed(true))
  }, [])

  const save = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const saved = await bookingService.savePageExtras({
        seoTitle: draft.seoTitle,
        seoDescription: draft.seoDescription,
        pixels: draft.pixels,
      })
      setLoaded(saved)
      setDraft(saved)
      toast.success(t("saved"))
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        canManage && draft ? (
          <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={save}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("save")}
          </button>
        ) : null
      }
    >
      {failed ? (
        <LoadFailed onRetry={() => window.location.reload()} />
      ) : !loaded || !draft ? (
        <Loading />
      ) : (
        <fieldset disabled={!canManage} className="grid gap-4 lg:grid-cols-2">
          <div className={cn(PANEL, "space-y-3 p-5")}>
            <div className="flex items-center gap-4">
              <span
                className={cn(
                  "flex size-16 shrink-0 items-center justify-center rounded-full text-[20px] font-extrabold",
                  loaded.score >= 75
                    ? "bg-[#e7f8ee] text-[#137a41]"
                    : loaded.score >= 40
                      ? "bg-[#fff7e6] text-[#93370d]"
                      : "bg-[#fef3f2] text-[#b42318]"
                )}
              >
                {loaded.score}
              </span>
              <div>
                <h2 className="text-[16px] font-extrabold text-[#0b1738]">{t("score")}</h2>
                <p className={cn("text-[13px] leading-6", MUTED)}>{t("scoreHint")}</p>
              </div>
            </div>
            <ul className="space-y-1.5">
              {CHECKS.map((key) => {
                const done = !loaded.missing.includes(key)
                return (
                  <li key={key} className="flex items-center gap-2 text-[13px]">
                    {done ? (
                      <Check className="size-4 text-[#137a41]" />
                    ) : (
                      <X className="size-4 text-[#b42318]" />
                    )}
                    <span className={done ? "text-[#52607a]" : "font-semibold text-[#0b1738]"}>
                      {t(`checks.${key}`)}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
          <div className={cn(PANEL, "space-y-3 p-5")}>
            <h2 className="text-[16px] font-extrabold text-[#0b1738]">{t("wording")}</h2>
            <div>
              <label className={FIELD_LABEL} htmlFor="seo-title">
                {t("seoTitle")}
              </label>
              <AppInput
                id="seo-title"
                className={FIELD}
                maxLength={70}
                value={draft.seoTitle ?? ""}
                onChange={(event) => setDraft({ ...draft, seoTitle: event.target.value })}
              />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="seo-description">
                {t("seoDescription")}
              </label>
              <textarea
                id="seo-description"
                rows={3}
                maxLength={200}
                className={TEXTAREA}
                value={draft.seoDescription ?? ""}
                onChange={(event) => setDraft({ ...draft, seoDescription: event.target.value })}
              />
              <p className={cn("mt-1 text-[12px]", MUTED)}>{t("seoHint")}</p>
            </div>
          </div>
          <div className={cn(PANEL, "space-y-3 p-5 lg:col-span-2")}>
            <div>
              <h2 className="text-[16px] font-extrabold text-[#0b1738]">{t("pixels")}</h2>
              <p className={cn("mt-0.5 text-[13px] leading-6", MUTED)}>{t("pixelsHint")}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {PIXELS.map(([name, placeholder]) => (
                <div key={name}>
                  <label className={FIELD_LABEL} htmlFor={`pixel-${name}`}>
                    {t(`pixel.${name}`)}
                  </label>
                  <AppInput
                    id={`pixel-${name}`}
                    dir="ltr"
                    spellCheck={false}
                    autoComplete="off"
                    className={FIELD}
                    placeholder={placeholder}
                    value={draft.pixels[name] ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        pixels: { ...draft.pixels, [name]: event.target.value.trim() || null },
                      })
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        </fieldset>
      )}
    </BookingPage>
  )
}
