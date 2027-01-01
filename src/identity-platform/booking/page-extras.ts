import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// What a booking page carries besides its look: the wording search engines show for it, and the
// advertising pixels that report its visits and bookings to the business's own ad accounts.
// A pixel id is only ever an id in that platform's own shape -- it is written into the page's
// scripts, so nothing else is accepted.

type Row = Record<string, unknown>

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
const PIXEL_SHAPES = {
  meta: /^\d{8,20}$/,
  snap: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  tiktok: /^[A-Z0-9]{10,30}$/,
  ga: /^G-[A-Z0-9]{4,16}$/,
  gtm: /^GTM-[A-Z0-9]{4,12}$/,
} as const
export type PixelName = keyof typeof PIXEL_SHAPES
export type BookingPixels = Record<PixelName, string | null>

export interface BookingPageExtrasView {
  seoTitle: string | null
  seoDescription: string | null
  pixels: BookingPixels
  // How findable the page is, out of 100, and what is still missing.
  score: number
  missing: string[]
}

export class BookingPageExtras {
  constructor(private readonly db: PostgresDatabase) {}

  private pixels(row: Row | null): BookingPixels {
    const one = (name: PixelName) => {
      const value = text(row?.[`pixel_${name}`])
      return value && PIXEL_SHAPES[name].test(value) ? value : null
    }
    return {
      meta: one("meta"),
      snap: one("snap"),
      tiktok: one("tiktok"),
      ga: one("ga"),
      gtm: one("gtm"),
    }
  }

  private async view(
    row: Row | null,
    organizationId: string | null
  ): Promise<BookingPageExtrasView> {
    const services = organizationId
      ? await this.db.query<Row>(
          `SELECT description FROM booking_services
            WHERE organization_id = $1 AND deleted_at IS NULL AND is_active = true`,
          [organizationId]
        )
      : { rows: [] as Row[] }
    const description = text(row?.seo_description) ?? text(row?.description)
    // Each thing a search engine reads off the page, and whether it is there.
    const checks: Array<[string, boolean]> = [
      ["name", Boolean(text(row?.display_name))],
      ["description", (description?.length ?? 0) >= 50],
      ["logo", Boolean(text(row?.logo_url))],
      ["cover", Boolean(text(row?.cover_url))],
      ["address", Boolean(text(row?.address))],
      ["phone", Boolean(text(row?.phone))],
      ["map", Boolean(text(row?.map_url))],
      [
        "services",
        services.rows.length > 0 && services.rows.every((service) => text(service.description)),
      ],
    ]
    return {
      seoTitle: text(row?.seo_title),
      seoDescription: text(row?.seo_description),
      pixels: this.pixels(row),
      score: Math.round((checks.filter(([, ok]) => ok).length / checks.length) * 100),
      missing: checks.filter(([, ok]) => !ok).map(([name]) => name),
    }
  }

  async get(organizationId: string): Promise<BookingPageExtrasView> {
    const result = await this.db.query<Row>(
      `SELECT * FROM booking_settings WHERE organization_id = $1`,
      [organizationId]
    )
    return this.view(result.rows[0] ?? null, organizationId)
  }

  async save(
    organizationId: string,
    input: {
      seoTitle?: string | null
      seoDescription?: string | null
      pixels: Partial<Record<PixelName, string | null>>
    }
  ): Promise<BookingPageExtrasView> {
    const values = {} as BookingPixels
    for (const name of Object.keys(PIXEL_SHAPES) as PixelName[]) {
      const value = text(input.pixels[name])
      if (value && !PIXEL_SHAPES[name].test(value)) {
        throw new IdentityError(
          "BOOKING_PIXEL_INVALID",
          422,
          "business",
          `That is not a ${name} id.`,
          { pixel: name }
        )
      }
      values[name] = value
    }
    await this.db.query(
      `UPDATE booking_settings
          SET seo_title = $2, seo_description = $3, pixel_meta = $4, pixel_snap = $5,
              pixel_tiktok = $6, pixel_ga = $7, pixel_gtm = $8
        WHERE organization_id = $1`,
      [
        organizationId,
        text(input.seoTitle)?.slice(0, 70) ?? null,
        text(input.seoDescription)?.slice(0, 200) ?? null,
        values.meta,
        values.snap,
        values.tiktok,
        values.ga,
        values.gtm,
      ]
    )
    return this.get(organizationId)
  }

  // For the public page: its search wording and its pixels (ids are public by nature -- they
  // are in the page's own scripts).
  async publicFor(slug: string) {
    const result = await this.db.query<Row>(`SELECT * FROM booking_settings WHERE slug = $1`, [
      slug.trim().toLowerCase(),
    ])
    const row = result.rows[0] ?? null
    return {
      seoTitle: text(row?.seo_title),
      seoDescription: text(row?.seo_description),
      pixels: this.pixels(row),
    }
  }
}
