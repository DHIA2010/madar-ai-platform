import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { DealStage, LeadPlatform, LeadStatus } from "./sources"

// The sales team: what each salesperson received, worked and closed, and where leads are lost.
// A lead belongs to the person named on it (owner_name); a deal to the person named on it, or to
// its lead's person when the deal names nobody. Leads are counted by the day they arrived, deals
// by the day they were opened -- both inside the chosen range.

const DAY_MS = 24 * 60 * 60 * 1000
// A new lead nobody has touched for this long is "waiting".
const WAITING_AFTER_MS = 2 * DAY_MS
// The key of the leads and deals that name nobody.
export const UNASSIGNED = ""

export interface TeamRange {
  startDate: string
  endDate: string
  start: Date
  end: Date
}

type LeadRow = {
  id: string
  full_name: string | null
  company: string | null
  owner_name: string | null
  status: LeadStatus
  platform: LeadPlatform
  lead_at: Date | string
  first_contact_at: Date | string | null
}

type DealRow = {
  id: string
  title: string
  company: string | null
  stage: DealStage
  amount: string | number
  owner_name: string | null
  lead_owner: string | null
  lost_reason: string | null
  opened_at: Date | string
  closed_at: Date | string | null
}

export interface TeamMember {
  // The matching key: the name trimmed and lowercased ("" for nobody).
  key: string
  name: string | null
  leads: number
  // Still "new".
  untouched: number
  // Still "new" two days or more after arriving.
  waiting: number
  // Moved past "new" (contacted, qualified, unqualified or converted).
  worked: number
  mql: number
  sql: number
  unqualified: number
  // Leads that became customers.
  converted: number
  deals: number
  open: number
  won: number
  lost: number
  revenue: number
  pipeline: number
  // Shares, 0..1; null when there is nothing to divide by.
  workedRate: number | null
  conversionRate: number | null
  winRate: number | null
  averageDeal: number | null
  // Days from opening a deal to winning it.
  daysToWin: number | null
  // Hours from a lead arriving to its first contact: the middle value of the leads whose
  // first contact is known (responseLeads of them).
  responseHours: number | null
  responseLeads: number
}

export interface TeamNote {
  kind:
    | "unassigned"
    | "waiting"
    | "low_win_rate"
    | "top_closer"
    | "lost_reason"
    | "overloaded"
    | "slow_follow_up"
    | "slow_response"
  name?: string | null
  count?: number
  share?: number
  teamShare?: number
  reason?: string
  hours?: number
  teamHours?: number
}

const keyOf = (name: string | null | undefined) => (name ?? "").trim().toLowerCase()
const share = (part: number, whole: number) => (whole > 0 ? part / whole : null)
const round2 = (value: number) => Math.round(value * 100) / 100
const time = (value: Date | string) => new Date(value).getTime()

function emptyMember(key: string, name: string | null): TeamMember {
  return {
    key,
    name,
    leads: 0,
    untouched: 0,
    waiting: 0,
    worked: 0,
    mql: 0,
    sql: 0,
    unqualified: 0,
    converted: 0,
    deals: 0,
    open: 0,
    won: 0,
    lost: 0,
    revenue: 0,
    pipeline: 0,
    workedRate: null,
    conversionRate: null,
    winRate: null,
    averageDeal: null,
    daysToWin: null,
    responseHours: null,
    responseLeads: 0,
  }
}

// Hours from arriving to the first contact, when that is known.
function responseOf(lead: LeadRow): number | null {
  if (!lead.first_contact_at) return null
  const hours = (time(lead.first_contact_at) - time(lead.lead_at)) / (60 * 60 * 1000)
  return hours >= 0 ? hours : null
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return Math.round(value * 10) / 10
}

function addLead(member: TeamMember, lead: LeadRow, now: number) {
  member.leads += 1
  if (lead.status === "new") {
    member.untouched += 1
    if (now - time(lead.lead_at) >= WAITING_AFTER_MS) member.waiting += 1
    return
  }
  member.worked += 1
  if (lead.status === "unqualified") member.unqualified += 1
  if (["mql", "sql", "converted"].includes(lead.status)) member.mql += 1
  if (lead.status === "sql" || lead.status === "converted") member.sql += 1
  if (lead.status === "converted") member.converted += 1
}

// Adds a deal and answers the days it took when it was won.
function addDeal(member: TeamMember, deal: DealRow): number | null {
  const amount = Number(deal.amount)
  member.deals += 1
  if (deal.stage === "won") {
    member.won += 1
    member.revenue += amount
    return deal.closed_at
      ? Math.max((time(deal.closed_at) - time(deal.opened_at)) / DAY_MS, 0)
      : null
  }
  if (deal.stage === "lost") member.lost += 1
  else {
    member.open += 1
    member.pipeline += amount
  }
  return null
}

function finish(member: TeamMember, daysToWin: number[], responses: number[] = []) {
  member.responseHours = median(responses)
  member.responseLeads = responses.length
  member.revenue = round2(member.revenue)
  member.pipeline = round2(member.pipeline)
  member.workedRate = share(member.worked, member.leads)
  member.conversionRate = share(member.converted, member.leads)
  member.winRate = share(member.won, member.won + member.lost)
  member.averageDeal = member.won > 0 ? round2(member.revenue / member.won) : null
  member.daysToWin =
    daysToWin.length > 0
      ? Math.round((daysToWin.reduce((sum, days) => sum + days, 0) / daysToWin.length) * 10) / 10
      : null
}

export class BusinessTeamService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date
  ) {}

  private async load(organizationId: string, range: TeamRange) {
    const [leads, deals] = await Promise.all([
      this.db.query<LeadRow>(
        `select id, full_name, company, owner_name, status, platform, lead_at, first_contact_at
         from biz_leads where organization_id = $1 and lead_at >= $2 and lead_at < $3`,
        [organizationId, range.start, range.end]
      ),
      this.db.query<DealRow>(
        `select d.id, d.title, d.company, d.stage, d.amount, d.owner_name, d.lost_reason,
                d.opened_at, d.closed_at, l.owner_name as lead_owner
         from biz_deals d
         left join biz_leads l on l.id = d.lead_id
         where d.organization_id = $1 and d.opened_at >= $2 and d.opened_at < $3`,
        [organizationId, range.start, range.end]
      ),
    ])
    return { leads: leads.rows, deals: deals.rows }
  }

  // Everyone's numbers for the range, the team's totals, and what stands out.
  async report(organizationId: string, range: TeamRange) {
    const { leads, deals } = await this.load(organizationId, range)
    const now = this.now().getTime()
    const members = new Map<string, TeamMember>()
    const days = new Map<string, number[]>()
    const memberOf = (name: string | null) => {
      const key = keyOf(name)
      let member = members.get(key)
      if (!member) {
        member = emptyMember(key, key ? (name as string).trim() : null)
        members.set(key, member)
        days.set(key, [])
      }
      return member
    }
    const team = emptyMember("team", null)
    const teamDays: number[] = []
    const teamResponses: number[] = []
    const responses = new Map<string, number[]>()
    const lostReasons = new Map<string, number>()
    for (const lead of leads) {
      const member = memberOf(lead.owner_name)
      addLead(member, lead, now)
      addLead(team, lead, now)
      const took = responseOf(lead)
      if (took === null) continue
      responses.set(member.key, [...(responses.get(member.key) ?? []), took])
      teamResponses.push(took)
    }
    for (const deal of deals) {
      const member = memberOf(deal.owner_name ?? deal.lead_owner)
      const took = addDeal(member, deal)
      addDeal(team, deal)
      if (took !== null) {
        days.get(member.key)?.push(took)
        teamDays.push(took)
      }
      if (deal.stage === "lost") {
        const reason = deal.lost_reason?.trim() || UNASSIGNED
        lostReasons.set(reason, (lostReasons.get(reason) ?? 0) + 1)
      }
    }
    for (const member of members.values()) {
      finish(member, days.get(member.key) ?? [], responses.get(member.key) ?? [])
    }
    finish(team, teamDays, teamResponses)

    const people = [...members.values()]
      .filter((member) => member.key !== UNASSIGNED)
      .sort((a, b) => b.revenue - a.revenue || b.won - a.won || b.leads - a.leads)
    const unassigned = members.get(UNASSIGNED) ?? null
    const reasons = [...lostReasons.entries()]
      .map(([reason, count]) => ({ reason: reason || null, count }))
      .sort((a, b) => b.count - a.count)

    return {
      range: { startDate: range.startDate, endDate: range.endDate },
      totals: team,
      members: people,
      unassigned,
      lostReasons: reasons.slice(0, 6),
      notes: notesOf(team, people, unassigned, reasons),
    }
  }

  // The short list for the overview: who closed what.
  async summary(organizationId: string, range: TeamRange) {
    const report = await this.report(organizationId, range)
    return {
      members: report.members.slice(0, 6).map((member) => ({
        key: member.key,
        name: member.name,
        leads: member.leads,
        won: member.won,
        revenue: member.revenue,
        conversionRate: member.conversionRate,
        waiting: member.waiting,
        responseHours: member.responseHours,
      })),
      unassignedLeads: report.unassigned?.leads ?? 0,
      waiting: report.totals.waiting,
      responseHours: report.totals.responseHours,
    }
  }

  // One person in detail: their numbers against the team's, where their leads come from, why
  // their deals are lost, week by week, and what is waiting on them right now.
  async member(organizationId: string, key: string, range: TeamRange) {
    const wanted = keyOf(key)
    const { leads, deals } = await this.load(organizationId, range)
    const now = this.now().getTime()
    const mine = emptyMember(wanted, null)
    const team = emptyMember("team", null)
    const mineDays: number[] = []
    const teamDays: number[] = []
    const mineResponses: number[] = []
    const teamResponses: number[] = []
    const sources = new Map<LeadPlatform, { leads: number; converted: number }>()
    const reasons = new Map<string, number>()
    const weeks = new Map<string, { leads: number; won: number; revenue: number }>()
    const weekOf = (value: Date | string) => {
      const date = new Date(value)
      // The Sunday the week starts on.
      const start = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - date.getUTCDay())
      )
      const week = start.toISOString().slice(0, 10)
      if (!weeks.has(week)) weeks.set(week, { leads: 0, won: 0, revenue: 0 })
      return weeks.get(week)!
    }
    const waiting: Array<{
      id: string
      name: string | null
      company: string | null
      platform: LeadPlatform
      leadAt: string
      days: number
    }> = []
    for (const lead of leads) {
      addLead(team, lead, now)
      const took = responseOf(lead)
      if (took !== null) teamResponses.push(took)
      if (keyOf(lead.owner_name) !== wanted) continue
      if (took !== null) mineResponses.push(took)
      if (!mine.name && wanted) mine.name = (lead.owner_name as string).trim()
      addLead(mine, lead, now)
      weekOf(lead.lead_at).leads += 1
      const source = sources.get(lead.platform) ?? { leads: 0, converted: 0 }
      source.leads += 1
      if (lead.status === "converted") source.converted += 1
      sources.set(lead.platform, source)
      const age = now - time(lead.lead_at)
      if (lead.status === "new" && age >= WAITING_AFTER_MS) {
        waiting.push({
          id: lead.id,
          name: lead.full_name,
          company: lead.company,
          platform: lead.platform,
          leadAt: new Date(lead.lead_at).toISOString(),
          days: Math.floor(age / DAY_MS),
        })
      }
    }
    const openDeals: Array<{
      id: string
      title: string
      company: string | null
      amount: number
      openedAt: string
      days: number
    }> = []
    for (const deal of deals) {
      const took = addDeal(team, deal)
      if (took !== null) teamDays.push(took)
      const owner = deal.owner_name ?? deal.lead_owner
      if (keyOf(owner) !== wanted) continue
      if (!mine.name && wanted) mine.name = (owner as string).trim()
      const mineTook = addDeal(mine, deal)
      if (mineTook !== null) mineDays.push(mineTook)
      if (deal.stage === "won") {
        const week = weekOf(deal.closed_at ?? deal.opened_at)
        week.won += 1
        week.revenue += Number(deal.amount)
      } else if (deal.stage === "lost") {
        const reason = deal.lost_reason?.trim() || UNASSIGNED
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
      } else {
        openDeals.push({
          id: deal.id,
          title: deal.title,
          company: deal.company,
          amount: Number(deal.amount),
          openedAt: new Date(deal.opened_at).toISOString(),
          days: Math.floor((now - time(deal.opened_at)) / DAY_MS),
        })
      }
    }
    finish(mine, mineDays, mineResponses)
    finish(team, teamDays, teamResponses)
    return {
      range: { startDate: range.startDate, endDate: range.endDate },
      member: mine,
      team,
      sources: [...sources.entries()]
        .map(([platform, source]) => ({ platform, ...source }))
        .sort((a, b) => b.leads - a.leads),
      lostReasons: [...reasons.entries()]
        .map(([reason, count]) => ({ reason: reason || null, count }))
        .sort((a, b) => b.count - a.count),
      weeks: [...weeks.entries()]
        .map(([week, numbers]) => ({ week, ...numbers, revenue: round2(numbers.revenue) }))
        .sort((a, b) => a.week.localeCompare(b.week)),
      waiting: waiting.sort((a, b) => b.days - a.days).slice(0, 12),
      waitingTotal: waiting.length,
      openDeals: openDeals.sort((a, b) => b.days - a.days).slice(0, 12),
    }
  }

  // The names leads and deals already carry, for the "assign to" choice.
  async names(organizationId: string) {
    const found = await this.db.query<{ owner_name: string | null }>(
      `select owner_name from biz_leads where organization_id = $1 and owner_name is not null
       union
       select owner_name from biz_deals where organization_id = $1 and owner_name is not null`,
      [organizationId]
    )
    const names = new Map<string, string>()
    for (const row of found.rows) {
      const key = keyOf(row.owner_name)
      if (key && !names.has(key)) names.set(key, (row.owner_name as string).trim())
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, "ar"))
  }
}

// What stands out, most pressing first. Small numbers say nothing, so each note asks for enough
// leads or closed deals before it speaks.
function notesOf(
  team: TeamMember,
  people: TeamMember[],
  unassigned: TeamMember | null,
  reasons: Array<{ reason: string | null; count: number }>
): TeamNote[] {
  const notes: TeamNote[] = []
  if (unassigned && unassigned.leads > 0) {
    notes.push({
      kind: "unassigned",
      count: unassigned.leads,
      share: share(unassigned.leads, team.leads) ?? 0,
    })
  }
  const slowest = [...people].sort((a, b) => b.waiting - a.waiting)[0]
  if (slowest && slowest.waiting >= 3) {
    notes.push({ kind: "waiting", name: slowest.name, count: slowest.waiting })
  }
  for (const member of people) {
    if (member.leads < 8 || member.workedRate === null || team.workedRate === null) continue
    if (member.workedRate < team.workedRate * 0.7 && member !== slowest) {
      notes.push({
        kind: "slow_follow_up",
        name: member.name,
        share: member.workedRate,
        teamShare: team.workedRate,
      })
    }
  }
  for (const member of people) {
    if (member.responseLeads < 3 || member.responseHours === null) continue
    if (team.responseHours === null || team.responseHours <= 0) continue
    if (member.responseHours >= 1 && member.responseHours > team.responseHours * 1.5) {
      notes.push({
        kind: "slow_response",
        name: member.name,
        hours: member.responseHours,
        teamHours: team.responseHours,
      })
    }
  }
  for (const member of people) {
    const closed = member.won + member.lost
    if (closed < 5 || member.winRate === null || team.winRate === null) continue
    if (member.winRate < team.winRate * 0.7) {
      notes.push({
        kind: "low_win_rate",
        name: member.name,
        share: member.winRate,
        teamShare: team.winRate,
      })
    }
  }
  if (people.length > 1) {
    const average = people.reduce((sum, member) => sum + member.leads, 0) / people.length
    const busiest = [...people].sort((a, b) => b.leads - a.leads)[0]
    if (busiest.leads >= 10 && busiest.leads > average * 1.6) {
      notes.push({
        kind: "overloaded",
        name: busiest.name,
        count: busiest.leads,
        share: share(busiest.leads, team.leads) ?? 0,
      })
    }
    const closer = [...people]
      .filter((member) => member.leads >= 5 && member.conversionRate !== null)
      .sort((a, b) => (b.conversionRate ?? 0) - (a.conversionRate ?? 0))[0]
    if (closer && (closer.conversionRate ?? 0) > 0) {
      notes.push({
        kind: "top_closer",
        name: closer.name,
        share: closer.conversionRate ?? 0,
        teamShare: team.conversionRate ?? 0,
      })
    }
  }
  const named = reasons.find((entry) => entry.reason)
  if (named && team.lost >= 3) {
    notes.push({
      kind: "lost_reason",
      reason: named.reason as string,
      count: named.count,
      share: share(named.count, team.lost) ?? 0,
    })
  }
  return notes
}
