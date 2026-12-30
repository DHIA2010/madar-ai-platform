// @vitest-environment node

// What the chat assistant learns from (business/knowledge.ts): a website read page by page, a
// file, a note and a question with its answer become passages; a reply is handed the ones that
// bear on the question; a question the assistant could not answer is kept until the company
// answers it. The web, the PDF reader and the AI are stood in for.
import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessInboxService, type ReplyRequest, type WrittenReply } from "../business/inbox"
import { BusinessKnowledgeService, passagesOf, wordsOf } from "../business/knowledge"
import { BusinessService } from "../business/service"
import { htmlToText, publicUrl, type FetchedPage } from "../business/web-reader"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { WhatsAppStoreAssistant } from "../whatsapp/store-assistant"

const org = "20000000-0000-0000-0000-000000000001"
const user = "10000000-0000-0000-0000-000000000001"
let database: PostgresDatabase
let knowledge: BusinessKnowledgeService
let inbox: BusinessInboxService
let now = new Date("2026-12-30T10:00:00Z")
let site: Record<string, string>
let pdfText: string | Error
let asked: ReplyRequest[]
let next: WrittenReply
let sent: string[]

const page = (title: string, body: string, links: string[] = []) =>
  `<html><head><title>${title}</title><style>.x{color:red}</style></head><body>
   <nav><a href="/">الرئيسية</a><a href="/pages/shipping">الشحن</a><a href="/cart">السلة</a></nav>
   <script>var secret = "never read"</script>
   ${body}
   ${links.map((href) => `<a href="${href}">link</a>`).join("")}
   <footer><p>للتواصل: 0551234567 · الرياض، حي النرجس</p></footer></body></html>`

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@store.test', 'h', 'ريم العتيبي', now())`,
    [user]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'متجر الأناقة', $2, 'active', $3::jsonb)`,
    [org, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
  )
  await database.query(
    `insert into whatsapp_merchant_connections (organization_id, send_mode, status,
       phone_number_id, waba_id)
     values ($1, 'business', 'connected', '8800', '7700')`,
    [org]
  )
  now = new Date("2026-12-30T10:00:00Z")
  site = {
    "https://shop.test/": page(
      "متجر الأناقة",
      "<h1>أهلًا بكم</h1><p>نبيع الفساتين والعبايات.</p>",
      [
        "/pages/shipping",
        "/pages/returns",
        "/products/dress-1",
        "/cart",
        "https://elsewhere.test/page",
      ]
    ),
    "https://shop.test/pages/shipping": page(
      "الشحن والتوصيل",
      "<h2>مدة التوصيل</h2><p>التوصيل داخل الرياض خلال يومين، وباقي المدن من 3 إلى 5 أيام.</p><p>الشحن مجاني للطلبات فوق 300 ريال.</p>"
    ),
    "https://shop.test/pages/returns": page(
      "سياسة الاسترجاع",
      "<h2>الاسترجاع</h2><ul><li>الاسترجاع خلال 7 أيام من الاستلام.</li><li>المنتج بحالته الأصلية.</li></ul>"
    ),
    "https://shop.test/products/dress-1": page("فستان سهرة", "<p>فستان سهرة أحمر، 450 ريال.</p>"),
  }
  pdfText = "## قائمة الأسعار\nالعباية السوداء | 220 ريال\nالفستان الأحمر | 450 ريال"
  asked = []
  sent = []
  next = { reply: "التوصيل داخل الرياض خلال يومين.", handoff: false }
  knowledge = new BusinessKnowledgeService(database, {
    files: {
      readPdf: async () => {
        if (pdfText instanceof Error) throw pdfText
        return { text: pdfText, truncated: false }
      },
    },
    fetcher: async (url): Promise<FetchedPage> => {
      const body = site[url] ?? site[`${url}/`]
      if (body === undefined) return { status: 404, contentType: "text/html", body: "", url }
      return { status: 200, contentType: "text/html; charset=utf-8", body, url }
    },
    now: () => now,
  })
  const business = new BusinessService(database, null, null)
  inbox = new BusinessInboxService(database, {
    sendingContext: async () => ({ auth: { token: "t", version: "v26.0" }, phoneNumberId: "8800" }),
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: async () => null,
    knowledge,
    writer: {
      write: async (request) => {
        asked.push(request)
        return next
      },
    },
    send: async (_auth, _phoneNumberId, _to, body) => {
      sent.push(body)
      return `wamid.out.${sent.length}`
    },
    now: () => now,
  })
})

afterEach(async () => {
  await database.end()
})

let incoming = 0
const receive = async (text: string, from = "966551230001") => {
  incoming += 1
  await inbox.handleWebhook({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "8800" },
              contacts: [{ wa_id: from, profile: { name: "سارة" } }],
              messages: [{ id: `wamid.in.${incoming}`, from, type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  })
  await inbox.idle()
}

describe("reading", () => {
  it("compares words however they were written", () => {
    expect(wordsOf("هل الشَّحن مجّاني إلى الرياض؟")).toEqual(["شحن", "مجاني", "رياض"])
    expect(wordsOf("What is the return policy")).toEqual(["return", "policy"])
  })

  it("cuts text into passages under their headings, never inside a line", () => {
    const passages = passagesOf(
      `مقدمة قصيرة.\n## الشحن\nخلال يومين.\n## الاسترجاع\n${"سطر عن الاسترجاع. ".repeat(120)}`,
      "السياسات"
    )
    expect(passages[0]).toEqual({ heading: "السياسات", body: "مقدمة قصيرة." })
    expect(passages[1]).toEqual({ heading: "السياسات · الشحن", body: "خلال يومين." })
    expect(passages.length).toBeGreaterThan(3)
    expect(passages.slice(2).every((entry) => entry.heading === "السياسات · الاسترجاع")).toBe(true)
    expect(passages.every((entry) => entry.body.length <= 1300)).toBe(true)
  })

  it("reads a page's words and links, without its scripts and styles", () => {
    const read = htmlToText(
      site["https://shop.test/pages/returns"],
      "https://shop.test/pages/returns"
    )
    expect(read.title).toBe("سياسة الاسترجاع")
    expect(read.text).toContain("## الاسترجاع")
    expect(read.text).toContain("- الاسترجاع خلال 7 أيام من الاستلام.")
    expect(read.text).not.toContain("never read")
    expect(read.text).not.toContain("color:red")
    expect(read.links).toContain("https://shop.test/pages/shipping")
  })

  it("never reads an address inside a private network", async () => {
    for (const address of [
      "http://127.0.0.1/admin",
      "http://localhost:3000",
      "http://10.0.0.5",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "ftp://shop.test",
      "https://shop.test:8443",
    ]) {
      await expect(publicUrl(address)).rejects.toMatchObject({ name: "Error" })
    }
  })
})

describe("the assistant's sources", () => {
  it("reads a website's own pages, the policies first, and keeps the footer once", async () => {
    const added = await knowledge.addWebsite(org, { url: "shop.test" }, user)
    expect(added).toMatchObject({ kind: "website", status: "reading", title: "shop.test" })
    await knowledge.idle()

    const read = await knowledge.one(org, added.id)
    expect(read).toMatchObject({ status: "ready", pages: 5, enabled: true })
    const all = read.passages.map((entry) => `${entry.heading}\n${entry.body}`).join("\n")
    expect(all).toContain("التوصيل داخل الرياض خلال يومين")
    expect(all).toContain("الاسترجاع خلال 7 أيام")
    // The cart and another site's page are never read.
    expect(all).not.toContain("elsewhere")
    // What repeats on every page is kept once, in its own passage.
    expect(all.split("للتواصل: 0551234567").length - 1).toBe(1)

    // Read again on request.
    site["https://shop.test/pages/shipping"] = page(
      "الشحن والتوصيل",
      "<p>التوصيل داخل الرياض في اليوم نفسه.</p>"
    )
    expect((await knowledge.refresh(org, added.id)).status).toBe("reading")
    await knowledge.idle()
    const again = await knowledge.one(org, added.id)
    expect(again.passages.map((entry) => entry.body).join("\n")).toContain("في اليوم نفسه")
  })

  it("says why a website could not be read", async () => {
    const added = await knowledge.addWebsite(org, { url: "https://missing.test" }, user)
    await knowledge.idle()
    expect(await knowledge.one(org, added.id)).toMatchObject({
      status: "failed",
      detail: "لم نتمكن من فتح الموقع. تأكد من العنوان وحاول مرة أخرى.",
      passages: [],
    })
    await expect(knowledge.addWebsite(org, { url: "not a site" }, user)).rejects.toMatchObject({
      code: "BUSINESS_KNOWLEDGE_BAD_ADDRESS",
    })
  })

  it("keeps a file the browser read, and a PDF the AI reads in the background", async () => {
    const sheet = await knowledge.addFile(
      org,
      { name: "الأسعار.xlsx", text: "## الورقة1\nالمنتج | السعر\nعباية | 220\nفستان | 450" },
      user
    )
    expect(sheet).toMatchObject({ kind: "file", status: "ready", title: "الأسعار" })
    expect(sheet.passages[0]).toEqual({
      heading: "الأسعار · الورقة1",
      body: "المنتج | السعر\nعباية | 220\nفستان | 450",
    })

    const pdf = await knowledge.addFile(
      org,
      { name: "catalog.pdf", data: Buffer.from("%PDF-1.7 pretend").toString("base64") },
      user
    )
    expect(pdf.status).toBe("reading")
    await knowledge.idle()
    expect(await knowledge.one(org, pdf.id)).toMatchObject({
      status: "ready",
      passages: [
        {
          heading: "catalog · قائمة الأسعار",
          body: "العباية السوداء | 220 ريال\nالفستان الأحمر | 450 ريال",
        },
      ],
    })

    // Not a PDF, and a PDF the reader fails on.
    await expect(
      knowledge.addFile(org, { name: "x.pdf", data: Buffer.from("hello").toString("base64") }, user)
    ).rejects.toMatchObject({ code: "BUSINESS_KNOWLEDGE_BAD_FILE" })
    pdfText = new Error("the AI is down")
    const broken = await knowledge.addFile(
      org,
      { name: "b.pdf", data: Buffer.from("%PDF-1.4 x").toString("base64") },
      user
    )
    await knowledge.idle()
    expect(await knowledge.one(org, broken.id)).toMatchObject({
      status: "failed",
      detail: "تعذّرت القراءة. حاول مرة أخرى.",
    })
  })

  it("lists, edits, switches off and removes a source", async () => {
    const note = await knowledge.addText(
      org,
      { title: "الدوام", body: "من 9 صباحًا إلى 9 مساءً." },
      user
    )
    const qa = await knowledge.addQa(
      org,
      { question: "هل عندكم دفع عند الاستلام؟", answer: "نعم، داخل الرياض فقط." },
      user
    )
    let listed = await knowledge.list(org)
    expect(listed.items.map((item) => item.kind).sort()).toEqual(["qa", "text"])
    expect(listed).toMatchObject({ openGaps: 0, pdf: true })
    expect(listed.chars).toBeGreaterThan(20)

    const edited = await knowledge.update(org, qa.id, { body: "نعم، في كل مدن المملكة." })
    expect(edited.passages).toEqual([
      { heading: "هل عندكم دفع عند الاستلام؟", body: "نعم، في كل مدن المملكة." },
    ])
    await knowledge.update(org, note.id, { enabled: false })
    expect((await knowledge.forReply(org, "الدوام")).text).not.toContain("9 صباحًا")
    expect((await knowledge.forReply(org, "الدفع")).text).toContain("في كل مدن المملكة")

    await knowledge.remove(org, qa.id)
    listed = await knowledge.list(org)
    expect(listed.items.map((item) => item.id)).toEqual([note.id])
    expect(await knowledge.has(org)).toBe(false)
    // Another company's source is not found.
    await expect(knowledge.one(randomUUID(), note.id)).rejects.toMatchObject({
      code: "BUSINESS_NOT_FOUND",
    })
  })

  it("hands a reply everything while it is little, and what bears on the question when it is much", async () => {
    await knowledge.addText(org, { title: "الشحن", body: "التوصيل داخل الرياض خلال يومين." }, user)
    await knowledge.addQa(org, { question: "هل الشحن مجاني؟", answer: "مجاني فوق 300 ريال." }, user)
    const little = await knowledge.forReply(org, "وين موقعكم؟")
    expect(little.sections).toHaveLength(2)
    expect(little.text).toContain("[1] (الشحن)\nالتوصيل داخل الرياض خلال يومين.")
    expect(little.text).toContain("[2] سؤال: هل الشحن مجاني؟\nالجواب: مجاني فوق 300 ريال.")

    // Far more than one reply can be handed.
    for (let index = 0; index < 30; index += 1) {
      await knowledge.addText(
        org,
        { title: `منتج ${index}`, body: `وصف طويل للمنتج رقم ${index}. `.repeat(45) },
        user
      )
    }
    await knowledge.addText(
      org,
      { title: "الضمان", body: "ضمان الساعات سنتان ضد عيوب التصنيع." },
      user
    )
    const much = await knowledge.forReply(org, "كم مدة ضمان الساعات؟")
    expect(much.text.length).toBeLessThan(26_000)
    expect(much.text).toContain("ضمان الساعات سنتان")
    expect(much.sections.length).toBeLessThan(32)
    // The numbers run in order and each names its source.
    expect(much.sections.map((section) => section.n)).toEqual(
      much.sections.map((_, index) => index + 1)
    )
    expect(much.sections.some((section) => section.title === "الضمان")).toBe(true)
  })
})

describe("the assistant with its sources", () => {
  const save = (input: Partial<Parameters<BusinessInboxService["saveSettings"]>[1]> = {}) =>
    inbox.saveSettings(org, { enabled: true, businessInfo: "", instructions: "", ...input }, user)

  it("turns on with a source and no typed information, and answers from the passages", async () => {
    await expect(save()).rejects.toMatchObject({ code: "BUSINESS_AGENT_NEEDS_INFO" })
    await knowledge.addText(org, { title: "الشحن", body: "التوصيل داخل الرياض خلال يومين." }, user)
    const saved = await save({ assistantName: "نورة", tone: "formal", sells: false })
    expect(saved).toMatchObject({
      enabled: true,
      hasKnowledge: true,
      assistantName: "نورة",
      tone: "formal",
      sells: false,
    })

    await receive("كم مدة التوصيل للرياض؟")
    expect(sent).toEqual(["التوصيل داخل الرياض خلال يومين."])
    expect(asked[0]).toMatchObject({
      knowledge: "[1] (الشحن)\nالتوصيل داخل الرياض خلال يومين.",
      assistantName: "نورة",
      tone: "formal",
      sells: false,
    })
  })

  it("keeps a question it could not answer, once, until the company answers it", async () => {
    await knowledge.addText(org, { title: "الشحن", body: "التوصيل خلال يومين." }, user)
    await save()
    next = {
      reply: "سأحوّل سؤالك لأحد أفراد الفريق.",
      handoff: true,
      unanswered: "هل عندكم تقسيط؟",
    }
    await receive("هل عندكم تقسيط؟")
    await receive("هل  عندكم   تقسيط", "966551230002")
    // A handover that is not about a missing answer is not kept.
    next = { reply: "سيتواصل معك الفريق.", handoff: true, unanswered: "" }
    await receive("أبي أكلم موظف", "966551230003")

    const gaps = await knowledge.gaps(org)
    expect(gaps.items).toHaveLength(1)
    expect(gaps.items[0]).toMatchObject({ question: "هل عندكم تقسيط؟", asked: 2 })
    expect(gaps.items[0].conversationId).toBeTruthy()
    expect((await knowledge.list(org)).openGaps).toBe(1)

    // The company writes the answer: the question is closed and the assistant knows it.
    const taught = await knowledge.addQa(
      org,
      { question: "هل عندكم تقسيط؟", answer: "نعم عبر تابي وتمارا.", gapId: gaps.items[0].id },
      user
    )
    expect(taught.learned).toBe(true)
    expect((await knowledge.gaps(org)).items).toEqual([])
    expect((await knowledge.forReply(org, "تقسيط")).text).toContain("نعم عبر تابي وتمارا.")

    // Dismissed, a question is not kept again.
    next = { reply: "سأحوّل سؤالك.", handoff: true, unanswered: "هل تشحنون للكويت؟" }
    await receive("هل تشحنون للكويت؟", "966551230004")
    const again = await knowledge.gaps(org)
    await knowledge.dismissGap(org, again.items[0].id)
    await receive("هل تشحنون للكويت؟", "966551230005")
    expect((await knowledge.gaps(org)).items).toEqual([])
  })

  it("tries the assistant out without sending or saving anything, and names its sources", async () => {
    const note = await knowledge.addText(org, { title: "الشحن", body: "التوصيل خلال يومين." }, user)
    await knowledge.addText(org, { title: "الدوام", body: "من 9 إلى 9." }, user)
    next = { reply: "خلال يومين.", handoff: false, usedSections: [1] }
    const tried = await inbox.tryOut(org, {
      messages: [{ from: "customer", text: "متى يوصل طلبي؟" }],
    })
    expect(tried).toMatchObject({
      reply: "خلال يومين.",
      handoff: false,
      sources: [{ id: note.id, title: "الشحن", kind: "text" }],
      asked: null,
      unanswered: "",
      testsLeft: 59,
    })
    expect(sent).toEqual([])
    expect((await inbox.list(org)).items).toEqual([])
    expect(asked[0].identity).toBe("none")
    expect(asked[0].customerData).toBeUndefined()

    next = { reply: "سأحوّل سؤالك.", handoff: true, unanswered: "هل عندكم فرع في جدة؟" }
    expect(
      await inbox.tryOut(org, { messages: [{ from: "customer", text: "عندكم فرع بجدة؟" }] })
    ).toMatchObject({ handoff: true, unanswered: "هل عندكم فرع في جدة؟", sources: [] })
    // A test never fills the list of unanswered questions.
    expect((await knowledge.gaps(org)).items).toEqual([])
  })
})

describe("a Shopify store's orders and products", () => {
  it("answers the customer's own order and finds products by the words used", async () => {
    const connection = randomUUID()
    await database.query(
      `insert into shopify_oauth_connections (id, organization_id, project_id, shop_domain,
         status, created_by_user_id, updated_by_user_id)
       values ($1, $2, $3, 'anaqa.myshopify.com', 'connected', $4, $4)`,
      [connection, org, randomUUID(), user]
    )
    const record = (type: string, id: string, payload: unknown) =>
      database.query(
        `insert into shopify_records (id, connection_id, customer_id, entity_type, entity_id,
           record_date, payload)
         values ($1, $2, 'c1', $3, $4, current_date, $5)`,
        [randomUUID(), connection, type, id, JSON.stringify(payload)]
      )
    await record("orders", "7001", {
      name: "#1042",
      financial_status: "paid",
      fulfillment_status: "fulfilled",
      total_price: "450.00",
      created_at: "2026-12-28T09:00:00Z",
      customer: { phone: "+966551234567" },
      line_items: [{ title: "فستان سهرة أحمر", quantity: 1 }],
      fulfillments: [{ tracking_url: "https://track.example/1042" }],
    })
    await record("products", "8001", {
      title: "فستان سهرة أحمر",
      status: "active",
      handle: "red-evening-dress",
      variants: [{ price: "450.00", inventory_management: "shopify", inventory_quantity: 3 }],
    })
    await record("products", "8002", {
      title: "فستان سهرة أسود",
      status: "active",
      handle: "black-evening-dress",
      variants: [{ price: "520.00", inventory_management: "shopify", inventory_quantity: 0 }],
    })
    await record("products", "8003", {
      title: "عباية كتان",
      status: "draft",
      handle: "linen-abaya",
      variants: [{ price: "220.00" }],
    })
    const assistant = new WhatsAppStoreAssistant(database, null, () => now)

    const sources = await assistant.sources(org)
    expect(sources.map((source) => source.id)).toEqual(["store:products", "store:order"])

    const mine = await assistant.context(org, { phones: ["966551234567"], leadId: null })
    expect(mine.known).toBe(true)
    expect(mine.text).toContain("طلب شوبيفاي رقم 1042")
    expect(mine.text).toContain("الحالة: تم الشحن")
    expect(mine.text).toContain("التتبع: https://track.example/1042")

    // From another mobile, the number alone tells nothing of the order: only that the order's
    // mobile is needed.
    const other = await assistant.run(
      org,
      "store:order",
      { order_number: "#1042" },
      { phone: "966509999999" }
    )
    expect(other.outcome).toBe("found")
    expect(other.fields.map((field) => field.key)).toEqual(["order_number", "status", "note"])
    expect(JSON.stringify(other.fields)).not.toContain("450")
    expect(JSON.stringify(other.fields)).not.toContain("track.example")
    // With the order's mobile typed beside it, the order is told.
    const proven = await assistant.run(
      org,
      "store:order",
      { order_number: "1042", mobile: "٠٥٥ ١٢٣ ٤٥٦٧" },
      { phone: "966509999999" }
    )
    expect(proven.outcome).toBe("found")
    expect(proven.fields).toContainEqual({ key: "status", value: "تم الشحن" })
    // A wrong mobile is not, and after a few of them the right one is refused too for an hour.
    const guesser = { phone: "966508888888" }
    for (let tries = 0; tries < 5; tries += 1) {
      expect(
        (
          await assistant.run(
            org,
            "store:order",
            { order_number: "1042", mobile: `05500000${tries}0` },
            guesser
          )
        ).outcome
      ).toBe("not_found")
    }
    expect(
      (
        await assistant.run(
          org,
          "store:order",
          { order_number: "1042", mobile: "0551234567" },
          guesser
        )
      ).outcome
    ).toBe("not_found")
    // An order number the store never had.
    expect(
      (await assistant.run(org, "store:order", { order_number: "9999" }, { phone: "0551234567" }))
        .outcome
    ).toBe("not_found")
    expect(
      (await assistant.run(org, "store:order", { order_number: "1042" }, { phone: "0551234567" }))
        .outcome
    ).toBe("found")

    // "الفستان الأحمر للسهرة": every word, written differently, in another order.
    const found = await assistant.run(
      org,
      "store:products",
      { query: "الفستان الأحمر للسهره" },
      { phone: null }
    )
    expect(found.outcome).toBe("found")
    expect(found.fields.slice(0, 4)).toEqual([
      { key: "product_1", value: "فستان سهرة أحمر" },
      { key: "price_1", value: "450 ر.س" },
      { key: "stock_1", value: "متوفر (3)" },
      { key: "link_1", value: "https://anaqa.myshopify.com/products/red-evening-dress" },
    ])
    // A looser ask offers what is close, what is in stock first; a draft is never offered.
    const close = await assistant.run(
      org,
      "store:products",
      { query: "فستان سهرة" },
      { phone: null }
    )
    expect(
      close.fields.filter((field) => field.key.startsWith("product_")).map((f) => f.value)
    ).toEqual(["فستان سهرة أحمر", "فستان سهرة أسود"])
    expect(
      (await assistant.run(org, "store:products", { query: "عباية" }, { phone: null })).outcome
    ).toBe("not_found")
  })
})
