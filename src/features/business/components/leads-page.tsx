"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Mail, Phone, Plus, Trash2, Upload, X } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  AppButton,
  AppDrawer,
  AppInput,
  AppSearchInput,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
  AppTablePagination,
} from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type {
  BusinessLeadDetail,
  DealStage,
  LeadPlatform,
  LeadStatus,
} from "../types/business.types"
import { BizDialog, BizSelect, Field as FormField } from "./biz-dialog"
import {
  CRM_NAME,
  DealStagePill,
  formatDay,
  formatFullDay,
  formatMoney,
  formatNumber,
  InvoiceStatusPill,
  LEAD_STATUS_LABEL,
  LeadStatusPill,
  PageHeader,
  Panel,
  PLATFORM_LABEL,
  SkeletonBlock,
  SourceCell,
} from "./business-ui"
import { ImportDialog } from "./import-dialog"
import { OwnerPicker } from "./owner-picker"

const STATUSES: LeadStatus[] = ["new", "contacted", "mql", "sql", "unqualified", "converted"]
const PLATFORMS = Object.keys(PLATFORM_LABEL) as LeadPlatform[]
const PAGE_SIZE = 25
const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const ORIGIN_LABEL: Record<string, string> = {
  import: "ملف مستورد",
  form: "نموذج الموقع",
  meta_form: "نموذج ميتا الفوري",
  manual: "إضافة يدوية",
  sample: "بيانات تجريبية",
  zoho: "Zoho CRM",
  hubspot: "HubSpot",
}

export function BusinessLeadsPage() {
  const router = useRouter()
  const params = useSearchParams()
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  // The outside CRM the company's leads are read from, if any.
  const crm = useLoad(() => businessService.crm(), [])
  const outside = crm.data && crm.data.provider !== "madar" ? crm.data.provider : null
  // Opened from a campaign's row: that campaign's leads, in the range it was read by.
  const campaign = params.get("campaign") ?? undefined
  const campaignName = params.get("name")
  const from = params.get("from") ?? undefined
  const to = params.get("to") ?? undefined
  const fixedPlatform = campaign !== undefined ? (params.get("platform") as LeadPlatform) : null
  // Opened from the sales team page: one salesperson's leads, in the range it was read by.
  const owner = params.get("owner") ?? undefined
  const ranged = campaign !== undefined || owner !== undefined
  const names = useLoad(() => businessService.teamNames(), [])
  const ownerNames = names.data?.items ?? []

  const [search, setSearch] = useState("")
  const [typed, setTyped] = useState("")
  const [status, setStatus] = useState<LeadStatus | "all">("all")
  const [platform, setPlatform] = useState<LeadPlatform | "all">("all")
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(typed.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [typed])

  const shownPlatform = fixedPlatform ?? (platform === "all" ? undefined : platform)
  const list = useLoad(
    () =>
      businessService.leads({
        page,
        pageSize: PAGE_SIZE,
        search: search || undefined,
        status: status === "all" ? undefined : status,
        platform: shownPlatform,
        campaign,
        owner,
        startDate: ranged ? from : undefined,
        endDate: ranged ? to : undefined,
      }),
    [page, search, status, shownPlatform, campaign, owner, from, to]
  )
  const total = list.data?.pagination.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <>
      <PageHeader
        title="العملاء المحتملون"
        description="كل عميل محتمل والحملة التي جاءت به، وما آل إليه: صفقة، إيراد، أو لا شيء."
      >
        {canManage ? (
          <>
            <AppButton variant="outline" icon={<Upload />} onClick={() => setImporting(true)}>
              استيراد ملف
            </AppButton>
            <AppButton icon={<Plus />} onClick={() => setAdding(true)}>
              إضافة عميل
            </AppButton>
          </>
        ) : null}
      </PageHeader>

      {outside ? (
        <p className="rounded-2xl border border-border/70 bg-muted/40 px-4 py-3 text-[13px] leading-6 text-muted-foreground">
          عملاؤكم المحتملون يُقرؤون من{" "}
          <span className="font-bold text-foreground">{CRM_NAME[outside]}</span>، وكل واحد مربوط
          بالإعلان الذي جاء به. تغيير الحالة يتم هناك، ويظهر هنا خلال ربع ساعة.
        </p>
      ) : null}

      {owner !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-accent/60 px-4 py-2.5 text-sm">
          <span className="font-semibold text-accent-foreground">
            عملاء المندوب: <span dir="auto">{owner || "غير مُسنَد"}</span>
          </span>
          <button
            type="button"
            onClick={() => router.push(ROUTES.businessLeads)}
            className="ms-auto inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:bg-muted"
          >
            <X className="size-3.5" />
            عرض الكل
          </button>
        </div>
      ) : null}
      {campaign !== undefined ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-accent/60 px-4 py-2.5 text-sm">
          <span className="font-semibold text-accent-foreground">
            عملاء حملة: <span dir="auto">{campaignName || "بدون اسم حملة"}</span>
            {fixedPlatform ? ` — ${PLATFORM_LABEL[fixedPlatform]}` : ""}
          </span>
          <button
            type="button"
            onClick={() => router.push(ROUTES.businessLeads)}
            className="ms-auto inline-flex items-center gap-1 rounded-full bg-background px-2.5 py-1 text-xs font-bold text-foreground hover:bg-muted"
          >
            <X className="size-3.5" />
            عرض الكل
          </button>
        </div>
      ) : null}

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-72">
            <AppSearchInput
              placeholder="ابحث بالاسم أو الشركة أو الجوال أو الحملة"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          <AppSelect
            value={status}
            onValueChange={(value) => {
              setStatus(value as LeadStatus | "all")
              setPage(1)
            }}
          >
            <AppSelectTrigger className="w-40 bg-background">
              <AppSelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <AppSelectItem value="all">كل الحالات</AppSelectItem>
              {STATUSES.map((entry) => (
                <AppSelectItem key={entry} value={entry}>
                  {LEAD_STATUS_LABEL[entry]}
                </AppSelectItem>
              ))}
            </AppSelectContent>
          </AppSelect>
          {fixedPlatform ? null : (
            <AppSelect
              value={platform}
              onValueChange={(value) => {
                setPlatform(value as LeadPlatform | "all")
                setPage(1)
              }}
            >
              <AppSelectTrigger className="w-44 bg-background">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent>
                <AppSelectItem value="all">كل المصادر</AppSelectItem>
                {PLATFORMS.map((entry) => (
                  <AppSelectItem key={entry} value={entry}>
                    {PLATFORM_LABEL[entry]}
                  </AppSelectItem>
                ))}
              </AppSelectContent>
            </AppSelect>
          )}
          <span className="ms-auto text-xs font-semibold text-muted-foreground tabular-nums">
            {formatNumber(total)} عميلًا
          </span>
        </div>

        {list.error && !list.data ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            تعذّر تحميل العملاء.{" "}
            <button className="font-bold text-primary" onClick={() => void list.reload()}>
              إعادة المحاولة
            </button>
          </p>
        ) : !list.data ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <SkeletonBlock key={index} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : list.data.items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <p className="text-base font-bold text-foreground">لا عملاء محتملين هنا</p>
            <p className="max-w-sm text-sm leading-6 text-muted-foreground">
              {search || status !== "all" || platform !== "all"
                ? "لا نتائج بهذه التصفية. جرّب تغييرها."
                : "ارفع ملفًا من نظام إدارة عملائك، أو أضف كود الموقع ليصل كل عميل تلقائيًا."}
            </p>
          </div>
        ) : (
          <div className={cn("overflow-x-auto transition-opacity", list.loading && "opacity-60")}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/70 bg-muted/30">
                  <th className={HEAD}>العميل</th>
                  <th className={HEAD}>المصدر</th>
                  <th className={HEAD}>الحالة</th>
                  <th className={HEAD}>الصفقات</th>
                  <th className={HEAD}>المسؤول</th>
                  <th className={HEAD}>التاريخ</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((lead) => (
                  <tr
                    key={lead.id}
                    onClick={() => setOpenId(lead.id)}
                    className="cursor-pointer border-b border-border/50 last:border-0 hover:bg-accent/40"
                  >
                    <td className="max-w-64 px-4 py-3">
                      <div className="truncate text-[13px] font-bold text-foreground" dir="auto">
                        {lead.fullName || lead.company || lead.email || lead.phone}
                      </div>
                      <div className="truncate text-xs text-muted-foreground" dir="auto">
                        {lead.fullName && lead.company ? lead.company : lead.email || lead.phone}
                      </div>
                    </td>
                    <td className="max-w-64 px-4 py-3">
                      <SourceCell platform={lead.platform} campaign={lead.utmCampaign} />
                    </td>
                    <td className="px-4 py-3">
                      <LeadStatusPill status={lead.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[13px] tabular-nums">
                      {lead.wonAmount > 0 ? (
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">
                          {formatMoney(lead.wonAmount, "SAR")} مكسوبة
                        </span>
                      ) : lead.openAmount > 0 ? (
                        <span className="font-semibold text-foreground">
                          {formatMoney(lead.openAmount, "SAR")} مفتوحة
                        </span>
                      ) : lead.deals > 0 ? (
                        <span className="text-muted-foreground">{lead.deals} صفقة</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[13px] text-muted-foreground">
                      {lead.owner || "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[13px] text-muted-foreground tabular-nums">
                      {formatDay(lead.leadAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 ? (
          <div className="border-t border-border/70 p-3">
            <AppTablePagination
              page={page}
              totalPages={pages}
              onPageChange={setPage}
              previousLabel="السابق"
              nextLabel="التالي"
            />
          </div>
        ) : null}
      </Panel>

      <LeadDrawer
        id={openId}
        canManage={canManage}
        ownerNames={ownerNames}
        onClose={() => setOpenId(null)}
        onChanged={() => {
          void list.reload()
          void names.reload()
        }}
      />
      <ImportDialog
        kind="leads"
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => void list.reload()}
      />
      <AddLeadDialog
        open={adding}
        ownerNames={ownerNames}
        onClose={() => setAdding(false)}
        onAdded={() => void list.reload()}
      />
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-[13px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-end font-semibold text-foreground" dir="auto">
        {children}
      </span>
    </div>
  )
}

function LeadDrawer({
  id,
  canManage,
  ownerNames,
  onClose,
  onChanged,
}: {
  id: string | null
  canManage: boolean
  ownerNames: string[]
  onClose: () => void
  onChanged: () => void
}) {
  const [lead, setLead] = useState<BusinessLeadDetail | null>(null)
  const [deal, setDeal] = useState({ title: "", amount: "" })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setLead(null)
    setDeal({ title: "", amount: "" })
    if (!id) return
    let live = true
    businessService
      .lead(id)
      .then((result) => {
        if (live) setLead(result)
      })
      .catch(() => toast.error("تعذّر فتح العميل."))
    return () => {
      live = false
    }
  }, [id])

  async function act(work: () => Promise<BusinessLeadDetail | void>, done?: string) {
    if (!id) return
    setBusy(true)
    try {
      const result = await work()
      setLead(result ?? (await businessService.lead(id)))
      onChanged()
      if (done) toast.success(done)
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!id || !window.confirm("حذف هذا العميل المحتمل؟ صفقاته تبقى بلا مصدر.")) return
    setBusy(true)
    try {
      await businessService.deleteLead(id)
      onChanged()
      onClose()
    } catch {
      toast.error("تعذّر الحذف.")
    } finally {
      setBusy(false)
    }
  }

  const setStage = (dealId: string, stage: DealStage) =>
    act(async () => {
      await businessService.patchDeal(dealId, { stage })
    })

  return (
    <AppDrawer
      open={id !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      side="right"
      contentClassName="biz-area w-full overflow-y-auto sm:max-w-md"
      title={lead ? lead.fullName || lead.company || "عميل محتمل" : "عميل محتمل"}
      description={lead?.fullName && lead.company ? lead.company : undefined}
    >
      {!lead ? (
        <div className="space-y-3 pt-4">
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-40" />
        </div>
      ) : (
        <div dir="rtl" className="space-y-5 pt-2">
          <div className="flex flex-wrap gap-2 text-[13px]">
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

          <section>
            <h3 className="mb-2 text-xs font-bold text-muted-foreground">الحالة</h3>
            <div className="flex flex-wrap gap-1.5">
              {STATUSES.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  disabled={!canManage || busy}
                  onClick={() => act(() => businessService.patchLead(lead.id, { status: entry }))}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                    lead.status === entry
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-muted-foreground hover:bg-muted"
                  )}
                >
                  {LEAD_STATUS_LABEL[entry]}
                </button>
              ))}
            </div>
            {lead.statusLabel ? (
              <p className="mt-1.5 text-xs text-muted-foreground">
                في نظامك: <span dir="auto">{lead.statusLabel}</span>
              </p>
            ) : null}
          </section>

          <section>
            <h3 className="mb-2 text-xs font-bold text-muted-foreground">المندوب المسؤول</h3>
            <OwnerPicker
              value={lead.owner}
              names={ownerNames}
              disabled={!canManage || busy}
              onChange={(next) =>
                act(() => businessService.patchLead(lead.id, { owner: next }), "تم الإسناد")
              }
            />
          </section>

          <section className="rounded-2xl border border-border/70 p-4">
            <h3 className="mb-3 text-xs font-bold text-muted-foreground">من أين جاء</h3>
            <SourceCell platform={lead.platform} campaign={lead.utmCampaign} />
            <div className="mt-3 divide-y divide-border/60">
              {lead.utmSource ? <Field label="utm_source">{lead.utmSource}</Field> : null}
              {lead.utmMedium ? <Field label="utm_medium">{lead.utmMedium}</Field> : null}
              {lead.utmCampaign ? <Field label="utm_campaign">{lead.utmCampaign}</Field> : null}
              {lead.utmContent ? <Field label="utm_content">{lead.utmContent}</Field> : null}
              {lead.utmTerm ? <Field label="utm_term">{lead.utmTerm}</Field> : null}
              {lead.clickId ? (
                <Field label="معرّف النقرة">
                  {lead.clickIdType ? `${lead.clickIdType} · ` : ""}
                  {lead.clickId.slice(0, 22)}
                  {lead.clickId.length > 22 ? "…" : ""}
                </Field>
              ) : null}
              {lead.landingPage ? <Field label="صفحة الهبوط">{lead.landingPage}</Field> : null}
              {lead.referrer ? <Field label="قادم من">{lead.referrer}</Field> : null}
              <Field label="طريقة الوصول">{ORIGIN_LABEL[lead.origin] ?? lead.origin}</Field>
              <Field label="تاريخ التسجيل">{formatFullDay(lead.leadAt)}</Field>
            </div>
            {lead.platform === "unknown" ? (
              <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
                لم يصل مع هذا العميل ما يدل على مصدره. كود الموقع يحفظ المصدر مع كل عميل جديد.
              </p>
            ) : null}
          </section>

          <section>
            <h3 className="mb-2 text-xs font-bold text-muted-foreground">الصفقات</h3>
            {lead.deals.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">لا صفقات لهذا العميل بعد.</p>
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
                    {canManage && entry.stage === "open" ? (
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
                  </li>
                ))}
              </ul>
            )}
            {canManage ? (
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
          </section>

          {lead.invoices.length > 0 ? (
            <section>
              <h3 className="mb-2 text-xs font-bold text-muted-foreground">الفواتير</h3>
              <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
                {lead.invoices.map((invoice) => (
                  <li
                    key={invoice.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5"
                  >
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
            </section>
          ) : null}

          {lead.notes ? (
            <section>
              <h3 className="mb-1.5 text-xs font-bold text-muted-foreground">ملاحظات</h3>
              <p className="whitespace-pre-wrap text-[13px] leading-6 text-foreground" dir="auto">
                {lead.notes}
              </p>
            </section>
          ) : null}

          {canManage ? (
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
      )}
    </AppDrawer>
  )
}

const NO_SOURCE = "none"
const SOURCE_CHOICES: Array<{ value: string; label: string }> = [
  { value: NO_SOURCE, label: "غير معروف" },
  { value: "google", label: "إعلانات جوجل" },
  { value: "facebook", label: "إعلانات ميتا" },
  { value: "snapchat", label: "إعلانات سناب شات" },
  { value: "tiktok", label: "إعلانات تيك توك" },
]

function AddLeadDialog({
  open,
  ownerNames,
  onClose,
  onAdded,
}: {
  open: boolean
  ownerNames: string[]
  onClose: () => void
  onAdded: () => void
}) {
  const [owner, setOwner] = useState<string | null>(null)
  const blank = {
    fullName: "",
    company: "",
    phone: "",
    email: "",
    utmSource: NO_SOURCE,
    utmCampaign: "",
  }
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const set = (key: keyof typeof blank) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }))
  const ready = Boolean(
    form.fullName.trim() || form.company.trim() || form.phone.trim() || form.email.trim()
  )

  async function save() {
    setBusy(true)
    try {
      await businessService.createLead({
        ...form,
        utmSource: form.utmSource === NO_SOURCE ? "" : form.utmSource,
        notes: "",
        owner: owner ?? "",
      })
      toast.success("أضفنا العميل")
      setForm(blank)
      setOwner(null)
      onAdded()
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. تأكد من البيانات.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      icon={<Plus />}
      title="إضافة عميل محتمل"
      description="أضف عميلًا وصلك خارج النماذج والملفات، مع الإعلان الذي جاء منه إن عرفته."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} disabled={!ready} loading={busy}>
            إضافة العميل
          </AppButton>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="الاسم">
            <AppInput placeholder="اسم الشخص" value={form.fullName} onChange={set("fullName")} />
          </FormField>
          <FormField label="الشركة">
            <AppInput placeholder="اسم الشركة" value={form.company} onChange={set("company")} />
          </FormField>
          <FormField label="الجوال">
            <AppInput
              placeholder="05XXXXXXXX"
              dir="ltr"
              value={form.phone}
              onChange={set("phone")}
            />
          </FormField>
          <FormField label="البريد الإلكتروني">
            <AppInput
              placeholder="name@company.com"
              dir="ltr"
              value={form.email}
              onChange={set("email")}
            />
          </FormField>
        </div>
        <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-2">
          <FormField label="المصدر">
            <BizSelect
              value={form.utmSource}
              onChange={(next) => setForm((current) => ({ ...current, utmSource: next }))}
              options={SOURCE_CHOICES}
              ariaLabel="المصدر"
            />
          </FormField>
          <FormField label="اسم الحملة" hint="اختياري: كما هو مكتوب في الحساب الإعلاني.">
            <AppInput
              placeholder="اسم الحملة"
              value={form.utmCampaign}
              onChange={set("utmCampaign")}
            />
          </FormField>
          <FormField label="المندوب المسؤول" hint="اختياري: من يتابع هذا العميل.">
            <OwnerPicker value={owner} names={ownerNames} onChange={setOwner} />
          </FormField>
        </div>
      </div>
    </BizDialog>
  )
}
