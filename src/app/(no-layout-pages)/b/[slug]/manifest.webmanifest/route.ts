import { ROUTES } from "@/constants/routes"

import { bookingPageLook } from "@/features/booking/services/link-preview"

// What a phone reads when a customer saves a business's booking page to their home screen: the
// business's own name, colour and logo, and that it opens on its own like an app. This is the
// business's "app" for its customers, with nothing to publish in an app store.
export const dynamic = "force-dynamic"

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const slug = decodeURIComponent((await context.params).slug)
  const look = await bookingPageLook(slug)
  const home = `${ROUTES.publicBookingPage(encodeURIComponent(slug))}/`
  const name = look?.name || "احجز موعدك"
  const logo = look?.logoUrl ?? null
  return Response.json(
    {
      id: home,
      name,
      short_name: name.slice(0, 24),
      description: look?.tagline ?? undefined,
      start_url: home,
      scope: home,
      display: "standalone",
      dir: "rtl",
      lang: "ar",
      background_color: "#ffffff",
      theme_color: look?.accentColor ?? "#0b46b8",
      icons: logo
        ? [
            { src: logo, sizes: "192x192", purpose: "any" },
            { src: logo, sizes: "512x512", purpose: "any" },
          ]
        : [],
    },
    { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } }
  )
}
