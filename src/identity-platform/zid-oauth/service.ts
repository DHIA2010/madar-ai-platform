import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"

import type { ZidOAuthDomainEvent } from "./events"
import { ZidOAuthRepository } from "./repository"
import type {
  ZidOAuthCallbackResult,
  ZidOAuthStartInput,
  ZidOAuthStartResult,
  ZidOAuthTimelineEvent,
  ZidOAuthTimelineResult,
} from "./types"
import {
  EnvironmentFirstZidOAuthCredentialsProvider,
  resolveZidWebhookCredentials,
  type ZidOAuthCredentialsProvider,
} from "./zid-credentials"

interface ZidOAuthServiceConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  successRedirectUri: string
  tokenEncryptionKey: string
  authorizationUrl: string
  tokenUrl: string
  apiBaseUrl: string
  scopes: string[]
}

interface ZidTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  token_type?: string
  // Confirmed present on stage's real token response (2026-08-27): a genuinely distinct,
  // differently-shaped credential from access_token (1759 vs 484 chars, JWT-shaped header vs
  // not) -- Zid's docs (docs.zid.sa/authorization) list it as the value meant for the
  // Authorization header, separate from access_token (which X-Manager-Token uses instead).
  authorization?: string
}

// Per docs.zid.sa/authorization: "pass the content of access_token under the name
// X-Manager-Token, and Authorization for every request", with the docs' own sample cURL
// showing `Authorization: Bearer <token>` -- X-Manager-Token is always the raw access_token
// value; Authorization is always `Bearer ${...}`, using the response's own `authorization`
// field when present (confirmed present and distinct from access_token on stage) since that's
// the credential Zid's docs associate with this header, falling back to access_token otherwise.
// A prior version of this function returned token.authorization bare, with no "Bearer " prefix
// -- confirmed via a live stage attempt (2026-08-27) that this still 401s: the field is the raw
// token value, not a pre-formatted header, and needs the same prefix as access_token would.
function buildAuthorizationHeader(token: ZidTokenResponse): string {
  const value =
    token.authorization && token.authorization.trim().length > 0
      ? token.authorization
      : token.access_token
  return `Bearer ${value}`
}

// Confirmed against Zid's official docs (docs.zid.sa/get-manager-profile): the manager
// profile response nests store details under `user.store`, keyed by the store's numeric id
// (used everywhere else in Zid's API as Store-Id) plus currency/timezone for stats/date-range
// handling, matching what Salla's /store/info and Snapchat's account discovery both need.
interface ZidManagerProfileResponse {
  user?: {
    // Manager identity fields, confirmed against Zid's documented response for this same
    // endpoint (docs.zid.sa/get-manager-profile) -- sit right alongside `store` below but were
    // never read before this was needed for auto-provisioning a MADAR account on install.
    email?: string
    name?: string
    is_email_verified?: boolean
    store?: {
      id?: number | string
      uuid?: string
      title?: string
      currency?: { code?: string } | string
      timezone?: string
      // Confirmed real field on this same response (Zid's OpenAPI spec for this endpoint) --
      // the store's public storefront URL. Used only for the tracking domain-matching fallback
      // (see normalizeDomain below); no other part of this connector needed it before.
      url?: string
    }
  }
}

// offline access to refresh tokens is granted by default by Zid (confirmed: the token
// response documents a 1-year refresh token without any special scope requirement, unlike
// Salla which requires "offline_access" explicitly) -- so unlike Salla's DEFAULT_SCOPES,
// Zid has no required default scope. ZID_OAUTH_SCOPES lets a specific deployment opt into
// whichever scopes its Zid Partner Dashboard app was configured with, if that ever needs to
// be passed explicitly rather than being implied by the app's own dashboard configuration.
const DEFAULT_SCOPES: string[] = []
const ZID_AUTHORIZATION_URL = "https://oauth.zid.sa/oauth/authorize"
const ZID_TOKEN_URL = "https://oauth.zid.sa/oauth/token"
const ZID_API_BASE_URL = "https://api.zid.sa/v1"

// Read fresh on every redirect build (see buildSuccessRedirect/buildErrorRedirect below), not
// cached on the service instance -- this.config is captured once in the constructor and never
// refreshed, so a container whose env vars weren't fully populated at that exact startup moment
// would stay frozen on a stale value for its entire lifetime regardless of what the task
// definition says afterwards. Confirmed live as a real bug for google-oauth's identical pattern;
// fixed the same way here defensively. buildInstallClaimRedirect/buildAutoLoginRedirect already
// read process.env fresh each call, so they're unaffected.
function resolveSuccessRedirectUri(): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000"
  return process.env.ZID_SUCCESS_REDIRECT_URI ?? `${appUrl.replace(/\/$/, "")}/integrations/new`
}

function buildDefaultConfig(): ZidOAuthServiceConfig {
  const configuredScopes = (process.env.ZID_OAUTH_SCOPES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)

  return {
    clientId: process.env.ZID_CLIENT_ID ?? "",
    clientSecret: process.env.ZID_CLIENT_SECRET ?? "",
    redirectUri:
      process.env.ZID_REDIRECT_URI ?? "http://localhost:4000/v1/integrations/zid/oauth/callback",
    successRedirectUri: resolveSuccessRedirectUri(),
    tokenEncryptionKey:
      process.env.IDENTITY_PLATFORM_ZID_OAUTH_TOKEN_ENCRYPTION_KEY ??
      process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
      "",
    authorizationUrl: process.env.ZID_AUTHORIZATION_URL ?? ZID_AUTHORIZATION_URL,
    tokenUrl: process.env.ZID_TOKEN_URL ?? ZID_TOKEN_URL,
    apiBaseUrl: process.env.ZID_API_BASE_URL ?? ZID_API_BASE_URL,
    scopes: configuredScopes.length > 0 ? configuredScopes : DEFAULT_SCOPES,
  }
}

function normalizeEncryptionKey(input: string) {
  const trimmed = input.trim()
  if (trimmed.length === 0) {
    throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
  }

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex")
  }

  try {
    const decoded = Buffer.from(trimmed, "base64")
    if (decoded.length === 32) {
      return decoded
    }
  } catch {
    // Ignore and fallback.
  }

  if (trimmed.length === 32) {
    return Buffer.from(trimmed, "utf8")
  }

  throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
}

function isLocalhostHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
}

function validateConfiguredUrl(raw: string, opts: { allowHttpLocalhostOnly: boolean }) {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
  }

  if (parsed.username || parsed.password) {
    throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
  }

  if (parsed.protocol === "https:") {
    return parsed
  }

  if (
    parsed.protocol === "http:" &&
    opts.allowHttpLocalhostOnly &&
    isLocalhostHost(parsed.hostname)
  ) {
    return parsed
  }

  throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
}

function parseScopes(value: string | undefined) {
  return (value ?? "")
    .split(" ")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function toOnboardingRedirectUrl(rawUrl: string) {
  const redirectUrl = new URL(rawUrl)
  if (redirectUrl.pathname === "/integrations" || redirectUrl.pathname === "/integrations/") {
    redirectUrl.pathname = "/integrations/new"
  }
  return redirectUrl
}

function encryptSecret(plainText: string, rawKey: string) {
  const key = normalizeEncryptionKey(rawKey)
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`
}

function decryptSecret(value: string, rawKey: string) {
  const [version, ivBase64, tagBase64, encryptedBase64] = value.split(":")
  if (version !== "v1" || !ivBase64 || !tagBase64 || !encryptedBase64) {
    throw new Error("ZID_OAUTH_DECRYPTION_ERROR")
  }

  const key = normalizeEncryptionKey(rawKey)
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivBase64, "base64"))
  decipher.setAuthTag(Buffer.from(tagBase64, "base64"))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedBase64, "base64")),
    decipher.final(),
  ])
  return decrypted.toString("utf8")
}

function assertActorCanManageIntegrations(actor: AuthenticatedActor) {
  if (!actor.roles.includes("owner") && !actor.roles.includes("admin")) {
    throw new Error("ZID_OAUTH_FORBIDDEN")
  }
}

function toTimelineAction(eventType: string, payload: Record<string, unknown>) {
  switch (eventType) {
    case "zid.oauth.authorization.completed":
      return payload.reconnected === true ? "connection.reconnected" : "connection.connected"
    case "zid.oauth.connection.reconnect.started":
      return "connection.reconnected"
    case "zid.oauth.connection.paused":
      return "connection.paused"
    case "zid.oauth.connection.resumed":
      return "connection.resumed"
    case "zid.oauth.connection.disconnected":
      return "connection.disconnected"
    case "zid.oauth.connection.deleted":
      return "connection.deleted"
    case "zid.oauth.token.refreshed":
      return "token.refreshed"
    default:
      return eventType
  }
}

function toTimelineMessage(action: string, payload: Record<string, unknown>) {
  if (typeof payload.message === "string" && payload.message.trim().length > 0) {
    return payload.message
  }

  switch (action) {
    case "connection.connected":
      return "Connection established."
    case "connection.reconnected":
      return "Connection re-established."
    case "connection.paused":
      return "Connection paused."
    case "connection.resumed":
      return "Connection resumed."
    case "connection.disconnected":
      return "Connection disconnected."
    case "connection.deleted":
      return "Connection deleted."
    case "token.refreshed":
      return "Access token refreshed."
    default:
      return action
  }
}

function createStateToken() {
  return `zd_${randomBytes(16).toString("hex")}_${randomUUID().replace(/-/g, "")}`
}

// Distinct prefix from createStateToken() so claim tokens are visually distinguishable from
// OAuth state values in logs -- otherwise same shape/entropy.
function createClaimToken() {
  return `zdi_${randomBytes(16).toString("hex")}_${randomUUID().replace(/-/g, "")}`
}

// Hashed at rest, unlike zid_oauth_states/invitation tokens -- this token is a bearer
// credential for up to 7 days for a row that already holds live encrypted Zid access/refresh
// tokens (real API access to a merchant's store), a materially higher-stakes secret than a
// 10-minute OAuth state or an org-invite. Same normalization style as password-reset tokens.
function hashClaimToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

function ensureConfigured(config: ZidOAuthServiceConfig) {
  if (
    !config.clientId ||
    !config.clientSecret ||
    !config.redirectUri ||
    !config.successRedirectUri
  ) {
    throw new Error("ZID_OAUTH_CONFIGURATION_ERROR")
  }

  validateConfiguredUrl(config.redirectUri, { allowHttpLocalhostOnly: true })
  validateConfiguredUrl(config.successRedirectUri, { allowHttpLocalhostOnly: true })
  validateConfiguredUrl(config.authorizationUrl, { allowHttpLocalhostOnly: false })
  validateConfiguredUrl(config.tokenUrl, { allowHttpLocalhostOnly: false })
  validateConfiguredUrl(config.apiBaseUrl, { allowHttpLocalhostOnly: false })

  normalizeEncryptionKey(config.tokenEncryptionKey)
}

// Confirmed against Zid's official docs (docs.zid.sa/authorization): unlike most OAuth
// providers, the payload is sent in the POST body as application/x-www-form-urlencoded,
// which this already does the same way Salla's does -- no special-casing needed there.
async function exchangeAuthorizationCode(input: {
  code: string
  config: ZidOAuthServiceConfig
}): Promise<ZidTokenResponse> {
  const response = await fetch(input.config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      redirect_uri: input.config.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  })

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "")
    console.error("zid_oauth.token_exchange_failed", {
      status: response.status,
      statusText: response.statusText,
      body: bodyText.slice(0, 1000),
      // Zid returns a generic OAuth invalid_request for every malformed-exchange cause, so the
      // body alone can't distinguish a redirect_uri mismatch from a bad client credential or a
      // code issued against different app settings. These are the inputs that decide it. clientId
      // is not a secret (it's the app's public identifier); the secret is reported by length only.
      tokenUrl: input.config.tokenUrl,
      redirectUri: input.config.redirectUri,
      clientId: input.config.clientId,
      clientSecretLength: input.config.clientSecret.length,
      codeLength: input.code.length,
    })
    throw new Error("ZID_OAUTH_TOKEN_EXCHANGE_FAILED")
  }

  const body = (await response.json()) as ZidTokenResponse
  if (!body.access_token || typeof body.access_token !== "string") {
    throw new Error("ZID_OAUTH_TOKEN_EXCHANGE_FAILED")
  }

  // Safe diagnostic: field names + short, non-secret previews only -- account_discovery_failed
  // (401 Unauthenticated) on the very next call suggests the Authorization header we build from
  // access_token may not be what Zid actually expects; this confirms exactly what fields/shapes
  // the token response really has without leaking full token values into logs.
  console.error(
    "zid_oauth.token_exchange_succeeded",
    Object.fromEntries(
      Object.entries(body as unknown as Record<string, unknown>).map(([key, value]) => [
        key,
        typeof value === "string" ? `${value.slice(0, 6)}...(${value.length} chars)` : value,
      ])
    )
  )

  return body
}

// Zid's webhook subscription model is per-event, created via one API call per event
// (POST /managers/webhooks, confirmed real shape: docs.zid.sa/create-a-webhook) -- unlike Salla's
// single Partner-Portal URL field, this can (and should) be fully automated here, right after a
// connection finishes, with no manual merchant/partner-dashboard step. Only the events
// webhook-service.ts actually maps are registered -- registering an event our own webhook route
// would just no-op for costs a real API call for nothing. (Zid has no product.stock.* events:
// stock moved by an order is picked up by re-fetching that order's products instead -- see
// webhook-service.ts.) Best-effort: a registration failure must never fail the connection itself.
const ZID_WEBHOOK_EVENTS = [
  "product.create",
  "product.update",
  "product.publish",
  "product.delete",
  "order.create",
  "order.status.update",
  "order.payment_status.update",
  "customer.create",
  "customer.update",
  "customer.merchant.update",
] as const

// Bumped whenever ZID_WEBHOOK_EVENTS changes, so every existing connection re-registers exactly
// once (see ZidOAuthService.ensureWebhooksRegistered) instead of only connections made afterwards.
// v1 (unrecorded) was product.create/update/publish only; v2 added order.*/customer.*; v3 added
// product.delete.
const ZID_WEBHOOKS_REGISTERED_EVENT = "zid.webhooks.registered.v3"

// A cart left without paying, and one that became an order after all: for the store's cart
// reminder (business/store-messages.ts). Registered and recorded on their own, so adding them
// did not register the events above a second time on stores already connected (each
// registration is one more delivery of every event).
const ZID_CART_WEBHOOK_EVENTS = ["abandoned_cart.created", "abandoned_cart.completed"] as const
const ZID_CART_WEBHOOKS_REGISTERED_EVENT = "zid.webhooks.carts.registered.v1"

// Returns whether every event registered successfully.
async function registerZidWebhooks(input: {
  config: ZidOAuthServiceConfig
  accessToken: string
  authorizationHeader: string
  storeId: string
  events?: readonly string[]
}): Promise<boolean> {
  const baseTargetUrl =
    process.env.ZID_WEBHOOK_TARGET_URL ?? "http://localhost:4000/v1/integrations/zid/webhook"
  // The store id rides along in the target URL: a customer.* delivery's body carries no store_id
  // at all (confirmed against real synced customer records), so without it the webhook route
  // could never tell which connection the delivery belongs to.
  const targetUrl = new URL(baseTargetUrl)
  targetUrl.searchParams.set("store_id", input.storeId)
  const credentials = await resolveZidWebhookCredentials()
  if (!credentials) {
    console.error("zid.webhook_registration_skipped_not_configured")
    return false
  }

  let allSucceeded = true
  for (const event of input.events ?? ZID_WEBHOOK_EVENTS) {
    try {
      const response = await fetch(
        `${input.config.apiBaseUrl.replace(/\/$/, "")}/managers/webhooks`,
        {
          method: "POST",
          headers: {
            authorization: input.authorizationHeader,
            "x-manager-token": input.accessToken,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            event,
            target_url: targetUrl.toString(),
            original_id: "madar-platform",
            username: credentials.username,
            password: credentials.password,
          }),
        }
      )
      if (!response.ok) {
        allSucceeded = false
        const bodyText = await response.text().catch(() => "")
        console.error("zid.webhook_registration_failed", {
          event,
          status: response.status,
          body: bodyText.slice(0, 500),
        })
      }
    } catch (error) {
      allSucceeded = false
      console.error("zid.webhook_registration_failed", { event, error })
    }
  }
  return allSucceeded
}

async function refreshAccessToken(input: {
  refreshToken: string
  config: ZidOAuthServiceConfig
}): Promise<ZidTokenResponse> {
  const response = await fetch(input.config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: input.refreshToken,
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      redirect_uri: input.config.redirectUri,
      grant_type: "refresh_token",
    }).toString(),
  })

  if (!response.ok) {
    throw new Error("ZID_OAUTH_TOKEN_REFRESH_FAILED")
  }

  const body = (await response.json()) as ZidTokenResponse
  if (!body.access_token || typeof body.access_token !== "string") {
    throw new Error("ZID_OAUTH_TOKEN_REFRESH_FAILED")
  }

  return body
}

// Zid's OAuth authorizes exactly one merchant store per connection (same as Salla) -- so
// discovery here is a single GET, not a list-then-page walk. Per docs.zid.sa/authorization,
// X-Manager-Token is always the raw access_token; Authorization is `Bearer ${access_token}`
// unless the token response supplied its own pre-formatted value (see buildAuthorizationHeader).
async function fetchStoreInfo(config: ZidOAuthServiceConfig, token: ZidTokenResponse) {
  const url = `${config.apiBaseUrl.replace(/\/$/, "")}/managers/account/profile`
  const response = await fetch(url, {
    headers: {
      authorization: buildAuthorizationHeader(token),
      "x-manager-token": token.access_token,
      accept: "application/json",
    },
  })

  if (!response.ok) {
    // The oauth callback controller swallows this into a generic redirect reason with no
    // detail -- log the actual status/body here, since this is the only place that ever sees it.
    const bodyText = await response.text().catch(() => "")
    const authHeaderSent = buildAuthorizationHeader(token)
    console.error("zid_oauth.account_discovery_failed", {
      url,
      status: response.status,
      statusText: response.statusText,
      body: bodyText.slice(0, 1000),
      authorizationHeaderPrefix: authHeaderSent.slice(0, 10),
      usedTokenAuthorizationField: Boolean(token.authorization),
    })
    throw new Error("ZID_OAUTH_ACCOUNT_DISCOVERY_FAILED")
  }

  const body = (await response.json()) as ZidManagerProfileResponse
  const store = body.user?.store

  if (!store || store.id === undefined || store.id === null) {
    throw new Error("ZID_OAUTH_ACCOUNT_DISCOVERY_EMPTY")
  }

  return {
    id: store.id,
    // Zid's storefront snippet parameter {{store.id}} expands to this UUID rather than the
    // numeric id above -- verified against a real storefront, which sent
    // a2701fa2-7128-423c-857c-9cc7f3781144 for a store whose numeric id is 3223383. Both are
    // persisted so tracking can resolve on whichever identifier the storefront sends.
    uuid: store.uuid,
    name: store.title,
    currency: typeof store.currency === "string" ? store.currency : store.currency?.code,
    timezone: store.timezone,
    url: store.url,
    merchantEmail: body.user?.email ?? null,
    merchantName: body.user?.name ?? null,
    merchantEmailVerified: body.user?.is_email_verified ?? false,
  }
}

// Normalizes a store's public URL down to a bare, comparable hostname (scheme/path/query
// stripped, lowercased, no leading www.) -- the exact same value shape a storefront-injected
// script can read from its own window.location.hostname, so the two sides of the tracking
// domain-matching lookup (GET /v1/tracking/resolve/zid/:domain) always compare equal for the
// same real store. Returns null on anything unparseable rather than throwing -- a malformed
// store URL must never fail the OAuth connect flow, it just means auto-injection won't resolve
// for that store until it's fixed.
function normalizeDomain(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  const trimmed = rawUrl.trim()
  if (trimmed.length === 0) return null

  try {
    const withScheme = trimmed.includes("://") ? trimmed : `https://${trimmed}`
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "")
  } catch {
    return null
  }
}

export class ZidOAuthService {
  private readonly config: ZidOAuthServiceConfig
  private readonly credentialsProvider: ZidOAuthCredentialsProvider

  constructor(
    private readonly repository: ZidOAuthRepository,
    config?: Partial<ZidOAuthServiceConfig>,
    credentialsProvider: ZidOAuthCredentialsProvider = new EnvironmentFirstZidOAuthCredentialsProvider()
  ) {
    this.config = { ...buildDefaultConfig(), ...(config ?? {}) }
    this.credentialsProvider = credentialsProvider
  }

  private async loadResolvedConfig() {
    const credentials = await this.credentialsProvider.load()
    // An explicit ZID_REDIRECT_URI always wins, even when client credentials come from AWS
    // Secrets Manager -- this lets local/dev environments redirect back to themselves
    // instead of the production callback baked into the shared secret.
    const explicitRedirectUri = process.env.ZID_REDIRECT_URI?.trim()
    const resolved = {
      ...this.config,
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      redirectUri: explicitRedirectUri || credentials.redirectUri || this.config.redirectUri,
    }
    ensureConfigured(resolved)
    return resolved
  }

  async startAuthorization(
    actor: AuthenticatedActor,
    input: ZidOAuthStartInput = {}
  ): Promise<ZidOAuthStartResult> {
    assertActorCanManageIntegrations(actor)
    const config = await this.loadResolvedConfig()

    const resolvedProject = await this.repository.resolveProject({
      organizationId: actor.organizationId,
      workspaceId: input.workspaceId ?? actor.workspaceId ?? null,
      projectId: input.projectId ?? null,
      createForUserId: actor.userId,
    })

    const existingConnection = await this.repository.findConnectionByProject(
      actor.organizationId,
      resolvedProject.projectId
    )
    const connectionId = existingConnection?.id ?? randomUUID()
    const state = createStateToken()
    const now = new Date()
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString()

    await this.repository.upsertConnection({
      id: connectionId,
      organizationId: actor.organizationId,
      workspaceId: resolvedProject.workspaceId,
      projectId: resolvedProject.projectId,
      dataSourceId: null,
      providerAccountId: null,
      providerAccountName: null,
      providerAccountEmail: null,
      // Unknown at authorize time -- the store isn't identified until the callback exchanges the
      // code. On a reconnect this row already exists with real values, which upsertConnection's
      // COALESCE preserves rather than nulling out mid-flow.
      storeDomain: null,
      storeUuid: null,
      encryptedRefreshToken: existingConnection ? null : null,
      encryptedAccessToken: existingConnection ? null : null,
      encryptedAuthorizationToken: existingConnection ? null : null,
      scopes: config.scopes,
      tokenExpiresAt: null,
      status: "pending",
      connectionReference: input.connectionName ?? null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      actorUserId: actor.userId,
      nowIso: now.toISOString(),
    })

    await this.repository.savePendingState({
      id: randomUUID(),
      state,
      flow: "connect",
      organizationId: actor.organizationId,
      workspaceId: resolvedProject.workspaceId,
      projectId: resolvedProject.projectId,
      userId: actor.userId,
      connectionId,
      requestedScopes: config.scopes,
      redirectUri: config.redirectUri,
      expiresAt,
    })

    const authorizationUrl = new URL(config.authorizationUrl)
    authorizationUrl.searchParams.set("client_id", config.clientId)
    authorizationUrl.searchParams.set("redirect_uri", config.redirectUri)
    authorizationUrl.searchParams.set("response_type", "code")
    if (config.scopes.length > 0) {
      authorizationUrl.searchParams.set("scope", config.scopes.join(" "))
    }
    authorizationUrl.searchParams.set("state", state)

    const startedAt = now.toISOString()
    await this.recordLifecycle(
      {
        eventType: "zid.oauth.authorization.started",
        aggregateId: connectionId,
        actorUserId: actor.userId,
        organizationId: actor.organizationId,
        workspaceId: resolvedProject.workspaceId,
        projectId: resolvedProject.projectId,
        occurredAt: startedAt,
        payload: {
          scopes: config.scopes,
          authorizationEndpoint: config.authorizationUrl,
        },
      },
      "integration.zid_oauth.started"
    )

    return {
      authorizationUrl: authorizationUrl.toString(),
      connectionId,
      state,
      projectId: resolvedProject.projectId,
      workspaceId: resolvedProject.workspaceId,
    }
  }

  async completeAuthorization(input: {
    state: string
    code: string
  }): Promise<ZidOAuthCallbackResult> {
    const config = await this.loadResolvedConfig()

    const state = await this.repository.findPendingStateByValue(input.state)
    if (!state) {
      throw new Error("ZID_OAUTH_STATE_INVALID")
    }

    if (String(state.status) !== "pending") {
      throw new Error("ZID_OAUTH_STATE_INVALID")
    }

    // A "marketplace" state (migration 092) carries no organization_id/project_id/user_id/
    // connection_id -- this path requires all four, so it must never accept one. The controller
    // already routes by flow via resolveStateFlow before calling either completion path; this is
    // the defense-in-depth guard against that routing being bypassed or wrong.
    if (String(state.flow) !== "connect") {
      throw new Error("ZID_OAUTH_STATE_INVALID")
    }

    const expiresAt = new Date(String(state.expires_at)).getTime()
    if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
      throw new Error("ZID_OAUTH_STATE_EXPIRED")
    }

    const token = await exchangeAuthorizationCode({
      code: input.code,
      config,
    })

    const connectionId = String(state.connection_id)
    const actorUserId = String(state.user_id)
    const organizationId = String(state.organization_id)
    const workspaceId = (state.workspace_id as string | null) ?? null
    const projectId = String(state.project_id)
    const now = new Date().toISOString()

    const scopes = parseScopes(token.scope)
    const effectiveScopes = scopes.length > 0 ? scopes : config.scopes

    if (!token.refresh_token || token.refresh_token.trim().length === 0) {
      throw new Error("ZID_OAUTH_REFRESH_TOKEN_MISSING")
    }
    const refreshToken = token.refresh_token

    const store = await fetchStoreInfo(config, token)
    const discoveredAccounts = [
      {
        customerId: String(store.id),
        displayName: store.name ?? null,
        currencyCode: store.currency ?? null,
        timeZone: store.timezone ?? null,
        organizationId: null,
        organizationName: null,
        status: "active" as const,
      },
    ]

    const primaryAccount = discoveredAccounts[0]

    await this.repository.withTransaction(async () => {
      const consumed = await this.repository.consumeStateOnce(String(state.id), now)
      if (!consumed) {
        throw new Error("ZID_OAUTH_STATE_ALREADY_CONSUMED")
      }

      await this.repository.upsertConnection({
        id: connectionId,
        organizationId,
        workspaceId,
        projectId,
        dataSourceId: null,
        providerAccountId: primaryAccount?.customerId ?? null,
        providerAccountName: primaryAccount?.displayName ?? "Zid Store",
        providerAccountEmail: null,
        storeDomain: normalizeDomain(store.url),
        storeUuid: store.uuid ?? null,
        encryptedRefreshToken: encryptSecret(refreshToken, config.tokenEncryptionKey),
        encryptedAccessToken: encryptSecret(token.access_token, config.tokenEncryptionKey),
        encryptedAuthorizationToken: token.authorization
          ? encryptSecret(token.authorization, config.tokenEncryptionKey)
          : null,
        scopes: effectiveScopes,
        tokenExpiresAt: token.expires_in
          ? new Date(Date.now() + token.expires_in * 1000).toISOString()
          : null,
        status: "connected",
        connectionReference: primaryAccount?.displayName ?? null,
        lastConnectedAt: now,
        lastDisconnectedAt: null,
        actorUserId,
        nowIso: now,
      })

      await this.repository.replaceAccessibleCustomerAccounts({
        connectionId,
        actorUserId,
        selectedCustomerId: primaryAccount.customerId,
        accounts: discoveredAccounts,
      })

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.authorization.completed",
          aggregateId: connectionId,
          actorUserId,
          organizationId,
          workspaceId,
          projectId,
          occurredAt: now,
          payload: {
            accountId: primaryAccount.customerId,
            accountName: primaryAccount.displayName,
            discoveredAccountCount: discoveredAccounts.length,
            tokenEndpoint: config.tokenUrl,
            discoveryEndpoint: `${config.apiBaseUrl.replace(/\/$/, "")}/managers/account/profile`,
            scopes: effectiveScopes,
          },
        },
        "integration.zid_oauth.connected"
      )
    })

    // Best-effort, after the connection is safely committed -- a registration failure must never
    // fail the connection itself (same convention as every other secondary side-effect in this
    // session's work). Fire-and-forget: this is a one-time setup step, not on the hot path of any
    // user-facing request, so it isn't awaited past its own errors.
    registerZidWebhooks({
      config,
      accessToken: token.access_token,
      authorizationHeader: buildAuthorizationHeader(token),
      storeId: primaryAccount.customerId,
    })
      .then((allSucceeded) =>
        this.repository.saveEvent(connectionId, ZID_WEBHOOKS_REGISTERED_EVENT, {
          events: ZID_WEBHOOK_EVENTS,
          allSucceeded,
        })
      )
      .then(() =>
        registerZidWebhooks({
          config,
          accessToken: token.access_token,
          authorizationHeader: buildAuthorizationHeader(token),
          storeId: primaryAccount.customerId,
          events: ZID_CART_WEBHOOK_EVENTS,
        })
      )
      .then((allSucceeded) =>
        this.repository.saveEvent(connectionId, ZID_CART_WEBHOOKS_REGISTERED_EVENT, {
          events: ZID_CART_WEBHOOK_EVENTS,
          allSucceeded,
        })
      )
      .catch((error: unknown) => {
        console.error("zid.webhook_registration_failed", error)
      })

    return {
      connectionId,
      projectId,
      workspaceId,
      organizationId,
      accountName: primaryAccount.displayName ?? "Zid Store",
      accountEmail: null,
      connectedAt: now,
      status: "connected",
    }
  }

  // Zid support's required fix (2026-10-04): the App Market "Activate" button must hit a
  // dedicated start route -- NOT the callback itself -- so a real `state` exists before Zid ever
  // redirects back. No actor: this is an anonymous merchant who may not have a MADAR account yet,
  // so unlike startAuthorization there is no organization/project/connection to bind the state to
  // (migration 092 made those columns nullable specifically for this "marketplace" flow).
  async startMarketplaceAuthorization(): Promise<{ authorizationUrl: string }> {
    const config = await this.loadResolvedConfig()
    const state = createStateToken()
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

    await this.repository.savePendingState({
      id: randomUUID(),
      state,
      flow: "marketplace",
      organizationId: null,
      workspaceId: null,
      projectId: null,
      userId: null,
      connectionId: null,
      requestedScopes: config.scopes,
      redirectUri: config.redirectUri,
      expiresAt,
    })

    const authorizationUrl = new URL(config.authorizationUrl)
    authorizationUrl.searchParams.set("client_id", config.clientId)
    authorizationUrl.searchParams.set("redirect_uri", config.redirectUri)
    authorizationUrl.searchParams.set("response_type", "code")
    if (config.scopes.length > 0) {
      authorizationUrl.searchParams.set("scope", config.scopes.join(" "))
    }
    authorizationUrl.searchParams.set("state", state)

    return { authorizationUrl: authorizationUrl.toString() }
  }

  // Lets the callback route to the right completion path (completeAuthorization vs.
  // completeMarketplaceAuthorization) BEFORE committing to either one -- the marketplace path
  // additionally needs ZidMarketplaceAutoProvisionService, which lives outside this service, so
  // the controller (which holds both) must make this decision itself rather than this service
  // trying to own both flows end to end. Returns null for anything not found/not pending --
  // completeAuthorization's own lookup re-validates and throws the specific mapped error for
  // that case either way, so there's no behavior gap from treating "unknown" and "connect" alike
  // here.
  async resolveStateFlow(stateValue: string): Promise<"connect" | "marketplace" | null> {
    const state = await this.repository.findPendingStateByValue(stateValue)
    if (!state || String(state.status) !== "pending") {
      return null
    }
    return String(state.flow) === "marketplace" ? "marketplace" : "connect"
  }

  // Validates and single-use-consumes a "marketplace" state, then delegates to the existing,
  // unchanged completeMarketplaceInstall for the actual token exchange/store lookup/pending-
  // install row -- this method's only job is making state mandatory for that flow, closing
  // exactly the gap Zid support flagged (a bare `code` with no verifiable state must never be
  // accepted). Consuming before the exchange (unlike completeAuthorization, which consumes
  // after) is deliberate and safe here: Zid's own authorization code is one-time-use regardless,
  // so a retry with the same state+old code could never succeed a second time either way.
  async completeMarketplaceAuthorization(input: { state: string; code: string }) {
    const state = await this.repository.findPendingStateByValue(input.state)
    if (!state || String(state.status) !== "pending" || String(state.flow) !== "marketplace") {
      throw new Error("ZID_OAUTH_STATE_INVALID")
    }

    const expiresAt = new Date(String(state.expires_at)).getTime()
    if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
      throw new Error("ZID_OAUTH_STATE_EXPIRED")
    }

    const consumed = await this.repository.consumeStateOnce(
      String(state.id),
      new Date().toISOString()
    )
    if (!consumed) {
      throw new Error("ZID_OAUTH_STATE_ALREADY_CONSUMED")
    }

    return this.completeMarketplaceInstall({ code: input.code })
  }

  // Connects a store using a merchant-supplied access token (Zid's "Direct API Integration",
  // issued from the merchant's own Zid dashboard) instead of the OAuth authorization-code
  // redirect -- useful before MADAR's Zid app has been approved for public OAuth installs, since
  // a merchant can issue this token for their own store without any app review. There is no
  // refresh token for this credential (upsertConnection below stores encryptedRefreshToken as
  // null); resolveAccessToken's direct-token branch returns it as-is rather than attempting a
  // refresh_token grant that this credential was never issued for.
  async connectDirect(
    actor: AuthenticatedActor,
    input: {
      workspaceId?: string | null
      projectId?: string | null
      connectionName?: string | null
      storeId: string
      accessToken: string
    }
  ): Promise<ZidOAuthCallbackResult> {
    assertActorCanManageIntegrations(actor)
    const config = await this.loadResolvedConfig()

    const accessToken = input.accessToken.trim()
    if (accessToken.length === 0) {
      throw new Error("ZID_DIRECT_TOKEN_MISSING")
    }

    let store: Awaited<ReturnType<typeof fetchStoreInfo>>
    try {
      store = await fetchStoreInfo(config, { access_token: accessToken })
    } catch {
      // fetchStoreInfo already logs the real status/body -- surface a distinct, actionable
      // reason here rather than the OAuth-flow's generic account-discovery error code, since the
      // fix for this one is "check the token pasted in from Zid's dashboard", not "reconnect".
      throw new Error("ZID_DIRECT_TOKEN_INVALID")
    }

    const resolvedProject = await this.repository.resolveProject({
      organizationId: actor.organizationId,
      workspaceId: input.workspaceId ?? actor.workspaceId ?? null,
      projectId: input.projectId ?? null,
      createForUserId: actor.userId,
    })

    const existingConnection = await this.repository.findConnectionByProject(
      actor.organizationId,
      resolvedProject.projectId
    )
    const connectionId = existingConnection?.id ?? randomUUID()
    const now = new Date().toISOString()

    const discoveredAccounts = [
      {
        customerId: String(store.id),
        displayName: store.name ?? null,
        currencyCode: store.currency ?? null,
        timeZone: store.timezone ?? null,
        organizationId: null,
        organizationName: null,
        status: "active" as const,
      },
    ]
    const primaryAccount = discoveredAccounts[0]

    await this.repository.withTransaction(async () => {
      await this.repository.upsertConnection({
        id: connectionId,
        organizationId: actor.organizationId,
        workspaceId: resolvedProject.workspaceId,
        projectId: resolvedProject.projectId,
        dataSourceId: null,
        providerAccountId: primaryAccount.customerId,
        providerAccountName: primaryAccount.displayName ?? "Zid Store",
        providerAccountEmail: null,
        storeDomain: normalizeDomain(store.url),
        storeUuid: store.uuid ?? null,
        // No refresh token for a directly-issued access token -- this is the signal
        // resolveAccessToken uses to skip the refresh_token grant entirely for this connection.
        encryptedRefreshToken: null,
        encryptedAccessToken: encryptSecret(accessToken, config.tokenEncryptionKey),
        encryptedAuthorizationToken: null,
        scopes: config.scopes,
        // Zid's Direct API Integration token carries no expiry info -- treated as long-lived
        // until the merchant rotates or revokes it from their own dashboard.
        tokenExpiresAt: null,
        status: "connected",
        connectionReference: input.connectionName ?? primaryAccount.displayName ?? null,
        lastConnectedAt: now,
        lastDisconnectedAt: null,
        actorUserId: actor.userId,
        nowIso: now,
      })

      await this.repository.replaceAccessibleCustomerAccounts({
        connectionId,
        actorUserId: actor.userId,
        selectedCustomerId: primaryAccount.customerId,
        accounts: discoveredAccounts,
      })

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.authorization.completed",
          aggregateId: connectionId,
          actorUserId: actor.userId,
          organizationId: actor.organizationId,
          workspaceId: resolvedProject.workspaceId,
          projectId: resolvedProject.projectId,
          occurredAt: now,
          payload: {
            accountId: primaryAccount.customerId,
            accountName: primaryAccount.displayName,
            source: "direct_token",
          },
        },
        "integration.zid_oauth.connected"
      )
    })

    return {
      connectionId,
      projectId: resolvedProject.projectId,
      workspaceId: resolvedProject.workspaceId,
      organizationId: actor.organizationId,
      accountName: primaryAccount.displayName ?? "Zid Store",
      accountEmail: null,
      connectedAt: now,
      status: "connected",
    }
  }

  // Marketplace-initiated install: the merchant arrived via Zid's own App Market "Activate"
  // button -- the merchant may not even have a MADAR account yet. State is now validated and
  // consumed by completeMarketplaceAuthorization (the only caller) before this runs; this method
  // itself only exchanges the code and stores the result unclaimed, since there is no
  // organization to attach a real connection to until the merchant logs in/registers and claims
  // it via claimInstall.
  async completeMarketplaceInstall(input: { code: string }): Promise<{
    installId: string
    claimToken: string
    storeName: string
    merchantEmail: string | null
    merchantName: string | null
    merchantEmailVerified: boolean
  }> {
    const config = await this.loadResolvedConfig()

    const token = await exchangeAuthorizationCode({ code: input.code, config })

    if (!token.refresh_token || token.refresh_token.trim().length === 0) {
      throw new Error("ZID_OAUTH_REFRESH_TOKEN_MISSING")
    }

    const store = await fetchStoreInfo(config, token)
    const scopes = parseScopes(token.scope)
    const effectiveScopes = scopes.length > 0 ? scopes : config.scopes
    const storeName = store.name ?? "Zid Store"

    const installId = randomUUID()
    const claimToken = createClaimToken()
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()

    await this.repository.saveMarketplaceInstall({
      id: installId,
      claimTokenHash: hashClaimToken(claimToken),
      zidStoreExternalId: String(store.id),
      zidStoreUuid: store.uuid ?? null,
      zidStoreDomain: normalizeDomain(store.url),
      zidStoreName: storeName,
      zidStoreCurrency: store.currency ?? null,
      zidStoreTimezone: store.timezone ?? null,
      encryptedAccessToken: encryptSecret(token.access_token, config.tokenEncryptionKey),
      encryptedRefreshToken: encryptSecret(token.refresh_token, config.tokenEncryptionKey),
      encryptedAuthorizationToken: token.authorization
        ? encryptSecret(token.authorization, config.tokenEncryptionKey)
        : null,
      scopes: effectiveScopes,
      tokenExpiresAt: token.expires_in
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : null,
      expiresAt,
    })

    return {
      installId,
      claimToken,
      storeName,
      merchantEmail: store.merchantEmail,
      merchantName: store.merchantName,
      merchantEmailVerified: store.merchantEmailVerified,
    }
  }

  // Public-safe read (no secrets) -- used by the claim page before any MADAR session exists,
  // to show "connect store {name}" ahead of the login/register step.
  async getPendingInstallSummary(claimToken: string) {
    const row = await this.repository.findPendingInstallByTokenHash(hashClaimToken(claimToken))
    if (!row) {
      throw new Error("ZID_MARKETPLACE_INSTALL_NOT_FOUND")
    }

    const status = String(row.status)
    if (status === "unclaimed") {
      const expiresAt = new Date(String(row.expires_at)).getTime()
      if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
        throw new Error("ZID_MARKETPLACE_INSTALL_EXPIRED")
      }
    }

    return {
      storeName: (row.zid_store_name as string | null) ?? "Zid Store",
      currency: (row.zid_store_currency as string | null) ?? null,
      status,
    }
  }

  // Claims an unclaimed marketplace install into the now-authenticated actor's organization --
  // reuses the already-exchanged tokens from completeMarketplaceInstall, no new token exchange.
  async claimInstall(
    actor: AuthenticatedActor,
    claimToken: string
  ): Promise<ZidOAuthCallbackResult> {
    assertActorCanManageIntegrations(actor)

    const row = await this.repository.findPendingInstallByTokenHash(hashClaimToken(claimToken))
    if (!row) {
      throw new Error("ZID_MARKETPLACE_INSTALL_NOT_FOUND")
    }
    if (String(row.status) !== "unclaimed") {
      throw new Error("ZID_MARKETPLACE_INSTALL_ALREADY_CLAIMED")
    }
    const expiresAt = new Date(String(row.expires_at)).getTime()
    if (Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
      throw new Error("ZID_MARKETPLACE_INSTALL_EXPIRED")
    }

    const resolvedProject = await this.repository.resolveOrCreateDefaultProject(
      actor.organizationId,
      actor.workspaceId ?? null,
      actor.userId
    )

    const existingConnection = await this.repository.findConnectionByProject(
      actor.organizationId,
      resolvedProject.projectId
    )
    const connectionId = existingConnection?.id ?? randomUUID()
    const now = new Date().toISOString()
    const storeName = (row.zid_store_name as string | null) ?? "Zid Store"
    const storeExternalId = String(row.zid_store_external_id)
    const scopesRaw = row.scopes
    const scopes = Array.isArray(scopesRaw) ? (scopesRaw as string[]) : []

    await this.repository.withTransaction(async () => {
      // Connection row must exist before the install row's claimed_connection_id FK can point
      // to it -- if the CAS below fails (lost a race to a concurrent claim), the whole
      // transaction rolls back, including this upsert, so creating it first is still safe.
      await this.repository.upsertConnection({
        id: connectionId,
        organizationId: actor.organizationId,
        workspaceId: resolvedProject.workspaceId,
        projectId: resolvedProject.projectId,
        dataSourceId: null,
        providerAccountId: storeExternalId,
        providerAccountName: storeName,
        providerAccountEmail: null,
        // Carried through the pending-install row (migration 046), so a merchant who arrived via
        // Zid's App Market gets working tracking resolution immediately rather than having to
        // reconnect through the direct flow first. Null on installs created before that column
        // existed, which the COALESCE in upsertConnection keeps from clobbering anything a later
        // direct connect captures.
        storeDomain: (row.zid_store_domain as string | null) ?? null,
        storeUuid: (row.zid_store_uuid as string | null) ?? null,
        encryptedRefreshToken: row.encrypted_refresh_token as string,
        encryptedAccessToken: row.encrypted_access_token as string,
        encryptedAuthorizationToken: (row.encrypted_authorization_token as string | null) ?? null,
        scopes,
        tokenExpiresAt: row.token_expires_at
          ? new Date(row.token_expires_at as string | number | Date).toISOString()
          : null,
        status: "connected",
        connectionReference: storeName,
        lastConnectedAt: now,
        lastDisconnectedAt: null,
        actorUserId: actor.userId,
        nowIso: now,
      })

      await this.repository.replaceAccessibleCustomerAccounts({
        connectionId,
        actorUserId: actor.userId,
        selectedCustomerId: storeExternalId,
        accounts: [
          {
            customerId: storeExternalId,
            displayName: storeName,
            currencyCode: (row.zid_store_currency as string | null) ?? null,
            timeZone: (row.zid_store_timezone as string | null) ?? null,
            organizationId: null,
            organizationName: null,
            status: "active",
          },
        ],
      })

      // Single-use CAS -- if this returns false, another request already claimed (or the
      // token expired) between our earlier read and here, so the whole transaction (including
      // the connection upsert above) must roll back rather than silently double-processing.
      const claimed = await this.repository.claimInstallRow({
        installId: String(row.id),
        claimedByUserId: actor.userId,
        claimedOrganizationId: actor.organizationId,
        claimedWorkspaceId: resolvedProject.workspaceId,
        claimedProjectId: resolvedProject.projectId,
        claimedConnectionId: connectionId,
        now,
      })
      if (!claimed) {
        throw new Error("ZID_MARKETPLACE_INSTALL_ALREADY_CLAIMED")
      }

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.authorization.completed",
          aggregateId: connectionId,
          actorUserId: actor.userId,
          organizationId: actor.organizationId,
          workspaceId: resolvedProject.workspaceId,
          projectId: resolvedProject.projectId,
          occurredAt: now,
          payload: {
            accountId: storeExternalId,
            accountName: storeName,
            source: "marketplace_install",
          },
        },
        "integration.zid_oauth.connected"
      )
    })

    return {
      connectionId,
      projectId: resolvedProject.projectId,
      workspaceId: resolvedProject.workspaceId,
      organizationId: actor.organizationId,
      accountName: storeName,
      accountEmail: null,
      connectedAt: now,
      status: "connected",
    }
  }

  async getActiveConnection(actor: AuthenticatedActor) {
    await this.loadResolvedConfig()

    // A workspace with no project yet simply has nothing connected.
    const resolvedProject = await this.repository
      .resolveProject({
        organizationId: actor.organizationId,
        workspaceId: actor.workspaceId ?? null,
        projectId: null,
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.message === "PROJECT_NOT_FOUND") return null
        throw error
      })
    if (!resolvedProject) return { connection: null }

    const connection = await this.repository.findConnectionByProject(
      actor.organizationId,
      resolvedProject.projectId
    )

    if (!connection) {
      return { connection: null }
    }

    const customerAccounts =
      connection.status === "connected"
        ? await this.repository.listAccessibleCustomerAccounts(connection.id)
        : []

    return {
      connection: {
        id: connection.id,
        status: connection.status,
        providerAccountId: connection.providerAccountId,
        providerAccountName: connection.providerAccountName,
        providerAccountEmail: connection.providerAccountEmail,
        connectedAt: connection.lastConnectedAt,
        customerAccounts: customerAccounts.map((acc) => ({
          customerId: acc.customerId,
          displayName: acc.displayName,
          isSelected: acc.isSelected,
        })),
      },
    }
  }

  // Brings a connection's webhook subscriptions up to the current ZID_WEBHOOK_EVENTS, once:
  // connections made before order.*/customer.* were added only ever got product.* events, and
  // Zid only registers on connect. Called best-effort from every sync and every incoming webhook,
  // so existing stores pick the new events up without reconnecting. Recorded after one attempt
  // whatever its outcome (failures are logged per event): retrying on every trigger would
  // re-register the events that DID succeed each time, multiplying Zid's deliveries.
  private readonly webhookRegistrationsInFlight = new Set<string>()

  async ensureWebhooksRegistered(connectionId: string): Promise<void> {
    if (this.webhookRegistrationsInFlight.has(connectionId)) return
    this.webhookRegistrationsInFlight.add(connectionId)
    try {
      // Since the last (re)connect only: uninstalling the app removes its webhooks on Zid's side,
      // so a reinstall -- the same connection row -- has to register them again.
      const [mainDone, cartsDone] = await Promise.all([
        this.repository.hasEventSinceLastConnect(connectionId, ZID_WEBHOOKS_REGISTERED_EVENT),
        this.repository.hasEventSinceLastConnect(connectionId, ZID_CART_WEBHOOKS_REGISTERED_EVENT),
      ])
      if (mainDone && cartsDone) return
      const storeId = await this.repository.findSelectedStoreAccountId(connectionId)
      if (!storeId) return

      const config = await this.loadResolvedConfig()
      const { accessToken, authorizationHeader } = await this.resolveAccessToken(connectionId)
      if (!mainDone) {
        const allSucceeded = await registerZidWebhooks({
          config,
          accessToken,
          authorizationHeader,
          storeId,
        })
        await this.repository.saveEvent(connectionId, ZID_WEBHOOKS_REGISTERED_EVENT, {
          events: ZID_WEBHOOK_EVENTS,
          allSucceeded,
        })
        console.log("zid.webhooks_registered", { connectionId, storeId, allSucceeded })
      }
      if (!cartsDone) {
        const allSucceeded = await registerZidWebhooks({
          config,
          accessToken,
          authorizationHeader,
          storeId,
          events: ZID_CART_WEBHOOK_EVENTS,
        })
        await this.repository.saveEvent(connectionId, ZID_CART_WEBHOOKS_REGISTERED_EVENT, {
          events: ZID_CART_WEBHOOK_EVENTS,
          allSucceeded,
        })
        console.log("zid.cart_webhooks_registered", { connectionId, storeId, allSucceeded })
      }
    } finally {
      this.webhookRegistrationsInFlight.delete(connectionId)
    }
  }

  async resolveAccessToken(connectionId: string) {
    const config = await this.loadResolvedConfig()

    const tokenMaterial = await this.repository.getRawTokenMaterial(connectionId)
    if (!tokenMaterial || !tokenMaterial.encryptedAccessToken) {
      throw new Error("ZID_OAUTH_CONNECTION_NOT_READY")
    }

    // A direct connection (connectDirect, Zid's Direct API Integration) has no refresh token by
    // design -- it's a single merchant-issued credential with no OAuth refresh_token grant behind
    // it, so there's nothing to refresh and no expiry to check against. Decrypt and return it
    // as-is, same shape as the pre-expiry OAuth branch below.
    if (!tokenMaterial.encryptedRefreshToken) {
      const accessToken = decryptSecret(
        tokenMaterial.encryptedAccessToken,
        config.tokenEncryptionKey
      )
      return {
        accessToken,
        authorizationHeader: buildAuthorizationHeader({ access_token: accessToken }),
      }
    }

    if (tokenMaterial.tokenExpiresAt) {
      const expiresAt = new Date(tokenMaterial.tokenExpiresAt).getTime()
      if (!Number.isNaN(expiresAt) && expiresAt > Date.now() + 30_000) {
        const accessToken = decryptSecret(
          tokenMaterial.encryptedAccessToken,
          config.tokenEncryptionKey
        )
        const authorization = tokenMaterial.encryptedAuthorizationToken
          ? decryptSecret(tokenMaterial.encryptedAuthorizationToken, config.tokenEncryptionKey)
          : undefined
        return {
          accessToken,
          authorizationHeader: buildAuthorizationHeader({
            access_token: accessToken,
            authorization,
          }),
        }
      }
    }

    const refreshToken = decryptSecret(
      tokenMaterial.encryptedRefreshToken,
      config.tokenEncryptionKey
    )
    const refreshed = await refreshAccessToken({
      refreshToken,
      config,
    })

    const nextRefreshToken =
      refreshed.refresh_token && refreshed.refresh_token.trim().length > 0
        ? refreshed.refresh_token
        : refreshToken

    const refreshedScopes = parseScopes(refreshed.scope)
    await this.repository.updateTokenMaterial({
      connectionId,
      encryptedRefreshToken: encryptSecret(nextRefreshToken, config.tokenEncryptionKey),
      encryptedAccessToken: encryptSecret(refreshed.access_token, config.tokenEncryptionKey),
      // Zid's refresh response may or may not include a fresh `authorization` value the same
      // way the initial token exchange does -- persist it when present so later calls keep
      // using the correct credential; if absent, this deliberately clears the stale one rather
      // than keeping an authorization value paired with an access_token it was never issued
      // alongside.
      encryptedAuthorizationToken: refreshed.authorization
        ? encryptSecret(refreshed.authorization, config.tokenEncryptionKey)
        : null,
      tokenExpiresAt: refreshed.expires_in
        ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
        : null,
      scopes: refreshedScopes.length > 0 ? refreshedScopes : config.scopes,
    })

    return {
      accessToken: refreshed.access_token,
      authorizationHeader: buildAuthorizationHeader(refreshed),
    }
  }

  private async findOwnedConnectionOrThrow(actor: AuthenticatedActor, connectionId: string) {
    const connection = await this.repository.findConnectionById(connectionId)
    if (!connection || connection.organizationId !== actor.organizationId) {
      throw new Error("ZID_OAUTH_CONNECTION_NOT_FOUND")
    }

    if (actor.workspaceId && connection.workspaceId !== actor.workspaceId) {
      throw new Error("ZID_OAUTH_CONNECTION_NOT_FOUND")
    }

    return connection
  }

  async pauseConnection(actor: AuthenticatedActor, connectionId: string) {
    assertActorCanManageIntegrations(actor)

    const connection = await this.findOwnedConnectionOrThrow(actor, connectionId)
    const now = new Date().toISOString()
    const nextStatus = "paused" as const

    await this.repository.withTransaction(async () => {
      await this.repository.setConnectionLifecycleStatus({
        connectionId: connection.id,
        status: nextStatus,
        actorUserId: actor.userId,
        occurredAt: now,
      })

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.connection.paused",
          aggregateId: connection.id,
          actorUserId: actor.userId,
          organizationId: actor.organizationId,
          workspaceId: connection.workspaceId,
          projectId: connection.projectId,
          occurredAt: now,
          payload: {
            previousStatus: connection.status,
            nextStatus,
          },
        },
        "integration.zid_oauth.paused"
      )
    })

    return {
      connectionId: connection.id,
      status: nextStatus,
      updatedAt: now,
    }
  }

  async resumeConnection(actor: AuthenticatedActor, connectionId: string) {
    assertActorCanManageIntegrations(actor)

    const connection = await this.findOwnedConnectionOrThrow(actor, connectionId)
    const now = new Date().toISOString()
    const nextStatus = "connected" as const

    await this.repository.withTransaction(async () => {
      await this.repository.setConnectionLifecycleStatus({
        connectionId: connection.id,
        status: nextStatus,
        actorUserId: actor.userId,
        occurredAt: now,
      })

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.connection.resumed",
          aggregateId: connection.id,
          actorUserId: actor.userId,
          organizationId: actor.organizationId,
          workspaceId: connection.workspaceId,
          projectId: connection.projectId,
          occurredAt: now,
          payload: {
            previousStatus: connection.status,
            nextStatus,
          },
        },
        "integration.zid_oauth.resumed"
      )
    })

    return {
      connectionId: connection.id,
      status: nextStatus,
      updatedAt: now,
    }
  }

  async pauseConnectionsForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    const connectionIds = await this.repository.listConnectionIdsByWorkspace(
      workspaceId,
      "connected"
    )
    const results = []
    for (const connectionId of connectionIds) {
      results.push(await this.pauseConnection(actor, connectionId))
    }
    return results
  }

  async resumeConnectionsForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    const connectionIds = await this.repository.listConnectionIdsByWorkspace(workspaceId, "paused")
    const results = []
    for (const connectionId of connectionIds) {
      results.push(await this.resumeConnection(actor, connectionId))
    }
    return results
  }

  async disconnectConnection(
    actor: AuthenticatedActor,
    input: { connectionId: string; reason?: string }
  ) {
    assertActorCanManageIntegrations(actor)

    const connection = await this.findOwnedConnectionOrThrow(actor, input.connectionId)
    const now = new Date().toISOString()
    const nextStatus = "disconnected" as const

    await this.repository.withTransaction(async () => {
      await this.repository.setConnectionLifecycleStatus({
        connectionId: connection.id,
        status: nextStatus,
        actorUserId: actor.userId,
        occurredAt: now,
      })

      await this.recordLifecycle(
        {
          eventType: "zid.oauth.connection.disconnected",
          aggregateId: connection.id,
          actorUserId: actor.userId,
          organizationId: actor.organizationId,
          workspaceId: connection.workspaceId,
          projectId: connection.projectId,
          occurredAt: now,
          payload: {
            previousStatus: connection.status,
            nextStatus,
            reason: input.reason ?? "Disconnected from connections center",
          },
        },
        "integration.zid_oauth.disconnected"
      )
    })

    return {
      connectionId: connection.id,
      status: nextStatus,
      updatedAt: now,
    }
  }

  // Zid's app.market.application.uninstall (an App Event, see webhook-service.ts): stops every
  // live connection of that store. `verified` is true when the delivery carried our webhook
  // credentials; without them the event is only acted on once Zid itself confirms the store's
  // access is gone, so a forged event can't disconnect a store that still has the app.
  async handleAppUninstall(input: {
    storeIds: string[]
    verified: boolean
    details: Record<string, unknown>
  }): Promise<{ uninstalled: number; ignored: number }> {
    const connections = await this.repository.findLiveConnectionsByStoreId(input.storeIds)
    let uninstalled = 0
    let ignored = 0
    for (const connection of connections) {
      if (!input.verified && !(await this.isAccessRevoked(connection.id))) {
        console.warn("zid.app_uninstall_unconfirmed", { connectionId: connection.id })
        ignored += 1
        continue
      }
      const now = new Date().toISOString()
      await this.repository.withTransaction(async () => {
        await this.repository.markConnectionUninstalled(connection.id, now)
        await this.repository.saveEvent(connection.id, "zid.oauth.connection.uninstalled", {
          ...input.details,
          verified: input.verified,
        })
        await this.repository.appendOutboxEvent({
          eventType: "zid.oauth.connection.uninstalled",
          aggregateId: connection.id,
          occurredAt: now,
          metadata: {
            actorUserId: null,
            organizationId: connection.organizationId,
            workspaceId: connection.workspaceId,
          },
          payload: { reason: "Uninstalled from the Zid App Market" },
        })
      })
      uninstalled += 1
    }
    return { uninstalled, ignored }
  }

  // Whether Zid no longer accepts this connection's credentials: the refresh is refused, or the
  // manager profile answers 401/403. A network failure is not an answer, so it counts as "not
  // revoked" and the connection is left alone.
  private async isAccessRevoked(connectionId: string): Promise<boolean> {
    let access: { accessToken: string; authorizationHeader: string }
    try {
      access = await this.resolveAccessToken(connectionId)
    } catch (error) {
      const message = error instanceof Error ? error.message : ""
      return (
        message === "ZID_OAUTH_TOKEN_REFRESH_FAILED" || message === "ZID_OAUTH_CONNECTION_NOT_READY"
      )
    }
    try {
      const config = await this.loadResolvedConfig()
      const response = await fetch(
        `${config.apiBaseUrl.replace(/\/$/, "")}/managers/account/profile`,
        {
          headers: {
            authorization: access.authorizationHeader,
            "x-manager-token": access.accessToken,
            accept: "application/json",
          },
        }
      )
      return response.status === 401 || response.status === 403
    } catch {
      return false
    }
  }

  async startReconnect(actor: AuthenticatedActor, connectionId: string) {
    assertActorCanManageIntegrations(actor)

    const connection = await this.findOwnedConnectionOrThrow(actor, connectionId)
    const now = new Date().toISOString()

    await this.recordLifecycle(
      {
        eventType: "zid.oauth.connection.reconnect.started",
        aggregateId: connection.id,
        actorUserId: actor.userId,
        organizationId: actor.organizationId,
        workspaceId: connection.workspaceId,
        projectId: connection.projectId,
        occurredAt: now,
        payload: {
          previousStatus: connection.status,
        },
      },
      "integration.zid_oauth.reconnect.started"
    )

    return this.startAuthorization(actor, {
      workspaceId: connection.workspaceId,
      projectId: connection.projectId,
      connectionName: connection.connectionReference,
    })
  }

  async getRecentEvents(
    actor: AuthenticatedActor,
    input: { connectionId: string; limit: number }
  ): Promise<ZidOAuthTimelineResult> {
    assertActorCanManageIntegrations(actor)

    const connection = await this.findOwnedConnectionOrThrow(actor, input.connectionId)
    const events = await this.repository.listRecentOutboxEvents(connection.id, input.limit)

    const items: ZidOAuthTimelineEvent[] = events.map((event) => {
      const payload = event.payload ?? {}
      const action = toTimelineAction(event.eventType, payload)
      const actorUserId = String((event.metadata ?? {}).actorUserId ?? "")
      return {
        id: event.id,
        action,
        occurredAt: event.occurredAt,
        actor: actorUserId.length > 0 ? "user" : "system",
        message: toTimelineMessage(action, payload),
      }
    })

    return {
      connectionId: connection.id,
      items,
    }
  }

  buildSuccessRedirect(result: ZidOAuthCallbackResult) {
    const redirectUrl = toOnboardingRedirectUrl(resolveSuccessRedirectUri())
    redirectUrl.searchParams.set("zid_oauth", "connected")
    redirectUrl.searchParams.set("zid_connection_id", result.connectionId)
    redirectUrl.searchParams.set("zid_project_id", result.projectId)
    redirectUrl.searchParams.set("zid_status", result.status)
    redirectUrl.searchParams.set("zid_account_name", result.accountName)
    redirectUrl.searchParams.set("zid_connected_at", result.connectedAt)
    return redirectUrl.toString()
  }

  buildErrorRedirect(reason: string) {
    const redirectUrl = new URL(resolveSuccessRedirectUri())
    redirectUrl.searchParams.set("zid_oauth", "error")
    redirectUrl.searchParams.set("reason", reason)
    return redirectUrl.toString()
  }

  // Same appUrl resolution buildDefaultConfig() uses for successRedirectUri's own default --
  // deliberately not derived from successRedirectUri itself, since an operator could point
  // ZID_SUCCESS_REDIRECT_URI somewhere off the app root.
  buildInstallClaimRedirect(claimToken: string) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000"
    const redirectUrl = new URL(
      `${appUrl.replace(/\/$/, "")}/integrations/zid/claim/${encodeURIComponent(claimToken)}`
    )
    return redirectUrl.toString()
  }

  // Same appUrl resolution as buildInstallClaimRedirect -- carries only the opaque, single-use
  // handoff token (see ZidMarketplaceAutoProvisionService), never a real session credential.
  buildAutoLoginRedirect(handoffToken: string) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? "http://localhost:3000"
    const redirectUrl = new URL(
      `${appUrl.replace(/\/$/, "")}/integrations/zid/auto-login/${encodeURIComponent(handoffToken)}`
    )
    return redirectUrl.toString()
  }

  async decryptRefreshTokenForTesting(cipherText: string) {
    return decryptSecret(cipherText, this.config.tokenEncryptionKey)
  }

  getOAuthEndpointsForTesting() {
    return {
      authorizationUrl: this.config.authorizationUrl,
      tokenUrl: this.config.tokenUrl,
      apiBaseUrl: this.config.apiBaseUrl,
    }
  }

  private async recordLifecycle(event: ZidOAuthDomainEvent, auditAction: string) {
    await this.repository.saveEvent(event.aggregateId, event.eventType, event.payload)
    await this.repository.appendAuditLog({
      actorUserId: event.actorUserId,
      organizationId: event.organizationId,
      workspaceId: event.workspaceId,
      action: auditAction,
      entityId: event.aggregateId,
      metadata: event.payload,
      createdAt: event.occurredAt,
    })

    await this.repository.appendOutboxEvent({
      eventType: event.eventType,
      aggregateId: event.aggregateId,
      occurredAt: event.occurredAt,
      metadata: {
        actorUserId: event.actorUserId,
        organizationId: event.organizationId,
        workspaceId: event.workspaceId,
        projectId: event.projectId,
      },
      payload: event.payload,
    })
  }
}
