"use client"

import { useState } from "react"

import { latinDigits } from "../services/phone"

// A whole number typed freely: the field holds what was typed while it is being typed (so "14"
// can be cleared and "30" written in its place), and settles inside its limits when left. The
// number goes out as soon as what is typed is a number inside the limits.
export function NumberField({
  value,
  min,
  max,
  onChange,
  ...rest
}: {
  value: number
  min: number
  max: number
  onChange: (next: number) => void
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max" | "onChange">) {
  const [typed, setTyped] = useState(String(value))
  // The number changed from outside (a saved value arriving): the field shows it.
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (Number(typed) !== value) setTyped(String(value))
  }
  const within = (raw: string) => Math.min(max, Math.max(min, Math.round(Number(raw) || min)))
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      dir="ltr"
      value={typed}
      onChange={(event) => {
        const raw = latinDigits(event.target.value).replace(/[^\d]/g, "")
        setTyped(raw)
        const number = Number(raw)
        if (raw !== "" && number >= min && number <= max) onChange(number)
      }}
      onBlur={() => {
        const settled = within(typed)
        setTyped(String(settled))
        if (settled !== value) onChange(settled)
      }}
    />
  )
}
