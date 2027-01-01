// What a link to a business's booking pages looks like when it is pasted in a chat (WhatsApp
// shows the page's title and picture): the business's own name and logo, never Madar's. Asked
// from the server while the page is being answered; a slow or failed answer leaves the plain
// title and no picture.

import type { Metadata } from "next"

import { ROUTES } from "@/constants/routes"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

const SEPARATOR = String.fromCharCode(47)
const ANSWER_WITHIN_MS = 2500

async function ask<T>(...parts: string[]): Promise<T | null> {
  try {
    const target = ["", "v1", "public", "booking", ...parts.map(encodeURIComponent)].join(SEPARATOR)
    const response = await fetch(new URL(target, getClientEnvironment().API_BASE_URL), {
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      cache: "no-store",
    })
    return response.ok ? ((await response.json()) as T) : null
  } catch {
    return null
  }
}

interface PageLook {
  seoTitle?: string | null
  seoDescription?: string | null
  address?: string | null
  phone?: string | null
  mapUrl?: string | null
  accentColor?: string | null
  name: string
  logoUrl: string | null
  coverUrl: string | null
  tagline: string | null
  description: string | null
}

// The same shape with or without a picture: stating both blocks here is what keeps Madar's own
// title and logo (the site's defaults) off the link.
export function plainPreview(title: string, description: string, image?: string | null): Metadata {
  return {
    title: { absolute: title },
    description,
    openGraph: {
      type: "website",
      siteName: title,
      title,
      description,
      images: image ? [{ url: image }] : [],
    },
    twitter: { card: "summary", title, description, images: image ? [image] : [] },
  }
}

// A business's name, logo and colour, for the manifest that lets its booking page be saved to a
// phone's home screen.
export async function bookingPageLook(slug: string) {
  return ask<PageLook>("pages", slug)
}

// The booking page itself and the customer's "my bookings" on it.
export async function bookingPagePreview(
  slug: string,
  fallback: { title: string; description: string }
): Promise<Metadata> {
  const page = await ask<PageLook>("pages", slug)
  // Saved to a phone's home screen, the page opens as the business's own app.
  const manifest = `${ROUTES.publicBookingPage(encodeURIComponent(slug))}/manifest.webmanifest`
  if (!page) return { ...plainPreview(fallback.title, fallback.description), manifest }
  return {
    ...plainPreview(
      page.seoTitle || page.name || fallback.title,
      page.seoDescription || page.tagline || page.description || fallback.description,
      page.logoUrl || page.coverUrl
    ),
    manifest,
    appleWebApp: { capable: true, title: page.name || fallback.title },
  }
}

// One customer's booking: the business's name and logo only -- nothing about the booking.
export async function bookingLinkPreview(
  token: string,
  fallback: { title: string; description: string }
): Promise<Metadata> {
  const booking = await ask<{ business: { name: string; slug: string | null } }>("manage", token)
  if (!booking) return plainPreview(fallback.title, fallback.description)
  const page = booking.business.slug ? await ask<PageLook>("pages", booking.business.slug) : null
  return plainPreview(
    booking.business.name || fallback.title,
    fallback.description,
    page?.logoUrl || page?.coverUrl
  )
}

// A gift card's link: the business's name and logo, and who the gift is from -- never the amount
// or the code, which only the opened page shows.
export async function giftLinkPreview(
  token: string,
  fallback: { title: string; description: string }
): Promise<Metadata> {
  const gift = await ask<{
    business: { name: string; logoUrl: string | null }
    purchaserName: string | null
  }>("gifts", token)
  if (!gift) return plainPreview(fallback.title, fallback.description)
  return plainPreview(
    gift.business.name ? `${fallback.title} | ${gift.business.name}` : fallback.title,
    gift.purchaserName
      ? `هدية لك من ${gift.purchaserName}. افتحها لترى التفاصيل.`
      : fallback.description,
    gift.business.logoUrl
  )
}
