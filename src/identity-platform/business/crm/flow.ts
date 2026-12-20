import { type DealStage, dealStageOf, type LeadStatus, leadStatusOf } from "../sources"

// Madar Business: ONE sales flow, whatever system the company keeps its customers in.
//
//   lead:  new -> contacted -> mql -> sql -> (converted | unqualified)
//   deal:  open [qualification -> proposal -> negotiation] -> (won | lost)
//   then:  invoice -> paid
//
// Every CRM cuts this road differently. Zoho, Salesforce and Dynamics keep a "Lead" that is
// converted into a contact, an account and a deal/opportunity. HubSpot keeps one contact that
// moves through "lifecycle stages" (lead, MQL, SQL, opportunity, customer) with deals beside it.
// Madar reads each one into the same two things: a person with a lead status, and a deal with a
// stage and (while it is open) a step. Madar's own CRM writes them directly.
//
// A CRM's own word for a stage is read in three tries, the first that answers wins:
//   1. what the company itself chose for that word (its stage map),
//   2. the word as that CRM ships it (the tables below),
//   3. a reading of the word itself (sources.ts), for a stage the company invented.

export const CRM_PROVIDERS = ["madar", "zoho", "hubspot", "salesforce", "dynamics"] as const
export type CrmProvider = (typeof CRM_PROVIDERS)[number]
// The systems outside Madar.
export type ExternalCrm = Exclude<CrmProvider, "madar">

// Where an open deal stands. A closed deal has no step.
export const DEAL_STEPS = ["qualification", "proposal", "negotiation"] as const
export type DealStep = (typeof DEAL_STEPS)[number]

export interface DealPlace {
  stage: DealStage
  step: DealStep | null
}

// What a company chose for its own stage names (lower-cased name -> Madar's stage).
export interface StageMap {
  lead: Record<string, LeadStatus>
  deal: Record<string, DealPlace>
}

export const EMPTY_STAGE_MAP: StageMap = { lead: {}, deal: {} }

const key = (label: string) => label.trim().toLowerCase().replace(/\s+/g, " ")

const open = (step: DealStep): DealPlace => ({ stage: "open", step })
const WON: DealPlace = { stage: "won", step: null }
const LOST: DealPlace = { stage: "lost", step: null }

// The stage names each CRM ships with, in that CRM's own order.
const LEAD_WORDS: Record<ExternalCrm, Array<[string, LeadStatus]>> = {
  zoho: [
    ["Not Contacted", "new"],
    ["Attempted to Contact", "contacted"],
    ["Contact in Future", "contacted"],
    ["Contacted", "contacted"],
    ["Pre-Qualified", "mql"],
    ["Not Qualified", "unqualified"],
    ["Junk Lead", "unqualified"],
    ["Lost Lead", "unqualified"],
    // Zoho's word for a lead turned into a contact with a deal: sales accepted it. It
    // becomes a customer in Madar when a deal of theirs is won.
    ["Converted", "sql"],
  ],
  // HubSpot's lifecycle stages, then its lead statuses.
  hubspot: [
    ["Subscriber", "new"],
    ["Lead", "new"],
    ["Marketing Qualified Lead", "mql"],
    ["Sales Qualified Lead", "sql"],
    ["Opportunity", "sql"],
    ["Customer", "converted"],
    ["Evangelist", "converted"],
    ["Other", "new"],
    ["New", "new"],
    ["Open", "new"],
    ["In Progress", "contacted"],
    ["Attempted to Contact", "contacted"],
    ["Connected", "contacted"],
    ["Open Deal", "sql"],
    ["Bad Timing", "unqualified"],
    ["Unqualified", "unqualified"],
  ],
  salesforce: [
    ["Open - Not Contacted", "new"],
    ["Working - Contacted", "contacted"],
    ["Closed - Converted", "sql"],
    ["Closed - Not Converted", "unqualified"],
  ],
  dynamics: [
    ["New", "new"],
    ["Contacted", "contacted"],
    ["Qualified", "sql"],
    ["Lost", "unqualified"],
    ["Cannot Contact", "unqualified"],
    ["No Longer Interested", "unqualified"],
    ["Canceled", "unqualified"],
  ],
}

const DEAL_WORDS: Record<ExternalCrm, Array<[string, DealPlace]>> = {
  zoho: [
    ["Qualification", open("qualification")],
    ["Needs Analysis", open("qualification")],
    ["Value Proposition", open("proposal")],
    ["Identify Decision Makers", open("proposal")],
    ["Proposal/Price Quote", open("proposal")],
    ["Negotiation/Review", open("negotiation")],
    ["Closed Won", WON],
    ["Closed Lost", LOST],
    ["Closed-Lost to Competition", LOST],
  ],
  hubspot: [
    ["Appointment Scheduled", open("qualification")],
    ["Qualified To Buy", open("qualification")],
    ["Presentation Scheduled", open("proposal")],
    ["Decision Maker Bought-In", open("negotiation")],
    ["Contract Sent", open("negotiation")],
    ["Closed Won", WON],
    ["Closed Lost", LOST],
  ],
  salesforce: [
    ["Prospecting", open("qualification")],
    ["Qualification", open("qualification")],
    ["Needs Analysis", open("qualification")],
    ["Value Proposition", open("proposal")],
    ["Id. Decision Makers", open("proposal")],
    ["Perception Analysis", open("proposal")],
    ["Proposal/Price Quote", open("proposal")],
    ["Negotiation/Review", open("negotiation")],
    ["Closed Won", WON],
    ["Closed Lost", LOST],
  ],
  dynamics: [
    ["Qualify", open("qualification")],
    ["Develop", open("qualification")],
    ["Propose", open("proposal")],
    ["Close", open("negotiation")],
    ["Won", WON],
    ["Lost", LOST],
  ],
}

const leadTable = (provider: ExternalCrm) =>
  new Map(LEAD_WORDS[provider].map(([label, status]) => [key(label), status]))
const dealTable = (provider: ExternalCrm) =>
  new Map(DEAL_WORDS[provider].map(([label, place]) => [key(label), place]))

// An open deal's step, read from a stage name the CRM does not ship (the company's own).
export function dealStepOf(label: string | null | undefined): DealStep {
  const text = (label ?? "").trim().toLowerCase()
  if (/negotiat|review|contract|legal|decision|commit|verbal|تفاوض|عقد|مراجعة|اعتماد/.test(text)) {
    return "negotiation"
  }
  if (/propos|quot|offer|price|presentation|demo|value|عرض|تسعير|سعر/.test(text)) {
    return "proposal"
  }
  return "qualification"
}

// Reads a CRM's stage names into Madar's flow, for one company.
export class FlowReader {
  private readonly leads: Map<string, LeadStatus>
  private readonly deals: Map<string, DealPlace>

  constructor(
    provider: CrmProvider | null,
    private readonly map: StageMap = EMPTY_STAGE_MAP
  ) {
    const external = provider && provider !== "madar" ? provider : null
    this.leads = external ? leadTable(external) : new Map()
    this.deals = external ? dealTable(external) : new Map()
  }

  lead(label: string | null | undefined): LeadStatus {
    const name = key(label ?? "")
    if (!name) return "new"
    return this.map.lead[name] ?? this.leads.get(name) ?? leadStatusOf(label)
  }

  deal(label: string | null | undefined): DealPlace {
    const name = key(label ?? "")
    if (!name) return open("qualification")
    const chosen = this.map.deal[name] ?? this.deals.get(name)
    if (chosen) return chosen
    const stage = dealStageOf(label)
    return { stage, step: stage === "open" ? dealStepOf(label) : null }
  }
}

// Reads stage names with no CRM's vocabulary: files, and Madar's own records.
export const PLAIN_FLOW = new FlowReader(null)

// The stage names a CRM ships with, for a company that has not synced yet.
export function shippedLabels(provider: ExternalCrm): { lead: string[]; deal: string[] } {
  return {
    lead: LEAD_WORDS[provider].map(([label]) => label),
    deal: DEAL_WORDS[provider].map(([label]) => label),
  }
}

// A stage map as it came from the page, kept to what Madar knows.
export function cleanStageMap(input: unknown): StageMap {
  const lead: StageMap["lead"] = {}
  const deal: StageMap["deal"] = {}
  const raw = (input ?? {}) as { lead?: Record<string, unknown>; deal?: Record<string, unknown> }
  const statuses = new Set(["new", "contacted", "mql", "sql", "unqualified", "converted"])
  for (const [label, status] of Object.entries(raw.lead ?? {})) {
    const name = key(label).slice(0, 80)
    if (name && typeof status === "string" && statuses.has(status)) {
      lead[name] = status as LeadStatus
    }
  }
  for (const [label, value] of Object.entries(raw.deal ?? {})) {
    const name = key(label).slice(0, 80)
    const place = (value ?? {}) as { stage?: unknown; step?: unknown }
    if (!name) continue
    if (place.stage === "won") deal[name] = WON
    else if (place.stage === "lost") deal[name] = LOST
    else if (place.stage === "open") {
      const step = (DEAL_STEPS as readonly string[]).includes(String(place.step))
        ? (place.step as DealStep)
        : "qualification"
      deal[name] = open(step)
    }
  }
  return { lead, deal }
}
