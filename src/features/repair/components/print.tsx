"use client"

import { useEffect, useState } from "react"
import QRCode from "qrcode"
import { createPortal } from "react-dom"

import { printThermalReceipt } from "@/lib/print-thermal-receipt"

import { useWorkspace } from "@/features/workspace"

import type { RepairTicket } from "../services/repair.service"
import { deviceTitle, FAULT_LABEL, useTx } from "./shell"

const PRINT_ID = "repair-print"

// Prints a ticket's customer receipt or the label stuck on the device, on the receipt printer
// (72mm). Render `node` once on the screen.
export function useRepairPrinter(terms: string | null) {
  const { tx, ar, dateTime } = useTx()
  const { currentOrganization } = useWorkspace()
  const [job, setJob] = useState<{ ticket: RepairTicket; kind: "receipt" | "label" } | null>(null)
  const [qr, setQr] = useState<string | null>(null)

  useEffect(() => {
    if (!job) return
    let active = true
    void QRCode.toDataURL(job.ticket.ticketNumber, { margin: 0, width: 160 })
      .catch(() => null)
      .then((url) => {
        if (!active) return
        setQr(url)
        window.setTimeout(() => {
          printThermalReceipt(PRINT_ID)
          setJob(null)
        }, 150)
      })
    return () => {
      active = false
    }
  }, [job])

  const ticket = job?.ticket
  const business = currentOrganization?.name ?? ""
  const money = (value: number) => value.toFixed(2)

  const node =
    ticket && typeof document !== "undefined" ? (
      <>
        {createPortal(
          <div id={PRINT_ID} className="thermal-print hidden print:block" dir="rtl">
            {job?.kind === "receipt" ? (
              <div className="w-full p-2 text-[12px] text-black">
                <p className="text-center text-[15px] font-bold">{business}</p>
                <p className="text-center text-[13px] font-bold">
                  {tx("إيصال استلام جهاز للصيانة", "Repair intake receipt")}
                </p>
                <p className="mt-1 text-center text-[22px] font-black">{ticket.ticketNumber}</p>
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the ticket number as a QR
                  <img src={qr} alt="" className="mx-auto my-1 size-24" />
                ) : null}
                <p>
                  {tx("العميل", "Customer")}: {ticket.customerName ?? "—"}{" "}
                  {ticket.customerPhone ?? ""}
                </p>
                <p>
                  {tx("الاستلام", "Received")}: {dateTime(ticket.createdAt)}
                </p>
                <p className="font-bold">
                  {tx("الجاهزية المتوقعة", "Expected ready")}: {dateTime(ticket.promisedAt)}
                </p>
                <div className="my-1 border-t border-dashed border-black" />
                <p className="font-bold">{deviceTitle(ticket, ar)}</p>
                {ticket.serialNumber ? (
                  <p>
                    {tx("الرقم التسلسلي", "Serial")}: <span dir="ltr">{ticket.serialNumber}</span>
                  </p>
                ) : null}
                {ticket.color ? (
                  <p>
                    {tx("اللون", "Colour")}: {ticket.color}
                  </p>
                ) : null}
                <p>
                  {tx("المشكلة", "Problem")}:{" "}
                  {ticket.faultType
                    ? `${ar ? FAULT_LABEL[ticket.faultType]?.ar : FAULT_LABEL[ticket.faultType]?.en} - `
                    : ""}
                  {ticket.issue}
                </p>
                <p>
                  {tx("الملحقات", "Accessories")}:{" "}
                  {ticket.accessories.length
                    ? ticket.accessories.join("، ")
                    : tx("لا يوجد", "None")}
                </p>
                {ticket.deviceCondition ? (
                  <p>
                    {tx("حالة الجهاز", "Condition")}: {ticket.deviceCondition}
                  </p>
                ) : null}
                <div className="my-1 border-t border-dashed border-black" />
                {ticket.estimate !== null ? (
                  <div className="flex justify-between">
                    <span>{tx("السعر التقديري", "Estimate")}</span>
                    <span>{money(ticket.estimate)}</span>
                  </div>
                ) : null}
                {ticket.total > 0 ? (
                  <div className="flex justify-between font-bold">
                    <span>{tx("تكلفة الإصلاح", "Repair cost")}</span>
                    <span>{money(ticket.total)}</span>
                  </div>
                ) : null}
                {ticket.depositAmount > 0 ? (
                  <div className="flex justify-between">
                    <span>{tx("عربون مدفوع", "Deposit paid")}</span>
                    <span>{money(ticket.depositAmount)}</span>
                  </div>
                ) : null}
                <p className="mt-2 text-[11px]">
                  {terms ||
                    tx(
                      "السعر النهائي بعد الفحص وبموافقتك. يُرجى الاحتفاظ بنسخة من بياناتك قبل الصيانة.",
                      "The final price comes after checking, with your approval. Back up your data."
                    )}
                </p>
                <p className="mt-1 text-center text-[11px]">
                  {tx(
                    "يُرجى إحضار هذا الإيصال عند الاستلام. هذا ليس فاتورة ضريبية.",
                    "Bring this receipt when collecting. Not a tax invoice."
                  )}
                </p>
                <div className="mt-4 flex justify-between text-[11px]">
                  <span>{tx("توقيع العميل", "Customer signature")}: ________</span>
                </div>
              </div>
            ) : (
              <div className="w-full p-2 text-[12px] text-black">
                <div className="flex items-center justify-between">
                  <span className="text-[18px] font-black">{ticket.ticketNumber}</span>
                  {qr ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the ticket number as a QR
                    <img src={qr} alt="" className="size-14" />
                  ) : null}
                </div>
                <p className="font-bold">{deviceTitle(ticket, ar)}</p>
                <p>
                  {ticket.customerName ?? ""} {ticket.customerPhone ?? ""}
                </p>
                <p className="line-clamp-2">{ticket.issue}</p>
                {ticket.passcode ? (
                  <p>
                    {tx("الرمز", "Code")}: <span dir="ltr">{ticket.passcode}</span>
                  </p>
                ) : null}
                <p>
                  {tx("جاهز", "Ready")}: {dateTime(ticket.promisedAt)}
                </p>
              </div>
            )}
          </div>,
          document.body
        )}
        <style>{`
          @media print {
            body > *:not(#${PRINT_ID}) { display: none !important; }
            #${PRINT_ID} { width: 72mm; }
          }
        `}</style>
      </>
    ) : null

  return {
    print: (target: RepairTicket, kind: "receipt" | "label") => setJob({ ticket: target, kind }),
    node,
  }
}
