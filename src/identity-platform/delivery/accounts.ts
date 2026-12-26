// The customer's own account on a shop's ordering page (the delivery add-on, migration 249).
//
// An account starts with the browser it was made on: the first order from a phone makes one and
// hands that browser its secret, and everything ordered from there afterwards is listed under
// it, with the name, mobile and delivery place kept for the next order. A phone number that was
// merely typed opens nothing.
//
// Signing in by phone proves the number: a code goes to it on WhatsApp, and typing the code
// back gives the browser a proved account. A proved account shows every order made for its
// number at this shop, from any device.

import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { DeliveryAccountsPort, DeliveryService } from "./service"

type Row = Record<string, unknown>

// Whatever sends the sign-in code (booking/automation.ts's sender on the server, a stand-in in
// the tests).
export interface ShopCodeSender {
  ready(organizationId: string): Promise<boolean>
  send(organizationId: string, to: string, code: string): Promise<void>
}

// A code lasts ten minutes and five wrong tries; a number gets one a minute and five an hour;
// a shop's page sends a hundred a day at most.
const CODE_LIFE_MS = 10 * 60_000
const CODE_TRIES = 5
const CODE_GAP_MS = 60_000
const CODES_PER_HOUR = 5
const CODES_PER_DAY_PER_SHOP = 100

const ERRORS = {
  account: () => new IdentityError("DELIVERY_ACCOUNT_NOT_FOUND", 404, "business", "No account."),
  phone: () =>
    new IdentityError("DELIVERY_PHONE_INVALID", 422, "business", "That phone number is not valid."),
  unavailable: () =>
    new IdentityError(
      "DELIVERY_SIGN_IN_UNAVAILABLE",
      409,
      "business",
      "Signing in by phone is not available right now."
    ),
  wait: () =>
    new IdentityError(
      "DELIVERY_CODE_WAIT",
      429,
      "business",
      "A code was sent a moment ago. Wait a little before asking for another."
    ),
  wrong: () =>
    new IdentityError("DELIVERY_CODE_WRONG", 422, "business", "That code is wrong or has expired."),
}

const iso = (value: unknown) =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString()
const numberOrNull = (value: unknown) =>
  value === null || value === undefined ? null : Number(value)
// The ways one number is written in the orders: the forms it is looked up by.
const phoneForms = (key: string): string[] => {
  const forms = [key, `+${key}`, `00${key}`]
  if (/^9665\d{8}$/.test(key)) forms.push(`0${key.slice(3)}`, key.slice(3))
  return forms
}
const marks = (count: number, from: number) =>
  Array.from({ length: count }, (_, index) => `$${from + index}`).join(", ")
const hashCode = (id: string, code: string) =>
  createHash("sha256").update(`${id}:${code}`).digest("hex")

export class DeliveryAccounts implements DeliveryAccountsPort {
  // Set where the server is put together. Without it nobody can sign in by phone.
  codeSender: ShopCodeSender | null = null

  constructor(
    private readonly db: PostgresDatabase,
    private readonly shops: DeliveryService,
    private readonly now: () => Date = () => new Date()
  ) {}

  // ---- the account ----

  private async row(organizationId: string, token: string): Promise<Row> {
    const found = await this.db.query<Row>(
      `SELECT * FROM delivery_accounts WHERE token = $1 AND organization_id = $2`,
      [token, organizationId]
    )
    if (!found.rows[0]) throw ERRORS.account()
    return found.rows[0]
  }

  async ensure(
    organizationId: string,
    token: string | null,
    person: {
      name: string
      phone: string
      address: string | null
      latitude: number | null
      longitude: number | null
    }
  ): Promise<{ id: string; token: string }> {
    const own = token
      ? await this.db.query<Row>(
          `SELECT * FROM delivery_accounts WHERE token = $1 AND organization_id = $2`,
          [token, organizationId]
        )
      : null
    const row = own?.rows[0]
    if (row) {
      // A proved account keeps its proved number: an order for someone else's mobile is still
      // listed here, and proves nothing about that mobile.
      const proved = Boolean(row.verified_at)
      await this.db.query(
        `UPDATE delivery_accounts SET name = $2, phone = $3, address = $4, latitude = $5,
           longitude = $6, last_seen_at = $7
         WHERE id = $1`,
        [
          row.id,
          person.name,
          proved ? row.phone : person.phone,
          person.address ?? row.address ?? null,
          person.latitude ?? row.latitude ?? null,
          person.longitude ?? row.longitude ?? null,
          this.now(),
        ]
      )
      return { id: String(row.id), token: String(row.token) }
    }
    const id = randomUUID()
    const secret = randomBytes(24).toString("hex")
    await this.db.query(
      `INSERT INTO delivery_accounts
         (id, organization_id, token, name, phone, address, latitude, longitude, created_at,
          last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [
        id,
        organizationId,
        secret,
        person.name,
        person.phone,
        person.address,
        person.latitude,
        person.longitude,
        this.now(),
      ]
    )
    return { id, token: secret }
  }

  // The customer's page: who they are here, where their orders go, and their orders, newest
  // first. A proved account lists every order made for its number at this shop.
  async account(slug: string, token: string) {
    const organizationId = await this.shops.shopOf(slug)
    const row = await this.row(organizationId, token)
    const own = await this.db.query<Row>(
      `SELECT * FROM delivery_orders WHERE organization_id = $1 AND account_id = $2
        ORDER BY created_at DESC LIMIT 100`,
      [organizationId, row.id]
    )
    const rows = [...own.rows]
    if (row.verified_at && row.phone_key) {
      const forms = phoneForms(String(row.phone_key))
      const byNumber = await this.db.query<Row>(
        `SELECT * FROM delivery_orders
          WHERE organization_id = $1 AND customer_phone IN (${marks(forms.length, 2)})
          ORDER BY created_at DESC LIMIT 100`,
        [organizationId, ...forms]
      )
      const seen = new Set(rows.map((entry) => String(entry.id)))
      for (const entry of byNumber.rows) {
        if (!seen.has(String(entry.id))) rows.push(entry)
      }
      rows.sort(
        (a, b) => new Date(iso(b.created_at)).getTime() - new Date(iso(a.created_at)).getTime()
      )
    }
    return {
      profile: {
        name: String(row.name),
        phone: String(row.phone),
        verified: Boolean(row.verified_at),
        address: row.address ? String(row.address) : null,
        latitude: numberOrNull(row.latitude),
        longitude: numberOrNull(row.longitude),
      },
      orders: await this.shops.customerViews(organizationId, rows.slice(0, 100)),
      signInOffered: await this.signInOffered(organizationId),
    }
  }

  // The customer changes their name or where their orders go.
  async update(
    slug: string,
    token: string,
    patch: {
      name?: string
      address?: string | null
      latitude?: number | null
      longitude?: number | null
    }
  ) {
    const organizationId = await this.shops.shopOf(slug)
    const row = await this.row(organizationId, token)
    await this.db.query(
      `UPDATE delivery_accounts SET name = $2, address = $3, latitude = $4, longitude = $5,
         last_seen_at = $6
       WHERE id = $1`,
      [
        row.id,
        patch.name ?? row.name,
        patch.address === undefined ? (row.address ?? null) : patch.address,
        patch.latitude === undefined ? (row.latitude ?? null) : patch.latitude,
        patch.longitude === undefined ? (row.longitude ?? null) : patch.longitude,
        this.now(),
      ]
    )
    return this.account(slug, token)
  }

  // ---- signing in by phone ----

  private async signInOffered(organizationId: string): Promise<boolean> {
    if (!this.codeSender) return false
    return this.codeSender.ready(organizationId).catch(() => false)
  }

  async offered(slug: string): Promise<boolean> {
    return this.signInOffered(await this.shops.shopOf(slug))
  }

  // Whether this shop has ever seen the number: an order or an account. A code is only sent to
  // a number it knows, so the page cannot be used to message strangers.
  private async known(organizationId: string, key: string): Promise<boolean> {
    const forms = phoneForms(key)
    const [ordered, accounts] = await Promise.all([
      this.db.query<Row>(
        `SELECT id FROM delivery_orders
          WHERE organization_id = $1 AND customer_phone IN (${marks(forms.length, 2)}) LIMIT 1`,
        [organizationId, ...forms]
      ),
      this.db.query<Row>(
        `SELECT id FROM delivery_accounts
          WHERE organization_id = $1 AND (phone_key = $2 OR phone IN (${marks(forms.length, 3)}))
          LIMIT 1`,
        [organizationId, key, ...forms]
      ),
    ])
    return ordered.rows.length + accounts.rows.length > 0
  }

  // Sends a code to the number, if this shop knows it. The answer is the same either way, so
  // the page does not tell anyone whose numbers have ordered here.
  async startSignIn(
    slug: string,
    phone: string
  ): Promise<{ sent: true; expiresInMinutes: number }> {
    const organizationId = await this.shops.shopOf(slug)
    const key = toWhatsAppNumber(phone)
    if (!key) throw ERRORS.phone()
    const sender = this.codeSender
    if (!sender || !(await this.signInOffered(organizationId))) throw ERRORS.unavailable()
    const answer = { sent: true as const, expiresInMinutes: CODE_LIFE_MS / 60_000 }
    const nowMs = this.now().getTime()
    const recent = await this.db.query<Row>(
      `SELECT phone_key, created_at FROM delivery_sign_in_codes
        WHERE organization_id = $1 AND created_at > $2`,
      [organizationId, new Date(nowMs - 24 * 60 * 60_000)]
    )
    const mine = recent.rows
      .filter((row) => String(row.phone_key) === key)
      .map((row) => new Date(iso(row.created_at)).getTime())
    if (mine.some((at) => nowMs - at < CODE_GAP_MS)) throw ERRORS.wait()
    if (mine.filter((at) => nowMs - at < 60 * 60_000).length >= CODES_PER_HOUR) throw ERRORS.wait()
    if (recent.rows.length >= CODES_PER_DAY_PER_SHOP) throw ERRORS.unavailable()
    const known = await this.known(organizationId, key)
    const id = randomUUID()
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0")
    // Every request is written down, for a number the shop knows or not, so the "wait a minute"
    // answer is the same for both. An unknown number's row holds a code nobody was sent.
    await this.db.query(
      `INSERT INTO delivery_sign_in_codes
         (id, organization_id, phone_key, code_hash, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        organizationId,
        key,
        hashCode(id, known ? code : randomUUID()),
        new Date(nowMs + CODE_LIFE_MS),
        this.now(),
      ]
    )
    // Not waited for: the answer takes as long whether a message went out or not.
    if (known) {
      void sender.send(organizationId, key, code).catch((error: unknown) => {
        console.error("delivery.sign_in_code_failed", error)
      })
    }
    return answer
  }

  // The code typed back. Right: the browser gets a proved account for that number -- its own
  // account if it already has one for the number, the number's proved account if there is
  // one, or a new one.
  async finishSignIn(
    slug: string,
    input: { phone: string; code: string; accountToken?: string | null }
  ): Promise<{ accountToken: string }> {
    const organizationId = await this.shops.shopOf(slug)
    const key = toWhatsAppNumber(input.phone)
    if (!key) throw ERRORS.phone()
    const codes = await this.db.query<Row>(
      `SELECT * FROM delivery_sign_in_codes
        WHERE organization_id = $1 AND phone_key = $2 AND used_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [organizationId, key]
    )
    const sent = codes.rows[0]
    if (!sent || new Date(iso(sent.expires_at)).getTime() < this.now().getTime()) {
      throw ERRORS.wrong()
    }
    // The try is counted before the code is looked at, in one statement: many guesses sent at
    // once cannot all slip under the limit.
    const counted = await this.db.query(
      `UPDATE delivery_sign_in_codes SET attempts = attempts + 1
        WHERE id = $1 AND attempts < $2 RETURNING id`,
      [sent.id, CODE_TRIES]
    )
    if (counted.rows.length === 0) throw ERRORS.wrong()
    const given = Buffer.from(hashCode(String(sent.id), input.code.trim()))
    const kept = Buffer.from(String(sent.code_hash))
    if (given.length !== kept.length || !timingSafeEqual(given, kept)) throw ERRORS.wrong()
    await this.db.query(`UPDATE delivery_sign_in_codes SET used_at = $2 WHERE id = $1`, [
      sent.id,
      this.now(),
    ])

    // This browser's own account, when it is for the same number: it becomes the proved one.
    if (input.accountToken) {
      const own = await this.db.query<Row>(
        `SELECT id, token, phone FROM delivery_accounts WHERE token = $1 AND organization_id = $2`,
        [input.accountToken, organizationId]
      )
      const row = own.rows[0]
      if (row && row.phone && toWhatsAppNumber(String(row.phone)) === key) {
        await this.db.query(
          `UPDATE delivery_accounts SET phone_key = $2, verified_at = $3, last_seen_at = $3
            WHERE id = $1`,
          [row.id, key, this.now()]
        )
        return { accountToken: String(row.token) }
      }
    }
    const proved = await this.db.query<Row>(
      `SELECT id, token FROM delivery_accounts
        WHERE organization_id = $1 AND phone_key = $2 AND verified_at IS NOT NULL
        ORDER BY created_at LIMIT 1`,
      [organizationId, key]
    )
    if (proved.rows[0]) {
      await this.db.query(`UPDATE delivery_accounts SET last_seen_at = $2 WHERE id = $1`, [
        proved.rows[0].id,
        this.now(),
      ])
      return { accountToken: String(proved.rows[0].token) }
    }
    // A new proved account, named and placed as the number's latest order has it.
    const forms = phoneForms(key)
    const latest = await this.db.query<Row>(
      `SELECT customer_name, customer_phone, address, latitude, longitude FROM delivery_orders
        WHERE organization_id = $1 AND customer_phone IN (${marks(forms.length, 2)})
        ORDER BY created_at DESC LIMIT 1`,
      [organizationId, ...forms]
    )
    const id = randomUUID()
    const secret = randomBytes(24).toString("hex")
    await this.db.query(
      `INSERT INTO delivery_accounts
         (id, organization_id, token, name, phone, phone_key, verified_at, address, latitude,
          longitude, created_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $7, $7)`,
      [
        id,
        organizationId,
        secret,
        String(latest.rows[0]?.customer_name ?? `+${key}`),
        String(latest.rows[0]?.customer_phone ?? `+${key}`),
        key,
        this.now(),
        latest.rows[0]?.address ?? null,
        latest.rows[0]?.latitude ?? null,
        latest.rows[0]?.longitude ?? null,
      ]
    )
    return { accountToken: secret }
  }
}
