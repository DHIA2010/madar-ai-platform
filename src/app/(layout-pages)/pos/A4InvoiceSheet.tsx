"use client"

// The cashier's sale as a full A4 Simplified Tax Invoice, in the same look as the B2B invoice
// paper (src/features/invoicing/components/document-paper.tsx): seller and title header, seller /
// customer / details cards, a navy items table with Arabic + English labels, totals with a dark
// grand-total row, the ZATCA QR and a footer. Same data as ThermalInvoiceReceipt; printed with
// printA4Invoice (src/lib/print-thermal-receipt.ts).

import { useEffect, useState } from "react"
import QRCode from "qrcode"

import type { Invoice } from "@/features/pos/services/pos-invoices.service"
import type { NoteLine } from "@/features/pos/services/pos-saved-notes.service"
import { NoteLines } from "@/features/pos/components/NoteLines"

function hasLineContent(lines: NoteLine[] | null | undefined): boolean {
  return Boolean(lines?.some((line) => line.text.trim().length > 0))
}

interface A4InvoiceSheetProps {
  invoice: Invoice
  paymentMethodNames: Record<string, string>
  qrDataUrl?: string | null
  sellerLogoUrl?: string | null
  receiptTitleLines?: NoteLine[] | null
  receiptDescriptionLines?: NoteLine[] | null
}

const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateTime = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
})

// An Arabic label with its English beside it, smaller and grey.
function Bi({ ar, en, className }: { ar: string; en: string; className?: string }) {
  return (
    <span className={className}>
      {ar}
      <span className="mx-1.5 text-[0.82em] font-normal text-[#7a8699]" dir="ltr">
        {en}
      </span>
    </span>
  )
}

function PartyCard({
  title,
  name,
  rows,
}: {
  title: [string, string]
  name: string
  rows: Array<[string, string | null | undefined]>
}) {
  return (
    <div className="rounded-[10px] border border-[#dfe4ec] p-3">
      <p className="text-[10px] font-bold text-[#4f46e5]">
        {title[0]}
        <span className="mx-1.5 font-normal text-[#7a8699]" dir="ltr">
          {title[1]}
        </span>
      </p>
      <p className="mt-1 text-[13px] leading-5 font-extrabold text-[#0b1738]">{name}</p>
      <dl className="mt-1.5 space-y-0.5 text-[10.5px] leading-[1.55] text-[#28344a]">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="flex gap-1.5">
              <dt className="shrink-0 text-[#7a8699]">{label}:</dt>
              <dd className="min-w-0 break-words" dir="auto">
                {value}
              </dd>
            </div>
          ))}
      </dl>
    </div>
  )
}

export function A4InvoiceSheet({
  invoice,
  paymentMethodNames,
  qrDataUrl: providedQrDataUrl,
  sellerLogoUrl,
  receiptTitleLines,
  receiptDescriptionLines,
}: A4InvoiceSheetProps) {
  const [generatedQrDataUrl, setGeneratedQrDataUrl] = useState<string | null>(null)

  useEffect(() => {
    if (providedQrDataUrl !== undefined) return
    if (!invoice.qrCode) return
    let cancelled = false
    QRCode.toDataURL(invoice.qrCode, { margin: 0, width: 240 })
      .then((url) => {
        if (!cancelled) setGeneratedQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setGeneratedQrDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [invoice.qrCode, providedQrDataUrl])

  const qrDataUrl = providedQrDataUrl !== undefined ? providedQrDataUrl : generatedQrDataUrl
  const sellerName = invoice.sellerName || "المنشأة"
  const taxable = invoice.subtotalAmount - invoice.discountAmount
  const ratePercent = taxable > 0 ? Math.round((invoice.taxAmount / taxable) * 100) : 15
  const payments = invoice.payments
    .map((payment) => paymentMethodNames[payment.paymentMethodCode] ?? payment.paymentMethodCode)
    .join("، ")

  const details: Array<[[string, string], string]> = [
    [["الرقم", "No."], invoice.invoiceNumber],
    [["تاريخ الإصدار", "Issue Date"], dateTime.format(new Date(invoice.createdAt))],
    ...(payments
      ? [[["طريقة الدفع", "Payment Method"], payments] as [[string, string], string]]
      : []),
    ...(invoice.orderNumber !== null
      ? [[["رقم الطلب", "Order No."], String(invoice.orderNumber)] as [[string, string], string]]
      : []),
    ...(invoice.salesPersonName
      ? [[["البائع", "Sales Person"], invoice.salesPersonName] as [[string, string], string]]
      : []),
  ]

  const columns: Array<{ ar: string; en: string; className: string }> = [
    { ar: "#", en: "", className: "w-[4%] text-center" },
    { ar: "البيان", en: "Description", className: "text-right" },
    { ar: "الكمية", en: "Qty", className: "w-[8%] text-center" },
    { ar: "سعر الوحدة", en: "Unit Price", className: "w-[13%] text-center" },
    { ar: "الخاضع للضريبة", en: "Taxable", className: "w-[14%] text-center" },
    { ar: "الضريبة", en: "VAT", className: "w-[11%] text-center" },
    { ar: "الإجمالي", en: "Total", className: "w-[13%] text-center" },
  ]

  return (
    <div dir="rtl" className="a4-sheet relative w-full bg-white text-[11px] text-[#0b1738]">
      {(hasLineContent(receiptTitleLines) || hasLineContent(receiptDescriptionLines)) && (
        <div className="mb-3 text-center">
          {hasLineContent(receiptTitleLines) && (
            <NoteLines
              lines={receiptTitleLines ?? null}
              plainText={null}
              className="text-[14px] font-bold"
            />
          )}
          {hasLineContent(receiptDescriptionLines) && (
            <NoteLines
              lines={receiptDescriptionLines ?? null}
              plainText={null}
              className="mt-0.5 text-[10.5px] text-[#5b6b85]"
            />
          )}
        </div>
      )}

      <header className="flex items-start justify-between gap-6 border-b-2 border-[#0b1738] pb-4">
        <div className="flex min-w-0 items-start gap-3">
          {sellerLogoUrl ? (
            // A remote org-branding asset -- next/image adds nothing on a print-only render.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={sellerLogoUrl}
              alt=""
              className="size-[58px] shrink-0 rounded-[10px] object-contain"
            />
          ) : null}
          <div className="min-w-0">
            <p className="text-[17px] leading-6 font-extrabold">{sellerName}</p>
            {invoice.sellerVatNumber ? (
              <p className="mt-0.5 text-[10.5px] text-[#4a586f]">
                الرقم الضريبي · VAT No. {invoice.sellerVatNumber}
              </p>
            ) : null}
            {invoice.sellerAddress ? (
              <p className="text-[10.5px] text-[#4a586f]">{invoice.sellerAddress}</p>
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-end">
          <p className="text-[20px] leading-7 font-black">فاتورة ضريبية مبسطة</p>
          <p className="text-[11px] font-semibold tracking-wide text-[#4f46e5]" dir="ltr">
            SIMPLIFIED TAX INVOICE
          </p>
        </div>
      </header>

      <section className="mt-4 grid grid-cols-[1fr_1fr_auto] gap-3">
        <PartyCard
          title={["البائع", "Seller"]}
          name={sellerName}
          rows={[
            ["الرقم الضريبي", invoice.sellerVatNumber],
            ["العنوان", invoice.sellerAddress],
          ]}
        />
        <PartyCard
          title={["العميل", "Customer"]}
          name={invoice.customerName || "عميل نقدي"}
          rows={[
            ["الهاتف", invoice.customerPhone],
            ["الرقم الضريبي", invoice.customerVatNumber],
          ]}
        />
        <dl className="max-w-[210px] min-w-[160px] space-y-1 rounded-[10px] bg-[#f6f7fb] p-3 text-[10.5px]">
          {details.map(([[ar, en], value]) => (
            <div key={en}>
              <dt className="text-[9.5px] text-[#7a8699]">
                {ar}
                <span className="mx-1.5" dir="ltr">
                  {en}
                </span>
              </dt>
              <dd className="font-bold break-words text-[#0b1738]" dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <table className="mt-4 w-full border-collapse text-[10.5px]">
        <thead>
          <tr className="bg-[#0b1738] text-white">
            {columns.map((column, index) => (
              <th
                key={column.ar}
                className={`px-1.5 py-2 font-bold ${column.className} ${
                  index === 0 ? "rounded-s-[8px]" : ""
                } ${index === columns.length - 1 ? "rounded-e-[8px]" : ""}`}
              >
                {column.ar}
                {column.en ? (
                  <span className="block text-[8px] font-normal opacity-75">{column.en}</span>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((item, index) => {
            const lineRate =
              item.netAmount > 0 ? Math.round((item.taxAmount / item.netAmount) * 100) : 0
            return (
              <tr key={index} className="break-inside-avoid border-b border-[#eef1f6] align-top">
                <td className="px-1.5 py-2 text-center text-[#7a8699]">{index + 1}</td>
                <td className="px-1.5 py-2">
                  <p className="font-bold">{item.productName}</p>
                  {item.promotionName ? (
                    <p className="mt-0.5 text-[9.5px] text-[#5b6b85]">عرض: {item.promotionName}</p>
                  ) : null}
                </td>
                <td className="px-1.5 py-2 text-center tabular-nums">{item.quantity}</td>
                {/* The line's own net unit price, as on the thermal receipt. */}
                <td className="px-1.5 py-2 text-center tabular-nums">
                  {money.format(item.quantity > 0 ? item.netAmount / item.quantity : 0)}
                </td>
                <td className="px-1.5 py-2 text-center tabular-nums">
                  {money.format(item.netAmount)}
                </td>
                <td className="px-1.5 py-2 text-center tabular-nums">
                  {money.format(item.taxAmount)}
                  <span className="block text-[8.5px] text-[#7a8699]">{lineRate}%</span>
                </td>
                <td className="px-1.5 py-2 text-center font-bold tabular-nums">
                  {money.format(item.netAmount + item.taxAmount)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <section className="mt-4 flex break-inside-avoid items-start justify-between gap-6">
        <div className="min-w-0 flex-1">
          {qrDataUrl ? (
            <div className="flex items-center gap-3">
              {/* A locally-generated data: URI -- next/image cannot optimize one. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="ZATCA QR" className="size-[104px]" />
              <p className="max-w-[170px] text-[9.5px] leading-[1.6] text-[#4a586f]">
                رمز الاستجابة السريعة للتحقق من الفاتورة لدى هيئة الزكاة والضريبة والجمارك
                <span className="block text-right text-[#7a8699]" dir="ltr">
                  ZATCA verification QR
                </span>
              </p>
            </div>
          ) : null}
          {invoice.notes || invoice.notesLines?.length ? (
            <div className="mt-3">
              <p className="text-[10px] font-bold text-[#4f46e5]">
                ملاحظات
                <span className="mx-1.5 font-normal text-[#7a8699]" dir="ltr">
                  Notes
                </span>
              </p>
              <NoteLines
                lines={invoice.notesLines}
                plainText={invoice.notes}
                className="text-[10.5px] leading-[1.7] text-[#28344a]"
              />
            </div>
          ) : null}
        </div>

        <dl className="w-[300px] shrink-0 text-[11px]">
          {[
            ...(invoice.discountAmount > 0
              ? [
                  { label: "الإجمالي قبل الخصم · Subtotal", value: invoice.subtotalAmount },
                  { label: "الخصم · Discount", value: -invoice.discountAmount },
                ]
              : []),
            { label: "الإجمالي الخاضع للضريبة · Total Taxable Amount", value: taxable },
            {
              label: `ضريبة القيمة المضافة ${ratePercent}% · VAT`,
              value: invoice.taxAmount,
            },
          ].map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3 border-b border-[#eef1f6] py-1.5"
            >
              <dt className="text-[#4a586f]">{row.label}</dt>
              <dd className="font-bold tabular-nums">{money.format(row.value)}</dd>
            </div>
          ))}
          <div className="mt-1 flex items-center justify-between gap-3 rounded-[8px] bg-[#0b1738] px-3 py-2 text-white">
            <dt className="text-[11.5px] font-bold">
              <Bi
                ar="الإجمالي شامل الضريبة"
                en="Total incl. VAT"
                className="[&>span]:text-white/75"
              />
            </dt>
            <dd className="text-[13.5px] font-black tabular-nums">
              {money.format(invoice.totalAmount)}{" "}
              <span className="text-[9.5px] font-normal">ر.س</span>
            </dd>
          </div>
          {invoice.payments.length > 1 ? (
            <div className="mt-2 space-y-0.5 text-[10.5px]">
              {invoice.payments.map((payment, index) => (
                <div key={index} className="flex items-center justify-between gap-3">
                  <dt className="text-[#4a586f]">
                    {paymentMethodNames[payment.paymentMethodCode] ?? payment.paymentMethodCode}
                  </dt>
                  <dd className="font-bold tabular-nums">{money.format(payment.amount)}</dd>
                </div>
              ))}
            </div>
          ) : null}
        </dl>
      </section>

      <footer className="mt-6 border-t border-[#eef1f6] pt-2 text-center text-[9.5px] text-[#7a8699]">
        {sellerName}
      </footer>
    </div>
  )
}
