import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto"
import { lookup as dnsLookup } from "node:dns/promises"
import { isIP } from "node:net"

import { z } from "zod"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// Madar Business: data sources (migration 247).
//
// A data source is an address on the company's own system that answers about one thing -- an
// order, a booking, a balance, a shipment -- when given what identifies it. The company writes
// it once in «مسارات المحادثة». A flow asks it in a step («جلب بيانات») and uses what came back
// in its next messages; the AI asks it by itself when a customer's question needs it.
//
// Madar asks, the company's system answers. With every asking go the values the source needs
// and the mobile the customer writes from, so the company's system can refuse to tell one
// customer about another's. The answer is JSON; every value in it becomes a named field.

type Row = Record<string, unknown>

const refuse = (code: string, message: string, status = 400) =>
  new IdentityError(code, status, "business", message)
const notFound = () => refuse("BUSINESS_DATA_SOURCE_NOT_FOUND", "Data source not found.", 404)

const inputKey = z
  .string()
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,29}$/)

export const dataSourceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  purpose: z.string().trim().max(400).default(""),
  method: z.enum(["GET", "POST"]).default("GET"),
  url: z.string().trim().min(8).max(600),
  // Left out: the saved secret stays. Empty: it is removed.
  secret: z.string().trim().max(400).optional(),
  inputs: z
    .array(z.object({ key: inputKey, label: z.string().trim().min(1).max(60) }))
    .max(6)
    .default([]),
  aiEnabled: z.boolean().default(true),
  knownOnly: z.boolean().default(false),
  enabled: z.boolean().default(true),
})
export type DataSourceInput = z.infer<typeof dataSourceInputSchema>
export const dataSourceTestSchema = z.object({
  values: z.record(z.string().max(40), z.string().max(300)).default({}),
})

export type LookupOutcome = "found" | "not_found" | "failed"
export interface LookupResult {
  outcome: LookupOutcome
  // What the company's system answered, a named value each.
  fields: Array<{ key: string; value: string }>
  // Why it failed, in a few words (shown to the company, never to the customer).
  detail: string | null
}
export interface LookupContext {
  conversationId: string | null
  // The mobile the customer writes from, or the one they proved theirs.
  phone: string | null
  channel: string | null
  by: "flow" | "ai" | "test"
  // The company's records know this customer.
  known?: boolean
}

// One asking of the company's system, behind an interface so the tests can stand in for it.
export interface SourceRequest {
  method: "GET" | "POST"
  url: string
  headers: Record<string, string>
  body: string | null
}
export type SourceFetcher = (request: SourceRequest) => Promise<{ status: number; text: string }>

export interface DataSourceDeps {
  fetcher?: SourceFetcher
  now?: () => Date
}

const TIMEOUT_MS = 8_000
const MAX_BYTES = 200_000
const MAX_FIELDS = 40
const MAX_VALUE = 300
// How many askings a company and one conversation may make in a day.
const DAY_MS = 24 * 60 * 60_000
const CALLS_A_DAY = 3_000
const CALLS_A_CONVERSATION = 30

const parse = <T>(value: unknown, fallback: T): T => {
  if (value === null || value === undefined) return fallback
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T
    } catch {
      return fallback
    }
  }
  return value as T
}
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null)

// ---- the secret, kept unreadable ----

function encryptionKey(): Buffer {
  const raw = (process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ?? "").trim()
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex")
  const decoded = Buffer.from(raw, "base64")
  if (decoded.length === 32) return decoded
  if (raw.length === 32) return Buffer.from(raw, "utf8")
  throw refuse("BUSINESS_DATA_SOURCE_NOT_CONFIGURED", "Secrets cannot be kept here.", 503)
}
function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv)
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`
}
function decrypt(value: string): string {
  const [version, iv, tag, data] = value.split(":")
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Stored secret unreadable.")
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"))
  decipher.setAuthTag(Buffer.from(tag, "base64"))
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
    "utf8"
  )
}

// ---- the address: the company's own system on the open internet, nothing inside Madar ----

// An address that is not on the open internet (this machine, a private network, a cloud's
// own metadata address).
export function isInsideAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) {
    const [a, b] = address.split(".").map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    )
  }
  if (kind === 6) {
    const low = address.toLowerCase()
    if (low === "::" || low === "::1") return true
    if (low.startsWith("::ffff:")) return isInsideAddress(low.slice(7))
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(low)
  }
  return true
}

// The address as written, checked: https, a real host name, no sign-in inside it.
export function checkedUrl(raw: string): URL {
  let url: URL
  try {
    // The places for values are filled before the address is read.
    url = new URL(raw.replace(/\{[a-zA-Z][a-zA-Z0-9_]*\}/g, "x"))
  } catch {
    throw refuse("BUSINESS_DATA_SOURCE_URL", "The address is not a valid link.")
  }
  if (url.protocol !== "https:") {
    throw refuse("BUSINESS_DATA_SOURCE_URL", "The address must start with https://.")
  }
  if (url.username || url.password) {
    throw refuse("BUSINESS_DATA_SOURCE_URL", "The address must not hold a sign-in.")
  }
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (isIP(host) || host === "localhost" || !host.includes(".")) {
    throw refuse("BUSINESS_DATA_SOURCE_URL", "The address must be a public host name.")
  }
  return url
}

const defaultFetcher: SourceFetcher = async (request) => {
  const host = new URL(request.url).hostname
  const addresses = await dnsLookup(host, { all: true })
  if (addresses.length === 0 || addresses.some((entry) => isInsideAddress(entry.address))) {
    throw new Error("The address does not lead to the open internet.")
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body ?? undefined,
      // A redirect could lead anywhere: it is not followed.
      redirect: "manual",
      signal: controller.signal,
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_BYTES) throw new Error("The answer is too large.")
    return { status: response.status, text: bytes.toString("utf8") }
  } finally {
    clearTimeout(timer)
  }
}

// ---- the answer, read ----

// Every value of the answer as a named field: {"order":{"status":"shipped"}} reads as
// order.status. A "data" wrapper is looked through; lists give their first few items.
export function flattenAnswer(answer: unknown): Array<{ key: string; value: string }> {
  const fields: Array<{ key: string; value: string }> = []
  const walk = (value: unknown, path: string, depth: number) => {
    if (fields.length >= MAX_FIELDS || value === null || value === undefined) return
    if (typeof value === "object") {
      if (depth >= 4) return
      const entries = Array.isArray(value)
        ? value.slice(0, 5).map((item, index) => [String(index + 1), item] as const)
        : Object.entries(value as Record<string, unknown>)
      for (const [key, item] of entries) walk(item, path ? `${path}.${key}` : key, depth + 1)
      return
    }
    const text = String(value).trim()
    if (!path || !text) return
    fields.push({ key: path.slice(0, 80), value: text.slice(0, MAX_VALUE) })
  }
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const { data, ...rest } = answer as Record<string, unknown>
    if (data && typeof data === "object") {
      walk(data, "", 0)
      for (const [key, item] of Object.entries(rest)) {
        if (item === null || typeof item !== "object") walk(item, key, 1)
      }
      return fields
    }
  }
  walk(answer, Array.isArray(answer) ? "item" : "", 0)
  return fields
}
// The answer says nothing was found: found=false, or nothing in it at all.
const saysNothing = (answer: unknown) => {
  if (answer === null || answer === undefined) return true
  if (Array.isArray(answer)) return answer.length === 0
  if (typeof answer !== "object") return String(answer).trim() === ""
  const object = answer as Record<string, unknown>
  if (object.found === false || object.found === "false") return true
  if ("data" in object && (object.data === null || object.data === undefined)) return true
  if (Array.isArray(object.data) && object.data.length === 0) return true
  return Object.keys(object).length === 0
}

export class BusinessDataSourcesService {
  private readonly fetcher: SourceFetcher

  constructor(
    private readonly db: PostgresDatabase,
    private readonly deps: DataSourceDeps = {}
  ) {
    this.fetcher = deps.fetcher ?? defaultFetcher
  }

  private now() {
    return this.deps.now ? this.deps.now() : new Date()
  }

  private view(row: Row) {
    return {
      id: String(row.id),
      name: String(row.name),
      purpose: String(row.purpose ?? ""),
      method: row.method === "POST" ? ("POST" as const) : ("GET" as const),
      url: String(row.url),
      // The secret itself is never sent back.
      hasSecret: Boolean(row.secret_enc),
      inputs: parse<Array<{ key: string; label: string }>>(row.inputs, []),
      fields: parse<string[]>(row.fields, []),
      aiEnabled: row.ai_enabled === true,
      knownOnly: row.known_only === true,
      enabled: row.enabled === true,
      lastOutcome: (row.last_outcome as LookupOutcome | null) ?? null,
      lastDetail: row.last_detail ? String(row.last_detail) : null,
      lastAt: iso(row.last_at),
    }
  }

  private async row(organizationId: string, id: string) {
    const found = await this.db.query<Row>(
      `select * from biz_data_sources
       where organization_id = $1 and id = $2 and deleted_at is null`,
      [organizationId, id]
    )
    if (!found.rows[0]) throw notFound()
    return found.rows[0]
  }

  async list(organizationId: string) {
    const rows = await this.db.query<Row>(
      `select * from biz_data_sources where organization_id = $1 and deleted_at is null
       order by created_at`,
      [organizationId]
    )
    return { items: rows.rows.map((row) => this.view(row)) }
  }

  private checked(input: DataSourceInput) {
    checkedUrl(input.url)
    const keys = input.inputs.map((entry) => entry.key.toLowerCase())
    if (new Set(keys).size < keys.length) {
      throw refuse("BUSINESS_DATA_SOURCE_INPUTS", "Two values share one name.")
    }
  }

  async create(organizationId: string, input: DataSourceInput) {
    this.checked(input)
    const count = await this.db.query<Row>(
      `select id from biz_data_sources where organization_id = $1 and deleted_at is null`,
      [organizationId]
    )
    if (count.rows.length >= 20) {
      throw refuse("BUSINESS_DATA_SOURCE_LIMIT", "No more than 20 data sources.")
    }
    const id = randomUUID()
    await this.db.query(
      `insert into biz_data_sources (id, organization_id, name, purpose, method, url, secret_enc,
         inputs, ai_enabled, known_only, enabled)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
      [
        id,
        organizationId,
        input.name,
        input.purpose,
        input.method,
        input.url,
        input.secret ? encrypt(input.secret) : null,
        JSON.stringify(input.inputs),
        input.aiEnabled,
        input.knownOnly,
        input.enabled,
      ]
    )
    return this.view(await this.row(organizationId, id))
  }

  async update(organizationId: string, id: string, input: DataSourceInput) {
    const before = await this.row(organizationId, id)
    this.checked(input)
    const secret =
      input.secret === undefined
        ? (before.secret_enc ?? null)
        : input.secret
          ? encrypt(input.secret)
          : null
    await this.db.query(
      `update biz_data_sources set name = $3, purpose = $4, method = $5, url = $6,
         secret_enc = $7, inputs = $8::jsonb, ai_enabled = $9, known_only = $10, enabled = $11,
         updated_at = now()
       where organization_id = $1 and id = $2`,
      [
        organizationId,
        id,
        input.name,
        input.purpose,
        input.method,
        input.url,
        secret,
        JSON.stringify(input.inputs),
        input.aiEnabled,
        input.knownOnly,
        input.enabled,
      ]
    )
    return this.view(await this.row(organizationId, id))
  }

  async remove(organizationId: string, id: string) {
    await this.row(organizationId, id)
    await this.db.query(
      `update biz_data_sources set deleted_at = now(), enabled = false
       where organization_id = $1 and id = $2`,
      [organizationId, id]
    )
    return { deleted: true }
  }

  // The sources the AI may ask by itself.
  async forAi(organizationId: string) {
    const all = await this.list(organizationId)
    return all.items.filter((source) => source.enabled && source.aiEnabled)
  }

  // The company tries a source from its settings, with values it types.
  async test(organizationId: string, id: string, values: Record<string, string>) {
    return this.run(organizationId, id, values, {
      conversationId: null,
      phone: null,
      channel: null,
      by: "test",
    })
  }

  // Asks the company's system. Never throws for what the other side did: a failure is an
  // outcome, so a flow goes on to its "not found" branch and the AI says it could not check.
  async run(
    organizationId: string,
    id: string,
    values: Record<string, string>,
    context: LookupContext
  ): Promise<LookupResult> {
    const row = await this.row(organizationId, id)
    const source = this.view(row)
    const started = Date.now()
    const done = async (result: LookupResult) => {
      const detail = result.detail?.slice(0, 200) ?? null
      await this.db.query(
        `insert into biz_data_source_calls (id, organization_id, source_id, conversation_id,
           asked_by, outcome, detail, took_ms, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          randomUUID(),
          organizationId,
          id,
          context.conversationId,
          context.by,
          result.outcome,
          detail,
          Date.now() - started,
          this.now(),
        ]
      )
      // The names of what it answered are kept, so the flow's builder can offer them.
      await this.db.query(
        `update biz_data_sources set last_outcome = $3, last_detail = $4, last_at = $5,
           fields = case when $6::boolean then $7::jsonb else fields end
         where organization_id = $1 and id = $2`,
        [
          organizationId,
          id,
          result.outcome,
          detail,
          this.now(),
          result.outcome === "found",
          JSON.stringify(result.fields.map((field) => field.key)),
        ]
      )
      return result
    }
    const failed = (detail: string) => done({ outcome: "failed", fields: [], detail })

    if (!source.enabled && context.by !== "test") return failed("The source is switched off.")
    if (context.by !== "test") {
      const since = new Date(this.now().getTime() - DAY_MS)
      const calls = await this.db.query<Row>(
        `select conversation_id, created_at from biz_data_source_calls
         where organization_id = $1 and created_at >= $2`,
        [organizationId, since]
      )
      const here = calls.rows.filter(
        (call) => context.conversationId && call.conversation_id === context.conversationId
      ).length
      if (calls.rows.length >= CALLS_A_DAY || here >= CALLS_A_CONVERSATION) {
        return failed("Too many askings today.")
      }
    }
    if (source.knownOnly && context.by !== "test" && !context.known) {
      return done({ outcome: "not_found", fields: [], detail: "The customer is not known." })
    }
    const given: Record<string, string> = {}
    for (const input of source.inputs) {
      const value = (values[input.key] ?? "").trim().slice(0, MAX_VALUE)
      if (!value) return done({ outcome: "not_found", fields: [], detail: `No ${input.key}.` })
      given[input.key] = value
    }
    let request: SourceRequest
    try {
      checkedUrl(source.url)
      const used = new Set<string>()
      const filled = source.url.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (_, key: string) => {
        used.add(key)
        if (key === "phone") return encodeURIComponent(context.phone ?? "")
        return encodeURIComponent(given[key] ?? "")
      })
      const url = new URL(filled)
      const about = { phone: context.phone ?? "", channel: context.channel ?? "" }
      const headers: Record<string, string> = {
        accept: "application/json",
        "user-agent": "MadarBusiness/1.0",
      }
      if (row.secret_enc) headers.authorization = `Bearer ${decrypt(String(row.secret_enc))}`
      if (source.method === "GET") {
        for (const [key, value] of Object.entries({ ...given, ...about })) {
          if (!used.has(key) && value && !url.searchParams.has(key)) {
            url.searchParams.set(key, value)
          }
        }
        request = { method: "GET", url: url.toString(), headers, body: null }
      } else {
        headers["content-type"] = "application/json"
        request = {
          method: "POST",
          url: url.toString(),
          headers,
          body: JSON.stringify({ ...given, ...about }),
        }
      }
    } catch (error) {
      return failed(error instanceof Error ? error.message : "The address could not be read.")
    }
    let answered: { status: number; text: string }
    try {
      answered = await this.fetcher(request)
    } catch (error) {
      const message = error instanceof Error ? error.message : "No answer."
      return failed(/abort/i.test(message) ? "No answer within 8 seconds." : message)
    }
    if (answered.status === 404 || answered.status === 204) {
      return done({ outcome: "not_found", fields: [], detail: null })
    }
    if (answered.status < 200 || answered.status >= 300) {
      return failed(`The system answered ${answered.status}.`)
    }
    let answer: unknown
    try {
      answer = JSON.parse(answered.text)
    } catch {
      return failed("The answer is not JSON.")
    }
    if (saysNothing(answer)) return done({ outcome: "not_found", fields: [], detail: null })
    const fields = flattenAnswer(answer).filter((field) => field.key !== "found")
    if (fields.length === 0) return done({ outcome: "not_found", fields: [], detail: null })
    return done({ outcome: "found", fields, detail: null })
  }
}
