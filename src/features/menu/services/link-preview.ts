// What a link to a business's menu looks like when it is pasted in a chat (WhatsApp shows the
// page's title and picture): the business's own name and logo, never Madar's. Asked from the
// server while the page is being answered; a slow or failed answer leaves the plain title.

import type { Metadata } from "next"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

const SEPARATOR = String.fromCharCode(47)
const ANSWER_WITHIN_MS = 2500

// The same shape with or without a picture: stating both blocks here is what keeps Madar's own
// title and logo (the site's defaults) off the link.
function plainPreview(title: string, description: string, image?: string | null): Metadata {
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

export async function menuPagePreview(slug: string): Promise<Metadata> {
  const fallback = { title: "المنيو", description: "تصفّح المنيو واطلب من جوالك." }
  try {
    const target = ["", "v1", "public", "menu", "pages", encodeURIComponent(slug), "look"].join(
      SEPARATOR
    )
    const response = await fetch(new URL(target, getClientEnvironment().API_BASE_URL), {
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      cache: "no-store",
    })
    if (!response.ok) return plainPreview(fallback.title, fallback.description)
    const look = (await response.json()) as {
      name: string
      tagline: string | null
      logoUrl: string | null
      coverUrl: string | null
    }
    return plainPreview(
      look.name ? `منيو ${look.name}` : fallback.title,
      look.tagline || fallback.description,
      look.logoUrl || look.coverUrl
    )
  } catch {
    return plainPreview(fallback.title, fallback.description)
  }
}
