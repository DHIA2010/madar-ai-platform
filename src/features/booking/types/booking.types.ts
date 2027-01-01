// Mirrors identity-platform/booking/service.ts.

export type BookingStatus = "pending" | "confirmed" | "completed" | "cancelled" | "no_show"
export const BOOKING_STATUSES: BookingStatus[] = [
  "pending",
  "confirmed",
  "completed",
  "cancelled",
  "no_show",
]
export const TIME_OFF_KINDS = ["vacation", "sick", "break", "holiday", "other"] as const
export type TimeOffKind = (typeof TIME_OFF_KINDS)[number]

export interface BookingSettings {
  slug: string | null
  onlineEnabled: boolean
  // How the public page looks.
  coverUrl: string | null
  logoUrl: string | null
  tagline: string | null
  accentColor: string | null
  instagramUrl: string | null
  mapUrl: string | null
  gallery: string[]
  displayName: string | null
  description: string | null
  phone: string | null
  address: string | null
  slotIntervalMinutes: number
  leadTimeMinutes: number
  advanceDays: number
  autoConfirm: boolean
  cancellationAllowed: boolean
  cancellationDeadlineMinutes: number
  reviewsEnabled: boolean
  whatsappConfirmation: boolean
  whatsappReminder: boolean
  // A review asked for on WhatsApp a couple of hours after a finished visit.
  whatsappReview: boolean
  reminderHoursBefore: number
  invoiceOnCompletion: boolean
  calendarToken: string | null
  paymentMode: "off" | "deposit" | "full"
  depositPercent: number
  moyasarPublishableKey: string | null
  moyasarSecretSet: boolean
}

// The same service in several sizes, and extras taken with it.
export interface ServiceOption {
  id?: string | null
  name: string
  durationMinutes: number
  price: number
}
export interface ServiceAddon {
  id?: string | null
  name: string
  price: number
  extraMinutes: number
}

// A product from the products list that can become a booking service.
export interface LinkableProduct {
  id: string
  name: string
  isService: boolean
  category: string | null
  price: number
  durationMinutes: number
  imageUrl: string | null
}

export interface BookingServiceItem {
  id: string
  // The cashier product this service is the same thing as, when it was brought in from the
  // products list: their names and prices follow each other.
  productId?: string | null
  name: string
  description: string | null
  category: string | null
  durationMinutes: number
  price: number
  bufferMinutes: number
  capacity: number
  color: string | null
  imageUrl: string | null
  visibility: "published" | "internal"
  isActive: boolean
  options: ServiceOption[]
  addons: ServiceAddon[]
  bundleServiceIds: string[]
  resourceIds: string[]
}

export interface BookingResource {
  id: string
  name: string
  kind: "room" | "equipment"
  quantity: number
  isActive: boolean
}
export type BookingResourceInput = Omit<BookingResource, "id">

export interface WaitlistEntry {
  id: string
  serviceId: string
  serviceName: string
  providerId: string | null
  providerName: string | null
  customerName: string
  customerPhone: string | null
  preferredDate: string
  note: string | null
  source: "staff" | "online"
  createdAt: string
  // The first time that has opened on the day they asked for, if any.
  openTime: string | null
}

export interface BookingSeriesResult {
  seriesId: string
  created: Booking[]
  skipped: Array<{ startsAt: string; code: string }>
}
export type BookingServiceInput = Omit<BookingServiceItem, "id">

export interface WorkingPeriod {
  weekday: number
  startMinute: number
  endMinute: number
}

export interface BookingProvider {
  id: string
  workspaceId: string | null
  userId: string | null
  name: string
  title: string | null
  phone: string | null
  color: string | null
  imageUrl: string | null
  isActive: boolean
  commissionRate: number
  serviceIds: string[]
  hours: WorkingPeriod[]
}
export type BookingProviderInput = Pick<
  BookingProvider,
  | "name"
  | "title"
  | "phone"
  | "color"
  | "imageUrl"
  | "isActive"
  | "commissionRate"
  | "serviceIds"
  | "hours"
>

export interface BookingTimeOff {
  id: string
  providerId: string | null
  startsAt: string
  endsAt: string
  kind: TimeOffKind
  note: string | null
}

export interface Booking {
  id: string
  number: number
  serviceId: string
  serviceName: string
  serviceColor: string | null
  providerId: string
  providerName: string
  // The customer left the choice of provider open online; the system picked this one.
  providerUnchosen: boolean
  customerId: string | null
  customerName: string
  customerPhone: string | null
  partySize: number
  startsAt: string
  endsAt: string
  price: number
  status: BookingStatus
  paymentStatus: "unpaid" | "paid"
  paymentMethod: string | null
  source: "staff" | "online"
  notes: string | null
  customerNotes: string | null
  cancelReason: string | null
  cancelledBy: string | null
  // The customer asked to cancel after the deadline: waiting for the staff, or kept by them.
  cancelRequest: "requested" | "rejected" | null
  cancelRequestNote: string | null
  // When the customer arrived, as registered at the door.
  checkedInAt: string | null
  publicToken: string
  createdAt: string
  optionName: string | null
  addons: Array<{ id: string; name: string; price: number }>
  subtotal: number
  discount: number
  couponCode: string | null
  // The automatic offer that applied, and its part of the discount.
  promotionName: string | null
  promotionDiscount: number
  giftAmount: number
  loyaltyPoints: number
  loyaltyDiscount: number
  loyaltyEarned: number
  customerPlanId: string | null
  commissionAmount: number
  invoiceId: string | null
  invoiceNumber: string | null
  confirmationSentAt: string | null
  reminderSentAt: string | null
  seriesId: string | null
  paymentDue: number
  paidOnline: number
  refundedOnline: number
  paymentExpiresAt: string | null
}

// What a price depends on beyond the service.
export interface BookingPricingInput {
  optionId?: string | null
  addonIds?: string[]
  couponCode?: string | null
  giftCode?: string | null
  customerPlanId?: string | null
  redeemPoints?: number | null
}

export interface BookingCreateInput extends BookingPricingInput {
  serviceId: string
  providerId: string | null
  startsAt: string
  customerName: string
  customerPhone: string | null
  partySize: number
  notes: string | null
  force: boolean
  // Every so many weeks, this many visits in all.
  repeat?: { everyWeeks: number; count: number } | null
}

export interface BookingQuote {
  optionId: string | null
  optionName: string | null
  addons: Array<{ id: string; name: string; price: number }>
  durationMinutes: number
  subtotal: number
  discount: number
  coupon: { id: string; code: string } | null
  // The automatic offer that applied, and its part of `discount`.
  promotion: { id: string; name: string } | null
  promotionDiscount: number
  loyaltyPoints: number
  loyaltyDiscount: number
  gift: { id: string; code: string } | null
  giftAmount: number
  customerPlanId: string | null
  total: number
}

// An automatic offer: a discount on a visit's price that needs no code.
export interface BookingPromotion {
  id: string
  name: string
  kind: "percent" | "fixed"
  value: number
  maxDiscount: number | null
  // The days of the visit it runs on.
  startsOn: string | null
  endsOn: string | null
  // 0 is Sunday. Empty means every day of the week.
  daysOfWeek: number[]
  // Empty means every service.
  serviceIds: string[]
  isActive: boolean
  bookingCount: number
  discountTotal: number
}
export type BookingPromotionInput = Omit<BookingPromotion, "id" | "bookingCount" | "discountTotal">

export interface BookingCoupon {
  id: string
  code: string
  kind: "percent" | "fixed"
  value: number
  maxDiscount: number | null
  minAmount: number
  startsOn: string | null
  endsOn: string | null
  usageLimit: number | null
  perCustomerLimit: number | null
  usedCount: number
  serviceIds: string[]
  isActive: boolean
}
export type BookingCouponInput = Omit<BookingCoupon, "id" | "usedCount">

export interface BookingGiftCard {
  id: string
  code: string
  initialAmount: number
  balance: number
  purchaserName: string | null
  recipientName: string | null
  recipientPhone: string | null
  message: string | null
  expiresOn: string | null
  isActive: boolean
  createdAt: string
  shareToken: string
}

// How sending a gift card on WhatsApp by itself went.
export type GiftWhatsApp = "sent" | "no_phone" | "limit" | "failed"

// A gift card as the person it is for sees it, on the page behind their link.
export interface PublicGift {
  business: {
    name: string
    logoUrl: string | null
    accentColor: string | null
    slug: string | null
  }
  recipientName: string | null
  purchaserName: string | null
  message: string | null
  amount: number
  balance: number
  code: string | null
  expiresOn: string | null
  state: "ready" | "used" | "expired" | "stopped"
}

export interface BookingPlan {
  id: string
  kind: "package" | "membership"
  name: string
  description: string | null
  price: number
  uses: number | null
  validityDays: number
  serviceIds: string[]
  isActive: boolean
}
export type BookingPlanInput = Omit<BookingPlan, "id">

export interface BookingCustomerPlan {
  id: string
  planId: string
  planName: string
  kind: "package" | "membership"
  customerId: string | null
  customerName: string
  customerPhone: string | null
  usesTotal: number | null
  usesLeft: number | null
  startsOn: string
  expiresOn: string
  status: "active" | "cancelled"
  pricePaid: number
  serviceIds: string[]
  usable: boolean
  createdAt: string
}

export interface BookingCustomerLookup {
  customerId: string | null
  name: string | null
  points: number
  plans: BookingCustomerPlan[]
}

export interface BookingReview {
  id: string
  bookingId: string
  providerId: string | null
  providerName: string | null
  serviceName: string | null
  customerName: string
  rating: number
  comment: string | null
  isPublished: boolean
  createdAt: string
}

export interface Slot {
  startsAt: string
  time: string
  providerIds: string[]
  remaining: number
}

export interface BookingOverview {
  range: { from: string; to: string }
  totals: {
    bookings: number
    // The working time that was booked: minutes booked, minutes the staff were there to be
    // booked, and the share (null when nobody's hours are set or the period is too long).
    bookedMinutes: number
    workingMinutes: number
    occupancy: number | null
    // People who came for the first time in the period, and people who had come before.
    newCustomers: number
    returningCustomers: number
    pending: number
    confirmed: number
    completed: number
    cancelled: number
    noShow: number
    online: number
    revenue: number
    expected: number
    collected: number
    discounts: number
    commissions: number
  }
  services: Array<{ name: string; bookings: number; value: number }>
  providers: Array<{
    name: string
    bookings: number
    bookedMinutes: number
    occupancy: number | null
    value: number
    commission: number
  }>
  hours: number[]
  today: Booking[]
}

// The public booking page.
export interface PublicBookingPage {
  // The page's search-engine wording and advertising pixels, where the business set them.
  seoTitle?: string | null
  seoDescription?: string | null
  pixels?: {
    meta: string | null
    snap: string | null
    tiktok: string | null
    ga: string | null
    gtm: string | null
  }
  name: string
  logoUrl: string | null
  coverUrl: string | null
  tagline: string | null
  accentColor: string | null
  instagramUrl: string | null
  mapUrl: string | null
  gallery: string[]
  description: string | null
  phone: string | null
  address: string | null
  advanceDays: number
  cancellationAllowed: boolean
  cancellationDeadlineMinutes: number
  autoConfirm: boolean
  services: Array<{
    id: string
    name: string
    description: string | null
    category: string | null
    imageUrl: string | null
    durationMinutes: number
    price: number
    capacity: number
    options: Array<Required<ServiceOption> & { id: string }>
    addons: Array<Required<ServiceAddon> & { id: string }>
    // The automatic offer running on it (the best one). With days of the week, it is for visits
    // on those days only.
    offer: {
      name: string
      kind: "percent" | "fixed"
      value: number
      daysOfWeek: number[]
      endsOn: string | null
    } | null
    providerIds: string[]
  }>
  providers: Array<{ id: string; name: string; title: string | null; imageUrl: string | null }>
  reviews: {
    average: number | null
    count: number
    latest: Array<{
      customerName: string
      rating: number
      comment: string | null
      serviceName: string | null
      createdAt: string
    }>
  } | null
}

// «مساعد مدار» (server: booking/assistant.ts): the conversation, and the action a message may
// carry -- prepared by the assistant, done only when the person confirms it.
export interface AssistantActionView {
  kind:
    | "create_booking"
    | "create_service"
    | "set_booking_status"
    | "move_booking"
    | "request_payment"
    | "create_provider"
    | "update_service"
    | "create_time_off"
    | "ask"
  serviceName?: string
  providerName?: string | null
  customerName?: string
  customerPhone?: string | null
  startsAt?: string
  price?: number
  durationMinutes?: number
  bookingNumber?: number
  status?: "confirmed" | "cancelled" | "completed" | "no_show"
  // A booking being moved: where it is now.
  previousStartsAt?: string
  // A new staff member: what they give, their days (0 is Sunday) and hours.
  serviceNames?: string[]
  workDays?: number[]
  startMinute?: number
  endMinute?: number
  // Time off: until when, and why.
  endsAt?: string
  note?: string | null
  // A service being changed: only what changes.
  newName?: string
  newPrice?: number
  newDurationMinutes?: number
  newActive?: boolean
  // A form the assistant shows: its title and fields.
  title?: string
  fields?: Array<{
    key: string
    label: string
    type: "text" | "number" | "phone" | "choice" | "date" | "time"
    options?: string[]
    required?: boolean
  }>
}

export interface AssistantMessage {
  id: string
  role: "user" | "assistant"
  content: string
  createdAt: string
  action: {
    view: AssistantActionView
    status: "pending" | "done" | "declined" | "failed"
    bookingId: string | null
    // The reason it could not be done, as one of the booking error codes.
    error: string | null
    // A payment link that was made: the customer's page, and a WhatsApp chat with it written.
    link: string | null
    whatsappLink: string | null
  } | null
}

// A booking page's search wording, its pixels and how findable it is.
export interface BookingPageExtras {
  seoTitle: string | null
  seoDescription: string | null
  pixels: NonNullable<PublicBookingPage["pixels"]>
  score: number
  missing: string[]
}

// السلات المتروكة: online bookings never paid for.
export interface AbandonedCarts {
  items: Array<{
    bookingId: string
    number: number
    customerName: string
    customerPhone: string | null
    serviceId: string
    serviceName: string
    startsAt: string
    price: number
    leftAt: string
    recovered: boolean
  }>
  waiting: number
  openValue: number
  recovered: number
}

// «احجز مع مدار»: whether the business is in Madar's public directory.
export interface BookingDirectoryListing {
  listed: boolean
  // Where its request stands with Madar; null while it has not asked.
  status: "pending" | "approved" | "rejected" | null
  city: string | null
  category: "salon" | "barber" | "clinic" | "spa" | "sports" | "other"
  // False while the booking page is closed: it cannot be listed.
  pageOpen: boolean
}

// A sale at the booking cashier: each service sold is a finished, paid visit with its invoice.
export interface CashierSale {
  total: number
  // The sale's one tax invoice.
  invoiceId: string
  invoiceNumber: string
  visits: Array<{
    id: string
    number: number
    serviceName: string
    providerName: string
    price: number
  }>
  products: Array<{ name: string; quantity: number; price: number }>
}

// The cashier's open shift: what it has sold and the cash its drawer should hold.
export interface CashierShift {
  id: string
  number: number | null
  openedAt: string
  openingCash: number
  sales: number
  invoices: number
  expectedCash: number
}

// A sale in the cashier's list of today's orders: its invoice.
export interface CashierOrder {
  id: string
  invoiceNumber: string
  customerName: string | null
  totalAmount: number
  createdAt: string
}

// One of the business's customers, as the cashier finds them by name or mobile.
export interface CashierCustomer {
  id: string
  name: string
  phone: string | null
}

// A product the cashier can sell beside the services (price as the customer pays it).
export interface CashierProduct {
  id: string
  name: string
  category: string | null
  price: number
}

// The person's own WhatsApp number linked to the assistant.
export interface AssistantWhatsAppStatus {
  available: boolean
  phone: string | null
  verified: boolean
  // Madar's number to write to.
  number: string | null
}

export interface AssistantConversation {
  // False where the assistant is not set up on this server.
  available: boolean
  messages: AssistantMessage[]
  usage: { used: number; limit: number }
  // Whether the microphone is offered.
  voice: boolean
  whatsapp: AssistantWhatsAppStatus | null
  // After a recording: what was heard.
  heard?: string
}

// Apple Pay on the business's own address (server: booking/apple-pay.ts).
export interface BookingApplePay {
  available: boolean
  host: string | null
  fileSet: boolean
  enabled: boolean
  // Switched on for an address the page no longer has.
  moved: boolean
}

export interface PublicBooking {
  number: number
  status: BookingStatus
  serviceName: string
  // Empty when the customer chose "anyone available": decided on arrival.
  providerName: string | null
  customerName: string
  serviceId: string
  partySize: number
  startsAt: string
  endsAt: string
  price: number
  optionName: string | null
  addons: string[]
  subtotal: number
  reduction: number
  canReview: boolean
  review: { rating: number; comment: string | null } | null
  // Still to be paid online for the booking to stand, with what Moyasar's form needs.
  payment: {
    amount: number
    publishableKey: string
    bookingId: string
    expiresAt: string | null
    full: boolean
  } | null
  paidOnline: number
  refundedOnline: number
  business: {
    name: string
    logoUrl: string | null
    phone: string | null
    address: string | null
    slug: string | null
    accentColor: string | null
    // Where the business is, for "directions".
    mapUrl: string | null
  }
  canCancel: boolean
  // Too late to cancel online: the customer can ask, and the staff answer.
  canRequestCancel: boolean
  cancelRequest: "requested" | "rejected" | null
  // The customer may move it to another time themselves (the same rule as cancelling).
  canMove: boolean
  cancelDeadline: string
}

// One coming day on a booking page: how many free times it has, and the first of them.
export interface OpenDay {
  date: string
  times: number
  first: string | null
}

// A customer's own account on a business's page.
export type AccountNoticeKind =
  | "confirmed"
  | "cancelled"
  | "rescheduled"
  | "completed"
  | "waitlist_booked"
  | "waitlist_removed"

export interface PublicAccountBooking {
  token: string
  number: number
  status: BookingStatus
  serviceName: string
  providerName: string | null
  startsAt: string
  endsAt: string
  price: number
  serviceId: string
  needsPayment: boolean
  canCancel: boolean
  canMove: boolean
  canReview: boolean
  // The stars the customer gave this visit, once they did.
  rating: number | null
}

export interface PublicAccount {
  name: string
  phone: string | null
  // The number was proved with a code: the account shows every booking made for it.
  verified: boolean
  memberSince: string
  visits: number
  // Packages and memberships bought for this number (a proved account only).
  plans: Array<{
    id: string
    name: string
    kind: string
    usesTotal: number | null
    usesLeft: number | null
    expiresOn: string
    usable: boolean
  }>
  upcoming: PublicAccountBooking[]
  past: PublicAccountBooking[]
  waitlist: Array<{
    id: string
    serviceName: string
    preferredDate: string
    status: "waiting" | "booked" | "removed"
    createdAt: string
  }>
  notices: Array<{
    id: string
    kind: AccountNoticeKind
    params: { serviceName?: string; startsAt?: string | null; date?: string | null }
    read: boolean
    createdAt: string
  }>
  unread: number
}
