"use client"

import { type ReactNode, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  Globe,
  Mail,
  MapPin,
  MessageSquarePlus,
  Network,
  Pencil,
  Phone,
  Users,
} from "lucide-react"
import { toast } from "sonner"

import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { CustomerTotals } from "../types/business.types"
import {
  DEAL_STEP_LABEL,
  DealStagePill,
  formatDay,
  formatMoney,
  formatNumber,
  InvoiceStatusPill,
  Panel,
  Pill,
  PLATFORM_LABEL,
  SkeletonBlock,
  SourceIcon,
} from "./business-ui"
import { CustomerDialog } from "./customers-page"
import { ActivityDialog, HistoryList, QuoteStatusPill } from "./history"
import { QuickComment } from "./quick-comment"

// One customer's page: who it is, the group it belongs to, and everything that happened with it
// in one history -- how it came, every deal, quotation, invoice and subscription, and every time
// someone was in touch.

const INTERVAL_LABEL: Record<string, string> = {
  month: "شهري",
  quarter: "ربع سنوي",
  half: "نصف سنوي",
  year: "سنوي",
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-xl font-extrabold tracking-tight text-foreground tabular-nums">
        {value}
      </p>
      {sub ? <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p> : null}
    </div>
  )
}

function Stats({ totals }: { totals: CustomerTotals }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat
        label="إيراد الصفقات المكسوبة"
        value={formatMoney(totals.wonAmount, "SAR")}
        sub={`${formatNumber(totals.won)} صفقة مكسوبة · ${formatNumber(totals.lost)} خاسرة`}
      />
      <Stat
        label="صفقات مفتوحة"
        value={formatMoney(totals.openAmount, "SAR")}
        sub={`${formatNumber(totals.open)} صفقة في المسار`}
      />
      <Stat
        label="المحصّل من الفواتير"
        value={formatMoney(totals.paid, "SAR")}
        sub={`من ${formatMoney(totals.invoiced, "SAR")} مفوتر`}
      />
      <Stat
        label="الاشتراك الشهري"
        value={formatMoney(totals.mrr, "SAR")}
        sub={`${formatNumber(totals.subscriptions)} اشتراك جارٍ`}
      />
    </div>
  )
}

function Rows({ empty, children }: { empty: string; children: ReactNode[] }) {
  if (children.length === 0) {
    return <p className="py-4 text-center text-xs text-muted-foreground">{empty}</p>
  }
  return <div className="divide-y divide-border/60">{children}</div>
}

export function BusinessCustomerPage({ id }: { id: string }) {
  const { can } = usePermissions()
  const canManage = can("campaigns:manage")
  const page = useLoad(() => businessService.customer(id), [id])
  const [editing, setEditing] = useState(false)
  const [logging, setLogging] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const customer = page.data

  async function removeActivity(activityId: string) {
    setRemoving(activityId)
    try {
      await businessService.removeActivity(activityId)
      await page.reload()
      toast.success("حُذف من السجل")
    } catch {
      toast.error("تعذّر الحذف. حاول مرة أخرى.")
    } finally {
      setRemoving(null)
    }
  }

  const back = (
    <Link
      href={ROUTES.businessCustomers}
      className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-semibold text-muted-foreground hover:text-foreground"
    >
      <ArrowRight className="size-3.5" />
      العملاء
    </Link>
  )

  if (page.error && !customer) {
    return (
      <>
        {back}
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر فتح العميل.{" "}
          <button className="font-bold text-primary" onClick={() => void page.reload()}>
            إعادة المحاولة
          </button>
        </p>
      </>
    )
  }
  if (!customer) {
    return (
      <>
        {back}
        <SkeletonBlock className="h-32 rounded-2xl" />
        <SkeletonBlock className="h-24 rounded-2xl" />
        <SkeletonBlock className="h-80 rounded-2xl" />
      </>
    )
  }

  const group = customer.children.length > 0
  const facts = [
    { key: "phone", icon: <Phone />, text: customer.phone, ltr: true },
    { key: "email", icon: <Mail />, text: customer.email, ltr: true },
    { key: "website", icon: <Globe />, text: customer.website, ltr: true },
    { key: "city", icon: <MapPin />, text: customer.city, ltr: false },
  ].filter((fact) => Boolean(fact.text))

  return (
    <>
      {back}

      <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                className="text-[22px] font-extrabold leading-8 tracking-tight text-foreground"
                dir="auto"
              >
                {customer.name}
              </h1>
              {customer.customerSince ? (
                <Pill tone="good">عميل منذ {formatDay(customer.customerSince)}</Pill>
              ) : (
                <Pill tone="warn">قيد البيع</Pill>
              )}
              {group ? (
                <Pill tone="info">مجموعة · {formatNumber(customer.children.length)} تابع</Pill>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-muted-foreground">
              {customer.parent ? (
                <Link
                  href={ROUTES.businessCustomer(customer.parent.id)}
                  className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                >
                  <Network className="size-3.5" />
                  ضمن {customer.parent.name}
                </Link>
              ) : null}
              {customer.owner ? (
                <span>
                  المسؤول: <span className="font-bold text-foreground">{customer.owner}</span>
                </span>
              ) : null}
              {facts.map((fact) => (
                <span key={fact.key} className="inline-flex items-center gap-1.5 [&>svg]:size-3.5">
                  {fact.icon}
                  <span dir={fact.ltr ? "ltr" : "auto"}>{fact.text}</span>
                </span>
              ))}
            </div>
            {customer.source?.platform ? (
              <div className="mt-3 inline-flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground">
                <SourceIcon platform={customer.source.platform} className="size-5" />
                جاء من {PLATFORM_LABEL[customer.source.platform]}
                {customer.source.campaign ? (
                  <span className="font-semibold text-foreground" dir="auto">
                    {customer.source.campaign}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <AppButton variant="outline" icon={<Pencil />} onClick={() => setEditing(true)}>
                تعديل
              </AppButton>
              <AppButton icon={<MessageSquarePlus />} onClick={() => setLogging(true)}>
                تسجيل تواصل
              </AppButton>
            </div>
          ) : null}
        </div>
        {customer.notes ? (
          <p
            className="mt-4 whitespace-pre-line border-t border-border/60 pt-3 text-[13px] leading-6 text-muted-foreground"
            dir="auto"
          >
            {customer.notes}
          </p>
        ) : null}
      </section>

      <Stats totals={customer.totals} />

      {group ? (
        <Panel
          title="المجموعة"
          hint="هذا العميل وتابعوه معًا: أرقام المجموعة كلها، ثم كل تابع وحده."
        >
          <Stats totals={customer.groupTotals} />
          <div className="mt-4 divide-y divide-border/60">
            {customer.children.map((child) => (
              <Link
                key={child.id}
                href={ROUTES.businessCustomer(child.id)}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 hover:text-primary"
              >
                <span className="text-[13px] font-bold text-foreground" dir="auto">
                  {child.name}
                </span>
                <span className="flex flex-wrap items-center gap-x-5 text-xs text-muted-foreground tabular-nums">
                  <span>مكسوب {formatMoney(child.totals.wonAmount, "SAR")}</span>
                  <span>مفتوح {formatMoney(child.totals.openAmount, "SAR")}</span>
                  <span>شهري {formatMoney(child.totals.mrr, "SAR")}</span>
                  {child.customerSince ? null : <Pill tone="warn">قيد البيع</Pill>}
                </span>
              </Link>
            ))}
          </div>
        </Panel>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title="السجل"
          hint="كل ما حدث مع هذا العميل، الأحدث أولًا: كيف وصل، الصفقات والعروض والفواتير، ومن تواصل معه."
        >
          {canManage ? (
            <QuickComment
              onSave={async (input) => {
                page.setData(await businessService.addCustomerActivity(customer.id, input))
              }}
            />
          ) : null}
          <HistoryList
            events={customer.history}
            busy={removing !== null}
            onRemove={canManage ? (eventId) => void removeActivity(eventId) : undefined}
          />
        </Panel>

        <div className="space-y-5">
          <Panel title="من تواصل معه" hint="من فريقكم، بعدد مرات ظهوره في السجل.">
            <Rows empty="لم يُسجَّل تواصل بعد.">
              {customer.people.map((person) => (
                <div
                  key={person.name}
                  className="flex items-center justify-between py-2 text-[13px]"
                >
                  <span className="font-bold text-foreground">{person.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatNumber(person.touches)} مرة
                  </span>
                </div>
              ))}
            </Rows>
          </Panel>

          <Panel title="جهات الاتصال">
            <Rows empty="لا جهات اتصال.">
              {customer.contacts.map((contact) => (
                <div key={contact.id} className="py-2 text-[13px]">
                  <div className="flex items-center gap-2">
                    <Users className="size-3.5 text-muted-foreground" />
                    <span className="font-bold text-foreground" dir="auto">
                      {contact.name || "—"}
                    </span>
                    {contact.title ? (
                      <span className="text-xs text-muted-foreground" dir="auto">
                        {contact.title}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-4 ps-5 text-xs text-muted-foreground">
                    {contact.phone ? <span dir="ltr">{contact.phone}</span> : null}
                    {contact.email ? <span dir="ltr">{contact.email}</span> : null}
                  </div>
                </div>
              ))}
            </Rows>
          </Panel>

          <Panel title="الصفقات">
            <Rows empty="لا صفقات.">
              {customer.deals.map((deal) => (
                <div key={deal.id} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-bold text-foreground" dir="auto">
                      {deal.title}
                    </span>
                    <span className="shrink-0 text-[13px] font-extrabold tabular-nums">
                      {formatMoney(deal.amount, "SAR")}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <DealStagePill stage={deal.stage} />
                    {deal.step ? <span>{DEAL_STEP_LABEL[deal.step]}</span> : null}
                    {deal.owner ? <span>{deal.owner}</span> : null}
                    {deal.stage === "lost" && deal.lostReason ? (
                      <span dir="auto">{deal.lostReason}</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </Rows>
          </Panel>

          <Panel title="عروض الأسعار">
            <Rows empty="لا عروض أسعار.">
              {customer.quotes.map((quote) => (
                <div key={quote.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-bold text-foreground" dir="auto">
                      {quote.subject || quote.number || "عرض سعر"}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {quote.issuedAt ? formatDay(quote.issuedAt) : ""}
                      {quote.validUntil ? ` · صالح حتى ${formatDay(quote.validUntil)}` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="text-[13px] font-extrabold tabular-nums">
                      {formatMoney(quote.amount, "SAR")}
                    </p>
                    <QuoteStatusPill status={quote.status} />
                  </div>
                </div>
              ))}
            </Rows>
          </Panel>

          <Panel title="الفواتير">
            <Rows empty="لا فواتير.">
              {customer.invoices.map((invoice) => (
                <div key={invoice.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-bold text-foreground" dir="ltr">
                      {invoice.number || "—"}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {invoice.issuedAt ? formatDay(invoice.issuedAt) : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="text-[13px] font-extrabold tabular-nums">
                      {formatMoney(invoice.amount, "SAR")}
                    </p>
                    <InvoiceStatusPill status={invoice.status} />
                  </div>
                </div>
              ))}
            </Rows>
          </Panel>

          <Panel title="الاشتراكات">
            <Rows empty="لا اشتراكات.">
              {customer.subscriptions.map((subscription) => (
                <div key={subscription.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-bold text-foreground" dir="auto">
                      {subscription.plan || "اشتراك"}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {INTERVAL_LABEL[subscription.interval] ?? subscription.interval}
                      {subscription.renewsAt ? ` · يتجدد ${formatDay(subscription.renewsAt)}` : ""}
                    </p>
                  </div>
                  <p className="shrink-0 text-[13px] font-extrabold tabular-nums">
                    {formatMoney(subscription.amount, "SAR")}
                  </p>
                </div>
              ))}
            </Rows>
          </Panel>
        </div>
      </div>

      <CustomerDialog
        key={editing ? "open" : "closed"}
        open={editing}
        customer={customer}
        onClose={() => setEditing(false)}
        onSaved={() => void page.reload()}
      />
      <ActivityDialog
        key={logging ? "log-open" : "log-closed"}
        open={logging}
        kind="call"
        kinds={["call", "meeting", "note", "task"]}
        onClose={() => setLogging(false)}
        onSave={async (input) => {
          page.setData(await businessService.addCustomerActivity(customer.id, input))
        }}
      />
    </>
  )
}
