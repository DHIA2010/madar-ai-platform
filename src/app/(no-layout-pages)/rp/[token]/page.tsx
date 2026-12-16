import type { Metadata } from "next"

import { PublicRepairApprovalPage } from "@/features/repair"

export const metadata: Metadata = {
  title: { absolute: "سعر إصلاح جهازك" },
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

// A repair customer's link to the repair price: approve or decline it, no sign-in, never indexed.
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <PublicRepairApprovalPage token={decodeURIComponent(token)} />
}
