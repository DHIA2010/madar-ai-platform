// @vitest-environment node

// The HubSpot connector (business/crm/hubspot.ts): its sign-in addresses, and one read of an
// account's contacts, companies, deals and notes into the rows Madar Business takes (HubSpot
// stubbed).
import { describe, expect, it } from "vitest"

import { HubSpotCrmConnector } from "../business/crm/hubspot"

const client = {
  clientId: "client-1",
  clientSecret: "secret-1",
  redirectUri: "https://api.madar.test/v1/public/business/crm/callback",
}

interface Call {
  method: string
  url: URL
  body: string
  auth: string | null
}

function stub(refuse: string[] = []) {
  const calls: Call[] = []
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    calls.push({
      method: init?.method ?? "GET",
      url,
      body: typeof init?.body === "string" ? init.body : "",
      auth: headers.get("authorization"),
    })
    const path = url.pathname
    if (refuse.some((part) => path.endsWith(part))) {
      return json(
        { status: "error", message: "This app hasn't been granted all required scopes" },
        403
      )
    }
    if (path === "/oauth/v1/token") {
      const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "")
      if (form.get("code") === "bad") return json({ message: "missing or unknown auth code" }, 400)
      return json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 1800 })
    }
    if (path.startsWith("/oauth/v1/access-tokens/")) {
      return json({ user: "owner@company.sa", hub_domain: "company.sa", hub_id: 42 })
    }
    if (path === "/crm/v3/properties/contacts") {
      return json({
        results: [
          {
            name: "lifecyclestage",
            label: "Lifecycle Stage",
            options: [
              { label: "Lead", value: "lead" },
              { label: "Marketing Qualified Lead", value: "marketingqualifiedlead" },
              { label: "Sales Qualified Lead", value: "salesqualifiedlead" },
              { label: "Customer", value: "customer" },
            ],
          },
          {
            name: "hs_lead_status",
            label: "Lead Status",
            options: [
              { label: "New", value: "NEW" },
              { label: "Attempted to Contact", value: "ATTEMPTED_TO_CONTACT" },
              { label: "Unqualified", value: "UNQUALIFIED" },
            ],
          },
          { name: "utm_campaign", label: "UTM Campaign", options: [] },
        ],
      })
    }
    if (path === "/crm/v3/properties/deals") return json({ results: [] })
    if (path === "/crm/v3/owners") {
      return json({
        results: [{ id: "7", firstName: "ريم", lastName: "العتيبي", email: "r@c.sa" }],
      })
    }
    if (path === "/crm/v3/objects/companies") {
      return json({
        results: [
          { id: "100", properties: { name: "شركة البيان", domain: "albayan.sa", city: "الرياض" } },
        ],
      })
    }
    if (path === "/crm/v3/objects/contacts") {
      // Two pages, to prove the paging.
      if (!url.searchParams.get("after")) {
        return json({
          results: [
            {
              id: "1",
              properties: {
                firstname: "سارة",
                lastname: "الحربي",
                email: "sara@albayan.sa",
                mobilephone: "0551230001",
                lifecyclestage: "marketingqualifiedlead",
                hs_lead_status: "ATTEMPTED_TO_CONTACT",
                hubspot_owner_id: "7",
                associatedcompanyid: "100",
                createdate: "2026-12-01T10:00:00.000Z",
                lastmodifieddate: "2026-12-10T10:00:00.000Z",
                hs_analytics_source: "PAID_SOCIAL",
                hs_analytics_source_data_1: "Facebook",
                hs_analytics_source_data_2: "Lead Gen - Riyadh",
              },
            },
          ],
          paging: { next: { after: "1" } },
        })
      }
      return json({
        results: [
          {
            id: "2",
            properties: {
              firstname: "فهد",
              email: "fahad@x.sa",
              phone: "0551230002",
              lifecyclestage: "lead",
              hs_lead_status: "UNQUALIFIED",
              hs_analytics_source: "PAID_SEARCH",
              hs_analytics_source_data_1: "Brand Search",
              hs_google_click_id: "gclid-9",
              utm_campaign: "Own UTM",
              lastmodifieddate: "2026-12-12T10:00:00.000Z",
            },
          },
        ],
      })
    }
    if (path === "/crm/v3/pipelines/deals") {
      return json({
        results: [
          {
            stages: [
              {
                id: "s2",
                label: "Closed Won",
                displayOrder: 2,
                metadata: { isClosed: "true", probability: "1.0" },
              },
              {
                id: "s1",
                label: "عرض توضيحي",
                displayOrder: 0,
                metadata: { isClosed: "false", probability: "0.4" },
              },
              {
                id: "s3",
                label: "Closed Lost",
                displayOrder: 3,
                metadata: { isClosed: "true", probability: "0.0" },
              },
            ],
          },
        ],
      })
    }
    if (path === "/crm/v3/objects/deals") {
      return json({
        results: [
          {
            id: "1",
            properties: {
              dealname: "اشتراك سنوي",
              dealstage: "s1",
              amount: "12000",
              closedate: "2026-12-30T00:00:00.000Z",
              createdate: "2026-12-05T00:00:00.000Z",
              hs_is_closed: "false",
              hubspot_owner_id: "7",
            },
            associations: {
              contacts: { results: [{ id: "1", type: "deal_to_contact" }] },
              companies: { results: [{ id: "100", type: "deal_to_company" }] },
            },
          },
        ],
      })
    }
    if (path === "/crm/v3/objects/notes") {
      return json({
        results: [
          {
            id: "55",
            properties: {
              hs_note_body: "<p>طلبت عرضًا</p><p>نعود الخميس</p>",
              hs_timestamp: "2026-12-06T09:00:00.000Z",
              hubspot_owner_id: "7",
            },
            associations: { contacts: { results: [{ id: "1" }] } },
          },
        ],
      })
    }
    return json({ results: [] })
  }) as typeof fetch
  return { calls, fetchImpl }
}

const session = { accessToken: "access-1", apiDomain: "https://api.hubapi.com", key: "org-1" }

describe("HubSpotCrmConnector", () => {
  it("sends the person to HubSpot with the scopes a free account can give, and signs in", async () => {
    const { calls, fetchImpl } = stub()
    const hubspot = new HubSpotCrmConnector(fetchImpl)
    const url = new URL(hubspot.authorizeUrl(client, "state-1"))
    expect(url.origin + url.pathname).toBe("https://app.hubspot.com/oauth/authorize")
    expect(url.searchParams.get("redirect_uri")).toBe(client.redirectUri)
    expect(url.searchParams.get("state")).toBe("state-1")
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "oauth",
      "crm.objects.contacts.read",
      "crm.objects.companies.read",
      "crm.objects.deals.read",
      "crm.objects.owners.read",
    ])
    expect(url.searchParams.get("optional_scope")).toContain("crm.objects.quotes.read")

    const tokens = await hubspot.exchange(client, { code: "good" })
    expect(tokens).toMatchObject({ refreshToken: "refresh-1", accessToken: "access-1" })
    const sent = new URLSearchParams(calls[0].body)
    expect(calls[0].url.href).toBe("https://api.hubapi.com/oauth/v1/token")
    expect(sent.get("grant_type")).toBe("authorization_code")
    expect(sent.get("client_secret")).toBe("secret-1")
    await expect(hubspot.exchange(client, { code: "bad" })).rejects.toMatchObject({
      signedOut: true,
    })
    expect(await hubspot.account(session)).toBe("owner@company.sa")
    expect((await hubspot.renew(client, { refreshToken: "refresh-1" })).accessToken).toBe(
      "access-1"
    )
  })

  it("reads contacts as potential customers, with companies, deals and who was in touch", async () => {
    const { calls, fetchImpl } = stub()
    const read = await new HubSpotCrmConnector(fetchImpl).read(session)

    // Each contact, with where it stands and the ad that brought it.
    expect(read.leads).toHaveLength(2)
    expect(read.leads[0]).toMatchObject({
      externalId: "hubspot:contact:1",
      fullName: "سارة الحربي",
      company: "شركة البيان",
      phone: "0551230001",
      // Marketing qualified it: that stands over sales's own status.
      status: "Marketing Qualified Lead",
      owner: "ريم العتيبي",
      utmSource: "facebook",
      utmMedium: "paid_social",
      utmCampaign: "Lead Gen - Riyadh",
    })
    expect(read.leads[1]).toMatchObject({
      externalId: "hubspot:contact:2",
      // Sales ruled it out while it was still a lead.
      status: "Unqualified",
      utmSource: "google",
      utmMedium: "cpc",
      // The company's own utm field comes before HubSpot's guess.
      utmCampaign: "Own UTM",
      clickId: "gclid-9",
      clickIdType: "google",
    })
    expect(read.contacts[0]).toMatchObject({
      externalId: "hubspot:contact:1",
      customerExternalId: "hubspot:company:100",
    })
    expect(read.accounts).toMatchObject([
      { externalId: "hubspot:company:100", name: "شركة البيان", city: "الرياض" },
    ])

    // The deal, by its stage's own name, joined to its contact and its company.
    expect(read.deals).toMatchObject([
      {
        externalId: "hubspot:deal:1",
        title: "اشتراك سنوي",
        stage: "عرض توضيحي",
        amount: "12000",
        company: "شركة البيان",
        leadExternalId: "hubspot:contact:1",
        customerExternalId: "hubspot:company:100",
        owner: "ريم العتيبي",
        closedAt: null,
      },
    ])
    // The stage names in the pipeline's own order, and which ones close a deal.
    expect(read.labels.deal).toEqual(["عرض توضيحي", "Closed Won", "Closed Lost"])
    expect(read.closed).toEqual({ won: ["Closed Won"], lost: ["Closed Lost"] })
    expect(read.labels.lead).toContain("Marketing Qualified Lead")

    // A note, as plain text, on the contact it is about.
    expect(read.activities).toMatchObject([
      {
        externalId: "hubspot:note:55",
        kind: "note",
        subject: "طلبت عرضًا",
        body: "طلبت عرضًا\nنعود الخميس",
        owner: "ريم العتيبي",
        refs: ["hubspot:contact:1"],
      },
    ])
    expect(read.skipped).toEqual([])
    expect(read.latest?.toISOString()).toBe("2026-12-12T10:00:00.000Z")
    // Every call carries the company's own sign-in, and only to HubSpot's API.
    expect(calls.every((call) => call.url.origin === "https://api.hubapi.com")).toBe(true)
    expect(calls.every((call) => call.auth === "Bearer access-1")).toBe(true)
  })

  it("keeps the rest when HubSpot will not give a part", async () => {
    const { fetchImpl } = stub(["/objects/quotes", "/objects/calls", "/pipelines/deals"])
    const read = await new HubSpotCrmConnector(fetchImpl).read(session)
    expect(read.leads).toHaveLength(2)
    expect(read.deals).toHaveLength(1)
    // Without the pipelines the deal keeps HubSpot's own stage id.
    expect(read.deals[0].stage).toBe("s1")
    expect(read.skipped.sort()).toEqual(["Calls", "Pipelines", "Quotes"])
    expect(read.warning).toContain("HubSpot")
  })
})
