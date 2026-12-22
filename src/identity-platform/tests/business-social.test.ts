// @vitest-environment node

// Madar Business: a company's Facebook Page and Instagram account in the conversations inbox
// (business/social.ts + business/inbox.ts). Signing in, choosing a Page, messages landing from
// Messenger and Instagram, and answers going out through the Page (Meta stubbed).
import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { BusinessInboxService, type WrittenReply } from "../business/inbox"
import { BusinessService } from "../business/service"
import { BusinessSocialService, type GraphCall, SOCIAL_STATE_PREFIX } from "../business/social"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const other = "20000000-0000-0000-0000-000000000003"
const user = "10000000-0000-0000-0000-000000000001"
let database: PostgresDatabase
let social: BusinessSocialService
let inbox: BusinessInboxService
let now: Date
let calls: Array<{ method: string; path: string; body?: unknown }>
let pages: Array<Record<string, unknown>>
let next: WrittenReply
// What the person ticked in Facebook's window.
let granted: string[]

const graph: GraphCall = async ({ url, method, token, body }) => {
  const path = new URL(url).pathname.replace(/^\/v[\d.]+/, "")
  calls.push({ method, path, body })
  if (path === "/me/accounts") {
    expect(token).toBe("user-token")
    return { data: pages }
  }
  if (path === "/me/permissions") {
    return { data: granted.map((permission) => ({ permission, status: "granted" })) }
  }
  if (path.endsWith("/subscribed_apps") && method === "GET") {
    return { data: [{ id: "app-1", subscribed_fields: ["messages"] }] }
  }
  if (path.endsWith("/subscribed_apps")) return { success: true }
  if (path.endsWith("/messages")) return { message_id: `mid.out.${calls.length}` }
  if (path === "/psid-1") return { first_name: "سارة", last_name: "الحربي" }
  if (path === "/igsid-1") return { username: "fahad.shop" }
  throw new Error(`unexpected ${path}`)
}

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@clinic.test', 'h', 'ريم العتيبي', now())`,
    [user]
  )
  for (const id of [org, other]) {
    await database.query(
      `insert into organizations (id, name, owner_user_id, status, settings)
       values ($1, 'عيادة النخبة', $2, 'active', $3::jsonb)`,
      [id, user, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
    )
  }
  now = new Date("2026-12-22T10:00:00Z")
  calls = []
  granted = ["pages_messaging", "pages_manage_metadata", "instagram_manage_messages"]
  next = { reply: "أهلًا، الكشف 150 ريالًا.", handoff: false }
  pages = [
    {
      id: "page-1",
      name: "عيادة النخبة",
      access_token: "page-token-1",
      instagram_business_account: { id: "ig-1", username: "nokhba.clinic" },
    },
  ]
  social = new BusinessSocialService(
    database,
    async () => ({
      clientId: "app-1",
      redirectUri: "https://api.test/callback",
      authorizationUrl: "https://www.facebook.com/v26.0/dialog/oauth",
      graphUrl: "https://graph.facebook.com/v26.0",
      exchangeCode: async () => "user-token",
      seal: (text) => `sealed:${text}`,
      open: (sealed) => sealed.replace(/^sealed:/, ""),
    }),
    {
      graph,
      now: () => now,
      appWebhooks: async () => {
        calls.push({ method: "POST", path: "/app/subscriptions" })
      },
    }
  )
  const business = new BusinessService(database, null, null)
  inbox = new BusinessInboxService(database, {
    sendingContext: async () => null,
    isBusiness: (organizationId) => business.isBusinessEdition(organizationId),
    captureLead: (organizationId, person) => business.captureChat(organizationId, person),
    writer: { write: async () => next },
    social,
    fetchFile: async () => ({ bytes: Buffer.from("a picture"), mimeType: "image/jpeg" }),
    now: () => now,
  })
})

afterEach(async () => {
  await database.end()
})

const stateOf = (url: string) => new URL(url).searchParams.get("state") ?? ""
const event = (object: "page" | "instagram", id: string, messaging: unknown[]) => ({
  object,
  entry: [{ id, messaging }],
})
const receive = async (payload: unknown) => {
  await inbox.handleSocialWebhook(payload)
  await inbox.idle()
}

describe("BusinessSocialService", () => {
  it("connects the one Page a sign-in has, and asks Meta for its messages", async () => {
    expect(await social.status(org)).toMatchObject({ connected: false, choose: [] })
    const url = await social.start(org, user)
    expect(new URL(url).searchParams.get("scope")).toContain("pages_messaging")
    expect(stateOf(url).startsWith(SOCIAL_STATE_PREFIX)).toBe(true)

    // Closed before finishing, or a made-up state: nothing is connected.
    expect(await social.complete("code", "bs.unknown")).toBe("state_invalid")
    expect(await social.complete("code", stateOf(url))).toBe("connected")
    expect(await social.status(org)).toMatchObject({
      connected: true,
      pageName: "عيادة النخبة",
      instagram: { username: "nokhba.clinic" },
      problem: null,
      // Meta says it sends this Page's messages.
      sending: ["messages"],
    })
    expect(
      calls.some((call) => call.method === "POST" && call.path === "/page-1/subscribed_apps")
    ).toBe(true)
    // The app itself asked for Pages' and Instagram accounts' messages.
    expect(calls.some((call) => call.path === "/app/subscriptions")).toBe(true)
    // The sign-in is used once.
    expect(await social.complete("code", stateOf(url))).toBe("state_invalid")
    // The Page's access is kept sealed.
    const kept = await database.query<{ page_token_encrypted: string }>(
      `select page_token_encrypted from biz_social_channels where organization_id = $1`,
      [org]
    )
    expect(kept.rows[0].page_token_encrypted).toBe("sealed:page-token-1")

    // The same Page cannot feed a second company.
    expect(await social.complete("code", stateOf(await social.start(other, user)))).toBe(
      "page_taken"
    )
    expect((await social.status(other)).connected).toBe(false)

    expect(await social.disconnect(org)).toMatchObject({ connected: false })
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/page-1/subscribed_apps" })

    // A permission left unticked in Facebook's window is said, not hidden.
    granted = ["pages_messaging", "pages_manage_metadata"]
    expect(await social.complete("code", stateOf(await social.start(org, user)))).toBe("connected")
    expect((await social.status(org)).problem).toBe(
      "missing permissions: instagram_manage_messages"
    )
    await social.disconnect(org)
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/page-1/subscribed_apps" })
  })

  it("lets the person choose when they manage several Pages", async () => {
    pages.push({ id: "page-2", name: "فرع جدة", access_token: "page-token-2" })
    const state = stateOf(await social.start(org, user))
    expect(await social.complete("code", state)).toBe("choose")
    const waiting = await social.status(org)
    expect(waiting.connected).toBe(false)
    expect(waiting.choose).toEqual([
      { id: "page-1", name: "عيادة النخبة", instagram: "nokhba.clinic" },
      { id: "page-2", name: "فرع جدة", instagram: null },
    ])
    expect(await social.choose(org, "page-2", user)).toMatchObject({
      connected: true,
      pageName: "فرع جدة",
      instagram: null,
      choose: [],
    })
    // Nothing left to choose from afterwards.
    await expect(social.choose(org, "page-1", user)).rejects.toMatchObject({
      code: "BUSINESS_SOCIAL_SIGNIN_EXPIRED",
    })
    // No Pages at all, and closing Facebook's window, each say so.
    pages = []
    expect(await social.complete("code", stateOf(await social.start(other, user)))).toBe("no_pages")
    expect(await social.complete(null, stateOf(await social.start(other, user)))).toBe("cancelled")
  })

  it("brings Messenger and Instagram messages into the inbox and answers through the Page", async () => {
    expect(await social.complete("code", stateOf(await social.start(org, user)))).toBe("connected")
    await inbox.saveSettings(
      org,
      { enabled: true, businessInfo: "عيادة أسنان في الرياض. الكشف 150 ريالًا.", instructions: "" },
      user
    )
    expect(await inbox.settings(org)).toMatchObject({ connected: false, social: true })

    // Messenger: the person is named from their profile and the AI answers through the Page.
    await receive(
      event("page", "page-1", [
        { sender: { id: "psid-1" }, message: { mid: "mid.1", text: "كم سعر الكشف؟" } },
        // The Page's own message coming back, and a read receipt: neither is a message in.
        { sender: { id: "page-1" }, message: { mid: "mid.echo", text: "x", is_echo: true } },
        { sender: { id: "psid-1" }, read: { watermark: 1 } },
      ])
    )
    let listed = await inbox.list(org)
    expect(listed.items).toHaveLength(1)
    expect(listed.items[0]).toMatchObject({
      channel: "messenger",
      phone: "psid-1",
      name: "سارة الحربي",
    })
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/page-1/messages",
      body: {
        recipient: { id: "psid-1" },
        messaging_type: "RESPONSE",
        message: { text: "أهلًا، الكشف 150 ريالًا." },
      },
    })
    // Not a potential customer until the team says so.
    expect(listed.items[0].leadId).toBeNull()
    const added = await inbox.addLead(org, listed.items[0].id)
    const lead = await database.query<{ full_name: string; origin: string; external_id: string }>(
      `select full_name, origin, external_id from biz_leads where id = $1`,
      [added.leadId]
    )
    expect(lead.rows[0]).toMatchObject({
      full_name: "سارة الحربي",
      origin: "messenger",
      external_id: "messenger-psid-1",
    })
    // Meta sending it again adds nothing.
    await receive(
      event("page", "page-1", [
        { sender: { id: "psid-1" }, message: { mid: "mid.1", text: "كم سعر الكشف؟" } },
      ])
    )
    expect((await inbox.thread(org, listed.items[0].id)).messages).toHaveLength(2)

    // Instagram: its own conversation, with a picture a person looks at.
    await receive(
      event("instagram", "ig-1", [
        {
          sender: { id: "igsid-1" },
          message: {
            mid: "ig.1",
            attachments: [{ type: "image", payload: { url: "https://cdn.test/p.jpg" } }],
          },
        },
      ])
    )
    // Instagram's other shape for the same thing (a "change" of the field "messages"): the
    // same person, so it joins their conversation.
    await receive({
      object: "instagram",
      entry: [
        {
          id: "ig-1",
          changes: [
            {
              field: "messages",
              value: { sender: { id: "igsid-1" }, message: { mid: "ig.2", text: "هل وصلت؟" } },
            },
          ],
        },
      ],
    })
    listed = await inbox.list(org)
    const instagram = listed.items.find((chat) => chat.channel === "instagram")!
    // One channel at a time, with its own numbers; the channels' totals stay whole.
    const onlyInstagram = await inbox.list(org, "all", "instagram")
    expect(onlyInstagram.items.map((chat) => chat.channel)).toEqual(["instagram"])
    expect(onlyInstagram.counts).toEqual({ all: 1, waiting: 1, unread: 1 })
    expect(onlyInstagram.channels).toEqual({ all: 2, whatsapp: 0, messenger: 1, instagram: 1 })
    expect((await inbox.list(org, "waiting", "messenger")).items).toEqual([])
    expect(instagram).toMatchObject({ name: "fahad.shop", status: "handoff" })
    let thread = await inbox.thread(org, instagram.id)
    expect(thread.messages.map((message) => message.body)).toContain("هل وصلت؟")
    expect(thread.messages[0].media).toMatchObject({ kind: "image" })
    const shown = await inbox.mediaOf(org, instagram.id, thread.messages[0].id)
    expect(shown).toMatchObject({ mime: "image/jpeg" })
    expect(Buffer.from(shown.content, "base64").toString()).toBe("a picture")

    // A person on the team answers there; files go out on WhatsApp only for now.
    thread = await inbox.reply(org, instagram.id, "وصلت الصورة، شكرًا.", user)
    expect(thread.messages.at(-1)).toMatchObject({ sender: "agent", body: "وصلت الصورة، شكرًا." })
    expect(calls.at(-1)).toMatchObject({
      path: "/page-1/messages",
      body: { recipient: { id: "igsid-1" } },
    })
    await expect(
      inbox.attach(org, instagram.id, { name: "a.png", mime: "image/png", data: "AA==" }, user)
    ).rejects.toMatchObject({ code: "BUSINESS_INBOX_FILES_WHATSAPP_ONLY" })

    // After 24 hours the answer is refused before Meta would.
    now = new Date("2026-12-23T10:30:00Z")
    await expect(inbox.reply(org, instagram.id, "مرحبا", user)).rejects.toMatchObject({
      code: "WHATSAPP_WINDOW_CLOSED",
    })
    // A Page nobody connected is nobody's.
    await receive(
      event("page", "page-9", [{ sender: { id: "x" }, message: { mid: "m9", text: "hi" } }])
    )
    expect((await inbox.list(org)).items).toHaveLength(2)
    // Disconnected: nothing more comes in.
    await social.disconnect(org)
    now = new Date("2026-12-22T11:00:00Z")
    await receive(
      event("page", "page-1", [{ sender: { id: "psid-2" }, message: { mid: "m10", text: "hi" } }])
    )
    expect((await inbox.list(org)).items).toHaveLength(2)
  })
})
