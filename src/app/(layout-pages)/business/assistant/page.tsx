import { redirect } from "next/navigation"

import { ROUTES } from "@/constants/routes"

// One platform: the assistant's page lives with the chats under «محادثات واتساب»; this address
// forwards there like the inbox's and the flows' do.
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
  redirect(text ? `${ROUTES.whatsappAssistant}?${text}` : ROUTES.whatsappAssistant)
}
