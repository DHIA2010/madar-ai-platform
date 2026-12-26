"use client"

// The online orders board: what customers sent from the shop's page, moving from new to
// preparing to ready to out for delivery, with a sound when one arrives. Each card carries the
// customer, their mobile and where the order goes. «إتمام الدفع» closes an order and makes its
// cashier invoice. It asks the server every few seconds while it is open.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import {
  Bike,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  Settings2,
  ShoppingBasket,
  Store,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppDialog, AppSwitch } from "@/components/app"

import {
  AREA,
  CHIP,
  DANGER,
  Empty,
  FIELD,
  HEADING,
  LoadFailed,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  useLoad,
  useTx,
} from "@/features/menu"

import { deliveryService } from "../services/delivery.service"
import { deliveryOrderAlerts, useDeliveryOrderAlerts } from "../services/order-alerts"
import type {
  DeliveryLive,
  DeliveryOrder,
  DeliveryOverview,
  DeliveryStatus,
} from "../types/delivery.types"
import { deliveryErrorText, shopLink } from "./shared"

const REFRESH_MS = 6000

const COLUMNS: Array<{ status: DeliveryStatus; ar: string; en: string; tone: string }> = [
  { status: "new", ar: "جديدة", en: "New", tone: "bg-[#2563eb]" },
  { status: "preparing", ar: "قيد التجهيز", en: "Preparing", tone: "bg-[#f79009]" },
  { status: "ready", ar: "جاهزة", en: "Ready", tone: "bg-[#12b76a]" },
  { status: "out", ar: "في الطريق", en: "Out for delivery", tone: "bg-[#7a5af8]" },
]
const DONE_STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  completed: { ar: "مكتمل", en: "Completed", tone: "bg-[#ecfdf3] text-[#067647]" },
  rejected: { ar: "مرفوض", en: "Rejected", tone: "bg-[#fef3f2] text-[#b42318]" },
  cancelled: { ar: "ألغاه العميل", en: "Cancelled", tone: "bg-[#f2f4f7] text-[#475467]" },
}

const mapLink = (order: DeliveryOrder) =>
  order.latitude !== null && order.longitude !== null
    ? `https://www.google.com/maps?q=${order.latitude},${order.longitude}`
    : null
// A Saudi mobile as WhatsApp wants it.
const whatsappOf = (phone: string) => {
  const digits = phone.replace(/[^0-9]/g, "")
  return digits.startsWith("05") ? `966${digits.slice(1)}` : digits
}

export function DeliveryOrdersPage({
  onInvoiced,
}: {
  // An order's invoice was just made: the page hosting the board sends or prints it, the way
  // the cashier does after a sale.
  onInvoiced?: (order: DeliveryOrder) => void
} = {}) {
  const { ar, tx, money, time, number } = useTx()
  const [live, setLive] = useState<DeliveryLive | null>(null)
  const [failed, setFailed] = useState(false)
  const [tab, setTab] = useState<"active" | "done">("active")
  const [busy, setBusy] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<DeliveryOrder | null>(null)
  const [sending, setSending] = useState<DeliveryOrder | null>(null)
  const [paying, setPaying] = useState<DeliveryOrder | null>(null)
  const [now, setNow] = useState(() => Date.now())
  // The ring for a new order is Madar's own, on every page; this board feeds it what it sees,
  // so the sound and the card arrive together.
  const alerts = useDeliveryOrderAlerts(true)
  const overview = useLoad<DeliveryOverview>(() => deliveryService.overview(14), [])
  const done = useLoad(
    () => (tab === "done" ? deliveryService.done() : Promise.resolve(null)),
    [tab]
  )

  const refresh = useCallback(async () => {
    try {
      const next = await deliveryService.live()
      deliveryOrderAlerts.feed({
        orders: next.orders
          .filter((order) => order.status === "new")
          .map((order) => ({
            id: order.id,
            number: order.number,
            customer: order.customerName,
            type: order.type,
            total: order.total,
          })),
      })
      setLive(next)
      setFailed(false)
      setNow(Date.now())
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0)
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [refresh])

  // The number waiting shows on the browser tab, for a screen left open beside the cashier.
  const waiting = live?.orders.filter((order) => order.status === "new").length ?? 0
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\)\s*/, "")
    document.title = waiting > 0 ? `(${waiting}) ${title}` : title
    return () => {
      document.title = document.title.replace(/^\(\d+\)\s*/, "")
    }
  }, [waiting])

  const act = async (id: string, work: () => Promise<unknown>, doneText?: string) => {
    setBusy(id)
    try {
      await work()
      if (doneText) toast.success(doneText)
      await refresh()
      overview.reload()
    } catch (error) {
      toast.error(deliveryErrorText(error, ar))
    } finally {
      setBusy(null)
    }
  }

  const pause = (on: boolean) =>
    act(
      "accepting",
      () => deliveryService.updateSettings({ acceptingOrders: on }),
      on
        ? tx("عاد المتجر لاستقبال الطلبات", "The shop takes orders again")
        : tx("أُوقف استقبال الطلبات مؤقتًا", "Orders are paused")
    )

  const waited = (order: DeliveryOrder) => {
    const minutes = Math.max(0, Math.round((now - new Date(order.createdAt).getTime()) / 60_000))
    return minutes < 1
      ? tx("الآن", "now")
      : tx(`منذ ${number(minutes)} د`, `${number(minutes)} min ago`)
  }

  if (failed && !live) return <LoadFailed onRetry={() => void refresh()} />
  if (!live) return <Loading />
  const link = shopLink(live.slug)

  const card = (order: DeliveryOrder) => {
    const map = mapLink(order)
    const working = busy === order.id
    return (
      <article key={order.id} className={cn(PANEL, "p-3.5")}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("طلب", "Order")} #{order.number}
            </p>
            <p className={cn("text-[11.5px]", MUTED)}>
              {waited(order)}
              {order.branchName ? ` · ${order.branchName}` : ""}
            </p>
          </div>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold",
              order.type === "delivery"
                ? "bg-[#eff4ff] text-[#1d4ed8]"
                : "bg-[#f4f3ff] text-[#5925dc]"
            )}
          >
            {order.type === "delivery" ? (
              <Bike className="size-3.5" />
            ) : (
              <Store className="size-3.5" />
            )}
            {order.type === "delivery" ? tx("توصيل", "Delivery") : tx("استلام", "Pickup")}
          </span>
        </div>

        <div className="mt-3 rounded-[12px] bg-[#f7f9fc] p-3">
          <p className={cn("text-[13.5px] font-bold", HEADING)} dir="auto">
            {order.customerName}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <a
              href={`tel:${order.customerPhone}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[12.5px] font-semibold text-[#0b1738] ring-1 ring-[#e1e7f0]"
              dir="ltr"
            >
              <Phone className="size-3.5" />
              {order.customerPhone}
            </a>
            <a
              href={`https://wa.me/${whatsappOf(order.customerPhone)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-[12.5px] font-semibold text-[#067647] ring-1 ring-[#e1e7f0]"
            >
              <MessageCircle className="size-3.5" />
              {tx("واتساب", "WhatsApp")}
            </a>
            {map ? (
              <a
                href={map}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#2563eb] px-3 text-[12.5px] font-bold text-white"
              >
                <MapPin className="size-3.5" />
                {tx("الموقع على الخريطة", "Open in Maps")}
              </a>
            ) : null}
          </div>
          {order.address ? (
            <p className={cn("mt-2 text-[12.5px] leading-5", MUTED)} dir="auto">
              {order.address}
            </p>
          ) : order.type === "delivery" && !map ? (
            <p className="mt-2 text-[12.5px] font-semibold text-[#b54708]">
              {tx("لم يحدد العميل موقعًا. اتصلوا به.", "No location given. Call the customer.")}
            </p>
          ) : null}
        </div>

        <ul className="mt-3 space-y-1.5">
          {order.items.map((line) => (
            <li key={line.id} className="flex items-baseline justify-between gap-2 text-[13px]">
              <span className={cn("min-w-0", HEADING)} dir="auto">
                <b className="tabular-nums">{number(line.quantity)}</b> × {line.name}
              </span>
              <span className={cn("shrink-0 tabular-nums", MUTED)}>
                {money(line.unitPrice * line.quantity)}
              </span>
            </li>
          ))}
        </ul>
        {order.note ? (
          <p
            className="mt-2 rounded-[10px] bg-[#fffaeb] px-3 py-2 text-[12.5px] leading-5 text-[#93370d]"
            dir="auto"
          >
            {order.note}
          </p>
        ) : null}
        <div className="mt-3 flex items-center justify-between border-t border-[#eef2f8] pt-2.5">
          <span className={cn("text-[12px]", MUTED)}>
            {order.deliveryFee > 0
              ? tx(
                  `يشمل توصيل ${money(order.deliveryFee)}`,
                  `Incl. delivery ${money(order.deliveryFee)}`
                )
              : ""}
            {order.deliveryFee > 0 ? " · " : ""}
            {order.payWith === "card"
              ? tx("يدفع بالشبكة", "Pays by card")
              : tx("يدفع نقدًا", "Pays cash")}
          </span>
          <span className={cn("text-[15px] font-extrabold tabular-nums", HEADING)}>
            {money(order.total)}
          </span>
        </div>
        {order.driverName ? (
          <p className={cn("mt-1 text-[12px]", MUTED)}>
            {tx("المندوب", "Driver")}: {order.driverName}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2">
          {order.status === "new" ? (
            <>
              <button
                type="button"
                className={cn(PRIMARY, "h-10 flex-1")}
                disabled={working}
                onClick={() =>
                  void act(order.id, () =>
                    deliveryService.setStatus(order.id, { status: "preparing" })
                  )
                }
              >
                <Check className="size-4" />
                {tx("قبول الطلب", "Accept")}
              </button>
              <button
                type="button"
                className={cn(DANGER, "h-10")}
                disabled={working}
                onClick={() => setRejecting(order)}
              >
                <X className="size-4" />
                {tx("رفض", "Reject")}
              </button>
            </>
          ) : null}
          {order.status === "preparing" ? (
            <button
              type="button"
              className={cn(PRIMARY, "h-10 flex-1")}
              disabled={working}
              onClick={() =>
                void act(order.id, () => deliveryService.setStatus(order.id, { status: "ready" }))
              }
            >
              <PackageCheck className="size-4" />
              {tx("الطلب جاهز", "Mark ready")}
            </button>
          ) : null}
          {order.status === "ready" && order.type === "delivery" ? (
            <button
              type="button"
              className={cn(PRIMARY, "h-10 flex-1")}
              disabled={working}
              onClick={() => setSending(order)}
            >
              <Bike className="size-4" />
              {tx("خرج للتوصيل", "Send out")}
            </button>
          ) : null}
          {order.status === "out" || (order.status === "ready" && order.type === "pickup") ? (
            <button
              type="button"
              className={cn(PRIMARY, "h-10 flex-1 bg-[#067647] hover:bg-[#05603a]")}
              disabled={working}
              onClick={() => setPaying(order)}
            >
              {tx("إتمام الدفع", "Complete payment")}
            </button>
          ) : null}
          {order.status !== "new" && order.status !== "out" ? (
            <button
              type="button"
              className={cn(SECONDARY, "h-10")}
              disabled={working}
              onClick={() => setRejecting(order)}
            >
              {tx("إلغاء", "Cancel")}
            </button>
          ) : null}
          {order.status === "ready" && order.type === "delivery" ? (
            <button
              type="button"
              className={cn(SECONDARY, "h-10")}
              disabled={working}
              onClick={() => setPaying(order)}
            >
              {tx("إتمام الدفع", "Complete payment")}
            </button>
          ) : null}
        </div>
      </article>
    )
  }

  return (
    <div dir={ar ? "rtl" : "ltr"} className="flex flex-col gap-4 pb-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className={cn("text-[22px] leading-8 font-extrabold", HEADING)}>
            {tx("التوصيل والطلب أونلاين", "Online orders & delivery")}
          </h1>
          <p className={cn("mt-0.5 text-[13px]", MUTED)}>
            {tx(
              "طلبات عملائكم من رابط المتجر، بأسمائهم وجوالاتهم ومواقعهم.",
              "Your customers' orders from the shop link, with their names, mobiles and locations."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={SECONDARY}
            onClick={() => deliveryOrderAlerts.setSound(!alerts.sound)}
            aria-label={tx("صوت الطلب الجديد", "New order sound")}
          >
            {alerts.sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            {alerts.sound ? tx("الصوت يعمل", "Sound on") : tx("الصوت متوقف", "Sound off")}
          </button>
          <Link href={ROUTES.deliverySettings} className={SECONDARY}>
            <Settings2 className="size-4" />
            {tx("إعدادات المتجر", "Shop settings")}
          </Link>
        </div>
      </header>

      {!live.published ? (
        <div
          className={cn(
            PANEL,
            "flex flex-wrap items-center justify-between gap-3 border-[#fedf89] bg-[#fffaeb] p-4"
          )}
        >
          <p className="text-[13.5px] font-semibold text-[#93370d]">
            {tx(
              "صفحة المتجر غير منشورة بعد: عملاؤكم لا يرونها. انشروها من الإعدادات ثم شاركوا الرابط.",
              "The shop page is not published yet: customers can't see it. Publish it in the settings, then share the link."
            )}
          </p>
          <Link href={ROUTES.deliverySettings} className={PRIMARY}>
            {tx("فتح الإعدادات", "Open settings")}
          </Link>
        </div>
      ) : (
        <div className={cn(PANEL, "flex flex-wrap items-center justify-between gap-3 p-3.5")}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={cn("text-[12.5px] font-bold", HEADING)}>
              {tx("رابط المتجر", "Shop link")}
            </span>
            <span
              className="truncate rounded-full bg-[#f3f6fb] px-3 py-1.5 font-mono text-[12px] text-[#344054]"
              dir="ltr"
            >
              {link}
            </span>
            <button
              type="button"
              className={cn(SECONDARY, "h-9 px-3")}
              onClick={() => {
                void navigator.clipboard.writeText(link)
                toast.success(tx("نُسخ الرابط", "Link copied"))
              }}
            >
              <Copy className="size-3.5" />
              {tx("نسخ", "Copy")}
            </button>
            <a href={link} target="_blank" rel="noreferrer" className={cn(SECONDARY, "h-9 px-3")}>
              <ExternalLink className="size-3.5" />
              {tx("فتح", "Open")}
            </a>
          </div>
          <label className="flex items-center gap-2.5">
            <span
              className={cn(
                "text-[13px] font-bold",
                live.acceptingOrders ? "text-[#067647]" : "text-[#b54708]"
              )}
            >
              {live.acceptingOrders
                ? tx("يستقبل الطلبات", "Taking orders")
                : tx("الاستقبال متوقف", "Orders paused")}
            </span>
            <AppSwitch
              checked={live.acceptingOrders}
              disabled={busy === "accepting"}
              onCheckedChange={(on) => void pause(on)}
              aria-label={tx("استقبال الطلبات", "Taking orders")}
            />
          </label>
        </div>
      )}

      {overview.data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              [tx("طلبات اليوم", "Orders today"), number(overview.data.ordersToday)],
              [tx("طلبات آخر 14 يومًا", "Orders, last 14 days"), number(overview.data.orders)],
              [tx("قيمة المكتملة", "Completed value"), money(overview.data.value)],
              [tx("زيارات صفحة المتجر", "Shop page visits"), number(overview.data.views)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className={cn(PANEL, "p-3.5")}>
              <p className={cn("text-[12px] font-semibold", MUTED)}>{label}</p>
              <p className={cn("mt-1 text-[20px] font-extrabold tabular-nums", HEADING)}>{value}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex gap-2">
        <button type="button" className={CHIP(tab === "active")} onClick={() => setTab("active")}>
          {tx("الحالية", "Current")} ({number(live.orders.length)})
        </button>
        <button type="button" className={CHIP(tab === "done")} onClick={() => setTab("done")}>
          {tx("المنتهية", "Finished")}
        </button>
      </div>

      {tab === "active" ? (
        live.orders.length === 0 ? (
          <div className={PANEL}>
            <Empty
              icon={<ShoppingBasket className="size-6" />}
              title={tx("لا توجد طلبات الآن", "No orders right now")}
            >
              {tx(
                "حين يرسل عميل طلبًا من رابط المتجر يظهر هنا فورًا مع صوت تنبيه.",
                "When a customer sends an order from the shop link, it appears here at once with a sound."
              )}
            </Empty>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((column) => {
              const orders = live.orders.filter((order) => order.status === column.status)
              return (
                <section key={column.status} className="flex min-w-0 flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-2.5 rounded-full", column.tone)} />
                    <h2 className={cn("text-[14px] font-extrabold", HEADING)}>
                      {ar ? column.ar : column.en}
                    </h2>
                    <span className="rounded-full bg-[#eef2f8] px-2 py-0.5 text-[12px] font-bold text-[#344054]">
                      {number(orders.length)}
                    </span>
                  </div>
                  {orders.length === 0 ? (
                    <p
                      className={cn(
                        "rounded-[14px] border border-dashed border-[#dfe5ef] px-3 py-6 text-center text-[12.5px]",
                        MUTED
                      )}
                    >
                      {tx("لا شيء هنا", "Nothing here")}
                    </p>
                  ) : (
                    orders.map(card)
                  )}
                </section>
              )
            })}
          </div>
        )
      ) : done.data === null && !done.failed ? (
        <Loading />
      ) : (done.data ?? []).length === 0 ? (
        <div className={PANEL}>
          <Empty title={tx("لا توجد طلبات منتهية بعد", "No finished orders yet")} />
        </div>
      ) : (
        <div className={cn(PANEL, "overflow-x-auto")}>
          <table className="w-full min-w-[720px] text-[13px]">
            <thead>
              <tr className="border-b border-[#eef2f8] text-[12px] font-bold text-[#52607a]">
                <th className="px-4 py-3 text-start">{tx("الطلب", "Order")}</th>
                <th className="px-4 py-3 text-start">{tx("العميل", "Customer")}</th>
                <th className="px-4 py-3 text-center">{tx("النوع", "Type")}</th>
                <th className="px-4 py-3 text-center">{tx("الحالة", "Status")}</th>
                <th className="px-4 py-3 text-center">{tx("الإجمالي", "Total")}</th>
                <th className="px-4 py-3 text-center">{tx("الفاتورة", "Invoice")}</th>
                <th className="px-4 py-3 text-center">{tx("الوقت", "Time")}</th>
              </tr>
            </thead>
            <tbody>
              {(done.data ?? []).map((order) => (
                <tr key={order.id} className="border-b border-[#f3f6fb] last:border-0">
                  <td className={cn("px-4 py-3 font-bold", HEADING)}>#{order.number}</td>
                  <td className="px-4 py-3">
                    <span className={cn("block font-semibold", HEADING)} dir="auto">
                      {order.customerName}
                    </span>
                    <span className={cn("text-[12px]", MUTED)} dir="ltr">
                      {order.customerPhone}
                    </span>
                    {order.rejectReason ? (
                      <span className="block text-[12px] text-[#b42318]" dir="auto">
                        {order.rejectReason}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {order.type === "delivery" ? tx("توصيل", "Delivery") : tx("استلام", "Pickup")}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2.5 py-1 text-[12px] font-bold",
                        DONE_STATUS[order.status]?.tone
                      )}
                    >
                      {ar ? DONE_STATUS[order.status]?.ar : DONE_STATUS[order.status]?.en}
                    </span>
                  </td>
                  <td className={cn("px-4 py-3 text-center font-bold tabular-nums", HEADING)}>
                    {money(order.total)}
                  </td>
                  <td className="px-4 py-3 text-center" dir="ltr">
                    {order.invoiceNumber ?? "—"}
                  </td>
                  <td className={cn("px-4 py-3 text-center", MUTED)}>
                    {time(order.closedAt ?? order.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rejecting ? (
        <RejectDialog
          order={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setRejecting(null)
            void refresh()
            overview.reload()
          }}
        />
      ) : null}
      {sending ? (
        <SendOutDialog
          order={sending}
          onClose={() => setSending(null)}
          onDone={() => {
            setSending(null)
            void refresh()
          }}
        />
      ) : null}
      {paying ? (
        <PaymentDialog
          order={paying}
          invoicing={live.invoicing}
          onClose={() => setPaying(null)}
          onDone={(paid) => {
            setPaying(null)
            void refresh()
            overview.reload()
            done.reload()
            if (paid.invoiceId) onInvoiced?.(paid)
          }}
        />
      ) : null}
    </div>
  )
}

function RejectDialog({
  order,
  onClose,
  onDone,
}: {
  order: DeliveryOrder
  onClose: () => void
  onDone: () => void
}) {
  const { ar, tx } = useTx()
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const reject = async () => {
    setSaving(true)
    try {
      await deliveryService.setStatus(order.id, {
        status: "rejected",
        reason: reason.trim() || null,
      })
      toast.success(
        tx(
          "أُلغي الطلب وأُبلغ العميل في صفحته",
          "Order cancelled; the customer sees it on their page"
        )
      )
      onDone()
    } catch (error) {
      toast.error(deliveryErrorText(error, ar))
    } finally {
      setSaving(false)
    }
  }
  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx(`رفض الطلب رقم ${order.number}`, `Reject order #${order.number}`)}
      description={tx(
        "يرى العميل السبب في صفحة طلبه. يُفضّل الاتصال به أيضًا.",
        "The customer reads the reason on their order page. Calling them too is better."
      )}
      contentClassName="max-w-[30rem]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <button type="button" className={SECONDARY} onClick={onClose}>
            {tx("تراجع", "Back")}
          </button>
          <button type="button" className={DANGER} disabled={saving} onClick={() => void reject()}>
            {tx("رفض الطلب", "Reject order")}
          </button>
        </div>
      }
    >
      <textarea
        className={AREA}
        value={reason}
        maxLength={300}
        placeholder={tx(
          "السبب، مثل: المنتج غير متوفر الآن",
          "Reason, e.g. the product is out of stock"
        )}
        aria-label={tx("سبب الرفض", "Reason")}
        onChange={(event) => setReason(event.target.value)}
      />
    </AppDialog>
  )
}

function SendOutDialog({
  order,
  onClose,
  onDone,
}: {
  order: DeliveryOrder
  onClose: () => void
  onDone: () => void
}) {
  const { ar, tx } = useTx()
  const [driver, setDriver] = useState(order.driverName ?? "")
  const [saving, setSaving] = useState(false)
  const send = async () => {
    setSaving(true)
    try {
      await deliveryService.setStatus(order.id, {
        status: "out",
        driverName: driver.trim() || null,
      })
      onDone()
    } catch (error) {
      toast.error(deliveryErrorText(error, ar))
    } finally {
      setSaving(false)
    }
  }
  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx(`خروج الطلب رقم ${order.number} للتوصيل`, `Send order #${order.number} out`)}
      description={tx(
        "اسم المندوب اختياري، ويراه العميل في صفحة طلبه.",
        "The driver's name is optional; the customer sees it on their order page."
      )}
      contentClassName="max-w-[28rem]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <button type="button" className={SECONDARY} onClick={onClose}>
            {tx("تراجع", "Back")}
          </button>
          <button type="button" className={PRIMARY} disabled={saving} onClick={() => void send()}>
            <Bike className="size-4" />
            {tx("خرج للتوصيل", "Send out")}
          </button>
        </div>
      }
    >
      <input
        className={FIELD}
        value={driver}
        maxLength={120}
        placeholder={tx("اسم المندوب", "Driver's name")}
        aria-label={tx("اسم المندوب", "Driver's name")}
        onChange={(event) => setDriver(event.target.value)}
      />
    </AppDialog>
  )
}

// How the order was paid at the door or at pickup. Closing it this way makes its tax invoice
// in the same step, and the invoice takes the products out of the branch's stock.
function PaymentDialog({
  order,
  invoicing,
  onClose,
  onDone,
}: {
  order: DeliveryOrder
  invoicing: boolean
  onClose: () => void
  onDone: (paid: DeliveryOrder) => void
}) {
  const { ar, tx, money } = useTx()
  const methods = useLoad(() => deliveryService.paymentMethods(order.branchId), [order.branchId])
  const [method, setMethod] = useState("")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  // The method the customer said they would pay with comes chosen.
  useEffect(() => {
    if (method || !methods.data?.[0]) return
    const timer = window.setTimeout(() => {
      const wanted = methods.data?.find((entry) =>
        order.payWith === "cash" ? entry.kind === "cash" : entry.kind !== "cash"
      )
      setMethod((wanted ?? methods.data?.[0])?.code ?? "")
    }, 0)
    return () => window.clearTimeout(timer)
  }, [methods.data, method, order.payWith])

  const pay = async () => {
    setSaving(true)
    setProblem(null)
    try {
      const paid = await deliveryService.pay(order.id, invoicing ? method : null)
      toast.success(
        paid.invoiceNumber
          ? tx(
              `تم الدفع وصدرت الفاتورة ${paid.invoiceNumber}`,
              `Paid. Invoice ${paid.invoiceNumber} issued`
            )
          : tx("تم الدفع وأُغلق الطلب", "Paid. Order closed")
      )
      onDone(paid)
    } catch (error) {
      setProblem(deliveryErrorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx(`إتمام الدفع للطلب رقم ${order.number}`, `Payment for order #${order.number}`)}
      description={tx(
        "اختاروا طريقة الدفع. تصدر الفاتورة الضريبية من الكاشير تلقائيًا، وتُخصم المنتجات من مخزون الفرع، ويُغلق الطلب.",
        "Choose how it was paid. The cashier's tax invoice is issued by itself, the products leave the branch's stock, and the order closes."
      )}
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
              disabled={saving || (invoicing && !method)}
              onClick={() => void pay()}
            >
              {tx(
                `إتمام الدفع · ${money(order.total)}`,
                `Complete payment · ${money(order.total)}`
              )}
            </button>
          </div>
        </div>
      }
    >
      {!invoicing ? (
        <p className={cn("text-[13px] leading-6", MUTED)}>
          {tx("يُغلق الطلب كمدفوع.", "The order is closed as paid.")}
        </p>
      ) : methods.data === null && !methods.failed ? (
        <Loading />
      ) : (methods.data ?? []).length === 0 ? (
        <p className="rounded-[12px] bg-[#fffaeb] px-3.5 py-3 text-[13px] leading-6 font-semibold text-[#93370d]">
          {tx(
            "لا توجد طرق دفع مفعّلة في الكاشير لهذا الفرع. فعّلوا طريقة دفع من إعدادات الكاشير أولًا.",
            "No payment methods are enabled in the cashier for this branch. Enable one in the cashier settings first."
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
