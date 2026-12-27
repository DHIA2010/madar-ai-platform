import { Suspense } from "react"

import { StoreChatFlowEditorPage } from "@/features/business"

// The builder, for the flow with this id.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <StoreChatFlowEditorPage id={id} />
    </Suspense>
  )
}
