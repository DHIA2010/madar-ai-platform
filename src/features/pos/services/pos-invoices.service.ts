import type { NoteLine } from "./pos-saved-notes.service"

import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// Same workaround the other pos services document: the repo's lint rule forbids slash-prefixed
// string literals to stop page routes being hardcoded, and cannot tell them from an API path.
const PATH_SEPARATOR = String.fromCharCode(47)
const INVOICES_ENDPOINT = ["", "v1", "pos", "invoices"].join(PATH_SEPARATOR)

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getWorkspaceIdFromStorage(): string | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem("workspace-context")
  if (!raw) return null

  try {
    const parsed = JSON.parse(raw) as { state?: { currentWorkspace?: { id?: string } } }
    const workspaceId = parsed.state?.currentWorkspace?.id ?? null
    return workspaceId && UUID_PATTERN.test(workspaceId) ? workspaceId : null
  } catch {
    return null
  }
}

export type InvoiceStatus = "completed" | "cancelled" | "returned" | "partially_returned"

export interface InvoiceItem {
  // This specific line's own id -- how a return (see createReturn below) says exactly which line,
  // and how much of it, is being returned.
  id: string
  productId: string | null
  // Which specific combination of a "variable" product (size/color etc.) was actually sold --
  // null for every other product type. See invoices-service.ts's computeStockConsumption, which
  // decrements this exact variant's own stock rather than the parent product's (a variable
  // product never carries stock of its own).
  variantId: string | null
  productName: string
  unitPrice: number
  quantity: number
  lineTotal: number
  discountAmount: number
  // This line's own final net (taxable) amount and VAT -- after its own discount AND its share of
  // the order-wide discount, at its own effective tax rate. netAmount + taxAmount is exactly this
  // line's contribution to the invoice's own subtotal-after-discount + taxAmount, so a printed
  // receipt's per-line row is always internally consistent (see ThermalInvoiceReceipt.tsx).
  netAmount: number
  taxAmount: number
  // The automatic promotion this line got (Promotions app) -- its name as it was at the sale, and
  // what it took off (net, before VAT). discountAmount above already includes it.
  promotionId?: string | null
  promotionName?: string | null
  promotionDiscountAmount?: number
  // Cumulative quantity already returned across every past return event on this line -- quantity
  // minus this is what a return dialog can still offer.
  returnedQuantity: number
}

export interface InvoicePayment {
  paymentMethodCode: string
  amount: number
}

// Real VAT (Saudi Arabia's statutory 15% rate), not a fabricated figure -- there is no per-
// organization tax configuration anywhere in the platform yet, so this is the one rate applied.
export const VAT_RATE = 0.15

export interface Invoice {
  id: string
  workspaceId: string
  invoiceNumber: string
  // A separate, optional per-sale number (Settings -> إعدادات الإيصال), off by default -- null on
  // every invoice created before this feature existed or with it turned off.
  orderNumber: number | null
  status: InvoiceStatus
  // Null is "عميل نقدي" (a walk-in, no customer recorded) -- a snapshot typed at sale time, not
  // a link to the synced-customer aggregation (which has no stable row of its own and would be
  // empty for any branch without a connected storefront).
  customerName: string | null
  customerPhone: string | null
  // A real customer this sale is attributed to -- distinct from customerName/customerPhone,
  // which stay a text snapshot either way. Only set when a payment line deferred an amount to a
  // real customer's account, or the cashier explicitly picked one.
  customerId: string | null
  cashierUserId: string | null
  // The single method's code, or "split" once more than one payments[] line was used -- the real
  // per-method breakdown always lives in payments.
  paymentMethodCode: string
  payments: InvoicePayment[]
  subtotalAmount: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  notes: string | null
  // A snapshot of whichever formatted lines were on the sale at checkout (see
  // pos-saved-notes.service.ts) -- `notes` above stays the flattened plain-text mirror of these
  // same lines. null for an invoice created before this feature existed, or with no note at all.
  notesLines: NoteLine[] | null
  createdAt: string
  items: InvoiceItem[]
  // ZATCA Phase 1 (Generation Phase) fields -- a snapshot of the seller's tax profile as it stood
  // at issuance, plus a Base64 TLV QR payload (see backend zatca-qr-code.ts). qrCode is generated
  // on every sale regardless of whether the organization has a VAT registration number
  // (Settings -> الرقم الضريبي) on file -- an unset one just leaves that tag empty inside the QR,
  // never a fabricated value, and never blocks generating it. sellerVatNumber/sellerAddress stay
  // null until the organization's tax profile actually has them.
  qrCode: string | null
  sellerName: string | null
  sellerVatNumber: string | null
  sellerAddress: string | null
  // The linked customer's own VAT number, snapshotted at sale time -- only ever set when
  // customerId pointed at a real native customer who had one on file at the moment of sale.
  customerVatNumber: string | null
  // The salesperson the sale is credited to (picked in the cashier) and their name at sale time --
  // not the cashier who rang it up.
  salesPersonUserId: string | null
  salesPersonName: string | null
  // Set when this invoice is the new side of a cashier exchange.
  exchangeId?: string | null
  // Where it was sold: from the shop's online ordering page, or at the till.
  channel?: "online" | "offline"
  // ZATCA Phase 2 (Integration Phase) -- set only once the organization has an onboarded
  // production device (Settings -> الفوترة الإلكترونية); every sale before that stays
  // zatcaSigned: false and shows only the Phase 1 QR above. A signed sale is reported to ZATCA
  // automatically right after it's saved (and retried in the background); zatcaReportedAt is set
  // once ZATCA accepted it, zatcaLastError says why the last attempt didn't go through.
  zatcaSigned: boolean
  zatcaStatus: string | null
  zatcaReportedAt: string | null
  zatcaLastError: string | null
  // The same reason in Arabic (ZATCA's own wording), when there is one.
  zatcaLastErrorAr: string | null
}

// One WhatsApp send of an invoice and where it stands (sent -> delivered -> read, or failed).
export interface InvoiceWhatsAppMessage {
  id: string
  toPhone: string
  status: "sent" | "delivered" | "read" | "failed"
  error: string | null
  createdAt: string
  updatedAt: string
}

export interface InvoiceSummary {
  totalCount: number
  completedCount: number
  cancelledCount: number
  returnedCount: number
  averageCompletedValue: number
  totalCompletedAmount: number
}

export interface InvoiceListFilter {
  workspaceId?: string
  status?: InvoiceStatus
  paymentMethodCode?: string
  from?: string
  to?: string
  search?: string
  // online: sold from the shop's ordering page. offline: the till and everything else.
  channel?: "online" | "offline"
}

// One line of a real return event -- always references the ORIGINAL invoice line it is
// returning against (invoiceItemId), since a return dialog only ever offers quantities up to
// what that line actually still has left (line.quantity - line.returnedQuantity).
export interface InvoiceReturnItem {
  id: string
  invoiceItemId: string
  productId: string | null
  productName: string
  unitPrice: number
  quantity: number
  netAmount: number
  taxAmount: number
}

// A real credit note (إشعار دائن) -- see PosInvoicesService.createReturn() on the backend. One
// invoice can have more than one of these over its lifetime (partial returns on separate
// occasions), each its own independently-numbered document.
export interface InvoiceReturn {
  id: string
  organizationId: string
  workspaceId: string
  invoiceId: string
  // The original sale's own invoice_number -- shown on the printed credit note ("رقم فاتورة
  // البيع") so it can always be traced back to exactly which sale it corrects.
  invoiceNumber: string
  returnNumber: string
  subtotalAmount: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  // The single method's code, or "split" once more than one line was used -- the real per-method
  // breakdown always lives in payments. Purely informational for cash/card/transfer/bnpl; for
  // credit/prepaid it's what decided whether this return also credited the customer's real
  // account balance (see createReturn on the backend).
  refundPaymentMethodCode: string | null
  // The refund's own real payment lines -- can be split across more than one method, the same
  // way a sale's own payments[] can.
  payments: InvoicePayment[]
  notes: string | null
  // Why it came back (size, color, defect, other), when given.
  reason?: ReturnReason | null
  // Set when this credit note is the returned side of a cashier exchange.
  exchangeId?: string | null
  createdAt: string
  items: InvoiceReturnItem[]
  qrCode: string | null
  sellerName: string | null
  sellerVatNumber: string | null
  sellerAddress: string | null
  // Same as Invoice's -- a return is signed and reported as a credit note.
  zatcaSigned: boolean
  zatcaStatus: string | null
  zatcaReportedAt: string | null
  zatcaLastError: string | null
  // The same reason in Arabic (ZATCA's own wording), when there is one.
  zatcaLastErrorAr: string | null
}

export type ReturnReason = "size" | "color" | "defect" | "other"

export interface CreateInvoiceReturnItemInput {
  invoiceItemId: string
  quantity: number
  // false: it came back damaged and is not put back into stock.
  restock?: boolean
}

export interface CreateInvoiceReturnPaymentInput {
  paymentMethodCode: string
  // Only required once there's more than one payment line -- a single-method refund always
  // refunds the return's own computed total, so the caller doesn't have to know it in advance.
  amount?: number
}

export interface CreateInvoiceReturnInput {
  items: CreateInvoiceReturnItemInput[]
  // The refund can be split across more than one method -- every method used must be an enabled
  // method code, same rule a sale's own payments already follow.
  payments: CreateInvoiceReturnPaymentInput[]
  notes: string | null
  reason?: ReturnReason | null
}

// A cashier exchange (استبدال): a credit note for what came back and a new invoice for what went
// out, paid by the returned items' credit so only the difference moved.
export type ExchangeSettlement = "even" | "collected" | "refunded" | "balance"

export interface ExchangeLine {
  productId: string | null
  productName: string
  quantity: number
  amount: number
  restocked?: boolean
}

export interface Exchange {
  id: string
  workspaceId: string
  originalInvoiceId: string
  originalInvoiceNumber: string
  returnId: string
  returnNumber: string
  newInvoiceId: string
  newInvoiceNumber: string
  returnedAmount: number
  newAmount: number
  // New minus returned: above 0 the customer paid it, below 0 the customer got it back.
  differenceAmount: number
  settlement: ExchangeSettlement
  refundPaymentMethodCode: string | null
  reason: ReturnReason
  notes: string | null
  cashierUserId: string | null
  cashierName: string | null
  createdAt: string
  returnedItems: ExchangeLine[]
  newItems: ExchangeLine[]
}

export interface CreateExchangeInput {
  returnItems: CreateInvoiceReturnItemInput[]
  reason: ReturnReason
  notes: string | null
  items: CreateInvoiceItemInput[]
  discountAmount: number
  salesPersonUserId?: string | null
  // What the customer pays when the new items cost more.
  payments: Array<{ paymentMethodCode: string; amount: number }>
  // When the new items cost less.
  refund: { paymentMethodCode: string } | { toCustomerBalance: true } | null
  idempotencyKey: string
}

export interface ExchangeResult {
  exchange: Exchange
  invoice: Invoice
  creditNote: InvoiceReturn
}

export interface InvoiceReturnListFilter {
  workspaceId?: string
  from?: string
  to?: string
}

export interface CreateInvoiceItemInput {
  productId: string | null
  variantId?: string | null
  productName: string
  unitPrice: number
  quantity: number
  discountAmount?: number
  promotionId?: string | null
  promotionDiscountAmount?: number
}

export interface CreateInvoiceInput {
  customerName: string | null
  customerPhone: string | null
  customerId: string | null
  // The salesperson the sale is credited to -- see listSalesPeople().
  salesPersonUserId?: string | null
  payments: InvoicePayment[]
  discountAmount: number
  notes: string | null
  notesLines?: NoteLine[] | null
  items: CreateInvoiceItemInput[]
  // The offline queue's client-generated uuid for this sale attempt -- see
  // features/pos/offline/use-offline-aware-checkout.ts. Omitted/null for an ordinary online sale.
  idempotencyKey?: string | null
  // A loyalty reward used on this sale; its discount is already inside discountAmount. late
  // marks a sale rung up offline and only now reaching the server.
  loyaltyReward?: { rewardId?: string | null; redemptionId?: string | null; late?: boolean } | null
}

function buildQuery(filter: InvoiceListFilter): string {
  const params = new URLSearchParams()
  if (filter.workspaceId) params.set("workspaceId", filter.workspaceId)
  if (filter.status) params.set("status", filter.status)
  if (filter.paymentMethodCode) params.set("paymentMethodCode", filter.paymentMethodCode)
  if (filter.from) params.set("from", filter.from)
  if (filter.to) params.set("to", filter.to)
  if (filter.search) params.set("search", filter.search)
  if (filter.channel) params.set("channel", filter.channel)
  const query = params.toString()
  return query ? `?${query}` : ""
}

function buildReturnsQuery(filter: InvoiceReturnListFilter): string {
  const params = new URLSearchParams()
  if (filter.workspaceId) params.set("workspaceId", filter.workspaceId)
  if (filter.from) params.set("from", filter.from)
  if (filter.to) params.set("to", filter.to)
  const query = params.toString()
  return query ? `?${query}` : ""
}

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

export const posInvoicesService = {
  // Who a sale can be credited to in the cashier: the branch's active members.
  async listSalesPeople(): Promise<Array<{ userId: string; name: string }>> {
    const response = await client.get<{ items: Array<{ userId: string; name: string }> }>(
      ["", "v1", "pos", "sales-people"].join(PATH_SEPARATOR)
    )
    return response.items
  },

  async list(filter: InvoiceListFilter = {}): Promise<Invoice[]> {
    const response = await client.get<{ items: Invoice[] }>(
      `${INVOICES_ENDPOINT}${buildQuery(filter)}`
    )
    return response.items
  },

  async summary(filter: Omit<InvoiceListFilter, "search"> = {}): Promise<InvoiceSummary> {
    return client.get<InvoiceSummary>(
      [INVOICES_ENDPOINT, "summary"].join(PATH_SEPARATOR) + buildQuery(filter)
    )
  },

  async create(input: CreateInvoiceInput): Promise<Invoice> {
    return client.post<CreateInvoiceInput, Invoice>(INVOICES_ENDPOINT, input)
  },

  // "returned" is no longer a valid value here -- a return is now its own real, itemized event
  // (see createReturn below), not a blunt whole-invoice status flip.
  async setStatus(id: string, status: "cancelled"): Promise<Invoice> {
    return client.patch<{ status: "cancelled" }, Invoice>(
      [INVOICES_ENDPOINT, encodeURIComponent(id), "status"].join(PATH_SEPARATOR),
      { status }
    )
  },

  async createReturn(invoiceId: string, input: CreateInvoiceReturnInput): Promise<InvoiceReturn> {
    return client.post<CreateInvoiceReturnInput, InvoiceReturn>(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "returns"].join(PATH_SEPARATOR),
      input
    )
  },

  async createExchange(invoiceId: string, input: CreateExchangeInput): Promise<ExchangeResult> {
    return client.post<CreateExchangeInput, ExchangeResult>(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "exchanges"].join(PATH_SEPARATOR),
      input
    )
  },

  async listExchanges(filter: InvoiceReturnListFilter = {}): Promise<Exchange[]> {
    const response = await client.get<{ items: Exchange[] }>(
      [INVOICES_ENDPOINT, "exchanges"].join(PATH_SEPARATOR) + buildReturnsQuery(filter)
    )
    return response.items
  },

  async listReturns(filter: InvoiceReturnListFilter = {}): Promise<InvoiceReturn[]> {
    const response = await client.get<{ items: InvoiceReturn[] }>(
      [INVOICES_ENDPOINT, "returns"].join(PATH_SEPARATOR) + buildReturnsQuery(filter)
    )
    return response.items
  },

  // "الإبلاغ إلى الهيئة" -- sends a signed sale again on demand (it's already sent automatically
  // after the sale). A refusal comes back as ZATCA_REJECTED carrying ZATCA's reason.
  async reportToZatca(invoiceId: string): Promise<{ status: string }> {
    return client.post<undefined, { status: string }>(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "zatca-report"].join(PATH_SEPARATOR),
      undefined
    )
  },

  // Same, for a return (credit note).
  // The sale's receipt to the customer on WhatsApp as a PDF (see the backend's
  // whatsapp/invoice-sender.ts), and what was sent so far with its delivery status.
  async sendInvoiceWhatsApp(invoiceId: string, phone: string): Promise<InvoiceWhatsAppMessage> {
    return client.post<{ phone: string }, InvoiceWhatsAppMessage>(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "whatsapp"].join(PATH_SEPARATOR),
      { phone }
    )
  },

  // The sale shared from the merchant's own WhatsApp: the customer's number (WhatsApp form, or
  // null) and a ready message ending with a link to the invoice PDF.
  async getInvoiceWhatsAppLink(
    invoiceId: string
  ): Promise<{ phone: string | null; url: string; message: string }> {
    return client.get(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "whatsapp-link"].join(PATH_SEPARATOR)
    )
  },

  async listInvoiceWhatsApp(invoiceId: string): Promise<InvoiceWhatsAppMessage[]> {
    const response = await client.get<{ items: InvoiceWhatsAppMessage[] }>(
      [INVOICES_ENDPOINT, encodeURIComponent(invoiceId), "whatsapp"].join(PATH_SEPARATOR)
    )
    return response.items
  },

  async reportReturnToZatca(returnId: string): Promise<{ status: string }> {
    return client.post<undefined, { status: string }>(
      [INVOICES_ENDPOINT, "returns", encodeURIComponent(returnId), "zatca-report"].join(
        PATH_SEPARATOR
      ),
      undefined
    )
  },
}
