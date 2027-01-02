"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { CarFront, Droplets, Search, X } from "lucide-react"

import { cn } from "@/lib/utils"

import { AppDateField, AppDialog, AppSwitch } from "@/components/app"

import { CAR_MAKES } from "../car-makes"
import {
  autopartsService,
  type AutoPartsSettings,
  type CarFilter,
  carsInIndex,
  type PartDetails,
  type Vehicle,
  vehicleTitle,
  type VisitInput,
} from "../services/autoparts.service"
import { FIELD, LABEL, MUTED, PRIMARY, SECONDARY, SuggestInput, useTx, wholeNumber } from "./ui"

// The customer's car on the sale being rung up: written on the invoice, saved with the visit
// once the sale is paid, with the next oil change to remind of.
export interface SaleVehicle {
  vehicleId: string | null
  plate: string
  make: string
  model: string
  year: number | null
  odometer: number | null
  oilReminder: { dueDate: string | null; dueOdometer: number | null } | null
}

// The line the invoice carries about the car.
export function saleVehicleNote(vehicle: SaleVehicle, ar: boolean): string {
  const title = vehicleTitle(vehicle)
  const odometer =
    vehicle.odometer !== null
      ? ar
        ? `العداد: ${vehicle.odometer.toLocaleString("en-US")} كم`
        : `Odometer: ${vehicle.odometer.toLocaleString("en-US")} km`
      : null
  const car = title ? (ar ? `السيارة: ${title}` : `Car: ${title}`) : null
  return [car, odometer].filter(Boolean).join(" | ")
}

// What is saved once the sale is paid (its invoice number, the customer as the sale has them).
export function saleVehicleVisit(
  vehicle: SaleVehicle,
  sale: { invoiceNumber: string | null; customerName: string | null; customerPhone: string | null }
): VisitInput {
  return {
    vehicleId: vehicle.vehicleId,
    vehicle: {
      plate: vehicle.plate || null,
      make: vehicle.make || null,
      model: vehicle.model || null,
      year: vehicle.year,
      // Only what the sale knows: a car already on file keeps its owner otherwise.
      ...(sale.customerName ? { customerName: sale.customerName } : {}),
      ...(sale.customerPhone ? { customerPhone: sale.customerPhone } : {}),
    },
    invoiceNumber: sale.invoiceNumber,
    odometer: vehicle.odometer,
    oilReminder: vehicle.oilReminder,
  }
}

const EMPTY_VEHICLE: SaleVehicle = {
  vehicleId: null,
  plate: "",
  make: "",
  model: "",
  year: null,
  odometer: null,
  oilReminder: null,
}

function dateAfterMonths(months: number): string {
  const date = new Date()
  date.setMonth(date.getMonth() + months)
  return [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-")
}

// The cashier's row for a parts shop, under the search box: show only the parts that fit a car,
// and put the customer's car on the sale.
export function CashierAutoPartsBar({
  index,
  car,
  onCarChange,
  vehicle,
  onVehicleChange,
}: {
  index: Map<string, PartDetails> | null
  car: CarFilter | null
  onCarChange: (next: CarFilter | null) => void
  vehicle: SaleVehicle | null
  onVehicleChange: (next: SaleVehicle | null) => void
}) {
  const { tx } = useTx()
  const [dialogOpen, setDialogOpen] = useState(false)
  const cars = useMemo(() => carsInIndex(index), [index])
  const makes = useMemo(() => [...cars.keys()], [cars])
  const current = car ?? { make: "", model: "", year: null }
  const change = (patch: Partial<CarFilter>) => {
    const next = { ...current, ...patch }
    onCarChange(next.make.trim() || next.model.trim() || next.year !== null ? next : null)
  }
  const models =
    [...cars.entries()].find(
      ([make]) => make.toLowerCase() === current.make.trim().toLowerCase()
    )?.[1] ?? []
  const vehicleLabel = vehicle ? vehicleTitle(vehicle) : ""

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-[#e8edf3] bg-white p-2.5">
      <span className="flex items-center gap-1.5 text-[12px] font-bold text-[#0b1738]">
        <Search className="size-3.5 text-[#2563eb]" />
        {tx("قطع تناسب", "Parts for")}
      </span>
      <div className="w-32">
        <SuggestInput
          value={current.make}
          onChange={(make) => change({ make, model: "" })}
          entries={makes}
          placeholder={tx("الشركة", "Make")}
          ariaLabel={tx("الشركة", "Make")}
          className="h-10"
        />
      </div>
      <div className="w-32">
        <SuggestInput
          value={current.model}
          onChange={(model) => change({ model })}
          entries={models}
          placeholder={tx("الموديل", "Model")}
          ariaLabel={tx("الموديل", "Model")}
          className="h-10"
        />
      </div>
      <input
        inputMode="numeric"
        aria-label={tx("سنة الصنع", "Year")}
        placeholder={tx("السنة", "Year")}
        className={cn(FIELD, "h-10 w-20")}
        value={current.year === null ? "" : String(current.year)}
        onChange={(event) => change({ year: wholeNumber(event.target.value.slice(0, 4)) })}
      />
      {car ? (
        <button
          type="button"
          onClick={() => onCarChange(null)}
          className="inline-flex h-10 items-center gap-1 rounded-[10px] px-2.5 text-[12px] font-semibold text-[#b42318] hover:bg-[#fef3f2]"
        >
          <X className="size-3.5" />
          {tx("كل المنتجات", "All products")}
        </button>
      ) : null}

      <button
        type="button"
        onClick={() => setDialogOpen(true)}
        className={cn(
          "ms-auto inline-flex h-10 max-w-full items-center gap-1.5 rounded-[10px] border px-3 text-[12.5px] font-bold",
          vehicle
            ? "border-[#2563eb] bg-[#eff6ff] text-[#2563eb]"
            : "border-[#e8edf3] text-[#0b1738] hover:bg-[#f7f9fc]"
        )}
      >
        <CarFront className="size-4 shrink-0" />
        <span className="truncate">
          {vehicle
            ? vehicleLabel || tx("سيارة العميل", "Customer's car")
            : tx("سيارة العميل", "Customer's car")}
        </span>
        {vehicle?.oilReminder ? <Droplets className="size-3.5 shrink-0" /> : null}
      </button>

      {dialogOpen ? (
        <SaleVehicleDialog
          initial={vehicle ?? { ...EMPTY_VEHICLE, ...carAsVehicle(car) }}
          hasVehicle={vehicle !== null}
          makes={[...new Set([...makes, ...Object.keys(CAR_MAKES)])]}
          modelsOf={(make) => [
            ...new Set([...(cars.get(make.trim()) ?? []), ...(CAR_MAKES[make.trim()] ?? [])]),
          ]}
          onClose={() => setDialogOpen(false)}
          onSave={(next) => {
            onVehicleChange(next)
            setDialogOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}

// The car being searched for is most likely the customer's: it starts the dialog.
const carAsVehicle = (car: CarFilter | null): Partial<SaleVehicle> =>
  car ? { make: car.make, model: car.model, year: car.year } : {}

function SaleVehicleDialog({
  initial,
  hasVehicle,
  makes,
  modelsOf,
  onClose,
  onSave,
}: {
  initial: SaleVehicle
  hasVehicle: boolean
  makes: string[]
  modelsOf: (make: string) => string[]
  onClose: () => void
  onSave: (next: SaleVehicle | null) => void
}) {
  const { tx } = useTx()
  const [draft, setDraft] = useState<SaleVehicle>(initial)
  const [settings, setSettings] = useState<AutoPartsSettings | null>(null)
  const [known, setKnown] = useState<Vehicle[]>([])
  const set = (patch: Partial<SaleVehicle>) => setDraft((current) => ({ ...current, ...patch }))

  useEffect(() => {
    void autopartsService
      .settings()
      .then(setSettings)
      .catch(() => setSettings(null))
  }, [])

  // Cars already on file whose plate holds what is typed: picking one fills the rest.
  const lookup = useRef(0)
  useEffect(() => {
    const plate = draft.plate.trim()
    if (plate.length < 2 || draft.vehicleId) return
    const turn = ++lookup.current
    const timer = window.setTimeout(() => {
      void autopartsService
        .vehicles(plate)
        .then((items) => {
          if (turn === lookup.current) setKnown(items.slice(0, 5))
        })
        .catch(() => undefined)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [draft.plate, draft.vehicleId])

  // Nothing to offer once a car is picked or the plate is too short to look up.
  const offered = draft.plate.trim().length < 2 || draft.vehicleId ? [] : known

  const intervalKm = settings?.oilIntervalKm ?? 5000
  const intervalMonths = settings?.oilIntervalMonths ?? 3
  const remind = draft.oilReminder !== null
  function toggleReminder(on: boolean) {
    set({
      oilReminder: on
        ? {
            dueDate: dateAfterMonths(intervalMonths),
            dueOdometer: draft.odometer !== null ? draft.odometer + intervalKm : null,
          }
        : null,
    })
  }

  const filled = Boolean(draft.plate.trim() || draft.make.trim() || draft.model.trim())

  return (
    <AppDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={tx("سيارة العميل", "Customer's car")}
      description={tx(
        "تُكتب على الفاتورة وتُحفظ في سجل السيارات بعد الدفع.",
        "Written on the invoice and saved to the cars' record once paid."
      )}
      contentClassName="max-w-[34rem]"
      footer={
        <div className="flex w-full flex-wrap justify-between gap-2">
          {hasVehicle ? (
            <button type="button" className={SECONDARY} onClick={() => onSave(null)}>
              {tx("إزالة السيارة", "Remove the car")}
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className={SECONDARY} onClick={onClose}>
              {tx("رجوع", "Back")}
            </button>
            <button
              type="button"
              className={PRIMARY}
              disabled={!filled}
              onClick={() =>
                onSave({
                  ...draft,
                  plate: draft.plate.trim(),
                  make: draft.make.trim(),
                  model: draft.model.trim(),
                })
              }
            >
              {tx("حفظ", "Save")}
            </button>
          </div>
        </div>
      }
    >
      <div dir={tx("rtl", "ltr")} className="flex flex-col gap-4 p-0.5">
        <div>
          <span className={LABEL}>{tx("رقم اللوحة", "Plate")}</span>
          <input
            autoFocus
            className={FIELD}
            value={draft.plate}
            placeholder={tx("مثال: أ ب ج 1234", "e.g. ABC 1234")}
            onChange={(event) => set({ plate: event.target.value, vehicleId: null })}
          />
          {offered.length > 0 ? (
            <div className="mt-2 flex flex-col gap-1.5">
              <p className={cn("text-[11.5px]", MUTED)}>
                {tx("سيارات مسجلة عندك، اختر إن كانت إحداها:", "Cars on file. Pick one if it is:")}
              </p>
              {offered.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() =>
                    set({
                      vehicleId: entry.id,
                      plate: entry.plate ?? draft.plate,
                      make: entry.make ?? "",
                      model: entry.model ?? "",
                      year: entry.year,
                    })
                  }
                  className="flex items-center justify-between gap-3 rounded-[12px] border border-[#e1e7f0] px-3 py-2 text-start text-[12.5px] hover:bg-[#f4f7fc]"
                >
                  <span className="font-semibold text-[#0b1738]">{vehicleTitle(entry)}</span>
                  <span className={MUTED}>
                    {[
                      entry.customerName,
                      entry.odometer !== null
                        ? `${entry.odometer.toLocaleString("en-US")} ${tx("كم", "km")}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
          <div>
            <span className={LABEL}>{tx("الشركة", "Make")}</span>
            <SuggestInput
              value={draft.make}
              onChange={(make) => set({ make })}
              entries={makes}
              placeholder={tx("تويوتا", "Toyota")}
            />
          </div>
          <div>
            <span className={LABEL}>{tx("الموديل", "Model")}</span>
            <SuggestInput
              value={draft.model}
              onChange={(model) => set({ model })}
              entries={modelsOf(draft.make)}
              placeholder={tx("كامري", "Camry")}
            />
          </div>
          <label className="block">
            <span className={LABEL}>{tx("السنة", "Year")}</span>
            <input
              inputMode="numeric"
              className={FIELD}
              value={draft.year === null ? "" : String(draft.year)}
              onChange={(event) => set({ year: wholeNumber(event.target.value.slice(0, 4)) })}
            />
          </label>
        </div>

        <label className="block">
          <span className={LABEL}>{tx("قراءة العداد (كم)", "Odometer (km)")}</span>
          <input
            inputMode="numeric"
            className={FIELD}
            value={draft.odometer === null ? "" : String(draft.odometer)}
            onChange={(event) => {
              const odometer = wholeNumber(event.target.value.slice(0, 7))
              set({
                odometer,
                // The next change follows the reading while the reminder is on.
                oilReminder: draft.oilReminder
                  ? {
                      ...draft.oilReminder,
                      dueOdometer: odometer !== null ? odometer + intervalKm : null,
                    }
                  : null,
              })
            }}
          />
        </label>

        <div className="rounded-[14px] border border-[#eef2f8] bg-[#fafbfe] p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#0b1738]">
                <Droplets className="size-4 text-[#2563eb]" />
                {tx("تذكير بتغيير الزيت القادم", "Remind of the next oil change")}
              </p>
              <p className={cn("mt-0.5 text-[11.5px]", MUTED)}>
                {tx(
                  "يظهر في «تذكيرات الزيت» لترسله للعميل على واتساب عند الموعد.",
                  "It shows under Oil reminders, to send the customer on WhatsApp when due."
                )}
              </p>
            </div>
            <AppSwitch checked={remind} onCheckedChange={toggleReminder} />
          </div>
          {draft.oilReminder ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <span className={LABEL}>{tx("في تاريخ", "On")}</span>
                <AppDateField
                  value={draft.oilReminder.dueDate ?? ""}
                  onChange={(dueDate) =>
                    set({
                      oilReminder: {
                        dueOdometer: draft.oilReminder?.dueOdometer ?? null,
                        dueDate: dueDate || null,
                      },
                    })
                  }
                  ariaLabel={tx("تاريخ التذكير", "Reminder date")}
                  triggerClassName="h-11 w-full rounded-[12px]"
                />
              </div>
              <label className="block">
                <span className={LABEL}>{tx("أو عند العداد (كم)", "Or at (km)")}</span>
                <input
                  inputMode="numeric"
                  className={FIELD}
                  value={
                    draft.oilReminder.dueOdometer === null
                      ? ""
                      : String(draft.oilReminder.dueOdometer)
                  }
                  onChange={(event) =>
                    set({
                      oilReminder: {
                        dueDate: draft.oilReminder?.dueDate ?? null,
                        dueOdometer: wholeNumber(event.target.value.slice(0, 7)),
                      },
                    })
                  }
                />
              </label>
            </div>
          ) : null}
        </div>
      </div>
    </AppDialog>
  )
}
