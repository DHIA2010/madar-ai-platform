import { randomUUID } from "node:crypto"

import type Anthropic from "@anthropic-ai/sdk"

import type { AiChatLlmClientLike } from "../ai-chat/llm-client"
import { ERRORS, IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { dayOf, type BookingService, type BookingView } from "./service"

// «مساعد مدار» in Madar Booking: the business's own assistant. A member of the staff writes
// what they want in plain words; the assistant reads the business's real bookings, services
// and staff to answer, and prepares the changes it is asked for -- a booking for a customer, a
// new service, a booking confirmed or cancelled.
//
// It never changes anything by itself. A change is only ever *prepared*: it is kept beside the
// assistant's message and shown as a card, and runs when the person presses "confirm" -- with
// that person's own permission checked again at that moment. What the model is told and what
// it answers are words; what is done is decided here.

type Row = Record<string, unknown>

// A person's messages in a month, for the whole business: bounds what one business can spend.
export const ASSISTANT_MONTHLY_MESSAGES = 300
// How much of the conversation the assistant is reminded of each time.
const REMEMBERED_MESSAGES = 16
const SHOWN_MESSAGES = 60
const MAX_MESSAGE_LENGTH = 2000
const DAY_MS = 24 * 60 * 60_000
const RIYADH_OFFSET_MS = 3 * 60 * 60_000

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)
const addDays = (day: string, count: number) =>
  new Date(new Date(`${day}T00:00:00.000Z`).getTime() + count * DAY_MS).toISOString().slice(0, 10)
// The time on the business's clock, "HH:MM".
const clock = (instant: string) =>
  new Date(new Date(instant).getTime() + RIYADH_OFFSET_MS).toISOString().slice(11, 16)
const money = (amount: number) => Math.round(amount * 100) / 100
const home = () =>
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://app.madar.my").replace(
    /\/+$/,
    ""
  )

export type AssistantActionKind =
  | "create_booking"
  | "create_service"
  | "set_booking_status"
  | "move_booking"
  | "request_payment"
  | "create_provider"
  | "update_service"
  | "create_time_off"
  // Not a change: a short form the assistant shows when it needs details from the person.
  | "ask"
type ActionStatus = "pending" | "done" | "declined" | "failed"

// What the card shows, in the person's own terms (names, not ids).
export interface AssistantActionView {
  kind: AssistantActionKind
  serviceName?: string
  providerName?: string | null
  customerName?: string
  customerPhone?: string | null
  startsAt?: string
  price?: number
  durationMinutes?: number
  bookingNumber?: number
  status?: string
  // A booking being moved: where it is now.
  previousStartsAt?: string
  // A new staff member: what they give, the days they work (0 is Sunday) and between which
  // minutes of the day.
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
  // A form: its title and the details asked for.
  title?: string
  fields?: AssistantFormField[]
}

export interface AssistantFormField {
  key: string
  label: string
  type: "text" | "number" | "phone" | "choice" | "date" | "time"
  options?: string[]
  required?: boolean
}

export interface AssistantMessageView {
  id: string
  role: "user" | "assistant"
  content: string
  createdAt: string
  action: {
    view: AssistantActionView
    status: ActionStatus
    // After it ran: the booking to open, or the reason it could not be done.
    bookingId: string | null
    error: string | null
    // A payment link that was made: the customer's page, and a WhatsApp chat with it written.
    link: string | null
    whatsappLink: string | null
  } | null
}

export interface AssistantConversation {
  available: boolean
  messages: AssistantMessageView[]
  usage: { used: number; limit: number }
}

interface Person {
  organizationId: string
  userId: string
  workspaceId: string | null
  canManage: boolean
}

interface StoredAction {
  kind: AssistantActionKind
  input: Record<string, unknown>
  view: AssistantActionView
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_day_agenda",
    description:
      "The bookings of one day: time, customer, service, staff member, state and whether paid. Use it for 'what do I have today/tomorrow' and to find a booking's id and number.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "The day, YYYY-MM-DD." } },
      required: ["date"],
    },
  },
  {
    name: "get_follow_ups",
    description:
      "What needs the staff's attention now: bookings still unconfirmed, visits of today and earlier not yet marked attended or missed, visits finished but unpaid, and people on the waiting list.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_services",
    description: "The business's services with id, duration in minutes, price and whether on.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_staff",
    description: "The staff who take bookings, with id and the services each one gives.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "find_free_times",
    description:
      "The free times for a service, from a day onward: the first day that has any free time within two weeks, with its times. Always call it before preparing a booking.",
    input_schema: {
      type: "object",
      properties: {
        serviceId: { type: "string" },
        fromDate: { type: "string", description: "YYYY-MM-DD. Today when left out." },
        providerId: { type: "string", description: "Only this staff member's times." },
      },
      required: ["serviceId"],
    },
  },
  {
    name: "find_customer",
    description:
      "Looks a customer up by part of their name or phone number among all bookings: name, phone, number of visits and the last one.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "sales_summary",
    description:
      "Bookings and income between two days (inclusive), beside the same length of time just before it: counts by state, income, the most booked services and the busiest staff.",
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "booking_link",
    description:
      "The customer's own page for a booking (where they see it, pay what is due online, move or cancel it), and a WhatsApp link that opens a chat with that customer with the page's address written.",
    input_schema: {
      type: "object",
      properties: { bookingId: { type: "string" } },
      required: ["bookingId"],
    },
  },
  {
    name: "prepare_booking",
    description:
      "Prepares a new booking for the person to confirm. It is NOT made until they press confirm. Use a time find_free_times gave.",
    input_schema: {
      type: "object",
      properties: {
        serviceId: { type: "string" },
        startsAt: { type: "string", description: "The startsAt of a free time, as given." },
        customerName: { type: "string" },
        customerPhone: { type: "string" },
        providerId: { type: "string", description: "Left out: whoever is free." },
        notes: { type: "string" },
      },
      required: ["serviceId", "startsAt", "customerName"],
    },
  },
  {
    name: "prepare_service",
    description:
      "Prepares a new service for the person to confirm. It is NOT added until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        durationMinutes: { type: "number" },
        price: { type: "number", description: "In riyals, tax included." },
        category: { type: "string" },
      },
      required: ["name", "durationMinutes", "price"],
    },
  },
  {
    name: "prepare_booking_status",
    description:
      "Prepares a change of a booking's state for the person to confirm: confirmed, cancelled, completed (the customer came) or no_show. It is NOT changed until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        bookingId: { type: "string" },
        status: { type: "string", enum: ["confirmed", "cancelled", "completed", "no_show"] },
      },
      required: ["bookingId", "status"],
    },
  },
  {
    name: "prepare_booking_move",
    description:
      "Prepares moving a booking to another time (and, if asked, another staff member) for the person to confirm. Use a free time find_free_times gave for that booking's service. It is NOT moved until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        bookingId: { type: "string" },
        startsAt: { type: "string", description: "The startsAt of a free time, as given." },
        providerId: { type: "string", description: "Left out: the same staff member." },
      },
      required: ["bookingId", "startsAt"],
    },
  },
  {
    name: "prepare_payment_link",
    description:
      "Prepares a payment link for a booking's price for the person to confirm: once confirmed, the customer can pay online from their booking page, and the person gets the link with a WhatsApp button to send it. Needs online payment set up in booking settings.",
    input_schema: {
      type: "object",
      properties: { bookingId: { type: "string" } },
      required: ["bookingId"],
    },
  },
  {
    name: "prepare_staff_member",
    description:
      "Prepares adding a staff member who takes bookings, for the person to confirm. Needs a name; the services they give (left out: every service), the days they work (left out: every day) and their hours (left out: 09:00 to 22:00) can be given. NOT added until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        title: { type: "string", description: "Their job title, if given." },
        phone: { type: "string" },
        serviceIds: { type: "array", items: { type: "string" } },
        workDays: {
          type: "array",
          items: { type: "number" },
          description: "Days of the week they work: 0 Sunday to 6 Saturday.",
        },
        startTime: { type: "string", description: "HH:MM, 24-hour." },
        endTime: { type: "string", description: "HH:MM, 24-hour." },
      },
      required: ["name"],
    },
  },
  {
    name: "prepare_service_change",
    description:
      "Prepares a change to an existing service for the person to confirm: its name, price, duration, or switching it on or off. Give only what changes. NOT changed until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        serviceId: { type: "string" },
        name: { type: "string" },
        price: { type: "number" },
        durationMinutes: { type: "number" },
        isActive: { type: "boolean" },
      },
      required: ["serviceId"],
    },
  },
  {
    name: "prepare_time_off",
    description:
      "Prepares time off for the person to confirm: a staff member away, or the whole business closed (no providerId), between two moments. No bookings are offered in it. NOT saved until they press confirm.",
    input_schema: {
      type: "object",
      properties: {
        providerId: { type: "string", description: "Left out: the whole business." },
        startsAt: { type: "string", description: "ISO date and time with the +03:00 offset." },
        endsAt: { type: "string", description: "ISO date and time with the +03:00 offset." },
        note: { type: "string" },
      },
      required: ["startsAt", "endsAt"],
    },
  },
  {
    name: "ask_form",
    description:
      "Shows the person a short form to fill when you need two or more details from them (for example the service, the customer's name and mobile for a booking). Use it instead of asking several questions in text. Offer choices as options where you know them (the services' names, the staff's names).",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What the form is for, in the person's language." },
        fields: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              label: { type: "string" },
              type: { type: "string", enum: ["text", "number", "phone", "choice", "date", "time"] },
              options: { type: "array", items: { type: "string" } },
              required: { type: "boolean" },
            },
            required: ["key", "label", "type"],
          },
        },
      },
      required: ["title", "fields"],
    },
  },
]

const PREPARED = "PREPARED. It now waits for the person to press confirm; it has NOT been done."

export class BookingAssistant {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly bookings: BookingService,
    // Absent where no AI key is set: the page says the assistant is not available.
    private readonly llm: AiChatLlmClientLike | null,
    private readonly model: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  // How many messages a month the business's package answers (the server sets it from the
  // subscription); the usual number without it.
  messageLimit: ((organizationId: string) => Promise<number | null>) | null = null

  private async limitFor(organizationId: string): Promise<number> {
    const limit = this.messageLimit ? await this.messageLimit(organizationId) : null
    return limit ?? ASSISTANT_MONTHLY_MESSAGES
  }

  private today(): string {
    return dayOf(this.now().getTime())
  }

  private view(row: Row): AssistantMessageView {
    const action = row.action as StoredAction | null
    const result = (row.action_result ?? null) as {
      bookingId?: string
      error?: string
      link?: string
      whatsappLink?: string
    } | null
    return {
      id: String(row.id),
      role: row.role === "user" ? "user" : "assistant",
      content: String(row.content ?? ""),
      createdAt: new Date(String(row.created_at)).toISOString(),
      action: action
        ? {
            view: action.view,
            status: (text(row.action_status) ?? "pending") as ActionStatus,
            bookingId: text(result?.bookingId),
            error: text(result?.error),
            link: text(result?.link),
            whatsappLink: text(result?.whatsappLink),
          }
        : null,
    }
  }

  private async rows(person: Person, limit: number): Promise<Row[]> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_assistant_messages
        WHERE organization_id = $1 AND user_id = $2 AND hidden = false
        ORDER BY seq DESC LIMIT ${Math.floor(limit)}`,
      [person.organizationId, person.userId]
    )
    return result.rows.reverse()
  }

  private async used(organizationId: string): Promise<number> {
    const monthStart = `${this.today().slice(0, 7)}-01T00:00:00+03:00`
    const result = await this.db.query<Row>(
      `SELECT count(*) AS total FROM booking_assistant_messages
        WHERE organization_id = $1 AND role = 'user' AND created_at >= $2`,
      [organizationId, monthStart]
    )
    return Number(result.rows[0]?.total ?? 0)
  }

  private async insert(
    person: Person,
    role: "user" | "assistant",
    content: string,
    action: StoredAction | null = null
  ): Promise<string> {
    const id = randomUUID()
    const place = await this.db.query<Row>(
      `SELECT max(seq) AS last FROM booking_assistant_messages
        WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    await this.db.query(
      `INSERT INTO booking_assistant_messages
         (id, organization_id, user_id, role, content, action, action_status, created_at, seq)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
      [
        id,
        person.organizationId,
        person.userId,
        role,
        content,
        action ? JSON.stringify(action) : null,
        action ? "pending" : null,
        this.now().toISOString(),
        Number(place.rows[0]?.last ?? 0) + 1,
      ]
    )
    return id
  }

  async conversation(person: Person): Promise<AssistantConversation> {
    const rows = await this.rows(person, SHOWN_MESSAGES)
    return {
      available: this.llm !== null,
      messages: rows.map((row) => this.view(row)),
      usage: {
        used: await this.used(person.organizationId),
        limit: await this.limitFor(person.organizationId),
      },
    }
  }

  // The action still waiting for the person's answer, if any (the newest one).
  async pendingAction(person: Person): Promise<AssistantMessageView | null> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_assistant_messages
        WHERE organization_id = $1 AND user_id = $2 AND hidden = false
          AND action_status = 'pending'
        ORDER BY seq DESC LIMIT 1`,
      [person.organizationId, person.userId]
    )
    return result.rows[0] ? this.view(result.rows[0]) : null
  }

  // Starts the conversation over: the person's messages are put away (and any action still
  // waiting is let go). They stay counted in the month.
  async clear(person: Person): Promise<AssistantConversation> {
    await this.db.query(
      `UPDATE booking_assistant_messages
          SET hidden = true,
              action_status = CASE WHEN action_status = 'pending' THEN 'declined' ELSE action_status END
        WHERE organization_id = $1 AND user_id = $2`,
      [person.organizationId, person.userId]
    )
    return this.conversation(person)
  }

  // ---- What the assistant can look at -------------------------------------------------------

  private line(booking: BookingView) {
    return {
      bookingId: booking.id,
      number: booking.number,
      day: dayOf(new Date(booking.startsAt).getTime()),
      time: clock(booking.startsAt),
      customer: booking.customerName,
      phone: booking.customerPhone,
      service: booking.serviceName,
      staff: booking.providerName,
      state: booking.status,
      paid: booking.paymentStatus === "paid",
      price: booking.price,
    }
  }

  private async agenda(organizationId: string, date: string) {
    const bookings = await this.bookings.listBookings(organizationId, { from: date, to: date })
    return { date, count: bookings.length, bookings: bookings.map((one) => this.line(one)) }
  }

  private async followUps(organizationId: string) {
    const today = this.today()
    const nowMs = this.now().getTime()
    const [recent, waiting] = await Promise.all([
      this.bookings.listBookings(organizationId, {
        from: addDays(today, -7),
        to: addDays(today, 7),
      }),
      this.bookings.listWaitlist(organizationId),
    ])
    const ended = (booking: BookingView) => new Date(booking.endsAt).getTime() <= nowMs
    return {
      today,
      unconfirmed: recent
        .filter((one) => one.status === "pending" && !ended(one))
        .map((one) => this.line(one)),
      notMarkedAfterVisit: recent
        .filter((one) => (one.status === "pending" || one.status === "confirmed") && ended(one))
        .map((one) => this.line(one)),
      finishedUnpaid: recent
        .filter((one) => one.status === "completed" && one.paymentStatus !== "paid")
        .map((one) => this.line(one)),
      waitingList: waiting.length,
    }
  }

  private async freeTimes(
    organizationId: string,
    input: { serviceId: string; fromDate?: string; providerId?: string }
  ) {
    const start =
      isDay(input.fromDate) && input.fromDate >= this.today() ? input.fromDate : this.today()
    for (let offset = 0; offset < 14; offset += 1) {
      const date = addDays(start, offset)
      const { slots } = await this.bookings.availability(
        organizationId,
        { serviceId: input.serviceId, date, providerId: input.providerId },
        { online: false }
      )
      const open = slots.filter((slot) => new Date(slot.startsAt).getTime() > this.now().getTime())
      if (open.length > 0) {
        return {
          date,
          times: open.slice(0, 24).map((slot) => ({
            time: slot.time,
            startsAt: slot.startsAt,
            staffIds: slot.providerIds,
          })),
          moreTimesThatDay: Math.max(0, open.length - 24),
        }
      }
    }
    return { date: null, times: [], note: "No free time in the two weeks from that day." }
  }

  private async customer(organizationId: string, query: string) {
    const found = await this.bookings.listBookings(organizationId, { search: query })
    const people = new Map<
      string,
      { name: string; phone: string | null; visits: number; last: string }
    >()
    for (const booking of found) {
      const key = booking.customerPhone ?? booking.customerName
      const known = people.get(key)
      const day = dayOf(new Date(booking.startsAt).getTime())
      if (!known) {
        people.set(key, {
          name: booking.customerName,
          phone: booking.customerPhone,
          visits: 1,
          last: day,
        })
      } else {
        known.visits += 1
        if (day > known.last) known.last = day
      }
    }
    return { customers: [...people.values()].slice(0, 10) }
  }

  private async period(organizationId: string, from: string, to: string) {
    const bookings = await this.bookings.listBookings(organizationId, { from, to })
    const live = bookings.filter((one) => one.status !== "cancelled" && one.status !== "no_show")
    const top = (key: (booking: BookingView) => string) => {
      const totals = new Map<string, { count: number; income: number }>()
      for (const booking of live) {
        const entry = totals.get(key(booking)) ?? { count: 0, income: 0 }
        entry.count += 1
        entry.income += booking.price
        totals.set(key(booking), entry)
      }
      return [...totals.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 5)
        .map(([name, entry]) => ({ name, bookings: entry.count, income: money(entry.income) }))
    }
    return {
      from,
      to,
      bookings: bookings.length,
      completed: bookings.filter((one) => one.status === "completed").length,
      cancelled: bookings.filter((one) => one.status === "cancelled").length,
      noShow: bookings.filter((one) => one.status === "no_show").length,
      income: money(live.reduce((total, one) => total + one.price, 0)),
      paid: money(
        live
          .filter((one) => one.paymentStatus === "paid")
          .reduce((total, one) => total + one.price, 0)
      ),
      topServices: top((one) => one.serviceName),
      topStaff: top((one) => one.providerName),
    }
  }

  private async sales(organizationId: string, from: string, to: string) {
    const days =
      Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
    if (days < 1 || days > 366) return { error: "Choose a period of up to a year." }
    const [period, before] = await Promise.all([
      this.period(organizationId, from, to),
      this.period(organizationId, addDays(from, -days), addDays(from, -1)),
    ])
    return { period, periodBefore: before }
  }

  private async link(organizationId: string, bookingId: string, words = "") {
    const booking = await this.bookings.getBooking(organizationId, bookingId)
    const page = `${home()}/bk/${booking.publicToken}`
    const digits = (booking.customerPhone ?? "").replace(/\D/g, "").replace(/^0/, "966")
    const message = words ? `${words}\n${page}` : page
    return {
      customerPage: page,
      whatsappLink: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null,
      note: digits ? null : "The booking has no phone number.",
    }
  }

  // ---- What the assistant can prepare -------------------------------------------------------

  private async prepare(
    person: Person,
    name: string,
    input: Record<string, unknown>
  ): Promise<StoredAction | string> {
    if (!person.canManage) return "Error: this person may look at bookings but not change them."
    const org = person.organizationId
    if (name === "prepare_booking") {
      const customerName = text(input.customerName)
      const startsAt = text(input.startsAt)
      if (
        !isId(input.serviceId) ||
        !customerName ||
        !startsAt ||
        Number.isNaN(Date.parse(startsAt))
      ) {
        return "Error: a service, a customer name and a time are needed."
      }
      const services = await this.bookings.listServices(org)
      const service = services.find((one) => one.id === input.serviceId)
      if (!service) return "Error: no such service. Call list_services."
      const providerId = isId(input.providerId) ? input.providerId : undefined
      const date = dayOf(Date.parse(startsAt))
      const { slots } = await this.bookings.availability(
        org,
        { serviceId: service.id, date, providerId },
        { online: false }
      )
      const slot = slots.find((one) => Date.parse(one.startsAt) === Date.parse(startsAt))
      if (!slot) return "Error: that time is not free. Call find_free_times and offer another."
      const chosen = providerId ?? slot.providerIds[0]
      const providers = await this.bookings.listProviders(org)
      return {
        kind: "create_booking",
        input: {
          serviceId: service.id,
          providerId: chosen ?? null,
          startsAt: new Date(startsAt).toISOString(),
          customerName,
          customerPhone: text(input.customerPhone),
          notes: text(input.notes),
        },
        view: {
          kind: "create_booking",
          serviceName: service.name,
          providerName: providers.find((one) => one.id === chosen)?.name ?? null,
          customerName,
          customerPhone: text(input.customerPhone),
          startsAt: new Date(startsAt).toISOString(),
          price: service.price,
          durationMinutes: service.durationMinutes,
        },
      }
    }
    if (name === "prepare_service") {
      const serviceName = text(input.name)
      const duration = Math.round(Number(input.durationMinutes))
      const price = Number(input.price)
      if (
        !serviceName ||
        !(duration >= 5 && duration <= 720) ||
        !(price >= 0 && price <= 1_000_000)
      ) {
        return "Error: a name, a duration of 5 to 720 minutes and a price are needed."
      }
      return {
        kind: "create_service",
        input: {
          name: serviceName.slice(0, 120),
          durationMinutes: duration,
          price,
          category: text(input.category),
        },
        view: {
          kind: "create_service",
          serviceName: serviceName.slice(0, 120),
          durationMinutes: duration,
          price,
        },
      }
    }
    if (name === "prepare_booking_status") {
      const status = text(input.status)
      if (
        !isId(input.bookingId) ||
        !status ||
        !["confirmed", "cancelled", "completed", "no_show"].includes(status)
      ) {
        return "Error: a booking and one of confirmed, cancelled, completed, no_show are needed."
      }
      const booking = await this.bookings.getBooking(org, input.bookingId).catch(() => null)
      if (!booking) return "Error: no such booking. Call get_day_agenda to find it."
      return {
        kind: "set_booking_status",
        input: { bookingId: booking.id, status },
        view: {
          kind: "set_booking_status",
          bookingNumber: booking.number,
          customerName: booking.customerName,
          serviceName: booking.serviceName,
          startsAt: booking.startsAt,
          status,
        },
      }
    }
    if (name === "prepare_booking_move") {
      const startsAt = text(input.startsAt)
      if (!isId(input.bookingId) || !startsAt || Number.isNaN(Date.parse(startsAt))) {
        return "Error: a booking and a new time are needed."
      }
      const booking = await this.bookings.getBooking(org, input.bookingId).catch(() => null)
      if (!booking) return "Error: no such booking. Call get_day_agenda to find it."
      if (booking.status === "cancelled" || booking.status === "completed") {
        return "Error: a finished or cancelled booking cannot be moved."
      }
      const providerId = isId(input.providerId) ? input.providerId : booking.providerId
      const { slots } = await this.bookings.availability(
        org,
        {
          serviceId: booking.serviceId,
          date: dayOf(Date.parse(startsAt)),
          providerId,
          ignoreBookingId: booking.id,
          partySize: booking.partySize,
        },
        { online: false }
      )
      if (!slots.some((one) => Date.parse(one.startsAt) === Date.parse(startsAt))) {
        return "Error: that time is not free for this booking. Call find_free_times and offer another."
      }
      const providers = await this.bookings.listProviders(org)
      return {
        kind: "move_booking",
        input: { bookingId: booking.id, startsAt: new Date(startsAt).toISOString(), providerId },
        view: {
          kind: "move_booking",
          bookingNumber: booking.number,
          customerName: booking.customerName,
          serviceName: booking.serviceName,
          providerName: providers.find((one) => one.id === providerId)?.name ?? null,
          startsAt: new Date(startsAt).toISOString(),
          previousStartsAt: booking.startsAt,
        },
      }
    }
    if (name === "prepare_payment_link") {
      if (!isId(input.bookingId)) return "Error: a booking is needed."
      const booking = await this.bookings.getBooking(org, input.bookingId).catch(() => null)
      if (!booking) return "Error: no such booking. Call get_day_agenda to find it."
      const settings = await this.bookings.getSettings(org)
      if (!settings.moyasarPublishableKey || !settings.moyasarSecretSet) {
        return "Error: online payment is not set up. The business adds its Moyasar keys in booking settings first."
      }
      if (booking.status !== "pending" && booking.status !== "confirmed") {
        return "Error: only an open booking can be paid for."
      }
      if (booking.price <= 0 || booking.paymentStatus === "paid") {
        return "Error: this booking has nothing left to pay."
      }
      return {
        kind: "request_payment",
        input: { bookingId: booking.id },
        view: {
          kind: "request_payment",
          bookingNumber: booking.number,
          customerName: booking.customerName,
          customerPhone: booking.customerPhone,
          serviceName: booking.serviceName,
          startsAt: booking.startsAt,
          price: booking.price,
        },
      }
    }
    if (name === "prepare_staff_member") {
      const staffName = text(input.name)
      if (!staffName) return "Error: the staff member's name is needed."
      const minute = (value: unknown, fallback: number) => {
        const match = /^(\d{1,2}):(\d{2})$/.exec(text(value) ?? "")
        if (!match) return fallback
        const total = Number(match[1]) * 60 + Number(match[2])
        return total >= 0 && total <= 1440 ? total : fallback
      }
      const startMinute = minute(input.startTime, 9 * 60)
      const endMinute = minute(input.endTime, 22 * 60)
      if (endMinute <= startMinute) return "Error: the end of the day must be after its start."
      const days = Array.isArray(input.workDays)
        ? [...new Set(input.workDays.map(Number))].filter((day) => day >= 0 && day <= 6).sort()
        : []
      const workDays = days.length > 0 ? days : [0, 1, 2, 3, 4, 5, 6]
      const services = (await this.bookings.listServices(org)).filter((one) => one.isActive)
      const wanted = Array.isArray(input.serviceIds) ? input.serviceIds.filter(isId) : []
      const given = wanted.length > 0 ? services.filter((one) => wanted.includes(one.id)) : services
      return {
        kind: "create_provider",
        input: {
          name: staffName.slice(0, 120),
          title: text(input.title),
          phone: text(input.phone),
          serviceIds: given.map((one) => one.id),
          workDays,
          startMinute,
          endMinute,
        },
        view: {
          kind: "create_provider",
          providerName: staffName.slice(0, 120),
          customerPhone: text(input.phone),
          serviceNames: given.map((one) => one.name),
          workDays,
          startMinute,
          endMinute,
        },
      }
    }
    if (name === "prepare_service_change") {
      if (!isId(input.serviceId)) return "Error: a service is needed. Call list_services."
      const service = (await this.bookings.listServices(org)).find(
        (one) => one.id === input.serviceId
      )
      if (!service) return "Error: no such service. Call list_services."
      const newName = text(input.name)?.slice(0, 120)
      const newPrice = typeof input.price === "number" ? input.price : undefined
      const newDuration =
        typeof input.durationMinutes === "number" ? Math.round(input.durationMinutes) : undefined
      const newActive = typeof input.isActive === "boolean" ? input.isActive : undefined
      if (
        (newPrice !== undefined && !(newPrice >= 0 && newPrice <= 1_000_000)) ||
        (newDuration !== undefined && !(newDuration >= 5 && newDuration <= 720))
      ) {
        return "Error: a price of 0 or more and a duration of 5 to 720 minutes are needed."
      }
      if (
        newName === undefined &&
        newPrice === undefined &&
        newDuration === undefined &&
        newActive === undefined
      ) {
        return "Error: say what to change: the name, the price, the duration, or on/off."
      }
      return {
        kind: "update_service",
        input: {
          serviceId: service.id,
          name: newName ?? null,
          price: newPrice ?? null,
          durationMinutes: newDuration ?? null,
          isActive: newActive ?? null,
        },
        view: {
          kind: "update_service",
          serviceName: service.name,
          newName,
          newPrice,
          newDurationMinutes: newDuration,
          newActive,
        },
      }
    }
    if (name === "prepare_time_off") {
      const startsAt = text(input.startsAt)
      const endsAt = text(input.endsAt)
      if (
        !startsAt ||
        !endsAt ||
        Number.isNaN(Date.parse(startsAt)) ||
        Number.isNaN(Date.parse(endsAt)) ||
        Date.parse(endsAt) <= Date.parse(startsAt)
      ) {
        return "Error: a start and a later end are needed."
      }
      const providers = await this.bookings.listProviders(org)
      const provider = isId(input.providerId)
        ? providers.find((one) => one.id === input.providerId)
        : null
      if (isId(input.providerId) && !provider) return "Error: no such staff member."
      return {
        kind: "create_time_off",
        input: {
          providerId: provider?.id ?? null,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          note: text(input.note),
        },
        view: {
          kind: "create_time_off",
          providerName: provider?.name ?? null,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: new Date(endsAt).toISOString(),
          note: text(input.note),
        },
      }
    }
    return "Error: unknown tool."
  }

  // A form the assistant shows instead of asking several questions: checked and trimmed, so a
  // careless answer from the model cannot put anything odd on the page.
  private form(input: Record<string, unknown>): StoredAction | string {
    const title = text(input.title)
    const given = Array.isArray(input.fields)
      ? (input.fields as Array<Record<string, unknown>>)
      : []
    const kinds = ["text", "number", "phone", "choice", "date", "time"]
    const fields: AssistantFormField[] = []
    for (const field of given.slice(0, 8)) {
      const key = text(field.key)
      const label = text(field.label)
      const type = text(field.type)
      if (!key || !label || !type || !kinds.includes(type)) continue
      const options = Array.isArray(field.options)
        ? field.options
            .map((option) => text(option))
            .filter((option): option is string => Boolean(option))
            .slice(0, 30)
        : []
      if (type === "choice" && options.length === 0) continue
      fields.push({
        key: key.slice(0, 40),
        label: label.slice(0, 80),
        type: type as AssistantFormField["type"],
        ...(type === "choice" ? { options } : {}),
        required: field.required === true,
      })
    }
    if (!title || fields.length === 0) return "Error: a title and at least one field are needed."
    return { kind: "ask", input: {}, view: { kind: "ask", title: title.slice(0, 120), fields } }
  }

  // The person filled the form: it is closed, and their answers go on as their next message.
  async answerForm(
    person: Person,
    messageId: string,
    answers: Record<string, string>
  ): Promise<AssistantConversation> {
    const found = await this.db.query<Row>(
      `SELECT * FROM booking_assistant_messages
        WHERE id = $1 AND organization_id = $2 AND user_id = $3`,
      [messageId, person.organizationId, person.userId]
    )
    const row = found.rows[0]
    const action = (row?.action ?? null) as StoredAction | null
    if (!row || !action || action.kind !== "ask") {
      throw refuse("BOOKING_ASSISTANT_ACTION_NOT_FOUND", "No such form.", 404)
    }
    if (row.action_status !== "pending") {
      throw refuse("BOOKING_ASSISTANT_ACTION_DECIDED", "That form was already answered.")
    }
    const lines: string[] = []
    for (const field of action.view.fields ?? []) {
      const value = text(answers[field.key])?.slice(0, 200)
      if (!value) {
        if (field.required) {
          throw refuse("BOOKING_ASSISTANT_FORM_INCOMPLETE", "Fill the required fields.", 422)
        }
        continue
      }
      lines.push(`${field.label}: ${value}`)
    }
    if (lines.length === 0) {
      throw refuse("BOOKING_ASSISTANT_FORM_INCOMPLETE", "Fill the form.", 422)
    }
    await this.finish(messageId, "done", null)
    return this.send(person, lines.join("\n"))
  }

  private async look(
    person: Person,
    name: string,
    input: Record<string, unknown>
  ): Promise<unknown> {
    const org = person.organizationId
    switch (name) {
      case "get_day_agenda":
        return this.agenda(org, isDay(input.date) ? input.date : this.today())
      case "get_follow_ups":
        return this.followUps(org)
      case "list_services":
        return (await this.bookings.listServices(org)).map((one) => ({
          serviceId: one.id,
          name: one.name,
          category: one.category,
          minutes: one.durationMinutes,
          price: one.price,
          on: one.isActive,
        }))
      case "list_staff": {
        const [providers, services] = await Promise.all([
          this.bookings.listProviders(org),
          this.bookings.listServices(org),
        ])
        return providers
          .filter((one) => one.isActive)
          .map((one) => ({
            staffId: one.id,
            name: one.name,
            services: services
              .filter((service) => one.serviceIds.includes(service.id))
              .map((service) => service.name),
          }))
      }
      case "find_free_times":
        if (!isId(input.serviceId)) return "Error: a service is needed. Call list_services."
        return this.freeTimes(org, {
          serviceId: input.serviceId,
          fromDate: text(input.fromDate) ?? undefined,
          providerId: isId(input.providerId) ? input.providerId : undefined,
        })
      case "find_customer":
        return this.customer(org, text(input.query) ?? "")
      case "sales_summary":
        if (!isDay(input.from) || !isDay(input.to))
          return "Error: two days are needed (YYYY-MM-DD)."
        return this.sales(org, input.from, input.to)
      case "booking_link":
        if (!isId(input.bookingId)) return "Error: a booking is needed."
        return this.link(org, input.bookingId)
      default:
        return "Error: unknown tool."
    }
  }

  // The services and staff, written into what the assistant is told while they are few: it
  // then needs no look-up for them, which keeps a booking inside the turn's few steps.
  private async known(organizationId: string): Promise<string[]> {
    const [services, providers] = await Promise.all([
      this.bookings.listServices(organizationId),
      this.bookings.listProviders(organizationId),
    ])
    const on = services.filter((one) => one.isActive)
    const staff = providers.filter((one) => one.isActive)
    if (on.length > 60 || staff.length > 40) return []
    return [
      `Services (id | name | minutes | price): ${on.map((one) => `${one.id} | ${one.name} | ${one.durationMinutes} | ${one.price}`).join("; ") || "none yet"}`,
      `Staff (id | name): ${staff.map((one) => `${one.id} | ${one.name}`).join("; ") || "none yet"}`,
    ]
  }

  private systemPrompt(businessName: string, known: string[]): string {
    const today = this.today()
    const weekday = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(
      new Date(`${today}T00:00:00Z`)
    )
    return [
      `You are «مساعد مدار», the assistant of the business "${businessName}" inside Madar Booking, a bookings system. You talk with a member of its staff.`,
      `Today is ${weekday} ${today}, and the time is ${clock(this.now().toISOString())} on the business's clock (Riyadh). All times you are given and give are on that clock.`,
      "Answer in the language the person writes in (Saudi Arabic by default), briefly and plainly, with the figures first. Money is in Saudi riyals.",
      "Write plain text only: no Markdown, no asterisks, no tables. Use short lines, and a new line per item when listing.",
      "Use the tools for every fact about the business: never guess a booking, a time, a price or a name. If a tool gives nothing, say so.",
      "You cannot change anything yourself. To book, move a booking, add or change a service, add a staff member, record time off, change a booking's state or make a payment link, call the matching prepare_ tool once: it puts a card under your message with a confirm button. Then say in one short line what you prepared and that it waits for their confirmation. Never say it is done.",
      "Before preparing a booking, find the service, then a free time with find_free_times. Ask for what is missing (the customer's name, which service) instead of inventing it. Prepare one thing at a time.",
      "When two or more details are missing, do not ask for them in text: call ask_form with one field for each, and give choices as options where you know them (the services' names, the staff's names). For a single missing detail, just ask.",
      "If the person asks for a change you have no tool for, say which page of Madar Booking does it.",
      "Lines in square brackets in the conversation are the system's notes on what became of a prepared action; rely on them.",
      "Keep to this business's bookings, customers, services, staff and sales. For anything else, say it is outside what you do here.",
      ...known,
    ].join("\n")
  }

  // The conversation so far as the model is reminded of it: each prepared action with what
  // became of it, so it never takes a declined or failed action for a done one.
  private remembered(rows: Row[]) {
    const turns = rows.map((row) => {
      const action = row.action as StoredAction | null
      let content = String(row.content ?? "")
      if (action) {
        const status = text(row.action_status) ?? "pending"
        const error = text((row.action_result as { error?: string } | null)?.error)
        content += `\n[Prepared action ${action.kind}: ${status}${error ? ` (${error})` : ""}]`
      }
      return {
        role: row.role === "user" ? ("user" as const) : ("assistant" as const),
        content: content.trim() || "...",
      }
    })
    // The model is given a conversation that starts with the person and takes turns.
    const ordered: typeof turns = []
    for (const turn of turns) {
      const last = ordered[ordered.length - 1]
      if (!last && turn.role === "assistant") continue
      if (last && last.role === turn.role) last.content += `\n${turn.content}`
      else ordered.push({ ...turn })
    }
    return ordered
  }

  // The person writes; the assistant answers, perhaps with a prepared action.
  async send(person: Person, message: string): Promise<AssistantConversation> {
    if (!this.llm)
      throw refuse("BOOKING_ASSISTANT_UNAVAILABLE", "The assistant is not available.", 503)
    const content = message.trim().slice(0, MAX_MESSAGE_LENGTH)
    if (!content) throw refuse("BOOKING_ASSISTANT_EMPTY", "Write a message.", 422)
    if ((await this.used(person.organizationId)) >= (await this.limitFor(person.organizationId))) {
      throw refuse("BOOKING_ASSISTANT_LIMIT", "This month's messages are used up.", 429)
    }
    // An action left waiting is let go when the person moves on without deciding.
    await this.db.query(
      `UPDATE booking_assistant_messages SET action_status = 'declined'
        WHERE organization_id = $1 AND user_id = $2 AND action_status = 'pending'`,
      [person.organizationId, person.userId]
    )
    await this.insert(person, "user", content)
    const settings = await this.bookings.getSettings(person.organizationId)
    const organization = await this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [
      person.organizationId,
    ])
    const history = this.remembered(await this.rows(person, REMEMBERED_MESSAGES))

    let prepared: StoredAction | null = null
    const result = await this.llm.runChatTurn({
      systemPrompt: this.systemPrompt(
        settings.displayName ?? String(organization.rows[0]?.name ?? ""),
        await this.known(person.organizationId)
      ),
      tools: TOOLS,
      messages: history,
      model: this.model,
      executeTool: async (name, input) => {
        try {
          if (name === "ask_form") {
            if (prepared) return "Error: one thing at a time."
            const form = this.form(input)
            if (typeof form === "string") return form
            prepared = form
            return "FORM SHOWN under your message. Say one short line asking the person to fill it, and stop."
          }
          if (name.startsWith("prepare_")) {
            if (prepared)
              return "Error: one action at a time. Wait for the person to decide on the first."
            const action = await this.prepare(person, name, input)
            if (typeof action === "string") return action
            prepared = action
            return PREPARED
          }
          return JSON.stringify(await this.look(person, name, input)).slice(0, 12_000)
        } catch (error) {
          return `Error: ${error instanceof Error ? error.message : "the tool failed"}`
        }
      },
    })
    await this.insert(person, "assistant", result.text, prepared)
    return this.conversation(person)
  }

  // The person's answer to a prepared action: done now, with their own permission, or let go.
  async decide(person: Person, messageId: string, accept: boolean): Promise<AssistantConversation> {
    const found = await this.db.query<Row>(
      `SELECT * FROM booking_assistant_messages
        WHERE id = $1 AND organization_id = $2 AND user_id = $3`,
      [messageId, person.organizationId, person.userId]
    )
    const row = found.rows[0]
    const action = (row?.action ?? null) as StoredAction | null
    if (!row || !action) throw refuse("BOOKING_ASSISTANT_ACTION_NOT_FOUND", "No such action.", 404)
    if (row.action_status !== "pending") {
      throw refuse("BOOKING_ASSISTANT_ACTION_DECIDED", "That action was already decided.")
    }
    if (!accept) {
      await this.finish(messageId, "declined", null)
      return this.conversation(person)
    }
    // A form is answered, not confirmed.
    if (action.kind === "ask") {
      throw refuse("BOOKING_ASSISTANT_ACTION_NOT_FOUND", "No such action.", 404)
    }
    if (!person.canManage) {
      throw ERRORS.forbidden()
    }
    // Taken before it runs, so a button pressed twice never books twice.
    const taken = await this.db.query(
      `UPDATE booking_assistant_messages SET action_status = 'done'
        WHERE id = $1 AND action_status = 'pending' RETURNING id`,
      [messageId]
    )
    if (taken.rows.length === 0) {
      throw refuse("BOOKING_ASSISTANT_ACTION_DECIDED", "That action was already decided.")
    }
    try {
      await this.finish(messageId, "done", await this.run(person, action))
    } catch (error) {
      const code = (error as { code?: string }).code
      await this.finish(messageId, "failed", {
        error: code ?? (error instanceof Error ? error.message.slice(0, 200) : "failed"),
      })
    }
    return this.conversation(person)
  }

  private async finish(
    messageId: string,
    status: ActionStatus,
    result: Record<string, unknown> | null
  ) {
    await this.db.query(
      `UPDATE booking_assistant_messages SET action_status = $2, action_result = $3::jsonb
        WHERE id = $1`,
      [messageId, status, result ? JSON.stringify(result) : null]
    )
  }

  private async run(person: Person, action: StoredAction): Promise<Record<string, unknown>> {
    const org = person.organizationId
    const input = action.input
    if (action.kind === "create_booking") {
      const booking = await this.bookings.createBooking(
        org,
        {
          serviceId: String(input.serviceId),
          providerId: text(input.providerId),
          startsAt: String(input.startsAt),
          customerName: String(input.customerName),
          customerPhone: text(input.customerPhone),
          partySize: 1,
          notes: text(input.notes),
          force: false,
          addonIds: [],
        },
        { source: "staff", userId: person.userId, workspaceId: person.workspaceId }
      )
      return { bookingId: booking.id }
    }
    if (action.kind === "move_booking") {
      const booking = await this.bookings.rescheduleBooking(org, String(input.bookingId), {
        startsAt: String(input.startsAt),
        providerId: text(input.providerId),
        force: false,
      })
      return { bookingId: booking.id }
    }
    if (action.kind === "request_payment") {
      const booking = await this.bookings.requestPayment(org, String(input.bookingId))
      const link = await this.link(
        org,
        booking.id,
        `مرحبًا ${booking.customerName}، هذا رابط الدفع لحجزك (${booking.serviceName}):`
      )
      return { bookingId: booking.id, link: link.customerPage, whatsappLink: link.whatsappLink }
    }
    if (action.kind === "create_service") {
      const service = await this.bookings.createService(org, {
        name: String(input.name),
        category: text(input.category),
        durationMinutes: Number(input.durationMinutes),
        price: Number(input.price),
        bufferMinutes: 0,
        capacity: 1,
        visibility: "published",
        isActive: true,
        options: [],
        addons: [],
        bundleServiceIds: [],
        resourceIds: [],
      })
      // Given to everyone on the staff, so it can be booked at once; the business narrows it
      // from the staff page.
      const providers = await this.bookings.listProviders(org)
      for (const provider of providers.filter((one) => one.isActive)) {
        await this.db.query(
          `INSERT INTO booking_provider_services (provider_id, service_id, organization_id)
           VALUES ($1, $2, $3)`,
          [provider.id, service.id, org]
        )
      }
      return {}
    }
    if (action.kind === "create_provider") {
      const days = (input.workDays as number[]) ?? []
      await this.bookings.createProvider(org, person.workspaceId, {
        name: String(input.name),
        title: text(input.title),
        phone: text(input.phone),
        isActive: true,
        commissionRate: 0,
        serviceIds: (input.serviceIds as string[]) ?? [],
        hours: days.map((weekday) => ({
          weekday,
          startMinute: Number(input.startMinute),
          endMinute: Number(input.endMinute),
        })),
      })
      return {}
    }
    if (action.kind === "update_service") {
      const service = (await this.bookings.listServices(org)).find(
        (one) => one.id === String(input.serviceId)
      )
      if (!service) throw refuse("BOOKING_NOT_FOUND", "Service not found.", 404)
      await this.bookings.updateService(org, service.id, {
        name: text(input.name) ?? service.name,
        description: service.description,
        category: service.category,
        durationMinutes:
          typeof input.durationMinutes === "number"
            ? input.durationMinutes
            : service.durationMinutes,
        price: typeof input.price === "number" ? input.price : service.price,
        bufferMinutes: service.bufferMinutes,
        capacity: service.capacity,
        color: service.color,
        imageUrl: service.imageUrl,
        visibility: service.visibility,
        isActive: typeof input.isActive === "boolean" ? input.isActive : service.isActive,
        options: service.options,
        addons: service.addons,
        bundleServiceIds: service.bundleServiceIds,
        resourceIds: service.resourceIds,
      })
      return {}
    }
    if (action.kind === "create_time_off") {
      await this.bookings.createTimeOff(org, {
        providerId: text(input.providerId),
        startsAt: String(input.startsAt),
        endsAt: String(input.endsAt),
        kind: "other",
        note: text(input.note),
      })
      return {}
    }
    const booking = await this.bookings.setStatus(
      org,
      String(input.bookingId),
      String(input.status) as BookingView["status"],
      { by: "staff", userId: person.userId }
    )
    return { bookingId: booking.id }
  }
}
