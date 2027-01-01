import type { Metadata } from "next"

import { PublicBookingPageView } from "@/features/booking"
import { bookingPageLook, bookingPagePreview } from "@/features/booking/services/link-preview"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

// The page's link shows the business's own name and logo wherever it is shared.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  return bookingPagePreview(decodeURIComponent(slug), {
    title: "احجز موعدك",
    description: "احجز موعدك في دقيقة.",
  })
}

export default async function Page({ params }: Props) {
  const { slug } = await params
  const name = decodeURIComponent(slug)
  // What search engines read off the page without running it: the business as structured data.
  const look = await bookingPageLook(name)
  const data = look
    ? {
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        name: look.name,
        description: look.seoDescription || look.tagline || look.description || undefined,
        image: look.logoUrl || look.coverUrl || undefined,
        telephone: look.phone || undefined,
        address: look.address || undefined,
        hasMap: look.mapUrl || undefined,
      }
    : null
  return (
    <>
      {data ? (
        <script
          type="application/ld+json"
          // Text only: "<" is escaped so the data can never end the script early.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
        />
      ) : null}
      <PublicBookingPageView slug={name} />
    </>
  )
}
