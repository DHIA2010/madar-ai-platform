"use client"

// The same Simplified Tax Invoice as ThermalInvoiceReceipt, laid out on a full A4 page: seller
// and invoice details side by side, a proper items table, totals and the ZATCA QR. Same data,
// same wording (pos.thermalInvoiceReceipt), same live logo and receipt title -- only the paper
// differs. Printed with printA4Invoice (src/lib/print-thermal-receipt.ts).

import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import QRCode from "qrcode"

import type { Locale } from "@/i18n/locales"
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

const CELL = "border border-[#c7d2e0] px-2.5 py-2"

export function A4InvoiceSheet({
  invoice,
  paymentMethodNames,
  qrDataUrl: providedQrDataUrl,
  sellerLogoUrl,
  receiptTitleLines,
  receiptDescriptionLines,
}: A4InvoiceSheetProps) {
  const t = useTranslations("pos.thermalInvoiceReceipt")
  const locale = useLocale() as Locale
  const amount = new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const currency = locale === "ar" ? "ر.س" : "SAR"
  const dateTime = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-US",
    { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }
  )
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

  const details: Array<[string, string]> = [
    [t("invoiceTime"), dateTime.format(new Date(invoice.createdAt))],
    ...(invoice.orderNumber !== null
      ? [[t("orderNumber", { number: invoice.orderNumber }), ""] as [string, string]]
      : []),
    ...(invoice.salesPersonName
      ? [[t("salesPerson"), invoice.salesPersonName] as [string, string]]
      : []),
  ]
  const customer: Array<[string, string]> = [
    ...(invoice.customerName
      ? [[t("customerName"), invoice.customerName] as [string, string]]
      : []),
    ...(invoice.customerPhone
      ? [[t("customerPhone"), invoice.customerPhone] as [string, string]]
      : []),
    ...(invoice.customerVatNumber
      ? [[t("customerVatNumber"), invoice.customerVatNumber] as [string, string]]
      : []),
  ]
  const totals: Array<[string, string, boolean]> = [
    [t("totalItems"), String(invoice.items.length), false],
    [t("taxableAmount"), amount.format(invoice.subtotalAmount), false],
    [t("discount"), amount.format(invoice.discountAmount), false],
    [
      t("taxableAfterDiscount"),
      amount.format(invoice.subtotalAmount - invoice.discountAmount),
      false,
    ],
    [t("vat"), amount.format(invoice.taxAmount), false],
    [t("total"), `${amount.format(invoice.totalAmount)} ${currency}`, true],
  ]

  return (
    <div dir="rtl" className="a4-sheet w-full bg-white text-[12px] leading-[1.6] text-[#0d1b3e]">
      {(hasLineContent(receiptTitleLines) || hasLineContent(receiptDescriptionLines)) && (
        <div className="mb-4 text-center">
          {hasLineContent(receiptTitleLines) && (
            <NoteLines
              lines={receiptTitleLines ?? null}
              plainText={null}
              className="text-[16px] font-bold"
            />
          )}
          {hasLineContent(receiptDescriptionLines) && (
            <NoteLines
              lines={receiptDescriptionLines ?? null}
              plainText={null}
              className="mt-1 text-[11px] text-[#5b6b85]"
            />
          )}
        </div>
      )}

      {/* Seller on one side, the invoice's own title and number on the other. */}
      <div className="flex items-start justify-between gap-6 border-b-2 border-[#0d1b3e] pb-4">
        <div className="flex items-start gap-3">
          {sellerLogoUrl && (
            // A remote org-branding asset -- next/image adds nothing on a print-only render.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={sellerLogoUrl} alt="" className="h-16 max-w-[140px] object-contain" />
          )}
          <div>
            <div className="text-[18px] font-bold">
              {invoice.sellerName || t("sellerNameFallback")}
            </div>
            {invoice.sellerVatNumber && (
              <div className="text-[11.5px] text-[#5b6b85]">
                {t("vatNumber")}: {invoice.sellerVatNumber}
              </div>
            )}
            {invoice.sellerAddress && (
              <div className="text-[11.5px] text-[#5b6b85]">
                {t("storeAddress")}: {invoice.sellerAddress}
              </div>
            )}
          </div>
        </div>
        <div className="text-end">
          <div className="text-[20px] font-bold">{t("simplifiedTaxInvoice")}</div>
          <div className="mt-1 text-[13px] font-bold">
            {t("invoiceNumber", { number: invoice.invoiceNumber })}
          </div>
          {details.map(([label, value]) => (
            <div key={label} className="text-[11.5px] text-[#5b6b85]">
              {value ? `${label}: ${value}` : label}
            </div>
          ))}
        </div>
      </div>

      {customer.length > 0 && (
        <table className="mt-4 w-full border-collapse text-[11.5px]">
          <tbody>
            <tr>
              {customer.map(([label, value]) => (
                <td key={label} className={CELL}>
                  <span className="text-[#5b6b85]">{label}: </span>
                  <span className="font-semibold">{value}</span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      )}

      <table className="mt-4 w-full border-collapse text-[11.5px]">
        <thead>
          <tr className="bg-[#f2f5fa] text-[#334155]">
            <th className={`${CELL} w-[5%] text-center`}>#</th>
            <th className={`${CELL} text-start`}>{t("columns.name")}</th>
            <th className={`${CELL} w-[10%] text-center`}>{t("columns.quantity")}</th>
            <th className={`${CELL} w-[14%] text-center`}>{t("columns.price")}</th>
            <th className={`${CELL} w-[16%] text-center`}>{t("columns.vat")}</th>
            <th className={`${CELL} w-[18%] text-center`}>{t("columns.totalWithTax")}</th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((item, index) => (
            <tr key={index} className="break-inside-avoid">
              <td className={`${CELL} text-center`}>{index + 1}</td>
              <td className={`${CELL} text-start`}>
                {item.productName}
                {item.promotionName ? (
                  <span className="block text-[10px] text-[#5b6b85]">
                    {t("promotion", { name: item.promotionName })}
                  </span>
                ) : null}
              </td>
              <td className={`${CELL} text-center`}>{item.quantity}</td>
              {/* The line's own net unit price, as on the thermal receipt. */}
              <td className={`${CELL} text-center`}>
                {amount.format(item.quantity > 0 ? item.netAmount / item.quantity : 0)}
              </td>
              <td className={`${CELL} text-center`}>{amount.format(item.taxAmount)}</td>
              <td className={`${CELL} text-center font-semibold`}>
                {amount.format(item.netAmount + item.taxAmount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* QR and payments on one side, the totals on the other. */}
      <div className="mt-4 flex items-start justify-between gap-6 break-inside-avoid">
        <div className="flex flex-col items-start gap-3">
          {qrDataUrl ? (
            // A locally-generated data: URI -- next/image cannot optimize one.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qrDataUrl} alt={t("qrAlt")} className="size-[120px]" />
          ) : (
            <div className="max-w-[220px] rounded-md border border-[#f0c36d] bg-[#fff8e8] px-2 py-2 text-[10.5px] text-[#8a6116]">
              {t("qrFailed")}
            </div>
          )}
          {invoice.payments.length > 0 && (
            <div className="text-[11.5px]">
              {invoice.payments.map((payment, index) => (
                <div key={index}>
                  <span className="text-[#5b6b85]">
                    {paymentMethodNames[payment.paymentMethodCode] ?? payment.paymentMethodCode}
                    :{" "}
                  </span>
                  <span className="font-semibold">
                    {amount.format(payment.amount)} {currency}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <table className="w-[48%] border-collapse text-[11.5px]">
          <tbody>
            {totals.map(([label, value, strong]) => (
              <tr key={label} className={strong ? "bg-[#f2f5fa] text-[14px] font-bold" : ""}>
                <td className={`${CELL} ${strong ? "" : "text-[#5b6b85]"}`}>{label}</td>
                <td className={`${CELL} text-end`}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <NoteLines
        lines={invoice.notesLines}
        plainText={invoice.notes}
        className="mt-4 text-[11px] leading-[1.6] text-[#5b6b85]"
      />
    </div>
  )
}
