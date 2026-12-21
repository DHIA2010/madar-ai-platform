"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Building2, Network, Plus, UserRoundCheck } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput, AppSearchInput, AppTablePagination } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { CustomerInput } from "../types/business.types"
import { BizDialog, BizSelect, Field } from "./biz-dialog"
import {
  formatDay,
  formatMoney,
  formatNumber,
  PageHeader,
  Panel,
  Pill,
  SkeletonBlock,
} from "./business-ui"
import { Chip } from "./campaigns-page"

// Madar Business: the customers. A customer is the company behind a deal; it is a customer
// proper once it has bought (a won deal, an invoice or a subscription), and a company the team
// is still selling to before that.

const PAGE_SIZE = 25
const HEAD = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold text-muted-foreground"
const CELL = "whitespace-nowrap px-4 py-3 text-[13px] text-foreground"
const NO_PARENT = "none"

// The fields a customer is written or changed with. Used to add one here and to edit one on its
// own page.
export function CustomerDialog({
  open,
  onClose,
  onSaved,
  // The customer being changed; none when adding a new one.
  customer,
}: {
  open: boolean
  onClose: () => void
  onSaved: (id: string) => void
  customer?: {
    id: string
    name: string
    email: string | null
    phone: string | null
    website: string | null
    city: string | null
    owner: string | null
    notes: string | null
    parentId: string | null
  }
}) {
  const [form, setForm] = useState({
    name: customer?.name ?? "",
    phone: customer?.phone ?? "",
    email: customer?.email ?? "",
    website: customer?.website ?? "",
    city: customer?.city ?? "",
    owner: customer?.owner ?? "",
    notes: customer?.notes ?? "",
  })
  const [parentId, setParentId] = useState(customer?.parentId ?? NO_PARENT)
  const [busy, setBusy] = useState(false)
  // The customers this one may sit under: not itself, nor the ones already under it.
  const parents = useLoad(
    () => (open ? businessService.customerParents(customer?.id ?? null) : Promise.resolve(null)),
    [open, customer?.id]
  )
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }))

  async function save() {
    setBusy(true)
    const input: CustomerInput & { name: string } = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      website: form.website.trim() || null,
      city: form.city.trim() || null,
      owner: form.owner.trim() || null,
      notes: form.notes.trim() || null,
      parentId: parentId === NO_PARENT ? null : parentId,
    }
    try {
      const saved = customer
        ? await businessService.patchCustomer(customer.id, input)
        : await businessService.createCustomer(input)
      toast.success(customer ? "حفظنا بيانات العميل" : "أضفنا العميل")
      onSaved(saved.id)
      onClose()
    } catch {
      toast.error("تعذّر الحفظ. تأكد من البيانات وحاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      icon={<Building2 />}
      title={customer ? "تعديل بيانات العميل" : "إضافة عميل"}
      description="بيانات الشركة، ومن يتابعها، والمجموعة التي تتبعها إن كانت فرعًا أو شركة شقيقة."
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton onClick={save} disabled={form.name.trim().length === 0} loading={busy}>
            {customer ? "حفظ" : "إضافة العميل"}
          </AppButton>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="اسم العميل" wide>
            <AppInput placeholder="اسم الشركة أو الشخص" value={form.name} onChange={set("name")} />
          </Field>
          <Field label="الجوال">
            <AppInput
              placeholder="05XXXXXXXX"
              dir="ltr"
              value={form.phone}
              onChange={set("phone")}
            />
          </Field>
          <Field label="البريد الإلكتروني">
            <AppInput
              placeholder="name@company.com"
              dir="ltr"
              value={form.email}
              onChange={set("email")}
            />
          </Field>
          <Field label="الموقع الإلكتروني">
            <AppInput
              placeholder="company.com"
              dir="ltr"
              value={form.website}
              onChange={set("website")}
            />
          </Field>
          <Field label="المدينة">
            <AppInput placeholder="الرياض" value={form.city} onChange={set("city")} />
          </Field>
        </div>
        <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-2">
          <Field label="المسؤول عن العميل" hint="من يتابعه من فريقكم.">
            <AppInput placeholder="اسم المندوب" value={form.owner} onChange={set("owner")} />
          </Field>
          <Field
            label="العميل الأب"
            hint="إن كان هذا العميل فرعًا أو جزءًا من مجموعة، اختر المجموعة لتُجمع أرقامهما."
          >
            <BizSelect
              value={parentId}
              onChange={setParentId}
              ariaLabel="العميل الأب"
              options={[
                { value: NO_PARENT, label: "بلا عميل أب" },
                ...(parents.data?.items ?? []).map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
              ]}
            />
          </Field>
          <Field label="ملاحظات" wide>
            <textarea
              rows={3}
              value={form.notes}
              onChange={set("notes")}
              placeholder="ما يهم معرفته عن هذا العميل"
              className="w-full resize-none rounded-[10px] border border-border bg-transparent p-3 text-[13px] outline-none focus:border-primary"
            />
          </Field>
        </div>
      </div>
    </BizDialog>
  )
}

export function BusinessCustomersPage() {
  const { can } = usePermissions()
  const router = useRouter()
  const canManage = can("campaigns:manage")
  const [scope, setScope] = useState<"customers" | "all">("customers")
  const [page, setPage] = useState(1)
  const [typed, setTyped] = useState("")
  const [search, setSearch] = useState("")
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [typed])
  const list = useLoad(
    () =>
      businessService.customers({ page, pageSize: PAGE_SIZE, search: search || undefined, scope }),
    [page, search, scope]
  )
  const data = list.data
  const pages = Math.max(1, Math.ceil((data?.pagination.total ?? 0) / PAGE_SIZE))

  return (
    <>
      <PageHeader
        title="العملاء"
        description="كل شركة اشترت منكم، بصفقاتها وعروضها وفواتيرها واشتراكاتها ومن تواصل معها، في صفحة واحدة."
      >
        {canManage ? (
          <AppButton icon={<Plus />} onClick={() => setAdding(true)}>
            إضافة عميل
          </AppButton>
        ) : null}
      </PageHeader>

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 p-4">
          <div className="w-full sm:w-64">
            <AppSearchInput
              placeholder="ابحث بالاسم أو الجوال أو المسؤول"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["customers", "العملاء", data?.counts.customers],
                ["all", "كل الشركات", data?.counts.all],
              ] as const
            ).map(([key, label, count]) => (
              <Chip
                key={key}
                active={scope === key}
                onClick={() => {
                  setScope(key)
                  setPage(1)
                }}
              >
                {label}
                {count !== undefined ? ` (${formatNumber(count)})` : ""}
              </Chip>
            ))}
          </div>
        </div>

        {list.error && !data ? (
          <p className="py-14 text-center text-sm text-muted-foreground">
            تعذّر التحميل.{" "}
            <button className="font-bold text-primary" onClick={() => void list.reload()}>
              إعادة المحاولة
            </button>
          </p>
        ) : !data ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4].map((index) => (
              <SkeletonBlock key={index} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <UserRoundCheck className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-3 text-sm font-bold text-foreground">
              {search
                ? "لا عميل بهذا الاسم"
                : scope === "customers"
                  ? "لا عملاء بعد"
                  : "لا شركات بعد"}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-6 text-muted-foreground">
              يصبح العميل هنا تلقائيًا عند كسب أول صفقة له، أو إصدار فاتورة، أو بدء اشتراك. الشركات
              التي ما زالت في مرحلة البيع تجدها في «كل الشركات».
            </p>
          </div>
        ) : (
          <div className={cn("overflow-x-auto transition-opacity", list.loading && "opacity-60")}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/70 bg-muted/30">
                  <th className={HEAD}>العميل</th>
                  <th className={HEAD}>عميل منذ</th>
                  <th className={HEAD}>المسؤول</th>
                  <th className={HEAD}>صفقات مكسوبة</th>
                  <th className={HEAD}>مفتوحة</th>
                  <th className={HEAD}>المحصّل</th>
                  <th className={HEAD}>اشتراك شهري</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((customer) => (
                  <tr
                    key={customer.id}
                    className="cursor-pointer border-b border-border/50 transition-colors last:border-0 hover:bg-muted/40"
                    onClick={() => router.push(ROUTES.businessCustomer(customer.id))}
                  >
                    <td className="max-w-80 px-4 py-3">
                      <Link
                        href={ROUTES.businessCustomer(customer.id)}
                        className="block truncate text-[13px] font-bold text-foreground hover:text-primary"
                        dir="auto"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {customer.name}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {customer.parentName ? (
                          <span className="inline-flex items-center gap-1" dir="auto">
                            <Network className="size-3" />
                            ضمن {customer.parentName}
                          </span>
                        ) : null}
                        {customer.children > 0 ? (
                          <Pill tone="info">مجموعة · {formatNumber(customer.children)} تابع</Pill>
                        ) : null}
                        {!customer.parentName && customer.children === 0 && customer.city ? (
                          <span>{customer.city}</span>
                        ) : null}
                      </div>
                    </td>
                    <td className={cn(CELL, "tabular-nums")}>
                      {customer.customerSince ? (
                        formatDay(customer.customerSince)
                      ) : (
                        <Pill tone="warn">قيد البيع</Pill>
                      )}
                    </td>
                    <td className={cn(CELL, "text-muted-foreground")}>{customer.owner || "—"}</td>
                    <td className={CELL}>
                      {customer.totals.won > 0 ? (
                        <>
                          <span className="font-extrabold tabular-nums">
                            {formatMoney(customer.totals.wonAmount, "SAR")}
                          </span>
                          <span className="ms-1.5 text-xs text-muted-foreground">
                            {formatNumber(customer.totals.won)} صفقة
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className={cn(CELL, "tabular-nums text-muted-foreground")}>
                      {customer.totals.open > 0
                        ? `${formatMoney(customer.totals.openAmount, "SAR")} · ${formatNumber(customer.totals.open)}`
                        : "—"}
                    </td>
                    <td className={cn(CELL, "tabular-nums")}>
                      {customer.totals.paid > 0 ? formatMoney(customer.totals.paid, "SAR") : "—"}
                    </td>
                    <td className={cn(CELL, "tabular-nums")}>
                      {customer.totals.mrr > 0 ? formatMoney(customer.totals.mrr, "SAR") : "—"}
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

      <CustomerDialog
        key={adding ? "open" : "closed"}
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={(id) => router.push(ROUTES.businessCustomer(id))}
      />
    </>
  )
}
