"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale } from "next-intl"
import {
  CarFront,
  Check,
  Cog,
  Droplets,
  Loader2,
  MessageCircle,
  Package,
  Pencil,
  Search,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppDialog } from "@/components/app"

import { getActiveApplications } from "@/features/applications"
import { usePermissions } from "@/features/authentication"
import { usePluginEnabled } from "@/features/plugins"
import { productListService, type ProductRecord } from "@/features/products"
import { useWorkspace } from "@/features/workspace"

import { CAR_MAKES } from "../car-makes"
import {
  autopartsService,
  type AutoPartsSettings,
  type OilReminder,
  partMatchesQuery,
  useAutoPartsIndex,
  type Vehicle,
  vehicleTitle,
  type VehicleVisit,
} from "../services/autoparts.service"
import {
  CHIP,
  FIELD,
  HEADING,
  LABEL,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  SuggestInput,
  useTx,
  wholeNumber,
} from "./ui"

import { type Locale, localeDirection } from "@/i18n/locales"

type Tab = "reminders" | "cars" | "parts" | "settings"

// Whether this organization has the Auto parts plugin on, and what this person may change.
function useAutoPartsAccess() {
  const { currentOrganization } = useWorkspace()
  const { can } = usePermissions()
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  const pluginOn = usePluginEnabled("autoparts", hasPos)
  return {
    // null while it is still being checked.
    enabled: hasPos ? pluginOn : false,
    canManage: can("pos:manage"),
    canEditProducts: can("products:edit"),
  }
}

function Loading() {
  return (
    <div className={cn("flex items-center justify-center py-20", MUTED)}>
      <Loader2 className="size-5 animate-spin" />
    </div>
  )
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className={cn(PANEL, "px-6 py-14 text-center")}>
      <p className={cn("text-[14px] font-bold", HEADING)}>{title}</p>
      <p className={cn("mx-auto mt-1 max-w-md text-[13px] leading-6", MUTED)}>{hint}</p>
    </div>
  )
}

// قطع غيار السيارات: the oil change reminders to send, the customers' cars, the parts with their
// numbers, and the settings.
export function AutoPartsPage() {
  const locale = useLocale() as Locale
  const { tx } = useTx()
  const { enabled, canManage, canEditProducts } = useAutoPartsAccess()
  const [tab, setTab] = useState<Tab>("reminders")

  const tabs: Array<{ id: Tab; label: string; icon: typeof Droplets }> = [
    { id: "reminders", label: tx("تذكيرات الزيت", "Oil reminders"), icon: Droplets },
    { id: "cars", label: tx("سيارات العملاء", "Customers' cars"), icon: CarFront },
    { id: "parts", label: tx("القطع", "Parts"), icon: Package },
    { id: "settings", label: tx("الإعدادات", "Settings"), icon: Cog },
  ]

  return (
    <div dir={localeDirection(locale)} className="flex flex-col gap-4 pb-10">
      {enabled === null ? (
        <Loading />
      ) : enabled ? (
        <>
          <header>
            <h1 className={cn("text-[22px] leading-8 font-extrabold", HEADING)}>
              {tx("قطع غيار السيارات", "Auto parts")}
            </h1>
            <p className={cn("mt-0.5 text-[13px]", MUTED)}>
              {tx(
                "أرقام القطع والسيارات المناسبة في صفحة كل منتج، والبيع من الكاشير. هنا تذكيرات الزيت وسجل سيارات عملائك.",
                "Part numbers and the cars they fit are on each product's page, and selling is at the cashier. Here: oil reminders and your customers' cars."
              )}
            </p>
          </header>
          <div className="flex flex-wrap gap-2">
            {tabs.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setTab(entry.id)}
                className={cn(CHIP(tab === entry.id), "gap-1.5")}
              >
                <entry.icon className="size-4" />
                {entry.label}
              </button>
            ))}
          </div>
          {tab === "reminders" ? <RemindersTab /> : null}
          {tab === "cars" ? <CarsTab /> : null}
          {tab === "parts" ? <PartsTab canEdit={canEditProducts} /> : null}
          {tab === "settings" ? <SettingsTab canManage={canManage} /> : null}
        </>
      ) : (
        <div className={cn(PANEL, "mx-auto max-w-xl p-8 text-center")}>
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#eff6ff] text-[#2563eb]">
            <CarFront className="size-7" />
          </span>
          <h1 className={cn("mt-4 text-xl font-bold", HEADING)}>
            {tx("إضافة قطع غيار السيارات موقوفة", "The Auto parts plugin is off")}
          </h1>
          <p className={cn("mt-2 text-sm leading-6", MUTED)}>
            {tx(
              "فعّلها مجانًا من «الإضافات». تعمل مع نقطة البيع: رقم القطعة والأرقام البديلة، السيارات المناسبة، البحث في الكاشير برقم القطعة أو بالسيارة، سيارة العميل على الفاتورة وتذكير تغيير الزيت.",
              "Switch it on for free in Plugins. It works with the cashier: part numbers and other numbers, the cars a part fits, search by number or by car, the customer's car on the invoice and the oil change reminder."
            )}
          </p>
          <Link
            href={ROUTES.plugins}
            className="mt-5 inline-flex h-11 items-center rounded-full bg-[#2563eb] px-6 text-[13.5px] font-bold text-white hover:bg-[#1d4ed8]"
          >
            {tx("الإضافات", "Plugins")}
          </Link>
        </div>
      )}
    </div>
  )
}

// --- Oil reminders ---------------------------------------------------------------------------

function RemindersTab() {
  const { tx, ar } = useTx()
  const [items, setItems] = useState<OilReminder[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    void autopartsService
      .reminders()
      .then(setItems)
      .catch(() => setItems([]))
  }, [])

  async function mark(id: string, status: "sent" | "done") {
    setBusy(id)
    try {
      setItems(await autopartsService.markReminder(id, status))
    } catch {
      toast.error(tx("تعذر حفظ التذكير.", "Couldn't save the reminder."))
    } finally {
      setBusy(null)
    }
  }

  function send(reminder: OilReminder) {
    if (!reminder.whatsappNumber) return
    const link = `https://wa.me/${reminder.whatsappNumber}?text=${encodeURIComponent(reminder.message)}`
    window.open(link, "_blank", "noopener,noreferrer")
    void mark(reminder.id, "sent")
  }

  if (items === null) return <Loading />
  if (items.length === 0) {
    return (
      <Empty
        title={tx("لا توجد تذكيرات", "No reminders")}
        hint={tx(
          "عند بيع الزيت من الكاشير، اضغط «سيارة العميل» وفعّل «تذكير بتغيير الزيت القادم». يظهر التذكير هنا لترسله للعميل.",
          "When selling oil at the cashier, press Customer's car and switch on the next oil change reminder. It shows here for you to send."
        )}
      />
    )
  }

  const due = (reminder: OilReminder) => reminder.dueInDays !== null && reminder.dueInDays <= 0
  const whenText = (reminder: OilReminder) => {
    const parts: string[] = []
    if (reminder.dueDate) {
      const days = reminder.dueInDays ?? 0
      // Written out ("2 أبريل 2027"): an ISO date reads backwards inside Arabic.
      const on = new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date(`${reminder.dueDate}T12:00:00`))
      parts.push(
        days < 0
          ? tx(`فات موعده منذ ${-days} يوم (${on})`, `${-days} days overdue (${on})`)
          : days === 0
            ? tx(`موعده اليوم (${on})`, `Due today (${on})`)
            : tx(`بعد ${days} يوم (${on})`, `In ${days} days (${on})`)
      )
    }
    if (reminder.dueOdometer !== null) {
      parts.push(
        tx(
          `عند ${reminder.dueOdometer.toLocaleString("en-US")} كم`,
          `At ${reminder.dueOdometer.toLocaleString("en-US")} km`
        )
      )
    }
    return parts.join(" · ")
  }

  return (
    <div className="flex flex-col gap-3">
      {items.map((reminder) => (
        <div
          key={reminder.id}
          className={cn(
            PANEL,
            "flex flex-wrap items-center gap-3 p-4",
            due(reminder) && reminder.status === "pending" && "border-[#fed7aa] bg-[#fffaf5]"
          )}
        >
          <span
            className={cn(
              "flex size-11 shrink-0 items-center justify-center rounded-2xl",
              due(reminder) ? "bg-[#fff1e6] text-[#c2410c]" : "bg-[#eff6ff] text-[#2563eb]"
            )}
          >
            <Droplets className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className={cn("truncate text-[14px] font-bold", HEADING)}>
              {vehicleTitle(reminder.vehicle) || tx("سيارة", "Car")}
            </p>
            <p className={cn("text-[12.5px]", MUTED)}>
              {[reminder.vehicle.customerName, reminder.vehicle.customerPhone]
                .filter(Boolean)
                .join(" · ") || tx("بلا بيانات عميل", "No customer details")}
            </p>
            <p
              className={cn(
                "mt-0.5 text-[12.5px] font-semibold",
                due(reminder) ? "text-[#c2410c]" : "text-[#344054]"
              )}
            >
              {whenText(reminder)}
            </p>
          </div>
          {reminder.status === "sent" ? (
            <span className="inline-flex h-8 items-center gap-1 rounded-full bg-[#ecfdf3] px-3 text-[12px] font-bold text-[#067647]">
              <Check className="size-3.5" />
              {tx("أُرسل", "Sent")}
            </span>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!reminder.whatsappNumber || busy === reminder.id}
              title={
                reminder.whatsappNumber
                  ? undefined
                  : tx("لا يوجد رقم جوال صحيح للعميل", "No valid mobile for the customer")
              }
              onClick={() => send(reminder)}
              className="inline-flex h-11 items-center gap-2 rounded-[12px] bg-[#16a34a] px-4 text-[13px] font-bold text-white hover:bg-[#15803d] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <MessageCircle className="size-4" />
              {reminder.status === "sent"
                ? tx("أرسل مرة أخرى", "Send again")
                : tx("أرسل على واتساب", "Send on WhatsApp")}
            </button>
            <button
              type="button"
              disabled={busy === reminder.id}
              onClick={() => void mark(reminder.id, "done")}
              className={SECONDARY}
            >
              {tx("تم", "Done")}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

// --- Customers' cars -------------------------------------------------------------------------

function CarsTab() {
  const { tx } = useTx()
  const [search, setSearch] = useState("")
  const [items, setItems] = useState<Vehicle[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback((term: string) => {
    return autopartsService
      .vehicles(term.trim() || undefined)
      .then(setItems)
      .catch(() => setItems([]))
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => void load(search), search ? 300 : 0)
    return () => window.clearTimeout(timer)
  }, [search, load])

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
        <input
          className={cn(FIELD, "ps-9")}
          value={search}
          placeholder={tx(
            "ابحث برقم اللوحة أو جوال العميل أو اسمه",
            "Search by plate, mobile or name"
          )}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {items === null ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty
          title={
            search
              ? tx("لا توجد سيارة بهذا البحث", "No car matches")
              : tx("لا توجد سيارات بعد", "No cars yet")
          }
          hint={tx(
            "تُحفظ سيارة العميل هنا عند إضافتها على فاتورة من الكاشير.",
            "A customer's car is saved here once it is put on a sale at the cashier."
          )}
        />
      ) : (
        <div className={cn(PANEL, "divide-y divide-[#eef2f8]")}>
          {items.map((vehicle) => (
            <button
              key={vehicle.id}
              type="button"
              onClick={() => setOpenId(vehicle.id)}
              className="flex w-full flex-wrap items-center gap-3 p-4 text-start hover:bg-[#fafbfe]"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eff6ff] text-[#2563eb]">
                <CarFront className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-[14px] font-bold", HEADING)}>
                  {vehicleTitle(vehicle) || tx("سيارة", "Car")}
                </p>
                <p className={cn("text-[12.5px]", MUTED)}>
                  {[vehicle.customerName, vehicle.customerPhone].filter(Boolean).join(" · ") ||
                    tx("بلا بيانات عميل", "No customer details")}
                </p>
              </div>
              {vehicle.odometer !== null ? (
                <span className="text-[12.5px] font-semibold text-[#344054]">
                  {vehicle.odometer.toLocaleString("en-US")} {tx("كم", "km")}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
      {openId ? (
        <VehicleDialog
          id={openId}
          onClose={() => setOpenId(null)}
          onSaved={() => void load(search)}
        />
      ) : null}
    </div>
  )
}

function VehicleDialog({
  id,
  onClose,
  onSaved,
}: {
  id: string
  onClose: () => void
  onSaved: () => void
}) {
  const { tx, ar } = useTx()
  const [vehicle, setVehicle] = useState<(Vehicle & { visits: VehicleVisit[] }) | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void autopartsService
      .vehicle(id)
      .then(setVehicle)
      .catch(() => onClose())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const set = (patch: Partial<Vehicle>) =>
    setVehicle((current) => (current ? { ...current, ...patch } : current))

  async function save() {
    if (!vehicle) return
    setSaving(true)
    try {
      await autopartsService.saveVehicle(vehicle.id, {
        customerName: vehicle.customerName,
        customerPhone: vehicle.customerPhone,
        plate: vehicle.plate,
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        vin: vehicle.vin,
        notes: vehicle.notes,
      })
      toast.success(tx("حُفظت بيانات السيارة.", "Car saved."))
      onSaved()
      onClose()
    } catch {
      toast.error(tx("تعذر حفظ السيارة.", "Couldn't save the car."))
    } finally {
      setSaving(false)
    }
  }

  const date = (value: string) =>
    new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(new Date(value))

  return (
    <AppDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={vehicle ? vehicleTitle(vehicle) || tx("سيارة", "Car") : tx("سيارة", "Car")}
      contentClassName="max-w-[38rem]"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={SECONDARY} onClick={onClose}>
            {tx("إغلاق", "Close")}
          </button>
          <button type="button" className={PRIMARY} disabled={!vehicle || saving} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {tx("حفظ", "Save")}
          </button>
        </div>
      }
    >
      {vehicle ? (
        <div dir={ar ? "rtl" : "ltr"} className="flex flex-col gap-4 p-0.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={LABEL}>{tx("اسم العميل", "Customer")}</span>
              <input
                className={FIELD}
                value={vehicle.customerName ?? ""}
                onChange={(event) => set({ customerName: event.target.value || null })}
              />
            </label>
            <label className="block">
              <span className={LABEL}>{tx("الجوال", "Mobile")}</span>
              <input
                dir="ltr"
                inputMode="tel"
                className={cn(FIELD, "text-start")}
                value={vehicle.customerPhone ?? ""}
                onChange={(event) => set({ customerPhone: event.target.value || null })}
              />
            </label>
            <label className="block">
              <span className={LABEL}>{tx("رقم اللوحة", "Plate")}</span>
              <input
                className={FIELD}
                value={vehicle.plate ?? ""}
                onChange={(event) => set({ plate: event.target.value || null })}
              />
            </label>
            <label className="block">
              <span className={LABEL}>{tx("رقم الهيكل", "Chassis number (VIN)")}</span>
              <input
                dir="ltr"
                className={cn(FIELD, "text-start")}
                value={vehicle.vin ?? ""}
                onChange={(event) => set({ vin: event.target.value || null })}
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
            <div>
              <span className={LABEL}>{tx("الشركة", "Make")}</span>
              <SuggestInput
                value={vehicle.make ?? ""}
                onChange={(make) => set({ make: make || null })}
                entries={Object.keys(CAR_MAKES)}
              />
            </div>
            <div>
              <span className={LABEL}>{tx("الموديل", "Model")}</span>
              <SuggestInput
                value={vehicle.model ?? ""}
                onChange={(model) => set({ model: model || null })}
                entries={CAR_MAKES[(vehicle.make ?? "").trim()] ?? []}
              />
            </div>
            <label className="block">
              <span className={LABEL}>{tx("السنة", "Year")}</span>
              <input
                inputMode="numeric"
                className={FIELD}
                value={vehicle.year === null ? "" : String(vehicle.year)}
                onChange={(event) => set({ year: wholeNumber(event.target.value.slice(0, 4)) })}
              />
            </label>
          </div>
          <label className="block">
            <span className={LABEL}>{tx("ملاحظات", "Notes")}</span>
            <textarea
              className={cn(FIELD, "h-20 py-2")}
              value={vehicle.notes ?? ""}
              onChange={(event) => set({ notes: event.target.value || null })}
            />
          </label>

          <div>
            <p className={cn("mb-2 text-[13px] font-bold", HEADING)}>{tx("الزيارات", "Visits")}</p>
            {vehicle.visits.length === 0 ? (
              <p className={cn("text-[12.5px]", MUTED)}>{tx("لا توجد زيارات.", "No visits.")}</p>
            ) : (
              <div className="divide-y divide-[#eef2f8] rounded-[14px] border border-[#eef2f8]">
                {vehicle.visits.map((visit) => (
                  <div
                    key={visit.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[12.5px]"
                  >
                    <span className="font-semibold text-[#0b1738]">{date(visit.createdAt)}</span>
                    <span dir="ltr" className={MUTED}>
                      {visit.invoiceNumber ?? "—"}
                    </span>
                    <span className="text-[#344054]">
                      {visit.odometer !== null
                        ? `${visit.odometer.toLocaleString("en-US")} ${tx("كم", "km")}`
                        : "—"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <Loading />
      )}
    </AppDialog>
  )
}

// --- Parts -----------------------------------------------------------------------------------

function PartsTab({ canEdit }: { canEdit: boolean }) {
  const { tx } = useTx()
  const index = useAutoPartsIndex(true)
  const [products, setProducts] = useState<ProductRecord[] | null>(null)
  const [search, setSearch] = useState("")
  const [missingOnly, setMissingOnly] = useState(false)

  useEffect(() => {
    void autopartsService.reloadParts()
    void productListService
      .listProducts({ allBranches: true })
      .then((items) => setProducts(items.filter((product) => product.isNative)))
      .catch(() => setProducts([]))
  }, [])

  const shown = useMemo(() => {
    const term = search.trim()
    return (products ?? []).filter((product) => {
      const part = index?.get(product.id)
      if (missingOnly && part?.partNumber) return false
      if (!term) return true
      return (
        product.name.toLowerCase().includes(term.toLowerCase()) ||
        product.sku.toLowerCase().includes(term.toLowerCase()) ||
        partMatchesQuery(part, term)
      )
    })
  }, [products, index, search, missingOnly])

  if (products === null || index === null) return <Loading />

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
          <input
            className={cn(FIELD, "ps-9")}
            value={search}
            placeholder={tx(
              "ابحث بالاسم أو رقم القطعة أو الماركة أو الرف",
              "Search by name, part number, brand or shelf"
            )}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <button
          type="button"
          onClick={() => setMissingOnly((current) => !current)}
          className={CHIP(missingOnly)}
        >
          {tx("بلا رقم قطعة", "No part number")}
        </button>
      </div>
      {shown.length === 0 ? (
        <Empty
          title={tx("لا توجد منتجات", "No products")}
          hint={tx(
            "أضف منتجاتك من «المنتجات»، وستجد في صفحة كل منتج قسم «بيانات قطعة الغيار».",
            "Add your products under Products; each product's page has a Car part details section."
          )}
        />
      ) : (
        <div className={cn(PANEL, "overflow-x-auto")}>
          <table className="w-full min-w-[44rem] text-[13px]">
            <thead>
              <tr className="border-b border-[#eef2f8] text-[12px] text-[#6b7b96]">
                <th className="px-4 py-3 text-start font-semibold">{tx("المنتج", "Product")}</th>
                <th className="px-3 py-3 text-start font-semibold">
                  {tx("رقم القطعة", "Part number")}
                </th>
                <th className="px-3 py-3 text-start font-semibold">{tx("الماركة", "Brand")}</th>
                <th className="px-3 py-3 text-start font-semibold">{tx("الرف", "Shelf")}</th>
                <th className="px-3 py-3 text-start font-semibold">{tx("السيارات", "Cars")}</th>
                <th className="px-3 py-3 text-start font-semibold">{tx("المخزون", "Stock")}</th>
                <th className="px-3 py-3" />
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, 300).map((product) => {
                const part = index.get(product.id)
                const cars = part?.fitments ?? []
                return (
                  <tr key={product.id} className="border-b border-[#f3f6fb] last:border-0">
                    <td className="px-4 py-3">
                      <p className={cn("font-semibold", HEADING)}>{product.name}</p>
                      <p className={cn("text-[11.5px]", MUTED)}>
                        <bdi dir="ltr">{product.sku || "—"}</bdi>
                      </p>
                    </td>
                    <td className="px-3 py-3 font-semibold text-[#0b1738]">
                      <bdi dir="ltr">{part?.partNumber ?? "—"}</bdi>
                      {part && part.altNumbers.length > 0 ? (
                        <bdi dir="ltr" className={cn("ms-1 text-[11.5px] font-normal", MUTED)}>
                          +{part.altNumbers.length}
                        </bdi>
                      ) : null}
                    </td>
                    <td className="px-3 py-3">{part?.brand ?? "—"}</td>
                    <td className="px-3 py-3">{part?.shelf ?? "—"}</td>
                    <td className="px-3 py-3">
                      {cars.length === 0
                        ? "—"
                        : [cars[0].make, cars[0].model].filter(Boolean).join(" ")}
                      {cars.length > 1 ? (
                        <bdi dir="ltr" className={cn("ms-1 text-[11.5px]", MUTED)}>
                          +{cars.length - 1}
                        </bdi>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 font-semibold">{product.availableStock}</td>
                    <td className="px-3 py-3 text-end">
                      {canEdit ? (
                        <Link
                          href={`${ROUTES.productsAdd}?id=${encodeURIComponent(product.id)}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#e1e7f0] px-3 text-[12.5px] font-semibold text-[#0b1738] hover:bg-[#f7f9fc]"
                        >
                          <Pencil className="size-3.5" />
                          {tx("تعديل", "Edit")}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {shown.length > 300 ? (
            <p className={cn("px-4 py-3 text-[12px]", MUTED)}>
              {tx(
                `يظهر أول 300 من ${shown.length}. استخدم البحث للوصول إلى الباقي.`,
                `Showing the first 300 of ${shown.length}. Search to reach the rest.`
              )}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}

// --- Settings --------------------------------------------------------------------------------

function SettingsTab({ canManage }: { canManage: boolean }) {
  const { tx } = useTx()
  const [settings, setSettings] = useState<AutoPartsSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void autopartsService
      .settings()
      .then(setSettings)
      .catch(() => undefined)
  }, [])

  async function save() {
    if (!settings) return
    setSaving(true)
    try {
      setSettings(
        await autopartsService.saveSettings({
          oilIntervalKm: Math.min(Math.max(settings.oilIntervalKm, 500), 50000),
          oilIntervalMonths: Math.min(Math.max(settings.oilIntervalMonths, 1), 36),
          reminderText: settings.reminderText?.trim() || null,
        })
      )
      toast.success(tx("حُفظت الإعدادات.", "Settings saved."))
    } catch {
      toast.error(tx("تعذر حفظ الإعدادات.", "Couldn't save the settings."))
    } finally {
      setSaving(false)
    }
  }

  if (!settings) return <Loading />

  return (
    <div className={cn(PANEL, "flex max-w-2xl flex-col gap-4 p-5")}>
      <div>
        <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
          {tx("موعد تغيير الزيت القادم", "Next oil change")}
        </h2>
        <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
          {tx(
            "ما يقترحه الكاشير عند تفعيل التذكير، ويمكن تغييره لكل سيارة.",
            "What the cashier suggests when the reminder is switched on; it can be changed per car."
          )}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>{tx("بعد كم كيلومتر", "After how many km")}</span>
          <input
            inputMode="numeric"
            className={FIELD}
            disabled={!canManage}
            value={String(settings.oilIntervalKm || "")}
            onChange={(event) =>
              setSettings({ ...settings, oilIntervalKm: wholeNumber(event.target.value) ?? 0 })
            }
          />
        </label>
        <label className="block">
          <span className={LABEL}>{tx("بعد كم شهر", "After how many months")}</span>
          <input
            inputMode="numeric"
            className={FIELD}
            disabled={!canManage}
            value={String(settings.oilIntervalMonths || "")}
            onChange={(event) =>
              setSettings({ ...settings, oilIntervalMonths: wholeNumber(event.target.value) ?? 0 })
            }
          />
        </label>
      </div>
      <label className="block">
        <span className={LABEL}>{tx("نص رسالة التذكير", "Reminder message")}</span>
        <textarea
          className={cn(FIELD, "h-36 py-2 leading-6")}
          disabled={!canManage}
          value={settings.reminderText ?? ""}
          placeholder={settings.defaultReminderText}
          onChange={(event) => setSettings({ ...settings, reminderText: event.target.value })}
        />
        <span className={cn("mt-1.5 block text-[11.5px] leading-5", MUTED)}>
          {tx(
            `اتركه فارغًا لاستخدام نص مدار. يمكنك استخدام: ${(settings.placeholders ?? []).join(" ")}`,
            `Leave empty for Madar's wording. You can use: ${(settings.placeholders ?? []).join(" ")}`
          )}
        </span>
      </label>
      {canManage ? (
        <div>
          <button type="button" className={PRIMARY} disabled={saving} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {tx("حفظ", "Save")}
          </button>
        </div>
      ) : null}
    </div>
  )
}
