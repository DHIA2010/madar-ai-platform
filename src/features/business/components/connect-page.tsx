"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import {
  BellRing,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  FlaskConical,
  Handshake,
  Receipt,
  RefreshCw,
  Users,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { CrmId, ImportKind, LeadPlatform } from "../types/business.types"
import {
  AD_PLATFORMS,
  formatFullDay,
  formatNumber,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  SkeletonBlock,
  SourceIcon,
} from "./business-ui"
import { ImportDialog } from "./import-dialog"

const CRMS: Array<{ id: CrmId; name: string; mark: string; color: string }> = [
  { id: "zoho", name: "Zoho CRM", mark: "Z", color: "#e42527" },
  { id: "hubspot", name: "HubSpot", mark: "H", color: "#ff7a59" },
  { id: "salesforce", name: "Salesforce", mark: "S", color: "#00a1e0" },
  { id: "pipedrive", name: "Pipedrive", mark: "P", color: "#017737" },
  { id: "odoo", name: "Odoo", mark: "O", color: "#714b67" },
  { id: "bitrix24", name: "Bitrix24", mark: "B", color: "#0b9fd8" },
  { id: "dynamics", name: "Microsoft Dynamics", mark: "D", color: "#0b53ce" },
]

// What each ad platform fills in by itself when the ad is clicked: the campaign and the ad.
const LINK_TAGS: Partial<Record<LeadPlatform, string>> = {
  google_ads:
    "utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={creative}&utm_term={adgroupid}",
  meta_ads:
    "utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}",
  snapchat_ads:
    "utm_source=snapchat&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adSet.name}}",
  tiktok_ads:
    "utm_source=tiktok&utm_medium=paid_social&utm_campaign=__CAMPAIGN_NAME__&utm_content=__CID_NAME__&utm_term=__AID_NAME__",
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error("تعذّر النسخ. انسخ النص يدويًا.")
    }
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-[#0b1220]">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5">
        <span className="text-[11px] font-semibold text-slate-400">{label}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-emerald-300 hover:bg-white/10"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "تم النسخ" : "نسخ"}
        </button>
      </div>
      <pre
        dir="ltr"
        className="overflow-x-auto whitespace-pre-wrap break-all px-3 py-2.5 text-start font-mono text-[12px] leading-6 text-slate-100"
      >
        {text}
      </pre>
    </div>
  )
}

function Step({ number, children }: { number: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 text-[13px] leading-6 text-muted-foreground">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-extrabold text-primary">
        {number}
      </span>
      <span>{children}</span>
    </li>
  )
}

// Leads from Meta's instant forms (the form that opens inside Facebook or Instagram): read from
// Meta itself, because they never pass by the company's website.
function MetaFormsPanel({ canManage, onRead }: { canManage: boolean; onRead: () => void }) {
  const status = useLoad(() => businessService.metaLeads(), [])
  const [reading, setReading] = useState(false)
  const data = status.data
  // The server has no Meta set up, or the answer failed: nothing to offer.
  if (!data) return null

  async function read() {
    setReading(true)
    try {
      const result = await businessService.syncMetaLeads()
      status.setData(result)
      if (result.problem === "meta_refused") {
        toast.error("رفضت ميتا القراءة. التفاصيل في البطاقة.")
      } else if (result.created > 0) {
        toast.success(`جلبنا ${formatNumber(result.created)} من العملاء الجدد`)
        onRead()
      } else {
        toast.success("لا عملاء جدد في النماذج منذ آخر قراءة")
      }
    } catch {
      toast.error("تعذّرت القراءة الآن. حاول بعد قليل.")
    } finally {
      setReading(false)
    }
  }

  return (
    <Panel
      title="نماذج ميتا الفورية"
      hint="العملاء الذين يعبّئون النموذج داخل فيسبوك أو إنستغرام دون زيارة موقعك، مع الحملة والمجموعة والإعلان الذي جاء بكل واحد."
      action={
        data.permitted && canManage ? (
          <AppButton
            size="sm"
            variant="outline"
            icon={<RefreshCw />}
            loading={reading}
            onClick={read}
          >
            جلب الآن
          </AppButton>
        ) : !data.connected ? (
          <AppButton size="sm" asChild>
            <Link href={ROUTES.integrationsNew}>ربط ميتا</Link>
          </AppButton>
        ) : null
      }
    >
      {!data.connected ? (
        <p className="text-[13px] leading-7 text-muted-foreground">
          اربط حساب ميتا الإعلاني أولًا، ثم يجلب مدار عملاء النماذج الفورية تلقائيًا.
        </p>
      ) : !data.permitted ? (
        <div className="rounded-xl bg-amber-500/10 px-3.5 py-3 text-[13px] leading-7 text-amber-800 dark:text-amber-200">
          حساب ميتا مربوط لقراءة الإعلانات فقط. جلب عملاء النماذج يحتاج إذنًا إضافيًا من ميتا لم
          يُمنح لهذا الربط بعد. عند تفعيله لحسابك أعد ربط ميتا مرة واحدة من{" "}
          <Link href={ROUTES.integrations} className="font-bold underline underline-offset-2">
            الحسابات المرتبطة
          </Link>
          . حتى ذلك الحين: نزّل ملف العملاء من ميتا واستورده من «استيراد ملف من نظامك».
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-[13px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-4" />
              مفعّل: يُقرأ تلقائيًا كل ربع ساعة عند فتح الصفحات
            </span>
            <span className="text-muted-foreground">
              عملاء من النماذج:{" "}
              <span className="font-bold text-foreground tabular-nums">
                {formatNumber(data.leads)}
              </span>
            </span>
            <span className="text-muted-foreground">
              آخر قراءة:{" "}
              <span className="font-bold text-foreground">
                {data.syncedAt ? formatFullDay(data.syncedAt) : "لم تتم بعد"}
              </span>
            </span>
          </div>
          {data.problem === "meta_refused" ? (
            <p className="rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-xs leading-6 text-rose-800 dark:text-rose-200">
              رفضت ميتا آخر قراءة. الأسباب المعتادة: صاحب الربط ليس له صلاحية العملاء على الصفحة
              (Leads Access)، أو لا يستطيع الإعلان عليها.
              {data.detail ? (
                <span className="mt-1 block opacity-80" dir="ltr">
                  {data.detail}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      )}
    </Panel>
  )
}

export function BusinessConnectPage() {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const setup = useLoad(() => businessService.setup(), [])
  const [importing, setImporting] = useState<ImportKind | null>(null)
  const [working, setWorking] = useState(false)
  const [site, setSite] = useState("")
  const [linkPlatform, setLinkPlatform] = useState<LeadPlatform>("google_ads")
  const data = setup.data

  const taggedLink = useMemo(() => {
    const base = site.trim() || "https://example.com/landing"
    return `${base}${base.includes("?") ? "&" : "?"}${LINK_TAGS[linkPlatform]}`
  }, [site, linkPlatform])

  async function interest(crm: CrmId, interested: boolean) {
    try {
      const result = await businessService.setCrmInterest(crm, interested)
      setup.setData((current) =>
        current ? { ...current, crmInterest: result.crmInterest } : current
      )
      if (interested) toast.success("سنبلغك فور توفر الربط")
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    }
  }

  async function sample(load: boolean) {
    setWorking(true)
    try {
      if (load) await businessService.loadSample()
      else await businessService.clearSample()
      await setup.reload()
      toast.success(load ? "أضفنا البيانات التجريبية" : "أزلنا البيانات التجريبية")
    } catch {
      toast.error("تعذّر تنفيذ الطلب.")
    } finally {
      setWorking(false)
    }
  }

  if (!data) {
    return (
      <>
        <PageHeader title="مصادر البيانات" />
        {setup.error ? (
          <Panel>
            <p className="py-10 text-center text-sm text-muted-foreground">
              تعذّر التحميل.{" "}
              <button className="font-bold text-primary" onClick={() => void setup.reload()}>
                إعادة المحاولة
              </button>
            </p>
          </Panel>
        ) : (
          <div className="space-y-5">
            <SkeletonBlock className="h-44" />
            <SkeletonBlock className="h-64" />
          </div>
        )}
      </>
    )
  }

  const snippet = `<script async src="${data.scriptUrl}"\n        data-key="${data.captureKey}" data-forms="send"></script>`
  const files: Array<{
    kind: ImportKind
    title: string
    text: string
    icon: typeof Users
    count: number
  }> = [
    {
      kind: "leads",
      title: "العملاء المحتملون",
      text: "الأسماء وبيانات التواصل وأعمدة utm إن وجدت.",
      icon: Users,
      count: data.counts.leads,
    },
    {
      kind: "deals",
      title: "الصفقات",
      text: "اسم الصفقة ومرحلتها ومبلغها.",
      icon: Handshake,
      count: data.counts.deals,
    },
    {
      kind: "invoices",
      title: "الفواتير",
      text: "رقم الفاتورة ومبلغها وحالتها.",
      icon: Receipt,
      count: data.counts.invoices,
    },
  ]

  return (
    <>
      <PageHeader
        title="مصادر البيانات"
        description="من أين يقرأ مدار للأعمال: منصات الإعلان للإنفاق، ونظام عملائك وموقعك للعملاء والصفقات."
      />

      <Panel
        title="منصات الإعلان"
        hint="نقرأ منها الحملات والإنفاق والنقرات تلقائيًا."
        action={
          <AppButton size="sm" asChild>
            <Link href={ROUTES.integrationsNew}>ربط منصة</Link>
          </AppButton>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {AD_PLATFORMS.map((platform) => {
            const on = data.adPlatforms.includes(platform)
            return (
              <div
                key={platform}
                className={cn(
                  "rounded-2xl border p-4",
                  on ? "border-primary/30 bg-accent/50" : "border-border/70 bg-background"
                )}
              >
                <SourceIcon platform={platform} className="size-10 rounded-xl" />
                <p className="mt-3 text-[13px] font-bold text-foreground">
                  {PLATFORM_LABEL[platform]}
                </p>
                <p
                  className={cn(
                    "mt-1 inline-flex items-center gap-1 text-xs font-semibold",
                    on ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"
                  )}
                >
                  {on ? <CheckCircle2 className="size-3.5" /> : null}
                  {on ? "تصلنا بياناتها" : "لا بيانات بعد"}
                </p>
              </div>
            )
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          «تصلنا بياناتها» تعني أن في الحساب حملات خلال آخر 90 يومًا.{" "}
          <Link href={ROUTES.integrations} className="font-bold text-primary">
            إدارة الحسابات المرتبطة
          </Link>
        </p>
      </Panel>

      <MetaFormsPanel canManage={canManage} onRead={() => void setup.reload()} />

      <Panel
        title="نظام إدارة العملاء (CRM)"
        hint="الربط المباشر قادم: سيقرأ مدار العملاء والصفقات والفواتير من نظامك تلقائيًا. اختر نظامك لنبلغك عند توفره."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CRMS.map((crm) => {
            const on = data.crmInterest.includes(crm.id)
            return (
              <div key={crm.id} className="rounded-2xl border border-border/70 bg-background p-4">
                <div className="flex items-center justify-between">
                  <span
                    className="flex size-10 items-center justify-center rounded-xl text-lg font-black text-white"
                    style={{ background: crm.color }}
                    aria-hidden
                  >
                    {crm.mark}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-bold text-muted-foreground">
                    قريبًا
                  </span>
                </div>
                <p className="mt-3 text-[13px] font-bold text-foreground" dir="ltr">
                  {crm.name}
                </p>
                <AppButton
                  variant={on ? "secondary" : "outline"}
                  size="sm"
                  className="mt-3 w-full"
                  disabled={!canManage}
                  icon={on ? <Check /> : <BellRing />}
                  onClick={() => interest(crm.id, !on)}
                >
                  {on ? "سنبلغك" : "أبلغني عند توفره"}
                </AppButton>
              </div>
            )
          })}
        </div>
        <p className="mt-3 text-xs leading-6 text-muted-foreground">
          حتى ذلك الحين يعمل كل شيء بطريقتين: استيراد ملف من نظامك، أو كود الموقع أدناه.
        </p>
      </Panel>

      <Panel
        title="استيراد ملف من نظامك"
        hint="صدّر من أي نظام بصيغة Excel أو CSV. نطابق الأعمدة تلقائيًا، وإعادة الرفع تحدّث ولا تكرر."
      >
        <div className="grid gap-3 md:grid-cols-3">
          {files.map((file) => (
            <div
              key={file.kind}
              className="flex flex-col rounded-2xl border border-border/70 bg-background p-4"
            >
              <div className="flex items-center justify-between">
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <file.icon className="size-5" />
                </span>
                <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                  {formatNumber(file.count)} مسجّلة
                </span>
              </div>
              <p className="mt-3 text-[14px] font-bold text-foreground">{file.title}</p>
              <p className="mt-1 flex-1 text-xs leading-5 text-muted-foreground">{file.text}</p>
              <AppButton
                variant="outline"
                size="sm"
                className="mt-3"
                disabled={!canManage}
                icon={<FileSpreadsheet />}
                onClick={() => setImporting(file.kind)}
              >
                رفع ملف
              </AppButton>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-6 text-muted-foreground">
          ابدأ بالعملاء المحتملين ثم الصفقات ثم الفواتير، ليرتبط كل منها بما قبله.
        </p>
      </Panel>

      <Panel
        title="كود الموقع"
        hint="سطر واحد في موقعك يحفظ الإعلان الذي جاء منه كل زائر، ويربطه بالعميل عند تسجيله."
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <CopyBox label="ضعه قبل نهاية وسم body في كل الصفحات" text={snippet} />
            <CopyBox
              label="أو أرسل العميل من أي نظام (Zapier، Make، Zoho Flow) بطلب POST بصيغة JSON"
              text={data.captureUrl}
            />
          </div>
          <ol className="space-y-3">
            <Step number={1}>
              يتذكر الإعلان الذي جاء منه الزائر (الحملة والإعلان ومعرّف النقرة) لمدة 90 يومًا.
            </Step>
            <Step number={2}>
              يكتب المصدر في الحقول المخفية لنماذجك. أضف إلى نموذج نظامك حقولًا مخفية بهذه الأسماء:{" "}
              <code
                dir="ltr"
                className="rounded bg-muted px-1 font-mono text-[11.5px] text-foreground"
              >
                utm_source, utm_medium, utm_campaign, gclid, fbclid
              </code>{" "}
              فيُحفظ المصدر مع العميل داخل نظامك نفسه.
            </Step>
            <Step number={3}>
              يرسل كل من يملأ نموذجًا في موقعك إلى مدار مباشرة مع مصدره، فيظهر في العملاء المحتملين
              خلال ثوانٍ.
            </Step>
            <li className="rounded-xl bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
              النماذج المضمّنة داخل إطار (iframe) من نظام آخر لا يستطيع الكود الكتابة فيها. استخدم
              لها نموذجًا مضمّنًا بلا إطار، أو أرسل العميل بالطلب أعلاه.
            </li>
          </ol>
        </div>
      </Panel>

      <Panel
        title="روابط الإعلانات"
        hint="أضف هذه اللاحقة إلى رابط إعلانك. المنصة تملأ اسم الحملة والمجموعة الإعلانية والإعلان بنفسها عند كل نقرة، فيظهر أداء كل إعلان."
      >
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <AppInput
            dir="ltr"
            placeholder="https://your-site.com/landing"
            value={site}
            onChange={(event) => setSite(event.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(LINK_TAGS) as LeadPlatform[]).map((platform) => (
              <button
                key={platform}
                type="button"
                onClick={() => setLinkPlatform(platform)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors",
                  linkPlatform === platform
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-border bg-background text-muted-foreground hover:bg-muted"
                )}
              >
                <SourceIcon platform={platform} className="size-5 rounded-md" />
                {PLATFORM_LABEL[platform]}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3">
          <CopyBox label="الرابط النهائي للإعلان" text={taggedLink} />
        </div>
      </Panel>

      {canManage ? (
        <Panel
          title="بيانات تجريبية"
          hint="عملاء وصفقات وفواتير وهمية لتجربة الصفحات قبل إدخال بياناتك."
        >
          <div className="flex flex-wrap items-center gap-3">
            {data.hasSample ? (
              <AppButton variant="outline" onClick={() => sample(false)} loading={working}>
                إزالة البيانات التجريبية
              </AppButton>
            ) : (
              <AppButton
                variant="outline"
                icon={<FlaskConical />}
                onClick={() => sample(true)}
                loading={working}
              >
                إضافة بيانات تجريبية
              </AppButton>
            )}
            <span className="text-xs text-muted-foreground">
              {data.hasSample
                ? "البيانات التجريبية ظاهرة الآن في كل الصفحات."
                : "تُزال بضغطة واحدة ولا تمس بياناتك."}
            </span>
          </div>
        </Panel>
      ) : null}

      {importing ? (
        <ImportDialog
          kind={importing}
          open
          onClose={() => setImporting(null)}
          onImported={() => void setup.reload()}
        />
      ) : null}
    </>
  )
}
