"use client"

// The orders board, with what the cashier does after a sale done here too: a paid order's
// invoice goes to the customer's WhatsApp or opens in the print preview.

import { useState } from "react"

import { MenuOrdersPage } from "@/features/menu"

import { PaidInvoiceDelivery } from "./paid-invoice-delivery"

export function MenuOrdersWithInvoice() {
  const [paid, setPaid] = useState<{ id: string; number: string } | null>(null)
  return (
    <>
      <MenuOrdersPage
        onInvoiced={(order) => {
          if (order.invoiceId && order.invoiceNumber) {
            setPaid({ id: order.invoiceId, number: order.invoiceNumber })
          }
        }}
      />
      {paid ? (
        <PaidInvoiceDelivery
          key={paid.id}
          invoiceId={paid.id}
          invoiceNumber={paid.number}
          onDone={() => setPaid(null)}
        />
      ) : null}
    </>
  )
}
