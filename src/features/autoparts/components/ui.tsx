"use client"

import { useState } from "react"
import { useLocale } from "next-intl"

import { cn } from "@/lib/utils"

import { type Locale } from "@/i18n/locales"

// The auto parts screens' look: the same panels and fields as the other add-ons' pages.
export const PANEL =
  "rounded-[18px] border border-[#e4e9f2] bg-white shadow-[0_1px_3px_rgba(11,23,56,0.05)]"
export const HEADING = "text-[#0b1738]"
export const MUTED = "text-[#6b7b96]"
export const FIELD =
  "h-11 w-full rounded-[12px] border border-[#e1e7f0] bg-white px-3 text-[13px] text-[#0b1738] outline-none transition placeholder:text-[#a3b0c6] focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 disabled:bg-[#f7f9fc]"
export const LABEL = "mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
export const PRIMARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] bg-[#2563eb] px-5 text-[13.5px] font-bold text-white transition hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-60"
export const SECONDARY =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[#e1e7f0] bg-white px-4 text-[13px] font-semibold text-[#0b1738] transition hover:bg-[#f7f9fc] disabled:cursor-not-allowed disabled:opacity-60"
export const CHIP = (active: boolean) =>
  cn(
    "inline-flex h-10 items-center rounded-full border px-4 text-[13px] font-semibold transition-colors",
    active ? "border-[#2563eb] bg-[#2563eb] text-white" : "border-[#e1e7f0] bg-white text-[#0b1738]"
  )

// Arabic and English side by side, picked by the reader's language.
export function useTx() {
  const ar = (useLocale() as Locale) === "ar"
  return { ar, tx: (arabic: string, english: string) => (ar ? arabic : english) }
}

// Digits only, as a whole number (Arabic digits too); null when empty.
export function wholeNumber(value: string): number | null {
  const digits = value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[^\d]/g, "")
  return digits ? Number(digits) : null
}

// A text box with a list under it to pick from: any other value can still be typed.
export function SuggestInput({
  value,
  onChange,
  entries,
  placeholder,
  className,
  disabled,
  ariaLabel,
}: {
  value: string
  onChange: (next: string) => void
  entries: string[]
  placeholder?: string
  className?: string
  disabled?: boolean
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const term = value.trim().toLowerCase()
  // Everything when what is typed is already one of the entries (it was just picked).
  const exact = entries.some((entry) => entry.toLowerCase() === term)
  const shown = entries.filter((entry) => !term || exact || entry.toLowerCase().includes(term))
  return (
    <div className="relative">
      <input
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => {
          onChange(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false)
        }}
        autoComplete="off"
        placeholder={placeholder}
        className={cn(FIELD, className)}
      />
      {open && shown.length > 0 ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-[12px] border border-[#e1e7f0] bg-white py-1 shadow-lg">
          {shown.map((entry) => (
            <button
              key={entry}
              type="button"
              // Before the box loses focus, so the pick is not lost with the list.
              onMouseDown={(event) => {
                event.preventDefault()
                onChange(entry)
                setOpen(false)
              }}
              className="block w-full px-3 py-2 text-start text-[13px] text-[#0b1738] hover:bg-[#f4f7fc]"
            >
              {entry}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
