"use client"

import { useMemo, useState } from "react"
import { Plus, X } from "lucide-react"

import { cn } from "@/lib/utils"

import { CAR_MAKES } from "../car-makes"
import {
  carsInIndex,
  numberKey,
  type PartDetails,
  type PartFitment,
  type PartInput,
  type PartQuality,
} from "../services/autoparts.service"
import { CHIP, FIELD, LABEL, MUTED, SuggestInput, useTx, wholeNumber } from "./ui"

const QUALITIES: Array<{ value: PartQuality; ar: string; en: string }> = [
  { value: "original", ar: "أصلي (وكالة)", en: "Original" },
  { value: "commercial", ar: "تجاري", en: "Aftermarket" },
  { value: "used", ar: "مستعمل", en: "Used" },
]

// What a car part carries beside the product, on the product's own form: its number and the
// other numbers it is known by, its maker and kind, its shelf, its warranty and the cars it
// fits. `index` (every part's details) only feeds the suggestions with the shop's own names.
export function AutoPartFields({
  value,
  onChange,
  index,
  disabled = false,
}: {
  value: PartInput
  onChange: (next: PartInput) => void
  index?: Map<string, PartDetails> | null
  disabled?: boolean
}) {
  const { tx } = useTx()
  const [altDraft, setAltDraft] = useState("")
  const set = (patch: Partial<PartInput>) => onChange({ ...value, ...patch })

  // The shop's own makes and models first, then the common ones.
  const cars = useMemo(() => {
    const merged = new Map<string, string[]>(carsInIndex(index ?? null))
    for (const [make, models] of Object.entries(CAR_MAKES)) {
      const known = merged.get(make) ?? []
      merged.set(make, [...known, ...models.filter((model) => !known.includes(model))])
    }
    return merged
  }, [index])
  const makes = useMemo(() => [...cars.keys()], [cars])
  const brands = useMemo(() => {
    const names = new Set<string>()
    for (const part of index?.values() ?? []) if (part.brand) names.add(part.brand)
    return [...names].sort((a, b) => a.localeCompare(b, "ar"))
  }, [index])

  function addAlt() {
    const number = altDraft.trim()
    const key = numberKey(number)
    setAltDraft("")
    if (!key) return
    const taken = [value.partNumber ?? "", ...value.altNumbers].some(
      (entry) => numberKey(entry) === key
    )
    if (!taken) set({ altNumbers: [...value.altNumbers, number] })
  }

  const setFitment = (at: number, patch: Partial<PartFitment>) =>
    set({
      fitments: value.fitments.map((fitment, position) =>
        position === at ? { ...fitment, ...patch } : fitment
      ),
    })

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>{tx("رقم القطعة", "Part number")}</span>
          <input
            dir="ltr"
            className={cn(FIELD, "text-start")}
            disabled={disabled}
            value={value.partNumber ?? ""}
            placeholder="04465-33450"
            onChange={(event) => set({ partNumber: event.target.value || null })}
          />
        </label>
        <div>
          <span className={LABEL}>{tx("الماركة", "Brand")}</span>
          <SuggestInput
            value={value.brand ?? ""}
            onChange={(next) => set({ brand: next || null })}
            entries={brands}
            disabled={disabled}
            placeholder={tx("مثال: تويوتا، دينسو، بوش", "e.g. Toyota, Denso, Bosch")}
          />
        </div>
      </div>

      <div>
        <span className={LABEL}>
          {tx("أرقام بديلة لنفس القطعة", "Other numbers of the same part")}
        </span>
        <div className="flex gap-2">
          <input
            dir="ltr"
            className={cn(FIELD, "text-start")}
            disabled={disabled}
            value={altDraft}
            placeholder={tx("اكتب الرقم ثم اضغط إضافة", "Type a number, then Add")}
            onChange={(event) => setAltDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              addAlt()
            }}
            onBlur={addAlt}
          />
          <button
            type="button"
            disabled={disabled || !altDraft.trim()}
            onClick={addAlt}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[12px] border border-[#e1e7f0] bg-white px-4 text-[13px] font-semibold text-[#0b1738] hover:bg-[#f7f9fc] disabled:opacity-50"
          >
            <Plus className="size-4" />
            {tx("إضافة", "Add")}
          </button>
        </div>
        {value.altNumbers.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {value.altNumbers.map((number) => (
              <span
                key={number}
                dir="ltr"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#f1f5f9] ps-3 pe-1.5 text-[12.5px] font-semibold text-[#0b1738]"
              >
                {number}
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={tx("حذف الرقم", "Remove the number")}
                  onClick={() =>
                    set({ altNumbers: value.altNumbers.filter((entry) => entry !== number) })
                  }
                  className="rounded-full p-1 text-[#6b7b96] hover:bg-black/10"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <p className={cn("mt-1.5 text-[11.5px]", MUTED)}>
          {tx(
            "الكاشير يجد القطعة بأي رقم منها، مع الشرطات أو بدونها.",
            "The cashier finds the part by any of them, with or without dashes."
          )}
        </p>
      </div>

      <div>
        <span className={LABEL}>{tx("النوع", "Kind")}</span>
        <div className="flex flex-wrap gap-2">
          {QUALITIES.map((quality) => (
            <button
              key={quality.value}
              type="button"
              disabled={disabled}
              onClick={() =>
                set({ quality: value.quality === quality.value ? null : quality.value })
              }
              className={CHIP(value.quality === quality.value)}
            >
              {tx(quality.ar, quality.en)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>{tx("موقع الرف", "Shelf")}</span>
          <input
            className={FIELD}
            disabled={disabled}
            value={value.shelf ?? ""}
            placeholder={tx("مثال: A-12", "e.g. A-12")}
            onChange={(event) => set({ shelf: event.target.value || null })}
          />
        </label>
        <label className="block">
          <span className={LABEL}>{tx("الضمان (بالأيام)", "Warranty (days)")}</span>
          <input
            inputMode="numeric"
            className={FIELD}
            disabled={disabled}
            value={value.warrantyDays === null ? "" : String(value.warrantyDays)}
            placeholder={tx("اتركه فارغًا إن لم يكن هناك ضمان", "Leave empty for none")}
            onChange={(event) => {
              const days = wholeNumber(event.target.value)
              set({ warrantyDays: days === null ? null : Math.min(days, 3650) })
            }}
          />
        </label>
      </div>

      <div>
        <span className={LABEL}>{tx("السيارات المناسبة", "Cars it fits")}</span>
        {value.fitments.length === 0 ? (
          <p className={cn("text-[12px]", MUTED)}>
            {tx(
              "أضف السيارات التي تركب عليها القطعة ليجدها الكاشير عند البحث بالسيارة. الزيوت وما يناسب كل السيارات تُترك بلا سيارات.",
              "Add the cars this part fits so the cashier finds it when searching by car. Leave oils and parts for every car without any."
            )}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {value.fitments.map((fitment, position) => (
              <div
                key={position}
                className="grid grid-cols-2 items-center gap-2 rounded-[14px] border border-[#eef2f8] bg-[#fafbfe] p-2 sm:grid-cols-[1fr_1fr_5.5rem_5.5rem_2.5rem]"
              >
                <SuggestInput
                  value={fitment.make}
                  onChange={(make) => setFitment(position, { make })}
                  entries={makes}
                  disabled={disabled}
                  placeholder={tx("الشركة", "Make")}
                  ariaLabel={tx("الشركة", "Make")}
                />
                <SuggestInput
                  value={fitment.model}
                  onChange={(model) => setFitment(position, { model })}
                  entries={cars.get(fitment.make.trim()) ?? []}
                  disabled={disabled}
                  placeholder={tx("الموديل (كل الموديلات)", "Model (all)")}
                  ariaLabel={tx("الموديل", "Model")}
                />
                <input
                  inputMode="numeric"
                  className={FIELD}
                  disabled={disabled}
                  aria-label={tx("من سنة", "From year")}
                  placeholder={tx("من سنة", "From")}
                  value={fitment.yearFrom === null ? "" : String(fitment.yearFrom)}
                  onChange={(event) =>
                    setFitment(position, { yearFrom: yearOf(event.target.value) })
                  }
                />
                <input
                  inputMode="numeric"
                  className={FIELD}
                  disabled={disabled}
                  aria-label={tx("إلى سنة", "To year")}
                  placeholder={tx("إلى سنة", "To")}
                  value={fitment.yearTo === null ? "" : String(fitment.yearTo)}
                  onChange={(event) => setFitment(position, { yearTo: yearOf(event.target.value) })}
                />
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={tx("حذف السيارة", "Remove the car")}
                  onClick={() =>
                    set({ fitments: value.fitments.filter((_, at) => at !== position) })
                  }
                  className="col-span-2 flex h-11 items-center justify-center rounded-[12px] text-[#b42318] hover:bg-[#fef3f2] sm:col-span-1"
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </div>
        )}
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            set({
              fitments: [...value.fitments, { make: "", model: "", yearFrom: null, yearTo: null }],
            })
          }
          className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-dashed border-[#c7d9ff] bg-[#f5f9ff] px-4 text-[13px] font-semibold text-[#2563eb] hover:bg-[#eaf2ff] disabled:opacity-50"
        >
          <Plus className="size-4" />
          {tx("إضافة سيارة", "Add a car")}
        </button>
      </div>
    </div>
  )
}

// A year being typed: kept as typed (four digits at most); the server checks its range.
function yearOf(value: string): number | null {
  const year = wholeNumber(value.slice(0, 4))
  return year === null ? null : year
}

// The details as they are saved: rows with no make dropped, years out of range left out.
export function cleanPart(value: PartInput): PartInput {
  const year = (entry: number | null) =>
    entry !== null && entry >= 1950 && entry <= 2100 ? entry : null
  return {
    ...value,
    fitments: value.fitments
      .filter((fitment) => fitment.make.trim())
      .map((fitment) => ({
        make: fitment.make.trim(),
        model: fitment.model.trim(),
        yearFrom: year(fitment.yearFrom),
        yearTo: year(fitment.yearTo),
      })),
  }
}

// Whether anything at all was filled in (an untouched section saves nothing for a new product).
export function partHasContent(value: PartInput): boolean {
  return Boolean(
    value.partNumber?.trim() ||
    value.altNumbers.length > 0 ||
    value.brand?.trim() ||
    value.quality ||
    value.shelf?.trim() ||
    value.warrantyDays !== null ||
    value.fitments.some((fitment) => fitment.make.trim())
  )
}
