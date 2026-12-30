import { randomUUID } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { readWebsite, WebReadError, type PageFetcher, type ReadPage } from "./web-reader"

// What the chat assistant learns from (migration 255).
//
// A company gives its assistant sources: its website, files (PDF, Excel, CSV, text), notes, and
// questions with their answers. Each is cut into passages. When a customer writes, the
// assistant is handed the passages that bear on what they asked (all of them while they are
// few), each numbered, and says which ones it answered from.
//
// It also learns from the conversations: a question it handed to a person because nothing it
// knows answers it is kept (a "gap"), and the company writes the answer once.

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_NOT_FOUND", "Not found.", 404)
const iso = (value: unknown) =>
  value ? new Date(value as string | Date).toISOString() : (null as string | null)

export const KNOWLEDGE_KINDS = ["website", "file", "text", "qa"] as const
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number]

// How much a company may give its assistant.
const MAX_SOURCES = 300
const MAX_SOURCE_CHARS = 300_000
const MAX_TOTAL_CHARS = 1_500_000
const MAX_WEBSITE_PAGES = 25
const MAX_PDF_BYTES = 8_000_000
// What one reply is handed at most; under it, everything is handed (and the API keeps it
// between replies at a fraction of the price).
const REPLY_BUDGET_CHARS = 24_000
// A passage's size.
const CHUNK_CHARS = 1_200
// PDFs read in a day by one company (each is a call to the AI that Madar pays for).
const PDFS_A_DAY = 25

export const knowledgeTextSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(60_000),
})
export const knowledgeQaSchema = z.object({
  question: z.string().trim().min(2).max(500),
  answer: z.string().trim().min(1).max(4_000),
  // The unanswered question this answers (it is closed with it).
  gapId: z.string().uuid().nullish(),
  // Written from a conversation, not on the knowledge page.
  learned: z.boolean().optional(),
})
export const knowledgeWebsiteSchema = z.object({ url: z.string().trim().min(3).max(500) })
// A file: `text` when the browser read it (Excel, CSV, text), `data` (base64) for a PDF.
export const knowledgeFileSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    text: z.string().max(400_000).optional(),
    data: z.string().max(11_500_000).optional(),
  })
  .refine((value) => Boolean(value.text?.trim()) !== Boolean(value.data), {
    message: "Send the file's text or its bytes.",
  })
export const knowledgePatchSchema = z.object({
  enabled: z.boolean().optional(),
  title: z.string().trim().min(1).max(500).optional(),
  // A note's text, or a question's answer.
  body: z.string().trim().min(1).max(60_000).optional(),
})

// Reads a PDF's words. Behind an interface so tests can stand in for the AI.
export interface FileReader {
  readPdf(bytes: Buffer, name: string): Promise<{ text: string; truncated: boolean }>
}

export class ClaudeFileReader implements FileReader {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async readPdf(bytes: Buffer): Promise<{ text: string; truncated: boolean }> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 16_000,
      output_config: { effort: "low" },
      system:
        "تُعطى ملفًا لمنشأة تجارية. اكتب كل ما فيه من معلومات نصًّا عاديًّا كما هو، بلغته، دون تلخيص ودون إضافة: العناوين في سطر يبدأ بـ «## »، والجداول صفًّا في كل سطر تفصل بين خاناته « | »، والأسعار والأرقام والمواعيد كما هي حرفيًّا. اترك أرقام الصفحات والترويسات المتكررة. لا تكتب مقدمة ولا خاتمة ولا أي تعليق منك.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: bytes.toString("base64"),
              },
            },
            { type: "text", text: "اكتب محتوى هذا الملف." },
          ],
        },
      ],
    })
    const text = response.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n")
      .trim()
    return { text, truncated: response.stop_reason === "max_tokens" }
  }
}

// ---- words ----

// A word as it is compared: without marks, with the letters that are written several ways
// made one, and without the leading "ال".
const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[ؤئ]/g, "ء")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))

const STOP = new Set(
  [
    "في",
    "من",
    "على",
    "عن",
    "الى",
    "او",
    "ان",
    "هل",
    "ما",
    "كم",
    "هذا",
    "هذه",
    "هو",
    "هي",
    "مع",
    "لو",
    "يا",
    "اذا",
    "كيف",
    "وش",
    "ايش",
    "عندكم",
    "عندك",
    "ابي",
    "ابغي",
    "ممكن",
    "لي",
    "لك",
    "the",
    "a",
    "an",
    "is",
    "are",
    "do",
    "you",
    "your",
    "to",
    "of",
    "and",
    "or",
    "in",
    "on",
    "for",
    "what",
    "how",
    "can",
    "i",
    "it",
  ].map(normalize)
)

export function wordsOf(value: string): string[] {
  return normalize(value)
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => (word.length > 3 && word.startsWith("ال") ? word.slice(2) : word))
    .filter((word) => word.length > 1 && !STOP.has(word))
}

// The same question, however it was spaced or marked.
const questionKey = (value: string) => wordsOf(value).join(" ").slice(0, 300)

// Text cut into passages of about CHUNK_CHARS, never inside a line, each under the heading it
// sits below (a line starting with "## ").
export function passagesOf(text: string, title: string): Array<{ heading: string; body: string }> {
  const passages: Array<{ heading: string; body: string }> = []
  let heading = title
  let lines: string[] = []
  let size = 0
  const close = () => {
    const body = lines.join("\n").trim()
    if (body) passages.push({ heading, body })
    lines = []
    size = 0
  }
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd()
    if (line.startsWith("## ")) {
      close()
      heading = `${title} · ${line.slice(3).trim()}`.slice(0, 300)
      continue
    }
    if (!line.trim()) {
      if (size > CHUNK_CHARS * 0.7) close()
      else if (lines.length > 0) lines.push("")
      continue
    }
    // One very long line (a paragraph with no breaks) is cut at sentence ends.
    const parts =
      line.length > CHUNK_CHARS
        ? (line.match(
            new RegExp(
              `[\\s\\S]{1,${CHUNK_CHARS}}(?:[.!?؟。\\n]|$)|[\\s\\S]{1,${CHUNK_CHARS}}`,
              "g"
            )
          ) ?? [line])
        : [line]
    for (const part of parts) {
      if (size + part.length > CHUNK_CHARS && lines.length > 0) close()
      lines.push(part.trim())
      size += part.length + 1
    }
  }
  close()
  return passages
}

// ---- the service ----

export interface KnowledgeDeps {
  // Reads PDFs (null: this server cannot reach the AI).
  files: FileReader | null
  // Reads a website's pages (the tests stand in for the web).
  fetcher?: PageFetcher
  now?: () => Date
}

export interface KnowledgeForReply {
  // The numbered passages, as the assistant reads them ("" when the company gave none).
  text: string
  // What each number is, for telling the company which sources an answer came from.
  sections: Array<{ n: number; sourceId: string; title: string; kind: KnowledgeKind }>
}

export class BusinessKnowledgeService {
  private readonly now: () => Date
  // Sources being read in the background: awaited by the tests, and by nothing else.
  private readonly reading = new Map<string, Promise<void>>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: KnowledgeDeps
  ) {
    this.now = deps.now ?? (() => new Date())
  }

  async idle() {
    await Promise.all([...this.reading.values()])
  }

  private view(row: Row) {
    return {
      id: String(row.id),
      kind: String(row.kind) as KnowledgeKind,
      title: String(row.title),
      url: row.url ? String(row.url) : null,
      fileName: row.file_name ? String(row.file_name) : null,
      status: String(row.status) as "reading" | "ready" | "failed",
      detail: row.detail ? String(row.detail) : null,
      chars: Number(row.chars ?? 0),
      pages: Number(row.pages ?? 0),
      enabled: row.enabled === true,
      learned: row.origin === "learned",
      createdAt: iso(row.created_at) as string,
      readAt: iso(row.read_at),
    }
  }

  // Everything the company gave its assistant, the newest first, with how much of the room is
  // used and how many questions wait for an answer.
  async list(organizationId: string) {
    const [sources, gaps] = await Promise.all([
      this.db.query<Row>(
        `select * from biz_knowledge_sources where organization_id = $1
         order by created_at desc`,
        [organizationId]
      ),
      this.db.query<Row>(
        `select id from biz_knowledge_gaps where organization_id = $1 and status = 'open'`,
        [organizationId]
      ),
    ])
    const items = sources.rows.map((row) => this.view(row))
    return {
      items,
      chars: items.reduce((sum, item) => sum + item.chars, 0),
      maxChars: MAX_TOTAL_CHARS,
      openGaps: gaps.rows.length,
      // The server can read PDFs (it reaches the AI).
      pdf: this.deps.files !== null,
    }
  }

  private async source(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_knowledge_sources where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  // One source with the passages the assistant reads of it.
  async one(organizationId: string, id: string) {
    const row = await this.source(organizationId, id)
    const chunks = await this.db.query<Row>(
      `select heading, body from biz_knowledge_chunks where source_id = $1 order by position`,
      [id]
    )
    return {
      ...this.view(row),
      passages: chunks.rows.map((chunk) => ({
        heading: String(chunk.heading),
        body: String(chunk.body),
      })),
    }
  }

  private async room(organizationId: string) {
    const used = await this.db.query<Row>(
      `select chars from biz_knowledge_sources where organization_id = $1`,
      [organizationId]
    )
    if (used.rows.length >= MAX_SOURCES) {
      throw refuse("BUSINESS_KNOWLEDGE_FULL", "The assistant's sources are at their limit.")
    }
    const chars = used.rows.reduce((sum, row) => sum + Number(row.chars ?? 0), 0)
    if (chars >= MAX_TOTAL_CHARS) {
      throw refuse("BUSINESS_KNOWLEDGE_FULL", "The assistant's sources are at their limit.")
    }
  }

  private async create(
    organizationId: string,
    userId: string | null,
    input: {
      kind: KnowledgeKind
      title: string
      url?: string | null
      fileName?: string | null
      status: "reading" | "ready"
      origin?: "learned" | null
    }
  ): Promise<string> {
    const id = randomUUID()
    await this.db.query(
      `insert into biz_knowledge_sources
         (id, organization_id, kind, title, url, file_name, status, origin, created_by,
          created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [
        id,
        organizationId,
        input.kind,
        input.title.slice(0, 500),
        input.url ?? null,
        input.fileName ?? null,
        input.status,
        input.origin ?? null,
        userId,
        this.now(),
      ]
    )
    return id
  }

  // Replaces a source's passages with these, and marks it read.
  private async store(
    organizationId: string,
    sourceId: string,
    passages: Array<{ heading: string; body: string }>,
    read: { pages: number; detail: string | null }
  ) {
    let kept = 0
    const rows: Array<{ heading: string; body: string }> = []
    for (const passage of passages) {
      if (kept + passage.body.length > MAX_SOURCE_CHARS) break
      rows.push(passage)
      kept += passage.body.length
    }
    await this.db.query(`delete from biz_knowledge_chunks where source_id = $1`, [sourceId])
    for (const [position, passage] of rows.entries()) {
      await this.db.query(
        `insert into biz_knowledge_chunks (id, source_id, organization_id, position, heading, body)
         values ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), sourceId, organizationId, position, passage.heading, passage.body]
      )
    }
    await this.db.query(
      `update biz_knowledge_sources
          set status = 'ready', detail = $3, chars = $4, pages = $5, read_at = $6, updated_at = $6
        where organization_id = $1 and id = $2`,
      [
        organizationId,
        sourceId,
        rows.length < passages.length ? "الملف طويل: قُرئ أوله فقط." : read.detail,
        kept,
        read.pages,
        this.now(),
      ]
    )
  }

  private async fail(organizationId: string, sourceId: string, detail: string) {
    await this.db.query(
      `update biz_knowledge_sources set status = 'failed', detail = $3, updated_at = $4
        where organization_id = $1 and id = $2`,
      [organizationId, sourceId, detail.slice(0, 500), this.now()]
    )
  }

  // Runs a reading in the background; whatever goes wrong is written on the source.
  private background(organizationId: string, sourceId: string, work: () => Promise<void>) {
    const run = work()
      .catch(async (error: unknown) => {
        const said =
          error instanceof WebReadError
            ? WEB_FAILURES[error.code]
            : "تعذّرت القراءة. حاول مرة أخرى."
        if (!(error instanceof WebReadError)) console.error("business.knowledge_read_failed", error)
        await this.fail(organizationId, sourceId, said).catch(() => undefined)
      })
      .finally(() => this.reading.delete(sourceId))
    this.reading.set(sourceId, run)
  }

  // ---- adding ----

  async addText(
    organizationId: string,
    input: z.infer<typeof knowledgeTextSchema>,
    userId: string
  ) {
    await this.room(organizationId)
    const id = await this.create(organizationId, userId, {
      kind: "text",
      title: input.title,
      status: "ready",
    })
    await this.store(organizationId, id, passagesOf(input.body, input.title), {
      pages: 0,
      detail: null,
    })
    return this.one(organizationId, id)
  }

  // A question with its answer. With gapId, the unanswered question it answers is closed.
  async addQa(organizationId: string, input: z.infer<typeof knowledgeQaSchema>, userId: string) {
    await this.room(organizationId)
    const id = await this.create(organizationId, userId, {
      kind: "qa",
      title: input.question,
      status: "ready",
      origin: input.learned || input.gapId ? "learned" : null,
    })
    await this.store(organizationId, id, [{ heading: input.question, body: input.answer }], {
      pages: 0,
      detail: null,
    })
    if (input.gapId) {
      await this.db.query(
        `update biz_knowledge_gaps set status = 'answered', source_id = $3, closed_at = $4
          where organization_id = $1 and id = $2`,
        [organizationId, input.gapId, id, this.now()]
      )
    }
    // The same question waiting in the list is answered too.
    await this.db.query(
      `update biz_knowledge_gaps set status = 'answered', source_id = $3, closed_at = $4
        where organization_id = $1 and question_key = $2 and status = 'open'`,
      [organizationId, questionKey(input.question), id, this.now()]
    )
    return this.one(organizationId, id)
  }

  // A website: saved at once as "being read", and read in the background.
  async addWebsite(
    organizationId: string,
    input: z.infer<typeof knowledgeWebsiteSchema>,
    userId: string
  ) {
    await this.room(organizationId)
    const address = /^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`
    let host: string
    try {
      host = new URL(address).hostname
    } catch {
      throw refuse("BUSINESS_KNOWLEDGE_BAD_ADDRESS", "Not a web address.", 400)
    }
    if (!host.includes("."))
      throw refuse("BUSINESS_KNOWLEDGE_BAD_ADDRESS", "Not a web address.", 400)
    const id = await this.create(organizationId, userId, {
      kind: "website",
      title: host.replace(/^www\./, ""),
      url: address,
      status: "reading",
    })
    this.background(organizationId, id, () => this.readSite(organizationId, id, address))
    return this.one(organizationId, id)
  }

  private async readSite(organizationId: string, sourceId: string, address: string) {
    const pages = await readWebsite(address, {
      maxPages: MAX_WEBSITE_PAGES,
      fetcher: this.deps.fetcher,
    })
    await this.store(organizationId, sourceId, pagePassages(pages), {
      pages: pages.length,
      detail: null,
    })
  }

  // A file. Excel, CSV and text arrive already read by the browser; a PDF arrives as its bytes
  // and is read by the AI in the background.
  async addFile(
    organizationId: string,
    input: z.infer<typeof knowledgeFileSchema>,
    userId: string
  ) {
    await this.room(organizationId)
    const title = input.name.replace(/\.[a-z0-9]{1,5}$/i, "") || input.name
    if (input.text?.trim()) {
      const id = await this.create(organizationId, userId, {
        kind: "file",
        title,
        fileName: input.name,
        status: "ready",
      })
      await this.store(organizationId, id, passagesOf(input.text, title), {
        pages: 0,
        detail: null,
      })
      return this.one(organizationId, id)
    }
    const files = this.deps.files
    if (!files) throw refuse("BUSINESS_UNAVAILABLE", "Reading PDFs is not set up here.", 503)
    const bytes = Buffer.from(input.data ?? "", "base64")
    if (bytes.length === 0 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw refuse("BUSINESS_KNOWLEDGE_BAD_FILE", "Only a PDF is read this way.", 400)
    }
    if (bytes.length > MAX_PDF_BYTES) {
      throw refuse("BUSINESS_KNOWLEDGE_FILE_TOO_BIG", "The PDF is larger than 8 MB.", 400)
    }
    const since = new Date(this.now().getTime() - 24 * 60 * 60_000)
    const today = await this.db.query<Row>(
      `select id from biz_knowledge_sources
        where organization_id = $1 and kind = 'file' and file_name ilike '%.pdf'
          and created_at >= $2`,
      [organizationId, since]
    )
    if (today.rows.length >= PDFS_A_DAY) {
      throw refuse("BUSINESS_KNOWLEDGE_PDF_LIMIT", "Too many PDFs today; try again tomorrow.", 429)
    }
    const id = await this.create(organizationId, userId, {
      kind: "file",
      title,
      fileName: input.name,
      status: "reading",
    })
    this.background(organizationId, id, async () => {
      const read = await files.readPdf(bytes, input.name)
      if (read.text.trim().length < 10) {
        await this.fail(organizationId, id, "لم نجد نصًّا يُقرأ في الملف.")
        return
      }
      await this.store(organizationId, id, passagesOf(read.text, title), {
        pages: 0,
        detail: read.truncated ? "الملف طويل: قُرئ أوله فقط." : null,
      })
    })
    return this.one(organizationId, id)
  }

  // ---- changing ----

  async update(organizationId: string, id: string, input: z.infer<typeof knowledgePatchSchema>) {
    const row = await this.source(organizationId, id)
    if (input.enabled !== undefined) {
      await this.db.query(
        `update biz_knowledge_sources set enabled = $3, updated_at = $4
          where organization_id = $1 and id = $2`,
        [organizationId, id, input.enabled, this.now()]
      )
    }
    const kind = String(row.kind)
    if (
      (input.title !== undefined || input.body !== undefined) &&
      (kind === "text" || kind === "qa")
    ) {
      const title = input.title ?? String(row.title)
      await this.db.query(
        `update biz_knowledge_sources set title = $3, updated_at = $4
          where organization_id = $1 and id = $2`,
        [organizationId, id, title, this.now()]
      )
      const current = await this.db.query<Row>(
        `select body from biz_knowledge_chunks where source_id = $1 order by position`,
        [id]
      )
      const body = input.body ?? current.rows.map((chunk) => String(chunk.body)).join("\n\n")
      await this.store(
        organizationId,
        id,
        kind === "qa" ? [{ heading: title, body }] : passagesOf(body, title),
        { pages: 0, detail: null }
      )
    }
    return this.one(organizationId, id)
  }

  // A website is read again from its address.
  async refresh(organizationId: string, id: string) {
    const row = await this.source(organizationId, id)
    if (String(row.kind) !== "website" || !row.url) {
      throw refuse("BUSINESS_KNOWLEDGE_NOT_A_SITE", "Only a website is read again.", 400)
    }
    if (String(row.status) === "reading") return this.one(organizationId, id)
    await this.db.query(
      `update biz_knowledge_sources set status = 'reading', detail = null, updated_at = $3
        where organization_id = $1 and id = $2`,
      [organizationId, id, this.now()]
    )
    this.background(organizationId, id, () => this.readSite(organizationId, id, String(row.url)))
    return this.one(organizationId, id)
  }

  async remove(organizationId: string, id: string) {
    await this.source(organizationId, id)
    await this.db.query(`delete from biz_knowledge_chunks where source_id = $1`, [id])
    await this.db.query(
      `delete from biz_knowledge_sources where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
  }

  // A source left "being read" by a server that restarted mid-read is marked failed, so the
  // company can ask for it again instead of watching it spin for ever.
  async closeStale() {
    const before = new Date(this.now().getTime() - 15 * 60_000)
    await this.db.query(
      `update biz_knowledge_sources set status = 'failed', detail = $2
        where status = 'reading' and updated_at < $1`,
      [before, "توقفت القراءة قبل أن تكتمل. اضغط «إعادة القراءة»."]
    )
  }

  // ---- what a reply is handed ----

  // Whether the company gave its assistant anything it can answer from.
  async has(organizationId: string): Promise<boolean> {
    const found = await this.db.query<Row>(
      `select id from biz_knowledge_sources
        where organization_id = $1 and enabled = true and status = 'ready' and chars > 0 limit 1`,
      [organizationId]
    )
    return found.rows.length > 0
  }

  // The passages for one reply: all of them while they fit, else the ones that share the most
  // (and the rarest) words with what the customer wrote.
  async forReply(organizationId: string, asked: string): Promise<KnowledgeForReply> {
    const found = await this.db.query<Row>(
      `select c.id, c.source_id, c.heading, c.body, c.position, s.kind, s.title, s.created_at
         from biz_knowledge_chunks c
         join biz_knowledge_sources s on s.id = c.source_id
        where c.organization_id = $1 and s.enabled = true and s.status = 'ready'
        order by s.created_at, c.position`,
      [organizationId]
    )
    const all = found.rows.map((row) => ({
      sourceId: String(row.source_id),
      kind: String(row.kind) as KnowledgeKind,
      title: String(row.title),
      heading: String(row.heading),
      body: String(row.body),
    }))
    if (all.length === 0) return { text: "", sections: [] }

    const total = all.reduce((sum, chunk) => sum + chunk.body.length + chunk.heading.length, 0)
    let chosen = all
    if (total > REPLY_BUDGET_CHARS) {
      const wanted = [...new Set(wordsOf(asked))]
      const documents = all.map((chunk) => new Set(wordsOf(`${chunk.heading} ${chunk.body}`)))
      const frequency = new Map<string, number>()
      for (const word of wanted) {
        frequency.set(word, documents.filter((words) => words.has(word)).length)
      }
      const scored = all
        .map((chunk, index) => {
          let score = 0
          for (const word of wanted) {
            if (!documents[index].has(word)) continue
            // A word few passages hold says more than one they all hold.
            score += Math.log(1 + all.length / (frequency.get(word) ?? 1))
          }
          // A question with its answer is the company's own word on it: it comes first.
          if (chunk.kind === "qa" && score > 0) score *= 1.5
          return { chunk, index, score }
        })
        .sort((a, b) => b.score - a.score || a.index - b.index)
      const picked: typeof scored = []
      let size = 0
      for (const entry of scored) {
        const length = entry.chunk.body.length + entry.chunk.heading.length
        if (size + length > REPLY_BUDGET_CHARS) continue
        // Nothing asked bears on the rest: stop once the matching ones are in and the room is
        // half used.
        if (entry.score === 0 && size > REPLY_BUDGET_CHARS / 2) break
        picked.push(entry)
        size += length
      }
      chosen = picked.sort((a, b) => a.index - b.index).map((entry) => entry.chunk)
    }

    const sections = chosen.map((chunk, index) => ({
      n: index + 1,
      sourceId: chunk.sourceId,
      title: chunk.title,
      kind: chunk.kind,
    }))
    const text = chosen
      .map((chunk, index) =>
        chunk.kind === "qa"
          ? `[${index + 1}] سؤال: ${chunk.heading}\nالجواب: ${chunk.body}`
          : `[${index + 1}] (${chunk.heading})\n${chunk.body}`
      )
      .join("\n\n")
    return { text, sections }
  }

  // ---- learning: what the assistant could not answer ----

  // A question the assistant handed to a person because nothing it knows answers it. The same
  // question asked again is counted, not kept twice; one the company dismissed stays dismissed.
  async recordGap(organizationId: string, conversationId: string | null, question: string) {
    const said = question.trim().slice(0, 500)
    const key = questionKey(said)
    if (key.length < 3) return
    const known = await this.db.query<Row>(
      `select id, status from biz_knowledge_gaps where organization_id = $1 and question_key = $2`,
      [organizationId, key]
    )
    if (known.rows[0]) {
      if (String(known.rows[0].status) !== "open") return
      await this.db.query(
        `update biz_knowledge_gaps set asked = asked + 1, last_asked_at = $2 where id = $1`,
        [known.rows[0].id, this.now()]
      )
      return
    }
    await this.db.query(
      `insert into biz_knowledge_gaps
         (id, organization_id, conversation_id, question, question_key, created_at, last_asked_at)
       values ($1, $2, $3, $4, $5, $6, $6)`,
      [randomUUID(), organizationId, conversationId, said, key, this.now()]
    )
  }

  async gaps(organizationId: string) {
    const found = await this.db.query<Row>(
      `select id, conversation_id, question, asked, last_asked_at from biz_knowledge_gaps
        where organization_id = $1 and status = 'open'
        order by asked desc, last_asked_at desc limit 200`,
      [organizationId]
    )
    return {
      items: found.rows.map((row) => ({
        id: String(row.id),
        conversationId: row.conversation_id ? String(row.conversation_id) : null,
        question: String(row.question),
        asked: Number(row.asked ?? 1),
        lastAskedAt: iso(row.last_asked_at) as string,
      })),
    }
  }

  async dismissGap(organizationId: string, id: string) {
    const done = await this.db.query<Row>(
      `update biz_knowledge_gaps set status = 'dismissed', closed_at = $3
        where organization_id = $1 and id = $2 and status = 'open' returning id`,
      [organizationId, id, this.now()]
    )
    if (!done.rows[0]) throw notFound()
  }
}

const WEB_FAILURES: Record<WebReadError["code"], string> = {
  BAD_ADDRESS: "العنوان ليس عنوان موقع صحيحًا.",
  NOT_PUBLIC: "هذا العنوان ليس موقعًا عامًّا على الإنترنت.",
  UNREACHABLE: "لم نتمكن من فتح الموقع. تأكد من العنوان وحاول مرة أخرى.",
  NOT_A_PAGE: "العنوان ليس صفحة تُقرأ.",
  EMPTY: "فتحنا الموقع ولم نجد فيه نصًّا يُقرأ.",
}

// A site's pages as passages, each under its page's title.
function pagePassages(pages: ReadPage[]) {
  return pages.flatMap((page) => passagesOf(page.text, page.title.slice(0, 160)))
}
