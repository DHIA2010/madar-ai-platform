/* eslint-disable @typescript-eslint/no-explicit-any -- fake Graph client and actors are built loosely */
import { newDb } from "pg-mem"
import { beforeEach, describe, expect, it } from "vitest"

import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import {
  asApproved,
  designWarnings,
  InstagramAgent,
  type InstagramWriter,
  toDraft,
} from "../instagram/agent"
import {
  INSTAGRAM_STATE_PREFIX,
  InstagramConnector,
  InstagramPublisher,
  type MetaAppAccess,
} from "../instagram/publisher"
import { InstagramService } from "../instagram/service"
import {
  occasionsSection,
  saudiOccasionsSource,
  upcomingSaudiOccasions,
} from "../marketing/saudi-calendar"
import { handleAdminInstagramRoute } from "../interfaces/rest/instagram-routes"

// Madar's Instagram agent: the account is connected once through the Meta app, the agent writes
// the week's posts on Sunday, nothing is posted before approval, approved posts go out on
// Sun/Tue/Thu 20:00 Riyadh by default with their first comment, and a refused post is retried.

const app: MetaAppAccess = {
  clientId: "app-1",
  redirectUri: "https://api.madar.my/v1/integrations/meta-ads/oauth/callback",
  authorizationUrl: "https://www.facebook.com/v21.0/dialog/oauth",
  exchangeCode: async (code) => `user-token-for-${code}`,
  seal: (text) => `sealed:${text}`,
  open: (sealed) => sealed.replace(/^sealed:/, ""),
}

function fakeGraph() {
  const calls: any[] = []
  let failures = 0
  return {
    calls,
    failNext(times: number) {
      failures = times
    },
    async accounts(token: string) {
      calls.push(["accounts", token])
      return [
        {
          pageId: "page-1",
          pageName: "مدار",
          pageToken: "page-token",
          igUserId: "ig-1",
          igUsername: "madar.my",
          igPictureUrl: null,
        },
      ]
    },
    async publishReel(input: any) {
      calls.push(["reel", input])
      return { mediaId: `reel-${calls.length}`, permalink: "https://instagram.com/reel/x" }
    },
    async publishPhoto(input: any) {
      calls.push(["publish", input])
      if (failures > 0) {
        failures -= 1
        throw new Error("Media download has failed")
      }
      return { mediaId: `media-${calls.length}`, permalink: "https://instagram.com/p/x" }
    },
    async comment(mediaId: string, token: string, message: string) {
      calls.push(["comment", mediaId, token, message])
    },
    async insights() {
      return { reach: 120, likes: 9, comments: 2, saved: 1, shares: 0, views: 300 }
    },
  }
}

const writes: any[] = []
const writer: InstagramWriter = {
  async write(input) {
    writes.push(input)
    const reels = Array.from({ length: input.reelCount }, (_, index) =>
      toDraft({
        format: "reel",
        template: "c",
        kind: "tip",
        topic: `ريلز ${index + 1}`,
        titleTop: "فاتورتك ورقية؟",
        titleBottom: "أرسلها واتساب",
        search: "",
        sub: "سطر لا يُستخدم",
        points: [],
        chips: [],
        screen: "cashier",
        cards: [],
        kicker: "",
        number: "",
        options: [],
        wrong: [],
        right: [],
        steps: [],
        scene: "payment",
        lines: ["بعد كل بيعة تصل الفاتورة لجوال عميلك", "بدون ورق ولا طابعة", "سطر ثالث زائد"],
        cta: "جرّب مدار مجاناً",
        caption: "كابشن الريلز",
        hashtags: ["مدار"],
        firstComment: "",
        featureKeys: [],
      })
    )
    const posts = Array.from({ length: input.count }, (_, index) =>
      toDraft({
        format: "post",
        template: (["a", "b", "c"] as const)[index % 3],
        kind: index === 0 ? "news" : "tip",
        topic: `موضوع ${index + 1}`,
        titleTop: index === 2 ? "عنوان طويل جداً لا يتسع في السطر" : "كل تجارتك",
        titleBottom: "في مدار واحد",
        search: "برنامج كاشير",
        sub: "سطر فرعي",
        points: ["نقطة 1", "نقطة 2", "نقطة 3"],
        chips: ["ملصق 1", "ملصق 2"],
        screen: "cashier",
        cards: [{ icon: "pos", title: "الكاشير", text: "نص" }],
        kicker: "",
        number: "",
        options: [],
        wrong: [],
        right: [],
        steps: [],
        scene: "shop-night",
        lines: [],
        cta: "جرّب مدار مجاناً",
        caption: "كابشن المنشور",
        hashtags: ["مدار", "#كاشير"],
        firstComment: "وش أكثر شي يتعبك؟ 👇",
        featureKeys: index === 0 ? ["campaign-coach", "made-up"] : [],
      })
    )
    return [...posts, ...reels]
  },
}

describe("instagram agent", () => {
  let database: PostgresDatabase
  let clock: Date
  let service: InstagramService
  let graph: ReturnType<typeof fakeGraph>
  let notes: string[]

  beforeEach(async () => {
    const mem = newDb({ autoCreateForeignKeyIndices: true })
    const adapter = mem.adapters.createPg()
    database = new PostgresDatabase(new adapter.Pool())
    await runIdentityMigrations(database, process.cwd())
    // Sunday 29 Nov 2026, 10:00 Riyadh.
    clock = new Date("2026-11-29T07:00:00.000Z")
    service = new InstagramService(database, () => clock)
    graph = fakeGraph()
    notes = []
    // The post tests below count posts only; the reel tests turn reels back on.
    await service.updateSettings({ reelsPerWeek: 0 })
  })

  const agent = () =>
    new InstagramAgent(
      database,
      service,
      null,
      writer,
      async () => ({ text: "- pos: 99 ريال شهرياً", values: [99] }),
      async (text) => {
        notes.push(text)
      },
      () => clock
    )
  const publisher = () =>
    new InstagramPublisher(
      service,
      graph as any,
      async () => app.open,
      async (text) => {
        notes.push(text)
      },
      () => clock
    )

  it("connects Madar's account once through the Meta app", async () => {
    const connector = new InstagramConnector(service, graph as any, async () => app)
    const url = new URL(await connector.start("owner"))
    const state = url.searchParams.get("state")!
    expect(state.startsWith(INSTAGRAM_STATE_PREFIX)).toBe(true)
    expect(url.searchParams.get("scope")).toContain("instagram_content_publish")
    expect(url.searchParams.get("redirect_uri")).toBe(app.redirectUri)

    expect(await connector.complete("code-1", state)).toBe("connected")
    expect(await service.connection()).toMatchObject({
      connected: true,
      igUsername: "madar.my",
      pageName: "مدار",
    })
    expect(await service.credentials()).toEqual({
      igUserId: "ig-1",
      sealedPageToken: "sealed:page-token",
    })
    // A state works once.
    expect(await connector.complete("code-1", state)).toBe("state_invalid")
  })

  it("writes the week's posts on Sunday morning, once, and tells the team", async () => {
    expect(await agent().tick()).toBe(3)
    clock = new Date("2026-11-29T12:00:00.000Z")
    expect(await agent().tick()).toBe(0)
    const posts = await service.list()
    expect(posts).toHaveLength(3)
    expect(posts.every((post) => post.status === "draft" && post.weekStart === "2026-11-29")).toBe(
      true
    )
    expect(notes[0]).toContain("(3)")
    const news = posts.find((post) => post.kind === "news")!
    // Only real feature keys are kept.
    expect(news.featureKeys).toEqual(["campaign-coach"])
    // Hashtags always start with #.
    expect(news.hashtags).toEqual(["#مدار", "#كاشير"])
    // A headline too long for the image is flagged for the reviewer.
    const long = posts.find((post) => post.design.titleTop.startsWith("عنوان طويل"))!
    expect(long.warnings.join(" ")).toContain("العنوان الأول")
  })

  it("approval needs the image, then schedules Sun/Tue/Thu at 20:00 Riyadh", async () => {
    await agent().tick()
    const posts = await service.list()
    await expect(service.approveWeek("2026-11-29", "owner")).rejects.toThrow()
    for (const post of posts) await service.setImage(post.id, `https://cdn/${post.id}.jpg`)
    const approved = await service.approveWeek("2026-11-29", "owner")
    expect(approved.map((post) => post.scheduledAt).sort()).toEqual([
      "2026-11-29T17:00:00.000Z",
      "2026-12-01T17:00:00.000Z",
      "2026-12-03T17:00:00.000Z",
    ])
    // Editing a post drops its image, so the new words get a new one.
    const edited = await service.update(approved[0].id, { caption: "جديد" })
    expect(edited.imageUrl).toBeNull()
  })

  it("posts what's due with caption, hashtags and the first comment", async () => {
    const connector = new InstagramConnector(service, graph as any, async () => app)
    const state = new URL(await connector.start("owner")).searchParams.get("state")!
    await connector.complete("code-1", state)
    await agent().tick()
    for (const post of await service.list())
      await service.setImage(post.id, `https://cdn/${post.id}.jpg`)
    await service.approveWeek("2026-11-29", "owner")

    expect(await publisher().tick()).toBe(0)
    clock = new Date("2026-11-29T17:01:00.000Z")
    expect(await publisher().tick()).toBe(1)
    const publish = graph.calls.find((call) => call[0] === "publish")[1]
    expect(publish).toMatchObject({ igUserId: "ig-1", token: "page-token" })
    expect(publish.caption).toBe("كابشن المنشور\n\n#مدار #كاشير")
    expect(
      graph.calls.some((call) => call[0] === "comment" && call[3] === "وش أكثر شي يتعبك؟ 👇")
    ).toBe(true)
    const published = (await service.list()).filter((post) => post.status === "published")
    expect(published).toHaveLength(1)
    expect(published[0].permalink).toBe("https://instagram.com/p/x")

    await publisher().refreshInsights()
    expect((await service.get(published[0].id)).insights?.reach).toBe(120)
  })

  it("a refused post is retried, and after the third failure the team is told", async () => {
    const connector = new InstagramConnector(service, graph as any, async () => app)
    const state = new URL(await connector.start("owner")).searchParams.get("state")!
    await connector.complete("code-1", state)
    await agent().tick()
    const [first] = await service.list()
    await service.setImage(first.id, "https://cdn/a.jpg")
    await service.publishNow(first.id)
    graph.failNext(3)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await publisher().tick()
      clock = new Date(clock.getTime() + 11 * 60_000)
    }
    const post = await service.get(first.id)
    expect(post.status).toBe("failed")
    expect(post.lastError).toContain("Media download")
    expect(notes.some((note) => note.includes("تعذر نشر منشور إنستقرام"))).toBe(true)
  })

  it("rotates styles: the writer sees the latest styles and the coming Saudi occasions", async () => {
    await agent().tick()
    const sourced = new InstagramAgent(
      database,
      service,
      null,
      writer,
      async () => ({ text: "", values: [] }),
      async () => undefined,
      () => clock,
      undefined,
      async () => "مناسبات سعودية قادمة (التقويم):\n- 2027-02-08: بداية شهر رمضان"
    )
    await sourced.runNow()
    const last = writes.at(-1)
    expect(last.recentTemplates.length).toBeGreaterThan(0)
    expect(last.occasions).toContain("رمضان")
  })

  it("every new post comes out in the approved cinematic style, each with its own photo", async () => {
    await agent().tick()
    const posts = await service.list()
    expect(posts.every((post) => post.template === "j")).toBe(true)
    const scenes = posts.map((post) => post.design.scene)
    expect(new Set(scenes).size).toBe(posts.length)
    // A card post from the writer keeps its headline and gets a line under it.
    const used = new Set<string>(["shop-night"])
    const converted = asApproved(
      {
        format: "post",
        template: "a",
        kind: "tip",
        topic: "t",
        design: { titleTop: "كاشير", titleBottom: "سريع", points: ["فاتورة متوافقة"], cta: "ابدأ" },
        caption: "c",
        hashtags: [],
        firstComment: "",
        featureKeys: [],
      },
      used
    )
    expect(converted.template).toBe("j")
    expect(converted.design).toMatchObject({ titleTop: "كاشير", sub: "فاتورة متوافقة" })
    expect(converted.design.scene).not.toBe("shop-night")
  })

  it("fills the new styles with only their own fields", () => {
    const base = {
      kind: "tip" as const,
      topic: "t",
      titleTop: "منصات إعلانية",
      titleBottom: "في لوحة وحدة",
      search: "x",
      sub: "سطر",
      points: ["p"],
      chips: ["جوجل", "ميتا", "سناب", "تيك توك", "زيادة"],
      screen: "cashier" as const,
      cards: [],
      kicker: "حملاتك",
      number: "4",
      options: ["أ", "ب"],
      wrong: ["قديم"],
      right: ["جديد"],
      steps: [{ title: "خطوة", text: "نص" }],
      scene: "salon" as const,
      lines: [],
      format: "post" as const,
      cta: "ابدأ",
      caption: "c",
      hashtags: [],
      firstComment: "",
      featureKeys: [],
    }
    const big = toDraft({ ...base, template: "d" })
    expect(big.design).toMatchObject({ number: "4", kicker: "حملاتك" })
    expect(big.design.chips).toHaveLength(4)
    expect(big.design.points).toBeUndefined()
    expect(toDraft({ ...base, template: "j" }).design).toMatchObject({ scene: "salon", sub: "سطر" })
    expect(toDraft({ ...base, template: "f" }).design).toMatchObject({
      wrong: ["قديم"],
      right: ["جديد"],
    })
    expect(
      designWarnings("d", { titleTop: "a", titleBottom: "b", cta: "c", number: "123456" })
    ).toEqual(["الرقم أطول من المساحة (6/5 حرفاً)"])
  })

  it("knows Saudi occasions, with Islamic dates from the Umm al-Qura calendar", async () => {
    const year = upcomingSaudiOccasions(new Date("2026-11-28T00:00:00Z"), 400)
    const on = (key: string) => year.find((entry) => entry.key === key)?.date
    expect(on("ramadan")).toBe("2027-02-08")
    expect(on("eid-al-fitr")).toBe("2027-03-09")
    expect(on("eid-al-adha")).toBe("2027-05-16")
    expect(on("founding-day")).toBe("2027-02-22")
    expect(on("national-day")).toBe("2027-09-23")
    expect(on("white-friday")).toBe("2027-11-26")
    expect(year.find((entry) => entry.key === "ramadan")?.approximate).toBe(true)
    expect(occasionsSection([], null)).toContain("لا مناسبات")

    // One web search a day, shared by both agents.
    let searches = 0
    const source = saudiOccasionsSource({
      async search() {
        searches += 1
        return "2027-01-15: موسم الرياض"
      },
    })
    const day = new Date("2027-01-10T06:00:00Z")
    expect(await source(day)).toContain("موسم الرياض")
    await source(day)
    expect(searches).toBe(1)
  })

  it("flags words too long for their place on the image", () => {
    expect(
      designWarnings("c", {
        titleTop: "قصير",
        titleBottom: "قصير",
        cta: "ابدأ",
        cards: [{ icon: "pos", title: "عنوان بطاقة طويل جداً", text: "قصير" }],
      })
    ).toEqual(["عنوان البطاقة أطول من المساحة (21/14 حرفاً)"])
  })

  it("the admin addresses need CRM access and upload the image under its own name", async () => {
    await agent().tick()
    const [post] = await service.list()
    let sent: any = null
    const uploads: string[] = []
    const call = (permissions: string[], method: string, path: string, body: unknown = {}) =>
      handleAdminInstagramRoute({
        method,
        url: new URL(`http://x/v1/platform-admin/instagram${path}`),
        actor: { userId: "u1", isPlatformAdmin: true, platformPermissions: permissions } as any,
        service,
        connector: null,
        publisher: null,
        agent: null,
        uploadImage: async (_body, key) => {
          uploads.push(key)
          return `https://cdn/${key}`
        },
        uploadVideo: null,
        readJsonBody: async () => body,
        send: (status, payload) => {
          sent = { status, payload }
          return true
        },
      })
    await expect(call(["billing:view"], "GET", "/posts")).rejects.toThrow()
    await call(["crm:manage"], "POST", `/posts/${post.id}/image`, {
      contentType: "image/jpeg",
      dataBase64: "A".repeat(400),
    })
    expect(sent.status).toBe(200)
    expect(uploads[0].startsWith(`${post.id}-`)).toBe(true)
    expect(sent.payload.imageUrl).toContain(post.id)
  })
  it("writes the week's reels too: the cinematic design with two benefit lines", async () => {
    await service.updateSettings({ reelsPerWeek: 2 })
    expect(await agent().tick()).toBe(5)
    expect(writes.at(-1)).toMatchObject({ count: 3, reelCount: 2 })
    const reels = (await service.list()).filter((post) => post.format === "reel")
    expect(reels).toHaveLength(2)
    for (const reel of reels) {
      expect(reel.template).toBe("j")
      expect(reel.design.lines).toEqual([
        "بعد كل بيعة تصل الفاتورة لجوال عميلك",
        "بدون ورق ولا طابعة",
      ])
      expect(reel.videoUrl).toBeNull()
    }
    expect(notes.at(-1)).toContain("🎬 ريلز")
  })

  it("stores a reel's video from the browser, then schedules reels on the other days", async () => {
    await service.updateSettings({ reelsPerWeek: 2 })
    await agent().tick()
    const all = await service.list()
    const reel = all.find((post) => post.format === "reel")!
    const stored: string[] = []
    let sent: any = null
    const call = (path: string, body: unknown = {}) =>
      handleAdminInstagramRoute({
        method: "POST",
        url: new URL(`http://x/v1/platform-admin/instagram${path}`),
        actor: { userId: "u1", isPlatformAdmin: true, platformPermissions: ["crm:manage"] } as any,
        service,
        connector: null,
        publisher: null,
        agent: null,
        uploadImage: async (_body, key) => `https://cdn/${key}`,
        uploadVideo: async (_body, key) => {
          stored.push(key)
          return `https://cdn/${key}`
        },
        readJsonBody: async () => body,
        send: (status, payload) => {
          sent = { status, payload }
          return true
        },
      })
    // A reel can't be approved before its video exists.
    await expect(service.approve([reel.id], "owner")).rejects.toBeTruthy()
    await call(`/posts/${reel.id}/reel`, {
      video: { contentType: "video/mp4", dataBase64: "A".repeat(2000) },
      cover: { contentType: "image/jpeg", dataBase64: "A".repeat(400) },
    })
    expect(sent.status).toBe(200)
    expect(sent.payload.videoStatus).toBe("ready")
    const ready = await service.get(reel.id)
    expect(ready.videoUrl).toMatch(/^https:\/\/cdn\/.+\.mp4$/)
    expect(ready.imageUrl).toMatch(/-cover\.jpg$/)
    expect(stored).toHaveLength(1)
    // Only a reel takes a video.
    const square = all.find((post) => post.format === "post")!
    await expect(
      call(`/posts/${square.id}/reel`, {
        video: { contentType: "video/mp4", dataBase64: "A".repeat(2000) },
        cover: { contentType: "image/jpeg", dataBase64: "A".repeat(400) },
      })
    ).rejects.toBeTruthy()

    // Editing the words drops the old video.
    await service.update(reel.id, { caption: "كابشن جديد" })
    expect((await service.get(reel.id)).videoUrl).toBeNull()
    await service.setVideo(reel.id, "https://cdn/r.mp4", "https://cdn/r.jpg")

    for (const post of all.filter((entry) => entry.format === "post"))
      await service.setImage(post.id, `https://cdn/${post.id}.jpg`)
    const other = all.filter((entry) => entry.format === "reel" && entry.id !== reel.id)
    for (const entry of other)
      await service.setVideo(entry.id, "https://cdn/o.mp4", "https://cdn/o.jpg")
    const approved = await service.approveWeek("2026-11-29", "owner")
    const weekday = (iso: string) => new Date(new Date(iso).getTime() + 3 * 3_600_000).getUTCDay()
    const postDays = approved.filter((p) => p.format === "post").map((p) => weekday(p.scheduledAt!))
    const reelDays = approved.filter((p) => p.format === "reel").map((p) => weekday(p.scheduledAt!))
    expect(postDays.every((day) => [0, 2, 4].includes(day))).toBe(true)
    expect(reelDays.every((day) => ![0, 2, 4].includes(day))).toBe(true)
    expect(reelDays).toHaveLength(2)
  })

  it("publishes a due reel as a reel with its cover", async () => {
    await service.updateSettings({ reelsPerWeek: 1 })
    const connector = new InstagramConnector(service, graph as any, async () => app)
    const state = new URL(await connector.start("owner")).searchParams.get("state")!
    await connector.complete("code-1", state)
    await agent().tick()
    const reel = (await service.list()).find((post) => post.format === "reel")!
    await service.setVideo(reel.id, "https://cdn/r.mp4", "https://cdn/r-cover.jpg")
    await service.publishNow(reel.id)
    expect(await publisher().tick()).toBe(1)
    const call = graph.calls.find((entry) => entry[0] === "reel")[1]
    expect(call).toMatchObject({
      videoUrl: "https://cdn/r.mp4",
      coverUrl: "https://cdn/r-cover.jpg",
      caption: "كابشن الريلز\n\n#مدار",
    })
    expect((await service.get(reel.id)).status).toBe("published")
  })
})
