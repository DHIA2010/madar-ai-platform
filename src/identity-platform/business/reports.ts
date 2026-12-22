import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"

// Madar Business: the ready reports. Each one is a table over the sales flow's own records --
// the leads, the deals, the customers and who was in touch -- for a chosen period, with a total
// line. They read what the pages already hold; nothing is kept for them.

const DAY_MS = 86_400_000

export type ReportFormat =
  | "text"
  | "number"
  | "money"
  | "percent"
  | "days"
  | "date"
  | "month"
  | "platform"

export interface ReportColumn {
  key: string
  label: string
  format: ReportFormat
}
export type ReportRow = Record<string, string | number | null>

export interface BusinessReport {
  key: string
  title: string
  description: string
  // False: the report shows things as they stand now, whatever the period.
  ranged: boolean
  range: { startDate: string; endDate: string }
  columns: ReportColumn[]
  rows: ReportRow[]
  totals: ReportRow | null
}

// What each report is, for the list of them.
export const BUSINESS_REPORTS = [
  {
    key: "lead-sources",
    title: "مصادر العملاء",
    description: "كل مصدر وما جاء به في الفترة: كم سجّل، كم تأهّل، كم صفقة كُسبت وإيرادها.",
    ranged: true,
    group: "العملاء المحتملون",
    category: "biz_leads",
  },
  {
    key: "lead-statuses",
    title: "حالات العملاء المحتملين",
    description: "أين يقف من سجّلوا في الفترة: جديد، تم التواصل، مؤهل، مستبعد، أو أصبح عميلًا.",
    ranged: true,
    group: "العملاء المحتملون",
    category: "biz_leads",
  },
  {
    key: "pipeline",
    title: "مسار المبيعات",
    description: "الصفقات المفتوحة الآن في كل مرحلة: عددها وقيمتها، وكم يومًا مضى عليها.",
    ranged: false,
    group: "المبيعات",
    category: "biz_sales",
  },
  {
    key: "won-lost",
    title: "الصفقات المكسوبة والخاسرة",
    description: "ما أُغلق في كل شهر من الفترة: المكسوب والخاسر وقيمتهما ونسبة الكسب.",
    ranged: true,
    group: "المبيعات",
    category: "biz_sales",
  },
  {
    key: "lost-reasons",
    title: "أسباب خسارة الصفقات",
    description: "لماذا خُسرت صفقات الفترة: كل سبب وعدد صفقاته وقيمتها.",
    ranged: true,
    group: "المبيعات",
    category: "biz_sales",
  },
  {
    key: "salespeople",
    title: "أداء المندوبين",
    description: "كل مندوب في الفترة: عملاؤه، صفقاته المفتوحة، ما كسبه وما خسره.",
    ranged: true,
    group: "الفريق",
    category: "biz_team",
  },
  {
    key: "team-activity",
    title: "نشاط الفريق",
    description: "من تواصل وكم مرة في الفترة: مكالمات، اجتماعات، مهام، تعليقات ورسائل واتساب.",
    ranged: true,
    group: "الفريق",
    category: "biz_team",
  },
  {
    key: "top-customers",
    title: "أفضل العملاء",
    description: "العملاء مرتبون بما اشتروه في الفترة، مع ما هو مفتوح معهم الآن.",
    ranged: true,
    group: "العملاء",
    category: "biz_customers",
  },
] as const

export type BusinessReportKey = (typeof BUSINESS_REPORTS)[number]["key"]

const STEP_LABEL: Record<string, string> = {
  qualification: "تأهيل",
  proposal: "عرض سعر",
  negotiation: "تفاوض",
}
const STATUS_LABEL: Record<string, string> = {
  new: "جديد",
  contacted: "تم التواصل",
  mql: "مؤهل تسويقيًا (MQL)",
  sql: "مؤهل للمبيعات (SQL)",
  unqualified: "غير مؤهل",
  converted: "أصبح عميلًا",
}
const NOBODY = "بلا مندوب"

const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100
const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null
const time = (value: unknown) => {
  if (!value) return null
  const at = new Date(value as string | Date).getTime()
  return Number.isNaN(at) ? null : at
}
const col = (key: string, label: string, format: ReportFormat = "number"): ReportColumn => ({
  key,
  label,
  format,
})

type Lead = {
  id: string
  status: string
  platform: string
  owner_name: string | null
  lead_at: Date | string
}
type Deal = {
  id: string
  lead_id: string | null
  customer_id: string | null
  company: string | null
  stage: string
  step: string | null
  stage_label: string | null
  amount: string | number
  owner_name: string | null
  lost_reason: string | null
  opened_at: Date | string
  closed_at: Date | string | null
}

export class BusinessReportsService {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  list() {
    return BUSINESS_REPORTS.map((report) => ({ ...report }))
  }

  private async leads(organizationId: string) {
    return (
      await this.db.query<Lead>(
        `select id, status, platform, owner_name, lead_at from biz_leads
         where organization_id = $1`,
        [organizationId]
      )
    ).rows
  }

  private async deals(organizationId: string) {
    return (
      await this.db.query<Deal>(
        `select id, lead_id, customer_id, company, stage, step, stage_label, amount, owner_name,
           lost_reason, opened_at, closed_at
         from biz_deals where organization_id = $1`,
        [organizationId]
      )
    ).rows
  }

  async run(
    organizationId: string,
    key: string,
    query: { startDate?: string; endDate?: string }
  ): Promise<BusinessReport> {
    const meta = BUSINESS_REPORTS.find((report) => report.key === key)
    if (!meta) throw new IdentityError("BUSINESS_NOT_FOUND", 404, "business", "Not found.")
    // The last 30 days, unless the page asked for a period.
    const today = this.now().toISOString().slice(0, 10)
    const endDate = query.endDate ?? today
    const startDate =
      query.startDate ??
      new Date(new Date(`${endDate}T00:00:00Z`).getTime() - 29 * DAY_MS).toISOString().slice(0, 10)
    const from = new Date(`${startDate}T00:00:00Z`).getTime()
    const to = new Date(`${endDate}T00:00:00Z`).getTime() + DAY_MS
    const within = (value: unknown) => {
      const at = time(value)
      return at !== null && at >= from && at < to
    }
    const body = await this.build(organizationId, meta.key, within)
    return {
      key: meta.key,
      title: meta.title,
      description: meta.description,
      ranged: meta.ranged,
      range: { startDate, endDate },
      ...body,
    }
  }

  private async build(
    organizationId: string,
    key: BusinessReportKey,
    within: (value: unknown) => boolean
  ): Promise<Pick<BusinessReport, "columns" | "rows" | "totals">> {
    switch (key) {
      case "lead-sources": {
        const leads = (await this.leads(organizationId)).filter((lead) => within(lead.lead_at))
        const deals = await this.deals(organizationId)
        const wonOf = new Map<string, { count: number; amount: number }>()
        for (const deal of deals) {
          if (deal.stage !== "won" || !deal.lead_id) continue
          const held = wonOf.get(deal.lead_id) ?? { count: 0, amount: 0 }
          held.count += 1
          held.amount += Number(deal.amount)
          wonOf.set(deal.lead_id, held)
        }
        const by = new Map<string, ReportRow>()
        const sum = { leads: 0, mql: 0, sql: 0, won: 0, revenue: 0 }
        for (const lead of leads) {
          const row = by.get(lead.platform) ?? {
            source: lead.platform,
            leads: 0,
            mql: 0,
            sql: 0,
            won: 0,
            revenue: 0,
          }
          const won = wonOf.get(lead.id)
          const qualified = ["mql", "sql", "converted"].includes(lead.status)
          const sales = ["sql", "converted"].includes(lead.status)
          row.leads = Number(row.leads) + 1
          row.mql = Number(row.mql) + (qualified ? 1 : 0)
          row.sql = Number(row.sql) + (sales ? 1 : 0)
          row.won = Number(row.won) + (won?.count ?? 0)
          row.revenue = Number(row.revenue) + (won?.amount ?? 0)
          sum.leads += 1
          sum.mql += qualified ? 1 : 0
          sum.sql += sales ? 1 : 0
          sum.won += won?.count ?? 0
          sum.revenue += won?.amount ?? 0
          by.set(lead.platform, row)
        }
        const finish = (row: ReportRow): ReportRow => ({
          ...row,
          revenue: money(row.revenue),
          qualifiedRate: share(Number(row.sql), Number(row.leads)),
          winRate: share(Number(row.won), Number(row.leads)),
        })
        return {
          columns: [
            col("source", "المصدر", "platform"),
            col("leads", "العملاء المحتملون"),
            col("mql", "مؤهلون تسويقيًا (MQL)"),
            col("sql", "مؤهلون للمبيعات (SQL)"),
            col("qualifiedRate", "نسبة التأهل للمبيعات", "percent"),
            col("won", "صفقات مكسوبة"),
            col("winRate", "نسبة الكسب", "percent"),
            col("revenue", "الإيراد", "money"),
          ],
          rows: [...by.values()]
            .map(finish)
            .sort((left, right) => Number(right.leads) - Number(left.leads)),
          totals: finish({ source: null, ...sum }),
        }
      }

      case "lead-statuses": {
        const leads = (await this.leads(organizationId)).filter((lead) => within(lead.lead_at))
        const order = ["new", "contacted", "mql", "sql", "converted", "unqualified"]
        const counts = new Map<string, number>()
        for (const lead of leads) counts.set(lead.status, (counts.get(lead.status) ?? 0) + 1)
        return {
          columns: [
            col("status", "الحالة", "text"),
            col("leads", "العملاء المحتملون"),
            col("share", "النسبة من الكل", "percent"),
          ],
          rows: order
            .filter((status) => (counts.get(status) ?? 0) > 0)
            .map((status) => ({
              status: STATUS_LABEL[status] ?? status,
              leads: counts.get(status) ?? 0,
              share: share(counts.get(status) ?? 0, leads.length),
            })),
          totals: { status: null, leads: leads.length, share: leads.length > 0 ? 100 : null },
        }
      }

      case "pipeline": {
        const open = (await this.deals(organizationId)).filter((deal) => deal.stage === "open")
        const today = this.now().getTime()
        const by = new Map<
          string,
          { count: number; amount: number; days: number; oldest: number }
        >()
        const order: string[] = []
        for (const deal of open) {
          const name = deal.stage_label ?? STEP_LABEL[deal.step ?? "qualification"] ?? "تأهيل"
          if (!by.has(name)) order.push(name)
          const held = by.get(name) ?? { count: 0, amount: 0, days: 0, oldest: 0 }
          const age = Math.max(0, Math.floor((today - (time(deal.opened_at) ?? today)) / DAY_MS))
          held.count += 1
          held.amount += Number(deal.amount)
          held.days += age
          held.oldest = Math.max(held.oldest, age)
          by.set(name, held)
        }
        // Madar's own steps keep their order. A connected CRM's stages follow how many are in each.
        const rank = (name: string) => {
          const step = Object.values(STEP_LABEL).indexOf(name)
          return step === -1 ? 10 : step
        }
        const names = order.sort(
          (left, right) =>
            rank(left) - rank(right) || (by.get(right)?.count ?? 0) - (by.get(left)?.count ?? 0)
        )
        const total = [...by.values()].reduce(
          (all, entry) => ({
            count: all.count + entry.count,
            amount: all.amount + entry.amount,
            days: all.days + entry.days,
            oldest: Math.max(all.oldest, entry.oldest),
          }),
          { count: 0, amount: 0, days: 0, oldest: 0 }
        )
        const line = (
          stage: string | null,
          entry: { count: number; amount: number; days: number; oldest: number }
        ): ReportRow => ({
          stage,
          deals: entry.count,
          amount: money(entry.amount),
          average: entry.count > 0 ? money(entry.amount / entry.count) : null,
          age: entry.count > 0 ? Math.round(entry.days / entry.count) : null,
          oldest: entry.count > 0 ? entry.oldest : null,
        })
        return {
          columns: [
            col("stage", "المرحلة", "text"),
            col("deals", "الصفقات"),
            col("amount", "القيمة", "money"),
            col("average", "متوسط الصفقة", "money"),
            col("age", "متوسط الانتظار", "days"),
            col("oldest", "أقدم صفقة", "days"),
          ],
          rows: names.map((name) => line(name, by.get(name)!)),
          totals: line(null, total),
        }
      }

      case "won-lost": {
        const closed = (await this.deals(organizationId)).filter(
          (deal) => deal.stage !== "open" && within(deal.closed_at)
        )
        const by = new Map<
          string,
          { won: number; wonAmount: number; lost: number; lostAmount: number }
        >()
        const sum = { won: 0, wonAmount: 0, lost: 0, lostAmount: 0 }
        for (const deal of closed) {
          const month = new Date(deal.closed_at as string | Date).toISOString().slice(0, 7)
          const held = by.get(month) ?? { won: 0, wonAmount: 0, lost: 0, lostAmount: 0 }
          const amount = Number(deal.amount)
          if (deal.stage === "won") {
            held.won += 1
            held.wonAmount += amount
            sum.won += 1
            sum.wonAmount += amount
          } else {
            held.lost += 1
            held.lostAmount += amount
            sum.lost += 1
            sum.lostAmount += amount
          }
          by.set(month, held)
        }
        const line = (
          month: string | null,
          entry: { won: number; wonAmount: number; lost: number; lostAmount: number }
        ): ReportRow => ({
          month: month ? `${month}-01` : null,
          won: entry.won,
          wonAmount: money(entry.wonAmount),
          lost: entry.lost,
          lostAmount: money(entry.lostAmount),
          winRate: share(entry.won, entry.won + entry.lost),
        })
        return {
          columns: [
            col("month", "الشهر", "month"),
            col("won", "مكسوبة"),
            col("wonAmount", "قيمة المكسوبة", "money"),
            col("lost", "خاسرة"),
            col("lostAmount", "قيمة الخاسرة", "money"),
            col("winRate", "نسبة الكسب", "percent"),
          ],
          rows: [...by.keys()].sort().map((month) => line(month, by.get(month)!)),
          totals: line(null, sum),
        }
      }

      case "lost-reasons": {
        const lost = (await this.deals(organizationId)).filter(
          (deal) => deal.stage === "lost" && within(deal.closed_at)
        )
        const by = new Map<string, { count: number; amount: number }>()
        let amount = 0
        for (const deal of lost) {
          const reason = deal.lost_reason?.trim() || "لم يُذكر سبب"
          const held = by.get(reason) ?? { count: 0, amount: 0 }
          held.count += 1
          held.amount += Number(deal.amount)
          amount += Number(deal.amount)
          by.set(reason, held)
        }
        return {
          columns: [
            col("reason", "السبب", "text"),
            col("deals", "الصفقات"),
            col("share", "النسبة من الخاسرة", "percent"),
            col("amount", "القيمة", "money"),
          ],
          rows: [...by.entries()]
            .sort((left, right) => right[1].count - left[1].count)
            .map(([reason, entry]) => ({
              reason,
              deals: entry.count,
              share: share(entry.count, lost.length),
              amount: money(entry.amount),
            })),
          totals: {
            reason: null,
            deals: lost.length,
            share: lost.length > 0 ? 100 : null,
            amount: money(amount),
          },
        }
      }

      case "salespeople": {
        const leads = (await this.leads(organizationId)).filter((lead) => within(lead.lead_at))
        const deals = await this.deals(organizationId)
        type Line = {
          leads: number
          open: number
          openAmount: number
          won: number
          wonAmount: number
          lost: number
        }
        const blank = (): Line => ({
          leads: 0,
          open: 0,
          openAmount: 0,
          won: 0,
          wonAmount: 0,
          lost: 0,
        })
        const by = new Map<string, Line>()
        const of = (name: string | null) => {
          const key = name?.trim() || NOBODY
          if (!by.has(key)) by.set(key, blank())
          return by.get(key)!
        }
        const sum = blank()
        for (const lead of leads) {
          of(lead.owner_name).leads += 1
          sum.leads += 1
        }
        for (const deal of deals) {
          const amount = Number(deal.amount)
          if (deal.stage === "open") {
            of(deal.owner_name).open += 1
            of(deal.owner_name).openAmount += amount
            sum.open += 1
            sum.openAmount += amount
          } else if (within(deal.closed_at)) {
            if (deal.stage === "won") {
              of(deal.owner_name).won += 1
              of(deal.owner_name).wonAmount += amount
              sum.won += 1
              sum.wonAmount += amount
            } else {
              of(deal.owner_name).lost += 1
              sum.lost += 1
            }
          }
        }
        const line = (person: string | null, entry: Line): ReportRow => ({
          person,
          leads: entry.leads,
          open: entry.open,
          openAmount: money(entry.openAmount),
          won: entry.won,
          wonAmount: money(entry.wonAmount),
          lost: entry.lost,
          winRate: share(entry.won, entry.won + entry.lost),
        })
        return {
          columns: [
            col("person", "المندوب", "text"),
            col("leads", "عملاء محتملون في الفترة"),
            col("open", "صفقات مفتوحة الآن"),
            col("openAmount", "قيمة المفتوحة", "money"),
            col("won", "مكسوبة"),
            col("wonAmount", "قيمة المكسوبة", "money"),
            col("lost", "خاسرة"),
            col("winRate", "نسبة الكسب", "percent"),
          ],
          rows: [...by.entries()]
            .map(([person, entry]) => line(person, entry))
            .sort((left, right) => Number(right.wonAmount) - Number(left.wonAmount)),
          totals: line(null, sum),
        }
      }

      case "team-activity": {
        const found = await this.db.query<{
          kind: string
          owner_name: string | null
          happened_at: Date | string
          done_at: Date | string | null
        }>(
          `select kind, owner_name, happened_at, done_at from biz_activities
           where organization_id = $1`,
          [organizationId]
        )
        const kinds = ["call", "meeting", "task", "note", "whatsapp"]
        const by = new Map<string, Record<string, number>>()
        const sum: Record<string, number> = {
          call: 0,
          meeting: 0,
          task: 0,
          note: 0,
          whatsapp: 0,
          total: 0,
        }
        for (const activity of found.rows) {
          if (!within(activity.happened_at) || !kinds.includes(activity.kind)) continue
          // A campaign's message is the company's own, not one person's.
          const person =
            activity.owner_name?.trim() || (activity.kind === "whatsapp" ? "حملات واتساب" : NOBODY)
          const held = by.get(person) ?? {
            call: 0,
            meeting: 0,
            task: 0,
            note: 0,
            whatsapp: 0,
            total: 0,
          }
          held[activity.kind] += 1
          held.total += 1
          sum[activity.kind] += 1
          sum.total += 1
          by.set(person, held)
        }
        return {
          columns: [
            col("person", "من", "text"),
            col("call", "مكالمات"),
            col("meeting", "اجتماعات"),
            col("task", "مهام"),
            col("note", "تعليقات"),
            col("whatsapp", "رسائل واتساب"),
            col("total", "المجموع"),
          ],
          rows: [...by.entries()]
            .map(([person, entry]): ReportRow => ({ person, ...entry }))
            .sort((left, right) => Number(right.total) - Number(left.total)),
          totals: { person: null, ...sum },
        }
      }

      case "top-customers": {
        const deals = await this.deals(organizationId)
        const customers = await this.db.query<{
          id: string
          name: string
          owner_name: string | null
          customer_since: Date | string | null
        }>(
          `select id, name, owner_name, customer_since from biz_customers
           where organization_id = $1`,
          [organizationId]
        )
        type Line = { won: number; wonAmount: number; open: number; openAmount: number }
        const by = new Map<string, Line>()
        const sum: Line = { won: 0, wonAmount: 0, open: 0, openAmount: 0 }
        for (const deal of deals) {
          if (!deal.customer_id) continue
          const held = by.get(deal.customer_id) ?? { won: 0, wonAmount: 0, open: 0, openAmount: 0 }
          const amount = Number(deal.amount)
          if (deal.stage === "won" && within(deal.closed_at)) {
            held.won += 1
            held.wonAmount += amount
          } else if (deal.stage === "open") {
            held.open += 1
            held.openAmount += amount
          }
          by.set(deal.customer_id, held)
        }
        const rows: ReportRow[] = []
        for (const customer of customers.rows) {
          const held = by.get(customer.id)
          // Only the ones something happened with: bought in the period, or being sold to now.
          if (!held || (held.won === 0 && held.open === 0)) continue
          sum.won += held.won
          sum.wonAmount += held.wonAmount
          sum.open += held.open
          sum.openAmount += held.openAmount
          rows.push({
            customer: customer.name,
            owner: customer.owner_name,
            since: customer.customer_since
              ? new Date(customer.customer_since).toISOString().slice(0, 10)
              : null,
            won: held.won,
            wonAmount: money(held.wonAmount),
            open: held.open,
            openAmount: money(held.openAmount),
          })
        }
        return {
          columns: [
            col("customer", "العميل", "text"),
            col("owner", "المسؤول", "text"),
            col("since", "عميل منذ", "date"),
            col("won", "صفقات مكسوبة في الفترة"),
            col("wonAmount", "ما اشتراه في الفترة", "money"),
            col("open", "صفقات مفتوحة الآن"),
            col("openAmount", "قيمة المفتوحة", "money"),
          ],
          rows: rows
            .sort(
              (left, right) =>
                Number(right.wonAmount) - Number(left.wonAmount) ||
                Number(right.openAmount) - Number(left.openAmount)
            )
            .slice(0, 200),
          totals: {
            customer: null,
            owner: null,
            since: null,
            won: sum.won,
            wonAmount: money(sum.wonAmount),
            open: sum.open,
            openAmount: money(sum.openAmount),
          },
        }
      }
    }
  }
}
