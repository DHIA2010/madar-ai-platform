"use client"

// مصادر البيانات: the addresses on the company's own system that answer about one thing (an
// order, a booking, a balance). Written once here; a flow asks one in its «جلب بيانات» step,
// and the AI asks it by itself when a customer's question needs it.

import { useState } from "react"
import { DatabaseZap, Loader2, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { AppButton, AppInput, AppSwitch, AppTextarea } from "@/components/app"

import { businessService } from "../services/business.service"
import type { DataSource, DataSourceInput, DataSourceResult } from "../types/business.types"
import { BizDialog, BizSelect, Field } from "./biz-dialog"
import { Panel, Pill } from "./business-ui"
import { confirmAction } from "./confirm"

const OUTCOME: Record<
  DataSourceResult["outcome"],
  { label: string; tone: "good" | "warn" | "bad" }
> = {
  found: { label: "آخر استعلام: وُجد", tone: "good" },
  not_found: { label: "آخر استعلام: لا نتيجة", tone: "warn" },
  failed: { label: "آخر استعلام: تعذّر", tone: "bad" },
}
const BLANK: DataSourceInput = {
  name: "",
  purpose: "",
  method: "GET",
  url: "",
  inputs: [{ key: "order_number", label: "رقم الطلب" }],
  aiEnabled: true,
  knownOnly: false,
  enabled: true,
}
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,29}$/

// What the form still lacks, in the person's words (the server checks the same).
function gapsOf(draft: DataSourceInput) {
  if (!draft.name.trim()) return "اكتبوا اسم المصدر."
  if (!/^https:\/\/[^\s/]+\.[^\s/]+/.test(draft.url.trim())) {
    return "اكتبوا رابطًا يبدأ بـ https:// على نظامكم."
  }
  for (const input of draft.inputs) {
    if (!KEY.test(input.key.trim())) {
      return "اسم القيمة في الرابط: حروف إنجليزية وأرقام وشرطة سفلية فقط، مثل order_number."
    }
    if (!input.label.trim()) return "اكتبوا ماذا تعني كل قيمة، مثل: رقم الطلب."
  }
  const keys = draft.inputs.map((input) => input.key.trim().toLowerCase())
  if (new Set(keys).size < keys.length) return "قيمتان بالاسم نفسه."
  return null
}

function SourceDialog({
  source,
  onClose,
  onSaved,
}: {
  source: DataSource | null
  onClose: () => void
  onSaved: () => void
}) {
  const [draft, setDraft] = useState<DataSourceInput>(
    source
      ? {
          name: source.name,
          purpose: source.purpose,
          method: source.method,
          url: source.url,
          inputs: source.inputs,
          aiEnabled: source.aiEnabled,
          knownOnly: source.knownOnly,
          enabled: source.enabled,
        }
      : BLANK
  )
  // The secret is typed only to set or change it: the saved one is never shown.
  const [secret, setSecret] = useState("")
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<DataSourceInput>) => setDraft((now) => ({ ...now, ...patch }))
  const setInput = (index: number, patch: Partial<DataSourceInput["inputs"][number]>) =>
    set({
      inputs: draft.inputs.map((input, at) => (at === index ? { ...input, ...patch } : input)),
    })

  async function save() {
    const gap = gapsOf(draft)
    if (gap) {
      toast.error(gap)
      return
    }
    setSaving(true)
    try {
      const input: DataSourceInput = {
        ...draft,
        name: draft.name.trim(),
        url: draft.url.trim(),
        inputs: draft.inputs.map((entry) => ({ key: entry.key.trim(), label: entry.label.trim() })),
        ...(secret.trim() ? { secret: secret.trim() } : {}),
      }
      if (source) await businessService.updateDataSource(source.id, input)
      else await businessService.createDataSource(input)
      toast.success("حُفظ مصدر البيانات")
      onSaved()
    } catch {
      toast.error("تعذّر الحفظ. تأكدوا أن الرابط عام ويبدأ بـ https://.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <BizDialog
      open
      onClose={onClose}
      title={source ? "تعديل مصدر البيانات" : "مصدر بيانات جديد"}
      description="رابط على نظامكم يجيب عن شيء واحد حين يُعطى ما يعرّفه: طلب برقمه، حجز، رصيد، شحنة."
      icon={<DatabaseZap />}
      footer={
        <>
          <AppButton variant="outline" onClick={onClose} disabled={saving}>
            إلغاء
          </AppButton>
          <AppButton onClick={() => void save()} disabled={saving}>
            حفظ
          </AppButton>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم">
          <AppInput
            value={draft.name}
            maxLength={80}
            placeholder="حالة الطلب"
            onChange={(event) => set({ name: event.target.value })}
          />
        </Field>
        <Field label="الطريقة">
          <BizSelect
            value={draft.method}
            ariaLabel="الطريقة"
            onChange={(method) => set({ method })}
            options={[
              { value: "GET", label: "GET (القيم في الرابط)" },
              { value: "POST", label: "POST (القيم في جسم الطلب)" },
            ]}
          />
        </Field>
        <Field wide label="عمّ يجيب؟" hint="يقرؤه المساعد الآلي ليعرف متى يستعلم. اكتبوه بوضوح.">
          <AppTextarea
            rows={2}
            value={draft.purpose}
            maxLength={400}
            placeholder="حالة أي طلب برقمه: أين وصل ومتى يُسلَّم."
            onChange={(event) => set({ purpose: event.target.value })}
          />
        </Field>
        <Field
          wide
          label="الرابط على نظامكم"
          hint="ضعوا اسم القيمة بين قوسين حيث تُكتب في الرابط. يُرسل معه دائمًا جوال العميل (phone) لتتأكدوا أن الطلب له."
        >
          <AppInput
            dir="ltr"
            value={draft.url}
            maxLength={600}
            placeholder="https://api.example.com/orders/{order_number}"
            onChange={(event) => set({ url: event.target.value })}
          />
        </Field>
        <Field
          wide
          label="المفتاح السري"
          hint={
            source?.hasSecret
              ? "محفوظ. اكتبوا مفتاحًا جديدًا لتغييره فقط."
              : "اختياري. يُرسل في ترويسة Authorization: Bearer ليتأكد نظامكم أن السائل مدار."
          }
        >
          <AppInput
            dir="ltr"
            type="password"
            autoComplete="new-password"
            value={secret}
            maxLength={400}
            placeholder={source?.hasSecret ? "••••••••" : ""}
            onChange={(event) => setSecret(event.target.value)}
          />
        </Field>
        <div className="space-y-2 sm:col-span-2">
          <p className="text-[12.5px] font-bold text-foreground">ما يلزمه من العميل</p>
          {draft.inputs.map((input, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem]">
              <AppInput
                dir="ltr"
                value={input.key}
                maxLength={30}
                aria-label="اسم القيمة في الرابط"
                placeholder="order_number"
                onChange={(event) => setInput(index, { key: event.target.value })}
              />
              <AppInput
                value={input.label}
                maxLength={60}
                aria-label="معناها"
                placeholder="رقم الطلب"
                onChange={(event) => setInput(index, { label: event.target.value })}
              />
              <button
                type="button"
                aria-label="حذف القيمة"
                onClick={() => set({ inputs: draft.inputs.filter((_, at) => at !== index) })}
                className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          {draft.inputs.length < 6 ? (
            <button
              type="button"
              className="text-xs font-bold text-primary hover:underline"
              onClick={() => set({ inputs: [...draft.inputs, { key: "", label: "" }] })}
            >
              + قيمة أخرى
            </button>
          ) : null}
        </div>
        <label className="flex items-start justify-between gap-3 rounded-2xl border border-border/70 p-3.5 sm:col-span-2">
          <span>
            <span className="block text-[13px] font-bold text-foreground">
              المساعد الآلي يستعلم منه بنفسه
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
              حين يسأل العميل خارج أي مسار، مثل «وين طلبي 5521؟». إن أُطفئ فلا يُسأل إلا من خطوة في
              مسار.
            </span>
          </span>
          <AppSwitch
            checked={draft.aiEnabled}
            onCheckedChange={(aiEnabled) => set({ aiEnabled })}
            aria-label="المساعد الآلي يستعلم منه بنفسه"
          />
        </label>
        <label className="flex items-start justify-between gap-3 rounded-2xl border border-border/70 p-3.5 sm:col-span-2">
          <span>
            <span className="block text-[13px] font-bold text-foreground">
              للعملاء المعروفين في سجلاتكم فقط
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
              لا يُستعلم لمن لا يعرف مدار رقمه (ليس عميلًا ولا عميلًا محتملًا عندكم).
            </span>
          </span>
          <AppSwitch
            checked={draft.knownOnly}
            onCheckedChange={(knownOnly) => set({ knownOnly })}
            aria-label="للعملاء المعروفين في سجلاتكم فقط"
          />
        </label>
      </div>
    </BizDialog>
  )
}

// The company tries a source with values it types, and reads what its system answered.
function TestDialog({
  source,
  onClose,
  onDone,
}: {
  source: DataSource
  onClose: () => void
  onDone: () => void
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DataSourceResult | null>(null)

  async function run() {
    setBusy(true)
    try {
      setResult(await businessService.testDataSource(source.id, values))
      onDone()
    } catch {
      toast.error("تعذّرت التجربة. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open
      onClose={onClose}
      title={`تجربة «${source.name}»`}
      description="اكتبوا قيمة حقيقية من نظامكم لتروا ما يعيده، وتُحفظ أسماء الحقول لاستخدامها في رسائل المسار."
      icon={<DatabaseZap />}
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إغلاق
          </AppButton>
          <AppButton onClick={() => void run()} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            جرّب الآن
          </AppButton>
        </>
      }
    >
      <div className="space-y-4">
        {source.inputs.length === 0 ? (
          <p className="text-xs text-muted-foreground">هذا المصدر لا يحتاج أي قيمة.</p>
        ) : (
          source.inputs.map((input) => (
            <Field key={input.key} label={input.label}>
              <AppInput
                value={values[input.key] ?? ""}
                maxLength={300}
                onChange={(event) =>
                  setValues((now) => ({ ...now, [input.key]: event.target.value }))
                }
              />
            </Field>
          ))
        )}
        {result ? (
          result.outcome === "found" ? (
            <div className="rounded-2xl bg-emerald-500/[0.07] p-3.5">
              <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
                أجاب نظامكم. اكتبوا اسم الحقل بين قوسين في رسائل المسار ليظهر للعميل:
              </p>
              <dl className="mt-2 space-y-1">
                {result.fields.map((field) => (
                  <div key={field.key} className="flex gap-2 text-xs leading-5">
                    <dt className="shrink-0 font-mono font-bold text-foreground" dir="ltr">
                      {`{${field.key}}`}
                    </dt>
                    <dd className="min-w-0 break-words text-muted-foreground" dir="auto">
                      {field.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : (
            <p className="rounded-2xl bg-amber-500/[0.08] px-3.5 py-3 text-xs leading-6 text-amber-800 dark:text-amber-200">
              {result.outcome === "not_found"
                ? "لم يجد نظامكم شيئًا بهذه القيمة (أو أجاب 404)."
                : `تعذّر الاستعلام: ${result.detail ?? "لا جواب من نظامكم."}`}
            </p>
          )
        ) : null}
      </div>
    </BizDialog>
  )
}

export function DataSourcesPanel({
  sources,
  canManage,
  onChanged,
}: {
  sources: DataSource[]
  canManage: boolean
  onChanged: () => void
}) {
  // undefined: closed. null: a new one.
  const [editing, setEditing] = useState<DataSource | null | undefined>(undefined)
  const [testing, setTesting] = useState<DataSource | null>(null)

  async function remove(source: DataSource) {
    if (
      !(await confirmAction({
        title: `حذف «${source.name}»؟`,
        description: "خطوات «جلب بيانات» التي تستعمله لن تجد شيئًا بعد الحذف.",
        confirmLabel: "حذف",
        danger: true,
      }))
    ) {
      return
    }
    await businessService.deleteDataSource(source.id).catch(() => toast.error("تعذّر الحذف."))
    onChanged()
  }

  return (
    <Panel
      title="مصادر البيانات"
      hint="اربطوا نظامكم مرة واحدة ليجيب المسار والمساعد الآلي من بياناته الحيّة: حالة طلب، موعد حجز، رصيد، شحنة."
      action={
        canManage ? (
          <AppButton size="sm" variant="outline" icon={<Plus />} onClick={() => setEditing(null)}>
            مصدر جديد
          </AppButton>
        ) : null
      }
    >
      {sources.length === 0 ? (
        <p className="py-4 text-center text-xs leading-6 text-muted-foreground">
          لا توجد مصادر بعد. أضيفوا رابطًا من نظامكم، ثم استعملوه في خطوة «جلب بيانات» داخل أي مسار.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {sources.map((source) => (
            <div
              key={source.id}
              className="rounded-2xl border border-border/70 bg-background p-3.5"
            >
              <p className="flex items-center gap-2 text-[13.5px] font-extrabold text-foreground">
                <DatabaseZap className="size-4 shrink-0 text-primary" />
                <span className="min-w-0 truncate" dir="auto">
                  {source.name}
                </span>
              </p>
              {source.purpose ? (
                <p className="mt-1.5 text-xs leading-5 text-muted-foreground" dir="auto">
                  {source.purpose}
                </p>
              ) : null}
              <p className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                {source.method} {source.url}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Pill tone={source.enabled ? "good" : "neutral"}>
                  {source.enabled ? "يعمل" : "متوقف"}
                </Pill>
                {source.aiEnabled ? <Pill tone="info">يستعلم منه المساعد الآلي</Pill> : null}
                {source.knownOnly ? <Pill tone="neutral">للمعروفين فقط</Pill> : null}
                {source.lastOutcome ? (
                  <Pill tone={OUTCOME[source.lastOutcome].tone}>
                    {OUTCOME[source.lastOutcome].label}
                  </Pill>
                ) : (
                  <Pill tone="warn">لم يُجرَّب بعد</Pill>
                )}
              </div>
              {canManage ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <AppButton size="sm" variant="outline" onClick={() => setTesting(source)}>
                    تجربة
                  </AppButton>
                  <AppButton size="sm" variant="outline" onClick={() => setEditing(source)}>
                    تعديل
                  </AppButton>
                  <AppButton size="sm" variant="outline" onClick={() => void remove(source)}>
                    حذف
                  </AppButton>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {editing !== undefined ? (
        <SourceDialog
          key={editing?.id ?? "new"}
          source={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined)
            onChanged()
          }}
        />
      ) : null}
      {testing ? (
        <TestDialog
          key={testing.id}
          source={testing}
          onClose={() => setTesting(null)}
          onDone={onChanged}
        />
      ) : null}
    </Panel>
  )
}
