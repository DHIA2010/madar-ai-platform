"use client"

// المساعد الذكي ← الأسلوب: who the assistant says it is, how it speaks, whether it helps a
// buyer along, the store's own instructions, and what it may read of a customer's record.

import { useEffect, useState } from "react"
import { Check, Handshake, ShieldCheck, Smile } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppInput, AppSwitch, AppTextarea } from "@/components/app"

import { useChatEdition } from "../services/chat-edition"
import { assistantErrorWord, settingsInput } from "../services/knowledge"
import type { AssistantTone, CustomerDataKind, InboxSettings } from "../types/business.types"
import { Field } from "./biz-dialog"
import { formatNumber, Panel } from "./business-ui"

// What the AI may read of the customer's own record: the kind, its name, and what it holds.
const DATA_KINDS: Array<[CustomerDataKind, string, string]> = [
  ["profile", "من هو", "اسمه ومنشأته وحالته والموظف المسؤول عنه."],
  ["subscription", "الاشتراك", "الباقة وحالتها وموعد التجديد."],
  ["invoices", "الفواتير", "آخر فواتيره وهل هي مدفوعة."],
  ["tickets", "تذاكر الدعم", "تذاكره وحالة كل واحدة ومن يتابعها."],
  ["sales", "الصفقات", "صفقاته المفتوحة ومرحلتها."],
  ["platform", "بيانات منصتكم", "ما يرسله كود منصتكم عن العميل (الباقة، آخر طلب...)."],
  ["history", "ملاحظات الفريق", "ليفهم الوضع فقط. لا ينقلها للعميل أبدًا."],
]
// Where the code's template stands at Meta, in the company's words.
const CODE_TEMPLATE: Record<
  string,
  { word: string; tone: string; hint: string | null; submit: boolean }
> = {
  APPROVED: { word: "معتمد", tone: "text-emerald-600", hint: null, submit: false },
  PENDING: {
    word: "قيد المراجعة",
    tone: "text-amber-600",
    hint: "تعتمده ميتا عادة خلال دقائق إلى ساعات.",
    submit: false,
  },
  REJECTED: {
    word: "مرفوض",
    tone: "text-rose-600",
    hint: "رفضته ميتا. تواصلوا معنا لنراجع السبب.",
    submit: false,
  },
  MISSING: {
    word: "لم يُرسل بعد",
    tone: "text-foreground",
    hint: "أرسلوه مرة واحدة، ولن يعمل التحقق قبل اعتماده.",
    submit: true,
  },
  NO_NUMBER: {
    word: "لا يوجد رقم واتساب مربوط",
    tone: "text-foreground",
    hint: "اربطوا رقم واتساب الشركة أولًا.",
    submit: false,
  },
  UNKNOWN: {
    word: "غير معروف",
    tone: "text-foreground",
    hint: "تعذّر قراءة حالته الآن.",
    submit: false,
  },
}

const TONES: Array<{
  value: AssistantTone
  title: string
  hint: string
  example: string
  icon: typeof Smile
}> = [
  {
    value: "friendly",
    title: "ودود",
    hint: "قريب وبسيط، كموظف يعرف عملاءه.",
    example: "هلا والله! أبشر، التوصيل للرياض يوصلك خلال يومين بإذن الله.",
    icon: Smile,
  },
  {
    value: "formal",
    title: "رسمي",
    hint: "مهذّب ومباشر، بلا تبسّط.",
    example: "أهلًا بكم. يستغرق التوصيل إلى الرياض يومي عمل من تأكيد الطلب.",
    icon: Handshake,
  },
]

const EXAMPLES = [
  "خاطب العميل بلهجة سعودية بسيطة، واجعل ردودك قصيرة.",
  "ذكّر العميل بأن الشحن مجاني للطلبات فوق 200 ريال حين يسأل عن منتج.",
  "إذا سأل العميل عن البيع بالجملة أو الكميات الكبيرة فحوّله لموظف.",
]

interface Draft {
  assistantName: string
  tone: AssistantTone
  sells: boolean
  instructions: string
  dataKinds: CustomerDataKind[]
  verifyOtherNumber: boolean
}

function draftOf(settings: InboxSettings): Draft {
  const input = settingsInput(settings)
  return {
    assistantName: input.assistantName,
    tone: input.tone,
    sells: input.sells,
    instructions: input.instructions,
    dataKinds: input.dataKinds,
    verifyOtherNumber: input.verifyOtherNumber,
  }
}
const same = (a: Draft, b: Draft) =>
  a.assistantName.trim() === b.assistantName.trim() &&
  a.tone === b.tone &&
  a.sells === b.sells &&
  a.instructions.trim() === b.instructions.trim() &&
  a.verifyOtherNumber === b.verifyOtherNumber &&
  [...a.dataKinds].sort().join() === [...b.dataKinds].sort().join()

export function StyleTab({
  settings,
  canManage,
  onSaved,
  onDirty,
}: {
  settings: InboxSettings
  canManage: boolean
  onSaved: (next: InboxSettings) => void
  onDirty: (dirty: boolean) => void
}) {
  const { api } = useChatEdition()
  const [draft, setDraft] = useState<Draft>(() => draftOf(settings))
  const [codeTemplate, setCodeTemplate] = useState(settings.codeTemplate)
  const [submitting, setSubmitting] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft((now) => ({ ...now, ...patch }))
  const dirty = !same(draft, draftOf(settings))
  useEffect(() => onDirty(dirty), [dirty, onDirty])

  async function save() {
    setBusy(true)
    try {
      const next = await api.saveInboxSettings({
        ...settingsInput(settings),
        assistantName: draft.assistantName.trim(),
        tone: draft.tone,
        sells: draft.sells,
        instructions: draft.instructions.trim(),
        dataKinds: draft.dataKinds,
        verifyOtherNumber: draft.verifyOtherNumber,
      })
      onSaved(next)
      setDraft(draftOf(next))
      toast.success("حُفظ أسلوب المساعد")
    } catch (error) {
      toast.error(assistantErrorWord(error, "تعذّر الحفظ. حاول مرة أخرى."))
    } finally {
      setBusy(false)
    }
  }

  async function submitTemplate() {
    setSubmitting(true)
    try {
      const sent = await api.submitCodeTemplate()
      setCodeTemplate(sent.codeTemplate)
      toast.success("أُرسل القالب إلى ميتا للاعتماد")
    } catch {
      toast.error("تعذّر إرسال القالب. حاول مرة أخرى.")
    } finally {
      setSubmitting(false)
    }
  }

  const toggleKind = (kind: CustomerDataKind) =>
    set({
      dataKinds: draft.dataKinds.includes(kind)
        ? draft.dataKinds.filter((entry) => entry !== kind)
        : [...draft.dataKinds, kind],
    })
  const addExample = (example: string) => {
    if (draft.instructions.includes(example)) return
    const joined = draft.instructions.trim() ? `${draft.instructions.trim()}\n${example}` : example
    if (joined.length <= 3000) set({ instructions: joined })
  }
  const template = CODE_TEMPLATE[codeTemplate ?? "UNKNOWN"] ?? CODE_TEMPLATE.UNKNOWN

  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <Panel title="الشخصية" hint="كيف يعرّف المساعد بنفسه، وبأي نبرة يتحدث مع عملائكم.">
            <div className="space-y-5">
              <Field
                label="اسم المساعد"
                hint="يذكره حين يُسأل من أنت. اتركوه فارغًا ليقول «مساعد» متبوعًا باسم متجركم."
              >
                <AppInput
                  value={draft.assistantName}
                  maxLength={60}
                  dir="auto"
                  disabled={!canManage}
                  placeholder="مثال: نورة"
                  aria-label="اسم المساعد"
                  className="max-w-sm"
                  onChange={(event) => set({ assistantName: event.target.value })}
                />
              </Field>

              <div>
                <span id="assistant-tone" className="mb-1.5 block text-[12.5px] font-bold">
                  النبرة
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="assistant-tone"
                  className="grid gap-3 sm:grid-cols-2"
                >
                  {TONES.map((tone) => {
                    const chosen = draft.tone === tone.value
                    return (
                      <button
                        key={tone.value}
                        type="button"
                        role="radio"
                        aria-checked={chosen}
                        disabled={!canManage}
                        onClick={() => set({ tone: tone.value })}
                        className={cn(
                          "relative flex flex-col gap-3 rounded-2xl border p-4 text-start transition-all focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 disabled:cursor-not-allowed",
                          chosen
                            ? "border-primary bg-primary/[0.05] shadow-xs"
                            : "border-border/70 hover:border-primary/40"
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              "flex size-9 items-center justify-center rounded-xl",
                              chosen
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground"
                            )}
                          >
                            <tone.icon className="size-[18px]" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px] font-extrabold text-foreground">
                              {tone.title}
                            </span>
                            <span className="block text-xs text-muted-foreground">{tone.hint}</span>
                          </span>
                          {chosen ? (
                            <span className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                              <Check className="size-3" />
                            </span>
                          ) : null}
                        </span>
                        <span className="rounded-2xl rounded-ss-md bg-muted/70 px-3.5 py-2 text-[12.5px] leading-6 text-foreground">
                          {tone.example}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-start justify-between gap-4 rounded-2xl border border-border/70 p-4">
                <span>
                  <span className="block text-[13.5px] font-bold text-foreground">
                    يساعد العميل على الشراء
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                    حين يبحث العميل عن منتج أو يريد أن يشتري، يقترح المساعد المنتج المناسب بسعره
                    ورابطه بدل أن يحوّله لموظف. إن أُطفئ، يجيب عن الأسئلة فقط ويترك البيع لفريقكم.
                  </span>
                </span>
                <AppSwitch
                  checked={draft.sells}
                  disabled={!canManage}
                  onCheckedChange={(sells) => set({ sells })}
                  aria-label="يساعد العميل على الشراء"
                  className="mt-1"
                />
              </label>
            </div>
          </Panel>

          <Panel
            title="تعليمات خاصة بكم"
            hint="اختياري. قواعد يلتزم بها المساعد في كل رد، بكلماتكم."
          >
            <AppTextarea
              rows={5}
              value={draft.instructions}
              maxLength={3000}
              dir="auto"
              disabled={!canManage}
              aria-label="تعليمات خاصة بكم"
              className="leading-6"
              placeholder="مثال: اعرض حجز موعد في نهاية كل إجابة."
              onChange={(event) => set({ instructions: event.target.value })}
            />
            <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
              {canManage ? (
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {EXAMPLES.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => addExample(example)}
                      className="rounded-full border border-dashed border-border px-3 py-1 text-start text-xs leading-5 text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:border-primary focus-visible:outline-none"
                    >
                      + {example}
                    </button>
                  ))}
                </div>
              ) : null}
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatNumber(draft.instructions.length)} / {formatNumber(3000)}
              </span>
            </div>
          </Panel>

          <Panel
            title="بيانات العميل التي يقرؤها المساعد"
            hint="حين يكتب لكم عميل، يقرأ المساعد سجل هذا العميل وحده (بحسب رقم جواله) ليجيبه عن اشتراكه أو طلبه أو تذكرته. اختاروا ما يُسمح له بقراءته. لا يقرأ شيئًا ما لم تختاروه."
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {DATA_KINDS.map(([kind, label, hint]) => (
                <label
                  key={kind}
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 p-3"
                >
                  <input
                    type="checkbox"
                    checked={draft.dataKinds.includes(kind)}
                    disabled={!canManage}
                    onChange={() => toggleKind(kind)}
                    className="mt-0.5 size-4 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block text-[12.5px] font-bold text-foreground">{label}</span>
                    <span className="block text-[11.5px] leading-5 text-muted-foreground">
                      {hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>

            <div className="mt-4 rounded-2xl border border-border/70 p-4">
              <label className="flex cursor-pointer items-start justify-between gap-4">
                <span>
                  <span className="block text-[13.5px] font-bold text-foreground">
                    عميل يكتب من رقم غير المسجل: تحقق برمز
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                    يطلب منه المساعد رقم جواله المسجل لديكم، فيصل ذلك الرقم رمز تحقق على واتساب من
                    رقمكم. بعد أن يكتب الرمز في المحادثة يجيبه المساعد من سجله. بلا رمز صحيح لا
                    يُعرض شيء.
                  </span>
                </span>
                <AppSwitch
                  checked={draft.verifyOtherNumber}
                  disabled={!canManage}
                  onCheckedChange={(verifyOtherNumber) => set({ verifyOtherNumber })}
                  aria-label="عميل يكتب من رقم غير المسجل: تحقق برمز"
                  className="mt-1"
                />
              </label>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2.5">
                <p className="text-xs leading-5 text-muted-foreground">
                  قالب رمز التحقق عند ميتا: <b className={template.tone}>{template.word}</b>
                  {template.hint ? <span className="block">{template.hint}</span> : null}
                </p>
                {template.submit && canManage ? (
                  <AppButton
                    size="sm"
                    variant="outline"
                    onClick={() => void submitTemplate()}
                    loading={submitting}
                  >
                    إرسال القالب للاعتماد
                  </AppButton>
                ) : null}
              </div>
            </div>
          </Panel>
        </div>

        <aside className="space-y-5">
          <Panel title="ما يقرؤه المساعد من مدار">
            <ul className="list-disc space-y-1 ps-5 text-xs leading-6 text-muted-foreground">
              <li>طلبات العميل نفسه في سلة وزد وشوبيفاي وحالتها (بحسب رقم جواله فقط).</li>
              <li>منتجاتكم وأسعارها والمتوفر منها، مع رابط المنتج أو رابط متجركم.</li>
              <li>مواعيد العميل في الحجوزات، والمواعيد المتاحة ورابط الحجز.</li>
            </ul>
          </Panel>
          <section className="rounded-2xl bg-muted/60 p-5">
            <h2 className="flex items-center gap-2 text-[14px] font-bold text-foreground">
              <ShieldCheck className="size-4 text-emerald-600" />
              قواعد ثابتة يلتزم بها دائمًا
            </h2>
            <ul className="mt-2 list-disc space-y-1 ps-5 text-xs leading-6 text-muted-foreground">
              <li>يجيب من معلوماتكم فقط، ولا يخترع سعرًا أو موعدًا أو خدمة.</li>
              <li>لا يقدّم تشخيصًا طبيًا ولا رأيًا قانونيًا أو ماليًا.</li>
              <li>يحوّل المحادثة لموظف إذا لم يعرف الجواب، أو طلب العميل موظفًا، أو اشتكى.</li>
              <li>الصور والرسائل الصوتية تُحوَّل لموظف مباشرة.</li>
              <li>لا يعطي عميلًا بيانات عميل آخر، ولا ينقل ملاحظات فريقكم الداخلية.</li>
            </ul>
          </section>
        </aside>
      </div>

      {canManage ? (
        <div
          className={cn(
            "sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-3 shadow-lg transition-colors",
            dirty ? "border-amber-500/40" : "border-border/70"
          )}
        >
          <p
            className={cn(
              "text-[13px] font-semibold",
              dirty ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"
            )}
            aria-live="polite"
          >
            {dirty ? "لديكم تغييرات لم تُحفظ بعد." : "كل التغييرات محفوظة."}
          </p>
          <div className="flex flex-wrap gap-2">
            {dirty ? (
              <AppButton
                variant="outline"
                disabled={busy}
                onClick={() => setDraft(draftOf(settings))}
              >
                تراجع
              </AppButton>
            ) : null}
            <AppButton onClick={() => void save()} loading={busy} disabled={!dirty}>
              حفظ الأسلوب
            </AppButton>
          </div>
        </div>
      ) : null}
    </div>
  )
}
