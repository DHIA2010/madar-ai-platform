import { redirect } from "next/navigation"

import { ROUTES } from "@/constants/routes"

// One platform: the chats and the flows live under «محادثات واتساب» (an old link still opens).
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") query.set(key, value)
  }
  const text = query.toString()
  redirect(text ? `${ROUTES.whatsappChatFlowNew}?${text}` : ROUTES.whatsappChatFlowNew)
}
