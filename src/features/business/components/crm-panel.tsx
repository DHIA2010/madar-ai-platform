"use client"

import { Fragment, useEffect, useState } from "react"
import Image from "next/image"
import {
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  Link2,
  ListChecks,
  RefreshCw,
  Undo2,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"

import { AppButton } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  CrmId,
  CrmProvider,
  CrmStageChoices,
  CrmStatus,
  DealStage,
  DealStep,
  LeadStatus,
} from "../types/business.types"
import { BizDialog, BizSelect } from "./biz-dialog"
import {
  CRM_NAME,
  DEAL_STEP_LABEL,
  formatFullDay,
  formatNumber,
  LEAD_STATUS_LABEL,
  Panel,
  SkeletonBlock,
} from "./business-ui"

// Madar Business: the company's CRM. One system for each company -- Madar's own (built in, the
// default) or the one it already runs, which Madar reads -- and one flow whichever it is.

// Each system's own mark. Five have their brand icon (public/images/crm, from the open Simple
// Icons set, in the brand's colour); Pipedrive and Bitrix24 are not in that set, so theirs is
// drawn the way their app icons read: a "p" on black, a "24" on light blue.
const OUTSIDE: Array<{
  id: CrmId
  name: string
  icon?: string
  mark?: { text: string; background: string }
}> = [
  { id: "zoho", name: "Zoho CRM", icon: ASSETS.crmZoho },
  { id: "hubspot", name: "HubSpot", icon: ASSETS.crmHubspot },
  { id: "salesforce", name: "Salesforce", icon: ASSETS.crmSalesforce },
  { id: "dynamics", name: "Microsoft Dynamics", icon: ASSETS.crmDynamics },
  { id: "pipedrive", name: "Pipedrive", mark: { text: "p", background: "#111827" } },
  { id: "odoo", name: "Odoo", icon: ASSETS.crmOdoo },
  { id: "bitrix24", name: "Bitrix24", mark: { text: "24", background: "#2fc6f6" } },
]

// The flow every system is read into.
const FLOW: Array<{ title: string; steps: string[] }> = [
  { title: "عميل محتمل", steps: ["جديد", "تم التواصل", "مؤهل"] },
  { title: "صفقة", steps: ["تأهيل", "عرض سعر", "تفاوض", "مكسوبة"] },
  { title: "فاتورة", steps: ["صادرة", "مدفوعة"] },
]

// What a deal stage can mean, as one choice on the matching page.
type DealChoice = DealStep | "won" | "lost"
const DEAL_CHOICES: Array<{ value: DealChoice; label: string }> = [
  { value: "qualification", label: `مفتوحة · ${DEAL_STEP_LABEL.qualification}` },
  { value: "proposal", label: `مفتوحة · ${DEAL_STEP_LABEL.proposal}` },
  { value: "negotiation", label: `مفتوحة · ${DEAL_STEP_LABEL.negotiation}` },
  { value: "won", label: "مكسوبة" },
  { value: "lost", label: "خاسرة" },
]
const LEAD_CHOICES = (Object.keys(LEAD_STATUS_LABEL) as LeadStatus[]).map((value) => ({
  value,
  label: LEAD_STATUS_LABEL[value],
}))
const dealChoice = (stage: DealStage, step: DealStep | null): DealChoice =>
  stage === "open" ? (step ?? "qualification") : stage
const dealPlace = (choice: DealChoice): { stage: DealStage; step: DealStep | null } =>
  choice === "won" || choice === "lost"
    ? { stage: choice, step: null }
    : { stage: "open", step: choice }

function FlowStrip() {
  return (
    <div className="flex flex-wrap items-stretch gap-2 rounded-2xl border border-border/70 bg-muted/30 p-3">
      {FLOW.map((part, index) => (
        <Fragment key={part.title}>
          {index > 0 ? (
            <ArrowLeft className="size-4 shrink-0 self-center text-muted-foreground" aria-hidden />
          ) : null}
          <div className="min-w-0 flex-1 rounded-xl bg-card px-3 py-2.5 shadow-xs">
            <p className="text-xs font-extrabold text-foreground">{part.title}</p>
            <p className="mt-1 text-[11.5px] leading-5 text-muted-foreground">
              {part.steps.join(" ← ")}
            </p>
          </div>
        </Fragment>
      ))}
    </div>
  )
}

// What each of the CRM's own stage names means in Madar's flow, for the company to correct.
function StagesDialog({
  status,
  open,
  onClose,
  onSaved,
}: {
  status: CrmStatus
  open: boolean
  onClose: () => void
  onSaved: (next: CrmStatus) => void
}) {
  const [lead, setLead] = useState<Record<string, LeadStatus>>({})
  const [deal, setDeal] = useState<Record<string, DealChoice>>({})
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      // Every stage is sent as it now reads, so the page and the saved meaning are the same.
      const choices: CrmStageChoices = { lead: {}, deal: {} }
      for (const stage of status.stages.lead) {
        choices.lead[stage.label] = lead[stage.label] ?? stage.status
      }
      for (const stage of status.stages.deal) {
        choices.deal[stage.label] = dealPlace(
          deal[stage.label] ?? dealChoice(stage.stage, stage.step)
        )
      }
      onSaved(await businessService.saveCrmStages(choices))
      toast.success("حفظنا المطابقة وأعدنا قراءة السجلات بها")
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setSaving(false)
    }
  }

  const row = "flex items-center gap-3 border-b border-border/50 py-2.5 last:border-0"
  const name = "min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground"
  return (
    <BizDialog
      open={open}
      onClose={onClose}
      size="xl"
      icon={<ListChecks />}
      title="مطابقة المراحل"
      description={`مراحل ${CRM_NAME[status.provider]} كما هي عندكم، وما تعنيه كل واحدة في مسار مدار. صحّح ما لا يطابق عملكم.`}
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton loading={saving} onClick={save}>
            حفظ المطابقة
          </AppButton>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          <p className="text-xs font-extrabold text-muted-foreground">حالات العميل المحتمل</p>
          <div className="mt-1.5">
            {status.stages.lead.map((stage) => (
              <div key={stage.label} className={row}>
                <span className={name} dir="auto" title={stage.label}>
                  {stage.label}
                </span>
                <BizSelect
                  className="w-48"
                  ariaLabel={stage.label}
                  value={lead[stage.label] ?? stage.status}
                  onChange={(next) => setLead((current) => ({ ...current, [stage.label]: next }))}
                  options={LEAD_CHOICES}
                />
              </div>
            ))}
          </div>
        </div>
        <div>
          <p className="text-xs font-extrabold text-muted-foreground">مراحل الصفقة</p>
          <div className="mt-1.5">
            {status.stages.deal.map((stage) => (
              <div key={stage.label} className={row}>
                <span className={name} dir="auto" title={stage.label}>
                  {stage.label}
                </span>
                <BizSelect
                  className="w-48"
                  ariaLabel={stage.label}
                  value={deal[stage.label] ?? dealChoice(stage.stage, stage.step)}
                  onChange={(next) => setDeal((current) => ({ ...current, [stage.label]: next }))}
                  options={DEAL_CHOICES}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </BizDialog>
  )
}

const RETURN_MESSAGE: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "تم الربط. نقرأ سجلاتكم الآن، وتظهر خلال دقائق." },
  denied: { ok: false, text: "لم يُمنح الإذن في صفحة النظام. أعد المحاولة ووافق على القراءة." },
  expired: { ok: false, text: "انتهت مهلة الربط. ابدأ الربط من جديد." },
  failed: { ok: false, text: "تعذّر إتمام الربط. حاول مرة أخرى." },
}

export function CrmPanel({
  canManage,
  interested,
  onInterest,
  onChanged,
}: {
  canManage: boolean
  // The systems the company asked to be told about.
  interested: CrmId[]
  onInterest: (crm: CrmId, on: boolean) => void
  // Records arrived or left: the page's counts are stale.
  onChanged: () => void
}) {
  const crm = useLoad(() => businessService.crm(), [])
  const [busy, setBusy] = useState<"connect" | "sync" | "madar" | null>(null)
  const [matching, setMatching] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const status = crm.data

  // Back from the CRM's own sign-in page: say what happened, once.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const message = RETURN_MESSAGE[params.get("crm") ?? ""]
    if (!message) return
    if (message.ok) toast.success(message.text)
    else toast.error(message.text)
    params.delete("crm")
    const rest = params.toString()
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`)
  }, [])

  async function connect(provider: CrmProvider) {
    setBusy("connect")
    try {
      const { url } = await businessService.connectCrm(provider)
      window.location.assign(url)
    } catch {
      toast.error("تعذّر بدء الربط. حاول مرة أخرى.")
      setBusy(null)
    }
  }

  async function sync() {
    setBusy("sync")
    try {
      const next = await businessService.syncCrm()
      crm.setData(next)
      if (next.problem === "signed_out") toast.error("انتهى الربط من جهة النظام. أعد الربط.")
      else if (next.problem === "refused") toast.error("رفض النظام القراءة. التفاصيل في البطاقة.")
      else {
        const fresh = next.result.leads.created + next.result.deals.created
        const changed = next.result.leads.updated + next.result.deals.updated
        toast.success(
          fresh + changed > 0
            ? `قرأنا ${formatNumber(fresh)} جديدًا و${formatNumber(changed)} محدّثًا`
            : "لا جديد منذ آخر قراءة"
        )
        onChanged()
      }
    } catch {
      toast.error("تعذّرت القراءة الآن. حاول بعد قليل.")
    } finally {
      setBusy(null)
    }
  }

  async function useMadar() {
    setBusy("madar")
    try {
      crm.setData(await businessService.useMadarCrm())
      toast.success("عدتم إلى مدار CRM. السجلات المقروءة باقية وتُعدَّل من مدار.")
      setLeaving(false)
      onChanged()
    } catch {
      toast.error("تعذّر التنفيذ. حاول مرة أخرى.")
    } finally {
      setBusy(null)
    }
  }

  const outside = status && status.provider !== "madar" ? status.provider : null
  const card = "flex flex-col rounded-2xl border bg-background p-4"
  const tag = "rounded-full px-2 py-0.5 text-[10.5px] font-bold"

  return (
    <Panel
      title="نظام إدارة العملاء (CRM)"
      hint="لكل شركة نظام واحد: مدار CRM المدمج، أو نظامكم الحالي يقرؤه مدار. في الحالتين ترون المسار نفسه."
    >
      <FlowStrip />

      {!status ? (
        <SkeletonBlock className="mt-4 h-40 rounded-2xl" />
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div
              className={cn(
                card,
                !outside ? "border-primary/60 ring-1 ring-primary/30" : "border-border/70"
              )}
            >
              <div className="flex items-center justify-between">
                <Image
                  src={ASSETS.businessMark}
                  alt=""
                  width={270}
                  height={270}
                  className="size-10 rounded-xl"
                />
                {!outside ? (
                  <span className={cn(tag, "bg-primary/10 text-primary")}>مستخدَم الآن</span>
                ) : null}
              </div>
              <p className="mt-3 text-[13px] font-bold text-foreground">مدار CRM</p>
              <p className="mt-1 flex-1 text-xs leading-5 text-muted-foreground">
                تضيفون العملاء والصفقات وتحرّكونها داخل مدار. لا يلزمكم نظام آخر.
              </p>
              {outside && canManage ? (
                <AppButton
                  variant="outline"
                  size="sm"
                  className="mt-3 w-full"
                  icon={<Undo2 />}
                  onClick={() => setLeaving(true)}
                >
                  العودة إلى مدار CRM
                </AppButton>
              ) : null}
            </div>

            {OUTSIDE.map((entry) => {
              const current = outside === entry.id
              const ready = status.available.includes(entry.id as CrmProvider)
              const told = interested.includes(entry.id)
              return (
                <div
                  key={entry.id}
                  className={cn(
                    card,
                    current ? "border-primary/60 ring-1 ring-primary/30" : "border-border/70"
                  )}
                >
                  <div className="flex items-center justify-between">
                    {entry.icon ? (
                      <span
                        className="flex size-10 items-center justify-center rounded-xl border border-border/70 bg-white"
                        aria-hidden
                      >
                        <Image
                          src={entry.icon}
                          alt=""
                          width={28}
                          height={28}
                          unoptimized
                          className="size-7"
                        />
                      </span>
                    ) : (
                      <span
                        className="flex size-10 items-center justify-center rounded-xl text-[17px] font-black leading-none text-white"
                        style={{ background: entry.mark?.background }}
                        aria-hidden
                      >
                        {entry.mark?.text}
                      </span>
                    )}
                    {current ? (
                      <span className={cn(tag, "bg-primary/10 text-primary")}>مربوط</span>
                    ) : !ready ? (
                      <span className={cn(tag, "bg-muted text-muted-foreground")}>قريبًا</span>
                    ) : null}
                  </div>
                  <p className="mt-3 text-[13px] font-bold text-foreground" dir="ltr">
                    {entry.name}
                  </p>
                  <p className="mt-1 flex-1 text-xs leading-5 text-muted-foreground">
                    {current
                      ? "يقرأ مدار عملاءكم وصفقاتكم منه تلقائيًا، ولا يغيّر فيه شيئًا."
                      : ready
                        ? "اربطوه ليقرأ مدار العملاء والصفقات والفواتير منه تلقائيًا."
                        : "الربط المباشر قادم بنفس المسار."}
                  </p>
                  {current ? null : ready ? (
                    <AppButton
                      size="sm"
                      className="mt-3 w-full"
                      disabled={!canManage}
                      loading={busy === "connect"}
                      icon={<Link2 />}
                      onClick={() => connect(entry.id as CrmProvider)}
                    >
                      ربط {entry.name}
                    </AppButton>
                  ) : (
                    <AppButton
                      variant={told ? "secondary" : "outline"}
                      size="sm"
                      className="mt-3 w-full"
                      disabled={!canManage}
                      icon={told ? <Check /> : <BellRing />}
                      onClick={() => onInterest(entry.id, !told)}
                    >
                      {told ? "سنبلغك" : "أبلغني عند توفره"}
                    </AppButton>
                  )}
                </div>
              )
            })}
          </div>

          {outside ? (
            <div className="mt-4 space-y-3 rounded-2xl border border-border/70 bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-[13px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-4" />
                    {CRM_NAME[outside]} مربوط: يُقرأ تلقائيًا كل ربع ساعة
                  </span>
                  {status.account ? (
                    <span className="text-muted-foreground">
                      الحساب:{" "}
                      <span className="font-bold text-foreground" dir="ltr">
                        {status.account}
                      </span>
                    </span>
                  ) : null}
                  <span className="text-muted-foreground">
                    آخر قراءة:{" "}
                    <span className="font-bold text-foreground">
                      {status.syncedAt ? formatFullDay(status.syncedAt) : "جارية الآن"}
                    </span>
                  </span>
                </div>
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    <AppButton
                      size="sm"
                      variant="outline"
                      icon={<ListChecks />}
                      onClick={() => setMatching(true)}
                    >
                      مطابقة المراحل
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="outline"
                      icon={<RefreshCw />}
                      loading={busy === "sync"}
                      onClick={sync}
                    >
                      قراءة الآن
                    </AppButton>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-x-8 gap-y-1 text-[13px] text-muted-foreground">
                {(
                  [
                    ["عملاء محتملون", status.counts.leads],
                    ["صفقات", status.counts.deals],
                    ["فواتير", status.counts.invoices],
                  ] as const
                ).map(([label, count]) => (
                  <span key={label}>
                    {label}:{" "}
                    <span className="font-bold text-foreground tabular-nums">
                      {formatNumber(count)}
                    </span>
                  </span>
                ))}
              </div>
              {status.problem === "signed_out" ? (
                <p className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs leading-6 text-rose-800 dark:text-rose-200">
                  انتهى الإذن من جهة {CRM_NAME[outside]} (أُلغي أو تغيّر صاحبه). اضغطوا «ربط» من
                  جديد لتستمر القراءة؛ السجلات الموجودة باقية.
                  {canManage ? (
                    <button
                      type="button"
                      className="ms-2 font-bold underline underline-offset-2"
                      onClick={() => connect(outside)}
                    >
                      إعادة الربط
                    </button>
                  ) : null}
                </p>
              ) : status.problem === "refused" || status.problem === "partial" ? (
                <p className="rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs leading-6 text-amber-800 dark:text-amber-200">
                  {status.problem === "partial"
                    ? "قُرئ كل شيء عدا جزء لم يتحه النظام (غالبًا الفواتير غير مفعّلة في باقتكم هناك)."
                    : "رفض النظام آخر قراءة."}
                  {status.detail ? (
                    <span className="mt-1 block opacity-80" dir="ltr">
                      {status.detail}
                    </span>
                  ) : null}
                </p>
              ) : null}
              {(status.skipped ?? []).filter((part) => part !== "Invoices").length > 0 ? (
                <p className="rounded-xl bg-sky-500/10 px-3.5 py-2.5 text-xs leading-6 text-sky-900 dark:text-sky-100">
                  صار مدار يقرأ أكثر من {CRM_NAME[outside]}: الشركات وجهات الاتصال وعروض الأسعار
                  والمكالمات والاجتماعات والملاحظات. بعضها يحتاج إذنًا جديدًا منكم:{" "}
                  <span dir="ltr">
                    {(status.skipped ?? []).filter((part) => part !== "Invoices").join(", ")}
                  </span>
                  . اضغطوا «إعادة الربط» مرة واحدة ليكتمل سجل كل عميل.
                  {canManage ? (
                    <button
                      type="button"
                      className="ms-2 font-bold underline underline-offset-2"
                      onClick={() => connect(outside)}
                    >
                      إعادة الربط
                    </button>
                  ) : null}
                </p>
              ) : null}
              <p className="text-xs leading-6 text-muted-foreground">
                فريق المبيعات يعمل في {CRM_NAME[outside]} كعادته. مدار يقرأ فقط، ويربط كل عميل
                بالإعلان الذي جاء به عبر كود الموقع والنماذج، فتبقى أرقام الحملات صحيحة.
              </p>
            </div>
          ) : (
            <p className="mt-3 text-xs leading-6 text-muted-foreground">
              تعملون الآن على مدار CRM: أضيفوا العملاء من «العملاء المحتملون» وحرّكوا الصفقات من
              «الصفقات». يمكن أيضًا استيراد ملف من أي نظام أدناه.
            </p>
          )}

          <StagesDialog
            key={matching ? "open" : "closed"}
            status={status}
            open={matching}
            onClose={() => setMatching(false)}
            onSaved={(next) => {
              crm.setData(next)
              onChanged()
            }}
          />
          <BizDialog
            open={leaving}
            onClose={() => setLeaving(false)}
            size="md"
            icon={<Undo2 />}
            title="العودة إلى مدار CRM"
            description={`يتوقف مدار عن قراءة ${outside ? CRM_NAME[outside] : "النظام"}. ما قُرئ حتى الآن يبقى، ويصبح تعديله من داخل مدار.`}
            footer={
              <>
                <AppButton variant="outline" onClick={() => setLeaving(false)}>
                  إلغاء
                </AppButton>
                <AppButton loading={busy === "madar"} onClick={useMadar}>
                  نعم، استخدم مدار CRM
                </AppButton>
              </>
            }
          >
            <p className="text-[13px] leading-7 text-muted-foreground">
              يمكنكم ربط النظام من جديد في أي وقت، وتعود القراءة من حيث توقفت.
            </p>
          </BizDialog>
        </>
      )}
    </Panel>
  )
}
