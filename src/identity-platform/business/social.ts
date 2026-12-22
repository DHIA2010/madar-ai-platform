import { randomBytes } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// Madar Business: the company's Facebook Page and the Instagram account linked to it, so the
// messages people send them land in the conversations inbox (business/inbox.ts) and are
// answered from there.
//
// The company signs in to Facebook with Madar's Meta app and picks a Page. Madar keeps the
// Page's own access (sealed), asks Meta to send it the Page's messages, and answers through the
// Page: Messenger and Instagram messages both go out from /{page}/messages.
// https://developers.facebook.com/docs/messenger-platform
// https://developers.facebook.com/docs/messenger-platform/instagram

export const SOCIAL_SCOPES = [
  "pages_show_list",
  "pages_manage_metadata",
  "pages_messaging",
  "instagram_basic",
  "instagram_manage_messages",
  "business_management",
]
// Marks the sign-ins a Madar Business company starts for its inbox (they come back to the same
// address as Madar's own Instagram sign-in).
export const SOCIAL_STATE_PREFIX = "bs."
const SIGNIN_MINUTES = 20

export type SocialChannel = "messenger" | "instagram"

// Madar's Meta app, as the sign-in needs it.
export interface SocialApp {
  clientId: string
  redirectUri: string
  authorizationUrl: string
  // https://graph.facebook.com/v26.0
  graphUrl: string
  exchangeCode: (code: string) => Promise<string>
  seal: (plainText: string) => string
  open: (sealed: string) => string
}

export interface SocialContext {
  pageId: string
  token: string
  instagramId: string | null
}

// One call to Meta's Graph API (stood in for by the tests).
export type GraphCall = (input: {
  url: string
  method: "GET" | "POST" | "DELETE"
  token: string
  query?: Record<string, string>
  body?: unknown
}) => Promise<Record<string, unknown>>

const callGraph: GraphCall = async ({ url, method, token, query, body }) => {
  const target = new URL(url)
  for (const [key, value] of Object.entries(query ?? {})) target.searchParams.set(key, value)
  const response = await fetch(target, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    const error = (json.error ?? {}) as { message?: string; error_user_msg?: string }
    throw new Error(
      error.error_user_msg || error.message || `Meta refused the request (${response.status}).`
    )
  }
  return json
}

interface Page {
  // The permissions the person did not grant at sign-in (Meta then sends nothing for them).
  missing?: string[]
  id: string
  name: string | null
  token: string
  instagramId: string | null
  instagramUsername: string | null
}

type Row = Record<string, unknown>
const refuse = (code: string, message: string, status = 409) =>
  new IdentityError(code, status, "business", message)

export class BusinessSocialService {
  private readonly graph: GraphCall
  private readonly appWebhooks: (() => Promise<void>) | null
  private readonly now: () => Date

  constructor(
    private readonly db: PostgresDatabase,
    private readonly app: () => Promise<SocialApp>,
    options: {
      graph?: GraphCall
      now?: () => Date
      // Asks Meta, as the app itself, to send it the messages of Pages and of Instagram
      // accounts at all (the app-level half of the subscription; a Page's own is below).
      appWebhooks?: () => Promise<void>
    } = {}
  ) {
    this.appWebhooks = options.appWebhooks ?? null
    this.graph = options.graph ?? callGraph
    this.now = options.now ?? (() => new Date())
  }

  // ---- What the screen shows ----

  async status(organizationId: string) {
    const found = await this.db.query<Row>(
      `select page_id, page_name, instagram_id, instagram_username, last_error
       from biz_social_channels where organization_id = $1`,
      [organizationId]
    )
    const row = found.rows[0]
    const pages = row ? [] : await this.waiting(organizationId)
    return {
      // What Meta says it sends Madar for this Page, asked now (null: could not ask).
      sending: row ? await this.subscribedFields(organizationId) : null,
      connected: Boolean(row),
      pageName: row?.page_name ? String(row.page_name) : null,
      // Messenger comes with the Page; Instagram only when an account is linked to it.
      instagram: row?.instagram_id
        ? { username: row.instagram_username ? String(row.instagram_username) : null }
        : null,
      problem: row?.last_error ? String(row.last_error) : null,
      // Signed in, several Pages: one is still to be chosen.
      choose: pages.map((page) => ({
        id: page.id,
        name: page.name,
        instagram: page.instagramUsername,
      })),
    }
  }

  // ---- Signing in ----

  async start(organizationId: string, userId: string): Promise<string> {
    const app = await this.app()
    const state = `${SOCIAL_STATE_PREFIX}${randomBytes(24).toString("base64url")}`
    await this.db.query(`delete from biz_social_signins where organization_id = $1`, [
      organizationId,
    ])
    await this.db.query(
      `insert into biz_social_signins (state, organization_id, user_id, expires_at)
       values ($1, $2, $3, $4)`,
      [state, organizationId, userId, new Date(this.now().getTime() + SIGNIN_MINUTES * 60_000)]
    )
    const url = new URL(app.authorizationUrl)
    url.searchParams.set("client_id", app.clientId)
    url.searchParams.set("redirect_uri", app.redirectUri)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("scope", SOCIAL_SCOPES.join(","))
    url.searchParams.set("state", state)
    return url.toString()
  }

  // Back from Facebook. Answers a word for the screen: "connected", "choose" (several Pages),
  // or why it did not work.
  async complete(code: string | null, state: string): Promise<string> {
    const found = await this.db.query<Row>(
      `select organization_id, user_id, expires_at from biz_social_signins where state = $1`,
      [state]
    )
    const signin = found.rows[0]
    if (!signin || new Date(signin.expires_at as string).getTime() < this.now().getTime()) {
      return "state_invalid"
    }
    const organizationId = String(signin.organization_id)
    const drop = () => this.db.query(`delete from biz_social_signins where state = $1`, [state])
    if (!code) {
      await drop()
      return "cancelled"
    }
    const app = await this.app()
    let pages: Page[]
    try {
      const userToken = await app.exchangeCode(code)
      // What the person actually granted: Facebook lets them untick a permission, and one the
      // app was never given is silently left out.
      const granted = await this.graph({
        url: `${app.graphUrl}/me/permissions`,
        method: "GET",
        token: userToken,
      })
        .then((found) =>
          ((found.data as Row[] | undefined) ?? [])
            .filter((entry) => entry.status === "granted")
            .map((entry) => String(entry.permission))
        )
        .catch(() => null)
      const missing = granted
        ? ["pages_messaging", "pages_manage_metadata", "instagram_manage_messages"].filter(
            (scope) => !granted.includes(scope)
          )
        : []
      const listed = await this.graph({
        url: `${app.graphUrl}/me/accounts`,
        method: "GET",
        token: userToken,
        query: {
          fields: "id,name,access_token,instagram_business_account{id,username}",
          limit: "100",
        },
      })
      pages = ((listed.data as Row[] | undefined) ?? [])
        .filter((page) => page.id && page.access_token)
        .map((page) => {
          const instagram = page.instagram_business_account as Row | undefined
          return {
            id: String(page.id),
            name: page.name ? String(page.name) : null,
            token: String(page.access_token),
            instagramId: instagram?.id ? String(instagram.id) : null,
            instagramUsername: instagram?.username ? String(instagram.username) : null,
            missing,
          }
        })
    } catch {
      await drop()
      return "token_failed"
    }
    if (pages.length === 0) {
      await drop()
      return "no_pages"
    }
    if (pages.length > 1) {
      await this.db.query(`update biz_social_signins set pages_encrypted = $2 where state = $1`, [
        state,
        app.seal(JSON.stringify(pages)),
      ])
      return "choose"
    }
    await drop()
    return this.connect(organizationId, pages[0], String(signin.user_id), app)
  }

  // The Pages a finished sign-in is still waiting to choose from.
  private async waiting(organizationId: string): Promise<Page[]> {
    const found = await this.db.query<Row>(
      `select pages_encrypted, expires_at from biz_social_signins
       where organization_id = $1 and pages_encrypted is not null`,
      [organizationId]
    )
    const row = found.rows[0]
    if (!row || new Date(row.expires_at as string).getTime() < this.now().getTime()) return []
    try {
      return JSON.parse((await this.app()).open(String(row.pages_encrypted))) as Page[]
    } catch {
      return []
    }
  }

  async choose(organizationId: string, pageId: string, userId: string) {
    const page = (await this.waiting(organizationId)).find((entry) => entry.id === pageId)
    if (!page) throw refuse("BUSINESS_SOCIAL_SIGNIN_EXPIRED", "Sign in to Facebook again.")
    const outcome = await this.connect(organizationId, page, userId, await this.app())
    if (outcome === "page_taken") {
      throw refuse("BUSINESS_SOCIAL_PAGE_TAKEN", "This Page is connected to another account.")
    }
    await this.db.query(`delete from biz_social_signins where organization_id = $1`, [
      organizationId,
    ])
    return this.status(organizationId)
  }

  private async connect(organizationId: string, page: Page, userId: string, app: SocialApp) {
    const taken = await this.db.query<Row>(
      `select organization_id from biz_social_channels where page_id = $1`,
      [page.id]
    )
    if (taken.rows[0] && String(taken.rows[0].organization_id) !== organizationId) {
      return "page_taken"
    }
    // Meta sends a Page's messages only to the apps the Page subscribed.
    let problem: string | null = null
    try {
      await this.appWebhooks?.()
    } catch (error) {
      problem = `app webhooks: ${error instanceof Error ? error.message.slice(0, 300) : "refused"}`
    }
    try {
      await this.graph({
        url: `${app.graphUrl}/${page.id}/subscribed_apps`,
        method: "POST",
        token: page.token,
        query: { subscribed_fields: "messages" },
      })
    } catch (error) {
      const refused = error instanceof Error ? error.message.slice(0, 500) : "Meta refused."
      problem = problem ? `${problem} | ${refused}` : refused
    }
    if (page.missing?.length) {
      problem = `missing permissions: ${page.missing.join(", ")}${problem ? ` | ${problem}` : ""}`
    }
    await this.db.query(`delete from biz_social_channels where organization_id = $1`, [
      organizationId,
    ])
    await this.db.query(
      `insert into biz_social_channels (organization_id, page_id, page_name,
         page_token_encrypted, instagram_id, instagram_username, connected_by, connected_at,
         last_error)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        organizationId,
        page.id,
        page.name?.slice(0, 200) ?? null,
        app.seal(page.token),
        page.instagramId,
        page.instagramUsername?.slice(0, 120) ?? null,
        userId,
        this.now(),
        problem,
      ]
    )
    return "connected"
  }

  async disconnect(organizationId: string) {
    const context = await this.context(organizationId).catch(() => null)
    if (context) {
      const app = await this.app()
      // Best effort: the connection is removed here whatever Meta answers.
      await this.graph({
        url: `${app.graphUrl}/${context.pageId}/subscribed_apps`,
        method: "DELETE",
        token: context.token,
      }).catch(() => undefined)
    }
    await this.db.query(`delete from biz_social_channels where organization_id = $1`, [
      organizationId,
    ])
    return this.status(organizationId)
  }

  private async subscribedFields(organizationId: string): Promise<string[] | null> {
    try {
      const context = await this.context(organizationId)
      if (!context) return null
      const app = await this.app()
      const found = await this.graph({
        url: `${app.graphUrl}/${context.pageId}/subscribed_apps`,
        method: "GET",
        token: context.token,
        query: { fields: "id,subscribed_fields" },
      })
      const mine = ((found.data as Row[] | undefined) ?? []).find(
        (entry) => String(entry.id) === app.clientId
      )
      return ((mine?.subscribed_fields as string[] | undefined) ?? []).map(String)
    } catch {
      return null
    }
  }

  // ---- What the inbox needs ----

  async context(organizationId: string): Promise<SocialContext | null> {
    const found = await this.db.query<Row>(
      `select page_id, page_token_encrypted, instagram_id from biz_social_channels
       where organization_id = $1`,
      [organizationId]
    )
    const row = found.rows[0]
    if (!row) return null
    return {
      pageId: String(row.page_id),
      token: (await this.app()).open(String(row.page_token_encrypted)),
      instagramId: row.instagram_id ? String(row.instagram_id) : null,
    }
  }

  // Whose Page or Instagram account a webhook event is about.
  async ownerOf(channel: SocialChannel, id: string): Promise<string | null> {
    const found = await this.db.query<Row>(
      `select organization_id from biz_social_channels
       where ${channel === "instagram" ? "instagram_id" : "page_id"} = $1`,
      [id]
    )
    return found.rows[0] ? String(found.rows[0].organization_id) : null
  }

  // A plain answer to someone who wrote in the last 24 hours. Answers Meta's id of the message.
  async send(context: SocialContext, to: string, text: string): Promise<string> {
    const app = await this.app()
    const sent = await this.graph({
      url: `${app.graphUrl}/${context.pageId}/messages`,
      method: "POST",
      token: context.token,
      body: { recipient: { id: to }, messaging_type: "RESPONSE", message: { text } },
    })
    return String(sent.message_id ?? "")
  }

  // The person's name, when Meta gives it.
  async profile(context: SocialContext, channel: SocialChannel, id: string) {
    const app = await this.app()
    try {
      const found = await this.graph({
        url: `${app.graphUrl}/${id}`,
        method: "GET",
        token: context.token,
        query: { fields: channel === "instagram" ? "name,username" : "first_name,last_name" },
      })
      const name =
        channel === "instagram"
          ? String(found.name ?? "").trim() || String(found.username ?? "").trim()
          : [found.first_name, found.last_name].filter(Boolean).join(" ").trim()
      return name ? name.slice(0, 160) : null
    } catch {
      return null
    }
  }
}
