import { Suspense } from "react"

import { BusinessChatFlowEditorPage } from "@/features/business"

// The builder, for the conversation flow with this id.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <BusinessChatFlowEditorPage id={id} />
    </Suspense>
  )
}
