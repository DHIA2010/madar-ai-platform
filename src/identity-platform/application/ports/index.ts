import type { DomainEvent } from "../../domain/events"

export interface Clock {
  now(): Date
  nowIso(): string
}

export interface UuidGenerator {
  generate(): string
}

export interface PasswordHasher {
  hash(plainText: string): string
  verify(plainText: string, encodedHash: string): boolean
}

export interface TokenService {
  generateOpaqueToken(): string
  hashOpaqueToken(token: string): string
  signAccessToken(payload: AccessTokenPayload): string
  verifyAccessToken(token: string): AccessTokenPayload | null
}

export interface AccessTokenPayload {
  sub: string
  sid: string
  org: string
  ws?: string
  typ: "access"
  exp: number
  iat: number
  jti: string
}

export interface RateLimiter {
  check(
    key: string,
    limit: number,
    windowMs: number
  ): Promise<{
    allowed: boolean
    retryAfterSeconds: number
  }>
}

// A plain message a Madar Business company sends to one of its own customers (its automations).
export interface BusinessMessageEmail {
  to: string
  subject: string
  text: string
  // The company's name, shown as the sender's name.
  fromName: string
  // Where an answer goes: the company's own address.
  replyTo: string | null
}

export interface EmailGateway {
  // Optional: a gateway that cannot send it leaves the automations' email step switched off.
  sendBusinessMessageEmail?(input: BusinessMessageEmail): Promise<void>
  // `product` is set for a Madar Business sign-up: the email then wears that brand.
  sendVerificationEmail(input: {
    email: string
    token: string
    // The door they signed up through: the email and the page its link opens wear that brand.
    product?: "business" | "booking" | "pos"
  }): Promise<void>
  sendPasswordResetEmail(input: {
    email: string
    token: string
    // The account's portal, when not Madar One: the email and its link wear that name.
    product?: "booking" | "pos"
  }): Promise<void>
  sendInvitationEmail(input: {
    email: string
    token: string
    organizationId: string
    workspaceId?: string
    organizationName?: string
    workspaceName?: string
    fullName?: string
    // The organization's portal, when not Madar One.
    product?: "booking" | "pos"
  }): Promise<void>
  sendZidWelcomeEmail(input: {
    email: string
    password: string
    loginUrl: string
    storeName: string
  }): Promise<void>
  // A trial or paid period is about to end (billing maintenance, a few days ahead).
  sendRenewalReminderEmail(input: RenewalReminderEmail): Promise<void>
  // A store installed Madar from its platform's app store (Salla): a new account's sign-in
  // details, or -- password null -- that the store was linked to the merchant's existing account.
  sendStoreWelcomeEmail(input: StoreWelcomeEmail): Promise<void>
  // Someone asked Madar's sales team to contact them (madar.my's "talk to sales" form).
  sendSalesLeadEmail(input: SalesLeadEmail): Promise<void>
  // Madar's sales team activated the customer's account after it paid an invoice.
  sendAccountActivatedEmail(input: AccountActivatedEmail): Promise<void>
}

export interface AccountActivatedEmail {
  email: string
  fullName: string
  companyName: string
  // The apps just switched on, already in words.
  applications: string[]
  // A new account: set a password (and sign in). An existing one: sign in.
  newAccount: boolean
  actionUrl: string
}

export interface SalesLeadEmail {
  // Madar's own inbox, not the lead's.
  to: string
  // A "talk to sales" request from madar.my (the default), or a brand-new account.
  leadKind?: "website" | "signup"
  companyName: string
  phone: string | null
  email: string | null
  // Where the lead came from, already in words (e.g. "snapchat / sales_leads").
  source?: string | null
  submittedAt: string
}

export interface StoreWelcomeEmail {
  email: string
  platformName: string
  storeName: string
  loginUrl: string
  // One-click sign-in into the store's account (the button); falls back to loginUrl.
  signInUrl: string | null
  password: string | null
}

export interface RenewalReminderEmail {
  email: string
  organizationName: string
  // Already in Arabic, e.g. "نقطة البيع".
  applicationLabel: string
  kind: "trial" | "paid"
  endsAt: string
  renewUrl: string
}

export interface Logger {
  info(message: string, details?: Record<string, unknown>): void
  warn(message: string, details?: Record<string, unknown>): void
  error(message: string, details?: Record<string, unknown>): void
}

export interface EventPublisher {
  publish(events: DomainEvent[]): Promise<void>
}

export interface StorageProvider {
  putObject(input: { key: string; body: string | Buffer; contentType?: string }): Promise<void>
  getObject(key: string): Promise<Buffer | null>
  deleteObject(key: string): Promise<void>
}

export interface ObjectStorageGateway {
  uploadPublicObject(input: { key: string; body: Buffer; contentType: string }): Promise<string>
  // For files the bucket does not make public (see PRIVATE_FILE_PREFIXES in server.ts): the key a
  // stored file URL points to, and the file itself, read on the server for an authorized user.
  keyFromUrl?(url: string): string | null
  readObject?(key: string): Promise<{ body: Buffer; contentType: string } | null>
}

export interface CacheProvider {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds?: number): Promise<void>
  delete(key: string): Promise<void>
  healthCheck(): Promise<{ ok: boolean; message: string }>
}

export interface FeatureFlagProvider {
  isEnabled(input: { key: string; workspaceId?: string; defaultValue?: boolean }): Promise<boolean>
}

export interface ConfigurationProvider {
  get(key: string): string | undefined
  require(key: string): string
}

export interface MetricsProvider {
  incrementCounter(name: string, value?: number, tags?: Record<string, string>): void
  recordHistogram(name: string, value: number, tags?: Record<string, string>): void
}
