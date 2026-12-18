"use client"

import { useEffect, useState } from "react"
import QRCode from "qrcode"
import { createPortal } from "react-dom"

import { printThermalReceipt } from "@/lib/print-thermal-receipt"

import { LabelBarcode, readLabelPaper } from "@/features/products"
import { useWorkspace } from "@/features/workspace"

import type { RepairTicket } from "../services/repair.service"
import { deviceTitle, entryLabel, FAULT_LABEL, useTx } from "./shell"

const PRINT_ID = "repair-print"
const LABEL_ID = "repair-label-print"

// Prints a ticket's customer receipt on the receipt printer (72mm), or the sticker that goes on
// the device on the label printer -- the same paper size and margins as the product labels
// (Products → طباعة الملصقات), with the ticket number as a barcode to scan. Render `node` once.
export function useRepairPrinter(terms: string | null) {
  const { tx, ar, dateTime } = useTx()
  const { currentOrganization } = useWorkspace()
  const [job, setJob] = useState<{ ticket: RepairTicket; kind: "receipt" | "label" } | null>(null)
  const [qr, setQr] = useState<string | null>(null)

  useEffect(() => {
    if (!job) return
    if (job.kind === "label") {
      // The receipt's 72 mm page size would otherwise still apply.
      document.getElementById("thermal-receipt-page-size")?.remove()
      const timer = window.setTimeout(() => {
        window.print()
        setJob(null)
      }, 250)
      return () => window.clearTimeout(timer)
    }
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
                {ticket.faultType || ticket.issue ? (
                  <p>
                    {tx("المشكلة", "Problem")}:{" "}
                    {[
                      ticket.faultType ? entryLabel(FAULT_LABEL, ticket.faultType, ar) : "",
                      ticket.issue,
                    ]
                      .filter(Boolean)
                      .join(" - ")}
                  </p>
                ) : null}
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
            ) : null}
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

  const label =
    ticket && job?.kind === "label" && typeof document !== "undefined" ? (
      <DeviceLabel ticket={ticket} />
    ) : null

  return {
    print: (target: RepairTicket, kind: "receipt" | "label") => setJob({ ticket: target, kind }),
    node: (
      <>
        {job?.kind === "label" ? null : node}
        {label}
      </>
    ),
  }
}

// The sticker on the device: the ticket number (big, and as a barcode to scan), the device and
// its owner, the screen code when given, and the ready date -- sized like the product labels.
function DeviceLabel({ ticket }: { ticket: RepairTicket }) {
  const { ar } = useTx()
  const paper = readLabelPaper()
  const scale = Math.min(paper.height / 25, 1.45) * paper.textSize
  const pt = (value: number) => `${(value * scale).toFixed(2)}pt`
  const pad = paper.padding
  const line = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const
  const ready = ticket.promisedAt
    ? new Intl.DateTimeFormat(ar ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", {
        day: "numeric",
        month: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(ticket.promisedAt))
    : null
  return createPortal(
    <div id={LABEL_ID} dir="rtl">
      <div
        style={{
          width: `${paper.width}mm`,
          height: `${paper.height}mm`,
          padding: `${pad.top}mm ${pad.right}mm ${pad.bottom}mm ${pad.left}mm`,
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: `${0.35 * scale}mm`,
          overflow: "hidden",
          background: "#fff",
          color: "#000",
          lineHeight: 1.2,
          textAlign: "center",
        }}
      >
        <div dir="ltr" style={{ fontSize: pt(10), fontWeight: 900, letterSpacing: "0.02em" }}>
          {ticket.ticketNumber}
        </div>
        <LabelBarcode
          code={ticket.ticketNumber}
          heightMm={5 * Math.min(paper.height / 25, 1.45)}
          preferredWidthMm={Math.min(paper.width * 0.7, paper.width - pad.left - pad.right)}
          maxWidthMm={paper.width - 2}
        />
        <div style={{ ...line, fontSize: pt(6.5), fontWeight: 700 }}>
          {[deviceTitle(ticket, ar), ticket.customerName].filter(Boolean).join(" · ")}
        </div>
        <div style={{ ...line, fontSize: pt(6) }}>
          {ticket.customerPhone ? <span dir="ltr">{ticket.customerPhone}</span> : null}
          {ticket.passcode ? (
            <>
              {ticket.customerPhone ? " · " : ""}
              {ar ? "الرمز" : "Code"}: <span dir="ltr">{ticket.passcode}</span>
            </>
          ) : null}
          {ready ? (
            <>
              {ticket.customerPhone || ticket.passcode ? " · " : ""}
              {ar ? "جاهز" : "Ready"} {ready}
            </>
          ) : null}
        </div>
      </div>
      <style>{`
        #${LABEL_ID} { display: none; }
        @media print {
          @page { size: ${paper.width}mm ${paper.height}mm; margin: 0; }
          html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
          body > *:not(#${LABEL_ID}) { display: none !important; }
          #${LABEL_ID} { display: block !important; }
          #${LABEL_ID} * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
    </div>,
    document.body
  )
}
