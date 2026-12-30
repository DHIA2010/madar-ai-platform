"use client"

// مسارات المحادثة: the paths the company draws for its conversations. The list shows each flow
// with how many conversations went through it and what people chose; the builder is a page of
// its own, where the start is chosen and the steps are put in order. A flow runs in «المحادثات»,
// where the team sees it and can end it.

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  CornerDownLeft,
  DatabaseZap,
  HandHelping,
  LifeBuoy,
  ListChecks,
  Loader2,
  MessageCircle,
  MessageSquareMore,
  Plus,
  TextCursorInput,
  Trash2,
  UserPlus,
} from "lucide-react"
import type { ReactNode } from "react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppInput, AppSwitch, AppTextarea } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import { useChatEdition } from "../services/chat-edition"
import type {
  ChatFlow,
  ChatFlowInput,
  ChatFlowStep,
  ChatFlowStepType,
  DataSource,
} from "../types/business.types"
import { BizSelect, Field } from "./biz-dialog"
import { formatNumber, PageHeader, Panel, Pill, SkeletonBlock } from "./business-ui"
import { confirmAction } from "./confirm"
import { DataSourcesPanel } from "./data-sources-panel"
import { OwnerPicker } from "./owner-picker"

const STEP: Record<ChatFlowStepType, { label: string; hint: string; icon: ReactNode }> = {
  message: { label: "رسالة", hint: "نص يُرسل للعميل.", icon: <MessageCircle /> },
  choice: {
    label: "سؤال بخيارات",
    hint: "العميل يضغط زرًا. حتى 3 أزرار، أو قائمة حتى 10.",
    icon: <ListChecks />,
  },
  ask: {
    label: "طلب معلومة",
    hint: "رقم الطلب، المدينة، الاسم... ويُحفظ جوابه.",
    icon: <TextCursorInput />,
  },
  ticket: {
    label: "فتح تذكرة دعم",
    hint: "بما جمعه المسار من إجابات.",
    icon: <LifeBuoy />,
  },
  lead: {
    label: "إضافة كعميل محتمل",
    hint: "يُضاف صاحب المحادثة إلى العملاء المحتملين.",
    icon: <UserPlus />,
  },
  lookup: {
    label: "جلب بيانات",
    hint: "من نظامكم: حالة طلب، حجز، رصيد... ثم تُستعمل في الرد.",
    icon: <DatabaseZap />,
  },
  ai: {
    label: "رد المساعد الآلي",
    hint: "يكتب الرد بنفسه من المحادثة ومما جمعه المسار.",
    icon: <Bot />,
  },
  jump: {
    label: "انتقال",
    hint: "إلى خطوة أخرى، أو إنهاء المسار.",
    icon: <CornerDownLeft />,
  },
  handoff: {
    label: "تحويل لموظف",
    hint: "ينتهي المسار وتنتظر المحادثة أحد أفراد الفريق.",
    icon: <HandHelping />,
  },
}
const STEP_TYPES = Object.keys(STEP) as ChatFlowStepType[]
// Without the CRM app there are no potential customers to add.
const NO_CRM_STEP_TYPES = STEP_TYPES.filter((type) => type !== "lead")
const START: Record<ChatFlowInput["trigger"]["type"], string> = {
  new_chat: "أول رسالة في محادثة جديدة",
  keyword: "رسالة فيها كلمة محددة",
  manual: "يدويًا فقط، من داخل المحادثة",
}
// Written in a message, it becomes the number of the ticket the flow opened.
const TICKET_NUMBER = "{رقم_التذكرة}"
// A dropdown cannot hold an empty choice: this stands for "go on to the next step".
const NEXT = "__next__"
const newId = () => Math.random().toString(36).slice(2, 10)
const newStep = (type: ChatFlowStepType): ChatFlowStep => {
  const id = newId()
  switch (type) {
    case "message":
      return { id, type, text: "" }
    case "choice":
      return { id, type, text: "", saveAs: null, options: [{ label: "" }, { label: "" }] }
    case "ask":
      return { id, type, text: "", saveAs: "" }
    case "ticket":
      return { id, type, subject: null, owner: null }
    case "lookup":
      return { id, type, sourceId: "", inputs: {}, notFound: null }
    case "ai":
      return { id, type, instruction: null }
    case "jump":
      return { id, type, goto: "end" }
    case "handoff":
      return { id, type, text: "سيتواصل معكم أحد أفراد الفريق قريبًا." }
    default:
      return { id, type: "lead" }
  }
}
const lineOf = (step: ChatFlowStep) =>
  step.type === "message" || step.type === "ask"
    ? step.text
    : step.type === "choice"
      ? `${step.text} [${step.options.map((option) => option.label).join(" / ")}]`
      : step.type === "handoff"
        ? (step.text ?? "")
        : step.type === "ticket"
          ? (step.subject ?? "بما جمعه المسار")
          : step.type === "ai"
            ? (step.instruction ?? "")
            : ""

// What a flow still lacks before it can be switched on, in the person's words (the server
// checks the same).
function gapsOf(input: ChatFlowInput) {
  const gaps: string[] = []
  if (input.steps.length === 0) gaps.push("أضف خطوة واحدة على الأقل.")
  if (input.trigger.type === "keyword" && input.trigger.words.length === 0) {
    gaps.push("اكتب كلمة واحدة على الأقل يبدأ عندها المسار.")
  }
  for (const [index, step] of input.steps.entries()) {
    const at = `الخطوة ${index + 1}`
    if (
      (step.type === "message" || step.type === "choice" || step.type === "ask") &&
      !step.text.trim()
    ) {
      gaps.push(`${at}: اكتب النص.`)
    }
    if (step.type === "ask" && !step.saveAs.trim()) gaps.push(`${at}: اكتب اسم المعلومة.`)
    if (step.type === "lookup" && !step.sourceId) gaps.push(`${at}: اختر مصدر البيانات.`)
    if (step.type === "choice") {
      if (step.options.some((option) => !option.label.trim())) gaps.push(`${at}: اكتب كل خيار.`)
      const labels = step.options.map((option) => option.label.trim())
      if (new Set(labels).size < labels.length) gaps.push(`${at}: خياران بالنص نفسه.`)
    }
  }
  return [...new Set(gaps)]
}

// Ready-made flows to start from.
const TEMPLATES: Array<{ key: string; title: string; text: string; build: () => ChatFlowInput }> = [
  {
    key: "menu",
    title: "قائمة ترحيب",
    text: "يرحّب بكل محادثة جديدة ويسأل العميل ماذا يريد، ثم يوجّهه.",
    build: () => {
      const sales = newId()
      const support = newId()
      return {
        name: "قائمة الترحيب",
        trigger: { type: "new_chat" },
        steps: [
          {
            id: newId(),
            type: "choice",
            text: "أهلًا بكم. كيف نخدمكم؟",
            saveAs: "نوع الطلب",
            options: [
              { label: "استفسار أو شراء", goto: sales },
              { label: "مشكلة أو شكوى", goto: support },
              { label: "التحدث مع موظف", goto: support },
            ],
          },
          { id: sales, type: "lead" },
          { id: newId(), type: "message", text: "يسعدنا ذلك. اكتبوا سؤالكم وسنجيبكم حالًا." },
          { id: newId(), type: "jump", goto: "end" },
          { id: support, type: "handoff", text: "سيتواصل معكم أحد أفراد الفريق قريبًا." },
        ],
      }
    },
  },
  {
    key: "problem",
    title: "مشكلة في طلب",
    text: "يسأل عن رقم الطلب ونوع المشكلة، ثم يفتح تذكرة دعم بها.",
    build: () => ({
      name: "مشكلة في طلب",
      trigger: { type: "keyword", words: ["مشكلة", "شكوى", "لم يصل"] },
      steps: [
        { id: newId(), type: "ask", text: "نأسف لذلك. ما رقم الطلب؟", saveAs: "رقم الطلب" },
        {
          id: newId(),
          type: "choice",
          text: "ما المشكلة؟",
          saveAs: "المشكلة",
          options: [{ label: "تأخّر" }, { label: "ناقص أو خاطئ" }, { label: "غير ذلك" }],
        },
        { id: newId(), type: "ticket", subject: null, owner: null },
        {
          id: newId(),
          type: "message",
          text: `تم تسجيل طلبكم برقم ${TICKET_NUMBER}، وسيتابعه فريق الدعم معكم هنا.`,
        },
      ],
    }),
  },
  {
    key: "order",
    title: "أين طلبي؟",
    text: "يسأل عن رقم الطلب، يجلب حالته من نظامكم، ويجيب المساعد الآلي منها. يحتاج مصدر بيانات.",
    build: () => {
      const none = newId()
      return {
        name: "أين طلبي؟",
        trigger: { type: "keyword", words: ["طلبي", "وين الطلب", "حالة الطلب"] },
        steps: [
          { id: newId(), type: "ask", text: "ما رقم الطلب؟", saveAs: "رقم الطلب" },
          { id: newId(), type: "lookup", sourceId: "", inputs: {}, notFound: none },
          { id: newId(), type: "ai", instruction: "أخبره بحالة طلبه وموعد التسليم فقط." },
          { id: newId(), type: "jump", goto: "end" },
          {
            id: none,
            type: "message",
            text: "لم نجد طلبًا بالرقم {رقم الطلب}. تأكدوا من الرقم واكتبوه مرة أخرى.",
          },
        ],
      }
    },
  },
  {
    key: "quote",
    title: "طلب عرض سعر",
    text: "يجمع الخدمة المطلوبة والمدينة والاسم، ويضيف العميل إلى المحتملين.",
    build: () => ({
      name: "طلب عرض سعر",
      trigger: { type: "keyword", words: ["عرض سعر", "السعر", "كم سعر"] },
      steps: [
        { id: newId(), type: "ask", text: "ما الخدمة التي تريدون عرضًا لها؟", saveAs: "الخدمة" },
        { id: newId(), type: "ask", text: "في أي مدينة؟", saveAs: "المدينة" },
        { id: newId(), type: "lead" },
        { id: newId(), type: "handoff", text: "شكرًا لكم. سيرسل لكم فريق المبيعات العرض قريبًا." },
      ],
    }),
  },
]

// A store's ready-made flows (Madar One): its orders on Salla and Zid, its products, its bookings.
// The «جلب بيانات» steps ask the built-in sources (the backend's whatsapp/store-assistant.ts).
const STORE_TEMPLATES: typeof TEMPLATES = [
  {
    key: "menu",
    title: "قائمة ترحيب",
    text: "يرحّب بكل محادثة جديدة ويعرض: حالة طلب، سؤال عن منتج، أو التحدث مع موظف.",
    build: () => {
      const order = newId()
      const product = newId()
      const person = newId()
      const none = newId()
      return {
        name: "قائمة الترحيب",
        trigger: { type: "new_chat" },
        steps: [
          {
            id: newId(),
            type: "choice",
            text: "أهلًا بكم. كيف نقدر نخدمكم؟",
            saveAs: "نوع الطلب",
            options: [
              { label: "حالة طلبي", goto: order },
              { label: "سؤال عن منتج", goto: product },
              { label: "التحدث مع موظف", goto: person },
            ],
          },
          { id: order, type: "ask", text: "اكتبوا رقم الطلب من فضلكم.", saveAs: "رقم الطلب" },
          {
            id: newId(),
            type: "lookup",
            sourceId: "store:order",
            inputs: { order_number: "{رقم الطلب}" },
            notFound: none,
          },
          { id: newId(), type: "ai", instruction: "أخبره بحالة طلبه ورابط التتبع إن وُجد." },
          { id: newId(), type: "jump", goto: "end" },
          {
            id: none,
            type: "message",
            text: "لم نجد طلبًا بالرقم {رقم الطلب} على رقم جوالكم. تأكدوا من الرقم، أو اكتبوا سؤالكم وسنساعدكم.",
          },
          { id: newId(), type: "jump", goto: "end" },
          {
            id: product,
            type: "message",
            text: "اكتبوا اسم المنتج أو سؤالكم، ونرد عليكم حالًا.",
          },
          { id: newId(), type: "jump", goto: "end" },
          { id: person, type: "handoff", text: "سيتواصل معكم أحد أفراد الفريق قريبًا." },
        ],
      }
    },
  },
  {
    key: "order",
    title: "أين طلبي؟",
    text: "يسأل عن رقم الطلب، يجلب حالته من سلة أو زد، ويرد المساعد منها. لا يعرض إلا طلبات العميل نفسه.",
    build: () => {
      const none = newId()
      return {
        name: "أين طلبي؟",
        trigger: { type: "keyword", words: ["طلبي", "وين الطلب", "حالة الطلب", "الشحنة"] },
        steps: [
          { id: newId(), type: "ask", text: "اكتبوا رقم الطلب من فضلكم.", saveAs: "رقم الطلب" },
          {
            id: newId(),
            type: "lookup",
            sourceId: "store:order",
            inputs: { order_number: "{رقم الطلب}" },
            notFound: none,
          },
          { id: newId(), type: "ai", instruction: "أخبره بحالة طلبه ورابط التتبع إن وُجد." },
          { id: newId(), type: "jump", goto: "end" },
          {
            id: none,
            type: "handoff",
            text: "لم نجد طلبًا بالرقم {رقم الطلب} على رقم جوالكم. سيتابع معكم أحد أفراد الفريق.",
          },
        ],
      }
    },
  },
  {
    key: "product",
    title: "سؤال عن منتج",
    text: "يبحث عن المنتج في منتجاتكم: السعر والمتوفر منه ورابطه، ويرد المساعد منها.",
    build: () => {
      const none = newId()
      return {
        name: "سؤال عن منتج",
        trigger: { type: "keyword", words: ["متوفر", "كم سعر", "السعر", "عندكم"] },
        steps: [
          {
            id: newId(),
            type: "ask",
            text: "وش المنتج اللي تبحثون عنه؟",
            saveAs: "المنتج",
          },
          {
            id: newId(),
            type: "lookup",
            sourceId: "store:products",
            inputs: { query: "{المنتج}" },
            notFound: none,
          },
          {
            id: newId(),
            type: "ai",
            instruction: "اعرض المنتج وسعره وهل هو متوفر، مع رابطه أو رابط المتجر.",
          },
          { id: newId(), type: "jump", goto: "end" },
          {
            id: none,
            type: "handoff",
            text: "ما لقينا منتجًا بهذا الاسم. سيرد عليكم أحد أفراد الفريق قريبًا.",
          },
        ],
      }
    },
  },
  {
    key: "booking",
    title: "حجز موعد",
    text: "للحجوزات: يسأل عن الخدمة واليوم، يعرض المواعيد المتاحة ورابط الحجز.",
    build: () => ({
      name: "حجز موعد",
      trigger: { type: "keyword", words: ["حجز", "موعد", "احجز", "متاح"] },
      steps: [
        { id: newId(), type: "ask", text: "وش الخدمة اللي تبون تحجزونها؟", saveAs: "الخدمة" },
        {
          id: newId(),
          type: "choice",
          text: "أي يوم يناسبكم؟",
          saveAs: "اليوم",
          options: [{ label: "اليوم" }, { label: "بكرة" }, { label: "بعد بكرة" }],
        },
        {
          id: newId(),
          type: "lookup",
          sourceId: "store:booking",
          inputs: { service: "{الخدمة}", date: "{اليوم}" },
          notFound: null,
        },
        {
          id: newId(),
          type: "ai",
          instruction: "اعرض المواعيد المتاحة في ذلك اليوم ورابط الحجز ليحجز بنفسه.",
        },
      ],
    }),
  },
]

// Every account's ready-made flows: the store's (orders, products, bookings), the support one
// (a ticket), and with the CRM app the sales ones (they add the person as a potential customer).
// Madar Business's own "where is my order" (from a data source) is the store's now.
function templatesFor(crm: boolean): typeof TEMPLATES {
  const sales = TEMPLATES.filter((entry) => entry.key === "menu" || entry.key === "quote").map(
    (entry) =>
      entry.key === "menu" ? { ...entry, key: "sales-menu", title: "قائمة ترحيب للمبيعات" } : entry
  )
  const support = TEMPLATES.filter((entry) => entry.key === "problem")
  return [...STORE_TEMPLATES, ...support, ...(crm ? sales : [])]
}

const BLANK: ChatFlowInput = { name: "", trigger: { type: "new_chat" }, steps: [] }

function StepFields({
  step,
  steps,
  owners,
  sources,
  onChange,
}: {
  step: ChatFlowStep
  steps: ChatFlowStep[]
  owners: string[]
  sources: DataSource[]
  onChange: (next: ChatFlowStep) => void
}) {
  // What the steps before this one kept, each written {between braces} in a text: what the
  // customer answered, and what a data source gave.
  const before = steps.slice(
    0,
    Math.max(
      0,
      steps.findIndex((entry) => entry.id === step.id)
    )
  )
  const answered = before.flatMap((entry) =>
    (entry.type === "ask" || entry.type === "choice") && entry.saveAs?.trim()
      ? [entry.saveAs.trim()]
      : []
  )
  const fetched = before.flatMap((entry) =>
    entry.type === "lookup"
      ? (sources.find((source) => source.id === entry.sourceId)?.fields ?? [])
      : []
  )
  const places = [
    ...new Set([TICKET_NUMBER, ...[...answered, ...fetched].map((name) => `{${name}}`)]),
  ]
  // Where a choice or a jump may lead: any other step, by its place in the flow.
  const targets = [
    { value: NEXT, label: "الخطوة التالية" },
    ...steps
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.id !== step.id)
      .map(({ entry, index }) => ({
        value: entry.id,
        label: `الخطوة ${index + 1}: ${STEP[entry.type].label}`,
      })),
    { value: "end", label: "إنهاء المسار" },
  ]
  switch (step.type) {
    case "message":
      return (
        <Field
          label="نص الرسالة"
          hint="اضغطوا ما تريدون إدراجه: يظهر للعميل مكانه رقم تذكرته، أو ما أجاب به، أو ما جاء من متجركم أو نظامكم."
        >
          <AppTextarea
            rows={3}
            value={step.text}
            maxLength={1000}
            onChange={(event) => onChange({ ...step, text: event.target.value })}
          />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {places.map((place) => (
              <button
                key={place}
                type="button"
                dir="auto"
                className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-bold text-muted-foreground hover:text-foreground"
                onClick={() =>
                  onChange({ ...step, text: `${step.text}${step.text ? " " : ""}${place}` })
                }
              >
                + {place === TICKET_NUMBER ? "رقم التذكرة" : place.slice(1, -1)}
              </button>
            ))}
          </div>
        </Field>
      )
    case "ask":
      return (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field label="السؤال">
            <AppInput
              value={step.text}
              maxLength={1000}
              placeholder="مثال: ما رقم الطلب؟"
              onChange={(event) => onChange({ ...step, text: event.target.value })}
            />
          </Field>
          <Field label="يُحفظ الجواب باسم">
            <AppInput
              value={step.saveAs}
              maxLength={60}
              placeholder="رقم الطلب"
              onChange={(event) => onChange({ ...step, saveAs: event.target.value })}
            />
          </Field>
        </div>
      )
    case "choice":
      return (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
            <Field label="السؤال">
              <AppInput
                value={step.text}
                maxLength={1000}
                placeholder="مثال: كيف نخدمكم؟"
                onChange={(event) => onChange({ ...step, text: event.target.value })}
              />
            </Field>
            <Field label="يُحفظ الاختيار باسم">
              <AppInput
                value={step.saveAs ?? ""}
                maxLength={60}
                placeholder="نوع الطلب"
                onChange={(event) => onChange({ ...step, saveAs: event.target.value || null })}
              />
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-bold text-foreground">الخيارات</p>
            {step.options.map((option, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_13rem_2rem]">
                <AppInput
                  value={option.label}
                  maxLength={step.options.length > 3 ? 24 : 20}
                  placeholder={`الخيار ${index + 1}`}
                  onChange={(event) =>
                    onChange({
                      ...step,
                      options: step.options.map((entry, at) =>
                        at === index ? { ...entry, label: event.target.value } : entry
                      ),
                    })
                  }
                />
                <BizSelect
                  value={option.goto || NEXT}
                  ariaLabel="ثم"
                  onChange={(next) =>
                    onChange({
                      ...step,
                      options: step.options.map((entry, at) =>
                        at === index ? { ...entry, goto: next === NEXT ? null : next } : entry
                      ),
                    })
                  }
                  options={targets}
                />
                <button
                  type="button"
                  aria-label="حذف الخيار"
                  disabled={step.options.length <= 2}
                  onClick={() =>
                    onChange({ ...step, options: step.options.filter((_, at) => at !== index) })
                  }
                  className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
            {step.options.length < 10 ? (
              <button
                type="button"
                className="text-xs font-bold text-primary hover:underline"
                onClick={() => onChange({ ...step, options: [...step.options, { label: "" }] })}
              >
                + خيار آخر
              </button>
            ) : null}
            <p className="text-[11px] leading-5 text-muted-foreground">
              حتى 3 خيارات تظهر أزرارًا في واتساب (20 حرفًا للزر)، وأكثر من ذلك تظهر قائمة (24
              حرفًا). في ماسنجر وإنستغرام تُرسل قائمة مرقّمة ويرد العميل بالرقم.
            </p>
          </div>
        </div>
      )
    case "ticket":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="عنوان التذكرة" hint="اتركوه فارغًا ليكون أول اختيار اختاره العميل.">
            <AppInput
              value={step.subject ?? ""}
              maxLength={200}
              onChange={(event) => onChange({ ...step, subject: event.target.value || null })}
            />
          </Field>
          <Field label="تُسند إلى" hint="اختياري.">
            <OwnerPicker
              value={step.owner ?? null}
              names={owners}
              onChange={(owner) => onChange({ ...step, owner })}
            />
          </Field>
        </div>
      )
    case "lookup": {
      const source = sources.find((entry) => entry.id === step.sourceId)
      if (sources.length === 0) {
        return (
          <p className="text-xs leading-6 text-muted-foreground">
            لا توجد بيانات يجلبها المسار بعد: اربطوا متجر سلة أو زد، أو أضيفوا منتجاتكم، أو فعّلوا
            خدمات الحجوزات، أو أضيفوا مصدرًا من نظامكم في قسم «مصادر البيانات».
          </p>
        )
      }
      return (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="مصدر البيانات">
              <BizSelect
                value={step.sourceId}
                ariaLabel="مصدر البيانات"
                placeholder="اختر المصدر"
                onChange={(sourceId) => {
                  const next = sources.find((entry) => entry.id === sourceId)
                  // Each value it needs is filled from the answer kept under the same name,
                  // when there is one.
                  const inputs: Record<string, string> = {}
                  for (const input of next?.inputs ?? []) {
                    const same = answered.find((name) => name === input.label)
                    inputs[input.key] = same ? `{${same}}` : answered[0] ? `{${answered[0]}}` : ""
                  }
                  onChange({ ...step, sourceId, inputs })
                }}
                options={sources.map((entry) => ({ value: entry.id, label: entry.name }))}
              />
            </Field>
            <Field label="إن لم يُوجد شيء">
              <BizSelect
                value={step.notFound || NEXT}
                ariaLabel="إن لم يُوجد شيء"
                onChange={(next) => onChange({ ...step, notFound: next === NEXT ? null : next })}
                options={targets}
              />
            </Field>
          </div>
          {(source?.inputs ?? []).map((input) => (
            <Field
              key={input.key}
              label={`${input.label}: من أين؟`}
              hint={
                answered.length === 0
                  ? "أضيفوا قبل هذه الخطوة «طلب معلومة» يسأل العميل عنها."
                  : undefined
              }
            >
              {answered.length > 0 ? (
                <BizSelect
                  value={step.inputs[input.key] ?? ""}
                  ariaLabel={`${input.label}: من أين؟`}
                  placeholder="اختر جوابًا سابقًا"
                  onChange={(from) =>
                    onChange({ ...step, inputs: { ...step.inputs, [input.key]: from } })
                  }
                  options={answered.map((name) => ({
                    value: `{${name}}`,
                    label: `جواب العميل: ${name}`,
                  }))}
                />
              ) : null}
            </Field>
          ))}
          {source ? (
            <p className="text-[11px] leading-5 text-muted-foreground">
              {source.fields.length > 0 ? (
                <>
                  ما يعيده هذا المصدر، يُدرج في الرسائل التالية بضغطة:{" "}
                  <span dir="ltr" className="font-mono">
                    {source.fields.map((field) => `{${field}}`).join("  ")}
                  </span>
                </>
              ) : (
                "جرّبوا هذا المصدر مرة من «مصادر البيانات» لتظهر هنا أسماء ما يعيده."
              )}
            </p>
          ) : null}
        </div>
      )
    }
    case "ai":
      return (
        <Field
          label="ماذا تريدون منه في هذه الخطوة؟"
          hint="اختياري. يكتب الرد من المحادثة ومما جمعه المسار (إجابات العميل وما جاء من نظامكم). يعمل حين يكون الرد الآلي مفعّلًا في «المحادثات»."
        >
          <AppTextarea
            rows={2}
            value={step.instruction ?? ""}
            maxLength={600}
            placeholder="مثال: أخبره بحالة طلبه وموعد التسليم فقط."
            onChange={(event) => onChange({ ...step, instruction: event.target.value || null })}
          />
        </Field>
      )
    case "jump":
      return (
        <Field label="ينتقل إلى">
          <BizSelect
            value={step.goto}
            ariaLabel="ينتقل إلى"
            onChange={(next) => onChange({ ...step, goto: next || "end" })}
            options={targets.slice(1)}
          />
        </Field>
      )
    case "handoff":
      return (
        <Field label="رسالة قبل التحويل" hint="اختياري.">
          <AppInput
            value={step.text ?? ""}
            maxLength={1000}
            onChange={(event) => onChange({ ...step, text: event.target.value || null })}
          />
        </Field>
      )
    default:
      return (
        <p className="text-xs leading-6 text-muted-foreground">
          يُضاف صاحب المحادثة إلى «العملاء المحتملون» باسمه ورقمه، إن لم يكن مضافًا.
        </p>
      )
  }
}

function FlowEditor({
  initial,
  editingId,
  wasEnabled,
  owners,
  sources,
  onClose,
}: {
  initial: ChatFlowInput
  editingId: string | null
  wasEnabled: boolean
  owners: string[]
  sources: DataSource[]
  onClose: () => void
}) {
  const { api, crm } = useChatEdition()
  const [draft, setDraft] = useState<ChatFlowInput>(initial)
  const [words, setWords] = useState(
    initial.trigger.type === "keyword" ? initial.trigger.words.join("، ") : ""
  )
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const gaps = gapsOf(draft)
  const set = (patch: Partial<ChatFlowInput>) => setDraft((now) => ({ ...now, ...patch }))
  const setStep = (index: number, next: ChatFlowStep) =>
    set({ steps: draft.steps.map((step, at) => (at === index ? next : step)) })
  const move = (index: number, by: -1 | 1) => {
    const to = index + by
    if (to < 0 || to >= draft.steps.length) return
    const steps = [...draft.steps]
    ;[steps[index], steps[to]] = [steps[to], steps[index]]
    set({ steps })
  }

  async function save(turnOn: boolean) {
    if (!draft.name.trim()) {
      toast.error("اكتب اسمًا للمسار.")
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
        ? await api.updateChatFlow(editingId, input)
        : await api.createChatFlow(input)
      if (turnOn && !saved.enabled) saved = await api.setChatFlowEnabled(saved.id, true)
      toast.success(turnOn ? "حُفظ المسار وفُعّل" : "حُفظ المسار")
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="رجوع إلى مسارات المحادثة"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowRight className="size-5" />
          </button>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">مسارات المحادثة</p>
            <h1 className="truncate text-[20px] font-extrabold leading-7 text-foreground">
              {draft.name.trim() || (editingId ? "تعديل المسار" : "مسار جديد")}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4 rounded-2xl border border-border/70 bg-card p-5 shadow-xs lg:sticky lg:top-24 lg:order-2">
          <Field label="اسم المسار">
            <AppInput
              value={draft.name}
              maxLength={120}
              placeholder="مثال: قائمة الترحيب"
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <Field label="متى يبدأ؟">
            <BizSelect<ChatFlowInput["trigger"]["type"]>
              value={draft.trigger.type}
              ariaLabel="متى يبدأ"
              onChange={(type) =>
                set({
                  trigger:
                    type === "keyword"
                      ? {
                          type,
                          words: words
                            .split(/[،,\n]+/)
                            .map((w) => w.trim())
                            .filter(Boolean),
                        }
                      : { type },
                })
              }
              options={(Object.keys(START) as Array<keyof typeof START>).map((value) => ({
                value,
                label: START[value],
              }))}
            />
          </Field>
          {draft.trigger.type === "keyword" ? (
            <Field label="الكلمات" hint="بينها فاصلة. يبدأ المسار إذا وردت واحدة منها في الرسالة.">
              <AppInput
                value={words}
                placeholder="مشكلة، شكوى، لم يصل"
                onChange={(event) => {
                  setWords(event.target.value)
                  set({
                    trigger: {
                      type: "keyword",
                      words: event.target.value
                        .split(/[،,\n]+/)
                        .map((word) => word.trim())
                        .filter(Boolean)
                        .slice(0, 20),
                    },
                  })
                }}
              />
            </Field>
          ) : null}
          <div className="rounded-2xl bg-muted/50 p-3.5 text-xs leading-6 text-muted-foreground">
            <p className="font-bold text-foreground">كيف يعمل في المحادثة</p>
            <ul className="mt-1 list-disc space-y-0.5 ps-4">
              <li>يبدأ في المحادثة الواحدة مرة في اليوم على الأكثر.</li>
              <li>إن كتب العميل شيئًا خارج المسار يجيبه الرد الآلي ويبقى المسار في مكانه.</li>
              <li>إن ردّ موظف بنفسه ينتهي المسار في تلك المحادثة.</li>
            </ul>
          </div>
          {gaps.length > 0 ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3.5">
              <p className="text-[12.5px] font-extrabold text-amber-800 dark:text-amber-200">
                ينقصه قبل التفعيل
              </p>
              <ul className="mt-1.5 list-disc space-y-1 ps-4 text-xs leading-6 text-amber-800 dark:text-amber-200">
                {gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="rounded-2xl bg-emerald-500/[0.07] px-3.5 py-3 text-xs leading-6 text-emerald-800 dark:text-emerald-200">
              جاهز للتفعيل.
            </p>
          )}
        </div>

        <div className="space-y-3 lg:order-1">
          <div className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.04] px-4 py-3">
            <p className="text-[11px] font-bold text-violet-600">البداية</p>
            <p className="text-[13px] font-extrabold text-foreground">
              {START[draft.trigger.type]}
            </p>
          </div>
          {draft.steps.map((step, index) => (
            <div key={step.id} className="rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="flex items-center gap-2 border-b border-border/60 px-3.5 py-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&>svg]:size-4">
                  {STEP[step.type].icon}
                </span>
                <p className="min-w-0 flex-1 text-[12.5px] font-extrabold text-foreground">
                  الخطوة {index + 1} · {STEP[step.type].label}
                </p>
                {(
                  [
                    ["أعلى", <ArrowUp key="u" />, () => move(index, -1), index === 0],
                    [
                      "أسفل",
                      <ArrowDown key="d" />,
                      () => move(index, 1),
                      index === draft.steps.length - 1,
                    ],
                    [
                      "حذف",
                      <Trash2 key="x" />,
                      () => set({ steps: draft.steps.filter((_, at) => at !== index) }),
                      false,
                    ],
                  ] as const
                ).map(([label, icon, act, off]) => (
                  <button
                    key={label}
                    type="button"
                    aria-label={label}
                    title={label}
                    disabled={off}
                    onClick={act}
                    className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30 [&>svg]:size-3.5"
                  >
                    {icon}
                  </button>
                ))}
              </div>
              <div className="p-3.5">
                <StepFields
                  step={step}
                  steps={draft.steps}
                  owners={owners}
                  sources={sources}
                  onChange={(next) => setStep(index, next)}
                />
              </div>
            </div>
          ))}
          {adding ? (
            <div className="rounded-2xl border border-dashed border-primary/40 bg-primary/[0.03] p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-extrabold text-foreground">أضف خطوة</p>
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  إلغاء
                </button>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {(crm ? STEP_TYPES : NO_CRM_STEP_TYPES).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      set({ steps: [...draft.steps, newStep(type)] })
                      setAdding(false)
                    }}
                    className="flex items-center gap-2.5 rounded-xl border border-border/70 bg-card px-2.5 py-2 text-start transition-colors hover:border-primary/50 hover:bg-primary/[0.04]"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&>svg]:size-4">
                      {STEP[type].icon}
                    </span>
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
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 py-3 text-[13px] font-bold text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
            >
              <Plus className="size-4" />
              أضف خطوة
            </button>
          )}
        </div>
      </div>
    </>
  )
}

// The builder's page: a new flow (blank or from a ready-made one), or the flow with this id.
export function BusinessChatFlowEditorPage({ id }: { id?: string }) {
  const router = useRouter()
  const template = useSearchParams().get("template")
  const { api, crm, routes } = useChatEdition()
  // The team's names, for a ticket's owner.
  const names = useLoad(() => businessService.teamNames().catch(() => ({ items: [] })), [])
  const sources = useLoad(() => api.dataSources(), [api])
  const existing = useLoad(() => (id ? api.chatFlow(id) : Promise.resolve(null)), [api, id])
  const [start, setStart] = useState<ChatFlowInput | null>(null)
  useEffect(() => {
    if (start || (id && !existing.data)) return
    const timer = setTimeout(() => {
      const flow = existing.data
      setStart(
        flow
          ? { name: flow.name, trigger: flow.trigger, steps: flow.steps }
          : (templatesFor(crm)
              .find((entry) => entry.key === template)
              ?.build() ?? BLANK)
      )
    }, 0)
    return () => clearTimeout(timer)
  }, [start, id, existing.data, template, crm])
  const back = () => router.push(routes.flows)
  if (id && existing.error) {
    return (
      <p className="py-20 text-center text-sm text-muted-foreground">
        تعذّر فتح المسار.{" "}
        <button className="font-bold text-primary" onClick={back}>
          رجوع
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
    <FlowEditor
      initial={start}
      editingId={id ?? null}
      wasEnabled={Boolean(id && existing.data?.enabled)}
      owners={names.data?.items ?? []}
      sources={[...(sources.data?.items ?? []), ...(sources.data?.builtIn ?? [])]}
      onClose={back}
    />
  )
}

export function BusinessChatFlowsPage() {
  const { can } = usePermissions()
  const { api, crm, routes, manage } = useChatEdition()
  const canManage = manage.some((permission) => can(permission))
  const router = useRouter()
  const list = useLoad(() => api.chatFlows(), [api])
  const sources = useLoad(() => api.dataSources(), [api])
  const templates = templatesFor(crm)
  const items = list.data?.items ?? []

  async function toggle(flow: ChatFlow, on: boolean) {
    if (on && gapsOf(flow).length > 0) {
      toast.error(gapsOf(flow)[0])
      router.push(routes.flowEdit(flow.id))
      return
    }
    try {
      await api.setChatFlowEnabled(flow.id, on)
      toast.success(on ? "فُعّل المسار" : "أُوقف المسار")
      await list.reload()
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    }
  }
  async function remove(flow: ChatFlow) {
    if (
      !(await confirmAction({
        title: `حذف «${flow.name}»؟`,
        description: "تتوقف المحادثات التي بداخله الآن، وتبقى رسائلها في المحادثات.",
        confirmLabel: "حذف",
        danger: true,
      }))
    ) {
      return
    }
    await api.deleteChatFlow(flow.id).catch(() => toast.error("تعذّر الحذف."))
    await list.reload()
  }

  return (
    <>
      <PageHeader
        title="مسارات المحادثة"
        description="ارسموا خطوات الرد مرة واحدة: سؤال بخيارات، حالة طلب من سلة وزد وشوبيفاي، سعر منتج، مواعيد الحجز، فتح تذكرة، تحويل لموظف. وتُنفَّذ في «المحادثات» مع كل عميل."
      >
        {canManage ? (
          <AppButton icon={<Plus />} onClick={() => router.push(routes.flowNew)}>
            مسار جديد
          </AppButton>
        ) : null}
      </PageHeader>

      <Panel title="قوالب جاهزة" hint="ابدأوا بقالب ثم عدّلوا نصوصه وخياراته قبل تفعيله.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {templates.map((template) => (
            <div
              key={template.key}
              className="flex flex-col rounded-2xl border border-border/70 bg-background p-3.5"
            >
              <p className="flex items-center gap-2 text-[13.5px] font-extrabold text-foreground">
                <MessageSquareMore className="size-4 text-primary" />
                {template.title}
              </p>
              <p className="mt-2 flex-1 text-xs leading-6 text-muted-foreground">{template.text}</p>
              <AppButton
                size="sm"
                variant="outline"
                className="mt-3 w-full"
                disabled={!canManage}
                onClick={() => router.push(`${routes.flowNew}?template=${template.key}`)}
              >
                استخدام القالب
              </AppButton>
            </div>
          ))}
        </div>
      </Panel>

      {sources.data ? (
        <Panel
          title="ما يجلبه المسار من متجركم"
          hint="جاهز بدون إعداد: اختاروه في خطوة «جلب بيانات». المساعد الذكي يقرؤه أيضًا وحده."
        >
          {(sources.data.builtIn ?? []).length === 0 ? (
            <p className="text-xs leading-6 text-muted-foreground">
              لا شيء بعد: اربطوا متجر سلة أو زد، أو أضيفوا منتجاتكم، أو فعّلوا خدمات الحجوزات.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              {(sources.data.builtIn ?? []).map((source) => (
                <div key={source.id} className="rounded-2xl border border-border/70 p-3.5">
                  <p className="flex items-center gap-2 text-[13px] font-extrabold text-foreground">
                    <DatabaseZap className="size-4 text-primary" />
                    {source.name}
                  </p>
                  <p className="mt-1.5 text-xs leading-6 text-muted-foreground">{source.purpose}</p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      ) : null}
      {sources.data ? (
        <DataSourcesPanel
          sources={sources.data.items}
          canManage={canManage}
          onChanged={() => void sources.reload()}
        />
      ) : null}

      {list.error && !list.data ? (
        <Panel>
          <p className="py-8 text-center text-sm text-muted-foreground">
            تعذّر تحميل المسارات.{" "}
            <button
              type="button"
              className="font-bold text-primary"
              onClick={() => void list.reload()}
            >
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : !list.data ? (
        <SkeletonBlock className="h-64 rounded-2xl" />
      ) : items.length === 0 ? (
        <Panel>
          <p className="py-10 text-center text-sm leading-6 text-muted-foreground">
            لا توجد مسارات بعد. ابدأوا بقالب من الأعلى أو أنشئوا مسارًا جديدًا.
          </p>
        </Panel>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((flow) => (
            <section
              key={flow.id}
              className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[14.5px] font-extrabold text-foreground" dir="auto">
                    {flow.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {START[flow.trigger.type]}
                    {flow.trigger.type === "keyword" ? `: ${flow.trigger.words.join("، ")}` : ""}
                    {" · "}
                    {formatNumber(flow.steps.length)} خطوة
                  </p>
                </div>
                <AppSwitch
                  checked={flow.enabled}
                  disabled={!canManage}
                  onCheckedChange={(on) => void toggle(flow, on)}
                  aria-label={`تفعيل ${flow.name}`}
                />
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Pill tone={flow.enabled ? "good" : "neutral"}>
                  {flow.enabled ? "مفعّل" : "متوقف"}
                </Pill>
                <Pill tone="neutral">{formatNumber(flow.stats.entered)} محادثة دخلته</Pill>
                <Pill tone="info">{formatNumber(flow.stats.finished)} أكملته</Pill>
                {flow.stats.active > 0 ? (
                  <Pill tone="warn">{formatNumber(flow.stats.active)} بداخله الآن</Pill>
                ) : null}
              </div>
              <ol className="mt-3 space-y-1 border-s-2 border-border/70 ps-3">
                {flow.steps.slice(0, 5).map((step, index) => (
                  <li key={step.id} className="truncate text-xs text-muted-foreground" dir="auto">
                    <b className="text-foreground">
                      {index + 1}. {STEP[step.type].label}
                    </b>
                    {lineOf(step) ? ` · ${lineOf(step)}` : ""}
                  </li>
                ))}
                {flow.steps.length > 5 ? (
                  <li className="text-xs text-muted-foreground">
                    و{formatNumber(flow.steps.length - 5)} خطوات أخرى
                  </li>
                ) : null}
              </ol>
              {Object.keys(flow.stats.answers).length > 0 ? (
                <div className="mt-3 space-y-1.5 rounded-xl bg-muted/50 p-3">
                  <p className="text-[11px] font-bold text-foreground">ماذا اختار العملاء</p>
                  {Object.entries(flow.stats.answers).map(([question, picks]) => (
                    <p
                      key={question}
                      className="text-xs leading-5 text-muted-foreground"
                      dir="auto"
                    >
                      <b className="text-foreground">{question}:</b>{" "}
                      {Object.entries(picks)
                        .sort((a, b) => b[1] - a[1])
                        .map(([label, count]) => `${label} (${formatNumber(count)})`)
                        .join("، ")}
                    </p>
                  ))}
                </div>
              ) : null}
              {canManage ? (
                <div className={cn("mt-3 flex gap-2")}>
                  <AppButton
                    size="sm"
                    variant="outline"
                    onClick={() => router.push(routes.flowEdit(flow.id))}
                  >
                    تعديل
                  </AppButton>
                  <AppButton size="sm" variant="outline" onClick={() => void remove(flow)}>
                    حذف
                  </AppButton>
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}
    </>
  )
}
