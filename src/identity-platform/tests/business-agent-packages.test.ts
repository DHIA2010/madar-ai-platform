// @vitest-environment node

// Madar Business sold around its AI agent (migration 250): three AI packages with their own
// users, modules paid in the same checkout, a base package for a customer without the AI, the
// complete package, more users in the middle of a period, what each opens, and the month's AI
// conversations with their packs (Moyasar stubbed).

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
import { AddonsService } from "../subscriptions/addons"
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
// A checkout paid in full: what was bought is on the account afterwards.
async function buy(input: {
  pkg: PlatformPackage
  interval?: "monthly" | "yearly"
  addons?: string[]
  seats?: number
}) {
  const intent = await service.createCheckoutIntent(actor(), {
    application: "advertising",
    packageId: input.pkg.id,
    interval: input.interval ?? "yearly",
    addons: input.addons,
    seats: input.seats,
  })
  const id = `pay_${randomUUID()}`
  mockPaid(id, intent.amount)
  const done = await service.confirmCheckout(actor(), {
    checkoutId: intent.checkoutId,
    moyasarPaymentId: id,
  })
  expect(done.status).toBe("paid")
  return intent
}
const plan = () => loadOrganizationEntitlements(database, ORG)
const amountOf = async (input: Parameters<typeof service.createCheckoutIntent>[1]) =>
  (await service.createCheckoutIntent(actor(), input)).amount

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
  const business = (
    await pricing.getCatalog({ includeInactive: false, audience: "business" })
  ).find((entry) => entry.application === "advertising")!.packages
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
  it("offers Madar Business the five packages, and the per-user ones no more", async () => {
    const business = (
      await pricing.getCatalog({ includeInactive: false, audience: "business" })
    ).find((entry) => entry.application === "advertising")!.packages
    expect(business.map((pkg) => pkg.name)).toEqual(Object.values(NAMES))
    expect(business.map((pkg) => [pkg.monthlyPriceHalalas, pkg.yearlyPriceHalalas])).toEqual([
      [79_000, 790_000],
      [120_000, 1_200_000],
      [170_000, 1_700_000],
      [29_000, 290_000],
      [210_000, 2_100_000],
    ])
    expect(packages.starter.entitlements).toMatchObject({
      businessAgent: true,
      businessAi: true,
      includedUsers: 3,
      aiConversations: 500,
      maxChannels: 2,
    })
    expect(packages.starter.entitlements.businessSupport).toBeUndefined()
    expect(packages.professional.entitlements).toMatchObject({
      businessSupport: true,
      includedUsers: 7,
      aiConversations: 1500,
    })
    expect(packages.enterprise.entitlements).toMatchObject({
      customRoles: true,
      includedUsers: 15,
      aiConversations: 4000,
    })
    // Madar One never sees them.
    const one = (await pricing.getCatalog({ includeInactive: false, audience: "one" })).find(
      (entry) => entry.application === "advertising"
    )!.packages
    expect(one.some((pkg) => Object.values(NAMES).includes(pkg.name))).toBe(false)
    // The module prices and the pack's.
    const prices = await new AddonsService(database).prices()
    expect(
      Object.fromEntries(prices.map((price) => [price.code, price.yearlyPriceHalalas]))
    ).toMatchObject({
      business_sales: 200_000,
      business_ads: 200_000,
      business_accounting: 200_000,
      business_ai_pack: 150_000,
    })
  })

  it("prices a package with its modules and extra users in one checkout", async () => {
    const base = { application: "advertising" as const, interval: "yearly" as const }
    // The AI agent alone: 7,900 / 12,000 / 17,000 a year.
    expect(await amountOf({ ...base, packageId: packages.starter.id })).toBe(790_000)
    expect(await amountOf({ ...base, packageId: packages.professional.id })).toBe(1_200_000)
    expect(await amountOf({ ...base, packageId: packages.enterprise.id })).toBe(1_700_000)
    // With modules: 2,000 each.
    expect(
      await amountOf({ ...base, packageId: packages.professional.id, addons: ["business_sales"] })
    ).toBe(1_400_000)
    expect(
      await amountOf({
        ...base,
        packageId: packages.starter.id,
        addons: ["business_sales", "business_ads", "business_accounting"],
      })
    ).toBe(1_390_000)
    // Without the AI agent: the first module comes to 4,900, each further one 2,000.
    expect(
      await amountOf({ ...base, packageId: packages.base.id, addons: ["business_sales"] })
    ).toBe(490_000)
    expect(
      await amountOf({
        ...base,
        packageId: packages.base.id,
        addons: ["business_sales", "business_ads", "business_accounting"],
      })
    ).toBe(890_000)
    await expect(amountOf({ ...base, packageId: packages.base.id })).rejects.toMatchObject({
      code: "MODULE_REQUIRED",
    })
    // Everything: 21,000, and modules are not sold on top of it.
    expect(await amountOf({ ...base, packageId: packages.complete.id })).toBe(2_100_000)
    await expect(
      amountOf({ ...base, packageId: packages.complete.id, addons: ["business_sales"] })
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    // Only the modules go in a package's checkout.
    await expect(
      amountOf({ ...base, packageId: packages.starter.id, addons: ["business_ai_pack"] })
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    await expect(
      amountOf({ ...base, packageId: packages.starter.id, addons: ["whatsapp_daily_report"] })
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
    // Each user beyond the package's own: 600 a year, 60 a month.
    expect(await amountOf({ ...base, packageId: packages.starter.id, seats: 2 })).toBe(910_000)
    expect(
      await amountOf({
        application: "advertising",
        interval: "monthly",
        packageId: packages.professional.id,
        seats: 1,
        addons: ["business_ads"],
      })
    ).toBe(120_000 + 6_000 + 20_000)
    // A Madar One account cannot buy them.
    await expect(
      service.createCheckoutIntent(actor(SHOP), { ...base, packageId: packages.starter.id })
    ).rejects.toMatchObject({ code: "PACKAGE_NOT_PURCHASABLE" })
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
    // Bought with extra users from the start.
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
