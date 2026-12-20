import type { Expense, ExpenseFormValues, ExpenseFrequency, ExpenseRecurrence } from "../types"

import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// Same getWorkspaceIdFromStorage duplication convention as
// src/features/purchases/services/purchase-service.ts and src/features/customers' own service.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getWorkspaceIdFromStorage(): string | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem("workspace-context")
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { state?: { currentWorkspace?: { id?: string } } }
    const workspaceId = parsed.state?.currentWorkspace?.id ?? null
    if (!workspaceId) return null
    return UUID_PATTERN.test(workspaceId) ? workspaceId : null
  } catch {
    return null
  }
}

const PATH_SEPARATOR = String.fromCharCode(47)
const EXPENSES_ENDPOINT = ["", "v1", "expenses"].join(PATH_SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

function toSavePayload(values: ExpenseFormValues) {
  return {
    workspaceId: values.workspaceId,
    categoryId: values.categoryId,
    name: values.name,
    amount: values.amount,
    paymentMethod: values.paymentMethod,
    taxInclusive: values.taxInclusive,
    expenseDate: values.expenseDate,
    referenceNumber: values.referenceNumber,
    notes: values.notes,
  }
}

// A picked file as the server takes it.
export async function receiptPayload(file: File) {
  const buffer = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  for (let index = 0; index < buffer.length; index += 0x8000) {
    binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000))
  }
  return { contentType: file.type, dataBase64: window.btoa(binary) }
}

export const expenseService = {
  async list(): Promise<Expense[]> {
    const response = await client.get<{ items: Expense[] }>(EXPENSES_ENDPOINT)
    return response.items
  },

  // `receipts`: the receipt or invoice files attached while adding it.
  async create(values: ExpenseFormValues, receipts: File[] = []): Promise<Expense> {
    const attachments = await Promise.all(receipts.map(receiptPayload))
    return client.post<unknown, Expense>(EXPENSES_ENDPOINT, {
      ...toSavePayload(values),
      attachments,
    })
  },

  async addReceipts(id: string, receipts: File[]): Promise<Expense> {
    const attachments = await Promise.all(receipts.map(receiptPayload))
    return client.post<unknown, Expense>(`${EXPENSES_ENDPOINT}/${id}/attachments`, {
      attachments,
    })
  },

  async removeReceipt(id: string, url: string): Promise<Expense> {
    return client.post<{ url: string }, Expense>(`${EXPENSES_ENDPOINT}/${id}/attachments/remove`, {
      url,
    })
  },

  // A receipt is not public: it is read through the server, which checks it belongs to
  // this organization.
  async readReceipt(url: string): Promise<{ contentType: string; dataBase64: string }> {
    return client.get<{ contentType: string; dataBase64: string }>(
      `${["", "v1", "files", "private"].join(PATH_SEPARATOR)}?url=${encodeURIComponent(url)}`
    )
  },

  async cancel(id: string): Promise<Expense> {
    return client.post<Record<string, never>, Expense>(`${EXPENSES_ENDPOINT}/${id}/cancel`, {})
  },
}

const RECURRENCES_ENDPOINT = ["", "v1", "expense-recurrences"].join(PATH_SEPARATOR)

// Expenses that repeat: written once, added by Madar on each due date.
export const expenseRecurrenceService = {
  async list(): Promise<ExpenseRecurrence[]> {
    const response = await client.get<{ items: ExpenseRecurrence[] }>(RECURRENCES_ENDPOINT)
    return response.items
  },

  // The first one falls on the form's own date.
  async create(
    values: ExpenseFormValues,
    frequency: ExpenseFrequency,
    endDate: string | null
  ): Promise<ExpenseRecurrence> {
    return client.post<unknown, ExpenseRecurrence>(RECURRENCES_ENDPOINT, {
      workspaceId: values.workspaceId,
      categoryId: values.categoryId,
      name: values.name,
      amount: values.amount,
      paymentMethod: values.paymentMethod,
      taxInclusive: values.taxInclusive,
      notes: values.notes,
      frequency,
      startDate: values.expenseDate,
      endDate,
    })
  },

  async setStatus(id: string, status: "active" | "paused"): Promise<ExpenseRecurrence> {
    return client.patch<{ status: string }, ExpenseRecurrence>(`${RECURRENCES_ENDPOINT}/${id}`, {
      status,
    })
  },

  async remove(id: string): Promise<void> {
    await client.delete(`${RECURRENCES_ENDPOINT}/${id}`)
  },
}
