"use client"

// The orders board: what customers sent from the menu, moving from new to preparing to ready,
// with a sound when one arrives; the tables calling for the waiter or the bill; and the day's
// closed orders. It asks the server every few seconds while it is open.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import {
  Banknote,
  BellRing,
  Check,
  ChefHat,
  ClipboardList,
  FileText,
  Printer,
  ReceiptText,
  ShoppingBag,
  Star,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import { printThermalReceipt } from "@/lib/print-thermal-receipt"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppDialog, AppSwitch } from "@/components/app"

import { useWorkspace } from "@/features/workspace"

import { menuService } from "../services/menu.service"
import { orderAlerts, useOrderAlerts } from "../services/order-alerts"
import type { MenuCall, MenuLive, MenuOrder } from "../types/menu.types"
import {
  CHIP,
  Empty,
  errorText,
  FIELD,
  HEADING,
  ICON_BUTTON,
  LoadFailed,
  Loading,
  MenuPage,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  StatusBadge,
  useLoad,
  useTx,
} from "./shell"

const REFRESH_MS = 6000
const PRINT_ID = "menu-order-print"

export function MenuOrdersPage({
  onInvoiced,
}: {
  // An order's invoice was just made: the page hosting the board sends or prints it, the way
  // the cashier does after a sale.
  onInvoiced?: (order: MenuOrder) => void
} = {}) {
  const { ar, tx, money, time } = useTx()
  const { currentOrganization } = useWorkspace()
  const [live, setLive] = useState<MenuLive | null>(null)
  const [failed, setFailed] = useState(false)
  const [tab, setTab] = useState<"active" | "done">("active")
  const [busy, setBusy] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<MenuOrder | null>(null)
  const [invoicing, setInvoicing] = useState<MenuOrder | null>(null)
  const [printing, setPrinting] = useState<MenuOrder | null>(null)
  const [now, setNow] = useState(() => Date.now())
  // The ring for a new order is Madar's own, on every page; this board only feeds it what it
  // sees, so the sound and the card arrive together.
  const alerts = useOrderAlerts(true)
  const sound = alerts.sound
  const [paying, setPaying] = useState<MenuOrder | null>(null)
  const done = useLoad(
    () => (tab === "done" ? menuService.doneOrders() : Promise.resolve(null)),
    [tab]
  )

  const refresh = useCallback(async () => {
    try {
      const next = await menuService.live()
      orderAlerts.feed({
        orders: next.orders
          .filter((order) => order.status === "new")
          .map((order) => ({
            id: order.id,
            number: order.number,
            place: order.type === "pickup" ? order.customerName : order.tableName,
            total: order.total,
          })),
        calls: next.calls,
      })
      setLive(next)
      setFailed(false)
      setNow(Date.now())
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  // The finished list keeps itself fresh too: a rating arrives after the order is closed.
  const reloadDone = done.reload
  useEffect(() => {
    if (tab !== "done") return
    const timer = window.setInterval(reloadDone, REFRESH_MS * 2)
    return () => window.clearInterval(timer)
  }, [tab, reloadDone])

  // The number waiting shows on the browser tab, for a screen left open beside the cashier.
  const waiting =
    (live?.orders.filter((order) => order.status === "new").length ?? 0) + (live?.calls.length ?? 0)
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\)\s*/, "")
    document.title = waiting > 0 ? `(${waiting}) ${title}` : title
    return () => {
      document.title = document.title.replace(/^\(\d+\)\s*/, "")
    }
  }, [waiting])

  const switchSound = (on: boolean) => orderAlerts.setSound(on)

  const act = async (id: string, work: () => Promise<unknown>, doneText?: string) => {
    setBusy(id)
    try {
      await work()
      if (doneText) toast.success(doneText)
      await refresh()
      if (tab === "done") done.reload()
    } catch (error) {
      toast.error(errorText(error, ar))
      await refresh()
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (!printing) return
    const timer = window.setTimeout(() => {
      printThermalReceipt(PRINT_ID)
      setPrinting(null)
    }, 120)
    return () => window.clearTimeout(timer)
  }, [printing])

  const minutesSince = (instant: string) =>
    Math.max(0, Math.round((now - new Date(instant).getTime()) / 60_000))
  const ago = (instant: string) => {
    const minutes = minutesSince(instant)
    if (minutes < 1) return tx("الآن", "now")
    if (minutes < 60) return tx(`قبل ${minutes} د`, `${minutes} min ago`)
    return time(instant)
  }
  const place = (order: MenuOrder) =>
    order.type === "dine_in"
      ? `${order.tableName ?? tx("طاولة", "Table")}${order.customerName ? ` · ${order.customerName}` : ""}`
      : `${tx("استلام", "Pickup")}${order.customerName ? ` · ${order.customerName}` : ""}`

  const card = (order: MenuOrder, closed = false) => {
    const late = !closed && minutesSince(order.createdAt) >= 15
    const working = busy === order.id
    return (
      <article
        key={order.id}
        className={cn(
          "rounded-[16px] border bg-white p-3.5 shadow-[0_1px_3px_rgba(11,23,56,0.06)]",
          order.status === "new" ? "border-[#bfd4ff] ring-2 ring-[#2563eb]/10" : "border-[#e4e9f2]"
        )}
      >
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={cn("flex items-center gap-2 text-[20px] leading-7 font-black", HEADING)}>
              <span dir="ltr">#{order.number}</span>
              {closed ? <StatusBadge status={order.status} /> : null}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold text-[#344054]">
              {order.type === "dine_in" ? (
                <UtensilsCrossed className="size-3.5 text-[#c2410c]" />
              ) : (
                <ShoppingBag className="size-3.5 text-[#6d28d9]" />
              )}
              <span className="truncate">{place(order)}</span>
            </p>
            {order.customerPhone ? (
              <a
                href={`tel:${order.customerPhone}`}
                className="text-[12px] font-semibold text-[#2563eb]"
                dir="ltr"
              >
                {order.customerPhone}
              </a>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11.5px] font-bold whitespace-nowrap",
                late ? "bg-[#fef3f2] text-[#b42318]" : "bg-[#f3f6fb] text-[#52607a]"
              )}
            >
              {ago(order.createdAt)}
            </span>
            <button
              type="button"
              className={cn(ICON_BUTTON, "size-8")}
              onClick={() => setPrinting(order)}
              aria-label={tx("طباعة تذكرة المطبخ", "Print the kitchen ticket")}
              title={tx("طباعة تذكرة المطبخ", "Print the kitchen ticket")}
            >
              <Printer className="size-4" />
            </button>
          </div>
        </header>

        <ul className="mt-3 flex flex-col gap-1.5 border-t border-dashed border-[#e4e9f2] pt-3">
          {order.items.map((line) => (
            <li key={line.id} className="text-[13px] leading-5">
              <p className={cn("font-bold", HEADING)}>
                <span
                  className="mx-1.5 inline-block min-w-6 rounded-[6px] bg-[#f3f6fb] px-1 text-center tabular-nums"
                  dir="ltr"
                >
                  {line.quantity}×
                </span>
                {line.name}
              </p>
              {line.options.length > 0 ? (
                <p className={cn("ps-8 text-[12px]", MUTED)}>
                  {line.options.map((option) => option.choice).join("، ")}
                </p>
              ) : null}
              {line.note ? (
                <p className="ms-8 mt-0.5 w-fit rounded-[6px] bg-[#fffbeb] px-1.5 text-[12px] font-bold text-[#b45309]">
                  {line.note}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        {order.note ? (
          <p className="mt-2.5 rounded-[10px] bg-[#fffbeb] px-2.5 py-1.5 text-[12.5px] font-bold text-[#b45309]">
            {tx("ملاحظة", "Note")}: {order.note}
          </p>
        ) : null}
        {order.status === "rejected" && order.rejectReason ? (
          <p className="mt-2.5 text-[12.5px] font-semibold text-[#b42318]">
            {tx("سبب الرفض", "Reason")}: {order.rejectReason}
          </p>
        ) : null}
        {order.rating !== null ? (
          <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-[#344054]">
            <span className="flex items-center gap-0.5 text-[#b45309]">
              <Star className="size-3.5 fill-current" />
              {order.rating}
            </span>
            {order.feedback ? <span className={MUTED}>“{order.feedback}”</span> : null}
          </p>
        ) : null}

        <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#eef2f8] pt-3">
          <p className={cn("text-[14.5px] font-black", HEADING)}>{money(order.total)}</p>
          {order.invoiceNumber ? (
            <Link
              href={ROUTES.invoices}
              className="flex items-center gap-1 rounded-full bg-[#ecfdf5] px-2.5 py-1 text-[11.5px] font-bold text-[#047857]"
            >
              <FileText className="size-3.5" />
              {order.invoiceNumber}
            </Link>
          ) : live?.invoicing && order.status === "completed" ? (
            <button
              type="button"
              className="flex h-8 items-center gap-1 rounded-full border border-[#e1e7f0] px-3 text-[12px] font-bold text-[#0b1738] hover:bg-[#f7f9fc]"
              onClick={() => setInvoicing(order)}
            >
              <ReceiptText className="size-3.5" />
              {tx("إصدار فاتورة", "Issue invoice")}
            </button>
          ) : null}
        </footer>

        {closed ? null : (
          <div className="mt-3 flex gap-2">
            {order.status === "new" ? (
              <>
                <button
                  type="button"
                  className={cn(PRIMARY, "h-10 flex-1 px-3")}
                  disabled={working}
                  onClick={() =>
                    void act(order.id, () => menuService.setStatus(order.id, "preparing"))
                  }
                >
                  <ChefHat className="size-4" />
                  {tx("قبول وبدء التحضير", "Accept and prepare")}
                </button>
                <button
                  type="button"
                  className={cn(SECONDARY, "h-10 px-3 text-[#b42318]")}
                  disabled={working}
                  onClick={() => setRejecting(order)}
                >
                  {tx("رفض", "Reject")}
                </button>
              </>
            ) : order.status === "preparing" ? (
              <>
                <button
                  type="button"
                  className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#059669] px-3 text-[13.5px] font-bold text-white transition hover:bg-[#047857] disabled:opacity-60"
                  disabled={working}
                  onClick={() => void act(order.id, () => menuService.setStatus(order.id, "ready"))}
                >
                  <Check className="size-4" />
                  {tx("الطلب جاهز", "Order is ready")}
                </button>
                <button
                  type="button"
                  className={cn(
                    ICON_BUTTON,
                    "size-10 border border-[#e1e7f0] hover:bg-[#fef3f2] hover:text-[#b42318]"
                  )}
                  disabled={working}
                  onClick={() => setRejecting(order)}
                  aria-label={tx("رفض الطلب", "Reject the order")}
                  title={tx("رفض الطلب", "Reject the order")}
                >
                  <X className="size-4" />
                </button>
              </>
            ) : order.status === "ready" ? (
              <button
                type="button"
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#7c3aed] px-3 text-[13.5px] font-bold text-white transition hover:bg-[#6d28d9] disabled:opacity-60"
                disabled={working}
                onClick={() => void act(order.id, () => menuService.setStatus(order.id, "served"))}
              >
                <Check className="size-4" />
                {order.type === "pickup"
                  ? tx("تم التسليم للعميل", "Handed to the customer")
                  : tx("تم التقديم", "Served")}
              </button>
            ) : (
              <button
                type="button"
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-[12px] bg-[#0b1738] px-3 text-[13.5px] font-bold text-white transition hover:bg-[#1c2a52] disabled:opacity-60"
                disabled={working}
                onClick={() =>
                  // With the cashier the payment makes the invoice, so it asks how it was
                  // paid; without it there is nothing to ask.
                  live?.invoicing && !order.invoiceId
                    ? setPaying(order)
                    : void act(
                        order.id,
                        () => menuService.pay(order.id, null),
                        tx("تم الدفع وأُغلق الطلب", "Paid, order closed")
                      )
                }
              >
                <Banknote className="size-4" />
                {tx("إتمام الدفع", "Complete payment")}
              </button>
            )}
          </div>
        )}
      </article>
    )
  }

  const columns: Array<{
    status: MenuOrder["status"]
    title: string
    tone: string
    empty: string
  }> = [
    {
      status: "new",
      title: tx("طلبات جديدة", "New"),
      tone: "bg-[#2563eb]",
      empty: tx("لا توجد طلبات جديدة", "No new orders"),
    },
    {
      status: "preparing",
      title: tx("قيد التحضير", "Preparing"),
      tone: "bg-[#ea580c]",
      empty: tx("لا شيء في التحضير", "Nothing being prepared"),
    },
    {
      status: "ready",
      title: tx("جاهزة", "Ready"),
      tone: "bg-[#059669]",
      empty: tx("لا توجد طلبات جاهزة", "Nothing ready"),
    },
    {
      status: "served",
      title: tx("بانتظار الدفع", "Waiting for payment"),
      tone: "bg-[#7c3aed]",
      empty: tx("لا توجد طلبات بانتظار الدفع", "Nothing waiting for payment"),
    },
  ]

  return (
    <MenuPage
      title={tx("الطلبات", "Orders")}
      subtitle={tx(
        "طلبات العملاء من المنيو تصل هنا مباشرة.",
        "Customers' orders from the menu arrive here live."
      )}
      actions={
        live ? (
          <>
            <button
              type="button"
              className={cn(SECONDARY, sound && "border-[#2563eb] text-[#1d4fd8]")}
              onClick={() => switchSound(!sound)}
            >
              {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
              {sound ? tx("الصوت يعمل", "Sound on") : tx("تشغيل صوت التنبيه", "Turn the sound on")}
            </button>
            <label
              className={cn(
                "flex h-11 items-center gap-2.5 rounded-[12px] border px-3.5 text-[13px] font-bold",
                live.acceptingOrders
                  ? "border-[#a6f4c5] bg-[#ecfdf5] text-[#047857]"
                  : "border-[#fecdca] bg-[#fef3f2] text-[#b42318]"
              )}
            >
              {live.acceptingOrders
                ? tx("نستقبل الطلبات", "Taking orders")
                : tx("الطلبات متوقفة", "Orders paused")}
              <AppSwitch
                checked={live.acceptingOrders}
                onCheckedChange={(next) =>
                  void act(
                    "accepting",
                    () => menuService.setAccepting(next),
                    next
                      ? tx("عاد استقبال الطلبات", "Taking orders again")
                      : tx("تم إيقاف استقبال الطلبات مؤقتًا", "New orders are paused")
                  )
                }
                aria-label={tx("استقبال الطلبات", "Taking orders")}
              />
            </label>
          </>
        ) : null
      }
    >
      {failed && !live ? (
        <LoadFailed onRetry={() => void refresh()} />
      ) : !live ? (
        <Loading />
      ) : (
        <>
          {live.orderingMode !== "madar" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#fedf89] bg-[#fffaeb] px-4 py-3 text-[13px] leading-6 font-semibold text-[#93370d]">
              <p>
                {live.orderingMode === "whatsapp"
                  ? tx(
                      "الطلبات الآن تُرسل إلى واتساب، فلا تصل إلى هذه اللوحة. لاستقبالها هنا اختر «الطلب عبر مدار» في الإعدادات.",
                      "Orders now go to WhatsApp, so they don't reach this board. To receive them here, choose Order through Madar in the settings."
                    )
                  : tx(
                      "المنيو الآن للعرض فقط. لاستقبال طلبات العملاء هنا فعّل «الطلب عبر مدار» في الإعدادات.",
                      "The menu is read-only now. To receive customers' orders here, switch on Order through Madar in the settings."
                    )}
              </p>
              <Link
                href={ROUTES.menuSettings}
                className="inline-flex h-9 items-center rounded-[10px] bg-[#b54708] px-3 text-[12.5px] font-bold text-white"
              >
                {tx("إعدادات الطلب", "Ordering settings")}
              </Link>
            </div>
          ) : null}

          {live.calls.length > 0 ? (
            <div className="flex flex-wrap gap-2.5">
              {live.calls.map((call: MenuCall) => (
                <div
                  key={call.id}
                  className="flex items-center gap-3 rounded-[14px] border border-[#fedf89] bg-[#fffaeb] py-2.5 ps-3.5 pe-2.5"
                >
                  <span className="flex size-9 items-center justify-center rounded-full bg-[#fef0c7] text-[#b54708]">
                    {call.kind === "bill" ? (
                      <ReceiptText className="size-4.5" />
                    ) : (
                      <BellRing className="size-4.5" />
                    )}
                  </span>
                  <div>
                    <p className="text-[13.5px] font-extrabold text-[#7a2e0e]">
                      {call.tableName}{" "}
                      {call.kind === "bill"
                        ? tx("تطلب الحساب", "wants the bill")
                        : tx("تطلب النادل", "is calling the waiter")}
                    </p>
                    <p className="text-[11.5px] font-semibold text-[#b54708]">
                      {ago(call.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="ms-1 inline-flex h-9 items-center gap-1 rounded-[10px] bg-[#b54708] px-3 text-[12.5px] font-bold text-white disabled:opacity-60"
                    disabled={busy === call.id}
                    onClick={() => void act(call.id, () => menuService.closeCall(call.id))}
                  >
                    <Check className="size-4" />
                    {tx("تم", "Done")}
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={CHIP(tab === "active")}
              onClick={() => setTab("active")}
            >
              {tx("الطلبات الحالية", "Current orders")}
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11px]",
                  tab === "active" ? "bg-white/20" : "bg-[#f3f6fb]"
                )}
              >
                {live.orders.length}
              </span>
            </button>
            <button type="button" className={CHIP(tab === "done")} onClick={() => setTab("done")}>
              {tx("طلبات اليوم المنتهية", "Today's closed orders")}
            </button>
          </div>

          {tab === "active" ? (
            <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
              {columns.map((column) => {
                const orders = live.orders.filter((order) => order.status === column.status)
                return (
                  <section key={column.status} className="rounded-[18px] bg-[#f3f6fb] p-2.5">
                    <h2
                      className={cn(
                        "flex items-center gap-2 px-1.5 py-1.5 text-[13.5px] font-extrabold",
                        HEADING
                      )}
                    >
                      <span className={cn("size-2.5 rounded-full", column.tone)} />
                      {column.title}
                      <span className="rounded-full bg-white px-2 text-[12px] tabular-nums">
                        {orders.length}
                      </span>
                    </h2>
                    <div className="mt-1.5 flex flex-col gap-2.5">
                      {orders.length === 0 ? (
                        <p
                          className={cn(
                            "rounded-[14px] border border-dashed border-[#d5dcea] px-3 py-8 text-center text-[12.5px]",
                            MUTED
                          )}
                        >
                          {column.empty}
                        </p>
                      ) : (
                        orders.map((order) => card(order))
                      )}
                    </div>
                  </section>
                )
              })}
            </div>
          ) : done.failed ? (
            <LoadFailed onRetry={done.reload} />
          ) : done.data === null ? (
            <Loading />
          ) : done.data.length === 0 ? (
            <div className={PANEL}>
              <Empty
                icon={<ClipboardList className="size-6" />}
                title={tx("لا توجد طلبات منتهية اليوم", "No closed orders today")}
              />
            </div>
          ) : (
            <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {done.data.map((order) => card(order, true))}
            </div>
          )}
        </>
      )}

      {rejecting ? (
        <RejectDialog
          order={rejecting}
          onClose={() => setRejecting(null)}
          onConfirm={(reason) => {
            const order = rejecting
            setRejecting(null)
            void act(
              order.id,
              () => menuService.setStatus(order.id, "rejected", reason),
              tx("تم رفض الطلب", "Order rejected")
            )
          }}
        />
      ) : null}

      {invoicing || paying ? (
        <PaymentDialog
          order={(paying ?? invoicing) as MenuOrder}
          closesOrder={paying !== null}
          onClose={() => {
            setInvoicing(null)
            setPaying(null)
          }}
          onDone={(paid) => {
            setInvoicing(null)
            setPaying(null)
            void refresh()
            if (tab === "done") done.reload()
            onInvoiced?.(paid)
          }}
        />
      ) : null}

      {printing && typeof document !== "undefined"
        ? createPortal(
            <div id={PRINT_ID} className="thermal-print hidden print:block" dir="rtl">
              <div className="w-full p-3 text-black">
                <p className="text-center text-[13px] font-bold">
                  {currentOrganization?.name ?? ""}
                </p>
                <p className="mt-1 text-center text-[34px] leading-none font-black" dir="ltr">
                  #{printing.number}
                </p>
                <p className="mt-1.5 text-center text-[16px] font-black">{place(printing)}</p>
                <p className="text-center text-[11px]">{time(printing.createdAt)}</p>
                <div className="my-2 border-t border-dashed border-black" />
                {printing.items.map((line) => (
                  <div key={line.id} className="py-1 text-[14px]" style={{ breakInside: "avoid" }}>
                    <p className="font-black">
                      <span dir="ltr">{line.quantity}×</span> {line.name}
                    </p>
                    {line.options.length > 0 ? (
                      <p className="ps-5 text-[12.5px]">
                        {line.options.map((option) => option.choice).join("، ")}
                      </p>
                    ) : null}
                    {line.note ? (
                      <p className="ps-5 text-[12.5px] font-bold">** {line.note}</p>
                    ) : null}
                  </div>
                ))}
                {printing.note ? (
                  <>
                    <div className="my-2 border-t border-dashed border-black" />
                    <p className="text-[13px] font-bold">
                      {tx("ملاحظة", "Note")}: {printing.note}
                    </p>
                  </>
                ) : null}
                <div className="my-2 border-t border-dashed border-black" />
                <p className="text-center text-[11px]">
                  {tx("تذكرة تحضير، ليست فاتورة ضريبية", "Kitchen ticket, not a tax invoice")}
                </p>
              </div>
            </div>,
            document.body
          )
        : null}
      <style>{`
        @media print {
          body > *:not(#${PRINT_ID}):not(#menu-invoice-print) { display: none !important; }
          html, body { background: #ffffff !important; }
          #${PRINT_ID} { width: 72mm; }
        }
      `}</style>
    </MenuPage>
  )
}

function RejectDialog({
  order,
  onClose,
  onConfirm,
}: {
  order: MenuOrder
  onClose: () => void
  onConfirm: (reason: string | null) => void
}) {
  const { tx } = useTx()
  const [reason, setReason] = useState("")
  const quick = [
    tx("نعتذر، أحد الأصناف نفذ", "Sorry, an item ran out"),
    tx("نعتذر، المطبخ مشغول الآن", "Sorry, the kitchen is too busy now"),
    tx("نعتذر، انتهى وقت الطلب", "Sorry, ordering has ended for today"),
  ]
  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx(`رفض الطلب رقم ${order.number}؟`, `Reject order #${order.number}?`)}
      description={tx(
        "يرى العميل السبب على جواله فورًا.",
        "The customer sees the reason on their phone at once."
      )}
      contentClassName="max-w-[30rem]"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={SECONDARY} onClick={onClose}>
            {tx("رجوع", "Back")}
          </button>
          <button
            type="button"
            className="inline-flex h-11 items-center justify-center rounded-[12px] bg-[#d92d20] px-5 text-[13.5px] font-bold text-white hover:bg-[#b42318]"
            onClick={() => onConfirm(reason.trim() || null)}
          >
            {tx("رفض الطلب", "Reject the order")}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div className="flex flex-wrap gap-2">
          {quick.map((text) => (
            <button
              key={text}
              type="button"
              className={CHIP(reason === text)}
              onClick={() => setReason(text)}
            >
              {text}
            </button>
          ))}
        </div>
        <input
          className={FIELD}
          value={reason}
          maxLength={200}
          onChange={(event) => setReason(event.target.value)}
          placeholder={tx("أو اكتب السبب", "Or write the reason")}
        />
      </div>
    </AppDialog>
  )
}

// The order's tax invoice through the cashier: how it was paid, then one press.
// How the order was paid. Closing an order this way makes its tax invoice in the same step;
// an order closed earlier without one gets only the invoice.
function PaymentDialog({
  order,
  closesOrder,
  onClose,
  onDone,
}: {
  order: MenuOrder
  closesOrder: boolean
  onClose: () => void
  onDone: (paid: MenuOrder) => void
}) {
  const { ar, tx, money } = useTx()
  const methods = useLoad(() => menuService.paymentMethods())
  const [method, setMethod] = useState("")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!method && methods.data?.[0]) setMethod(methods.data[0].code)
  }, [methods.data, method])

  const issue = async () => {
    setSaving(true)
    setProblem(null)
    try {
      const invoiced = closesOrder
        ? await menuService.pay(order.id, method)
        : await menuService.invoice(order.id, method)
      toast.success(
        closesOrder
          ? tx(
              `تم الدفع وصدرت الفاتورة ${invoiced.invoiceNumber ?? ""}`,
              `Paid. Invoice ${invoiced.invoiceNumber ?? ""} issued`
            )
          : tx(
              `صدرت الفاتورة ${invoiced.invoiceNumber ?? ""}`,
              `Invoice ${invoiced.invoiceNumber ?? ""} issued`
            )
      )
      onDone(invoiced)
    } catch (error) {
      setProblem(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={
        closesOrder
          ? tx(`إتمام الدفع للطلب رقم ${order.number}`, `Payment for order #${order.number}`)
          : tx(`فاتورة الطلب رقم ${order.number}`, `Invoice for order #${order.number}`)
      }
      description={
        closesOrder
          ? tx(
              "اختر طريقة الدفع. تصدر الفاتورة الضريبية تلقائيًا ويُغلق الطلب.",
              "Choose how it was paid. The tax invoice is issued by itself and the order closes."
            )
          : tx(
              "فاتورة ضريبية مبسطة تصدر من الكاشير وتظهر في صفحة الفواتير.",
              "A simplified tax invoice, issued through the cashier and listed on the Invoices page."
            )
      }
      contentClassName="max-w-[30rem]"
      footer={
        <div className="flex w-full flex-col gap-2">
          {problem ? (
            <p className="rounded-[10px] bg-[#fef3f2] px-3 py-2 text-[12.5px] font-semibold text-[#b42318]">
              {problem}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={SECONDARY} onClick={onClose}>
              {tx("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              className={PRIMARY}
              disabled={saving || !method}
              onClick={() => void issue()}
            >
              {closesOrder
                ? tx(
                    `إتمام الدفع · ${money(order.total)}`,
                    `Complete payment · ${money(order.total)}`
                  )
                : tx(
                    `إصدار الفاتورة · ${money(order.total)}`,
                    `Issue invoice · ${money(order.total)}`
                  )}
            </button>
          </div>
        </div>
      }
    >
      {methods.data === null && !methods.failed ? (
        <Loading />
      ) : (methods.data ?? []).length === 0 ? (
        <p className="rounded-[12px] bg-[#fffaeb] px-3.5 py-3 text-[13px] leading-6 font-semibold text-[#93370d]">
          {tx(
            "لا توجد طرق دفع مفعّلة في الكاشير. فعّل طريقة دفع من إعدادات الكاشير أولًا.",
            "No payment methods are enabled in the cashier. Enable one in the cashier settings first."
          )}
        </p>
      ) : (
        <div className="pb-1">
          <p className={cn("mb-2 text-[13px] font-bold", HEADING)}>
            {tx("طريقة الدفع", "Paid by")}
          </p>
          <div className="flex flex-wrap gap-2">
            {(methods.data ?? []).map((entry) => (
              <button
                key={entry.code}
                type="button"
                className={CHIP(method === entry.code)}
                onClick={() => setMethod(entry.code)}
              >
                {entry.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </AppDialog>
  )
}
