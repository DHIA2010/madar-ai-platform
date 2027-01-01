"use client"

// The cashier of Madar Booking: selling services at the counter to someone who walked in. Tap
// the services, choose who gives each and how it is paid, and charge. Each service sold becomes
// a finished, paid visit with its tax invoice -- the same as a visit that was booked.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import {
  CalendarDays,
  Check,
  ClipboardList,
  Loader2,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppInput } from "@/components/app"

import {
  dayOf,
  today,
  useBookingAccess,
  useBookingError,
  useBookingFormat,
  useLoad,
} from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type {
  BookingProvider,
  BookingServiceItem,
  CashierCustomer,
  CashierProduct,
  CashierSale,
  CashierShift,
} from "../types/booking.types"
import { BookingPage, Choice, Empty, LoadFailed, Loading } from "./shell"
import {
  FIELD,
  FIELD_LABEL,
  MUTED,
  PANEL,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TD,
  TH,
} from "./styles"

const ALL = "__all__"

interface Line {
  key: number
  serviceId: string
  providerId: string
}

// The cashier's drawer: the open shift with what it sold and the cash it should hold, opened
// with the cash counted in and closed with the cash counted out.
function ShiftBar({ canManage, turn }: { canManage: boolean; turn: number }) {
  const t = useTranslations("booking.cashier.shift")
  const explain = useBookingError()
  const format = useBookingFormat()
  const [shift, setShift] = useState<CashierShift | null | undefined>(undefined)
  const [asking, setAsking] = useState<"open" | "close" | null>(null)
  const [cash, setCash] = useState("")
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState<{ difference: number; expectedCash: number } | null>(null)

  useEffect(() => {
    bookingService
      .cashierShift()
      .then(setShift)
      .catch(() => setShift(null))
  }, [turn])

  const submit = async () => {
    const amount = Number(cash)
    if (!asking || !(amount >= 0) || cash.trim() === "") return
    setBusy(true)
    try {
      if (asking === "open") {
        setShift(await bookingService.openCashierShift(amount))
        setClosed(null)
      } else {
        const result = await bookingService.closeCashierShift(amount)
        setClosed(result)
        setShift(null)
      }
      setAsking(null)
      setCash("")
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }

  if (shift === undefined) return null
  return (
    <div
      className={cn(
        PANEL,
        "flex flex-wrap items-center justify-between gap-3 px-4 py-3",
        shift ? "border-[#bbf0d0] bg-[#f3fbf6]" : null
      )}
    >
      <div className="min-w-0 text-[13px] leading-6">
        {shift ? (
          <>
            <p className="font-extrabold text-[#137a41]">
              {t("open", {
                number: shift.number ?? "",
                time: format.time(shift.openedAt),
              })}
            </p>
            <p className={MUTED}>
              {t("figures", {
                sales: format.money(shift.sales),
                count: format.number(shift.invoices),
                cash: format.money(shift.expectedCash),
              })}
            </p>
          </>
        ) : (
          <>
            <p className="font-extrabold text-[#0b1738]">{t("none")}</p>
            <p className={MUTED}>
              {closed
                ? t(
                    closed.difference === 0
                      ? "closedEven"
                      : closed.difference > 0
                        ? "closedOver"
                        : "closedShort",
                    { amount: format.money(Math.abs(closed.difference)) }
                  )
                : t("noneHint")}
            </p>
          </>
        )}
      </div>
      {asking ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <AppInput
            autoFocus
            dir="ltr"
            inputMode="decimal"
            className={cn(FIELD, "h-10 w-36")}
            placeholder={t(asking === "open" ? "openingCash" : "countedCash")}
            aria-label={t(asking === "open" ? "openingCash" : "countedCash")}
            value={cash}
            onChange={(event) => setCash(event.target.value.replace(/[^\d.]/g, ""))}
          />
          <button type="submit" className={cn(PRIMARY_BUTTON, "h-10")} disabled={busy || !cash}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t(asking === "open" ? "confirmOpen" : "confirmClose")}
          </button>
          <button
            type="button"
            className={cn(SECONDARY_BUTTON, "h-10")}
            onClick={() => {
              setAsking(null)
              setCash("")
            }}
          >
            {t("cancel")}
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {canManage ? (
            <button
              type="button"
              className={cn(shift ? SECONDARY_BUTTON : PRIMARY_BUTTON, "h-10")}
              onClick={() => setAsking(shift ? "close" : "open")}
            >
              {t(shift ? "close" : "start")}
            </button>
          ) : null}
          <Link href={ROUTES.shifts} className={cn(SECONDARY_BUTTON, "h-10")}>
            {t("all")}
          </Link>
        </div>
      )}
    </div>
  )
}

// الطلبات: what the cashier sold today, newest first, each with its invoice.
function CashierOrders() {
  const t = useTranslations("booking.cashier")
  const format = useBookingFormat()
  const day = today()
  const orders = useLoad(() => bookingService.cashierOrders(day), [day])
  const todays = (orders.data ?? [])
    .filter((order) => dayOf(order.createdAt) === day)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const total = Math.round(todays.reduce((sum, order) => sum + order.totalAmount, 0) * 100) / 100

  return (
    <div className={cn(PANEL, "overflow-hidden")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e9f2] p-4">
        <p className="text-[14px] font-extrabold text-[#0b1738]">
          {t("ordersToday", { count: format.number(todays.length), total: format.money(total) })}
        </p>
        <Link
          href={ROUTES.invoices}
          className="text-[13px] font-bold text-[#6d28d9] underline-offset-4 hover:underline"
        >
          {t("openInvoices")}
        </Link>
      </div>
      {orders.failed ? (
        <LoadFailed onRetry={orders.reload} />
      ) : orders.data === null ? (
        <Loading />
      ) : todays.length === 0 ? (
        <Empty title={t("ordersEmptyTitle")}>{t("ordersEmptyHint")}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>{t("orders.invoice")}</th>
                <th className={TH}>{t("orders.time")}</th>
                <th className={TH}>{t("orders.customer")}</th>
                <th className={TH}>{t("orders.total")}</th>
              </tr>
            </thead>
            <tbody>
              {todays.map((order) => (
                <tr key={order.id} className="border-b border-[#eef1f6]">
                  <td className={cn(TD, "font-semibold")} dir="ltr">
                    {order.invoiceNumber}
                  </td>
                  <td className={TD}>{format.time(order.createdAt)}</td>
                  <td className={TD}>{order.customerName ?? t("walkIn")}</td>
                  <td className={cn(TD, "whitespace-nowrap")}>{format.money(order.totalAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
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
    products: CashierProduct[]
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  // The cashier's own tabs: a new sale, or today's orders (the calendar is a page of its own).
  const [tab, setTab] = useState<"new" | "orders">("new")
  // Moved on after each sale, so the shift's figures are read again.
  const [shiftTurn, setShiftTurn] = useState(0)
  // The customer of the sale: one of the business's own customers, found by name or mobile, or
  // a new one typed in. Left empty, the sale goes to a cash customer.
  const [customer, setCustomer] = useState<CashierCustomer | null>(null)
  const [customerSearch, setCustomerSearch] = useState("")
  const [found, setFound] = useState<CashierCustomer[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [category, setCategory] = useState(ALL)
  const [search, setSearch] = useState("")
  const [lines, setLines] = useState<Line[]>([])
  // The products in the sale, beside the services: each with how many.
  const [goods, setGoods] = useState<Array<{ productId: string; quantity: number }>>([])
  // Which shelf is on show: the services or the products.
  const [shelf, setShelf] = useState<"services" | "products">("services")
  const [staff, setStaff] = useState("")
  const [method, setMethod] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [busy, setBusy] = useState(false)
  const [sold, setSold] = useState<CashierSale | null>(null)
  // What each service really costs today (an automatic offer may apply), asked once per
  // service when it is first added.
  const [prices, setPrices] = useState<Record<string, { total: number; offer: string | null }>>({})

  // The business's customers matching what is typed, a moment after the typing stops.
  useEffect(() => {
    const typed = customerSearch.trim()
    if (typed.length < 2) {
      setFound(null)
      return
    }
    let current = true
    const timer = setTimeout(() => {
      bookingService
        .searchCustomers(typed)
        .then((items) => {
          if (current) setFound(items)
        })
        .catch(() => {
          if (current) setFound([])
        })
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [customerSearch])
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
          products: options.products,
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
  const products = useMemo(() => loaded?.products ?? [], [loaded])
  const shownProducts = products.filter(
    (one) => !search.trim() || one.name.toLowerCase().includes(search.trim().toLowerCase())
  )
  const total =
    Math.round(
      (lines.reduce((sum, line) => sum + priceOf(line.serviceId), 0) +
        goods.reduce(
          (sum, line) =>
            sum + (products.find((one) => one.id === line.productId)?.price ?? 0) * line.quantity,
          0
        )) *
        100
    ) / 100
  const empty = lines.length === 0 && goods.length === 0

  // One more of a product in the sale, or one less (none left: out of the sale).
  const moreOf = (productId: string, by: number) => {
    setSold(null)
    setGoods((current) => {
      const found = current.find((one) => one.productId === productId)
      if (!found) return by > 0 ? [...current, { productId, quantity: 1 }] : current
      return current
        .map((one) => (one.productId === productId ? { ...one, quantity: one.quantity + by } : one))
        .filter((one) => one.quantity > 0)
    })
  }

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
    if (empty || !method || busy) return
    setBusy(true)
    try {
      const sale = await bookingService.cashierSale({
        customerId: customer?.id ?? null,
        customerName: customer?.name ?? (customerName.trim() || null),
        customerPhone: customer?.phone ?? (customerPhone.trim() || null),
        paymentMethod: method,
        items: lines.map((line) => ({ serviceId: line.serviceId, providerId: line.providerId })),
        products: goods,
      })
      setSold(sale)
      setShiftTurn((now) => now + 1)
      setLines([])
      setGoods([])
      setCustomerName("")
      setCustomerPhone("")
      setCustomer(null)
      setCustomerSearch("")
      setAdding(false)
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BookingPage title={t("title")} subtitle={t("subtitle")}>
      <ShiftBar canManage={canManage} turn={shiftTurn} />
      <div role="tablist" className="flex gap-1 border-b border-[#e4e9f2]">
        {(
          [
            ["new", Plus, t("tabs.new")],
            ["orders", ClipboardList, t("tabs.orders")],
          ] as const
        ).map(([key, Icon, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-[14px] font-bold transition",
              tab === key
                ? "border-[#6d28d9] text-[#0b1738]"
                : "border-transparent text-[#6b7b96] hover:text-[#0b1738]"
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
        <Link
          href={ROUTES.bookingCalendar}
          className="-mb-px flex items-center gap-2 border-b-2 border-transparent px-4 py-3 text-[14px] font-bold text-[#6b7b96] transition hover:text-[#0b1738]"
        >
          <CalendarDays className="size-4" />
          {t("tabs.calendar")}
        </Link>
      </div>
      {tab === "orders" ? (
        <CashierOrders />
      ) : failed ? (
        <LoadFailed onRetry={() => setTurn((now) => now + 1)} />
      ) : !loaded ? (
        <Loading />
      ) : services.length === 0 && products.length === 0 ? (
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
            {products.length > 0 ? (
              <div className="flex h-10 w-fit items-center rounded-[10px] border border-[#e1e7f0] bg-white p-0.5">
                {(["services", "products"] as const).map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={shelf === entry}
                    onClick={() => setShelf(entry)}
                    className={cn(
                      "h-full rounded-[8px] px-4 text-[13px] font-semibold transition",
                      shelf === entry
                        ? "bg-[#6d28d9] text-white"
                        : "text-[#3b4a66] hover:bg-[#f7f9fc]"
                    )}
                  >
                    {t(entry)}
                  </button>
                ))}
              </div>
            ) : null}
            {shelf === "products" ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                {shownProducts.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    disabled={!canManage}
                    onClick={() => moreOf(product.id, 1)}
                    className="flex min-h-[92px] flex-col justify-between rounded-[14px] border border-[#e1e7f0] bg-white p-3 text-start transition hover:border-[#6d28d9] hover:bg-[#faf8ff] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="text-[13.5px] leading-5 font-bold text-[#0b1738]">
                      {product.name}
                    </span>
                    <span className="mt-2 text-[12.5px] font-bold text-[#6d28d9]">
                      {format.money(product.price)}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {shelf === "services" && categories.length > 0 ? (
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
            <div
              className={cn(
                "grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4",
                shelf === "products" && "hidden"
              )}
            >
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
            {(shelf === "services" ? shown.length : shownProducts.length) === 0 ? (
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
                <p className="mt-1 text-[12.5px] font-semibold text-[#0b1738]">
                  {t("invoice", { number: sold.invoiceNumber })}
                </p>
                <ul className="mt-2 space-y-1 text-[12.5px] text-[#0b1738]">
                  {sold.visits.map((visit) => (
                    <li key={visit.id}>
                      {visit.serviceName} · {visit.providerName}
                    </li>
                  ))}
                  {sold.products.map((line) => (
                    <li key={line.name}>
                      {line.name} × {format.number(line.quantity)}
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
            {empty ? (
              <p className={cn("py-6 text-center text-[13px]", MUTED)}>{t("cartEmpty")}</p>
            ) : (
              <ul className="space-y-2">
                {goods.map((line) => {
                  const product = products.find((one) => one.id === line.productId)
                  return (
                    <li
                      key={line.productId}
                      className="flex items-center justify-between gap-2 rounded-[12px] border border-[#eef1f6] p-2.5"
                    >
                      <span className="text-[13.5px] font-bold text-[#0b1738]">
                        {product?.name}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={t("remove")}
                          className="flex size-8 items-center justify-center rounded-[8px] border border-[#e1e7f0] hover:bg-[#f7f9fc]"
                          onClick={() => moreOf(line.productId, -1)}
                        >
                          <Minus className="size-4" />
                        </button>
                        <span className="w-6 text-center text-[13px] font-bold tabular-nums">
                          {format.number(line.quantity)}
                        </span>
                        <button
                          type="button"
                          aria-label={product?.name ?? ""}
                          className="flex size-8 items-center justify-center rounded-[8px] border border-[#e1e7f0] hover:bg-[#f7f9fc]"
                          onClick={() => moreOf(line.productId, 1)}
                        >
                          <Plus className="size-4" />
                        </button>
                        <span className="ms-2 text-[13px] font-semibold">
                          {format.money((product?.price ?? 0) * line.quantity)}
                        </span>
                      </span>
                    </li>
                  )
                })}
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
                            <Trash2 className="size-4" />
                          </button>
                        </span>
                      </div>
                      {able.length > 1 ? (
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
            <div>
              <span className={FIELD_LABEL}>{t("customer")}</span>
              {customer ? (
                <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[#ddd6fe] bg-[#faf8ff] px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-[13.5px] font-bold text-[#0b1738]">
                      {customer.name}
                    </span>
                    {customer.phone ? (
                      <span className={cn("block text-[12px]", MUTED)} dir="ltr">
                        {customer.phone}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    aria-label={t("customerClear")}
                    className="flex size-8 items-center justify-center rounded-[8px] text-[#52607a] hover:bg-white"
                    onClick={() => setCustomer(null)}
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ) : adding ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <AppInput
                      id="cashier-name"
                      className={FIELD}
                      placeholder={t("customerName")}
                      aria-label={t("customerName")}
                      value={customerName}
                      onChange={(event) => setCustomerName(event.target.value)}
                    />
                    <AppInput
                      id="cashier-phone"
                      dir="ltr"
                      inputMode="tel"
                      className={FIELD}
                      placeholder="05xxxxxxxx"
                      aria-label={t("customerPhone")}
                      value={customerPhone}
                      onChange={(event) => setCustomerPhone(event.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="text-[12.5px] font-semibold text-[#6d28d9] underline-offset-4 hover:underline"
                    onClick={() => {
                      setAdding(false)
                      setCustomerName("")
                      setCustomerPhone("")
                    }}
                  >
                    {t("customerPick")}
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#98a2b3]" />
                  <AppInput
                    id="cashier-customer"
                    className={cn(FIELD, "ps-9")}
                    placeholder={t("customerSearch")}
                    aria-label={t("customerSearch")}
                    autoComplete="off"
                    value={customerSearch}
                    onChange={(event) => setCustomerSearch(event.target.value)}
                  />
                  {found !== null ? (
                    <div className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-[12px] border border-[#e1e7f0] bg-white shadow-lg">
                      {found.map((one) => (
                        <button
                          key={one.id}
                          type="button"
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-[13px] hover:bg-[#faf8ff]"
                          onClick={() => {
                            setCustomer(one)
                            setCustomerSearch("")
                          }}
                        >
                          <span className="font-semibold text-[#0b1738]">{one.name}</span>
                          <span className={cn("text-[12px]", MUTED)} dir="ltr">
                            {one.phone ?? ""}
                          </span>
                        </button>
                      ))}
                      {found.length === 0 ? (
                        <p className={cn("px-3 py-2 text-[12.5px]", MUTED)}>{t("customerNone")}</p>
                      ) : null}
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 border-t border-[#eef1f6] px-3 py-2 text-[13px] font-bold text-[#6d28d9] hover:bg-[#faf8ff]"
                        onClick={() => {
                          // What was typed starts the new customer: digits as the mobile.
                          const typed = customerSearch.trim()
                          if (/^[\d+\s-]+$/.test(typed)) setCustomerPhone(typed)
                          else setCustomerName(typed)
                          setCustomerSearch("")
                          setAdding(true)
                        }}
                      >
                        <Plus className="size-4" />
                        {t("customerNew")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mt-1.5 text-[12.5px] font-semibold text-[#6d28d9] underline-offset-4 hover:underline"
                      onClick={() => setAdding(true)}
                    >
                      {t("customerNew")}
                    </button>
                  )}
                </div>
              )}
            </div>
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
              disabled={!canManage || empty || !method || busy}
              onClick={() => void charge()}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {t("charge", { total: format.money(total) })}
            </button>
            {!empty ? (
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => {
                  setLines([])
                  setGoods([])
                }}
              >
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
