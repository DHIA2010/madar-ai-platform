import { createHash } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import type { PostgresDatabase } from "../infrastructure/postgres/database"

// Madar Business -> تحليل العملاء المحتملين.
//
// A company's potential customers, sorted by how urgent each one is, with what kind of case it
// is, one line on what happened, and what to do next.
//
// Two readers, and the page always has an answer for every lead:
//   - Plain rules, for what needs no reading: a lead nobody has spoken to (how new it is), one
//     that became a customer, one ruled out.
//   - The model, for a lead with something written on it: it is given the lead's stage, its
//     deals, its tasks and meetings, and the last lines of its history. It reads a lead once and
//     again only when something about it changes -- a new line, a task done, a deal moved, or
//     simply time passing with nobody in touch.
//
// What the model says is then checked against what is certain: a follow-up whose day has passed
// or a meeting about to happen is never left at a low priority, and a hot reading that nobody
// acted on for weeks is not left at the top.

export const BIZ_INSIGHT_CATEGORIES = [
  "hot_ready",
  "wants_demo",
  "needs_quote",
  "negotiating",
  "thinking",
  "price_objection",
  "no_answer",
  "call_later",
  "wrong_number",
  "not_interested",
  "not_qualified",
  "has_other",
  "untouched",
  "won",
  "other",
] as const
export type BizInsightCategory = (typeof BIZ_INSIGHT_CATEGORIES)[number]

// What each category means, as the model is told and as the page says it.
export const BIZ_CATEGORY_LABELS: Record<BizInsightCategory, string> = {
  hot_ready: "مهتم وجاهز للشراء",
  wants_demo: "يريد عرضًا أو اجتماعًا",
  needs_quote: "ينتظر عرض سعر",
  negotiating: "في التفاوض",
  thinking: "يفكر أو يقارن",
  price_objection: "يرى السعر مرتفعًا",
  no_answer: "لم يرد",
  call_later: "طلب التواصل لاحقًا",
  wrong_number: "رقم خاطئ أو لا يعمل",
  not_interested: "غير مهتم",
  not_qualified: "غير مناسب",
  has_other: "يتعامل مع مزوّد آخر",
  untouched: "لم يُتواصل معه بعد",
  won: "أصبح عميلًا",
  other: "أخرى",
}
// Cases with nothing left to chase: a late task on one of these does not make it urgent.
const CLOSED_CASES = new Set<BizInsightCategory>([
  "wrong_number",
  "not_interested",
  "not_qualified",
])

// 1: act now. 2: follow up soon. 3: later. 4: low. 0: won -- nothing left to chase.
export type BizInsightPriority = 0 | 1 | 2 | 3 | 4

export interface BizLeadInsightView {
  leadId: string
  name: string
  company: string | null
  phone: string | null
  status: string
  stageLabel: string
  owner: string | null
  platform: string
  campaign: string | null
  leadAt: string
  lastTouchAt: string | null
  // Comments, calls and meetings the team wrote.
  touches: number
  // The follow-up still ahead (or late), when there is one.
  next: { kind: "task" | "meeting"; title: string | null; at: string; late: boolean } | null
  openAmount: number
  priority: BizInsightPriority
  category: BizInsightCategory
  summary: string
  nextStep: string | null
  // Read by the model (false: sorted by rule).
  byAi: boolean
  // Something changed on the lead since the model read it: this is the older reading.
  stale: boolean
  // Why the priority differs from what the model said (a late follow-up, a meeting, silence).
  adjusted: string | null
}

export interface BizLeadInsightsReport {
  total: number
  // Leads with something written on them that the model has not read yet, or that changed.
  waiting: number
  aiAvailable: boolean
  run: {
    status: "idle" | "running" | "failed"
    startedAt: string | null
    finishedAt: string | null
    done: number
    total: number
    error: string | null
  }
  headline: string | null
  priorities: Array<{
    priority: BizInsightPriority
    count: number
    openAmount: number
    description: string
    categories: Array<{ category: BizInsightCategory; count: number }>
  }>
  leads: BizLeadInsightView[]
}

// ---- the model, behind an interface so tests can stand in for it ----

export interface BizAnalystLead {
  ref: number
  name: string
  stage: string
  daysOld: number
  daysSinceLastTouch: number | null
  source: string
  // "صفقة مفتوحة «عقد سنوي» 12000 ر.س في مرحلة عرض سعر", "صفقة خاسرة: السعر".
  deals: string[]
  // "مهمة متأخرة 3 أيام: إرسال العرض", "اجتماع بعد يومين: عرض توضيحي".
  followUps: string[]
  // Oldest first: "2026-12-01 (قبل 22 يومًا) | مكالمة | أحمد | لم يرد".
  timeline: string[]
}
export interface BizAnalystReading {
  ref: number
  priority: 1 | 2 | 3 | 4
  category: BizInsightCategory
  summary: string
  nextStep: string
}
export interface BizAnalystOverviewInput {
  business: string
  groups: Array<{
    priority: 1 | 2 | 3 | 4
    count: number
    categories: Array<{ label: string; count: number }>
    samples: string[]
  }>
}
export interface BizAnalystOverview {
  headline: string
  descriptions: Array<{ priority: 1 | 2 | 3 | 4; description: string }>
}
export interface BizLeadAnalyst {
  read(input: {
    business: string
    today: string
    leads: BizAnalystLead[]
  }): Promise<BizAnalystReading[]>
  overview(input: BizAnalystOverviewInput): Promise<BizAnalystOverview>
}

const readingSchema = z.object({
  leads: z.array(
    z.object({
      ref: z.number().int(),
      priority: z.number().int().min(1).max(4),
      category: z.enum(BIZ_INSIGHT_CATEGORIES),
      summary: z.string(),
      nextStep: z.string(),
    })
  ),
})
const overviewSchema = z.object({
  headline: z.string(),
  descriptions: z.array(
    z.object({ priority: z.number().int().min(1).max(4), description: z.string() })
  ),
})

const PRIORITY_RULES = `الأولوية:
1 = عاجل: فرصة قريبة تحتاج تحركًا الآن (مهتم وجاهز، طلب اتصالًا أو اجتماعًا أو عرض سعر، في التفاوض، أو وعدناه بشيء ولم ننفذه).
2 = مهم: المحادثة قائمة والاهتمام موجود لكن بلا استعجال (يفكر، يقارن، ينتظر رأي شريك، اعتراض على السعر يمكن معالجته).
3 = متابعة لاحقة: لم يرد بعد عدة محاولات، أو طلب التواصل بعد مدة، أو الاهتمام ضعيف.
4 = منخفضة: غير مهتم، غير مناسب، رقم خاطئ، يتعامل مع مزوّد آخر ولا ينوي التغيير، أو خسرناه.`

export class ClaudeBizLeadAnalyst implements BizLeadAnalyst {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async read(input: {
    business: string
    today: string
    leads: BizAnalystLead[]
  }): Promise<BizAnalystReading[]> {
    const prompt = `أنت محلل مبيعات يعمل لدى الشركة التالية وتقرأ عملاءها المحتملين.

الشركة: ${input.business}
تاريخ اليوم: ${input.today}

لكل عميل محتمل: مرحلته، مصدره، صفقاته، متابعاته القادمة أو المتأخرة، وسجل ما دوّنه فريق المبيعات على صفحته (تعليقات، مكالمات، اجتماعات، مهام).

اقرأ كل عميل وأعطِ:
- priority: رقم من 1 إلى 4.
- category: واحدة فقط من القائمة.
- summary: جملة عربية واحدة قصيرة (حتى 140 حرفًا) تقول ماذا حدث مع العميل فعلًا، من السجل نفسه.
- nextStep: الخطوة التالية المقترحة لموظف المبيعات، جملة قصيرة عملية ومحددة (حتى 90 حرفًا).

${PRIORITY_RULES}

الفئات:
${BIZ_INSIGHT_CATEGORIES.filter((key) => key !== "untouched" && key !== "won")
  .map((key) => `- ${key}: ${BIZ_CATEGORY_LABELS[key]}`)
  .join("\n")}

قواعد الدقة:
- اعتمد على المكتوب فقط. لا تخترع اسمًا أو مبلغًا أو موعدًا أو وعدًا غير موجود في السجل. إذا كان السجل لا يكفي للحكم فقل ذلك في summary واختر other بأولوية 2 أو 3.
- آخر ما حدث أهم مما قبله. عميل قال «غير مهتم» ثم عاد وطلب عرضًا هو مهتم.
- «لم يرد» مرة واحدة حديثًا ليست كعدة محاولات على أسابيع: الأولى أولوية 2 أو 3 مع اقتراح محاولة أخرى، والثانية 3 أو 4.
- مهمة متأخرة أو وعد بالمتابعة لم يُنفّذ: اذكره في summary وارفع الأولوية.
- صفقة مفتوحة بمبلغ كبير أو في مرحلة متقدمة ترفع الأولوية؛ صفقة خاسرة تخفضها ما لم يعد العميل بعدها.
- nextStep يجب أن يطابق الحالة: لا تقترح الاتصال برقم خاطئ، ولا عرض سعر لمن قال إنه غير مهتم.
- أعد كل عميل مرة واحدة بالرقم ref نفسه، ولا تترك أحدًا.

العملاء:
${input.leads
  .map(
    (lead) => `### ref ${lead.ref} — ${lead.name}
المرحلة: ${lead.stage} | المصدر: ${lead.source} | منذ الوصول: ${lead.daysOld} يوم | منذ آخر تواصل: ${lead.daysSinceLastTouch === null ? "لا يوجد" : `${lead.daysSinceLastTouch} يوم`}
الصفقات: ${lead.deals.join("؛ ") || "لا شيء"}
المتابعات: ${lead.followUps.join("؛ ") || "لا شيء"}
السجل:
${lead.timeline.join("\n") || "—"}`
  )
  .join("\n\n")}`

    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(readingSchema) },
      messages: [{ role: "user", content: prompt }],
    })
    if (!response.parsed_output) {
      throw new Error(`Lead reading failed (stop_reason: ${response.stop_reason}).`)
    }
    return response.parsed_output.leads.map((entry) => ({
      ref: entry.ref,
      priority: entry.priority as 1 | 2 | 3 | 4,
      category: entry.category,
      summary: entry.summary,
      nextStep: entry.nextStep,
    }))
  }

  async overview(input: BizAnalystOverviewInput): Promise<BizAnalystOverview> {
    const prompt = `أنت محلل مبيعات يعمل لدى الشركة التالية. هذه نتيجة تصنيف عملائها المحتملين حسب الأولوية.

الشركة: ${input.business}

${PRIORITY_RULES}

اكتب بالعربية:
- headline: جملتان على الأكثر تلخصان الصورة العامة لمدير المبيعات: أين يقف هؤلاء العملاء وما أهم ما يجب فعله اليوم.
- لكل أولوية description: وصف قصير (حتى 170 حرفًا) لما يحدث في هذه الفئة: ما الغالب عليها ولماذا، من الأرقام والأمثلة فقط، بلا مجاملة وبلا كلام عام. لا تذكر رقمًا غير موجود أدناه.

${input.groups
  .map(
    (group) => `## أولوية ${group.priority} — ${group.count} عميل
الفئات: ${group.categories.map((entry) => `${entry.label} (${entry.count})`).join("، ") || "لا شيء"}
أمثلة مما حدث:
${group.samples.map((sample) => `- ${sample}`).join("\n") || "- لا شيء"}`
  )
  .join("\n\n")}`

    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 2500,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(overviewSchema) },
      messages: [{ role: "user", content: prompt }],
    })
    if (!response.parsed_output) {
      throw new Error(`Lead overview failed (stop_reason: ${response.stop_reason}).`)
    }
    return {
      headline: response.parsed_output.headline,
      descriptions: response.parsed_output.descriptions.map((entry) => ({
        priority: entry.priority as 1 | 2 | 3 | 4,
        description: entry.description,
      })),
    }
  }
}

// ---- the service ----

type Row = Record<string, unknown>
interface Line {
  kind: string
  subject: string | null
  body: string | null
  by: string | null
  at: Date
  doneAt: Date | null
}
interface Deal {
  title: string
  stage: string
  stageLabel: string | null
  amount: number
  lostReason: string | null
  at: Date
}

const DAY_MS = 24 * 60 * 60_000
const BATCH = 12
// The most leads one company's page reads, newest first, and the most one run sends the model.
const MOST_LEADS = 3000
const MOST_PER_RUN = 600
// A run that began this long ago and never finished was cut off (a deploy): it can start again.
const STUCK_MS = 20 * 60_000
const KIND_LABEL: Record<string, string> = {
  note: "تعليق",
  call: "مكالمة",
  meeting: "اجتماع",
  task: "مهمة",
}
const STATUS_LABEL: Record<string, string> = {
  new: "جديد",
  contacted: "تم التواصل",
  mql: "مؤهل تسويقيًا",
  sql: "في مسار المبيعات",
  unqualified: "غير مؤهل",
  converted: "أصبح عميلًا",
}
const PLATFORM_LABEL: Record<string, string> = {
  google_ads: "إعلانات جوجل",
  meta_ads: "إعلانات ميتا",
  snapchat_ads: "إعلانات سناب شات",
  tiktok_ads: "إعلانات تيك توك",
  chatgpt_ads: "إعلانات ChatGPT",
  organic: "بحث مجاني",
  social: "شبكات اجتماعية",
  email: "بريد إلكتروني",
  referral: "إحالة",
  direct: "زيارة مباشرة",
  other: "أخرى",
  unknown: "غير معروف",
}

const date = (value: unknown) => (value instanceof Date ? value : new Date(String(value)))
const text = (value: unknown) =>
  value === null || value === undefined || value === "" ? null : String(value)
const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
const daysWord = (days: number) =>
  days === 0
    ? "اليوم"
    : days === 1
      ? "يوم"
      : days === 2
        ? "يومين"
        : `${days} ${days <= 10 ? "أيام" : "يومًا"}`
// How long nobody has been in touch, in steps: a lead moves to the next step as it goes quiet,
// which is what makes the model read it again.
const quietStep = (days: number | null) =>
  days === null
    ? "-"
    : days <= 2
      ? "0"
      : days <= 7
        ? "1"
        : days <= 14
          ? "2"
          : days <= 30
            ? "3"
            : "4"

interface Loaded {
  id: string
  row: Row
  lines: Line[]
  deals: Deal[]
  touches: number
  lastTouchAt: Date | null
  next: BizLeadInsightView["next"]
  openTasks: number
  openAmount: number
  signature: string
}
type Verdict = Pick<
  BizLeadInsightView,
  "priority" | "category" | "summary" | "nextStep" | "adjusted"
>

export class BusinessLeadInsightsService {
  // The run of each company in this process, so two presses are one run.
  private readonly running = new Map<string, Promise<void>>()

  constructor(
    private readonly db: PostgresDatabase,
    // The model; absent where the server has no key for it. Swapped in tests.
    public analyst: BizLeadAnalyst | null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // Every potential customer of the company with what is written on it.
  private async load(organizationId: string): Promise<Loaded[]> {
    const leads = await this.db.query<Row>(
      `select * from biz_leads where organization_id = $1
       order by lead_at desc, id limit ${MOST_LEADS}`,
      [organizationId]
    )
    if (leads.rows.length === 0) return []
    const [activities, deals] = await Promise.all([
      this.db.query<Row>(
        `select lead_id, kind, subject, body, owner_name, happened_at, done_at
         from biz_activities where organization_id = $1 and lead_id is not null
         order by happened_at asc`,
        [organizationId]
      ),
      this.db.query<Row>(
        `select lead_id, title, stage, stage_label, amount, lost_reason, opened_at, closed_at
         from biz_deals where organization_id = $1 and lead_id is not null
         order by opened_at asc`,
        [organizationId]
      ),
    ])
    const linesOf = new Map<string, Line[]>()
    for (const row of activities.rows) {
      const list = linesOf.get(String(row.lead_id)) ?? []
      list.push({
        kind: String(row.kind),
        subject: text(row.subject),
        body: text(row.body),
        by: text(row.owner_name),
        at: date(row.happened_at),
        doneAt: row.done_at ? date(row.done_at) : null,
      })
      linesOf.set(String(row.lead_id), list)
    }
    const dealsOf = new Map<string, Deal[]>()
    for (const row of deals.rows) {
      const list = dealsOf.get(String(row.lead_id)) ?? []
      list.push({
        title: String(row.title),
        stage: String(row.stage),
        stageLabel: text(row.stage_label),
        amount: Number(row.amount ?? 0),
        lostReason: text(row.lost_reason),
        at: date(row.closed_at ?? row.opened_at),
      })
      dealsOf.set(String(row.lead_id), list)
    }
    const now = this.now().getTime()
    return leads.rows.map((row) => {
      const id = String(row.id)
      const lines = linesOf.get(id) ?? []
      const leadDeals = dealsOf.get(id) ?? []
      // Still ahead: a task not ticked, a meeting whose time has not come.
      const ahead = (line: Line) =>
        (line.kind === "task" && line.doneAt === null) ||
        (line.kind === "meeting" && line.at.getTime() > now)
      const waiting = lines.filter(ahead).sort((a, b) => a.at.getTime() - b.at.getTime())
      // A touch: something the team did with the person (not a task still waiting).
      const done = lines.filter((line) => !ahead(line))
      const touched = done.filter((line) => line.kind !== "task")
      const lastTouchAt = touched.length ? touched[touched.length - 1].at : null
      const first = waiting[0]
      const lastLine = lines.length ? lines[lines.length - 1] : null
      const quiet = lastTouchAt ? Math.floor((now - lastTouchAt.getTime()) / DAY_MS) : null
      return {
        id,
        row,
        lines,
        deals: leadDeals,
        touches: touched.length,
        lastTouchAt,
        next: first
          ? {
              kind: first.kind === "meeting" ? "meeting" : "task",
              title: first.subject,
              at: first.at.toISOString(),
              late: first.at.getTime() < now,
            }
          : null,
        openTasks: waiting.filter((line) => line.kind === "task").length,
        openAmount: leadDeals
          .filter((deal) => deal.stage === "open")
          .reduce((sum, deal) => sum + deal.amount, 0),
        signature: createHash("sha1")
          .update(
            [
              row.status,
              row.status_label ?? "",
              lines.length,
              lastLine?.at.toISOString() ?? "",
              lines.filter((line) => line.doneAt !== null).length,
              waiting.filter((line) => line.at.getTime() < now).length,
              leadDeals
                .map((deal) => `${deal.stage}:${deal.stageLabel ?? ""}:${deal.amount}`)
                .join(","),
              quietStep(quiet),
            ].join("|")
          )
          .digest("hex"),
      }
    })
  }

  // A lead the model has nothing to read on: sorted by what is certain. null: the model reads it.
  private byRule(lead: Loaded): Verdict | null {
    const row = lead.row
    if (row.status === "converted") {
      return {
        priority: 0,
        category: "won",
        summary: "أصبح عميلًا.",
        nextStep: null,
        adjusted: null,
      }
    }
    // Something is written about them, or they are in a deal: that is for the model.
    if (lead.touches > 0 || lead.deals.length > 0) return null
    if (row.status === "unqualified") {
      return {
        priority: 4,
        category: "not_qualified",
        summary: "عُلِّم كغير مؤهل دون أن يُكتب سبب في سجله.",
        nextStep: null,
        adjusted: null,
      }
    }
    const days = Math.max(
      0,
      Math.floor((this.now().getTime() - date(row.lead_at).getTime()) / DAY_MS)
    )
    const since = days === 0 ? "اليوم" : days === 1 ? "أمس" : `منذ ${daysWord(days)}`
    if (lead.next?.kind === "meeting") {
      return {
        priority: 1,
        category: "wants_demo",
        summary: `له اجتماع قادم ولم يُسجَّل معه أي تواصل بعد (وصل ${since}).`,
        nextStep: "أكّدوا موعد الاجتماع معه وجهّزوا العرض.",
        adjusted: null,
      }
    }
    if (lead.next?.late) {
      return {
        priority: 1,
        category: "untouched",
        summary: `مهمة متابعته فات موعدها ولم يتواصل معه أحد بعد (وصل ${since}).`,
        nextStep: "نفّذوا المهمة المتأخرة اليوم.",
        adjusted: null,
      }
    }
    if (days <= 2) {
      return {
        priority: 1,
        category: "untouched",
        summary: `عميل جديد لم يُتواصل معه بعد (وصل ${since}).`,
        nextStep: "اتصلوا به الآن: الأيام الأولى هي الأفضل.",
        adjusted: null,
      }
    }
    if (days <= 7) {
      return {
        priority: 2,
        category: "untouched",
        summary: `لم يُتواصل معه بعد وقد وصل ${since}.`,
        nextStep: "اتصلوا به هذا الأسبوع قبل أن يبرد اهتمامه.",
        adjusted: null,
      }
    }
    return {
      priority: 3,
      category: "untouched",
      summary: `وصل ${since} ولم يتواصل معه أحد.`,
      nextStep: "جرّبوا رسالة قصيرة ثم اتصالًا واحدًا.",
      adjusted: null,
    }
  }

  // Used where the model is not there or has not read the lead yet: its stage and the last line
  // written, so the lead is never missing from the page.
  private fallback(lead: Loaded, stageLabel: string): Verdict {
    const lost = lead.deals.filter((deal) => deal.stage === "lost")
    const open = lead.deals.filter((deal) => deal.stage === "open")
    const lastNote = [...lead.lines].reverse().find((line) => line.kind !== "task" && line.subject)
    const said = lastNote?.subject ? `آخر ما دُوِّن: ${clip(lastNote.subject, 90)}` : null
    if (lead.row.status === "unqualified") {
      return {
        priority: 4,
        category: "not_qualified",
        summary: said ?? "عُلِّم كغير مؤهل.",
        nextStep: null,
        adjusted: null,
      }
    }
    if (open.length === 0 && lost.length > 0) {
      const reason = lost[lost.length - 1].lostReason
      return {
        priority: 4,
        category: "not_interested",
        summary: reason ? `خسرنا صفقته: ${clip(reason, 100)}` : "خسرنا صفقته.",
        nextStep: null,
        adjusted: null,
      }
    }
    return {
      priority: open.length > 0 ? 1 : 2,
      category: open.length > 0 ? "negotiating" : "other",
      summary: said ?? `في مرحلة «${stageLabel}».`,
      nextStep: null,
      adjusted: null,
    }
  }

  // What is certain overrides what the model judged: a meeting about to happen or a follow-up
  // whose day passed is urgent whatever the comments say, and a hot reading nobody acted on for
  // weeks is no longer hot.
  private settle(lead: Loaded, verdict: Verdict): Verdict {
    if (verdict.priority === 0) return verdict
    const now = this.now().getTime()
    const closed = CLOSED_CASES.has(verdict.category)
    const next = lead.next
    if (next && !closed) {
      const inDays = Math.ceil((new Date(next.at).getTime() - now) / DAY_MS)
      if (next.kind === "meeting" && inDays <= 3 && verdict.priority > 1) {
        return { ...verdict, priority: 1, adjusted: "اجتماع قريب" }
      }
      if (next.late && verdict.priority > 1) {
        const late = Math.max(1, Math.floor((now - new Date(next.at).getTime()) / DAY_MS))
        return {
          ...verdict,
          priority: verdict.priority === 4 ? 2 : 1,
          adjusted: `متابعة متأخرة ${daysWord(late)}`,
        }
      }
    }
    // Rated urgent, with nothing planned and nobody in touch for a long while.
    const quiet = lead.lastTouchAt ? Math.floor((now - lead.lastTouchAt.getTime()) / DAY_MS) : null
    if (verdict.priority === 1 && !next && quiet !== null && quiet > 21 && lead.openAmount === 0) {
      return { ...verdict, priority: 2, adjusted: `بلا تواصل منذ ${daysWord(quiet)}` }
    }
    return verdict
  }

  private async state(organizationId: string): Promise<Row> {
    await this.db.query(
      `insert into biz_insight_state (organization_id) values ($1)
       on conflict (organization_id) do nothing`,
      [organizationId]
    )
    const found = await this.db.query<Row>(
      `select * from biz_insight_state where organization_id = $1`,
      [organizationId]
    )
    return found.rows[0]
  }

  async report(organizationId: string): Promise<BizLeadInsightsReport> {
    const [loaded, kept, state] = await Promise.all([
      this.load(organizationId),
      this.db.query<Row>(`select * from biz_lead_insights where organization_id = $1`, [
        organizationId,
      ]),
      this.state(organizationId),
    ])
    const insights = new Map(kept.rows.map((row) => [String(row.lead_id), row]))
    let waiting = 0
    const leads: BizLeadInsightView[] = loaded.map((lead) => {
      const row = lead.row
      const status = String(row.status)
      const stageLabel = text(row.status_label) ?? STATUS_LABEL[status] ?? status
      const base = {
        leadId: lead.id,
        name: text(row.full_name) ?? text(row.company) ?? text(row.email) ?? text(row.phone) ?? "—",
        company: text(row.full_name) ? text(row.company) : null,
        phone: text(row.phone),
        status,
        stageLabel,
        owner: text(row.owner_name),
        platform: String(row.platform ?? "unknown"),
        campaign: text(row.utm_campaign),
        leadAt: date(row.lead_at).toISOString(),
        lastTouchAt: lead.lastTouchAt?.toISOString() ?? null,
        touches: lead.touches,
        next: lead.next,
        openAmount: lead.openAmount,
      }
      const ruled = this.byRule(lead)
      if (ruled) return { ...base, ...ruled, byAi: false, stale: false }
      const read = insights.get(lead.id)
      if (!read) {
        waiting += 1
        return {
          ...base,
          ...this.settle(lead, this.fallback(lead, stageLabel)),
          byAi: false,
          stale: false,
        }
      }
      const stale = String(read.signature) !== lead.signature
      if (stale) waiting += 1
      return {
        ...base,
        ...this.settle(lead, {
          priority: Number(read.priority) as BizInsightPriority,
          category: String(read.category) as BizInsightCategory,
          summary: String(read.summary),
          nextStep: text(read.next_step),
          adjusted: null,
        }),
        byAi: true,
        stale,
      }
    })

    const overview = (state.overview as Record<string, string> | null) ?? {}
    const priorities = ([1, 2, 3, 4, 0] as BizInsightPriority[]).map((priority) => {
      const inside = leads.filter((lead) => lead.priority === priority)
      const counts = new Map<BizInsightCategory, number>()
      for (const lead of inside) counts.set(lead.category, (counts.get(lead.category) ?? 0) + 1)
      const categories = [...counts.entries()]
        .map(([category, count]) => ({ category, count }))
        .sort((left, right) => right.count - left.count)
      const written = overview[String(priority)]
      return {
        priority,
        count: inside.length,
        openAmount: inside.reduce((sum, lead) => sum + lead.openAmount, 0),
        // The model's words when it has written them; else what the numbers themselves say.
        description:
          written ??
          (categories.length
            ? `الغالب: ${categories
                .slice(0, 3)
                .map((entry) => `${BIZ_CATEGORY_LABELS[entry.category]} (${entry.count})`)
                .join("، ")}.`
            : "لا يوجد عملاء في هذه الفئة."),
        categories,
      }
    })

    const startedAt = state.started_at ? date(state.started_at) : null
    const stuck =
      state.status === "running" &&
      !this.running.has(organizationId) &&
      (!startedAt || this.now().getTime() - startedAt.getTime() > STUCK_MS)
    return {
      total: leads.length,
      waiting,
      aiAvailable: this.analyst !== null,
      run: {
        status: stuck ? "idle" : (String(state.status) as "idle" | "running" | "failed"),
        startedAt: startedAt?.toISOString() ?? null,
        finishedAt: state.finished_at ? date(state.finished_at).toISOString() : null,
        done: Number(state.done ?? 0),
        total: Number(state.total ?? 0),
        error: text(state.error),
      },
      headline: overview.headline ?? null,
      priorities,
      leads: leads.sort(
        (left, right) =>
          (left.priority || 9) - (right.priority || 9) ||
          // Within a priority: the late follow-ups first, then the larger deals, then the newest.
          Number(right.next?.late ?? false) - Number(left.next?.late ?? false) ||
          right.openAmount - left.openAmount ||
          right.leadAt.localeCompare(left.leadAt)
      ),
    }
  }

  // "حلّل": reads what the model has not read or what changed, in the background. The page
  // follows it through report().
  async start(organizationId: string): Promise<{ started: boolean }> {
    if (!this.analyst || this.running.has(organizationId)) return { started: false }
    await this.state(organizationId)
    await this.db.query(
      `update biz_insight_state set status = 'running', started_at = now(), finished_at = null,
              done = 0, total = 0, error = null where organization_id = $1`,
      [organizationId]
    )
    const run = this.run(organizationId)
      .then(() =>
        this.db.query(
          `update biz_insight_state set status = 'idle', finished_at = now()
           where organization_id = $1`,
          [organizationId]
        )
      )
      .catch((error: unknown) => {
        console.error("business.lead_insights_failed", {
          message: error instanceof Error ? error.message : String(error),
        })
        return this.db.query(
          `update biz_insight_state set status = 'failed', finished_at = now(), error = $2
           where organization_id = $1`,
          [organizationId, clip(error instanceof Error ? error.message : String(error), 300)]
        )
      })
      .then(() => {
        this.running.delete(organizationId)
      })
      .catch(() => {
        this.running.delete(organizationId)
      })
    this.running.set(organizationId, run)
    return { started: true }
  }

  // The run itself, awaited by tests.
  async settled(organizationId: string): Promise<void> {
    await this.running.get(organizationId)
  }

  // What the company says it is and sells, for the model: what it wrote for its AI replies, else
  // its name alone.
  private async business(organizationId: string): Promise<string> {
    const found = await this.db.query<{ name: string | null }>(
      `select name from organizations where id = $1`,
      [organizationId]
    )
    const told = await this.db
      .query<{
        business_info: string | null
      }>(`select business_info from biz_agent_settings where organization_id = $1`, [
        organizationId,
      ])
      .catch(() => ({ rows: [] as Array<{ business_info: string | null }> }))
    const name = found.rows[0]?.name?.trim() || "شركة"
    const info = told.rows[0]?.business_info?.trim()
    return info ? `${name}. ${clip(info.replace(/\s+/g, " "), 900)}` : name
  }

  private async run(organizationId: string): Promise<void> {
    const analyst = this.analyst
    if (!analyst) return
    const [loaded, kept, business] = await Promise.all([
      this.load(organizationId),
      this.db.query<Row>(
        `select lead_id, signature from biz_lead_insights where organization_id = $1`,
        [organizationId]
      ),
      this.business(organizationId),
    ])
    const known = new Map(kept.rows.map((row) => [String(row.lead_id), String(row.signature)]))
    const pending = loaded
      .filter((lead) => this.byRule(lead) === null && known.get(lead.id) !== lead.signature)
      .slice(0, MOST_PER_RUN)
    await this.db.query(`update biz_insight_state set total = $2 where organization_id = $1`, [
      organizationId,
      pending.length,
    ])
    const today = this.now()
    const ago = (at: Date) => {
      const days = Math.floor((today.getTime() - at.getTime()) / DAY_MS)
      return days <= 0 ? "اليوم" : `قبل ${daysWord(days)}`
    }
    let done = 0
    for (let start = 0; start < pending.length; start += BATCH) {
      const batch = pending.slice(start, start + BATCH)
      const readings = await analyst.read({
        business,
        today: today.toISOString().slice(0, 10),
        leads: batch.map((lead, index): BizAnalystLead => {
          const row = lead.row
          const status = String(row.status)
          const waiting = lead.lines.filter(
            (line) =>
              (line.kind === "task" && line.doneAt === null) ||
              (line.kind === "meeting" && line.at.getTime() > today.getTime())
          )
          return {
            ref: index + 1,
            name: text(row.full_name) ?? text(row.company) ?? "عميل",
            stage: text(row.status_label) ?? STATUS_LABEL[status] ?? status,
            daysOld: Math.max(
              0,
              Math.floor((today.getTime() - date(row.lead_at).getTime()) / DAY_MS)
            ),
            daysSinceLastTouch: lead.lastTouchAt
              ? Math.floor((today.getTime() - lead.lastTouchAt.getTime()) / DAY_MS)
              : null,
            source: [PLATFORM_LABEL[String(row.platform)] ?? "غير معروف", text(row.utm_campaign)]
              .filter(Boolean)
              .join(" · "),
            deals: lead.deals.map((deal) =>
              deal.stage === "open"
                ? `صفقة مفتوحة «${clip(deal.title, 60)}» ${Math.round(deal.amount)} ر.س${deal.stageLabel ? ` في مرحلة ${deal.stageLabel}` : ""}`
                : deal.stage === "won"
                  ? `صفقة مكسوبة «${clip(deal.title, 60)}» ${Math.round(deal.amount)} ر.س (${ago(deal.at)})`
                  : `صفقة خاسرة «${clip(deal.title, 60)}»${deal.lostReason ? `: ${clip(deal.lostReason, 80)}` : ""} (${ago(deal.at)})`
            ),
            followUps: waiting.map((line) => {
              const days = Math.round((line.at.getTime() - today.getTime()) / DAY_MS)
              const when =
                days < 0
                  ? `متأخرة ${daysWord(-days)}`
                  : days === 0
                    ? "اليوم"
                    : `بعد ${daysWord(days)}`
              return `${KIND_LABEL[line.kind] ?? line.kind} ${when}: ${clip(line.subject ?? "", 80) || "—"}`
            }),
            // The latest of a long history: what happened last is what matters.
            timeline: lead.lines
              .filter((line) => !waiting.includes(line))
              .slice(-14)
              .map((line) =>
                [
                  `${line.at.toISOString().slice(0, 10)} (${ago(line.at)})`,
                  `${KIND_LABEL[line.kind] ?? line.kind}${line.kind === "task" ? " أُنجزت" : ""}`,
                  line.by ?? "—",
                  clip(
                    [line.subject, line.body]
                      .filter(Boolean)
                      .join(": ")
                      .replace(/\s+/g, " ")
                      .trim(),
                    320
                  ) || "—",
                ].join(" | ")
              ),
          }
        }),
      })
      // One reading per lead of this batch; a ref the model made up, or gave twice, is dropped,
      // and a lead it left out simply waits for the next run.
      const seen = new Set<number>()
      for (const reading of readings) {
        const lead = batch[reading.ref - 1]
        if (!lead || seen.has(reading.ref)) continue
        seen.add(reading.ref)
        const category = BIZ_INSIGHT_CATEGORIES.includes(reading.category)
          ? reading.category
          : "other"
        await this.db.query(
          `insert into biz_lead_insights
             (organization_id, lead_id, priority, category, summary, next_step, signature,
              analyzed_at)
           values ($1, $2, $3, $4, $5, $6, $7, now())
           on conflict (organization_id, lead_id) do update set
             priority = excluded.priority, category = excluded.category,
             summary = excluded.summary, next_step = excluded.next_step,
             signature = excluded.signature, analyzed_at = now()`,
          [
            organizationId,
            lead.id,
            Math.min(4, Math.max(1, Math.round(reading.priority))),
            // These two are the rules' own answers, never the model's.
            category === "untouched" || category === "won" ? "other" : category,
            clip(reading.summary.trim(), 240) || "—",
            clip(reading.nextStep.trim(), 160) || null,
            lead.signature,
          ]
        )
      }
      done += batch.length
      await this.db.query(`update biz_insight_state set done = $2 where organization_id = $1`, [
        organizationId,
        done,
      ])
    }
    // Readings of leads that are gone are not kept.
    await this.db.query(
      `delete from biz_lead_insights where organization_id = $1
         and lead_id not in (select id from biz_leads where organization_id = $1)`,
      [organizationId]
    )
    await this.writeOverview(organizationId, analyst, business)
  }

  // What is happening in each priority, in the model's words, from the finished readings.
  private async writeOverview(
    organizationId: string,
    analyst: BizLeadAnalyst,
    business: string
  ): Promise<void> {
    const report = await this.report(organizationId)
    const groups = ([1, 2, 3, 4] as const).map((priority) => {
      const inside = report.leads.filter((lead) => lead.priority === priority)
      const group = report.priorities.find((entry) => entry.priority === priority)
      return {
        priority,
        count: inside.length,
        categories: (group?.categories ?? []).map((entry) => ({
          label: BIZ_CATEGORY_LABELS[entry.category],
          count: entry.count,
        })),
        // Read by the model first: those say the most.
        samples: [...inside]
          .sort((left, right) => Number(right.byAi) - Number(left.byAi))
          .slice(0, 14)
          .map((lead) => lead.summary),
      }
    })
    if (groups.every((group) => group.count === 0)) return
    const written = await analyst.overview({ business, groups })
    const overview: Record<string, string> = { headline: clip(written.headline.trim(), 400) }
    for (const entry of written.descriptions) {
      if (entry.priority >= 1 && entry.priority <= 4 && entry.description.trim()) {
        overview[String(entry.priority)] = clip(entry.description.trim(), 300)
      }
    }
    await this.db.query(
      `update biz_insight_state set overview = $2::jsonb where organization_id = $1`,
      [organizationId, JSON.stringify(overview)]
    )
  }
}

// The one instance the server runs with, reachable from tests.
let registered: BusinessLeadInsightsService | null = null
export const registerBusinessLeadInsights = (service: BusinessLeadInsightsService | null) => {
  registered = service
}
export const registeredBusinessLeadInsights = () => registered
