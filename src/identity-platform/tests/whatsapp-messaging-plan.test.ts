// @vitest-environment node

// The WhatsApp messaging app (whatsapp/messaging-plan.ts, migration 208): what each package opens,
// the old daily-report add-on counting as the basic package, and the 30 free days for merchants
// who used automatic sending or campaigns before the app existed.
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { defaultPricingFor } from "../pricing/defaults"
import { AddonsService } from "../subscriptions/addons"
import { WhatsAppMessagingAccess } from "../whatsapp/messaging-plan"

const ORG = "20000000-0000-0000-0000-000000000001"
const OTHER = "20000000-0000-0000-0000-000000000002"
const USER = "10000000-0000-0000-0000-000000000001"
const MIGRATION = join(process.cwd(), "identity-platform/migrations/208_whatsapp_messaging.sql")
let database: PostgresDatabase
let addons: AddonsService
let access: WhatsAppMessagingAccess

beforeEach(async () => {
  process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET = "12345678901234567890123456789012"
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'o@x.com', 'h', 'Owner', now())`,
    [USER]
  )
  for (const id of [ORG, OTHER]) {
    await database.query(
      `insert into organizations (id, name, owner_user_id) values ($1, 'Org', $2)`,
      [id, USER]
    )
  }
  addons = new AddonsService(database)
  access = new WhatsAppMessagingAccess(database, addons)
})

afterEach(async () => {
  await database.end()
})

// Migration 208 again, as the next deploy runs it. Only its data steps: pg-mem can't replay a
// "create table if not exists" for a table that already exists (Postgres can).
async function replayMigration() {
  const statements = (await readFile(MIGRATION, "utf8"))
    .split(/;\s*\n/g)
    .map((statement) => statement.replace(/^(--.*\n)+/, "").trim())
    .filter((statement) => statement && !statement.startsWith("create table"))
  for (const statement of statements) await database.query(statement)
}

async function settings(organizationId: string, value: Record<string, unknown>) {
  await database.query(`update organizations set settings = $2 where id = $1`, [
    organizationId,
    JSON.stringify(value),
  ])
}

async function subscription(
  organizationId: string,
  input: { status: "trial" | "active"; entitlements?: Record<string, unknown> | null }
) {
  let packageId: string | null = null
  if (input.entitlements) {
    packageId = randomUUID()
    await database.query(
      `insert into platform_packages (id, application, name, entitlements)
       values ($1, 'whatsapp', 'pkg', $2)`,
      [packageId, JSON.stringify(input.entitlements)]
    )
  }
  const end = new Date(Date.now() + 20 * 86_400_000)
  await database.query(
    `insert into organization_subscriptions
       (id, organization_id, application, status, source, started_at, current_period_end,
        trial_ends_at, package_id)
     values ($1, $2, 'whatsapp', $3, $4, now(), $5, $6, $7)`,
    [
      randomUUID(),
      organizationId,
      input.status,
      input.status === "trial" ? "trial" : "payment",
      input.status === "active" ? end : null,
      input.status === "trial" ? end : null,
      packageId,
    ]
  )
}

describe("whatsapp messaging app", () => {
  it("opens nothing paid without the app", async () => {
    expect(await access.plan(ORG)).toEqual({
      subscribed: false,
      autoSend: false,
      customReports: false,
      campaigns: false,
      ai: false,
      addonUntil: null,
      graceUntil: null,
    })
    await expect(access.requireAutoSend(ORG)).rejects.toMatchObject({
      code: "WHATSAPP_MESSAGING_REQUIRED",
    })
    await expect(access.requireCampaigns(ORG)).rejects.toMatchObject({
      code: "WHATSAPP_CAMPAIGNS_REQUIRED",
    })
  })

  it("basic package: automatic sending and the custom reports, no campaigns", async () => {
    await settings(ORG, { whatsappEnabled: true })
    await subscription(ORG, { status: "active", entitlements: {} })
    const plan = await access.plan(ORG)
    expect(plan).toMatchObject({ subscribed: true, autoSend: true, customReports: true })
    expect(plan.campaigns).toBe(false)
  })

  it("advanced package and the free trial open the campaigns", async () => {
    await settings(ORG, { whatsappEnabled: true })
    await subscription(ORG, { status: "active", entitlements: { whatsappCampaigns: true } })
    expect((await access.plan(ORG)).campaigns).toBe(true)

    const trialEnds = new Date(Date.now() + 7 * 86_400_000).toISOString()
    await settings(OTHER, { whatsappEnabled: true, whatsappTrialEndsAt: trialEnds })
    await subscription(OTHER, { status: "trial" })
    expect((await access.plan(OTHER)).campaigns).toBe(true)
  })

  it("a lapsed trial opens nothing", async () => {
    const ended = new Date(Date.now() - 86_400_000).toISOString()
    await settings(ORG, { whatsappEnabled: true, whatsappTrialEndsAt: ended })
    expect(await access.plan(ORG)).toMatchObject({
      subscribed: false,
      autoSend: false,
      campaigns: false,
    })
  })

  it("the old add-on counts as the basic package while it runs", async () => {
    await addons.extend(ORG, "whatsapp_daily_report", "monthly", "payment")
    const plan = await access.plan(ORG)
    expect(plan).toMatchObject({ autoSend: true, customReports: true, campaigns: false })
    expect(plan.addonUntil).not.toBeNull()
  })

  it("the grace period keeps automatic sending and campaigns until it ends", async () => {
    const until = new Date(Date.now() + 10 * 86_400_000)
    await database.query(
      `insert into whatsapp_messaging_grace (organization_id, until) values ($1, $2)`,
      [ORG, until]
    )
    expect(await access.plan(ORG)).toMatchObject({
      autoSend: true,
      campaigns: true,
      customReports: false,
      graceUntil: until.toISOString(),
    })
    await database.query(
      `update whatsapp_messaging_grace set until = now() - interval '1 day' where organization_id = $1`,
      [ORG]
    )
    expect(await access.plan(ORG)).toMatchObject({
      autoSend: false,
      campaigns: false,
      graceUntil: null,
    })
  })

  it("migration 208 gives the 30 days once, to merchants already sending from their number", async () => {
    // The launch already happened when the migrations first ran: the add-on is off sale.
    expect((await addons.price("whatsapp_daily_report")).isActive).toBe(false)

    // Replay the launch as if ORG was connected before it.
    await database.query(`delete from platform_launches where key = 'whatsapp_messaging'`)
    await database.query(
      `insert into whatsapp_merchant_connections (organization_id, send_mode, status)
       values ($1, 'business', 'connected')`,
      [ORG]
    )
    await replayMigration()
    const graceUntil = (await access.plan(ORG)).graceUntil
    expect(graceUntil).not.toBeNull()
    const days = (new Date(graceUntil!).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29)
    expect(days).toBeLessThanOrEqual(30)

    // A merchant connecting after the launch gets no free period on the next deploy.
    await database.query(
      `insert into whatsapp_merchant_connections (organization_id, send_mode, status)
       values ($1, 'business', 'connected')`,
      [OTHER]
    )
    await replayMigration()
    expect((await access.plan(OTHER)).graceUntil).toBeNull()
  })

  it("prices the two packages, with campaigns only in the advanced one", () => {
    const pricing = defaultPricingFor("whatsapp")
    expect(pricing.mode).toBe("packages")
    expect(
      pricing.packages.map((pkg) => [pkg.name, pkg.monthlyPriceHalalas, pkg.yearlyPriceHalalas])
    ).toEqual([
      ["الأساسية", 7900, 79000],
      ["المتقدمة", 14900, 149000],
    ])
    expect(pricing.packages[0].entitlements?.whatsappCampaigns).toBeUndefined()
    expect(pricing.packages[1].entitlements?.whatsappCampaigns).toBe(true)
    expect(defaultPricingFor("madarComplete").packages[0].entitlements?.whatsappCampaigns).toBe(
      true
    )
  })
})
