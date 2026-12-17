import type { PlatformStaffRepository } from "../platform-admin/staff-roles"
import type { EmailGateway } from "../application/ports"
import type { PlatformSettingsRepository } from "../platform-settings/types"
import { randomUUID } from "node:crypto"

import { loadIdentityPlatformConfig, type IdentityPlatformConfig } from "../configuration"
import { IdentityCommandHandlers } from "../application/handlers/command-handlers"
import { IdentityQueryHandlers } from "../application/handlers/query-handlers"
import type { Clock, RateLimiter, UuidGenerator } from "../application/ports"
import {
  createInMemoryRepositories,
  type InMemoryIdentityDataStore,
} from "../infrastructure/storage/in-memory"
import { ScryptPasswordHasher, HmacTokenService } from "../infrastructure/jwt/token-service"
import { ConsoleLogger } from "../infrastructure/logger/console-logger"
import { InMemoryEmailGateway } from "../infrastructure/email/in-memory-email-gateway"
import { SmtpEmailGateway } from "../infrastructure/email/smtp-email-gateway"
import { ResendEmailGateway } from "../infrastructure/email/resend-email-gateway"
import { InMemoryEventPublisher } from "../infrastructure/queue/in-memory-event-publisher"
import { InMemoryRateLimiter } from "../infrastructure/redis/in-memory-rate-limiter"
import { NodeRedisClient } from "../infrastructure/redis/node-redis-client"
import { RedisCacheProvider } from "../infrastructure/redis/redis-cache-provider"
import { RedisRateLimiter } from "../infrastructure/redis/redis-rate-limiter"
import { RedisSessionRepository } from "../infrastructure/redis/redis-session-repository"
import { PostgresDatabase } from "../infrastructure/postgres/database"
import { createPostgresRepositories } from "../infrastructure/postgres/repositories"
import { PostgresOutboxEventPublisher } from "../infrastructure/postgres/outbox-event-publisher"
import { LocalStorageProvider } from "../infrastructure/storage/local-storage-provider"
import { S3ObjectStorageGateway } from "../infrastructure/object-storage/s3-object-storage-gateway"
import { EnvironmentFeatureFlagProvider } from "../infrastructure/feature-flags/environment-feature-flag-provider"
import { EnvironmentConfigurationProvider } from "../infrastructure/configuration/environment-configuration-provider"
import { InMemoryMetricsProvider } from "../infrastructure/observability/in-memory-metrics-provider"
import { GoogleAdsSyncService } from "../google-ads/sync-service"
import {
  AwsSecretsGoogleIdentityCredentialsProvider,
  EnvironmentFirstGoogleIdentityCredentialsProvider,
  type GoogleIdentityCredentialsProvider,
} from "../google-oauth/google-identity-credentials"
import { GoogleOAuthController } from "../google-oauth/controller"
import { GoogleOAuthRepository } from "../google-oauth/repository"
import { GoogleOAuthService } from "../google-oauth/service"
import { GoogleAdsIntegrationProvider } from "../integrations/google-ads/provider"
import { GoogleIdentityIntegrationProvider } from "../integrations/google/provider"
import { SnapchatAdsIntegrationProvider } from "../integrations/snapchat-ads/provider"
import { MetaAdsIntegrationProvider } from "../integrations/meta-ads/provider"
import { SallaIntegrationProvider } from "../integrations/salla/provider"
import { ShopifyIntegrationProvider } from "../integrations/shopify/provider"
import { GoogleAnalyticsIntegrationProvider } from "../integrations/google-analytics/provider"
import { ZidIntegrationProvider } from "../integrations/zid/provider"
import type { ZidAutoProvisionDeps } from "../zid-oauth/auto-provision-service"
import { ChatGptAdsIntegrationProvider } from "../integrations/chatgpt-ads/provider"
import { TikTokAdsIntegrationProvider } from "../integrations/tiktok-ads/provider"
import { IntegrationProviderRegistry } from "../integrations/provider-registry"

class SystemClock implements Clock {
  now() {
    return new Date()
  }
  nowIso() {
    return new Date().toISOString()
  }
}

class CryptoUuidGenerator implements UuidGenerator {
  generate() {
    return randomUUID()
  }
}

export interface IdentityPlatformContainer {
  config: IdentityPlatformConfig
  commands: IdentityCommandHandlers
  queries: IdentityQueryHandlers
  // The same instance the command handlers read (trial length, maintenance mode, sign-up switch),
  // so a change saved from Madar Admin takes effect immediately in this process.
  platformSettings: PlatformSettingsRepository
  // Shared with the command handlers' sign-in check, so a role change applies immediately.
  platformStaff: PlatformStaffRepository
  // For background work outside a request (billing maintenance's renewal reminders).
  emailGateway: EmailGateway
  infrastructure: {
    database?: PostgresDatabase
    cache?: RedisCacheProvider
    storage?: LocalStorageProvider
    featureFlags?: EnvironmentFeatureFlagProvider
    configuration?: EnvironmentConfigurationProvider
    metrics?: InMemoryMetricsProvider
    integrations?: IntegrationProviderRegistry
    googleIdentityCredentialsProvider?: GoogleIdentityCredentialsProvider
    objectStorage?: S3ObjectStorageGateway
    rateLimiter?: RateLimiter
  }
  // Undefined in memory mode -- lets server.ts construct its own standalone
  // ZidMarketplaceAutoProvisionService for the auto-login consume route, the same way it already
  // constructs its own standalone ZidOAuthService for the claim routes, without either of them
  // reaching into IdentityCommandHandlers' private deps.
  zidAutoProvisionDeps?: Omit<ZidAutoProvisionDeps, "loginUrl">
}

export function createIdentityPlatformContainer(
  options: {
    config?: Partial<IdentityPlatformConfig>
    store?: InMemoryIdentityDataStore
    mode?: "memory" | "production"
  } = {}
): IdentityPlatformContainer {
  const config = loadIdentityPlatformConfig(options.config)
  const clock = new SystemClock()
  const uuid = new CryptoUuidGenerator()
  const tokenService = new HmacTokenService(config.jwtSecret, config.tokenHashSecret)
  const mode = options.mode ?? "production"

  if (mode === "memory") {
    const configuration = new EnvironmentConfigurationProvider()
    const metrics = new InMemoryMetricsProvider()
    const featureFlags = new EnvironmentFeatureFlagProvider(config)
    const integrations = new IntegrationProviderRegistry()
    integrations.register(new SnapchatAdsIntegrationProvider())
    integrations.register(new MetaAdsIntegrationProvider())
    integrations.register(new SallaIntegrationProvider())
    integrations.register(new ShopifyIntegrationProvider())
    integrations.register(new GoogleAnalyticsIntegrationProvider())
    integrations.register(new ZidIntegrationProvider())
    integrations.register(new TikTokAdsIntegrationProvider())
    integrations.register(new ChatGptAdsIntegrationProvider())
    const repositories = createInMemoryRepositories(options.store)
    const rateLimiter = new InMemoryRateLimiter()
    const memoryHasher = new ScryptPasswordHasher()
    const memoryEmailGateway = new InMemoryEmailGateway()
    const commands = new IdentityCommandHandlers({
      config,
      repositories,
      clock,
      uuid,
      hasher: memoryHasher,
      tokenService,
      rateLimiter,
      emailGateway: memoryEmailGateway,
      logger: new ConsoleLogger(),
      eventPublisher: new InMemoryEventPublisher(),
      featureFlags,
      metrics,
    })
    const queries = new IdentityQueryHandlers(repositories)
    return {
      config,
      commands,
      queries,
      platformSettings: repositories.platformSettings,
      platformStaff: repositories.platformStaff,
      emailGateway: memoryEmailGateway,
      infrastructure: {
        configuration,
        metrics,
        featureFlags,
        integrations,
        googleIdentityCredentialsProvider: undefined,
        rateLimiter,
      },
      // Memory mode's ZidIntegrationProvider is registered above with no database, so it never
      // actually uses this -- exposed anyway so a test can attach a real database afterwards
      // (as zid-oauth.marketplace-install.test.ts does) and re-register a fully-wired provider
      // with these same repositories/hasher/emailGateway rather than constructing its own.
      zidAutoProvisionDeps: {
        users: repositories.users,
        organizations: repositories.organizations,
        workspaces: repositories.workspaces,
        memberships: repositories.memberships,
        sessions: repositories.sessions,
        customRoles: repositories.customRoles,
        hasher: memoryHasher,
        emailGateway: memoryEmailGateway,
        tokenService,
        uuid,
        clock,
        config,
      },
    }
  }

  const database = PostgresDatabase.fromConfig(config)
  const redis = new NodeRedisClient(config)
  const sessionRepository = new RedisSessionRepository(redis, config)
  const repositories = createPostgresRepositories({
    db: database,
    tokenService,
    sessions: sessionRepository,
  })
  const cache = new RedisCacheProvider(redis, config)
  const storage = new LocalStorageProvider(config)
  const objectStorage = config.objectStorageBucket ? new S3ObjectStorageGateway(config) : undefined
  const featureFlags = new EnvironmentFeatureFlagProvider(config)
  const configuration = new EnvironmentConfigurationProvider()
  const metrics = new InMemoryMetricsProvider()
  const googleIdentityCredentialsProvider = new EnvironmentFirstGoogleIdentityCredentialsProvider(
    new AwsSecretsGoogleIdentityCredentialsProvider()
  )
  // Hoisted above `commands` (which also uses them) so the Zid marketplace auto-provisioning
  // path -- which needs to hash a generated password and email it, exactly like a normal
  // signup -- shares the same hasher/emailGateway instances rather than constructing its own.
  const hasher = new ScryptPasswordHasher()
  const emailGateway = config.resendApiKey
    ? new ResendEmailGateway(config)
    : new SmtpEmailGateway(config)
  const integrations = new IntegrationProviderRegistry()
  integrations.register(new SnapchatAdsIntegrationProvider(database))
  integrations.register(new MetaAdsIntegrationProvider(database))
  integrations.register(new SallaIntegrationProvider(database))
  integrations.register(new ShopifyIntegrationProvider(database))
  integrations.register(new GoogleAnalyticsIntegrationProvider(database))
  integrations.register(
    new ZidIntegrationProvider(database, {
      users: repositories.users,
      organizations: repositories.organizations,
      workspaces: repositories.workspaces,
      memberships: repositories.memberships,
      sessions: repositories.sessions,
      customRoles: repositories.customRoles,
      hasher,
      emailGateway,
      tokenService,
      uuid,
      clock,
      config,
    })
  )
  integrations.register(new TikTokAdsIntegrationProvider(database))
  integrations.register(new ChatGptAdsIntegrationProvider(database))
  const googleOAuthController = new GoogleOAuthController(
    new GoogleOAuthService(
      new GoogleOAuthRepository(database),
      undefined,
      googleIdentityCredentialsProvider
    )
  )
  integrations.register(new GoogleIdentityIntegrationProvider(googleOAuthController))
  integrations.register(
    new GoogleAdsIntegrationProvider(
      new GoogleAdsSyncService(database, {
        apiBaseUrl:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_API_BASE_URL ??
          // v22 sunsets October 7, 2026 -- see google-oauth/service.ts's own copy of this default
          // for the full migration note.
          "https://googleads.googleapis.com/v25",
        tokenEndpoint:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_TOKEN_ENDPOINT ??
          "https://oauth2.googleapis.com/token",
        encryptionKey:
          process.env.IDENTITY_PLATFORM_GOOGLE_OAUTH_TOKEN_ENCRYPTION_KEY ??
          process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
          "",
        developerToken:
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN ??
          process.env.GOOGLE_ADS_DEVELOPER_TOKEN ??
          "",
        loginCustomerId: process.env.IDENTITY_PLATFORM_GOOGLE_ADS_LOGIN_CUSTOMER_ID,
        maxRetries: Number(process.env.IDENTITY_PLATFORM_GOOGLE_ADS_MAX_RETRIES ?? "2"),
        minRequestIntervalMs: Number(
          process.env.IDENTITY_PLATFORM_GOOGLE_ADS_RATE_LIMIT_MS ?? "75"
        ),
      })
    )
  )
  const rateLimiter = new RedisRateLimiter(redis, config)
  const commands = new IdentityCommandHandlers({
    config,
    repositories,
    clock,
    uuid,
    hasher,
    tokenService,
    rateLimiter,
    emailGateway,
    logger: new ConsoleLogger(),
    eventPublisher: new PostgresOutboxEventPublisher(database),
    featureFlags,
    metrics,
    objectStorage,
  })
  const queries = new IdentityQueryHandlers(repositories)
  return {
    config,
    commands,
    queries,
    platformSettings: repositories.platformSettings,
    platformStaff: repositories.platformStaff,
    emailGateway,
    infrastructure: {
      database,
      cache,
      storage,
      featureFlags,
      configuration,
      metrics,
      integrations,
      googleIdentityCredentialsProvider,
      objectStorage,
      rateLimiter,
    },
    zidAutoProvisionDeps: {
      users: repositories.users,
      organizations: repositories.organizations,
      workspaces: repositories.workspaces,
      memberships: repositories.memberships,
      sessions: repositories.sessions,
      customRoles: repositories.customRoles,
      hasher,
      emailGateway,
      tokenService,
      uuid,
      clock,
      config,
    },
  }
}
