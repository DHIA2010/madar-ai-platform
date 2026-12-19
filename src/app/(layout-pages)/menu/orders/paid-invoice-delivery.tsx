"use client"

// What happens to the invoice the moment a menu order is paid -- the cashier's own flow after a
// sale, so the staff meet nothing new:
//  - the business sends invoices from its own WhatsApp number by itself: the invoice goes to the
//    customer's mobile in the background, and the print preview opens straight away;
//  - otherwise Settings -> الكاشير -> طريقة تسليم الفاتورة decides: the print preview, the
//    customer's WhatsApp chat, or the choice between the two.

import { useEffect, useRef, useState } from "react"
import { useLocale } from "next-intl"
import QRCode from "qrcode"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import { AppError } from "@/lib/errors/app-error"
import { printA4Invoice, printThermalReceipt } from "@/lib/print-thermal-receipt"

import {
  toWhatsAppNumber,
  WhatsAppSendDialog,
} from "@/app/(layout-pages)/invoices/whatsapp-send-dialog"
import { A4InvoiceSheet } from "@/app/(layout-pages)/pos/A4InvoiceSheet"
import { ReceiptDeliveryDialog } from "@/app/(layout-pages)/pos/ReceiptDeliveryDialog"
import { ThermalInvoiceReceipt } from "@/app/(layout-pages)/pos/ThermalInvoiceReceipt"
import { posInvoicesService, type Invoice } from "@/features/pos/services/pos-invoices.service"
import { posPaymentMethodsService } from "@/features/pos/services/pos-payment-methods.service"
import {
  DEFAULT_POS_SETTINGS,
  posSettingsService,
  type PosSettings,
} from "@/features/pos/services/pos-settings.service"
import { whatsAppConnectionService } from "@/features/settings/services/whatsapp-connection.service"
import { useWorkspace } from "@/features/workspace"

const PRINT_ID = "menu-invoice-print"

export function PaidInvoiceDelivery({
  invoiceId,
  invoiceNumber,
  onDone,
}: {
  invoiceId: string
  invoiceNumber: string
  onDone: () => void
}) {
  const ar = useLocale() === "ar"
  const { currentOrganization } = useWorkspace()
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [settings, setSettings] = useState<PosSettings>(DEFAULT_POS_SETTINGS)
  const [methodNames, setMethodNames] = useState<Record<string, string>>({})
  const [asking, setAsking] = useState<"choice" | "whatsapp" | null>(null)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  // The preview opens once the receipt is really drawn (its QR code included).
  const print = (onA4: boolean) => {
    window.setTimeout(() => {
      if (onA4) printA4Invoice()
      else printThermalReceipt(PRINT_ID)
      // window.print() returns when the preview closes.
      done.current()
    }, 250)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [found, posSettings, methods, connection, plan] = await Promise.all([
        posInvoicesService.list({ search: invoiceNumber }).catch(() => [] as Invoice[]),
        posSettingsService.get().catch(() => DEFAULT_POS_SETTINGS),
        posPaymentMethodsService.list().catch(() => []),
        whatsAppConnectionService.get().catch(() => null),
        whatsAppConnectionService.plan().catch(() => null),
      ])
      const paid = found.find((entry) => entry.id === invoiceId)
      if (cancelled) return
      if (!paid) return done.current()
      const code = paid.qrCode
        ? await QRCode.toDataURL(paid.qrCode, { margin: 0, width: 180 }).catch(() => null)
        : null
      if (cancelled) return
      setSettings(posSettings)
      setMethodNames(Object.fromEntries(methods.map((method) => [method.code, method.name])))
      setQr(code)
      setInvoice(paid)

      const onA4 = posSettings.printFormat === "a4"
      const phone = paid.customerPhone
      const sendsItself =
        plan?.autoSend === true &&
        connection?.sendMode === "business" &&
        connection.connection?.status === "connected" &&
        !!phone &&
        !!toWhatsAppNumber(phone)
      if (sendsItself && phone) {
        posInvoicesService
          .sendInvoiceWhatsApp(paid.id, phone)
          .then(() =>
            toast.success(
              ar
                ? `أُرسلت الفاتورة ${paid.invoiceNumber} على واتساب إلى ${phone}`
                : `Invoice ${paid.invoiceNumber} sent on WhatsApp to ${phone}`
            )
          )
          .catch((error: unknown) =>
            toast.error(
              ar
                ? `لم تُرسل الفاتورة ${paid.invoiceNumber} على واتساب`
                : `Invoice ${paid.invoiceNumber} wasn't sent on WhatsApp`,
              { description: error instanceof AppError ? error.message : undefined }
            )
          )
        return print(onA4)
      }
      const delivery = posSettings.receiptDelivery ?? "print"
      if (delivery === "whatsapp") return setAsking("whatsapp")
      if (delivery === "both") return setAsking("choice")
      if (posSettings.autoPrintInvoice) return print(onA4)
      done.current()
    })()
    return () => {
      cancelled = true
    }
    // One paid invoice per mount (the parent keys this by the invoice).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId])

  if (!invoice) return null
  const onA4 = settings.printFormat === "a4"
  const titles = settings.showReceiptTitle ? settings.receiptTitleLines : null
  const descriptions = settings.showReceiptTitle ? settings.receiptDescriptionLines : null

  return (
    <>
      {asking === "choice" ? (
        <ReceiptDeliveryDialog
          invoice={invoice}
          onPrint={() => {
            setAsking(null)
            print(onA4)
          }}
          onClose={() => {
            setAsking(null)
            onDone()
          }}
        />
      ) : null}
      {asking === "whatsapp" ? (
        <WhatsAppSendDialog
          invoice={invoice}
          open
          onOpenChange={(open) => {
            if (open) return
            setAsking(null)
            onDone()
          }}
        />
      ) : null}
      {typeof document !== "undefined"
        ? createPortal(
            <div id={PRINT_ID} data-paper={onA4 ? "a4" : "thermal"} className="hidden print:block">
              {onA4 ? (
                <A4InvoiceSheet
                  invoice={invoice}
                  paymentMethodNames={methodNames}
                  qrDataUrl={qr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  receiptTitleLines={titles}
                  receiptDescriptionLines={descriptions}
                />
              ) : (
                <ThermalInvoiceReceipt
                  invoice={invoice}
                  paymentMethodNames={methodNames}
                  qrDataUrl={qr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  receiptTitleLines={titles}
                  receiptDescriptionLines={descriptions}
                />
              )}
            </div>,
            document.body
          )
        : null}
      <style>{`
        @media print {
          body > *:not(#${PRINT_ID}) { display: none !important; }
          html, body { background: #ffffff !important; }
          #${PRINT_ID}[data-paper="thermal"] { width: 72mm; }
          #${PRINT_ID}[data-paper="a4"] { width: 100%; }
        }
      `}</style>
    </>
  )
}
