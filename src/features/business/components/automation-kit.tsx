"use client"

import {
  ArrowLeftRight,
  BellRing,
  CalendarPlus,
  Clock3,
  Filter,
  Flag,
  HeartHandshake,
  Hourglass,
  Kanban,
  LifeBuoy,
  ListChecks,
  Mail,
  MessageCircle,
  MessageSquareReply,
  NotebookPen,
  RefreshCcw,
  Repeat,
  Rocket,
  Siren,
  ThumbsDown,
  TimerOff,
  Trophy,
  UserCog,
  UserPlus,
  Users,
} from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import type {
  AutomationCategory,
  AutomationInput,
  AutomationOptions,
  AutomationStep,
  AutomationStepType,
  AutomationTrigger,
  AutomationTriggerType,
} from "../types/business.types"
import {
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_SOURCE_LABEL,
  TICKET_STATUS_LABEL,
} from "./tickets-kit"

// The words, marks and ready-made rules of the automations, shared by the page and the builder.

export const NAME_TOKEN = "{الاسم}"
export const NUMBER_TOKEN = "{رقم_التذكرة}"

export const CATEGORY: Record<AutomationCategory, { label: string; tone: string }> = {
  welcome: { label: "ترحيب", tone: "bg-emerald-500/10 text-emerald-700" },
  followup: { label: "متابعة", tone: "bg-sky-500/10 text-sky-700" },
  reminder: { label: "تذكير", tone: "bg-amber-500/10 text-amber-700" },
  qualify: { label: "تأهيل العملاء", tone: "bg-violet-500/10 text-violet-700" },
  renewal: { label: "تجديد الاشتراك", tone: "bg-orange-500/10 text-orange-700" },
  support: { label: "خدمة العملاء", tone: "bg-teal-500/10 text-teal-700" },
  other: { label: "أخرى", tone: "bg-muted text-muted-foreground" },
}
export const CATEGORIES = Object.keys(CATEGORY) as AutomationCategory[]

type Mark = { label: string; hint: string; icon: ReactNode; tone: string }

const VIOLET = "bg-violet-500/10 text-violet-600 ring-violet-500/20"
const GREEN = "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20"
const SKY = "bg-sky-500/10 text-sky-600 ring-sky-500/20"
const INDIGO = "bg-indigo-500/10 text-indigo-600 ring-indigo-500/20"
const AMBER = "bg-amber-500/10 text-amber-600 ring-amber-500/20"
const SLATE = "bg-slate-500/10 text-slate-600 ring-slate-500/20"
const ROSE = "bg-rose-500/10 text-rose-600 ring-rose-500/20"
const TEAL = "bg-teal-500/10 text-teal-600 ring-teal-500/20"

export const TRIGGER: Record<AutomationTriggerType, Mark> = {
  lead_created: {
    label: "عميل محتمل جديد",
    hint: "كل من يصل من النموذج أو المحادثات أو الإعلانات، أو يُضاف باليد.",
    icon: <UserPlus />,
    tone: VIOLET,
  },
  lead_stage: {
    label: "وصل إلى مرحلة قبل المبيعات",
    hint: "حين ينتقل العميل المحتمل إلى مرحلة تختارها من مراحلك.",
    icon: <Users />,
    tone: VIOLET,
  },
  lead_idle: {
    label: "عميل محتمل بلا متابعة",
    hint: "مرّت أيام ولم يتواصل معه أحد ولم يتحرك.",
    icon: <Hourglass />,
    tone: VIOLET,
  },
  deal_created: {
    label: "دخل مسار المبيعات",
    hint: "حين يُنقل العميل إلى مسار المبيعات (SQL) وتُفتح له صفقة.",
    icon: <Kanban />,
    tone: VIOLET,
  },
  deal_stage: {
    label: "صفقة وصلت إلى مرحلة",
    hint: "حين تنتقل صفقة مفتوحة إلى مرحلة تختارها، مثل «عرض سعر».",
    icon: <ArrowLeftRight />,
    tone: VIOLET,
  },
  deal_won: {
    label: "صفقة مكسوبة",
    hint: "حين تُغلق الصفقة كمكسوبة.",
    icon: <Trophy />,
    tone: VIOLET,
  },
  deal_lost: {
    label: "صفقة خاسرة",
    hint: "حين تُغلق الصفقة كخاسرة.",
    icon: <ThumbsDown />,
    tone: VIOLET,
  },
  subscription_ending: {
    label: "اشتراك يقترب تجديده",
    hint: "قبل موعد تجديد الاشتراك بعدد الأيام الذي تحدده، مع كل تجديد.",
    icon: <Repeat />,
    tone: VIOLET,
  },
  ticket_created: {
    label: "تذكرة جديدة",
    hint: "كل تذكرة تصل، أو فقط التي من مصدر أو نوع أو أولوية تختارها.",
    icon: <LifeBuoy />,
    tone: TEAL,
  },
  ticket_status: {
    label: "تذكرة وصلت إلى حالة",
    hint: "حين تصير التذكرة في الحالة التي تختارها، مثل «محلولة».",
    icon: <ListChecks />,
    tone: TEAL,
  },
  ticket_late: {
    label: "تذكرة تأخّر الرد عليها",
    hint: "انتهى وقت أول رد ولم يرد عليها أحد من الفريق.",
    icon: <TimerOff />,
    tone: TEAL,
  },
  ticket_waiting: {
    label: "تذكرة بانتظار العميل ولم يرد",
    hint: "بقيت في «بانتظار العميل» عدد الأيام الذي تحدده بلا أي جديد.",
    icon: <Hourglass />,
    tone: TEAL,
  },
}
export const TRIGGER_TYPES = Object.keys(TRIGGER) as AutomationTriggerType[]

export const STEP: Record<AutomationStepType, Mark> = {
  whatsapp: {
    label: "إرسال رسالة واتساب",
    hint: "أحد عروضك المعتمدة، من رقم شركتك.",
    icon: <MessageCircle />,
    tone: GREEN,
  },
  email: {
    label: "إرسال بريد إلكتروني",
    hint: "رسالة باسم شركتك إلى بريد العميل.",
    icon: <Mail />,
    tone: SKY,
  },
  task: {
    label: "إنشاء مهمة",
    hint: "تظهر للمسؤول في «المهام والمواعيد».",
    icon: <CalendarPlus />,
    tone: INDIGO,
  },
  wait: {
    label: "انتظار",
    hint: "مهلة قبل الخطوة التالية.",
    icon: <Clock3 />,
    tone: AMBER,
  },
  note: {
    label: "ملاحظة في السجل",
    hint: "سطر في سجل العميل يراه الفريق.",
    icon: <NotebookPen />,
    tone: SLATE,
  },
  assign: {
    label: "إسناد إلى موظف",
    hint: "يصير هو المسؤول عن العميل.",
    icon: <UserCog />,
    tone: SLATE,
  },
  lead_stage: {
    label: "نقل إلى مرحلة",
    hint: "إلى إحدى مراحلك قبل المبيعات.",
    icon: <ArrowLeftRight />,
    tone: ROSE,
  },
  to_sales: {
    label: "نقل إلى مسار المبيعات",
    hint: "يصير SQL وتُفتح له صفقة. تنتهي الأتمتة هنا.",
    icon: <Kanban />,
    tone: ROSE,
  },
  deal_stage: {
    label: "نقل الصفقة إلى مرحلة",
    hint: "إلى إحدى مراحل مسار المبيعات.",
    icon: <ArrowLeftRight />,
    tone: ROSE,
  },
  tk_status: {
    label: "تغيير حالة التذكرة",
    hint: "مثل «قيد المعالجة» أو «مغلقة».",
    icon: <ListChecks />,
    tone: TEAL,
  },
  tk_priority: {
    label: "تغيير أولوية التذكرة",
    hint: "مثل رفعها إلى «عاجلة».",
    icon: <Flag />,
    tone: TEAL,
  },
  tk_reply: {
    label: "رسالة إلى العميل",
    hint: "في محادثة التذكرة نفسها، أو بالبريد.",
    icon: <MessageSquareReply />,
    tone: GREEN,
  },
  alert: {
    label: "تنبيه موظف بالبريد",
    hint: "بريد فيه التذكرة ورابطها، إلى من تحدده.",
    icon: <Siren />,
    tone: AMBER,
  },
}

export const ON_TICKET: AutomationTriggerType[] = [
  "ticket_created",
  "ticket_status",
  "ticket_late",
  "ticket_waiting",
]
const ON_LEAD: AutomationTriggerType[] = ["lead_created", "lead_stage", "lead_idle"]
const ON_OPEN_DEAL: AutomationTriggerType[] = ["deal_created", "deal_stage"]

// The steps a rule may hold, by what starts it (a closed deal has no stage to move to).
export function stepsFor(trigger: AutomationTriggerType): AutomationStepType[] {
  if (ON_TICKET.includes(trigger)) {
    return ["assign", "tk_status", "tk_priority", "tk_reply", "alert", "note", "email", "wait"]
  }
  const always: AutomationStepType[] = ["whatsapp", "email", "task", "wait", "note", "assign"]
  if (ON_LEAD.includes(trigger)) return [...always, "lead_stage", "to_sales"]
  if (ON_OPEN_DEAL.includes(trigger)) return [...always, "deal_stage"]
  return always
}

export const newStep = (type: AutomationStepType): AutomationStep => {
  const id = Math.random().toString(36).slice(2, 10)
  switch (type) {
    case "wait":
      return { id, type, amount: 1, unit: "days" }
    case "whatsapp":
      return { id, type, offerId: null }
    case "email":
      return { id, type, subject: "", body: "", replyTo: null }
    case "task":
      return { id, type, subject: "", dueInDays: 0, body: null }
    case "note":
      return { id, type, text: "" }
    case "lead_stage":
    case "deal_stage":
      return { id, type, stageId: null }
    case "assign":
      return { id, type, owner: "" }
    case "tk_status":
      return { id, type, status: "open" }
    case "tk_priority":
      return { id, type, priority: "high" }
    case "tk_reply":
      return { id, type, text: "" }
    case "alert":
      return { id, type, emails: "", text: null }
    default:
      return { id, type: "to_sales" }
  }
}

const UNIT = { minutes: ["دقيقة", "دقائق"], hours: ["ساعة", "ساعات"], days: ["يوم", "أيام"] }
export const UNIT_LABEL = { minutes: "دقيقة", hours: "ساعة", days: "يوم" } as const
const span = (amount: number, unit: keyof typeof UNIT) =>
  amount === 1
    ? `${UNIT[unit][0]} واحد${unit === "days" ? "" : "ة"}`
    : amount === 2
      ? unit === "days"
        ? "يومين"
        : unit === "hours"
          ? "ساعتين"
          : "دقيقتين"
      : `${amount} ${amount <= 10 ? UNIT[unit][1] : UNIT[unit][0]}`

const stageName = (list: Array<{ id: string; name: string }> | undefined, id: string | null) =>
  list?.find((stage) => stage.id === id)?.name ?? null

// What starts the rule, in a line.
export function triggerLine(trigger: AutomationTrigger, options: AutomationOptions | null) {
  switch (trigger.type) {
    case "lead_stage": {
      const name = stageName(options?.leadStages, trigger.stageId)
      return name ? `وصل العميل المحتمل إلى «${name}»` : "وصل إلى مرحلة (اختر المرحلة)"
    }
    case "deal_stage": {
      const name = stageName(options?.pipelineStages, trigger.stageId)
      return name ? `وصلت الصفقة إلى «${name}»` : "وصلت الصفقة إلى مرحلة (اختر المرحلة)"
    }
    case "lead_idle":
      return `عميل محتمل بلا متابعة منذ ${span(trigger.days, "days")}`
    case "subscription_ending":
      return `قبل تجديد الاشتراك بـ ${span(trigger.days, "days")}`
    case "ticket_created": {
      const parts = [
        trigger.source === "all" ? null : `من ${TICKET_SOURCE_LABEL[trigger.source]}`,
        trigger.category === "all" ? null : `نوعها «${TICKET_CATEGORY_LABEL[trigger.category]}»`,
        trigger.priority === "all" ? null : `أولويتها «${TICKET_PRIORITY_LABEL[trigger.priority]}»`,
      ].filter(Boolean)
      return parts.length > 0 ? `تذكرة جديدة ${parts.join("، ")}` : "وصلت تذكرة جديدة"
    }
    case "ticket_status":
      return `صارت التذكرة «${TICKET_STATUS_LABEL[trigger.status]}»`
    case "ticket_late":
      return "تأخّر الرد على التذكرة"
    case "ticket_waiting":
      return `التذكرة بانتظار العميل منذ ${span(trigger.days, "days")}`
    case "lead_created":
      return "تم إنشاء عميل محتمل جديد"
    case "deal_created":
      return "دخل العميل مسار المبيعات"
    case "deal_won":
      return "أُغلقت الصفقة كمكسوبة"
    default:
      return "أُغلقت الصفقة كخاسرة"
  }
}

// What a step does, in a line.
export function stepLine(step: AutomationStep, options: AutomationOptions | null) {
  switch (step.type) {
    case "wait":
      return `انتظر ${span(step.amount, step.unit)}`
    case "whatsapp":
      return options?.offers.find((offer) => offer.id === step.offerId)?.title ?? "اختر العرض"
    case "email":
      return step.subject || "اكتب عنوان الرسالة"
    case "task":
      return step.subject
        ? `${step.subject}${step.dueInDays > 0 ? ` (خلال ${span(step.dueInDays, "days")})` : ""}`
        : "اكتب عنوان المهمة"
    case "note":
      return step.text || "اكتب الملاحظة"
    case "assign":
      return step.owner || "اختر الموظف"
    case "tk_status":
      return `تصير «${TICKET_STATUS_LABEL[step.status]}»`
    case "tk_priority":
      return `تصير «${TICKET_PRIORITY_LABEL[step.priority]}»`
    case "tk_reply":
      return step.text || "اكتب الرسالة"
    case "alert":
      return step.emails || "اكتب البريد"
    case "lead_stage":
      return stageName(options?.leadStages, step.stageId) ?? "اختر المرحلة"
    case "deal_stage":
      return stageName(options?.pipelineStages, step.stageId) ?? "اختر المرحلة"
    default:
      return "يصير SQL وتُفتح له صفقة"
  }
}

// What a rule still lacks before it can be switched on, in the person's words (the server
// checks the same).
export function gapsOf(input: Pick<AutomationInput, "trigger" | "steps">) {
  const { trigger, steps } = input
  const gaps: string[] = []
  if ((trigger.type === "lead_stage" || trigger.type === "deal_stage") && !trigger.stageId) {
    gaps.push("اختر المرحلة التي تبدأ عندها الأتمتة.")
  }
  if (!steps.some((step) => step.type !== "wait")) gaps.push("أضف خطوة واحدة على الأقل.")
  if (steps.length > 0 && steps[steps.length - 1].type === "wait") {
    gaps.push("آخر خطوة انتظار وليس بعدها شيء. أضف خطوة بعدها أو احذفها.")
  }
  const allowed = stepsFor(trigger.type)
  for (const step of steps) {
    if (!allowed.includes(step.type)) {
      gaps.push(`خطوة «${STEP[step.type].label}» لا تناسب هذه البداية. احذفها.`)
      continue
    }
    if (step.type === "whatsapp" && !step.offerId) gaps.push("اختر عرض واتساب للرسالة.")
    if (step.type === "email" && (!step.subject.trim() || !step.body.trim())) {
      gaps.push("اكتب عنوان البريد ونصه.")
    }
    if (step.type === "task" && !step.subject.trim()) gaps.push("اكتب عنوان المهمة.")
    if (step.type === "note" && !step.text.trim()) gaps.push("اكتب نص الملاحظة.")
    if (step.type === "assign" && !step.owner.trim()) gaps.push("اختر الموظف للإسناد.")
    if (step.type === "tk_reply" && !step.text.trim()) gaps.push("اكتب نص الرسالة إلى العميل.")
    if (step.type === "alert" && !/[^\s@,]+@[^\s@,]+\.[^\s@,]+/.test(step.emails)) {
      gaps.push("اكتب بريد من يصله التنبيه.")
    }
    if ((step.type === "lead_stage" || step.type === "deal_stage") && !step.stageId) {
      gaps.push("اختر المرحلة التي يُنقل إليها.")
    }
  }
  return [...new Set(gaps)]
}

// ---- Ready-made rules ----

export interface AutomationTemplate {
  key: string
  title: string
  text: string
  icon: ReactNode
  tone: string
  build: (options: AutomationOptions | null) => AutomationInput
}

// A template never picks the WhatsApp message for the company: the offer is left to be chosen,
// so no rule goes on sending something nobody looked at.
const stageAt = (list: Array<{ id: string }> | undefined, index: number) =>
  list?.[Math.min(index, (list?.length ?? 1) - 1)]?.id ?? ""

export const TEMPLATES: AutomationTemplate[] = [
  {
    key: "welcome",
    title: "ترحيب بالعميل",
    text: "رسالة ترحيبية تلقائية لكل عميل محتمل جديد، ومهمة اتصال للموظف.",
    icon: <HeartHandshake />,
    tone: GREEN,
    build: () => ({
      name: "ترحيب بالعملاء الجدد",
      category: "welcome",
      trigger: { type: "lead_created" },
      steps: [
        { ...newStep("whatsapp"), type: "whatsapp", offerId: null },
        { ...newStep("task"), type: "task", subject: `اتصل بـ ${NAME_TOKEN}`, dueInDays: 1 },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "followup",
    title: "متابعة العملاء المحتملين",
    text: "تسلسل متابعة: ترحيب، ثم مهمة بعد يومين، ثم بريد بعد أسبوع.",
    icon: <Rocket />,
    tone: SKY,
    build: () => ({
      name: "متابعة العملاء المحتملين",
      category: "followup",
      trigger: { type: "lead_created" },
      steps: [
        { ...newStep("whatsapp"), type: "whatsapp", offerId: null },
        { ...newStep("wait"), type: "wait", amount: 2, unit: "days" },
        { ...newStep("task"), type: "task", subject: `متابعة ${NAME_TOKEN}`, dueInDays: 0 },
        { ...newStep("wait"), type: "wait", amount: 5, unit: "days" },
        {
          ...newStep("email"),
          type: "email",
          subject: "هل نرتب لك عرضًا تجريبيًا؟",
          body: `مرحبًا ${NAME_TOKEN}،\n\nيسعدنا أن نرتب لك عرضًا تجريبيًا في الوقت الذي يناسبك. رد على هذه الرسالة بالموعد المناسب.\n\nتحياتنا`,
        },
      ],
      stopWhenMoved: true,
      stopOnReply: true,
    }),
  },
  {
    key: "qualify",
    title: "تأهيل العميل",
    text: "حين يصل العميل إلى مرحلة التأهيل: إسناد، مهمة، ثم نقله إلى المبيعات.",
    icon: <Filter />,
    tone: VIOLET,
    build: (options) => ({
      name: "المؤهلون إلى المبيعات",
      category: "qualify",
      trigger: { type: "lead_stage", stageId: stageAt(options?.leadStages, 99) },
      steps: [
        { ...newStep("task"), type: "task", subject: `جهّز عرضًا لـ ${NAME_TOKEN}`, dueInDays: 1 },
        { ...newStep("to_sales"), type: "to_sales" },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "quote",
    title: "متابعة عرض السعر",
    text: "حين تصل الصفقة إلى مرحلة عرض السعر: انتظار ثلاثة أيام ثم مهمة متابعة.",
    icon: <BellRing />,
    tone: INDIGO,
    build: (options) => ({
      name: "متابعة عرض السعر",
      category: "followup",
      trigger: { type: "deal_stage", stageId: stageAt(options?.pipelineStages, 1) },
      steps: [
        { ...newStep("wait"), type: "wait", amount: 3, unit: "days" },
        {
          ...newStep("task"),
          type: "task",
          subject: `اسأل ${NAME_TOKEN} عن عرض السعر`,
          dueInDays: 0,
        },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "idle",
    title: "إيقاظ العملاء المنسيين",
    text: "عميل محتمل لم يتواصل معه أحد سبعة أيام: مهمة للموظف ورسالة له.",
    icon: <Hourglass />,
    tone: AMBER,
    build: () => ({
      name: "عملاء بلا متابعة",
      category: "reminder",
      trigger: { type: "lead_idle", days: 7 },
      steps: [
        {
          ...newStep("task"),
          type: "task",
          subject: `${NAME_TOKEN} بلا متابعة منذ أسبوع`,
          dueInDays: 0,
        },
        { ...newStep("whatsapp"), type: "whatsapp", offerId: null },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "renewal",
    title: "تجديد الاشتراك",
    text: "تذكير تلقائي قبل تجديد الاشتراك بسبعة أيام، ومهمة للمتابعة.",
    icon: <RefreshCcw />,
    tone: "bg-orange-500/10 text-orange-600 ring-orange-500/20",
    build: () => ({
      name: "تذكير بتجديد الاشتراك",
      category: "renewal",
      trigger: { type: "subscription_ending", days: 7 },
      steps: [
        { ...newStep("whatsapp"), type: "whatsapp", offerId: null },
        {
          ...newStep("task"),
          type: "task",
          subject: `تأكد من تجديد ${NAME_TOKEN}`,
          dueInDays: 3,
        },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "won",
    title: "شكر بعد الفوز",
    text: "حين تُكسب الصفقة: بريد شكر للعميل ومهمة لبدء الخدمة.",
    icon: <Trophy />,
    tone: GREEN,
    build: () => ({
      name: "شكر العملاء الجدد",
      category: "welcome",
      trigger: { type: "deal_won" },
      steps: [
        {
          ...newStep("email"),
          type: "email",
          subject: "شكرًا لثقتك بنا",
          body: `مرحبًا ${NAME_TOKEN}،\n\nسعداء بانضمامك إلينا. سيتواصل معك فريقنا قريبًا لبدء العمل.\n\nتحياتنا`,
        },
        { ...newStep("task"), type: "task", subject: `ابدأ الخدمة مع ${NAME_TOKEN}`, dueInDays: 1 },
      ],
      stopWhenMoved: false,
      stopOnReply: false,
    }),
  },
]

const anyTicket = { source: "all", category: "all", priority: "all" } as const

// Ready-made rules for the support tickets.
export const TICKET_TEMPLATES: AutomationTemplate[] = [
  {
    key: "ticket-route",
    title: "توزيع التذاكر حسب النوع",
    text: "تذاكر الفواتير والدفع تُسند تلقائيًا إلى الموظف الذي تختاره.",
    icon: <UserCog />,
    tone: TEAL,
    build: () => ({
      name: "تذاكر الفواتير إلى المحاسب",
      category: "support",
      trigger: { type: "ticket_created", ...anyTicket, category: "billing" },
      steps: [{ ...newStep("assign"), type: "assign", owner: "" }],
      stopWhenMoved: false,
      stopOnReply: false,
    }),
  },
  {
    key: "ticket-late",
    title: "تصعيد التذاكر المتأخرة",
    text: "تذكرة لم يرد عليها أحد في وقتها: ترتفع إلى عاجلة ويصل المدير بريد.",
    icon: <Siren />,
    tone: AMBER,
    build: () => ({
      name: "تصعيد التذاكر المتأخرة",
      category: "support",
      trigger: { type: "ticket_late" },
      steps: [
        { ...newStep("tk_priority"), type: "tk_priority", priority: "urgent" },
        {
          ...newStep("alert"),
          type: "alert",
          emails: "",
          text: `التذكرة ${NUMBER_TOKEN} تأخّر الرد عليها.`,
        },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "ticket-urgent",
    title: "العاجلة إلى المشرف",
    text: "كل تذكرة عاجلة تُسند إلى المشرف ويصله بريد فورًا.",
    icon: <Flag />,
    tone: ROSE,
    build: () => ({
      name: "التذاكر العاجلة إلى المشرف",
      category: "support",
      trigger: { type: "ticket_created", ...anyTicket, priority: "urgent" },
      steps: [
        { ...newStep("assign"), type: "assign", owner: "" },
        { ...newStep("alert"), type: "alert", emails: "", text: null },
      ],
      stopWhenMoved: false,
      stopOnReply: false,
    }),
  },
  {
    key: "ticket-nudge",
    title: "تذكير العميل ثم إغلاق",
    text: "تذكرة بانتظار العميل منذ يومين: تذكير له، وبعد ثلاثة أيام بلا رد تُغلق.",
    icon: <Hourglass />,
    tone: SKY,
    build: () => ({
      name: "تذكير العميل ثم إغلاق التذكرة",
      category: "support",
      trigger: { type: "ticket_waiting", days: 2 },
      steps: [
        {
          ...newStep("tk_reply"),
          type: "tk_reply",
          text: `مرحبًا ${NAME_TOKEN}، ما زلنا بانتظار ردكم على الطلب ${NUMBER_TOKEN} لنكمل معكم.`,
        },
        { ...newStep("wait"), type: "wait", amount: 3, unit: "days" },
        { ...newStep("tk_status"), type: "tk_status", status: "closed" },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "ticket-close",
    title: "إغلاق المحلولة تلقائيًا",
    text: "تذكرة بقيت محلولة ثلاثة أيام ولم يعد العميل: تُغلق من نفسها.",
    icon: <ListChecks />,
    tone: GREEN,
    build: () => ({
      name: "إغلاق التذاكر المحلولة",
      category: "support",
      trigger: { type: "ticket_status", status: "resolved" },
      steps: [
        { ...newStep("wait"), type: "wait", amount: 3, unit: "days" },
        { ...newStep("tk_status"), type: "tk_status", status: "closed" },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
  {
    key: "ticket-thanks",
    title: "رسالة بعد الحل",
    text: "حين تُحل التذكرة تصل العميل رسالة شكر في محادثته أو على بريده.",
    icon: <HeartHandshake />,
    tone: GREEN,
    build: () => ({
      name: "شكر بعد حل التذكرة",
      category: "support",
      trigger: { type: "ticket_status", status: "resolved" },
      steps: [
        {
          ...newStep("tk_reply"),
          type: "tk_reply",
          text: `مرحبًا ${NAME_TOKEN}، تم حل طلبكم ${NUMBER_TOKEN}. إن بقي أي شيء فاكتبوا لنا هنا.`,
        },
      ],
      stopWhenMoved: true,
      stopOnReply: false,
    }),
  },
]

// ---- The flow, drawn ----

export function Badge({ mark, size = "md" }: { mark: Mark; size?: "sm" | "md" }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
        size === "md" ? "size-10 [&>svg]:size-5" : "size-8 rounded-lg [&>svg]:size-4",
        mark.tone
      )}
    >
      {mark.icon}
    </span>
  )
}

export function Connector({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center" aria-hidden={!children}>
      <span className="h-3 w-px bg-border" />
      {children ?? <span className="size-1.5 rounded-full bg-border" />}
      <span className="h-3 w-px bg-border" />
    </div>
  )
}

// One box of the flow: what starts the rule, or one of its steps.
export function FlowNode({
  mark,
  eyebrow,
  line,
  start = false,
}: {
  mark: Mark
  eyebrow: string
  line: string
  start?: boolean
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-2xl border bg-card px-3.5 py-3 shadow-xs",
        start ? "border-violet-500/30 bg-violet-500/[0.04]" : "border-border/70"
      )}
    >
      <Badge mark={mark} />
      <div className="min-w-0">
        <p className="text-[13px] font-extrabold text-foreground">{eyebrow}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" dir="auto">
          {line}
        </p>
      </div>
    </div>
  )
}

// The whole rule as a read-only drawing.
export function FlowPreview({
  trigger,
  steps,
  options,
}: {
  trigger: AutomationTrigger
  steps: AutomationStep[]
  options: AutomationOptions | null
}) {
  return (
    <div className="mx-auto w-full max-w-sm">
      <FlowNode
        start
        mark={TRIGGER[trigger.type]}
        eyebrow="البداية"
        line={triggerLine(trigger, options)}
      />
      {steps.map((step, index) => (
        <div key={step.id ?? index}>
          <Connector />
          <FlowNode
            mark={STEP[step.type]}
            eyebrow={STEP[step.type].label}
            line={stepLine(step, options)}
          />
        </div>
      ))}
      <Connector />
      <p className="text-center text-[11px] font-bold text-muted-foreground">نهاية الأتمتة</p>
    </div>
  )
}
