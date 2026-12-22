import { randomUUID } from "node:crypto"

import { IdentityError } from "../application/errors/IdentityError"
import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { DealStep } from "./crm/flow"
import type { LeadStatus } from "./sources"

// Madar Business, Madar's own CRM: the stages a company names itself.
//
// Two lists, kept the same way: the stages of a potential customer before sales, and the stages
// of the sales pipeline. A company starts with three of each and makes them its own: adds,
// renames, reorders, deletes. A record says where it is by its stage's name (the label column an
// outside CRM's own stage names already use), and keeps Madar's coarse place beside it for the
// reports that count by it: the first stage is the first coarse place, the last stage the last,
// the ones between the middle one.

export const MOST_STAGES = 12

export interface Stage<Kind extends string> {
  id: string
  name: string
  // Madar's own coarse place a record in this stage counts under.
  kind: Kind
}
export type PipelineStage = Stage<DealStep>
export type LeadStage = Stage<LeadStatus>

type Row = Record<string, unknown>
const invalid = (message: string) =>
  new IdentityError("BUSINESS_PIPELINE_INVALID", 400, "business", message)
const same = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ")

interface Shape<Kind extends string> {
  // Where the list is kept.
  table: "biz_pipeline_stages" | "biz_lead_stages"
  // The three it starts with, and the coarse places in order (first, middle, last).
  start: Array<[string, Kind]>
  // The records that stand in these stages: their table, its label and coarse columns, and
  // which of its rows are in this list's part of the road.
  records: "biz_deals" | "biz_leads"
  label: "stage_label" | "status_label"
  coarse: "step" | "status"
  where: string
}

class StageList<Kind extends string> {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly shape: Shape<Kind>
  ) {}

  // Where a stage stands among the three coarse places, from its place in the list.
  private kindAt(index: number, count: number): Kind {
    const [first, middle, last] = this.shape.start.map(([, kind]) => kind)
    if (index === 0) return first
    if (index === count - 1) return last
    return middle
  }

  private async read(organizationId: string): Promise<Array<Stage<Kind>>> {
    const rows = await this.db.query<Row>(
      `select id, name from ${this.shape.table} where organization_id = $1
       order by position, created_at`,
      [organizationId]
    )
    return rows.rows.map((row, index) => ({
      id: String(row.id),
      name: String(row.name),
      kind: this.kindAt(index, rows.rows.length),
    }))
  }

  // The company's stages, in order. The first read makes the three it starts with.
  async stages(organizationId: string): Promise<Array<Stage<Kind>>> {
    let found = await this.read(organizationId)
    if (found.length === 0) {
      for (const [index, [name]] of this.shape.start.entries()) {
        await this.db.query(
          `insert into ${this.shape.table} (id, organization_id, name, position)
           values ($1, $2, $3, $4)`,
          [randomUUID(), organizationId, name, index]
        )
      }
      found = await this.read(organizationId)
    }
    return found
  }

  // The stage a record goes to by its id.
  async stage(organizationId: string, id: string): Promise<Stage<Kind>> {
    const found = (await this.stages(organizationId)).find((entry) => entry.id === id)
    if (!found) throw invalid("This stage is not in the list.")
    return found
  }

  // The stage a record stands in when only its coarse place is known (a new one, one put back,
  // one moved by its coarse place alone): the first stage of that place; when the company's
  // list has none of it, the last stage for the last place and the first otherwise.
  async stageFor(organizationId: string, kind: Kind | null): Promise<Stage<Kind>> {
    const all = await this.stages(organizationId)
    const wanted = kind ?? this.shape.start[0][1]
    return (
      all.find((entry) => entry.kind === wanted) ??
      (wanted === this.shape.start[2][1] ? all[all.length - 1] : all[0])
    )
  }

  // Every record of this part of the road that names no stage of the company's (a new one, one
  // read from a file, one whose stage was deleted) is given the stage of its coarse place. Cheap
  // when there is nothing to do, so it runs before the records are read.
  async settle(organizationId: string) {
    const all = await this.stages(organizationId)
    const names = all.map((entry) => entry.name)
    const marks = names.map((_, index) => `$${index + 4}`).join(", ")
    for (const [, kind] of this.shape.start) {
      const place = await this.stageFor(organizationId, kind)
      await this.db.query(
        `update ${this.shape.records} set ${this.shape.label} = $3
         where organization_id = $1 and ${this.shape.where} and ${this.shape.coarse} = $2
           and (${this.shape.label} is null or ${this.shape.label} not in (${marks}))`,
        [organizationId, kind, place.name, ...names]
      )
    }
  }

  // The whole list as the company left it: the order is the order given, a stage with an id is
  // kept (and renamed when its name changed), one without is new, and one left out is deleted
  // -- its records move to the first stage, none is lost.
  async save(organizationId: string, list: Array<{ id?: string | null; name: string }>) {
    const { table, records, label, coarse, where } = this.shape
    const wanted = list.map((entry) => ({ id: entry.id ?? null, name: entry.name.trim() }))
    if (wanted.length === 0) throw invalid("At least one stage is needed.")
    if (wanted.length > MOST_STAGES) throw invalid(`At most ${MOST_STAGES} stages.`)
    if (wanted.some((entry) => entry.name.length === 0 || entry.name.length > 60)) {
      throw invalid("A stage needs a name of up to 60 letters.")
    }
    if (new Set(wanted.map((entry) => same(entry.name))).size !== wanted.length) {
      throw invalid("Two stages cannot have the same name.")
    }
    const before = await this.stages(organizationId)
    const known = new Map(before.map((entry) => [entry.id, entry]))
    if (wanted.some((entry) => entry.id && !known.has(entry.id))) {
      throw invalid("A stage in the list is not this company's.")
    }
    const kept = new Set(wanted.map((entry) => entry.id).filter(Boolean) as string[])
    if (kept.size !== wanted.filter((entry) => entry.id).length) {
      throw invalid("A stage is in the list twice.")
    }
    const relabel = (from: string | undefined, to: string) =>
      this.db.query(
        `update ${records} set ${label} = $3
         where organization_id = $1 and ${where} and ${label} = $2`,
        [organizationId, from, to]
      )

    // Renames go through a name no stage can have, so two stages may swap names.
    const renamed = wanted.filter((entry) => entry.id && known.get(entry.id)?.name !== entry.name)
    for (const entry of renamed) {
      await relabel(known.get(entry.id as string)?.name, `\u0001${entry.id}`)
    }
    for (const entry of renamed) await relabel(`\u0001${entry.id}`, entry.name)
    for (const [index, entry] of wanted.entries()) {
      if (entry.id) {
        await this.db.query(
          `update ${table} set name = $3, position = $4 where organization_id = $1 and id = $2`,
          [organizationId, entry.id, entry.name, index]
        )
      } else {
        await this.db.query(
          `insert into ${table} (id, organization_id, name, position) values ($1, $2, $3, $4)`,
          [randomUUID(), organizationId, entry.name, index]
        )
      }
    }
    for (const gone of before.filter((entry) => !kept.has(entry.id))) {
      await relabel(gone.name, wanted[0].name)
      await this.db.query(`delete from ${table} where organization_id = $1 and id = $2`, [
        organizationId,
        gone.id,
      ])
    }
    // Each record counts under the coarse place its stage now stands at.
    const after = await this.read(organizationId)
    for (const entry of after) {
      await this.db.query(
        `update ${records} set ${coarse} = $3
         where organization_id = $1 and ${where} and ${label} = $2
           and coalesce(${coarse}, '') <> $3`,
        [organizationId, entry.name, entry.kind]
      )
    }
    return after
  }
}

// The sales pipeline's stages: the open deals Madar's own CRM holds.
export class BusinessPipelineService extends StageList<DealStep> {
  constructor(db: PostgresDatabase) {
    super(db, {
      table: "biz_pipeline_stages",
      start: [
        ["تأهيل", "qualification"],
        ["عرض سعر", "proposal"],
        ["تفاوض", "negotiation"],
      ],
      records: "biz_deals",
      label: "stage_label",
      coarse: "step",
      where: "stage = 'open'",
    })
  }
}

// A potential customer's stages, before sales.
export class BusinessLeadStagesService extends StageList<LeadStatus> {
  constructor(db: PostgresDatabase) {
    super(db, {
      table: "biz_lead_stages",
      start: [
        ["جديد", "new"],
        ["تم التواصل", "contacted"],
        ["مؤهل تسويقيًا (MQL)", "mql"],
      ],
      records: "biz_leads",
      label: "status_label",
      coarse: "status",
      where: "status in ('new', 'contacted', 'mql')",
    })
  }
}
