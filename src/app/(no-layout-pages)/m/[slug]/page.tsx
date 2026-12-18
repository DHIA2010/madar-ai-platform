import type { Metadata } from "next"

import { PublicMenuView } from "@/features/menu"
import { menuPagePreview } from "@/features/menu/services/link-preview"

export const dynamic = "force-dynamic"

type Props = { params: Promise<{ slug: string }> }

// The menu's link shows the business's own name and picture wherever it is shared.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  return menuPagePreview(decodeURIComponent(slug))
}

export default async function Page({ params }: Props) {
  const { slug } = await params
  return <PublicMenuView slug={decodeURIComponent(slug)} />
}
