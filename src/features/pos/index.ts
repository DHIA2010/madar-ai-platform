// What other features may use of the cashier: its invoices (Booking prints and sends the invoice
// of a finished visit through them).
export { posInvoicesService } from "./services/pos-invoices.service"
// The tax rates (Products prints VAT-inclusive prices on shelf labels with them).
export { type TaxRate, taxRatesService } from "./services/tax-rates.service"
