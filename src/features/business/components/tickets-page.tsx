"use client"

// التذاكر: customer support. Every ticket says which door it came in by -- a chat on the
// company's channels, its website, its own platform, or written down by the team -- and from
// there it is one list the team works through: new, being handled, waiting for the customer,
// resolved.
//
// On top, the numbers that are also filters; under them the doors; then the list. «الإعدادات
// والربط» holds the switch that lets a chat open a ticket by itself, and the code that sends
// the website's and the platform's tickets here.

import { useEffect, useState } from "react"
import Link from "next/link"
import { BellRing, ChevronDown, CircleAlert, Copy, Plus, Settings2, Sparkles } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput, AppSearchInput, AppSwitch, AppTextarea } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  TicketCategory,
  TicketInput,
  TicketPriority,
  TicketSettings,
  TicketSource,
  TicketStatusFilter,
} from "../types/business.types"
import { BizSelect, Field } from "./biz-dialog"
import { formatNumber, PageHeader, Panel, SkeletonBlock } from "./business-ui"
import { NOBODY, OwnerAvatar, StatTile, useKept } from "./crm-kit"
import { OwnerPicker } from "./owner-picker"
import {
  FIRST_ANSWER_HOURS,
  hoursWord,
  selectOptions,
  since,
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_SOURCE_LABEL,
  TicketPriorityPill,
  TicketSourceBadge,
  TicketStatusPill,
  waitWord,
} from "./tickets-kit"

const REFRESH_MS = 30_000
const ALL = "all"

interface Filters {
  status: TicketStatusFilter
  source: TicketSource | "all"
  priority: TicketPriority | "all"
  owner: string
}
const START: Filters = { status: "active", source: ALL, priority: ALL, owner: ALL }

function CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative">
      <pre
        dir="ltr"
        className="overflow-x-auto rounded-xl border border-border/70 bg-muted/50 p-3 pr-11 text-left text-[12px] leading-5 text-foreground"
      >
        {code}
      </pre>
      <button
        type="button"
        aria-label="نسخ"
        className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-lg border border-border/70 bg-card text-muted-foreground hover:text-foreground"
        onClick={() =>
          void navigator.clipboard
            .writeText(code)
            .then(() => toast.success("تم النسخ"))
            .catch(() => toast.error("تعذّر النسخ"))
        }
      >
        <Copy className="size-3.5" />
      </button>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[12px] font-extrabold text-primary">
        {formatNumber(n)}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-[13px] font-bold text-foreground">{title}</p>
        {children}
      </div>
    </div>
  )
}

function SettingsPanel({
  settings,
  names,
  canManage,
  onSaved,
}: {
  settings: TicketSettings
  names: string[]
  canManage: boolean
  onSaved: (next: TicketSettings) => void
}) {
  const [busy, setBusy] = useState(false)
  const [door, setDoor] = useState<"website" | "platform" | "server">("website")
  const [emails, setEmails] = useState(settings.alertEmails ?? "")

  async function save(
    patch: Partial<
      Pick<
        TicketSettings,
        "chatAuto" | "acknowledge" | "defaultOwner" | "alertTeam" | "alertEmails"
      >
    >
  ) {
    setBusy(true)
    try {
      const saved = await businessService.saveTicketSettings({
        chatAuto: settings.chatAuto,
        acknowledge: settings.acknowledge,
        defaultOwner: settings.defaultOwner,
        alertTeam: settings.alertTeam,
        alertEmails: settings.alertEmails,
        ...patch,
      })
      // The addresses come with the read, not with the save.
      onSaved({ ...settings, ...saved })
      toast.success("تم الحفظ")
      return saved
    } catch {
      toast.error("تعذّر الحفظ. حاولوا مرة أخرى.")
      return null
    } finally {
      setBusy(false)
    }
  }

  const tag = (extra = "") =>
    `<script async src="${settings.scriptUrl}"\n        data-key="${settings.captureKey}"${extra}></script>`
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        title="التذاكر من المحادثات"
        hint="كل رسالة تصل على واتساب وماسنجر وإنستغرام تُقرأ: مبيعات أم دعم؟"
      >
        <div className="space-y-4">
          <label className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-[13px] font-bold text-foreground">
                افتح تذكرة تلقائيًا لمحادثات الدعم
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                مشكلة أو شكوى أو طلب متأخر تصبح تذكرة. السؤال عن السعر يبقى في المبيعات ولا يفتح
                تذكرة.
              </span>
            </span>
            <AppSwitch
              checked={settings.chatAuto}
              disabled={busy || !canManage}
              onCheckedChange={(on) => void save({ chatAuto: on })}
              aria-label="افتح تذكرة تلقائيًا لمحادثات الدعم"
            />
          </label>
          <label className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-[13px] font-bold text-foreground">
                أرسل رقم التذكرة للعميل
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                رسالة قصيرة في نفس المحادثة: «تم تسجيل طلبكم برقم #1001، وسيتابعه فريق الدعم معكم
                هنا».
              </span>
            </span>
            <AppSwitch
              checked={settings.acknowledge}
              disabled={busy || !canManage || !settings.chatAuto}
              onCheckedChange={(on) => void save({ acknowledge: on })}
              aria-label="أرسل رقم التذكرة للعميل"
            />
          </label>
          <Field
            label="الموظف المسؤول عن التذاكر الجديدة"
            hint="تُسند إليه كل تذكرة جديدة تلقائيًا."
          >
            <OwnerPicker
              value={settings.defaultOwner}
              names={names}
              disabled={busy || !canManage}
              onChange={(next) => void save({ defaultOwner: next })}
            />
          </Field>
          <p className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
            {settings.aiReads
              ? "الذكاء الاصطناعي يقرأ المحادثة ويكتب عنوان التذكرة وملخصها ونوعها وأولويتها."
              : "الفرز الآن بكلمات مفتاحية (مشكلة، شكوى، لم يصل…). القراءة بالذكاء الاصطناعي ضمن باقة «المؤسسات»."}
          </p>
        </div>
      </Panel>

      <Panel title="تنبيه الفريق" hint="عند وصول تذكرة جديدة من المحادثات أو الموقع أو المنصة.">
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <BellRing className="mt-0.5 size-3.5 shrink-0 text-primary" />
            داخل النظام يظهر دائمًا عدد التذاكر الجديدة بجانب «التذاكر» في القائمة، وإشعار على
            الشاشة لحظة وصول تذكرة.
          </p>
          <label className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-[13px] font-bold text-foreground">
                أرسل بريدًا للفريق عند كل تذكرة جديدة
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                {settings.emailAvailable
                  ? "فيه رقم التذكرة وعنوانها والعميل ورابط فتحها."
                  : "البريد غير مُعدّ على هذا الحساب حاليًا."}
              </span>
            </span>
            <AppSwitch
              checked={settings.alertTeam && settings.emailAvailable}
              disabled={busy || !canManage || !settings.emailAvailable}
              onCheckedChange={(on) => void save({ alertTeam: on })}
              aria-label="أرسل بريدًا للفريق عند كل تذكرة جديدة"
            />
          </label>
          <Field
            label="من يصله البريد"
            hint="اتركوه فارغًا ليصل إلى كل أعضاء الفريق، أو اكتبوا عناوين محددة بينها فاصلة."
          >
            <div className="flex gap-2">
              <AppInput
                dir="ltr"
                inputMode="email"
                value={emails}
                maxLength={1000}
                placeholder="support@example.com, manager@example.com"
                disabled={busy || !canManage || !settings.alertTeam || !settings.emailAvailable}
                onChange={(event) => setEmails(event.target.value)}
              />
              <AppButton
                variant="outline"
                disabled={
                  busy || !canManage || emails.trim() === (settings.alertEmails ?? "").trim()
                }
                onClick={() =>
                  void save({ alertEmails: emails.trim() || null }).then((saved) => {
                    if (saved) setEmails(saved.alertEmails ?? "")
                  })
                }
              >
                حفظ
              </AppButton>
            </div>
          </Field>
        </div>
      </Panel>

      <Panel
        title="التذاكر من الموقع والمنصة"
        hint="نفس كود الموقع المستخدم للعملاء المحتملين. النموذج نفسه يحدد وجهته، فلا يختلط الدعم بالمبيعات."
      >
        <div className="mb-4 flex flex-wrap gap-2">
          {(
            [
              ["website", "موقعكم"],
              ["platform", "منصتكم (عميل مسجّل الدخول)"],
              ["server", "من الخادم أو Zapier"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={door === key}
              onClick={() => setDoor(key)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-bold transition-colors",
                door === key
                  ? "border-foreground bg-foreground text-background"
                  : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {door === "website" ? (
          <div className="space-y-4">
            <Step n={1} title="ضعوا كود الموقع مرة واحدة في كل الصفحات (إن لم يكن موجودًا)">
              <CodeBlock code={tag()} />
            </Step>
            <Step n={2} title="علّموا نموذج الدعم بهذه الكلمة فيصل إلى التذاكر">
              <CodeBlock code={`<form data-madar="ticket"> ... </form>`} />
            </Step>
            <Step n={3} title="وعلّموا نموذج المبيعات فيصل إلى العملاء المحتملين">
              <CodeBlock code={`<form data-madar="lead"> ... </form>`} />
              <p className="text-xs leading-5 text-muted-foreground">
                نموذج الدعم لا يصبح عميلًا محتملًا أبدًا، ونموذج المبيعات لا يفتح تذكرة. والنموذج
                الذي لا تريدونه (بحث، تسجيل دخول) علّموه بـ
                <span dir="ltr" className="mx-1 font-mono">
                  data-madar=&quot;off&quot;
                </span>
                .
              </p>
            </Step>
          </div>
        ) : door === "platform" ? (
          <div className="space-y-4">
            <Step n={1} title="ضعوا الكود داخل منصتكم مع كلمة platform">
              <CodeBlock code={tag(`\n        data-source="platform"`)} />
            </Step>
            <Step n={2} title="عرّفوا العميل بعد دخوله، فتصل التذكرة باسمه ورقمه عندكم">
              <CodeBlock
                code={`MadarBusiness.identify({\n  name: "اسم العميل", email: "a@b.com",\n  phone: "05xxxxxxxx", customer_id: "1234",\n\n  // اختياري: ما تريدون أن يعرفه فريقكم والرد الآلي عنه\n  plan: "الباقة الذهبية",\n  subscription_ends: "2027-01-15",\n  last_order: "5521",\n  last_order_status: "خرج للتوصيل"\n});`}
              />
              <p className="text-xs leading-5 text-muted-foreground">
                الحقول الإضافية تختارونها أنتم وتسمّونها كما تشاؤون (حتى 20 حقلًا). تُحفظ مع العميل
                وتتحدّث كلما فتح منصتكم، ويقرؤها الرد الآلي إن سمحتم له من «إعدادات الرد الآلي» في
                المحادثات.
              </p>
            </Step>
            <Step
              n={3}
              title="أرسلوا التذكرة من زر «الدعم» في منصتكم، أو علّموا النموذج كما في الموقع"
            >
              <CodeBlock
                code={`MadarBusiness.ticket({\n  subject: "عنوان المشكلة",\n  message: "تفاصيل المشكلة",\n  order_id: "A-778"\n});`}
              />
            </Step>
          </div>
        ) : (
          <div className="space-y-4">
            <Step n={1} title="أرسلوا POST بصيغة JSON إلى هذا العنوان">
              <CodeBlock code={settings.ticketUrl} />
            </Step>
            <Step n={2} title="الحقول">
              <CodeBlock
                code={`{\n  "ticket_source": "platform",   // أو "website"\n  "name": "...", "email": "...", "phone": "...",\n  "subject": "...", "message": "...",\n  "customer_id": "...", "order_id": "..."\n}`}
              />
              <p className="text-xs leading-5 text-muted-foreground">
                يكفي subject أو message. الرد يحمل رقم التذكرة.
              </p>
            </Step>
          </div>
        )}
      </Panel>
    </div>
  )
}

const BLANK: TicketInput = {
  subject: "",
  details: "",
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  category: "other",
  priority: "normal",
  owner: null,
}

function NewTicket({
  names,
  defaultOwner,
  onClose,
}: {
  names: string[]
  defaultOwner: string | null
  onClose: (created: boolean) => void
}) {
  const [input, setInput] = useState<TicketInput>({ ...BLANK, owner: defaultOwner })
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof TicketInput>(key: K, value: TicketInput[K]) =>
    setInput((held) => ({ ...held, [key]: value }))

  async function save() {
    if (input.subject.trim().length < 2) {
      toast.error("اكتبوا عنوان التذكرة.")
      return
    }
    setBusy(true)
    try {
      const made = await businessService.createTicket(input)
      toast.success(`أُضيفت التذكرة #${made.number}`)
      onClose(true)
    } catch {
      toast.error("تعذّر حفظ التذكرة. تحققوا من البريد ورقم الجوال.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="تذكرة جديدة" hint="لعميل اتصل هاتفيًا أو حضر، أو لمشكلة لاحظها الفريق.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="عنوان التذكرة" wide>
          <AppInput
            autoFocus
            value={input.subject}
            maxLength={200}
            placeholder="مثال: الفاتورة لم تصل العميل"
            onChange={(event) => set("subject", event.target.value)}
          />
        </Field>
        <Field label="التفاصيل" wide>
          <AppTextarea
            rows={3}
            value={input.details}
            maxLength={5000}
            onChange={(event) => set("details", event.target.value)}
          />
        </Field>
        <Field label="اسم العميل">
          <AppInput
            value={input.contactName}
            maxLength={160}
            onChange={(event) => set("contactName", event.target.value)}
          />
        </Field>
        <Field label="رقم الجوال">
          <AppInput
            dir="ltr"
            inputMode="tel"
            value={input.contactPhone}
            maxLength={32}
            placeholder="05xxxxxxxx"
            onChange={(event) => set("contactPhone", event.target.value)}
          />
        </Field>
        <Field label="البريد الإلكتروني" hint="إن وُجد، يصله ردكم على التذكرة بالبريد.">
          <AppInput
            dir="ltr"
            inputMode="email"
            value={input.contactEmail}
            maxLength={254}
            onChange={(event) => set("contactEmail", event.target.value)}
          />
        </Field>
        <Field label="الموظف المسؤول">
          <OwnerPicker value={input.owner} names={names} onChange={(next) => set("owner", next)} />
        </Field>
        <Field label="النوع">
          <BizSelect<TicketCategory>
            value={input.category}
            ariaLabel="النوع"
            onChange={(next) => set("category", next)}
            options={selectOptions(TICKET_CATEGORY_LABEL)}
          />
        </Field>
        <Field
          label="الأولوية"
          hint={`أول رد مطلوب خلال ${hoursWord(FIRST_ANSWER_HOURS[input.priority])}.`}
        >
          <BizSelect<TicketPriority>
            value={input.priority}
            ariaLabel="الأولوية"
            onChange={(next) => set("priority", next)}
            options={selectOptions(TICKET_PRIORITY_LABEL)}
          />
        </Field>
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <AppButton variant="outline" disabled={busy} onClick={() => onClose(false)}>
          إلغاء
        </AppButton>
        <AppButton loading={busy} onClick={() => void save()}>
          حفظ التذكرة
        </AppButton>
      </div>
    </Panel>
  )
}

export function BusinessTicketsPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const [filters, setFilters] = useKept<Filters>("madar-business-tickets", START)
  const [search, setSearch] = useState("")
  const [typed, setTyped] = useState("")
  const [panel, setPanel] = useState<"none" | "settings" | "new">("none")
  const settings = useLoad(() => businessService.ticketSettings(), [])
  const names = useLoad(() => businessService.teamNames(), [])
  const list = useLoad(
    () =>
      businessService.tickets({
        status: filters.status,
        source: filters.source,
        priority: filters.priority,
        owner: filters.owner === ALL ? undefined : filters.owner,
        q: search || undefined,
      }),
    [filters.status, filters.source, filters.priority, filters.owner, search]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 350)
    return () => window.clearTimeout(timer)
  }, [typed])
  // New tickets arrive while the page is open.
  const reload = list.reload
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [reload])

  const data = list.data
  const counts = data?.counts
  const owners = [...new Set([...(names.data?.items ?? []), ...(data?.owners ?? [])])]
  const pick = (status: TicketStatusFilter) =>
    setFilters({ ...filters, status: filters.status === status ? "active" : status })
  const tile = (
    status: TicketStatusFilter,
    label: string,
    tone: "plain" | "good" | "warn" | "bad" = "plain",
    hint?: string
  ) => (
    <StatTile
      label={label}
      value={counts ? formatNumber(counts[status]) : "—"}
      hint={hint}
      tone={counts && counts[status] > 0 ? tone : "plain"}
      active={filters.status === status}
      onClick={() => pick(status)}
    />
  )

  return (
    <>
      <PageHeader
        title="التذاكر"
        description="طلبات الدعم والشكاوى من محادثاتكم وموقعكم ومنصتكم في قائمة واحدة، وعلى كل تذكرة من أين جاءت."
      >
        <AppButton
          variant="outline"
          icon={<Settings2 />}
          onClick={() => setPanel(panel === "settings" ? "none" : "settings")}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            الإعدادات والربط
            <ChevronDown
              className={cn(
                "size-4 shrink-0 transition-transform",
                panel === "settings" && "rotate-180"
              )}
            />
          </span>
        </AppButton>
        {canManage ? (
          <AppButton icon={<Plus />} onClick={() => setPanel(panel === "new" ? "none" : "new")}>
            تذكرة جديدة
          </AppButton>
        ) : null}
      </PageHeader>

      {settings.data && !settings.data.chatAuto && panel !== "settings" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
          <p className="flex min-w-0 items-start gap-2 text-[13px] leading-6 text-foreground">
            <CircleAlert className="mt-1 size-4 shrink-0 text-amber-600" />
            فتح التذاكر تلقائيًا من المحادثات متوقف. شغّلوه لتتحول رسائل الدعم على واتساب وماسنجر
            وإنستغرام إلى تذاكر.
          </p>
          <AppButton size="sm" variant="outline" onClick={() => setPanel("settings")}>
            فتح الإعدادات
          </AppButton>
        </div>
      ) : null}

      {panel === "settings" ? (
        settings.data ? (
          <SettingsPanel
            settings={settings.data}
            names={owners}
            canManage={canManage}
            onSaved={(next) => settings.setData(next)}
          />
        ) : (
          <SkeletonBlock className="h-64 rounded-2xl" />
        )
      ) : null}
      {panel === "new" ? (
        <NewTicket
          names={owners}
          defaultOwner={settings.data?.defaultOwner ?? null}
          onClose={(created) => {
            setPanel("none")
            if (created) void list.reload()
          }}
        />
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tile("active", "قيد العمل")}
        {tile("new", "جديدة لم تُفتح", "warn")}
        {tile("late", "تأخّر الرد عليها", "bad")}
        {tile("waiting", "بانتظار العميل")}
        {tile("done", "محلولة ومغلقة", "good")}
        <StatTile
          label="متوسط أول رد"
          value={
            data?.firstAnswerMinutes === null || data?.firstAnswerMinutes === undefined
              ? "—"
              : waitWord(data.firstAnswerMinutes)
          }
          hint="من فتح التذكرة إلى أول رد"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-muted-foreground">المصدر:</span>
        {([ALL, "chat", "website", "platform", "manual"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filters.source === key}
            onClick={() => setFilters({ ...filters, source: key })}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-bold transition-colors",
              filters.source === key
                ? "border-foreground bg-foreground text-background"
                : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
            )}
          >
            {key === ALL ? "الكل" : TICKET_SOURCE_LABEL[key]}
            <span className="ms-1.5 tabular-nums opacity-70">
              {data ? formatNumber(data.sources[key]) : ""}
            </span>
          </button>
        ))}
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_11rem_11rem]">
        <AppSearchInput
          value={typed}
          placeholder="ابحث برقم التذكرة أو العنوان أو اسم العميل أو جواله"
          onChange={(event) => setTyped(event.target.value)}
        />
        <BizSelect<TicketStatusFilter>
          value={filters.status}
          ariaLabel="الحالة"
          onChange={(next) => setFilters({ ...filters, status: next })}
          options={[
            { value: "active", label: "قيد العمل" },
            { value: "new", label: "جديدة" },
            { value: "open", label: "قيد المعالجة" },
            { value: "waiting", label: "بانتظار العميل" },
            { value: "late", label: "تأخّر الرد عليها" },
            { value: "resolved", label: "محلولة" },
            { value: "closed", label: "مغلقة" },
            { value: "done", label: "محلولة ومغلقة" },
            { value: "all", label: "كل الحالات" },
          ]}
        />
        <BizSelect<TicketPriority | "all">
          value={filters.priority}
          ariaLabel="الأولوية"
          onChange={(next) => setFilters({ ...filters, priority: next })}
          options={[{ value: ALL, label: "كل الأولويات" }, ...selectOptions(TICKET_PRIORITY_LABEL)]}
        />
        <BizSelect
          value={filters.owner}
          ariaLabel="الموظف المسؤول"
          onChange={(next) => setFilters({ ...filters, owner: next })}
          options={[
            { value: ALL, label: "كل الموظفين" },
            { value: NOBODY, label: "غير مُسنَدة" },
            ...owners.map((name) => ({ value: name, label: name })),
          ]}
        />
      </div>

      {list.error && !data ? (
        <Panel>
          <p className="py-8 text-center text-sm text-muted-foreground">
            تعذّر تحميل التذاكر.{" "}
            <button
              type="button"
              className="font-bold text-primary"
              onClick={() => void list.reload()}
            >
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : !data ? (
        <SkeletonBlock className="h-80 rounded-2xl" />
      ) : data.items.length === 0 ? (
        <Panel>
          <div className="py-10 text-center">
            <p className="text-[15px] font-bold text-foreground">
              {data.total === 0 ? "لا توجد تذاكر بعد" : "لا توجد تذاكر بهذه الفلاتر"}
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted-foreground">
              {data.total === 0
                ? "شغّلوا فتح التذاكر من المحادثات، أو اربطوا نموذج الدعم في موقعكم ومنصتكم من «الإعدادات والربط»، أو أضيفوا تذكرة يدويًا."
                : "غيّروا الحالة أو المصدر لرؤية غيرها."}
            </p>
          </div>
        </Panel>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
          <div className="hidden grid-cols-[4.5rem_minmax(0,1fr)_11rem_8rem_6.5rem_8.5rem_3rem_5.5rem] items-center gap-3 border-b border-border/70 bg-muted/40 px-4 py-2.5 text-[12px] font-bold text-muted-foreground lg:grid">
            <span>الرقم</span>
            <span>التذكرة</span>
            <span className="text-center">العميل</span>
            <span className="text-center">المصدر</span>
            <span className="text-center">الأولوية</span>
            <span className="text-center">الحالة</span>
            <span className="text-center">المسؤول</span>
            <span className="text-center">فُتحت</span>
          </div>
          <ul>
            {data.items.map((ticket) => (
              <li key={ticket.id} className="border-b border-border/50 last:border-0">
                <Link
                  href={ROUTES.businessTicket(ticket.id)}
                  className="grid gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-accent/40 lg:grid-cols-[4.5rem_minmax(0,1fr)_11rem_8rem_6.5rem_8.5rem_3rem_5.5rem] lg:items-center"
                >
                  <span className="hidden text-[13px] font-bold text-muted-foreground tabular-nums lg:block">
                    #{ticket.number}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="text-[12px] font-bold text-muted-foreground tabular-nums lg:hidden">
                        #{ticket.number}
                      </span>
                      <span className="truncate text-[13.5px] font-bold text-foreground" dir="auto">
                        {ticket.subject}
                      </span>
                      {ticket.late ? (
                        <span className="shrink-0 rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                          تأخّر الرد
                        </span>
                      ) : null}
                    </span>
                    <span
                      className="mt-0.5 block truncate text-xs text-muted-foreground"
                      dir="auto"
                    >
                      {TICKET_CATEGORY_LABEL[ticket.category]}
                      {ticket.summary ? ` · ${ticket.summary}` : ""}
                    </span>
                  </span>
                  <span className="min-w-0 text-[12.5px] lg:text-center">
                    <span className="block truncate font-semibold text-foreground" dir="auto">
                      {ticket.contactName ?? "عميل بلا اسم"}
                    </span>
                    {ticket.contactPhone || ticket.contactEmail ? (
                      <span className="block truncate text-xs text-muted-foreground" dir="ltr">
                        {ticket.contactPhone ?? ticket.contactEmail}
                      </span>
                    ) : null}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 lg:contents">
                    <span className="lg:flex lg:justify-center">
                      <TicketSourceBadge ticket={ticket} />
                    </span>
                    <span className="lg:flex lg:justify-center">
                      <TicketPriorityPill priority={ticket.priority} />
                    </span>
                    <span className="lg:flex lg:justify-center">
                      <TicketStatusPill status={ticket.status} />
                    </span>
                    <span className="lg:flex lg:justify-center">
                      <OwnerAvatar name={ticket.owner} />
                    </span>
                    <span className="ms-auto text-xs text-muted-foreground tabular-nums lg:ms-0 lg:text-center">
                      {since(ticket.createdAt)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
