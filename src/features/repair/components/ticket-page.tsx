"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  ArrowLeft,
  BadgeCheck,
  Ban,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  Send,
  ShieldCheck,
  Store,
  Tag,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppDialog } from "@/components/app"

import { taxRatesService } from "@/features/pos"
import { productListService } from "@/features/products"

import {
  type ApprovalChannel,
  type RepairMessageKind,
  type RepairSavedPart,
  repairService,
  type RepairSettings,
  type RepairTicket,
} from "../services/repair.service"
import { PartPicker, type PartProduct, type PickedPart } from "./part-picker"
import { useRepairPrinter } from "./print"
import {
  CHIP,
  Choice,
  DANGER,
  DateTimeField,
  DEVICE_LABEL,
  deviceTitle,
  entryLabel,
  errorText,
  FAULT_LABEL,
  FIELD,
  HEADING,
  LABEL,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  SECONDARY,
  showAutoSendProblem,
  StatusBadge,
  useRepairAccess,
  useTx,
} from "./shell"

const EVENT_LABEL: Record<string, [string, string]> = {
  created: ["استُلم الجهاز", "Device received"],
  deposit: ["دُفع عربون", "Deposit paid"],
  status: ["تغيّرت المرحلة", "Stage changed"],
  quote: ["حُدد سعر الإصلاح", "Repair price set"],
  approved: ["وافق العميل", "Customer approved"],
  declined: ["رفض العميل السعر", "Customer declined the price"],
  unrepaired: ["يُعاد دون إصلاح", "Returned unrepaired"],
  part_added: ["أُضيفت قطعة", "Part added"],
  part_removed: ["حُذفت قطعة", "Part removed"],
  invoiced: ["صدرت الفاتورة", "Invoice issued"],
  delivered: ["سُلّم للعميل", "Handed over"],
  cancelled: ["أُلغي الطلب", "Ticket cancelled"],
  updated: ["عُدّلت البيانات", "Details edited"],
  message_received: ["رسالة الاستلام", "Received message"],
  message_approval: ["رسالة طلب الموافقة", "Approval message"],
  message_ready: ["رسالة الجاهزية", "Ready message"],
  message_reminder: ["تذكير بالاستلام", "Pickup reminder"],
}

const CHANNELS: Array<{ id: ApprovalChannel; ar: string; en: string; icon: typeof Phone }> = [
  { id: "whatsapp", ar: "واتساب", en: "WhatsApp", icon: MessageCircle },
  { id: "phone", ar: "اتصال", en: "Phone call", icon: Phone },
  { id: "in_person", ar: "في المحل", en: "In the shop", icon: Store },
]

// How an approval came, for showing it (the customer's own link included).
const VIA_LABEL: Record<ApprovalChannel, [string, string]> = {
  whatsapp: ["واتساب", "WhatsApp"],
  phone: ["اتصال", "Phone call"],
  in_person: ["في المحل", "In the shop"],
  link: ["رابط الموافقة", "Approval link"],
}

// One repair ticket: the device and its problem, the stage and the next step, the price and
// the customer's approval, the parts, the messages, handing it over and the history.
export function RepairTicketPage() {
  const params = useSearchParams()
  const id = params.get("id") ?? ""
  const autoPrint = params.get("print") === "1"
  const { tx, ar, money, dateTime } = useTx()
  const { canManage } = useRepairAccess()
  const [ticket, setTicket] = useState<RepairTicket | null>(null)
  const [failed, setFailed] = useState(false)
  const [settings, setSettings] = useState<RepairSettings | null>(null)
  const [staff, setStaff] = useState<Array<{ userId: string; name: string }>>([])
  const [methods, setMethods] = useState<Array<{ code: string; name: string }>>([])
  const [products, setProducts] = useState<PartProduct[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [showCode, setShowCode] = useState(false)
  const printer = useRepairPrinter(settings?.receiptTerms ?? null)
  const printed = useRef(false)

  // The price form.
  const [diagnosis, setDiagnosis] = useState("")
  const [fault, setFault] = useState("")
  const [labor, setLabor] = useState("")
  // The part form.
  // The part form: what is typed in the search, what was picked, and its price (VAT included).
  const [partText, setPartText] = useState("")
  const [picked, setPicked] = useState<PickedPart | null>(null)
  const [partPrice, setPartPrice] = useState("")
  const [partQuantity, setPartQuantity] = useState("1")
  // Handing over and going back unrepaired.
  const [method, setMethod] = useState("")
  const [unrepaired, setUnrepaired] = useState<null | "declined" | "unfixable">(null)
  const [checkFee, setCheckFee] = useState("0")
  const [declineVia, setDeclineVia] = useState<ApprovalChannel>("phone")
  const [confirmCancel, setConfirmCancel] = useState(false)

  // The business's fault list, plus the ticket's own fault if it has since left that list.
  const faultChoices = [
    ...(settings?.faultTypes ?? []),
    ...(ticket?.faultType && !settings?.faultTypes.includes(ticket.faultType)
      ? [ticket.faultType]
      : []),
  ]

  const apply = useCallback((next: RepairTicket) => {
    setTicket(next)
    setDiagnosis(next.diagnosis ?? "")
    setFault(next.faultType ?? "")
    setLabor(next.laborAmount > 0 ? String(next.laborAmount) : "")
  }, [])

  useEffect(() => {
    if (!id) return
    repairService
      .ticket(id)
      .then(apply)
      .catch(() => setFailed(true))
    void repairService
      .settings()
      .then(setSettings)
      .catch(() => undefined)
    void repairService
      .staff()
      .then(setStaff)
      .catch(() => undefined)
    void repairService
      .paymentMethods()
      .then((items) => {
        setMethods(items)
        setMethod((current) => current || items[0]?.code || "")
      })
      .catch(() => undefined)
    // The products to use as parts, priced as the invoice will charge them: VAT included at the
    // business's default rate (the same as the server's addPart).
    void Promise.all([productListService.listProducts(), taxRatesService.list().catch(() => [])])
      .then(([items, rates]) => {
        const rate =
          (rates.find((entry) => entry.isDefault && entry.isActive)?.ratePercent ?? 15) / 100
        setProducts(
          items
            .filter((item) => item.isNative && item.productType !== "variable")
            .map((item) => ({
              id: item.id,
              name: item.name,
              price: item.priceIncludesTax
                ? item.sellingPrice
                : Math.round(item.sellingPrice * (1 + rate) * 100) / 100,
              stock: item.availableStock,
            }))
        )
      })
      .catch(() => undefined)
  }, [id, apply])

  // Opened right after intake with ?print=1: print the customer's receipt once.
  useEffect(() => {
    if (autoPrint && ticket && settings && !printed.current) {
      printed.current = true
      printer.print(ticket, "receipt")
    }
  }, [autoPrint, ticket, settings, printer])

  async function run(key: string, action: () => Promise<RepairTicket>, done?: string) {
    setBusy(key)
    try {
      const next = await action()
      apply(next)
      if (next.messageSent === "sent") {
        toast.success(
          done
            ? `${done} ${tx("وأُرسلت رسالة واتساب للعميل.", "The customer got a WhatsApp message.")}`
            : tx("أُرسلت رسالة واتساب للعميل.", "The customer got a WhatsApp message.")
        )
      } else if (done) {
        toast.success(done)
      }
      showAutoSendProblem(next.messageSent, tx)
      return next
    } catch (error) {
      toast.error(errorText(error, ar))
      return null
    } finally {
      setBusy(null)
    }
  }

  if (!id || failed) {
    return (
      <RepairPage title={tx("طلب صيانة", "Repair ticket")}>
        <p className={cn(PANEL, "p-10 text-center text-[13px]", MUTED)}>
          {tx("لم نجد هذا الطلب.", "We couldn't find this ticket.")}
        </p>
      </RepairPage>
    )
  }
  if (!ticket) {
    return (
      <RepairPage title={tx("طلب صيانة", "Repair ticket")}>
        <Loading />
      </RepairPage>
    )
  }

  const open = ticket.status !== "delivered" && ticket.status !== "cancelled"
  // Why the customer declined from their link, when they said.
  const declineReason = (() => {
    const declined = [...ticket.events].reverse().find((event) => event.kind === "declined")
    return typeof declined?.detail.reason === "string" ? declined.detail.reason : null
  })()
  const editable = canManage && open && !ticket.invoiceId
  const canQuote =
    editable && ["received", "diagnosing", "repairing", "awaiting_approval"].includes(ticket.status)

  // Picking from the list fills the name and the price (still editable).
  function pickPart(next: PickedPart) {
    setPicked(next)
    if (next.kind === "product") {
      setPartText(next.product.name)
      setPartPrice(String(next.product.price))
    } else if (next.kind === "saved") {
      setPartText(next.part.name)
      setPartPrice(String(next.part.price))
    } else {
      setPartText(next.name)
      setPartPrice("")
    }
  }

  // The business's saved parts, changed and stored in the repair settings.
  async function saveParts(next: RepairSavedPart[]) {
    try {
      setSettings(await repairService.saveSettings({ savedParts: next }))
    } catch (error) {
      toast.error(errorText(error, ar))
    }
  }

  async function addPart() {
    if (!ticket) return
    const quantity = Number(partQuantity) || 0
    const name = partText.trim()
    if (quantity <= 0 || !name) return
    const product = picked?.kind === "product" ? picked.product : null
    const unitPrice = partPrice.trim() ? Number(partPrice) : null
    const result = await run("part", () =>
      repairService.addPart(ticket.id, {
        productId: product?.id ?? null,
        name: product ? null : name,
        quantity,
        unitPrice,
      })
    )
    if (!result) return
    // A part typed by hand is kept for next time, with the price it was charged at.
    if (!product && unitPrice !== null && settings) {
      const known = settings.savedParts.find(
        (entry) => entry.name.trim().toLowerCase() === name.toLowerCase()
      )
      if (!known || known.price !== unitPrice) {
        await saveParts([
          ...settings.savedParts.filter((entry) => entry !== known),
          { name, price: unitPrice },
        ])
        if (!known) toast.success(tx(`حُفظت «${name}» في قطعك.`, `"${name}" saved to your parts.`))
      }
    }
    setPartText("")
    setPicked(null)
    setPartPrice("")
    setPartQuantity("1")
  }

  // A message: sent on its own (the WhatsApp messaging app), or opened in the staff's WhatsApp.
  async function sendAuto(kind: RepairMessageKind) {
    if (!ticket) return
    setBusy(`send-${kind}`)
    try {
      const { result, ticket: next } = await repairService.send(ticket.id, kind)
      apply(next)
      if (result === "sent") toast.success(tx("أُرسلت الرسالة.", "Message sent."))
      else if (result === "no_phone")
        toast.error(tx("لا يوجد جوال للعميل.", "The customer has no mobile."))
      else if (showAutoSendProblem(result, tx)) return
      else
        toast.error(
          tx(
            "تعذر الإرسال التلقائي. افتح واتساب وأرسلها بنفسك.",
            "Couldn't send it automatically. Open WhatsApp and send it yourself."
          )
        )
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setBusy(null)
    }
  }

  function openWhatsApp(kind: RepairMessageKind) {
    if (!ticket) return
    const url = ticket.whatsapp[kind]
    if (!url) return
    // On a computer straight into WhatsApp Web (sent from the number signed in there); on a phone
    // the WhatsApp app opens.
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
    const link = new URL(url)
    const web = `https://web.whatsapp.com/send?phone=${link.pathname.replace(/\D/g, "")}&text=${encodeURIComponent(link.searchParams.get("text") ?? "")}`
    window.open(mobile ? url : web, "_blank", "noopener")
    void repairService
      .notified(ticket.id, kind)
      .then(apply)
      .catch(() => undefined)
  }

  const messageRows: Array<{ kind: RepairMessageKind; label: string; at: string | null }> = [
    {
      kind: "received",
      label: tx("تم استلام الجهاز", "Device received"),
      at: ticket.receivedNotifiedAt,
    },
    {
      kind: "approval",
      label: tx("طلب الموافقة على السعر", "Price approval"),
      at: ticket.approvalNotifiedAt,
    },
    { kind: "ready", label: tx("الجهاز جاهز", "Device ready"), at: ticket.readyNotifiedAt },
    { kind: "reminder", label: tx("تذكير بالاستلام", "Pickup reminder"), at: ticket.remindedAt },
  ]

  const stageAction = (() => {
    if (!canManage || !open) return null
    switch (ticket.status) {
      case "received":
        return (
          <button
            type="button"
            className={PRIMARY}
            disabled={busy !== null}
            onClick={() =>
              void run("stage", () => repairService.setStatus(ticket.id, "diagnosing"))
            }
          >
            <Wrench className="size-4" />
            {tx("بدء الفحص", "Start checking")}
          </button>
        )
      case "repairing":
        return (
          <button
            type="button"
            className={PRIMARY}
            disabled={busy !== null}
            onClick={() =>
              void run(
                "stage",
                () => repairService.setStatus(ticket.id, "ready"),
                tx("الجهاز جاهز للتسليم.", "The device is ready.")
              )
            }
          >
            <CheckCircle2 className="size-4" />
            {tx("الإصلاح انتهى: جاهز للتسليم", "Repair done: ready")}
          </button>
        )
      default:
        return null
    }
  })()

  return (
    <RepairPage
      title={deviceTitle(ticket, ar)}
      subtitle={`${ticket.ticketNumber} · ${ticket.customerName ?? tx("عميل", "Customer")}${
        ticket.customerPhone ? ` · ${ticket.customerPhone}` : ""
      }`}
      actions={
        <>
          <Link href={ROUTES.repair} className={SECONDARY}>
            <ArrowLeft className={cn("size-4", !ar && "rotate-180")} />
            {tx("كل الأجهزة", "All devices")}
          </Link>
          <button
            type="button"
            className={SECONDARY}
            onClick={() => printer.print(ticket, "receipt")}
          >
            <Printer className="size-4" />
            {tx("إيصال العميل", "Receipt")}
          </button>
          <button
            type="button"
            className={SECONDARY}
            onClick={() => printer.print(ticket, "label")}
          >
            <Tag className="size-4" />
            {tx("ملصق الجهاز", "Device label")}
          </button>
        </>
      }
    >
      {printer.node}

      <div className={cn(PANEL, "flex flex-wrap items-center justify-between gap-3 p-4")}>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={ticket.status} />
          {ticket.unrepaired ? (
            <span className="rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11.5px] font-bold text-[#b91c1c]">
              {tx("يُعاد دون إصلاح", "Going back unrepaired")}
            </span>
          ) : null}
          {ticket.late && open ? (
            <span className="rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11.5px] font-bold text-[#b42318]">
              {tx("متأخر", "Late")}
            </span>
          ) : null}
          <span className={cn("text-[12.5px]", MUTED)}>
            {ticket.status === "ready"
              ? `${tx("جاهز منذ", "Ready since")} ${dateTime(ticket.readyAt)}`
              : ticket.status === "delivered"
                ? `${tx("سُلّم", "Handed over")} ${dateTime(ticket.deliveredAt)}`
                : `${tx("موعد الجاهزية", "Promised")} ${dateTime(ticket.promisedAt)}`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {stageAction}
          {editable ? (
            <button type="button" className={DANGER} onClick={() => setConfirmCancel(true)}>
              <Ban className="size-4" />
              {tx("إلغاء الطلب", "Cancel ticket")}
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-4">
          {/* Waiting for the customer's answer. */}
          {ticket.status === "awaiting_approval" && canManage ? (
            <section className="flex flex-col gap-3 rounded-[18px] border border-[#fde68a] bg-[#fffbeb] p-5">
              <div>
                <h2 className="text-[15px] font-extrabold text-[#92400e]">
                  {tx("بانتظار موافقة العميل على", "Waiting for the customer to approve")}{" "}
                  {money(ticket.total)}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-[#92400e]">
                  {tx(
                    "أرسل له السعر مع رابط يوافق منه أو يرفض، ويظهر رده هنا تلقائيًا. أو سجّل رده بنفسك.",
                    "Send them the price with a link to approve or decline; their answer shows here by itself. Or record it yourself."
                  )}
                </p>
              </div>
              {ticket.approvalStatus === "declined" ? (
                <div className="rounded-[12px] border border-[#fecdca] bg-[#fef3f2] p-3 text-[13px] text-[#b42318]">
                  <p className="font-bold">
                    {tx(
                      "رفض العميل السعر من رابط الموافقة.",
                      "The customer declined the price from their link."
                    )}
                  </p>
                  {declineReason ? (
                    <p className="mt-0.5">
                      {tx("السبب", "Reason")}: {declineReason}
                    </p>
                  ) : null}
                  <p className="mt-0.5 text-[12px]">
                    {tx(
                      "عدّل السعر وأرسله من جديد، أو أعد الجهاز دون إصلاح.",
                      "Change the price and send it again, or hand the device back unrepaired."
                    )}
                  </p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={!ticket.whatsapp.approval}
                  onClick={() => openWhatsApp("approval")}
                >
                  <MessageCircle className="size-4" />
                  {tx("أرسل السعر على واتساب", "Send the price on WhatsApp")}
                </button>
                <button
                  type="button"
                  className={SECONDARY}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(ticket.approvalUrl)
                      .then(() => toast.success(tx("نُسخ رابط الموافقة.", "Approval link copied.")))
                      .catch(() => toast.error(ticket.approvalUrl))
                  }}
                >
                  <Copy className="size-4" />
                  {tx("نسخ رابط الموافقة", "Copy the approval link")}
                </button>
              </div>
              <p className="text-[12.5px] font-bold text-[#92400e]">
                {tx("وافق العميل عبر:", "The customer approved by:")}
              </p>
              <div className="flex flex-wrap gap-2">
                {CHANNELS.map((channel) => (
                  <button
                    key={channel.id}
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        "approve",
                        () => repairService.approve(ticket.id, channel.id),
                        tx(
                          "سُجلت الموافقة، والجهاز قيد الإصلاح.",
                          "Approved; the repair goes ahead."
                        )
                      )
                    }
                    className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[#047857] px-4 text-[13px] font-bold text-white hover:bg-[#065f46] disabled:opacity-60"
                  >
                    <channel.icon className="size-4" />
                    {ar ? channel.ar : channel.en}
                  </button>
                ))}
                <button
                  type="button"
                  className={DANGER}
                  onClick={() => {
                    setUnrepaired("declined")
                    setCheckFee("0")
                  }}
                >
                  <XCircle className="size-4" />
                  {tx("رفض العميل", "Customer declined")}
                </button>
              </div>
            </section>
          ) : null}

          {/* Handing over. */}
          {ticket.status === "ready" && canManage ? (
            <section className="flex flex-col gap-3 rounded-[18px] border border-[#a7f3d0] bg-[#ecfdf5] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-extrabold text-[#065f46]">
                  {ticket.due > 0
                    ? `${tx("المبلغ المتبقي", "Still to pay")} ${money(ticket.due)}`
                    : tx("لا يوجد مبلغ متبقٍ", "Nothing left to pay")}
                </h2>
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={!ticket.whatsapp.ready}
                  onClick={() => openWhatsApp("ready")}
                >
                  <MessageCircle className="size-4" />
                  {tx("أبلغ العميل على واتساب", "Tell the customer on WhatsApp")}
                </button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {ticket.due > 0 ? (
                  <div className="w-full sm:w-64">
                    <span className={LABEL}>{tx("طريقة الدفع", "Payment method")}</span>
                    <Choice
                      value={method}
                      onChange={setMethod}
                      options={methods.map((entry) => ({ value: entry.code, label: entry.name }))}
                    />
                  </div>
                ) : null}
                <button
                  type="button"
                  className={PRIMARY}
                  disabled={busy !== null || (ticket.due > 0 && !method)}
                  onClick={() =>
                    void run(
                      "collect",
                      () =>
                        repairService.collect(ticket.id, {
                          paymentMethodCode:
                            ticket.due > 0 || ticket.total > 0 ? method || null : null,
                        }),
                      tx("سُلّم الجهاز للعميل.", "Handed over to the customer.")
                    )
                  }
                >
                  {busy === "collect" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <BadgeCheck className="size-4" />
                  )}
                  {ticket.total > 0
                    ? tx("تحصيل وتسليم الجهاز", "Take payment and hand over")
                    : tx("تسليم الجهاز", "Hand over")}
                </button>
              </div>
              {ticket.total > 0 ? (
                <p className="text-[12px] text-[#065f46]">
                  {tx(
                    "تصدر فاتورة ضريبية بالإصلاح والقطع، ويُخصم العربون، وتخرج القطع من مخزون الفرع.",
                    "A tax invoice is issued for the repair and parts, the deposit comes off, and the parts leave the branch's stock."
                  )}
                </p>
              ) : null}
            </section>
          ) : null}

          {ticket.status === "delivered" ? (
            <section className={cn(PANEL, "flex flex-wrap items-center gap-4 p-5")}>
              <ShieldCheck className="size-8 text-[#047857]" />
              <div className="min-w-0 flex-1">
                <p className={cn("text-[14px] font-extrabold", HEADING)}>
                  {ticket.warrantyUntil
                    ? `${tx("الضمان حتى", "Warranty until")} ${dateTime(ticket.warrantyUntil)}`
                    : tx("سُلّم دون ضمان", "Handed over without warranty")}
                </p>
                {ticket.invoiceNumber ? (
                  <p className={cn("text-[12.5px]", MUTED)}>
                    {tx("الفاتورة", "Invoice")} <span dir="ltr">{ticket.invoiceNumber}</span>
                  </p>
                ) : null}
              </div>
              {ticket.invoiceNumber ? (
                <Link href={ROUTES.invoices} className={SECONDARY}>
                  {tx("الفواتير", "Invoices")}
                </Link>
              ) : null}
            </section>
          ) : null}

          {/* The price. */}
          <section className={cn(PANEL, "flex flex-col gap-4 p-5")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("الفحص وسعر الإصلاح", "Checking and repair price")}
              </h2>
              {ticket.approvalStatus === "approved" ? (
                <span className="rounded-full bg-[#ecfdf5] px-2.5 py-0.5 text-[11.5px] font-bold text-[#047857]">
                  {tx("وافق العميل", "Approved")}
                  {ticket.approvalVia
                    ? ` · ${VIA_LABEL[ticket.approvalVia]?.[ar ? 0 : 1] ?? ""}`
                    : ""}
                </span>
              ) : ticket.approvalStatus === "declined" ? (
                <span className="rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[11.5px] font-bold text-[#b91c1c]">
                  {tx("رفض العميل", "Declined")}
                </span>
              ) : null}
            </div>
            {canQuote ? (
              <>
                <label>
                  <span className={LABEL}>{tx("ما وجده الفني", "What the technician found")}</span>
                  <textarea
                    value={diagnosis}
                    onChange={(event) => setDiagnosis(event.target.value)}
                    rows={2}
                    className={cn(FIELD, "h-auto py-2.5")}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {faultChoices.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={CHIP(fault === key)}
                      onClick={() => setFault((current) => (current === key ? "" : key))}
                    >
                      {entryLabel(FAULT_LABEL, key, ar)}
                    </button>
                  ))}
                </div>
                <label className="sm:w-64">
                  <span className={LABEL}>
                    {tx("سعر الإصلاح (أجرة العمل)", "Repair price (labour)")}
                  </span>
                  <input
                    value={labor}
                    onChange={(event) => setLabor(event.target.value.replace(/[^\d.]/g, ""))}
                    inputMode="decimal"
                    placeholder="0.00"
                    className={FIELD}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={PRIMARY}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        "quote",
                        () =>
                          repairService.quote(ticket.id, {
                            diagnosis: diagnosis.trim() || null,
                            faultType: fault || null,
                            laborAmount: Number(labor) || 0,
                            requestApproval: true,
                          }),
                        tx("السعر بانتظار موافقة العميل.", "The price waits for the customer's OK.")
                      )
                    }
                  >
                    <Send className="size-4" />
                    {tx("اطلب موافقة العميل", "Ask the customer to approve")}
                  </button>
                  <button
                    type="button"
                    className={SECONDARY}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        "quote",
                        () =>
                          repairService.quote(ticket.id, {
                            diagnosis: diagnosis.trim() || null,
                            faultType: fault || null,
                            laborAmount: Number(labor) || 0,
                            requestApproval: false,
                          }),
                        tx("حُفظ السعر.", "Price saved.")
                      )
                    }
                  >
                    {tx("احفظ دون طلب موافقة", "Save without asking")}
                  </button>
                  <button
                    type="button"
                    className={DANGER}
                    onClick={() => {
                      setUnrepaired("unfixable")
                      setCheckFee(labor || "0")
                    }}
                  >
                    <XCircle className="size-4" />
                    {tx("لا يمكن إصلاحه", "Can't be fixed")}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-[13px] leading-6 text-[#344054]">
                {ticket.diagnosis ?? tx("لا توجد ملاحظات فحص.", "No checking notes.")}
              </p>
            )}
          </section>

          {/* Parts. */}
          <section className={cn(PANEL, "flex flex-col gap-3 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("قطع الغيار", "Spare parts")}
            </h2>
            {ticket.parts.length === 0 ? (
              <p className={cn("text-[12.5px]", MUTED)}>
                {tx("لا توجد قطع بعد.", "No parts yet.")}
              </p>
            ) : (
              <div className="divide-y divide-[#eef2f8] rounded-[14px] border border-[#eef2f8]">
                {ticket.parts.map((part) => (
                  <div key={part.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className={cn("truncate text-[13px] font-bold", HEADING)}>{part.name}</p>
                      <p className={cn("text-[12px]", MUTED)}>
                        {part.quantity} × {money(part.unitPrice)}
                        {part.productId ? ` · ${tx("من المخزون", "From stock")}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn("text-[13px] font-bold", HEADING)}>
                        {money(part.lineTotal)}
                      </span>
                      {editable ? (
                        <button
                          type="button"
                          aria-label={tx("حذف", "Remove")}
                          className="text-[#b42318] hover:opacity-70"
                          onClick={() =>
                            void run("part", () => repairService.removePart(ticket.id, part.id))
                          }
                        >
                          <Trash2 className="size-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {editable ? (
              <div className="grid gap-2 rounded-[14px] bg-[#f7f9fc] p-3 sm:grid-cols-[minmax(0,1fr)_7rem_5rem_auto]">
                <PartPicker
                  text={partText}
                  onText={(next) => {
                    setPartText(next)
                    setPicked(null)
                  }}
                  products={products}
                  savedParts={settings?.savedParts ?? []}
                  onPick={pickPart}
                  onForget={(part) =>
                    void saveParts((settings?.savedParts ?? []).filter((entry) => entry !== part))
                  }
                />
                <input
                  value={partPrice}
                  onChange={(event) => setPartPrice(event.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  placeholder={tx("السعر", "Price")}
                  aria-label={tx("السعر شامل الضريبة", "Price incl. VAT")}
                  className={FIELD}
                />
                <input
                  value={partQuantity}
                  onChange={(event) => setPartQuantity(event.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  className={FIELD}
                  aria-label={tx("الكمية", "Quantity")}
                />
                <button
                  type="button"
                  className={PRIMARY}
                  disabled={
                    busy !== null ||
                    !partText.trim() ||
                    (picked?.kind !== "product" && !partPrice.trim())
                  }
                  onClick={() => void addPart()}
                >
                  <Plus className="size-4" />
                  {tx("إضافة", "Add")}
                </button>
              </div>
            ) : null}
          </section>

          {/* History. */}
          <section className={cn(PANEL, "flex flex-col gap-2 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>{tx("السجل", "History")}</h2>
            <ol className="flex flex-col gap-2">
              {[...ticket.events].reverse().map((event, index) => {
                const label = EVENT_LABEL[event.kind]
                const to = typeof event.detail.to === "string" ? event.detail.to : null
                return (
                  <li key={index} className="flex items-start justify-between gap-3 text-[12.5px]">
                    <span className={HEADING}>
                      {label ? (ar ? label[0] : label[1]) : event.kind}
                      {to ? ` · ${tx("إلى", "to")} ` : ""}
                      {to ? <StatusBadge status={to} /> : null}
                      {event.kind === "deposit" || event.kind === "invoiced"
                        ? ` · ${money(Number(event.detail.amount ?? event.detail.total ?? 0))}`
                        : ""}
                      {event.detail.via === "auto" ? ` · ${tx("تلقائي", "automatic")}` : ""}
                    </span>
                    <span className={cn("shrink-0", MUTED)}>{dateTime(event.createdAt)}</span>
                  </li>
                )
              })}
            </ol>
          </section>
        </div>

        <div className="flex flex-col gap-4">
          {/* Money. */}
          <section className={cn(PANEL, "flex flex-col gap-2 p-5 text-[13px]")}>
            <h2 className={cn("mb-1 text-[15px] font-extrabold", HEADING)}>
              {tx("المبالغ", "Amounts")}
            </h2>
            {ticket.estimate !== null ? (
              <div className="flex justify-between">
                <span className={MUTED}>{tx("التقدير عند الاستلام", "Estimate at intake")}</span>
                <span>{money(ticket.estimate)}</span>
              </div>
            ) : null}
            <div className="flex justify-between">
              <span className={MUTED}>{tx("سعر الإصلاح", "Repair")}</span>
              <span>{money(ticket.laborAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className={MUTED}>{tx("قطع الغيار", "Parts")}</span>
              <span>{money(ticket.partsTotal)}</span>
            </div>
            <div
              className={cn(
                "flex justify-between border-t border-[#eef2f8] pt-2 font-bold",
                HEADING
              )}
            >
              <span>{tx("الإجمالي شامل الضريبة", "Total incl. VAT")}</span>
              <span>{money(ticket.total)}</span>
            </div>
            {ticket.depositAmount > 0 ? (
              <div className="flex justify-between">
                <span className={MUTED}>{tx("العربون", "Deposit")}</span>
                <span>- {money(ticket.depositAmount)}</span>
              </div>
            ) : null}
            <div
              className={cn(
                "flex justify-between font-bold",
                ticket.due > 0 ? "text-[#b42318]" : "text-[#047857]"
              )}
            >
              <span>{ticket.paid ? tx("مدفوع", "Paid") : tx("المتبقي", "Due")}</span>
              <span>{money(ticket.due)}</span>
            </div>
          </section>

          {/* Device. */}
          <section className={cn(PANEL, "flex flex-col gap-2 p-5 text-[13px]")}>
            <h2 className={cn("mb-1 text-[15px] font-extrabold", HEADING)}>
              {tx("الجهاز", "Device")}
            </h2>
            {[
              [tx("النوع", "Type"), entryLabel(DEVICE_LABEL, ticket.deviceType, ar)],
              [tx("الرقم التسلسلي", "Serial / IMEI"), ticket.serialNumber],
              [tx("اللون", "Colour"), ticket.color],
              [tx("الملحقات", "Accessories"), ticket.accessories.join("، ") || null],
              [tx("الحالة عند الاستلام", "Condition"), ticket.deviceCondition],
            ]
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <span className={MUTED}>{label}</span>
                  <span className="text-end text-[#0b1738]">{value}</span>
                </div>
              ))}
            {ticket.passcode ? (
              <div className="flex items-center justify-between gap-3">
                <span className={MUTED}>{tx("رمز القفل", "Lock code")}</span>
                <button
                  type="button"
                  onClick={() => setShowCode((value) => !value)}
                  className="inline-flex items-center gap-1 font-bold text-[#0b1738]"
                >
                  <span dir="ltr">{showCode ? ticket.passcode : "••••"}</span>
                  {showCode ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
            ) : null}
            {ticket.issue ? (
              <div className="mt-1 rounded-[12px] bg-[#f7f9fc] p-3">
                <p className={cn("text-[11.5px] font-bold", MUTED)}>{tx("المشكلة", "Problem")}</p>
                <p className="mt-0.5 leading-6 text-[#0b1738]">{ticket.issue}</p>
              </div>
            ) : null}
            {ticket.notes ? (
              <p className={cn("text-[12px]", MUTED)}>
                {tx("ملاحظات", "Notes")}: {ticket.notes}
              </p>
            ) : null}
          </section>

          {/* Technician and date. */}
          {editable ? (
            <section className={cn(PANEL, "flex flex-col gap-3 p-5")}>
              <div>
                <span className={LABEL}>{tx("الفني", "Technician")}</span>
                <Choice
                  value={ticket.technicianUserId ?? ""}
                  onChange={(next) =>
                    void run("tech", () =>
                      repairService.update(ticket.id, { technicianUserId: next || null })
                    )
                  }
                  options={[
                    { value: "", label: tx("بدون", "None") },
                    ...staff.map((person) => ({ value: person.userId, label: person.name })),
                  ]}
                />
              </div>
              <div>
                <span className={LABEL}>{tx("موعد الجاهزية", "Ready by")}</span>
                <DateTimeField
                  value={ticket.promisedAt ?? ""}
                  onChange={(next) =>
                    void run("date", () =>
                      repairService.update(ticket.id, { promisedAt: next || null })
                    )
                  }
                />
              </div>
            </section>
          ) : ticket.technicianName ? (
            <section className={cn(PANEL, "p-5 text-[13px]")}>
              <span className={MUTED}>{tx("الفني", "Technician")}: </span>
              <span className={HEADING}>{ticket.technicianName}</span>
            </section>
          ) : null}

          {/* Messages. */}
          <section className={cn(PANEL, "flex flex-col gap-2 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("رسائل العميل", "Customer messages")}
            </h2>
            {!ticket.customerPhone ? (
              <p className={cn("text-[12.5px]", MUTED)}>
                {tx("لا يوجد جوال للعميل.", "The customer has no mobile.")}
              </p>
            ) : (
              messageRows.map((row) => (
                <div
                  key={row.kind}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#eef2f8] p-2.5"
                >
                  <div className="min-w-0">
                    <p className={cn("text-[12.5px] font-bold", HEADING)}>{row.label}</p>
                    <p className={cn("text-[11.5px]", row.at ? "text-[#047857]" : MUTED)}>
                      {row.at
                        ? `${tx("أُرسلت", "Sent")} ${dateTime(row.at)}`
                        : tx("لم تُرسل", "Not sent")}
                    </p>
                  </div>
                  {canManage && settings?.messageChannel !== "auto" ? (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => openWhatsApp(row.kind)}
                        className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[#ecfdf5] px-2.5 text-[12px] font-bold text-[#047857] hover:bg-[#d1fae5]"
                      >
                        <MessageCircle className="size-3.5" />
                        {tx("واتساب", "WhatsApp")}
                      </button>
                    </div>
                  ) : null}
                  {canManage && settings?.messageChannel === "auto" ? (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void sendAuto(row.kind)}
                        title={tx(
                          "إرسال من رقمك التجاري (تطبيق مراسلة واتساب)",
                          "Send from your business number (WhatsApp Messaging app)"
                        )}
                        className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[#eff6ff] px-2.5 text-[12px] font-bold text-[#2563eb] hover:bg-[#dbeafe] disabled:opacity-60"
                      >
                        <Send className="size-3.5" />
                        {tx("تلقائي", "Auto")}
                      </button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </section>
        </div>
      </div>

      {unrepaired ? (
        <AppDialog
          open
          onOpenChange={(value) => !value && setUnrepaired(null)}
          title={
            unrepaired === "declined"
              ? tx("رفض العميل الإصلاح", "The customer declined")
              : tx("الجهاز لا يمكن إصلاحه", "The device can't be fixed")
          }
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" className={SECONDARY} onClick={() => setUnrepaired(null)}>
                {tx("رجوع", "Back")}
              </button>
              <button
                type="button"
                className={PRIMARY}
                disabled={busy !== null}
                onClick={async () => {
                  const result = await run(
                    "unrepaired",
                    () =>
                      repairService.unrepaired(ticket.id, {
                        reason: unrepaired,
                        checkFee: Number(checkFee) || 0,
                        via: unrepaired === "declined" ? declineVia : null,
                      }),
                    tx("الجهاز جاهز للتسليم دون إصلاح.", "Ready to go back unrepaired.")
                  )
                  if (result) setUnrepaired(null)
                }}
              >
                {tx("تأكيد", "Confirm")}
              </button>
            </div>
          }
        >
          <div className="flex flex-col gap-3" dir={ar ? "rtl" : "ltr"}>
            <p className={cn("text-[13px] leading-6", MUTED)}>
              {tx(
                "تُحذف القطع من الطلب، ويصبح الجهاز جاهزًا للتسليم. يدفع العميل رسوم الفحص فقط إن وُجدت، ولا ضمان.",
                "Parts come off the ticket and the device is ready to collect. The customer pays only a check fee, if any, with no warranty."
              )}
            </p>
            {unrepaired === "declined" ? (
              <div>
                <span className={LABEL}>{tx("رفض عبر", "Declined by")}</span>
                <div className="flex flex-wrap gap-2">
                  {CHANNELS.map((channel) => (
                    <button
                      key={channel.id}
                      type="button"
                      className={CHIP(declineVia === channel.id)}
                      onClick={() => setDeclineVia(channel.id)}
                    >
                      {ar ? channel.ar : channel.en}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <label>
              <span className={LABEL}>{tx("رسوم الفحص (0 بدون)", "Check fee (0 for none)")}</span>
              <input
                value={checkFee}
                onChange={(event) => setCheckFee(event.target.value.replace(/[^\d.]/g, ""))}
                inputMode="decimal"
                className={FIELD}
              />
            </label>
          </div>
        </AppDialog>
      ) : null}

      {confirmCancel ? (
        <AppDialog
          open
          onOpenChange={(value) => !value && setConfirmCancel(false)}
          title={tx("إلغاء طلب الصيانة؟", "Cancel this repair ticket?")}
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" className={SECONDARY} onClick={() => setConfirmCancel(false)}>
                {tx("رجوع", "Back")}
              </button>
              <button
                type="button"
                className={DANGER}
                disabled={busy !== null}
                onClick={async () => {
                  const result = await run(
                    "cancel",
                    () => repairService.cancel(ticket.id),
                    tx("أُلغي الطلب.", "Ticket cancelled.")
                  )
                  if (result) setConfirmCancel(false)
                }}
              >
                {tx("إلغاء الطلب", "Cancel ticket")}
              </button>
            </div>
          }
        >
          <p className={cn("text-[13px] leading-6", MUTED)} dir={ar ? "rtl" : "ltr"}>
            {ticket.depositAmount > 0
              ? tx(
                  `يبقى العربون (${money(ticket.depositAmount)}) في رصيد العميل، لاسترداده أو استخدامه لاحقًا.`,
                  `The deposit (${money(ticket.depositAmount)}) stays on the customer's balance, to refund or use later.`
                )
              : tx("لا يمكن التراجع عن الإلغاء.", "This can't be undone.")}
          </p>
        </AppDialog>
      ) : null}
    </RepairPage>
  )
}
