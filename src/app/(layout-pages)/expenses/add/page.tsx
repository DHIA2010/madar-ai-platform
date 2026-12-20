import { Suspense } from "react"

import { ExpenseFormPage } from "@/features/expenses"

// The form reads ?repeat= (the recurring page's own button opens it that way).
export default function Page() {
  return (
    <Suspense>
      <ExpenseFormPage />
    </Suspense>
  )
}
