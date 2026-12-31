import { createHash } from "node:crypto"

import type { Role } from "../../types"
import type { IdentityPlatformConfig } from "../../configuration"
import type { RequestContext, AuthenticatedActor, TokenPair } from "../dto/identity-dtos"
import type {
  AcceptInvitationCommand,
  AddTeamMemberCommand,
  ArchiveOrganizationCommand,
  ArchiveWorkspaceCommand,
  AssignMemberCustomRoleCommand,
  AssignMemberRoleCommand,
  AssignUserWorkspacesCommand,
  CancelInvitationCommand,
  ChangeEmailCommand,
  ChangePasswordCommand,
  CreateCustomRoleCommand,
  CreateMemberDirectCommand,
  CreateOrganizationCommand,
  CreateTeamCommand,
  CreateWorkspaceCommand,
  DeclineInvitationCommand,
  DeleteCustomRoleCommand,
  DeleteOrganizationCommand,
  DeleteTeamCommand,
  ForgotPasswordCommand,
  InviteMemberCommand,
  LoginUserCommand,
  LogoutCommand,
  ReactivateMemberCommand,
  RefreshSessionCommand,
  RejectSubscriptionActivationRequestCommand,
  RemoveMemberCommand,
  RequestApplicationActivationCommand,
  ResendInvitationCommand,
  RestoreOrganizationCommand,
  RestoreWorkspaceCommand,
  RegisterUserCommand,
  RemoveTeamMemberCommand,
  ResetPasswordCommand,
  RevokeSessionCommand,
  SendMemberPasswordResetCommand,
  SetMemberModuleAccessCommand,
  StartApplicationTrialCommand,
  ActivateFreeApplicationCommand,
  SuspendMemberCommand,
  SwitchWorkspaceCommand,
  TransferOwnershipCommand,
  UpdateCustomRoleCommand,
  UpdateMemberIdentityCommand,
  UpdateMemberProfileCommand,
  UpdateOrganizationCommand,
  UpdateProfileCommand,
  UpdateTeamCommand,
  UpdateWorkspaceCommand,
  UploadAvatarCommand,
  UploadMemberAvatarCommand,
  VerifyEmailCommand,
} from "../commands"
import type {
  Clock,
  EmailGateway,
  EventPublisher,
  FeatureFlagProvider,
  Logger,
  MetricsProvider,
  ObjectStorageGateway,
  PasswordHasher,
  RateLimiter,
  TokenService,
  UuidGenerator,
} from "../ports"
import type { IdentityRepositories } from "../../domain/repositories"
import {
  AuditLogEntity,
  CustomRoleEntity,
  EmailVerificationEntity,
  InvitationEntity,
  MembershipEntity,
  OrganizationEntity,
  PasswordResetEntity,
  SessionEntity,
  SubscriptionActivationRequestEntity,
  TeamEntity,
  UserEntity,
  WorkspaceEntity,
} from "../../domain/entities"
import type { UserState } from "../../domain/entities"
import type { DomainEvent } from "../../domain/events"
import { ERRORS, IdentityError } from "../errors/IdentityError"
import {
  emailProductOf,
  isPortal,
  portalApplicationOf,
  portalsOf,
  portalsSetting,
} from "../../portals"
import {
  hasPermission,
  resolvePermissions,
  ROLE_PERMISSIONS,
} from "../../domain/domain-services/permission-service"
import { resolveMembershipModulePermissions } from "../../domain/domain-services/module-permission-service"
import { SYSTEM_ROLE_DEFINITIONS } from "../../domain/domain-services/system-roles"
import { issueSessionForMember } from "../session-issuer"
import { permissionsForRole, type PlatformRole } from "../../platform-admin/staff-roles"
import { MOYASAR_PLAN_TIER_AMOUNT_HALALAS } from "../../billing/moyasar/plan-pricing"
import {
  activationSettingsPatch,
  bundleTrialSettingsPatch,
  includedTrialSettingsPatch,
} from "../../subscriptions/activation"
import {
  activateFree,
  activatePaid,
  startTrial,
  trialEndFromSettings,
} from "../../subscriptions/lifecycle"
import { findBillingSettingsViolations } from "../../subscriptions/billing-controlled-settings"
import {
  BUSINESS_TRIAL_DAYS,
  MADAR_COMPLETE,
  type SubscriptionApplication,
} from "../../subscriptions/types"

// Approving/rejecting a request someone already reviewed (two staff at once, or a double click)
// is a 409, not the 500 the entity's own plain Error used to surface as.
const subscriptionRequestAlreadyReviewed = () =>
  ERRORS.conflict(
    "SUBSCRIPTION_REQUEST_ALREADY_REVIEWED",
    "This subscription request has already been reviewed."
  )

export interface IdentityCommandHandlerDependencies {
  config: IdentityPlatformConfig
  repositories: IdentityRepositories
  clock: Clock
  uuid: UuidGenerator
  hasher: PasswordHasher
  tokenService: TokenService
  rateLimiter: RateLimiter
  emailGateway: EmailGateway
  logger: Logger
  eventPublisher: EventPublisher
  featureFlags?: FeatureFlagProvider
  metrics?: MetricsProvider
  objectStorage?: ObjectStorageGateway
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class IdentityCommandHandlers {
  constructor(private readonly deps: IdentityCommandHandlerDependencies) {}

  private get now() {
    return this.deps.clock.nowIso()
  }

  private async audit(
    action: string,
    context: RequestContext,
    actorUserId: string | null,
    organizationId: string | null,
    workspaceId: string | null,
    targetType: string,
    targetId: string | null,
    details: Record<string, unknown> = {}
  ) {
    const entry = AuditLogEntity.create({
      id: this.deps.uuid.generate(),
      actorUserId,
      organizationId,
      workspaceId,
      action,
      targetType,
      targetId,
      details,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      createdAt: this.now,
    })
    await this.deps.repositories.auditLogs.append(entry.toState())
  }

  private async enforceRateLimit(key: string, limit: number, windowMs: number) {
    const decision = await this.deps.rateLimiter.check(key, limit, windowMs)
    if (!decision.allowed) {
      throw new IdentityError("AUTH_RATE_LIMITED", 429, "security", "Too many requests.", {
        retryAfterSeconds: decision.retryAfterSeconds,
      })
    }
  }

  private createEvent(input: {
    eventType: string
    aggregateType: string
    aggregateId: string
    context: RequestContext
    payload: Record<string, unknown>
  }): DomainEvent {
    return {
      eventId: this.deps.uuid.generate(),
      eventType: input.eventType,
      eventVersion: 1,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      occurredAt: this.now,
      metadata: {
        requestId: input.context.requestId,
        correlationId: input.context.correlationId,
      },
      payload: input.payload,
    }
  }

  private async publishEvents(context: RequestContext, events: DomainEvent[]) {
    if (events.length === 0) {
      return
    }
    await this.deps.eventPublisher.publish(events)
    this.deps.logger.info("identity.domain_events.published", {
      requestId: context.requestId,
      correlationId: context.correlationId,
      count: events.length,
      eventTypes: events.map((event) => event.eventType),
    })
  }

  private buildTokenPair(input: {
    userId: string
    organizationId: string
    workspaceId: string | null
    sessionId: string
    rememberMe: boolean
  }): TokenPair {
    const nowSeconds = Math.floor(this.deps.clock.now().getTime() / 1000)
    const accessTokenExpiresAt = new Date(
      (nowSeconds + this.deps.config.accessTokenTtlSeconds) * 1000
    ).toISOString()
    const refreshDays = input.rememberMe
      ? this.deps.config.rememberMeRefreshTokenTtlDays
      : this.deps.config.refreshTokenTtlDays
    const refreshTokenExpiresAt = new Date(
      Date.now() + refreshDays * 24 * 60 * 60 * 1000
    ).toISOString()

    return {
      accessToken: this.deps.tokenService.signAccessToken({
        sub: input.userId,
        sid: input.sessionId,
        org: input.organizationId,
        ws: input.workspaceId ?? undefined,
        typ: "access",
        iat: nowSeconds,
        exp: nowSeconds + this.deps.config.accessTokenTtlSeconds,
        jti: this.deps.uuid.generate(),
      }),
      refreshToken: this.deps.tokenService.generateOpaqueToken(),
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
    }
  }

  async register(command: RegisterUserCommand, context: RequestContext) {
    await this.enforceRateLimit(`register:${context.ipAddress}`, 20, 60_000)
    if (await this.deps.repositories.users.findByEmail(command.email.toLowerCase())) {
      throw ERRORS.emailAlreadyExists()
    }

    if (command.invitationToken) {
      return this.registerViaInvitation(command, command.invitationToken, context)
    }

    // Only new customers are turned away -- joining an existing organization by invitation
    // still works while sign-ups are closed.
    if (!(await this.deps.repositories.platformSettings.get()).newSignupsEnabled) {
      throw ERRORS.signupsClosed()
    }

    if (!command.organizationName) {
      throw ERRORS.validation({ organizationName: "organizationName is required" })
    }

    const timestamp = this.now
    const userId = this.deps.uuid.generate()
    const organizationId = this.deps.uuid.generate()
    const workspaceId = this.deps.uuid.generate()
    const portalTrial = await this.portalTrialFor(command.product)
    const user = UserEntity.register({
      id: userId,
      email: command.email,
      passwordHash: this.deps.hasher.hash(command.password),
      fullName: command.fullName,
      timezone: command.timezone,
      language: command.language,
      organizationId,
      workspaceId,
      now: timestamp,
    })
    const organization = OrganizationEntity.create({
      id: organizationId,
      ownerUserId: userId,
      name: command.organizationName,
      // One platform (27 December 2026): a sign-up from the Madar Business page is an ordinary
      // account; "product" only says where the person came from (the lead and the email).
      // A sign-up through a portal's own door (Madar Booking) opens in that portal, with the
      // application it is built on already on trial: a portal has no apps page to start it from.
      ...(portalTrial ? { settings: portalTrial.settings } : {}),
      now: timestamp,
    })
    const workspace = WorkspaceEntity.create({
      id: workspaceId,
      organizationId,
      name: `${command.organizationName} - Default`,
      now: timestamp,
    })
    const membership = MembershipEntity.create({
      id: this.deps.uuid.generate(),
      organizationId,
      workspaceId,
      userId,
      role: "owner",
      now: timestamp,
    })

    // users.primary_organization_id and organizations.owner_user_id form a circular
    // foreign key, so the user row is inserted first with those references nulled out,
    // then re-saved once the organization and workspace it points to actually exist.
    await this.deps.repositories.users.save({
      ...user.toState(),
      primaryOrganizationId: null,
      activeWorkspaceId: null,
    })
    await this.deps.repositories.organizations.save(organization.toState())
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.deps.repositories.users.save(user.toState())
    await this.deps.repositories.memberships.save(membership.toState())
    if (portalTrial) {
      await this.deps.repositories.organizationSubscriptions.save(
        startTrial(null, {
          id: this.deps.uuid.generate(),
          organizationId,
          application: portalTrial.application,
          trialEndsAt: portalTrial.trialEndsAt,
          now: timestamp,
        })
      )
    }

    const verificationToken = this.deps.tokenService.generateOpaqueToken()
    const verification = EmailVerificationEntity.create({
      id: this.deps.uuid.generate(),
      userId,
      tokenHash: this.deps.tokenService.hashOpaqueToken(verificationToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      consumedAt: null,
      createdAt: timestamp,
    })
    await this.deps.repositories.emailVerifications.save(verification.toState())
    await this.deps.emailGateway.sendVerificationEmail({
      email: user.email,
      token: verificationToken,
      ...(command.product ? { product: command.product } : {}),
    })

    await this.audit(
      "auth.register",
      context,
      userId,
      organizationId,
      workspaceId,
      "user",
      userId,
      {
        email: user.email,
      }
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "UserRegistered",
        aggregateType: "user",
        aggregateId: userId,
        context,
        payload: { userId, organizationId, workspaceId, email: user.email },
      }),
      this.createEvent({
        eventType: "OrganizationCreated",
        aggregateType: "organization",
        aggregateId: organizationId,
        context,
        payload: { organizationId, ownerUserId: userId },
      }),
      this.createEvent({
        eventType: "WorkspaceCreated",
        aggregateType: "workspace",
        aggregateId: workspaceId,
        context,
        payload: { workspaceId, organizationId },
      }),
      this.createEvent({
        eventType: "EmailVerificationRequested",
        aggregateType: "user",
        aggregateId: userId,
        context,
        payload: { userId, email: user.email },
      }),
    ])

    return {
      userId,
      organizationId,
      workspaceId,
      verificationToken,
    }
  }

  // A user registering off an invitation link joins the inviting organization directly
  // instead of getting a brand-new org of their own, matching what acceptInvitation does
  // for a user who already had an account.
  // memberships.workspace_id is NOT NULL, so an org-wide invitation (no specific
  // workspace chosen) can't be persisted as-is -- fall back to the organization's
  // earliest workspace, mirroring what a fresh registration would create.
  private async resolveMembershipWorkspaceId(organizationId: string, workspaceId: string | null) {
    if (workspaceId) return workspaceId
    const fallback =
      await this.deps.repositories.workspaces.findFirstByOrganizationId(organizationId)
    if (!fallback) {
      throw ERRORS.notFound("Workspace")
    }
    return fallback.id
  }

  private async registerViaInvitation(
    command: RegisterUserCommand,
    invitationToken: string,
    context: RequestContext
  ) {
    const invitationState = await this.deps.repositories.invitations.findByToken(invitationToken)
    if (!invitationState) {
      throw ERRORS.tokenInvalid()
    }
    const invitation = InvitationEntity.rehydrate(invitationState)
    if (
      !invitation.canAccept(Date.now()) ||
      invitation.email.toLowerCase() !== command.email.toLowerCase()
    ) {
      throw ERRORS.tokenInvalid()
    }
    const membershipWorkspaceId = await this.resolveMembershipWorkspaceId(
      invitation.organizationId,
      invitation.workspaceId
    )

    const timestamp = this.now
    const userId = this.deps.uuid.generate()
    const user = UserEntity.register({
      id: userId,
      email: command.email,
      passwordHash: this.deps.hasher.hash(command.password),
      fullName: command.fullName,
      timezone: command.timezone,
      language: command.language,
      organizationId: invitation.organizationId,
      workspaceId: membershipWorkspaceId,
      now: timestamp,
    })
    await this.deps.repositories.users.save(user.toState())

    invitation.accept(this.now)
    await this.deps.repositories.invitations.save(invitation.toState())
    const membership = MembershipEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: invitation.organizationId,
      workspaceId: membershipWorkspaceId,
      userId,
      role: invitation.role,
      status: "active",
      invitedByUserId: invitation.invitedBy,
      acceptedAt: this.now,
      now: timestamp,
    })
    await this.deps.repositories.memberships.save(membership.toState())

    const verificationToken = this.deps.tokenService.generateOpaqueToken()
    const verification = EmailVerificationEntity.create({
      id: this.deps.uuid.generate(),
      userId,
      tokenHash: this.deps.tokenService.hashOpaqueToken(verificationToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      consumedAt: null,
      createdAt: timestamp,
    })
    await this.deps.repositories.emailVerifications.save(verification.toState())
    await this.deps.emailGateway.sendVerificationEmail({
      email: user.email,
      token: verificationToken,
    })

    await this.audit(
      "auth.register",
      context,
      userId,
      invitation.organizationId,
      invitation.workspaceId,
      "user",
      userId,
      { email: user.email, viaInvitation: true }
    )
    await this.audit(
      "organization.invitation_accepted",
      context,
      userId,
      invitation.organizationId,
      invitation.workspaceId,
      "invitation",
      invitation.toState().id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "UserRegistered",
        aggregateType: "user",
        aggregateId: userId,
        context,
        payload: {
          userId,
          organizationId: invitation.organizationId,
          workspaceId: invitation.workspaceId,
          email: user.email,
        },
      }),
      this.createEvent({
        eventType: "InvitationAccepted",
        aggregateType: "invitation",
        aggregateId: invitation.toState().id,
        context,
        payload: {
          invitationId: invitation.toState().id,
          userId,
          workspaceId: invitation.workspaceId,
        },
      }),
      this.createEvent({
        eventType: "MemberJoined",
        aggregateType: "organization",
        aggregateId: invitation.organizationId,
        context,
        payload: { organizationId: invitation.organizationId, userId, role: invitation.role },
      }),
      this.createEvent({
        eventType: "EmailVerificationRequested",
        aggregateType: "user",
        aggregateId: userId,
        context,
        payload: { userId, email: user.email },
      }),
    ])

    return {
      userId,
      organizationId: invitation.organizationId,
      workspaceId: invitation.workspaceId,
      verificationToken,
    }
  }

  async verifyEmail(command: VerifyEmailCommand, context: RequestContext) {
    const tokenHash = this.deps.tokenService.hashOpaqueToken(command.token)
    const verificationState =
      await this.deps.repositories.emailVerifications.findByTokenHash(tokenHash)
    if (!verificationState) {
      throw ERRORS.tokenInvalid()
    }
    const verification = EmailVerificationEntity.rehydrate(verificationState)
    if (!verification.canConsume(Date.now())) {
      throw ERRORS.tokenInvalid()
    }
    const userState = await this.deps.repositories.users.findById(verification.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    const user = UserEntity.rehydrate(userState)
    user.verifyEmail(this.now)
    verification.consume(this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.deps.repositories.emailVerifications.save(verification.toState())
    await this.audit(
      "auth.verify_email",
      context,
      user.id,
      user.toState().primaryOrganizationId,
      user.activeWorkspaceId,
      "user",
      user.id
    )
  }

  // What a sign-up through a portal's own door starts with: the portal on the organization, and
  // a free trial of the application the portal is built on.
  private async portalTrialFor(product: RegisterUserCommand["product"]) {
    if (!isPortal(product)) return null
    const application = portalApplicationOf(product)
    if (!application) return null
    const { trialDays } = await this.deps.repositories.platformSettings.get()
    const trialEndsAt = new Date(
      new Date(this.now).getTime() + trialDays * 24 * 60 * 60 * 1000
    ).toISOString()
    return {
      application,
      trialEndsAt,
      settings: {
        portals: portalsSetting([product]),
        ...includedTrialSettingsPatch({}, application, trialEndsAt),
        [IdentityCommandHandlers.APPLICATION_SETTINGS_KEY[application]]: true,
        [`${application}TrialEndsAt`]: trialEndsAt,
        [`${application}TrialUsed`]: true,
      },
    }
  }

  async login(command: LoginUserCommand, context: RequestContext) {
    await this.enforceRateLimit(`login:${context.ipAddress}`, 50, 60_000)
    const userState = await this.deps.repositories.users.findByEmail(command.email.toLowerCase())
    if (!userState) {
      throw ERRORS.invalidCredentials()
    }
    const user = UserEntity.rehydrate(userState)
    const loginCheck = user.ensureCanLogin(Date.now())
    if (!loginCheck.allowed) {
      if (loginCheck.reason === "locked") {
        throw ERRORS.locked(loginCheck.lockedUntil as string)
      }
      if (loginCheck.reason === "pending_verification") {
        throw ERRORS.emailNotVerified()
      }
      throw ERRORS.forbidden()
    }
    if (!this.deps.hasher.verify(command.password, user.toState().passwordHash)) {
      user.recordFailedLogin(
        this.now,
        Date.now(),
        this.deps.config.lockoutAttempts,
        this.deps.config.lockoutMinutes
      )
      await this.deps.repositories.users.save(user.toState())
      await this.audit(
        "auth.login_failed",
        context,
        user.id,
        user.toState().primaryOrganizationId,
        user.activeWorkspaceId,
        "user",
        user.id
      )
      throw ERRORS.invalidCredentials()
    }

    await this.rejectDuringMaintenance(user.toState().email, user.id)

    user.recordSuccessfulLogin(this.now)
    await this.deps.repositories.users.save(user.toState())
    const memberships = await this.deps.repositories.memberships.listByUserId(user.id)
    const membership = memberships.find((candidate) => candidate.status === "active")
    if (!membership) {
      if (memberships.some((candidate) => candidate.status === "suspended")) {
        throw ERRORS.accountSuspended()
      }
      throw ERRORS.forbidden()
    }
    // Each portal has its own sign-in page: an account of another portal is told which is its own
    // (after the password is proven, so the answer tells a stranger nothing).
    if (command.portal) {
      const organization = await this.deps.repositories.organizations.findById(
        membership.organizationId
      )
      const own = portalsOf(organization?.settings)
      if (!own.includes(command.portal)) {
        throw new IdentityError(
          "AUTH_OTHER_PORTAL",
          403,
          "business",
          "This account belongs to another Madar portal.",
          { portals: own }
        )
      }
    }

    const result = await issueSessionForMember({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.toState().fullName,
        avatarUrl: user.toState().avatarUrl,
        timezone: user.toState().timezone,
        language: user.toState().language,
        status: user.status,
      },
      membership: {
        organizationId: membership.organizationId,
        workspaceId: membership.workspaceId,
        role: membership.role,
        customRoleId: membership.customRoleId,
        moduleAccessRevoked: membership.moduleAccessRevoked,
      },
      context: { ipAddress: context.ipAddress, userAgent: context.userAgent },
      rememberMe: Boolean(command.rememberMe),
      now: this.now,
      deps: {
        config: this.deps.config,
        clock: this.deps.clock,
        uuid: this.deps.uuid,
        tokenService: this.deps.tokenService,
        sessions: this.deps.repositories.sessions,
        customRoles: this.deps.repositories.customRoles,
      },
    })

    await this.audit(
      "auth.login",
      context,
      user.id,
      membership.organizationId,
      membership.workspaceId,
      "session",
      result.session.sessionId
    )

    // Madar staff land on Madar Admin straight after signing in -- the console's guard reads this
    // from the login response, before any later profile fetch.
    const platformRole = await this.resolvePlatformRole(user.id, user.email)
    return {
      ...result,
      user: {
        ...result.user,
        isPlatformAdmin: platformRole !== null,
        platformRole,
        platformPermissions: permissionsForRole(platformRole),
      },
    }
  }

  async refresh(command: RefreshSessionCommand, context: RequestContext) {
    await this.enforceRateLimit(`refresh:${context.ipAddress}`, 120, 60_000)
    const tokenHash = this.deps.tokenService.hashOpaqueToken(command.refreshToken)
    const sessionState = await this.deps.repositories.sessions.findByRefreshTokenHash(tokenHash)
    if (!sessionState) {
      throw ERRORS.tokenInvalid()
    }
    const session = SessionEntity.rehydrate(sessionState)
    if (session.isRevoked() || session.isExpired(Date.now())) {
      throw ERRORS.tokenInvalid()
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      session.userId,
      session.organizationId
    )
    if (!membership || membership.status !== "active") {
      throw ERRORS.tokenInvalid()
    }
    const tokens = this.buildTokenPair({
      userId: session.userId,
      organizationId: session.organizationId,
      workspaceId: session.workspaceId,
      sessionId: session.id,
      rememberMe: session.rememberMe,
    })
    session.rotateRefreshToken(
      this.deps.tokenService.hashOpaqueToken(tokens.refreshToken),
      tokens.refreshTokenExpiresAt,
      this.now
    )
    await this.deps.repositories.sessions.save(session.toState())
    await this.audit(
      "auth.refresh",
      context,
      session.userId,
      session.organizationId,
      session.workspaceId,
      "session",
      session.id
    )
    return {
      sessionId: session.id,
      organizationId: session.organizationId,
      workspaceId: session.workspaceId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      rememberMe: session.rememberMe,
    }
  }

  async logout(command: LogoutCommand, context: RequestContext, actor: AuthenticatedActor) {
    const sessionState = await this.deps.repositories.sessions.findById(command.sessionId)
    if (!sessionState || sessionState.userId !== actor.userId) {
      throw ERRORS.notFound("Session")
    }
    const session = SessionEntity.rehydrate(sessionState)
    session.revoke(this.now)
    await this.deps.repositories.sessions.save(session.toState())
    await this.audit(
      "auth.logout",
      context,
      actor.userId,
      actor.organizationId,
      actor.workspaceId,
      "session",
      session.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "SessionRevoked",
        aggregateType: "session",
        aggregateId: session.id,
        context,
        payload: { sessionId: session.id, userId: actor.userId, reason: "logout" },
      }),
    ])
  }

  async revokeSession(
    command: RevokeSessionCommand,
    context: RequestContext,
    actor: AuthenticatedActor
  ) {
    const sessionState = await this.deps.repositories.sessions.findById(command.sessionId)
    if (!sessionState) {
      throw ERRORS.notFound("Session")
    }

    const isOwnSession = sessionState.userId === actor.userId
    if (!isOwnSession) {
      // Revoking another user's session is an admin action scoped to the actor's
      // own organization -- a session from a different org is treated as not
      // found rather than forbidden, so its existence isn't leaked cross-tenant.
      if (sessionState.organizationId !== actor.organizationId) {
        throw ERRORS.notFound("Session")
      }
      if (!hasPermission(actor.roles, "session:revoke")) {
        throw ERRORS.forbidden()
      }
    }

    const session = SessionEntity.rehydrate(sessionState)
    session.revoke(this.now)
    await this.deps.repositories.sessions.save(session.toState())
    await this.audit(
      "auth.session_revoke",
      context,
      actor.userId,
      session.organizationId,
      session.workspaceId,
      "session",
      session.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "SessionRevoked",
        aggregateType: "session",
        aggregateId: session.id,
        context,
        payload: { sessionId: session.id, userId: session.userId, reason: "manual_revoke" },
      }),
    ])
  }

  // A link for someone who has never had a password (an account Madar's sales team activated) to
  // set one: the same token the reset-password page takes, but valid for days, not an hour.
  async issuePasswordSetupToken(userId: string, ttlMs: number): Promise<string> {
    const token = this.deps.tokenService.generateOpaqueToken()
    const entry = PasswordResetEntity.create({
      id: this.deps.uuid.generate(),
      userId,
      tokenHash: this.deps.tokenService.hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
      consumedAt: null,
      createdAt: this.now,
    })
    await this.deps.repositories.passwordResets.save(entry.toState())
    return token
  }

  async createPasswordReset(command: ForgotPasswordCommand, context: RequestContext) {
    await this.enforceRateLimit(`password_reset:${context.ipAddress}`, 10, 60_000)
    const userState = await this.deps.repositories.users.findByEmail(command.email.toLowerCase())
    if (!userState) {
      return { accepted: true }
    }
    const token = this.deps.tokenService.generateOpaqueToken()
    const entry = PasswordResetEntity.create({
      id: this.deps.uuid.generate(),
      userId: userState.id,
      tokenHash: this.deps.tokenService.hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      consumedAt: null,
      createdAt: this.now,
    })
    await this.deps.repositories.passwordResets.save(entry.toState())
    const resetOrganization = userState.primaryOrganizationId
      ? await this.deps.repositories.organizations.findById(userState.primaryOrganizationId)
      : null
    await this.deps.emailGateway.sendPasswordResetEmail({
      email: userState.email,
      token,
      ...emailProductOf(resetOrganization?.settings),
    })
    await this.audit(
      "auth.password_reset_requested",
      context,
      userState.id,
      userState.primaryOrganizationId,
      userState.activeWorkspaceId,
      "user",
      userState.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "PasswordResetRequested",
        aggregateType: "user",
        aggregateId: userState.id,
        context,
        payload: { userId: userState.id, email: userState.email },
      }),
    ])
    return { accepted: true, resetToken: token }
  }

  async resetPassword(command: ResetPasswordCommand, context: RequestContext) {
    const tokenHash = this.deps.tokenService.hashOpaqueToken(command.token)
    const resetState = await this.deps.repositories.passwordResets.findByTokenHash(tokenHash)
    if (!resetState) {
      throw ERRORS.tokenInvalid()
    }
    const reset = PasswordResetEntity.rehydrate(resetState)
    if (!reset.canConsume(Date.now())) {
      throw ERRORS.tokenInvalid()
    }
    const userState = await this.deps.repositories.users.findById(reset.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    const user = UserEntity.rehydrate(userState)
    user.changePassword(this.deps.hasher.hash(command.password), this.now)
    await this.deps.repositories.users.save(user.toState())
    reset.consume(this.now)
    await this.deps.repositories.passwordResets.save(reset.toState())
    for (const sessionState of await this.deps.repositories.sessions.listByUserId(user.id)) {
      if (!sessionState.revokedAt) {
        const session = SessionEntity.rehydrate(sessionState)
        session.revoke(this.now)
        await this.deps.repositories.sessions.save(session.toState())
      }
    }
    await this.audit(
      "auth.password_reset_completed",
      context,
      user.id,
      user.toState().primaryOrganizationId,
      user.activeWorkspaceId,
      "user",
      user.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "PasswordChanged",
        aggregateType: "user",
        aggregateId: user.id,
        context,
        payload: { userId: user.id, reason: "password_reset" },
      }),
    ])
  }

  private toProfileDto(state: UserState) {
    return {
      id: state.id,
      email: state.email,
      fullName: state.fullName,
      avatarUrl: state.avatarUrl,
      timezone: state.timezone,
      language: state.language,
      status: state.status,
      preferences: state.preferences,
      activeWorkspaceId: state.activeWorkspaceId,
      primaryOrganizationId: state.primaryOrganizationId,
      emailVerifiedAt: state.emailVerifiedAt,
    }
  }

  async updateProfile(
    actor: AuthenticatedActor,
    command: UpdateProfileCommand,
    context: RequestContext
  ) {
    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    const user = UserEntity.rehydrate(userState)
    user.updateProfile(command, this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.audit(
      "identity.profile_updated",
      context,
      actor.userId,
      actor.organizationId,
      actor.workspaceId,
      "user",
      actor.userId
    )
    return this.toProfileDto(user.toState())
  }

  async uploadAvatar(
    actor: AuthenticatedActor,
    command: UploadAvatarCommand,
    context: RequestContext
  ) {
    if (!this.deps.objectStorage) {
      throw ERRORS.serviceUnavailable("Avatar uploads are not available right now.")
    }

    const buffer = Buffer.from(command.dataBase64, "base64")
    const MAX_AVATAR_BYTES = 3 * 1024 * 1024
    if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
      throw ERRORS.validation({ avatar: "Image must be between 1 byte and 3MB." })
    }

    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }

    const extension =
      command.contentType.split("/")[1] === "jpeg" ? "jpg" : command.contentType.split("/")[1]
    const key = `avatars/${actor.userId}/${this.deps.uuid.generate()}.${extension}`
    const avatarUrl = await this.deps.objectStorage.uploadPublicObject({
      key,
      body: buffer,
      contentType: command.contentType,
    })

    const user = UserEntity.rehydrate(userState)
    user.updateProfile({ avatarUrl }, this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.audit(
      "identity.avatar_uploaded",
      context,
      actor.userId,
      actor.organizationId,
      actor.workspaceId,
      "user",
      actor.userId
    )
    return this.toProfileDto(user.toState())
  }

  async changeEmail(
    actor: AuthenticatedActor,
    command: ChangeEmailCommand,
    context: RequestContext
  ) {
    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    if (!this.deps.hasher.verify(command.password, userState.passwordHash)) {
      throw ERRORS.invalidCredentials()
    }
    if (await this.deps.repositories.users.findByEmail(command.newEmail.toLowerCase())) {
      throw ERRORS.emailAlreadyExists()
    }
    const user = UserEntity.rehydrate(userState)
    user.changeEmail(command.newEmail, this.now)
    await this.deps.repositories.users.save(user.toState())
    const verificationToken = this.deps.tokenService.generateOpaqueToken()
    const verification = EmailVerificationEntity.create({
      id: this.deps.uuid.generate(),
      userId: user.id,
      tokenHash: this.deps.tokenService.hashOpaqueToken(verificationToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      consumedAt: null,
      createdAt: this.now,
    })
    await this.deps.repositories.emailVerifications.save(verification.toState())
    await this.deps.emailGateway.sendVerificationEmail({
      email: user.toState().email,
      token: verificationToken,
    })
    await this.audit(
      "identity.email_change_requested",
      context,
      actor.userId,
      actor.organizationId,
      actor.workspaceId,
      "user",
      actor.userId
    )
    return { success: true, verificationToken }
  }

  async changePassword(
    actor: AuthenticatedActor,
    command: ChangePasswordCommand,
    context: RequestContext
  ) {
    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    if (!this.deps.hasher.verify(command.currentPassword, userState.passwordHash)) {
      throw ERRORS.invalidCredentials()
    }
    const user = UserEntity.rehydrate(userState)
    user.changePassword(this.deps.hasher.hash(command.newPassword), this.now)
    await this.deps.repositories.users.save(user.toState())
    for (const sessionState of await this.deps.repositories.sessions.listByUserId(actor.userId)) {
      if (!sessionState.revokedAt) {
        const session = SessionEntity.rehydrate(sessionState)
        session.revoke(this.now)
        await this.deps.repositories.sessions.save(session.toState())
      }
    }
    await this.audit(
      "identity.password_changed",
      context,
      actor.userId,
      actor.organizationId,
      actor.workspaceId,
      "user",
      actor.userId
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "PasswordChanged",
        aggregateType: "user",
        aggregateId: actor.userId,
        context,
        payload: { userId: actor.userId, reason: "password_change" },
      }),
    ])
    return { success: true }
  }

  private async resolveTeamPermissions(
    organizationId: string,
    roleReference: string | null
  ): Promise<Record<string, string[]>> {
    if (!roleReference) return {}

    const systemRole = SYSTEM_ROLE_DEFINITIONS.find(
      (definition) => definition.role === roleReference
    )
    if (systemRole) return systemRole.permissions

    const customRoles =
      await this.deps.repositories.customRoles.listByOrganizationId(organizationId)
    const customRole = customRoles.find((role) => role.id === roleReference)
    if (!customRole) return {}

    const record: Record<string, string[]> = {}
    for (const permission of customRole.permissions) {
      const existing = record[permission.module] ?? []
      existing.push(permission.action)
      record[permission.module] = existing
    }
    return record
  }

  // A user can hold several memberships in one org (one per workspace, e.g. created via
  // assignUserWorkspaces or a fresh workspace's own owner seed), each with its own role.
  // findByUserAndOrganization's unqualified "LIMIT 1" would return whichever one Postgres
  // happens to return first, silently downgrading an org owner to whatever role their first-
  // returned membership carries -- every caller here only ever reads `.role` off the result to
  // decide if the actor is privileged enough, so resolving to their single best role across all
  // active memberships in the org is correct and doesn't change what any caller does with it.
  private async requireOrganizationMembership(userId: string, organizationId: string) {
    const rolePriority = Object.keys(ROLE_PERMISSIONS) as Role[]
    const memberships = (await this.deps.repositories.memberships.listByUserId(userId)).filter(
      (membership) =>
        membership.organizationId === organizationId &&
        !membership.deletedAt &&
        membership.status === "active"
    )
    if (memberships.length === 0) {
      throw ERRORS.forbidden()
    }
    return memberships.reduce((best, current) =>
      rolePriority.indexOf(current.role) < rolePriority.indexOf(best.role) ? current : best
    )
  }

  // A member can hold several memberships in one org (one per workspace). Role, custom role, and
  // module-access-revoked are all meant to be one consistent fact about that member across the
  // whole org -- the admin UI shows one row with one role dropdown for them, not one per
  // workspace -- but assignMemberRole/assignMemberCustomRole/setMemberModuleAccess each used to
  // target a single membership picked by findByUserAndOrganization's unqualified "LIMIT 1".
  // Whichever workspace happened to come back first got updated; any others silently kept their
  // old value, and since the users list's own display reads a *different* arbitrary row, an
  // admin could change a role, see it "succeed", and then see the old value again after a
  // refresh -- not a caching issue, the two reads and the one write just didn't agree on which
  // row was authoritative. Applying the change to every membership row keeps them consistent.
  private async findAllMembershipsForUserAndOrganization(userId: string, organizationId: string) {
    const memberships = (await this.deps.repositories.memberships.listByUserId(userId)).filter(
      (membership) =>
        membership.organizationId === organizationId &&
        !membership.deletedAt &&
        membership.status === "active"
    )
    if (memberships.length === 0) {
      throw ERRORS.notFound("Membership")
    }
    return memberships
  }

  private async requireOrganizationWriteAccess(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.requireOrganizationMembership(actor.userId, organizationId)
    if (!hasPermission([membership.role], "org:write")) {
      throw ERRORS.forbidden()
    }
    return membership
  }

  // Real, matrix-driven module-permission check for a command that targets an explicit
  // organizationId param -- actor.modulePermissions is a snapshot for the org the actor's
  // session was issued against, which is wrong here: an actor can own/belong to more than one
  // organization (e.g. via createOrganization), and command params like updateOrganization's own
  // organizationId can legitimately point at a *different* one than actor.organizationId. This
  // resolves real permissions for the specific target org's own membership instead.
  private async requireModuleAccess(
    actor: AuthenticatedActor,
    organizationId: string,
    permission: string
  ) {
    const membership = await this.requireOrganizationMembership(actor.userId, organizationId)
    const modulePermissions = await resolveMembershipModulePermissions(
      membership,
      this.deps.repositories.customRoles
    )
    if (!modulePermissions.includes(permission)) {
      throw ERRORS.forbidden()
    }
    return membership
  }

  // Cross-tenant by definition -- no organizationId param, unlike every other guard here. Backs
  // Madar's own internal admin console (subscription-request review), never a customer-facing
  // command.
  private requirePlatformAdmin(actor: AuthenticatedActor) {
    if (!actor.isPlatformAdmin) {
      throw ERRORS.forbidden()
    }
  }

  private async listActiveMembershipsByOrganization(organizationId: string) {
    return (await this.deps.repositories.memberships.listByOrganizationId(organizationId)).filter(
      (membership) => !membership.deletedAt && membership.status === "active"
    )
  }

  private async enforceAtLeastOneOwner(organizationId: string) {
    const owners = (await this.listActiveMembershipsByOrganization(organizationId)).filter(
      (membership) => membership.role === "owner"
    )
    if (owners.length === 0) {
      throw new IdentityError(
        "ORG_OWNER_REQUIRED",
        409,
        "business",
        "Organization must have at least one active owner."
      )
    }
  }

  // Keeping role_code = "owner" isn't enough on its own -- a custom role or a revoked module-
  // access flag can strip an owner down to zero real permissions (settings included) while their
  // role_code still reads "owner", which is exactly what locked an org out of Settings entirely.
  // Called before assignMemberCustomRole/setMemberModuleAccess would remove an owner's own full,
  // unrestricted access, so at least one owner always keeps the system-role defaults intact.
  private async enforceAtLeastOneFullAccessOwner(
    organizationId: string,
    excludeMembershipIds: string | string[]
  ) {
    const excluded = new Set(
      Array.isArray(excludeMembershipIds) ? excludeMembershipIds : [excludeMembershipIds]
    )
    const memberships = await this.listActiveMembershipsByOrganization(organizationId)
    const hasFullAccessOwner = memberships.some(
      (membership) =>
        !excluded.has(membership.id) &&
        membership.role === "owner" &&
        !membership.moduleAccessRevoked &&
        !membership.customRoleId
    )
    if (!hasFullAccessOwner) {
      throw new IdentityError(
        "ORG_OWNER_REQUIRED",
        409,
        "business",
        "Organization must have at least one owner with full, unrestricted access."
      )
    }
  }

  async createOrganization(
    actor: AuthenticatedActor,
    command: CreateOrganizationCommand,
    context: RequestContext
  ) {
    const startedAt = Date.now()
    const organization = OrganizationEntity.create({
      id: this.deps.uuid.generate(),
      ownerUserId: actor.userId,
      name: command.name,
      metadata: command.metadata,
      branding: command.branding,
      logoUrl: command.logoUrl,
      timezone: command.timezone,
      locale: command.locale,
      currency: command.currency,
      subscriptionReference: command.subscriptionReference,
      settings: command.settings,
      now: this.now,
    })
    // Every organization needs an initial workspace for its owner to operate
    // in -- memberships.workspace_id is NOT NULL, so the owner membership
    // below must reference a real workspace, not null.
    const workspace = WorkspaceEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: organization.id,
      name: `${command.name} - Default`,
      now: this.now,
    })
    const ownerMembership = MembershipEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: organization.id,
      workspaceId: workspace.id,
      userId: actor.userId,
      role: "owner",
      status: "active",
      invitedByUserId: actor.userId,
      now: this.now,
    })

    await this.deps.repositories.organizations.save(organization.toState())
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.deps.repositories.memberships.save(ownerMembership.toState())
    await this.audit(
      "organization.created",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationCreated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id, ownerUserId: actor.userId },
      }),
      this.createEvent({
        eventType: "WorkspaceCreated",
        aggregateType: "workspace",
        aggregateId: workspace.id,
        context,
        payload: { workspaceId: workspace.id, organizationId: organization.id },
      }),
    ])
    this.deps.metrics?.recordHistogram("organization_create_duration", Date.now() - startedAt, {
      organizationId: organization.id,
    })
    return organization.toState()
  }

  async updateOrganization(
    actor: AuthenticatedActor,
    organizationId: string,
    command: UpdateOrganizationCommand,
    context: RequestContext
  ) {
    // Was requireOrganizationWriteAccess (role_code owner/admin only) -- that check ignores
    // customRoleId entirely, so a member given a restrictive custom role that denies
    // "settings:edit" could still save org settings as long as their underlying legacy role_code
    // happened to read "admin" (e.g. left over from before the custom role was assigned, since
    // assignMemberCustomRole never touches role_code). This is the real, matrix-driven check the
    // Roles screen's "الإعدادات العامة" permission is actually supposed to enforce.
    await this.requireModuleAccess(actor, organizationId, "settings:edit")
    const violations = findBillingSettingsViolations(command.settings)
    if (violations.length > 0) {
      throw new IdentityError(
        "BILLING_CONTROLLED_SETTING",
        403,
        "security",
        "Applications are activated by subscribing, not by changing settings.",
        { keys: violations.map((violation) => violation.key) }
      )
    }
    const organizationState = await this.deps.repositories.organizations.findById(organizationId)
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.update(command, this.now)
    await this.deps.repositories.organizations.save(organization.toState())

    await this.audit(
      "organization.updated",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationUpdated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return organization.toState()
  }

  // Which organizations.settings boolean each application maps to -- mirrors the frontend's
  // APPLICATION_SETTINGS_KEY (src/features/applications/services/applications-catalog.service.ts)
  // but kept as its own backend-local constant since command-handlers.ts must not import
  // frontend feature code.
  private static readonly APPLICATION_SETTINGS_KEY: Record<SubscriptionApplication, string> = {
    advertising: "advertisingEnabled",
    ecommerce: "ecommerceEnabled",
    pos: "posEnabled",
    madarApps: "madarAppsEnabled",
    procurement: "procurementEnabled",
    expenses: "expensesEnabled",
    ai: "aiEnabled",
    customReports: "customReportsEnabled",
    promotions: "promotionsEnabled",
    invoicing: "invoicingEnabled",
    accounting: "accountingEnabled",
    booking: "bookingEnabled",
    loyalty: "loyaltyEnabled",
    menu: "menuEnabled",
    whatsapp: "whatsappEnabled",
    crm: "crmEnabled",
  }

  async requestApplicationActivation(
    actor: AuthenticatedActor,
    organizationId: string,
    command: RequestApplicationActivationCommand,
    context: RequestContext
  ) {
    // Same permission the old instant-toggle used -- requesting activation is still "editing this
    // organization's settings," just no longer taking effect immediately.
    await this.requireModuleAccess(actor, organizationId, "settings:edit")

    const organizationState = await this.deps.repositories.organizations.findById(organizationId)
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }

    const existingPending =
      await this.deps.repositories.subscriptionActivationRequests.findPendingByOrganizationAndApplication(
        organizationId,
        command.application
      )
    if (existingPending) {
      throw ERRORS.validation({
        application: "There is already a pending activation request for this application.",
      })
    }

    const now = this.now
    const request = SubscriptionActivationRequestEntity.create({
      id: this.deps.uuid.generate(),
      organizationId,
      organizationName: organizationState.name,
      requestedByUserId: actor.userId,
      application: command.application,
      planTier: command.planTier,
      packageId: command.package.id,
      packageName: command.package.name,
      billingInterval: command.billingInterval,
      priceHalalas: command.priceHalalas,
      attachmentUrl: command.attachmentUrl,
      attachmentContentType: command.attachmentContentType,
      status: "pending",
      reviewedByUserId: null,
      reviewedAt: null,
      rejectionReason: null,
      createdAt: now,
      updatedAt: now,
    })
    await this.deps.repositories.subscriptionActivationRequests.save(request.toState())
    await this.audit(
      "subscription_request.created",
      context,
      actor.userId,
      organizationId,
      null,
      "subscription_activation_request",
      request.id,
      {
        application: command.application,
        packageId: command.package.id,
        interval: command.billingInterval,
        priceHalalas: command.priceHalalas,
      }
    )
    return request.toState()
  }

  async approveSubscriptionActivationRequest(
    actor: AuthenticatedActor,
    requestId: string,
    context: RequestContext
  ) {
    this.requirePlatformAdmin(actor)

    const requestState =
      await this.deps.repositories.subscriptionActivationRequests.findById(requestId)
    if (!requestState) {
      throw ERRORS.notFound("SubscriptionActivationRequest")
    }
    const request = SubscriptionActivationRequestEntity.rehydrate(requestState)
    if (request.status !== "pending") throw subscriptionRequestAlreadyReviewed()
    const now = this.now
    request.approve(actor.userId, now)
    await this.deps.repositories.subscriptionActivationRequests.save(request.toState())

    const organizationState = await this.deps.repositories.organizations.findById(
      request.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    // Read before the patch below clears it: paying during a trial keeps the days that are left.
    const trialEndsAt = trialEndFromSettings(organizationState.settings, request.application)
    const organization = OrganizationEntity.rehydrate(organizationState)
    // Switches the covered applications on (every one, for the bundle) and clears any stale
    // *TrialEndsAt so the paid approval is never mistaken for a lapsed trial.
    organization.update(
      {
        settings: activationSettingsPatch(request.application, request.planTier) as Record<
          string,
          string | boolean
        >,
      },
      now
    )
    await this.deps.repositories.organizations.save(organization.toState())

    // Grants exactly what the customer chose and paid for: the package, period, and price
    // snapshotted on the request. A request made before per-app packages carries only a tier --
    // one monthly period at that tier's old price.
    const purchased = request.toState()
    const legacyPrice =
      request.planTier && request.planTier !== "enterprise"
        ? (MOYASAR_PLAN_TIER_AMOUNT_HALALAS[request.planTier] ?? null)
        : null
    const subscriptions = this.deps.repositories.organizationSubscriptions
    await subscriptions.save(
      activatePaid(
        await subscriptions.findByOrganizationAndApplication(
          request.organizationId,
          request.application
        ),
        {
          id: this.deps.uuid.generate(),
          organizationId: request.organizationId,
          application: request.application,
          planTier: request.planTier,
          package: purchased.packageId
            ? { id: purchased.packageId, name: purchased.packageName ?? "" }
            : null,
          interval: purchased.billingInterval ?? "monthly",
          trialEndsAt,
          priceHalalas: purchased.packageId ? purchased.priceHalalas : legacyPrice,
          source: "bank_transfer",
          now,
        }
      )
    )

    await this.audit(
      "subscription_request.approved",
      context,
      actor.userId,
      request.organizationId,
      null,
      "subscription_activation_request",
      request.id,
      { application: request.application, planTier: request.planTier }
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationUpdated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return request.toState()
  }

  async rejectSubscriptionActivationRequest(
    actor: AuthenticatedActor,
    requestId: string,
    command: RejectSubscriptionActivationRequestCommand,
    context: RequestContext
  ) {
    this.requirePlatformAdmin(actor)

    const requestState =
      await this.deps.repositories.subscriptionActivationRequests.findById(requestId)
    if (!requestState) {
      throw ERRORS.notFound("SubscriptionActivationRequest")
    }
    const request = SubscriptionActivationRequestEntity.rehydrate(requestState)
    if (request.status !== "pending") throw subscriptionRequestAlreadyReviewed()
    request.reject(actor.userId, command.reason, this.now)
    await this.deps.repositories.subscriptionActivationRequests.save(request.toState())

    await this.audit(
      "subscription_request.rejected",
      context,
      actor.userId,
      request.organizationId,
      null,
      "subscription_activation_request",
      request.id,
      { application: request.application, reason: command.reason }
    )
    return request.toState()
  }

  // Instant self-service activation (no payment receipt, no staff review) -- distinct from
  // requestApplicationActivation's pending-request/approval flow, since a trial carries no real
  // money and shouldn't wait on anyone. One trial per organization+application, ever (tracked by
  // the *TrialUsed flag below, which is never cleared even once the trial itself expires), so
  // deactivating and re-activating doesn't refill it. The trial grant itself is a lazy-expiry
  // window (*TrialEnabled stays true in storage past the 7 days; ai-chat/guards.ts and the
  // frontend's resolveApplicationStatus are what actually treat it as inactive once
  // *TrialEndsAt has passed) -- no scheduled job flips it back off, matching this codebase's
  // existing preference for lazy, read-time checks over new scheduled-job infrastructure. The
  // length is Madar Admin's platform-wide trialDays setting, the same for every application.

  async startApplicationTrial(
    actor: AuthenticatedActor,
    organizationId: string,
    command: StartApplicationTrialCommand,
    context: RequestContext
  ) {
    await this.requireModuleAccess(actor, organizationId, "settings:edit")

    const organizationState = await this.deps.repositories.organizations.findById(organizationId)
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }

    const trialUsedKey = `${command.application}TrialUsed`
    if (organizationState.settings[trialUsedKey] === true) {
      throw ERRORS.validation({
        application: "A free trial has already been used for this application.",
      })
    }

    const now = this.now
    const settings = await this.deps.repositories.platformSettings.get()
    // Madar Business (its trial is of the Ad Campaigns application it runs on) has its own trial length.
    const trialDays =
      organizationState.settings.edition === "business" && command.application === "advertising"
        ? BUSINESS_TRIAL_DAYS
        : settings.trialDays
    const trialEndsAt = new Date(
      new Date(now).getTime() + trialDays * 24 * 60 * 60 * 1000
    ).toISOString()

    // Madar Complete tries every application at once: it opens the ones the customer doesn't
    // already have and is recorded as one subscription (the bundle's), not one per application.
    let settingsPatch: Record<string, string | boolean>
    if (command.application === MADAR_COMPLETE) {
      const bundle = bundleTrialSettingsPatch(organizationState.settings, trialEndsAt)
      if (bundle.opened.length === 0) {
        throw ERRORS.validation({ application: "This application is already active." })
      }
      settingsPatch = bundle.patch
    } else {
      const enabledKey = IdentityCommandHandlers.APPLICATION_SETTINGS_KEY[command.application]
      if (organizationState.settings[enabledKey] === true) {
        throw ERRORS.validation({ application: "This application is already active." })
      }
      settingsPatch = {
        // The applications that come with this one are tried along with it.
        ...includedTrialSettingsPatch(organizationState.settings, command.application, trialEndsAt),
        [enabledKey]: true,
        [`${command.application}TrialEndsAt`]: trialEndsAt,
        [trialUsedKey]: true,
      }
    }

    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.update({ settings: settingsPatch }, now)
    await this.deps.repositories.organizations.save(organization.toState())

    const subscriptions = this.deps.repositories.organizationSubscriptions
    await subscriptions.save(
      startTrial(
        await subscriptions.findByOrganizationAndApplication(organizationId, command.application),
        {
          id: this.deps.uuid.generate(),
          organizationId,
          application: command.application,
          trialEndsAt,
          now,
        }
      )
    )

    await this.audit(
      "application_trial.started",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id,
      { application: command.application, trialEndsAt }
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationUpdated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return organization.toState()
  }

  // An application Madar Admin sells as free: the customer switches it on without paying for the
  // set number of days (at most a year); billing maintenance switches it off when they're up. The
  // free period can only be claimed once per application.
  async activateFreeApplication(
    actor: AuthenticatedActor,
    organizationId: string,
    command: ActivateFreeApplicationCommand,
    context: RequestContext
  ) {
    await this.requireModuleAccess(actor, organizationId, "settings:edit")

    const organizationState = await this.deps.repositories.organizations.findById(organizationId)
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const subscriptions = this.deps.repositories.organizationSubscriptions
    const existing = await subscriptions.findByOrganizationAndApplication(
      organizationId,
      command.application
    )
    const now = this.now
    if (existing && ["active", "trial"].includes(existing.status)) {
      const stillRunning =
        existing.status === "trial"
          ? !existing.trialEndsAt || existing.trialEndsAt > now
          : !existing.currentPeriodEnd || existing.currentPeriodEnd > now
      if (stillRunning) {
        throw ERRORS.validation({ application: "This application is already active." })
      }
    }
    if (existing?.source === "free") {
      throw ERRORS.validation({
        application: "The free period has already been used for this application.",
      })
    }

    const endsAt = new Date(
      new Date(now).getTime() + command.freeDays * 24 * 60 * 60 * 1000
    ).toISOString()

    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.update(
      {
        settings: activationSettingsPatch(command.application, null) as Record<
          string,
          string | boolean
        >,
      },
      now
    )
    await this.deps.repositories.organizations.save(organization.toState())
    await subscriptions.save(
      activateFree(existing, {
        id: this.deps.uuid.generate(),
        organizationId,
        application: command.application,
        endsAt,
        now,
      })
    )

    await this.audit(
      "application_free.activated",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id,
      { application: command.application, endsAt }
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationUpdated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return organization.toState()
  }

  async archiveOrganization(
    actor: AuthenticatedActor,
    command: ArchiveOrganizationCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.archive(this.now)
    await this.deps.repositories.organizations.save(organization.toState())
    await this.audit(
      "organization.archived",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationArchived",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return organization.toState()
  }

  async restoreOrganization(
    actor: AuthenticatedActor,
    command: RestoreOrganizationCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.restore(this.now)
    await this.deps.repositories.organizations.save(organization.toState())
    await this.audit(
      "organization.restored",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationUpdated",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id, status: "active" },
      }),
    ])
    return organization.toState()
  }

  async deleteOrganization(
    actor: AuthenticatedActor,
    command: DeleteOrganizationCommand,
    context: RequestContext
  ) {
    // Same migration as updateOrganization above, and more important to get right here: deleting
    // the whole organization is the single most destructive settings action, so it's gated on
    // "settings:manage" (the highest-privilege settings action in the taxonomy) rather than the
    // legacy role_code check a restrictive custom role could never actually override.
    await this.requireModuleAccess(actor, command.organizationId, "settings:manage")
    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const organization = OrganizationEntity.rehydrate(organizationState)
    organization.softDelete(this.now)
    await this.deps.repositories.organizations.save(organization.toState())
    await this.audit(
      "organization.deleted",
      context,
      actor.userId,
      organization.id,
      null,
      "organization",
      organization.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OrganizationDeleted",
        aggregateType: "organization",
        aggregateId: organization.id,
        context,
        payload: { organizationId: organization.id },
      }),
    ])
    return organization.toState()
  }

  async createWorkspace(
    actor: AuthenticatedActor,
    command: CreateWorkspaceCommand,
    context: RequestContext
  ) {
    // Resolves the actor's best role across all their memberships in this org, not an arbitrary
    // one -- the new workspace's own membership below inherits this role, so picking the wrong
    // one wouldn't just misauthorize this call, it would permanently seed the new workspace with
    // a too-low role for an actual owner/admin.
    const membership = await this.requireOrganizationMembership(
      actor.userId,
      command.organizationId
    )
    if (!["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }
    const workspace = WorkspaceEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: command.organizationId,
      name: command.name,
      metadata: command.metadata,
      settings: command.settings,
      now: this.now,
    })
    const ownerMembership = MembershipEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: command.organizationId,
      workspaceId: workspace.id,
      userId: actor.userId,
      role: membership.role,
      now: this.now,
    })
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.deps.repositories.memberships.save(ownerMembership.toState())
    await this.audit(
      "workspace.created",
      context,
      actor.userId,
      command.organizationId,
      workspace.id,
      "workspace",
      workspace.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "WorkspaceCreated",
        aggregateType: "workspace",
        aggregateId: workspace.id,
        context,
        payload: { workspaceId: workspace.id, organizationId: command.organizationId },
      }),
    ])
    return workspace.toState()
  }

  async createTeam(actor: AuthenticatedActor, command: CreateTeamCommand, context: RequestContext) {
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      command.organizationId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    let workspaceState = null
    if (command.workspaceId) {
      workspaceState = await this.deps.repositories.workspaces.findById(command.workspaceId)
      if (!workspaceState || workspaceState.organizationId !== command.organizationId) {
        throw ERRORS.notFound("Workspace")
      }
    }

    const team = TeamEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: command.organizationId,
      workspaceId: command.workspaceId ?? null,
      name: command.name,
      description: command.description ?? "",
      color: command.color ?? "bg-blue-500",
      managerUserId: actor.userId,
      createdByUserId: actor.userId,
      roleReference: command.roleReference ?? null,
      now: this.now,
    })
    await this.deps.repositories.teams.save(team.toState())
    await this.deps.repositories.teams.addMember({
      id: this.deps.uuid.generate(),
      teamId: team.id,
      userId: actor.userId,
      addedByUserId: actor.userId,
      createdAt: this.now,
    })
    await this.audit(
      "team.created",
      context,
      actor.userId,
      command.organizationId,
      command.workspaceId ?? null,
      "team",
      team.id
    )

    const manager = await this.deps.repositories.users.findById(actor.userId)
    return {
      ...team.toState(),
      managerName: manager?.fullName ?? null,
      workspaceName: workspaceState?.name ?? null,
      memberCount: 1,
      permissions: await this.resolveTeamPermissions(
        command.organizationId,
        team.toState().roleReference
      ),
    }
  }

  async addTeamMember(
    actor: AuthenticatedActor,
    command: AddTeamMemberCommand,
    context: RequestContext
  ) {
    const teamState = await this.deps.repositories.teams.findById(command.teamId)
    if (!teamState) {
      throw ERRORS.notFound("Team")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      teamState.organizationId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    const targetMembership = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.userId,
      teamState.organizationId
    )
    if (!targetMembership || targetMembership.status !== "active") {
      throw ERRORS.notFound("User")
    }

    await this.deps.repositories.teams.addMember({
      id: this.deps.uuid.generate(),
      teamId: teamState.id,
      userId: command.userId,
      addedByUserId: actor.userId,
      createdAt: this.now,
    })
    await this.audit(
      "team.member_added",
      context,
      actor.userId,
      teamState.organizationId,
      teamState.workspaceId,
      "team",
      teamState.id
    )

    return { added: true }
  }

  async removeTeamMember(
    actor: AuthenticatedActor,
    command: RemoveTeamMemberCommand,
    context: RequestContext
  ) {
    const teamState = await this.deps.repositories.teams.findById(command.teamId)
    if (!teamState) {
      throw ERRORS.notFound("Team")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      teamState.organizationId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }

    await this.deps.repositories.teams.removeMember(teamState.id, command.userId)
    await this.audit(
      "team.member_removed",
      context,
      actor.userId,
      teamState.organizationId,
      teamState.workspaceId,
      "team",
      teamState.id
    )

    return { removed: true }
  }

  async updateTeam(actor: AuthenticatedActor, command: UpdateTeamCommand, context: RequestContext) {
    const teamState = await this.deps.repositories.teams.findById(command.teamId)
    if (!teamState) {
      throw ERRORS.notFound("Team")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      teamState.organizationId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    if (command.workspaceId) {
      const workspaceState = await this.deps.repositories.workspaces.findById(command.workspaceId)
      if (!workspaceState || workspaceState.organizationId !== teamState.organizationId) {
        throw ERRORS.notFound("Workspace")
      }
    }

    const team = TeamEntity.rehydrate(teamState)
    team.update(
      {
        name: command.name,
        description: command.description,
        workspaceId: command.workspaceId,
        color: command.color,
        roleReference: command.roleReference,
      },
      this.now
    )
    await this.deps.repositories.teams.save(team.toState())
    await this.audit(
      "team.updated",
      context,
      actor.userId,
      teamState.organizationId,
      team.toState().workspaceId,
      "team",
      team.id
    )

    const teams = await this.deps.repositories.teams.listByOrganizationId(teamState.organizationId)
    const updated = teams.find((item) => item.id === team.id) ?? team.toState()
    return {
      ...updated,
      permissions: await this.resolveTeamPermissions(
        teamState.organizationId,
        team.toState().roleReference
      ),
    }
  }

  async deleteTeam(actor: AuthenticatedActor, command: DeleteTeamCommand, context: RequestContext) {
    const teamState = await this.deps.repositories.teams.findById(command.teamId)
    if (!teamState) {
      throw ERRORS.notFound("Team")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      teamState.organizationId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }

    const team = TeamEntity.rehydrate(teamState)
    team.delete(this.now)
    await this.deps.repositories.teams.save(team.toState())
    await this.audit(
      "team.deleted",
      context,
      actor.userId,
      teamState.organizationId,
      teamState.workspaceId,
      "team",
      team.id
    )

    return { deleted: true }
  }

  async createCustomRole(
    actor: AuthenticatedActor,
    command: CreateCustomRoleCommand,
    context: RequestContext
  ) {
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      command.organizationId
    )
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }

    const role = CustomRoleEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: command.organizationId,
      name: command.name,
      description: command.description ?? "",
      createdByUserId: actor.userId,
      now: this.now,
    })
    await this.deps.repositories.customRoles.save(role.toState())
    await this.deps.repositories.customRoles.replacePermissions(role.id, command.permissions)
    await this.audit(
      "role.created",
      context,
      actor.userId,
      command.organizationId,
      null,
      "custom_role",
      role.id
    )

    return { ...role.toState(), permissions: command.permissions }
  }

  async updateCustomRole(
    actor: AuthenticatedActor,
    command: UpdateCustomRoleCommand,
    context: RequestContext
  ) {
    const roleState = await this.deps.repositories.customRoles.findById(command.roleId)
    if (!roleState) {
      throw ERRORS.notFound("Role")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      roleState.organizationId
    )
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }

    const role = CustomRoleEntity.rehydrate(roleState)
    role.update({ name: command.name, description: command.description }, this.now)
    await this.deps.repositories.customRoles.save(role.toState())
    if (command.permissions) {
      await this.deps.repositories.customRoles.replacePermissions(role.id, command.permissions)
    }
    await this.audit(
      "role.updated",
      context,
      actor.userId,
      roleState.organizationId,
      null,
      "custom_role",
      role.id
    )

    const orgRoles = await this.deps.repositories.customRoles.listByOrganizationId(
      roleState.organizationId
    )
    const current = orgRoles.find((item) => item.id === role.id)
    return { ...role.toState(), permissions: current?.permissions ?? [] }
  }

  async deleteCustomRole(
    actor: AuthenticatedActor,
    command: DeleteCustomRoleCommand,
    context: RequestContext
  ) {
    const roleState = await this.deps.repositories.customRoles.findById(command.roleId)
    if (!roleState) {
      throw ERRORS.notFound("Role")
    }
    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      roleState.organizationId
    )
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }

    const role = CustomRoleEntity.rehydrate(roleState)
    role.delete(this.now)
    await this.deps.repositories.customRoles.save(role.toState())
    await this.audit(
      "role.deleted",
      context,
      actor.userId,
      roleState.organizationId,
      null,
      "custom_role",
      role.id
    )

    return { success: true }
  }

  async updateWorkspace(
    actor: AuthenticatedActor,
    workspaceId: string,
    command: UpdateWorkspaceCommand,
    context: RequestContext
  ) {
    const membership = await this.deps.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      workspaceId
    )
    if (!membership || !["owner", "admin", "manager"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    const workspaceState = await this.deps.repositories.workspaces.findById(workspaceId)
    if (!workspaceState) {
      throw ERRORS.notFound("Workspace")
    }
    const workspace = WorkspaceEntity.rehydrate(workspaceState)
    workspace.update(command, this.now)
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.audit(
      "workspace.updated",
      context,
      actor.userId,
      workspace.organizationId,
      workspace.id,
      "workspace",
      workspace.id
    )
    return workspace.toState()
  }

  async archiveWorkspace(
    actor: AuthenticatedActor,
    command: ArchiveWorkspaceCommand,
    context: RequestContext
  ) {
    const membership = await this.deps.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      command.workspaceId
    )
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    const workspaceState = await this.deps.repositories.workspaces.findById(command.workspaceId)
    if (!workspaceState) {
      throw ERRORS.notFound("Workspace")
    }
    const workspace = WorkspaceEntity.rehydrate(workspaceState)
    workspace.update({ status: "archived" }, this.now)
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.audit(
      "workspace.archived",
      context,
      actor.userId,
      workspace.organizationId,
      workspace.id,
      "workspace",
      workspace.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "WorkspaceArchived",
        aggregateType: "workspace",
        aggregateId: workspace.id,
        context,
        payload: { workspaceId: workspace.id, organizationId: workspace.organizationId },
      }),
    ])
    return workspace.toState()
  }

  async restoreWorkspace(
    actor: AuthenticatedActor,
    command: RestoreWorkspaceCommand,
    context: RequestContext
  ) {
    const membership = await this.deps.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      command.workspaceId
    )
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw ERRORS.forbidden()
    }
    const workspaceState = await this.deps.repositories.workspaces.findById(command.workspaceId)
    if (!workspaceState) {
      throw ERRORS.notFound("Workspace")
    }
    const workspace = WorkspaceEntity.rehydrate(workspaceState)
    workspace.update({ status: "active" }, this.now)
    await this.deps.repositories.workspaces.save(workspace.toState())
    await this.audit(
      "workspace.restored",
      context,
      actor.userId,
      workspace.organizationId,
      workspace.id,
      "workspace",
      workspace.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "WorkspaceRestored",
        aggregateType: "workspace",
        aggregateId: workspace.id,
        context,
        payload: { workspaceId: workspace.id, organizationId: workspace.organizationId },
      }),
    ])
    return workspace.toState()
  }

  async inviteMember(
    actor: AuthenticatedActor,
    command: InviteMemberCommand,
    context: RequestContext
  ) {
    const membership = await this.requireOrganizationMembership(
      actor.userId,
      command.organizationId
    )
    if (
      !(
        hasPermission([membership.role], "membership:write") ||
        ["owner", "admin"].includes(membership.role)
      )
    ) {
      throw ERRORS.forbidden()
    }
    const idempotencyKey =
      command.idempotencyKey ??
      createHash("sha256")
        .update(
          `${command.organizationId}:${command.email.toLowerCase()}:${command.role}:${command.workspaceId ?? "org"}`
        )
        .digest("hex")
    const existingInvitation = await this.deps.repositories.invitations.findPendingByIdempotencyKey(
      command.organizationId,
      idempotencyKey
    )
    if (existingInvitation) {
      return existingInvitation
    }

    await this.enforceRateLimit(
      `organization_invite:${command.organizationId}:${context.ipAddress}`,
      30,
      60_000
    )

    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState || organizationState.status !== "active") {
      throw ERRORS.notFound("Organization")
    }
    let workspaceName: string | undefined
    if (command.workspaceId) {
      const workspaceState = await this.deps.repositories.workspaces.findById(command.workspaceId)
      if (!workspaceState || workspaceState.organizationId !== command.organizationId) {
        throw ERRORS.notFound("Workspace")
      }
      workspaceName = workspaceState.name
    }

    const now = this.now
    const invitation = InvitationEntity.create({
      id: this.deps.uuid.generate(),
      token: this.deps.tokenService.generateOpaqueToken(),
      email: command.email,
      fullName: command.fullName ?? null,
      organizationId: command.organizationId,
      workspaceId: command.workspaceId ?? null,
      role: command.role,
      invitedBy: actor.userId,
      status: "pending",
      idempotencyKey,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      acceptedAt: null,
      declinedAt: null,
      canceledAt: null,
      lastSentAt: now,
      resendCount: 0,
      createdAt: now,
    })
    await this.deps.repositories.invitations.save(invitation.toState())
    await this.deps.emailGateway.sendInvitationEmail({
      email: invitation.email,
      token: invitation.token,
      organizationId: command.organizationId,
      workspaceId: command.workspaceId,
      organizationName: organizationState.name,
      workspaceName,
      fullName: invitation.fullName ?? undefined,
      ...emailProductOf(organizationState.settings),
    })
    await this.audit(
      "organization.invite_created",
      context,
      actor.userId,
      command.organizationId,
      command.workspaceId ?? null,
      "invitation",
      invitation.toState().id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "MemberInvited",
        aggregateType: "organization",
        aggregateId: command.organizationId,
        context,
        payload: {
          invitationId: invitation.id,
          email: invitation.email,
          role: invitation.role,
          workspaceId: invitation.workspaceId,
        },
      }),
    ])
    return invitation.toState()
  }

  async acceptInvitation(
    actor: AuthenticatedActor,
    command: AcceptInvitationCommand,
    context: RequestContext
  ) {
    const invitationState = await this.deps.repositories.invitations.findByToken(command.token)
    if (!invitationState) {
      throw ERRORS.tokenInvalid()
    }
    const invitation = InvitationEntity.rehydrate(invitationState)
    if (!invitation.canAccept(Date.now())) {
      invitation.markExpired(this.now)
      await this.deps.repositories.invitations.save(invitation.toState())
      await this.publishEvents(context, [
        this.createEvent({
          eventType: "InvitationExpired",
          aggregateType: "invitation",
          aggregateId: invitation.id,
          context,
          payload: { invitationId: invitation.id, organizationId: invitation.organizationId },
        }),
      ])
      throw ERRORS.tokenInvalid()
    }
    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState || userState.email !== invitation.email) {
      throw ERRORS.forbidden()
    }

    const existing = await this.deps.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      invitation.organizationId
    )
    if (existing && existing.status === "active" && !existing.deletedAt) {
      invitation.accept(this.now)
      await this.deps.repositories.invitations.save(invitation.toState())
      return { success: true, membershipId: existing.id }
    }

    invitation.accept(this.now)
    await this.deps.repositories.invitations.save(invitation.toState())
    const membership = MembershipEntity.create({
      id: this.deps.uuid.generate(),
      organizationId: invitation.organizationId,
      workspaceId: await this.resolveMembershipWorkspaceId(
        invitation.organizationId,
        invitation.workspaceId
      ),
      userId: actor.userId,
      role: invitation.role,
      status: "active",
      invitedByUserId: invitation.invitedBy,
      acceptedAt: this.now,
      now: this.now,
    })
    await this.deps.repositories.memberships.save(membership.toState())
    await this.audit(
      "organization.invitation_accepted",
      context,
      actor.userId,
      invitation.organizationId,
      invitation.workspaceId,
      "invitation",
      invitation.toState().id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "InvitationAccepted",
        aggregateType: "invitation",
        aggregateId: invitation.toState().id,
        context,
        payload: {
          invitationId: invitation.toState().id,
          userId: actor.userId,
          workspaceId: invitation.workspaceId,
        },
      }),
      this.createEvent({
        eventType: "MemberJoined",
        aggregateType: "organization",
        aggregateId: invitation.organizationId,
        context,
        payload: {
          organizationId: invitation.organizationId,
          userId: actor.userId,
          role: invitation.role,
        },
      }),
    ])
    this.deps.metrics?.incrementCounter("membership_count", 1, {
      organizationId: invitation.organizationId,
    })
    this.deps.metrics?.incrementCounter("invitation_accept_rate", 1, {
      organizationId: invitation.organizationId,
    })
    return { success: true, membershipId: membership.toState().id }
  }

  async declineInvitation(
    actor: AuthenticatedActor,
    command: DeclineInvitationCommand,
    context: RequestContext
  ) {
    const invitationState = await this.deps.repositories.invitations.findByToken(command.token)
    if (!invitationState) {
      throw ERRORS.tokenInvalid()
    }
    const invitation = InvitationEntity.rehydrate(invitationState)
    invitation.decline(this.now)
    await this.deps.repositories.invitations.save(invitation.toState())
    await this.audit(
      "organization.invitation_declined",
      context,
      actor.userId,
      invitation.organizationId,
      invitation.workspaceId,
      "invitation",
      invitation.id
    )
    return { success: true }
  }

  async cancelInvitation(
    actor: AuthenticatedActor,
    command: CancelInvitationCommand,
    context: RequestContext
  ) {
    const invitationState = await this.deps.repositories.invitations.findById(command.invitationId)
    if (!invitationState) {
      throw ERRORS.notFound("Invitation")
    }
    const invitation = InvitationEntity.rehydrate(invitationState)
    await this.requireOrganizationWriteAccess(actor, invitation.organizationId)
    invitation.cancel(this.now)
    await this.deps.repositories.invitations.save(invitation.toState())
    await this.audit(
      "organization.invitation_canceled",
      context,
      actor.userId,
      invitation.organizationId,
      invitation.workspaceId,
      "invitation",
      invitation.id
    )
    return { success: true }
  }

  async resendInvitation(
    actor: AuthenticatedActor,
    command: ResendInvitationCommand,
    context: RequestContext
  ) {
    const invitationState = await this.deps.repositories.invitations.findById(command.invitationId)
    if (!invitationState) {
      throw ERRORS.notFound("Invitation")
    }
    const invitation = InvitationEntity.rehydrate(invitationState)
    await this.requireOrganizationWriteAccess(actor, invitation.organizationId)
    await this.enforceRateLimit(
      `organization_invite_resend:${invitation.organizationId}:${context.ipAddress}`,
      20,
      60_000
    )
    invitation.resend(this.now, this.deps.tokenService.generateOpaqueToken())
    await this.deps.repositories.invitations.save(invitation.toState())
    const organizationState = await this.deps.repositories.organizations.findById(
      invitation.organizationId
    )
    const workspaceState = invitation.workspaceId
      ? await this.deps.repositories.workspaces.findById(invitation.workspaceId)
      : null
    await this.deps.emailGateway.sendInvitationEmail({
      email: invitation.email,
      token: invitation.token,
      organizationId: invitation.organizationId,
      workspaceId: invitation.workspaceId ?? undefined,
      organizationName: organizationState?.name,
      workspaceName: workspaceState?.name ?? undefined,
      fullName: invitation.fullName ?? undefined,
      ...emailProductOf(organizationState?.settings),
    })
    await this.audit(
      "organization.invitation_resent",
      context,
      actor.userId,
      invitation.organizationId,
      invitation.workspaceId,
      "invitation",
      invitation.id
    )
    return invitation.toState()
  }

  async removeMember(
    actor: AuthenticatedActor,
    command: RemoveMemberCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState) {
      throw ERRORS.notFound("Membership")
    }
    const member = MembershipEntity.rehydrate(memberState)
    const previousRole = member.role
    member.remove(command.reason, this.now, actor.userId)
    await this.deps.repositories.memberships.save(member.toState())
    await this.enforceAtLeastOneOwner(command.organizationId)
    await this.audit(
      "membership.removed",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "membership",
      memberState.id
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "RoleRevoked",
        aggregateType: "membership",
        aggregateId: memberState.id,
        context,
        payload: {
          organizationId: command.organizationId,
          userId: command.memberUserId,
          role: previousRole,
        },
      }),
      this.createEvent({
        eventType: "MemberRemoved",
        aggregateType: "organization",
        aggregateId: command.organizationId,
        context,
        payload: {
          organizationId: command.organizationId,
          userId: command.memberUserId,
          reason: command.reason,
        },
      }),
    ])
    return member.toState()
  }

  async suspendMember(
    actor: AuthenticatedActor,
    command: SuspendMemberCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState) {
      throw ERRORS.notFound("Membership")
    }
    const member = MembershipEntity.rehydrate(memberState)
    member.suspend(command.reason, this.now, actor.userId)
    await this.deps.repositories.memberships.save(member.toState())
    await this.enforceAtLeastOneOwner(command.organizationId)
    await this.audit(
      "membership.suspended",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "membership",
      memberState.id
    )
    return member.toState()
  }

  async reactivateMember(
    actor: AuthenticatedActor,
    command: ReactivateMemberCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState) {
      throw ERRORS.notFound("Membership")
    }
    const member = MembershipEntity.rehydrate(memberState)
    member.reactivate(this.now, actor.userId)
    await this.deps.repositories.memberships.save(member.toState())
    await this.audit(
      "membership.reactivated",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "membership",
      memberState.id
    )
    return member.toState()
  }

  async transferOwnership(
    actor: AuthenticatedActor,
    command: TransferOwnershipCommand,
    context: RequestContext
  ) {
    const actorMembership = await this.requireOrganizationMembership(
      actor.userId,
      command.organizationId
    )
    if (actorMembership.role !== "owner") {
      throw ERRORS.forbidden()
    }
    const newOwnerState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.newOwnerUserId,
      command.organizationId
    )
    if (!newOwnerState || newOwnerState.status !== "active" || newOwnerState.deletedAt) {
      throw ERRORS.notFound("Membership")
    }
    const organizationState = await this.deps.repositories.organizations.findById(
      command.organizationId
    )
    if (!organizationState) {
      throw ERRORS.notFound("Organization")
    }

    const organization = OrganizationEntity.rehydrate(organizationState)
    const newOwner = MembershipEntity.rehydrate(newOwnerState)
    const currentOwner = MembershipEntity.rehydrate(actorMembership)

    organization.transferOwnership(command.newOwnerUserId, this.now)
    newOwner.assignRole("owner", this.now, actor.userId)
    currentOwner.assignRole("admin", this.now, actor.userId)

    await this.deps.repositories.organizations.save(organization.toState())
    await this.deps.repositories.memberships.save(newOwner.toState())
    await this.deps.repositories.memberships.save(currentOwner.toState())
    await this.enforceAtLeastOneOwner(command.organizationId)
    await this.audit(
      "organization.ownership_transferred",
      context,
      actor.userId,
      command.organizationId,
      null,
      "organization",
      command.organizationId,
      {
        previousOwnerUserId: actor.userId,
        newOwnerUserId: command.newOwnerUserId,
      }
    )
    await this.publishEvents(context, [
      this.createEvent({
        eventType: "OwnershipTransferred",
        aggregateType: "organization",
        aggregateId: command.organizationId,
        context,
        payload: {
          organizationId: command.organizationId,
          previousOwnerUserId: actor.userId,
          newOwnerUserId: command.newOwnerUserId,
        },
      }),
    ])
    return organization.toState()
  }

  async assignMemberRole(
    actor: AuthenticatedActor,
    command: AssignMemberRoleCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    // See findAllMembershipsForUserAndOrganization's own comment: this member may hold more than
    // one membership in this org (one per workspace), and the role is applied to all of them so
    // the admin UI's single role dropdown for this member stays consistent with what actually got
    // saved, rather than an arbitrary one of several rows.
    const memberStates = await this.findAllMembershipsForUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    const primaryState = memberStates[0]
    const previousRole = primaryState.role
    const savedStates = []
    for (const memberState of memberStates) {
      const member = MembershipEntity.rehydrate(memberState)
      member.assignRole(command.role, this.now, actor.userId)
      const saved = member.toState()
      await this.deps.repositories.memberships.save(saved)
      savedStates.push(saved)
    }
    await this.enforceAtLeastOneOwner(command.organizationId)
    await this.audit(
      "membership.role_assigned",
      context,
      actor.userId,
      command.organizationId,
      primaryState.workspaceId,
      "membership",
      primaryState.id,
      {
        role: command.role,
      }
    )
    await this.publishEvents(context, [
      ...(previousRole === command.role
        ? []
        : [
            this.createEvent({
              eventType: "RoleRevoked",
              aggregateType: "membership",
              aggregateId: primaryState.id,
              context,
              payload: {
                organizationId: command.organizationId,
                userId: command.memberUserId,
                role: previousRole,
              },
            }),
          ]),
      this.createEvent({
        eventType: "RoleAssigned",
        aggregateType: "membership",
        aggregateId: primaryState.id,
        context,
        payload: {
          organizationId: command.organizationId,
          userId: command.memberUserId,
          role: command.role,
        },
      }),
    ])
    this.deps.metrics?.incrementCounter("role_assignment_count", 1, {
      organizationId: command.organizationId,
      role: command.role,
    })
    return savedStates[0]
  }

  async assignMemberCustomRole(
    actor: AuthenticatedActor,
    command: AssignMemberCustomRoleCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    // See findAllMembershipsForUserAndOrganization's own comment: applied to every one of this
    // member's memberships in the org, not just an arbitrarily-picked one.
    const memberStates = await this.findAllMembershipsForUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    const primaryState = memberStates[0]

    if (command.customRoleId) {
      const customRole = await this.deps.repositories.customRoles.findById(command.customRoleId)
      if (!customRole || customRole.organizationId !== command.organizationId) {
        throw ERRORS.notFound("Role")
      }
    }

    // A custom role fully replaces the owner's default module permissions rather than merging
    // with them -- assigning one to the org's last full-access owner would silently strip their
    // own settings/users access with role_code still reading "owner".
    if (command.customRoleId && memberStates.some((membership) => membership.role === "owner")) {
      await this.enforceAtLeastOneFullAccessOwner(
        command.organizationId,
        memberStates.map((membership) => membership.id)
      )
    }

    const savedStates = []
    for (const memberState of memberStates) {
      const member = MembershipEntity.rehydrate(memberState)
      member.assignCustomRole(command.customRoleId, this.now, actor.userId)
      const saved = member.toState()
      await this.deps.repositories.memberships.save(saved)
      savedStates.push(saved)
    }
    await this.audit(
      "membership.custom_role_assigned",
      context,
      actor.userId,
      command.organizationId,
      primaryState.workspaceId,
      "membership",
      primaryState.id,
      { customRoleId: command.customRoleId ?? "" }
    )
    return savedStates[0]
  }

  async setMemberModuleAccess(
    actor: AuthenticatedActor,
    command: SetMemberModuleAccessCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    // See findAllMembershipsForUserAndOrganization's own comment: applied to every one of this
    // member's memberships in the org, not just an arbitrarily-picked one.
    const memberStates = await this.findAllMembershipsForUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    const primaryState = memberStates[0]

    if (command.revoked && memberStates.some((membership) => membership.role === "owner")) {
      await this.enforceAtLeastOneFullAccessOwner(
        command.organizationId,
        memberStates.map((membership) => membership.id)
      )
    }

    const savedStates = []
    for (const memberState of memberStates) {
      const member = MembershipEntity.rehydrate(memberState)
      member.setModuleAccessRevoked(command.revoked, this.now, actor.userId)
      const saved = member.toState()
      await this.deps.repositories.memberships.save(saved)
      savedStates.push(saved)
    }
    await this.audit(
      command.revoked ? "membership.module_access_revoked" : "membership.module_access_restored",
      context,
      actor.userId,
      command.organizationId,
      primaryState.workspaceId,
      "membership",
      primaryState.id
    )
    return savedStates[0]
  }

  async updateMemberProfile(
    actor: AuthenticatedActor,
    command: UpdateMemberProfileCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    // A member can hold several memberships in this org (one per workspace), each with its own
    // profile -- findByUserAndOrganization's unqualified "LIMIT 1" would silently edit an
    // arbitrary one of them. A real workspaceId targets the exact membership being edited.
    const memberState = command.workspaceId
      ? await this.deps.repositories.memberships.findByUserAndWorkspace(
          command.memberUserId,
          command.workspaceId
        )
      : await this.deps.repositories.memberships.findByUserAndOrganization(
          command.memberUserId,
          command.organizationId
        )
    if (!memberState || memberState.organizationId !== command.organizationId) {
      throw ERRORS.notFound("Membership")
    }
    const member = MembershipEntity.rehydrate(memberState)
    member.updateProfile(command.profile, this.now, actor.userId)
    await this.deps.repositories.memberships.save(member.toState())
    await this.audit(
      "membership.profile_updated",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "membership",
      memberState.id
    )
    return member.toState()
  }

  async updateMemberIdentity(
    actor: AuthenticatedActor,
    command: UpdateMemberIdentityCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState || memberState.organizationId !== command.organizationId) {
      throw ERRORS.notFound("Membership")
    }
    const userState = await this.deps.repositories.users.findById(command.memberUserId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    const user = UserEntity.rehydrate(userState)
    user.updateProfile({ fullName: command.fullName }, this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.audit(
      "user.identity_updated",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "user",
      command.memberUserId
    )
    return this.toProfileDto(user.toState())
  }

  async uploadMemberAvatar(
    actor: AuthenticatedActor,
    command: UploadMemberAvatarCommand,
    context: RequestContext
  ) {
    if (!this.deps.objectStorage) {
      throw ERRORS.serviceUnavailable("Avatar uploads are not available right now.")
    }
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState || memberState.organizationId !== command.organizationId) {
      throw ERRORS.notFound("Membership")
    }

    const buffer = Buffer.from(command.dataBase64, "base64")
    const MAX_AVATAR_BYTES = 3 * 1024 * 1024
    if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
      throw ERRORS.validation({ avatar: "Image must be between 1 byte and 3MB." })
    }

    const userState = await this.deps.repositories.users.findById(command.memberUserId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }

    const extension =
      command.contentType.split("/")[1] === "jpeg" ? "jpg" : command.contentType.split("/")[1]
    const key = `avatars/${command.memberUserId}/${this.deps.uuid.generate()}.${extension}`
    const avatarUrl = await this.deps.objectStorage.uploadPublicObject({
      key,
      body: buffer,
      contentType: command.contentType,
    })

    const user = UserEntity.rehydrate(userState)
    user.updateProfile({ avatarUrl }, this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.audit(
      "user.avatar_uploaded_by_admin",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "user",
      command.memberUserId
    )
    return this.toProfileDto(user.toState())
  }

  async sendMemberPasswordReset(
    actor: AuthenticatedActor,
    command: SendMemberPasswordResetCommand,
    context: RequestContext
  ) {
    await this.requireOrganizationWriteAccess(actor, command.organizationId)
    const memberState = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.memberUserId,
      command.organizationId
    )
    if (!memberState || memberState.organizationId !== command.organizationId) {
      throw ERRORS.notFound("Membership")
    }
    const userState = await this.deps.repositories.users.findById(command.memberUserId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    // Reuses the real, already-rate-limited forgot-password flow verbatim (same token creation +
    // email send a self-service request would trigger) rather than a second, parallel mechanism.
    const result = await this.createPasswordReset({ email: userState.email }, context)
    await this.audit(
      "membership.password_reset_triggered_by_admin",
      context,
      actor.userId,
      command.organizationId,
      memberState.workspaceId,
      "user",
      command.memberUserId
    )
    return result
  }

  async createMemberDirect(
    actor: AuthenticatedActor,
    command: CreateMemberDirectCommand,
    context: RequestContext
  ) {
    // Same authority level as inviteMember (creating a member is creating a member, regardless of
    // which of the two mechanisms was used), not the stricter org:write most member-targeting
    // mutations require.
    const membership = await this.requireOrganizationMembership(
      actor.userId,
      command.organizationId
    )
    if (
      !(
        hasPermission([membership.role], "membership:write") ||
        ["owner", "admin"].includes(membership.role)
      )
    ) {
      throw ERRORS.forbidden()
    }

    if (await this.deps.repositories.users.findByEmail(command.email.toLowerCase())) {
      throw ERRORS.emailAlreadyExists()
    }

    const requestedWorkspaceIds = [...new Set(command.workspaceIds ?? [])]
    let membershipWorkspaceIds: string[]
    if (requestedWorkspaceIds.length > 0) {
      for (const workspaceId of requestedWorkspaceIds) {
        const workspaceState = await this.deps.repositories.workspaces.findById(workspaceId)
        if (!workspaceState || workspaceState.organizationId !== command.organizationId) {
          throw ERRORS.notFound("Workspace")
        }
      }
      membershipWorkspaceIds = requestedWorkspaceIds
    } else {
      membershipWorkspaceIds = [
        await this.resolveMembershipWorkspaceId(command.organizationId, null),
      ]
    }

    const timestamp = this.now
    const userId = this.deps.uuid.generate()
    const user = UserEntity.register({
      id: userId,
      email: command.email,
      passwordHash: this.deps.hasher.hash(command.password),
      fullName: command.fullName,
      timezone: "UTC",
      language: "en",
      organizationId: command.organizationId,
      workspaceId: membershipWorkspaceIds[0],
      now: timestamp,
    })
    // The admin is vouching for this account directly (they chose the password themselves) --
    // there's no email round-trip to wait for, so it's verified/active immediately instead of
    // sitting in the pending_verification state a self-registered or invited user would.
    user.verifyEmail(timestamp)
    await this.deps.repositories.users.save(user.toState())

    // One real membership per requested workspace, all under the same new user, created
    // atomically in this one call -- exactly how a multi-workspace *invite* ends up creating
    // several memberships for one user (via several accepted invitations), just without the
    // separate invite/accept round-trip for each.
    const membershipEntities = []
    for (const workspaceId of membershipWorkspaceIds) {
      const membershipEntity = MembershipEntity.create({
        id: this.deps.uuid.generate(),
        organizationId: command.organizationId,
        workspaceId,
        userId,
        role: "viewer",
        status: "active",
        invitedByUserId: actor.userId,
        acceptedAt: timestamp,
        now: timestamp,
      })
      await this.deps.repositories.memberships.save(membershipEntity.toState())
      membershipEntities.push(membershipEntity)
    }

    await this.audit(
      "membership.created_directly",
      context,
      actor.userId,
      command.organizationId,
      membershipWorkspaceIds[0],
      "membership",
      membershipEntities[0].toState().id,
      { email: user.email, workspaceIds: membershipWorkspaceIds }
    )

    return {
      user: this.toProfileDto(user.toState()),
      memberships: membershipEntities.map((entity) => entity.toState()),
    }
  }

  // Grants an EXISTING organization member access to additional workspaces -- the workspace
  // creation/edit form's user picker (Settings -> إدارة مساحات العمل) calls this once per save,
  // for whichever users were checked. Unlike createMemberDirect, this never creates a user --
  // the target must already be a real member of this organization (any one of its existing
  // workspaces), otherwise this would be a backdoor to onboard a stranger with no invite/direct-
  // add audit trail of its own.
  //
  // Idempotent by design: a workspaceId the user is already a member of is silently skipped
  // rather than erroring, since "assign this branch's team" is meant to be safe to re-run after
  // editing who's on the list, and a user already having access to a workspace they were about
  // to be re-granted access to isn't a real conflict -- see command-handlers.test.ts for the
  // exact scenario this was written for (assigning someone to a second branch must never touch
  // their first branch's membership).
  async assignUserWorkspaces(
    actor: AuthenticatedActor,
    command: AssignUserWorkspacesCommand,
    context: RequestContext
  ) {
    const membership = await this.requireOrganizationMembership(
      actor.userId,
      command.organizationId
    )
    if (
      !(
        hasPermission([membership.role], "membership:write") ||
        ["owner", "admin"].includes(membership.role)
      )
    ) {
      throw ERRORS.forbidden()
    }

    const targetMembership = await this.deps.repositories.memberships.findByUserAndOrganization(
      command.userId,
      command.organizationId
    )
    if (!targetMembership) {
      throw ERRORS.notFound("User")
    }

    const requestedWorkspaceIds = [...new Set(command.workspaceIds)]
    for (const workspaceId of requestedWorkspaceIds) {
      const workspaceState = await this.deps.repositories.workspaces.findById(workspaceId)
      if (!workspaceState || workspaceState.organizationId !== command.organizationId) {
        throw ERRORS.notFound("Workspace")
      }
    }

    const timestamp = this.now
    const createdMemberships = []
    for (const workspaceId of requestedWorkspaceIds) {
      const existing = await this.deps.repositories.memberships.findByUserAndWorkspace(
        command.userId,
        workspaceId
      )
      if (existing) {
        continue
      }
      const membershipEntity = MembershipEntity.create({
        id: this.deps.uuid.generate(),
        organizationId: command.organizationId,
        workspaceId,
        userId: command.userId,
        role: "viewer",
        status: "active",
        invitedByUserId: actor.userId,
        acceptedAt: timestamp,
        now: timestamp,
      })
      await this.deps.repositories.memberships.save(membershipEntity.toState())
      createdMemberships.push(membershipEntity.toState())
    }

    if (createdMemberships.length > 0) {
      await this.audit(
        "membership.workspaces_assigned",
        context,
        actor.userId,
        command.organizationId,
        requestedWorkspaceIds[0],
        "membership",
        command.userId,
        { userId: command.userId, workspaceIds: createdMemberships.map((m) => m.workspaceId) }
      )
    }

    return { memberships: createdMemberships }
  }

  async switchWorkspace(
    actor: AuthenticatedActor,
    command: SwitchWorkspaceCommand,
    context: RequestContext
  ) {
    const membership = await this.deps.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      command.workspaceId
    )
    if (!membership) {
      throw ERRORS.forbidden()
    }
    const userState = await this.deps.repositories.users.findById(actor.userId)
    if (!userState) {
      throw ERRORS.notFound("User")
    }
    const user = UserEntity.rehydrate(userState)
    user.switchWorkspace(command.workspaceId, this.now)
    await this.deps.repositories.users.save(user.toState())
    await this.audit(
      "workspace.switched",
      context,
      actor.userId,
      membership.organizationId,
      command.workspaceId,
      "workspace",
      command.workspaceId
    )
    return { success: true, activeWorkspaceId: command.workspaceId }
  }

  // `requestedWorkspaceId` is the workspace the caller says it is working in (the app sends it on
  // every request as x-workspace-id). The account also remembers one "active" workspace, but that
  // is a single value shared by every tab and device the person has open: following it alone let
  // a tab that had sat open drift from it (another tab or device switched), so its requests named
  // one workspace while being answered for another organization -- "Workspace not found" until a
  // refresh. So the request's own workspace wins whenever the person really is a member of it;
  // anything else falls back to the remembered one.
  async resolveActorFromAccessToken(
    accessToken: string,
    requestedWorkspaceId?: string | null
  ): Promise<AuthenticatedActor> {
    const payload = this.deps.tokenService.verifyAccessToken(accessToken)
    if (!payload || payload.typ !== "access") {
      throw ERRORS.tokenInvalid()
    }
    const sessionState = await this.deps.repositories.sessions.findById(payload.sid)
    if (!sessionState) {
      throw ERRORS.tokenInvalid()
    }
    const session = SessionEntity.rehydrate(sessionState)
    if (session.isRevoked() || session.isExpired(Date.now())) {
      throw ERRORS.tokenInvalid()
    }
    const userState = await this.deps.repositories.users.findById(payload.sub)
    if (!userState || userState.deletedAt) {
      throw ERRORS.tokenInvalid()
    }
    await this.rejectDuringMaintenance(userState.email, userState.id)

    let organizationId = session.organizationId
    let workspaceId = session.workspaceId

    const requestedMembership =
      requestedWorkspaceId && UUID_PATTERN.test(requestedWorkspaceId)
        ? await this.deps.repositories.memberships.findByUserAndWorkspace(
            payload.sub,
            requestedWorkspaceId
          )
        : null
    // Followed only when the person is an active member of that workspace's organization too --
    // otherwise a stale workspace remembered by the browser (a company they have since been
    // removed from) would fail the membership check below on every request and lock them out.
    const requestedOrganizationMembership =
      requestedMembership?.status === "active"
        ? await this.deps.repositories.memberships.findByUserAndOrganization(
            payload.sub,
            requestedMembership.organizationId
          )
        : null
    if (requestedMembership && requestedOrganizationMembership?.status === "active") {
      organizationId = requestedMembership.organizationId
      workspaceId = requestedWorkspaceId as string
    } else if (userState.activeWorkspaceId) {
      const activeMembership = await this.deps.repositories.memberships.findByUserAndWorkspace(
        payload.sub,
        userState.activeWorkspaceId
      )
      if (activeMembership) {
        organizationId = activeMembership.organizationId
        workspaceId = userState.activeWorkspaceId
      }
    }

    const membership = await this.deps.repositories.memberships.findByUserAndOrganization(
      payload.sub,
      organizationId
    )
    if (!membership || membership.status !== "active") {
      throw ERRORS.tokenInvalid()
    }

    const roles = (await this.deps.repositories.memberships.listRolesByUserInOrganization(
      payload.sub,
      organizationId
    )) as Role[]

    const modulePermissions = await resolveMembershipModulePermissions(
      membership,
      this.deps.repositories.customRoles
    )

    // Madar staff: the PLATFORM_ADMIN_EMAILS allowlist (permanent Super Admins) or an active
    // platform_staff row with one of the fixed roles.
    const platformRole = await this.resolvePlatformRole(payload.sub, userState.email)

    return {
      userId: payload.sub,
      sessionId: payload.sid,
      organizationId,
      workspaceId,
      roles,
      modulePermissions,
      isPlatformAdmin: platformRole !== null,
      platformRole,
      platformPermissions: permissionsForRole(platformRole),
    }
  }

  // Maintenance mode keeps everyone but Madar staff out -- at sign-in and on every request of an
  // already signed-in session.
  private async resolvePlatformRole(userId: string, email: string): Promise<PlatformRole | null> {
    if (this.deps.config.platformAdminEmails.includes(email.toLowerCase())) return "super_admin"
    const staff = await this.deps.repositories.platformStaff.findByUserId(userId)
    return staff?.status === "active" ? staff.role : null
  }

  private async rejectDuringMaintenance(email: string, userId: string) {
    if (await this.resolvePlatformRole(userId, email)) return
    if ((await this.deps.repositories.platformSettings.get()).maintenanceMode) {
      throw ERRORS.maintenanceMode()
    }
  }

  resolvePermissions(roles: Role[]) {
    return resolvePermissions(roles)
  }
}
