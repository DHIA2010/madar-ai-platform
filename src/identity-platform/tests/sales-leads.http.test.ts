// @vitest-environment node
//
// madar.my's "talk to sales" form: the lead is stored and emailed to the sales inboxes. A new
// account is emailed to them too.

import type { AddressInfo } from "node:net"

import { newDb } from "pg-mem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createIdentityPlatform } from "../bootstrap/create-identity-platform"
import { runIdentityMigrations } from "../infrastructure/postgres/migration-runner"
import type { InMemoryEmailGateway } from "../infrastructure/email/in-memory-email-gateway"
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

async function submitLead(body: Record<string, unknown>) {
  const response = await fetch(`${baseUrl}/v1/public/sales-leads`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://madar.my" },
    body: JSON.stringify(body),
  })
  return response
}

async function storedLeads() {
  const rows = await database.query<{ company_name: string; phone: string; email: string | null }>(
    "select company_name, phone, email from sales_leads order by created_at"
  )
  return rows.rows
}

describe("sales leads", () => {
  it("stores the request and emails it to the sales inbox, without signing in", async () => {
    const response = await submitLead({
      companyName: "مؤسسة الريم",
      phone: "٠٥٥ ١٢٣ ٤٥٦٧",
      email: "",
    })
    expect(response.status).toBe(201)
    // madar.my may call the API from the browser.
    expect(response.headers.get("access-control-allow-origin")).toBe("https://madar.my")

    expect(await storedLeads()).toEqual([
      { company_name: "مؤسسة الريم", phone: "0551234567", email: null },
    ])
    const sent = (container.emailGateway as InMemoryEmailGateway).sent.filter(
      (mail) => mail.kind === "sales_lead"
    )
    expect(sent).toMatchObject([
      { to: "support@madar.my", companyName: "مؤسسة الريم", phone: "0551234567" },
      { to: "madarintelligence@gmail.com", companyName: "مؤسسة الريم", phone: "0551234567" },
    ])
    expect(sent[0]).toMatchObject({ leadKind: "website", source: "مباشر" })
  })

  it("emails the sales inboxes when a new account is created", async () => {
    const response = await fetch(`${baseUrl}/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@reem.sa",
        password: "a-long-password-123",
        fullName: "Reem Owner",
        organizationName: "Reem Trading",
        attribution: {
          first: { source: "snapchat", campaign: "sales_leads", at: "2026-11-13T10:00:00+03:00" },
          last: { source: "snapchat", campaign: "sales_leads", at: "2026-11-13T10:00:00+03:00" },
        },
      }),
    })
    expect(response.status).toBe(201)

    const signups = () =>
      (container.emailGateway as InMemoryEmailGateway).sent.filter(
        (mail) => mail.kind === "sales_lead"
      )
    await vi.waitFor(() => expect(signups()).toHaveLength(2))
    expect(signups()).toMatchObject([
      {
        to: "support@madar.my",
        leadKind: "signup",
        companyName: "Reem Trading",
        email: "owner@reem.sa",
        source: "snapchat / sales_leads",
      },
      { to: "madarintelligence@gmail.com", leadKind: "signup" },
    ])
  })

  it("attaches the meeting booked right after, once", async () => {
    const created = await submitLead({ companyName: "شركة النخبة", phone: "0501112222" })
    const { id } = (await created.json()) as { id: string }

    const book = (startTime: string) =>
      fetch(`${baseUrl}/v1/public/sales-leads/${id}/meeting`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://madar.my" },
        body: JSON.stringify({ startTime, uid: "cal-booking-1" }),
      })
    expect((await book("2026-11-10T09:00:00.000Z")).status).toBe(204)
    // A second call can't move it.
    expect((await book("2026-12-01T09:00:00.000Z")).status).toBe(204)

    const rows = await database.query<{ meeting_at: string | Date; meeting_uid: string }>(
      "select meeting_at, meeting_uid from sales_leads where id = $1",
      [id]
    )
    expect(new Date(rows.rows[0].meeting_at).toISOString()).toBe("2026-11-10T09:00:00.000Z")
    expect(rows.rows[0].meeting_uid).toBe("cal-booking-1")

    // An unknown lead is ignored without saying so; a bad time is rejected.
    const unknown = await fetch(
      `${baseUrl}/v1/public/sales-leads/00000000-0000-4000-8000-000000000000/meeting`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ startTime: "2026-11-10T09:00:00.000Z" }),
      }
    )
    expect(unknown.status).toBe(204)
    const invalid = await fetch(`${baseUrl}/v1/public/sales-leads/${id}/meeting`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ startTime: "tomorrow" }),
    })
    expect(invalid.status).toBe(400)
  })

  it("keeps the kind of business on the lead, and refuses one it doesn't know", async () => {
    const created = await submitLead({
      companyName: "مطعم الديوان",
      phone: "0553334444",
      businessType: "restaurant",
    })
    expect(created.status).toBe(201)
    const lead = await database.query<{ tags: unknown }>(
      "SELECT tags FROM crm_leads WHERE company_name = $1",
      ["مطعم الديوان"]
    )
    const tags = lead.rows[0]?.tags
    expect(typeof tags === "string" ? JSON.parse(tags) : tags).toEqual(["مطعم أو مقهى"])

    // Madar Business's own contact page marks its leads.
    const business = await submitLead({
      companyName: "شركة النور للبرمجيات",
      phone: "0555556666",
      businessType: "b2b",
      contactName: "  سارة الأحمد ",
    })
    expect(business.status).toBe(201)
    const tagged = await database.query<{ tags: unknown; contact_name: string | null }>(
      "SELECT tags, contact_name FROM crm_leads WHERE company_name = $1",
      ["شركة النور للبرمجيات"]
    )
    const businessTags = tagged.rows[0]?.tags
    expect(typeof businessTags === "string" ? JSON.parse(businessTags) : businessTags).toEqual([
      "مدار للأعمال",
    ])
    // The person's name is the lead's contact name, not a tag.
    expect(tagged.rows[0]?.contact_name).toBe("سارة الأحمد")

    const unknown = await submitLead({
      companyName: "شركة",
      phone: "0551234567",
      businessType: "job_seeker",
    })
    expect(unknown.status).toBe(400)
  })

  it("rejects a missing company name or a bad phone, and quietly drops bots", async () => {
    expect((await submitLead({ companyName: "", phone: "0551234567" })).status).toBe(400)
    expect((await submitLead({ companyName: "شركة", phone: "12" })).status).toBe(400)
    expect(
      (await submitLead({ companyName: "شركة", phone: "0551234567", email: "not-an-email" })).status
    ).toBe(400)

    const bot = await submitLead({ companyName: "Spam", phone: "0551234567", website: "x.com" })
    expect(bot.status).toBe(201)
    expect(await storedLeads()).toEqual([])
  })
})
