"use client"

// السلات المتروكة: customers who started a booking online and never paid. Each can be reminded
// on WhatsApp with a link that opens the same service again; the ones who came back are marked.

import { useTranslations } from "next-intl"
import { Check, MessageCircle } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { dayOf, useBookingFormat, useLoad } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import { BookingPage, Empty, LoadFailed, Loading } from "./shell"
import { MUTED, PANEL, SECONDARY_BUTTON, TD, TH } from "./styles"

// A phone number the way wa.me wants it.
function whatsAppNumber(raw: string | null): string | null {
  let digits = (raw ?? "").replace(/[^\d+]/g, "")
  if (digits.startsWith("+")) digits = digits.slice(1)
  else if (digits.startsWith("00")) digits = digits.slice(2)
  else if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

export function BookingAbandonedPage() {
  const t = useTranslations("booking.abandoned")
  const format = useBookingFormat()
  const carts = useLoad(() => bookingService.abandonedCarts(), [])
  const settings = useLoad(() => bookingService.settings(), [])
  const slug = settings.data?.slug ?? null

  const remind = (cart: NonNullable<typeof carts.data>["items"][number]) => {
    const number = whatsAppNumber(cart.customerPhone)
    if (!number || !slug) return null
    const link = `${window.location.origin}${ROUTES.publicBookingPage(slug)}/?service=${cart.serviceId}`
    return `https://wa.me/${number}?text=${encodeURIComponent(
      t("message", { name: cart.customerName, service: cart.serviceName, link })
    )}`
  }

  return (
    <BookingPage title={t("title")} subtitle={t("subtitle")}>
      {carts.failed ? (
        <LoadFailed onRetry={carts.reload} />
      ) : carts.data === null ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                [t("waiting"), format.number(carts.data.waiting)],
                [t("openValue"), format.money(carts.data.openValue)],
                [t("recovered"), format.number(carts.data.recovered)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className={cn(PANEL, "p-4")}>
                <p className={cn("text-[12.5px] font-semibold", MUTED)}>{label}</p>
                <p className="mt-1 text-[20px] font-extrabold text-[#0b1738]">{value}</p>
              </div>
            ))}
          </div>
          <div className={cn(PANEL, "overflow-hidden")}>
            {carts.data.items.length === 0 ? (
              <Empty title={t("emptyTitle")}>{t("emptyHint")}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse">
                  <thead>
                    <tr>
                      <th className={TH}>{t("columns.customer")}</th>
                      <th className={TH}>{t("columns.service")}</th>
                      <th className={TH}>{t("columns.value")}</th>
                      <th className={TH}>{t("columns.left")}</th>
                      <th className={TH} />
                    </tr>
                  </thead>
                  <tbody>
                    {carts.data.items.map((cart) => {
                      const link = remind(cart)
                      return (
                        <tr key={cart.bookingId} className="border-b border-[#eef1f6]">
                          <td className={TD}>
                            <span className="block font-semibold">{cart.customerName}</span>
                            {cart.customerPhone ? (
                              <span className={cn("block text-[12.5px]", MUTED)} dir="ltr">
                                {cart.customerPhone}
                              </span>
                            ) : null}
                          </td>
                          <td className={TD}>{cart.serviceName}</td>
                          <td className={cn(TD, "whitespace-nowrap")}>
                            {format.money(cart.price)}
                          </td>
                          <td className={TD}>
                            {format.day(dayOf(cart.leftAt), "short")} · {format.time(cart.leftAt)}
                          </td>
                          <td className={cn(TD, "text-end")}>
                            {cart.recovered ? (
                              <span className="inline-flex items-center gap-1 text-[12.5px] font-bold text-[#137a41]">
                                <Check className="size-4" />
                                {t("cameBack")}
                              </span>
                            ) : link ? (
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className={cn(SECONDARY_BUTTON, "h-9")}
                              >
                                <MessageCircle className="size-4 text-[#16a34a]" />
                                {t("remind")}
                              </a>
                            ) : (
                              <span className={cn("text-[12.5px]", MUTED)}>{t("noPhone")}</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </BookingPage>
  )
}
