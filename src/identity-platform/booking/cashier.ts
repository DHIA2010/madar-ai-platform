import { IdentityError } from "../application/errors/IdentityError"
import type { PosShiftsService } from "../pos/shifts-service"
import type { BookingInvoicer } from "./automation"
import type { BookingService, BookingView } from "./service"

// The cashier of Madar Booking: selling services at the counter to someone who walked in, with
// no appointment. Each service sold is a visit recorded as it happens -- made now, paid, and
// finished -- so it lands in the same reports, commissions, loyalty and books as a booked
// visit. Products can be sold beside them, and the whole sale goes on one tax invoice.

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const WALK_IN = "عميل نقدي"
const MAX_ITEMS = 20

export interface CashierSaleInput {
  // One of the business's own customers, when picked; otherwise the name and mobile typed.
  customerId?: string | null
  customerName?: string | null
  customerPhone?: string | null
  // The way it was paid, one of the branch's own counter methods.
  paymentMethod: string
  // Services sold: each becomes a visit.
  items: Array<{ serviceId: string; providerId: string }>
  // Products sold beside them: lines on the same invoice.
  products?: Array<{ productId: string; quantity: number }>
}

export interface CashierSale {
  total: number
  // The sale's one tax invoice.
  invoiceId: string
  invoiceNumber: string
  visits: Array<Pick<BookingView, "id" | "number" | "serviceName" | "providerName" | "price">>
  products: Array<{ name: string; quantity: number; price: number }>
}

// The cashier's drawer for the day: the shift this person has open, with what it has sold so
// far and the cash that should be in the drawer.
export interface CashierShift {
  id: string
  number: number | null
  openedAt: string
  openingCash: number
  sales: number
  invoices: number
  expectedCash: number
}

export class BookingCashier {
  constructor(
    private readonly bookings: BookingService,
    // Absent where invoices cannot be issued: the cashier is then closed.
    private readonly invoicer: BookingInvoicer | null,
    private readonly now: () => Date = () => new Date(),
    // The same shifts as the POS cashier's; absent where they cannot be kept.
    private readonly shifts: PosShiftsService | null = null
  ) {}

  // The shift this person has open at their branch, if any.
  async shift(
    organizationId: string,
    by: { userId: string; workspaceId: string | null }
  ): Promise<CashierShift | null> {
    if (!this.shifts || !this.invoicer) return null
    const workspaceId = await this.invoicer.branchOf(organizationId, by.workspaceId)
    if (!workspaceId) return null
    const open = (await this.shifts.list(organizationId, workspaceId)).find(
      (shift) => shift.status === "open" && shift.cashierUserId === by.userId
    )
    if (!open) return null
    const detail = await this.shifts.getDetail(organizationId, open.id)
    return {
      id: open.id,
      number: open.shiftNumber,
      openedAt: open.openedAt,
      openingCash: open.openingCashAmount,
      sales: detail.totalSales,
      invoices: detail.invoiceCount,
      expectedCash: detail.cashSummary.expectedCashAmount,
    }
  }

  // Opens this person's shift with the cash counted into the drawer.
  async openShift(
    organizationId: string,
    by: { userId: string; workspaceId: string | null },
    openingCash: number
  ): Promise<CashierShift | null> {
    if (!this.shifts || !this.invoicer) {
      throw refuse("BOOKING_CASHIER_SHIFTS_UNAVAILABLE", "Shifts are not available.", 503)
    }
    if (await this.shift(organizationId, by)) {
      throw refuse("BOOKING_CASHIER_SHIFT_OPEN", "A shift is already open.")
    }
    const workspaceId = await this.invoicer.branchOf(organizationId, by.workspaceId)
    if (!workspaceId) {
      throw refuse("BOOKING_INVOICE_NO_BRANCH", "The organization has no branch.")
    }
    await this.shifts.open({
      organizationId,
      workspaceId,
      cashierUserId: by.userId,
      openedBy: by.userId,
      openingCashAmount: openingCash,
      openingNotes: null,
    })
    return this.shift(organizationId, by)
  }

  // Closes it with the cash counted out of the drawer, and says how far that is from what the
  // drawer should hold.
  async closeShift(
    organizationId: string,
    by: { userId: string; workspaceId: string | null },
    countedCash: number
  ): Promise<{ expectedCash: number; countedCash: number; difference: number; sales: number }> {
    const open = await this.shift(organizationId, by)
    if (!this.shifts || !open) {
      throw refuse("BOOKING_CASHIER_NO_SHIFT", "No shift is open.")
    }
    await this.shifts.close({
      organizationId,
      id: open.id,
      closedBy: by.userId,
      closingCashAmount: countedCash,
      closingNotes: null,
    })
    return {
      expectedCash: open.expectedCash,
      countedCash,
      difference: Math.round((countedCash - open.expectedCash) * 100) / 100,
      sales: open.sales,
    }
  }

  // What the cashier screen needs besides the services and the staff: how it can be paid, and
  // the products that can be sold with them.
  async options(organizationId: string) {
    return {
      methods: (await this.invoicer?.counterMethods(organizationId)) ?? [],
      products: (await this.invoicer?.saleProducts(organizationId)) ?? [],
    }
  }

  async sell(
    organizationId: string,
    input: CashierSaleInput,
    by: { userId: string; workspaceId: string | null }
  ): Promise<CashierSale> {
    const wanted = input.products ?? []
    if (
      (input.items.length === 0 && wanted.length === 0) ||
      input.items.length + wanted.length > MAX_ITEMS
    ) {
      throw refuse("BOOKING_CASHIER_EMPTY", "Add a service or a product to sell.", 422)
    }
    if (!this.invoicer) {
      throw refuse("BOOKING_INVOICE_UNAVAILABLE", "Invoices are not available.", 503)
    }
    const options = await this.options(organizationId)
    if (!options.methods.some((method) => method.code === input.paymentMethod)) {
      throw refuse("BOOKING_CASHIER_METHOD", "Choose a way of paying the branch accepts.", 422)
    }
    // Everything is checked before anything is sold, so a sale is never left half made.
    const [services, providers] = await Promise.all([
      this.bookings.listServices(organizationId),
      this.bookings.listProviders(organizationId),
    ])
    for (const item of input.items) {
      const service = services.find((one) => one.id === item.serviceId && one.isActive)
      const provider = providers.find((one) => one.id === item.providerId && one.isActive)
      if (!service || !provider) {
        throw refuse("BOOKING_CASHIER_ITEM", "A service or a staff member is no longer there.", 422)
      }
    }
    const sold = wanted.map((line) => {
      const product = options.products.find((one) => one.id === line.productId)
      if (!product || !(line.quantity >= 1)) {
        throw refuse("BOOKING_CASHIER_ITEM", "A product is no longer there.", 422)
      }
      return { name: product.name, quantity: line.quantity, price: product.price }
    })
    const name = input.customerName?.trim() || WALK_IN
    const phone = input.customerPhone?.trim() || null
    // One after the other from this minute, so two services with the same person do not sit on
    // top of each other in the calendar.
    const nextStart = new Map<string, number>()
    const start = Math.floor(this.now().getTime() / 60_000) * 60_000
    const made: BookingView[] = []
    for (const item of input.items) {
      const service = services.find((one) => one.id === item.serviceId)!
      const startsAt = nextStart.get(item.providerId) ?? start
      nextStart.set(item.providerId, startsAt + service.durationMinutes * 60_000)
      const booking = await this.bookings.createBooking(
        organizationId,
        {
          serviceId: item.serviceId,
          providerId: item.providerId,
          startsAt: new Date(startsAt).toISOString(),
          customerId: input.customerId ?? null,
          customerName: name,
          customerPhone: phone,
          partySize: 1,
          force: true,
          addonIds: [],
        },
        { source: "staff", userId: by.userId, workspaceId: by.workspaceId }
      )
      await this.bookings.setPayment(organizationId, booking.id, {
        paid: true,
        method: input.paymentMethod,
      })
      made.push(booking)
    }
    // One invoice for the whole sale. If it cannot be issued, the visits just made are taken
    // back, so nothing is left sold without an invoice.
    let invoice: { id: string; invoiceNumber: string }
    try {
      invoice = await this.invoicer.issueSale(organizationId, {
        bookingIds: made.map((booking) => booking.id),
        products: wanted,
        methodCode: input.paymentMethod,
        userId: by.userId,
        customerName: name === WALK_IN ? null : name,
        customerPhone: phone,
      })
    } catch (error) {
      for (const booking of made) {
        await this.bookings
          .setStatus(organizationId, booking.id, "cancelled", { by: "staff", reason: "sale" })
          .catch(() => undefined)
      }
      throw error
    }
    // Finished: each visit already carries the sale's invoice, so finishing issues no other.
    const visits: CashierSale["visits"] = []
    for (const booking of made) {
      const done = await this.bookings.setStatus(organizationId, booking.id, "completed", {
        by: "staff",
        userId: by.userId,
      })
      visits.push({
        id: done.id,
        number: done.number,
        serviceName: done.serviceName,
        providerName: done.providerName,
        price: done.price,
      })
    }
    const total =
      visits.reduce((sum, visit) => sum + visit.price, 0) +
      sold.reduce((sum, line) => sum + line.price * line.quantity, 0)
    return {
      total: Math.round(total * 100) / 100,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      visits,
      products: sold,
    }
  }
}
