"use client"

// The cashier of Madar Booking: selling services at the counter to someone who walked in. Tap
// the services, choose who gives each and how it is paid, and charge. Each service sold becomes
// a finished, paid visit with its tax invoice -- the same as a visit that was booked.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Loader2, Minus, Plus, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppInput } from "@/components/app"

import { today, useBookingAccess, useBookingError, useBookingFormat } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type { BookingProvider, BookingServiceItem, CashierSale } from "../types/booking.types"
import { BookingPage, Choice, Empty, LoadFailed, Loading } from "./shell"
import { FIELD, FIELD_LABEL, MUTED, PANEL, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./styles"

const ALL = "__all__"
const MODE_KEY = "madar.booking.cashier.mode"

interface Line {
  key: number
  serviceId: string
  providerId: string
}

export function BookingCashierPage() {
  const t = useTranslations("booking.cashier")
  const explain = useBookingError()
  const format = useBookingFormat()
  const { canManage } = useBookingAccess()
  const [loaded, setLoaded] = useState<{
    services: BookingServiceItem[]
    providers: BookingProvider[]
    methods: Array<{ code: string; name: string }>
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  // "Fast" keeps to the services and the charge button; "full" adds the customer and who gives
  // each service.
  const [fast, setFast] = useState(false)
  const [category, setCategory] = useState(ALL)
  const [search, setSearch] = useState("")
  const [lines, setLines] = useState<Line[]>([])
  const [staff, setStaff] = useState("")
  const [method, setMethod] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [busy, setBusy] = useState(false)
  const [sold, setSold] = useState<CashierSale | null>(null)
  // What each service really costs today (an automatic offer may apply), asked once per
  // service when it is first added.
  const [prices, setPrices] = useState<Record<string, { total: number; offer: string | null }>>({})

  useEffect(() => {
    try {
      setFast(window.localStorage.getItem(MODE_KEY) === "fast")
    } catch {
      // No storage here: the full mode it is.
    }
  }, [])
  useEffect(() => {
    setFailed(false)
    Promise.all([
      bookingService.services(),
      bookingService.providers(),
      bookingService.cashierOptions(),
    ])
      .then(([services, providers, options]) => {
        setLoaded({
          services: services.filter((one) => one.isActive),
          providers: providers.filter((one) => one.isActive),
          methods: options.methods,
        })
        setMethod(
          (current) =>
            current ||
            (options.methods.find((one) => one.code === "cash") ?? options.methods[0])?.code ||
            ""
        )
      })
      .catch(() => setFailed(true))
  }, [turn])

  const services = useMemo(() => loaded?.services ?? [], [loaded])
  const providers = useMemo(() => loaded?.providers ?? [], [loaded])
  const categories = useMemo(
    () => [...new Set(services.map((one) => one.category).filter((one): one is string => !!one))],
    [services]
  )
  const shown = services.filter(
    (one) =>
      (category === ALL || one.category === category) &&
      (!search.trim() || one.name.toLowerCase().includes(search.trim().toLowerCase()))
  )
  // Who can give a service: the people it is assigned to.
  const givers = (serviceId: string) =>
    providers.filter((provider) => provider.serviceIds.includes(serviceId))
  const priceOf = (serviceId: string) =>
    prices[serviceId]?.total ?? services.find((one) => one.id === serviceId)?.price ?? 0
  const total =
    Math.round(lines.reduce((sum, line) => sum + priceOf(line.serviceId), 0) * 100) / 100

  const add = (service: BookingServiceItem) => {
    const able = givers(service.id)
    if (able.length === 0) {
      toast.error(t("noStaff", { service: service.name }))
      return
    }
    const providerId = (able.find((one) => one.id === staff) ?? able[0]).id
    setSold(null)
    if (!prices[service.id]) {
      bookingService
        .quote({ serviceId: service.id, partySize: 1, date: today() })
        .then((quote) =>
          setPrices((current) => ({
            ...current,
            [service.id]: { total: quote.total, offer: quote.promotion?.name ?? null },
          }))
        )
        .catch(() => undefined)
    }
    setLines((current) => [
      ...current,
      { key: Date.now() + current.length, serviceId: service.id, providerId },
    ])
  }

  const charge = async () => {
    if (lines.length === 0 || !method || busy) return
    setBusy(true)
    try {
      const sale = await bookingService.cashierSale({
        customerName: fast ? null : customerName.trim() || null,
        customerPhone: fast ? null : customerPhone.trim() || null,
        paymentMethod: method,
        items: lines.map((line) => ({ serviceId: line.serviceId, providerId: line.providerId })),
      })
      setSold(sale)
      setLines([])
      setCustomerName("")
      setCustomerPhone("")
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }

  const setMode = (next: boolean) => {
    setFast(next)
    try {
      window.localStorage.setItem(MODE_KEY, next ? "fast" : "full")
    } catch {
      // Not remembered, that is all.
    }
  }

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        <div className="flex h-10 items-center rounded-[10px] border border-[#e1e7f0] bg-white p-0.5">
          {[true, false].map((entry) => (
            <button
              key={String(entry)}
              type="button"
              aria-pressed={fast === entry}
              onClick={() => setMode(entry)}
              className={cn(
                "h-full rounded-[8px] px-3 text-[13px] font-semibold transition",
                fast === entry ? "bg-[#6d28d9] text-white" : "text-[#3b4a66] hover:bg-[#f7f9fc]"
              )}
            >
              {t(entry ? "fast" : "full")}
            </button>
          ))}
        </div>
      }
    >
      {failed ? (
        <LoadFailed onRetry={() => setTurn((now) => now + 1)} />
      ) : !loaded ? (
        <Loading />
      ) : services.length === 0 ? (
        <div className={PANEL}>
          <Empty title={t("noServicesTitle")}>{t("noServicesHint")}</Empty>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <div className={cn(PANEL, "space-y-3 p-4")}>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#98a2b3]" />
              <AppInput
                className={cn(FIELD, "ps-9")}
                placeholder={t("search")}
                aria-label={t("search")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {categories.length > 0 ? (
              <div className="flex gap-1.5 overflow-x-auto">
                {[ALL, ...categories].map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={category === entry}
                    onClick={() => setCategory(entry)}
                    className={cn(
                      "h-9 shrink-0 rounded-full border px-3 text-[12.5px] font-semibold whitespace-nowrap transition",
                      category === entry
                        ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                        : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
                    )}
                  >
                    {entry === ALL ? t("allCategories") : entry}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {shown.map((service) => (
                <button
                  key={service.id}
                  type="button"
                  disabled={!canManage}
                  onClick={() => add(service)}
                  className="flex min-h-[92px] flex-col justify-between rounded-[14px] border border-[#e1e7f0] bg-white p-3 text-start transition hover:border-[#6d28d9] hover:bg-[#faf8ff] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="text-[13.5px] leading-5 font-bold text-[#0b1738]">
                    {service.name}
                  </span>
                  <span className="mt-2 flex items-center justify-between gap-2 text-[12.5px]">
                    <span className="font-bold text-[#6d28d9]">{format.money(service.price)}</span>
                    <span className={MUTED}>{format.duration(service.durationMinutes)}</span>
                  </span>
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className={cn("py-6 text-center text-[13px]", MUTED)}>{t("noMatch")}</p>
            ) : null}
          </div>

          <div className={cn(PANEL, "flex flex-col gap-3 p-4 lg:sticky lg:top-4 lg:self-start")}>
            {sold ? (
              <div className="rounded-[14px] bg-[#e7f8ee] p-4 text-[#137a41]">
                <p className="flex items-center gap-2 text-[15px] font-extrabold">
                  <Check className="size-5" />
                  {t("sold", { total: format.money(sold.total) })}
                </p>
                <ul className="mt-2 space-y-1 text-[12.5px] text-[#0b1738]">
                  {sold.visits.map((visit) => (
                    <li key={visit.id} className="flex justify-between gap-2">
                      <span>
                        {visit.serviceName} · {visit.providerName}
                      </span>
                      <span className={MUTED}>
                        {visit.invoiceNumber
                          ? t("invoice", { number: visit.invoiceNumber })
                          : t("noInvoice")}
                      </span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={ROUTES.invoices}
                  className="mt-3 inline-block text-[13px] font-bold text-[#6d28d9] underline-offset-4 hover:underline"
                >
                  {t("openInvoices")}
                </Link>
              </div>
            ) : null}
            <h2 className="text-[15px] font-extrabold text-[#0b1738]">{t("cart")}</h2>
            {lines.length === 0 ? (
              <p className={cn("py-6 text-center text-[13px]", MUTED)}>{t("cartEmpty")}</p>
            ) : (
              <ul className="space-y-2">
                {lines.map((line) => {
                  const service = services.find((one) => one.id === line.serviceId)
                  const able = givers(line.serviceId)
                  return (
                    <li key={line.key} className="rounded-[12px] border border-[#eef1f6] p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-bold text-[#0b1738]">
                          {service?.name}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold">
                            {format.money(priceOf(line.serviceId))}
                          </span>
                          <button
                            type="button"
                            aria-label={t("remove")}
                            className="flex size-8 items-center justify-center rounded-[8px] text-[#b42318] hover:bg-[#fef3f2]"
                            onClick={() =>
                              setLines((current) => current.filter((one) => one.key !== line.key))
                            }
                          >
                            {fast ? <Minus className="size-4" /> : <Trash2 className="size-4" />}
                          </button>
                        </span>
                      </div>
                      {!fast && able.length > 1 ? (
                        <Choice
                          className="mt-2"
                          value={line.providerId}
                          ariaLabel={t("staff")}
                          onChange={(next) =>
                            setLines((current) =>
                              current.map((one) =>
                                one.key === line.key ? { ...one, providerId: next } : one
                              )
                            )
                          }
                          options={able.map((one) => ({ value: one.id, label: one.name }))}
                        />
                      ) : (
                        <p className={cn("mt-1 text-[12px]", MUTED)}>
                          {able.find((one) => one.id === line.providerId)?.name}
                        </p>
                      )}
                      {prices[line.serviceId]?.offer ? (
                        <p className="mt-1 text-[12px] font-semibold text-[#137a41]">
                          {t("offer", { name: prices[line.serviceId].offer ?? "" })}
                        </p>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
            {providers.length > 1 ? (
              <div>
                <span className={FIELD_LABEL}>{t("defaultStaff")}</span>
                <Choice
                  value={staff || providers[0].id}
                  onChange={setStaff}
                  ariaLabel={t("defaultStaff")}
                  options={providers.map((one) => ({ value: one.id, label: one.name }))}
                />
              </div>
            ) : null}
            {!fast ? (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={FIELD_LABEL} htmlFor="cashier-name">
                    {t("customerName")}
                  </label>
                  <AppInput
                    id="cashier-name"
                    className={FIELD}
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                  />
                </div>
                <div>
                  <label className={FIELD_LABEL} htmlFor="cashier-phone">
                    {t("customerPhone")}
                  </label>
                  <AppInput
                    id="cashier-phone"
                    dir="ltr"
                    inputMode="tel"
                    className={FIELD}
                    value={customerPhone}
                    onChange={(event) => setCustomerPhone(event.target.value)}
                  />
                </div>
              </div>
            ) : null}
            <div>
              <span className={FIELD_LABEL}>{t("method")}</span>
              {loaded.methods.length === 0 ? (
                <p role="alert" className="text-[12.5px] font-semibold text-[#b42318]">
                  {t("noMethods")}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {loaded.methods.map((entry) => (
                    <button
                      key={entry.code}
                      type="button"
                      aria-pressed={method === entry.code}
                      onClick={() => setMethod(entry.code)}
                      className={cn(
                        "h-9 rounded-full border px-3 text-[12.5px] font-semibold transition",
                        method === entry.code
                          ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                          : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
                      )}
                    >
                      {entry.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[#eef1f6] pt-3">
              <span className="text-[13px] font-semibold text-[#52607a]">{t("total")}</span>
              <span className="text-[20px] font-extrabold text-[#0b1738]">
                {format.money(total)}
              </span>
            </div>
            <button
              type="button"
              className={cn(PRIMARY_BUTTON, "h-12 w-full text-[15px]")}
              disabled={!canManage || lines.length === 0 || !method || busy}
              onClick={() => void charge()}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {t("charge", { total: format.money(total) })}
            </button>
            {lines.length > 0 ? (
              <button type="button" className={SECONDARY_BUTTON} onClick={() => setLines([])}>
                {t("clear")}
              </button>
            ) : null}
            <p className={cn("text-[12px] leading-5", MUTED)}>{t("note")}</p>
          </div>
        </div>
      )}
    </BookingPage>
  )
}
