import type { PostgresDatabase } from "../infrastructure/postgres/database"

import { ExpensesRepository } from "./expenses-repository"
import { requireExpensesEnabled } from "./guards"
import { ExpenseRecurrences } from "./recurrences"
import type {
  CreateExpenseInput,
  CreateExpenseRecurrenceInput,
  ExpenseDto,
  ExpenseRecurrenceDto,
  PatchExpenseRecurrenceInput,
} from "./types"

export class ExpensesService {
  private readonly db: PostgresDatabase
  private readonly repository: ExpensesRepository
  // Expenses that repeat (rent, salaries...): their due ones are added when expenses are read.
  private readonly recurrences: ExpenseRecurrences

  constructor(db: PostgresDatabase, today?: () => string) {
    this.db = db
    this.repository = new ExpensesRepository(db)
    this.recurrences = new ExpenseRecurrences(db, today)
  }

  async list(organizationId: string): Promise<ExpenseDto[]> {
    await requireExpensesEnabled(this.db, organizationId)
    await this.recurrences.addDue(organizationId)
    return this.repository.list(organizationId)
  }

  async create(organizationId: string, input: CreateExpenseInput): Promise<ExpenseDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.repository.create(organizationId, input)
  }

  async cancel(organizationId: string, expenseId: string): Promise<ExpenseDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.repository.cancel(organizationId, expenseId)
  }

  async find(organizationId: string, expenseId: string): Promise<ExpenseDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.repository.find(organizationId, expenseId)
  }

  async addAttachments(
    organizationId: string,
    expenseId: string,
    urls: string[]
  ): Promise<ExpenseDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.repository.addAttachments(organizationId, expenseId, urls)
  }

  async removeAttachment(
    organizationId: string,
    expenseId: string,
    url: string
  ): Promise<ExpenseDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.repository.removeAttachment(organizationId, expenseId, url)
  }

  async listRecurrences(organizationId: string): Promise<ExpenseRecurrenceDto[]> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.recurrences.list(organizationId)
  }

  async createRecurrence(
    organizationId: string,
    input: CreateExpenseRecurrenceInput
  ): Promise<ExpenseRecurrenceDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.recurrences.create(organizationId, input)
  }

  async patchRecurrence(
    organizationId: string,
    id: string,
    patch: PatchExpenseRecurrenceInput
  ): Promise<ExpenseRecurrenceDto> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.recurrences.patch(organizationId, id, patch)
  }

  async removeRecurrence(organizationId: string, id: string): Promise<void> {
    await requireExpensesEnabled(this.db, organizationId)
    return this.recurrences.remove(organizationId, id)
  }
}
