import type { AuthenticatedActor } from "../../application/dto/identity-dtos"
import { ERRORS } from "../../application/errors/IdentityError"
import {
  availabilityQuerySchema,
  bookingActiveSchema,
  bookingImageSchema,
  bookingCouponSchema,
  bookingPromotionSchema,
  bookingCreateSchema,
  bookingGiftCardSchema,
  bookingListQuerySchema,
  bookingLookupQuerySchema,
  bookingNotesSchema,
  bookingApplePaySchema,
  bookingAssistantCodeSchema,
  bookingCancelAnswerSchema,
  bookingCashierSaleSchema,
  bookingCashierShiftSchema,
  bookingCheckInSchema,
  bookingPageExtrasSchema,
  bookingDirectorySchema,
  bookingAssistantDecisionSchema,
  bookingAssistantFormSchema,
  bookingAssistantMessageSchema,
  bookingAssistantPhoneSchema,
  bookingAssistantVoiceSchema,
  bookingPaymentKeySchema,
  bookingPaymentSchema,
  bookingPlanSchema,
  bookingProviderSchema,
  bookingQuoteSchema,
  bookingRangeQuerySchema,
  bookingRescheduleSchema,
  bookingResourceSchema,
  bookingReviewPublishSchema,
  bookingSellPlanSchema,
  bookingImportSchema,
  bookingServiceSchema,
  bookingSettingsSchema,
  bookingStatusSchema,
  bookingTimeOffSchema,
  bookingWaitlistCloseSchema,
  bookingWaitlistSchema,
  publicBookingSchema,
  publicAccountProfileSchema,
  publicMoveSchema,
  publicMoveTimesSchema,
  publicOpenDaysSchema,
  publicApplePaySessionSchema,
  publicCancelRequestSchema,
  publicPaymentSchema,
  publicQuoteSchema,
  publicReviewSchema,
  publicSignInCodeSchema,
  publicSignInSchema,
  publicWaitlistSchema,
} from "../../booking/schemas"
import {
  bookingCalendarFeed,
  bookingCalendarToken,
  type BookingInvoicer,
  registeredBookingMessenger,
} from "../../booking/automation"
import type { BookingAccounts } from "../../booking/accounts"
import { BookingAbandonedCarts } from "../../booking/abandoned"
import { BookingPageExtras } from "../../booking/page-extras"
import type { BookingApplePay } from "../../booking/apple-pay"
import type { BookingAssistant } from "../../booking/assistant"
import type { AssistantSpeech, AssistantWhatsApp } from "../../booking/assistant-channels"
import type { BookingCashier } from "../../booking/cashier"
import type { BookingDirectory } from "../../booking/directory"
import type { BookingPayments } from "../../booking/payments"
import type { BookingService } from "../../booking/service"
import type { PostgresDatabase } from "../../infrastructure/postgres/database"

type Send = (status: number, body: unknown) => void

const query = (url: URL) => Object.fromEntries(url.searchParams.entries())
const unavailable = { code: "BOOKING_UNAVAILABLE", message: "Booking is unavailable." }

// Every /v1/booking/* route (the Booking app). The subscription itself is checked before this is
// reached (subscriptions/app-access.ts); here it is the person's own permission: booking:view to
// see the calendar, booking:manage to change anything.
export async function handleBookingRoute(input: {
  method: string
  url: URL
  actor: AuthenticatedActor
  service: BookingService | null
  // Issues a finished visit's invoice; absent where invoices cannot be issued.
  invoicer: BookingInvoicer | null
  payments: BookingPayments | null
  applePay: BookingApplePay | null
  assistant: BookingAssistant | null
  // Selling services at the counter (booking/cashier.ts).
  cashier: BookingCashier | null
  // Madar's public directory of booking businesses (booking/directory.ts).
  directory: BookingDirectory | null
  // Talking to the assistant by voice, and on WhatsApp (booking/assistant-channels.ts).
  assistantSpeech: AssistantSpeech | null
  assistantWhatsApp: AssistantWhatsApp | null
  database: PostgresDatabase | null
  // Saves a picture and answers with its address; absent where files cannot be kept.
  uploadImage:
    | ((organizationId: string, body: Buffer, contentType: string) => Promise<string>)
    | null
  send: Send
  readJsonBody: () => Promise<unknown>
}): Promise<boolean> {
  const { method, url, actor, service } = input
  if (!url.pathname.startsWith("/v1/booking/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  const requireView = () => {
    if (!actor.modulePermissions.includes("booking:view")) throw ERRORS.forbidden()
  }
  const requireManage = () => {
    if (!actor.modulePermissions.includes("booking:manage")) throw ERRORS.forbidden()
  }
  const org = actor.organizationId
  const path = url.pathname.slice("/v1/booking".length)
  // The key of the customer's own link opens their booking page, where it can be cancelled or
  // moved: only for the people who may change bookings.
  const shown = <T extends { publicToken: string }>(booking: T): T =>
    actor.modulePermissions.includes("booking:manage") ? booking : { ...booking, publicToken: "" }
  const body = () => input.readJsonBody()

  // A picture for the public page or a service. Kept beside the product pictures, a folder the
  // live storage already accepts uploads into.
  if (method === "POST" && path === "/images") {
    requireManage()
    if (!input.uploadImage) {
      return send(503, { code: "BOOKING_UPLOAD_UNAVAILABLE", message: "Uploads are unavailable." })
    }
    const payload = bookingImageSchema.parse(await body())
    const buffer = Buffer.from(payload.dataBase64, "base64")
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      return send(422, { code: "BOOKING_IMAGE_TOO_LARGE", message: "An image of up to 5 MB." })
    }
    return send(201, { url: await input.uploadImage(org, buffer, payload.contentType) })
  }

  if (path === "/settings") {
    if (method === "GET") {
      requireView()
      return send(200, await service.getSettings(org))
    }
    if (method === "PUT") {
      requireManage()
      return send(200, await service.updateSettings(org, bookingSettingsSchema.parse(await body())))
    }
  }

  // The calendar feed's address, for a calendar program to follow. POST makes a new one, which
  // closes the old.
  if (path === "/calendar-feed" && input.database) {
    if (method === "GET") requireView()
    else if (method === "POST") requireManage()
    else return false
    const token = await bookingCalendarToken(input.database, service, org, method === "POST")
    return send(200, { token })
  }

  // The business's Moyasar secret key: saved once Moyasar accepts it, never sent back.
  if (method === "PUT" && path === "/settings/payment-key" && input.payments) {
    requireManage()
    await input.payments.saveSecretKey(org, bookingPaymentKeySchema.parse(await body()).secretKey)
    return send(200, await service.getSettings(org))
  }

  // The booking page's search-engine wording and its advertising pixels.
  if (path === "/page-extras" && input.database) {
    const extras = new BookingPageExtras(input.database)
    if (method === "GET") {
      requireView()
      return send(200, await extras.get(org))
    }
    if (method === "PUT") {
      requireManage()
      await service.getSettings(org)
      return send(200, await extras.save(org, bookingPageExtrasSchema.parse(await body())))
    }
  }

  // السلات المتروكة: online bookings never paid for, and whether the customer came back.
  if (method === "GET" && path === "/abandoned") {
    requireView()
    return send(200, await new BookingAbandonedCarts(service).list(org))
  }

  // «احجز مع مدار»: whether the business is listed in Madar's public directory, and asking.
  if (path === "/directory" && input.directory) {
    if (method === "GET") {
      requireView()
      return send(200, await input.directory.listing(org))
    }
    if (method === "PUT") {
      requireManage()
      await service.getSettings(org)
      return send(200, await input.directory.save(org, bookingDirectorySchema.parse(await body())))
    }
  }

  // The cashier's drawer: this person's open shift, opening one and closing it.
  if (path.startsWith("/cashier/shift") && input.cashier) {
    const by = { userId: actor.userId, workspaceId: actor.workspaceId ?? null }
    if (method === "GET" && path === "/cashier/shift") {
      requireView()
      return send(200, { shift: await input.cashier.shift(org, by) })
    }
    if (method === "POST" && path === "/cashier/shift") {
      requireManage()
      const { cash } = bookingCashierShiftSchema.parse(await body())
      return send(201, { shift: await input.cashier.openShift(org, by, cash) })
    }
    if (method === "POST" && path === "/cashier/shift/close") {
      requireManage()
      const { cash } = bookingCashierShiftSchema.parse(await body())
      return send(200, await input.cashier.closeShift(org, by, cash))
    }
  }

  // The cashier: how a sale can be paid, and a sale (each service a finished, paid visit with
  // its invoice).
  if (path === "/cashier" && input.cashier) {
    if (method === "GET") {
      requireView()
      return send(200, await input.cashier.options(org))
    }
    if (method === "POST") {
      requireManage()
      const sale = bookingCashierSaleSchema.parse(await body())
      return send(
        201,
        await input.cashier.sell(org, sale, {
          userId: actor.userId,
          workspaceId: actor.workspaceId ?? null,
        })
      )
    }
  }

  // «مساعد مدار»: the person's conversation with the assistant, a new message, starting over,
  // and their answer to an action it prepared (which runs with their own permission).
  if (path.startsWith("/assistant") && input.assistant) {
    requireView()
    const person = {
      organizationId: org,
      userId: actor.userId,
      workspaceId: actor.workspaceId ?? null,
      canManage: actor.modulePermissions.includes("booking:manage"),
    }
    // Every answer carries the conversation, whether the microphone is offered, and where the
    // person's WhatsApp link stands.
    const whole = async (conversation: Awaited<ReturnType<BookingAssistant["conversation"]>>) => ({
      ...conversation,
      voice: conversation.available && ((await input.assistantSpeech?.ready()) ?? false),
      whatsapp: (await input.assistantWhatsApp?.status(person)) ?? null,
    })
    if (path === "/assistant") {
      if (method === "GET")
        return send(200, await whole(await input.assistant.conversation(person)))
      if (method === "DELETE") return send(200, await whole(await input.assistant.clear(person)))
    }
    if (method === "POST" && path === "/assistant/messages") {
      const { message } = bookingAssistantMessageSchema.parse(await body())
      return send(200, await whole(await input.assistant.send(person, message)))
    }
    // A recording: written down by the speech service, then a message like any other.
    if (method === "POST" && path === "/assistant/voice" && input.assistantSpeech) {
      const recording = bookingAssistantVoiceSchema.parse(await body())
      const heard = await input.assistantSpeech.transcribe(
        Buffer.from(recording.audioBase64, "base64"),
        recording.mimeType
      )
      return send(200, { ...(await whole(await input.assistant.send(person, heard))), heard })
    }
    const decision = path.match(/^\/assistant\/actions\/([^/]+)$/)
    if (method === "POST" && decision) {
      const { accept } = bookingAssistantDecisionSchema.parse(await body())
      return send(200, await whole(await input.assistant.decide(person, decision[1], accept)))
    }
    // The person's answers to a form the assistant showed.
    const form = path.match(/^\/assistant\/forms\/([^/]+)$/)
    if (method === "POST" && form) {
      const { answers } = bookingAssistantFormSchema.parse(await body())
      return send(200, await whole(await input.assistant.answerForm(person, form[1], answers)))
    }
    // The person's own WhatsApp number: a code goes to it, the code proves it, or it is let go.
    if (input.assistantWhatsApp) {
      if (method === "POST" && path === "/assistant/whatsapp") {
        const { phone } = bookingAssistantPhoneSchema.parse(await body())
        return send(200, await input.assistantWhatsApp.start(person, phone))
      }
      if (method === "POST" && path === "/assistant/whatsapp/verify") {
        const { code } = bookingAssistantCodeSchema.parse(await body())
        return send(200, await input.assistantWhatsApp.verify(person, code))
      }
      if (method === "DELETE" && path === "/assistant/whatsapp") {
        return send(200, await input.assistantWhatsApp.unlink(person))
      }
    }
  }

  // Apple Pay on the business's own address: where it stands, the verification file and the
  // switch, and whether the file is really answered at that address.
  if (path === "/settings/apple-pay" && input.applePay) {
    if (method === "GET") {
      requireView()
      return send(200, await input.applePay.status(org))
    }
    if (method === "PUT") {
      requireManage()
      await service.getSettings(org)
      return send(200, await input.applePay.save(org, bookingApplePaySchema.parse(await body())))
    }
  }
  if (method === "POST" && path === "/settings/apple-pay/check" && input.applePay) {
    requireManage()
    return send(200, await input.applePay.check(org))
  }

  if (method === "GET" && path === "/overview") {
    requireView()
    return send(200, await service.overview(org, bookingRangeQuerySchema.parse(query(url))))
  }

  if (path === "/services") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listServices(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.createService(org, bookingServiceSchema.parse(await body())))
    }
  }
  // "Service" products from the products list that can become booking services.
  if (method === "GET" && path === "/services/products") {
    requireView()
    return send(200, { items: await service.linkableProducts(org) })
  }
  if (method === "POST" && path === "/services/import") {
    requireManage()
    const { productIds } = bookingImportSchema.parse(await body())
    return send(201, { items: await service.importProducts(org, productIds) })
  }
  const serviceMatch = path.match(/^\/services\/([^/]+)$/)
  if (serviceMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.updateService(org, serviceMatch[1], bookingServiceSchema.parse(await body()))
      )
    }
    if (method === "DELETE") {
      await service.removeService(org, serviceMatch[1])
      return send(200, { ok: true })
    }
  }

  if (path === "/providers") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listProviders(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.createProvider(
          org,
          actor.workspaceId ?? null,
          bookingProviderSchema.parse(await body())
        )
      )
    }
  }
  const providerMatch = path.match(/^\/providers\/([^/]+)$/)
  if (providerMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.updateProvider(
          org,
          providerMatch[1],
          bookingProviderSchema.parse(await body())
        )
      )
    }
    if (method === "DELETE") {
      await service.removeProvider(org, providerMatch[1])
      return send(200, { ok: true })
    }
  }

  if (path === "/time-off") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listTimeOff(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.createTimeOff(org, bookingTimeOffSchema.parse(await body())))
    }
  }
  const timeOffMatch = path.match(/^\/time-off\/([^/]+)$/)
  if (timeOffMatch && method === "DELETE") {
    requireManage()
    await service.deleteTimeOff(org, timeOffMatch[1])
    return send(200, { ok: true })
  }

  if (method === "GET" && path === "/availability") {
    requireView()
    return send(
      200,
      await service.availability(org, availabilityQuerySchema.parse(query(url)), { online: false })
    )
  }

  // Rooms and equipment.
  if (path === "/resources") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listResources(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.saveResource(org, null, bookingResourceSchema.parse(await body()))
      )
    }
  }
  const resourceMatch = path.match(/^\/resources\/([^/]+)$/)
  if (resourceMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.saveResource(org, resourceMatch[1], bookingResourceSchema.parse(await body()))
      )
    }
    if (method === "DELETE") {
      await service.removeResource(org, resourceMatch[1])
      return send(200, { ok: true })
    }
  }

  // The waiting list.
  if (path === "/waitlist") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.listWaitlist(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.addToWaitlist(org, bookingWaitlistSchema.parse(await body()), "staff")
      )
    }
  }
  const waitMatch = path.match(/^\/waitlist\/([^/]+)\/close$/)
  if (waitMatch && method === "POST") {
    requireManage()
    await service.closeWaitlist(
      org,
      waitMatch[1],
      bookingWaitlistCloseSchema.parse(await body()).status
    )
    return send(200, { ok: true })
  }

  const seriesMatch = path.match(/^\/series\/([^/]+)\/cancel$/)
  if (seriesMatch && method === "POST") {
    requireManage()
    return send(200, await service.cancelSeries(org, seriesMatch[1]))
  }

  // What a booking would cost, before it is made.
  if (method === "POST" && path === "/quote") {
    requireView()
    return send(
      200,
      await service.quoteBooking(org, bookingQuoteSchema.parse(await body()), { online: false })
    )
  }
  if (method === "GET" && path === "/customers/search") {
    requireView()
    return send(200, {
      items: await service.searchCustomers(org, url.searchParams.get("q") ?? ""),
    })
  }
  if (method === "GET" && path === "/customers/lookup") {
    requireView()
    return send(
      200,
      await service.lookupCustomer(org, bookingLookupQuerySchema.parse(query(url)).phone)
    )
  }

  // Coupons and gift cards.
  if (path === "/coupons") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.extras.listCoupons(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.extras.createCoupon(org, bookingCouponSchema.parse(await body()))
      )
    }
  }
  const couponMatch = path.match(/^\/coupons\/([^/]+)$/)
  if (couponMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.extras.updateCoupon(
          org,
          couponMatch[1],
          bookingCouponSchema.parse(await body())
        )
      )
    }
    if (method === "DELETE") {
      await service.extras.removeCoupon(org, couponMatch[1])
      return send(200, { ok: true })
    }
  }
  // Automatic offers.
  if (path === "/promotions") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.extras.listPromotions(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.extras.createPromotion(org, bookingPromotionSchema.parse(await body()))
      )
    }
  }
  const promotionMatch = path.match(/^\/promotions\/([^/]+)$/)
  if (promotionMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.extras.updatePromotion(
          org,
          promotionMatch[1],
          bookingPromotionSchema.parse(await body())
        )
      )
    }
    if (method === "DELETE") {
      await service.extras.removePromotion(org, promotionMatch[1])
      return send(200, { ok: true })
    }
  }
  if (path === "/gift-cards") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.extras.listGiftCards(org) })
    }
    if (method === "POST") {
      requireManage()
      const { sendWhatsApp, ...details } = bookingGiftCardSchema.parse(await body())
      const card = await service.extras.createGiftCard(org, details)
      // How the automatic message went, when one was asked for: the business sends the card by
      // hand whenever this is anything but "sent".
      const whatsapp = sendWhatsApp
        ? ((await registeredBookingMessenger()
            ?.gift(org, card)
            .catch(() => "failed" as const)) ?? "failed")
        : null
      return send(201, { ...card, whatsapp })
    }
  }
  const giftSend = path.match(/^\/gift-cards\/([^/]+)\/whatsapp$/)
  if (giftSend && method === "POST") {
    requireManage()
    const card = (await service.extras.listGiftCards(org)).find((entry) => entry.id === giftSend[1])
    if (!card) return send(404, { code: "BOOKING_NOT_FOUND", message: "Gift card not found." })
    return send(200, {
      whatsapp:
        (await registeredBookingMessenger()
          ?.gift(org, card)
          .catch(() => "failed" as const)) ?? "failed",
    })
  }
  const giftMatch = path.match(/^\/gift-cards\/([^/]+)\/active$/)
  if (giftMatch && method === "POST") {
    requireManage()
    return send(
      200,
      await service.extras.setGiftCardActive(
        org,
        giftMatch[1],
        bookingActiveSchema.parse(await body()).isActive
      )
    )
  }

  // Packages and memberships: what is on sale, and what customers hold.
  if (path === "/plans") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.extras.listPlans(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(201, await service.extras.createPlan(org, bookingPlanSchema.parse(await body())))
    }
  }
  const planMatch = path.match(/^\/plans\/([^/]+)$/)
  if (planMatch) {
    requireManage()
    if (method === "PUT") {
      return send(
        200,
        await service.extras.updatePlan(org, planMatch[1], bookingPlanSchema.parse(await body()))
      )
    }
    if (method === "DELETE") {
      await service.extras.removePlan(org, planMatch[1])
      return send(200, { ok: true })
    }
  }
  if (path === "/customer-plans") {
    if (method === "GET") {
      requireView()
      return send(200, { items: await service.extras.listCustomerPlans(org) })
    }
    if (method === "POST") {
      requireManage()
      return send(
        201,
        await service.extras.sellPlan(org, bookingSellPlanSchema.parse(await body()))
      )
    }
  }
  const heldMatch = path.match(/^\/customer-plans\/([^/]+)\/cancel$/)
  if (heldMatch && method === "POST") {
    requireManage()
    await service.extras.cancelCustomerPlan(org, heldMatch[1])
    return send(200, { ok: true })
  }

  if (method === "GET" && path === "/reviews") {
    requireView()
    return send(200, { items: await service.extras.listReviews(org) })
  }
  const reviewMatch = path.match(/^\/reviews\/([^/]+)\/publish$/)
  if (reviewMatch && method === "POST") {
    requireManage()
    await service.extras.setReviewPublished(
      org,
      reviewMatch[1],
      bookingReviewPublishSchema.parse(await body()).isPublished
    )
    return send(200, { ok: true })
  }

  if (path === "/bookings") {
    if (method === "GET") {
      requireView()
      const items = await service.listBookings(org, bookingListQuerySchema.parse(query(url)))
      return send(200, { items: items.map(shown) })
    }
    if (method === "POST") {
      requireManage()
      const payload = bookingCreateSchema.parse(await body())
      const by = { userId: actor.userId, workspaceId: actor.workspaceId ?? null }
      // A repeating booking answers with every visit made and the weeks left out.
      if (payload.repeat) {
        return send(201, await service.createSeries(org, { ...payload, ...payload.repeat }, by))
      }
      return send(201, await service.createBooking(org, payload, { source: "staff", ...by }))
    }
  }
  const bookingMatch = path.match(
    /^\/bookings\/([^/]+)(\/(reschedule|status|payment|notes|invoice|refund|cancel-request|check-in))?$/
  )
  if (bookingMatch) {
    const [, id, , action] = bookingMatch
    if (method === "GET" && !action) {
      requireView()
      return send(200, shown(await service.getBooking(org, id)))
    }
    if (method === "POST" && action) {
      requireManage()
      if (action === "reschedule") {
        return send(
          200,
          await service.rescheduleBooking(org, id, bookingRescheduleSchema.parse(await body()))
        )
      }
      if (action === "status") {
        const payload = bookingStatusSchema.parse(await body())
        return send(
          200,
          await service.setStatus(org, id, payload.status, {
            reason: payload.reason,
            by: "staff",
            userId: actor.userId,
          })
        )
      }
      // The customer arrived at the door, or the mark is taken back.
      if (action === "check-in") {
        const { arrived } = bookingCheckInSchema.parse(await body())
        return send(200, shown(await service.checkIn(org, id, arrived)))
      }
      // The staff's answer to a customer who asked to cancel after the deadline.
      if (action === "cancel-request") {
        const { accept } = bookingCancelAnswerSchema.parse(await body())
        return send(200, shown(await service.answerCancelRequest(org, id, accept, actor.userId)))
      }
      if (action === "refund") {
        if (!input.payments) return send(503, unavailable)
        return send(200, await input.payments.refund(org, id))
      }
      if (action === "invoice") {
        if (!input.invoicer) {
          return send(503, { code: "BOOKING_INVOICE_UNAVAILABLE", message: "Invoices are off." })
        }
        const invoiced = await input.invoicer.issue(org, id, actor.userId)
        return send(200, {
          ...invoiced,
          invoiceUrl: invoiced.invoiceId ? input.invoicer.linkFor(invoiced.invoiceId) : null,
        })
      }
      if (action === "payment") {
        return send(
          200,
          await service.setPayment(org, id, bookingPaymentSchema.parse(await body()))
        )
      }
      return send(
        200,
        await service.setNotes(org, id, bookingNotesSchema.parse(await body()).notes)
      )
    }
  }

  return false
}

// The public booking page's routes: no login. `limit` answers whether this caller may go on
// (per address), so guessing page addresses or flooding a business with bookings is slowed.
export async function handlePublicBookingRoute(input: {
  method: string
  url: URL
  service: BookingService | null
  payments: BookingPayments | null
  applePay: BookingApplePay | null
  directory: BookingDirectory | null
  // The customer's own account on a page (booking/accounts.ts).
  accounts: BookingAccounts | null
  database: PostgresDatabase | null
  send: Send
  sendRaw: (status: number, body: string, headers: Record<string, string>) => void
  readJsonBody: () => Promise<unknown>
  limit: (bucket: string, max: number, windowMs: number) => Promise<boolean>
}): Promise<boolean> {
  const { method, url, service } = input
  if (!url.pathname.startsWith("/v1/public/booking/")) return false
  const send = (status: number, body: unknown) => {
    input.send(status, body)
    return true
  }
  if (!service) return send(503, unavailable)
  const limited = () =>
    send(429, { code: "BOOKING_RATE_LIMITED", message: "Too many requests. Try again shortly." })
  if (!(await input.limit("booking_public", 120, 60_000))) return limited()
  const path = url.pathname.slice("/v1/public/booking".length)

  // The calendar feed a calendar program follows: bookings as events.
  const feed = path.match(/^\/calendar\/([^/]+?)(?:\.ics)?$/)
  if (feed && method === "GET" && input.database) {
    const calendar = await bookingCalendarFeed(
      input.database,
      service,
      decodeURIComponent(feed[1]),
      url.searchParams.get("provider")
    )
    if (calendar === null) {
      return send(404, { code: "BOOKING_NOT_FOUND", message: "Calendar not found." })
    }
    input.sendRaw(200, calendar, {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=300",
    })
    return true
  }

  const gift = path.match(/^\/gifts\/([^/]+)$/)
  if (gift && method === "GET") {
    return send(200, await service.publicGift(decodeURIComponent(gift[1])))
  }

  // «احجز مع مدار»: the businesses Madar lists, by city and kind.
  if (method === "GET" && path === "/directory" && input.directory) {
    return send(
      200,
      await input.directory.entries({
        city: url.searchParams.get("city"),
        category: url.searchParams.get("category"),
        search: url.searchParams.get("q"),
      })
    )
  }

  // The verification file of the business whose own address this is, for the website to answer
  // Apple and Moyasar with.
  if (method === "GET" && path === "/apple-pay-file" && input.applePay) {
    const file = await input.applePay.fileForHost(url.searchParams.get("host") ?? "")
    if (file === null) return send(404, { code: "BOOKING_NOT_FOUND", message: "No file." })
    input.sendRaw(200, file, { "content-type": "text/plain; charset=utf-8" })
    return true
  }

  const manage = path.match(
    /^\/manage\/([^/]+)(\/(cancel|cancel-request|review|payment|times|move|apple-pay|apple-pay-session))?$/
  )
  if (manage) {
    const token = decodeURIComponent(manage[1])
    // Apple Pay for this booking's payment: the address it works on, then Apple's check of it.
    if (method === "GET" && manage[3] === "apple-pay") {
      return send(200, { applePay: (await input.applePay?.forBooking(token)) ?? null })
    }
    if (method === "POST" && manage[3] === "apple-pay-session" && input.applePay) {
      if (!(await input.limit("booking_public_payment", 20, 10 * 60_000))) return limited()
      const { validation_url } = publicApplePaySessionSchema.parse(await input.readJsonBody())
      return send(200, await input.applePay.session(token, validation_url))
    }
    if (method === "GET" && !manage[2]) return send(200, await service.publicBooking(token))
    // The customer moves their own booking: the free times of a day, then the move itself.
    if (method === "GET" && manage[3] === "times") {
      const { date } = publicMoveTimesSchema.parse(Object.fromEntries(url.searchParams))
      return send(200, await service.publicMoveTimes(token, date))
    }
    if (method === "POST" && manage[3] === "move") {
      if (!(await input.limit("booking_public_move", 20, 10 * 60_000))) return limited()
      const { startsAt } = publicMoveSchema.parse(await input.readJsonBody())
      return send(200, await service.publicMove(token, startsAt))
    }
    if (method === "POST" && manage[3] === "cancel-request") {
      if (!(await input.limit("booking_public_move", 20, 10 * 60_000))) return limited()
      const { note } = publicCancelRequestSchema.parse(await input.readJsonBody())
      return send(200, await service.publicRequestCancel(token, note))
    }
    if (method === "POST" && manage[3] === "cancel") {
      return send(200, await service.publicCancel(token))
    }
    if (method === "POST" && manage[3] === "payment" && input.payments) {
      // Guessing payment ids against a booking is slowed.
      if (!(await input.limit("booking_public_payment", 20, 10 * 60_000))) return limited()
      const outcome = await input.payments.confirm(
        token,
        publicPaymentSchema.parse(await input.readJsonBody()).paymentId
      )
      return send(200, { ...outcome, booking: await service.publicBooking(token) })
    }
    if (method === "POST" && manage[3] === "review") {
      return send(
        200,
        await service.publicReview(token, publicReviewSchema.parse(await input.readJsonBody()))
      )
    }
    return false
  }

  // A customer's own account on a page: their bookings and what they were told.
  const account = path.match(/^\/pages\/([^/]+)\/account\/([^/]+)(\/(read|profile))?$/)
  if (account && input.accounts) {
    const [accountSlug, accountToken] = [account[1], account[2]].map(decodeURIComponent)
    if (method === "POST" && account[4] === "read") {
      await input.accounts.markRead(accountSlug, accountToken)
      return send(200, { ok: true })
    }
    // The customer changes the name they go by.
    if (method === "POST" && account[4] === "profile") {
      const { name } = publicAccountProfileSchema.parse(await input.readJsonBody())
      return send(200, await input.accounts.rename(accountSlug, accountToken, name))
    }
    if (method === "GET" && !account[3]) {
      return send(
        200,
        url.searchParams.get("brief")
          ? await input.accounts.brief(accountSlug, accountToken)
          : await input.accounts.account(accountSlug, accountToken)
      )
    }
  }

  // Signing in to that account by phone: a code on WhatsApp, then the code typed back.
  const signIn = path.match(/^\/pages\/([^/]+)\/sign-in(\/verify)?$/)
  if (signIn && input.accounts) {
    const signInSlug = decodeURIComponent(signIn[1])
    if (method === "GET" && !signIn[2]) {
      return send(200, { offered: await input.accounts.signInOffered(signInSlug) })
    }
    if (method === "POST" && !signIn[2]) {
      if (!(await input.limit("booking_public_sign_in", 10, 10 * 60_000))) return limited()
      const { phone } = publicSignInSchema.parse(await input.readJsonBody())
      return send(200, await input.accounts.startSignIn(signInSlug, phone))
    }
    if (method === "POST" && signIn[2]) {
      // Guessing codes is slowed (each code also allows only a few wrong tries).
      if (!(await input.limit("booking_public_sign_in_code", 20, 10 * 60_000))) return limited()
      return send(
        200,
        await input.accounts.finishSignIn(
          signInSlug,
          publicSignInCodeSchema.parse(await input.readJsonBody())
        )
      )
    }
  }

  const page = path.match(/^\/pages\/([^/]+)(\/(availability|days|bookings|quote|waitlist))?$/)
  if (!page) return false
  const slug = decodeURIComponent(page[1])
  if (method === "GET" && !page[3]) {
    // The page, with its search-engine wording and its advertising pixels.
    const found = await service.publicPage(slug)
    const extras = input.database ? await new BookingPageExtras(input.database).publicFor(slug) : {}
    return send(200, { ...found, ...extras })
  }
  if (method === "GET" && page[3] === "availability") {
    const parsed = availabilityQuerySchema.parse(query(url))
    return send(200, await service.publicAvailability(slug, parsed))
  }
  // Which of the coming days have a free time: many days worked out in one answer, so slower
  // callers are held back more than on a single day.
  if (method === "GET" && page[3] === "days") {
    if (!(await input.limit("booking_public_days", 30, 60_000))) return limited()
    return send(200, await service.publicOpenDays(slug, publicOpenDaysSchema.parse(query(url))))
  }
  if (method === "POST" && page[3] === "waitlist") {
    if (!(await input.limit("booking_public_create", 8, 10 * 60_000))) return limited()
    const payload = publicWaitlistSchema.parse(await input.readJsonBody())
    if (payload.website) return send(201, { id: null })
    return send(
      201,
      input.accounts
        ? await input.accounts.joinWaitlist(slug, payload)
        : await service.publicJoinWaitlist(slug, payload)
    )
  }
  if (method === "POST" && page[3] === "quote") {
    // Trying codes one after another is slowed.
    if (!(await input.limit("booking_public_quote", 40, 10 * 60_000))) return limited()
    return send(
      200,
      await service.publicQuote(slug, publicQuoteSchema.parse(await input.readJsonBody()))
    )
  }
  if (method === "POST" && page[3] === "bookings") {
    if (!(await input.limit("booking_public_create", 8, 10 * 60_000))) return limited()
    const payload = publicBookingSchema.parse(await input.readJsonBody())
    // The trap field: a person never fills it in. Answer as if it worked and keep nothing.
    if (payload.website) return send(201, { token: null, booking: null })
    return send(
      201,
      input.accounts
        ? await input.accounts.book(slug, payload)
        : await service.publicCreate(slug, payload)
    )
  }
  return false
}
