import { Suspense } from "react"

import { BusinessAutomationEditorPage } from "@/features/business"

// The builder, for the automation with this id.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <BusinessAutomationEditorPage id={id} />
    </Suspense>
  )
}
