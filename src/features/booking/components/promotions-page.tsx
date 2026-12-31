"use client"

// Automatic offers: a discount on a visit's price that needs no code. It applies by itself to
// the services it names on the days it runs, in the staff's booking window and on the public
// page alike (the server's `quote` decides: the best running offer wins, a coupon works on top).

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppDialog, AppInput, AppSwitch } from "@/components/app"

import { useBookingAccess, useBookingError, useBookingFormat, useLoad } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { BookingPromotion, BookingPromotionInput } from "../types/booking.types"
import { BookingPage, Choice, DateField, Empty, LoadFailed, Loading } from "./shell"
import {
  FIELD,
  FIELD_LABEL,
  ICON_BUTTON,
  MUTED,
  PANEL,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TD,
  TH,
} from "./styles"

const BLANK: BookingPromotionInput = {
  name: "",
  kind: "percent",
  value: 10,
  maxDiscount: null,
  startsOn: null,
  endsOn: null,
  daysOfWeek: [],
  serviceIds: [],
  isActive: true,
}
// What of an offer is the business's to change.
const inputOf = (entry: BookingPromotion): BookingPromotionInput => ({
  name: entry.name,
  kind: entry.kind,
  value: entry.value,
  maxDiscount: entry.maxDiscount,
  startsOn: entry.startsOn,
  endsOn: entry.endsOn,
  daysOfWeek: entry.daysOfWeek,
  serviceIds: entry.serviceIds,
  isActive: entry.isActive,
})
// The week as Saudi calendars show it: Saturday first.
const WEEK = [6, 0, 1, 2, 3, 4, 5]
const CHIP = "h-10 rounded-full border px-4 text-[13px] font-semibold transition"
const CHIP_ON = "border-[#6d28d9] bg-[#f5f3ff] text-[#6d28d9]"
const CHIP_OFF = "border-[#e1e7f0] bg-white text-[#3b4a66] hover:border-[#6d28d9]/40"

export function BookingPromotionsPage() {
  const t = useTranslations("booking.promotions")
  const format = useBookingFormat()
  const errorText = useBookingError()
  const { canManage } = useBookingAccess()
  const data = useLoad(
    () =>
      Promise.all([bookingService.promotions(), bookingService.services()]).then(
        ([promotions, services]) => ({ promotions, services })
      ),
    []
  )
  const [editing, setEditing] = useState<{
    id: string | null
    draft: BookingPromotionInput
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const draft = editing?.draft

  const set = <K extends keyof BookingPromotionInput>(key: K, value: BookingPromotionInput[K]) =>
    setEditing((current) =>
      current ? { ...current, draft: { ...current.draft, [key]: value } } : current
    )
  const toggle = <T,>(items: T[], item: T) =>
    items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item]

  const act = async (work: () => Promise<unknown>, done: string, close: () => void) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      close()
      data.reload()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const valueOf = (entry: BookingPromotion) =>
    entry.kind === "percent" ? `${entry.value}%` : format.money(entry.value)
  const servicesOf = (entry: BookingPromotion) => {
    if (entry.serviceIds.length === 0) return t("allServices")
    const names = (data.data?.services ?? [])
      .filter((service) => entry.serviceIds.includes(service.id))
      .map((service) => service.name)
    return names.length > 0 ? names.join("، ") : t("allServices")
  }
  const daysOf = (entry: BookingPromotion) =>
    entry.daysOfWeek.length === 0 || entry.daysOfWeek.length === 7
      ? t("everyDay")
      : WEEK.filter((day) => entry.daysOfWeek.includes(day))
          .map((day) => format.weekday(day, "short"))
          .join("، ")
  const periodOf = (entry: BookingPromotion) =>
    entry.startsOn && entry.endsOn
      ? t("between", {
          from: format.day(entry.startsOn, "short"),
          to: format.day(entry.endsOn, "short"),
        })
      : entry.endsOn
        ? t("until", { day: format.day(entry.endsOn, "short") })
        : entry.startsOn
          ? t("since", { day: format.day(entry.startsOn, "short") })
          : t("open")

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        canManage ? (
          <button
            type="button"
            className={PRIMARY_BUTTON}
            onClick={() => setEditing({ id: null, draft: BLANK })}
          >
            <Plus className="size-4" />
            {t("add")}
          </button>
        ) : null
      }
    >
      <div className={cn(PANEL, "overflow-hidden")}>
        {data.failed ? (
          <LoadFailed onRetry={data.reload} />
        ) : data.data === null ? (
          <Loading />
        ) : data.data.promotions.length === 0 ? (
          <Empty title={t("emptyTitle")}>{t("emptyHint")}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse">
              <thead>
                <tr>
                  <th className={TH}>{t("name")}</th>
                  <th className={TH}>{t("discount")}</th>
                  <th className={TH}>{t("when")}</th>
                  <th className={TH}>{t("results")}</th>
                  <th className={TH}>{t("state")}</th>
                  <th className={TH} />
                </tr>
              </thead>
              <tbody>
                {data.data.promotions.map((entry) => (
                  <tr key={entry.id} className="border-b border-[#eef1f6]">
                    <td className={TD}>
                      <span className="font-bold">{entry.name}</span>
                      <span className={cn("block text-[12px]", MUTED)}>{servicesOf(entry)}</span>
                    </td>
                    <td className={cn(TD, "font-bold")}>{valueOf(entry)}</td>
                    <td className={TD}>
                      {periodOf(entry)}
                      <span className={cn("block text-[12px]", MUTED)}>{daysOf(entry)}</span>
                    </td>
                    <td className={TD}>
                      {t("bookings", { count: entry.bookingCount })}
                      {entry.discountTotal > 0 ? (
                        <span className={cn("block text-[12px]", MUTED)}>
                          {t("given", { amount: format.money(entry.discountTotal) })}
                        </span>
                      ) : null}
                    </td>
                    <td className={TD}>
                      {canManage ? (
                        <AppSwitch
                          checked={entry.isActive}
                          aria-label={t("running")}
                          onCheckedChange={(on) => {
                            void act(
                              () =>
                                bookingService.updatePromotion(entry.id, {
                                  ...inputOf(entry),
                                  isActive: on,
                                }),
                              on ? t("started") : t("stopped"),
                              () => undefined
                            )
                          }}
                        />
                      ) : entry.isActive ? (
                        t("running")
                      ) : (
                        t("stopped")
                      )}
                    </td>
                    <td className={TD}>
                      {canManage ? (
                        <span className="flex justify-end gap-2">
                          <button
                            type="button"
                            className={ICON_BUTTON}
                            aria-label={t("edit")}
                            title={t("edit")}
                            onClick={() => setEditing({ id: entry.id, draft: inputOf(entry) })}
                          >
                            <Pencil className="size-4" />
                          </button>
                          <button
                            type="button"
                            className={cn(ICON_BUTTON, "text-[#b42318]")}
                            aria-label={t("remove")}
                            title={t("remove")}
                            onClick={() =>
                              void act(
                                () => bookingService.removePromotion(entry.id),
                                t("removed"),
                                () => undefined
                              )
                            }
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AppDialog
        open={editing !== null}
        onOpenChange={(next) => {
          if (!next && !busy) setEditing(null)
        }}
        title={editing?.id ? t("editTitle") : t("addTitle")}
        description={t("formHint")}
        footer={
          <>
            <button
              type="button"
              className={SECONDARY_BUTTON}
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              className={PRIMARY_BUTTON}
              disabled={
                busy ||
                !draft ||
                draft.name.trim().length < 2 ||
                draft.value <= 0 ||
                (draft.kind === "percent" && draft.value > 100)
              }
              onClick={() => {
                if (!editing) return
                const input = { ...editing.draft, name: editing.draft.name.trim() }
                void act(
                  () =>
                    editing.id
                      ? bookingService.updatePromotion(editing.id, input)
                      : bookingService.createPromotion(input),
                  t("saved"),
                  () => setEditing(null)
                )
              }}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("save")}
            </button>
          </>
        }
      >
        {draft ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={FIELD_LABEL} htmlFor="promotion-name">
                {t("name")}
              </label>
              <AppInput
                id="promotion-name"
                className={FIELD}
                maxLength={80}
                placeholder={t("namePlaceholder")}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
              />
              <p className={cn("mt-1 text-[12px]", MUTED)}>{t("nameHint")}</p>
            </div>
            <div>
              <span className={FIELD_LABEL}>{t("kind")}</span>
              <Choice
                value={draft.kind}
                onChange={(next) => set("kind", next as "percent" | "fixed")}
                ariaLabel={t("kind")}
                options={[
                  { value: "percent", label: t("percent") },
                  { value: "fixed", label: t("fixed") },
                ]}
              />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="promotion-value">
                {draft.kind === "percent" ? t("percentValue") : t("fixedValue")}
              </label>
              <AppInput
                id="promotion-value"
                type="number"
                inputMode="decimal"
                min={0}
                max={draft.kind === "percent" ? 100 : undefined}
                className={FIELD}
                value={draft.value}
                onChange={(event) => set("value", Math.max(0, Number(event.target.value) || 0))}
              />
            </div>
            {draft.kind === "percent" ? (
              <div className="sm:col-span-2">
                <label className={FIELD_LABEL} htmlFor="promotion-max">
                  {t("maxDiscount")}
                </label>
                <AppInput
                  id="promotion-max"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  className={FIELD}
                  placeholder={t("noLimit")}
                  value={draft.maxDiscount ?? ""}
                  onChange={(event) =>
                    set("maxDiscount", Math.max(0, Number(event.target.value) || 0) || null)
                  }
                />
              </div>
            ) : null}
            {(["startsOn", "endsOn"] as const).map((key) => (
              <div key={key}>
                <span className={FIELD_LABEL}>{t(key)}</span>
                <div className="flex items-center gap-2">
                  <DateField
                    className="flex-1"
                    value={draft[key] ?? ""}
                    ariaLabel={t(key)}
                    onChange={(next) => set(key, next)}
                  />
                  {draft[key] ? (
                    <button
                      type="button"
                      className="text-[12.5px] font-semibold text-[#6d28d9]"
                      onClick={() => set(key, null)}
                    >
                      {t("clear")}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            <div className="sm:col-span-2">
              <span className={FIELD_LABEL}>{t("days")}</span>
              <p className={cn("mb-2 text-[12px] leading-5", MUTED)}>{t("daysHint")}</p>
              <div className="flex flex-wrap gap-2">
                {WEEK.map((day) => {
                  const on = draft.daysOfWeek.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set("daysOfWeek", toggle(draft.daysOfWeek, day))}
                      className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
                    >
                      {format.weekday(day)}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="sm:col-span-2">
              <span className={FIELD_LABEL}>{t("services")}</span>
              <p className={cn("mb-2 text-[12px] leading-5", MUTED)}>{t("servicesHint")}</p>
              <div className="flex flex-wrap gap-2">
                {(data.data?.services ?? []).map((service) => {
                  const on = draft.serviceIds.includes(service.id)
                  return (
                    <button
                      key={service.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set("serviceIds", toggle(draft.serviceIds, service.id))}
                      className={cn(CHIP, on ? CHIP_ON : CHIP_OFF)}
                    >
                      {service.name}
                    </button>
                  )
                })}
              </div>
            </div>
            <label className="flex items-center gap-3 sm:col-span-2">
              <AppSwitch
                checked={draft.isActive}
                aria-label={t("running")}
                onCheckedChange={(on) => set("isActive", on)}
              />
              <span className="text-[13.5px] font-semibold text-[#0b1738]">{t("runningHint")}</span>
            </label>
          </div>
        ) : null}
      </AppDialog>
    </BookingPage>
  )
}
