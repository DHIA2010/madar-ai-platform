import { IdentityError } from "../application/errors/IdentityError"
import type { BookingInvoicer } from "./automation"
import type { BookingService, BookingView } from "./service"

// The cashier of Madar Booking: selling services at the counter to someone who walked in, with
// no appointment. Each service sold is a visit recorded as it happens -- made now, paid, and
// finished -- so it lands in the same reports, commissions, loyalty and books as a booked
// visit, and its tax invoice is issued the same way (one invoice for each service sold).

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const WALK_IN = "عميل نقدي"
const MAX_ITEMS = 20

export interface CashierSaleInput {
  customerName?: string | null
  customerPhone?: string | null
  // The way it was paid, one of the branch's own counter methods.
  paymentMethod: string
  items: Array<{ serviceId: string; providerId: string }>
}

export interface CashierSale {
  total: number
  visits: Array<
    Pick<
      BookingView,
      "id" | "number" | "serviceName" | "providerName" | "price" | "invoiceId" | "invoiceNumber"
    >
  >
}

export class BookingCashier {
  constructor(
    private readonly bookings: BookingService,
    // Absent where invoices cannot be issued: the cashier is then closed.
    private readonly invoicer: BookingInvoicer | null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // What the cashier screen needs besides the services and the staff: how it can be paid.
  async options(organizationId: string) {
    return { methods: (await this.invoicer?.counterMethods(organizationId)) ?? [] }
  }

  async sell(
    organizationId: string,
    input: CashierSaleInput,
    by: { userId: string; workspaceId: string | null }
  ): Promise<CashierSale> {
    if (input.items.length === 0 || input.items.length > MAX_ITEMS) {
      throw refuse("BOOKING_CASHIER_EMPTY", "Add a service to sell.", 422)
    }
    const methods = (await this.options(organizationId)).methods
    if (!methods.some((method) => method.code === input.paymentMethod)) {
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
    const name = input.customerName?.trim() || WALK_IN
    const phone = input.customerPhone?.trim() || null
    // One after the other from this minute, so two services with the same person do not sit on
    // top of each other in the calendar.
    const nextStart = new Map<string, number>()
    const start = Math.floor(this.now().getTime() / 60_000) * 60_000
    const visits: CashierSale["visits"] = []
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
      // Finishing the visit issues its invoice (the same hook as a booked visit).
      const done = await this.bookings.setStatus(organizationId, booking.id, "completed", {
        by: "staff",
        userId: by.userId,
      })
      const invoiced = await this.bookings.getBooking(organizationId, done.id)
      visits.push({
        id: invoiced.id,
        number: invoiced.number,
        serviceName: invoiced.serviceName,
        providerName: invoiced.providerName,
        price: invoiced.price,
        invoiceId: invoiced.invoiceId,
        invoiceNumber: invoiced.invoiceNumber,
      })
    }
    return {
      total: Math.round(visits.reduce((sum, visit) => sum + visit.price, 0) * 100) / 100,
      visits,
    }
  }
}
