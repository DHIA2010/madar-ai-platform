import type { Metadata } from "next"

import BasicRegisterPage from "../../basic/register/BasicRegisterPage"

import { SignUpFunnelTagManager } from "@/features/marketing-site/components/sign-up-funnel-tag-manager"

// Madar Booking's own sign-up page: the account it opens is in the Booking portal, with the
// booking features already on trial (the door is read from this address, see
// hooks/use-portal-door).
export const metadata: Metadata = { title: { absolute: "إنشاء حساب | مدار للحجوزات" } }

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  return (
    <>
      <SignUpFunnelTagManager searchParams={await searchParams} />
      <BasicRegisterPage />
    </>
  )
}
