import type { BookingService, BookingView } from "./service"

// السلات المتروكة: customers who started a booking online and never paid for it. A booking that
// asks for payment holds its time for a quarter of an hour and is then let go (cancelled, reason
// "unpaid") -- those are the carts left behind. Each is shown with whether the customer came
// back since (a later booking under the same number), and the staff remind the others by hand.

const DAY_MS = 24 * 60 * 60_000
const RIYADH_OFFSET_MS = 3 * 60 * 60_000
const dayOf = (instant: number) => new Date(instant + RIYADH_OFFSET_MS).toISOString().slice(0, 10)

export interface AbandonedCart {
  bookingId: string
  number: number
  customerName: string
  customerPhone: string | null
  serviceId: string
  serviceName: string
  // The visit they had chosen, and what it cost.
  startsAt: string
  price: number
  leftAt: string
  // They booked again afterwards: nothing to remind them of.
  recovered: boolean
}

export class BookingAbandonedCarts {
  constructor(
    private readonly bookings: BookingService,
    private readonly now: () => Date = () => new Date()
  ) {}

  async list(organizationId: string, days = 30) {
    const nowMs = this.now().getTime()
    // Bookings are found by the day of the visit: the carts of the last `days` days were for
    // visits from then up to the furthest day a customer can book ahead.
    const all = await this.bookings.listBookings(organizationId, {
      from: dayOf(nowMs - days * DAY_MS),
      to: dayOf(nowMs + 120 * DAY_MS),
    })
    const left = all.filter(
      (booking) =>
        booking.status === "cancelled" &&
        booking.cancelReason === "unpaid" &&
        booking.source === "online" &&
        new Date(booking.createdAt).getTime() >= nowMs - days * DAY_MS
    )
    const came = (cart: BookingView) =>
      all.some(
        (other) =>
          other.id !== cart.id &&
          other.status !== "cancelled" &&
          new Date(other.createdAt).getTime() >= new Date(cart.createdAt).getTime() &&
          (cart.customerPhone
            ? other.customerPhone === cart.customerPhone
            : other.customerName === cart.customerName)
      )
    const items: AbandonedCart[] = left
      .map((booking) => ({
        bookingId: booking.id,
        number: booking.number,
        customerName: booking.customerName,
        customerPhone: booking.customerPhone,
        serviceId: booking.serviceId,
        serviceName: booking.serviceName,
        startsAt: booking.startsAt,
        price: booking.price,
        leftAt: booking.createdAt,
        recovered: came(booking),
      }))
      .sort((a, b) => b.leftAt.localeCompare(a.leftAt))
    const open = items.filter((item) => !item.recovered)
    return {
      items,
      waiting: open.length,
      openValue: Math.round(open.reduce((sum, item) => sum + item.price, 0) * 100) / 100,
      recovered: items.length - open.length,
    }
  }
}
