"use client"

// Apple Pay on the booking's online payment: the steps the business takes once, in its Moyasar
// account and here. Apple shows its button only on a website verified for the business, so the
// payment happens on the business's own address; this box gives that address, keeps Moyasar's
// verification file, says whether the file is really answered there, and holds the switch.

import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Copy, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppSwitch } from "@/components/app"

import { useBookingError } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { BookingApplePay } from "../types/booking.types"
import { MUTED, SECONDARY_BUTTON } from "./styles"

const MAX_FILE_BYTES = 32_000

export function ApplePaySetup({ canManage }: { canManage: boolean }) {
  const t = useTranslations("booking.settings.applePay")
  const explain = useBookingError()
  const [status, setStatus] = useState<BookingApplePay | null>(null)
  const [busy, setBusy] = useState<"file" | "check" | "switch" | null>(null)
  const [reachable, setReachable] = useState<boolean | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    bookingService
      .applePay()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])

  // Not offered by Madar yet, or the page has no address of its own: nothing to show.
  if (!status?.available || !status.host) return null
  const host = status.host

  const run = async (kind: "file" | "check" | "switch", work: () => Promise<void>) => {
    setBusy(kind)
    try {
      await work()
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(null)
    }
  }

  const chosen = (file: File | undefined) => {
    if (!file) return
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      toast.error(t("fileInvalid"))
      return
    }
    void run("file", async () => {
      const saved = await bookingService.saveApplePay({
        file: await file.text(),
        enabled: status.enabled,
      })
      setStatus(saved)
      setReachable(null)
      toast.success(t("fileSaved"))
    })
  }

  const check = () =>
    run("check", async () => setReachable((await bookingService.checkApplePay()).reachable))

  const flip = (enabled: boolean) =>
    run("switch", async () => setStatus(await bookingService.saveApplePay({ enabled })))

  const copy = () =>
    navigator.clipboard
      .writeText(host)
      .then(() => toast.success(t("copied")))
      .catch(() => undefined)

  return (
    <div className="space-y-4 rounded-[14px] border border-[#e4e9f2] bg-[#fbfcfe] p-4">
      <div>
        <h3 className="text-[15px] font-extrabold text-[#0b1738]">{t("title")}</h3>
        <p className={cn("mt-0.5 text-[13px] leading-6", MUTED)}>{t("hint")}</p>
      </div>
      {status.moved ? (
        <p
          role="alert"
          className="rounded-[12px] bg-[#fff7e6] px-3 py-2.5 text-[12.5px] leading-6 text-[#93370d]"
        >
          {t("moved")}
        </p>
      ) : null}
      <ol className="space-y-4 text-[13px] leading-6 text-[#344054]">
        <li>
          <p className="font-bold">{t("step1")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code
              dir="ltr"
              className="rounded-[10px] border border-[#e1e7f0] bg-white px-3 py-2 text-[13px] font-semibold text-[#0b1738]"
            >
              {host}
            </code>
            <button type="button" className={cn(SECONDARY_BUTTON, "h-10")} onClick={copy}>
              <Copy className="size-4" />
              {t("copy")}
            </button>
          </div>
        </li>
        <li>
          <p className="font-bold">{t("step2")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <input
              ref={picker}
              type="file"
              className="hidden"
              onChange={(event) => {
                chosen(event.target.files?.[0])
                event.target.value = ""
              }}
            />
            <button
              type="button"
              className={cn(SECONDARY_BUTTON, "h-10")}
              disabled={!canManage || busy !== null}
              onClick={() => picker.current?.click()}
            >
              {busy === "file" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              {status.fileSet ? t("fileChange") : t("fileChoose")}
            </button>
            {status.fileSet ? (
              <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#137a41]">
                <Check className="size-4" />
                {t("fileSet")}
              </span>
            ) : null}
          </div>
        </li>
        <li>
          <p className="font-bold">{t("step3")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={cn(SECONDARY_BUTTON, "h-10")}
              disabled={!canManage || !status.fileSet || busy !== null}
              onClick={check}
            >
              {busy === "check" ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("check")}
            </button>
            {reachable === true ? (
              <span className="text-[12.5px] font-semibold text-[#137a41]">{t("checkOk")}</span>
            ) : null}
            {reachable === false ? (
              <span role="alert" className="text-[12.5px] font-semibold text-[#b42318]">
                {t("checkFailed")}
              </span>
            ) : null}
          </div>
        </li>
        <li>
          <label className="flex items-start gap-3">
            <AppSwitch
              checked={status.enabled}
              onCheckedChange={flip}
              disabled={!canManage || !status.fileSet || busy !== null}
              aria-label={t("switch")}
            />
            <span>
              <span className="block font-bold">{t("switch")}</span>
              <span className={cn("block text-[12.5px]", MUTED)}>{t("switchHint")}</span>
            </span>
          </label>
        </li>
      </ol>
    </div>
  )
}
