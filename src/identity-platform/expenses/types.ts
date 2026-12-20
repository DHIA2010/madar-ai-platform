// Mirrors the frontend's Expense/ExpenseCategory shapes field-for-field (src/features/expenses),
// same convention as src/identity-platform/procurement/types.ts. Expenses are organization-level
// (tied to a branch/workspace), never linked to a supplier/vendor.

export type ExpensePaymentMethod = "cash" | "bank_transfer" | "card" | "cheque"
export type ExpenseStatus = "active" | "cancelled"

export interface ExpenseCategoryDto {
  id: string
  organizationId: string
  name: string
  createdAt: string
}

export interface ExpenseDto {
  id: string
  organizationId: string
  workspaceId: string
  workspaceName: string
  categoryId: string
  categoryName: string
  name: string
  amount: number
  paymentMethod: ExpensePaymentMethod
  // Whether `amount` already includes VAT ("شامل الضريبة") or excludes it -- a dropdown choice
  // on the form, not a computed tax amount.
  taxInclusive: boolean
  expenseDate: string
  referenceNumber: string
  notes: string
  status: ExpenseStatus
  // The receipt or invoice files (private: read back through /v1/files/private).
  attachmentUrls: string[]
  // Set when a repeating expense added this one.
  recurrenceId: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateExpenseInput {
  workspaceId: string
  categoryId: string
  name: string
  amount: number
  paymentMethod: ExpensePaymentMethod
  taxInclusive: boolean
  expenseDate: string
  referenceNumber: string
  notes: string
}

// How often a repeating expense comes.
export type ExpenseFrequency = "weekly" | "monthly" | "quarterly" | "yearly"

// An expense that repeats: Madar adds one expense on each due date (expenses/recurrences.ts).
export interface ExpenseRecurrenceDto {
  id: string
  workspaceId: string
  workspaceName: string
  categoryId: string
  categoryName: string
  name: string
  amount: number
  paymentMethod: ExpensePaymentMethod
  taxInclusive: boolean
  notes: string
  frequency: ExpenseFrequency
  startDate: string
  // Null once the last one has been added.
  nextDate: string | null
  endDate: string | null
  // How many of its due dates have passed (added or slept through while paused): the next
  // one is the first date plus this many periods.
  occurrences: number
  // How many expenses it has added so far.
  added: number
  status: "active" | "paused" | "ended"
  createdAt: string
}

export interface CreateExpenseRecurrenceInput {
  workspaceId: string
  categoryId: string
  name: string
  amount: number
  paymentMethod: ExpensePaymentMethod
  taxInclusive: boolean
  notes: string
  frequency: ExpenseFrequency
  startDate: string
  endDate: string | null
}

export interface PatchExpenseRecurrenceInput {
  name?: string
  amount?: number
  status?: "active" | "paused"
  endDate?: string | null
}
