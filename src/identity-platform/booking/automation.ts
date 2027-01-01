import { randomBytes, randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { PosInvoicesService } from "../pos/invoices-service"
import { GIFT_CARD_CODE, type PosPaymentMethodsService } from "../pos/payment-methods-service"
import type { TaxRatesService } from "../tax/tax-rates-service"
import { invoiceLinkToken } from "../whatsapp/invoice-links"
import type { WhatsAppCustomTextsService } from "../whatsapp/custom-texts"
import type { WhatsAppMerchantConnectionService } from "../whatsapp/merchant-connection"
import { sendTemplateMessage, type TemplateDefinition } from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { WhatsAppPlatformService, WhatsAppSendingContext } from "../whatsapp/platform-config"
import {
  BOOKING_CONFIRMATION_TEMPLATE,
  BOOKING_REMINDER_TEMPLATE,
  BOOKING_REVIEW_TEMPLATE,
  LOGIN_CODE_TEMPLATE,
  GIFT_CARD_TEMPLATE,
  type WhatsAppTemplatesService,
} from "../whatsapp/templates"
import type { GiftCardView } from "./extras"
import { type BookingService, type BookingView, dayOf } from "./service"

// What the Booking app does on its own, once a business switches it on in its booking settings:
//   - WhatsApp: a confirmation when a booking is confirmed, and a reminder some hours before it.
//   - An invoice: a simplified tax invoice (through the POS invoices, so it is numbered, carries
//     the QR and is reported to ZATCA like any sale) when a visit is finished.
//   - A calendar feed: the bookings as calendar events, for Google, Apple or Outlook calendars.
// None of it may fail a booking: every send and every invoice is tried, logged and left.

type Row = Record<string, unknown>

const MINUTE = 60_000
const HOUR = 60 * MINUTE
// The same ceiling the POS invoice messages keep, counted across everything Madar's own number
// sends for one organization in a day.
const DAILY_MESSAGES_PER_ORGANIZATION = 200

const appUrl = () =>
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://app.madar.my").replace(
    /\/$/,
    ""
  )

// A template value can be neither empty nor hold a line break, and is kept short.
function param(value: string, max = 60): string {
  const clean = value.replace(/\s+/g, " ").trim()
  if (!clean) return "—"
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean
}

const riyadh = (instant: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    timeZone: "Asia/Riyadh",
    ...options,
  }).format(new Date(instant))

// ---- WhatsApp ----

type MessageKind = "booking_confirmation" | "booking_reminder" | "booking_review"

// A reminder the gateway refused is tried again on the next passes, this many times in all.
const REMINDER_TRIES = 3
// The review is asked for once the customer is home, and not for a visit long past.
// The customer is asked as soon as the visit is finished (the user's choice, 1 January 2027).
const REVIEW_AFTER_MS = 0
const REVIEW_WITHIN_MS = 48 * HOUR

export class BookingMessenger {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly bookings: BookingService,
    private readonly platform: WhatsAppPlatformService,
    private readonly templates: WhatsAppTemplatesService,
    private readonly merchantConnections: WhatsAppMerchantConnectionService | null,
    // Optional: the business's own approved wording for these messages.
    private readonly customTexts: Pick<WhatsAppCustomTextsService, "forOwnNumber"> | null = null
  ) {}

  // The number a message goes from: the business's own, when it has connected one and the
  // template is approved there; otherwise Madar's (with the business named in the message).
  private async sender(
    organizationId: string,
    template: TemplateDefinition
  ): Promise<{ context: WhatsAppSendingContext; own: boolean }> {
    const own = (await this.merchantConnections?.sendingContext(organizationId)) ?? null
    if (own) {
      try {
        await this.templates.requireApproved(template, own)
        return { context: own, own: true }
      } catch {
        // Not approved on the business's own number: Madar's number carries it instead.
      }
    }
    const context = await this.platform.sendingContext()
    await this.templates.requireApproved(template, context)
    return { context, own: false }
  }

  private async businessName(organizationId: string): Promise<string> {
    const settings = await this.bookings.getSettings(organizationId)
    if (settings.displayName) return settings.displayName
    const result = await this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [
      organizationId,
    ])
    return String(result.rows[0]?.name ?? "")
  }

  // Sends one message about one booking and records it. Returns why it was not sent, if not.
  private async send(
    organizationId: string,
    booking: BookingView,
    kind: MessageKind
  ): Promise<"sent" | "no_phone" | "limit" | "failed"> {
    const to = booking.customerPhone ? toWhatsAppNumber(booking.customerPhone) : null
    if (!to) return "no_phone"
    const template =
      kind === "booking_confirmation"
        ? BOOKING_CONFIRMATION_TEMPLATE
        : kind === "booking_reminder"
          ? BOOKING_REMINDER_TEMPLATE
          : BOOKING_REVIEW_TEMPLATE
    let wamid: string | null = null
    let error: string | null = null
    let templateName = template.name
    try {
      const link = `${appUrl()}/bk/${booking.publicToken}`
      const values =
        kind === "booking_review"
          ? [
              param(booking.customerName, 40),
              param(await this.businessName(organizationId), 50),
              param(booking.serviceName, 50),
              link,
            ]
          : [
              param(booking.customerName, 40),
              param(await this.businessName(organizationId), 50),
              param(booking.serviceName, 50),
              param(
                riyadh(booking.startsAt, { weekday: "long", day: "numeric", month: "long" }),
                40
              ),
              param(
                riyadh(booking.startsAt, { hour: "numeric", minute: "2-digit", hour12: true }),
                20
              ),
              link,
            ]
      // The business's own wording, once Meta approved it on its number; Madar's otherwise.
      const custom = this.customTexts
        ? await this.customTexts.forOwnNumber(organizationId, template, values).catch(() => null)
        : null
      const { context, own } = custom
        ? { context: custom.context, own: true }
        : await this.sender(organizationId, template)
      if (!own) {
        const sent = await this.db.query<Row>(
          `SELECT id FROM whatsapp_messages
            WHERE organization_id = $1 AND created_at > $2 AND kind <> 'booking_sign_in'`,
          [organizationId, new Date(Date.now() - 24 * HOUR).toISOString()]
        )
        if (sent.rows.length >= DAILY_MESSAGES_PER_ORGANIZATION) return "limit"
      }
      templateName = custom?.templateName ?? template.name
      wamid = await sendTemplateMessage(context.auth, context.phoneNumberId, {
        to,
        templateName,
        language: template.language,
        bodyParameters: custom?.bodyParameters ?? values,
      })
    } catch (caught) {
      error = caught instanceof Error ? caught.message.slice(0, 500) : String(caught)
    }
    await this.db
      .query(
        `INSERT INTO whatsapp_messages
           (id, organization_id, kind, reference_id, to_phone, template_name, wa_message_id,
            status, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          randomUUID(),
          organizationId,
          kind,
          booking.id,
          to,
          templateName,
          wamid,
          wamid ? "sent" : "failed",
          error,
        ]
      )
      .catch((logError: unknown) => console.error("booking.message_log_failed", logError))
    if (!wamid) console.error("booking.message_failed", { kind, bookingId: booking.id, error })
    return wamid ? "sent" : "failed"
  }

  // A gift card, sent to the person it is for from Madar's number (or the business's own): who
  // it is from, the amount and the card's link. Asked for by the business, card by card.
  async gift(
    organizationId: string,
    card: GiftCardView
  ): Promise<"sent" | "no_phone" | "limit" | "failed"> {
    const to = card.recipientPhone ? toWhatsAppNumber(card.recipientPhone) : null
    if (!to) return "no_phone"
    const template = GIFT_CARD_TEMPLATE
    let wamid: string | null = null
    let error: string | null = null
    try {
      const { context, own } = await this.sender(organizationId, template)
      if (!own) {
        const sent = await this.db.query<Row>(
          `SELECT id FROM whatsapp_messages
            WHERE organization_id = $1 AND created_at > $2 AND kind <> 'booking_sign_in'`,
          [organizationId, new Date(Date.now() - 24 * HOUR).toISOString()]
        )
        if (sent.rows.length >= DAILY_MESSAGES_PER_ORGANIZATION) return "limit"
      }
      const business = await this.businessName(organizationId)
      wamid = await sendTemplateMessage(context.auth, context.phoneNumberId, {
        to,
        templateName: template.name,
        language: template.language,
        bodyParameters: [
          param(card.recipientName ?? "عميلنا العزيز", 40),
          param(business, 50),
          param(card.purchaserName ?? business, 40),
          `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(card.initialAmount)} ر.س`,
          `${appUrl()}/bk/gift/${card.shareToken}`,
        ],
      })
    } catch (caught) {
      error = caught instanceof Error ? caught.message.slice(0, 500) : String(caught)
    }
    await this.db
      .query(
        `INSERT INTO whatsapp_messages
           (id, organization_id, kind, reference_id, to_phone, template_name, wa_message_id,
            status, error)
         VALUES ($1, $2, 'booking_gift', $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(),
          organizationId,
          card.id,
          to,
          template.name,
          wamid,
          wamid ? "sent" : "failed",
          error,
        ]
      )
      .catch((logError: unknown) => console.error("booking.message_log_failed", logError))
    if (!wamid) console.error("booking.gift_message_failed", { giftCardId: card.id, error })
    return wamid ? "sent" : "failed"
  }

  // A confirmed booking's confirmation, sent once. Claimed before sending, so two requests (or
  // two server tasks) never send it twice.
  async confirm(organizationId: string, bookingId: string): Promise<void> {
    const settings = await this.bookings.getSettings(organizationId)
    if (!settings.whatsappConfirmation) return
    const claimed = await this.db.query(
      `UPDATE bookings SET confirmation_sent_at = now()
        WHERE organization_id = $1 AND id = $2 AND confirmation_sent_at IS NULL
          AND status = 'confirmed' RETURNING id`,
      [organizationId, bookingId]
    )
    if (claimed.rows.length === 0) return
    const booking = await this.bookings.getBooking(organizationId, bookingId)
    // A booking already under way or past needs no confirmation.
    if (new Date(booking.startsAt).getTime() <= Date.now()) return
    await this.send(organizationId, booking, "booking_confirmation")
  }

  // The reminders that have come due: confirmed bookings whose start is inside the business's
  // reminder window, and that were made before that window opened (one made inside it has just
  // had its confirmation). Run every few minutes by the server.
  async runDue(now: Date = new Date()): Promise<{ sent: number; skipped: number }> {
    const businesses = await this.db.query<Row>(
      `SELECT organization_id, reminder_hours_before FROM booking_settings
        WHERE whatsapp_reminder = true`
    )
    let sent = 0
    let skipped = 0
    for (const business of businesses.rows) {
      const organizationId = String(business.organization_id)
      const window = Number(business.reminder_hours_before) * HOUR
      try {
        const due = await this.db.query<Row>(
          `SELECT id, created_at, starts_at FROM bookings
            WHERE organization_id = $1 AND status = 'confirmed' AND reminder_sent_at IS NULL
              AND starts_at > $2 AND starts_at <= $3`,
          [
            organizationId,
            // Nothing that starts within the next quarter of an hour: too late to be of use.
            new Date(now.getTime() + 15 * MINUTE).toISOString(),
            new Date(now.getTime() + window).toISOString(),
          ]
        )
        for (const row of due.rows) {
          const claimed = await this.db.query(
            `UPDATE bookings SET reminder_sent_at = now()
              WHERE id = $1 AND reminder_sent_at IS NULL RETURNING id`,
            [row.id]
          )
          if (claimed.rows.length === 0) continue
          const madeAt = new Date(String(row.created_at)).getTime()
          const startsAt = new Date(String(row.starts_at)).getTime()
          if (madeAt > startsAt - window) {
            skipped += 1
            continue
          }
          const booking = await this.bookings.getBooking(organizationId, String(row.id))
          const outcome = await this.send(organizationId, booking, "booking_reminder")
          if (outcome === "sent") sent += 1
          else skipped += 1
          // Refused for now (the day's limit, the gateway saying no): let go of, so a later
          // pass tries again -- a few times, not for ever.
          if (outcome === "failed" || outcome === "limit") {
            await this.db.query(
              `UPDATE bookings SET reminder_tries = reminder_tries + 1,
                      reminder_sent_at = CASE WHEN reminder_tries + 1 < $2 THEN NULL
                                              ELSE reminder_sent_at END
                WHERE id = $1`,
              [row.id, REMINDER_TRIES]
            )
          }
        }
      } catch (error) {
        console.error("booking.reminder_pass_failed", { organizationId, error })
      }
    }
    const reviews = await this.askForReviews(now)
    return { sent: sent + reviews.sent, skipped: skipped + reviews.skipped }
  }

  // The reviews to ask for: visits just finished (and not long ago), by businesses that take
  // reviews and switched the message on, that have no review yet. Each is claimed before it is
  // sent, so it goes once however many server tasks run the pass.
  private async askForReviews(now: Date): Promise<{ sent: number; skipped: number }> {
    const businesses = await this.db.query<Row>(
      `SELECT organization_id FROM booking_settings
        WHERE whatsapp_review = true AND reviews_enabled = true`
    )
    let sent = 0
    let skipped = 0
    for (const business of businesses.rows) {
      const result = await this.askBusinessForReviews(String(business.organization_id), now)
      sent += result.sent
      skipped += result.skipped
    }
    return { sent, skipped }
  }

  // Right after a visit is finished: its review request goes at once, without waiting for the
  // next pass (which still catches anything this missed).
  async reviewAfterCompletion(organizationId: string): Promise<void> {
    const wanted = await this.db.query<Row>(
      `SELECT organization_id FROM booking_settings
        WHERE organization_id = $1 AND whatsapp_review = true AND reviews_enabled = true`,
      [organizationId]
    )
    if (wanted.rows.length === 0) return
    // A minute ahead: the visit was stamped by the database's clock a moment ago.
    await this.askBusinessForReviews(organizationId, new Date(Date.now() + 60_000))
  }

  private async askBusinessForReviews(
    organizationId: string,
    now: Date
  ): Promise<{ sent: number; skipped: number }> {
    let sent = 0
    let skipped = 0
    try {
      const due = await this.db.query<Row>(
        `SELECT id FROM bookings
          WHERE organization_id = $1 AND status = 'completed'
            AND review_request_sent_at IS NULL
            AND completed_at <= $2 AND completed_at > $3`,
        [
          organizationId,
          new Date(now.getTime() - REVIEW_AFTER_MS).toISOString(),
          new Date(now.getTime() - REVIEW_WITHIN_MS).toISOString(),
        ]
      )
      for (const row of due.rows) {
        const claimed = await this.db.query(
          `UPDATE bookings SET review_request_sent_at = now()
            WHERE id = $1 AND review_request_sent_at IS NULL AND status = 'completed'
            RETURNING id`,
          [row.id]
        )
        if (claimed.rows.length === 0) continue
        // Already said how it went (from the link in an earlier message): nothing to ask.
        const reviewed = await this.db.query(
          `SELECT id FROM booking_reviews WHERE booking_id = $1`,
          [row.id]
        )
        if (reviewed.rows.length > 0) {
          skipped += 1
          continue
        }
        const booking = await this.bookings.getBooking(organizationId, String(row.id))
        const outcome = await this.send(organizationId, booking, "booking_review")
        if (outcome === "sent") sent += 1
        else skipped += 1
      }
    } catch (error) {
      console.error("booking.review_pass_failed", { organizationId, error })
    }
    return { sent, skipped }
  }
}

// The sign-in code for a customer's account on a booking page (booking/accounts.ts), sent on
// WhatsApp: from the business's own number where the code template is approved there, otherwise
// from Madar's.
export class BookingCodeSender {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly platform: WhatsAppPlatformService,
    private readonly templates: WhatsAppTemplatesService,
    private readonly merchantConnections: WhatsAppMerchantConnectionService | null
  ) {}

  private async sender(organizationId: string): Promise<WhatsAppSendingContext> {
    const own = (await this.merchantConnections?.sendingContext(organizationId)) ?? null
    if (own) {
      try {
        await this.templates.requireApproved(LOGIN_CODE_TEMPLATE, own)
        return own
      } catch {
        // Not approved on the business's own number: Madar's number carries it instead.
      }
    }
    const context = await this.platform.sendingContext()
    await this.templates.requireApproved(LOGIN_CODE_TEMPLATE, context)
    return context
  }

  // Whether a code can be sent at all right now (WhatsApp set up, the template approved).
  async ready(organizationId: string): Promise<boolean> {
    try {
      await this.sender(organizationId)
      return true
    } catch {
      return false
    }
  }

  // `to` is in WhatsApp's form already. Throws when Meta refuses the message.
  async send(organizationId: string, to: string, code: string): Promise<void> {
    let wamid: string | null = null
    let error: string | null = null
    try {
      const context = await this.sender(organizationId)
      wamid = await sendTemplateMessage(context.auth, context.phoneNumberId, {
        to,
        templateName: LOGIN_CODE_TEMPLATE.name,
        language: LOGIN_CODE_TEMPLATE.language,
        bodyParameters: [code],
        codeButton: code,
      })
    } catch (caught) {
      error = caught instanceof Error ? caught.message.slice(0, 500) : String(caught)
    }
    await this.db
      .query(
        `INSERT INTO whatsapp_messages
           (id, organization_id, kind, to_phone, template_name, wa_message_id, status, error)
         VALUES ($1, $2, 'booking_sign_in', $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          organizationId,
          to,
          LOGIN_CODE_TEMPLATE.name,
          wamid,
          wamid ? "sent" : "failed",
          error,
        ]
      )
      .catch((logError: unknown) => console.error("booking.message_log_failed", logError))
    if (!wamid) throw new Error(error ?? "The sign-in code was not sent.")
  }
}

let registeredMessenger: BookingMessenger | null = null
export const registerBookingMessenger = (messenger: BookingMessenger | null) => {
  registeredMessenger = messenger
}
export const registeredBookingMessenger = () => registeredMessenger

// ---- The invoice for a finished visit ----

export class BookingInvoicer {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly bookings: BookingService,
    private readonly invoices: PosInvoicesService,
    private readonly paymentMethods: PosPaymentMethodsService,
    private readonly taxRates: TaxRatesService
  ) {}

  // The branch the invoice is issued from: the booking's, else the organization's first.
  private async workspaceOf(organizationId: string, row: Row): Promise<string | null> {
    if (row.workspace_id) return String(row.workspace_id)
    const first = await this.db.query<Row>(
      `SELECT id FROM workspaces WHERE organization_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [organizationId]
    )
    return first.rows[0] ? String(first.rows[0].id) : null
  }

  // The ways of paying the business's first branch takes at the counter (cash, cards,
  // transfer...), for the booking cashier. Credit and wallet need a customer's account.
  async counterMethods(organizationId: string): Promise<Array<{ code: string; name: string }>> {
    const workspaceId = await this.workspaceOf(organizationId, {})
    if (!workspaceId) return []
    return (await this.paymentMethods.list(organizationId, workspaceId))
      .filter(
        (method) => method.enabled && !["customer_credit", "customer_wallet"].includes(method.code)
      )
      .map((method) => ({ code: method.code, name: method.name }))
  }

  // Issues the visit's tax invoice, once. The booking's prices are what the customer pays, tax
  // included, so the line goes in at its price before tax and the invoice's total comes back to
  // the same figure. A visit covered by a package has nothing to invoice here (the package was
  // paid for when it was bought), and neither has one that cost nothing.
  async issue(organizationId: string, bookingId: string, userId: string | null) {
    const row = (
      await this.db.query<Row>(`SELECT * FROM bookings WHERE organization_id = $1 AND id = $2`, [
        organizationId,
        bookingId,
      ])
    ).rows[0]
    if (!row) throw new IdentityError("BOOKING_NOT_FOUND", 404, "business", "Booking not found.")
    const refuse = (code: string, message: string) =>
      new IdentityError(code, 409, "business", message)
    if (row.invoice_id) return this.bookings.getBooking(organizationId, bookingId)
    if (row.status !== "completed") {
      throw refuse("BOOKING_INVOICE_NOT_FINISHED", "Only a finished visit can be invoiced.")
    }
    const booking = await this.bookings.getBooking(organizationId, bookingId)
    // What the visit was sold for: a gift card is a way of paying, not a discount.
    const total =
      Math.round((booking.subtotal - booking.discount - booking.loyaltyDiscount) * 100) / 100
    if (booking.customerPlanId || total <= 0) {
      throw refuse("BOOKING_INVOICE_NOTHING", "This visit has nothing to invoice.")
    }
    const workspaceId = await this.workspaceOf(organizationId, row)
    if (!workspaceId) {
      throw refuse("BOOKING_INVOICE_NO_BRANCH", "The organization has no branch to invoice from.")
    }

    const organization = await this.db.query<Row>(
      `SELECT settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const raw = organization.rows[0]?.settings
    const settings = (typeof raw === "string" ? JSON.parse(raw) : (raw ?? {})) as Row
    // The organization's tax rate as a fraction (0.15), the unit the invoices themselves use.
    const rate =
      settings.taxAutoApplyToProducts === false
        ? 0
        : await this.taxRates.getDefaultRatePercent(organizationId)

    const methods = (await this.paymentMethods.list(organizationId, workspaceId)).filter(
      (method) => method.enabled
    )
    // The way it was paid, when the staff recorded one the branch accepts; otherwise cash, or
    // the branch's first ordinary method. Credit and wallet need an account, so never those.
    const ordinary = methods.filter(
      (method) => !["customer_credit", "customer_wallet"].includes(method.code)
    )
    const method =
      ordinary.find((entry) => entry.code === booking.paymentMethod) ??
      ordinary.find((entry) => entry.code === "cash") ??
      ordinary[0]
    if (!method) {
      throw refuse("BOOKING_INVOICE_NO_PAYMENT_METHOD", "The branch has no payment method.")
    }

    // Neither a gift card nor what came in online is cash in the drawer. The gift card's part
    // goes on the invoice as "gift card" (the money came in when the card was bought), the
    // online part under a card method the branch accepts (when it has one), and only what is
    // left under the way the staff took it.
    const cents = (value: number) => Math.round(value * 100) / 100
    const gift = cents(Math.min(total, Math.max(0, booking.giftAmount)))
    const online = cents(
      Math.min(total - gift, Math.max(0, booking.paidOnline - booking.refundedOnline))
    )
    const card = ["mada", "visa_mastercard", "apple_pay", "stc_pay", "bank_transfer"]
      .map((code) => ordinary.find((entry) => entry.code === code))
      .find(Boolean)
    const payments = [
      ...(gift > 0 ? [{ paymentMethodCode: GIFT_CARD_CODE, amount: gift }] : []),
      ...(online > 0 && card ? [{ paymentMethodCode: card.code, amount: online }] : []),
    ]

    const productName = [
      booking.serviceName,
      booking.optionName,
      booking.partySize > 1 ? `× ${booking.partySize}` : null,
    ]
      .filter(Boolean)
      .join(" - ")
      .slice(0, 200)
    // A service made from a cashier product is invoiced as that product, so sales reports count
    // the visit with what the cashier sold of it. The line's price goes in the way that product
    // keeps prices (with or without tax).
    const linked = row.service_id
      ? (
          await this.db.query<Row>(
            `SELECT p.id, p.price_includes_tax FROM booking_services s
               JOIN products p ON p.id = s.product_id
              WHERE s.id = $1 AND p.organization_id = $2 AND p.deleted_at IS NULL`,
            [row.service_id, organizationId]
          )
        ).rows[0]
      : undefined
    // The parts named above are put down first; the invoice puts the rest, to the halala, under
    // the staff's method.
    const issueWith = (line: { productId: string | null; unitPrice: number }) =>
      this.invoices.createForApp(
        {
          organizationId,
          workspaceId,
          cashierUserId: userId,
          customerName: booking.customerName,
          customerPhone: booking.customerPhone,
          customerId: booking.customerId,
          payments,
          discountAmount: 0,
          notes: `حجز رقم ${booking.number}`,
          notesLines: null,
          items: [{ ...line, productName, quantity: 1 }],
          // One invoice per booking, however many times this is asked for.
          idempotencyKey: `booking:${booking.id}`,
        },
        { restMethodCode: method.code, allowMethods: [GIFT_CARD_CODE] }
      )
    const plain = { productId: null, unitPrice: total / (1 + rate) }
    let invoice
    if (linked) {
      try {
        invoice = await issueWith({
          productId: String(linked.id),
          unitPrice: linked.price_includes_tax === true ? total : total / (1 + rate),
        })
      } catch (error) {
        // The product's own settings (its tax rate, stock, a price floor) can refuse the line or
        // total it differently. The visit must still be invoiced, so it goes in as plain text.
        console.error("booking.invoice_product_line_failed", { bookingId, error })
        invoice = await issueWith(plain)
      }
    } else {
      invoice = await issueWith(plain)
    }
    await this.db.query(
      `UPDATE bookings SET invoice_id = $3, invoice_number = $4, payment_status = 'paid',
              payment_method = $5, updated_at = now()
        WHERE organization_id = $1 AND id = $2`,
      // A booking paid online stays "online"; the invoice's own lines say the rest.
      [
        organizationId,
        bookingId,
        invoice.id,
        invoice.invoiceNumber,
        booking.paymentMethod === "online" ? "online" : method.code,
      ]
    )
    return this.bookings.getBooking(organizationId, bookingId)
  }

  // The branch a cashier sells from: the person's own, else the business's first.
  async branchOf(organizationId: string, workspaceId: string | null): Promise<string | null> {
    return this.workspaceOf(organizationId, workspaceId ? { workspace_id: workspaceId } : {})
  }

  // The business's products a cashier sale can carry beside its services (prices as the customer
  // pays them, tax included). A product that is already a booking service is sold as a service.
  async saleProducts(organizationId: string) {
    return (await this.bookings.linkableProducts(organizationId))
      .filter((product) => !product.isService)
      .map((product) => ({
        id: product.id,
        name: product.name,
        category: product.category,
        price: product.price,
      }))
  }

  // One tax invoice for a whole cashier sale: a line for each visit sold and a line for each
  // product. The visits are marked as invoiced and paid, so finishing them issues nothing more.
  async issueSale(
    organizationId: string,
    sale: {
      bookingIds: string[]
      products: Array<{ productId: string; quantity: number }>
      methodCode: string
      userId: string | null
      customerName: string | null
      customerPhone: string | null
    }
  ): Promise<{ id: string; invoiceNumber: string }> {
    const refuse = (code: string, message: string) =>
      new IdentityError(code, 409, "business", message)
    const visits = await Promise.all(
      sale.bookingIds.map((id) => this.bookings.getBooking(organizationId, id))
    )
    const first = sale.bookingIds[0]
      ? (
          await this.db.query<Row>(
            `SELECT workspace_id FROM bookings WHERE organization_id = $1 AND id = $2`,
            [organizationId, sale.bookingIds[0]]
          )
        ).rows[0]
      : undefined
    const workspaceId = await this.workspaceOf(organizationId, first ?? {})
    if (!workspaceId) {
      throw refuse("BOOKING_INVOICE_NO_BRANCH", "The organization has no branch to invoice from.")
    }
    const organization = await this.db.query<Row>(
      `SELECT settings FROM organizations WHERE id = $1`,
      [organizationId]
    )
    const raw = organization.rows[0]?.settings
    const settings = (typeof raw === "string" ? JSON.parse(raw) : (raw ?? {})) as Row
    const rate =
      settings.taxAutoApplyToProducts === false
        ? 0
        : await this.taxRates.getDefaultRatePercent(organizationId)

    // A visit's line: what it was sold for, before tax, under its service's name.
    const visitLines = visits
      .map((booking) => ({
        productId: null as string | null,
        productName: [booking.serviceName, booking.optionName]
          .filter(Boolean)
          .join(" - ")
          .slice(0, 200),
        unitPrice:
          Math.round((booking.subtotal - booking.discount - booking.loyaltyDiscount) * 100) /
          100 /
          (1 + rate),
        quantity: 1,
      }))
      .filter((line) => line.unitPrice > 0)
    // A product's line carries the product itself, at its own listed price (the invoice knows
    // whether that price holds tax), so its stock and its sales reports follow.
    const productLines: Array<{
      productId: string | null
      productName: string
      unitPrice: number
      quantity: number
    }> = []
    for (const wanted of sale.products) {
      const found = await this.db.query<Row>(
        `SELECT id, name, sell_price FROM products
          WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [organizationId, wanted.productId]
      )
      const product = found.rows[0]
      if (!product) throw refuse("BOOKING_CASHIER_ITEM", "A product is no longer there.")
      productLines.push({
        productId: String(product.id),
        productName: String(product.name).slice(0, 200),
        unitPrice: Number(product.sell_price ?? 0),
        quantity: wanted.quantity,
      })
    }
    const items = [...visitLines, ...productLines]
    if (items.length === 0) throw refuse("BOOKING_INVOICE_NOTHING", "Nothing to invoice.")

    const invoice = await this.invoices.createForApp(
      {
        organizationId,
        workspaceId,
        cashierUserId: sale.userId,
        customerName: sale.customerName,
        customerPhone: sale.customerPhone,
        customerId: visits[0]?.customerId ?? null,
        payments: [],
        discountAmount: 0,
        notes: visits.length > 0 ? `حجز رقم ${visits.map((one) => one.number).join("، ")}` : null,
        notesLines: null,
        items,
        idempotencyKey: sale.bookingIds[0] ? `booking-sale:${sale.bookingIds[0]}` : null,
      },
      { restMethodCode: sale.methodCode }
    )
    for (const booking of visits) {
      await this.db.query(
        `UPDATE bookings SET invoice_id = $3, invoice_number = $4, payment_status = 'paid',
                payment_method = $5, updated_at = now()
          WHERE organization_id = $1 AND id = $2`,
        [organizationId, booking.id, invoice.id, invoice.invoiceNumber, sale.methodCode]
      )
    }
    return { id: invoice.id, invoiceNumber: invoice.invoiceNumber }
  }

  // The invoice's own link (its PDF), for the staff to open or send.
  linkFor(invoiceId: string): string {
    return `${appUrl()}/i/${invoiceLinkToken(invoiceId)}`
  }
}

// ---- The calendar feed ----

const stamp = (instant: string | Date) =>
  new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "")
const escapeText = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/[,;]/g, (match) => `\\${match}`)

// The address of a business's calendar feed: made the first time it is asked for, and made anew
// (which closes the old address) when asked to.
export async function bookingCalendarToken(
  db: PostgresDatabase,
  bookings: BookingService,
  organizationId: string,
  renew = false
): Promise<string> {
  const settings = await bookings.getSettings(organizationId)
  if (settings.calendarToken && !renew) return settings.calendarToken
  const token = randomBytes(24).toString("base64url")
  await db.query(`UPDATE booking_settings SET calendar_token = $2 WHERE organization_id = $1`, [
    organizationId,
    token,
  ])
  return token
}

// The feed itself: bookings from a month back to half a year ahead, cancelled ones left out,
// for the whole business or one provider.
export async function bookingCalendarFeed(
  db: PostgresDatabase,
  bookings: BookingService,
  token: string,
  providerId: string | null,
  now: Date = new Date()
): Promise<string | null> {
  const found = await db.query<Row>(
    `SELECT organization_id, display_name FROM booking_settings WHERE calendar_token = $1`,
    [token]
  )
  const row = found.rows[0]
  if (!row) return null
  const organizationId = String(row.organization_id)
  const list = await bookings.listBookings(organizationId, {
    from: dayOf(now.getTime() - 30 * 24 * HOUR),
    to: dayOf(now.getTime() + 180 * 24 * HOUR),
    providerId: providerId ?? undefined,
  })
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Madar//Booking//AR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(String(row.display_name ?? "الحجوزات"))}`,
    "X-PUBLISHED-TTL:PT15M",
  ]
  for (const booking of list) {
    if (booking.status === "cancelled") continue
    lines.push(
      "BEGIN:VEVENT",
      `UID:${booking.id}@madar.my`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(booking.startsAt)}`,
      `DTEND:${stamp(booking.endsAt)}`,
      `SUMMARY:${escapeText(`${booking.customerName} - ${booking.serviceName}`)}`,
      `DESCRIPTION:${escapeText(
        [
          booking.providerName,
          booking.customerPhone,
          booking.optionName,
          booking.notes,
          `#${booking.number}`,
        ]
          .filter(Boolean)
          .join("\n")
      )}`,
      `STATUS:${booking.status === "pending" ? "TENTATIVE" : "CONFIRMED"}`,
      "END:VEVENT"
    )
  }
  lines.push("END:VCALENDAR")
  return lines.join("\r\n")
}
