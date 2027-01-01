import type { AuthenticatedActor } from "../dto/identity-dtos"
import type { ListAuditLogsQuery, ListInvitationsQuery, ListOrganizationsQuery } from "../queries"
import type { MembershipState, WorkspaceState } from "../../domain/entities"
import type {
  CustomRoleListItem,
  CustomRoleRepository,
  IdentityRepositories,
} from "../../domain/repositories"
import { resolveMembershipModulePermissions } from "../../domain/domain-services/module-permission-service"
import { SYSTEM_ROLE_DEFINITIONS } from "../../domain/domain-services/system-roles"
import { ERRORS } from "../errors/IdentityError"
import {
  hasPermission,
  ROLE_PERMISSIONS,
  resolvePermissions,
} from "../../domain/domain-services/permission-service"

// Resolved fresh per target organization -- `actor.modulePermissions` is
// computed against the session's active org and would be wrong to reuse here
// since these handlers take an explicit `organizationId` that can differ
// (a member of several orgs querying one that isn't their active org). Takes
// the specific module:action to check rather than hardcoding "users:view" --
// the Administration section's sub-pages (roles/teams/invitations) each have
// their own distinct permission now, not one shared gate.
async function requireModuleViewAccess(
  membership: MembershipState | null,
  customRoles: CustomRoleRepository,
  permission: string
) {
  if (!membership) {
    throw ERRORS.forbidden()
  }
  const modulePermissions = await resolveMembershipModulePermissions(membership, customRoles)
  if (!modulePermissions.includes(permission)) {
    throw ERRORS.forbidden()
  }
}

function resolveRolePermissions(
  roleReference: string | null,
  customRoleById: Map<string, CustomRoleListItem>
): Record<string, string[]> {
  if (!roleReference) return {}

  const systemRole = SYSTEM_ROLE_DEFINITIONS.find((definition) => definition.role === roleReference)
  if (systemRole) return systemRole.permissions

  const customRole = customRoleById.get(roleReference)
  if (!customRole) return {}

  const record: Record<string, string[]> = {}
  for (const permission of customRole.permissions) {
    const existing = record[permission.module] ?? []
    existing.push(permission.action)
    record[permission.module] = existing
  }
  return record
}

export class IdentityQueryHandlers {
  constructor(private readonly repositories: IdentityRepositories) {}

  // What a person may do in an organization right now, for work that happens outside a signed-in
  // request (the booking assistant answering that person on WhatsApp). Null once they are no
  // longer an active member.
  async memberModulePermissions(userId: string, organizationId: string): Promise<string[] | null> {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      userId,
      organizationId
    )
    if (!membership || membership.status !== "active") return null
    return resolveMembershipModulePermissions(membership, this.repositories.customRoles)
  }

  async getProfile(actor: AuthenticatedActor) {
    const user = await this.repositories.users.findById(actor.userId)
    if (!user) {
      throw ERRORS.notFound("User")
    }
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      timezone: user.timezone,
      language: user.language,
      status: user.status,
      preferences: user.preferences,
      activeWorkspaceId: user.activeWorkspaceId,
      primaryOrganizationId: user.primaryOrganizationId,
      emailVerifiedAt: user.emailVerifiedAt,
      modulePermissions: actor.modulePermissions,
      isPlatformAdmin: actor.isPlatformAdmin ?? false,
      platformRole: actor.platformRole ?? null,
      platformPermissions: actor.platformPermissions ?? [],
    }
  }

  async getSession(actor: AuthenticatedActor) {
    const now = Date.now()
    const sessions = (await this.repositories.sessions.listByUserId(actor.userId))
      .filter((session) => !session.revokedAt && new Date(session.expiresAt).getTime() > now)
      .map((session) => ({
        id: session.id,
        organizationId: session.organizationId,
        workspaceId: session.workspaceId,
        userAgent: session.userAgent,
        ipAddress: session.ipAddress,
        rememberMe: session.rememberMe,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        expiresAt: session.expiresAt,
      }))
    return {
      user: await this.getProfile(actor),
      sessions,
      currentSessionId: actor.sessionId,
      roles: actor.roles,
    }
  }

  async listWorkspaces(actor: AuthenticatedActor) {
    if (!hasPermission(actor.roles, "workspace:read")) {
      throw ERRORS.forbidden()
    }
    const memberships = await this.repositories.memberships.listByUserId(actor.userId)
    const items = await Promise.all(
      memberships.map(async (membership) => ({
        role: membership.role,
        workspace: membership.workspaceId
          ? await this.repositories.workspaces.findById(membership.workspaceId)
          : null,
      }))
    )
    const withWorkspace = items.filter(
      (entry): entry is { role: (typeof items)[number]["role"]; workspace: WorkspaceState } =>
        Boolean(entry.workspace)
    )
    if (withWorkspace.length === 0) return []

    // A workspace row surviving on its own tells nothing about its organization -- deleting an
    // organization (Settings -> "حذف الحساب") never touches its workspaces, so without this check
    // every one of them kept appearing here forever, looking exactly like the delete had done
    // nothing. organizations.list() with no explicit status already excludes "deleted" (kept
    // "archived", which legitimately stays visible) -- reused here rather than re-deriving it.
    const organizationIds = [
      ...new Set(withWorkspace.map((entry) => entry.workspace.organizationId)),
    ]
    const organizations = await this.repositories.organizations.list({ ids: organizationIds })
    const nonDeletedOrganizationIds = new Set(organizations.map((organization) => organization.id))

    return withWorkspace.filter((entry) =>
      nonDeletedOrganizationIds.has(entry.workspace.organizationId)
    )
  }

  async getWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    const membership = await this.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      workspaceId
    )
    if (!membership) {
      throw ERRORS.forbidden()
    }
    const workspace = await this.repositories.workspaces.findById(workspaceId)
    if (!workspace) {
      throw ERRORS.notFound("Workspace")
    }
    return workspace
  }

  async getOrganization(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    if (!membership) {
      throw ERRORS.forbidden()
    }
    const organization = await this.repositories.organizations.findById(organizationId)
    if (!organization) {
      throw ERRORS.notFound("Organization")
    }
    return organization
  }

  // Customer-facing -- the Applications marketplace's own "قيد المراجعة" state. Scoped by normal
  // membership, not platform-admin.
  async listMyOrganizationSubscriptionRequests(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    if (!membership) {
      throw ERRORS.forbidden()
    }
    return this.repositories.subscriptionActivationRequests.listByOrganizationId(organizationId)
  }

  // Cross-tenant -- backs the Madar Admin review console. The only query in this codebase that
  // isn't scoped to the actor's own membership.
  async listSubscriptionActivationRequests(
    actor: AuthenticatedActor,
    query: { status?: "pending" | "approved" | "rejected" } = {}
  ) {
    if (!actor.isPlatformAdmin) {
      throw ERRORS.forbidden()
    }
    return this.repositories.subscriptionActivationRequests.listAll(query)
  }

  async listOrganizations(actor: AuthenticatedActor, query: ListOrganizationsQuery) {
    const memberships = await this.repositories.memberships.listByUserId(actor.userId)
    // Deduplicated: a user can hold several memberships in one organization (one per workspace).
    const organizationIds = [
      ...new Set(
        memberships
          .filter((membership) => membership.status === "active" && !membership.deletedAt)
          .map((membership) => membership.organizationId)
      ),
    ]
    // The membership filter belongs in the query, not after it. Paging the whole organizations
    // table first and filtering the page afterwards returned nothing whenever the caller's own
    // organization sorted past the first page -- with 70 organizations and a page size of 20,
    // a user whose organization was not among the 20 most recently created saw no organization
    // at all, which emptied the settings screen and the workspace switcher with it.
    const organizations = await this.repositories.organizations.list({
      ids: organizationIds,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
      sort: query.sort,
    })
    return {
      page: query.page,
      pageSize: query.pageSize,
      items: organizations,
    }
  }

  async listOrganizationMembers(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    await requireModuleViewAccess(membership, this.repositories.customRoles, "users:view")
    const rows = await this.repositories.memberships.listByOrganizationId(organizationId)
    const lastLoginTimestamps =
      await this.repositories.auditLogs.getLastLoginTimestamps(organizationId)
    const memberTeamRows = await this.repositories.teams.listMemberTeamNames(organizationId)
    const teamsByUserId = new Map<string, Array<{ id: string; name: string }>>()
    for (const row of memberTeamRows) {
      const existing = teamsByUserId.get(row.userId) ?? []
      existing.push({ id: row.teamId, name: row.teamName })
      teamsByUserId.set(row.userId, existing)
    }
    const members = await Promise.all(
      rows.map(async (row) => {
        const user = await this.repositories.users.findById(row.userId)
        const workspace = row.workspaceId
          ? await this.repositories.workspaces.findById(row.workspaceId)
          : null
        return {
          membershipId: row.id,
          userId: row.userId,
          email: user?.email ?? null,
          fullName: user?.fullName ?? null,
          avatarUrl: user?.avatarUrl ?? null,
          role: row.role,
          customRoleId: row.customRoleId,
          moduleAccessRevoked: row.moduleAccessRevoked,
          status: row.status,
          profile: row.profile,
          history: row.history,
          roleHistory: row.roleHistory,
          workspaceId: row.workspaceId,
          workspaceName: workspace?.name ?? null,
          lastLoginAt: lastLoginTimestamps[row.userId] ?? null,
          teams: teamsByUserId.get(row.userId) ?? [],
        }
      })
    )
    return { organizationId, members }
  }

  async listOrganizationInvitations(
    actor: AuthenticatedActor,
    organizationId: string,
    query: ListInvitationsQuery
  ) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    await requireModuleViewAccess(membership, this.repositories.customRoles, "invitations:view")

    const rows = await this.repositories.invitations.listByOrganizationId(organizationId, {
      page: query.page,
      pageSize: query.pageSize,
      status: query.status,
    })
    const items = await Promise.all(
      rows.map(async (row) => {
        const workspace = row.workspaceId
          ? await this.repositories.workspaces.findById(row.workspaceId)
          : null
        return { ...row, workspaceName: workspace?.name ?? null }
      })
    )
    return {
      page: query.page,
      pageSize: query.pageSize,
      items,
    }
  }

  async listTeams(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    await requireModuleViewAccess(membership, this.repositories.customRoles, "teams:view")
    const items = await this.repositories.teams.listByOrganizationId(organizationId)
    if (items.length === 0) {
      return { organizationId, items: [] }
    }

    const customRoles = await this.repositories.customRoles.listByOrganizationId(organizationId)
    const customRoleById = new Map(customRoles.map((role) => [role.id, role]))

    return {
      organizationId,
      items: items.map((team) => ({
        ...team,
        permissions: resolveRolePermissions(team.roleReference, customRoleById),
      })),
    }
  }

  async listTeamMembers(actor: AuthenticatedActor, teamId: string) {
    const teamState = await this.repositories.teams.findById(teamId)
    if (!teamState) {
      throw ERRORS.notFound("Team")
    }
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      teamState.organizationId
    )
    await requireModuleViewAccess(membership, this.repositories.customRoles, "teams:view")
    const items = await this.repositories.teams.listMembers(teamId)
    return { teamId, items }
  }

  async listRoles(actor: AuthenticatedActor, organizationId: string) {
    const membership = await this.repositories.memberships.findByUserAndOrganization(
      actor.userId,
      organizationId
    )
    await requireModuleViewAccess(membership, this.repositories.customRoles, "roles:view")

    const orgMemberships = await this.repositories.memberships.listByOrganizationId(organizationId)
    const activeCountByRole = new Map<string, number>()
    for (const row of orgMemberships) {
      if (row.status !== "active") continue
      activeCountByRole.set(row.role, (activeCountByRole.get(row.role) ?? 0) + 1)
    }

    const systemRoles = SYSTEM_ROLE_DEFINITIONS.map((definition) => ({
      id: definition.role,
      name: definition.name,
      description: definition.description,
      isDefault: true,
      editable: false,
      userCount: activeCountByRole.get(definition.role) ?? 0,
      permissions: definition.permissions,
    }))

    const customRoles = await this.repositories.customRoles.listByOrganizationId(organizationId)
    const customRoleItems = customRoles.map((role) => {
      const permissions: Record<string, string[]> = {}
      for (const permission of role.permissions) {
        const existing = permissions[permission.module] ?? []
        existing.push(permission.action)
        permissions[permission.module] = existing
      }
      return {
        id: role.id,
        name: role.name,
        description: role.description,
        isDefault: false,
        editable: true,
        userCount: 0,
        permissions,
      }
    })

    return { organizationId, items: [...systemRoles, ...customRoleItems] }
  }

  async listWorkspaceMembers(actor: AuthenticatedActor, workspaceId: string) {
    const membership = await this.repositories.memberships.findByUserAndWorkspace(
      actor.userId,
      workspaceId
    )
    if (!membership) {
      throw ERRORS.forbidden()
    }
    const rows = await this.repositories.memberships.listByWorkspaceId(workspaceId)
    const members = await Promise.all(
      rows.map(async (row) => {
        const user = await this.repositories.users.findById(row.userId)
        return {
          userId: row.userId,
          email: user?.email ?? null,
          fullName: user?.fullName ?? null,
          role: row.role,
        }
      })
    )
    return { workspaceId, members }
  }

  getRbac(actor: AuthenticatedActor) {
    return {
      role: actor.roles[0] ?? "viewer",
      permissions: resolvePermissions(actor.roles),
    }
  }

  getPermissionMatrix() {
    return { roles: ROLE_PERMISSIONS }
  }

  async getAuditLogs(actor: AuthenticatedActor, query: ListAuditLogsQuery) {
    if (!actor.modulePermissions.includes("auditLog:view")) {
      throw ERRORS.forbidden()
    }
    return {
      page: query.page,
      pageSize: query.pageSize,
      total: await this.repositories.auditLogs.count(actor.organizationId, query.actorUserId),
      data: await this.repositories.auditLogs.listRecent(
        actor.organizationId,
        query.page,
        query.pageSize,
        query.actorUserId
      ),
    }
  }

  // Every active member's real sessions, org-wide -- gated on the same permission that already
  // lets an admin revoke someone else's session (command-handlers.ts's revokeSession), since
  // viewing and terminating another member's session are the same level of authority. Composed
  // from two already-real primitives (org memberships + per-user session listing) rather than a
  // new session-store index.
  async getOrganizationSessions(actor: AuthenticatedActor, organizationId: string) {
    if (
      organizationId !== actor.organizationId ||
      !actor.modulePermissions.includes("sessions:view")
    ) {
      throw ERRORS.forbidden()
    }

    const now = Date.now()
    const memberships = await this.repositories.memberships.listByOrganizationId(organizationId)
    const activeUserIds = [
      ...new Set(
        memberships.filter((membership) => membership.status === "active").map((m) => m.userId)
      ),
    ]

    const sessionsByUser = await Promise.all(
      activeUserIds.map(async (userId) => {
        const [user, sessions] = await Promise.all([
          this.repositories.users.findById(userId),
          this.repositories.sessions.listByUserId(userId),
        ])
        return sessions
          .filter(
            (session) =>
              session.organizationId === organizationId &&
              !session.revokedAt &&
              new Date(session.expiresAt).getTime() > now
          )
          .map((session) => ({
            id: session.id,
            userId,
            fullName: user?.fullName ?? null,
            email: user?.email ?? null,
            workspaceId: session.workspaceId,
            userAgent: session.userAgent,
            ipAddress: session.ipAddress,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            expiresAt: session.expiresAt,
          }))
      })
    )

    return { items: sessionsByUser.flat(), currentSessionId: actor.sessionId }
  }
}
