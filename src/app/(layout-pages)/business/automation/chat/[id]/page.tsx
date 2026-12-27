import { redirect } from "next/navigation"

import { ROUTES } from "@/constants/routes"

// One platform: the flows live under «محادثات واتساب» (an old link still opens).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(ROUTES.whatsappChatFlowEdit(id))
}
