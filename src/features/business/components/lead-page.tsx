"use client"

import { type ReactNode, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowRight,
  Building2,
  CalendarClock,
  CalendarPlus,
  CheckSquare,
  ListTodo,
  Mail,
  MessageSquarePlus,
  Phone,
  PhoneCall,
  Trash2,
  Trophy,
  Undo2,
  Workflow,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  ActivityKind,
  BusinessLeadDetail,
  DealStage,
  LeadStage,
  LeadStatus,
} from "../types/business.types"
import {
  CRM_NAME,
  DealStagePill,
  formatDay,
  formatFullDay,
  formatMoney,
  formatNumber,
  InvoiceStatusPill,
  LeadStatusPill,
  Panel,
  Pill,
  SkeletonBlock,
  SourceCell,
} from "./business-ui"
import { confirmAction } from "./confirm"
import { ActivityDialog, HistoryList } from "./history"
import { OwnerPicker } from "./owner-picker"
import { QuickComment } from "./quick-comment"

// One potential customer's page. In Madar's own CRM the team works here: comments, calls,
// meetings, tasks, the status, the salesperson and the deals. With another CRM connected the
// team works there, so the same page only shows what was read from it.

// The statuses before sales. Past them the lead is followed in the sales pipeline.
const ORIGIN_LABEL: Record<string, string> = {
  import: "ملف مستورد",
  form: "نموذج الموقع",
  meta_form: "نموذج ميتا الفوري",
  manual: "إضافة يدوية",
  sample: "بيانات تجريبية",
  zoho: "Zoho CRM",
  hubspot: "HubSpot",
  whatsapp: "محادثة واتساب",
  messenger: "محادثة ماسنجر",
  instagram: "محادثة إنستغرام",
}

// Where a potential customer stands among the company's own stages, and a click on a stage to
// move there. The sales pipeline (SQL) and the won deals are separate places: a lead is moved
// to them, and back, with a button of its own.
function StagePath({
  stages,
  current,
  disabled,
  onPick,
}: {
  stages: LeadStage[]
  // The stage's id the lead stands in (none: unqualified, it stands nowhere on the road).
  current: string | null
  disabled: boolean
  onPick: (stage: LeadStage) => void
}) {
  const at = stages.findIndex((stage) => stage.id === current)
  return (
    <ol className="flex overflow-x-auto rounded-2xl border border-border/70 bg-muted/30 p-1">
      {stages.map((stage, index) => {
        const here = index === at
        const passed = at > index
        return (
          <li key={stage.id} className="min-w-28 flex-1">
            <button
              type="button"
              disabled={disabled || here}
              onClick={() => onPick(stage)}
              className={cn(
                "flex h-full w-full flex-col items-center gap-1.5 rounded-xl px-2 py-2.5 text-center transition-colors",
                here
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : passed
                    ? "text-primary hover:bg-primary/10"
                    : "text-muted-foreground hover:bg-card",
                disabled && !here && "hover:bg-transparent"
              )}
            >
              <span
                className={cn(
                  "flex size-6 items-center justify-center rounded-full text-[11px] font-extrabold tabular-nums",
                  here
                    ? "bg-primary-foreground/20"
                    : passed
                      ? "bg-primary/15"
                      : "bg-card ring-1 ring-border"
                )}
              >
                {passed ? "✓" : index + 1}
              </span>
              <span className="text-[12.5px] font-extrabold leading-5" dir="auto">
                {stage.name}
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-[13px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-end font-semibold text-foreground" dir="auto">
        {children}
      </span>
    </div>
  )
}

// The time of something still ahead, with the hour.
const formatMoment = (value: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))

export function BusinessLeadPage({ id }: { id: string }) {
  const router = useRouter()
  const { can } = usePermissions()
  const page = useLoad(() => businessService.lead(id), [id])
  const crm = useLoad(() => businessService.crm(), [])
  const names = useLoad(() => businessService.teamNames(), [])
  // The company's own potential-customer stages.
  const stages = useLoad(() => businessService.leadStages(), [])
  const [writing, setWriting] = useState<ActivityKind | null>(null)
  const [deal, setDeal] = useState({ title: "", amount: "" })
  const [busy, setBusy] = useState(false)
  const lead = page.data

  // The CRM the team works in, when it is not Madar's own.
  const outside = crm.data && crm.data.provider !== "madar" ? crm.data.provider : null
  // Working here is for Madar's own CRM (and waits until it is known which one it is).
  const canWork = can("campaigns:manage") && crm.data !== null && outside === null

  async function act(work: () => Promise<BusinessLeadDetail | unknown>, done?: string) {
    setBusy(true)
    try {
      await work()
      await page.reload()
      if (done) toast.success(done)
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    const sure = await confirmAction({
      title: "حذف هذا العميل المحتمل؟",
      description: "يُحذف مع ما كُتب عليه من تعليقات ومكالمات ومهام. صفقاته تبقى، لكن بلا مصدر.",
      confirmLabel: "حذف العميل",
      danger: true,
    })
    if (!sure) return
    setBusy(true)
    try {
      await businessService.deleteLead(id)
      router.push(ROUTES.businessLeads)
    } catch {
      toast.error("تعذّر الحذف.")
      setBusy(false)
    }
  }

  const setStage = (dealId: string, stage: DealStage) =>
    act(() => businessService.patchDeal(dealId, { stage }))

  const back = (
    <Link
      href={ROUTES.businessLeads}
      className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-semibold text-muted-foreground hover:text-foreground"
    >
      <ArrowRight className="size-3.5" />
      العملاء المحتملون
    </Link>
  )

  if (page.error && !lead) {
    return (
      <>
        {back}
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر فتح العميل.{" "}
          <button className="font-bold text-primary" onClick={() => void page.reload()}>
            إعادة المحاولة
          </button>
        </p>
      </>
    )
  }
  if (!lead) {
    return (
      <>
        {back}
        <SkeletonBlock className="h-36 rounded-2xl" />
        <SkeletonBlock className="h-80 rounded-2xl" />
      </>
    )
  }

  const inSales = lead.status === "sql" || lead.status === "converted"
  // The stage it stands in: the one it names; else the first one of its status (a lead not
  // listed yet since it came). An unqualified lead stands in none.
  const standing =
    lead.status === "unqualified" || inSales
      ? null
      : (stages.data?.items.find((stage) => stage.name === lead.statusLabel) ??
        stages.data?.items.find((stage) => stage.status === lead.status) ??
        null)
  // A step along the path. Going back from the sales pipeline takes its open deal out of it,
  // so that is asked first.
  const moveTo = async (next: LeadStatus) => {
    const from = lead.status
    const leadId = lead.id
    if (next === from) return
    const back = from === "sql" && (next === "new" || next === "contacted" || next === "mql")
    if (back) {
      const sure = await confirmAction({
        title: "إعادة إلى العملاء المحتملين؟",
        description:
          "يخرج من مسار المبيعات وتُحذف صفقته المفتوحة فيه، ويبقى كل ما كُتب عليه. يمكن نقله إلى المسار مرة أخرى متى جهز.",
        confirmLabel: "إعادة",
      })
      if (!sure) return
    }
    await act(
      () => businessService.patchLead(leadId, { status: next }),
      next === "sql" ? "انتقل إلى مسار المبيعات" : back ? "عاد إلى العملاء المحتملين" : undefined
    )
  }
  const name = lead.fullName || lead.company || lead.email || lead.phone || "عميل محتمل"
  const actions: Array<{ kind: ActivityKind; label: string; icon: ReactNode }> = [
    { kind: "note", label: "تعليق", icon: <MessageSquarePlus /> },
    { kind: "call", label: "تسجيل مكالمة", icon: <PhoneCall /> },
    { kind: "meeting", label: "جدولة اجتماع", icon: <CalendarPlus /> },
    { kind: "task", label: "مهمة", icon: <ListTodo /> },
  ]

  return (
    <>
      {back}

      <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                className="text-[22px] font-extrabold leading-8 tracking-tight text-foreground"
                dir="auto"
              >
                {name}
              </h1>
              {standing ? (
                // On Madar's own CRM: the company's own name for where it stands.
                <Pill tone="info">
                  <span dir="auto">{standing.name}</span>
                </Pill>
              ) : (
                <LeadStatusPill status={lead.status} />
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground">
              {lead.fullName && lead.company ? <span dir="auto">{lead.company}</span> : null}
              {lead.customer ? (
                <Link
                  href={ROUTES.businessCustomer(lead.customer.id)}
                  className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                >
                  <Building2 className="size-3.5" />
                  صفحة {lead.customer.name}
                </Link>
              ) : null}
              <span>وصل {formatFullDay(lead.leadAt)}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
              {lead.phone ? (
                <a
                  href={`tel:${lead.phone}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 font-semibold text-foreground"
                  dir="ltr"
                >
                  <Phone className="size-3.5" />
                  {lead.phone}
                </a>
              ) : null}
              {lead.email ? (
                <a
                  href={`mailto:${lead.email}`}
                  className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 font-semibold text-foreground"
                  dir="ltr"
                >
                  <Mail className="size-3.5 shrink-0" />
                  <span className="truncate">{lead.email}</span>
                </a>
              ) : null}
            </div>
          </div>
          {canWork ? (
            <div className="flex flex-wrap gap-2">
              {actions.map((action) => (
                <AppButton
                  key={action.kind}
                  variant={action.kind === "call" ? "default" : "outline"}
                  icon={action.icon}
                  onClick={() => setWriting(action.kind)}
                >
                  {action.label}
                </AppButton>
              ))}
            </div>
          ) : null}
        </div>

        {outside ? (
          <p className="mt-4 rounded-xl bg-sky-500/10 px-3.5 py-2.5 text-xs leading-6 text-sky-900 dark:text-sky-100">
            فريقكم يعمل على هذا العميل في {CRM_NAME[outside]}. مدار يقرأ ما يحدث هناك ويربطه
            بالإعلان الذي جاء به، فلا حاجة لتسجيل شيء مرتين.
            {lead.statusLabel ? (
              <span className="ms-1.5 inline-block font-bold">
                حالته هناك: <span dir="auto">{lead.statusLabel}</span>
              </span>
            ) : null}
          </p>
        ) : (
          <div className="mt-4 grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-[minmax(0,1fr)_16rem]">
            <div>
              {inSales ? (
                // Out of the potential customers: in the sales pipeline, or a customer already.
                <div
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4",
                    lead.status === "converted"
                      ? "border-emerald-500/30 bg-emerald-500/5"
                      : "border-primary/30 bg-primary/5"
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        "flex size-10 shrink-0 items-center justify-center rounded-xl text-white [&>svg]:size-5",
                        lead.status === "converted" ? "bg-emerald-600" : "bg-primary"
                      )}
                    >
                      {lead.status === "converted" ? <Trophy /> : <Workflow />}
                    </span>
                    <div>
                      <p className="text-[14px] font-extrabold text-foreground">
                        {lead.status === "converted" ? "أصبح عميلًا" : "في مسار المبيعات (SQL)"}
                      </p>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {lead.status === "converted"
                          ? "صفقته مكسوبة، وهو الآن في «الصفقات»."
                          : "خرج من العملاء المحتملين، وتتابعه المبيعات حتى تُغلق صفقته."}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <AppButton size="sm" variant="outline" asChild>
                      <Link
                        href={
                          lead.status === "converted"
                            ? ROUTES.businessDeals
                            : ROUTES.businessPipeline
                        }
                      >
                        {lead.status === "converted" ? "فتح الصفقات" : "فتح مسار المبيعات"}
                      </Link>
                    </AppButton>
                    {canWork && lead.status === "sql" ? (
                      <AppButton
                        size="sm"
                        variant="outline"
                        icon={<Undo2 />}
                        disabled={busy}
                        onClick={() => void moveTo("mql")}
                      >
                        إعادة إلى العملاء المحتملين
                      </AppButton>
                    ) : null}
                  </div>
                </div>
              ) : (
                <>
                  <h3 className="mb-2 text-xs font-bold text-muted-foreground">
                    مرحلة العميل المحتمل
                  </h3>
                  {stages.data ? (
                    <StagePath
                      stages={stages.data.items}
                      current={standing?.id ?? null}
                      disabled={!canWork || busy}
                      onPick={(stage) =>
                        void act(() => businessService.patchLead(lead.id, { stageId: stage.id }))
                      }
                    />
                  ) : (
                    <SkeletonBlock className="h-20 rounded-2xl" />
                  )}
                  {canWork ? (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <AppButton
                        size="sm"
                        icon={<Workflow />}
                        disabled={busy}
                        onClick={() => void moveTo("sql")}
                      >
                        نقل إلى مسار المبيعات (SQL)
                      </AppButton>
                      {lead.status === "unqualified" ? (
                        <span className="text-[13px] font-semibold text-rose-700 dark:text-rose-300">
                          غير مؤهل. اختر مرحلة من الأعلى لإعادته.
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          className="text-[13px] font-semibold text-muted-foreground hover:text-rose-700 disabled:opacity-60"
                          onClick={() => void moveTo("unqualified")}
                        >
                          تعليم كغير مؤهل
                        </button>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-xs font-bold text-muted-foreground">الموظف المسؤول</h3>
              <OwnerPicker
                value={lead.owner}
                names={names.data?.items ?? []}
                disabled={!canWork || busy}
                onChange={(next) =>
                  act(() => businessService.patchLead(lead.id, { owner: next }), "تم الإسناد")
                }
              />
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {lead.upcoming.length > 0 ? (
            <Panel title="القادم" hint="اجتماعات لم يحن موعدها ومهام لم تُنجز بعد.">
              <ul className="divide-y divide-border/60">
                {lead.upcoming.map((entry) => (
                  <li key={entry.id} className="flex items-start gap-3 py-2.5">
                    <span
                      className={cn(
                        "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full [&>svg]:size-4",
                        entry.kind === "meeting"
                          ? "bg-indigo-500/10 text-indigo-600"
                          : "bg-slate-500/10 text-slate-600"
                      )}
                    >
                      {entry.kind === "meeting" ? <CalendarClock /> : <CheckSquare />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-foreground" dir="auto">
                        {entry.title || (entry.kind === "meeting" ? "اجتماع" : "مهمة")}
                      </p>
                      <p
                        className={cn(
                          "mt-0.5 text-xs tabular-nums",
                          entry.late ? "font-bold text-rose-600" : "text-muted-foreground"
                        )}
                      >
                        {entry.late ? "متأخرة · " : ""}
                        {formatMoment(entry.at)}
                        {entry.by ? ` · ${entry.by}` : ""}
                      </p>
                      {entry.detail ? (
                        <p
                          className="mt-1 whitespace-pre-line text-xs leading-5 text-muted-foreground"
                          dir="auto"
                        >
                          {entry.detail}
                        </p>
                      ) : null}
                    </div>
                    {entry.own && canWork ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {entry.kind === "task" ? (
                          <AppButton
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              act(
                                () => businessService.setActivityDone(entry.id, true),
                                "أُنجزت المهمة"
                              )
                            }
                          >
                            أُنجزت
                          </AppButton>
                        ) : null}
                        <button
                          type="button"
                          aria-label="حذف"
                          disabled={busy}
                          onClick={() => act(() => businessService.removeActivity(entry.id))}
                          className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-rose-600 disabled:opacity-40"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel
            title="السجل"
            hint="كل ما حدث مع هذا العميل، الأحدث أولًا: كيف وصل، ومن تواصل معه، وصفقاته وفواتيره."
          >
            {canWork ? (
              <QuickComment
                onSave={async (input) => {
                  page.setData(await businessService.addLeadActivity(lead.id, input))
                }}
              />
            ) : null}
            <HistoryList
              events={lead.history}
              busy={busy}
              onRemove={
                canWork
                  ? (eventId) => void act(() => businessService.removeActivity(eventId))
                  : undefined
              }
            />
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="من تواصل معه" hint="من فريقكم، بعدد مرات ظهوره في السجل.">
            {lead.people.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                لم يُسجَّل تواصل بعد.
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {lead.people.map((person) => (
                  <div
                    key={person.name}
                    className="flex items-center justify-between py-2 text-[13px]"
                  >
                    <span className="font-bold text-foreground">{person.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatNumber(person.touches)} مرة
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {lead.platformData && lead.platformData.fields.length > 0 ? (
            <Panel
              title="بيانات من منصتكم"
              hint={`آخر تحديث ${formatFullDay(lead.platformData.updatedAt)}`}
            >
              <div className="divide-y divide-border/60">
                {lead.platformData.customerRef ? (
                  <Fact label="رقم العميل في المنصة">{lead.platformData.customerRef}</Fact>
                ) : null}
                {lead.platformData.fields.map((field) => (
                  <Fact key={field.name} label={field.name}>
                    {field.value}
                  </Fact>
                ))}
              </div>
            </Panel>
          ) : null}

          <Panel title="من أين جاء">
            <SourceCell platform={lead.platform} campaign={lead.utmCampaign} />
            <div className="mt-3 divide-y divide-border/60">
              {lead.utmSource ? <Fact label="utm_source">{lead.utmSource}</Fact> : null}
              {lead.utmMedium ? <Fact label="utm_medium">{lead.utmMedium}</Fact> : null}
              {lead.utmCampaign ? <Fact label="utm_campaign">{lead.utmCampaign}</Fact> : null}
              {lead.utmContent ? <Fact label="utm_content">{lead.utmContent}</Fact> : null}
              {lead.utmTerm ? <Fact label="utm_term">{lead.utmTerm}</Fact> : null}
              {lead.clickId ? (
                <Fact label="معرّف النقرة">
                  {lead.clickIdType ? `${lead.clickIdType} · ` : ""}
                  {lead.clickId.slice(0, 22)}
                  {lead.clickId.length > 22 ? "…" : ""}
                </Fact>
              ) : null}
              {lead.landingPage ? <Fact label="صفحة الهبوط">{lead.landingPage}</Fact> : null}
              {lead.referrer ? <Fact label="قادم من">{lead.referrer}</Fact> : null}
              <Fact label="طريقة الوصول">{ORIGIN_LABEL[lead.origin] ?? lead.origin}</Fact>
            </div>
            {lead.platform === "unknown" ? (
              <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
                لم يصل مع هذا العميل ما يدل على مصدره. كود الموقع يحفظ المصدر مع كل عميل جديد.
              </p>
            ) : null}
          </Panel>

          <Panel title="في مسار المبيعات">
            {lead.deals.length === 0 ? (
              <p className="py-2 text-[13px] text-muted-foreground">لا صفقات لهذا العميل بعد.</p>
            ) : (
              <ul className="space-y-2">
                {lead.deals.map((entry) => (
                  <li key={entry.id} className="rounded-xl border border-border/70 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-bold text-foreground" dir="auto">
                          {entry.title}
                        </p>
                        <p className="mt-0.5 text-sm font-extrabold text-foreground tabular-nums">
                          {formatMoney(entry.amount, "SAR")}
                        </p>
                      </div>
                      <DealStagePill stage={entry.stage} />
                    </div>
                    {canWork && entry.stage === "open" ? (
                      <div className="mt-2.5 flex gap-2">
                        <AppButton
                          size="sm"
                          variant="success"
                          disabled={busy}
                          onClick={() => setStage(entry.id, "won")}
                        >
                          كسبناها
                        </AppButton>
                        <AppButton
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setStage(entry.id, "lost")}
                        >
                          خسرناها
                        </AppButton>
                      </div>
                    ) : null}
                    {canWork && entry.stage !== "open" ? (
                      <div className="mt-2.5">
                        <AppButton
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            act(
                              () => businessService.patchDeal(entry.id, { stage: "open" }),
                              "عادت إلى مسار المبيعات"
                            )
                          }
                        >
                          إعادة إلى مسار المبيعات
                        </AppButton>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canWork ? (
              <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-muted/50 p-3">
                <div className="min-w-32 flex-1">
                  <AppInput
                    placeholder="اسم الصفقة"
                    value={deal.title}
                    onChange={(event) => setDeal({ ...deal, title: event.target.value })}
                  />
                </div>
                <div className="w-28">
                  <AppInput
                    placeholder="المبلغ"
                    inputMode="decimal"
                    dir="ltr"
                    value={deal.amount}
                    onChange={(event) => setDeal({ ...deal, amount: event.target.value })}
                  />
                </div>
                <AppButton
                  size="sm"
                  disabled={busy || deal.title.trim().length < 2 || !(Number(deal.amount) >= 0)}
                  onClick={() =>
                    act(
                      () =>
                        businessService.createDeal({
                          leadId: lead.id,
                          title: deal.title.trim(),
                          amount: Number(deal.amount) || 0,
                          stage: "open",
                        }),
                      "أضفنا الصفقة"
                    ).then(() => setDeal({ title: "", amount: "" }))
                  }
                >
                  إضافة صفقة
                </AppButton>
              </div>
            ) : null}
          </Panel>

          {lead.invoices.length > 0 ? (
            <Panel title="الفواتير">
              <ul className="divide-y divide-border/60">
                {lead.invoices.map((invoice) => (
                  <li key={invoice.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div>
                      <p className="text-[13px] font-bold text-foreground" dir="ltr">
                        {invoice.number || "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">{formatDay(invoice.issuedAt)}</p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[13px] font-extrabold tabular-nums">
                        {formatMoney(invoice.amount, "SAR")}
                      </span>
                      <InvoiceStatusPill status={invoice.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {lead.notes ? (
            <Panel title="ملاحظات">
              <p className="whitespace-pre-wrap text-[13px] leading-6 text-foreground" dir="auto">
                {lead.notes}
              </p>
            </Panel>
          ) : null}

          {canWork ? (
            <AppButton
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              icon={<Trash2 />}
              disabled={busy}
              onClick={remove}
            >
              حذف العميل
            </AppButton>
          ) : null}
        </div>
      </div>

      {writing ? (
        <ActivityDialog
          key={writing}
          open
          kind={writing}
          onClose={() => setWriting(null)}
          onSave={async (input) => {
            page.setData(await businessService.addLeadActivity(lead.id, input))
          }}
        />
      ) : null}
    </>
  )
}
