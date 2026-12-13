"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { BadgeCheck, ExternalLink, Loader2, Plus, Search, Smartphone } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  repairService,
  type RepairTicket,
  type RepairTicketSummary,
} from "../services/repair.service"
import {
  CHIP,
  Choice,
  deviceTitle,
  errorText,
  FIELD,
  HEADING,
  LABEL,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  StatusBadge,
  useRepairAccess,
  useTx,
} from "./shell"

type View = "ready" | "open"

// The cashier's repair mode (the top bar's المنتجات | الصيانة): the devices ready to go back,
// found by ticket, mobile or name, handed over and paid for here -- through this shift, the tax
// invoice printing like any sale. New devices are received on the intake page.
export function CashierRepairMode({
  shiftOpen,
  onOpenShift,
  onInvoiced,
}: {
  // Money only moves with a shift open (the drawer must balance at closing).
  shiftOpen: boolean
  onOpenShift: () => void
  // A tax invoice was issued: the cashier prints it like any sale.
  onInvoiced: (invoiceNumber: string) => void
}) {
  const { tx, ar, money, dateTime } = useTx()
  const { canManage } = useRepairAccess()
  const [view, setView] = useState<View>("ready")
  const [search, setSearch] = useState("")
  const [tickets, setTickets] = useState<RepairTicketSummary[] | null>(null)
  const [selected, setSelected] = useState<RepairTicket | null>(null)
  const [methods, setMethods] = useState<Array<{ code: string; name: string }>>([])
  const [method, setMethod] = useState("")
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    void repairService
      .paymentMethods()
      .then((items) => {
        setMethods(items)
        setMethod((current) => current || items[0]?.code || "")
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    let active = true
    repairService
      .tickets({ status: view, search: search.trim() || null })
      .then((items) => {
        if (active) setTickets(items)
      })
      .catch(() => {
        if (active) setTickets([])
      })
    return () => {
      active = false
    }
  }, [view, search, reload])

  const choose = useCallback((id: string) => {
    void repairService
      .ticket(id)
      .then(setSelected)
      .catch(() => setSelected(null))
  }, [])

  async function handOver() {
    if (!selected) return
    if (!shiftOpen && selected.due > 0) {
      onOpenShift()
      return
    }
    setBusy(true)
    try {
      const done = await repairService.collect(selected.id, {
        paymentMethodCode: selected.total > 0 ? method || null : null,
      })
      toast.success(tx("سُلّم الجهاز للعميل.", "Handed over to the customer."))
      if (done.invoiceNumber) onInvoiced(done.invoiceNumber)
      setSelected(null)
      setReload((key) => key + 1)
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-0 gap-3 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section className={cn(PANEL, "flex min-h-0 flex-col gap-3 overflow-hidden p-3")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button
              type="button"
              className={CHIP(view === "ready")}
              onClick={() => setView("ready")}
            >
              {tx("جاهزة للتسليم", "Ready to hand over")}
            </button>
            <button type="button" className={CHIP(view === "open")} onClick={() => setView("open")}>
              {tx("كل الأجهزة في المحل", "All in the shop")}
            </button>
          </div>
          {canManage ? (
            <Link href={ROUTES.repairNew} className={cn(PRIMARY, "h-10")}>
              <Plus className="size-4" />
              {tx("استلام جهاز", "Receive a device")}
            </Link>
          ) : null}
        </div>
        <div className="relative">
          <Search
            className={cn("pointer-events-none absolute inset-y-0 start-3 my-auto size-4", MUTED)}
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tx("رقم الطلب أو الجوال أو الاسم", "Ticket, mobile or name")}
            className={cn(FIELD, "ps-9")}
            autoFocus
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tickets === null ? (
            <div className={cn("flex justify-center py-10", MUTED)}>
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : tickets.length === 0 ? (
            <p className={cn("py-10 text-center text-[13px]", MUTED)}>
              {view === "ready"
                ? tx("لا توجد أجهزة جاهزة.", "No devices are ready.")
                : tx("لا توجد أجهزة.", "No devices.")}
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {tickets.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => choose(ticket.id)}
                  className={cn(
                    "rounded-[14px] border bg-white p-3 text-start transition hover:border-[#2563eb]",
                    selected?.id === ticket.id
                      ? "border-[#2563eb] ring-2 ring-[#2563eb]/15"
                      : "border-[#e4e9f2]"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={cn("text-[13px] font-extrabold", HEADING)}>
                      {deviceTitle(ticket, ar)}
                    </span>
                    <span className={cn("text-[11.5px] font-bold", MUTED)} dir="ltr">
                      {ticket.ticketNumber}
                    </span>
                  </div>
                  <p className={cn("truncate text-[12px]", MUTED)}>
                    {ticket.customerName ?? tx("عميل", "Customer")}
                    {ticket.customerPhone ? ` · ${ticket.customerPhone}` : ""}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <StatusBadge status={ticket.status} />
                    {ticket.total > 0 ? (
                      <span
                        className={cn(
                          "text-[12px] font-bold",
                          ticket.due > 0 ? "text-[#b42318]" : "text-[#047857]"
                        )}
                      >
                        {ticket.due > 0 ? money(ticket.due) : tx("مدفوع", "Paid")}
                      </span>
                    ) : null}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className={cn(PANEL, "flex min-h-0 flex-col gap-3 overflow-y-auto p-4")}>
        {!selected ? (
          <div
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center",
              MUTED
            )}
          >
            <Smartphone className="size-8" />
            <p className="text-[13px]">
              {tx("اختر جهازًا لتسليمه للعميل.", "Pick a device to hand over.")}
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className={cn("text-[16px] font-extrabold", HEADING)}>
                  {deviceTitle(selected, ar)}
                </p>
                <p className={cn("text-[12.5px]", MUTED)}>
                  {selected.ticketNumber} · {selected.customerName ?? tx("عميل", "Customer")}
                </p>
              </div>
              <Link
                href={ROUTES.repairTicket(selected.id)}
                className="inline-flex items-center gap-1 text-[12px] font-bold text-[#2563eb] hover:underline"
              >
                {tx("صفحة الطلب", "Ticket page")}
                <ExternalLink className="size-3.5" />
              </Link>
            </div>
            <StatusBadge status={selected.status} />
            <p className="text-[12.5px] leading-6 text-[#344054]">
              {selected.diagnosis ?? selected.issue}
            </p>
            <div className="flex flex-col gap-1.5 rounded-[14px] bg-[#f7f9fc] p-3 text-[13px]">
              {selected.laborAmount > 0 ? (
                <div className="flex justify-between">
                  <span className={MUTED}>
                    {selected.unrepaired ? tx("رسوم الفحص", "Check fee") : tx("الإصلاح", "Repair")}
                  </span>
                  <span>{money(selected.laborAmount)}</span>
                </div>
              ) : null}
              {selected.parts.map((part) => (
                <div key={part.id} className="flex justify-between gap-2">
                  <span className={cn("truncate", MUTED)}>
                    {part.name} × {part.quantity}
                  </span>
                  <span>{money(part.lineTotal)}</span>
                </div>
              ))}
              <div
                className={cn(
                  "flex justify-between border-t border-[#e4e9f2] pt-1.5 font-bold",
                  HEADING
                )}
              >
                <span>{tx("الإجمالي", "Total")}</span>
                <span>{money(selected.total)}</span>
              </div>
              {selected.depositAmount > 0 ? (
                <div className="flex justify-between">
                  <span className={MUTED}>{tx("العربون", "Deposit")}</span>
                  <span>- {money(selected.depositAmount)}</span>
                </div>
              ) : null}
              <div
                className={cn(
                  "flex justify-between text-[15px] font-black",
                  selected.due > 0 ? "text-[#b42318]" : "text-[#047857]"
                )}
              >
                <span>{tx("المطلوب الآن", "To pay now")}</span>
                <span>{money(selected.due)}</span>
              </div>
            </div>
            {selected.status !== "ready" ? (
              <p className="rounded-[12px] bg-[#fffbeb] p-3 text-[12.5px] text-[#92400e]">
                {tx(
                  "الجهاز لم يصبح جاهزًا بعد. أكمل مراحله من صفحة الطلب.",
                  "The device isn't ready yet. Finish its stages on the ticket page."
                )}
                {selected.promisedAt
                  ? ` ${tx("الموعد", "Promised")} ${dateTime(selected.promisedAt)}.`
                  : ""}
              </p>
            ) : canManage ? (
              <>
                {selected.due > 0 ? (
                  <div>
                    <span className={LABEL}>{tx("طريقة الدفع", "Payment method")}</span>
                    <Choice
                      value={method}
                      onChange={setMethod}
                      options={methods.map((entry) => ({ value: entry.code, label: entry.name }))}
                    />
                  </div>
                ) : null}
                {!shiftOpen && selected.due > 0 ? (
                  <button type="button" className={SECONDARY} onClick={onOpenShift}>
                    {tx("افتح وردية للتحصيل", "Open a shift to take payment")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={PRIMARY}
                    disabled={busy || (selected.due > 0 && !method)}
                    onClick={() => void handOver()}
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <BadgeCheck className="size-4" />
                    )}
                    {selected.total > 0
                      ? tx("تحصيل وتسليم الجهاز", "Take payment and hand over")
                      : tx("تسليم الجهاز", "Hand over")}
                  </button>
                )}
              </>
            ) : null}
          </>
        )}
      </section>
    </div>
  )
}
