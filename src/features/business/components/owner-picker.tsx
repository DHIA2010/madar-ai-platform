"use client"

import { useState } from "react"

import { AppInput } from "@/components/app"

import { BizSelect } from "./biz-dialog"

// Who a lead is assigned to: one of the names already in use, a new name, or nobody.

const NOBODY = "__nobody__"
const NEW = "__new__"

export function OwnerPicker({
  value,
  names,
  disabled = false,
  onChange,
}: {
  value: string | null
  names: string[]
  disabled?: boolean
  onChange: (next: string | null) => void
}) {
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState("")
  const known = value && !names.includes(value) ? [value, ...names] : names

  function commit() {
    const name = typed.trim()
    setTyping(false)
    setTyped("")
    if (name && name !== value) onChange(name)
  }

  if (typing) {
    return (
      <AppInput
        autoFocus
        placeholder="اكتب اسم المندوب ثم اضغط Enter"
        value={typed}
        maxLength={120}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commit()
          }
          if (event.key === "Escape") {
            setTyping(false)
            setTyped("")
          }
        }}
      />
    )
  }
  return (
    <div className={disabled ? "pointer-events-none opacity-60" : undefined}>
      <BizSelect
        value={value ?? NOBODY}
        ariaLabel="المندوب المسؤول"
        onChange={(next) => {
          if (next === NEW) setTyping(true)
          else onChange(next === NOBODY ? null : next)
        }}
        options={[
          { value: NOBODY, label: "غير مُسنَد" },
          ...known.map((name) => ({ value: name, label: name })),
          { value: NEW, label: "+ مندوب جديد" },
        ]}
      />
    </div>
  )
}
