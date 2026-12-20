import { randomUUID } from "node:crypto"

import { ERRORS } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

import type {
  CreateExpenseRecurrenceInput,
  ExpenseFrequency,
  ExpenseRecurrenceDto,
  PatchExpenseRecurrenceInput,
} from "./types"

// Expenses that repeat: rent, salaries, a subscription. The company writes the expense once with
// how often it comes; Madar adds one ordinary expense on each due date. There is no scheduled
// job: the due ones are added when the expenses are next read (the same lazy, read-time way this
// codebase handles trials), so an expense due while nobody had the app open is there, dated its
// own due date, the next time anyone looks.

// A repeating expense that fell far behind (set up with an old start date) adds at most this
// many expenses in one go; the rest follow on the next reads.
const MOST_AT_ONCE = 60

type Day = string // "YYYY-MM-DD"

// Today on the calendar the businesses here live by.
export function riyadhToday(now: Date = new Date()): Day {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

const parts = (day: Day) => day.split("-").map(Number) as [number, number, number]
const pad = (value: number) => String(value).padStart(2, "0")

// The due date after `periods` periods from the first one. Counted from the first date every
// time, so a monthly expense that starts on the 31st falls on the last day of shorter months and
// goes back to the 31st afterwards.
export function dueDate(start: Day, frequency: ExpenseFrequency, periods: number): Day {
  const [year, month, day] = parts(start)
  if (frequency === "weekly") {
    const date = new Date(Date.UTC(year, month - 1, day + 7 * periods))
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
  }
  const step = frequency === "monthly" ? 1 : frequency === "quarterly" ? 3 : 12
  const months = month - 1 + step * periods
  const dueYear = year + Math.floor(months / 12)
  const dueMonth = (months % 12) + 1
  const lastDay = new Date(Date.UTC(dueYear, dueMonth, 0)).getUTCDate()
  return `${dueYear}-${pad(dueMonth)}-${pad(Math.min(day, lastDay))}`
}

// A date column as the day that was stored (see expenses-repository.ts's formatDateOnly).
function dayOf(value: unknown): Day | null {
  if (value === null || value === undefined) return null
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const date = value instanceof Date ? value : new Date(value as string)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function mapRecurrence(row: Record<string, unknown>, added: number): ExpenseRecurrenceDto {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    workspaceName: String(row.workspace_name),
    categoryId: String(row.category_id),
    categoryName: String(row.category_name),
    name: String(row.name),
    amount: Number(row.amount),
    paymentMethod: row.payment_method as ExpenseRecurrenceDto["paymentMethod"],
    taxInclusive: Boolean(row.tax_inclusive),
    notes: (row.notes as string | null) ?? "",
    frequency: row.frequency as ExpenseFrequency,
    startDate: dayOf(row.start_date) as Day,
    nextDate: dayOf(row.next_date),
    endDate: dayOf(row.end_date),
    occurrences: Number(row.occurrences ?? 0),
    added,
    status: row.status as ExpenseRecurrenceDto["status"],
    createdAt: new Date(row.created_at as string).toISOString(),
  }
}

const SELECT = `
  SELECT r.*, c.name AS category_name, w.name AS workspace_name
  FROM expense_recurrences r
  JOIN expense_categories c ON c.id = r.category_id
  JOIN workspaces w ON w.id = r.workspace_id
`

export class ExpenseRecurrences {
  // One pass at a time for an organization, so two pages opened together add each due expense
  // once (the table's unique index is the backstop across servers).
  private readonly running = new Map<string, Promise<number>>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly today: () => Day = () => riyadhToday()
  ) {}

  async list(organizationId: string): Promise<ExpenseRecurrenceDto[]> {
    await this.addDue(organizationId)
    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT} WHERE r.organization_id = $1 AND r.deleted_at IS NULL
       ORDER BY r.created_at DESC`,
      [organizationId]
    )
    const added = await this.addedCounts(organizationId)
    return result.rows.map((row) => mapRecurrence(row, added.get(String(row.id)) ?? 0))
  }

  // How many expenses each repeating expense has added.
  private async addedCounts(organizationId: string): Promise<Map<string, number>> {
    const result = await this.db.query<{ recurrence_id: string; total: string | number }>(
      `SELECT recurrence_id, count(*) AS total FROM expenses
       WHERE organization_id = $1 AND recurrence_id IS NOT NULL
       GROUP BY recurrence_id`,
      [organizationId]
    )
    return new Map(result.rows.map((row) => [row.recurrence_id, Number(row.total)]))
  }

  private async one(organizationId: string, id: string): Promise<ExpenseRecurrenceDto> {
    const result = await this.db.query<Record<string, unknown>>(
      `${SELECT} WHERE r.id = $1 AND r.organization_id = $2 AND r.deleted_at IS NULL`,
      [id, organizationId]
    )
    if (!result.rows[0]) throw ERRORS.notFound("Repeating expense")
    const added = await this.addedCounts(organizationId)
    return mapRecurrence(result.rows[0], added.get(id) ?? 0)
  }

  async create(
    organizationId: string,
    input: CreateExpenseRecurrenceInput
  ): Promise<ExpenseRecurrenceDto> {
    const category = await this.db.query(
      `SELECT id FROM expense_categories WHERE id = $1 AND organization_id = $2`,
      [input.categoryId, organizationId]
    )
    if (category.rows.length === 0) throw ERRORS.notFound("Expense category")
    const workspace = await this.db.query(
      `SELECT id FROM workspaces WHERE id = $1 AND organization_id = $2`,
      [input.workspaceId, organizationId]
    )
    if (workspace.rows.length === 0) throw ERRORS.notFound("Workspace")
    if (input.endDate && input.endDate < input.startDate) {
      throw ERRORS.validation({ endDate: "The last date is before the first one." })
    }
    const id = randomUUID()
    await this.db.query(
      `INSERT INTO expense_recurrences (
         id, organization_id, workspace_id, category_id, name, amount, payment_method,
         tax_inclusive, notes, frequency, start_date, next_date, end_date
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)`,
      [
        id,
        organizationId,
        input.workspaceId,
        input.categoryId,
        input.name,
        input.amount,
        input.paymentMethod,
        input.taxInclusive,
        input.notes,
        input.frequency,
        input.startDate,
        input.endDate,
      ]
    )
    // A first date of today or earlier is due already.
    await this.addDue(organizationId)
    return this.one(organizationId, id)
  }

  async patch(
    organizationId: string,
    id: string,
    patch: PatchExpenseRecurrenceInput
  ): Promise<ExpenseRecurrenceDto> {
    const current = await this.one(organizationId, id)
    const status = patch.status ?? (current.status === "ended" ? "ended" : current.status)
    let occurrences = current.occurrences
    let nextDate = current.nextDate
    if (patch.status === "active" && current.status !== "active") {
      // Switched back on: it carries on from today. The dates it slept through are not added
      // afterwards -- nothing was spent on them as far as Madar was told.
      const today = this.today()
      nextDate = dueDate(current.startDate, current.frequency, occurrences)
      while (nextDate < today) {
        occurrences += 1
        nextDate = dueDate(current.startDate, current.frequency, occurrences)
      }
    }
    const endDate = patch.endDate === undefined ? current.endDate : patch.endDate
    const over = Boolean(endDate && nextDate && nextDate > endDate)
    await this.db.query(
      `UPDATE expense_recurrences
       SET name = $3, amount = $4, status = $5, end_date = $6, next_date = $7, occurrences = $8,
           updated_at = now()
       WHERE id = $1 AND organization_id = $2`,
      [
        id,
        organizationId,
        patch.name ?? current.name,
        patch.amount ?? current.amount,
        over ? "ended" : status,
        endDate,
        over ? null : nextDate,
        occurrences,
      ]
    )
    await this.addDue(organizationId)
    return this.one(organizationId, id)
  }

  // Stops it for good. The expenses it already added stay.
  async remove(organizationId: string, id: string): Promise<void> {
    await this.one(organizationId, id)
    await this.db.query(
      `UPDATE expense_recurrences SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND organization_id = $2`,
      [id, organizationId]
    )
  }

  // Adds every expense that has come due. Returns how many it added.
  addDue(organizationId: string): Promise<number> {
    const going = this.running.get(organizationId)
    if (going) return going
    const pass = this.addDueNow(organizationId).finally(() => this.running.delete(organizationId))
    this.running.set(organizationId, pass)
    return pass
  }

  private async addDueNow(organizationId: string): Promise<number> {
    const today = this.today()
    const due = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM expense_recurrences
       WHERE organization_id = $1 AND deleted_at IS NULL AND status = 'active'
         AND next_date IS NOT NULL AND next_date <= $2`,
      [organizationId, today]
    )
    let added = 0
    for (const row of due.rows) {
      const start = dayOf(row.start_date) as Day
      const end = dayOf(row.end_date)
      const frequency = row.frequency as ExpenseFrequency
      let occurrences = Number(row.occurrences ?? 0)
      let next = dayOf(row.next_date) as Day
      let ended = false
      for (let turn = 0; turn < MOST_AT_ONCE && next <= today; turn += 1) {
        if (end && next > end) {
          ended = true
          break
        }
        const already = await this.db.query(
          `SELECT id FROM expenses WHERE recurrence_id = $1 AND expense_date = $2`,
          [row.id, next]
        )
        if (already.rows.length === 0) {
          try {
            await this.db.query(
              `INSERT INTO expenses (
                 id, organization_id, workspace_id, category_id, name, amount, payment_method,
                 tax_inclusive, expense_date, reference_number, notes, recurrence_id,
                 created_at, updated_at
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'',$10,$11, now(), now())`,
              [
                randomUUID(),
                organizationId,
                row.workspace_id,
                row.category_id,
                row.name,
                row.amount,
                row.payment_method,
                row.tax_inclusive,
                next,
                row.notes ?? "",
                row.id,
              ]
            )
            added += 1
          } catch (error) {
            // Another server added the same date a moment ago: that is the one expense wanted.
            if (!/duplicate|unique/i.test(error instanceof Error ? error.message : "")) throw error
          }
        }
        occurrences += 1
        next = dueDate(start, frequency, occurrences)
      }
      if (end && next > end) ended = true
      await this.db.query(
        `UPDATE expense_recurrences
         SET occurrences = $2, next_date = $3, status = $4, updated_at = now()
         WHERE id = $1`,
        [row.id, occurrences, ended ? null : next, ended ? "ended" : "active"]
      )
    }
    return added
  }
}
