import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type {
  ProviderAccountDiscoveryRepository,
  ProviderConnectionLifecycleRepository,
} from "../integrations/provider-repositories"

import type { SallaOAuthConnectionView, SallaStoreView } from "./types"
import { createDefaultProject } from "../shared/default-project"

function toIso(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function mapConnection(row: Record<string, unknown>): SallaOAuthConnectionView {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    workspaceId: (row.workspace_id as string | null) ?? null,
    projectId: String(row.project_id),
    dataSourceId: (row.data_source_id as string | null) ?? null,
    providerAccountId: (row.provider_account_id as string | null) ?? null,
    providerAccountName: (row.provider_account_name as string | null) ?? null,
    providerAccountEmail: (row.provider_account_email as string | null) ?? null,
    scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
    tokenExpiresAt: toIso(row.token_expires_at),
    status: String(row.status) as SallaOAuthConnectionView["status"],
    connectionReference: (row.connection_reference as string | null) ?? null,
    lastConnectedAt: toIso(row.last_connected_at),
    lastDisconnectedAt: toIso(row.last_disconnected_at),
    createdAt: toIso(row.created_at) ?? "",
    updatedAt: toIso(row.updated_at) ?? "",
  }
}

function mapSallaStore(row: Record<string, unknown>): SallaStoreView {
  return {
    id: String(row.id),
    connectionId: String(row.connection_id),
    customerId: String(row.account_id),
    displayName: (row.account_name as string | null) ?? null,
    currencyCode: (row.currency_code as string | null) ?? null,
    timeZone: (row.time_zone as string | null) ?? null,
    organizationId: (row.organization_id as string | null) ?? null,
    organizationName: (row.organization_name as string | null) ?? null,
    status: String(row.status) as SallaStoreView["status"],
    isSelected: Boolean(row.is_selected),
    discoveredAt: toIso(row.discovered_at) ?? "",
    createdAt: toIso(row.created_at) ?? "",
    updatedAt: toIso(row.updated_at) ?? "",
  }
}

export class SallaOAuthRepository
  implements ProviderConnectionLifecycleRepository, ProviderAccountDiscoveryRepository
{
  constructor(private readonly db: PostgresDatabase) {}

  async withTransaction<T>(work: () => Promise<T>) {
    return this.db.withTransaction(work)
  }

  async resolveProject(input: {
    organizationId: string
    workspaceId: string | null
    projectId: string | null
    // Set when starting a connection: a workspace with no project gets its default one.
    createForUserId?: string | null
  }) {
    const result = await this.db.query<{ id: string; workspace_id: string | null }>({
      name: "salla-oauth-resolve-project",
      text: `
          SELECT p.id, p.workspace_id
          FROM projects p
          WHERE p.organization_id = $1
            AND p.deleted_at IS NULL
            AND p.status = 'active'
            AND ($2::uuid IS NULL OR p.workspace_id = $2::uuid)
            AND ($3::uuid IS NULL OR p.id = $3::uuid)
          ORDER BY p.created_at DESC
          LIMIT 1
        `,
      values: [input.organizationId, input.workspaceId, input.projectId],
    })

    const row = result.rows[0]
    if (!row && input.createForUserId && !input.projectId) {
      return createDefaultProject(this.db, {
        organizationId: input.organizationId,
        workspaceId: input.workspaceId,
        ownerUserId: input.createForUserId,
      })
    }
    if (!row) {
      throw new Error("PROJECT_NOT_FOUND")
    }

    return {
      projectId: String(row.id),
      workspaceId: (row.workspace_id as string | null) ?? null,
    }
  }

  async savePendingState(input: {
    id: string
    state: string
    organizationId: string
    workspaceId: string | null
    projectId: string
    userId: string
    connectionId: string
    requestedScopes: string[]
    redirectUri: string
    expiresAt: string
  }) {
    await this.db.query({
      name: "salla-oauth-state-insert",
      text: `
        INSERT INTO salla_oauth_states (
          id, state, organization_id, workspace_id, project_id, user_id, connection_id,
          requested_scopes, redirect_uri, status, expires_at, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11,$11
        )
      `,
      values: [
        input.id,
        input.state,
        input.organizationId,
        input.workspaceId,
        input.projectId,
        input.userId,
        input.connectionId,
        JSON.stringify(input.requestedScopes),
        input.redirectUri,
        input.expiresAt,
        new Date().toISOString(),
      ],
    })
  }

  async findPendingStateByValue(state: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-state-find",
      text: "SELECT * FROM salla_oauth_states WHERE state = $1 LIMIT 1",
      values: [state],
    })
    return result.rows[0] ?? null
  }

  async consumeStateOnce(stateId: string, consumedAt: string) {
    const result = await this.db.query({
      name: "salla-oauth-state-consume",
      text: `
        UPDATE salla_oauth_states
        SET status = 'consumed', consumed_at = $2, updated_at = $2
        WHERE id = $1
          AND status = 'pending'
          AND consumed_at IS NULL
          AND expires_at > $2::timestamptz
      `,
      values: [stateId, consumedAt],
    })

    return result.rowCount > 0
  }

  async upsertConnection(input: {
    id: string
    organizationId: string
    workspaceId: string | null
    projectId: string
    dataSourceId: string | null
    providerAccountId: string | null
    providerAccountName: string | null
    providerAccountEmail: string | null
    encryptedRefreshToken: string | null
    encryptedAccessToken: string | null
    scopes: string[]
    tokenExpiresAt: string | null
    status: "pending" | "connected" | "disconnected" | "error"
    connectionReference: string | null
    lastConnectedAt: string | null
    lastDisconnectedAt: string | null
    actorUserId: string
    nowIso: string
  }) {
    await this.db.query({
      name: "salla-oauth-connection-upsert",
      text: `
        INSERT INTO salla_oauth_connections (
          id, organization_id, workspace_id, project_id, data_source_id,
          provider_account_id, provider_account_name, provider_account_email,
          encrypted_refresh_token, encrypted_access_token, scopes, token_expires_at,
          status, connection_reference, last_connected_at, last_disconnected_at,
          created_by_user_id, updated_by_user_id, created_at, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17,$18,$18
        )
        ON CONFLICT (id) DO UPDATE SET
          organization_id = EXCLUDED.organization_id,
          workspace_id = EXCLUDED.workspace_id,
          project_id = EXCLUDED.project_id,
          data_source_id = EXCLUDED.data_source_id,
          provider_account_id = EXCLUDED.provider_account_id,
          provider_account_name = EXCLUDED.provider_account_name,
          provider_account_email = EXCLUDED.provider_account_email,
          encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
          encrypted_access_token = EXCLUDED.encrypted_access_token,
          scopes = EXCLUDED.scopes,
          token_expires_at = EXCLUDED.token_expires_at,
          status = EXCLUDED.status,
          connection_reference = EXCLUDED.connection_reference,
          last_connected_at = EXCLUDED.last_connected_at,
          last_disconnected_at = EXCLUDED.last_disconnected_at,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          updated_at = EXCLUDED.updated_at
      `,
      values: [
        input.id,
        input.organizationId,
        input.workspaceId,
        input.projectId,
        input.dataSourceId,
        input.providerAccountId,
        input.providerAccountName,
        input.providerAccountEmail,
        input.encryptedRefreshToken,
        input.encryptedAccessToken,
        JSON.stringify(input.scopes),
        input.tokenExpiresAt,
        input.status,
        input.connectionReference,
        input.lastConnectedAt,
        input.lastDisconnectedAt,
        input.actorUserId,
        input.nowIso,
      ],
    })
  }

  async findConnectionById(connectionId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-connection-find",
      text: "SELECT * FROM salla_oauth_connections WHERE id = $1 AND deleted_at IS NULL LIMIT 1",
      values: [connectionId],
    })

    return result.rows[0] ? mapConnection(result.rows[0]) : null
  }

  async findConnectionOwnershipById(connectionId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-connection-find-ownership",
      text: `
        SELECT id, organization_id, workspace_id
        FROM salla_oauth_connections
        WHERE id = $1
          AND deleted_at IS NULL
        LIMIT 1
      `,
      values: [connectionId],
    })

    const row = result.rows[0]
    if (!row) {
      return null
    }

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      workspaceId: (row.workspace_id as string | null) ?? null,
    }
  }

  // Resolves the storefront-injected Salla App Snippet's salla.config.get('store.id') back to a
  // tenant -- provider_account_id already holds Salla's own store ID (set from fetchStoreInfo()
  // during OAuth connect, see salla-oauth/service.ts), so no new column/migration is needed.
  // "connected" only: a disconnected store's old ID must never resolve to a still-live site key.
  async findOrganizationIdByStoreId(storeId: string): Promise<string | null> {
    const result = await this.db.query<{ organization_id: string }>({
      name: "salla-oauth-connection-find-by-store-id",
      text: `
        SELECT organization_id
        FROM salla_oauth_connections
        WHERE provider_account_id = $1
          AND status = 'connected'
          AND deleted_at IS NULL
        LIMIT 1
      `,
      values: [storeId],
    })

    return result.rows[0] ? String(result.rows[0].organization_id) : null
  }

  // Webhook counterpart to findOrganizationIdByStoreId -- that one only returns organization_id,
  // enough for the tracking-snippet resolver above; SallaSyncRepository.upsertRecords also needs
  // connectionId and the connection's currently-selected store's customerId (salla_stores.
  // account_id), so a webhook ingress handler needs this richer lookup instead. Same
  // connected/not-deleted filtering as findOrganizationIdByStoreId.
  // Every live connection of one Salla store, the newest first. One store can be connected to
  // more than one Madar account (a merchant's second account, or one connected again after the
  // app was reinstalled -- Salla then cancels the older connection's access); a webhook is
  // delivered to each, so a dead older connection never keeps an update from the others (seen
  // live on 29 December 2026: a new order went to the 22 November connection and was refused).
  async findWebhookTargetsByStoreId(storeId: string): Promise<
    Array<{
      connectionId: string
      organizationId: string
      workspaceId: string | null
      customerId: string
    }>
  > {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-connection-find-webhook-targets",
      text: `
        SELECT c.id AS connection_id, c.organization_id, c.workspace_id, s.account_id AS customer_id
        FROM salla_oauth_connections c
        JOIN salla_stores s ON s.connection_id = c.id AND s.is_selected = true AND s.status = 'active'
        WHERE c.provider_account_id = $1
          AND c.status = 'connected'
          AND c.deleted_at IS NULL
        ORDER BY c.created_at DESC
      `,
      values: [storeId],
    })

    return result.rows.map((row) => ({
      connectionId: String(row.connection_id),
      organizationId: String(row.organization_id),
      workspaceId: row.workspace_id ? String(row.workspace_id) : null,
      customerId: String(row.customer_id),
    }))
  }

  async findConnectionByProject(organizationId: string, projectId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-connection-find-project",
      text: `
        SELECT *
        FROM salla_oauth_connections
        WHERE organization_id = $1
          AND project_id = $2
          AND provider = 'salla'
          AND deleted_at IS NULL
        LIMIT 1
      `,
      values: [organizationId, projectId],
    })

    return result.rows[0] ? mapConnection(result.rows[0]) : null
  }

  // Scoped by org/workspace rather than by project (unlike findConnectionByProject above) --
  // MadarOrdersService doesn't track a project_id for a locally-created order, it just needs
  // "whichever connected Salla store this org/branch has" to decide whether to push at all.
  // workspace_id IS NULL matches an org-wide connection the same way every other org/workspace
  // filter in this codebase treats a null workspace scope as "applies everywhere".
  async findActiveConnection(organizationId: string, workspaceId: string | null) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-oauth-connection-find-active",
      text: `
        SELECT *
        FROM salla_oauth_connections
        WHERE organization_id = $1
          AND status = 'connected'
          AND deleted_at IS NULL
          AND ($2::uuid IS NULL OR workspace_id = $2::uuid OR workspace_id IS NULL)
        ORDER BY last_connected_at DESC NULLS LAST
        LIMIT 1
      `,
      values: [organizationId, workspaceId],
    })

    return result.rows[0] ? mapConnection(result.rows[0]) : null
  }

  async saveEvent(connectionId: string, eventType: string, metadata: Record<string, unknown>) {
    await this.db.query({
      name: "salla-oauth-event-insert",
      text: `
        INSERT INTO salla_oauth_events (id, connection_id, event_type, metadata, created_at)
        VALUES ($1, $2, $3, $4, $5)
      `,
      values: [
        randomUUID(),
        connectionId,
        eventType,
        JSON.stringify(metadata),
        new Date().toISOString(),
      ],
    })
  }

  async appendAuditLog(input: {
    actorUserId: string
    organizationId: string
    workspaceId: string | null
    action: string
    entityId: string
    metadata: Record<string, unknown>
    createdAt: string
  }) {
    await this.db.query({
      name: "salla-oauth-audit-insert",
      text: `
        INSERT INTO audit_logs (
          id, actor_user_id, organization_id, workspace_id, action, entity_type, entity_id, metadata, created_at
        ) VALUES ($1,$2,$3,$4,$5,'salla_oauth_connection',$6,$7,$8)
      `,
      values: [
        randomUUID(),
        input.actorUserId,
        input.organizationId,
        input.workspaceId,
        input.action,
        input.entityId,
        JSON.stringify(input.metadata),
        input.createdAt,
      ],
    })
  }

  async appendOutboxEvent(input: {
    eventType: string
    aggregateId: string
    occurredAt: string
    metadata: Record<string, unknown>
    payload: Record<string, unknown>
  }) {
    await this.db.query({
      name: "salla-oauth-outbox-insert",
      text: `
        INSERT INTO outbox_events (
          id, event_type, event_version, aggregate_type, aggregate_id,
          occurred_at, metadata, payload, status, attempts, created_at
        ) VALUES ($1,$2,1,'salla_oauth_connection',$3,$4,$5,$6,'pending',0,$4)
      `,
      values: [
        randomUUID(),
        input.eventType,
        input.aggregateId,
        input.occurredAt,
        JSON.stringify(input.metadata),
        JSON.stringify(input.payload),
      ],
    })
  }

  async replaceAccessibleCustomerAccounts(input: {
    connectionId: string
    actorUserId: string
    selectedCustomerId: string | null
    accounts: Array<{
      customerId: string
      displayName: string | null
      currencyCode: string | null
      timeZone: string | null
      organizationId?: string | null
      organizationName?: string | null
      status?: "active" | "inactive"
    }>
  }) {
    const normalizedAccounts = Array.from(
      new Map(
        input.accounts
          .map((account) => ({
            customerId: account.customerId.trim(),
            displayName: account.displayName,
            currencyCode: account.currencyCode,
            timeZone: account.timeZone,
            organizationId: account.organizationId ?? null,
            organizationName: account.organizationName ?? null,
            status: account.status ?? "active",
          }))
          .filter((account) => account.customerId.length > 0)
          .map((account) => [account.customerId, account])
      ).values()
    )

    if (normalizedAccounts.length === 0) {
      throw new Error("SALLA_OAUTH_ACCOUNT_DISCOVERY_EMPTY")
    }

    const existingSelected = await this.db.query<{ account_id: string }>({
      name: "salla-store-selected",
      text: `
          SELECT account_id
          FROM salla_stores
          WHERE connection_id = $1
            AND is_selected = true
          LIMIT 1
        `,
      values: [input.connectionId],
    })

    const candidateSelected =
      input.selectedCustomerId &&
      normalizedAccounts.some((account) => account.customerId === input.selectedCustomerId)
        ? input.selectedCustomerId
        : (existingSelected.rows[0]?.account_id ?? normalizedAccounts[0].customerId)

    await this.db.query({
      name: "salla-store-deactivate-missing",
      text: `
        UPDATE salla_stores
        SET status = 'inactive',
            is_selected = false,
            updated_at = now()
        WHERE connection_id = $1
      `,
      values: [input.connectionId],
    })

    for (const account of normalizedAccounts) {
      await this.db.query({
        name: "salla-store-upsert",
        text: `
          INSERT INTO salla_stores (
            id, connection_id, account_id, account_name, currency_code, time_zone,
            organization_id, organization_name, status, is_selected, discovered_at, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, false, now(), now(), now()
          )
          ON CONFLICT (connection_id, account_id) DO UPDATE SET
            account_name = EXCLUDED.account_name,
            currency_code = EXCLUDED.currency_code,
            time_zone = EXCLUDED.time_zone,
            organization_id = EXCLUDED.organization_id,
            organization_name = EXCLUDED.organization_name,
            status = EXCLUDED.status,
            discovered_at = now(),
            updated_at = now()
        `,
        values: [
          randomUUID(),
          input.connectionId,
          account.customerId,
          account.displayName,
          account.currencyCode,
          account.timeZone,
          account.organizationId,
          account.organizationName,
          account.status,
        ],
      })
    }

    await this.db.query({
      name: "salla-store-clear-selected",
      text: `
        UPDATE salla_stores
        SET is_selected = false,
            updated_at = now()
        WHERE connection_id = $1
      `,
      values: [input.connectionId],
    })

    await this.db.query({
      name: "salla-store-set-selected",
      text: `
        UPDATE salla_stores
        SET is_selected = true,
            updated_at = now()
        WHERE connection_id = $1
          AND account_id = $2
          AND status = 'active'
      `,
      values: [input.connectionId, candidateSelected],
    })
  }

  async listAccessibleCustomerAccounts(connectionId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-store-list",
      text: `
        SELECT *
        FROM salla_stores
        WHERE connection_id = $1
          AND status = 'active'
        ORDER BY is_selected DESC, updated_at DESC
      `,
      values: [connectionId],
    })

    return result.rows.map(mapSallaStore)
  }

  async selectCustomerAccount(connectionId: string, customerId: string) {
    return this.db.withTransaction(async () => {
      await this.db.query({
        name: "salla-store-select-clear",
        text: `
          UPDATE salla_stores
          SET is_selected = false,
              updated_at = now()
          WHERE connection_id = $1
        `,
        values: [connectionId],
      })

      const result = await this.db.query({
        name: "salla-store-select-set",
        text: `
          UPDATE salla_stores
          SET is_selected = true,
              updated_at = now()
          WHERE connection_id = $1
            AND account_id = $2
            AND status = 'active'
        `,
        values: [connectionId, customerId],
      })

      return result.rowCount > 0
    })
  }

  async findAccessibleCustomerAccount(connectionId: string, customerId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-store-find",
      text: `
        SELECT *
        FROM salla_stores
        WHERE connection_id = $1
          AND account_id = $2
          AND status = 'active'
        LIMIT 1
      `,
      values: [connectionId, customerId],
    })

    return result.rows[0] ? mapSallaStore(result.rows[0]) : null
  }

  async deleteConnectionCascade(connectionId: string) {
    await this.db.query({
      name: "salla-oauth-delete-outbox-events",
      text: `
        DELETE FROM outbox_events
        WHERE aggregate_type = 'salla_oauth_connection'
          AND aggregate_id = $1
      `,
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-oauth-delete-audit-logs",
      text: `
        DELETE FROM audit_logs
        WHERE entity_type = 'salla_oauth_connection'
          AND entity_id = $1
      `,
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-store-delete",
      text: "DELETE FROM salla_stores WHERE connection_id = $1",
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-sync-delete-records",
      text: "DELETE FROM salla_records WHERE connection_id = $1",
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-sync-delete-runs",
      text: "DELETE FROM salla_sync_runs WHERE connection_id = $1",
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-oauth-delete-events",
      text: "DELETE FROM salla_oauth_events WHERE connection_id = $1",
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-oauth-delete-states",
      text: "DELETE FROM salla_oauth_states WHERE connection_id = $1",
      values: [connectionId],
    })

    // A store installed from Salla's app market is recorded in salla_marketplace_installs, which
    // still points at this connection (claimed_connection_id) -- deleting the connection without
    // clearing that first is refused by the database (seen live on 29 December 2026: "حدث خطأ في
    // الخادم" on every delete of such a store). The install row is kept as the record of the
    // install; it is only detached. Same as zid-oauth/repository.ts.
    await this.db.query({
      name: "salla-marketplace-install-clear-claimed-connection",
      text: "UPDATE salla_marketplace_installs SET claimed_connection_id = NULL WHERE claimed_connection_id = $1",
      values: [connectionId],
    })

    await this.db.query({
      name: "salla-oauth-delete-connection",
      text: "DELETE FROM salla_oauth_connections WHERE id = $1",
      values: [connectionId],
    })
  }

  async getRawTokenMaterial(connectionId: string) {
    const result = await this.db.query<{
      encrypted_access_token: string | null
      encrypted_refresh_token: string | null
      token_expires_at: Date | string | null
    }>({
      name: "salla-oauth-token-material-find",
      text: `
        SELECT encrypted_access_token, encrypted_refresh_token, token_expires_at
        FROM salla_oauth_connections
        WHERE id = $1
          AND deleted_at IS NULL
        LIMIT 1
      `,
      values: [connectionId],
    })

    return result.rows[0]
      ? {
          encryptedAccessToken: result.rows[0].encrypted_access_token,
          encryptedRefreshToken: result.rows[0].encrypted_refresh_token,
          tokenExpiresAt: toIso(result.rows[0].token_expires_at),
        }
      : null
  }

  async updateTokenMaterial(input: {
    connectionId: string
    encryptedAccessToken: string
    encryptedRefreshToken: string
    tokenExpiresAt: string | null
    scopes: string[]
  }) {
    await this.db.query({
      name: "salla-oauth-token-material-update",
      text: `
        UPDATE salla_oauth_connections
        SET encrypted_access_token = $2,
            encrypted_refresh_token = $3,
            token_expires_at = $4,
            scopes = $5,
            status = 'connected',
            updated_at = now()
        WHERE id = $1
          AND deleted_at IS NULL
      `,
      values: [
        input.connectionId,
        input.encryptedAccessToken,
        input.encryptedRefreshToken,
        input.tokenExpiresAt,
        JSON.stringify(input.scopes),
      ],
    })
  }

  async setConnectionLifecycleStatus(input: {
    connectionId: string
    status: "connected" | "paused" | "disconnected"
    actorUserId: string
    occurredAt: string
  }) {
    await this.db.query({
      name: "salla-oauth-connection-lifecycle-update",
      text: `
        UPDATE salla_oauth_connections
        SET status = $2::varchar,
            last_connected_at = CASE WHEN $2::varchar = 'connected' THEN $3 ELSE last_connected_at END,
            last_disconnected_at = CASE
              WHEN $2::varchar = 'disconnected' THEN $3
              WHEN $2::varchar = 'connected' THEN NULL
              ELSE last_disconnected_at
            END,
            updated_by_user_id = $4,
            updated_at = $3
        WHERE id = $1
          AND deleted_at IS NULL
      `,
      values: [input.connectionId, input.status, input.occurredAt, input.actorUserId],
    })
  }

  async listConnectionIdsByWorkspace(
    workspaceId: string,
    status: "connected" | "paused"
  ): Promise<string[]> {
    const result = await this.db.query<{ id: string }>({
      name: "salla-oauth-connections-list-by-workspace",
      text: `
        SELECT id
        FROM salla_oauth_connections
        WHERE workspace_id = $1
          AND deleted_at IS NULL
          AND status = $2
      `,
      values: [workspaceId, status],
    })
    return result.rows.map((row) => row.id)
  }

  async listRecentOutboxEvents(connectionId: string, limit: number) {
    const result = await this.db.query<{
      id: string
      eventType: string
      occurredAt: Date | string
      metadata: Record<string, unknown>
      payload: Record<string, unknown>
    }>({
      name: "salla-oauth-outbox-recent-list",
      text: `
        SELECT
          id,
          event_type AS "eventType",
          occurred_at AS "occurredAt",
          metadata,
          payload
        FROM outbox_events
        WHERE aggregate_type = 'salla_oauth_connection'
          AND aggregate_id = $1
        ORDER BY occurred_at DESC, created_at DESC
        LIMIT $2
      `,
      values: [connectionId, Math.max(1, Math.min(limit, 100))],
    })

    return result.rows.map((row) => ({
      id: String(row.id),
      eventType: String(row.eventType),
      occurredAt: toIso(row.occurredAt) ?? new Date().toISOString(),
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      payload: (row.payload as Record<string, unknown>) ?? {},
    }))
  }

  // Used only by the marketplace-install claim flow -- the admin-initiated connect flow always
  // requires a pre-existing project (resolveProject throws PROJECT_NOT_FOUND on none), but a
  // merchant claiming an App Store install cold (no connect-intent, no prior MADAR usage of
  // Salla) shouldn't be blocked on creating one manually. Mirrors Zid's own
  // resolveOrCreateDefaultProject exactly -- falls back to inserting a minimal row (everything
  // but id/organization_id/workspace_id/owner_user_id/name has a table default).
  async resolveOrCreateDefaultProject(
    organizationId: string,
    workspaceId: string | null,
    actorUserId: string
  ) {
    const existing = await this.db.query<{ id: string; workspace_id: string | null }>({
      name: "salla-oauth-resolve-or-create-project-select",
      text: `
          SELECT p.id, p.workspace_id
          FROM projects p
          WHERE p.organization_id = $1
            AND p.deleted_at IS NULL
            AND p.status = 'active'
            AND ($2::uuid IS NULL OR p.workspace_id = $2::uuid)
          ORDER BY p.created_at DESC
          LIMIT 1
        `,
      values: [organizationId, workspaceId],
    })

    const row = existing.rows[0]
    if (row) {
      return { projectId: String(row.id), workspaceId: (row.workspace_id as string | null) ?? null }
    }

    const projectId = randomUUID()
    await this.db.query({
      name: "salla-oauth-resolve-or-create-project-insert",
      text: `
        INSERT INTO projects (id, organization_id, workspace_id, owner_user_id, name)
        VALUES ($1, $2, $3, $4, $5)
      `,
      values: [projectId, organizationId, workspaceId, actorUserId, "Salla Store"],
    })

    return { projectId, workspaceId }
  }

  async saveMarketplaceInstall(input: {
    id: string
    claimTokenHash: string
    sallaStoreExternalId: string
    sallaStoreName: string | null
    sallaStoreDomain: string | null
    sallaStoreCurrency: string | null
    encryptedAccessToken: string
    encryptedRefreshToken: string
    scopes: string[]
    tokenExpiresAt: string | null
    rawWebhookPayload: unknown
    expiresAt: string
  }) {
    await this.db.query({
      name: "salla-marketplace-install-insert",
      text: `
        INSERT INTO salla_marketplace_installs (
          id, claim_token_hash, status, salla_store_external_id, salla_store_name,
          salla_store_domain, salla_store_currency, encrypted_access_token,
          encrypted_refresh_token, scopes, token_expires_at, raw_webhook_payload, expires_at
        ) VALUES ($1,$2,'unclaimed',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      `,
      values: [
        input.id,
        input.claimTokenHash,
        input.sallaStoreExternalId,
        input.sallaStoreName,
        input.sallaStoreDomain,
        input.sallaStoreCurrency,
        input.encryptedAccessToken,
        input.encryptedRefreshToken,
        JSON.stringify(input.scopes),
        input.tokenExpiresAt,
        JSON.stringify(input.rawWebhookPayload),
        input.expiresAt,
      ],
    })
  }

  async findPendingInstallByTokenHash(tokenHash: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-marketplace-install-find",
      text: "SELECT * FROM salla_marketplace_installs WHERE claim_token_hash = $1 LIMIT 1",
      values: [tokenHash],
    })
    return result.rows[0] ?? null
  }

  async findPendingInstallById(installId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-marketplace-install-find-by-id",
      text: "SELECT * FROM salla_marketplace_installs WHERE id = $1 LIMIT 1",
      values: [installId],
    })
    return result.rows[0] ?? null
  }

  // Scoped to "created after this connect-intent started, still unclaimed, not expired" --
  // the narrowest window that could plausibly be the install this specific org/user just
  // triggered. getConnectIntentStatus only ever acts on this when the result is a single row;
  // more than one is treated as ambiguous and never guessed at.
  async findUnclaimedInstallsCreatedAfter(sinceIso: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-marketplace-install-find-unclaimed-since",
      text: `
        SELECT *
        FROM salla_marketplace_installs
        WHERE status = 'unclaimed'
          AND created_at >= $1::timestamptz
          AND expires_at > now()
        ORDER BY created_at ASC
      `,
      values: [sinceIso],
    })
    return result.rows
  }

  // One atomic UPDATE -- replaces the install's claim_token_hash with a freshly generated one
  // (the original, generated inside handleAppStoreInstall, was never persisted in plaintext
  // anywhere), only while still unclaimed, so a lost race against a concurrent claim is simply
  // reflected in the returned row's status rather than silently overwriting a token the real
  // claim flow is mid-use with.
  async issueClaimTokenForInstall(installId: string, newClaimTokenHash: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-marketplace-install-issue-claim-token",
      text: `
        UPDATE salla_marketplace_installs
        SET claim_token_hash = $2, updated_at = now()
        WHERE id = $1 AND status = 'unclaimed'
        RETURNING *
      `,
      values: [installId, newClaimTokenHash],
    })
    if (!result.rows[0]) {
      throw new Error("SALLA_MARKETPLACE_INSTALL_ALREADY_CLAIMED")
    }
    return result.rows[0]
  }

  // Same single-use CAS pattern as Zid's claimInstallRow -- one atomic UPDATE rather than a
  // separate consume-then-update, so a lost race against a concurrent claim is a clean no-op
  // the caller must check (false), not a silent double-process.
  async claimInstallRow(input: {
    installId: string
    claimedByUserId: string
    claimedOrganizationId: string
    claimedWorkspaceId: string | null
    claimedProjectId: string
    claimedConnectionId: string
    now: string
  }) {
    const result = await this.db.query({
      name: "salla-marketplace-install-claim",
      text: `
        UPDATE salla_marketplace_installs
        SET status = 'claimed',
            claimed_at = $2,
            claimed_by_user_id = $3,
            claimed_organization_id = $4,
            claimed_workspace_id = $5,
            claimed_project_id = $6,
            claimed_connection_id = $7,
            updated_at = $2
        WHERE id = $1
          AND status = 'unclaimed'
          AND expires_at > $2::timestamptz
      `,
      values: [
        input.installId,
        input.now,
        input.claimedByUserId,
        input.claimedOrganizationId,
        input.claimedWorkspaceId,
        input.claimedProjectId,
        input.claimedConnectionId,
      ],
    })

    return result.rowCount > 0
  }

  async saveConnectIntent(input: {
    id: string
    organizationId: string
    workspaceId: string | null
    userId: string
    expiresAt: string
  }) {
    await this.db.query({
      name: "salla-connect-intent-insert",
      text: `
        INSERT INTO salla_connect_intents (id, organization_id, workspace_id, user_id, expires_at)
        VALUES ($1,$2,$3,$4,$5)
      `,
      values: [input.id, input.organizationId, input.workspaceId, input.userId, input.expiresAt],
    })
  }

  async findConnectIntentById(intentId: string) {
    const result = await this.db.query<Record<string, unknown>>({
      name: "salla-connect-intent-find",
      text: "SELECT * FROM salla_connect_intents WHERE id = $1 LIMIT 1",
      values: [intentId],
    })
    return result.rows[0] ?? null
  }

  async markConnectIntentResolved(intentId: string, installId: string, claimToken: string) {
    await this.db.query({
      name: "salla-connect-intent-resolve",
      text: `
        UPDATE salla_connect_intents
        SET resolved_install_id = $2, resolved_claim_token = $3
        WHERE id = $1
      `,
      values: [intentId, installId, claimToken],
    })
  }
}
