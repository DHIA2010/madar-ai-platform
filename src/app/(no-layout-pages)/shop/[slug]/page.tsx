import type { Metadata } from "next"

import { PublicShopView } from "@/features/delivery"
import { shopPagePreview } from "@/features/delivery/services/link-preview"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

// The shop's link shows the shop's own name and logo wherever it is shared.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  return shopPagePreview(decodeURIComponent(slug))
}

export default async function Page({ params }: Props) {
  const { slug } = await params
  return <PublicShopView slug={decodeURIComponent(slug)} />
}
