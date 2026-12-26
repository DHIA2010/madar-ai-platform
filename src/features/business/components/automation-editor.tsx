"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowDown, ArrowRight, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput, AppSwitch, AppTextarea } from "@/components/app"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  AutomationCategory,
  AutomationDetail,
  AutomationInput,
  AutomationOptions,
  AutomationStep,
  AutomationStepType,
  AutomationTrigger,
  AutomationTriggerType,
} from "../types/business.types"
import {
  Badge,
  CATEGORIES,
  CATEGORY,
  Connector,
  gapsOf,
  NAME_TOKEN,
  newStep,
  NUMBER_TOKEN,
  ON_TICKET,
  STEP,
  stepLine,
  stepsFor,
  TEMPLATES,
  TICKET_TEMPLATES,
  TRIGGER,
  TRIGGER_TYPES,
  triggerLine,
  UNIT_LABEL,
} from "./automation-kit"
import { BizSelect, Field } from "./biz-dialog"
import { OwnerPicker } from "./owner-picker"
import {
  selectOptions,
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_SOURCE_LABEL,
  TICKET_STATUS_LABEL,
} from "./tickets-kit"

// The builder, on a page of its own: what starts the rule on top, its steps under it in order.
// Each box opens in place to be filled; a plus between two boxes adds a step there. Beside the
// flow: the rule's name and kind, when it stops by itself, and what it still lacks.

const NONE = "__none__"

const numberOf = (value: string, least: number, most: number) =>
  Math.min(most, Math.max(least, Math.round(Number(value) || least)))

function StagePick({
  value,
  stages,
  onChange,
}: {
  value: string | null
  stages: Array<{ id: string; name: string }>
  onChange: (id: string) => void
}) {
  return (
    <BizSelect
      value={value && stages.some((stage) => stage.id === value) ? value : NONE}
      ariaLabel="المرحلة"
      onChange={(next) => (next === NONE ? undefined : onChange(next))}
      options={[
        { value: NONE, label: "اختر المرحلة" },
        ...stages.map((stage) => ({ value: stage.id, label: stage.name })),
      ]}
    />
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-800 dark:text-amber-200">
      {children}
    </p>
  )
}

function triggerOf(type: AutomationTriggerType, options: AutomationOptions | null) {
  switch (type) {
    case "lead_stage":
      return { type, stageId: options?.leadStages[0]?.id ?? "" } as AutomationTrigger
    case "deal_stage":
      return { type, stageId: options?.pipelineStages[0]?.id ?? "" } as AutomationTrigger
    case "lead_idle":
    case "subscription_ending":
      return { type, days: 7 } as AutomationTrigger
    case "ticket_created":
      return { type, source: "all", category: "all", priority: "all" } as AutomationTrigger
    case "ticket_status":
      return { type, status: "resolved" } as AutomationTrigger
    case "ticket_waiting":
      return { type, days: 2 } as AutomationTrigger
    default:
      return { type } as AutomationTrigger
  }
}

function StepFields({
  step,
  options,
  onChange,
}: {
  step: AutomationStep
  options: AutomationOptions | null
  onChange: (next: AutomationStep) => void
}) {
  switch (step.type) {
    case "wait":
      return (
        <div className="grid grid-cols-2 gap-3">
          <Field label="المدة">
            <AppInput
              type="number"
              min={1}
              max={365}
              value={step.amount}
              onChange={(event) =>
                onChange({ ...step, amount: numberOf(event.target.value, 1, 365) })
              }
            />
          </Field>
          <Field label="الوحدة">
            <BizSelect
              value={step.unit}
              ariaLabel="الوحدة"
              onChange={(unit) => onChange({ ...step, unit })}
              options={(["minutes", "hours", "days"] as const).map((unit) => ({
                value: unit,
                label: UNIT_LABEL[unit],
              }))}
            />
          </Field>
        </div>
      )
    case "whatsapp": {
      const usable = options?.offers.filter((offer) => offer.status === "APPROVED") ?? []
      const waiting = (options?.offers.length ?? 0) - usable.length
      const picked = usable.find((offer) => offer.id === step.offerId)
      return (
        <div className="space-y-3">
          {options && !options.whatsappConnected ? (
            <Notice>
              رقم واتساب الشركة غير مربوط بعد، فلن تُرسل الرسالة.{" "}
              <Link href={ROUTES.settingsWhatsApp} className="font-bold underline">
                اربط الرقم
              </Link>
            </Notice>
          ) : null}
          <Field
            label="العرض المُرسل"
            hint="واتساب يسمح ببدء المحادثة برسائل معتمدة فقط، لذلك تختار من عروضك التي اعتمدتها ميتا."
          >
            <BizSelect
              value={picked ? picked.id : NONE}
              ariaLabel="العرض"
              onChange={(next) => onChange({ ...step, offerId: next === NONE ? null : next })}
              options={[
                { value: NONE, label: usable.length ? "اختر العرض" : "لا توجد عروض معتمدة" },
                ...usable.map((offer) => ({ value: offer.id, label: offer.title })),
              ]}
            />
          </Field>
          {picked ? (
            <p
              className="whitespace-pre-line rounded-xl bg-emerald-500/[0.07] px-3 py-2.5 text-xs leading-6 text-foreground"
              dir="auto"
            >
              {picked.body}
            </p>
          ) : null}
          <p className="text-xs leading-6 text-muted-foreground">
            {waiting > 0 ? `${waiting} عرض بانتظار اعتماد ميتا. ` : ""}
            <Link href={ROUTES.businessWhatsApp} className="font-bold text-primary hover:underline">
              اكتب عرضًا جديدًا من «حملات واتساب»
            </Link>
          </p>
        </div>
      )
    }
    case "email":
      return (
        <div className="space-y-3">
          {options && !options.emailAvailable ? (
            <Notice>إرسال البريد غير متاح على هذا الخادم الآن.</Notice>
          ) : null}
          <Field label="عنوان الرسالة">
            <AppInput
              value={step.subject}
              maxLength={150}
              placeholder="مثال: هل نرتب لك عرضًا تجريبيًا؟"
              onChange={(event) => onChange({ ...step, subject: event.target.value })}
            />
          </Field>
          <Field label="نص الرسالة" hint={`اكتب ${NAME_TOKEN} ليظهر اسم العميل مكانها.`}>
            <AppTextarea
              rows={6}
              value={step.body}
              maxLength={4000}
              onChange={(event) => onChange({ ...step, body: event.target.value })}
            />
          </Field>
          <Field label="بريد الرد" hint="اختياري: إن ردّ العميل تصل رسالته إلى هذا البريد.">
            <AppInput
              type="email"
              dir="ltr"
              className="text-right"
              value={step.replyTo ?? ""}
              maxLength={254}
              placeholder="sales@company.com"
              onChange={(event) =>
                onChange({ ...step, replyTo: event.target.value.trim() || null })
              }
            />
          </Field>
        </div>
      )
    case "task":
      return (
        <div className="space-y-3">
          <Field label="عنوان المهمة" hint={`اكتب ${NAME_TOKEN} ليظهر اسم العميل مكانها.`}>
            <AppInput
              value={step.subject}
              maxLength={200}
              placeholder={`مثال: اتصل بـ ${NAME_TOKEN}`}
              onChange={(event) => onChange({ ...step, subject: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="تُستحق بعد (أيام)" hint="صفر: في اليوم نفسه.">
              <AppInput
                type="number"
                min={0}
                max={90}
                value={step.dueInDays}
                onChange={(event) =>
                  onChange({ ...step, dueInDays: numberOf(event.target.value, 0, 90) })
                }
              />
            </Field>
            <Field label="تفاصيل" hint="اختياري.">
              <AppInput
                value={step.body ?? ""}
                maxLength={1000}
                onChange={(event) => onChange({ ...step, body: event.target.value || null })}
              />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            تُسند للمسؤول عن العميل وتظهر في «المهام والمواعيد».
          </p>
        </div>
      )
    case "note":
      return (
        <Field label="نص الملاحظة">
          <AppTextarea
            rows={3}
            value={step.text}
            maxLength={1000}
            onChange={(event) => onChange({ ...step, text: event.target.value })}
          />
        </Field>
      )
    case "assign":
      return (
        <Field label="الموظف">
          <OwnerPicker
            value={step.owner || null}
            names={options?.owners ?? []}
            onChange={(owner) => onChange({ ...step, owner: owner ?? "" })}
          />
        </Field>
      )
    case "tk_status":
      return (
        <Field label="تصير حالة التذكرة">
          <BizSelect
            value={step.status}
            ariaLabel="الحالة"
            onChange={(status) => onChange({ ...step, status })}
            options={selectOptions(TICKET_STATUS_LABEL)}
          />
        </Field>
      )
    case "tk_priority":
      return (
        <Field label="تصير أولوية التذكرة">
          <BizSelect
            value={step.priority}
            ariaLabel="الأولوية"
            onChange={(priority) => onChange({ ...step, priority })}
            options={selectOptions(TICKET_PRIORITY_LABEL)}
          />
        </Field>
      )
    case "tk_reply":
      return (
        <div className="space-y-3">
          <Field
            label="نص الرسالة"
            hint={`اكتب ${NAME_TOKEN} لاسم العميل، و${NUMBER_TOKEN} لرقم التذكرة.`}
          >
            <AppTextarea
              rows={4}
              value={step.text}
              maxLength={2000}
              onChange={(event) => onChange({ ...step, text: event.target.value })}
            />
          </Field>
          <p className="text-xs leading-6 text-muted-foreground">
            تصل العميل في محادثة التذكرة نفسها، أو على بريده إن جاءت التذكرة من الموقع أو المنصة.
            واتساب يسمح بها خلال 24 ساعة من آخر رسالة للعميل فقط.
          </p>
        </div>
      )
    case "alert":
      return (
        <div className="space-y-3">
          <Field label="من يصله التنبيه" hint="بريد واحد أو أكثر، بينها فاصلة.">
            <AppInput
              dir="ltr"
              className="text-right"
              inputMode="email"
              value={step.emails}
              maxLength={600}
              placeholder="manager@company.com"
              onChange={(event) => onChange({ ...step, emails: event.target.value })}
            />
          </Field>
          <Field label="ملاحظة في البريد" hint="اختياري. يصل معها عنوان التذكرة والعميل ورابطها.">
            <AppInput
              value={step.text ?? ""}
              maxLength={1000}
              onChange={(event) => onChange({ ...step, text: event.target.value || null })}
            />
          </Field>
        </div>
      )
    case "lead_stage":
      return (
        <Field label="ينتقل إلى">
          <StagePick
            value={step.stageId}
            stages={options?.leadStages ?? []}
            onChange={(stageId) => onChange({ ...step, stageId })}
          />
        </Field>
      )
    case "deal_stage":
      return (
        <Field label="تنتقل الصفقة إلى">
          <StagePick
            value={step.stageId}
            stages={options?.pipelineStages ?? []}
            onChange={(stageId) => onChange({ ...step, stageId })}
          />
        </Field>
      )
    default:
      return (
        <p className="text-xs leading-6 text-muted-foreground">
          يصير العميل SQL وتُفتح له صفقة في مسار المبيعات، وتنتهي الأتمتة عند هذه الخطوة.
        </p>
      )
  }
}

// The steps to choose from, where a plus was pressed.
function StepPicker({
  allowed,
  onPick,
  onClose,
}: {
  allowed: AutomationStepType[]
  onPick: (type: AutomationStepType) => void
  onClose: () => void
}) {
  return (
    <div className="rounded-2xl border border-dashed border-primary/40 bg-primary/[0.03] p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-extrabold text-foreground">أضف خطوة</p>
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-bold text-muted-foreground hover:text-foreground"
        >
          إلغاء
        </button>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {allowed.map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => onPick(type)}
            className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-card px-2.5 py-2 text-start transition-colors hover:border-primary/50 hover:bg-primary/[0.04]"
          >
            <Badge mark={STEP[type]} size="sm" />
            <span className="min-w-0">
              <span className="block text-[12.5px] font-bold text-foreground">
                {STEP[type].label}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {STEP[type].hint}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function AddHere({ onClick }: { onClick: () => void }) {
  return (
    <Connector>
      <button
        type="button"
        onClick={onClick}
        aria-label="أضف خطوة هنا"
        title="أضف خطوة هنا"
        className="flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
      >
        <Plus className="size-3.5" />
      </button>
    </Connector>
  )
}

function AutomationEditor({
  scope,
  initial,
  editingId,
  wasEnabled,
  options,
  onClose,
  onSaved,
}: {
  // Which list the rule belongs to: only that list's starts are offered.
  scope: "sales" | "tickets"
  initial: AutomationInput
  // Null for a new rule.
  editingId: string | null
  wasEnabled: boolean
  options: AutomationOptions | null
  onClose: () => void
  onSaved: (saved: AutomationDetail) => void
}) {
  const [draft, setDraft] = useState<AutomationInput>(initial)
  // The box that is open to be filled: "trigger", or a step's place.
  const [openBox, setOpenBox] = useState<"trigger" | number | null>(editingId ? null : "trigger")
  // Where a step is being added (the place it will take), if anywhere.
  const [adding, setAdding] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  const allowed = stepsFor(draft.trigger.type)
  const gaps = gapsOf(draft)
  const set = (patch: Partial<AutomationInput>) => setDraft((now) => ({ ...now, ...patch }))
  const setStep = (index: number, next: AutomationStep) =>
    set({ steps: draft.steps.map((step, at) => (at === index ? next : step)) })

  function insert(at: number, type: AutomationStepType) {
    const steps = [...draft.steps]
    steps.splice(at, 0, newStep(type))
    set({ steps })
    setAdding(null)
    setOpenBox(type === "to_sales" ? null : at)
  }
  function move(index: number, by: -1 | 1) {
    const to = index + by
    if (to < 0 || to >= draft.steps.length) return
    const steps = [...draft.steps]
    ;[steps[index], steps[to]] = [steps[to], steps[index]]
    set({ steps })
    setOpenBox(openBox === index ? to : openBox)
  }
  function remove(index: number) {
    set({ steps: draft.steps.filter((_, at) => at !== index) })
    setOpenBox(null)
  }

  async function save(turnOn: boolean) {
    if (!draft.name.trim()) {
      toast.error("اكتب اسمًا للأتمتة.")
      return
    }
    if ((turnOn || wasEnabled) && gaps.length > 0) {
      toast.error(gaps[0])
      return
    }
    setSaving(true)
    try {
      const input = { ...draft, name: draft.name.trim() }
      let saved = editingId
        ? await businessService.updateAutomation(editingId, input)
        : await businessService.createAutomation(input)
      if (turnOn && !saved.enabled) {
        saved = await businessService.setAutomationEnabled(saved.id, true)
      }
      toast.success(turnOn ? "حُفظت الأتمتة وفُعّلت" : "حُفظت الأتمتة")
      onSaved(saved)
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setSaving(false)
    }
  }

  const trigger = draft.trigger
  const onLead = ["lead_created", "lead_stage", "lead_idle"].includes(trigger.type)
  const onTicket = ON_TICKET.includes(trigger.type)

  const actions = (
    <>
      <AppButton variant="outline" onClick={onClose} disabled={saving}>
        إلغاء
      </AppButton>
      {wasEnabled ? (
        <AppButton onClick={() => void save(false)} disabled={saving}>
          حفظ
        </AppButton>
      ) : (
        <>
          <AppButton variant="outline" onClick={() => void save(false)} disabled={saving}>
            حفظ كمسودة
          </AppButton>
          <AppButton onClick={() => void save(true)} disabled={saving}>
            حفظ وتفعيل
          </AppButton>
        </>
      )}
    </>
  )

  return (
    <>
      {/* The page's own bar: where it is, what it is called, and the way out or on. It stays in
          sight however long the flow grows. */}
      <div className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="رجوع إلى القائمة"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowRight className="size-5" />
          </button>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">
              {scope === "tickets" ? "أتمتة التذاكر" : "أتمتة المبيعات"}
            </p>
            <h1 className="truncate text-[20px] font-extrabold leading-7 text-foreground">
              {draft.name.trim() || (editingId ? "تعديل الأتمتة" : "أتمتة جديدة")}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* What the rule is */}
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-5 shadow-xs lg:sticky lg:top-24 lg:order-2">
          <div>
            <h2 className="text-[15px] font-bold text-foreground">عن هذه الأتمتة</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              اسمها ونوعها، ومتى تتوقف من نفسها.
            </p>
          </div>
          <Field label="اسم الأتمتة">
            <AppInput
              value={draft.name}
              maxLength={120}
              placeholder="مثال: ترحيب بالعملاء الجدد"
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <Field label="النوع">
            <BizSelect<AutomationCategory>
              value={draft.category}
              ariaLabel="النوع"
              onChange={(category) => set({ category })}
              options={CATEGORIES.map((key) => ({ value: key, label: CATEGORY[key].label }))}
            />
          </Field>

          <div className="space-y-3 rounded-2xl border border-border/70 bg-muted/30 p-3.5">
            <p className="text-[12.5px] font-extrabold text-foreground">متى تتوقف قبل نهايتها؟</p>
            <label className="flex items-start gap-3">
              <AppSwitch
                checked={draft.stopWhenMoved}
                onCheckedChange={(stopWhenMoved) => set({ stopWhenMoved })}
              />
              <span className="text-xs leading-6 text-muted-foreground">
                <b className="block text-foreground">
                  {onTicket ? "إذا تغيّر حال التذكرة" : "إذا تحرّك العميل من نفسه"}
                </b>
                {onTicket
                  ? "حُلّت أو أُغلقت، أو خرجت من الحالة التي بدأت عندها: لا داعي لبقية الخطوات."
                  : onLead
                    ? "نُقل إلى المبيعات أو استُبعد: لا داعي لبقية الخطوات."
                    : "أُغلقت الصفقة أو أُلغي الاشتراك: لا داعي لبقية الخطوات."}
              </span>
            </label>
            <label className="flex items-start gap-3">
              <AppSwitch
                checked={draft.stopOnReply}
                onCheckedChange={(stopOnReply) => set({ stopOnReply })}
              />
              <span className="text-xs leading-6 text-muted-foreground">
                <b className="block text-foreground">إذا ردّ العميل على واتساب</b>
                يتولى فريقك المحادثة من «المحادثات»، وتتوقف الرسائل الآلية.
              </span>
            </label>
          </div>

          {gaps.length > 0 ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3.5">
              <p className="text-[12.5px] font-extrabold text-amber-800 dark:text-amber-200">
                ينقصها قبل التفعيل
              </p>
              <ul className="mt-1.5 list-disc space-y-1 ps-4 text-xs leading-6 text-amber-800 dark:text-amber-200">
                {gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="rounded-2xl bg-emerald-500/[0.07] px-3.5 py-3 text-xs leading-6 text-emerald-800 dark:text-emerald-200">
              جاهزة للتفعيل. تعمل على ما يحدث بعد تفعيلها فقط،{" "}
              {onTicket ? "وكل تذكرة تمرّ بها مرة واحدة." : "وكل عميل يمرّ بها مرة واحدة."}
            </p>
          )}
        </div>

        {/* The flow */}
        <div className="rounded-2xl border border-border/70 bg-[radial-gradient(circle,theme(colors.border)_1px,transparent_1px)] p-5 [background-size:16px_16px] sm:p-8 lg:order-1">
          <div className="mx-auto w-full max-w-xl">
            <div className="mb-5 text-center">
              <h2 className="text-[16px] font-extrabold text-foreground">مسار الأتمتة</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                حدّد ما الذي يبدأها، ثم رتّب الخطوات التي تُنفَّذ بعده. اضغط على أي مربع لتعبئته.
              </p>
            </div>
            {/* What starts it */}
            <div
              className={cn(
                "rounded-2xl border bg-card shadow-xs",
                openBox === "trigger" ? "border-violet-500/50" : "border-violet-500/30"
              )}
            >
              <button
                type="button"
                onClick={() => setOpenBox(openBox === "trigger" ? null : "trigger")}
                className="flex w-full items-center gap-3 px-3.5 py-3 text-start"
              >
                <Badge mark={TRIGGER[trigger.type]} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold text-violet-600">البداية</span>
                  <span className="block truncate text-[13px] font-extrabold text-foreground">
                    {triggerLine(trigger, options)}
                  </span>
                </span>
                <span className="text-xs font-bold text-primary">
                  {openBox === "trigger" ? "تم" : "تغيير"}
                </span>
              </button>
              {openBox === "trigger" ? (
                <div className="space-y-3 border-t border-border/60 p-3.5">
                  <Field label="ما الذي يبدأ الأتمتة؟" hint={TRIGGER[trigger.type].hint}>
                    <BizSelect<AutomationTriggerType>
                      value={trigger.type}
                      ariaLabel="البداية"
                      onChange={(type) =>
                        set({
                          trigger: triggerOf(type, options),
                          // A rule about tickets files itself under customer support.
                          category:
                            ON_TICKET.includes(type) && draft.category === "other"
                              ? "support"
                              : draft.category,
                        })
                      }
                      options={TRIGGER_TYPES.filter(
                        (type) => ON_TICKET.includes(type) === (scope === "tickets")
                      ).map((type) => ({ value: type, label: TRIGGER[type].label }))}
                    />
                  </Field>
                  {trigger.type === "lead_stage" ? (
                    <Field label="المرحلة">
                      <StagePick
                        value={trigger.stageId}
                        stages={options?.leadStages ?? []}
                        onChange={(stageId) => set({ trigger: { ...trigger, stageId } })}
                      />
                    </Field>
                  ) : null}
                  {trigger.type === "deal_stage" ? (
                    <Field label="المرحلة">
                      <StagePick
                        value={trigger.stageId}
                        stages={options?.pipelineStages ?? []}
                        onChange={(stageId) => set({ trigger: { ...trigger, stageId } })}
                      />
                    </Field>
                  ) : null}
                  {trigger.type === "ticket_created" ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="المصدر">
                        <BizSelect
                          value={trigger.source}
                          ariaLabel="المصدر"
                          onChange={(source) => set({ trigger: { ...trigger, source } })}
                          options={[
                            { value: "all", label: "كل المصادر" },
                            ...selectOptions(TICKET_SOURCE_LABEL),
                          ]}
                        />
                      </Field>
                      <Field label="نوع المشكلة">
                        <BizSelect
                          value={trigger.category}
                          ariaLabel="نوع المشكلة"
                          onChange={(category) => set({ trigger: { ...trigger, category } })}
                          options={[
                            { value: "all", label: "كل الأنواع" },
                            ...selectOptions(TICKET_CATEGORY_LABEL),
                          ]}
                        />
                      </Field>
                      <Field label="الأولوية">
                        <BizSelect
                          value={trigger.priority}
                          ariaLabel="الأولوية"
                          onChange={(priority) => set({ trigger: { ...trigger, priority } })}
                          options={[
                            { value: "all", label: "كل الأولويات" },
                            ...selectOptions(TICKET_PRIORITY_LABEL),
                          ]}
                        />
                      </Field>
                    </div>
                  ) : null}
                  {trigger.type === "ticket_status" ? (
                    <Field label="الحالة">
                      <BizSelect
                        value={trigger.status}
                        ariaLabel="الحالة"
                        onChange={(status) => set({ trigger: { ...trigger, status } })}
                        options={selectOptions(TICKET_STATUS_LABEL)}
                      />
                    </Field>
                  ) : null}
                  {trigger.type === "ticket_waiting" ? (
                    <Field label="بعد كم يومًا بلا رد من العميل؟">
                      <AppInput
                        type="number"
                        min={1}
                        max={90}
                        value={trigger.days}
                        onChange={(event) =>
                          set({
                            trigger: { ...trigger, days: numberOf(event.target.value, 1, 90) },
                          })
                        }
                      />
                    </Field>
                  ) : null}
                  {trigger.type === "lead_idle" || trigger.type === "subscription_ending" ? (
                    <Field
                      label={
                        trigger.type === "lead_idle"
                          ? "بعد كم يومًا بلا متابعة؟"
                          : "قبل التجديد بكم يومًا؟"
                      }
                    >
                      <AppInput
                        type="number"
                        min={1}
                        max={trigger.type === "lead_idle" ? 365 : 90}
                        value={trigger.days}
                        onChange={(event) =>
                          set({
                            trigger: {
                              ...trigger,
                              days: numberOf(
                                event.target.value,
                                1,
                                trigger.type === "lead_idle" ? 365 : 90
                              ),
                            },
                          })
                        }
                      />
                    </Field>
                  ) : null}
                </div>
              ) : null}
            </div>

            {draft.steps.map((step, index) => {
              const wrong = !allowed.includes(step.type)
              const isOpen = openBox === index
              return (
                <div key={step.id ?? index}>
                  {adding === index ? (
                    <>
                      <Connector />
                      <StepPicker
                        allowed={allowed}
                        onPick={(type) => insert(index, type)}
                        onClose={() => setAdding(null)}
                      />
                      <Connector />
                    </>
                  ) : (
                    <AddHere onClick={() => setAdding(index)} />
                  )}
                  <div
                    className={cn(
                      "rounded-2xl border bg-card shadow-xs",
                      wrong
                        ? "border-rose-500/50"
                        : isOpen
                          ? "border-primary/50"
                          : "border-border/70"
                    )}
                  >
                    <div className="flex items-center gap-1 pe-2">
                      <button
                        type="button"
                        onClick={() => setOpenBox(isOpen ? null : index)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3 text-start"
                      >
                        <Badge mark={STEP[step.type]} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[11px] font-bold text-muted-foreground">
                            الخطوة {index + 1} · {STEP[step.type].label}
                          </span>
                          <span
                            className="block truncate text-[13px] font-extrabold text-foreground"
                            dir="auto"
                          >
                            {stepLine(step, options)}
                          </span>
                        </span>
                      </button>
                      {(
                        [
                          ["أعلى", <ArrowUp key="u" />, () => move(index, -1), index === 0],
                          [
                            "أسفل",
                            <ArrowDown key="d" />,
                            () => move(index, 1),
                            index === draft.steps.length - 1,
                          ],
                          ["حذف", <Trash2 key="x" />, () => remove(index), false],
                        ] as const
                      ).map(([label, icon, act, off]) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={label}
                          title={label}
                          disabled={off}
                          onClick={act}
                          className={cn(
                            "flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30 [&>svg]:size-3.5",
                            label === "حذف" && "hover:bg-rose-500/10 hover:text-rose-600"
                          )}
                        >
                          {icon}
                        </button>
                      ))}
                    </div>
                    {wrong ? (
                      <p className="border-t border-border/60 px-3.5 py-2.5 text-xs font-semibold text-rose-600">
                        هذه الخطوة لا تناسب البداية المختارة. احذفها.
                      </p>
                    ) : isOpen ? (
                      <div className="border-t border-border/60 p-3.5">
                        <StepFields
                          step={step}
                          options={options}
                          onChange={(next) => setStep(index, next)}
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}

            {adding === draft.steps.length ? (
              <>
                <Connector />
                <StepPicker
                  allowed={allowed}
                  onPick={(type) => insert(draft.steps.length, type)}
                  onClose={() => setAdding(null)}
                />
              </>
            ) : (
              <>
                <Connector />
                <button
                  type="button"
                  onClick={() => setAdding(draft.steps.length)}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 py-3 text-[13px] font-bold text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                >
                  <Plus className="size-4" />
                  أضف خطوة
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

const BLANK: AutomationInput = {
  name: "",
  category: "other",
  trigger: { type: "lead_created" },
  steps: [],
  stopWhenMoved: true,
  stopOnReply: false,
}

const inputOf = (rule: AutomationDetail): AutomationInput => ({
  name: rule.name,
  category: rule.category,
  trigger: rule.trigger,
  steps: rule.steps,
  stopWhenMoved: rule.stopWhenMoved,
  stopOnReply: rule.stopOnReply,
})

// The builder's page: a new rule (blank, from a ready-made one named in the address, or as a
// copy of another), or the rule with this id.
export function BusinessAutomationEditorPage({ id }: { id?: string }) {
  const router = useRouter()
  const query = useSearchParams()
  const template = query.get("template")
  const copyOf = query.get("copy")
  const asked: "sales" | "tickets" = query.get("scope") === "tickets" ? "tickets" : "sales"
  const options = useLoad(() => businessService.automationOptions(), [])
  const source = id ?? copyOf
  const existing = useLoad(
    () => (source ? businessService.automation(source) : Promise.resolve(null)),
    [source]
  )
  // Where the builder starts from, settled once what it needs has arrived (a ready-made rule
  // reads the company's own stages).
  const [start, setStart] = useState<AutomationInput | null>(null)
  const ready = options.data !== null && (!source || existing.data !== null)
  useEffect(() => {
    if (start || !ready) return
    const timer = setTimeout(() => {
      if (existing.data) {
        setStart(
          id
            ? inputOf(existing.data)
            : { ...inputOf(existing.data), name: `${existing.data.name} (نسخة)` }
        )
        return
      }
      const made = [...TEMPLATES, ...TICKET_TEMPLATES].find((entry) => entry.key === template)
      setStart(
        made
          ? made.build(options.data)
          : asked === "tickets"
            ? {
                ...BLANK,
                category: "support",
                trigger: {
                  type: "ticket_created",
                  source: "all",
                  category: "all",
                  priority: "all",
                },
              }
            : BLANK
      )
    }, 0)
    return () => clearTimeout(timer)
  }, [start, ready, existing.data, options.data, id, template, asked])

  // The list it belongs to: by what starts it, once it has a start.
  const scope: "sales" | "tickets" = start
    ? ON_TICKET.includes(start.trigger.type)
      ? "tickets"
      : "sales"
    : asked
  const back = (selected?: string) => {
    const list = scope === "tickets" ? ROUTES.businessAutomationTickets : ROUTES.businessAutomation
    router.push(selected ? `${list}?a=${selected}` : list)
  }

  if ((source && existing.error) || options.error) {
    return (
      <p className="py-20 text-center text-sm text-muted-foreground">
        تعذّر فتح الأتمتة.{" "}
        <button className="font-bold text-primary" onClick={() => back()}>
          رجوع إلى الأتمتة
        </button>
      </p>
    )
  }
  if (!start) {
    return (
      <p className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        جارٍ التحميل…
      </p>
    )
  }
  return (
    <AutomationEditor
      scope={scope}
      initial={start}
      editingId={id ?? null}
      wasEnabled={Boolean(id && existing.data?.enabled)}
      options={options.data}
      onClose={() => back(id)}
      onSaved={(saved) => back(saved.id)}
    />
  )
}
