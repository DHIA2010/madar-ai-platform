import { randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import { writeAuditLog } from "../infrastructure/postgres/audit-log-writer"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { SallaStockPushService } from "../products/salla-stock-push-service"
import type { ZidProductStockPushService } from "../products/zid-product-stock-push-service"
import {
  applyStockConsumption as applyStockConsumptionShared,
  assertStockAvailability as assertStockAvailabilityShared,
  lockStockRows,
  computeStockConsumption as computeStockConsumptionShared,
  type StockConsumptionLine,
  type StockConsumptionResult,
} from "../products/stock-consumption"
import type { TaxRatesService } from "../tax/tax-rates-service"
import type { ZatcaDevicesService } from "../zatca/zatca-devices-service"
import { DEFAULT_POS_SETTINGS, type PosSettingsService } from "./pos-settings-service"
import type { ZatcaUblAddress } from "../zatca/zatca-ubl-invoice"
import {
  EXCHANGE_BALANCE_CODE,
  EXCHANGE_CREDIT_CODE,
  exchangeMethods,
  GIFT_CARD_CODE,
  type PosPaymentMethodsService,
} from "./payment-methods-service"
import { parseNoteLines, type NoteLine } from "./saved-notes-service"
import { generateZatcaQrCode } from "./zatca-qr-code"
import type { PosZatcaReporting } from "./zatca-reporting"

// What a sale needs from the Loyalty app (loyalty/service.ts).
export interface PosLoyalty {
  earn(
    organizationId: string,
    input: { customerId: string; amount: number; source: "pos"; ref: string }
  ): Promise<number>
  unearn(
    organizationId: string,
    input: { source: "pos"; ref: string; fraction?: number }
  ): Promise<number>
  // A reward used on the sale, taken before the sale is saved and put back if it fails.
  useOnSale(
    organizationId: string,
    input: {
      customerId: string
      rewardId?: string | null
      redemptionId?: string | null
      saleKey: string | null
      by: string | null
    }
  ): Promise<{ redemptionId: string; held: boolean; fresh: boolean }>
  undoOnSale(organizationId: string, used: { redemptionId: string; held: boolean }): Promise<void>
}

// The loyalty reward a sale uses: one the customer already holds, or one traded for their
// points on the spot. Its discount is already inside the sale's own discountAmount. late marks
// a sale that was rung up offline and is only now reaching the server: the customer has left
// with the discount, so the sale is kept even if the reward can no longer be taken.
export interface InvoiceLoyaltyReward {
  rewardId?: string | null
  redemptionId?: string | null
  late?: boolean
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// The literal payment_method_code stored on pos_invoices once more than one method was used --
// keeps the existing "filter/group by payment_method_code" callers (list(), summary(),
// shifts-service.ts) meaningful for a split sale instead of picking one method arbitrarily. The
// real per-method breakdown always lives in pos_invoice_payments.
const SPLIT_PAYMENT_CODE = "split"

const INVOICE_ERRORS = {
  notFound: () => new IdentityError("POS_INVOICE_NOT_FOUND", 404, "business", "Invoice not found."),
  noWorkspace: () =>
    new IdentityError(
      "POS_INVOICE_NO_WORKSPACE",
      400,
      "validation",
      "A branch must be selected before recording a sale."
    ),
  invalidPaymentMethod: () =>
    new IdentityError(
      "POS_INVOICE_INVALID_PAYMENT_METHOD",
      400,
      "validation",
      "This payment method is not enabled for this branch."
    ),
  paymentAmountMismatch: () =>
    new IdentityError(
      "POS_INVOICE_PAYMENT_AMOUNT_MISMATCH",
      400,
      "validation",
      "The payment amounts must add up to the invoice total."
    ),
  loyaltyRequiresCustomer: () =>
    new IdentityError(
      "POS_INVOICE_LOYALTY_REQUIRES_CUSTOMER",
      400,
      "validation",
      "A loyalty reward needs the customer chosen on the sale."
    ),
  deferredRequiresCustomer: () =>
    new IdentityError(
      "POS_INVOICE_DEFERRED_REQUIRES_CUSTOMER",
      400,
      "validation",
      "A deferred (آجل) amount must be attributed to a real customer."
    ),
  walletRequiresCustomer: () =>
    new IdentityError(
      "POS_INVOICE_WALLET_REQUIRES_CUSTOMER",
      400,
      "validation",
      "A customer-wallet amount must be attributed to a real customer."
    ),
  insufficientWalletBalance: () =>
    new IdentityError(
      "POS_INVOICE_INSUFFICIENT_WALLET_BALANCE",
      400,
      "validation",
      "The customer's wallet balance is lower than the amount being charged to it."
    ),
  customerNotFound: () =>
    new IdentityError(
      "POS_INVOICE_CUSTOMER_NOT_FOUND",
      404,
      "business",
      "The selected customer was not found."
    ),
  belowCostSaleNotAllowed: (productName: string) =>
    new IdentityError(
      "POS_INVOICE_BELOW_COST_SALE_NOT_ALLOWED",
      422,
      "business",
      `"${productName}" is priced below its cost, and selling below cost is turned off in POS settings.`
    ),
  outOfStockSaleNotAllowed: (productName: string) =>
    new IdentityError(
      "POS_INVOICE_OUT_OF_STOCK_SALE_NOT_ALLOWED",
      409,
      "business",
      `"${productName}" does not have enough stock for this sale, and selling out-of-stock items is turned off in POS settings.`
    ),
  // Guards invoice immutability: an issued invoice can only ever move completed -> cancelled or
  // completed -> returned, exactly once. Re-finalizing an invoice that already left "completed"
  // (a second cancel, a return after a cancel, etc.) would be a silent, uncontrolled alteration of
  // a document that must stay as-issued -- corrections belong in a future credit-note/refund
  // record referencing the original, never in an edit to it.
  alreadyFinalized: () =>
    new IdentityError(
      "POS_INVOICE_ALREADY_FINALIZED",
      409,
      "business",
      "This invoice has already been cancelled or returned and cannot be changed again."
    ),
  invoiceNotReturnable: () =>
    new IdentityError(
      "POS_INVOICE_NOT_RETURNABLE",
      409,
      "business",
      "This invoice is cancelled or already fully returned -- there is nothing left to return."
    ),
  returnItemNotFound: () =>
    new IdentityError(
      "POS_INVOICE_RETURN_ITEM_NOT_FOUND",
      404,
      "business",
      "One of the selected lines does not belong to this invoice."
    ),
  returnQuantityExceedsRemaining: () =>
    new IdentityError(
      "POS_INVOICE_RETURN_QUANTITY_EXCEEDS_REMAINING",
      400,
      "validation",
      "The return quantity for a line exceeds what is still left on that line."
    ),
  invalidSalesPerson: () =>
    new IdentityError(
      "POS_INVOICE_INVALID_SALES_PERSON",
      400,
      "validation",
      "The salesperson must be an active member of this branch."
    ),
  exchangeOtherBranch: () =>
    new IdentityError(
      "POS_EXCHANGE_OTHER_BRANCH",
      400,
      "business",
      "An exchange is made in the branch the original sale was made in."
    ),
  exchangeRequiresNewItems: () =>
    new IdentityError(
      "POS_EXCHANGE_REQUIRES_NEW_ITEMS",
      400,
      "validation",
      "An exchange needs at least one new item; with none it is a return."
    ),
  exchangeRefundRequired: () =>
    new IdentityError(
      "POS_EXCHANGE_REFUND_REQUIRED",
      400,
      "validation",
      "The new items cost less: choose how the rest goes back to the customer."
    ),
  exchangeBalanceRequiresCustomer: () =>
    new IdentityError(
      "POS_EXCHANGE_BALANCE_REQUIRES_CUSTOMER",
      400,
      "business",
      "Only a sale made to a known customer can keep the rest on the customer's balance."
    ),
  returnRequiresItems: () =>
    new IdentityError(
      "POS_INVOICE_RETURN_REQUIRES_ITEMS",
      400,
      "validation",
      "A return must include at least one item."
    ),
}

// Why items came back, for returns and exchanges.
export const RETURN_REASONS = ["size", "color", "defect", "other"] as const
export type ReturnReason = (typeof RETURN_REASONS)[number]
// The reason as written on the credit note sent to ZATCA.
const RETURN_REASON_NOTE: Record<ReturnReason, string> = {
  size: "استبدال/إرجاع - المقاس",
  color: "استبدال/إرجاع - اللون",
  defect: "استبدال/إرجاع - عيب في المنتج",
  other: "استبدال/إرجاع",
}

// ---- Cashier exchange (استبدال) ----

export type ExchangeSettlement = "even" | "collected" | "refunded" | "balance"

export interface CreateExchangeInput {
  organizationId: string
  // The original sale the items come back from.
  invoiceId: string
  // The branch the cashier is in -- an exchange is made in the branch of the original sale.
  workspaceId: string | null
  cashierUserId: string | null
  // What comes back, from the original invoice's lines; restock false for a damaged item.
  returnItems: Array<{ invoiceItemId: string; quantity: number; restock?: boolean }>
  reason: ReturnReason
  notes: string | null
  // What goes out, priced like any sale.
  items: InvoiceItemInput[]
  discountAmount: number
  salesPersonUserId?: string | null
  // Settle what the customer still owes when the new items cost more.
  payments: InvoicePaymentInput[]
  // When the new items cost less: refund the rest by a payment method, or keep it on the
  // customer's balance.
  refund: { paymentMethodCode: string } | { toCustomerBalance: true } | null
  idempotencyKey: string | null
}

export interface ExchangeLineView {
  productId: string | null
  productName: string
  quantity: number
  amount: number
  // Returned lines only: false when it came back damaged and was kept out of stock.
  restocked?: boolean
}

export interface ExchangeView {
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
  returnedItems: ExchangeLineView[]
  newItems: ExchangeLineView[]
}

export interface ExchangeResult {
  exchange: ExchangeView
  invoice: InvoiceView
  creditNote: InvoiceReturnView
}

export type InvoiceStatus = "completed" | "cancelled" | "returned" | "partially_returned"

export interface InvoiceItemInput {
  productId: string | null
  // Which specific combination of a "variable" product (size/color etc.) this line actually is --
  // null for every other product type. See computeStockConsumption, which decrements this exact
  // variant's own stock (product_variants.stock) rather than the parent product's, which a
  // variable product never carries any of.
  variantId?: string | null
  productName: string
  unitPrice: number
  quantity: number
  // A discount applied to just this line -- resolved client-side to a plain currency amount the
  // same way the order-level discountAmount below already is (POS itself decides percent vs
  // fixed, tax-inclusive or not; this service only ever sees the final number). Optional/absent
  // means no line discount, same as 0.
  discountAmount?: number
  // The automatic promotion the cashier applied to this line (Promotions app), and how much it
  // took off (net, before VAT). It stacks with discountAmount above; the line's stored
  // discount_amount is the two together.
  promotionId?: string | null
  promotionDiscountAmount?: number
}

export interface InvoicePaymentInput {
  paymentMethodCode: string
  amount: number
}

// A sale's money before it is saved (see PosInvoicesService.quote): the net of the lines, what
// was discounted, what tax is charged on, the tax, and what the customer pays.
export interface SaleTotals {
  subtotalAmount: number
  discountAmount: number
  taxableAmount: number
  taxAmount: number
  totalAmount: number
}

// How createSale hands a quote's totals back out of the middle of its own steps.
class SaleQuote {
  constructor(readonly totals: SaleTotals) {}
}

export interface CreateInvoiceInput {
  organizationId: string
  workspaceId: string | null
  cashierUserId: string | null
  customerName: string | null
  customerPhone: string | null
  // A real customer this sale is attributed to (see migration 062_pos_split_payments.sql's
  // pos_invoices.customer_id) -- distinct from customerName/customerPhone, which stay a snapshot
  // either way. Required whenever any payment line uses a "credit"-kind method: a deferred
  // amount has to land on an actual account, not a free-text name.
  customerId: string | null
  // The salesperson the sale is credited to (an active member of this branch), when picked.
  salesPersonUserId?: string | null
  // One or more methods settling this sale -- amounts must add up to the computed total exactly
  // (see create()). A single-entry array is the common case (one method, full amount).
  payments: InvoicePaymentInput[]
  discountAmount: number
  notes: string | null
  // A snapshot of whichever formatted lines were on the sale at checkout (see
  // saved-notes-service.ts) -- `notes` above stays the flattened plain-text mirror of these same
  // lines, written together. null for a sale with no note at all.
  notesLines: NoteLine[] | null
  items: InvoiceItemInput[]
  // The POS offline queue's client-generated uuid for this sale attempt, reused unchanged across
  // every retry -- lets create() recognize "this exact sale already went through" instead of
  // creating a second invoice. null for every online, non-offline-mode sale (today's behavior,
  // unchanged).
  idempotencyKey: string | null
  loyaltyReward?: InvoiceLoyaltyReward | null
}

export interface InvoiceItemView extends InvoiceItemInput {
  // This specific pos_invoice_items row's own id -- how a return (see createReturn()) says
  // exactly which line, and how much of it, is being returned.
  id: string
  lineTotal: number
  discountAmount: number
  // This line's own final taxable base and VAT -- after its own discount AND its share of the
  // order-wide discount, at its own effective tax rate, with gross/net pricing already resolved.
  // Always self-consistent: netAmount + taxAmount is exactly this line's contribution to the
  // invoice's own taxableAmount + taxAmount (see create()'s per-line loop). Distinct from
  // unitPrice/lineTotal, which stay the raw as-charged figures no discount or tax ever touches.
  netAmount: number
  taxAmount: number
  promotionId: string | null
  promotionName: string | null
  promotionDiscountAmount: number
  // Cumulative quantity already returned across every past return event on this line -- what a
  // return dialog subtracts from `quantity` to know how much is actually still left to return.
  returnedQuantity: number
}

export type InvoicePaymentView = InvoicePaymentInput

export interface InvoiceView {
  id: string
  workspaceId: string
  invoiceNumber: string
  // A separate, optional per-sale number (Settings -> إعدادات الإيصال), off by default -- see
  // migration 111 and PosInvoicesService.create()'s own order-number counter. Snapshotted once at
  // sale time, null on every invoice created before this feature existed or with it turned off.
  orderNumber: number | null
  // Set when this invoice is the new side of a cashier exchange (paid partly by exchange credit).
  exchangeId: string | null
  // Where it was sold: from the shop's online ordering page, or at the till.
  channel?: "online" | "offline"
  status: InvoiceStatus
  customerName: string | null
  customerPhone: string | null
  customerId: string | null
  cashierUserId: string | null
  // Who the sale is credited to (picked in the cashier), and their name at sale time.
  salesPersonUserId: string | null
  salesPersonName: string | null
  paymentMethodCode: string
  payments: InvoicePaymentView[]
  subtotalAmount: number
  discountAmount: number
  taxAmount: number
  totalAmount: number
  notes: string | null
  notesLines: NoteLine[] | null
  createdAt: string
  items: InvoiceItemView[]
  // ZATCA Phase 1 fields -- see zatca-qr-code.ts and migration 067. qrCode is generated on every
  // sale regardless of whether the organization has a VAT number on file yet (loadSellerSnapshot)
  // -- an unset VAT number just means an empty tag inside the QR, never a fabricated one; qrCode
  // is only ever null for an invoice issued before this feature existed. sellerVatNumber/
  // sellerAddress stay null until the organization's tax profile actually has them.
  qrCode: string | null
  sellerName: string | null
  sellerVatNumber: string | null
  sellerAddress: string | null
  // The linked customer's own VAT number, snapshotted at sale time -- see migration
  // 076_pos_invoice_customer_vat_number.sql. Only ever set when customerId pointed at a real
  // native customer who had one on file at the moment of sale.
  customerVatNumber: string | null
  // ZATCA Phase 2 -- only ever set when a production device actually signed this invoice at sale
  // time (see PosInvoicesService.create() and zatca-devices-service.ts). zatcaReportedAt is set
  // once reportToZatca() has actually reported it; zatcaStatus is whatever that call's own
  // response said (only meaningful once zatcaReportedAt is set).
  zatcaSigned: boolean
  zatcaStatus: string | null
  zatcaReportedAt: string | null
  // Why the last attempt to report it didn't go through (ZATCA's reason or the network error).
  zatcaLastError: string | null
  zatcaLastErrorAr: string | null
}

export interface InvoiceSummary {
  totalCount: number
  completedCount: number
  cancelledCount: number
  returnedCount: number
  // Over completed invoices only -- a cancelled or returned sale never happened for the purpose
  // of "what does a typical sale look like here", so it would only skew the figure.
  averageCompletedValue: number
  // Same completed-only scope as the average -- this is what the cashier screen's "مبيعات اليوم"
  // reads when filtered to today and the current branch.
  totalCompletedAmount: number
}

export interface InvoiceListFilter {
  workspaceId: string | null
  status: InvoiceStatus | null
  paymentMethodCode: string | null
  from: string | null
  to: string | null
  search: string | null
  // online: sold from the shop's ordering page. offline: the till and everything else.
  channel?: "online" | "offline" | null
}

// One line of a return event -- always references the ORIGINAL pos_invoice_items row it is
// returning against, so createReturn() can validate and accumulate returned_quantity correctly.
export interface InvoiceReturnItemView {
  id: string
  invoiceItemId: string
  productId: string | null
  productName: string
  unitPrice: number
  quantity: number
  netAmount: number
  taxAmount: number
}

// One real refund payment line -- a return's refund can be split across more than one method
// (see migration 077_pos_invoice_return_payments.sql), the same way a sale's own payments[] can.
export type InvoiceReturnPaymentView = InvoicePaymentInput

// A real credit note (إشعار دائن) -- see createReturn(). Mirrors InvoiceView's own real-money
// shape (subtotal/discount/tax/total, seller snapshot, QR) for the same reason an invoice has
// them: this is a real, independently-issued fiscal document, not just a note attached to the
// original invoice.
export interface InvoiceReturnView {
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
  // 'credit'/'prepaid' it is what decided whether this return also credited the customer's real
  // account balance (see createReturn()).
  refundPaymentMethodCode: string | null
  payments: InvoiceReturnPaymentView[]
  notes: string | null
  // Why it came back (size, color, defect, other), when given.
  reason: string | null
  // Set when this credit note is the returned side of a cashier exchange.
  exchangeId: string | null
  createdAt: string
  items: InvoiceReturnItemView[]
  qrCode: string | null
  sellerName: string | null
  sellerVatNumber: string | null
  sellerAddress: string | null
  // Same ZATCA fields as InvoiceView -- a return is reported as a credit note.
  zatcaSigned: boolean
  zatcaStatus: string | null
  zatcaReportedAt: string | null
  zatcaLastError: string | null
  zatcaLastErrorAr: string | null
}

// 15% is Saudi Arabia's statutory standard VAT rate -- used as the last-resort fallback only if
// an organization's real configured default tax rate (TaxRatesService.getDefaultRatePercent, now
// what create() actually charges) could somehow not be read. Exported so the frontend's live
// checkout preview has an immediate number to render before its own real rate finishes loading.
export const VAT_RATE = 0.15

interface InvoiceRow {
  id: string
  workspace_id: string
  invoice_number: string
  order_number: number | null
  status: string
  customer_name: string | null
  customer_phone: string | null
  customer_id: string | null
  cashier_user_id: string | null
  payment_method_code: string
  subtotal_amount: string | number
  discount_amount: string | number
  tax_amount: string | number
  total_amount: string | number
  notes: string | null
  notes_lines: unknown
  created_at: Date | string
  qr_code: string | null
  seller_name: string | null
  seller_vat_number: string | null
  seller_address: string | null
  customer_vat_number: string | null
  zatca_signed_xml: string | null
  zatca_status: string | null
  zatca_reported_at: Date | string | null
  zatca_last_error: string | null
  zatca_last_error_ar: string | null
  sales_person_user_id: string | null
  sales_person_name: string | null
  [key: string]: unknown
}

interface InvoiceItemRow {
  id: string
  invoice_id: string
  product_id: string | null
  variant_id: string | null
  product_name: string
  unit_price: string | number
  quantity: string | number
  line_total: string | number
  discount_amount: string | number
  net_amount: string | number
  tax_amount: string | number
  returned_quantity: string | number
  promotion_id?: string | null
  promotion_name?: string | null
  promotion_discount_amount?: string | number | null
  [key: string]: unknown
}

interface InvoicePaymentRow {
  invoice_id: string
  payment_method_code: string
  amount: string | number
  [key: string]: unknown
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

// null column (no note at all) stays null; a real value is parsed and defaulted by
// saved-notes-service.ts's shared parseNoteLines() -- same reader every notes_lines column uses.
function toNotesLines(value: unknown): NoteLine[] | null {
  if (value === null || value === undefined) return null
  return parseNoteLines(value)
}

function mapItem(row: InvoiceItemRow): InvoiceItemView {
  return {
    id: row.id,
    productId: row.product_id,
    variantId: row.variant_id,
    productName: row.product_name,
    unitPrice: Number(row.unit_price),
    quantity: Number(row.quantity),
    lineTotal: Number(row.line_total),
    discountAmount: Number(row.discount_amount),
    netAmount: Number(row.net_amount),
    taxAmount: Number(row.tax_amount),
    promotionId: row.promotion_id ?? null,
    promotionName: row.promotion_name ?? null,
    promotionDiscountAmount: Number(row.promotion_discount_amount ?? 0),
    returnedQuantity: Number(row.returned_quantity),
  }
}

function mapPayment(row: InvoicePaymentRow): InvoicePaymentView {
  return {
    paymentMethodCode: row.payment_method_code,
    amount: Number(row.amount),
  }
}

function mapInvoice(
  row: InvoiceRow,
  items: InvoiceItemView[],
  payments: InvoicePaymentView[]
): InvoiceView {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    invoiceNumber: row.invoice_number,
    orderNumber:
      row.order_number === null || row.order_number === undefined ? null : Number(row.order_number),
    exchangeId: row.exchange_id ? String(row.exchange_id) : null,
    channel: row.sales_channel === "online" ? "online" : "offline",
    status: row.status as InvoiceStatus,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerId: row.customer_id,
    cashierUserId: row.cashier_user_id,
    salesPersonUserId: row.sales_person_user_id,
    salesPersonName: row.sales_person_name,
    paymentMethodCode: row.payment_method_code,
    payments,
    subtotalAmount: Number(row.subtotal_amount),
    discountAmount: Number(row.discount_amount),
    taxAmount: Number(row.tax_amount),
    totalAmount: Number(row.total_amount),
    notes: row.notes,
    notesLines: toNotesLines(row.notes_lines),
    createdAt: toIso(row.created_at),
    items,
    qrCode: row.qr_code,
    sellerName: row.seller_name,
    sellerVatNumber: row.seller_vat_number,
    sellerAddress: row.seller_address,
    customerVatNumber: row.customer_vat_number,
    zatcaSigned: row.zatca_signed_xml !== null,
    zatcaStatus: row.zatca_status,
    zatcaReportedAt: row.zatca_reported_at ? toIso(row.zatca_reported_at) : null,
    zatcaLastError: row.zatca_last_error,
    zatcaLastErrorAr: row.zatca_last_error_ar,
  }
}

interface InvoiceReturnRow {
  id: string
  organization_id: string
  workspace_id: string
  invoice_id: string
  return_number: string
  subtotal_amount: string | number
  discount_amount: string | number
  tax_amount: string | number
  total_amount: string | number
  refund_payment_method_code: string | null
  notes: string | null
  created_at: Date | string
  qr_code: string | null
  seller_name: string | null
  seller_vat_number: string | null
  seller_address: string | null
  zatca_signed: boolean | null
  zatca_status: string | null
  zatca_reported_at: Date | string | null
  zatca_last_error: string | null
  zatca_last_error_ar: string | null
  [key: string]: unknown
}

interface InvoiceReturnItemRow {
  id: string
  return_id: string
  invoice_item_id: string
  product_id: string | null
  product_name: string
  unit_price: string | number
  quantity: string | number
  net_amount: string | number
  tax_amount: string | number
  [key: string]: unknown
}

function mapReturnItem(row: InvoiceReturnItemRow): InvoiceReturnItemView {
  return {
    id: row.id,
    invoiceItemId: row.invoice_item_id,
    productId: row.product_id,
    productName: row.product_name,
    unitPrice: Number(row.unit_price),
    quantity: Number(row.quantity),
    netAmount: Number(row.net_amount),
    taxAmount: Number(row.tax_amount),
  }
}

interface InvoiceReturnPaymentRow {
  return_id: string
  payment_method_code: string
  amount: string | number
  [key: string]: unknown
}

function mapReturnPayment(row: InvoiceReturnPaymentRow): InvoiceReturnPaymentView {
  return {
    paymentMethodCode: row.payment_method_code,
    amount: Number(row.amount),
  }
}

function mapReturn(
  row: InvoiceReturnRow,
  invoiceNumber: string,
  items: InvoiceReturnItemView[],
  payments: InvoiceReturnPaymentView[]
): InvoiceReturnView {
  return {
    id: row.id,
    organizationId: row.organization_id,
    workspaceId: row.workspace_id,
    invoiceId: row.invoice_id,
    invoiceNumber,
    returnNumber: row.return_number,
    subtotalAmount: Number(row.subtotal_amount),
    discountAmount: Number(row.discount_amount),
    taxAmount: Number(row.tax_amount),
    totalAmount: Number(row.total_amount),
    refundPaymentMethodCode: row.refund_payment_method_code,
    payments,
    notes: row.notes,
    reason: typeof row.reason === "string" ? row.reason : null,
    exchangeId: row.exchange_id ? String(row.exchange_id) : null,
    createdAt: toIso(row.created_at),
    items,
    qrCode: row.qr_code,
    sellerName: row.seller_name,
    sellerVatNumber: row.seller_vat_number,
    sellerAddress: row.seller_address,
    zatcaSigned: Boolean(row.zatca_signed),
    zatcaStatus: row.zatca_status,
    zatcaReportedAt: row.zatca_reported_at ? toIso(row.zatca_reported_at) : null,
    zatcaLastError: row.zatca_last_error,
    zatcaLastErrorAr: row.zatca_last_error_ar,
  }
}

const INVOICE_SELECT = `
  SELECT id, workspace_id, invoice_number, order_number, status, customer_name, customer_phone, customer_id,
         cashier_user_id, payment_method_code, subtotal_amount, discount_amount, tax_amount,
         total_amount, notes, notes_lines, created_at, qr_code, seller_name, seller_vat_number,
         seller_address, customer_vat_number, zatca_signed_xml, zatca_status, zatca_reported_at,
         zatca_last_error, zatca_last_error_ar, sales_person_user_id, sales_person_name,
         exchange_id, sales_channel
    FROM pos_invoices
`

// How many invoices' items and payments are fetched per statement when listing.
const INVOICE_ID_BATCH = 5000

// A store that couldn't be told about a stock change: recorded, never raised to the cashier.
const logStockPushFailure = (store: "salla" | "zid") => (error: unknown) => {
  console.error("pos.stock_push_failed", {
    store,
    message: error instanceof Error ? error.message : String(error),
  })
}

export class PosInvoicesService {
  constructor(
    private readonly database: PostgresDatabase,
    private readonly paymentMethodsService: PosPaymentMethodsService,
    private readonly taxRatesService: TaxRatesService,
    // Optional -- ZATCA Phase 2 signing only actually happens once an organization has onboarded
    // a production device (see zatca-devices-service.ts); every sale still works exactly as
    // before when this is null (memory-mode/no infra) or when no production device exists yet.
    private readonly zatcaDevicesService: ZatcaDevicesService | null = null,
    // Optional -- when null (memory-mode/no infra, or an existing caller that hasn't been
    // updated), create() falls back to DEFAULT_POS_SETTINGS, which is every one of this
    // platform's original unconditional behaviors, so nothing changes for a caller that never
    // passes this.
    private readonly settingsService: PosSettingsService | null = null,
    // Optional -- when null, create()/createReturn() simply never push a stock update to Salla;
    // the sale/return itself is entirely unaffected either way (always best-effort).
    private readonly sallaStockPushService: SallaStockPushService | null = null,
    // Same as sallaStockPushService above, for a linked Zid product instead.
    private readonly zidStockPushService: ZidProductStockPushService | null = null,
    // Optional -- reports every ZATCA-signed sale and return right after it is saved. When null,
    // nothing is sent from here (the background retry in server.ts still picks them up).
    private readonly zatcaReporting: PosZatcaReporting | null = null
  ) {}

  // The Loyalty app, set where the server is put together: a sale to a known customer earns
  // them points and a return takes its share back. Neither may fail the sale or the return.
  loyalty: PosLoyalty | null = null

  async list(organizationId: string, filter: InvoiceListFilter): Promise<InvoiceView[]> {
    const conditions = ["organization_id = $1"]
    const params: unknown[] = [organizationId]

    if (filter.workspaceId) {
      params.push(filter.workspaceId)
      conditions.push(`workspace_id = $${params.length}`)
    }
    if (filter.status) {
      params.push(filter.status)
      conditions.push(`status = $${params.length}`)
    }
    if (filter.paymentMethodCode) {
      params.push(filter.paymentMethodCode)
      conditions.push(`payment_method_code = $${params.length}`)
    }
    if (filter.from) {
      params.push(filter.from)
      conditions.push(`created_at >= $${params.length}`)
    }
    if (filter.to) {
      params.push(filter.to)
      conditions.push(`created_at <= $${params.length}`)
    }
    if (filter.search) {
      params.push(`%${filter.search}%`)
      const term = `$${params.length}`
      conditions.push(
        `(invoice_number ILIKE ${term} OR customer_name ILIKE ${term} OR customer_phone ILIKE ${term})`
      )
    }
    if (filter.channel === "online" || filter.channel === "offline") {
      params.push(filter.channel)
      conditions.push(`sales_channel = $${params.length}`)
    }

    const result = await this.database.query<InvoiceRow>(
      `${INVOICE_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC`,
      params
    )
    if (result.rows.length === 0) return []

    const invoiceIds = result.rows.map((row) => row.id)
    // A plain IN-list rather than `= ANY($1::uuid[])`: the latter is standard, well-supported SQL
    // against real Postgres, but the test harness's in-memory engine (pg-mem) silently returns no
    // rows for it (the same class of gap already documented on summary()'s FILTER avoidance).
    //
    // In batches: one placeholder per invoice in a single statement stops working past 65,535
    // of them (Postgres's limit on bound parameters), so a busy shop's unfiltered list failed
    // outright; a few thousand at a time has no such ceiling.
    const itemsByInvoice = new Map<string, InvoiceItemView[]>()
    const paymentsByInvoice = new Map<string, InvoicePaymentView[]>()
    for (let start = 0; start < invoiceIds.length; start += INVOICE_ID_BATCH) {
      const batch = invoiceIds.slice(start, start + INVOICE_ID_BATCH)
      const idPlaceholders = batch.map((_, index) => `$${index + 1}`).join(", ")
      const [itemRows, paymentRows] = await Promise.all([
        this.database.query<InvoiceItemRow>(
          `SELECT id, invoice_id, product_id, variant_id, product_name, unit_price, quantity,
                   line_total, discount_amount, net_amount, tax_amount, returned_quantity,
                   promotion_id, promotion_name, promotion_discount_amount
             FROM pos_invoice_items
            WHERE invoice_id IN (${idPlaceholders})`,
          batch
        ),
        this.database.query<InvoicePaymentRow>(
          `SELECT invoice_id, payment_method_code, amount
             FROM pos_invoice_payments
            WHERE invoice_id IN (${idPlaceholders})`,
          batch
        ),
      ])
      for (const item of itemRows.rows) {
        const list = itemsByInvoice.get(item.invoice_id) ?? []
        list.push(mapItem(item))
        itemsByInvoice.set(item.invoice_id, list)
      }
      for (const payment of paymentRows.rows) {
        const list = paymentsByInvoice.get(payment.invoice_id) ?? []
        list.push(mapPayment(payment))
        paymentsByInvoice.set(payment.invoice_id, list)
      }
    }

    return result.rows.map((row) =>
      mapInvoice(row, itemsByInvoice.get(row.id) ?? [], paymentsByInvoice.get(row.id) ?? [])
    )
  }

  // Backs the "all time" period: the real earliest/latest invoice date actually present, never
  // an assumed "since the business started" date.
  async getDateCoverage(
    organizationId: string,
    workspaceId: string | null
  ): Promise<{ earliestDate: string | null; latestDate: string | null }> {
    const result = await this.database.query<{ earliest: string | null; latest: string | null }>(
      `SELECT min(created_at) AS earliest, max(created_at) AS latest
       FROM pos_invoices
       WHERE organization_id = $1 AND ($2::uuid IS NULL OR workspace_id = $2::uuid)`,
      [organizationId, workspaceId]
    )
    const row = result.rows[0]
    return {
      earliestDate: row?.earliest ? new Date(row.earliest).toISOString().slice(0, 10) : null,
      latestDate: row?.latest ? new Date(row.latest).toISOString().slice(0, 10) : null,
    }
  }

  // Same filters as list() (minus search, which has no bearing on the totals), so the summary
  // cards always describe exactly the rows the table below them shows.
  async summary(
    organizationId: string,
    filter: Omit<InvoiceListFilter, "search">
  ): Promise<InvoiceSummary> {
    const conditions = ["organization_id = $1"]
    const params: unknown[] = [organizationId]

    if (filter.workspaceId) {
      params.push(filter.workspaceId)
      conditions.push(`workspace_id = $${params.length}`)
    }
    if (filter.status) {
      params.push(filter.status)
      conditions.push(`status = $${params.length}`)
    }
    if (filter.paymentMethodCode) {
      params.push(filter.paymentMethodCode)
      conditions.push(`payment_method_code = $${params.length}`)
    }
    if (filter.from) {
      params.push(filter.from)
      conditions.push(`created_at >= $${params.length}`)
    }
    if (filter.to) {
      params.push(filter.to)
      conditions.push(`created_at <= $${params.length}`)
    }
    if (filter.channel === "online" || filter.channel === "offline") {
      params.push(filter.channel)
      conditions.push(`sales_channel = $${params.length}`)
    }

    const result = await this.database.query<{
      total_count: string
      completed_count: string | null
      cancelled_count: string | null
      returned_count: string | null
      average_completed_value: string | null
      total_completed_amount: string | null
    }>(
      // sum(case when ...) rather than count(*) FILTER (WHERE ...): the test harness's in-memory
      // Postgres (pg-mem) does not implement FILTER, and silently returns the unfiltered count
      // for every column instead of erroring -- CASE is standard aggregate syntax every engine
      // (real Postgres included) supports the same way.
      `SELECT
         count(*) AS total_count,
         sum(case when status = 'completed' then 1 else 0 end) AS completed_count,
         sum(case when status = 'cancelled' then 1 else 0 end) AS cancelled_count,
         sum(case when status = 'returned' then 1 else 0 end) AS returned_count,
         avg(case when status = 'completed' then total_amount end) AS average_completed_value,
         sum(case when status = 'completed' then total_amount else 0 end) AS total_completed_amount
       FROM pos_invoices
       WHERE ${conditions.join(" AND ")}`,
      params
    )

    const row = result.rows[0]
    return {
      totalCount: Number(row?.total_count ?? 0),
      completedCount: Number(row?.completed_count ?? 0),
      cancelledCount: Number(row?.cancelled_count ?? 0),
      returnedCount: Number(row?.returned_count ?? 0),
      averageCompletedValue: row?.average_completed_value ? Number(row.average_completed_value) : 0,
      totalCompletedAmount: Number(row?.total_completed_amount ?? 0),
    }
  }

  // Real per-product sales ranking -- joins pos_invoice_items to pos_invoices for org/workspace/
  // date scoping (items carry no organization_id of their own). Only completed sales count as
  // "sold" (a cancelled/returned invoice's items were never actually sold), matching the same
  // completed-only convention summary()'s totalCompletedAmount already uses. Grouped by
  // (product_id, product_name) rather than product_id alone so free-text line items (no native
  // product_id) still group sensibly by name instead of all collapsing into one null-id bucket.
  async topProducts(
    organizationId: string,
    filter: { workspaceId: string | null; from: string | null; to: string | null; limit: number }
  ): Promise<
    Array<{
      productId: string | null
      productName: string
      quantitySold: number
      revenue: number
      invoiceCount: number
    }>
  > {
    const conditions = ["pi.organization_id = $1", "pi.status = 'completed'"]
    const params: unknown[] = [organizationId]

    if (filter.workspaceId) {
      params.push(filter.workspaceId)
      conditions.push(`pi.workspace_id = $${params.length}`)
    }
    if (filter.from) {
      params.push(filter.from)
      conditions.push(`pi.created_at >= $${params.length}`)
    }
    if (filter.to) {
      params.push(filter.to)
      conditions.push(`pi.created_at <= $${params.length}`)
    }
    params.push(filter.limit)

    const result = await this.database.query<{
      product_id: string | null
      product_name: string
      quantity_sold: string
      revenue: string
      invoice_count: string
    }>(
      `SELECT
         pii.product_id,
         pii.product_name,
         sum(pii.quantity) AS quantity_sold,
         sum(pii.line_total) AS revenue,
         count(distinct pii.invoice_id) AS invoice_count
       FROM pos_invoice_items pii
       JOIN pos_invoices pi ON pi.id = pii.invoice_id
       WHERE ${conditions.join(" AND ")}
       GROUP BY pii.product_id, pii.product_name
       ORDER BY revenue DESC
       LIMIT $${params.length}`,
      params
    )

    return result.rows.map((row) => ({
      productId: row.product_id,
      productName: row.product_name,
      quantitySold: Number(row.quantity_sold),
      revenue: Number(row.revenue),
      invoiceCount: Number(row.invoice_count),
    }))
  }

  // Who a sale can be credited to: the active members of this branch (or of the organization,
  // without one), by name.
  async listSalesPeople(
    organizationId: string,
    workspaceId: string | null
  ): Promise<Array<{ userId: string; name: string }>> {
    const params: unknown[] = [organizationId]
    let branch = ""
    if (workspaceId) {
      params.push(workspaceId)
      branch = "AND m.workspace_id = $2"
    }
    const result = await this.database.query<{ user_id: string; full_name: string }>(
      `SELECT DISTINCT u.id AS user_id, u.full_name
         FROM memberships m
         JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = $1 AND m.status = 'active' AND m.deleted_at IS NULL
          AND u.account_status = 'active' ${branch}
        ORDER BY u.full_name`,
      params
    )
    return result.rows.map((row) => ({ userId: row.user_id, name: row.full_name }))
  }

  // A sale. One that uses a loyalty reward takes the reward first, so points are never short
  // after the customer has already been given the discount, and puts it back if the sale fails.
  async create(input: CreateInvoiceInput): Promise<InvoiceView> {
    const reward = input.loyaltyReward
    if (!reward || !this.loyalty) return this.createSale(input)
    if (input.idempotencyKey) {
      const existing = await this.findByIdempotencyKey(input.organizationId, input.idempotencyKey)
      if (existing) return existing
    }
    if (!input.customerId) throw INVOICE_ERRORS.loyaltyRequiresCustomer()
    let used: { redemptionId: string; held: boolean; fresh: boolean } | null = null
    try {
      used = await this.loyalty.useOnSale(input.organizationId, {
        customerId: input.customerId,
        rewardId: reward.rewardId ?? null,
        redemptionId: reward.redemptionId ?? null,
        saleKey: input.idempotencyKey,
        by: input.cashierUserId,
      })
    } catch (error) {
      if (!reward.late) throw error
      console.error("pos.loyalty_reward_late_failed", { key: input.idempotencyKey, error })
    }
    try {
      return await this.createSale(input)
    } catch (error) {
      if (used?.fresh) {
        await this.loyalty
          .undoOnSale(input.organizationId, used)
          .catch((failure: unknown) =>
            console.error("pos.loyalty_reward_undo_failed", { used, error: failure })
          )
      }
      throw error
    }
  }

  // exchange: this sale is the new invoice of a cashier exchange (createExchange), paid first by
  // the returned items' credit; input.payments then only settle what is left.
  // app: an invoice another app issues (laundry): the payments sent are applied first and the
  // rest of the total goes to restMethodCode, so the app's own rounding can never fail it;
  // allowMethods may name catalogue methods the branch has not switched on (the customer wallet
  // a deposit was paid into).
  // What a sale of these items would come to, worked out by the same steps as the sale itself
  // (the shop's tax setting, each product's own rate, prices that already include tax, the
  // discounts) and saving nothing. A cashier screen that cannot repeat that arithmetic (the
  // mobile app) asks here, shows this total, and pays exactly it.
  async quote(input: {
    organizationId: string
    workspaceId: string | null
    discountAmount: number
    items: InvoiceItemInput[]
  }): Promise<SaleTotals> {
    try {
      await this.createSale(
        {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
          cashierUserId: null,
          customerName: null,
          customerPhone: null,
          customerId: null,
          payments: [],
          discountAmount: input.discountAmount,
          notes: null,
          notesLines: null,
          items: input.items,
          idempotencyKey: null,
        },
        undefined,
        undefined,
        true
      )
    } catch (result) {
      if (result instanceof SaleQuote) return result.totals
      throw result
    }
    throw new Error("A sale quote ended without totals.")
  }

  // quoteOnly: stop once the totals are known and hand them back (see quote() above) -- before
  // anything is checked about payments or written.
  private async createSale(
    input: CreateInvoiceInput,
    exchange?: { credit: number },
    app?: { restMethodCode: string | null; allowMethods?: string[] },
    quoteOnly = false
  ): Promise<InvoiceView> {
    // The salesperson, when picked: checked against the branch's active members, and their name
    // kept on the invoice as it is now.
    let salesPerson: { id: string; name: string } | null = null
    if (input.salesPersonUserId) {
      const match = (await this.listSalesPeople(input.organizationId, input.workspaceId)).find(
        (person) => person.userId === input.salesPersonUserId
      )
      if (!match) throw INVOICE_ERRORS.invalidSalesPerson()
      salesPerson = { id: match.userId, name: match.name }
    }

    if (!input.workspaceId) throw INVOICE_ERRORS.noWorkspace()
    if (input.payments.length === 0 && !exchange && !app && !quoteOnly) {
      throw INVOICE_ERRORS.invalidPaymentMethod()
    }

    // Each promotion a line names must be this organization's; its name is kept on the line as it
    // is now. Not checked against the subscription or schedule -- a sale rung up offline under a
    // promotion is recorded as it was made, whenever it syncs.
    const promotionNames = new Map<string, string>()
    const promotionIds = [
      ...new Set(input.items.map((item) => item.promotionId).filter((id): id is string => !!id)),
    ]
    if (promotionIds.length > 0) {
      const placeholders = promotionIds.map((_, index) => `$${index + 2}`).join(", ")
      const found = await this.database.query<{ id: string; name: string }>(
        `SELECT id, name FROM promotions WHERE organization_id = $1 AND id IN (${placeholders})`,
        [input.organizationId, ...promotionIds]
      )
      for (const row of found.rows) promotionNames.set(row.id, row.name)
    }

    // A retry of an already-completed offline sale (same client-generated key) returns the
    // existing invoice instead of creating a second one -- handles the overwhelmingly common
    // case (sequential retries from the same queue) cheaply, before any pricing/stock/wallet work
    // below even starts. The rare true-concurrent race (e.g. the service worker's background sync
    // and the foreground tab's own flush firing at once) is caught by the unique index further
    // down instead.
    if (input.idempotencyKey) {
      const existing = await this.findByIdempotencyKey(input.organizationId, input.idempotencyKey)
      if (existing) return existing
    }

    // Every payment line can only name a method this branch has actually turned on -- the same
    // list the payment picker itself is built from, so a request can never name a method the UI
    // would never have offered.
    const methods = [
      ...(await this.paymentMethodsService.list(input.organizationId, input.workspaceId)).map(
        (method) =>
          app?.allowMethods?.includes(method.code) ? { ...method, enabled: true } : method
      ),
      // The internal methods: an exchange's own, and any one an app names (a booking's gift
      // card).
      ...exchangeMethods().filter(
        (method) =>
          (exchange && method.code !== GIFT_CARD_CODE) || app?.allowMethods?.includes(method.code)
      ),
    ]
    const methodByCode = new Map(methods.map((candidate) => [candidate.code, candidate]))
    for (const payment of input.payments) {
      const method = methodByCode.get(payment.paymentMethodCode)
      if (!method || !method.enabled) throw INVOICE_ERRORS.invalidPaymentMethod()
    }

    const seller = await this.loadSellerSnapshot(input.organizationId)
    const settings = this.settingsService
      ? await this.settingsService.get(input.organizationId, input.workspaceId)
      : DEFAULT_POS_SETTINGS

    // The organization's own configured default rate (Settings -> الضرائب), not the hardcoded
    // 15% VAT_RATE constant -- see TaxRatesService.getDefaultRatePercent for the 15% fallback
    // this only ever falls back to if no real rate could be read at all. A sale is charged 0%
    // across every line instead when the organization has turned off "تطبيق الضريبة تلقائياً على
    // المنتجات" -- that switch overrides even a product's own rate, since it means "we are not
    // charging VAT at all right now" (e.g. not yet VAT-registered).
    const defaultTaxRate = seller.autoApplyTax
      ? await this.taxRatesService.getDefaultRatePercent(input.organizationId)
      : 0

    // A native product can carry its own tax_rate_id (Settings -> المنتجات -> الضريبة) --
    // "exempt"/"zero-rate" items alongside standard-rated ones in the same cart. Only a real,
    // native product (a uuid this organization actually owns a row for) can override the
    // default; a synced storefront product or a free-text line always uses it.
    const nativeProductIds = [
      ...new Set(
        input.items
          .map((item) => item.productId)
          .filter((id): id is string => id !== null && UUID_PATTERN.test(id))
      ),
    ]
    const overrideRateIdByProduct = new Map<string, string>()
    // Whether each native product's own sell_price is already tax-inclusive (Settings ->
    // الضرائب -> "الأسعار تشمل الضريبة", or a per-product conversion) -- see
    // ProductCatalogService.applyPriceTaxConvention. Read regardless of autoApplyTax so a
    // gross-priced line still resolves to its real net amount even when VAT itself is off (rate 0
    // makes the gross/net split a no-op, but the lookup itself doesn't depend on that flag).
    const priceIncludesTaxByProduct = new Map<string, boolean>()
    // Only populated (and only checked below) when the organization hasn't turned "السماح بالبيع
    // بأقل من التكلفة" on -- reading cost_price for every sale would be wasted work once it's
    // allowed, which is also the platform's original, unconditional default.
    const costPriceByProduct = new Map<string, number>()
    const nameByProduct = new Map<string, string>()
    if (nativeProductIds.length > 0) {
      const placeholders = nativeProductIds.map((_, index) => `$${index + 2}`).join(", ")
      const rows = await this.database.query<{
        id: string
        name: string
        tax_rate_id: string | null
        price_includes_tax: boolean
        cost_price: string | number | null
      }>(
        `SELECT id, name, tax_rate_id, price_includes_tax, cost_price FROM products
          WHERE organization_id = $1 AND id IN (${placeholders})`,
        [input.organizationId, ...nativeProductIds]
      )
      for (const row of rows.rows) {
        if (seller.autoApplyTax && row.tax_rate_id)
          overrideRateIdByProduct.set(row.id, row.tax_rate_id)
        if (row.price_includes_tax) priceIncludesTaxByProduct.set(row.id, true)
        nameByProduct.set(row.id, row.name)
        if (row.cost_price !== null) costPriceByProduct.set(row.id, Number(row.cost_price))
      }
    }

    if (!settings.allowBelowCostSale) {
      for (const item of input.items) {
        if (!item.productId) continue
        const costPrice = costPriceByProduct.get(item.productId)
        if (costPrice === undefined) continue
        if (item.unitPrice < costPrice) {
          throw INVOICE_ERRORS.belowCostSaleNotAllowed(nameByProduct.get(item.productId) ?? "")
        }
      }
    }
    const overrideRatePercentById =
      overrideRateIdByProduct.size > 0
        ? await this.taxRatesService.getRatePercentsByIds(input.organizationId, [
            ...new Set(overrideRateIdByProduct.values()),
          ])
        : new Map<string, number>()

    // A gross-priced (tax-inclusive) line's shown price already contains VAT, so it is converted
    // to its real net amount BEFORE the discount is applied -- the standard invoicing order
    // (discount reduces the taxable base, VAT is then computed on what's left of it), and what
    // lets a net-priced line's arithmetic stay bit-for-bit identical to before this feature
    // existed (a net line's "gross" conversion is a no-op). unitPrice and
    // pos_invoice_items.line_total are never touched by any of this -- they stay exactly what was
    // actually charged, whichever convention the line's price used.
    const lineComputations = input.items.map((item) => {
      const lineSubtotal = item.unitPrice * item.quantity
      const overrideId = item.productId ? overrideRateIdByProduct.get(item.productId) : undefined
      const lineRate =
        overrideId !== undefined
          ? (overrideRatePercentById.get(overrideId) ?? defaultTaxRate)
          : defaultTaxRate
      const priceIncludesTax = item.productId
        ? (priceIncludesTaxByProduct.get(item.productId) ?? false)
        : false
      const lineNet = priceIncludesTax ? lineSubtotal / (1 + lineRate) : lineSubtotal
      // A line discount is applied here, before the order-wide discount below is distributed --
      // clamped so it can never exceed what this one line is actually worth. Both discounts can
      // be present on the same sale at once; see migration 071.
      // A promotion's discount stacks with the cashier's own line discount; together they still
      // can't exceed the line. The promotion's part is what's left of it after that clamp.
      const promotionDiscount = Math.max(0, item.promotionDiscountAmount ?? 0)
      const itemDiscount = Math.min(
        Math.max(0, item.discountAmount ?? 0) + promotionDiscount,
        lineNet
      )
      return {
        lineNet,
        lineNetAfterItemDiscount: lineNet - itemDiscount,
        lineRate,
        itemDiscount,
        promotionDiscount: Math.min(promotionDiscount, itemDiscount),
      }
    })
    const netSubtotal = lineComputations.reduce((sum, line) => sum + line.lineNet, 0)
    const netSubtotalAfterItemDiscounts = lineComputations.reduce(
      (sum, line) => sum + line.lineNetAfterItemDiscount,
      0
    )
    const itemDiscountTotal = lineComputations.reduce((sum, line) => sum + line.itemDiscount, 0)

    // The order-wide discount is spread across lines by their share of the (net, already
    // line-discounted) subtotal, so a mixed-rate cart's total tax is the sum of each line's own
    // (post-discount) taxable amount at its own effective rate. Rounds only once, at the very
    // end, so this reduces to bit-for-bit the same arithmetic as the old single-rate formula
    // whenever every line shares one rate, no line is gross-priced, and no line has its own
    // discount -- still by far the common case.
    let taxableAmount = 0
    let taxAmount = 0
    // Captured per line (not just the running totals above) so each pos_invoice_items row can
    // store its own final net/tax -- see migration 072 and ThermalInvoiceReceipt.tsx's per-line
    // VAT column, which needs the real post-discount figure, not an approximation reconstructed
    // later from unit_price/line_total (which stay the raw, undiscounted, as-charged amounts).
    // netAmount alone also isn't enough for a later PARTIAL RETURN to prorate correctly -- it
    // needs to know how much of the original (pre-discount) net was actually discount, which is
    // why line.lineNet itself (this line's net for its full quantity, before any discount) is
    // captured here too, as lineNetAmount -- see migration 073 and createReturn() below.
    const lineTaxDetails: Array<{ netAmount: number; taxAmount: number; lineNetAmount: number }> =
      []
    for (const line of lineComputations) {
      const lineShare =
        netSubtotalAfterItemDiscounts > 0
          ? line.lineNetAfterItemDiscount / netSubtotalAfterItemDiscounts
          : 0
      const lineOrderDiscount = input.discountAmount * lineShare
      const lineTaxable = Math.max(0, line.lineNetAfterItemDiscount - lineOrderDiscount)
      const lineTax = lineTaxable * line.lineRate
      taxableAmount += lineTaxable
      taxAmount += lineTax
      lineTaxDetails.push({
        netAmount: Math.round(lineTaxable * 100) / 100,
        taxAmount: Math.round(lineTax * 100) / 100,
        lineNetAmount: Math.round(line.lineNet * 100) / 100,
      })
    }
    const subtotalAmount = Math.round(netSubtotal * 100) / 100
    // The invoice's one discount_amount column is the total of everything actually discounted --
    // the order-wide discount plus every line's own -- so subtotalAmount - discountAmount still
    // equals the real post-discount taxable amount, exactly like before this feature existed (see
    // ThermalInvoiceReceipt.tsx, which subtracts these two to show "المبلغ الخاضع للضريبة بعد
    // الخصم").
    const discountAmount = Math.round((input.discountAmount + itemDiscountTotal) * 100) / 100
    taxableAmount = Math.round(taxableAmount * 100) / 100
    taxAmount = Math.round(taxAmount * 100) / 100
    const totalAmount = Math.round((taxableAmount + taxAmount) * 100) / 100
    if (quoteOnly) {
      throw new SaleQuote({ subtotalAmount, discountAmount, taxableAmount, taxAmount, totalAmount })
    }

    // The payment lines have to fully settle the invoice -- not more, not less. A tiny epsilon
    // absorbs float/decimal rounding noise across several lines, the same tolerance the frontend
    // checkout uses to decide when "المبلغ المتبقي" reads as zero.
    // An exchange's new invoice is paid first by the returned items' credit (up to its total);
    // the payments sent settle only the rest -- a single one is taken as exactly that rest.
    let payments = input.payments
    if (exchange) {
      const credit = Math.round(Math.min(exchange.credit, totalAmount) * 100) / 100
      const rest = Math.round((totalAmount - credit) * 100) / 100
      const others =
        rest <= 0
          ? []
          : input.payments.length === 1
            ? [{ paymentMethodCode: input.payments[0].paymentMethodCode, amount: rest }]
            : input.payments
      if (rest > 0 && others.length === 0) throw INVOICE_ERRORS.paymentAmountMismatch()
      payments = [{ paymentMethodCode: EXCHANGE_CREDIT_CODE, amount: credit }, ...others]
    }
    if (app) {
      // Applied in order, each up to what is still owed; the rest to restMethodCode.
      let left = totalAmount
      const applied: InvoicePaymentInput[] = []
      for (const payment of input.payments) {
        const amount = Math.round(Math.min(payment.amount, left) * 100) / 100
        if (amount <= 0) continue
        applied.push({ paymentMethodCode: payment.paymentMethodCode, amount })
        left = Math.round((left - amount) * 100) / 100
      }
      if (left > 0) {
        if (!app.restMethodCode) throw INVOICE_ERRORS.paymentAmountMismatch()
        const restMethod = methodByCode.get(app.restMethodCode)
        if (!restMethod || !restMethod.enabled) throw INVOICE_ERRORS.invalidPaymentMethod()
        applied.push({ paymentMethodCode: app.restMethodCode, amount: left })
      }
      payments = applied
    }
    const paidAmount = Math.round(payments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100
    if (Math.abs(paidAmount - totalAmount) > 0.01) throw INVOICE_ERRORS.paymentAmountMismatch()

    // A "credit" line defers that amount to the customer's real account instead of collecting it
    // now, and a "prepaid" line spends down their real wallet instead -- both can only ever be
    // attributed to a real, existing customer record.
    const sumByKind = (kind: string) =>
      Math.round(
        payments
          .filter((payment) => methodByCode.get(payment.paymentMethodCode)?.kind === kind)
          .reduce((sum, payment) => sum + payment.amount, 0) * 100
      ) / 100
    const deferredAmount = sumByKind("credit")
    const prepaidAmount = sumByKind("prepaid")
    if (deferredAmount > 0 && !input.customerId) throw INVOICE_ERRORS.deferredRequiresCustomer()
    if (prepaidAmount > 0 && !input.customerId) throw INVOICE_ERRORS.walletRequiresCustomer()

    let customerAccountBalance = 0
    // Snapshotted onto the invoice below, same "frozen at issuance" reasoning as the seller's own
    // VAT number -- a later edit to the customer's tax profile must never rewrite what an
    // already-issued invoice says about the buyer.
    let customerVatNumber: string | null = null
    if (input.customerId) {
      const customer = await this.database.query<{
        id: string
        account_balance: string | number
        vat_number: string | null
      }>(
        `SELECT id, account_balance, vat_number FROM customers
          WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL`,
        [input.customerId, input.organizationId]
      )
      const customerRow = customer.rows[0]
      if (!customerRow) throw INVOICE_ERRORS.customerNotFound()
      customerAccountBalance = Number(customerRow.account_balance) || 0
      customerVatNumber = customerRow.vat_number
    }
    if (prepaidAmount > customerAccountBalance) throw INVOICE_ERRORS.insufficientWalletBalance()

    const id = randomUUID()
    const paymentMethodCode =
      payments.length === 1 ? payments[0].paymentMethodCode : SPLIT_PAYMENT_CODE

    const issuedAt = new Date()

    // What this sale actually consumes from stock -- computed once, up front, so the write side
    // below is a plain map-driven set of UPDATEs (see applyStockConsumption).
    const stockConsumption = await this.computeStockConsumption(
      input.organizationId,
      input.items.map((item) => ({
        productId: item.productId,
        variantId: item.variantId ?? null,
        quantity: item.quantity,
      }))
    )
    if (!settings.allowOutOfStockSale) {
      await this.assertStockAvailability(stockConsumption, nameByProduct)
    }

    let invoiceNumber = ""
    try {
      await this.database.withTransaction(async () => {
        // A per-workspace (branch) counter, incremented with a row-locked UPSERT inside this same
        // transaction -- unlike the old global pos_invoice_number_seq (see migration 067), a
        // rollback here reverts the counter along with everything else, so a failed create() can
        // never burn a number and leave a real gap in this branch's own sequence. One sequence per
        // workspace also means two different organizations' sales never interleave into what looks
        // like a gap in either one's own invoice log.
        const counterResult = await this.database.query<{ next_number: string }>(
          `INSERT INTO pos_invoice_number_counters (workspace_id, next_number)
         VALUES ($1, 1)
         ON CONFLICT (workspace_id)
         DO UPDATE SET next_number = pos_invoice_number_counters.next_number + 1
         RETURNING next_number`,
          [input.workspaceId]
        )
        invoiceNumber = `INV-${String(counterResult.rows[0].next_number).padStart(6, "0")}`

        // Checked again here, with the stock rows held: the check above ran before this
        // transaction, so two cashiers selling the last unit at once both passed it. Now the
        // second waits for the first to commit, sees the stock gone, and is refused.
        if (!settings.allowOutOfStockSale) {
          await lockStockRows(this.database, stockConsumption)
          await this.assertStockAvailability(stockConsumption, nameByProduct)
        }

        // A separate, optional per-sale number (Settings -> إعدادات الإيصال -> رقم الطلب) --
        // distinct from invoiceNumber above, off by default; null (the counter table untouched)
        // when it's off. The "is this a new day" / "did we hit the max" decision is made here in
        // JS rather than in SQL -- a single UPSERT with a CASE expression comparing a stored DATE
        // column against CURRENT_DATE works on real Postgres, but pg-mem (this codebase's test
        // harness) doesn't truncate DATE values to midnight, so that comparison is never reliably
        // true/false there; computing it in JS instead sidesteps that gap in both places. The
        // FOR UPDATE row lock (held until this transaction commits) is what keeps this correct
        // under real concurrent sales on the same workspace, same as the invoice-number counter's
        // own row-locked UPSERT achieves in one statement -- a rolled-back sale still never burns
        // a number here, since both statements below are inside this same transaction.
        let orderNumber: number | null = null
        if (settings.showOrderNumber) {
          const counterRow = (
            await this.database.query<{ next_number: number; last_reset_date: Date | string }>(
              `SELECT next_number, last_reset_date FROM pos_order_number_counters
              WHERE workspace_id = $1 FOR UPDATE`,
              [input.workspaceId]
            )
          ).rows[0]

          const today = issuedAt.toISOString().slice(0, 10)
          if (!counterRow) {
            orderNumber = 1
          } else {
            const lastResetDay = new Date(counterRow.last_reset_date).toISOString().slice(0, 10)
            if (settings.orderNumberResetMode === "daily" && lastResetDay !== today) {
              orderNumber = 1
            } else if (
              settings.orderNumberResetMode === "max_value" &&
              settings.orderNumberMaxValue !== null &&
              counterRow.next_number >= settings.orderNumberMaxValue
            ) {
              orderNumber = 1
            } else {
              orderNumber = counterRow.next_number + 1
            }
          }

          await this.database.query(
            `INSERT INTO pos_order_number_counters (workspace_id, next_number, last_reset_date)
           VALUES ($1, $2, $3)
           ON CONFLICT (workspace_id) DO UPDATE SET
             next_number = excluded.next_number,
             last_reset_date = excluded.last_reset_date`,
            [input.workspaceId, orderNumber, today]
          )
        }

        // Always generate the Phase 1 QR -- a merchant who hasn't finished their tax profile in
        // Settings yet still gets one on every sale, just with an empty VAT-number tag rather than
        // a fabricated value, instead of no QR at all until they do (see loadSellerSnapshot above).
        let qrCode = generateZatcaQrCode({
          sellerName: seller.name,
          vatRegistrationNumber: seller.vatNumber ?? "",
          timestamp: issuedAt.toISOString(),
          invoiceTotal: totalAmount,
          vatTotal: taxAmount,
        })

        // Phase 2: only once this organization has actually onboarded a production device (see
        // zatca-devices-service.ts) -- every sale before that point behaves exactly as it always
        // has. A signing failure here fails the whole sale rather than silently producing an
        // invoice with a broken/skipped hash chain -- the same all-or-nothing guarantee the rest of
        // this transaction already gives every other part of the sale.
        let zatcaDeviceId: string | null = null
        let zatcaIcv: number | null = null
        let zatcaPreviousInvoiceHash: string | null = null
        let zatcaInvoiceHash: string | null = null
        let zatcaCryptographicStamp: string | null = null
        let zatcaSignedXml: string | null = null
        let zatcaUuid: string | null = null
        const device = this.zatcaDevicesService
          ? await this.zatcaDevicesService.findProductionDevice(
              input.organizationId,
              input.workspaceId
            )
          : null
        if (device) {
          const signed = await this.zatcaDevicesService!.signInvoice(
            input.organizationId,
            device.id,
            {
              invoiceNumber,
              issuedAt,
              sellerName: seller.name,
              sellerVatNumber: seller.vatNumber ?? "",
              sellerAddress: seller.structuredAddress,
              customerName: input.customerName,
              customerVatNumber: customerVatNumber,
              subtotalAmount,
              discountAmount,
              taxAmount,
              totalAmount,
              taxRatePercent: Math.round((lineComputations[0]?.lineRate ?? 0) * 100),
              lines: input.items.map((item, index) => ({
                id: String(index + 1),
                productName: item.productName,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                netAmount: lineTaxDetails[index].netAmount,
                taxAmount: lineTaxDetails[index].taxAmount,
                taxRatePercent: Math.round(lineComputations[index].lineRate * 100),
              })),
              notes: input.notes,
              advanceChain: true,
            }
          )
          qrCode = signed.qrCodeBase64
          zatcaDeviceId = device.id
          zatcaIcv = signed.icv
          zatcaPreviousInvoiceHash = signed.previousInvoiceHashBase64
          zatcaInvoiceHash = signed.invoiceHash.toString("base64")
          zatcaCryptographicStamp = signed.digitalSignature.toString("base64")
          zatcaSignedXml = Buffer.from(signed.signedXmlBase64, "base64").toString("utf8")
          zatcaUuid = signed.uuid
        }

        await this.database.query(
          `INSERT INTO pos_invoices
           (id, organization_id, workspace_id, invoice_number, status, customer_name,
            customer_phone, customer_id, cashier_user_id, payment_method_code, subtotal_amount,
            discount_amount, tax_amount, total_amount, notes, notes_lines, created_at, qr_code,
            seller_name, seller_vat_number, seller_address, customer_vat_number, zatca_device_id,
            icv, previous_invoice_hash, invoice_hash, cryptographic_stamp, zatca_signed_xml,
            zatca_uuid, idempotency_key, order_number, sales_person_user_id, sales_person_name)
         VALUES ($1, $2, $3, $4, 'completed', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb,
                 $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32)`,
          [
            id,
            input.organizationId,
            input.workspaceId,
            invoiceNumber,
            input.customerName,
            input.customerPhone,
            input.customerId,
            input.cashierUserId,
            paymentMethodCode,
            subtotalAmount,
            discountAmount,
            taxAmount,
            totalAmount,
            input.notes,
            input.notesLines ? JSON.stringify(input.notesLines) : null,
            issuedAt,
            qrCode,
            seller.name || null,
            seller.vatNumber,
            seller.address,
            customerVatNumber,
            zatcaDeviceId,
            zatcaIcv,
            zatcaPreviousInvoiceHash,
            zatcaInvoiceHash,
            zatcaCryptographicStamp,
            zatcaSignedXml,
            zatcaUuid,
            input.idempotencyKey,
            orderNumber,
            salesPerson?.id ?? null,
            salesPerson?.name ?? null,
          ]
        )

        for (const [index, item] of input.items.entries()) {
          await this.database.query(
            `INSERT INTO pos_invoice_items
             (id, invoice_id, product_id, variant_id, product_name, unit_price, quantity,
              line_total, discount_amount, net_amount, tax_amount, line_net_amount,
              promotion_id, promotion_name, promotion_discount_amount)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [
              randomUUID(),
              id,
              item.productId,
              item.variantId ?? null,
              item.productName,
              item.unitPrice,
              item.quantity,
              // Never touched by the discount -- stays exactly what was actually charged per unit.
              Math.round(item.unitPrice * item.quantity * 100) / 100,
              Math.round(lineComputations[index].itemDiscount * 100) / 100,
              lineTaxDetails[index].netAmount,
              lineTaxDetails[index].taxAmount,
              lineTaxDetails[index].lineNetAmount,
              item.promotionId && promotionNames.has(item.promotionId) ? item.promotionId : null,
              item.promotionId ? (promotionNames.get(item.promotionId) ?? null) : null,
              item.promotionId && promotionNames.has(item.promotionId)
                ? Math.round(lineComputations[index].promotionDiscount * 100) / 100
                : 0,
            ]
          )
        }

        for (const payment of payments) {
          await this.database.query(
            `INSERT INTO pos_invoice_payments (id, invoice_id, payment_method_code, amount)
           VALUES ($1, $2, $3, $4)`,
            [randomUUID(), id, payment.paymentMethodCode, payment.amount]
          )
        }

        await this.applyStockConsumption(stockConsumption, -1, {
          organizationId: input.organizationId,
          workspaceId: input.workspaceId,
        })

        // A deferred ("آجل") portion and a wallet-funded portion both draw down the SAME unified
        // account -- one combined ledger entry for the sale, not two. Only the wallet-funded
        // portion has a solvency floor (deferred has none, that is what deferred means), so the
        // race-safe re-check below only guards on prepaidAmount even though the whole drawdown is
        // debited together.
        const accountDrawdown = Math.round((deferredAmount + prepaidAmount) * 100) / 100
        if (accountDrawdown > 0) {
          if (prepaidAmount > 0) {
            const debited = await this.database.query(
              `UPDATE customers SET account_balance = account_balance - $2, updated_at = now()
              WHERE id = $1 AND account_balance >= $3`,
              [input.customerId, accountDrawdown, prepaidAmount]
            )
            if (debited.rowCount === 0) throw INVOICE_ERRORS.insufficientWalletBalance()
          } else {
            await this.database.query(
              `UPDATE customers SET account_balance = account_balance - $2, updated_at = now()
              WHERE id = $1`,
              [input.customerId, accountDrawdown]
            )
          }

          await this.database.query(
            `INSERT INTO customer_account_transactions
             (id, organization_id, workspace_id, customer_id, type, reference, amount, invoice_id)
           VALUES ($1, $2, $3, $4, 'sale', $5, $6, $7)`,
            [
              randomUUID(),
              input.organizationId,
              input.workspaceId,
              input.customerId,
              invoiceNumber,
              accountDrawdown,
              id,
            ]
          )
        }
      })
    } catch (error) {
      // The pre-check above misses the rare true-concurrent race (e.g. the offline queue's
      // service-worker background sync and the foreground tab's own flush both firing for the
      // same queued sale at once) -- the unique index on (organization_id, idempotency_key) is
      // the actual guarantee; this just turns the loser's error into "return the winner's
      // invoice" instead of a failed sale. withTransaction has already rolled back everything
      // this attempt itself wrote (stock, wallet, invoice number counter) before this runs.
      // Code-only check (not constraint name, which pg-mem -- this project's test-only Postgres
      // emulator, see expense-categories-repository.ts's identical precedent -- doesn't always
      // report the same way real Postgres does): this insert is the only statement in this
      // transaction a legitimate idempotent retry could ever collide on.
      if (input.idempotencyKey && (error as { code?: string })?.code === "23505") {
        const existing = await this.findByIdempotencyKey(input.organizationId, input.idempotencyKey)
        if (existing) return existing
      }
      throw error
    }

    const created = await this.findById(input.organizationId, id)
    if (!created) throw INVOICE_ERRORS.notFound()

    // After the save is final: straight away for a plain sale, after the whole exchange for an
    // exchange's new invoice (so nothing is reported for a sale that is then rolled back).
    await this.database.afterCommit(async () => {
      // The sale is already fully committed at this point -- a failure writing its audit trail
      // entry must never be reported back as a failed sale (the cashier would retry a charge that
      // already went through). Best-effort only; swallow and move on.
      await writeAuditLog(this.database, {
        action: "pos_invoice.created",
        actorUserId: input.cashierUserId,
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        entityType: "pos_invoice",
        entityId: id,
        metadata: { invoiceNumber, totalAmount, status: "completed" },
      }).catch(() => {})

      // Reported to ZATCA in the background -- the sale is already complete either way.
      if (created.zatcaSigned) this.zatcaReporting?.reportInBackground("invoice", id)

      // Not awaited: the sale is saved, and the cashier shouldn't wait on Salla or Zid answering
      // (a slow store used to leave the checkout spinning after the sale had already gone through).
      // A push that fails is logged; the next sale or stock change of the product pushes again.
      //
      // Deliberately after the transaction commits, not alongside applyStockConsumption inside it
      // above -- this reads each linked product's/variant's now-committed absolute stock figure, so
      // it must run once that write is visible, and it must never be able to roll back a completed
      // sale.
      if (this.sallaStockPushService) {
        void this.sallaStockPushService
          .pushStockForLines(
            input.organizationId,
            input.workspaceId,
            input.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId ?? null,
            })),
            -1
          )
          .catch(logStockPushFailure("salla"))
      }
      if (this.zidStockPushService) {
        void this.zidStockPushService
          .pushStockForLines(
            input.organizationId,
            input.workspaceId,
            input.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId ?? null,
            })),
            -1
          )
          .catch(logStockPushFailure("zid"))
      }

      // A booking's own invoice does not earn here: the booking already earned for that visit.
      if (this.loyalty && created.customerId && !input.idempotencyKey?.startsWith("booking:")) {
        void this.loyalty
          .earn(input.organizationId, {
            customerId: created.customerId,
            amount: created.totalAmount,
            source: "pos",
            ref: created.id,
          })
          .catch((error: unknown) =>
            console.error("pos.loyalty_earn_failed", { invoiceId: created.id, error })
          )
      }
    })

    return created
  }

  // "returned" is no longer a status this can flip an invoice to directly -- see createReturn()
  // below, which replaced that blunt whole-invoice flip with a real, itemized, partial-capable
  // return event (exactly what this method's own pre-existing comment already called for: "a
  // genuine further correction belongs in a new credit-note/refund record that references this
  // one, not another status flip on it").
  async setStatus(
    organizationId: string,
    id: string,
    status: "cancelled",
    actorUserId: string | null
  ): Promise<InvoiceView> {
    if (!UUID_PATTERN.test(id)) throw INVOICE_ERRORS.notFound()

    const existing = await this.database.query<{ status: string; workspace_id: string }>(
      `SELECT status, workspace_id FROM pos_invoices WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    const invoiceRow = existing.rows[0]
    if (!invoiceRow) throw INVOICE_ERRORS.notFound()
    // Invoice immutability: once an invoice has left "completed" (been cancelled, returned, or
    // partially returned), it is finalized and can never be finalized again.
    if (invoiceRow.status !== "completed") throw INVOICE_ERRORS.alreadyFinalized()

    await this.database.query(
      `UPDATE pos_invoices SET status = $3, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, id, status]
    )

    const updated = await this.findById(organizationId, id)
    if (!updated) throw INVOICE_ERRORS.notFound()

    // The status change is already committed -- an audit-log failure here must never be reported
    // back as a failed cancel.
    await writeAuditLog(this.database, {
      action: "pos_invoice.cancelled",
      actorUserId,
      organizationId,
      workspaceId: invoiceRow.workspace_id,
      entityType: "pos_invoice",
      entityId: id,
      metadata: { status },
    }).catch(() => {})

    return updated
  }

  // The "الإبلاغ إلى الهيئة" button -- every signed sale is already reported automatically right
  // after it is saved (see zatca-reporting.ts); this sends one again on demand, e.g. after a
  // failure.
  async reportToZatca(organizationId: string, invoiceId: string): Promise<{ status: string }> {
    if (!this.zatcaReporting) throw new Error("ZATCA_REPORTING_UNAVAILABLE")
    if (!UUID_PATTERN.test(invoiceId)) throw INVOICE_ERRORS.notFound()
    return this.zatcaReporting.reportNow("invoice", organizationId, invoiceId)
  }

  async reportReturnToZatca(organizationId: string, returnId: string): Promise<{ status: string }> {
    if (!this.zatcaReporting) throw new Error("ZATCA_REPORTING_UNAVAILABLE")
    if (!UUID_PATTERN.test(returnId)) throw INVOICE_ERRORS.notFound()
    return this.zatcaReporting.reportNow("return", organizationId, returnId)
  }

  // The lines of a return and its totals, at the price actually paid for each unit (after line,
  // promotion and order discounts) -- shared by a return and an exchange's preview of it.
  private async allocateReturn(
    invoiceId: string,
    items: Array<{ invoiceItemId: string; quantity: number; restock?: boolean }>
  ) {
    const itemsResult = await this.database.query<{
      id: string
      product_id: string | null
      variant_id: string | null
      product_name: string
      unit_price: string | number
      quantity: string | number
      returned_quantity: string | number
      net_amount: string | number
      tax_amount: string | number
      line_net_amount: string | number
    }>(
      `SELECT id, product_id, variant_id, product_name, unit_price, quantity, returned_quantity,
              net_amount, tax_amount, line_net_amount
         FROM pos_invoice_items
        WHERE invoice_id = $1`,
      [invoiceId]
    )
    const itemById = new Map(itemsResult.rows.map((row) => [row.id, row]))

    let subtotalAmount = 0
    let discountAmount = 0
    let taxAmount = 0
    const returnLines: Array<{
      invoiceItemId: string
      productId: string | null
      variantId: string | null
      productName: string
      unitPrice: number
      quantity: number
      restock: boolean
      netAmount: number
      taxAmount: number
      taxRatePercent: number
    }> = []

    for (const requested of items) {
      const line = itemById.get(requested.invoiceItemId)
      if (!line) throw INVOICE_ERRORS.returnItemNotFound()

      const originalQuantity = Number(line.quantity)
      const alreadyReturned = Number(line.returned_quantity)
      const remaining = Math.round((originalQuantity - alreadyReturned) * 1000) / 1000
      if (requested.quantity <= 0 || requested.quantity > remaining + 1e-6) {
        throw INVOICE_ERRORS.returnQuantityExceedsRemaining()
      }

      // Prorated by this line's own share of its full quantity -- net_amount/tax_amount are
      // already this line's final post-discount figures for the FULL quantity, so dividing by
      // quantity gives a stable per-unit rate regardless of how many units are being returned.
      const perUnitLineNet = Number(line.line_net_amount) / originalQuantity
      const perUnitNet = Number(line.net_amount) / originalQuantity
      const perUnitTax = Number(line.tax_amount) / originalQuantity
      const perUnitDiscount = perUnitLineNet - perUnitNet

      const lineSubtotal = Math.round(perUnitLineNet * requested.quantity * 100) / 100
      const lineDiscount = Math.round(perUnitDiscount * requested.quantity * 100) / 100
      const lineNet = Math.round(perUnitNet * requested.quantity * 100) / 100
      const lineTax = Math.round(perUnitTax * requested.quantity * 100) / 100

      subtotalAmount += lineSubtotal
      discountAmount += lineDiscount
      taxAmount += lineTax

      returnLines.push({
        invoiceItemId: line.id,
        productId: line.product_id,
        variantId: line.variant_id,
        productName: line.product_name,
        unitPrice: Number(line.unit_price),
        quantity: requested.quantity,
        restock: requested.restock !== false,
        netAmount: lineNet,
        taxAmount: lineTax,
        taxRatePercent: perUnitNet > 0 ? Math.round((perUnitTax / perUnitNet) * 100) : 0,
      })
    }
    if (returnLines.length === 0) throw INVOICE_ERRORS.returnRequiresItems()

    subtotalAmount = Math.round(subtotalAmount * 100) / 100
    discountAmount = Math.round(discountAmount * 100) / 100
    taxAmount = Math.round(taxAmount * 100) / 100
    const totalAmount = Math.round((subtotalAmount - discountAmount + taxAmount) * 100) / 100
    return { returnLines, subtotalAmount, discountAmount, taxAmount, totalAmount }
  }

  // A real, itemized return event -- an إشعار دائن (credit note) with its own sequential number,
  // its own totals, and a real line per returned item/quantity, distinct from (and referencing)
  // the original invoice. Supports a PARTIAL return: input.items only needs to name the lines and
  // quantities actually being returned THIS time, not the whole invoice, and can be called again
  // later for whatever is still left on the same invoice (pos_invoice_items.returned_quantity is
  // cumulative across every past call). A return that happens to cover everything still
  // outstanding on every line is simply the full-invoice case of the same mechanism -- there is
  // no separate "return everything" code path anymore.
  // No workspaceId parameter -- a return always belongs to whichever branch the ORIGINAL invoice
  // was rung up on (invoiceRow.workspace_id, below), not whatever branch the actor happens to be
  // viewing right now.
  async createReturn(
    organizationId: string,
    invoiceId: string,
    input: {
      // restock false: the item came back damaged and is not put back into stock.
      items: Array<{ invoiceItemId: string; quantity: number; restock?: boolean }>
      // amount is only required once there's more than one line -- a single-method refund always
      // refunds the return's own computed total (see resolvedPayments below).
      payments: Array<{ paymentMethodCode: string; amount?: number }>
      notes: string | null
      // Why it came back: size, color, defect or other.
      reason?: ReturnReason | null
    },
    actorUserId: string | null,
    // Part of a cashier exchange (createExchange): its internal payment methods are allowed.
    options: { exchange?: boolean } = {}
  ): Promise<InvoiceReturnView> {
    if (!UUID_PATTERN.test(invoiceId)) throw INVOICE_ERRORS.notFound()

    const invoiceResult = await this.database.query<{
      status: string
      customer_id: string | null
      workspace_id: string
      invoice_number: string
    }>(
      `SELECT status, customer_id, workspace_id, invoice_number FROM pos_invoices
        WHERE organization_id = $1 AND id = $2`,
      [organizationId, invoiceId]
    )
    const invoiceRow = invoiceResult.rows[0]
    if (!invoiceRow) throw INVOICE_ERRORS.notFound()
    // A cancelled or already fully-returned invoice has nothing left to return; a
    // "partially_returned" one can absolutely be returned against again (that is the entire point
    // of tracking returned_quantity per line rather than one whole-invoice flag).
    if (invoiceRow.status !== "completed" && invoiceRow.status !== "partially_returned") {
      throw INVOICE_ERRORS.invoiceNotReturnable()
    }

    // Same rule create() already enforces for a sale's own payments -- a refund can only be
    // attributed to a method this branch has actually turned on. The refund can be split across
    // more than one (see migration 077_pos_invoice_return_payments.sql), so every line is checked.
    const paymentMethods = [
      ...(await this.paymentMethodsService.list(organizationId, invoiceRow.workspace_id)),
      ...(options.exchange
        ? exchangeMethods().filter((method) => method.code !== GIFT_CARD_CODE)
        : []),
    ]
    const methodByCode = new Map(paymentMethods.map((method) => [method.code, method]))
    for (const payment of input.payments) {
      const method = methodByCode.get(payment.paymentMethodCode)
      if (!method || !method.enabled) throw INVOICE_ERRORS.invalidPaymentMethod()
    }

    const { returnLines, subtotalAmount, discountAmount, taxAmount, totalAmount } =
      await this.allocateReturn(invoiceId, input.items)

    // A single-method refund always refunds the whole return -- the caller doesn't have to
    // already know totalAmount (it's only computable after prorating every returned line above)
    // just to ask for it. More than one line means a real split, so every one of them must name
    // its own amount and they must sum to exactly totalAmount -- same tolerance/error create()
    // already uses to validate a sale's own split payments against its total.
    let resolvedPayments: Array<{ paymentMethodCode: string; amount: number }>
    if (input.payments.length === 1) {
      resolvedPayments = [
        { paymentMethodCode: input.payments[0].paymentMethodCode, amount: totalAmount },
      ]
    } else {
      resolvedPayments = input.payments.map((payment) => {
        if (payment.amount === undefined) throw INVOICE_ERRORS.paymentAmountMismatch()
        return { paymentMethodCode: payment.paymentMethodCode, amount: payment.amount }
      })
      const paidAmount =
        Math.round(resolvedPayments.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100
      if (Math.abs(paidAmount - totalAmount) > 0.01) throw INVOICE_ERRORS.paymentAmountMismatch()
    }
    // Real store credit lands only for whatever share of the refund actually used a
    // "credit"/"prepaid" method (see below) -- any other kind (cash, card, transfer, bnpl) means
    // that share of the refund was already handled outside this system (cash physically handed
    // back, a card reversal run separately), so crediting account balance for it too would
    // double-refund that part of the return. A split refund (part cash, part store credit) is
    // therefore only ever credited for its own credit/prepaid share, not the whole total.
    const creditAmount =
      Math.round(
        resolvedPayments
          .filter((payment) => {
            const kind = methodByCode.get(payment.paymentMethodCode)?.kind
            return kind === "credit" || kind === "prepaid"
          })
          .reduce((sum, payment) => sum + payment.amount, 0) * 100
      ) / 100

    // Read fresh, same as create() does for the original invoice -- an org's tax profile can
    // change between the original sale and a later return, and this credit note is its own real
    // document, not a copy of what the invoice happened to say at sale time.
    const seller = await this.loadSellerSnapshot(organizationId)
    const issuedAt = new Date()

    // What this return actually gives back to stock -- same bundle-aware resolution create()
    // uses to consume it, so a returned bundle restocks its components exactly as it consumed
    // them, not just the bundle itself (which never carried its own stock to begin with).
    const stockRestoration = await this.computeStockConsumption(
      organizationId,
      returnLines
        .filter((line) => line.restock)
        .map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
        }))
    )

    const returnId = randomUUID()
    let returnNumber = ""
    let returnSigned = false

    await this.database.withTransaction(async () => {
      // Same row-locked-UPSERT numbering pattern create() uses for invoice_number (migration
      // 067) -- a rollback inside this same transaction reverts the counter too.
      const counterResult = await this.database.query<{ next_number: string }>(
        `INSERT INTO pos_return_number_counters (workspace_id, next_number)
         VALUES ($1, 1)
         ON CONFLICT (workspace_id)
         DO UPDATE SET next_number = pos_return_number_counters.next_number + 1
         RETURNING next_number`,
        [invoiceRow.workspace_id]
      )
      returnNumber = `RTN-${String(counterResult.rows[0].next_number).padStart(6, "0")}`

      // Same Phase 1 QR shape create() already generates for an invoice (see zatca-qr-code.ts) --
      // there is no separate credit-note tag in this simplified TLV structure, so the credit
      // note's own totals are encoded the same way an invoice's are.
      let qrCode = generateZatcaQrCode({
        sellerName: seller.name,
        vatRegistrationNumber: seller.vatNumber ?? "",
        timestamp: issuedAt.toISOString(),
        invoiceTotal: totalAmount,
        vatTotal: taxAmount,
      })

      // Phase 2: with a production device, the return is signed as a credit note (381) on the
      // same chain as the sales -- inside this transaction, so a signing failure fails the return
      // rather than leaving a gap in the chain, exactly as create() does for a sale.
      let zatca: {
        deviceId: string
        icv: number
        previousInvoiceHash: string
        invoiceHash: string
        cryptographicStamp: string
        signedXml: string
        uuid: string
      } | null = null
      const device = this.zatcaDevicesService
        ? await this.zatcaDevicesService.findProductionDevice(
            organizationId,
            invoiceRow.workspace_id
          )
        : null
      if (device) {
        const signed = await this.zatcaDevicesService!.signInvoice(organizationId, device.id, {
          invoiceNumber: returnNumber,
          issuedAt,
          sellerName: seller.name,
          sellerVatNumber: seller.vatNumber ?? "",
          sellerAddress: seller.structuredAddress,
          customerName: null,
          customerVatNumber: null,
          subtotalAmount,
          discountAmount,
          taxAmount,
          totalAmount,
          taxRatePercent: returnLines[0]?.taxRatePercent ?? 0,
          lines: returnLines.map((line, index) => ({
            id: String(index + 1),
            productName: line.productName,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            netAmount: line.netAmount,
            taxAmount: line.taxAmount,
            taxRatePercent: line.taxRatePercent,
          })),
          notes: null,
          adjustment: {
            type: "credit",
            originalInvoiceNumber: invoiceRow.invoice_number,
            reason:
              input.notes?.trim() ||
              (input.reason ? RETURN_REASON_NOTE[input.reason] : null) ||
              (options.exchange ? "استبدال" : "Goods returned"),
          },
          advanceChain: true,
        })
        qrCode = signed.qrCodeBase64
        zatca = {
          deviceId: device.id,
          icv: signed.icv,
          previousInvoiceHash: signed.previousInvoiceHashBase64,
          invoiceHash: signed.invoiceHash.toString("base64"),
          cryptographicStamp: signed.digitalSignature.toString("base64"),
          signedXml: Buffer.from(signed.signedXmlBase64, "base64").toString("utf8"),
          uuid: signed.uuid,
        }
      }

      await this.database.query(
        `INSERT INTO pos_invoice_returns
           (id, organization_id, workspace_id, invoice_id, return_number, subtotal_amount,
            discount_amount, tax_amount, total_amount, refund_payment_method_code, notes,
            created_by, created_at, qr_code, seller_name, seller_vat_number, seller_address,
            zatca_device_id, icv, previous_invoice_hash, invoice_hash, cryptographic_stamp,
            zatca_signed_xml, zatca_uuid, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                 $18, $19, $20, $21, $22, $23, $24, $25)`,
        [
          returnId,
          organizationId,
          invoiceRow.workspace_id,
          invoiceId,
          returnNumber,
          subtotalAmount,
          discountAmount,
          taxAmount,
          totalAmount,
          resolvedPayments.length === 1
            ? resolvedPayments[0].paymentMethodCode
            : SPLIT_PAYMENT_CODE,
          input.notes,
          actorUserId,
          issuedAt,
          qrCode,
          seller.name || null,
          seller.vatNumber,
          seller.address,
          zatca?.deviceId ?? null,
          zatca?.icv ?? null,
          zatca?.previousInvoiceHash ?? null,
          zatca?.invoiceHash ?? null,
          zatca?.cryptographicStamp ?? null,
          zatca?.signedXml ?? null,
          zatca?.uuid ?? null,
          input.reason ?? null,
        ]
      )
      returnSigned = zatca !== null

      for (const payment of resolvedPayments) {
        await this.database.query(
          `INSERT INTO pos_invoice_return_payments (id, return_id, payment_method_code, amount)
           VALUES ($1, $2, $3, $4)`,
          [randomUUID(), returnId, payment.paymentMethodCode, payment.amount]
        )
      }

      for (const line of returnLines) {
        await this.database.query(
          `INSERT INTO pos_invoice_return_items
             (id, return_id, invoice_item_id, product_id, variant_id, product_name, unit_price,
              quantity, net_amount, tax_amount, restocked)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            randomUUID(),
            returnId,
            line.invoiceItemId,
            line.productId,
            line.variantId,
            line.productName,
            line.unitPrice,
            line.quantity,
            line.netAmount,
            line.taxAmount,
            line.restock,
          ]
        )
        // Guarded: the quantity left was checked above, before this transaction, so a second
        // copy of the same return (a double tap, a retried request) passed that check too. Only
        // one of them can still fit here; the other is refused and its whole return rolls back,
        // instead of refunding and restocking the same items twice.
        const marked = await this.database.query(
          `UPDATE pos_invoice_items SET returned_quantity = returned_quantity + $2
            WHERE id = $1 AND returned_quantity + $2 <= quantity + 0.000001`,
          [line.invoiceItemId, line.quantity]
        )
        if ((marked.rowCount ?? 0) === 0) throw INVOICE_ERRORS.returnQuantityExceedsRemaining()
      }

      // A returned unit goes back on the shelf -- directly for a real, still-tracked native
      // product, and per-component for a returned bundle (see stockRestoration above). A synced
      // product has no product_id we own, and a null stock_quantity means this product's stock
      // isn't tracked at all (e.g. a service) -- both are already excluded by
      // computeStockConsumption/applyStockConsumption.
      await this.applyStockConsumption(stockRestoration, 1, {
        organizationId,
        workspaceId: invoiceRow.workspace_id,
      })

      // Every line on the invoice fully back -> "returned"; some but not all ->
      // "partially_returned". Read back from the rows themselves (not just this call's own
      // deltas) so this stays correct across more than one partial return on the same invoice.
      const statusCheck = await this.database.query<{ fully_returned: boolean }>(
        `SELECT bool_and(returned_quantity >= quantity) AS fully_returned
           FROM pos_invoice_items WHERE invoice_id = $1`,
        [invoiceId]
      )
      const nextStatus = statusCheck.rows[0]?.fully_returned ? "returned" : "partially_returned"
      await this.database.query(
        `UPDATE pos_invoices SET status = $2, updated_at = now() WHERE id = $1`,
        [invoiceId, nextStatus]
      )

      // Real store credit for whatever share of the refund actually used a "credit"/"prepaid"
      // method (see creditAmount above) -- a split refund only credits its own credit/prepaid
      // share, never the whole return total.
      if (invoiceRow.customer_id && creditAmount > 0) {
        const referenceResult = await this.database.query<{ nextval: string }>(
          `SELECT nextval('customer_return_number_seq')`
        )
        const reference = `RET-${String(referenceResult.rows[0].nextval).padStart(5, "0")}`

        await this.database.query(
          `UPDATE customers SET account_balance = account_balance + $2, updated_at = now()
            WHERE id = $1`,
          [invoiceRow.customer_id, creditAmount]
        )
        await this.database.query(
          `INSERT INTO customer_account_transactions
             (id, organization_id, workspace_id, customer_id, type, reference, amount, invoice_id)
           VALUES ($1, $2, $3, $4, 'return', $5, $6, $7)`,
          [
            randomUUID(),
            organizationId,
            invoiceRow.workspace_id,
            invoiceRow.customer_id,
            reference,
            creditAmount,
            invoiceId,
          ]
        )
      }
    })

    const created = await this.findReturnById(organizationId, returnId)
    if (!created) throw INVOICE_ERRORS.notFound()

    await this.database.afterCommit(async () => {
      await writeAuditLog(this.database, {
        action: "pos_invoice.returned",
        actorUserId,
        organizationId,
        workspaceId: invoiceRow.workspace_id,
        entityType: "pos_invoice_return",
        entityId: returnId,
        metadata: { invoiceId, returnNumber, totalAmount },
      }).catch(() => {})

      if (returnSigned) this.zatcaReporting?.reportInBackground("return", returnId)

      // Symmetric with create()'s own push, after this transaction's own commit for the same reason
      // -- reads the now-restocked, committed stock figure.
      if (this.sallaStockPushService) {
        void this.sallaStockPushService
          .pushStockForLines(
            organizationId,
            invoiceRow.workspace_id,
            returnLines.map((line) => ({ productId: line.productId, variantId: line.variantId })),
            1
          )
          .catch(logStockPushFailure("salla"))
      }
      if (this.zidStockPushService) {
        void this.zidStockPushService
          .pushStockForLines(
            organizationId,
            invoiceRow.workspace_id,
            returnLines.map((line) => ({ productId: line.productId, variantId: line.variantId })),
            1
          )
          .catch(logStockPushFailure("zid"))
      }

      if (this.loyalty) {
        const loyalty = this.loyalty
        // Points go back in the share of the sale that was returned.
        void this.database
          .query<{ total_amount: string | number }>(
            `SELECT total_amount FROM pos_invoices WHERE organization_id = $1 AND id = $2`,
            [organizationId, invoiceId]
          )
          .then((sale) => {
            const sold = Number(sale.rows[0]?.total_amount ?? 0)
            return loyalty.unearn(organizationId, {
              source: "pos",
              ref: invoiceId,
              fraction: sold > 0 ? created.totalAmount / sold : 1,
            })
          })
          .catch((error: unknown) =>
            console.error("pos.loyalty_unearn_failed", { invoiceId, error })
          )
      }
    })

    return created
  }

  // An invoice issued by another app (laundry orders and plans): the payments sent are applied
  // first and the rest goes to restMethodCode. See createSale's `app` option.
  async createForApp(
    input: CreateInvoiceInput,
    settle: { restMethodCode: string | null; allowMethods?: string[] }
  ): Promise<InvoiceView> {
    return this.createSale(input, undefined, settle)
  }

  // A cashier exchange: the chosen lines of a sale come back (a credit note, linked to it) and
  // new items go out (a new invoice), saved together or not at all. The returned items' value is
  // an internal "exchange credit" that refunds the credit note and pays the new invoice, so only
  // the difference changes hands: the customer pays it, or gets it back by a payment method or
  // on their balance. Both documents are signed and reported to ZATCA like any sale or return.
  async createExchange(input: CreateExchangeInput): Promise<ExchangeResult> {
    const { organizationId } = input
    if (input.idempotencyKey) {
      const existing = await this.database.query<{ id: string }>(
        `SELECT id FROM pos_exchanges WHERE organization_id = $1 AND idempotency_key = $2`,
        [organizationId, input.idempotencyKey]
      )
      if (existing.rows[0]) return this.exchangeResult(organizationId, existing.rows[0].id)
    }
    if (input.items.length === 0) throw INVOICE_ERRORS.exchangeRequiresNewItems()

    const original = await this.database.query<{
      id: string
      status: string
      workspace_id: string
      customer_id: string | null
      customer_name: string | null
      customer_phone: string | null
    }>(
      `SELECT id, status, workspace_id, customer_id, customer_name, customer_phone
         FROM pos_invoices WHERE organization_id = $1 AND id = $2`,
      [organizationId, UUID_PATTERN.test(input.invoiceId) ? input.invoiceId : randomUUID()]
    )
    const sale = original.rows[0]
    if (!sale) throw INVOICE_ERRORS.notFound()
    if (sale.status !== "completed" && sale.status !== "partially_returned") {
      throw INVOICE_ERRORS.invoiceNotReturnable()
    }
    if (input.workspaceId && input.workspaceId !== sale.workspace_id) {
      throw INVOICE_ERRORS.exchangeOtherBranch()
    }
    if (input.refund && "toCustomerBalance" in input.refund && !sale.customer_id) {
      throw INVOICE_ERRORS.exchangeBalanceRequiresCustomer()
    }

    const returned = await this.allocateReturn(sale.id, input.returnItems)
    const exchangeId = randomUUID()

    const { invoice, creditNote } = await this.database.withTransaction(async () => {
      const invoice = await this.createSale(
        {
          organizationId,
          workspaceId: sale.workspace_id,
          cashierUserId: input.cashierUserId,
          customerName: sale.customer_name,
          customerPhone: sale.customer_phone,
          customerId: sale.customer_id,
          salesPersonUserId: input.salesPersonUserId ?? null,
          payments: input.payments,
          discountAmount: input.discountAmount,
          notes: input.notes,
          notesLines: null,
          items: input.items,
          idempotencyKey: null,
        },
        { credit: returned.totalAmount }
      )
      const creditUsed =
        invoice.payments.find((payment) => payment.paymentMethodCode === EXCHANGE_CREDIT_CODE)
          ?.amount ?? 0
      const rest = Math.round((returned.totalAmount - creditUsed) * 100) / 100

      let refundCode: string | null = null
      if (rest > 0) {
        if (!input.refund) throw INVOICE_ERRORS.exchangeRefundRequired()
        refundCode =
          "toCustomerBalance" in input.refund
            ? EXCHANGE_BALANCE_CODE
            : input.refund.paymentMethodCode
      }
      const creditNote = await this.createReturn(
        organizationId,
        sale.id,
        {
          items: input.returnItems,
          payments: [
            { paymentMethodCode: EXCHANGE_CREDIT_CODE, amount: creditUsed },
            ...(refundCode ? [{ paymentMethodCode: refundCode, amount: rest }] : []),
          ],
          notes: input.notes,
          reason: input.reason,
        },
        input.cashierUserId,
        { exchange: true }
      )

      const difference = Math.round((invoice.totalAmount - creditNote.totalAmount) * 100) / 100
      const settlement: ExchangeSettlement =
        Math.abs(difference) < 0.005
          ? "even"
          : difference > 0
            ? "collected"
            : refundCode === EXCHANGE_BALANCE_CODE
              ? "balance"
              : "refunded"
      await this.database.query(
        `INSERT INTO pos_exchanges
             (id, organization_id, workspace_id, original_invoice_id, return_id, new_invoice_id,
              returned_amount, new_amount, difference_amount, settlement,
              refund_payment_method_code, reason, notes, idempotency_key, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          exchangeId,
          organizationId,
          sale.workspace_id,
          sale.id,
          creditNote.id,
          invoice.id,
          creditNote.totalAmount,
          invoice.totalAmount,
          difference,
          settlement,
          settlement === "refunded" ? refundCode : null,
          input.reason,
          input.notes,
          input.idempotencyKey,
          input.cashierUserId,
        ]
      )
      await this.database.query(`UPDATE pos_invoices SET exchange_id = $2 WHERE id = $1`, [
        invoice.id,
        exchangeId,
      ])
      await this.database.query(`UPDATE pos_invoice_returns SET exchange_id = $2 WHERE id = $1`, [
        creditNote.id,
        exchangeId,
      ])
      return { invoice, creditNote }
    })
    await this.database.afterCommit(() =>
      writeAuditLog(this.database, {
        action: "pos_invoice.exchanged",
        actorUserId: input.cashierUserId,
        organizationId,
        workspaceId: sale.workspace_id,
        entityType: "pos_exchange",
        entityId: exchangeId,
        metadata: { invoiceId: invoice.id, returnId: creditNote.id },
      }).catch(() => {})
    )
    return this.exchangeResult(organizationId, exchangeId)
  }

  private async exchangeResult(
    organizationId: string,
    exchangeId: string
  ): Promise<ExchangeResult> {
    const [exchange] = await this.listExchanges(organizationId, { exchangeId })
    if (!exchange) throw INVOICE_ERRORS.notFound()
    const invoice = await this.findById(organizationId, exchange.newInvoiceId)
    const creditNote = await this.findReturnById(organizationId, exchange.returnId)
    if (!invoice || !creditNote) throw INVOICE_ERRORS.notFound()
    return { exchange, invoice, creditNote }
  }

  // Exchanges, newest first, with what came back and what went out -- what the exchanges page
  // and its insights read.
  async listExchanges(
    organizationId: string,
    filter: {
      workspaceId?: string | null
      from?: string | null
      to?: string | null
      exchangeId?: string
    }
  ): Promise<ExchangeView[]> {
    const conditions = ["e.organization_id = $1"]
    const params: unknown[] = [organizationId]
    const add = (sql: string, value: unknown) => {
      params.push(value)
      conditions.push(sql.replace("?", `$${params.length}`))
    }
    if (filter.exchangeId) add("e.id = ?", filter.exchangeId)
    if (filter.workspaceId) add("e.workspace_id = ?", filter.workspaceId)
    if (filter.from) add("e.created_at >= ?", filter.from)
    if (filter.to) add("e.created_at <= ?", filter.to)
    const rows = await this.database.query<Record<string, unknown>>(
      `SELECT e.*, o.invoice_number AS original_number, n.invoice_number AS new_number,
              r.return_number, u.full_name AS cashier_name
         FROM pos_exchanges e
         JOIN pos_invoices o ON o.id = e.original_invoice_id
         JOIN pos_invoices n ON n.id = e.new_invoice_id
         JOIN pos_invoice_returns r ON r.id = e.return_id
         LEFT JOIN users u ON u.id = e.created_by
        WHERE ${conditions.join(" AND ")}
        ORDER BY e.created_at DESC
        LIMIT 2000`,
      params
    )
    if (rows.rows.length === 0) return []

    const returnIds = rows.rows.map((row) => String(row.return_id))
    const invoiceIds = rows.rows.map((row) => String(row.new_invoice_id))
    const list = (ids: string[]) => ids.map((_, index) => `$${index + 1}`).join(", ")
    const [returnedLines, newLines] = await Promise.all([
      this.database.query<Record<string, unknown>>(
        `SELECT return_id, product_id, product_name, quantity, net_amount, tax_amount, restocked
           FROM pos_invoice_return_items WHERE return_id IN (${list(returnIds)})`,
        returnIds
      ),
      this.database.query<Record<string, unknown>>(
        `SELECT invoice_id, product_id, product_name, quantity, net_amount, tax_amount
           FROM pos_invoice_items WHERE invoice_id IN (${list(invoiceIds)})`,
        invoiceIds
      ),
    ])
    const group = (lines: Record<string, unknown>[], key: string, returned: boolean) => {
      const byKey = new Map<string, ExchangeLineView[]>()
      for (const line of lines) {
        const id = String(line[key])
        const entry: ExchangeLineView = {
          productId: line.product_id ? String(line.product_id) : null,
          productName: String(line.product_name),
          quantity: Number(line.quantity),
          amount: Math.round((Number(line.net_amount) + Number(line.tax_amount)) * 100) / 100,
          ...(returned ? { restocked: line.restocked !== false } : {}),
        }
        byKey.set(id, [...(byKey.get(id) ?? []), entry])
      }
      return byKey
    }
    const returnedBy = group(returnedLines.rows, "return_id", true)
    const newBy = group(newLines.rows, "invoice_id", false)

    return rows.rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      originalInvoiceId: String(row.original_invoice_id),
      originalInvoiceNumber: String(row.original_number),
      returnId: String(row.return_id),
      returnNumber: String(row.return_number),
      newInvoiceId: String(row.new_invoice_id),
      newInvoiceNumber: String(row.new_number),
      returnedAmount: Number(row.returned_amount),
      newAmount: Number(row.new_amount),
      differenceAmount: Number(row.difference_amount),
      settlement: String(row.settlement) as ExchangeSettlement,
      refundPaymentMethodCode: row.refund_payment_method_code
        ? String(row.refund_payment_method_code)
        : null,
      reason: String(row.reason) as ReturnReason,
      notes: row.notes ? String(row.notes) : null,
      cashierUserId: row.created_by ? String(row.created_by) : null,
      cashierName: row.cashier_name ? String(row.cashier_name) : null,
      createdAt: toIso(row.created_at as string),
      returnedItems: returnedBy.get(String(row.return_id)) ?? [],
      newItems: newBy.get(String(row.new_invoice_id)) ?? [],
    }))
  }

  async listReturns(
    organizationId: string,
    filter: { workspaceId: string | null; from: string | null; to: string | null }
  ): Promise<InvoiceReturnView[]> {
    const conditions = ["r.organization_id = $1"]
    const params: unknown[] = [organizationId]

    if (filter.workspaceId) {
      params.push(filter.workspaceId)
      conditions.push(`r.workspace_id = $${params.length}`)
    }
    if (filter.from) {
      params.push(filter.from)
      conditions.push(`r.created_at >= $${params.length}`)
    }
    if (filter.to) {
      params.push(filter.to)
      conditions.push(`r.created_at <= $${params.length}`)
    }

    const result = await this.database.query<InvoiceReturnRow & { invoice_number: string }>(
      `SELECT r.id, r.organization_id, r.workspace_id, r.invoice_id, r.return_number,
              r.subtotal_amount, r.discount_amount, r.tax_amount, r.total_amount,
              r.refund_payment_method_code, r.notes, r.reason, r.exchange_id, r.created_at,
              r.qr_code, r.seller_name,
              r.seller_vat_number, r.seller_address, i.invoice_number,
              (r.zatca_signed_xml IS NOT NULL) AS zatca_signed, r.zatca_status,
              r.zatca_reported_at, r.zatca_last_error, r.zatca_last_error_ar
         FROM pos_invoice_returns r
         JOIN pos_invoices i ON i.id = r.invoice_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY r.created_at DESC`,
      params
    )
    if (result.rows.length === 0) return []

    const returnIds = result.rows.map((row) => row.id)
    const idPlaceholders = returnIds.map((_, index) => `$${index + 1}`).join(", ")
    const itemsResult = await this.database.query<InvoiceReturnItemRow>(
      `SELECT id, return_id, invoice_item_id, product_id, product_name, unit_price, quantity,
              net_amount, tax_amount
         FROM pos_invoice_return_items
        WHERE return_id IN (${idPlaceholders})`,
      returnIds
    )
    const itemsByReturn = new Map<string, InvoiceReturnItemView[]>()
    for (const row of itemsResult.rows) {
      const list = itemsByReturn.get(row.return_id) ?? []
      list.push(mapReturnItem(row))
      itemsByReturn.set(row.return_id, list)
    }

    const paymentsResult = await this.database.query<InvoiceReturnPaymentRow>(
      `SELECT return_id, payment_method_code, amount
         FROM pos_invoice_return_payments
        WHERE return_id IN (${idPlaceholders})`,
      returnIds
    )
    const paymentsByReturn = new Map<string, InvoiceReturnPaymentView[]>()
    for (const row of paymentsResult.rows) {
      const list = paymentsByReturn.get(row.return_id) ?? []
      list.push(mapReturnPayment(row))
      paymentsByReturn.set(row.return_id, list)
    }

    return result.rows.map((row) =>
      mapReturn(
        row,
        row.invoice_number,
        itemsByReturn.get(row.id) ?? [],
        paymentsByReturn.get(row.id) ?? []
      )
    )
  }

  private async findReturnById(
    organizationId: string,
    returnId: string
  ): Promise<InvoiceReturnView | null> {
    const result = await this.database.query<InvoiceReturnRow & { invoice_number: string }>(
      `SELECT r.id, r.organization_id, r.workspace_id, r.invoice_id, r.return_number,
              r.subtotal_amount, r.discount_amount, r.tax_amount, r.total_amount,
              r.refund_payment_method_code, r.notes, r.reason, r.exchange_id, r.created_at,
              r.qr_code, r.seller_name,
              r.seller_vat_number, r.seller_address, i.invoice_number,
              (r.zatca_signed_xml IS NOT NULL) AS zatca_signed, r.zatca_status,
              r.zatca_reported_at, r.zatca_last_error, r.zatca_last_error_ar
         FROM pos_invoice_returns r
         JOIN pos_invoices i ON i.id = r.invoice_id
        WHERE r.organization_id = $1 AND r.id = $2`,
      [organizationId, returnId]
    )
    const row = result.rows[0]
    if (!row) return null

    const itemsResult = await this.database.query<InvoiceReturnItemRow>(
      `SELECT id, return_id, invoice_item_id, product_id, product_name, unit_price, quantity,
              net_amount, tax_amount
         FROM pos_invoice_return_items
        WHERE return_id = $1`,
      [returnId]
    )
    const paymentsResult = await this.database.query<InvoiceReturnPaymentRow>(
      `SELECT return_id, payment_method_code, amount
         FROM pos_invoice_return_payments
        WHERE return_id = $1`,
      [returnId]
    )
    return mapReturn(
      row,
      row.invoice_number,
      itemsResult.rows.map(mapReturnItem),
      paymentsResult.rows.map(mapReturnPayment)
    )
  }

  // Delegates to the shared products/stock-consumption.ts module -- extracted so
  // MadarOrdersService can reuse the exact same consumption/availability/apply logic for online
  // orders instead of duplicating it. Kept as private methods with the same names/signatures so
  // every call site in this class is unaffected by the extraction.
  private async computeStockConsumption(
    organizationId: string,
    lines: StockConsumptionLine[]
  ): Promise<StockConsumptionResult> {
    return computeStockConsumptionShared(this.database, organizationId, lines)
  }

  private async assertStockAvailability(
    consumption: StockConsumptionResult,
    nameByProduct: Map<string, string>
  ): Promise<void> {
    return assertStockAvailabilityShared(this.database, consumption, nameByProduct, (name) =>
      INVOICE_ERRORS.outOfStockSaleNotAllowed(name)
    )
  }

  private async applyStockConsumption(
    consumption: StockConsumptionResult,
    sign: 1 | -1,
    branch: { organizationId: string; workspaceId: string | null }
  ): Promise<void> {
    return applyStockConsumptionShared(this.database, consumption, sign, branch)
  }

  // Seller identity as of right now, read straight from organizations.settings -- the same jsonb
  // an owner edits from Settings (SettingsDashboard.tsx's storeName/taxNumber/addressShort
  // fields; see command-handlers.ts's updateOrganization). This is intentionally NOT cached or
  // passed in from the caller: create() re-reads it fresh on every sale and then snapshots the
  // result onto the invoice row, so today's sale reflects today's tax profile even if it changes
  // again tomorrow, while an already-issued invoice never does.
  private async loadSellerSnapshot(organizationId: string): Promise<{
    name: string
    vatNumber: string | null
    address: string | null
    // The Saudi "national address," individually -- Settings -> الإعدادات العامة (see
    // OrganizationSettings.buildingNumber/street/secondaryNumber/district/postalCode/city on the
    // frontend). Only ever consumed by the ZATCA Phase 2 invoice XML's structured PostalAddress
    // (see zatca-ubl-invoice.ts) -- `address` above stays the short free-text snapshot everything
    // else (the DB column, the printed receipt) already used before Phase 2 existed.
    structuredAddress: ZatcaUblAddress | null
    // Settings -> الضرائب's "تطبيق الضريبة تلقائياً على المنتجات" toggle -- false means this
    // organization has deliberately chosen not to charge tax at all (e.g. not yet VAT-registered),
    // so create() charges 0% instead of the configured default rate. Defaults to true (the
    // existing, always-taxed behavior) when unset, so nothing changes for an organization that
    // has never touched this setting.
    autoApplyTax: boolean
  }> {
    const result = await this.database.query<{ name: string; settings: Record<string, unknown> }>(
      `SELECT name, settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const row = result.rows[0]
    const settings = row?.settings ?? {}
    const storeName = typeof settings.storeName === "string" ? settings.storeName.trim() : ""
    const taxNumber = typeof settings.taxNumber === "string" ? settings.taxNumber.trim() : ""
    const addressShort =
      typeof settings.addressShort === "string" ? settings.addressShort.trim() : ""
    const asTrimmedString = (value: unknown): string | null =>
      typeof value === "string" && value.trim() ? value.trim() : null
    const streetName = asTrimmedString(settings.street)
    const buildingNumber = asTrimmedString(settings.buildingNumber)
    const plotIdentification = asTrimmedString(settings.secondaryNumber)
    const citySubdivisionName = asTrimmedString(settings.district)
    const cityName = asTrimmedString(settings.city)
    const postalZone = asTrimmedString(settings.postalCode)
    const hasAnyStructuredField =
      streetName ||
      buildingNumber ||
      plotIdentification ||
      citySubdivisionName ||
      cityName ||
      postalZone

    return {
      name: storeName || row?.name || "",
      vatNumber: taxNumber || null,
      address: addressShort || null,
      structuredAddress: hasAnyStructuredField
        ? {
            streetName,
            buildingNumber,
            plotIdentification,
            citySubdivisionName,
            cityName,
            postalZone,
          }
        : null,
      autoApplyTax: settings.taxAutoApplyToProducts !== false,
    }
  }

  // One invoice, or null -- for sending it elsewhere (e.g. as a PDF on WhatsApp).
  async get(organizationId: string, id: string): Promise<InvoiceView | null> {
    if (!UUID_PATTERN.test(id)) return null
    return this.findById(organizationId, id)
  }

  private async findById(organizationId: string, id: string): Promise<InvoiceView | null> {
    const result = await this.database.query<InvoiceRow>(
      `${INVOICE_SELECT} WHERE organization_id = $1 AND id = $2`,
      [organizationId, id]
    )
    return this.loadInvoiceView(result.rows[0])
  }

  private async findByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string
  ): Promise<InvoiceView | null> {
    const result = await this.database.query<InvoiceRow>(
      `${INVOICE_SELECT} WHERE organization_id = $1 AND idempotency_key = $2`,
      [organizationId, idempotencyKey]
    )
    return this.loadInvoiceView(result.rows[0])
  }

  private async loadInvoiceView(row: InvoiceRow | undefined): Promise<InvoiceView | null> {
    if (!row) return null

    const [itemRows, paymentRows] = await Promise.all([
      this.database.query<InvoiceItemRow>(
        `SELECT id, invoice_id, product_id, variant_id, product_name, unit_price, quantity,
                 line_total, discount_amount, net_amount, tax_amount, returned_quantity,
                 promotion_id, promotion_name, promotion_discount_amount
           FROM pos_invoice_items
          WHERE invoice_id = $1`,
        [row.id]
      ),
      this.database.query<InvoicePaymentRow>(
        `SELECT invoice_id, payment_method_code, amount
           FROM pos_invoice_payments
          WHERE invoice_id = $1`,
        [row.id]
      ),
    ])
    return mapInvoice(row, itemRows.rows.map(mapItem), paymentRows.rows.map(mapPayment))
  }
}
