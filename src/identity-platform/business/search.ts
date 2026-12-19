import { randomBytes, randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import {
  EnvironmentFirstGoogleAnalyticsOAuthCredentialsProvider,
  type GoogleAnalyticsOAuthCredentialsProvider,
} from "../google-analytics-oauth/google-analytics-credentials"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { SearchConsoleClient } from "../seo/search-console"
import { normalizeKeyword, type SeoReportQuery, type SeoService } from "../seo/service"

// Madar Business: a company's own Google Search Console. The company's person signs in with
// Google and allows read-only access; Madar keeps the refresh token sealed, and reads the
// property that person picked. Only properties that Google account itself can read are ever
// offered, so a company sees its own sites and nobody else's. The Google sign-in is the same
// OAuth client Madar's Google Analytics connection uses, with the Search Console scope.

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly"
const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const STATE_MINUTES = 15
const MAX_KEYWORDS = 50
const CALLBACK_PATH = "/v1/public/business/search/callback"

type Fetch = typeof fetch

const notValid = (message: string) =>
  new IdentityError("BUSINESS_SEARCH_NOT_VALID", 400, "validation", message)
const notConnected = () =>
  new IdentityError(
    "BUSINESS_SEARCH_NOT_CONNECTED",
    409,
    "business",
    "Search Console is not connected for this organization."
  )

// Where the app is, for the way back after Google.
function appUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    "http://localhost:3000"
  ).replace(/\/$/, "")
}

export class BusinessSearchService {
  private tokens = new Map<string, { value: string; expiresAt: number }>()

  constructor(
    private readonly db: PostgresDatabase,
    private readonly seo: SeoService,
    private readonly seal: (plain: string) => string,
    private readonly open: (sealed: string) => string,
    private readonly credentials: GoogleAnalyticsOAuthCredentialsProvider = new EnvironmentFirstGoogleAnalyticsOAuthCredentialsProvider(),
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => Date = () => new Date()
  ) {}

  // Madar's Google sign-in, or null where it is not set up (a local machine).
  private async client(): Promise<{
    clientId: string
    clientSecret: string
    redirectUri: string
  } | null> {
    try {
      const loaded = await this.credentials.load()
      const own = process.env.BUSINESS_SEARCH_REDIRECT_URI?.trim()
      // The same server that takes the Analytics callback takes this one.
      const origin = loaded.redirectUri ? new URL(loaded.redirectUri).origin : null
      const redirectUri = own || (origin ? `${origin}${CALLBACK_PATH}` : null)
      if (!redirectUri) return null
      return { clientId: loaded.clientId, clientSecret: loaded.clientSecret, redirectUri }
    } catch {
      return null
    }
  }

  private async row(organizationId: string) {
    const found = await this.db.query<{
      sealed_refresh_token: string | null
      google_email: string | null
      site_url: string | null
      connected_at: Date | string | null
    }>(
      `select sealed_refresh_token, google_email, site_url, connected_at
       from biz_search_console where organization_id = $1`,
      [organizationId]
    )
    return found.rows[0] ?? null
  }

  // The Google page to send the person to. The state ties the answer back to this organization.
  async start(organizationId: string, userId: string) {
    const client = await this.client()
    if (!client) throw notValid("Google sign-in is not set up on this server.")
    const state = randomBytes(24).toString("hex")
    await this.db.query(`delete from biz_google_states where created_at < $1`, [
      new Date(this.now().getTime() - STATE_MINUTES * 60_000),
    ])
    await this.db.query(
      `insert into biz_google_states (state, organization_id, user_id, created_at)
       values ($1, $2, $3, $4)`,
      [state, organizationId, userId, this.now()]
    )
    const url = new URL(AUTHORIZE_URL)
    url.searchParams.set("client_id", client.clientId)
    url.searchParams.set("redirect_uri", client.redirectUri)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("scope", `${SCOPE} openid email`)
    // A refresh token, every time (Google gives it only with a fresh consent).
    url.searchParams.set("access_type", "offline")
    url.searchParams.set("prompt", "consent")
    url.searchParams.set("state", state)
    return { url: url.toString() }
  }

  // Google's answer. Always ends on the app's page, with what happened in the address.
  async callback(input: { code?: string; state?: string; error?: string }): Promise<string> {
    const back = (result: string) => `${appUrl()}/business/search/?google=${result}`
    if (!input.state) return back("failed")
    const found = await this.db.query<{ organization_id: string; created_at: Date | string }>(
      `select organization_id, created_at from biz_google_states where state = $1`,
      [input.state]
    )
    await this.db.query(`delete from biz_google_states where state = $1`, [input.state])
    const state = found.rows[0]
    const fresh =
      state && this.now().getTime() - new Date(state.created_at).getTime() < STATE_MINUTES * 60_000
    if (!state || !fresh) return back("expired")
    if (input.error || !input.code) return back("declined")
    const client = await this.client()
    if (!client) return back("failed")
    try {
      const response = await this.fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: input.code,
          client_id: client.clientId,
          client_secret: client.clientSecret,
          redirect_uri: client.redirectUri,
        }).toString(),
      })
      const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
      const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token : null
      const granted = String(json.scope ?? "")
      if (!response.ok || !refreshToken) return back("failed")
      // The person unticked the Search Console box on Google's page.
      if (!granted.includes("webmasters")) return back("declined")
      let email: string | null = null
      if (typeof json.id_token === "string") {
        try {
          const claims = JSON.parse(
            Buffer.from(json.id_token.split(".")[1] ?? "", "base64url").toString("utf8")
          ) as { email?: string }
          email = claims.email ?? null
        } catch {
          email = null
        }
      }
      await this.db.query(
        `insert into biz_search_console (organization_id, sealed_refresh_token, google_email,
           site_url, connected_at, updated_at)
         values ($1, $2, $3, null, $4, $4)
         on conflict (organization_id) do update set
           sealed_refresh_token = excluded.sealed_refresh_token,
           google_email = excluded.google_email, site_url = null,
           connected_at = excluded.connected_at, updated_at = excluded.updated_at`,
        [state.organization_id, this.seal(refreshToken), email, this.now()]
      )
      this.tokens.delete(state.organization_id)
      if (typeof json.access_token === "string") {
        this.tokens.set(state.organization_id, {
          value: json.access_token,
          expiresAt: this.now().getTime() + Number(json.expires_in ?? 3600) * 1000,
        })
      }
      // One property: it is the one. Several: the person picks on the page.
      const sites = await this.reader(state.organization_id, refreshToken).sites()
      if (sites.length === 1) {
        await this.db.query(
          `update biz_search_console set site_url = $2 where organization_id = $1`,
          [state.organization_id, sites[0].siteUrl]
        )
      }
      return back("connected")
    } catch (error) {
      console.error("[business] the Search Console sign-in failed", error)
      return back("failed")
    }
  }

  private async accessToken(organizationId: string, refreshToken: string) {
    const cached = this.tokens.get(organizationId)
    if (cached && cached.expiresAt > this.now().getTime() + 60_000) return cached.value
    const client = await this.client()
    if (!client) throw notValid("Google sign-in is not set up on this server.")
    const response = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }).toString(),
    })
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || typeof json.access_token !== "string") {
      // Access was withdrawn in the Google account: the page asks to connect again.
      throw new IdentityError(
        "BUSINESS_SEARCH_ACCESS_LOST",
        409,
        "business",
        "Google no longer allows reading this Search Console. Connect it again."
      )
    }
    this.tokens.set(organizationId, {
      value: json.access_token,
      expiresAt: this.now().getTime() + Number(json.expires_in ?? 3600) * 1000,
    })
    return json.access_token
  }

  private reader(organizationId: string, refreshToken: string) {
    return new SearchConsoleClient(
      { accessToken: () => this.accessToken(organizationId, refreshToken) },
      this.fetchImpl
    )
  }

  async status(organizationId: string) {
    const [client, row] = await Promise.all([this.client(), this.row(organizationId)])
    const connected = Boolean(row?.sealed_refresh_token)
    let sites: string[] = []
    let accessLost = false
    if (connected && row?.sealed_refresh_token && !row.site_url) {
      try {
        sites = (
          await this.reader(organizationId, this.open(row.sealed_refresh_token)).sites()
        ).map((site) => site.siteUrl)
      } catch {
        accessLost = true
      }
    }
    return {
      // Whether this server can start a Google sign-in at all.
      available: client !== null,
      connected,
      googleEmail: row?.google_email ?? null,
      siteUrl: row?.site_url ?? null,
      // The properties to pick from, while none is picked.
      sites,
      accessLost,
    }
  }

  async sites(organizationId: string) {
    const row = await this.row(organizationId)
    if (!row?.sealed_refresh_token) throw notConnected()
    const sites = await this.reader(organizationId, this.open(row.sealed_refresh_token)).sites()
    return { sites: sites.map((site) => site.siteUrl) }
  }

  async pickSite(organizationId: string, siteUrl: string) {
    // Only a property the connected Google account can read.
    const { sites } = await this.sites(organizationId)
    if (!sites.includes(siteUrl)) throw notValid("This Google account cannot read that property.")
    await this.db.query(
      `update biz_search_console set site_url = $2, updated_at = now() where organization_id = $1`,
      [organizationId, siteUrl]
    )
    return this.status(organizationId)
  }

  async disconnect(organizationId: string) {
    await this.db.query(`delete from biz_search_console where organization_id = $1`, [
      organizationId,
    ])
    this.tokens.delete(organizationId)
    return this.status(organizationId)
  }

  // ---- The searches a company follows ----

  private async keywords(organizationId: string) {
    const found = await this.db.query<{ id: string; keyword: string; created_at: Date | string }>(
      `select id, keyword, created_at from biz_search_keywords
       where organization_id = $1 order by created_at`,
      [organizationId]
    )
    return found.rows.map((row) => ({
      id: row.id,
      keyword: row.keyword,
      createdAt: new Date(row.created_at).toISOString(),
    }))
  }

  async addKeywords(organizationId: string, values: string[]) {
    const existing = await this.keywords(organizationId)
    const known = new Set(existing.map((entry) => entry.keyword))
    const fresh = [...new Set(values.map(normalizeKeyword).filter(Boolean))].filter(
      (keyword) => !known.has(keyword)
    )
    if (existing.length + fresh.length > MAX_KEYWORDS) {
      throw notValid(`You can follow up to ${MAX_KEYWORDS} searches.`)
    }
    for (const keyword of fresh) {
      await this.db.query(
        `insert into biz_search_keywords (id, organization_id, keyword, created_at)
         values ($1, $2, $3, $4)`,
        [randomUUID(), organizationId, keyword.slice(0, 200), this.now()]
      )
    }
    return { added: fresh.length }
  }

  async removeKeyword(organizationId: string, id: string) {
    await this.db.query(`delete from biz_search_keywords where organization_id = $1 and id = $2`, [
      organizationId,
      id,
    ])
    return { removed: true }
  }

  // The same report Madar Admin reads for madar.my, for this company's own property.
  async report(organizationId: string, query: SeoReportQuery) {
    const row = await this.row(organizationId)
    if (!row?.sealed_refresh_token || !row.site_url) throw notConnected()
    return this.seo.reportFor(
      this.reader(organizationId, this.open(row.sealed_refresh_token)),
      row.site_url,
      query,
      await this.keywords(organizationId)
    )
  }
}
