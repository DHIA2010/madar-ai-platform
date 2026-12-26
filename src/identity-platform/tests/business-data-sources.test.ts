// @vitest-environment node

// Madar Business's data sources (business/data-sources.ts): an address on the company's own
// system, asked about one thing by a flow's step («جلب بيانات») and by the AI, with what came
// back put in the flow's messages and handed to the AI (the company's system, the AI and Meta
// stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessChatFlowsService, flowGaps, flowInputSchema } from "../business/chat-flows"
import {
  BusinessDataSourcesService,
  checkedUrl,
  dataSourceInputSchema,
  flattenAnswer,
  isInsideAddress,
  type SourceRequest,
} from "../business/data-sources"
import { BusinessInboxService, type ReplyRequest, type WrittenReply } from "../business/inbox"
import { BusinessService } from "../business/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const user = "10000000-0000-0000-0000-000000000001"
const SARA = "966551230001"
let database: PostgresDatabase
let inbox: BusinessInboxService
let flows: BusinessChatFlowsService
let sources: BusinessDataSourcesService
let now = new Date("2026-12-26T10:00:00Z")
let sent: Array<{ to: string; body: string; choices?: string[] }>
let asked: ReplyRequest[]
let requests: SourceRequest[]
// What the company's system answers, and what the AI writes: set by each test.
let system: (request: SourceRequest) => { status: number; text: string }
let write: (request: ReplyRequest) => WrittenReply

const ORDERS: Record<string, unknown> = {
  "5521": { order: { status: "delivered", delivered_at: "2026-12-24" }, total: 240 },
  "7000": { order: { status: "shipped", eta: "غدًا" }, total: 99 },
}

beforeEach(async () => {
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@fresh.test', 'h', 'ريم', now())`,
    [user]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'توصيل فريش', $2, 'active', $3::jsonb)`,
    [org, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
  )
  await database.query(
    `insert into whatsapp_merchant_connections (organization_id, send_mode, status,
       phone_number_id, waba_id)
     values ($1, 'business', 'connected', '8800', '7700')`,
    [org]
  )
  now = new Date("2026-12-26T10:00:00Z")
  sent = []
  asked = []
  requests = []
  system = (request) => {
    const number = new URL(request.url).pathname.split("/").pop() ?? ""
    const order = ORDERS[number]
    return order ? { status: 200, text: JSON.stringify(order) } : { status: 404, text: "" }
  }
  write = () => ({ reply: "رد المساعد الآلي", handoff: false, askedNumber: false })
  const business = new BusinessService(database, null, null)
  sources = new BusinessDataSourcesService(database, {
    fetcher: async (request) => {
      requests.push(request)
      return system(request)
    },
    now: () => now,
  })
  flows = new BusinessChatFlowsService(database, { chat: null, now: () => now })
  let wamid = 0
  inbox = new BusinessInboxService(database, {
    flows,
    sources,
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: {
      write: async (request) => {
        asked.push(request)
        return write(request)
      },
    },
    send: async (_auth, _phoneNumberId, to, body) => {
      sent.push({ to, body })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    sendChoices: async (_auth, _phoneNumberId, to, body, choices) => {
      sent.push({ to, body, choices })
      wamid += 1
      return `wamid.out.${wamid}`
    },
    now: () => now,
  })
  flows.setChat({
    say: (o, c, text) => inbox.notice(o, c, text),
    choices: (o, c, text, options) => inbox.choices(o, c, text, options),
    handOver: (o, c) => inbox.handOver(o, c),
    addLead: (o, c) => inbox.addLead(o, c),
    aiSay: (o, c, brief) => inbox.aiSay(o, c, brief),
    lookup: (o, c, sourceId, values) => inbox.lookup(o, c, sourceId, values, "flow"),
  })
  await inbox.saveSettings(
    org,
    { enabled: true, businessInfo: "توصيل وجبات صحية في الرياض باشتراك شهري.", instructions: "" },
    user
  )
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const receive = async (text: string, from = SARA) => {
  incoming += 1
  now = new Date(now.getTime() + 1000)
  await inbox.handleWebhook({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "8800" },
              contacts: [{ wa_id: from, profile: { name: "سارة الحربي" } }],
              messages: [{ id: `wamid.in.${incoming}`, from, type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  })
  await inbox.idle()
}
const orderSource = (more: Record<string, unknown> = {}) =>
  sources.create(
    org,
    dataSourceInputSchema.parse({
      name: "حالة الطلب",
      purpose: "حالة أي طلب برقمه: أين وصل ومتى يُسلَّم.",
      url: "https://shop.example.sa/api/orders/{order_number}",
      secret: "s3cret",
      inputs: [{ key: "order_number", label: "رقم الطلب" }],
      ...more,
    })
  )

describe("data sources", () => {
  it("takes only a public https address, and never shows the secret again", async () => {
    for (const url of [
      "http://shop.example.sa/orders",
      "https://127.0.0.1/orders",
      "https://localhost/orders",
      "https://10.0.0.5/orders",
      "https://user:pass@shop.example.sa/orders",
      "not a link",
    ]) {
      expect(() => checkedUrl(url)).toThrow()
    }
    expect(checkedUrl("https://shop.example.sa/orders/{order_number}").hostname).toBe(
      "shop.example.sa"
    )
    for (const inside of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1"]) {
      expect(isInsideAddress(inside)).toBe(true)
    }
    expect(isInsideAddress("8.8.8.8")).toBe(false)
    await expect(
      sources.create(
        org,
        dataSourceInputSchema.parse({ name: "داخلي", url: "https://192.168.1.4/x", inputs: [] })
      )
    ).rejects.toMatchObject({ code: "BUSINESS_DATA_SOURCE_URL" })

    const made = await orderSource()
    expect(made).toMatchObject({ name: "حالة الطلب", hasSecret: true, enabled: true })
    expect(JSON.stringify(await sources.list(org))).not.toContain("s3cret")
    const stored = await database.query<{ secret_enc: string }>(
      `select secret_enc from biz_data_sources where id = $1`,
      [made.id]
    )
    expect(stored.rows[0].secret_enc).not.toContain("s3cret")
    // Saved again without a secret: the one kept stays. With an empty one: it goes.
    const { hasSecret: _a, ...same } = made
    void _a
    expect(
      (await sources.update(org, made.id, dataSourceInputSchema.parse({ ...same }))).hasSecret
    ).toBe(true)
    expect(
      (await sources.update(org, made.id, dataSourceInputSchema.parse({ ...same, secret: "" })))
        .hasSecret
    ).toBe(false)
  })

  it("reads every value of the answer as a named field", () => {
    expect(
      flattenAnswer({ order: { status: "shipped", items: [{ name: "قهوة" }] }, total: 5 })
    ).toEqual([
      { key: "order.status", value: "shipped" },
      { key: "order.items.1.name", value: "قهوة" },
      { key: "total", value: "5" },
    ])
    // A "data" wrapper is looked through.
    expect(flattenAnswer({ success: true, data: { status: "paid" } })).toEqual([
      { key: "status", value: "paid" },
      { key: "success", value: "true" },
    ])
  })

  it("asks the company's system with the value, the customer's mobile and the secret", async () => {
    const made = await orderSource()
    const found = await sources.run(
      org,
      made.id,
      { order_number: "5521" },
      { conversationId: null, phone: SARA, channel: "whatsapp", by: "flow" }
    )
    expect(found.outcome).toBe("found")
    expect(found.fields).toContainEqual({ key: "order.status", value: "delivered" })
    const url = new URL(requests[0].url)
    expect(url.pathname).toBe("/api/orders/5521")
    expect(url.searchParams.get("phone")).toBe(SARA)
    expect(url.searchParams.has("order_number")).toBe(false)
    expect(requests[0].headers.authorization).toBe("Bearer s3cret")

    const none = await sources.test(org, made.id, { order_number: "0000" })
    expect(none.outcome).toBe("not_found")
    system = () => ({ status: 200, text: JSON.stringify({ found: false }) })
    expect((await sources.test(org, made.id, { order_number: "1" })).outcome).toBe("not_found")
    system = () => ({ status: 500, text: "boom" })
    expect(await sources.test(org, made.id, { order_number: "1" })).toMatchObject({
      outcome: "failed",
      detail: "The system answered 500.",
    })
    system = () => ({ status: 200, text: "<html>" })
    expect((await sources.test(org, made.id, { order_number: "1" })).outcome).toBe("failed")
    // Nothing to ask with: the system is not asked at all.
    const before = requests.length
    expect((await sources.test(org, made.id, {})).outcome).toBe("not_found")
    expect(requests.length).toBe(before)

    const listed = (await sources.list(org)).items[0]
    // The names it answered with the last time it found something are kept for the builder.
    expect(listed.fields).toEqual(["order.status", "order.delivered_at", "total"])
    expect(listed.lastOutcome).toBe("not_found")

    // A POST source sends the values in the body.
    const post = await orderSource({
      name: "رصيد",
      method: "POST",
      url: "https://shop.example.sa/api/balance",
      inputs: [{ key: "account", label: "رقم الحساب" }],
    })
    system = () => ({ status: 200, text: JSON.stringify({ balance: 120 }) })
    await sources.run(
      org,
      post.id,
      { account: "A-9" },
      { conversationId: null, phone: SARA, channel: "whatsapp", by: "ai" }
    )
    const last = requests[requests.length - 1]
    expect(last.method).toBe("POST")
    expect(JSON.parse(last.body ?? "{}")).toEqual({
      account: "A-9",
      phone: SARA,
      channel: "whatsapp",
    })
  })

  it("a flow fetches the order and answers with what came back, or takes the other branch", async () => {
    const source = await orderSource()
    const steps = [
      { id: "ask", type: "ask", text: "ما رقم الطلب؟", saveAs: "رقم الطلب" },
      {
        id: "get",
        type: "lookup",
        sourceId: source.id,
        inputs: { order_number: "{رقم الطلب}" },
        notFound: "none",
      },
      { id: "say", type: "message", text: "طلبكم {رقم_الطلب} حالته: {order.status}" },
      { id: "stop", type: "jump", goto: "end" },
      { id: "none", type: "message", text: "لم نجد طلبًا بالرقم {رقم الطلب}." },
    ]
    expect(
      flowGaps({ type: "manual" }, [{ id: "x", type: "lookup", sourceId: "", inputs: {} }])
    ).toEqual(["lookup_source"])
    const flow = await flows.create(
      org,
      flowInputSchema.parse({
        name: "أين طلبي",
        trigger: { type: "keyword", words: ["طلبي"] },
        steps,
      })
    )
    await flows.setEnabled(org, flow.id, true)

    await receive("وين طلبي")
    expect(sent[0].body).toBe("ما رقم الطلب؟")
    await receive("5521")
    expect(sent[1].body).toBe("طلبكم 5521 حالته: delivered")
    // The AI said nothing: the flow answered.
    expect(asked).toHaveLength(0)
    const chat = (await inbox.list(org)).items[0]
    // The team reads what the customer answered, not the system's fields.
    expect(chat.flow).toMatchObject({
      active: false,
      answers: [{ label: "رقم الطلب", value: "5521" }],
    })
    const calls = await database.query<{ asked_by: string; outcome: string }>(
      `select asked_by, outcome from biz_data_source_calls where organization_id = $1`,
      [org]
    )
    expect(calls.rows).toEqual([{ asked_by: "flow", outcome: "found" }])

    // Another customer, an order that is not there: the other branch.
    await receive("وين طلبي", "966551230002")
    await receive("9999", "966551230002")
    expect(sent[sent.length - 1].body).toBe("لم نجد طلبًا بالرقم 9999.")
  })

  it("the AI answers inside a flow from what the flow gathered", async () => {
    const source = await orderSource()
    const flow = await flows.create(
      org,
      flowInputSchema.parse({
        name: "أين طلبي",
        trigger: { type: "keyword", words: ["طلبي"] },
        steps: [
          { id: "ask", type: "ask", text: "ما رقم الطلب؟", saveAs: "رقم الطلب" },
          {
            id: "get",
            type: "lookup",
            sourceId: source.id,
            inputs: { order_number: "{رقم الطلب}" },
          },
          { id: "ai", type: "ai", instruction: "اذكر الحالة وموعد التسليم فقط." },
          { id: "bye", type: "message", text: "هل نخدمكم بشيء آخر؟" },
        ],
      })
    )
    await flows.setEnabled(org, flow.id, true)
    write = (request) => ({
      reply: request.flowBrief ? "طلبكم سُلّم يوم 24 ديسمبر." : "رد عام",
      handoff: false,
      askedNumber: false,
    })
    await receive("وين طلبي")
    await receive("5521")
    expect(asked).toHaveLength(1)
    expect(asked[0].flowBrief?.instruction).toBe("اذكر الحالة وموعد التسليم فقط.")
    expect(asked[0].flowBrief?.facts).toContain("رقم الطلب: 5521")
    expect(asked[0].flowBrief?.facts).toContain("order.status: delivered")
    expect(sent.slice(1).map((entry) => entry.body)).toEqual([
      "طلبكم سُلّم يوم 24 ديسمبر.",
      "هل نخدمكم بشيء آخر؟",
    ])
  })

  it("outside any flow the AI asks the source by itself, then answers from it", async () => {
    await orderSource()
    write = (request) =>
      request.lookupResult
        ? {
            reply:
              request.lookupResult.outcome === "found"
                ? `حالة طلبكم: ${request.lookupResult.fields.find((f) => f.key === "order.status")?.value}`
                : "لم نجد الطلب، تأكدوا من الرقم.",
            handoff: false,
            askedNumber: false,
          }
        : {
            reply: "",
            handoff: false,
            askedNumber: false,
            lookup: { name: "حالة الطلب", values: { order_number: "7000" } },
          }
    await receive("وين طلبي 7000؟")
    expect(asked).toHaveLength(2)
    expect(asked[0].lookups).toEqual([
      {
        name: "حالة الطلب",
        purpose: "حالة أي طلب برقمه: أين وصل ومتى يُسلَّم.",
        inputs: [{ key: "order_number", label: "رقم الطلب" }],
      },
    ])
    expect(asked[1].lookups).toBeUndefined()
    expect(asked[1].lookupResult).toMatchObject({ name: "حالة الطلب", outcome: "found" })
    expect(new URL(requests[0].url).pathname).toBe("/api/orders/7000")
    expect(new URL(requests[0].url).searchParams.get("phone")).toBe(SARA)
    expect(sent.map((entry) => entry.body)).toEqual(["حالة طلبكم: shipped"])
    const calls = await database.query<{ asked_by: string; outcome: string }>(
      `select asked_by, outcome from biz_data_source_calls where organization_id = $1`,
      [org]
    )
    expect(calls.rows).toEqual([{ asked_by: "ai", outcome: "found" }])
  })

  it("keeps a source from the AI when the company said so, or for customers it does not know", async () => {
    const source = await orderSource({ aiEnabled: false })
    await receive("وين طلبي 7000؟")
    expect(asked[0].lookups).toBeUndefined()

    const { hasSecret: _b, ...rest } = source
    void _b
    await sources.update(
      org,
      source.id,
      dataSourceInputSchema.parse({ ...rest, aiEnabled: true, knownOnly: true })
    )
    await receive("وين طلبي 7000؟", "966551230009")
    // Not in the company's records: the source is not offered, and a flow's asking finds
    // nothing without the system being asked.
    expect(asked[asked.length - 1].lookups).toBeUndefined()
    const stranger = (await inbox.list(org)).items.find((item) => item.phone === "966551230009")!
    const result = await inbox.lookup(org, stranger.id, source.id, { order_number: "7000" })
    expect(result.outcome).toBe("not_found")
    expect(requests).toHaveLength(0)
    // Once they are a potential customer of the company's, it is.
    await inbox.addLead(org, stranger.id)
    expect(
      (await inbox.lookup(org, stranger.id, source.id, { order_number: "7000" })).outcome
    ).toBe("found")
  })
})
