// @vitest-environment node

// «مساعد مدار» in Madar Booking (booking/assistant.ts): it answers from the business's own
// bookings, only ever prepares a change, and the change runs when the person confirms it --
// once, with their own permission. The model is stood in for by a script.
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AiChatLlmClientLike, RunChatTurnInput } from "../ai-chat/llm-client"
import { ASSISTANT_MONTHLY_MESSAGES, BookingAssistant } from "../booking/assistant"
import {
  AssistantSpeech,
  AssistantWhatsApp,
  type AssistantWhatsAppGateway,
} from "../booking/assistant-channels"
import { BookingService } from "../booking/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { DEFAULT_PLATFORM_SETTINGS } from "../platform-settings/types"

const ORG = "20000000-0000-0000-0000-000000000001"
const USER = "10000000-0000-0000-0000-000000000001"
const OTHER_USER = "10000000-0000-0000-0000-000000000002"
const HOUR = 3600_000

type Step = (run: RunChatTurnInput["executeTool"]) => Promise<string>

describe("مساعد مدار in Madar Booking", () => {
  let database: PostgresDatabase
  let bookings: BookingService
  let assistant: BookingAssistant
  let now: number
  let serviceId: string
  let providerId: string
  // What the model does on its next turns, and what it was given each time.
  let script: Step[]
  let given: RunChatTurnInput[]
  const owner = { organizationId: ORG, userId: USER, workspaceId: null, canManage: true }
  const viewer = { organizationId: ORG, userId: OTHER_USER, workspaceId: null, canManage: false }

  const llm: AiChatLlmClientLike = {
    runChatTurn: async (input) => {
      given.push(input)
      const step = script.shift()
      const text = step ? await step(input.executeTool) : "تمام."
      return { text, toolCalls: [], stopReason: "end_turn" }
    },
    runChatTurnStreaming: async () => {
      throw new Error("not used")
    },
  }

  beforeEach(async () => {
    process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
    const mem = newDb({ autoCreateForeignKeyIndices: true })
    database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
    await runIdentityMigrations(database, process.cwd())
    await database.query(
      `insert into users (id, email, password_hash, full_name, email_verified_at)
       values ($1, 'o@x.com', 'h', 'Owner', now())`,
      [USER]
    )
    await database.query(
      `insert into organizations (id, name, owner_user_id, settings)
       values ($1, 'صالون لمسة', $2, '{"bookingEnabled": true}'::jsonb)`,
      [ORG, USER]
    )
    // Noon in Riyadh on a fixed day, so "today" and the free times are the same on every run.
    now = Date.parse("2027-03-10T09:00:00.000Z")
    bookings = new BookingService(database, () => new Date(now))
    script = []
    given = []
    assistant = new BookingAssistant(database, bookings, llm, "test-model", () => new Date(now))
    serviceId = (
      await bookings.createService(ORG, {
        name: "قص شعر",
        durationMinutes: 60,
        price: 80,
        bufferMinutes: 0,
        capacity: 1,
        visibility: "published",
        isActive: true,
        options: [],
        addons: [],
        bundleServiceIds: [],
        resourceIds: [],
      })
    ).id
    providerId = (
      await bookings.createProvider(ORG, null, {
        name: "نورة",
        isActive: true,
        commissionRate: 0,
        serviceIds: [serviceId],
        hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          weekday,
          startMinute: 0,
          endMinute: 1440,
        })),
      })
    ).id
    await bookings.updateSettings(ORG, { slug: "lamsa", onlineEnabled: true, leadTimeMinutes: 0 })
  })

  afterEach(async () => {
    await database.end()
  })

  const at = (hours: number) => new Date(now + hours * HOUR).toISOString()
  const last = (conversation: Awaited<ReturnType<BookingAssistant["conversation"]>>) =>
    conversation.messages[conversation.messages.length - 1]

  it("answers from the business's own bookings and knows its services and staff", async () => {
    await bookings.createBooking(
      ORG,
      {
        serviceId,
        providerId,
        startsAt: at(3),
        customerName: "ريم",
        customerPhone: "0500000001",
        partySize: 1,
        force: false,
        addonIds: [],
      },
      { source: "staff", userId: USER, workspaceId: null }
    )
    let agenda = ""
    let found = ""
    let sales = ""
    script = [
      async (run) => {
        agenda = await run("get_day_agenda", { date: "2027-03-10" })
        found = await run("find_customer", { query: "ريم" })
        sales = await run("sales_summary", { from: "2027-03-01", to: "2027-03-31" })
        return "عندك حجز واحد اليوم."
      },
    ]
    const conversation = await assistant.send(owner, "وش عندي اليوم؟")

    expect(JSON.parse(agenda)).toMatchObject({
      count: 1,
      bookings: [{ customer: "ريم", service: "قص شعر", staff: "نورة", time: "15:00" }],
    })
    expect(JSON.parse(found).customers).toEqual([
      { name: "ريم", phone: "0500000001", visits: 1, last: "2027-03-10" },
    ])
    expect(JSON.parse(sales)).toMatchObject({
      period: { bookings: 1, income: 80, topServices: [{ name: "قص شعر", bookings: 1 }] },
      periodBefore: { bookings: 0, income: 0 },
    })
    expect(conversation.messages.map((one) => [one.role, one.content])).toEqual([
      ["user", "وش عندي اليوم؟"],
      ["assistant", "عندك حجز واحد اليوم."],
    ])
    expect(conversation.usage).toEqual({ used: 1, limit: ASSISTANT_MONTHLY_MESSAGES })
    // It is told the day, the business, and the services and staff by id.
    expect(given[0].systemPrompt).toContain("صالون لمسة")
    expect(given[0].systemPrompt).toContain("2027-03-10")
    expect(given[0].systemPrompt).toContain(`${serviceId} | قص شعر | 60 | 80`)
    expect(given[0].systemPrompt).toContain(`${providerId} | نورة`)
    expect(given[0].model).toBe("test-model")
  })

  it("only prepares a booking, and makes it once the person confirms", async () => {
    let free = ""
    let prepared = ""
    script = [
      async (run) => {
        free = await run("find_free_times", { serviceId })
        const first = JSON.parse(free).times[0]
        prepared = await run("prepare_booking", {
          serviceId,
          startsAt: first.startsAt,
          customerName: "سارة",
          customerPhone: "0555555555",
        })
        // A second one in the same turn is refused.
        expect(
          await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
        ).toContain("one action at a time")
        return "جهّزت الحجز، ينتظر تأكيدك."
      },
    ]
    const asked = await assistant.send(owner, "احجز لسارة أقرب موعد قص")
    expect(JSON.parse(free).date).toBe("2027-03-10")
    expect(prepared).toContain("PREPARED")
    const card = last(asked)
    expect(card.action).toMatchObject({
      status: "pending",
      view: {
        kind: "create_booking",
        serviceName: "قص شعر",
        providerName: "نورة",
        customerName: "سارة",
        customerPhone: "0555555555",
        price: 80,
      },
    })
    // Nothing is booked yet.
    expect(await bookings.listBookings(ORG, { search: "سارة" })).toHaveLength(0)

    const done = await assistant.decide(owner, card.id, true)
    const made = await bookings.listBookings(ORG, { search: "سارة" })
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ customerName: "سارة", providerId, source: "staff" })
    expect(last(done).action).toMatchObject({ status: "done", bookingId: made[0].id, error: null })

    // Pressed again: refused, and still one booking.
    await expect(assistant.decide(owner, card.id, true)).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_ACTION_DECIDED",
    })
    expect(await bookings.listBookings(ORG, { search: "سارة" })).toHaveLength(1)

    // Next turn it is reminded that the action was done.
    await assistant.send(owner, "شكرًا")
    const reminded = given[1].messages.map((one) => one.content).join("\n")
    expect(reminded).toContain("[Prepared action create_booking: done]")
    expect(given[1].messages[0].role).toBe("user")
  })

  it("refuses to prepare a time that is taken, and says why a confirmed action failed", async () => {
    const taken = at(5)
    const book = (name: string) =>
      bookings.createBooking(
        ORG,
        {
          serviceId,
          providerId,
          startsAt: taken,
          customerName: name,
          partySize: 1,
          force: false,
          addonIds: [],
        },
        { source: "staff", userId: USER, workspaceId: null }
      )
    await book("أولى")
    let refused = ""
    script = [
      async (run) => {
        refused = await run("prepare_booking", { serviceId, startsAt: taken, customerName: "هند" })
        return "هذا الوقت محجوز."
      },
    ]
    expect(last(await assistant.send(owner, "احجز لهند")).action).toBeNull()
    expect(refused).toContain("not free")

    // A time free when prepared and taken by someone else before the person confirmed.
    const later = at(8)
    script = [
      async (run) => {
        await run("prepare_booking", { serviceId, startsAt: later, customerName: "هند" })
        return "جهّزت الحجز."
      },
    ]
    const card = last(await assistant.send(owner, "طيب الساعة 8"))
    await bookings.createBooking(
      ORG,
      {
        serviceId,
        providerId,
        startsAt: later,
        customerName: "غيرها",
        partySize: 1,
        force: false,
        addonIds: [],
      },
      { source: "staff", userId: USER, workspaceId: null }
    )
    const failed = last(await assistant.decide(owner, card.id, true))
    expect(failed.action).toMatchObject({ status: "failed", bookingId: null })
    expect(failed.action?.error).toBeTruthy()
    expect(await bookings.listBookings(ORG, { search: "هند" })).toHaveLength(0)
  })

  it("lets a prepared action go when declined or when the person moves on", async () => {
    const prepare: Step = async (run) => {
      await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
      return "جهّزت الخدمة."
    }
    script = [prepare, prepare]
    const first = last(await assistant.send(owner, "أضف خدمة صبغة"))
    expect(last(await assistant.decide(owner, first.id, false)).action?.status).toBe("declined")

    const second = last(await assistant.send(owner, "أضف خدمة صبغة"))
    expect(second.action?.status).toBe("pending")
    const moved = await assistant.send(owner, "خلاص غيرت رأيي")
    expect(moved.messages.find((one) => one.id === second.id)?.action?.status).toBe("declined")
    expect((await bookings.listServices(ORG)).map((one) => one.name)).toEqual(["قص شعر"])
  })

  it("adds a confirmed service, bookable at once, and changes a booking's state", async () => {
    script = [
      async (run) => {
        await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
        return "جهّزت الخدمة."
      },
    ]
    const card = last(await assistant.send(owner, "أضف خدمة صبغة 90 دقيقة بـ 200"))
    expect(card.action?.view).toMatchObject({
      kind: "create_service",
      serviceName: "صبغة",
      durationMinutes: 90,
      price: 200,
    })
    await assistant.decide(owner, card.id, true)
    const added = (await bookings.listServices(ORG)).find((one) => one.name === "صبغة")
    expect(added).toMatchObject({ durationMinutes: 90, price: 200, isActive: true })
    // Given to the staff, so there are times to book.
    const free = await bookings.availability(
      ORG,
      { serviceId: added!.id, date: "2027-03-11" },
      { online: false }
    )
    expect(free.slots.length).toBeGreaterThan(0)

    const booking = await bookings.createBooking(
      ORG,
      {
        serviceId,
        providerId,
        startsAt: at(4),
        customerName: "نوف",
        partySize: 1,
        force: false,
        addonIds: [],
      },
      { source: "staff", userId: USER, workspaceId: null }
    )
    script = [
      async (run) => {
        await run("prepare_booking_status", { bookingId: booking.id, status: "cancelled" })
        return "جهّزت الإلغاء."
      },
    ]
    const cancel = last(await assistant.send(owner, "الغِ حجز نوف"))
    expect(cancel.action?.view).toMatchObject({
      kind: "set_booking_status",
      bookingNumber: booking.number,
      customerName: "نوف",
      status: "cancelled",
    })
    expect((await bookings.getBooking(ORG, booking.id)).status).not.toBe("cancelled")
    await assistant.decide(owner, cancel.id, true)
    expect((await bookings.getBooking(ORG, booking.id)).status).toBe("cancelled")
  })

  it("keeps changes to the people allowed to make them, and each person's chat to themselves", async () => {
    let refused = ""
    script = [
      async (run) => {
        refused = await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
        return "ما عندك صلاحية."
      },
    ]
    const asked = await assistant.send(viewer, "أضف خدمة")
    expect(refused).toContain("not change")
    expect(last(asked).action).toBeNull()

    // The owner's prepared action is not the viewer's to decide, nor theirs to see.
    script = [
      async (run) => {
        await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
        return "جهّزت."
      },
    ]
    const card = last(await assistant.send(owner, "أضف خدمة"))
    await expect(assistant.decide(viewer, card.id, true)).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_ACTION_NOT_FOUND",
    })
    expect((await assistant.conversation(viewer)).messages).toHaveLength(2)
    // A person who lost the permission after it was prepared cannot confirm it.
    await expect(
      assistant.decide({ ...owner, canManage: false }, card.id, true)
    ).rejects.toMatchObject({ code: "AUTH_FORBIDDEN" })
    expect((await assistant.conversation(owner)).messages.at(-1)?.action?.status).toBe("pending")

    // Starting over puts the messages away, lets the waiting action go, and keeps the count.
    const cleared = await assistant.clear(owner)
    expect(cleared.messages).toEqual([])
    expect(cleared.usage.used).toBe(2)
    await expect(assistant.decide(owner, card.id, true)).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_ACTION_DECIDED",
    })
    expect((await assistant.conversation(viewer)).messages).toHaveLength(2)
  })

  it("counts against the package's own number of messages when it has one", async () => {
    assistant.messageLimit = async () => 1000
    expect((await assistant.conversation(owner)).usage).toEqual({ used: 0, limit: 1000 })
    // A package that doesn't say: the usual number.
    assistant.messageLimit = async () => null
    expect((await assistant.conversation(owner)).usage.limit).toBe(ASSISTANT_MONTHLY_MESSAGES)
  })

  it("stops at the month's limit, and says so when there is no AI to ask", async () => {
    const values: string[] = []
    for (let i = 0; i < ASSISTANT_MONTHLY_MESSAGES; i += 1) {
      values.push(
        `('00000000-0000-4000-8000-${String(i).padStart(12, "0")}', '${ORG}', '${USER}', 'user', 'x', '2027-03-05T10:00:00Z')`
      )
    }
    await database.query(
      `insert into booking_assistant_messages (id, organization_id, user_id, role, content, created_at)
       values ${values.join(",")}`
    )
    await expect(assistant.send(owner, "مرحبا")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_LIMIT",
    })
    // A new month starts the count again.
    now = Date.parse("2027-04-02T09:00:00.000Z")
    expect((await assistant.send(owner, "مرحبا")).usage.used).toBe(1)

    const silent = new BookingAssistant(database, bookings, null, "test-model", () => new Date(now))
    expect((await silent.conversation(owner)).available).toBe(false)
    await expect(silent.send(owner, "مرحبا")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_UNAVAILABLE",
    })
  })

  it("moves a booking to a free time once confirmed, and refuses a taken one", async () => {
    const make = (name: string, hours: number) =>
      bookings.createBooking(
        ORG,
        {
          serviceId,
          providerId,
          startsAt: at(hours),
          customerName: name,
          partySize: 1,
          force: false,
          addonIds: [],
        },
        { source: "staff", userId: USER, workspaceId: null }
      )
    const booking = await make("نوف", 4)
    await make("غيرها", 6)
    let refused = ""
    script = [
      async (run) => {
        refused = await run("prepare_booking_move", { bookingId: booking.id, startsAt: at(6) })
        await run("prepare_booking_move", { bookingId: booking.id, startsAt: at(8) })
        return "جهّزت النقل."
      },
    ]
    const card = last(await assistant.send(owner, "انقل حجز نوف"))
    expect(refused).toContain("not free")
    expect(card.action?.view).toMatchObject({
      kind: "move_booking",
      bookingNumber: booking.number,
      customerName: "نوف",
      providerName: "نورة",
      startsAt: at(8),
      previousStartsAt: at(4),
    })
    expect((await bookings.getBooking(ORG, booking.id)).startsAt).toBe(at(4))
    expect(last(await assistant.decide(owner, card.id, true)).action?.status).toBe("done")
    expect((await bookings.getBooking(ORG, booking.id)).startsAt).toBe(at(8))
  })

  it("makes a payment link for a booking once confirmed, where online payment is set up", async () => {
    const booking = await bookings.createBooking(
      ORG,
      {
        serviceId,
        providerId,
        startsAt: at(4),
        customerName: "ريم",
        customerPhone: "0555123456",
        partySize: 1,
        force: false,
        addonIds: [],
      },
      { source: "staff", userId: USER, workspaceId: null }
    )
    let refused = ""
    script = [
      async (run) => {
        refused = await run("prepare_payment_link", { bookingId: booking.id })
        return "الدفع الإلكتروني غير مفعّل."
      },
    ]
    expect(last(await assistant.send(owner, "رابط دفع لريم")).action).toBeNull()
    expect(refused).toContain("not set up")

    await database.query(
      `update booking_settings set moyasar_publishable_key = 'pk_test_abc',
              moyasar_secret_encrypted = 'kept' where organization_id = $1`,
      [ORG]
    )
    script = [
      async (run) => {
        await run("prepare_payment_link", { bookingId: booking.id })
        return "جهّزت رابط الدفع."
      },
    ]
    const card = last(await assistant.send(owner, "رابط دفع لريم"))
    expect(card.action?.view).toMatchObject({
      kind: "request_payment",
      customerName: "ريم",
      price: 80,
    })
    // Nothing is asked of the customer yet.
    expect((await bookings.publicBooking(booking.publicToken)).payment).toBeNull()

    const done = last(await assistant.decide(owner, card.id, true))
    expect(done.action).toMatchObject({ status: "done", bookingId: booking.id })
    expect(done.action?.link).toBe(`https://app.madar.my/bk/${booking.publicToken}`)
    expect(done.action?.whatsappLink).toContain("https://wa.me/966555123456?text=")
    expect(decodeURIComponent(done.action!.whatsappLink!)).toContain(done.action!.link!)
    // The customer's own page now takes the whole price, and the booking is not let go unpaid.
    const page = await bookings.publicBooking(booking.publicToken)
    expect(page.payment).toMatchObject({ amount: 80, publishableKey: "pk_test_abc", full: true })
    now += 48 * HOUR
    expect((await bookings.getBooking(ORG, booking.id)).status).not.toBe("cancelled")

    // A paid booking has nothing left to ask for.
    await bookings.setPayment(ORG, booking.id, { paid: true, method: "cash" })
    await expect(bookings.requestPayment(ORG, booking.id)).rejects.toMatchObject({
      code: "BOOKING_PAYMENT_NOT_DUE",
    })
  })

  it("writes down a recording through the speech service", async () => {
    let key = ""
    const calls: Array<{ auth: string | null; model: unknown; name: string }> = []
    let answer: unknown = { text: "  وش عندي اليوم؟ " }
    const speech = new AssistantSpeech(
      { get: async () => ({ ...DEFAULT_PLATFORM_SETTINGS, speechApiKey: key }) },
      (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const form = init?.body as FormData
        calls.push({
          auth: new Headers(init?.headers).get("authorization"),
          model: form.get("model"),
          name: (form.get("file") as File).name,
        })
        return new Response(JSON.stringify(answer), { status: answer ? 200 : 500 })
      }) as typeof fetch
    )
    const audio = Buffer.from("not really audio")
    expect(await speech.ready()).toBe(false)
    await expect(speech.transcribe(audio, "audio/webm")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_VOICE_UNAVAILABLE",
    })
    key = "sk-test"
    expect(await speech.ready()).toBe(true)
    expect(await speech.transcribe(audio, "audio/webm;codecs=opus")).toBe("وش عندي اليوم؟")
    expect(calls).toEqual([{ auth: "Bearer sk-test", model: "gpt-transcribe", name: "voice.webm" }])
    await expect(speech.transcribe(audio, "video/quicktime")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_VOICE_INVALID",
    })
    answer = { text: "  " }
    await expect(speech.transcribe(audio, "audio/mp4")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_VOICE_EMPTY",
    })
    answer = null
    await expect(speech.transcribe(audio, "audio/mp4")).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_VOICE_FAILED",
    })
  })

  it("adds a staff member, changes a service and records time off once confirmed", async () => {
    script = [
      async (run) => {
        expect(await run("prepare_staff_member", {})).toContain("name is needed")
        await run("prepare_staff_member", {
          name: "ضياء",
          workDays: [0, 1, 2],
          startTime: "10:00",
          endTime: "18:00",
        })
        return "جهّزت إضافة ضياء."
      },
    ]
    const staff = last(await assistant.send(owner, "أضف مقدم خدمة اسمه ضياء"))
    expect(staff.action?.view).toMatchObject({
      kind: "create_provider",
      providerName: "ضياء",
      serviceNames: ["قص شعر"],
      workDays: [0, 1, 2],
      startMinute: 600,
      endMinute: 1080,
    })
    expect((await bookings.listProviders(ORG)).map((one) => one.name)).toEqual(["نورة"])
    await assistant.decide(owner, staff.id, true)
    const added = (await bookings.listProviders(ORG)).find((one) => one.name === "ضياء")
    expect(added).toMatchObject({ isActive: true, serviceIds: [serviceId] })
    expect(added?.hours).toEqual(
      [0, 1, 2].map((weekday) => ({ weekday, startMinute: 600, endMinute: 1080 }))
    )

    script = [
      async (run) => {
        expect(await run("prepare_service_change", { serviceId })).toContain("say what to change")
        await run("prepare_service_change", { serviceId, price: 95, durationMinutes: 45 })
        return "جهّزت التعديل."
      },
    ]
    const change = last(await assistant.send(owner, "خل القص بـ 95 و45 دقيقة"))
    expect(change.action?.view).toMatchObject({
      kind: "update_service",
      serviceName: "قص شعر",
      newPrice: 95,
      newDurationMinutes: 45,
    })
    await assistant.decide(owner, change.id, true)
    expect((await bookings.listServices(ORG))[0]).toMatchObject({
      name: "قص شعر",
      price: 95,
      durationMinutes: 45,
      isActive: true,
    })

    script = [
      async (run) => {
        expect(await run("prepare_time_off", { startsAt: at(30), endsAt: at(20) })).toContain(
          "later end"
        )
        await run("prepare_time_off", {
          providerId,
          startsAt: at(24),
          endsAt: at(48),
          note: "إجازة",
        })
        return "جهّزت الإجازة."
      },
    ]
    const off = last(await assistant.send(owner, "نورة إجازة بكرة"))
    expect(off.action?.view).toMatchObject({
      kind: "create_time_off",
      providerName: "نورة",
      note: "إجازة",
    })
    await assistant.decide(owner, off.id, true)
    expect(await bookings.listTimeOff(ORG)).toMatchObject([{ providerId, note: "إجازة" }])
  })

  it("shows a form when it needs details, and takes the answers as the next message", async () => {
    let shown = ""
    script = [
      async (run) => {
        expect(await run("ask_form", { title: "حجز", fields: [] })).toContain("at least one field")
        shown = await run("ask_form", {
          title: "تفاصيل الحجز",
          fields: [
            {
              key: "service",
              label: "الخدمة",
              type: "choice",
              options: ["قص شعر"],
              required: true,
            },
            { key: "phone", label: "الجوال", type: "phone" },
            { key: "bad", label: "x", type: "password" },
          ],
        })
        return "عبّ النموذج."
      },
      async () => "تمام، أجهّز الحجز.",
    ]
    const asked = last(await assistant.send(owner, "احجز لضياء"))
    expect(shown).toContain("FORM SHOWN")
    expect(asked.action).toMatchObject({
      status: "pending",
      view: {
        kind: "ask",
        title: "تفاصيل الحجز",
        fields: [
          { key: "service", label: "الخدمة", type: "choice", options: ["قص شعر"], required: true },
          { key: "phone", label: "الجوال", type: "phone", required: false },
        ],
      },
    })
    // A form is answered, not confirmed; and a required field cannot be skipped.
    await expect(assistant.decide(owner, asked.id, true)).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_ACTION_NOT_FOUND",
    })
    await expect(assistant.answerForm(owner, asked.id, { phone: "0555" })).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_FORM_INCOMPLETE",
    })
    const answered = await assistant.answerForm(owner, asked.id, {
      service: "قص شعر",
      phone: "0555123456",
      other: "ignored",
    })
    expect(answered.messages.find((one) => one.id === asked.id)?.action?.status).toBe("done")
    expect(answered.messages.at(-2)).toMatchObject({
      role: "user",
      content: "الخدمة: قص شعر\nالجوال: 0555123456",
    })
    expect(answered.messages.at(-1)?.content).toBe("تمام، أجهّز الحجز.")
    await expect(
      assistant.answerForm(owner, asked.id, { service: "قص شعر" })
    ).rejects.toMatchObject({
      code: "BOOKING_ASSISTANT_ACTION_DECIDED",
    })
  })

  describe("on WhatsApp", () => {
    const MADAR = "111222333"
    let codes: Array<{ to: string; code: string }>
    let sent: Array<{ to: string; body: string; choices?: string[] }>
    let permissions: string[] | null
    let whatsapp: AssistantWhatsApp

    const event = (from: string, body: string, id: string, phoneNumberId = MADAR) => ({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: phoneNumberId },
                messages: [{ id, from, type: "text", text: { body } }],
              },
            },
          ],
        },
      ],
    })
    const left = (payload: unknown) =>
      (payload as ReturnType<typeof event>).entry[0].changes[0].value.messages.length
    const answered = (count: number) => vi.waitFor(() => expect(sent).toHaveLength(count))

    beforeEach(() => {
      codes = []
      sent = []
      permissions = ["booking:view", "booking:manage"]
      const gateway: AssistantWhatsAppGateway = {
        phoneNumberId: async () => MADAR,
        displayNumber: async () => "+966 55 000 0000",
        sendCode: async (_organizationId, to, code) => {
          codes.push({ to, code })
        },
        sendText: async (to, body, choices) => {
          sent.push({ to, body, choices })
        },
        permissionsOf: async () => permissions,
      }
      whatsapp = new AssistantWhatsApp(database, assistant, gateway, () => new Date(now))
    })

    const link = async () => {
      await whatsapp.start(owner, "0555000111")
      await whatsapp.verify(owner, codes[codes.length - 1].code)
      sent = []
    }

    it("links a person's own number with a code sent to it", async () => {
      expect(await whatsapp.status(owner)).toEqual({
        available: true,
        phone: null,
        verified: false,
        number: "+966 55 000 0000",
      })
      await expect(whatsapp.start(owner, "12")).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_PHONE_INVALID",
      })
      expect(await whatsapp.start(owner, "0555000111")).toMatchObject({
        phone: "966555000111",
        verified: false,
      })
      expect(codes).toHaveLength(1)
      expect(codes[0]).toMatchObject({ to: "966555000111" })
      expect(codes[0].code).toMatch(/^\d{6}$/)
      // Asked again at once: told to wait.
      await expect(whatsapp.start(owner, "0555000111")).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_CODE_WAIT",
      })
      const wrong = codes[0].code === "000000" ? "111111" : "000000"
      await expect(whatsapp.verify(owner, wrong)).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_CODE_WRONG",
      })
      // Not linked yet: its messages are nobody's.
      expect(left(await whatsapp.handleWebhook(event("966555000111", "مرحبا", "m0")))).toBe(1)

      expect(await whatsapp.verify(owner, codes[0].code)).toMatchObject({ verified: true })
      expect(sent[0]).toMatchObject({ to: "966555000111" })
      expect(sent[0].body).toContain("تم ربط رقمك")
      // The code works once, and the number is this person's alone.
      await expect(whatsapp.verify(owner, codes[0].code)).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_CODE_INVALID",
      })
      await expect(whatsapp.start(viewer, "0555000111")).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_PHONE_TAKEN",
      })
      // Too many wrong tries close the code.
      now += 2 * 60_000
      await whatsapp.start(viewer, "0555000222")
      for (let i = 0; i < 5; i += 1) {
        await expect(whatsapp.verify(viewer, "abcdef")).rejects.toMatchObject({
          code: "BOOKING_ASSISTANT_CODE_WRONG",
        })
      }
      await expect(whatsapp.verify(viewer, codes[1].code)).rejects.toMatchObject({
        code: "BOOKING_ASSISTANT_CODE_INVALID",
      })

      expect(await whatsapp.unlink(owner)).toMatchObject({ phone: null, verified: false })
    })

    it("answers a linked number, and keeps its messages out of everything else", async () => {
      await link()
      script = [async () => "عندك حجز واحد اليوم."]
      const rest = await whatsapp.handleWebhook(event("966555000111", "وش عندي اليوم؟", "m1"))
      expect(left(rest)).toBe(0)
      await answered(1)
      expect(sent[0]).toEqual({
        to: "966555000111",
        body: "عندك حجز واحد اليوم.",
        choices: undefined,
      })
      expect((await assistant.conversation(owner)).messages.map((one) => one.content)).toEqual([
        "وش عندي اليوم؟",
        "عندك حجز واحد اليوم.",
      ])

      // Delivered twice by Meta: answered once, and still kept from the others.
      expect(
        left(await whatsapp.handleWebhook(event("966555000111", "وش عندي اليوم؟", "m1")))
      ).toBe(0)
      // A stranger's message, and one to another number, are left alone.
      expect(left(await whatsapp.handleWebhook(event("966500000009", "مرحبا", "m2")))).toBe(1)
      expect(left(await whatsapp.handleWebhook(event("966555000111", "مرحبا", "m3", "999")))).toBe(
        1
      )
      // A picture or a voice note: asked to write instead.
      const picture = event("966555000111", "", "m4")
      picture.entry[0].changes[0].value.messages[0] = {
        id: "m4",
        from: "966555000111",
        type: "image",
      } as never
      await whatsapp.handleWebhook(picture)
      await answered(2)
      expect(sent[1].body).toContain("نصًا")
      expect(given).toHaveLength(1)
    })

    it("does a prepared action when the person writes تأكيد, and drops it on إلغاء", async () => {
      await link()
      const prepare: Step = async (run) => {
        const free = JSON.parse(await run("find_free_times", { serviceId }))
        await run("prepare_booking", {
          serviceId,
          startsAt: free.times[0].startsAt,
          customerName: "سارة",
          customerPhone: "0555555555",
        })
        return "جهّزت الحجز."
      }
      script = [prepare, prepare]
      await whatsapp.handleWebhook(event("966555000111", "احجز لسارة", "a1"))
      await answered(1)
      expect(sent[0].choices).toEqual(["تأكيد", "إلغاء"])
      expect(sent[0].body).toContain("جهّزت الحجز.")
      expect(sent[0].body).toContain("العميل: سارة (0555555555)")
      expect(sent[0].body).toContain("الخدمة: قص شعر")
      expect(await bookings.listBookings(ORG, { search: "سارة" })).toHaveLength(0)

      await whatsapp.handleWebhook(event("966555000111", "إلغاء", "a2"))
      await answered(2)
      expect(sent[1].body).toContain("ما تغيّر شيء")
      expect(await bookings.listBookings(ORG, { search: "سارة" })).toHaveLength(0)

      await whatsapp.handleWebhook(event("966555000111", "احجز لسارة", "a3"))
      await answered(3)
      await whatsapp.handleWebhook(event("966555000111", "تأكيد.", "a4"))
      await answered(4)
      expect(sent[3].body).toContain("تم التنفيذ")
      expect(await bookings.listBookings(ORG, { search: "سارة" })).toHaveLength(1)
      // The word alone, with nothing waiting, is an ordinary message.
      await whatsapp.handleWebhook(event("966555000111", "تأكيد", "a5"))
      await answered(5)
      expect(given).toHaveLength(3)
    })

    it("follows the person's permissions at every message", async () => {
      await link()
      permissions = ["booking:view"]
      script = [
        async (run) => {
          expect(
            await run("prepare_service", { name: "صبغة", durationMinutes: 90, price: 200 })
          ).toContain("not change")
          return "حسابك للاطلاع فقط."
        },
      ]
      await whatsapp.handleWebhook(event("966555000111", "أضف خدمة", "p1"))
      await answered(1)
      expect(sent[0].choices).toBeUndefined()

      // Removed from the team: the number is cut off, and the assistant is not asked.
      permissions = null
      await whatsapp.handleWebhook(event("966555000111", "وش عندي؟", "p2"))
      await answered(2)
      expect(sent[1].body).toContain("انتهى ربط هذا الرقم")
      expect((await whatsapp.status(owner)).phone).toBeNull()
      expect(given).toHaveLength(1)
      expect(left(await whatsapp.handleWebhook(event("966555000111", "مرحبا", "p3")))).toBe(1)
    })
  })
})
