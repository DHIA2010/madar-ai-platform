// @vitest-environment node
//
// Covers the real backend for Expenses (migration 097_expenses.sql): lazy default-category
// seeding, inline category creation, expense creation/listing, cross-org isolation, and
// permission gating.

import type { AddressInfo } from "node:net"
import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { ExpensesRepository } from "../expenses/expenses-repository"
import { dueDate, ExpenseRecurrences, riyadhToday } from "../expenses/recurrences"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createIdentityApiServer } from "../interfaces/rest/server"

let database: PostgresDatabase
let server: ReturnType<typeof createIdentityApiServer>
let baseUrl = ""
let container: ReturnType<typeof createIdentityPlatform>

beforeEach(async () => {
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000"
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"

  const mem = newDb({ autoCreateForeignKeyIndices: true })
  const adapter = mem.adapters.createPg()
  database = new PostgresDatabase(new adapter.Pool())

  await runIdentityMigrations(database, process.cwd())

  container = createIdentityPlatform({ mode: "memory" })
  ;(container.infrastructure as { database?: PostgresDatabase }).database = database

  server = createIdentityApiServer(container)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
  await database.end()
})

async function signIn(email: string, orgName: string) {
  const registerResponse = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password: "VeryStrongPassword123!",
      fullName: "Expenses Test",
      organizationName: orgName,
    }),
  })
  const registration = (await registerResponse.json()) as { verificationToken: string }

  await fetch(`${baseUrl}/v1/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: registration.verificationToken }),
  })

  const loginResponse = await fetch(`${baseUrl}/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "VeryStrongPassword123!" }),
  })
  const login = (await loginResponse.json()) as { session: { accessToken: string } }
  const actor = await container.commands.resolveActorFromAccessToken(login.session.accessToken)

  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, $2, 'hash', 'Expenses Test', now()) on conflict (id) do nothing`,
    [actor.userId, email]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, $2, $3, 'active', '{"posEnabled": true, "ecommerceEnabled": true, "advertisingEnabled": true}'::jsonb) on conflict (id) do nothing`,
    [actor.organizationId, orgName, actor.userId]
  )
  if (actor.workspaceId) {
    await database.query(
      `insert into workspaces (id, organization_id, name, status)
       values ($1, $2, $3, 'active') on conflict (id) do nothing`,
      [actor.workspaceId, actor.organizationId, `${orgName} Workspace`]
    )
  }

  // This file's own purpose is testing expenses CRUD behavior, not the subscription gate itself
  // -- every signed-in org here is pre-subscribed to Expenses. The gate itself is covered by its
  // own dedicated test below (an org that deliberately undoes this step).
  await mergeOrgSettings(actor.organizationId, { expensesEnabled: true })

  return { token: login.session.accessToken, actor }
}

// pg-mem's jsonb `||` concatenation operator doesn't handle a cast parameter correctly -- read,
// merge in JS, and overwrite instead (same pattern procurement.http.test.ts's own
// mergeOrgSettings uses).
async function mergeOrgSettings(organizationId: string, patch: Record<string, unknown>) {
  const existing = await database.query<{ settings: Record<string, unknown> }>(
    "select settings from organizations where id = $1",
    [organizationId]
  )
  const merged = { ...(existing.rows[0]?.settings ?? {}), ...patch }
  await database.query("update organizations set settings = $2::jsonb where id = $1", [
    organizationId,
    JSON.stringify(merged),
  ])
}

function authHeaders(token: string) {
  return { "content-type": "application/json", authorization: `Bearer ${token}` }
}

async function listCategories(token: string) {
  const response = await fetch(`${baseUrl}/v1/expense-categories`, { headers: authHeaders(token) })
  return {
    status: response.status,
    body: (await response.json()) as { items: Array<{ id: string; name: string }> },
  }
}

async function createCategory(token: string, name: string) {
  const response = await fetch(`${baseUrl}/v1/expense-categories`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ name }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function createExpense(
  token: string,
  workspaceId: string,
  overrides: Record<string, unknown>
) {
  const response = await fetch(`${baseUrl}/v1/expenses`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({
      workspaceId,
      name: "Electricity bill",
      amount: 150,
      paymentMethod: "cash",
      taxInclusive: false,
      expenseDate: "2026-01-15",
      ...overrides,
    }),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

async function listExpenses(token: string) {
  const response = await fetch(`${baseUrl}/v1/expenses`, { headers: authHeaders(token) })
  return {
    status: response.status,
    body: (await response.json()) as { items: Array<Record<string, unknown>> },
  }
}

async function cancelExpense(token: string, expenseId: string) {
  const response = await fetch(`${baseUrl}/v1/expenses/${expenseId}/cancel`, {
    method: "POST",
    headers: authHeaders(token),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

describe("expenses", () => {
  it("lazily seeds default categories exactly once", async () => {
    const { token } = await signIn("owner-seed@example.com", "Seed Org")

    const first = await listCategories(token)
    expect(first.status).toBe(200)
    expect(first.body.items.length).toBeGreaterThan(0)
    const firstNames = first.body.items.map((item) => item.name).sort()

    const second = await listCategories(token)
    expect(second.body.items.length).toBe(first.body.items.length)
    expect(second.body.items.map((item) => item.name).sort()).toEqual(firstNames)
  })

  it("creates a category inline and then an expense against it", async () => {
    const { token, actor } = await signIn("owner-create@example.com", "Create Org")

    const category = await createCategory(token, "اشتراكات برمجية")
    expect(category.status).toBe(201)
    const categoryId = category.body.id as string

    const expense = await createExpense(token, actor.workspaceId as string, { categoryId })
    expect(expense.status).toBe(201)
    expect(expense.body.categoryName).toBe("اشتراكات برمجية")
    expect(expense.body.workspaceName).toBeTruthy()
    expect(expense.body.amount).toBe(150)
  })

  it("lists expenses with the correct category/workspace joins and totals", async () => {
    const { token, actor } = await signIn("owner-list@example.com", "List Org")
    const categories = await listCategories(token)
    const categoryId = categories.body.items[0].id

    await createExpense(token, actor.workspaceId as string, { categoryId, amount: 100 })
    await createExpense(token, actor.workspaceId as string, {
      categoryId,
      amount: 200,
      name: "Office supplies",
    })

    const list = await listExpenses(token)
    expect(list.status).toBe(200)
    expect(list.body.items.length).toBe(2)
    const total = list.body.items.reduce((sum, item) => sum + Number(item.amount), 0)
    expect(total).toBe(300)
  })

  it("isolates expenses and categories across organizations", async () => {
    const orgA = await signIn("owner-a@example.com", "Org A")
    const orgB = await signIn("owner-b@example.com", "Org B")

    const categoriesA = await listCategories(orgA.token)
    await createExpense(orgA.token, orgA.actor.workspaceId as string, {
      categoryId: categoriesA.body.items[0].id,
    })

    const listFromB = await listExpenses(orgB.token)
    expect(listFromB.body.items.length).toBe(0)

    const categoriesB = await listCategories(orgB.token)
    expect(categoriesB.body.items.every((item) => item.name !== undefined)).toBe(true)
    // Org B's categories are its own lazily-seeded defaults, not Org A's data.
    expect(categoriesB.body.items.length).toBe(categoriesA.body.items.length)
  })

  it("rejects an expense whose workspace belongs to a different organization", async () => {
    const orgA = await signIn("owner-cross-a@example.com", "Cross Org A")
    const orgB = await signIn("owner-cross-b@example.com", "Cross Org B")
    const categoriesA = await listCategories(orgA.token)

    const result = await createExpense(orgA.token, orgB.actor.workspaceId as string, {
      categoryId: categoriesA.body.items[0].id,
    })
    expect(result.status).toBe(404)
  })

  it("cancels an expense (status flips but the record stays listed), idempotently", async () => {
    const { token, actor } = await signIn("owner-cancel@example.com", "Cancel Org")
    const categories = await listCategories(token)
    const categoryId = categories.body.items[0].id

    const created = await createExpense(token, actor.workspaceId as string, { categoryId })
    expect(created.body.status).toBe("active")
    const expenseId = created.body.id as string

    const cancelled = await cancelExpense(token, expenseId)
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.status).toBe("cancelled")

    // Still listed, just marked cancelled -- not deleted.
    const list = await listExpenses(token)
    expect(list.body.items.find((item) => item.id === expenseId)?.status).toBe("cancelled")

    // Idempotent: cancelling again is a no-op, not an error.
    const cancelledAgain = await cancelExpense(token, expenseId)
    expect(cancelledAgain.status).toBe(200)
    expect(cancelledAgain.body.status).toBe("cancelled")
  })

  it("404s cancelling an expense that belongs to a different organization", async () => {
    const orgA = await signIn("owner-cancel-a@example.com", "Cancel Org A")
    const orgB = await signIn("owner-cancel-b@example.com", "Cancel Org B")
    const categoriesA = await listCategories(orgA.token)

    const created = await createExpense(orgA.token, orgA.actor.workspaceId as string, {
      categoryId: categoriesA.body.items[0].id,
    })

    const result = await cancelExpense(orgB.token, created.body.id as string)
    expect(result.status).toBe(404)
  })

  // A dedicated "view-only role can list but not create" test isn't feasible on this harness: a
  // freshly-registered owner always resolves full permissions (membership/role data for
  // modulePermissions comes from createIdentityPlatform's in-memory command handlers, not the
  // injected Postgres `database` this file otherwise seeds -- confirmed by querying `memberships`
  // on `database` directly and finding it empty even after a real register/login), and this
  // server exposes no invitation endpoint to create a second, lower-privileged real actor (unlike
  // the separate legacy harness administration-member-identity.http.test.ts uses). The
  // `actor.modulePermissions.includes("expenses:manage")` checks themselves are the same one-line
  // shape already used by every other procurement route (suppliers/purchases), which has no
  // dedicated permission test either -- covered by code review + the live-stack verification in
  // the plan's own verification section instead.
})

describe("expenses: application-activation gate", () => {
  it("returns 403 for every route when the organization has not subscribed to Expenses", async () => {
    const { token, actor } = await signIn("no-subscription@example.com", "No Subscription Org")
    // Undo the expensesEnabled:true that signIn() sets by default for every other test in this
    // file -- this test specifically wants an org that role-permission-wise could use these
    // routes (owner, so expenses:view/expenses:manage are both granted) but hasn't subscribed.
    await mergeOrgSettings(actor.organizationId, { expensesEnabled: false })

    expect((await listCategories(token)).status).toBe(403)
    expect((await createCategory(token, "اشتراكات برمجية")).status).toBe(403)
    // A well-formed body (valid shape, fake-but-correctly-formatted categoryId) so Zod validation
    // passes and the request actually reaches the subscription gate, rather than failing
    // validation first for an unrelated reason.
    expect(
      (await createExpense(token, actor.workspaceId as string, { categoryId: randomUUID() })).status
    ).toBe(403)
    expect((await listExpenses(token)).status).toBe(403)
  })

  it("returns 403 once an active trial lapses, even though expensesEnabled is still true", async () => {
    const { token, actor } = await signIn("lapsed-trial@example.com", "Lapsed Trial Org")
    await mergeOrgSettings(actor.organizationId, {
      expensesTrialEndsAt: new Date(Date.now() - 1000).toISOString(),
    })

    expect((await listExpenses(token)).status).toBe(403)
  })
})

describe("expenses: repeating expenses", () => {
  it("finds each due date, falling on the month's last day when the month is short", () => {
    expect(dueDate("2026-01-31", "monthly", 1)).toBe("2026-02-28")
    // Back to the 31st after the short month, not stuck on the 28th.
    expect(dueDate("2026-01-31", "monthly", 2)).toBe("2026-03-31")
    expect(dueDate("2026-11-15", "monthly", 3)).toBe("2027-02-15")
    expect(dueDate("2026-11-30", "quarterly", 1)).toBe("2027-02-28")
    expect(dueDate("2028-02-29", "yearly", 1)).toBe("2029-02-28")
    expect(dueDate("2026-12-28", "weekly", 1)).toBe("2027-01-04")
  })

  it("adds one expense on each due date, once, and stops while paused or after its last date", async () => {
    const { actor } = await signIn("repeat@example.com", "Repeat Org")
    const categoryId = randomUUID()
    await database.query(
      `insert into expense_categories (id, organization_id, name) values ($1, $2, 'إيجار')`,
      [categoryId, actor.organizationId]
    )
    let today = "2026-12-20"
    const repeating = new ExpenseRecurrences(database, () => today)
    const days = async () =>
      (await new ExpensesRepository(database).list(actor.organizationId))
        .map((expense) => expense.expenseDate)
        .sort()

    // Set up late, with a first date two months back: the missed dates are added, each on its day.
    const rent = await repeating.create(actor.organizationId, {
      workspaceId: actor.workspaceId as string,
      categoryId,
      name: "إيجار المكتب",
      amount: 8500,
      paymentMethod: "bank_transfer",
      taxInclusive: false,
      notes: "",
      frequency: "monthly",
      startDate: "2026-10-15",
      endDate: null,
    })
    expect(await days()).toEqual(["2026-10-15", "2026-11-15", "2026-12-15"])
    expect(rent).toMatchObject({ status: "active", added: 3, nextDate: "2027-01-15" })

    // Asked again, and by two pages at once: nothing is added twice.
    await Promise.all([
      repeating.addDue(actor.organizationId),
      repeating.addDue(actor.organizationId),
    ])
    await repeating.list(actor.organizationId)
    expect(await days()).toHaveLength(3)

    today = "2027-01-15"
    expect(await repeating.addDue(actor.organizationId)).toBe(1)
    expect((await days()).at(-1)).toBe("2027-01-15")

    // Paused through February and March: nothing is added, then or afterwards.
    await repeating.patch(actor.organizationId, rent.id, { status: "paused" })
    today = "2027-04-01"
    expect(await repeating.addDue(actor.organizationId)).toBe(0)
    const resumed = await repeating.patch(actor.organizationId, rent.id, { status: "active" })
    expect(resumed).toMatchObject({ status: "active", nextDate: "2027-04-15" })
    expect(await days()).toHaveLength(4)

    // A new amount applies from the next one on; a last date ends it.
    await repeating.patch(actor.organizationId, rent.id, { amount: 9000, endDate: "2027-05-01" })
    today = "2027-06-20"
    expect(await repeating.addDue(actor.organizationId)).toBe(1)
    const amounts = await database.query<{ amount: string }>(
      `select amount from expenses where organization_id = $1 order by expense_date desc limit 1`,
      [actor.organizationId]
    )
    expect(Number(amounts.rows[0].amount)).toBe(9000)
    const ended = (await repeating.list(actor.organizationId))[0]
    expect(ended).toMatchObject({ status: "ended", nextDate: null, added: 5 })
    expect(await days()).toHaveLength(5)
  })

  it("is set up, listed, paused and removed through the API, each organization its own", async () => {
    const { token, actor } = await signIn("repeat-api@example.com", "Repeat API Org")
    const other = await signIn("repeat-other@example.com", "Other Repeat Org")
    const categoryId = (await listCategories(token)).body.items[0].id
    const send = async (method: string, path: string, who: string, body?: unknown) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: authHeaders(who),
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    }
    const today = riyadhToday()
    const made = await send("POST", "/v1/expense-recurrences", token, {
      workspaceId: actor.workspaceId,
      categoryId,
      name: "اشتراك البرامج",
      amount: 300,
      paymentMethod: "card",
      frequency: "monthly",
      startDate: today,
    })
    expect(made.status).toBe(201)
    expect(made.body).toMatchObject({ name: "اشتراك البرامج", added: 1, status: "active" })

    // Due today: the expense is already in the list, marked as coming from a repeating one.
    const listed = await listExpenses(token)
    expect(listed.body.items).toHaveLength(1)
    expect(listed.body.items[0]).toMatchObject({
      name: "اشتراك البرامج",
      amount: 300,
      expenseDate: today,
      recurrenceId: made.body.id,
      attachmentUrls: [],
    })
    expect((await listExpenses(token)).body.items).toHaveLength(1)

    const all = await send("GET", "/v1/expense-recurrences", token)
    expect((all.body.items as unknown[]).length).toBe(1)
    // Another organization sees none of it and cannot touch it.
    expect(
      ((await send("GET", "/v1/expense-recurrences", other.token)).body.items as unknown[]).length
    ).toBe(0)
    expect(
      (
        await send("PATCH", `/v1/expense-recurrences/${made.body.id}`, other.token, {
          status: "paused",
        })
      ).status
    ).toBe(404)

    const paused = await send("PATCH", `/v1/expense-recurrences/${made.body.id}`, token, {
      status: "paused",
    })
    expect(paused.body).toMatchObject({ status: "paused" })
    expect(
      (await send("POST", "/v1/expense-recurrences", token, { name: "x", frequency: "daily" }))
        .status
    ).toBe(400)
    expect(
      (
        await send("POST", "/v1/expense-recurrences", token, {
          workspaceId: actor.workspaceId,
          categoryId,
          name: "خطأ",
          amount: 10,
          paymentMethod: "cash",
          frequency: "weekly",
          startDate: "2026-12-20",
          endDate: "2026-12-01",
        })
      ).status
    ).toBe(400)

    expect((await send("DELETE", `/v1/expense-recurrences/${made.body.id}`, token)).status).toBe(
      200
    )
    expect(
      ((await send("GET", "/v1/expense-recurrences", token)).body.items as unknown[]).length
    ).toBe(0)
    // The expense it added stays.
    expect((await listExpenses(token)).body.items).toHaveLength(1)
  })
})

describe("expenses: receipts", () => {
  // In-memory stand-in for the file storage.
  function useFakeStorage() {
    const base = "https://bucket.example.com"
    const files = new Map<string, { body: Buffer; contentType: string }>()
    ;(container.infrastructure as { objectStorage?: unknown }).objectStorage = {
      uploadPublicObject: async (input: { key: string; body: Buffer; contentType: string }) => {
        files.set(input.key, { body: input.body, contentType: input.contentType })
        return `${base}/${input.key}`
      },
      keyFromUrl: (url: string) => (url.startsWith(`${base}/`) ? url.slice(base.length + 1) : null),
      readObject: async (key: string) => files.get(key) ?? null,
    }
    return files
  }
  const pdf = (text: string) => ({
    contentType: "application/pdf",
    dataBase64: Buffer.from(text).toString("base64"),
  })
  const post = async (path: string, token: string, body: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify(body),
    })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }
  const open = async (token: string, url: string) => {
    const response = await fetch(`${baseUrl}/v1/files/private?url=${encodeURIComponent(url)}`, {
      headers: authHeaders(token),
    })
    return { status: response.status, body: (await response.json()) as Record<string, unknown> }
  }

  it("keeps an expense's receipts, added with it or later, and shows them to its own organization only", async () => {
    const files = useFakeStorage()
    const { token, actor } = await signIn("receipts@example.com", "Receipts Org")
    const other = await signIn("receipts-other@example.com", "Other Receipts Org")
    const categoryId = (await listCategories(token)).body.items[0].id

    const made = await createExpense(token, actor.workspaceId as string, {
      categoryId,
      attachments: [pdf("receipt one")],
    })
    expect(made.status).toBe(201)
    const first = (made.body.attachmentUrls as string[])[0]
    expect(made.body.attachmentUrls).toHaveLength(1)
    // Saved under the expense's own folder.
    expect(first).toContain(`/voucher-attachments/${made.body.id}/`)
    expect(first.endsWith(".pdf")).toBe(true)
    expect(files.size).toBe(1)

    // A second file later (as for an expense a repeating one added).
    const more = await post(`/v1/expenses/${made.body.id}/attachments`, token, {
      attachments: [
        { contentType: "image/jpeg", dataBase64: Buffer.from("jpg").toString("base64") },
      ],
    })
    expect(more.status).toBe(200)
    expect(more.body.attachmentUrls).toHaveLength(2)
    expect((more.body.attachmentUrls as string[])[1].endsWith(".jpg")).toBe(true)
    expect((await listExpenses(token)).body.items[0].attachmentUrls).toHaveLength(2)

    // Read back by its own organization; refused to anyone else.
    const read = await open(token, first)
    expect(read.status).toBe(200)
    expect(Buffer.from(read.body.dataBase64 as string, "base64").toString()).toBe("receipt one")
    expect((await open(other.token, first)).status).toBe(403)
    expect(
      (
        await post(`/v1/expenses/${made.body.id}/attachments`, other.token, {
          attachments: [pdf("x")],
        })
      ).status
    ).toBe(404)
    // Nothing was saved for the refused one.
    expect(files.size).toBe(2)

    // An empty file, a kind that is not a receipt, and more than five are turned away.
    expect(
      (
        await post(`/v1/expenses/${made.body.id}/attachments`, token, {
          attachments: [{ contentType: "application/zip", dataBase64: "eA==" }],
        })
      ).status
    ).toBe(400)
    expect(
      (
        await post(`/v1/expenses/${made.body.id}/attachments`, token, {
          attachments: [pdf("3"), pdf("4"), pdf("5"), pdf("6")],
        })
      ).status
    ).toBe(400)

    const removed = await post(`/v1/expenses/${made.body.id}/attachments/remove`, token, {
      url: first,
    })
    expect(removed.body.attachmentUrls).toHaveLength(1)
  })
})
