import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { PlatformSettingsRepository } from "../platform-settings/types"

// Apple Pay on a booking's online payment, through the business's own Moyasar account.
//
// Apple shows its button only on a website it has verified for the business taking the money.
// Every booking page lives on Madar's website, and one website cannot be verified for many
// Moyasar accounts, so each business pays on an address of its own: its page address in front of
// the booking-sites domain set in Madar Admin (lamsa.madar.my). The business adds that address
// in its Moyasar dashboard, downloads the verification file Moyasar gives it and saves it here;
// Madar serves the file at that address, and the business presses "validate" in Moyasar.
//
// While the customer pays, Apple asks the website to prove itself: the form sends Apple's
// address here, and Moyasar answers for the business (its "web registration" -- the business
// needs no Apple developer account).

type Row = Record<string, unknown>

const MOYASAR_INITIATE = "https://api.moyasar.com/v1/applepay/initiate"
export const APPLE_PAY_FILE_PATH = "/.well-known/apple-developer-merchantid-domain-association"
// Names that are, or may become, Madar's own addresses: never a business's.
const RESERVED = new Set([
  "www",
  "ww",
  "app",
  "api",
  "api-stage",
  "admin",
  "mail",
  "smtp",
  "ftp",
  "cdn",
  "static",
  "assets",
  "stage",
  "staging",
  "dev",
  "test",
  "blog",
  "help",
  "support",
  "status",
  "docs",
  "madar",
  "booking",
  "pos",
  "business",
  "shop",
  "pay",
])
const MAX_FILE_LENGTH = 32_000
const ANSWER_WITHIN_MS = 8000

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
const home = () =>
  (process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "https://app.madar.my").replace(
    /\/+$/,
    ""
  )

export interface ApplePayStatus {
  // Whether Madar offers it at all, and to this business (it needs a page address).
  available: boolean
  // The business's own address, to register in Moyasar.
  host: string | null
  fileSet: boolean
  enabled: boolean
  // Switched on for an address the page no longer has: it must be registered again.
  moved: boolean
}

export class BookingApplePay {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly platform: Pick<PlatformSettingsRepository, "get">,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  // The domain businesses' own addresses sit under; empty while Madar does not offer them.
  async domain(): Promise<string> {
    return (await this.platform.get()).bookingSitesDomain.trim().toLowerCase()
  }

  private hostFor(domain: string, slug: string | null): string | null {
    if (!domain || !slug || RESERVED.has(slug)) return null
    return `${slug}.${domain}`
  }

  // Whether a browser origin is one of the businesses' own addresses (the API answers them).
  async isBookingSite(origin: string | undefined): Promise<boolean> {
    if (!origin) return false
    const domain = await this.domain()
    if (!domain) return false
    try {
      const url = new URL(origin)
      const label = url.hostname.slice(0, -(domain.length + 1))
      return (
        url.protocol === "https:" &&
        url.hostname.endsWith(`.${domain}`) &&
        /^[a-z0-9][a-z0-9-]*$/.test(label) &&
        !RESERVED.has(label)
      )
    } catch {
      return false
    }
  }

  private async row(organizationId: string): Promise<Row | null> {
    const result = await this.db.query<Row>(
      `SELECT slug, display_name, moyasar_publishable_key, apple_pay_enabled, apple_pay_file,
              apple_pay_host
         FROM booking_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return result.rows[0] ?? null
  }

  private view(domain: string, row: Row | null): ApplePayStatus {
    const host = this.hostFor(domain, text(row?.slug))
    const on = Boolean(row?.apple_pay_enabled)
    const moved = on && text(row?.apple_pay_host) !== host
    return {
      available: Boolean(host),
      host,
      fileSet: Boolean(text(row?.apple_pay_file)),
      enabled: on && !moved && Boolean(host),
      moved,
    }
  }

  async status(organizationId: string): Promise<ApplePayStatus> {
    return this.view(await this.domain(), await this.row(organizationId))
  }

  // Saves the verification file and the switch. `file` left out keeps the one saved; null
  // removes it, which also switches Apple Pay off.
  async save(
    organizationId: string,
    input: { file?: string | null; enabled: boolean }
  ): Promise<ApplePayStatus> {
    const domain = await this.domain()
    const row = await this.row(organizationId)
    const host = this.hostFor(domain, text(row?.slug))
    if (!host) {
      throw refuse("BOOKING_APPLE_PAY_UNAVAILABLE", "Apple Pay needs a page address first.")
    }
    const file = input.file === undefined ? text(row?.apple_pay_file) : text(input.file)
    if (file && file.length > MAX_FILE_LENGTH) {
      throw refuse(
        "BOOKING_APPLE_PAY_FILE_INVALID",
        "That is not Moyasar's verification file.",
        422
      )
    }
    if (input.enabled && !file) {
      throw refuse("BOOKING_APPLE_PAY_FILE_MISSING", "Add Moyasar's verification file first.", 422)
    }
    if (input.enabled && !text(row?.moyasar_publishable_key)) {
      throw refuse("BOOKING_PAYMENT_NOT_SET_UP", "Add the Moyasar keys first.", 422)
    }
    const enabled = input.enabled && Boolean(file)
    await this.db.query(
      `UPDATE booking_settings SET apple_pay_file = $2 WHERE organization_id = $1`,
      [organizationId, file]
    )
    // Customers on Apple devices are sent to this address to pay: it is switched on only once
    // the file is really answered there.
    if (enabled && !(await this.check(organizationId)).reachable) {
      throw refuse(
        "BOOKING_APPLE_PAY_FILE_UNREACHABLE",
        "The verification file is not answered at the address yet.",
        422
      )
    }
    await this.db.query(
      `UPDATE booking_settings
          SET apple_pay_file = $2, apple_pay_enabled = $3, apple_pay_host = $4
        WHERE organization_id = $1`,
      [organizationId, file, enabled, enabled ? host : null]
    )
    return this.status(organizationId)
  }

  // Whether the saved file is really answered at the business's address -- what Moyasar and
  // Apple will look for when the business presses "validate".
  async check(organizationId: string): Promise<{ reachable: boolean }> {
    const domain = await this.domain()
    const row = await this.row(organizationId)
    const host = this.hostFor(domain, text(row?.slug))
    const file = text(row?.apple_pay_file)
    if (!host || !file) return { reachable: false }
    try {
      const response = await this.fetchFn(`https://${host}${APPLE_PAY_FILE_PATH}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      })
      return { reachable: response.status === 200 && (await response.text()).trim() === file }
    } catch {
      return { reachable: false }
    }
  }

  // The verification file of the business at an address, for the website to answer with.
  async fileForHost(host: string): Promise<string | null> {
    const domain = await this.domain()
    const name = host.trim().toLowerCase().replace(/:\d+$/, "")
    if (!domain || !name.endsWith(`.${domain}`)) return null
    const slug = name.slice(0, -(domain.length + 1))
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || RESERVED.has(slug)) return null
    const result = await this.db.query<Row>(
      `SELECT apple_pay_file FROM booking_settings WHERE slug = $1`,
      [slug]
    )
    return text(result.rows[0]?.apple_pay_file)
  }

  private async bookingBusiness(token: string): Promise<{ row: Row | null; name: string }> {
    const booking = await this.db.query<Row>(
      `SELECT b.organization_id, o.name FROM bookings b
         JOIN organizations o ON o.id = b.organization_id
        WHERE b.public_token = $1`,
      [token]
    )
    if (!booking.rows[0]) {
      throw new IdentityError("BOOKING_NOT_FOUND", 404, "business", "Booking not found.")
    }
    const row = await this.row(String(booking.rows[0].organization_id))
    return { row, name: text(row?.display_name) ?? String(booking.rows[0].name ?? "") }
  }

  // For the customer's pay step: the address Apple Pay works on, and the address of Madar's own
  // booking pages to go back to afterwards. Null where the business does not take Apple Pay.
  async forBooking(token: string): Promise<{ host: string; home: string } | null> {
    const { row } = await this.bookingBusiness(token)
    const status = this.view(await this.domain(), row)
    return status.enabled && status.host ? { host: status.host, home: home() } : null
  }

  // Apple asks the website to prove itself before it shows the payment sheet: Moyasar answers
  // for the business, and its answer goes back to the form as it is.
  async session(token: string, validationUrl: string): Promise<unknown> {
    const { row, name } = await this.bookingBusiness(token)
    const status = this.view(await this.domain(), row)
    const key = text(row?.moyasar_publishable_key)
    if (!status.enabled || !status.host || !key) {
      throw refuse("BOOKING_APPLE_PAY_UNAVAILABLE", "Apple Pay is not set up.")
    }
    // Only Apple's own servers: this address is passed on, never opened from here.
    let apple: URL
    try {
      apple = new URL(validationUrl)
    } catch {
      throw refuse("BOOKING_APPLE_PAY_INVALID", "That is not Apple's address.", 422)
    }
    if (apple.protocol !== "https:" || !apple.hostname.endsWith(".apple.com")) {
      throw refuse("BOOKING_APPLE_PAY_INVALID", "That is not Apple's address.", 422)
    }
    const response = await this.fetchFn(MOYASAR_INITIATE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        validation_url: apple.toString(),
        display_name: name.slice(0, 64) || status.host,
        domain_name: status.host,
        publishable_api_key: key,
      }),
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    }).catch(() => null)
    const body = (await response?.json().catch(() => null)) as Record<string, unknown> | null
    if (!response || response.status >= 400 || !body) {
      throw refuse(
        "BOOKING_APPLE_PAY_REFUSED",
        String(body?.message ?? "Moyasar did not start Apple Pay.").slice(0, 300),
        422
      )
    }
    return body
  }
}
