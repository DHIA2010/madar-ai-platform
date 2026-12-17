// OpenAI's Ads API for ChatGPT ads (https://developers.openai.com/ads). A key made in ChatGPT
// Ads Manager → Settings belongs to one ad account and is sent as a bearer token. Lists page with
// `after` / `has_more` / `last_id`; insights take one date range and return rows per campaign, ad
// group or ad (spend in major currency units). 600 requests a minute per endpoint.

const DEFAULT_BASE_URL = "https://api.ads.openai.com/v1"
const LIST_LIMIT = 500
const INSIGHTS_LIMIT = 2000

export type ChatGptAdsLevel = "campaign" | "ad_group" | "ad"

export interface ChatGptAdAccount {
  id: string
  name: string | null
  currencyCode: string | null
  timeZone: string | null
  status: string | null
}

export class ChatGptAdsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null
  ) {
    super(message)
  }
}

type Json = Record<string, unknown>

// The daily numbers Madar keeps for each campaign, ad group and ad.
export const CHATGPT_INSIGHT_FIELDS = [
  "impressions",
  "clicks",
  "spend",
  "ctr",
  "cpc",
  "cpm",
  "conversions",
  "order_created_attributed_sales",
] as const

export class ChatGptAdsApi {
  private readonly baseUrl: string

  // fetchImpl: for tests; without it the global fetch is looked up on each call.
  constructor(
    private readonly fetchImpl?: typeof fetch,
    baseUrl = process.env.CHATGPT_ADS_API_BASE_URL ?? DEFAULT_BASE_URL
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "")
  }

  private async request(
    apiKey: string,
    method: "GET" | "POST",
    path: string,
    query: Array<[string, string]> = []
  ): Promise<Json> {
    const url = new URL(`${this.baseUrl}${path}`)
    for (const [key, value] of query) url.searchParams.append(key, value)
    const response = await (this.fetchImpl ?? fetch)(url, {
      method,
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
    })
    const text = await response.text()
    let body: Json = {}
    try {
      body = text ? (JSON.parse(text) as Json) : {}
    } catch {
      body = {}
    }
    if (!response.ok) {
      const error = (body.error as Json | undefined) ?? body
      throw new ChatGptAdsApiError(
        String(error.message ?? `ChatGPT Ads API ${response.status}`).slice(0, 500),
        response.status,
        typeof error.code === "string" ? error.code : null
      )
    }
    return body
  }

  async getAdAccount(apiKey: string): Promise<ChatGptAdAccount> {
    const body = await this.request(apiKey, "GET", "/ad_account")
    return {
      id: String(body.id ?? ""),
      name: typeof body.name === "string" ? body.name : null,
      currencyCode: typeof body.currency_code === "string" ? body.currency_code : null,
      timeZone: typeof body.timezone === "string" ? body.timezone : null,
      status: typeof body.status === "string" ? body.status : null,
    }
  }

  // Every item of a list, page by page.
  async listAll(
    apiKey: string,
    path: "/campaigns" | "/ad_groups" | "/ads",
    filter: Array<[string, string]> = []
  ): Promise<Json[]> {
    const items: Json[] = []
    let after: string | null = null
    for (let page = 0; page < 200; page += 1) {
      const query: Array<[string, string]> = [...filter, ["limit", String(LIST_LIMIT)]]
      if (after) query.push(["after", after])
      const body = await this.request(apiKey, "GET", path, query)
      const data = Array.isArray(body.data) ? (body.data as Json[]) : []
      items.push(...data)
      if (body.has_more !== true || typeof body.last_id !== "string") break
      after = body.last_id
    }
    return items
  }

  // Daily rows for every campaign, ad group or ad of the account over [since, until] (days in
  // the account's own time zone).
  async dailyInsights(
    apiKey: string,
    input: { level: ChatGptAdsLevel; since: string; until: string; timeZone: string | null }
  ): Promise<Json[]> {
    const range: Json = { type: "date_range", since: input.since, until: input.until }
    if (input.timeZone) range.timezone = input.timeZone
    const rows: Json[] = []
    let after: string | null = null
    for (let page = 0; page < 500; page += 1) {
      const query: Array<[string, string]> = [
        ["time_granularity", "daily"],
        ["aggregation_level", input.level],
        ["time_ranges[]", JSON.stringify(range)],
        ["limit", String(INSIGHTS_LIMIT)],
        ...CHATGPT_INSIGHT_FIELDS.map((field): [string, string] => ["fields[]", field]),
      ]
      if (after) query.push(["after", after])
      const body = await this.request(apiKey, "GET", "/ad_account/insights", query)
      const data = Array.isArray(body.data) ? (body.data as Json[]) : []
      rows.push(...data)
      if (body.has_more !== true || typeof body.last_id !== "string") break
      after = body.last_id
    }
    return rows
  }

  // Switches a campaign, ad group or ad on or off.
  async setStatus(
    apiKey: string,
    input: { level: ChatGptAdsLevel; id: string; active: boolean }
  ): Promise<void> {
    const collection =
      input.level === "campaign" ? "campaigns" : input.level === "ad_group" ? "ad_groups" : "ads"
    await this.request(
      apiKey,
      "POST",
      `/${collection}/${encodeURIComponent(input.id)}/${input.active ? "activate" : "pause"}`
    )
  }
}

// An insights row's day ("2026-12-01"), from its start time or readable time.
export function insightDay(row: Json): string | null {
  for (const key of ["start_time", "readable_time", "date"]) {
    const value = row[key]
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
    if (typeof value === "number" && Number.isFinite(value)) {
      return new Date(value * 1000).toISOString().slice(0, 10)
    }
  }
  return null
}
