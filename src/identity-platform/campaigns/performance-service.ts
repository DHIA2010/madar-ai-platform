import {
  googleDisplayStatus,
  metaDisplayStatus,
  snapchatDisplayStatus,
  tiktokDisplayStatus,
} from "./delivery-status"
import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { convertToOrgCurrency, type SupportedOrgCurrency } from "../shared/currency"

// One shared row shape every platform/level normalizes into -- see the Campaigns dashboard
// plan's "Phase 0: Contract freeze". Every metric field is always present, 0 (not null) when
// a platform/level has no data for it, matching how the frontend already always renders a
// number in these columns.
export type CampaignPerformancePlatform =
  | "Google Search"
  | "Google Display"
  | "YouTube"
  | "Meta"
  | "TikTok"
  | "Snapchat"
  | "ChatGPT"
export type CampaignPerformanceLevel = "campaign" | "adGroup" | "ad" | "keyword"

export interface CampaignPerformanceRow {
  id: string
  parentId: string | null
  platform: CampaignPerformancePlatform
  level: CampaignPerformanceLevel
  name: string
  status: string
  objective: string | null
  activityDate: string | null
  // Native currency of this row's ad account, from the platform's own *_accounts table -- null
  // when not yet captured. Only real per-row currency data ever lands here, never a guess.
  currency: string | null
  spend: number
  revenue: number
  roas: number
  clicks: number
  conversions: number
  conversionRate: number
  ctr: number
  cpc: number
  cpa: number
  impressions: number
  cost: number
  qualityScore: number
  impressionShare: number
  searchTopImpressionRate: number
  cpm: number
  viewableImpressions: number
  viewability: number
  views: number
  viewRate: number
  watchTime: number
  averageViewDuration: number
  view25: number
  view50: number
  view75: number
  view100Completion: number
  reach: number
  frequency: number
  videoPlays: number
  threeSecondViews: number
  thruPlays: number
  addToCart: number
  checkoutStarted: number
  purchases: number
  purchaseValue: number
  // Visits to the landing page as the platform's own pixel counted them. Only filled where the
  // platform reports it per ad (Snapchat today); absent means "not known", not zero.
  pageViews?: number
  // What the campaign or ad set may spend per day, in the row's currency; null or absent when
  // the platform row carries no daily budget.
  dailyBudget?: number | null
  // Whether the row can be switched or deleted from Madar. Only said where it depends on the
  // connection (Meta: true once the permission to manage ads was granted); for the other
  // platforms the screen knows from the platform alone.
  manageable?: boolean
}

export interface OtherCurrencyTotal {
  currency: string
  spend: number
  revenue: number
}

export interface CampaignPerformancePlatformRow extends CampaignPerformanceRow {
  activeCampaigns: number
  // Amounts from rows in a currency other than the target org currency and other than USD/SAR
  // (the only real fixed rate available) -- shown separately, unconverted, never fabricated.
  otherCurrencies: OtherCurrencyTotal[]
}

export interface CampaignPerformanceSummary {
  impressions: number
  impressionsChangePct: number | null
  clicks: number
  clicksChangePct: number | null
  ctr: number
  ctrChangePct: number | null
  cpc: number
  cpcChangePct: number | null
  spend: number
  spendChangePct: number | null
  revenue: number
  revenueChangePct: number | null
  roas: number
  roasChangePct: number | null
  conversions: number
  conversionsChangePct: number | null
  cpa: number
  cpaChangePct: number | null
  conversionRate: number
  conversionRateChangePct: number | null
  activeCampaigns: number
  activeCampaignsChangePct: number | null
}

export interface CampaignPerformanceQuery {
  startDate?: string
  endDate?: string
  platform?: CampaignPerformancePlatform
  status?: string
  objective?: string
  search?: string
}

export interface CampaignPerformancePage {
  items: CampaignPerformanceRow[]
  pagination: { page: number; pageSize: number; total: number }
}

// Same "sum current + previous mirrored period, compute % change" pattern as
// OrdersAggregationService.computeChangePct/buildSummary.
function computeChangePct(current: number, previous: number): number | null {
  if (previous === 0) {
    return null
  }
  return Math.round(((current - previous) / previous) * 1000) / 10
}

function zeroRow(input: {
  id: string
  parentId: string | null
  platform: CampaignPerformancePlatform
  level: CampaignPerformanceLevel
  name: string
  status: string
  objective: string | null
  activityDate: string | null
  currency?: string | null
}): CampaignPerformanceRow {
  return {
    currency: null,
    ...input,
    spend: 0,
    revenue: 0,
    roas: 0,
    clicks: 0,
    conversions: 0,
    conversionRate: 0,
    ctr: 0,
    cpc: 0,
    cpa: 0,
    impressions: 0,
    cost: 0,
    qualityScore: 0,
    impressionShare: 0,
    searchTopImpressionRate: 0,
    cpm: 0,
    viewableImpressions: 0,
    viewability: 0,
    views: 0,
    viewRate: 0,
    watchTime: 0,
    averageViewDuration: 0,
    view25: 0,
    view50: 0,
    view75: 0,
    view100Completion: 0,
    reach: 0,
    frequency: 0,
    videoPlays: 0,
    threeSecondViews: 0,
    thruPlays: 0,
    addToCart: 0,
    checkoutStarted: 0,
    purchases: 0,
    purchaseValue: 0,
  }
}

// Fills in the derived ratio fields (roas/cpa/conversionRate/cpc) that every platform computes
// the same way once spend/revenue/clicks/conversions are known -- avoids repeating this math in
// every per-platform fetch function.
function finalizeRow(row: CampaignPerformanceRow): CampaignPerformanceRow {
  return {
    ...row,
    roas: row.spend > 0 ? Number((row.revenue / row.spend).toFixed(2)) : 0,
    cpa: row.conversions > 0 ? Number((row.spend / row.conversions).toFixed(2)) : 0,
    cpc: row.clicks > 0 ? Number((row.spend / row.clicks).toFixed(2)) : 0,
    conversionRate: row.clicks > 0 ? Number(((row.conversions / row.clicks) * 100).toFixed(2)) : 0,
    ctr: row.impressions > 0 ? Number(((row.clicks / row.impressions) * 100).toFixed(2)) : 0,
    cost: row.spend,
  }
}

// Bucketed by substring match on whatever raw status text each platform actually returns --
// same reasoning as orders/service.ts's bucketOrderStatus: no platform's exact status
// vocabulary is fully confirmed against live data yet, so a loose match is what lets one
// shared "Active"/"Paused"/"Other" filter work across all three without guessing exact enums.
export function bucketCampaignStatus(rawStatus: string): "Active" | "Paused" | "Other" {
  const text = rawStatus.toLowerCase()
  // "limited" and "learning" are Google campaigns that are running, just not at full strength.
  if (
    text.includes("enable") ||
    text.includes("active") ||
    text === "limited" ||
    text === "learning"
  ) {
    return "Active"
  }
  if (text.includes("pause") || text.includes("disable")) {
    return "Paused"
  }
  return "Other"
}

// Same reasoning as bucketCampaignStatus: each platform's real objective vocabulary (Meta's
// OUTCOME_SALES/OUTCOME_AWARENESS/etc, TikTok's objective_type like CONVERSIONS/TRAFFIC) isn't
// fully enumerable against live data yet, so a loose substring match is what lets one shared
// filter work across platforms without guessing exact enums. Google rows have no objective
// field synced at all (channel_type isn't an objective), so they bucket to "Other" and simply
// never match a specific objective filter -- an honest gap, not a wrong answer.
function bucketCampaignObjective(
  rawObjective: string | null
): "Awareness" | "Traffic" | "Leads" | "Conversions" | "Sales" | "Other" {
  if (!rawObjective) return "Other"
  const text = rawObjective.toLowerCase()
  if (text.includes("aware") || text.includes("reach") || text.includes("brand")) return "Awareness"
  if (text.includes("lead")) return "Leads"
  if (text.includes("sale") || text.includes("purchase") || text.includes("shop")) return "Sales"
  if (text.includes("conversion")) return "Conversions"
  if (text.includes("traffic") || text.includes("click")) return "Traffic"
  return "Other"
}

function matchesFilters(row: CampaignPerformanceRow, query: CampaignPerformanceQuery): boolean {
  if (query.platform && row.platform !== query.platform) {
    return false
  }
  if (
    query.objective &&
    query.objective !== "All Objectives" &&
    bucketCampaignObjective(row.objective) !== query.objective
  ) {
    return false
  }
  if (
    query.status &&
    query.status !== "All Statuses" &&
    bucketCampaignStatus(row.status) !== query.status
  ) {
    return false
  }
  if (query.search) {
    const needle = query.search.toLowerCase()
    if (!row.name.toLowerCase().includes(needle)) {
      return false
    }
  }
  return true
}

interface DateRange {
  startDateSql: string
  endDateSql: string
}

const DEFAULT_WINDOW_DAYS = 30
const MAX_ROWS_PER_LEVEL = 5000

function resolveDateRange(query: CampaignPerformanceQuery): {
  current: DateRange
  previous: DateRange
} {
  const endDate = query.endDate ? new Date(query.endDate) : new Date()
  const startDate = query.startDate
    ? new Date(query.startDate)
    : new Date(endDate.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  const periodMs = endDate.getTime() - startDate.getTime()
  const previousStart = new Date(startDate.getTime() - periodMs)
  const previousEnd = new Date(startDate.getTime() - 1)

  const toSql = (d: Date) => d.toISOString().slice(0, 10)
  return {
    current: { startDateSql: toSql(startDate), endDateSql: toSql(endDate) },
    previous: { startDateSql: toSql(previousStart), endDateSql: toSql(previousEnd) },
  }
}

// -- Google Ads --------------------------------------------------------------------------

function googlePlatform(channelType: string | null): CampaignPerformancePlatform {
  const normalized = (channelType ?? "").toUpperCase()
  if (normalized === "VIDEO") return "YouTube"
  if (normalized === "DISPLAY") return "Google Display"
  return "Google Search"
}

interface GoogleMetricRow {
  entity_id: string
  connection_id: string
  customer_id: string
  name: string
  status: string
  serving_status?: string | null
  channel_type: string | null
  campaign_id: string | null
  ad_group_id: string | null
  objective: string | null
  quality_score: string | number | null
  impressions: string
  clicks: string
  cost_micros: string
  conversions: string
  conversion_value: string
  search_impression_share: string | null
  search_top_impression_share: string | null
  active_view_impressions: string | null
  active_view_measurable_impressions: string | null
  active_view_viewability: string | null
  video_views: string | null
  video_quartile_p25_rate: string | null
  video_quartile_p50_rate: string | null
  video_quartile_p75_rate: string | null
  video_quartile_p100_rate: string | null
  average_watch_time_seconds: string | null
  activity_date: string | Date | null
  currency_code?: string | null
  [key: string]: unknown
}

function toActivityDateString(value: string | Date | null): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return value.slice(0, 10)
}

function mapGoogleRow(
  row: GoogleMetricRow,
  level: CampaignPerformanceLevel,
  parentId: string | null
): CampaignPerformanceRow {
  const platform = googlePlatform(row.channel_type)
  const base = zeroRow({
    id: `google_ads:${row.connection_id}:${row.customer_id}:${row.entity_id}`,
    parentId,
    platform,
    level,
    name: row.name,
    status: googleDisplayStatus(row.status, row.serving_status),
    objective: row.objective,
    activityDate: toActivityDateString(row.activity_date),
    currency: row.currency_code ?? null,
  })

  const spend = Number(row.cost_micros) / 1_000_000
  const revenue = Number(row.conversion_value)

  return finalizeRow({
    ...base,
    spend,
    revenue,
    clicks: Number(row.clicks),
    conversions: Number(row.conversions),
    impressions: Number(row.impressions),
    cpm:
      Number(row.impressions) > 0
        ? Number(((spend / Number(row.impressions)) * 1000).toFixed(2))
        : 0,
    qualityScore: row.quality_score ? Number(row.quality_score) : 0,
    impressionShare: row.search_impression_share ? Number(row.search_impression_share) * 100 : 0,
    searchTopImpressionRate: row.search_top_impression_share
      ? Number(row.search_top_impression_share) * 100
      : 0,
    viewableImpressions: Number(row.active_view_impressions ?? 0),
    viewability: row.active_view_viewability ? Number(row.active_view_viewability) * 100 : 0,
    views: Number(row.video_views ?? 0),
    view25: row.video_quartile_p25_rate ? Number(row.video_quartile_p25_rate) * 100 : 0,
    view50: row.video_quartile_p50_rate ? Number(row.video_quartile_p50_rate) * 100 : 0,
    view75: row.video_quartile_p75_rate ? Number(row.video_quartile_p75_rate) * 100 : 0,
    view100Completion: row.video_quartile_p100_rate
      ? Number(row.video_quartile_p100_rate) * 100
      : 0,
    averageViewDuration: Number(row.average_watch_time_seconds ?? 0),
    watchTime: Number(row.average_watch_time_seconds ?? 0) * Number(row.video_views ?? 0),
  })
}

async function fetchGoogleCampaignRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange
): Promise<CampaignPerformanceRow[]> {
  const result = await db.query<GoogleMetricRow>(
    `
    SELECT
      c.campaign_id as entity_id, c.connection_id, c.customer_id,
      c.name, c.status, c.payload->>'servingStatus' as serving_status, c.channel_type,
      null as campaign_id, null as ad_group_id,
      null as objective, null as quality_score,
      COALESCE(SUM(m.impressions), 0) as impressions, COALESCE(SUM(m.clicks), 0) as clicks,
      COALESCE(SUM(m.cost_micros), 0) as cost_micros,
      COALESCE(SUM(m.conversions), 0) as conversions, COALESCE(SUM(m.conversion_value), 0) as conversion_value,
      AVG(m.search_impression_share) as search_impression_share,
      AVG(m.search_top_impression_share) as search_top_impression_share,
      SUM(m.active_view_impressions) as active_view_impressions,
      SUM(m.active_view_measurable_impressions) as active_view_measurable_impressions,
      AVG(m.active_view_viewability) as active_view_viewability,
      SUM(m.video_views) as video_views,
      AVG(m.video_quartile_p25_rate) as video_quartile_p25_rate,
      AVG(m.video_quartile_p50_rate) as video_quartile_p50_rate,
      AVG(m.video_quartile_p75_rate) as video_quartile_p75_rate,
      AVG(m.video_quartile_p100_rate) as video_quartile_p100_rate,
      AVG(m.average_watch_time_seconds) as average_watch_time_seconds,
      MAX(m.metric_date) as activity_date,
      gaca.currency_code
    FROM google_ads_campaigns c
    JOIN integration_connections conn ON conn.id = c.connection_id
    -- LEFT JOIN (not INNER), with the date range in the ON clause rather than WHERE: a real
    -- campaign with zero metric rows in the selected window (paused, or simply quiet that
    -- period) must still appear with real zeros, not vanish from the list entirely -- the
    -- platforms/campaigns table is the only way to drill into it.
    LEFT JOIN google_ads_daily_metrics m
      ON m.connection_id = c.connection_id AND m.customer_id = c.customer_id AND m.campaign_id = c.campaign_id
      AND m.metric_scope = 'campaign' AND m.metric_date BETWEEN $3::date AND $4::date
    -- Real per-account currency, captured from Google's own API (see google-ads/services.ts)
    -- but never joined into this aggregation before -- see shared/currency.ts.
    LEFT JOIN google_ads_customer_accounts gaca
      ON gaca.connection_id = c.connection_id AND gaca.customer_id = c.customer_id
    WHERE conn.provider_id = 'google-ads' AND conn.organization_id = $1
      AND ($2::uuid IS NULL OR conn.workspace_id = $2::uuid)
    GROUP BY c.campaign_id, c.connection_id, c.customer_id, c.name, c.status,
             c.payload->>'servingStatus', c.channel_type, gaca.currency_code
    LIMIT $5
    `,
    [
      actor.organizationId,
      actor.workspaceId ?? null,
      range.startDateSql,
      range.endDateSql,
      MAX_ROWS_PER_LEVEL,
    ]
  )
  return result.rows.map((row) => mapGoogleRow(row, "campaign", null))
}

async function fetchGoogleAdGroupRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  campaignId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalCampaignId] = campaignId.split(":")
  const result = await db.query<GoogleMetricRow>(
    `
    SELECT
      ag.ad_group_id as entity_id, ag.connection_id, ag.customer_id,
      ag.name, ag.status, c.channel_type, ag.campaign_id, null as ad_group_id,
      null as objective, null as quality_score,
      COALESCE(SUM(m.impressions), 0) as impressions, COALESCE(SUM(m.clicks), 0) as clicks,
      COALESCE(SUM(m.cost_micros), 0) as cost_micros,
      COALESCE(SUM(m.conversions), 0) as conversions, COALESCE(SUM(m.conversion_value), 0) as conversion_value,
      null as search_impression_share, null as search_top_impression_share,
      SUM(m.active_view_impressions) as active_view_impressions,
      SUM(m.active_view_measurable_impressions) as active_view_measurable_impressions,
      AVG(m.active_view_viewability) as active_view_viewability,
      SUM(m.video_views) as video_views,
      AVG(m.video_quartile_p25_rate) as video_quartile_p25_rate,
      AVG(m.video_quartile_p50_rate) as video_quartile_p50_rate,
      AVG(m.video_quartile_p75_rate) as video_quartile_p75_rate,
      AVG(m.video_quartile_p100_rate) as video_quartile_p100_rate,
      AVG(m.average_watch_time_seconds) as average_watch_time_seconds,
      MAX(m.metric_date) as activity_date
    FROM google_ads_ad_groups ag
    JOIN google_ads_campaigns c
      ON c.connection_id = ag.connection_id AND c.customer_id = ag.customer_id AND c.campaign_id = ag.campaign_id
    JOIN integration_connections conn ON conn.id = ag.connection_id
    LEFT JOIN google_ads_daily_metrics m
      ON m.connection_id = ag.connection_id AND m.customer_id = ag.customer_id AND m.ad_group_id = ag.ad_group_id
      AND m.metric_scope = 'ad_group' AND m.metric_date BETWEEN $6::date AND $7::date
    WHERE conn.provider_id = 'google-ads' AND conn.organization_id = $1
      AND ($2::uuid IS NULL OR conn.workspace_id = $2::uuid)
      AND ag.connection_id = $3 AND ag.customer_id = $4 AND ag.campaign_id = $5
    GROUP BY ag.ad_group_id, ag.connection_id, ag.customer_id, ag.name, ag.status, c.channel_type, ag.campaign_id
    LIMIT $8
    `,
    [
      actor.organizationId,
      actor.workspaceId ?? null,
      connectionId,
      customerId,
      externalCampaignId,
      range.startDateSql,
      range.endDateSql,
      MAX_ROWS_PER_LEVEL,
    ]
  )
  return result.rows.map((row) => mapGoogleRow(row, "adGroup", campaignId))
}

async function fetchGoogleLeafRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  adGroupId: string,
  level: "ads" | "keywords"
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalAdGroupId] = adGroupId.split(":")

  if (level === "keywords") {
    const result = await db.query<GoogleMetricRow>(
      `
      SELECT
        k.keyword_id as entity_id, k.connection_id, k.customer_id,
        k.keyword_text as name, k.status, c.channel_type, k.campaign_id, k.ad_group_id,
        null as objective, k.quality_score,
        COALESCE(SUM(m.impressions), 0) as impressions, COALESCE(SUM(m.clicks), 0) as clicks,
        COALESCE(SUM(m.cost_micros), 0) as cost_micros,
        COALESCE(SUM(m.conversions), 0) as conversions, COALESCE(SUM(m.conversion_value), 0) as conversion_value,
        null as search_impression_share, null as search_top_impression_share,
        null as active_view_impressions, null as active_view_measurable_impressions,
        null as active_view_viewability, null as video_views,
        null as video_quartile_p25_rate, null as video_quartile_p50_rate,
        null as video_quartile_p75_rate, null as video_quartile_p100_rate,
        null as average_watch_time_seconds,
        MAX(m.metric_date) as activity_date
      FROM google_ads_keywords k
      JOIN google_ads_campaigns c
        ON c.connection_id = k.connection_id AND c.customer_id = k.customer_id AND c.campaign_id = k.campaign_id
      JOIN integration_connections conn ON conn.id = k.connection_id
      LEFT JOIN google_ads_daily_metrics m
        ON m.connection_id = k.connection_id AND m.customer_id = k.customer_id AND m.keyword_id = k.keyword_id
        AND m.metric_scope = 'keyword' AND m.metric_date BETWEEN $6::date AND $7::date
      WHERE conn.provider_id = 'google-ads' AND conn.organization_id = $1
        AND ($2::uuid IS NULL OR conn.workspace_id = $2::uuid)
        AND k.connection_id = $3 AND k.customer_id = $4 AND k.ad_group_id = $5
      GROUP BY k.keyword_id, k.connection_id, k.customer_id, k.keyword_text, k.status, c.channel_type,
               k.campaign_id, k.ad_group_id, k.quality_score
      LIMIT $8
      `,
      [
        actor.organizationId,
        actor.workspaceId ?? null,
        connectionId,
        customerId,
        externalAdGroupId,
        range.startDateSql,
        range.endDateSql,
        MAX_ROWS_PER_LEVEL,
      ]
    )
    return result.rows.map((row) => mapGoogleRow(row, "keyword", adGroupId))
  }

  const result = await db.query<GoogleMetricRow>(
    `
    SELECT
      a.ad_id as entity_id, a.connection_id, a.customer_id,
      coalesce(a.headline, a.ad_id) as name, a.status,
      a.payload->>'servingStatus' as serving_status, c.channel_type, a.campaign_id, a.ad_group_id,
      null as objective, null as quality_score,
      COALESCE(SUM(m.impressions), 0) as impressions, COALESCE(SUM(m.clicks), 0) as clicks,
      COALESCE(SUM(m.cost_micros), 0) as cost_micros,
      COALESCE(SUM(m.conversions), 0) as conversions, COALESCE(SUM(m.conversion_value), 0) as conversion_value,
      null as search_impression_share, null as search_top_impression_share,
      SUM(m.active_view_impressions) as active_view_impressions,
      SUM(m.active_view_measurable_impressions) as active_view_measurable_impressions,
      AVG(m.active_view_viewability) as active_view_viewability,
      SUM(m.video_views) as video_views,
      AVG(m.video_quartile_p25_rate) as video_quartile_p25_rate,
      AVG(m.video_quartile_p50_rate) as video_quartile_p50_rate,
      AVG(m.video_quartile_p75_rate) as video_quartile_p75_rate,
      AVG(m.video_quartile_p100_rate) as video_quartile_p100_rate,
      AVG(m.average_watch_time_seconds) as average_watch_time_seconds,
      MAX(m.metric_date) as activity_date
    FROM google_ads_ads a
    JOIN google_ads_campaigns c
      ON c.connection_id = a.connection_id AND c.customer_id = a.customer_id AND c.campaign_id = a.campaign_id
    JOIN integration_connections conn ON conn.id = a.connection_id
    LEFT JOIN google_ads_daily_metrics m
      ON m.connection_id = a.connection_id AND m.customer_id = a.customer_id AND m.ad_id = a.ad_id
      AND m.metric_scope = 'ad' AND m.metric_date BETWEEN $6::date AND $7::date
    WHERE conn.provider_id = 'google-ads' AND conn.organization_id = $1
      AND ($2::uuid IS NULL OR conn.workspace_id = $2::uuid)
      AND a.connection_id = $3 AND a.customer_id = $4 AND a.ad_group_id = $5
    GROUP BY a.ad_id, a.connection_id, a.customer_id, a.headline, a.status,
             a.payload->>'servingStatus', c.channel_type,
             a.campaign_id, a.ad_group_id
    LIMIT $8
    `,
    [
      actor.organizationId,
      actor.workspaceId ?? null,
      connectionId,
      customerId,
      externalAdGroupId,
      range.startDateSql,
      range.endDateSql,
      MAX_ROWS_PER_LEVEL,
    ]
  )
  return result.rows.map((row) => mapGoogleRow(row, "ad", adGroupId))
}

// -- Meta Ads ------------------------------------------------------------------------------
// meta_records is a generic entity_type/payload table (no typed metric columns), so rows are
// fetched scoped-but-raw and grouped/reduced in JS -- same "SQL filters, JS interprets"
// division of labor as orders/service.ts's per-provider normalize functions, just applied to
// a group of rows instead of one row at a time.

// Whether the Meta connection behind a row was granted the permission to manage ads.
function metaManageable(row: { scopes?: unknown }): boolean {
  const scopes = typeof row.scopes === "string" ? safeJsonArray(row.scopes) : row.scopes
  return Array.isArray(scopes) && scopes.includes("ads_management")
}

function safeJsonArray(value: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch {
    return null
  }
}

interface MetaRawRecordRow {
  connection_id: string
  workspace_id: string | null
  customer_id: string
  entity_type: string
  entity_id: string
  record_date: string
  payload: Record<string, unknown>
  currency_code?: string | null
  scopes?: unknown
  [key: string]: unknown
}

async function fetchMetaRawRecords(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  entityTypes: string[],
  range: DateRange | null,
  connectionId?: string
): Promise<MetaRawRecordRow[]> {
  // Built conditionally (rather than fixed "$N::date IS NULL OR ..." placeholders) because
  // pg-mem (the test harness's in-memory Postgres) can't execute that pattern combined with
  // entity_type = ANY(...) across a JOIN ("lookups on joins" -- a pg-mem limitation, not a
  // real Postgres one) -- only including clauses that are actually active sidesteps it.
  const conditions = [
    "r.entity_type = ANY($1::text[])",
    "conn.organization_id = $2",
    "conn.deleted_at IS NULL",
    "conn.status = 'connected'",
  ]
  const values: unknown[] = [entityTypes, actor.organizationId]
  if (actor.workspaceId) {
    values.push(actor.workspaceId)
    conditions.push(`conn.workspace_id = $${values.length}`)
  }
  if (connectionId) {
    values.push(connectionId)
    conditions.push(`r.connection_id = $${values.length}`)
  }
  if (range) {
    values.push(range.startDateSql)
    conditions.push(`r.record_date >= $${values.length}::date`)
    values.push(range.endDateSql)
    conditions.push(`r.record_date <= $${values.length}::date`)
  }
  values.push(MAX_ROWS_PER_LEVEL)

  const result = await db.query<MetaRawRecordRow>(
    `
    SELECT r.connection_id, conn.workspace_id, r.customer_id, r.entity_type, r.entity_id,
           r.record_date, r.payload, ma.currency_code, conn.scopes
    FROM meta_records r
    JOIN meta_oauth_connections conn ON conn.id = r.connection_id
    -- Real per-account currency, captured from Meta's Graph API (see meta-oauth/service.ts) but
    -- never joined into this aggregation before -- see shared/currency.ts.
    LEFT JOIN meta_ads_accounts ma
      ON ma.connection_id = r.connection_id AND ma.account_id = r.customer_id
    WHERE ${conditions.join(" AND ")}
    LIMIT $${values.length}
    `,
    values
  )
  return result.rows
}

// Meta's unified cross-channel action types (verified against Meta's Ads Insights docs) --
// "omni_" avoids double-counting across on-Facebook/off-Facebook/app purchases.
const META_PURCHASE_ACTION_TYPES = new Set(["omni_purchase"])
const META_ADD_TO_CART_ACTION_TYPES = new Set(["omni_add_to_cart"])
const META_CHECKOUT_ACTION_TYPES = new Set(["omni_initiated_checkout"])

function sumMetaActionValues(actions: unknown, actionTypes: Set<string>): number {
  if (!Array.isArray(actions)) return 0
  return actions.reduce((sum: number, entry) => {
    if (!entry || typeof entry !== "object") return sum
    const action = entry as { action_type?: string; value?: string }
    if (action.action_type && actionTypes.has(action.action_type)) {
      return sum + (Number(action.value) || 0)
    }
    return sum
  }, 0)
}

function reduceMetaInsights(payloads: Record<string, unknown>[]) {
  let spend = 0
  let impressions = 0
  let clicks = 0
  let reach = 0
  let purchases = 0
  let purchaseValue = 0
  let addToCart = 0
  let checkoutStarted = 0
  let videoPlays = 0
  let thruPlays = 0
  let latestDate: string | null = null

  for (const payload of payloads) {
    spend += Number(payload.spend) || 0
    impressions += Number(payload.impressions) || 0
    clicks += Number(payload.clicks) || 0
    reach += Number(payload.reach) || 0
    purchases += sumMetaActionValues(payload.actions, META_PURCHASE_ACTION_TYPES)
    purchaseValue += sumMetaActionValues(payload.action_values, META_PURCHASE_ACTION_TYPES)
    addToCart += sumMetaActionValues(payload.actions, META_ADD_TO_CART_ACTION_TYPES)
    checkoutStarted += sumMetaActionValues(payload.actions, META_CHECKOUT_ACTION_TYPES)
    if (Array.isArray(payload.video_play_actions)) {
      videoPlays += sumMetaActionValues(payload.video_play_actions, new Set(["video_view"]))
    }
    if (Array.isArray(payload.video_thruplay_watched_actions)) {
      thruPlays += sumMetaActionValues(
        payload.video_thruplay_watched_actions,
        new Set(["video_view"])
      )
    }
    const dateStart = typeof payload.date_start === "string" ? payload.date_start : null
    if (dateStart && (!latestDate || dateStart > latestDate)) {
      latestDate = dateStart
    }
  }

  return {
    spend,
    impressions,
    clicks,
    reach,
    purchases,
    purchaseValue,
    addToCart,
    checkoutStarted,
    videoPlays,
    thruPlays,
    latestDate,
  }
}

async function fetchMetaCampaignRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange
): Promise<CampaignPerformanceRow[]> {
  const [insightRows, campaignRows] = await Promise.all([
    fetchMetaRawRecords(db, actor, ["insights"], range),
    // No date filter -- campaign metadata isn't date-scoped, and a real, connected campaign
    // with zero insight rows in the selected window (paused, or just quiet that period) must
    // still appear with real zeros rather than vanish entirely. This is the canonical set;
    // insights are LEFT-matched onto it, not the other way around.
    fetchMetaRawRecords(db, actor, ["campaigns"], null),
  ])

  const insightsByKey = new Map<string, Record<string, unknown>[]>()
  for (const row of insightRows) {
    const campaignId = String(row.payload.campaign_id ?? "")
    if (!campaignId) continue
    const key = `${row.connection_id}:${campaignId}`
    const existing = insightsByKey.get(key)
    if (existing) {
      existing.push(row.payload)
    } else {
      insightsByKey.set(key, [row.payload])
    }
  }

  return campaignRows.map((meta) => {
    const key = `${meta.connection_id}:${meta.entity_id}`
    const name = String(meta.payload.name ?? meta.entity_id)
    const status = metaDisplayStatus(meta.payload)
    const objective = (meta.payload.objective as string | undefined) ?? null
    const reduced = reduceMetaInsights(insightsByKey.get(key) ?? [])

    return finalizeRow({
      ...zeroRow({
        id: `meta_ads:${meta.connection_id}:${meta.customer_id}:${meta.entity_id}`,
        parentId: null,
        platform: "Meta",
        level: "campaign",
        name,
        status,
        objective,
        activityDate: reduced.latestDate,
        currency: meta.currency_code ?? null,
      }),
      manageable: metaManageable(meta),
      spend: reduced.spend,
      revenue: reduced.purchaseValue,
      clicks: reduced.clicks,
      conversions: reduced.purchases,
      impressions: reduced.impressions,
      reach: reduced.reach,
      videoPlays: reduced.videoPlays,
      thruPlays: reduced.thruPlays,
      addToCart: reduced.addToCart,
      checkoutStarted: reduced.checkoutStarted,
      purchases: reduced.purchases,
      purchaseValue: reduced.purchaseValue,
      cpm:
        reduced.impressions > 0
          ? Number(((reduced.spend / reduced.impressions) * 1000).toFixed(2))
          : 0,
    })
  })
}

async function fetchMetaAdGroupRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  campaignId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalCampaignId] = campaignId.split(":")
  const [insightRows, adsetRows] = await Promise.all([
    fetchMetaRawRecords(db, actor, ["adset_insights"], range, connectionId),
    // No date filter -- see fetchMetaCampaignRows' comment: a real ad set with zero insight
    // rows in the selected window must still appear with real zeros, not vanish.
    fetchMetaRawRecords(db, actor, ["adsets"], null, connectionId),
  ])

  const insightsByAdsetId = new Map<string, Record<string, unknown>[]>()
  for (const row of insightRows) {
    const adsetId = String(row.payload.adset_id ?? "")
    const rowCampaignId = String(row.payload.campaign_id ?? "")
    if (!adsetId || rowCampaignId !== externalCampaignId) continue
    const existing = insightsByAdsetId.get(adsetId)
    if (existing) {
      existing.push(row.payload)
    } else {
      insightsByAdsetId.set(adsetId, [row.payload])
    }
  }

  return adsetRows
    .filter((row) => String(row.payload.campaign_id ?? "") === externalCampaignId)
    .map((meta) => {
      const adsetId = meta.entity_id
      const name = String(meta.payload.name ?? adsetId)
      const status = metaDisplayStatus(meta.payload)
      const reduced = reduceMetaInsights(insightsByAdsetId.get(adsetId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `meta_ads:${connectionId}:${customerId}:${adsetId}`,
          parentId: campaignId,
          platform: "Meta",
          level: "adGroup",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
        }),
        manageable: metaManageable(meta),
        spend: reduced.spend,
        revenue: reduced.purchaseValue,
        clicks: reduced.clicks,
        conversions: reduced.purchases,
        impressions: reduced.impressions,
        reach: reduced.reach,
        videoPlays: reduced.videoPlays,
        thruPlays: reduced.thruPlays,
        addToCart: reduced.addToCart,
        checkoutStarted: reduced.checkoutStarted,
        purchases: reduced.purchases,
        purchaseValue: reduced.purchaseValue,
      })
    })
}

async function fetchMetaAdRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  adGroupId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalAdsetId] = adGroupId.split(":")
  const [insightRows, adRows] = await Promise.all([
    fetchMetaRawRecords(db, actor, ["ad_insights"], range, connectionId),
    // No date filter -- see fetchMetaCampaignRows' comment: a real ad with zero insight rows
    // in the selected window must still appear with real zeros, not vanish.
    fetchMetaRawRecords(db, actor, ["ads"], null, connectionId),
  ])

  const insightsByAdId = new Map<string, Record<string, unknown>[]>()
  for (const row of insightRows) {
    const adId = String(row.payload.ad_id ?? "")
    const rowAdsetId = String(row.payload.adset_id ?? "")
    if (!adId || rowAdsetId !== externalAdsetId) continue
    const existing = insightsByAdId.get(adId)
    if (existing) {
      existing.push(row.payload)
    } else {
      insightsByAdId.set(adId, [row.payload])
    }
  }

  return adRows
    .filter((row) => String(row.payload.adset_id ?? "") === externalAdsetId)
    .map((meta) => {
      const adId = meta.entity_id
      const name = String(meta.payload.name ?? adId)
      const status = metaDisplayStatus(meta.payload)
      const reduced = reduceMetaInsights(insightsByAdId.get(adId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `meta_ads:${connectionId}:${customerId}:${adId}`,
          parentId: adGroupId,
          platform: "Meta",
          level: "ad",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
        }),
        manageable: metaManageable(meta),
        spend: reduced.spend,
        revenue: reduced.purchaseValue,
        clicks: reduced.clicks,
        conversions: reduced.purchases,
        impressions: reduced.impressions,
        purchases: reduced.purchases,
        purchaseValue: reduced.purchaseValue,
        addToCart: reduced.addToCart,
        checkoutStarted: reduced.checkoutStarted,
      })
    })
}

// -- TikTok Ads ----------------------------------------------------------------------------

interface TikTokRawRecordRow {
  connection_id: string
  customer_id: string
  entity_type: string
  entity_id: string
  record_date: string
  payload: Record<string, unknown>
  currency_code?: string | null
  [key: string]: unknown
}

async function fetchTikTokRawRecords(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  entityTypes: string[],
  range: DateRange | null,
  connectionId?: string
): Promise<TikTokRawRecordRow[]> {
  // See fetchMetaRawRecords' comment: built conditionally to sidestep a pg-mem-only
  // limitation with "$N IS NULL OR ..." combined with ANY(...) across a JOIN.
  const conditions = [
    "r.entity_type = ANY($1::text[])",
    "conn.organization_id = $2",
    "conn.deleted_at IS NULL",
    "conn.status = 'connected'",
  ]
  const values: unknown[] = [entityTypes, actor.organizationId]
  if (actor.workspaceId) {
    values.push(actor.workspaceId)
    conditions.push(`conn.workspace_id = $${values.length}`)
  }
  if (connectionId) {
    values.push(connectionId)
    conditions.push(`r.connection_id = $${values.length}`)
  }
  if (range) {
    values.push(range.startDateSql)
    conditions.push(`r.record_date >= $${values.length}::date`)
    values.push(range.endDateSql)
    conditions.push(`r.record_date <= $${values.length}::date`)
  }
  values.push(MAX_ROWS_PER_LEVEL)

  const result = await db.query<TikTokRawRecordRow>(
    `
    SELECT r.connection_id, r.customer_id, r.entity_type, r.entity_id, r.record_date, r.payload,
           ta.currency_code
    FROM tiktok_ads_records r
    JOIN tiktok_ads_oauth_connections conn ON conn.id = r.connection_id
    -- Real per-account currency, captured from TikTok's advertiser-info API (see
    -- tiktok-ads-oauth/service.ts) but never joined into this aggregation before.
    LEFT JOIN tiktok_ads_accounts ta
      ON ta.connection_id = r.connection_id AND ta.account_id = r.customer_id
    WHERE ${conditions.join(" AND ")}
    LIMIT $${values.length}
    `,
    values
  )
  return result.rows
}

function reduceTikTokInsights(rows: TikTokRawRecordRow[]) {
  let spend = 0
  let impressions = 0
  let clicks = 0
  let conversions = 0
  let latestDate: string | null = null

  for (const row of rows) {
    const dimensions = (row.payload.dimensions ?? {}) as Record<string, unknown>
    const metrics = (row.payload.metrics ?? {}) as Record<string, unknown>
    spend += Number(metrics.spend) || 0
    impressions += Number(metrics.impressions) || 0
    clicks += Number(metrics.clicks) || 0
    conversions += Number(metrics.conversion) || 0
    const day =
      typeof dimensions.stat_time_day === "string" ? dimensions.stat_time_day.slice(0, 10) : null
    if (day && (!latestDate || day > latestDate)) {
      latestDate = day
    }
  }

  return { spend, impressions, clicks, conversions, latestDate }
}

async function fetchTikTokCampaignRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange
): Promise<CampaignPerformanceRow[]> {
  const [insightRows, campaignRows] = await Promise.all([
    fetchTikTokRawRecords(db, actor, ["insights"], range),
    // No date filter -- a real, connected campaign with zero insight rows in the selected
    // window (paused, or just quiet that period) must still appear with real zeros, not
    // vanish entirely. This is the canonical set; insights are LEFT-matched onto it.
    fetchTikTokRawRecords(db, actor, ["campaigns"], null),
  ])

  const insightsByKey = new Map<string, TikTokRawRecordRow[]>()
  for (const row of insightRows) {
    const dimensions = (row.payload.dimensions ?? {}) as Record<string, unknown>
    const campaignId = String(dimensions.campaign_id ?? "")
    if (!campaignId) continue
    const key = `${row.connection_id}:${campaignId}`
    const existing = insightsByKey.get(key)
    if (existing) {
      existing.push(row)
    } else {
      insightsByKey.set(key, [row])
    }
  }

  return campaignRows.map((meta) => {
    const connectionId = meta.connection_id
    const campaignId = meta.entity_id
    const key = `${connectionId}:${campaignId}`
    const name = String(meta.payload.campaign_name ?? campaignId)
    const status = tiktokDisplayStatus(meta.payload)
    const objective = (meta.payload.objective_type as string | undefined) ?? null
    const reduced = reduceTikTokInsights(insightsByKey.get(key) ?? [])
    const customerId = meta.customer_id

    return finalizeRow({
      ...zeroRow({
        id: `tiktok_ads:${connectionId}:${customerId}:${campaignId}`,
        parentId: null,
        platform: "TikTok",
        level: "campaign",
        name,
        status,
        objective,
        activityDate: reduced.latestDate,
        currency: meta.currency_code ?? null,
      }),
      spend: reduced.spend,
      clicks: reduced.clicks,
      conversions: reduced.conversions,
      impressions: reduced.impressions,
      cpm:
        reduced.impressions > 0
          ? Number(((reduced.spend / reduced.impressions) * 1000).toFixed(2))
          : 0,
    })
  })
}

async function fetchTikTokAdGroupRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  campaignId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalCampaignId] = campaignId.split(":")
  const [insightRows, adgroupRows] = await Promise.all([
    fetchTikTokRawRecords(db, actor, ["adgroup_insights"], range, connectionId),
    // No date filter -- see fetchTikTokCampaignRows' comment.
    fetchTikTokRawRecords(db, actor, ["adgroups"], null, connectionId),
  ])

  const insightsByAdgroupId = new Map<string, TikTokRawRecordRow[]>()
  for (const row of insightRows) {
    const dimensions = (row.payload.dimensions ?? {}) as Record<string, unknown>
    const adgroupId = String(dimensions.adgroup_id ?? "")
    if (!adgroupId) continue
    const existing = insightsByAdgroupId.get(adgroupId)
    if (existing) {
      existing.push(row)
    } else {
      insightsByAdgroupId.set(adgroupId, [row])
    }
  }

  return adgroupRows
    .filter((row) => String(row.payload.campaign_id ?? "") === externalCampaignId)
    .map((meta) => {
      const adgroupId = meta.entity_id
      const name = String(meta.payload.adgroup_name ?? adgroupId)
      const status = tiktokDisplayStatus(meta.payload)
      const reduced = reduceTikTokInsights(insightsByAdgroupId.get(adgroupId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `tiktok_ads:${connectionId}:${customerId}:${adgroupId}`,
          parentId: campaignId,
          platform: "TikTok",
          level: "adGroup",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
        }),
        spend: reduced.spend,
        clicks: reduced.clicks,
        conversions: reduced.conversions,
        impressions: reduced.impressions,
      })
    })
}

async function fetchTikTokAdRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  adGroupId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalAdgroupId] = adGroupId.split(":")
  const [insightRows, adRows] = await Promise.all([
    fetchTikTokRawRecords(db, actor, ["ad_insights"], range, connectionId),
    // No date filter -- see fetchTikTokCampaignRows' comment.
    fetchTikTokRawRecords(db, actor, ["ads"], null, connectionId),
  ])

  const insightsByAdId = new Map<string, TikTokRawRecordRow[]>()
  for (const row of insightRows) {
    const dimensions = (row.payload.dimensions ?? {}) as Record<string, unknown>
    const adId = String(dimensions.ad_id ?? "")
    if (!adId) continue
    const existing = insightsByAdId.get(adId)
    if (existing) {
      existing.push(row)
    } else {
      insightsByAdId.set(adId, [row])
    }
  }

  return adRows
    .filter((row) => String(row.payload.adgroup_id ?? "") === externalAdgroupId)
    .map((meta) => {
      const adId = meta.entity_id
      const name = String(meta.payload.ad_name ?? adId)
      const status = tiktokDisplayStatus(meta.payload)
      const reduced = reduceTikTokInsights(insightsByAdId.get(adId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `tiktok_ads:${connectionId}:${customerId}:${adId}`,
          parentId: adGroupId,
          platform: "TikTok",
          level: "ad",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
        }),
        spend: reduced.spend,
        clicks: reduced.clicks,
        conversions: reduced.conversions,
        impressions: reduced.impressions,
      })
    })
}

// -- ChatGPT Ads -----------------------------------------------------------------------------
// chatgpt_ads_records (chatgpt-ads/service.ts): campaigns / ad_groups / ads hold OpenAI's own
// objects; campaign_insights / ad_group_insights / ad_insights one row per entity per day, flat
// metrics with spend in major currency units. Status is OpenAI's active / paused / archived.

interface ChatGptRawRecordRow {
  connection_id: string
  customer_id: string
  entity_type: string
  entity_id: string
  record_date: string | null
  payload: Record<string, unknown>
  currency_code?: string | null
  [key: string]: unknown
}

async function fetchChatGptRawRecords(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  entityTypes: string[],
  range: DateRange | null,
  connectionId?: string
): Promise<ChatGptRawRecordRow[]> {
  const conditions = [
    "r.entity_type = ANY($1::text[])",
    "conn.organization_id = $2",
    "conn.deleted_at IS NULL",
    "conn.status = 'connected'",
  ]
  const values: unknown[] = [entityTypes, actor.organizationId]
  const next = () => `$${values.length}`
  if (actor.workspaceId) {
    values.push(actor.workspaceId)
    conditions.push(`conn.workspace_id = ${next()}`)
  }
  if (connectionId) {
    values.push(connectionId)
    conditions.push(`r.connection_id = ${next()}`)
  }
  if (range) {
    values.push(range.startDateSql)
    conditions.push(`r.record_date >= ${next()}::date`)
    values.push(range.endDateSql)
    conditions.push(`r.record_date <= ${next()}::date`)
  }
  values.push(MAX_ROWS_PER_LEVEL)
  const result = await db.query<ChatGptRawRecordRow>(
    `
    SELECT r.connection_id, r.customer_id, r.entity_type, r.entity_id, r.record_date, r.payload,
           conn.currency_code
    FROM chatgpt_ads_records r
    JOIN chatgpt_ads_connections conn ON conn.id = r.connection_id
    WHERE ${conditions.join(" AND ")}
    LIMIT ${next()}
    `,
    values
  )
  return result.rows
}

function chatGptStatus(payload: Record<string, unknown>): string {
  const status = String(payload.status ?? "").toUpperCase()
  return status || "UNKNOWN"
}

function reduceChatGptInsights(rows: ChatGptRawRecordRow[]) {
  let spend = 0
  let impressions = 0
  let clicks = 0
  let conversions = 0
  let latestDate: string | null = null
  for (const row of rows) {
    spend += Number(row.payload.spend) || 0
    impressions += Number(row.payload.impressions) || 0
    clicks += Number(row.payload.clicks) || 0
    conversions += Number(row.payload.conversions) || 0
    const day = row.record_date ? String(row.record_date).slice(0, 10) : null
    if (day && (!latestDate || day > latestDate)) latestDate = day
  }
  return { spend, impressions, clicks, conversions, latestDate }
}

// Insights rows by the entity they are for (entity_id is "<id>:<day>").
function chatGptInsightsByEntity(rows: ChatGptRawRecordRow[]) {
  const byEntity = new Map<string, ChatGptRawRecordRow[]>()
  for (const row of rows) {
    const id = row.entity_id.slice(0, row.entity_id.lastIndexOf(":"))
    const key = [row.connection_id, id].join(":")
    const existing = byEntity.get(key)
    if (existing) existing.push(row)
    else byEntity.set(key, [row])
  }
  return byEntity
}

function chatGptRow(
  meta: ChatGptRawRecordRow,
  insights: Map<string, ChatGptRawRecordRow[]>,
  level: "campaign" | "adGroup" | "ad",
  parentId: string | null
): CampaignPerformanceRow {
  const reduced = reduceChatGptInsights(
    insights.get([meta.connection_id, meta.entity_id].join(":")) ?? []
  )
  return finalizeRow({
    ...zeroRow({
      id: ["chatgpt_ads", meta.connection_id, meta.customer_id, meta.entity_id].join(":"),
      parentId,
      platform: "ChatGPT",
      level,
      name: String(meta.payload.name ?? meta.entity_id),
      status: chatGptStatus(meta.payload),
      objective:
        level === "campaign" ? ((meta.payload.objective as string | undefined) ?? null) : null,
      activityDate: reduced.latestDate,
      currency: meta.currency_code ?? null,
    }),
    spend: reduced.spend,
    clicks: reduced.clicks,
    conversions: reduced.conversions,
    impressions: reduced.impressions,
    cpm:
      reduced.impressions > 0
        ? Number(((reduced.spend / reduced.impressions) * 1000).toFixed(2))
        : 0,
  })
}

async function fetchChatGptCampaignRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange
): Promise<CampaignPerformanceRow[]> {
  const [insightRows, campaignRows] = await Promise.all([
    fetchChatGptRawRecords(db, actor, ["campaign_insights"], range),
    // No date filter: a quiet campaign still shows, with zeros.
    fetchChatGptRawRecords(db, actor, ["campaigns"], null),
  ])
  const insights = chatGptInsightsByEntity(insightRows)
  return campaignRows.map((meta) => chatGptRow(meta, insights, "campaign", null))
}

async function fetchChatGptAdGroupRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  campaignId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, , externalCampaignId] = campaignId.split(":")
  const [insightRows, groupRows] = await Promise.all([
    fetchChatGptRawRecords(db, actor, ["ad_group_insights"], range, connectionId),
    fetchChatGptRawRecords(db, actor, ["ad_groups"], null, connectionId),
  ])
  const insights = chatGptInsightsByEntity(insightRows)
  return groupRows
    .filter((row) => String(row.payload.campaign_id ?? "") === externalCampaignId)
    .map((meta) => chatGptRow(meta, insights, "adGroup", campaignId))
}

async function fetchChatGptAdRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  adGroupId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, , externalGroupId] = adGroupId.split(":")
  const [insightRows, adRows] = await Promise.all([
    fetchChatGptRawRecords(db, actor, ["ad_insights"], range, connectionId),
    fetchChatGptRawRecords(db, actor, ["ads"], null, connectionId),
  ])
  const insights = chatGptInsightsByEntity(insightRows)
  return adRows
    .filter((row) => String(row.payload.ad_group_id ?? "") === externalGroupId)
    .map((meta) => chatGptRow(meta, insights, "ad", adGroupId))
}

// -- Snapchat Ads ----------------------------------------------------------------------------
// snapchat_records already unifies all 3 granularities under one 'stats' entity_type, with a
// `level` field in the payload distinguishing campaign/ad_squad/ad -- unlike Meta/TikTok, no
// per-granularity entity_type split was needed here (already built that way, see migration
// 027_snapchat_ad_squads.sql). Snapchat's STATS_FIELDS ("spend,impressions,swipes,
// swipe_up_percent") has no clicks field by that name -- "swipes" (swipe-up interactions) is
// the closest equivalent, mapped to the shared row's `clicks` field. No conversions/revenue
// field is synced for Snapchat at all today, so both stay 0, matching TikTok's already-
// accepted "real metrics only, not guessed ones" precedent from Phase 3.

interface SnapchatRawRecordRow {
  connection_id: string
  customer_id: string
  entity_type: string
  entity_id: string
  record_date: string
  payload: Record<string, unknown>
  currency_code?: string | null
  [key: string]: unknown
}

async function fetchSnapchatRawRecords(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  entityTypes: string[],
  range: DateRange | null,
  connectionId?: string
): Promise<SnapchatRawRecordRow[]> {
  // See fetchMetaRawRecords' comment: built conditionally to sidestep a pg-mem-only
  // limitation with "$N IS NULL OR ..." combined with ANY(...) across a JOIN.
  const conditions = [
    "r.entity_type = ANY($1::text[])",
    "conn.organization_id = $2",
    "conn.deleted_at IS NULL",
    "conn.status = 'connected'",
  ]
  const values: unknown[] = [entityTypes, actor.organizationId]
  if (actor.workspaceId) {
    values.push(actor.workspaceId)
    conditions.push(`conn.workspace_id = $${values.length}`)
  }
  if (connectionId) {
    values.push(connectionId)
    conditions.push(`r.connection_id = $${values.length}`)
  }
  if (range) {
    values.push(range.startDateSql)
    conditions.push(`r.record_date >= $${values.length}::date`)
    values.push(range.endDateSql)
    conditions.push(`r.record_date <= $${values.length}::date`)
  }
  values.push(MAX_ROWS_PER_LEVEL)

  const result = await db.query<SnapchatRawRecordRow>(
    `
    SELECT r.connection_id, r.customer_id, r.entity_type, r.entity_id, r.record_date, r.payload,
           sa.currency_code
    FROM snapchat_records r
    JOIN snapchat_oauth_connections conn ON conn.id = r.connection_id
    -- Real per-account currency, captured from Snapchat's ad account API (see
    -- snapchat-oauth/service.ts) but never joined into this aggregation before.
    LEFT JOIN snapchat_ads_accounts sa
      ON sa.connection_id = r.connection_id AND sa.account_id = r.customer_id
    WHERE ${conditions.join(" AND ")}
    LIMIT $${values.length}
    `,
    values
  )
  return result.rows
}

function reduceSnapchatStats(rows: SnapchatRawRecordRow[]) {
  let spend = 0
  let impressions = 0
  let swipes = 0
  let pageViews = 0
  let signUps = 0
  let purchases = 0
  let purchaseValue = 0
  let latestDate: string | null = null

  for (const row of rows) {
    // Snap's Marketing API reports all monetary values in micro-currency:
    // 1,000,000 micro = 1.00 in the ad account's currency (same convention as
    // Google Ads' cost_micros). impressions/swipes are already real counts.
    spend += (Number(row.payload.spend) || 0) / 1_000_000
    impressions += Number(row.payload.impressions) || 0
    swipes += Number(row.payload.swipes) || 0
    pageViews += Number(row.payload.conversion_page_views) || 0
    signUps += Number(row.payload.conversion_sign_ups) || 0
    purchases += Number(row.payload.conversion_purchases) || 0
    purchaseValue += (Number(row.payload.conversion_purchases_value) || 0) / 1_000_000
    const startTime =
      typeof row.payload.startTime === "string" ? row.payload.startTime.slice(0, 10) : null
    if (startTime && (!latestDate || startTime > latestDate)) {
      latestDate = startTime
    }
  }

  return { spend, impressions, swipes, pageViews, signUps, purchases, purchaseValue, latestDate }
}

// The numbers every Snapchat row (campaign, ad set, ad) shares. A "result" is what the pixel
// counted as a sign-up or a purchase; rows synced before those fields were requested simply
// carry zeros until the next sync rewrites them.
function snapchatMetrics(reduced: ReturnType<typeof reduceSnapchatStats>) {
  return {
    spend: reduced.spend,
    clicks: reduced.swipes,
    impressions: reduced.impressions,
    conversions: reduced.signUps + reduced.purchases,
    purchases: reduced.purchases,
    purchaseValue: reduced.purchaseValue,
    revenue: reduced.purchaseValue,
    pageViews: reduced.pageViews,
  }
}

function snapchatDailyBudget(payload: Record<string, unknown>): number | null {
  const micro = Number(payload.daily_budget_micro)
  return Number.isFinite(micro) && micro > 0 ? micro / 1_000_000 : null
}

async function fetchSnapchatCampaignRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange
): Promise<CampaignPerformanceRow[]> {
  const [statRows, campaignRows] = await Promise.all([
    fetchSnapchatRawRecords(db, actor, ["stats"], range),
    // No date filter -- a real, connected campaign with zero stat rows in the selected window
    // (paused, or just quiet that period) must still appear with real zeros, not vanish
    // entirely. This is the canonical set; stats are LEFT-matched onto it.
    fetchSnapchatRawRecords(db, actor, ["campaigns"], null),
  ])

  const statsByKey = new Map<string, SnapchatRawRecordRow[]>()
  for (const row of statRows) {
    if (row.payload.level !== "campaign") continue
    const campaignId = String(row.payload.entityId ?? "")
    if (!campaignId) continue
    const key = `${row.connection_id}:${campaignId}`
    const existing = statsByKey.get(key)
    if (existing) {
      existing.push(row)
    } else {
      statsByKey.set(key, [row])
    }
  }

  return campaignRows.map((meta) => {
    const connectionId = meta.connection_id
    const campaignId = meta.entity_id
    const key = `${connectionId}:${campaignId}`
    const name = String(meta.payload.name ?? campaignId)
    const status = snapchatDisplayStatus(meta.payload)
    const objective = (meta.payload.objective as string | undefined) ?? null
    const reduced = reduceSnapchatStats(statsByKey.get(key) ?? [])
    const customerId = meta.customer_id

    return finalizeRow({
      ...zeroRow({
        id: `snapchat_ads:${connectionId}:${customerId}:${campaignId}`,
        parentId: null,
        platform: "Snapchat",
        level: "campaign",
        name,
        status,
        objective,
        activityDate: reduced.latestDate,
        currency: meta.currency_code ?? null,
      }),
      ...snapchatMetrics(reduced),
      dailyBudget: snapchatDailyBudget(meta.payload),
      cpm:
        reduced.impressions > 0
          ? Number(((reduced.spend / reduced.impressions) * 1000).toFixed(2))
          : 0,
    })
  })
}

async function fetchSnapchatAdGroupRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  campaignId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalCampaignId] = campaignId.split(":")
  const [statRows, adSquadRows] = await Promise.all([
    fetchSnapchatRawRecords(db, actor, ["stats"], range, connectionId),
    // No date filter -- see fetchSnapchatCampaignRows' comment.
    fetchSnapchatRawRecords(db, actor, ["ad_squads"], null, connectionId),
  ])

  const statsByAdSquadId = new Map<string, SnapchatRawRecordRow[]>()
  for (const row of statRows) {
    if (row.payload.level !== "ad_squad") continue
    const adSquadId = String(row.payload.entityId ?? "")
    if (!adSquadId) continue
    const existing = statsByAdSquadId.get(adSquadId)
    if (existing) {
      existing.push(row)
    } else {
      statsByAdSquadId.set(adSquadId, [row])
    }
  }

  return adSquadRows
    .filter((row) => String(row.payload.campaign_id ?? "") === externalCampaignId)
    .map((meta) => {
      const adSquadId = meta.entity_id
      const name = String(meta.payload.name ?? adSquadId)
      const status = snapchatDisplayStatus(meta.payload)
      const reduced = reduceSnapchatStats(statsByAdSquadId.get(adSquadId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `snapchat_ads:${connectionId}:${customerId}:${adSquadId}`,
          parentId: campaignId,
          platform: "Snapchat",
          level: "adGroup",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
          currency: meta.currency_code ?? null,
        }),
        ...snapchatMetrics(reduced),
        dailyBudget: snapchatDailyBudget(meta.payload),
      })
    })
}

async function fetchSnapchatAdRows(
  db: PostgresDatabase,
  actor: AuthenticatedActor,
  range: DateRange,
  adGroupId: string
): Promise<CampaignPerformanceRow[]> {
  const [, connectionId, customerId, externalAdSquadId] = adGroupId.split(":")
  const [statRows, adRows] = await Promise.all([
    fetchSnapchatRawRecords(db, actor, ["stats"], range, connectionId),
    // No date filter -- see fetchSnapchatCampaignRows' comment.
    fetchSnapchatRawRecords(db, actor, ["ads"], null, connectionId),
  ])

  const statsByAdId = new Map<string, SnapchatRawRecordRow[]>()
  for (const row of statRows) {
    if (row.payload.level !== "ad") continue
    const adId = String(row.payload.entityId ?? "")
    if (!adId) continue
    const existing = statsByAdId.get(adId)
    if (existing) {
      existing.push(row)
    } else {
      statsByAdId.set(adId, [row])
    }
  }

  return adRows
    .filter((row) => String(row.payload.ad_squad_id ?? "") === externalAdSquadId)
    .map((meta) => {
      const adId = meta.entity_id
      const name = String(meta.payload.name ?? adId)
      const status = snapchatDisplayStatus(meta.payload)
      const reduced = reduceSnapchatStats(statsByAdId.get(adId) ?? [])

      return finalizeRow({
        ...zeroRow({
          id: `snapchat_ads:${connectionId}:${customerId}:${adId}`,
          parentId: adGroupId,
          platform: "Snapchat",
          level: "ad",
          name,
          status,
          objective: null,
          activityDate: reduced.latestDate,
          currency: meta.currency_code ?? null,
        }),
        ...snapchatMetrics(reduced),
        dailyBudget: snapchatDailyBudget(meta.payload),
      })
    })
}

// -- Aggregation service ---------------------------------------------------------------------

function sumRows(rows: CampaignPerformanceRow[]) {
  return rows.reduce(
    (acc, row) => ({
      spend: acc.spend + row.spend,
      revenue: acc.revenue + row.revenue,
      conversions: acc.conversions + row.conversions,
      clicks: acc.clicks + row.clicks,
      impressions: acc.impressions + row.impressions,
      activeCampaigns:
        acc.activeCampaigns + (bucketCampaignStatus(row.status) === "Active" ? 1 : 0),
    }),
    { spend: 0, revenue: 0, conversions: 0, clicks: 0, impressions: 0, activeCampaigns: 0 }
  )
}

// Currency-aware sibling of sumRows -- when a target currency is supplied, each row's spend/
// revenue is converted via convertToOrgCurrency (same-currency no-op, real USD<->SAR peg, or
// null for any other real currency we have no rate for). Rows that can't be converted are kept
// out of the main total and instead accumulated into otherCurrencies, grouped by their real
// currency, so nothing is ever silently mis-converted or dropped. With no target currency,
// delegates straight to sumRows -- byte-identical behavior for callers that don't need this.
function sumRowsWithCurrency(
  rows: CampaignPerformanceRow[],
  targetCurrency: SupportedOrgCurrency | undefined
): ReturnType<typeof sumRows> & { otherCurrencies: OtherCurrencyTotal[] } {
  if (!targetCurrency) {
    return { ...sumRows(rows), otherCurrencies: [] }
  }

  const otherCurrencies = new Map<string, OtherCurrencyTotal>()
  const totals = {
    spend: 0,
    revenue: 0,
    conversions: 0,
    clicks: 0,
    impressions: 0,
    activeCampaigns: 0,
  }

  for (const row of rows) {
    const spendResult = convertToOrgCurrency(row.spend, row.currency, targetCurrency)
    const revenueResult = convertToOrgCurrency(row.revenue, row.currency, targetCurrency)

    if (spendResult && revenueResult) {
      totals.spend += spendResult.amount
      totals.revenue += revenueResult.amount
    } else {
      const key = (row.currency ?? "UNKNOWN").toUpperCase()
      const bucket = otherCurrencies.get(key) ?? { currency: key, spend: 0, revenue: 0 }
      bucket.spend += row.spend
      bucket.revenue += row.revenue
      otherCurrencies.set(key, bucket)
    }

    totals.conversions += row.conversions
    totals.clicks += row.clicks
    totals.impressions += row.impressions
    if (bucketCampaignStatus(row.status) === "Active") {
      totals.activeCampaigns += 1
    }
  }

  return { ...totals, otherCurrencies: [...otherCurrencies.values()] }
}

export class CampaignsPerformanceAggregationService {
  constructor(private readonly db: PostgresDatabase) {}

  private async fetchAllCampaignRows(
    actor: AuthenticatedActor,
    range: DateRange
  ): Promise<CampaignPerformanceRow[]> {
    const [google, meta, tiktok, snapchat, chatGpt] = await Promise.all([
      fetchGoogleCampaignRows(this.db, actor, range),
      fetchMetaCampaignRows(this.db, actor, range),
      fetchTikTokCampaignRows(this.db, actor, range),
      fetchSnapchatCampaignRows(this.db, actor, range),
      fetchChatGptCampaignRows(this.db, actor, range),
    ])
    return [...google, ...meta, ...tiktok, ...snapchat, ...chatGpt]
  }

  // Unpaginated sibling of listCampaigns, for callers (e.g. CampaignJourneyService) that need
  // every campaign-level row in range to join against, not a page of them.
  async listAllCampaignRows(
    actor: AuthenticatedActor,
    query: CampaignPerformanceQuery
  ): Promise<CampaignPerformanceRow[]> {
    const { current } = resolveDateRange(query)
    return (await this.fetchAllCampaignRows(actor, current)).filter((row) =>
      matchesFilters(row, query)
    )
  }

  // Backs the "all time" period: the real earliest/latest activity date actually present across
  // every connected platform, never a fabricated or assumed range (audit requirement -- "never
  // assume the database contains data since the business was created"). Reuses
  // fetchAllCampaignRows itself rather than hand-rolling a parallel MIN/MAX SQL query against
  // four different platform schemas -- a wide-enough window (2015-01-01, safely before any
  // realistically connected ad account's history) covers any real data, and this call is only
  // ever made for an explicit "all time" question, not the hot path.
  // Reads MIN(date_start)/MAX(date_end) across each platform's own sync_runs bookkeeping table
  // (google_ads_sync_runs / meta_sync_runs / tiktok_ads_sync_runs / snapchat_sync_runs) rather
  // than scanning raw metric rows -- fetchAllCampaignRows' own per-campaign aggregation only ever
  // keeps MAX(metric_date) per row (see fetchGoogleCampaignRows' "activity_date"), which collapses
  // to the latest date only and silently loses the true earliest one. Every platform's sync_runs
  // table shares the exact same shape (organization_id, workspace_id, date_start, date_end,
  // status) for this reason -- it is the one place "what date range has actually been synced" is
  // recorded uniformly across platforms.
  async getDateCoverage(
    actor: AuthenticatedActor
  ): Promise<{ earliestDate: string | null; latestDate: string | null }> {
    const tables = [
      "google_ads_sync_runs",
      "meta_sync_runs",
      "tiktok_ads_sync_runs",
      "snapchat_sync_runs",
      "chatgpt_ads_sync_runs",
    ]
    const results = await Promise.all(
      tables.map((table) =>
        this.db.query<{ earliest: string | null; latest: string | null }>(
          `SELECT min(date_start) AS earliest, max(date_end) AS latest
           FROM ${table}
           WHERE organization_id = $1 AND status = 'completed'
             AND ($2::uuid IS NULL OR workspace_id = $2::uuid)`,
          [actor.organizationId, actor.workspaceId]
        )
      )
    )

    let earliest: string | null = null
    let latest: string | null = null
    for (const result of results) {
      const row = result.rows[0]
      if (!row?.earliest || !row?.latest) continue
      const rowEarliest = new Date(row.earliest).toISOString().slice(0, 10)
      const rowLatest = new Date(row.latest).toISOString().slice(0, 10)
      if (earliest === null || rowEarliest < earliest) earliest = rowEarliest
      if (latest === null || rowLatest > latest) latest = rowLatest
    }
    return { earliestDate: earliest, latestDate: latest }
  }

  async getSummary(
    actor: AuthenticatedActor,
    query: CampaignPerformanceQuery
  ): Promise<CampaignPerformanceSummary> {
    const { current, previous } = resolveDateRange(query)
    const [currentRows, previousRows] = await Promise.all([
      this.fetchAllCampaignRows(actor, current),
      this.fetchAllCampaignRows(actor, previous),
    ])

    const filteredCurrent = currentRows.filter((row) => matchesFilters(row, query))
    const currentTotals = sumRows(filteredCurrent)
    const previousTotals = sumRows(previousRows.filter((row) => matchesFilters(row, query)))

    const cpa = currentTotals.conversions > 0 ? currentTotals.spend / currentTotals.conversions : 0
    const previousCpa =
      previousTotals.conversions > 0 ? previousTotals.spend / previousTotals.conversions : 0
    const conversionRate =
      currentTotals.clicks > 0 ? (currentTotals.conversions / currentTotals.clicks) * 100 : 0
    const previousConversionRate =
      previousTotals.clicks > 0 ? (previousTotals.conversions / previousTotals.clicks) * 100 : 0
    const roas = currentTotals.spend > 0 ? currentTotals.revenue / currentTotals.spend : 0
    const previousRoas =
      previousTotals.spend > 0 ? previousTotals.revenue / previousTotals.spend : 0
    const ctr =
      currentTotals.impressions > 0 ? (currentTotals.clicks / currentTotals.impressions) * 100 : 0
    const previousCtr =
      previousTotals.impressions > 0
        ? (previousTotals.clicks / previousTotals.impressions) * 100
        : 0
    const cpc = currentTotals.clicks > 0 ? currentTotals.spend / currentTotals.clicks : 0
    const previousCpc = previousTotals.clicks > 0 ? previousTotals.spend / previousTotals.clicks : 0

    return {
      impressions: currentTotals.impressions,
      impressionsChangePct: computeChangePct(currentTotals.impressions, previousTotals.impressions),
      clicks: currentTotals.clicks,
      clicksChangePct: computeChangePct(currentTotals.clicks, previousTotals.clicks),
      ctr,
      ctrChangePct: computeChangePct(ctr, previousCtr),
      cpc,
      cpcChangePct: computeChangePct(cpc, previousCpc),
      spend: currentTotals.spend,
      spendChangePct: computeChangePct(currentTotals.spend, previousTotals.spend),
      revenue: currentTotals.revenue,
      revenueChangePct: computeChangePct(currentTotals.revenue, previousTotals.revenue),
      roas,
      roasChangePct: computeChangePct(roas, previousRoas),
      conversions: currentTotals.conversions,
      conversionsChangePct: computeChangePct(currentTotals.conversions, previousTotals.conversions),
      cpa,
      cpaChangePct: computeChangePct(cpa, previousCpa),
      conversionRate,
      conversionRateChangePct: computeChangePct(conversionRate, previousConversionRate),
      activeCampaigns: currentTotals.activeCampaigns,
      activeCampaignsChangePct: computeChangePct(
        currentTotals.activeCampaigns,
        previousTotals.activeCampaigns
      ),
    }
  }

  // The real (coarser) objective vocabulary this codebase actually buckets campaigns into --
  // see bucketCampaignObjective's own comment on why Google rows always land in "Other" (no
  // objective field synced for Google at all) and why this is 6 loose substring buckets, not a
  // precise per-platform objective taxonomy.
  // Returns every objective bucket's raw totals for all 5 campaign-tab KPIs (not just spend) so
  // the frontend's objective-breakdown panel can let the user switch which KPI drives the
  // percentage bars without a refetch -- percentage is computed client-side against whichever
  // KPI's own total is the denominator.
  async getObjectiveBreakdown(
    actor: AuthenticatedActor,
    query: CampaignPerformanceQuery
  ): Promise<
    Array<{
      objective: ReturnType<typeof bucketCampaignObjective>
      spend: number
      impressions: number
      clicks: number
      ctr: number
      cpc: number
    }>
  > {
    const { current } = resolveDateRange(query)
    const rows = (await this.fetchAllCampaignRows(actor, current)).filter((row) =>
      matchesFilters(row, query)
    )

    const buckets = new Map<ReturnType<typeof bucketCampaignObjective>, CampaignPerformanceRow[]>()
    for (const row of rows) {
      const key = bucketCampaignObjective(row.objective)
      const list = buckets.get(key) ?? []
      list.push(row)
      buckets.set(key, list)
    }

    return [...buckets.entries()]
      .map(([objective, bucketRows]) => {
        const totals = sumRows(bucketRows)
        const ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0
        const cpc = totals.clicks > 0 ? totals.spend / totals.clicks : 0
        return {
          objective,
          spend: totals.spend,
          impressions: totals.impressions,
          clicks: totals.clicks,
          ctr,
          cpc,
        }
      })
      .sort((left, right) => right.spend - left.spend)
  }

  async getPlatformBreakdown(
    actor: AuthenticatedActor,
    query: CampaignPerformanceQuery,
    targetCurrency?: SupportedOrgCurrency
  ): Promise<CampaignPerformancePlatformRow[]> {
    const { current } = resolveDateRange(query)
    const rows = (await this.fetchAllCampaignRows(actor, current)).filter((row) =>
      matchesFilters(row, query)
    )

    const platforms: CampaignPerformancePlatform[] = [
      "Google Search",
      "Google Display",
      "YouTube",
      "Meta",
      "TikTok",
      "Snapchat",
      "ChatGPT",
    ]

    return (
      platforms
        .map((platform) => {
          const subset = rows.filter((row) => row.platform === platform)
          const totals = sumRowsWithCurrency(subset, targetCurrency)
          const roas = totals.spend > 0 ? totals.revenue / totals.spend : 0

          return {
            hasCampaigns: subset.length > 0,
            row: {
              ...finalizeRow({
                ...zeroRow({
                  id: `platform:${platform}`,
                  parentId: null,
                  platform,
                  level: "campaign",
                  name: platform,
                  // "No Data" previously fired whenever none of the platform's campaigns were
                  // currently active, which wrongly labeled a platform with real, connected
                  // campaigns that just happen to be paused as if nothing was synced at all. Only
                  // a platform with genuinely zero campaign rows in range should read "No Data" --
                  // which by construction can't reach here anyway (see the hasCampaigns filter
                  // below), so this is a defensive fallback, not the common case.
                  status:
                    totals.activeCampaigns > 0
                      ? "Active"
                      : subset.length > 0
                        ? "Paused"
                        : "No Data",
                  objective: null,
                  activityDate: null,
                }),
                spend: totals.spend,
                revenue: totals.revenue,
                clicks: totals.clicks,
                conversions: totals.conversions,
                impressions: totals.impressions,
              }),
              roas,
              activeCampaigns: totals.activeCampaigns,
              otherCurrencies: totals.otherCurrencies,
            },
          }
        })
        // hasCampaigns, not "activeCampaigns > 0 || spend > 0" -- a real, connected platform
        // with real campaigns that are simply paused (or had zero spend in the selected window)
        // must still show up here, or its campaigns become unreachable through the drill-down UI
        // entirely (this is the platforms table's only entry point into them). Only a platform
        // with genuinely zero campaign rows in range (not connected, or nothing synced yet)
        // should be hidden.
        .filter((entry) => entry.hasCampaigns)
        .map((entry) => entry.row)
    )
  }

  async listCampaigns(
    actor: AuthenticatedActor,
    query: CampaignPerformanceQuery & { page?: number; pageSize?: number }
  ): Promise<CampaignPerformancePage> {
    const { current } = resolveDateRange(query)
    const rows = (await this.fetchAllCampaignRows(actor, current)).filter((row) =>
      matchesFilters(row, query)
    )

    const page = Math.max(1, query.page ?? 1)
    const pageSize = Math.max(1, Math.min(query.pageSize ?? 20, 200))
    const start = (page - 1) * pageSize
    const items = rows.slice(start, start + pageSize)

    return { items, pagination: { page, pageSize, total: rows.length } }
  }

  async listAdGroups(
    actor: AuthenticatedActor,
    campaignId: string,
    query: CampaignPerformanceQuery
  ): Promise<{ items: CampaignPerformanceRow[] }> {
    const { current } = resolveDateRange(query)
    const [platform] = campaignId.split(":")

    if (platform === "google_ads") {
      return { items: await fetchGoogleAdGroupRows(this.db, actor, current, campaignId) }
    }
    if (platform === "meta_ads") {
      return { items: await fetchMetaAdGroupRows(this.db, actor, current, campaignId) }
    }
    if (platform === "tiktok_ads") {
      return { items: await fetchTikTokAdGroupRows(this.db, actor, current, campaignId) }
    }
    if (platform === "snapchat_ads") {
      return { items: await fetchSnapchatAdGroupRows(this.db, actor, current, campaignId) }
    }
    if (platform === "chatgpt_ads") {
      return { items: await fetchChatGptAdGroupRows(this.db, actor, current, campaignId) }
    }
    return { items: [] }
  }

  async listAdsOrKeywords(
    actor: AuthenticatedActor,
    adGroupId: string,
    level: "ads" | "keywords",
    query: CampaignPerformanceQuery
  ): Promise<{ items: CampaignPerformanceRow[] }> {
    const { current } = resolveDateRange(query)
    const [platform] = adGroupId.split(":")

    if (platform === "google_ads") {
      return { items: await fetchGoogleLeafRows(this.db, actor, current, adGroupId, level) }
    }
    if (platform === "meta_ads") {
      return { items: await fetchMetaAdRows(this.db, actor, current, adGroupId) }
    }
    if (platform === "tiktok_ads") {
      return { items: await fetchTikTokAdRows(this.db, actor, current, adGroupId) }
    }
    if (platform === "snapchat_ads") {
      return { items: await fetchSnapchatAdRows(this.db, actor, current, adGroupId) }
    }
    if (platform === "chatgpt_ads") {
      return { items: await fetchChatGptAdRows(this.db, actor, current, adGroupId) }
    }
    return { items: [] }
  }
}
