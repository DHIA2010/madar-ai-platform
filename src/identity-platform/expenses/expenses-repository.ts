import { randomUUID } from "node:crypto"

import { ERRORS } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

import type { CreateExpenseInput, ExpenseDto } from "./types"

// node-pg parses a Postgres `date` column (no time/timezone component) into a JS Date built from
// its LOCAL calendar fields (confirmed empirically: a date stored as 2026-10-15 comes back as a
// Date whose .toISOString() reads 2026-10-14T21:00:00Z under TZ=Asia/Riyadh -- i.e. local midnight
// of the 15th). Formatting it via .toISOString().slice(0,10) re-reads that through UTC and can
// shift the calendar day backward a full day for any timezone ahead of UTC. Reading the same local
// getters back out undoes nothing and always reproduces the exact day that was stored, regardless
// of the server process's timezone.
function formatDateOnly(value: unknown): string {
  const date = value instanceof Date ? value : new Date(value as string)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

// The files of an expense, however the driver hands the JSON column back.
function attachmentsOf(value: unknown): string[] {
  let list: unknown = value
  if (typeof value === "string") {
    try {
      list = JSON.parse(value)
    } catch {
      list = []
    }
  }
  return Array.isArray(list) ? list.filter((url) => typeof url === "string") : []
}

// An expense carries at most this many files.
export const MAX_EXPENSE_ATTACHMENTS = 5

function mapExpense(row: Record<string, unknown>): ExpenseDto {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    workspaceId: String(row.workspace_id),
    workspaceName: String(row.workspace_name),
    categoryId: String(row.category_id),
    categoryName: String(row.category_name),
    name: String(row.name),
    amount: Number(row.amount),
    paymentMethod: row.payment_method as ExpenseDto["paymentMethod"],
    taxInclusive: Boolean(row.tax_inclusive),
    expenseDate: formatDateOnly(row.expense_date),
    referenceNumber: (row.reference_number as string | null) ?? "",
    notes: (row.notes as string | null) ?? "",
    status: row.status as ExpenseDto["status"],
    attachmentUrls: attachmentsOf(row.attachment_urls),
    recurrenceId: (row.recurrence_id as string | null) ?? null,
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  }
}

// workspaces is a real table with real names, unlike purchases' warehouse_id (a plain varchar,
// never a real FK -- see migration 094_procurement.sql's own comment) -- so workspaceName is
// resolved here via a real JOIN instead of the client-side localStorage lookup purchases needs.
const SELECT_WITH_JOINS = `
  SELECT e.*, c.name AS category_name, w.name AS workspace_name
  FROM expenses e
  JOIN expense_categories c ON c.id = e.category_id
  JOIN workspaces w ON w.id = e.workspace_id
`

export class ExpensesRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async list(organizationId: string): Promise<ExpenseDto[]> {
    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT_WITH_JOINS}
       WHERE e.organization_id = $1 AND e.deleted_at IS NULL
       ORDER BY e.expense_date DESC, e.created_at DESC`,
      [organizationId]
    )
    return result.rows.map(mapExpense)
  }

  async create(organizationId: string, input: CreateExpenseInput): Promise<ExpenseDto> {
    const category = await this.db.query<{ id: string }>(
      `SELECT id FROM expense_categories WHERE id = $1 AND organization_id = $2`,
      [input.categoryId, organizationId]
    )
    if (category.rows.length === 0) throw ERRORS.notFound("Expense category")

    const workspace = await this.db.query<{ id: string }>(
      `SELECT id FROM workspaces WHERE id = $1 AND organization_id = $2`,
      [input.workspaceId, organizationId]
    )
    if (workspace.rows.length === 0) throw ERRORS.notFound("Workspace")

    const id = randomUUID()
    await this.db.query(
      `INSERT INTO expenses (
         id, organization_id, workspace_id, category_id, name, amount, payment_method,
         tax_inclusive, expense_date, reference_number, notes, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), now())`,
      [
        id,
        organizationId,
        input.workspaceId,
        input.categoryId,
        input.name,
        input.amount,
        input.paymentMethod,
        input.taxInclusive,
        input.expenseDate,
        input.referenceNumber,
        input.notes,
      ]
    )

    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT_WITH_JOINS} WHERE e.id = $1`,
      [id]
    )
    return mapExpense(result.rows[0])
  }

  async find(organizationId: string, expenseId: string): Promise<ExpenseDto> {
    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT_WITH_JOINS}
       WHERE e.id = $1 AND e.organization_id = $2 AND e.deleted_at IS NULL`,
      [expenseId, organizationId]
    )
    if (!result.rows[0]) throw ERRORS.notFound("Expense")
    return mapExpense(result.rows[0])
  }

  // Adds receipt files to an expense (the ones it has stay).
  async addAttachments(
    organizationId: string,
    expenseId: string,
    urls: string[]
  ): Promise<ExpenseDto> {
    const expense = await this.find(organizationId, expenseId)
    const all = [...expense.attachmentUrls, ...urls]
    if (all.length > MAX_EXPENSE_ATTACHMENTS) {
      throw ERRORS.validation({
        attachments: `An expense carries at most ${MAX_EXPENSE_ATTACHMENTS} files.`,
      })
    }
    await this.db.query(
      `UPDATE expenses SET attachment_urls = $2::jsonb, updated_at = now() WHERE id = $1`,
      [expenseId, JSON.stringify(all)]
    )
    return this.find(organizationId, expenseId)
  }

  // Takes one receipt file off an expense.
  async removeAttachment(
    organizationId: string,
    expenseId: string,
    url: string
  ): Promise<ExpenseDto> {
    const expense = await this.find(organizationId, expenseId)
    await this.db.query(
      `UPDATE expenses SET attachment_urls = $2::jsonb, updated_at = now() WHERE id = $1`,
      [expenseId, JSON.stringify(expense.attachmentUrls.filter((entry) => entry !== url))]
    )
    return this.find(organizationId, expenseId)
  }

  // Cancelling, not deleting -- the record stays visible/auditable in the list, but every
  // financial total (net income, the VAT return's input-tax figure) excludes it from here on,
  // same as a cancelled pos_invoice already does. Idempotent: cancelling an already-cancelled
  // expense is a harmless no-op, not an error.
  async cancel(organizationId: string, expenseId: string): Promise<ExpenseDto> {
    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM expenses WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL`,
      [expenseId, organizationId]
    )
    if (existing.rows.length === 0) throw ERRORS.notFound("Expense")

    await this.db.query(
      `UPDATE expenses SET status = 'cancelled', updated_at = now() WHERE id = $1`,
      [expenseId]
    )

    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT_WITH_JOINS} WHERE e.id = $1`,
      [expenseId]
    )
    return mapExpense(result.rows[0])
  }
}
