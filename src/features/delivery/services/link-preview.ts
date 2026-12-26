// What a link to a shop's page looks like when it is pasted in a chat (WhatsApp shows the
// page's title and picture): the shop's own name and logo, never Madar's. Asked from the server
// while the page is being answered; a slow or failed answer leaves the plain title.

import type { Metadata } from "next"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

const SEPARATOR = String.fromCharCode(47)
const ANSWER_WITHIN_MS = 2500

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

export async function shopPagePreview(slug: string): Promise<Metadata> {
  const fallback = {
    title: "اطلب أونلاين",
    description: "تصفّح المنتجات واطلب للتوصيل أو الاستلام.",
  }
  try {
    const target = ["", "v1", "public", "shop", "pages", encodeURIComponent(slug), "look"].join(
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
    }
    return plainPreview(
      look.name ? `${look.name} | اطلب أونلاين` : fallback.title,
      look.tagline || fallback.description,
      look.logoUrl
    )
  } catch {
    return plainPreview(fallback.title, fallback.description)
  }
}
