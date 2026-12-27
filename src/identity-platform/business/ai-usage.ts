import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { AI_PACK_CONVERSATIONS } from "../subscriptions/addons"
import { loadOrganizationEntitlements } from "../subscriptions/entitlements"

// Madar Business: how much of the AI a company used this month (migration 250).
//
// Every reply the AI writes is written down with its tokens and its conversation. A package
// answers so many conversations a month (its aiConversations; none set means no limit): a
// conversation counts once in the month, however many replies it takes. When the month's
// conversations are used up the AI stops starting new ones -- the ones it already answers
// this month go on -- and the team answers by hand, until the next month or until a pack of
// more conversations is bought for this month.
//
// A month is the calendar month on Riyadh's clock (a fixed three hours ahead of UTC).

type Row = Record<string, unknown>

const RIYADH_OFFSET_MS = 3 * 60 * 60_000
export const monthOf = (at: Date) =>
  new Date(at.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 7)
// The first instant of that month, as UTC.
const monthStart = (month: string) =>
  new Date(new Date(`${month}-01T00:00:00.000Z`).getTime() - RIYADH_OFFSET_MS)

export interface AiTokens {
  model: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface AiAllowance {
  month: string
  // Conversations the AI answered this month.
  used: number
  // What the package answers in a month (null: no limit), and what packs added for this month.
  included: number | null
  packs: number
  // included + packs (null: no limit).
  limit: number | null
  reached: boolean
}

// More AI conversations for the running month, bought or given.
export async function addAiPack(
  db: PostgresDatabase,
  organizationId: string,
  source: "payment" | "grant",
  now = new Date()
): Promise<void> {
  await db.query(
    `INSERT INTO biz_ai_packs (id, organization_id, month, conversations, source, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), organizationId, monthOf(now), AI_PACK_CONVERSATIONS, source, now]
  )
}

export class BusinessAiUsageService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  // The conversations the AI answered this month.
  private async answered(organizationId: string, month: string): Promise<Set<string>> {
    const rows = await this.db.query<Row>(
      `SELECT conversation_id FROM biz_ai_usage
        WHERE organization_id = $1 AND created_at >= $2`,
      [organizationId, monthStart(month)]
    )
    return new Set(rows.rows.map((row) => String(row.conversation_id)))
  }

  async allowance(organizationId: string): Promise<AiAllowance> {
    const month = monthOf(this.now())
    const [answered, packs, entitlements] = await Promise.all([
      this.answered(organizationId, month),
      this.db.query<Row>(
        `SELECT conversations FROM biz_ai_packs WHERE organization_id = $1 AND month = $2`,
        [organizationId, month]
      ),
      loadOrganizationEntitlements(this.db, organizationId),
    ])
    const included = entitlements.aiConversations
    const added = packs.rows.reduce((sum, row) => sum + Number(row.conversations ?? 0), 0)
    const limit = included === null ? null : included + added
    return {
      month,
      used: answered.size,
      included,
      packs: added,
      limit,
      reached: limit !== null && answered.size >= limit,
    }
  }

  // Whether the AI may answer in this conversation now: there is room this month, or this
  // conversation is one of the month's already.
  async canAnswer(organizationId: string, conversationId: string): Promise<boolean> {
    const allowance = await this.allowance(organizationId)
    if (!allowance.reached) return true
    return (await this.answered(organizationId, allowance.month)).has(conversationId)
  }

  // One reply the AI wrote, with what it cost in tokens.
  async record(
    organizationId: string,
    conversationId: string,
    kind: "reply" | "flow",
    tokens: AiTokens | null
  ): Promise<void> {
    await this.db
      .query(
        `INSERT INTO biz_ai_usage (id, organization_id, conversation_id, kind, model,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          randomUUID(),
          organizationId,
          conversationId,
          kind,
          tokens?.model ?? null,
          tokens?.inputTokens ?? 0,
          tokens?.outputTokens ?? 0,
          tokens?.cacheReadTokens ?? 0,
          tokens?.cacheWriteTokens ?? 0,
          this.now(),
        ]
      )
      .catch((error: unknown) => console.error("business.ai_usage_record_failed", error))
  }
}
