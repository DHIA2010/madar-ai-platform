// @vitest-environment node

// Madar Business's packages around its AI agent (migration 250), since one platform (migration
// 252, 27 December 2026): off sale, and an account already on one keeps what it opened -- the
// agent by its package, each module, its users, the month's AI conversations with their packs
// (Moyasar stubbed).

import { randomUUID } from "node:crypto"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import { MoyasarBillingRepository } from "../billing/moyasar/repository"
import { MoyasarBillingService } from "../billing/moyasar/service"
import { BusinessAiUsageService } from "../business/ai-usage"
import { CouponService } from "../coupons/service"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import { PricingService } from "../pricing/service"
import type { PlatformPackage } from "../pricing/types"
import { type AddonCode, AddonsService } from "../subscriptions/addons"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"
import { SeatAllowanceService } from "../subscriptions/seats"

let database: PostgresDatabase
let service: MoyasarBillingService
let pricing: PricingService

const ORG = randomUUID()
const SHOP = randomUUID()
const USER = randomUUID()

const actor = (organizationId = ORG): AuthenticatedActor => ({
  userId: USER,
  sessionId: randomUUID(),
  organizationId,
  workspaceId: null,
  roles: ["owner"],
  modulePermissions: ["settings:edit"],
})

const NAMES = {
  starter: "المساعد الذكي - الأساسية",
  professional: "المساعد الذكي - الاحترافية",
  enterprise: "المساعد الذكي - المؤسسات",
  base: "المنصة بدون المساعد الذكي",
  complete: "مدار للأعمال الكاملة",
}
let packages: Record<keyof typeof NAMES, PlatformPackage>

function mockPaid(id: string, amount: number) {
  ;(global.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    ok: true,
    json: async () => ({ id, status: "paid", amount, currency: "SAR" }),
  })
}
// The account is on that package (bought before it went off sale), with those modules.
async function buy(input: { pkg: PlatformPackage; addons?: AddonCode[]; seats?: number }) {
  // (pg-mem's "on conflict ... do update" is not relied on: the row is replaced.)
  await database.query(`delete from organization_subscriptions where organization_id = $1`, [ORG])
  await database.query(
    `insert into organization_subscriptions
       (id, organization_id, application, status, billing_interval, price_halalas, currency,
        source, started_at, current_period_end, created_at, updated_at, package_id,
        package_name, extra_branches, seats)
     values ($1, $2, 'advertising', 'active', 'yearly', $5, 'SAR', 'payment', $6, $7, $6, $6,
        $3, $4, 0, $8)`,
    [
      randomUUID(),
      ORG,
      input.pkg.id,
      input.pkg.name,
      input.pkg.yearlyPriceHalalas ?? 0,
      new Date(),
      new Date(Date.now() + 365 * 86_400_000),
      input.seats ?? 0,
    ]
  )
  for (const code of input.addons ?? []) {
    await new AddonsService(database).extend(ORG, code, "yearly", "payment")
  }
}
const plan = () => loadOrganizationEntitlements(database, ORG)

beforeEach(async () => {
  const mem = newDb({ autoCreateForeignKeyIndices: true })
  database = new PostgresDatabase(new (mem.adapters.createPg().Pool)())
  await runIdentityMigrations(database, process.cwd())
  await database.query(
    `insert into users (id, email, password_hash, full_name, email_verified_at)
     values ($1, 'owner@company.test', 'hash', 'ريم', now())`,
    [USER]
  )
  await database.query(
    `insert into organizations (id, name, owner_user_id, status, settings)
     values ($1, 'شركة', $3, 'active', '{"edition": "business"}'::jsonb),
            ($2, 'متجر', $3, 'active', '{}'::jsonb)`,
    [ORG, SHOP, USER]
  )
  const branch = randomUUID()
  await database.query(
    `insert into workspaces (id, organization_id, name, status) values ($1, $2, 'الرئيسي', 'active')`,
    [branch, ORG]
  )
  await database.query(
    `insert into memberships (id, user_id, organization_id, workspace_id, role_code, status)
     values ($1, $2, $3, $4, 'owner', 'active')`,
    [randomUUID(), USER, ORG, branch]
  )
  process.env.MOYASAR_PUBLISHABLE_KEY = "pk_test_fixture"
  process.env.MOYASAR_SECRET_KEY = "sk_test_fixture"
  vi.stubGlobal("fetch", vi.fn())
  pricing = new PricingService(database)
  service = new MoyasarBillingService(
    database,
    new MoyasarBillingRepository(database),
    pricing,
    new CouponService(database)
  )
  const business = (await pricing.getCatalog({ includeInactive: true, audience: "all" })).find(
    (entry) => entry.application === "advertising"
  )!.packages
  packages = Object.fromEntries(
    (Object.keys(NAMES) as Array<keyof typeof NAMES>).map((key) => [
      key,
      business.find((pkg) => pkg.name === NAMES[key])!,
    ])
  ) as typeof packages
})

afterEach(async () => {
  vi.unstubAllGlobals()
  delete process.env.MOYASAR_PUBLISHABLE_KEY
  delete process.env.MOYASAR_SECRET_KEY
  await database.end()
})

describe("Madar Business packages around the AI agent", () => {
  it("takes the five packages off sale, and keeps them for an account already on one", async () => {
    // Still there for Madar Admin and for the accounts on them, with what each opens.
    expect(Object.values(packages).every((pkg) => pkg && !pkg.isActive)).toBe(true)
    expect(packages.starter.entitlements).toMatchObject({
      businessAgent: true,
      businessAi: true,
      includedUsers: 3,
      aiConversations: 500,
    })
    expect(packages.professional.entitlements).toMatchObject({ businessSupport: true })
    // Nobody is shown them, and a new account cannot buy one.
    for (const audience of ["one", "business"] as const) {
      const shown = (await pricing.getCatalog({ includeInactive: false, audience })).find(
        (entry) => entry.application === "advertising"
      )!.packages
      expect(shown.some((pkg) => Object.values(NAMES).includes(pkg.name))).toBe(false)
    }
    await expect(
      service.createCheckoutIntent(actor(SHOP), {
        application: "advertising",
        packageId: packages.starter.id,
        interval: "yearly",
      })
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    // The pack of AI conversations stays on sale (the WhatsApp app's AI package uses it).
    const prices = await new AddonsService(database).prices()
    expect(
      Object.fromEntries(prices.map((price) => [price.code, price.yearlyPriceHalalas]))
    ).toMatchObject({ business_ai_pack: 150_000 })
  })

  it("opens what was paid for: the agent by its package, each module by itself", async () => {
    // A trial (the Ad Campaigns app on, nothing bought): everything, the AI for a few chats.
    await database.query(`update organizations set settings = $2::jsonb where id = $1`, [
      ORG,
      JSON.stringify({
        edition: "business",
        advertisingEnabled: true,
        advertisingTrialEndsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      }),
    ])
    expect(await plan()).toMatchObject({
      businessAgent: true,
      businessSupport: true,
      businessSales: true,
      businessAds: true,
      businessAccounting: true,
      businessAi: true,
      aiConversations: 100,
    })

    // The first AI package with the Sales module.
    await buy({ pkg: packages.starter, addons: ["business_sales"] })
    expect(await plan()).toMatchObject({
      businessAgent: true,
      businessAi: true,
      businessSupport: false,
      businessSales: true,
      businessAds: false,
      businessAccounting: false,
      invoicing: false,
      customRoles: false,
      aiConversations: 500,
      maxChannels: 2,
    })
    const sales = await new AddonsService(database).active(ORG, "business_sales")
    expect(sales?.interval).toBe("yearly")

    // Accounting added later, on its own: it brings the invoices with it.
    const more = await service.createAddonCheckout(actor(), {
      addonCode: "business_accounting",
      interval: "yearly",
    })
    expect(more.amount).toBe(200_000)
    mockPaid("pay_accounting", more.amount)
    await service.confirmCheckout(actor(), {
      checkoutId: more.checkoutId,
      moyasarPaymentId: "pay_accounting",
    })
    expect(await plan()).toMatchObject({ businessAccounting: true, invoicing: true })

    // The second package: support comes with it, and all the channels.
    await buy({ pkg: packages.professional })
    expect(await plan()).toMatchObject({
      businessSupport: true,
      businessSales: true,
      aiConversations: 1500,
      maxChannels: null,
    })
    // Everything.
    await buy({ pkg: packages.complete })
    expect(await plan()).toMatchObject({
      businessAgent: true,
      businessSupport: true,
      businessSales: true,
      businessAds: true,
      businessAccounting: true,
      customRoles: true,
      aiConversations: 4000,
    })
  })

  it("serves a customer without the AI agent: the base package with its modules", async () => {
    await buy({ pkg: packages.base, addons: ["business_sales", "business_accounting"] })
    expect(await plan()).toMatchObject({
      businessAgent: false,
      businessAi: false,
      businessSupport: false,
      businessSales: true,
      businessAds: false,
      businessAccounting: true,
    })
    // A module is not sold to an account with no Madar Business package running.
    await expect(
      service.createAddonCheckout(actor(SHOP), { addonCode: "business_sales", interval: "yearly" })
    ).rejects.toMatchObject({ code: "ADDON_UNAVAILABLE" })
  })

  it("covers the package's own users and sells more of them", async () => {
    const seats = new SeatAllowanceService(database, pricing)
    expect(await seats.get(ORG)).toMatchObject({ enforced: false })
    await buy({ pkg: packages.starter })
    expect(await seats.get(ORG)).toMatchObject({
      enforced: true,
      seats: 3,
      used: 1,
      canBuySeats: true,
      seatPriceHalalas: 60_000,
      discountPercent: 0,
    })
    // Three people fit; a fourth is refused until a user is added.
    await seats.assertCanAddUser(ORG, 2)
    await expect(seats.assertCanAddUser(ORG, 3)).rejects.toMatchObject({
      code: "SEAT_LIMIT_REACHED",
    })
    // Two more, for what is left of the year: 600 each at most.
    const more = await service.createSeatCheckout(actor(), { count: 2 })
    expect(more.amount).toBeGreaterThan(2 * 59_000)
    expect(more.amount).toBeLessThanOrEqual(2 * 60_000)
    mockPaid("pay_seats", more.amount)
    await service.confirmCheckout(actor(), {
      checkoutId: more.checkoutId,
      moyasarPaymentId: "pay_seats",
    })
    expect(await seats.get(ORG)).toMatchObject({ seats: 5 })
    await seats.assertCanAddUser(ORG, 4)
    // The renewal costs the package and its two added users.
    const renewed = await database.query<{ price_halalas: number; seats: number }>(
      `select price_halalas, seats from organization_subscriptions where organization_id = $1`,
      [ORG]
    )
    expect(renewed.rows[0]).toMatchObject({ price_halalas: 790_000 + 2 * 60_000, seats: 2 })
    // On a package with three users added.
    await buy({ pkg: packages.professional, seats: 3 })
    expect(await seats.get(ORG)).toMatchObject({ seats: 10 })
  })

  it("counts the month's AI conversations against the package, and a pack adds to them", async () => {
    let now = new Date("2026-12-10T09:00:00Z")
    const usage = new BusinessAiUsageService(database, () => now)
    await buy({ pkg: packages.starter })
    await database.query(`update platform_packages set entitlements = $2::jsonb where id = $1`, [
      packages.starter.id,
      JSON.stringify({ ...packages.starter.entitlements, aiConversations: 2 }),
    ])
    const chats = [randomUUID(), randomUUID(), randomUUID()]
    expect(await usage.allowance(ORG)).toMatchObject({
      month: "2026-12",
      used: 0,
      included: 2,
      limit: 2,
      reached: false,
    })
    // Many replies in one conversation count once.
    for (let reply = 0; reply < 3; reply += 1) {
      expect(await usage.canAnswer(ORG, chats[0])).toBe(true)
      await usage.record(ORG, chats[0], "reply", {
        model: "claude-opus-5-5",
        inputTokens: 4000,
        outputTokens: 300,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      })
    }
    expect((await usage.allowance(ORG)).used).toBe(1)
    await usage.record(ORG, chats[1], "flow", null)
    expect(await usage.allowance(ORG)).toMatchObject({ used: 2, reached: true })
    // Used up: a new conversation is not started, the month's own go on.
    expect(await usage.canAnswer(ORG, chats[2])).toBe(false)
    expect(await usage.canAnswer(ORG, chats[0])).toBe(true)

    // A pack: 1,000 more for this month.
    const pack = await service.createAddonCheckout(actor(), {
      addonCode: "business_ai_pack",
      interval: "yearly",
    })
    expect(pack.amount).toBe(150_000)
    mockPaid("pay_pack", pack.amount)
    await service.confirmCheckout(actor(), {
      checkoutId: pack.checkoutId,
      moyasarPaymentId: "pay_pack",
    })
    const packs = await database.query<{ month: string; conversations: number }>(
      `select month, conversations from biz_ai_packs where organization_id = $1`,
      [ORG]
    )
    expect(packs.rows).toHaveLength(1)
    expect(packs.rows[0].conversations).toBe(1000)
    // (The pack is written for the month it was paid in: the real clock's.)
    await database.query(`update biz_ai_packs set month = '2026-12' where organization_id = $1`, [
      ORG,
    ])
    expect(await usage.allowance(ORG)).toMatchObject({ packs: 1000, limit: 1002, reached: false })
    expect(await usage.canAnswer(ORG, chats[2])).toBe(true)
    // It is not a period: nothing is left running as an add-on.
    expect(await new AddonsService(database).active(ORG, "business_ai_pack")).toBeNull()

    // A new month starts from nothing, without last month's pack.
    now = new Date("2027-01-02T09:00:00Z")
    expect(await usage.allowance(ORG)).toMatchObject({
      month: "2027-01",
      used: 0,
      packs: 0,
      limit: 2,
    })
  })

  it("keeps what an older package had", async () => {
    // The one-price plan and the per-user الاحترافية were "professional": everything but
    // nothing new to buy. The per-user الأساسية was the CRM with its invoices.
    const older = (await pricing.getCatalog({ includeInactive: true, audience: "all" })).find(
      (entry) => entry.application === "advertising"
    )!.packages
    const basic = older.find((pkg) => pkg.id === "2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a01")!
    const pro = older.find((pkg) => pkg.id === "2b6f4d10-7c1a-4e52-9a3b-5d8e0f1c2a02")!
    expect(basic.isActive).toBe(false)
    // (pg-mem's "on conflict ... do update" is not relied on: the row is replaced.)
    const put = async (pkg: PlatformPackage) => {
      await database.query(`delete from organization_subscriptions where organization_id = $1`, [
        ORG,
      ])
      await database.query(
        `insert into organization_subscriptions
           (id, organization_id, application, status, billing_interval, price_halalas, currency,
            source, started_at, current_period_end, created_at, updated_at, package_id,
            package_name, extra_branches, seats)
         values ($1, $2, 'advertising', 'active', 'yearly', 0, 'SAR', 'admin', $5, $6, $5, $5,
            $3, $4, 0, 5)`,
        [randomUUID(), ORG, pkg.id, pkg.name, new Date(), new Date(Date.now() + 30 * 86_400_000)]
      )
    }
    await put(basic)
    expect(await plan()).toMatchObject({
      businessSales: true,
      businessAccounting: true,
      businessAgent: false,
      businessAds: false,
      businessAi: false,
    })
    await put(pro)
    expect(await plan()).toMatchObject({
      businessSales: true,
      businessAccounting: true,
      businessAgent: true,
      businessSupport: true,
      businessAds: true,
      businessAi: false,
      aiConversations: null,
    })
  })
})
