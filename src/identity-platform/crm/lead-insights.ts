import { createHash } from "node:crypto"

import Anthropic from "@anthropic-ai/sdk"
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod"
import { z } from "zod"

import type { AuthenticatedActor } from "../application/dto/identity-dtos"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import { requirePlatformPermission } from "../platform-admin/guard"
import { autoLeadSource } from "./lead-sources"
import { listStages } from "./stages"
import type { CrmAttribution } from "./types"

// Madar Admin -> تحليل العملاء المحتملين.
//
// Only the leads that came through the website's form (the campaigns' landing pages). For each
// one: how urgent it is, what kind of case it is, one line on what happened, and what to do
// next. A lead nobody has spoken to is sorted by plain rules (how new it is, whether it asked
// for a call); a lead with comments, calls or messages on it is read by the model, once, and
// read again only after something on it changes.

export const INSIGHT_CATEGORIES = [
  "hot_ready",
  "wants_demo",
  "in_trial",
  "needs_quote",
  "thinking",
  "price_objection",
  "no_answer",
  "call_later",
  "wrong_number",
  "not_interested",
  "not_qualified",
  "has_system",
  "untouched",
  "subscribed",
  "other",
] as const
export type InsightCategory = (typeof INSIGHT_CATEGORIES)[number]

// What each category means, as the model is told and as the page explains it.
export const CATEGORY_LABELS: Record<InsightCategory, string> = {
  hot_ready: "مهتم وجاهز للاشتراك",
  wants_demo: "يريد عرضًا أو اجتماعًا",
  in_trial: "يجرّب مدار",
  needs_quote: "ينتظر عرض سعر",
  thinking: "يفكر أو يقارن",
  price_objection: "يرى السعر مرتفعًا",
  no_answer: "لم يرد",
  call_later: "طلب التواصل لاحقًا",
  wrong_number: "رقم خاطئ أو لا يعمل",
  not_interested: "غير مهتم",
  not_qualified: "غير مناسب لمدار",
  has_system: "لديه نظام آخر",
  untouched: "لم يُتواصل معه بعد",
  subscribed: "اشترك",
  other: "أخرى",
}

// 1: act now. 2: follow up soon. 3: later. 4: low. 0: won -- nothing left to chase.
export type InsightPriority = 0 | 1 | 2 | 3 | 4

export interface LeadInsightView {
  leadId: string
  companyName: string
  contactName: string | null
  phone: string | null
  stage: string
  stageLabel: string
  leadSource: string | null
  campaign: string | null
  createdAt: string
  lastActivityAt: string | null
  // Comments, calls and messages the team logged.
  touches: number
  priority: InsightPriority
  category: InsightCategory
  summary: string
  nextStep: string | null
  // Read by the model (false: sorted by rule).
  byAi: boolean
  // Something changed on the lead since the model read it: this is the older reading.
  stale: boolean
}

export interface LeadInsightsReport {
  total: number
  // Leads with comments on them that the model has not read yet, or that changed since.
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
    priority: InsightPriority
    count: number
    description: string
    categories: Array<{ category: InsightCategory; count: number }>
  }>
  leads: LeadInsightView[]
}

// ---- the model, behind an interface so tests can stand in for it ----

export interface AnalystLead {
  ref: number
  company: string
  stage: string
  daysOld: number
  daysSinceLastTouch: number | null
  lostReason: string | null
  askedForCall: boolean
  meetingBooked: boolean
  signedUp: boolean
  openFollowUps: number
  // Oldest first: "2026-12-01 | مكالمة | أحمد | لم يرد".
  timeline: string[]
}
export interface AnalystReading {
  ref: number
  priority: 1 | 2 | 3 | 4
  category: InsightCategory
  summary: string
  nextStep: string
}
export interface AnalystOverviewInput {
  groups: Array<{
    priority: 1 | 2 | 3 | 4
    count: number
    categories: Array<{ label: string; count: number }>
    samples: string[]
  }>
}
export interface AnalystOverview {
  headline: string
  descriptions: Array<{ priority: 1 | 2 | 3 | 4; description: string }>
}
export interface LeadAnalyst {
  read(leads: AnalystLead[]): Promise<AnalystReading[]>
  overview(input: AnalystOverviewInput): Promise<AnalystOverview>
}

const readingSchema = z.object({
  leads: z.array(
    z.object({
      ref: z.number().int(),
      priority: z.number().int().min(1).max(4),
      category: z.enum(INSIGHT_CATEGORIES),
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
1 = عاجل: فرصة قريبة تحتاج تحركًا الآن (مهتم وجاهز، طلب اتصالًا أو اجتماعًا أو عرض سعر، في التجربة ويحتاج دفعة، أو وعدناه بشيء ولم ننفذه).
2 = مهم: المحادثة قائمة والاهتمام موجود لكن بلا استعجال (يفكر، يقارن، ينتظر رأي شريك، اعتراض على السعر يمكن معالجته).
3 = متابعة لاحقة: لم يرد بعد عدة محاولات، أو طلب التواصل بعد مدة، أو الاهتمام ضعيف.
4 = منخفضة: غير مهتم، غير مناسب، رقم خاطئ، لديه نظام ولا ينوي التغيير، أو خسرناه.`

export class ClaudeLeadAnalyst implements LeadAnalyst {
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async read(leads: AnalystLead[]): Promise<AnalystReading[]> {
    const prompt = `أنت محلل مبيعات في «مدار» (نظام سحابي للمنشآت السعودية: كاشير، مخزون، متاجر إلكترونية، حجوزات، منيو إلكتروني). هؤلاء عملاء محتملون سجّلوا عبر نموذج الموقع من الحملات الإعلانية. لكل عميل: مرحلته في المبيعات وسجل ما دوّنه فريق المبيعات (ملاحظات، مكالمات، واتساب، تغيّر المرحلة).

اقرأ كل عميل وأعطِ:
- priority: رقم من 1 إلى 4.
- category: واحدة فقط من القائمة.
- summary: جملة عربية واحدة قصيرة (حتى 140 حرفًا) تقول ماذا حدث مع العميل فعلًا، من السجل نفسه. لا تخترع شيئًا غير مكتوب.
- nextStep: الخطوة التالية المقترحة لموظف المبيعات، جملة قصيرة عملية (حتى 90 حرفًا).

${PRIORITY_RULES}

الفئات:
${INSIGHT_CATEGORIES.filter((key) => key !== "untouched" && key !== "subscribed")
  .map((key) => `- ${key}: ${CATEGORY_LABELS[key]}`)
  .join("\n")}

ملاحظات:
- آخر ما حدث أهم مما قبله. عميل قال «غير مهتم» ثم عاد وطلب عرضًا هو مهتم.
- «لم يرد» مرة واحدة حديثًا ليست كعدة محاولات على أسابيع: الأولى أولوية 2 أو 3 مع اقتراح محاولة أخرى، والثانية 3 أو 4.
- إذا مرّ وقت طويل على وعد بالمتابعة دون تنفيذ فاذكر ذلك في summary وارفع الأولوية.
- أعد كل عميل مرة واحدة بالرقم ref نفسه.

العملاء:
${leads
  .map(
    (lead) => `### ref ${lead.ref} — ${lead.company}
المرحلة: ${lead.stage} | منذ التسجيل: ${lead.daysOld} يوم | منذ آخر تواصل: ${lead.daysSinceLastTouch === null ? "لا يوجد" : `${lead.daysSinceLastTouch} يوم`}${lead.lostReason ? ` | سبب الخسارة: ${lead.lostReason}` : ""}${lead.askedForCall ? " | طلب اتصالًا من النموذج" : ""}${lead.meetingBooked ? " | حجز اجتماعًا" : ""}${lead.signedUp ? " | أنشأ حسابًا في مدار" : ""} | متابعات مفتوحة: ${lead.openFollowUps}
${lead.timeline.join("\n")}`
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

  async overview(input: AnalystOverviewInput): Promise<AnalystOverview> {
    const prompt = `أنت محلل مبيعات في «مدار». هذه نتيجة تصنيف العملاء المحتملين القادمين من نموذج الموقع (الحملات الإعلانية) حسب الأولوية.

${PRIORITY_RULES}

اكتب بالعربية:
- headline: جملتان على الأكثر تلخصان الصورة العامة لمالك الشركة: أين تقف هذه العملاء وما أهم ما يجب فعله.
- لكل أولوية description: وصف قصير (حتى 170 حرفًا) لما يحدث في هذه الفئة: ما الغالب عليها ولماذا، من الأرقام والأمثلة فقط، بلا مجاملة وبلا كلام عام.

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
type Activity = { kind: string; body: string | null; actor: string | null; at: Date; meta: Row }

const DAY_MS = 24 * 60 * 60_000
const BATCH = 12
// A run that began this long ago and never finished was cut off (a deploy): it can start again.
const STUCK_MS = 20 * 60_000
// What a person on the team did, as against what the system recorded by itself.
const HUMAN_KINDS = new Set(["note", "call", "whatsapp", "email"])
const KIND_LABEL: Record<string, string> = {
  note: "ملاحظة",
  call: "مكالمة",
  whatsapp: "واتساب",
  email: "بريد",
  stage: "تغيير المرحلة",
  meeting: "اجتماع",
  task: "متابعة",
  signup: "أنشأ حسابًا",
  payment: "دفع",
  quote: "عرض سعر",
  invoice: "فاتورة",
  call_request: "طلب اتصالًا",
  created: "سجّل من النموذج",
  owner: "تغيير المسؤول",
}

const date = (value: unknown) => (value instanceof Date ? value : new Date(String(value)))
const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value

interface Loaded {
  id: string
  row: Row
  activities: Activity[]
  openTasks: number
  touches: number
  lastTouchAt: Date | null
  lastActivityAt: Date | null
  signature: string
}

export class LeadInsightsService {
  // The run in this process, so two presses are one run.
  private running: Promise<void> | null = null

  constructor(
    private readonly db: PostgresDatabase,
    // The model; absent where the server has no key for it. Swapped in tests.
    public analyst: LeadAnalyst | null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // Every form lead with what was logged on it.
  private async load(): Promise<Loaded[]> {
    const leads = await this.db.query<Row>(
      `SELECT * FROM crm_leads WHERE source = 'website' ORDER BY created_at DESC LIMIT 5000`
    )
    if (leads.rows.length === 0) return []
    const [activities, tasks, users] = await Promise.all([
      this.db.query<Row>(
        `SELECT a.lead_id, a.kind, a.body, a.meta, a.actor_user_id, a.created_at
           FROM crm_activities a JOIN crm_leads l ON l.id = a.lead_id
          WHERE l.source = 'website' ORDER BY a.created_at ASC`
      ),
      this.db.query<Row>(
        `SELECT t.lead_id FROM crm_tasks t JOIN crm_leads l ON l.id = t.lead_id
          WHERE l.source = 'website' AND t.done_at IS NULL`
      ),
      this.db.query<Row>(`SELECT id, full_name FROM users WHERE id IN (
          SELECT DISTINCT actor_user_id FROM crm_activities WHERE actor_user_id IS NOT NULL)`),
    ])
    const names = new Map(users.rows.map((row) => [String(row.id), String(row.full_name ?? "")]))
    const byLead = new Map<string, Activity[]>()
    for (const row of activities.rows) {
      const list = byLead.get(String(row.lead_id)) ?? []
      list.push({
        kind: String(row.kind),
        body: text(row.body),
        actor: row.actor_user_id ? (names.get(String(row.actor_user_id)) ?? null) : null,
        at: date(row.created_at),
        meta: (row.meta as Row | null) ?? {},
      })
      byLead.set(String(row.lead_id), list)
    }
    const open = new Map<string, number>()
    for (const row of tasks.rows) {
      open.set(String(row.lead_id), (open.get(String(row.lead_id)) ?? 0) + 1)
    }
    return leads.rows.map((row) => {
      const id = String(row.id)
      const list = byLead.get(id) ?? []
      const human = list.filter((activity) => HUMAN_KINDS.has(activity.kind))
      const lastTouchAt = human.length ? human[human.length - 1].at : null
      const lastActivityAt = list.length ? list[list.length - 1].at : null
      return {
        id,
        row,
        activities: list,
        openTasks: open.get(id) ?? 0,
        touches: human.length,
        lastTouchAt,
        lastActivityAt,
        signature: createHash("sha1")
          .update(
            [
              row.stage,
              row.lost_reason ?? "",
              list.length,
              lastActivityAt?.toISOString() ?? "",
              open.get(id) ?? 0,
            ].join("|")
          )
          .digest("hex"),
      }
    })
  }

  // A lead the model has nothing to read on: sorted by how new it is and what it asked for.
  // null: the model reads it.
  private byRule(
    lead: Loaded
  ): Pick<LeadInsightView, "priority" | "category" | "summary" | "nextStep"> | null {
    const row = lead.row
    if (row.stage === "won") {
      return {
        priority: 0,
        category: "subscribed",
        summary: "اشترك العميل في مدار.",
        nextStep: null,
      }
    }
    if (lead.touches > 0 || row.stage === "lost") return null
    const days = Math.floor((this.now().getTime() - date(row.created_at).getTime()) / DAY_MS)
    const asked = lead.activities.some((activity) => activity.kind === "call_request")
    const meeting = row.meeting_at ? date(row.meeting_at) : null
    const signedUp = Boolean(row.organization_id)
    const since = days === 0 ? "اليوم" : days === 1 ? "أمس" : `منذ ${days} يومًا`
    if (meeting && meeting.getTime() > this.now().getTime() - DAY_MS) {
      return {
        priority: 1,
        category: "wants_demo",
        summary: `حجز اجتماعًا من النموذج ولم يُسجَّل معه أي تواصل بعد (سجّل ${since}).`,
        nextStep: "أكّد موعد الاجتماع معه وجهّز العرض.",
      }
    }
    if (asked) {
      return {
        priority: 1,
        category: "untouched",
        summary: `طلب اتصالًا من النموذج ولم يُتواصل معه بعد (سجّل ${since}).`,
        nextStep: "اتصل به في الوقت الذي طلبه.",
      }
    }
    if (signedUp) {
      return {
        priority: days <= 7 ? 1 : 2,
        category: "in_trial",
        summary: `أنشأ حسابًا في مدار ولم يتواصل معه أحد (سجّل ${since}).`,
        nextStep: "اتصل به واسأله عن تجربته وساعده في الإعداد.",
      }
    }
    if (days <= 2) {
      return {
        priority: 1,
        category: "untouched",
        summary: `عميل جديد من النموذج لم يُتواصل معه بعد (سجّل ${since}).`,
        nextStep: "اتصل به الآن: الأيام الأولى هي الأفضل.",
      }
    }
    if (days <= 7) {
      return {
        priority: 2,
        category: "untouched",
        summary: `لم يُتواصل معه بعد وقد سجّل ${since}.`,
        nextStep: "اتصل به هذا الأسبوع قبل أن يبرد اهتمامه.",
      }
    }
    return {
      priority: 3,
      category: "untouched",
      summary: `سجّل ${since} ولم يتواصل معه أحد.`,
      nextStep: "جرّب رسالة واتساب قصيرة ثم اتصالًا واحدًا.",
    }
  }

  // Used where the model is not there or has not read the lead yet: its stage and its last
  // note, so the lead is never missing from the page.
  private fallback(
    lead: Loaded,
    stageLabel: string
  ): Pick<LeadInsightView, "priority" | "category" | "summary" | "nextStep"> {
    const row = lead.row
    const lastNote = [...lead.activities]
      .reverse()
      .find((activity) => HUMAN_KINDS.has(activity.kind) && activity.body)
    const said = lastNote?.body ? `آخر ما دُوِّن: ${clip(lastNote.body, 90)}` : null
    if (row.stage === "lost") {
      return {
        priority: 4,
        category: "not_interested",
        summary: row.lost_reason ? `خسرناه: ${clip(String(row.lost_reason), 100)}` : "خسرناه.",
        nextStep: null,
      }
    }
    const advanced = row.stage === "meeting" || row.stage === "trial"
    return {
      priority: advanced ? 1 : 2,
      category: row.stage === "trial" ? "in_trial" : advanced ? "wants_demo" : "other",
      summary: said ?? `في مرحلة «${stageLabel}».`,
      nextStep: null,
    }
  }

  private async state(): Promise<Row> {
    await this.db.query(`INSERT INTO crm_insight_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`)
    const found = await this.db.query<Row>(`SELECT * FROM crm_insight_state WHERE id = 1`)
    return found.rows[0]
  }

  async report(actor: AuthenticatedActor): Promise<LeadInsightsReport> {
    requirePlatformPermission(actor, "crm:manage")
    return this.build()
  }

  private async build(): Promise<LeadInsightsReport> {
    const [loaded, stages, kept, state] = await Promise.all([
      this.load(),
      listStages(this.db),
      this.db.query<Row>(`SELECT * FROM crm_lead_insights`),
      this.state(),
    ])
    const stageLabels = new Map(stages.map((stage) => [stage.key, stage.label]))
    const insights = new Map(kept.rows.map((row) => [String(row.lead_id), row]))
    let waiting = 0
    const leads: LeadInsightView[] = loaded.map((lead) => {
      const row = lead.row
      const stage = String(row.stage)
      const stageLabel = stageLabels.get(stage) ?? stage
      const attribution = (row.attribution as CrmAttribution | null) ?? null
      const base = {
        leadId: lead.id,
        companyName: String(row.company_name),
        contactName: text(row.contact_name),
        phone: text(row.phone),
        stage,
        stageLabel,
        leadSource: text(row.lead_source) ?? autoLeadSource(attribution),
        campaign: attribution?.first?.campaign ?? attribution?.last?.campaign ?? null,
        createdAt: date(row.created_at).toISOString(),
        lastActivityAt: lead.lastActivityAt?.toISOString() ?? null,
        touches: lead.touches,
      }
      const ruled = this.byRule(lead)
      if (ruled) return { ...base, ...ruled, byAi: false, stale: false }
      const read = insights.get(lead.id)
      if (!read) {
        waiting += 1
        return { ...base, ...this.fallback(lead, stageLabel), byAi: false, stale: false }
      }
      const stale = String(read.signature) !== lead.signature
      if (stale) waiting += 1
      return {
        ...base,
        priority: Number(read.priority) as InsightPriority,
        category: String(read.category) as InsightCategory,
        summary: String(read.summary),
        nextStep: text(read.next_step),
        byAi: true,
        stale,
      }
    })

    const overview = (state.overview as Record<string, string> | null) ?? {}
    const priorities = ([1, 2, 3, 4, 0] as InsightPriority[]).map((priority) => {
      const inside = leads.filter((lead) => lead.priority === priority)
      const counts = new Map<InsightCategory, number>()
      for (const lead of inside) counts.set(lead.category, (counts.get(lead.category) ?? 0) + 1)
      const categories = [...counts.entries()]
        .map(([category, count]) => ({ category, count }))
        .sort((left, right) => right.count - left.count)
      const written = overview[String(priority)]
      return {
        priority,
        count: inside.length,
        // The model's words when it has written them; else what the numbers themselves say.
        description:
          written ??
          (categories.length
            ? `الغالب: ${categories
                .slice(0, 3)
                .map((entry) => `${CATEGORY_LABELS[entry.category]} (${entry.count})`)
                .join("، ")}.`
            : "لا يوجد عملاء في هذه الفئة."),
        categories,
      }
    })

    const startedAt = state.started_at ? date(state.started_at) : null
    const stuck =
      state.status === "running" &&
      this.running === null &&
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
          right.createdAt.localeCompare(left.createdAt)
      ),
    }
  }

  // "حلّل الآن": reads what the model has not read or what changed, in the background. The page
  // follows it through report().
  async start(actor: AuthenticatedActor): Promise<{ started: boolean }> {
    requirePlatformPermission(actor, "crm:manage")
    if (!this.analyst || this.running) return { started: false }
    await this.state()
    await this.db.query(
      `UPDATE crm_insight_state SET status = 'running', started_at = now(), finished_at = NULL,
              done = 0, total = 0, error = NULL WHERE id = 1`
    )
    this.running = this.run()
      .then(() =>
        this.db.query(
          `UPDATE crm_insight_state SET status = 'idle', finished_at = now() WHERE id = 1`
        )
      )
      .catch((error: unknown) => {
        console.error("crm.lead_insights_failed", { error })
        return this.db.query(
          `UPDATE crm_insight_state SET status = 'failed', finished_at = now(), error = $1
            WHERE id = 1`,
          [clip(error instanceof Error ? error.message : String(error), 300)]
        )
      })
      .then(() => {
        this.running = null
      })
      .catch(() => {
        this.running = null
      })
    return { started: true }
  }

  // The run itself, awaited by tests.
  async settled(): Promise<void> {
    await this.running
  }

  private async run(): Promise<void> {
    const analyst = this.analyst
    if (!analyst) return
    const [loaded, stages, kept] = await Promise.all([
      this.load(),
      listStages(this.db),
      this.db.query<Row>(`SELECT lead_id, signature FROM crm_lead_insights`),
    ])
    const stageLabels = new Map(stages.map((stage) => [stage.key, stage.label]))
    const known = new Map(kept.rows.map((row) => [String(row.lead_id), String(row.signature)]))
    const pending = loaded.filter(
      (lead) => this.byRule(lead) === null && known.get(lead.id) !== lead.signature
    )
    await this.db.query(`UPDATE crm_insight_state SET total = $1 WHERE id = 1`, [pending.length])
    const today = this.now().getTime()
    let done = 0
    for (let start = 0; start < pending.length; start += BATCH) {
      const batch = pending.slice(start, start + BATCH)
      const readings = await analyst.read(
        batch.map((lead, index): AnalystLead => {
          const row = lead.row
          return {
            ref: index + 1,
            company: String(row.company_name),
            stage: stageLabels.get(String(row.stage)) ?? String(row.stage),
            daysOld: Math.floor((today - date(row.created_at).getTime()) / DAY_MS),
            daysSinceLastTouch: lead.lastTouchAt
              ? Math.floor((today - lead.lastTouchAt.getTime()) / DAY_MS)
              : null,
            lostReason: text(row.lost_reason),
            askedForCall: lead.activities.some((activity) => activity.kind === "call_request"),
            meetingBooked: Boolean(row.meeting_at),
            signedUp: Boolean(row.organization_id),
            openFollowUps: lead.openTasks,
            // The latest of a long history: what happened last is what matters.
            timeline: lead.activities
              .filter((activity) => activity.kind !== "created" && activity.kind !== "owner")
              .slice(-14)
              .map((activity) => {
                const moved =
                  activity.kind === "stage" && typeof activity.meta.to === "string"
                    ? `إلى «${stageLabels.get(activity.meta.to) ?? activity.meta.to}»`
                    : null
                return [
                  activity.at.toISOString().slice(0, 10),
                  KIND_LABEL[activity.kind] ?? activity.kind,
                  activity.actor ?? "النظام",
                  clip((activity.body ?? moved ?? "").replace(/\s+/g, " ").trim(), 320) || "—",
                ].join(" | ")
              }),
          }
        })
      )
      for (const reading of readings) {
        const lead = batch[reading.ref - 1]
        if (!lead) continue
        await this.db.query(
          `INSERT INTO crm_lead_insights
             (lead_id, priority, category, summary, next_step, signature, analyzed_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (lead_id) DO UPDATE SET
             priority = EXCLUDED.priority, category = EXCLUDED.category,
             summary = EXCLUDED.summary, next_step = EXCLUDED.next_step,
             signature = EXCLUDED.signature, analyzed_at = now()`,
          [
            lead.id,
            Math.min(4, Math.max(1, reading.priority)),
            INSIGHT_CATEGORIES.includes(reading.category) ? reading.category : "other",
            clip(reading.summary.trim(), 240) || "—",
            clip(reading.nextStep.trim(), 160) || null,
            lead.signature,
          ]
        )
      }
      done += batch.length
      await this.db.query(`UPDATE crm_insight_state SET done = $1 WHERE id = 1`, [done])
    }
    await this.writeOverview(analyst)
  }

  // What is happening in each priority, in the model's words, from the finished readings.
  private async writeOverview(analyst: LeadAnalyst): Promise<void> {
    const report = await this.build()
    const groups = ([1, 2, 3, 4] as const).map((priority) => {
      const inside = report.leads.filter((lead) => lead.priority === priority)
      const group = report.priorities.find((entry) => entry.priority === priority)
      return {
        priority,
        count: inside.length,
        categories: (group?.categories ?? []).map((entry) => ({
          label: CATEGORY_LABELS[entry.category],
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
    const written = await analyst.overview({ groups })
    const overview: Record<string, string> = { headline: clip(written.headline.trim(), 400) }
    for (const entry of written.descriptions) {
      if (entry.priority >= 1 && entry.priority <= 4 && entry.description.trim()) {
        overview[String(entry.priority)] = clip(entry.description.trim(), 300)
      }
    }
    await this.db.query(`UPDATE crm_insight_state SET overview = $1::jsonb WHERE id = 1`, [
      JSON.stringify(overview),
    ])
  }
}

// The one instance the server runs with, reachable from tests.
let registered: LeadInsightsService | null = null
export const registerLeadInsights = (service: LeadInsightsService | null) => {
  registered = service
}
export const registeredLeadInsights = () => registered
