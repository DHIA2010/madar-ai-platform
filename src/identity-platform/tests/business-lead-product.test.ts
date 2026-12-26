// @vitest-environment node

// Which of Madar's two products a lead of Madar's own came for (business/service.ts): kept on
// the lead when the form or the sign-up hands it over, shown on the lists of leads and deals,
// and a filter on both -- offered only to an account whose leads carry it.
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { newDb } from "pg-mem"
import { beforeEach, describe, expect, it } from "vitest"

import { BusinessService } from "../business/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"

const org = "20000000-0000-0000-0000-000000000001"
const other = "20000000-0000-0000-0000-000000000002"
const user = "10000000-0000-0000-0000-000000000001"
const stranger = "10000000-0000-0000-0000-000000000002"
let database: PostgresDatabase
let business: BusinessService

const lead = (
  name: string,
  phone: string,
  product: "one" | "business" | null,
  notes: string | null = null
) =>
  business.receiveOwnLead("owner@madar.test", {
    fullName: name,
    company: null,
    email: null,
    phone,
    notes,
    attribution: null,
    product,
  })

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'owner@madar.test', 'h', 'ضياء', now()), ($2, 'x@else.test', 'h', 'سارة', now())`,
    [user, stranger]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'مدار', $3, 'active', $5::jsonb), ($2, 'شركة أخرى', $4, 'active', $5::jsonb)`,
    [org, other, user, stranger, JSON.stringify({ advertisingEnabled: true, edition: "business" })]
  )
  business = new BusinessService(database, null, null)
})

describe("the product a lead came for", () => {
  it("is kept on the lead, shown on the list and narrows it", async () => {
    await lead("خالد", "966500000001", "one")
    await lead("نورة", "966500000002", "business")
    await lead("فهد", "966500000003", null)

    const all = await business.listLeads(org, { page: 1, pageSize: 50, scope: "all" })
    expect(all.products).toBe(true)
    const byName = new Map(all.items.map((item) => [item.fullName, item.product]))
    expect(byName.get("خالد")).toBe("one")
    expect(byName.get("نورة")).toBe("business")
    expect(byName.get("فهد")).toBeNull()

    const one = await business.listLeads(org, {
      page: 1,
      pageSize: 50,
      scope: "all",
      product: "one",
    })
    expect(one.items.map((item) => item.fullName)).toEqual(["خالد"])
    expect(one.pagination.total).toBe(1)
  })

  it("follows the latest form: a Madar One lead that then asks about Madar Business", async () => {
    await lead("خالد", "966500000001", "one")
    await lead("خالد", "966500000001", "business")
    // A hand-over that does not say leaves what is known.
    await lead("خالد", "966500000001", null)
    const all = await business.listLeads(org, { page: 1, pageSize: 50, scope: "all" })
    expect(all.items).toHaveLength(1)
    expect(all.items[0]?.product).toBe("business")
  })

  it("shows on the deals of the lead and narrows them", async () => {
    const khalid = await lead("خالد", "966500000001", "one")
    const noura = await lead("نورة", "966500000002", "business")
    await business.createDeal(org, {
      leadId: khalid!.id,
      title: "كاشير خالد",
      amount: 2999,
      stage: "open",
    })
    await business.createDeal(org, {
      leadId: noura!.id,
      title: "أعمال نورة",
      amount: 9000,
      stage: "won",
    })

    const open = await business.listDeals(org, { page: 1, pageSize: 50 })
    expect(open.products).toBe(true)
    const won = await business.listDeals(org, { page: 1, pageSize: 50, closed: "1" })
    const deals = [...open.items, ...won.items]
    expect(deals.find((deal) => deal.title === "كاشير خالد")?.product).toBe("one")
    expect(deals.find((deal) => deal.title === "أعمال نورة")?.product).toBe("business")

    const narrowed = await business.listDeals(org, {
      page: 1,
      pageSize: 50,
      closed: "1",
      product: "one",
    })
    expect(narrowed.items.map((deal) => deal.title)).not.toContain("أعمال نورة")
    const openOne = await business.listDeals(org, { page: 1, pageSize: 50, product: "business" })
    expect(openOne.items.map((deal) => deal.title)).not.toContain("كاشير خالد")
  })

  it("is offered to no other company", async () => {
    await lead("خالد", "966500000001", "one")
    const theirs = await business.listLeads(other, { page: 1, pageSize: 50, scope: "all" })
    expect(theirs.products).toBe(false)
    const deals = await business.listDeals(other, { page: 1, pageSize: 50 })
    expect(deals.products).toBe(false)
  })

  it("reads the product of the leads already there from their note, once", async () => {
    await lead("قديم ون", "966500000011", null, "مدار ون: سجّل حسابًا جديدًا (تجربة مجانية)")
    await lead("قديم أعمال", "966500000012", null, "مدار للأعمال: طلب عرضًا")
    await lead("بلا ملاحظة", "966500000013", null)
    // Already set since: the note's first words must not write over it.
    await lead("تغيّر", "966500000014", "business", "مدار ون: سجّل حسابًا جديدًا")
    // The migration's own statements, run again as every deploy does.
    const sql = readFileSync(
      join(process.cwd(), "identity-platform/migrations/246_business_lead_product.sql"),
      "utf8"
    )
    for (const statement of sql.split(/;\s*\n/)) {
      if (statement.trim()) await database.query(statement)
    }
    const rows = await database.query<{ full_name: string; product: string | null }>(
      `select full_name, product from biz_leads where organization_id = $1`,
      [org]
    )
    const got = new Map(rows.rows.map((row) => [row.full_name, row.product]))
    expect(got.get("قديم ون")).toBe("one")
    expect(got.get("قديم أعمال")).toBe("business")
    expect(got.get("بلا ملاحظة")).toBeNull()
    expect(got.get("تغيّر")).toBe("business")
  })
})
