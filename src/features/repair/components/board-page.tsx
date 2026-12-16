"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle, ArrowLeft, Plus, Search, UserRound, Wrench } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { repairService, type RepairTicketSummary } from "../services/repair.service"
import {
  CHIP,
  deviceTitle,
  entryLabel,
  errorText,
  FAULT_LABEL,
  FIELD,
  HEADING,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  showAutoSendProblem,
  STAGES,
  StatusBadge,
  useRepairAccess,
  useTx,
} from "./shell"

type View = "open" | "late" | "unclaimed" | "delivered" | "all"
// The one-tap next step on a card (pricing and approval happen on the ticket page).
const NEXT: Record<string, "diagnosing" | "ready" | null> = {
  received: "diagnosing",
  repairing: "ready",
}

// The repair board: every device in the shop by stage -- what came in, what is being checked,
// what waits for the customer's OK, what is being repaired, what is ready -- with what is late
// and the next step a tap away.
export function RepairBoardPage() {
  const { tx, ar, money, dateTime } = useTx()
  const { canManage } = useRepairAccess()
  const [view, setView] = useState<View>("open")
  const [search, setSearch] = useState("")
  const [tickets, setTickets] = useState<RepairTicketSummary[] | null>(null)
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    repairService
      .tickets({ status: view === "all" ? null : view, search: search.trim() || null })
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

  const stats = useMemo(() => {
    const list = tickets ?? []
    return {
      inShop: list.filter(
        (ticket) => ticket.status !== "delivered" && ticket.status !== "cancelled"
      ).length,
      late: list.filter((ticket) => ticket.late && ticket.status !== "delivered").length,
      approval: list.filter((ticket) => ticket.status === "awaiting_approval").length,
      ready: list.filter((ticket) => ticket.status === "ready").length,
    }
  }, [tickets])

  async function advance(ticket: RepairTicketSummary) {
    const next = NEXT[ticket.status]
    if (!next) return
    setBusy(ticket.id)
    try {
      const updated = await repairService.setStatus(ticket.id, next)
      if (next === "ready") {
        toast.success(
          updated.messageSent === "sent"
            ? tx(
                "الجهاز جاهز، وأُرسلت رسالة واتساب للعميل.",
                "Ready, and the customer got a WhatsApp message."
              )
            : tx(
                "الجهاز جاهز. أرسل للعميل من صفحة الطلب.",
                "Ready. Message the customer from the ticket page."
              )
        )
        showAutoSendProblem(updated.messageSent, tx)
      }
      setReload((key) => key + 1)
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setBusy(null)
    }
  }

  const Card = ({ ticket }: { ticket: RepairTicketSummary }) => (
    <div className="rounded-[14px] border border-[#e4e9f2] bg-white p-3 shadow-sm">
      <Link href={ROUTES.repairTicket(ticket.id)} className="block min-w-0">
        <div className="flex items-start justify-between gap-2">
          <p className={cn("text-[13.5px] font-extrabold hover:underline", HEADING)}>
            {deviceTitle(ticket, ar)}
          </p>
          <span className={cn("shrink-0 text-[11.5px] font-bold", MUTED)} dir="ltr">
            {ticket.ticketNumber}
          </span>
        </div>
        <p className={cn("truncate text-[12px]", MUTED)}>
          {ticket.customerName ?? tx("عميل", "Customer")}
          {ticket.customerPhone ? ` · ${ticket.customerPhone}` : ""}
        </p>
        <p className="mt-1.5 line-clamp-2 text-[12px] leading-5 text-[#344054]">
          {ticket.faultType ? (
            <span className="me-1 rounded-full bg-[#f5f3ff] px-1.5 py-0.5 text-[10.5px] font-bold text-[#6d28d9]">
              {entryLabel(FAULT_LABEL, ticket.faultType, ar)}
            </span>
          ) : null}
          {ticket.issue}
        </p>
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        {ticket.total > 0 ? (
          <span
            className={ticket.due > 0 ? "font-bold text-[#b42318]" : "font-bold text-[#047857]"}
          >
            {ticket.due > 0 ? `${tx("متبقي", "Due")} ${money(ticket.due)}` : tx("مدفوع", "Paid")}
          </span>
        ) : ticket.estimate ? (
          <span className={MUTED}>
            {tx("تقدير", "Estimate")} {money(ticket.estimate)}
          </span>
        ) : null}
        {ticket.technicianName ? (
          <span className={cn("inline-flex items-center gap-1", MUTED)}>
            <UserRound className="size-3" />
            {ticket.technicianName}
          </span>
        ) : null}
      </div>
      <p className={cn("mt-1 text-[11.5px]", ticket.late ? "font-bold text-[#b42318]" : MUTED)}>
        {ticket.late ? <AlertTriangle className="me-1 inline size-3" /> : null}
        {ticket.status === "ready"
          ? `${tx("جاهز منذ", "Ready since")} ${dateTime(ticket.readyAt)}`
          : `${tx("موعد الجاهزية", "Promised")} ${dateTime(ticket.promisedAt)}`}
      </p>
      {canManage && NEXT[ticket.status] ? (
        <button
          type="button"
          disabled={busy === ticket.id}
          onClick={() => void advance(ticket)}
          className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1 rounded-[10px] bg-[#eff6ff] text-[12px] font-bold text-[#2563eb] hover:bg-[#dbeafe] disabled:opacity-60"
        >
          {NEXT[ticket.status] === "diagnosing"
            ? tx("بدء الفحص", "Start checking")
            : tx("جاهز للتسليم", "Mark ready")}
          <ArrowLeft className={cn("size-3.5", !ar && "rotate-180")} />
        </button>
      ) : null}
      {ticket.status === "diagnosing" || ticket.status === "awaiting_approval" ? (
        <Link
          href={ROUTES.repairTicket(ticket.id)}
          className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1 rounded-[10px] bg-[#f5f3ff] text-[12px] font-bold text-[#6d28d9] hover:bg-[#ede9fe]"
        >
          <Wrench className="size-3.5" />
          {ticket.status === "diagnosing"
            ? tx("السعر والموافقة", "Price and approval")
            : tx("سجّل رد العميل", "Record the reply")}
        </Link>
      ) : null}
      {ticket.status === "ready" ? (
        <Link
          href={ROUTES.repairTicket(ticket.id)}
          className="mt-2 inline-flex h-8 w-full items-center justify-center rounded-[10px] bg-[#2563eb] text-[12px] font-bold text-white hover:bg-[#1d4ed8]"
        >
          {tx("تسليم للعميل", "Hand over")}
        </Link>
      ) : null}
    </div>
  )

  const tabs: Array<[View, string]> = [
    ["open", tx("في المحل", "In the shop")],
    ["late", tx("متأخرة", "Late")],
    ["unclaimed", tx("جاهزة ولم تُستلم", "Unclaimed")],
    ["delivered", tx("تم تسليمها", "Collected")],
    ["all", tx("الكل", "All")],
  ]

  return (
    <RepairPage
      title={tx("صيانة الأجهزة", "Device repair")}
      subtitle={tx("كل جهاز من الاستلام حتى التسليم.", "Every device from intake to pickup.")}
      actions={
        canManage ? (
          <Link href={ROUTES.repairNew} className={PRIMARY}>
            <Plus className="size-4" />
            {tx("استلام جهاز", "Receive a device")}
          </Link>
        ) : null
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [tx("أجهزة في المحل", "In the shop"), String(stats.inShop), "text-[#0b1738]"],
          [
            tx("متأخرة", "Late"),
            String(stats.late),
            stats.late > 0 ? "text-[#b42318]" : "text-[#0b1738]",
          ],
          [
            tx("بانتظار موافقة العميل", "Awaiting approval"),
            String(stats.approval),
            stats.approval > 0 ? "text-[#b45309]" : "text-[#0b1738]",
          ],
          [tx("جاهزة بانتظار العميل", "Ready, waiting"), String(stats.ready), "text-[#047857]"],
        ].map(([label, value, tone]) => (
          <div key={label} className={cn(PANEL, "p-4")}>
            <p className={cn("text-[12px] font-semibold", MUTED)}>{label}</p>
            <p className={cn("mt-1 text-[20px] font-black", tone)}>{value}</p>
          </div>
        ))}
      </div>

      <div className={cn(PANEL, "flex flex-wrap items-center justify-between gap-3 p-3")}>
        <div className="flex flex-wrap gap-2">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={CHIP(view === key)}
              onClick={() => setView(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-80">
          <Search
            className={cn("pointer-events-none absolute inset-y-0 start-3 my-auto size-4", MUTED)}
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tx(
              "رقم الطلب أو الجوال أو الاسم أو الجهاز أو IMEI",
              "Ticket, mobile, name, device or IMEI"
            )}
            className={cn(FIELD, "ps-9")}
          />
        </div>
      </div>

      {tickets === null ? (
        <Loading />
      ) : view === "open" && !search.trim() ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {STAGES.map((stage) => {
            const list = tickets.filter((ticket) => ticket.status === stage)
            return (
              <div key={stage} className="flex flex-col gap-2 rounded-[18px] bg-[#f5f7fb] p-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <StatusBadge status={stage} />
                  <span className={cn("text-[12px] font-bold", MUTED)}>{list.length}</span>
                </div>
                {list.length === 0 ? (
                  <p className={cn("py-8 text-center text-[12px]", MUTED)}>
                    {tx("لا يوجد", "None")}
                  </p>
                ) : (
                  list.map((ticket) => <Card key={ticket.id} ticket={ticket} />)
                )}
              </div>
            )
          })}
        </div>
      ) : tickets.length === 0 ? (
        <p className={cn(PANEL, "p-10 text-center text-[13px]", MUTED)}>
          {view === "unclaimed"
            ? tx("لا توجد أجهزة جاهزة متأخرة الاستلام.", "No ready devices waiting too long.")
            : view === "late"
              ? tx("لا توجد أجهزة متأخرة.", "Nothing is late.")
              : tx("لا توجد طلبات صيانة.", "No repair tickets.")}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tickets.map((ticket) => (
            <div key={ticket.id} className="flex flex-col gap-1">
              <StatusBadge status={ticket.status} />
              <Card ticket={ticket} />
            </div>
          ))}
        </div>
      )}
    </RepairPage>
  )
}
