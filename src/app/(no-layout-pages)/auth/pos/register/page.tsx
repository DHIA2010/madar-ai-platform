import type { Metadata } from "next"

import BasicRegisterPage from "../../basic/register/BasicRegisterPage"

import { SignUpFunnelTagManager } from "@/features/marketing-site/components/sign-up-funnel-tag-manager"

// Madar POS's own sign-up page: the account it opens is in the POS portal, with the cashier and
// what comes with it already on trial (the door is read from this address, see
// hooks/use-portal-door).
export const metadata: Metadata = { title: { absolute: "إنشاء حساب | مدار لنقاط البيع" } }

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
