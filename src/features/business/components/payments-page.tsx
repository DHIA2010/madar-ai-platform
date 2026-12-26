"use client"

// المدفوعات: the money of the subscriptions. On top, what came in and what is expected; then
// two lists -- «القادم», each running subscription's next amounts (late ones first), and
// «المدفوع», every payment on record. A payment is written down here by a person, or sent by
// the company's own platform to the billing address; «الإعدادات والربط» holds the two choices
// about the books (a tax invoice for each payment, a longer plan spread over its months) and
// what the platform's developer needs.

import { useState } from "react"
import Link from "next/link"
import { ChevronDown, CircleAlert, Copy, KeyRound, Settings2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput, AppSwitch } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  BillingSettings,
  PaymentMethod,
  PaymentsOverview,
  UpcomingPayment,
} from "../types/business.types"
import { BizSelect, Field } from "./biz-dialog"
import {
  formatFullDay,
  formatMoney,
  formatNumber,
  PageHeader,
  Panel,
  Pill,
  SkeletonBlock,
} from "./business-ui"
import { confirmAction } from "./confirm"
import { StatTile } from "./crm-kit"

const METHOD: Record<PaymentMethod, string> = { bank: "تحويل بنكي", card: "بطاقة", cash: "نقدًا" }
const INTERVAL: Record<string, string> = {
  month: "شهري",
  quarter: "ربع سنوي",
  half: "نصف سنوي",
  year: "سنوي",
}
const EVENT: Record<string, string> = {
  "subscription.created": "اشتراك جديد",
  "subscription.updated": "تعديل اشتراك",
  "subscription.cancelled": "إلغاء اشتراك",
  "payment.succeeded": "دفعة",
  "payment.refunded": "استرداد",
}
const money = (value: number) => formatMoney(value, "SAR", value % 1 === 0 ? 0 : 2)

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

function SettingsPanel({
  settings,
  canManage,
  onSaved,
}: {
  settings: BillingSettings
  canManage: boolean
  onSaved: (next: BillingSettings) => void
}) {
  const [busy, setBusy] = useState(false)
  const [vat, setVat] = useState(String(settings.vatRate))
  // The key is shown once, right after it is made.
  const [key, setKey] = useState<string | null>(null)

  async function save(patch: Partial<BillingSettings>) {
    setBusy(true)
    try {
      const saved = await businessService.saveBillingSettings({
        reviewFirst: settings.reviewFirst,
        autoInvoice: settings.autoInvoice,
        spreadRevenue: settings.spreadRevenue,
        vatRate: settings.vatRate,
        pricesIncludeVat: settings.pricesIncludeVat,
        ...patch,
      })
      onSaved({ ...settings, ...saved })
      toast.success("تم الحفظ")
    } catch {
      toast.error("تعذّر الحفظ. حاولوا مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }
  async function newKey() {
    if (
      settings.keyHint &&
      !(await confirmAction({
        title: "مفتاح جديد؟",
        description: "المفتاح الحالي سيتوقف فورًا، وعلى مطوّر منصتكم أن يضع الجديد مكانه.",
        confirmLabel: "أنشئ مفتاحًا جديدًا",
      }))
    ) {
      return
    }
    setBusy(true)
    try {
      const made = await businessService.newBillingKey()
      setKey(made.key)
      onSaved({ ...settings, keyHint: made.keyHint })
    } catch {
      toast.error("تعذّر إنشاء المفتاح.")
    } finally {
      setBusy(false)
    }
  }

  const row = (
    title: string,
    hint: string,
    checked: boolean,
    onChange: (on: boolean) => void,
    disabled = false
  ) => (
    <label className="flex items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-[13px] font-bold text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{hint}</span>
      </span>
      <AppSwitch
        checked={checked}
        disabled={busy || !canManage || disabled}
        onCheckedChange={onChange}
        aria-label={title}
      />
    </label>
  )
  const address = `${settings.billingUrl}${key ?? "مفتاحكم-السري"}`
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel
        title="كيف تُسجَّل الدفعة في المحاسبة"
        hint="تُطبَّق على كل دفعة جديدة من لحظة تغييرها."
      >
        <div className="space-y-4">
          {row(
            "راجِعوا ما ترسله المنصة قبل تسجيله",
            "عند التشغيل: كل دفعة أو استرداد يصل من منصتكم ينتظر في «بانتظار المراجعة» حتى يوافق عليه موظف أو يرفضه، ولا يدخل المحاسبة قبل الموافقة. عند الإيقاف: يُسجَّل فور وصوله. ما يسجّله الموظف بيده يُسجَّل مباشرة في الحالتين.",
            settings.reviewFirst,
            (on) => void save({ reviewFirst: on })
          )}
          {row(
            "أصدر فاتورة ضريبية لكل دفعة تلقائيًا",
            settings.invoicesAvailable
              ? "فاتورة مبسطة مسددة تُرسل إلى هيئة الزكاة، وتظهر في «فواتير المبيعات». إن تعذّر إصدارها تُسجَّل الدفعة في المحاسبة بلا فاتورة ويظهر السبب بجانبها."
              : "الفواتير الضريبية غير مفعّلة على هذا الحساب.",
            settings.autoInvoice,
            (on) => void save({ autoInvoice: on }),
            !settings.invoicesAvailable
          )}
          {row(
            "وزّع إيراد الباقات الطويلة على شهورها",
            "باقة سنوية بـ 1,200 تُسجَّل إيرادًا 100 كل شهر، والباقي يبقى في «إيرادات مؤجلة». بدونها يُسجَّل المبلغ كله إيرادًا يوم الدفع. الضريبة تُسجَّل يوم الدفع في الحالتين.",
            settings.spreadRevenue,
            (on) => void save({ spreadRevenue: on })
          )}
          {row(
            "المبالغ تشمل الضريبة",
            "مبلغ الاشتراك والدفعة المُرسلة يشملان ضريبة القيمة المضافة. أوقفوه إن كانت أسعاركم قبل الضريبة.",
            settings.pricesIncludeVat,
            (on) => void save({ pricesIncludeVat: on })
          )}
          <Field label="نسبة الضريبة %">
            <div className="flex gap-2">
              <AppInput
                type="number"
                min={0}
                max={100}
                value={vat}
                disabled={busy || !canManage}
                onChange={(event) => setVat(event.target.value)}
              />
              <AppButton
                variant="outline"
                disabled={busy || !canManage || Number(vat) === settings.vatRate}
                onClick={() => void save({ vatRate: Math.min(100, Math.max(0, Number(vat) || 0)) })}
              >
                حفظ
              </AppButton>
            </div>
          </Field>
        </div>
      </Panel>

      <Panel
        title="ربط منصتكم"
        hint="منصتكم ترسل لمدار ما يحدث للاشتراكات، فتُسجَّل الدفعات والقيود من غير إدخال يدوي."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2.5">
            <p className="text-xs leading-5 text-muted-foreground">
              المفتاح السري:{" "}
              <b className="text-foreground" dir="ltr">
                {settings.keyHint ? `mbs_••••${settings.keyHint}` : "لم يُنشأ بعد"}
              </b>
            </p>
            <AppButton
              size="sm"
              variant="outline"
              icon={<KeyRound />}
              disabled={busy || !canManage}
              onClick={() => void newKey()}
            >
              {settings.keyHint ? "مفتاح جديد" : "إنشاء المفتاح"}
            </AppButton>
          </div>
          {key ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
              <p className="mb-2 text-xs font-bold leading-5 text-amber-800 dark:text-amber-200">
                انسخوا المفتاح الآن. لن يظهر مرة أخرى.
              </p>
              <CodeBlock code={key} />
            </div>
          ) : null}
          <p className="text-xs leading-6 text-muted-foreground">
            يرسل خادم منصتكم (وليس المتصفح) رسالة لكل حدث إلى هذا العنوان. كل رسالة لها رقمها
            <span dir="ltr" className="mx-1 font-mono">
              id
            </span>
            فإن أُرسلت مرتين سُجّلت مرة واحدة.
          </p>
          <CodeBlock
            code={`POST ${address}\nContent-Type: application/json\n\n{\n  "id": "evt_1001",\n  "type": "payment.succeeded",\n  "data": {\n    "payment_id": "pay_5521",\n    "subscription_id": "sub_88",\n    "amount": 345,\n    "method": "mada",\n    "paid_at": "2026-12-26T10:00:00Z",\n    "customer": { "name": "سارة الحربي", "phone": "0551234567" },\n    "plan": "الباقة الذهبية",\n    "interval": "month"\n  }\n}`}
          />
          <div className="rounded-xl bg-muted/60 px-3.5 py-3 text-xs leading-6 text-muted-foreground">
            <p className="font-bold text-foreground">أنواع الرسائل</p>
            <ul className="mt-1 space-y-0.5">
              {Object.entries(EVENT).map(([type, word]) => (
                <li key={type}>
                  <span dir="ltr" className="font-mono text-foreground">
                    {type}
                  </span>{" "}
                  · {word}
                </li>
              ))}
            </ul>
            <p className="mt-2">
              الفترة:{" "}
              <span dir="ltr" className="font-mono">
                month | quarter | half | year
              </span>
              . ولمن ليس عنده مطوّر: تُسجَّل الدفعة من زر «تسجيل الدفع» في قائمة القادم.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  )
}

function RecordPanel({
  due,
  onClose,
}: {
  due: UpcomingPayment
  onClose: (saved: boolean) => void
}) {
  const [amount, setAmount] = useState(String(due.amount))
  const [method, setMethod] = useState<PaymentMethod>("bank")
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try {
      await businessService.recordPayment({
        subscriptionId: due.subscriptionId,
        amount: Number(amount) || due.amount,
        method,
      })
      toast.success("سُجّلت الدفعة")
      onClose(true)
    } catch {
      toast.error("تعذّر تسجيل الدفعة.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel
      title={`تسجيل دفعة: ${due.customer ?? "عميل"}`}
      hint={`${due.plan ?? "اشتراك"} · مستحقة ${formatFullDay(due.dueAt)}`}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Field label="المبلغ المدفوع">
          <AppInput
            type="number"
            min={0}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
        <Field label="طريقة الدفع">
          <BizSelect<PaymentMethod>
            value={method}
            ariaLabel="طريقة الدفع"
            onChange={setMethod}
            options={(Object.keys(METHOD) as PaymentMethod[]).map((value) => ({
              value,
              label: METHOD[value],
            }))}
          />
        </Field>
        <div className="flex items-end gap-2">
          <AppButton variant="outline" onClick={() => onClose(false)} disabled={busy}>
            إلغاء
          </AppButton>
          <AppButton onClick={() => void save()} loading={busy}>
            حفظ الدفعة
          </AppButton>
        </div>
      </div>
    </Panel>
  )
}

export function BusinessPaymentsPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const [tab, setTab] = useState<"upcoming" | "paid">("upcoming")
  const [showSettings, setShowSettings] = useState(false)
  const [recording, setRecording] = useState<UpcomingPayment | null>(null)
  const page = useLoad(() => businessService.payments(), [])
  const settings = useLoad(() => businessService.billingSettings(), [])
  const data: PaymentsOverview | null = page.data

  async function refund(id: string, customer: string | null) {
    if (
      !(await confirmAction({
        title: "استرداد الدفعة؟",
        description: `تبقى الدفعة في القائمة معلَّمة «مستردة»، وتُعكس في المحاسبة${customer ? ` (${customer})` : ""}.`,
        confirmLabel: "نعم، استُردّت",
      }))
    ) {
      return
    }
    try {
      await businessService.refundPayment(id)
      toast.success("عُلّمت الدفعة مستردة")
      await page.reload()
    } catch {
      toast.error("تعذّر الاسترداد.")
    }
  }
  async function judge(id: string, verdict: "approve" | "reject") {
    try {
      await businessService.judgePayment(id, verdict)
      toast.success(
        verdict === "approve" ? "تمت الموافقة وسُجّلت في المحاسبة" : "رُفضت ولن تُسجَّل"
      )
      await page.reload()
    } catch {
      toast.error("تعذّر الحفظ. حاولوا مرة أخرى.")
    }
  }
  async function dismiss(id: string) {
    await businessService.dismissBillingEvent(id).catch(() => undefined)
    await page.reload()
  }

  return (
    <>
      <PageHeader
        title="المدفوعات"
        description="ما دُفع من اشتراكات عملائكم وما هو قادم، وكل دفعة تُسجَّل في المحاسبة تلقائيًا."
      >
        <AppButton
          variant="outline"
          icon={<Settings2 />}
          onClick={() => setShowSettings((now) => !now)}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            الإعدادات والربط
            <ChevronDown
              className={cn("size-4 shrink-0 transition-transform", showSettings && "rotate-180")}
            />
          </span>
        </AppButton>
      </PageHeader>

      {showSettings ? (
        settings.data ? (
          <SettingsPanel
            settings={settings.data}
            canManage={canManage}
            onSaved={(next) => settings.setData(next)}
          />
        ) : (
          <SkeletonBlock className="h-64 rounded-2xl" />
        )
      ) : null}

      {page.error && !data ? (
        <Panel>
          <p className="py-8 text-center text-sm text-muted-foreground">
            تعذّر تحميل المدفوعات.{" "}
            <button
              type="button"
              className="font-bold text-primary"
              onClick={() => void page.reload()}
            >
              إعادة المحاولة
            </button>
          </p>
        </Panel>
      ) : !data ? (
        <SkeletonBlock className="h-96 rounded-2xl" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatTile
              label="المدفوع هذا الشهر"
              value={money(data.totals.paidThisMonth)}
              tone="good"
            />
            <StatTile
              label="المدفوع آخر 30 يومًا"
              value={money(data.totals.paidLast30)}
              active={tab === "paid"}
              onClick={() => setTab("paid")}
            />
            <StatTile
              label="قادم خلال 30 يومًا"
              value={money(data.totals.dueNext30)}
              hint={`${formatNumber(data.totals.dueNext30Count)} دفعة`}
              active={tab === "upcoming"}
              onClick={() => setTab("upcoming")}
            />
            <StatTile
              label="متأخرة السداد"
              value={money(data.totals.overdue)}
              hint={`${formatNumber(data.totals.overdueCount)} دفعة`}
              tone={data.totals.overdueCount > 0 ? "bad" : "plain"}
              onClick={() => setTab("upcoming")}
            />
          </div>

          {data.review.length > 0 ? (
            <section className="overflow-hidden rounded-2xl border border-sky-500/30 bg-sky-500/[0.04]">
              <p className="flex items-center gap-2 border-b border-sky-500/20 px-4 py-3 text-[13px] font-bold text-foreground">
                <CircleAlert className="size-4 text-sky-600" />
                بانتظار المراجعة ({formatNumber(data.review.length)})
                <span className="font-normal text-muted-foreground">
                  · وصلت من منصتكم ولم تدخل المحاسبة بعد
                </span>
              </p>
              <ul>
                {data.review.map((payment) => (
                  <li
                    key={payment.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 px-4 py-3 last:border-0"
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span
                          className="truncate text-[13.5px] font-bold text-foreground"
                          dir="auto"
                        >
                          {payment.customer ?? "عميل بلا اسم"}
                        </span>
                        <Pill tone={payment.refundPending ? "bad" : "info"}>
                          {payment.refundPending ? "طلب استرداد" : "دفعة جديدة"}
                        </Pill>
                      </span>
                      <span className="mt-0.5 block text-xs text-muted-foreground" dir="auto">
                        {payment.plan ?? "اشتراك"} · {money(payment.amount)} ·{" "}
                        {METHOD[payment.method]} · {formatFullDay(payment.paidAt)}
                        {payment.reference ? (
                          <span dir="ltr" className="ms-1 font-mono">
                            {payment.reference}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    {canManage ? (
                      <span className="flex shrink-0 gap-2">
                        <AppButton
                          size="sm"
                          variant="outline"
                          onClick={() => void judge(payment.id, "reject")}
                        >
                          رفض
                        </AppButton>
                        <AppButton size="sm" onClick={() => void judge(payment.id, "approve")}>
                          {payment.refundPending ? "موافقة على الاسترداد" : "موافقة وتسجيل"}
                        </AppButton>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {data.held.length > 0 ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
              <p className="flex items-center gap-2 text-[13px] font-bold text-foreground">
                <CircleAlert className="size-4 text-amber-600" />
                رسائل من منصتكم تحتاج مراجعة ({formatNumber(data.held.length)})
              </p>
              <ul className="mt-2 divide-y divide-border/50">
                {data.held.map((event) => (
                  <li key={event.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 text-xs leading-5 text-muted-foreground">
                      <b className="text-foreground">{EVENT[event.type] ?? event.type}</b>
                      {" · "}
                      {event.detail ?? "لم تُسجَّل"}
                      {" · "}
                      <span dir="ltr" className="font-mono">
                        {event.eventId}
                      </span>
                    </span>
                    {canManage ? (
                      <button
                        type="button"
                        className="shrink-0 text-xs font-bold text-primary hover:underline"
                        onClick={() => void dismiss(event.id)}
                      >
                        تمت المراجعة
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {recording ? (
            <RecordPanel
              due={recording}
              onClose={(saved) => {
                setRecording(null)
                if (saved) void page.reload()
              }}
            />
          ) : null}

          <div className="flex flex-wrap gap-2">
            {(
              [
                ["upcoming", `القادم (${formatNumber(data.upcoming.length)})`],
                ["paid", `المدفوع (${formatNumber(data.paid.length)})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors",
                  tab === key
                    ? "border-foreground bg-foreground text-background"
                    : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "upcoming" ? (
            data.upcoming.length === 0 ? (
              <Panel>
                <p className="py-10 text-center text-sm leading-6 text-muted-foreground">
                  لا توجد دفعات قادمة خلال 90 يومًا. تُحسب من الاشتراكات الجارية في{" "}
                  <Link href={ROUTES.businessSubscriptions} className="font-bold text-primary">
                    الاشتراكات
                  </Link>
                  .
                </p>
              </Panel>
            ) : (
              <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
                <div className="hidden grid-cols-[minmax(0,1fr)_9rem_8rem_9rem_8rem] items-center gap-3 border-b border-border/70 bg-muted/40 px-4 py-2.5 text-[12px] font-bold text-muted-foreground lg:grid">
                  <span>العميل والباقة</span>
                  <span className="text-center">موعد الاستحقاق</span>
                  <span className="text-center">المبلغ</span>
                  <span className="text-center">الحالة</span>
                  <span />
                </div>
                <ul>
                  {data.upcoming.map((due) => (
                    <li
                      key={`${due.subscriptionId}-${due.dueAt}`}
                      className="grid gap-x-3 gap-y-2 border-b border-border/50 px-4 py-3 last:border-0 lg:grid-cols-[minmax(0,1fr)_9rem_8rem_9rem_8rem] lg:items-center"
                    >
                      <span className="min-w-0">
                        <span
                          className="block truncate text-[13.5px] font-bold text-foreground"
                          dir="auto"
                        >
                          {due.customer ?? "عميل بلا اسم"}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground" dir="auto">
                          {due.plan ?? "اشتراك"} · {INTERVAL[due.interval] ?? due.interval}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground lg:text-center">
                        {formatFullDay(due.dueAt)}
                      </span>
                      <span className="text-[13px] font-bold tabular-nums text-foreground lg:text-center">
                        {money(due.amount)}
                      </span>
                      <span className="lg:flex lg:justify-center">
                        {due.overdue ? (
                          <Pill tone="bad">متأخرة {formatNumber(due.daysLate)} يوم</Pill>
                        ) : (
                          <Pill tone="neutral">قادمة</Pill>
                        )}
                      </span>
                      <span className="lg:flex lg:justify-end">
                        {canManage ? (
                          <AppButton size="sm" variant="outline" onClick={() => setRecording(due)}>
                            تسجيل الدفع
                          </AppButton>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )
          ) : data.paid.length === 0 ? (
            <Panel>
              <p className="py-10 text-center text-sm leading-6 text-muted-foreground">
                لا توجد دفعات مسجلة بعد. سجّلوا دفعة من قائمة «القادم»، أو اربطوا منصتكم من
                «الإعدادات والربط».
              </p>
            </Panel>
          ) : (
            <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs">
              <div className="hidden grid-cols-[minmax(0,1fr)_9rem_8rem_7rem_11rem_6rem] items-center gap-3 border-b border-border/70 bg-muted/40 px-4 py-2.5 text-[12px] font-bold text-muted-foreground lg:grid">
                <span>العميل والباقة</span>
                <span className="text-center">تاريخ الدفع</span>
                <span className="text-center">المبلغ</span>
                <span className="text-center">الطريقة</span>
                <span className="text-center">في المحاسبة</span>
                <span />
              </div>
              <ul>
                {data.paid.map((payment) => (
                  <li
                    key={payment.id}
                    className="grid gap-x-3 gap-y-2 border-b border-border/50 px-4 py-3 last:border-0 lg:grid-cols-[minmax(0,1fr)_9rem_8rem_7rem_11rem_6rem] lg:items-center"
                  >
                    <span className="min-w-0">
                      <span
                        className="block truncate text-[13.5px] font-bold text-foreground"
                        dir="auto"
                      >
                        {payment.customer ?? "عميل بلا اسم"}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground" dir="auto">
                        {payment.plan ?? "اشتراك"}
                        {payment.periodStart && payment.periodEnd
                          ? ` · ${payment.periodStart} إلى ${payment.periodEnd}`
                          : ""}
                        {payment.origin === "api" ? " · من المنصة" : ""}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground lg:text-center">
                      {formatFullDay(payment.paidAt)}
                    </span>
                    <span className="text-[13px] font-bold tabular-nums text-foreground lg:text-center">
                      {money(payment.amount)}
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        منها ضريبة {money(payment.tax)}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground lg:text-center">
                      {METHOD[payment.method]}
                    </span>
                    <span className="text-xs leading-5 lg:text-center">
                      {payment.status === "refunded" ? (
                        <Pill tone="bad">مستردة</Pill>
                      ) : payment.status === "rejected" ? (
                        <Pill tone="neutral">مرفوضة، لم تُسجَّل</Pill>
                      ) : payment.invoiceId ? (
                        <Pill tone="good">فاتورة ضريبية</Pill>
                      ) : payment.spreadMonths > 1 ? (
                        <Pill tone="info">
                          موزعة على {formatNumber(payment.spreadMonths)} شهرًا
                        </Pill>
                      ) : (
                        <Pill tone="neutral">قيد مباشر</Pill>
                      )}
                      {payment.invoiceError ? (
                        <span className="mt-1 block text-[11px] text-amber-700" dir="auto">
                          لم تصدر الفاتورة: {payment.invoiceError}
                        </span>
                      ) : null}
                    </span>
                    <span className="lg:flex lg:justify-end">
                      {canManage && payment.status === "paid" ? (
                        <button
                          type="button"
                          className="text-xs font-bold text-rose-600 hover:underline"
                          onClick={() => void refund(payment.id, payment.customer)}
                        >
                          استرداد
                        </button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  )
}
