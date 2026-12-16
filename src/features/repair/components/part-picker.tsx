"use client"

import { useMemo, useState } from "react"
import { Package, Plus, Search, X } from "lucide-react"

import { cn } from "@/lib/utils"

import type { RepairSavedPart } from "../services/repair.service"
import { FIELD, HEADING, MUTED, useTx } from "./shell"

// A product in stock that can go on a ticket as a spare part; `price` already includes VAT.
export type PartProduct = { id: string; name: string; price: number; stock: number }

export type PickedPart =
  | { kind: "product"; product: PartProduct }
  | { kind: "saved"; part: RepairSavedPart }
  | { kind: "new"; name: string }

// One box to find a spare part: the business's products in stock and its own saved parts (with
// their price), or a new part by the name typed -- which is then saved for next time. A saved
// part can be dropped from the list right here.
export function PartPicker({
  text,
  onText,
  products,
  savedParts,
  onPick,
  onForget,
}: {
  text: string
  onText: (text: string) => void
  products: PartProduct[]
  savedParts: RepairSavedPart[]
  onPick: (picked: PickedPart) => void
  onForget: (part: RepairSavedPart) => void
}) {
  const { tx, money } = useTx()
  const [open, setOpen] = useState(false)
  const term = text.trim().toLowerCase()

  const matches = useMemo(() => {
    const has = (name: string) => !term || name.toLowerCase().includes(term)
    return {
      products: products.filter((product) => has(product.name)).slice(0, 6),
      saved: savedParts.filter((part) => has(part.name)).slice(0, 8),
    }
  }, [products, savedParts, term])
  const exact =
    products.some((product) => product.name.trim().toLowerCase() === term) ||
    savedParts.some((part) => part.name.trim().toLowerCase() === term)

  const pick = (picked: PickedPart) => {
    onPick(picked)
    setOpen(false)
  }

  return (
    <div className="relative min-w-0">
      <Search
        className={cn("pointer-events-none absolute inset-y-0 start-3 my-auto size-4", MUTED)}
      />
      <input
        value={text}
        onChange={(event) => {
          onText(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        // Lets a click on the list land before it closes.
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false)
        }}
        placeholder={tx("ابحث عن قطعة أو اكتب اسمًا جديدًا", "Find a part or type a new one")}
        className={cn(FIELD, "ps-9")}
      />
      {open ? (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-[12px] border border-[#e1e7f0] bg-white py-1 shadow-lg">
          {matches.products.length > 0 ? (
            <p className={cn("px-4 pt-1.5 pb-1 text-[11px] font-bold", MUTED)}>
              {tx("من المخزون", "In stock")}
            </p>
          ) : null}
          {matches.products.map((product) => (
            <button
              key={product.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick({ kind: "product", product })}
              className="flex w-full items-center justify-between gap-3 px-4 py-2 text-start hover:bg-[#f7f9fc]"
            >
              <span
                className={cn("flex min-w-0 items-center gap-2 text-[13px] font-semibold", HEADING)}
              >
                <Package className="size-3.5 shrink-0 text-[#2563eb]" />
                <span className="truncate">{product.name}</span>
              </span>
              <span className={cn("shrink-0 text-[12px]", MUTED)}>
                {money(product.price)} · {tx("المتوفر", "Stock")} {product.stock}
              </span>
            </button>
          ))}
          {matches.saved.length > 0 ? (
            <p className={cn("px-4 pt-2 pb-1 text-[11px] font-bold", MUTED)}>
              {tx("قطعك المحفوظة", "Your saved parts")}
            </p>
          ) : null}
          {matches.saved.map((part) => (
            <div key={part.name} className="flex items-center hover:bg-[#f7f9fc]">
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick({ kind: "saved", part })}
                className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2 ps-4 text-start"
              >
                <span className={cn("truncate text-[13px] font-semibold", HEADING)}>
                  {part.name}
                </span>
                <span className={cn("shrink-0 text-[12px]", MUTED)}>{money(part.price)}</span>
              </button>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onForget(part)}
                aria-label={tx("حذف من القائمة", "Remove from the list")}
                title={tx("حذف من القائمة", "Remove from the list")}
                className={cn(
                  "mx-2 rounded-full p-1 hover:bg-[#fee4e2] hover:text-[#b42318]",
                  MUTED
                )}
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          {term && !exact ? (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick({ kind: "new", name: text.trim() })}
              className="flex w-full items-center gap-2 border-t border-[#eef2f7] px-4 py-2.5 text-start text-[13px] font-bold text-[#2563eb] hover:bg-[#eff6ff]"
            >
              <Plus className="size-4" />
              {tx(`إضافة «${text.trim()}» كقطعة جديدة`, `Add "${text.trim()}" as a new part`)}
            </button>
          ) : null}
          {!term && matches.products.length === 0 && matches.saved.length === 0 ? (
            <p className={cn("px-4 py-2.5 text-[12.5px]", MUTED)}>
              {tx(
                "اكتب اسم القطعة. القطع الجديدة تُحفظ لتظهر هنا في المرة القادمة.",
                "Type the part's name. New parts are saved to show here next time."
              )}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
