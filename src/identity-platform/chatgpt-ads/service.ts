import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { IntegrationProviderError } from "../integrations/provider-error"
import type {
  IntegrationProviderRecordQuery,
  IntegrationProviderSyncInput,
} from "../integrations/provider-contracts"
import { createDefaultProject } from "../shared/default-project"
import { ChatGptAdsApi, ChatGptAdsApiError, type ChatGptAdsLevel, insightDay } from "./api"

// ChatGPT Ads: one connection per project, made from an API key pasted from ChatGPT Ads Manager
// (no OAuth -- OpenAI's Ads API takes a key that belongs to one ad account). The key is checked
// against OpenAI before it is kept, encrypted like every other connector's token. A sync pulls
// the campaigns, ad groups and ads and their daily numbers into chatgpt_ads_records.

type Row = Record<string, unknown>

export interface ChatGptAdsConnectionRow {
  id: string
  organizationId: string
  workspaceId: string | null
  projectId: string
  accountId: string
  accountName: string | null
  currencyCode: string | null
  timeZone: string | null
  status: string
  lastConnectedAt: string | null
}

const SOURCE = "chatgpt_ads"

const iso = (value: unknown) =>
  value === null || value === undefined ? null : new Date(value as string).toISOString()

function toConnection(row: Row): ChatGptAdsConnectionRow {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    workspaceId: (row.workspace_id as string | null) ?? null,
    projectId: String(row.project_id),
    accountId: String(row.account_id),
    accountName: (row.account_name as string | null) ?? null,
    currencyCode: (row.currency_code as string | null) ?? null,
    timeZone: (row.time_zone as string | null) ?? null,
    status: String(row.status),
    lastConnectedAt: iso(row.last_connected_at),
  }
}

function encryptionKey(): Buffer {
  const raw = (
    process.env.IDENTITY_PLATFORM_CHATGPT_ADS_KEY_ENCRYPTION_KEY ??
    process.env.IDENTITY_PLATFORM_TOKEN_HASH_SECRET ??
    ""
  ).trim()
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex")
  const decoded = Buffer.from(raw, "base64")
  if (decoded.length === 32) return decoded
  if (raw.length === 32) return Buffer.from(raw, "utf8")
  throw new IntegrationProviderError(
    "ChatGPT Ads is not configured.",
    "CHATGPT_ADS_CONFIGURATION_ERROR",
    false,
    503
  )
}

function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv)
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`
}

function decrypt(value: string): string {
  const [version, iv, tag, data] = value.split(":")
  if (version !== "v1" || !iv || !tag || !data) {
    throw new IntegrationProviderError(
      "Stored key unreadable.",
      "CHATGPT_ADS_KEY_UNREADABLE",
      false,
      500
    )
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"))
  decipher.setAuthTag(Buffer.from(tag, "base64"))
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
    "utf8"
  )
}

function assertCanManage(actor: AuthenticatedActor) {
  if (!actor.roles.includes("owner") && !actor.roles.includes("admin")) {
    throw new IntegrationProviderError("Forbidden.", "CHATGPT_ADS_FORBIDDEN", false, 403)
  }
}

const notFound = () =>
  new IntegrationProviderError(
    "ChatGPT Ads connection not found.",
    "CHATGPT_ADS_CONNECTION_NOT_FOUND",
    false,
    404
  )

// Days between two dates, inclusive, in windows of at most `size` days (OpenAI reports the most
// recent 365 days).
function windows(start: string, end: string, size = 31): Array<{ since: string; until: string }> {
  const out: Array<{ since: string; until: string }> = []
  const day = 86_400_000
  const last = Date.parse(`${end}T00:00:00Z`)
  for (let from = Date.parse(`${start}T00:00:00Z`); from <= last; from += size * day) {
    const to = Math.min(from + (size - 1) * day, last)
    out.push({
      since: new Date(from).toISOString().slice(0, 10),
      until: new Date(to).toISOString().slice(0, 10),
    })
  }
  return out
}

const INSIGHT_TYPE: Record<ChatGptAdsLevel, string> = {
  campaign: "campaign_insights",
  ad_group: "ad_group_insights",
  ad: "ad_insights",
}
const ID_FIELD: Record<ChatGptAdsLevel, string> = {
  campaign: "campaign_id",
  ad_group: "ad_group_id",
  ad: "ad_id",
}

export class ChatGptAdsService {
  constructor(
    private readonly db: PostgresDatabase,
    readonly api: ChatGptAdsApi = new ChatGptAdsApi()
  ) {}

  // ---- Connection ----

  private async resolveProject(
    actor: AuthenticatedActor,
    projectId: string | null,
    create: boolean
  ) {
    const result = await this.db.query<Row>(
      `SELECT p.id, p.workspace_id FROM projects p
        WHERE p.organization_id = $1 AND p.deleted_at IS NULL AND p.status = 'active'
          AND ($2::uuid IS NULL OR p.workspace_id = $2::uuid)
          AND ($3::uuid IS NULL OR p.id = $3::uuid)
        ORDER BY p.created_at DESC LIMIT 1`,
      [actor.organizationId, actor.workspaceId ?? null, projectId]
    )
    const row = result.rows[0]
    if (row) {
      return { projectId: String(row.id), workspaceId: (row.workspace_id as string | null) ?? null }
    }
    if (create && !projectId) {
      return createDefaultProject(this.db, {
        organizationId: actor.organizationId,
        workspaceId: actor.workspaceId ?? null,
        ownerUserId: actor.userId,
      })
    }
    return null
  }

  async findConnectionById(connectionId: string): Promise<ChatGptAdsConnectionRow | null> {
    const result = await this.db.query<Row>(
      `SELECT * FROM chatgpt_ads_connections WHERE id = $1 AND deleted_at IS NULL`,
      [connectionId]
    )
    return result.rows[0] ? toConnection(result.rows[0]) : null
  }

  async ownedConnection(actor: AuthenticatedActor, connectionId: string) {
    const connection = await this.findConnectionById(connectionId)
    if (
      !connection ||
      connection.organizationId !== actor.organizationId ||
      (actor.workspaceId && connection.workspaceId !== actor.workspaceId)
    ) {
      throw notFound()
    }
    return connection
  }

  // Connects the ad account a pasted key belongs to. The key is tried on OpenAI first, so a wrong
  // or read-only-for-another-account key is refused before anything is kept.
  async connectDirect(
    actor: AuthenticatedActor,
    input: { projectId?: string | null; connectionName?: string | null; accessToken: string }
  ) {
    assertCanManage(actor)
    const apiKey = input.accessToken.trim()
    if (apiKey.length < 10) {
      throw new IntegrationProviderError(
        "Paste the API key.",
        "CHATGPT_ADS_KEY_MISSING",
        false,
        400
      )
    }
    let account
    try {
      account = await this.api.getAdAccount(apiKey)
    } catch (error) {
      if (error instanceof ChatGptAdsApiError && (error.status === 401 || error.status === 403)) {
        throw new IntegrationProviderError(
          "OpenAI did not accept this key.",
          "CHATGPT_ADS_KEY_INVALID",
          false,
          400
        )
      }
      throw new IntegrationProviderError(
        "OpenAI could not be reached to check the key.",
        "CHATGPT_ADS_UNREACHABLE",
        true,
        502
      )
    }
    if (!account.id) {
      throw new IntegrationProviderError(
        "OpenAI did not accept this key.",
        "CHATGPT_ADS_KEY_INVALID",
        false,
        400
      )
    }
    const project = await this.resolveProject(actor, input.projectId ?? null, true)
    if (!project) throw notFound()

    const existing = await this.db.query<Row>(
      `SELECT id FROM chatgpt_ads_connections WHERE project_id = $1 AND deleted_at IS NULL`,
      [project.projectId]
    )
    const id = existing.rows[0] ? String(existing.rows[0].id) : randomUUID()
    const values = [
      id,
      actor.organizationId,
      project.workspaceId,
      project.projectId,
      account.id,
      account.name,
      account.currencyCode,
      account.timeZone,
      encrypt(apiKey),
      input.connectionName?.trim() || null,
      actor.userId,
    ]
    if (existing.rows[0]) {
      await this.db.query(
        `UPDATE chatgpt_ads_connections
            SET account_id = $5, account_name = $6, currency_code = $7, time_zone = $8,
                encrypted_api_key = $9, connection_name = COALESCE($10, connection_name),
                status = 'connected', last_connected_at = now(), updated_by_user_id = $11,
                updated_at = now()
          WHERE id = $1 AND organization_id = $2 AND workspace_id IS NOT DISTINCT FROM $3
            AND project_id = $4`,
        values
      )
    } else {
      await this.db.query(
        `INSERT INTO chatgpt_ads_connections
           (id, organization_id, workspace_id, project_id, account_id, account_name, currency_code,
            time_zone, encrypted_api_key, connection_name, status, last_connected_at,
            created_by_user_id, updated_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'connected', now(), $11, $11)`,
        values
      )
    }
    return this.connectionView((await this.findConnectionById(id)) as ChatGptAdsConnectionRow)
  }

  private connectionView(connection: ChatGptAdsConnectionRow) {
    return {
      id: connection.id,
      status: connection.status,
      providerAccountId: connection.accountId,
      providerAccountName: connection.accountName,
      providerAccountEmail: null,
      connectedAt: connection.lastConnectedAt,
      customerAccounts:
        connection.status === "connected"
          ? [
              {
                customerId: connection.accountId,
                displayName: connection.accountName ?? connection.accountId,
                isSelected: true,
              },
            ]
          : [],
    }
  }

  async getActiveConnection(actor: AuthenticatedActor) {
    const project = await this.resolveProject(actor, null, false)
    if (!project) return { connection: null }
    const result = await this.db.query<Row>(
      `SELECT * FROM chatgpt_ads_connections
        WHERE organization_id = $1 AND project_id = $2 AND deleted_at IS NULL`,
      [actor.organizationId, project.projectId]
    )
    return { connection: result.rows[0] ? this.connectionView(toConnection(result.rows[0])) : null }
  }

  async resolveApiKey(connectionId: string): Promise<string> {
    const result = await this.db.query<Row>(
      `SELECT encrypted_api_key FROM chatgpt_ads_connections WHERE id = $1 AND deleted_at IS NULL`,
      [connectionId]
    )
    const stored = result.rows[0]?.encrypted_api_key
    if (typeof stored !== "string") throw notFound()
    return decrypt(stored)
  }

  // The token-access shape the campaign controls use (control-service TokenAccess).
  resolveAccessToken(connectionId: string) {
    return this.resolveApiKey(connectionId)
  }

  private async setLifecycle(
    actor: AuthenticatedActor,
    connectionId: string,
    status: "connected" | "paused" | "disconnected"
  ) {
    assertCanManage(actor)
    await this.ownedConnection(actor, connectionId)
    await this.db.query(
      `UPDATE chatgpt_ads_connections
          SET status = $2, updated_at = now(), updated_by_user_id = $3,
              last_disconnected_at = CASE WHEN $4 THEN now() ELSE last_disconnected_at END
        WHERE id = $1`,
      [connectionId, status, actor.userId, status === "disconnected"]
    )
    return this.connectionView(
      (await this.findConnectionById(connectionId)) as ChatGptAdsConnectionRow
    )
  }

  pause(actor: AuthenticatedActor, connectionId: string) {
    return this.setLifecycle(actor, connectionId, "paused")
  }

  resume(actor: AuthenticatedActor, connectionId: string) {
    return this.setLifecycle(actor, connectionId, "connected")
  }

  disconnect(actor: AuthenticatedActor, connectionId: string) {
    return this.setLifecycle(actor, connectionId, "disconnected")
  }

  async pauseAllForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    assertCanManage(actor)
    await this.db.query(
      `UPDATE chatgpt_ads_connections SET status = 'paused', updated_at = now()
        WHERE organization_id = $1 AND workspace_id = $2 AND status = 'connected'
          AND deleted_at IS NULL`,
      [actor.organizationId, workspaceId]
    )
  }

  async resumeAllForWorkspace(actor: AuthenticatedActor, workspaceId: string) {
    assertCanManage(actor)
    await this.db.query(
      `UPDATE chatgpt_ads_connections SET status = 'connected', updated_at = now()
        WHERE organization_id = $1 AND workspace_id = $2 AND status = 'paused'
          AND deleted_at IS NULL`,
      [actor.organizationId, workspaceId]
    )
  }

  // Removes the connection and everything synced through it.
  async deleteConnection(actor: AuthenticatedActor, connectionId: string) {
    assertCanManage(actor)
    await this.ownedConnection(actor, connectionId)
    await this.db.withTransaction(async () => {
      await this.db.query(`DELETE FROM chatgpt_ads_records WHERE connection_id = $1`, [
        connectionId,
      ])
      await this.db.query(`DELETE FROM chatgpt_ads_sync_runs WHERE connection_id = $1`, [
        connectionId,
      ])
      await this.db.query(`DELETE FROM chatgpt_ads_connections WHERE id = $1`, [connectionId])
    })
    return { deleted: true }
  }

  accountsOf(connection: ChatGptAdsConnectionRow) {
    return [
      {
        customerId: connection.accountId,
        displayName: connection.accountName ?? connection.accountId,
        isSelected: true,
      },
    ]
  }

  // ---- Sync ----

  async sync(actor: AuthenticatedActor, input: IntegrationProviderSyncInput) {
    assertCanManage(actor)
    const connection = await this.ownedConnection(actor, input.connectionId)
    if (connection.status !== "connected") {
      throw new IntegrationProviderError(
        "ChatGPT Ads connection is not connected.",
        "CHATGPT_ADS_CONNECTION_NOT_READY",
        false,
        409
      )
    }
    if (input.customerId !== connection.accountId) {
      throw new IntegrationProviderError(
        "That ad account is not this connection's.",
        "CHATGPT_ADS_INVALID_ACCOUNT",
        false,
        400
      )
    }

    // The same request twice is the same run.
    const previous = await this.db.query<Row>(
      `SELECT * FROM chatgpt_ads_sync_runs WHERE connection_id = $1 AND idempotency_key = $2`,
      [connection.id, input.idempotencyKey]
    )
    if (previous.rows[0] && previous.rows[0].status !== "failed") return mapRun(previous.rows[0])

    const runId = previous.rows[0] ? String(previous.rows[0].id) : randomUUID()
    if (previous.rows[0]) {
      await this.db.query(
        `UPDATE chatgpt_ads_sync_runs SET status = 'running', started_at = now(),
                error_code = NULL, error_message = NULL, updated_at = now() WHERE id = $1`,
        [runId]
      )
    } else {
      await this.db.query(
        `INSERT INTO chatgpt_ads_sync_runs
           (id, connection_id, organization_id, workspace_id, project_id, customer_id, date_start,
            date_end, idempotency_key, status, started_at, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'running', now(), $10)`,
        [
          runId,
          connection.id,
          connection.organizationId,
          connection.workspaceId,
          connection.projectId,
          connection.accountId,
          input.startDate,
          input.endDate,
          input.idempotencyKey,
          actor.userId,
        ]
      )
    }

    try {
      const apiKey = await this.resolveApiKey(connection.id)
      const [campaigns, adGroups, ads] = await Promise.all([
        this.api.listAll(apiKey, "/campaigns"),
        this.api.listAll(apiKey, "/ad_groups"),
        this.api.listAll(apiKey, "/ads"),
      ])
      const insights: Array<{ level: ChatGptAdsLevel; rows: Row[] }> = []
      for (const level of ["campaign", "ad_group", "ad"] as const) {
        const rows: Row[] = []
        for (const range of windows(input.startDate, input.endDate)) {
          rows.push(
            ...(await this.api.dailyInsights(apiKey, {
              level,
              since: range.since,
              until: range.until,
              timeZone: connection.timeZone,
            }))
          )
        }
        insights.push({ level, rows })
      }

      const records: Array<{ type: string; id: string; day: string | null; payload: Row }> = [
        ...campaigns.map((item) => ({
          type: "campaigns",
          id: String(item.id),
          day: null,
          payload: item,
        })),
        ...adGroups.map((item) => ({
          type: "ad_groups",
          id: String(item.id),
          day: null,
          payload: item,
        })),
        ...ads.map((item) => ({ type: "ads", id: String(item.id), day: null, payload: item })),
      ]
      for (const { level, rows } of insights) {
        for (const row of rows) {
          const day = insightDay(row)
          const entity = row[ID_FIELD[level]]
          if (!day || (typeof entity !== "string" && typeof entity !== "number")) continue
          records.push({ type: INSIGHT_TYPE[level], id: `${entity}:${day}`, day, payload: row })
        }
      }
      for (const record of records) {
        await this.db.query(
          `INSERT INTO chatgpt_ads_records
             (id, connection_id, customer_id, entity_type, entity_id, record_date, payload)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (connection_id, entity_type, entity_id)
           DO UPDATE SET payload = EXCLUDED.payload, record_date = EXCLUDED.record_date,
                         updated_at = now()`,
          [
            randomUUID(),
            connection.id,
            connection.accountId,
            record.type,
            record.id,
            record.day,
            JSON.stringify(record.payload),
          ]
        )
      }
      const metrics = {
        campaigns: campaigns.length,
        adGroups: adGroups.length,
        ads: ads.length,
        insights: records.length - campaigns.length - adGroups.length - ads.length,
        totalRecords: records.length,
      }
      await this.db.query(
        `UPDATE chatgpt_ads_sync_runs SET status = 'completed', completed_at = now(),
                metrics = $2::jsonb, updated_at = now() WHERE id = $1`,
        [runId, JSON.stringify(metrics)]
      )
    } catch (error) {
      const code =
        error instanceof IntegrationProviderError
          ? error.code
          : error instanceof ChatGptAdsApiError && (error.status === 401 || error.status === 403)
            ? "CHATGPT_ADS_KEY_INVALID"
            : "CHATGPT_ADS_SYNC_FAILED"
      await this.db.query(
        `UPDATE chatgpt_ads_sync_runs SET status = 'failed', error_code = $2, error_message = $3,
                completed_at = now(), updated_at = now() WHERE id = $1`,
        [runId, code, error instanceof Error ? error.message.slice(0, 1000) : "Sync failed."]
      )
      throw error instanceof IntegrationProviderError
        ? error
        : new IntegrationProviderError(
            error instanceof Error ? error.message : "ChatGPT Ads sync failed.",
            code,
            code === "CHATGPT_ADS_SYNC_FAILED",
            502
          )
    }
    const done = await this.db.query<Row>(`SELECT * FROM chatgpt_ads_sync_runs WHERE id = $1`, [
      runId,
    ])
    return mapRun(done.rows[0])
  }

  async listRecords(actor: AuthenticatedActor, query: IntegrationProviderRecordQuery) {
    const connection = await this.ownedConnection(actor, query.connectionId)
    if (query.customerId !== connection.accountId) return []
    const pageSize = Math.max(1, Math.min(query.pageSize ?? 100, 1000))
    const result = await this.db.query<Row>(
      `SELECT * FROM chatgpt_ads_records
        WHERE connection_id = $1 AND customer_id = $2
          AND ($3::varchar IS NULL OR entity_type = $3)
          AND ($4::date IS NULL OR record_date >= $4::date)
          AND ($5::date IS NULL OR record_date <= $5::date)
        ORDER BY record_date DESC, updated_at DESC
        LIMIT $6`,
      [
        connection.id,
        connection.accountId,
        query.entityType ?? null,
        query.startDate ?? null,
        query.endDate ?? null,
        pageSize,
      ]
    )
    return result.rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type),
      customerId: String(row.customer_id),
      entityId: String(row.entity_id),
      recordDate: row.record_date ? String(row.record_date) : null,
      payload: (row.payload as Row) ?? {},
      updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
    }))
  }
}

function mapRun(row: Row) {
  return {
    id: String(row.id),
    connectionId: String(row.connection_id),
    organizationId: String(row.organization_id),
    workspaceId: (row.workspace_id as string | null) ?? null,
    projectId: String(row.project_id),
    customerId: String(row.customer_id),
    dateStart: String(row.date_start),
    dateEnd: String(row.date_end),
    idempotencyKey: String(row.idempotency_key),
    status: String(row.status),
    metrics: (row.metrics as Record<string, number>) ?? {},
    errorCode: (row.error_code as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    startedAt: iso(row.started_at),
    completedAt: iso(row.completed_at),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date().toISOString(),
  }
}

export const CHATGPT_ADS_SOURCE = SOURCE
