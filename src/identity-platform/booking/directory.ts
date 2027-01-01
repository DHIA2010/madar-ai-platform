import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// «احجز مع مدار»: Madar's public directory of the businesses that take bookings through Madar
// Booking, by city and kind, each opening its own booking page. A business asks to be listed
// from its booking settings; it shows only after Madar's staff approve it, and only while its
// booking page is open. Nothing about a business is shown that its own booking page does not
// already show.

type Row = Record<string, unknown>

export const DIRECTORY_CATEGORIES = ["salon", "barber", "clinic", "spa", "sports", "other"] as const
export type DirectoryCategory = (typeof DIRECTORY_CATEGORIES)[number]
type DirectoryStatus = "pending" | "approved" | "rejected"

const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
const category = (value: unknown): DirectoryCategory =>
  DIRECTORY_CATEGORIES.includes(value as DirectoryCategory) ? (value as DirectoryCategory) : "other"
const state = (value: unknown): DirectoryStatus | null =>
  value === "pending" || value === "approved" || value === "rejected" ? value : null

export interface DirectoryListing {
  listed: boolean
  status: DirectoryStatus | null
  city: string | null
  category: DirectoryCategory
  // Whether the booking page is open with an address: a closed page is never shown.
  pageOpen: boolean
}

export interface DirectoryEntry {
  slug: string
  name: string
  tagline: string | null
  logoUrl: string | null
  coverUrl: string | null
  accentColor: string | null
  city: string
  category: DirectoryCategory
}

export class BookingDirectory {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  private async row(organizationId: string): Promise<Row | null> {
    const result = await this.db.query<Row>(
      `SELECT slug, online_enabled, directory_listed, directory_status, directory_city,
              directory_category
         FROM booking_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return result.rows[0] ?? null
  }

  private view(row: Row | null): DirectoryListing {
    return {
      listed: Boolean(row?.directory_listed),
      status: state(row?.directory_status),
      city: text(row?.directory_city),
      category: category(row?.directory_category),
      pageOpen: Boolean(row?.online_enabled) && Boolean(text(row?.slug)),
    }
  }

  async listing(organizationId: string): Promise<DirectoryListing> {
    return this.view(await this.row(organizationId))
  }

  // The business asks to be listed (or leaves). Asking needs an open booking page and a city.
  // A business already approved stays approved when it only changes its city or kind.
  async save(
    organizationId: string,
    input: { listed: boolean; city?: string | null; category: DirectoryCategory }
  ): Promise<DirectoryListing> {
    const current = this.view(await this.row(organizationId))
    const city = text(input.city)?.slice(0, 60) ?? null
    if (input.listed && !current.pageOpen) {
      throw refuse("BOOKING_DIRECTORY_PAGE_CLOSED", "Open the booking page first.", 422)
    }
    if (input.listed && !city) {
      throw refuse("BOOKING_DIRECTORY_CITY", "Write the city.", 422)
    }
    const status: DirectoryStatus | null = !input.listed
      ? null
      : current.status === "approved"
        ? "approved"
        : "pending"
    await this.db.query(
      `UPDATE booking_settings
          SET directory_listed = $2, directory_status = $3, directory_city = $4,
              directory_category = $5, directory_requested_at = $6
        WHERE organization_id = $1`,
      [
        organizationId,
        input.listed,
        status,
        city,
        category(input.category),
        input.listed ? this.now().toISOString() : null,
      ]
    )
    return this.listing(organizationId)
  }

  // The public directory: approved businesses whose booking page is open.
  async entries(
    filters: { city?: string | null; category?: string | null; search?: string | null } = {}
  ): Promise<{ items: DirectoryEntry[]; cities: string[] }> {
    const result = await this.db.query<Row>(
      `SELECT s.slug, s.display_name, s.tagline, s.logo_url, s.cover_url, s.accent_color,
              s.directory_city, s.directory_category, o.name, o.logo_url AS organization_logo
         FROM booking_settings s
         JOIN organizations o ON o.id = s.organization_id
        WHERE s.directory_listed = true AND s.directory_status = 'approved'
          AND s.online_enabled = true AND s.slug IS NOT NULL
        ORDER BY s.directory_requested_at DESC`
    )
    const all: DirectoryEntry[] = result.rows
      .map((row) => ({
        slug: String(row.slug),
        name: text(row.display_name) ?? String(row.name ?? ""),
        tagline: text(row.tagline),
        logoUrl: text(row.logo_url) ?? text(row.organization_logo),
        coverUrl: text(row.cover_url),
        accentColor: text(row.accent_color),
        city: text(row.directory_city) ?? "",
        category: category(row.directory_category),
      }))
      .filter((entry) => entry.city)
    const city = text(filters.city)
    const kind = text(filters.category)
    const needle = text(filters.search)?.toLowerCase()
    return {
      cities: [...new Set(all.map((entry) => entry.city))].sort((a, b) => a.localeCompare(b, "ar")),
      items: all.filter(
        (entry) =>
          (!city || entry.city === city) &&
          (!kind || entry.category === kind) &&
          (!needle ||
            entry.name.toLowerCase().includes(needle) ||
            (entry.tagline ?? "").toLowerCase().includes(needle))
      ),
    }
  }

  // For Madar's staff: everyone who asked, the ones still waiting first.
  async requests() {
    const result = await this.db.query<Row>(
      `SELECT s.organization_id, s.slug, s.display_name, s.online_enabled, s.directory_status,
              s.directory_city, s.directory_category, s.directory_requested_at, o.name
         FROM booking_settings s
         JOIN organizations o ON o.id = s.organization_id
        WHERE s.directory_listed = true
        ORDER BY s.directory_requested_at DESC`
    )
    const items = result.rows.map((row) => ({
      organizationId: String(row.organization_id),
      name: text(row.display_name) ?? String(row.name ?? ""),
      slug: text(row.slug),
      pageOpen: Boolean(row.online_enabled) && Boolean(text(row.slug)),
      status: state(row.directory_status) ?? "pending",
      city: text(row.directory_city),
      category: category(row.directory_category),
      requestedAt: row.directory_requested_at
        ? new Date(String(row.directory_requested_at)).toISOString()
        : null,
    }))
    const order = { pending: 0, approved: 1, rejected: 2 }
    return { items: items.sort((a, b) => order[a.status] - order[b.status]) }
  }

  // Madar's answer to a business that asked.
  async decide(organizationId: string, approve: boolean) {
    const row = await this.row(organizationId)
    if (!row || !row.directory_listed) {
      throw refuse("BOOKING_DIRECTORY_NOT_ASKED", "That business did not ask to be listed.", 404)
    }
    await this.db.query(
      `UPDATE booking_settings SET directory_status = $2 WHERE organization_id = $1`,
      [organizationId, approve ? "approved" : "rejected"]
    )
    return this.requests()
  }
}
