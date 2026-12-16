"use client"

import { type KeyboardEvent, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ScanLine, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { createScanKeyBuffer, hasArabic } from "@/lib/scanner-keys"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton, AppInput } from "@/components/app"

import type { ProductRecord } from "@/features/products"

import { useProductCatalog } from "../hooks"
import {
  DEFAULT_PURCHASE_CURRENCY,
  lineItemSubtotal,
  purchaseGrandTotal,
  purchaseItemsSubtotal,
  type PurchaseLineItem,
} from "../types"
import { FIELD_CLASS, HEADING, LevelToggle, MUTED, PANEL } from "./purchase-field"

const DEFAULT_TAX_PERCENT = 15

export type CalculationLevel = "product" | "invoice"

function formatMoney(value: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    // currency isn't a valid ISO 4217 code -- fall back to a plain number with the code suffixed
    // rather than crashing the page.
    return `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} ${currency}`
  }
}

export function PurchaseLineItemsTable({
  items,
  onItemsChange,
  orderTaxPercent,
  discountAmount,
  shippingAmount,
  otherCosts,
  currency = DEFAULT_PURCHASE_CURRENCY,
  taxLevel,
  onTaxLevelChange,
}: {
  items: PurchaseLineItem[]
  onItemsChange: (items: PurchaseLineItem[]) => void
  orderTaxPercent: number
  discountAmount: number
  shippingAmount: number
  otherCosts: number
  currency?: string
  taxLevel: CalculationLevel
  onTaxLevelChange: (level: CalculationLevel) => void
}) {
  const t = useTranslations("purchases.lineItems")
  // Real products only (useProductCatalog already filters to native "Madar" ones) -- a purchase
  // line item's productId is a real foreign key on the backend, so only products that actually
  // exist there can be picked.
  const { products, isLoading } = useProductCatalog()

  const [searchValue, setSearchValue] = useState("")
  const [resultsOpen, setResultsOpen] = useState(false)

  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )

  const filteredProducts = useMemo(() => {
    const query = searchValue.trim().toLowerCase()
    if (!query) return []
    return products
      .filter((product) => !items.some((item) => item.productId === product.id))
      .filter(
        (product) =>
          product.name.toLowerCase().includes(query) || product.sku.toLowerCase().includes(query)
      )
      .slice(0, 8)
  }, [products, items, searchValue])

  function addLineItem(product: ProductRecord) {
    if (items.some((item) => item.productId === product.id)) {
      // Scanning (or re-selecting) a product already on the order bumps its quantity instead of
      // adding a duplicate row -- matches how a barcode scanner is actually used at a receiving desk.
      onItemsChange(
        items.map((item) => (item.productId === product.id ? { ...item, qty: item.qty + 1 } : item))
      )
      return
    }
    onItemsChange([
      ...items,
      {
        id: crypto.randomUUID(),
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        netUnitCost: product.costPrice ?? 0,
        qty: 1,
        discount: 0,
        // 0% when tax is calculated at the invoice level instead -- a new line shouldn't silently
        // add its own tax on top of what the invoice-level field is about to apply.
        taxPercent: taxLevel === "invoice" ? 0 : DEFAULT_TAX_PERCENT,
      },
    ])
  }

  function handleSelectProduct(product: ProductRecord) {
    addLineItem(product)
    setSearchValue("")
    setResultsOpen(false)
  }

  // The keys typed in the search box, to rebuild a scan typed with the keyboard set to Arabic.
  const scanKeys = useRef(createScanKeyBuffer())

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      scanKeys.current.key(event)
      return
    }
    event.preventDefault()
    // With the keyboard set to Arabic a scanner's "SKU-1" arrives as Arabic letters: use the Latin
    // text of the keys it pressed instead (lib/scanner-keys).
    const typed = searchValue.trim()
    const latin = hasArabic(typed) ? scanKeys.current.text() : ""
    scanKeys.current.reset()
    const query = (latin || typed).toLowerCase()
    if (!query) return

    const exactSkuMatch = products.find((product) => product.sku.toLowerCase() === query)
    if (exactSkuMatch) {
      handleSelectProduct(exactSkuMatch)
      return
    }
    const candidates = latin
      ? products.filter(
          (product) =>
            !items.some((item) => item.productId === product.id) &&
            (product.name.toLowerCase().includes(query) ||
              product.sku.toLowerCase().includes(query))
        )
      : filteredProducts
    if (candidates.length > 0) {
      handleSelectProduct(candidates[0])
      return
    }
    toast.error(t("toastNoMatch", { query: latin || typed }))
  }

  function updateItem(id: string, patch: Partial<PurchaseLineItem>) {
    onItemsChange(items.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function removeItem(id: string) {
    onItemsChange(items.filter((item) => item.id !== id))
  }

  const subtotal = purchaseItemsSubtotal(items)
  const grandTotal = purchaseGrandTotal({
    items,
    orderTaxPercent,
    discountAmount,
    shippingAmount,
    otherCosts,
  })

  // Discount is always active at both levels at once (unlike tax) -- a per-line discount and the
  // invoice-level discountAmount both apply simultaneously, so the summary shows their sum.
  const lineDiscountTotal = items.reduce((sum, item) => sum + item.discount, 0)
  const lineTaxTotal = items.reduce(
    (sum, item) => sum + (item.netUnitCost * item.qty - item.discount) * (item.taxPercent / 100),
    0
  )
  const displayedDiscount = lineDiscountTotal + discountAmount
  const displayedTax = taxLevel === "product" ? lineTaxTotal : subtotal * (orderTaxPercent / 100)

  return (
    <div className="space-y-4">
      <div className="relative">
        <AppInput
          value={searchValue}
          onChange={(event) => {
            setSearchValue(event.target.value)
            setResultsOpen(true)
            if (!event.target.value) scanKeys.current.reset()
          }}
          onFocus={() => setResultsOpen(true)}
          onBlur={() => {
            // onMouseDown on the result rows below fires before this, so the click still
            // registers even though blur closes the list right after.
            setTimeout(() => setResultsOpen(false), 150)
          }}
          onKeyDown={handleSearchKeyDown}
          placeholder={isLoading ? t("searchPlaceholderLoading") : t("searchPlaceholder")}
          disabled={isLoading}
          startIcon={<ScanLine className="size-4" />}
          className={FIELD_CLASS}
        />
        {resultsOpen && searchValue.trim() ? (
          <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-[12px] border border-[#e1e7f0] bg-white shadow-lg">
            {filteredProducts.length > 0 ? (
              filteredProducts.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onMouseDown={() => handleSelectProduct(product)}
                  className="flex w-full items-center justify-between gap-3 border-b border-[#eef1f6] px-3 py-2.5 text-start last:border-b-0 hover:bg-[#f7f9fd]"
                >
                  <span className={cn("font-medium", HEADING)}>{product.name}</span>
                  <span className={cn("shrink-0 text-[11px]", MUTED)}>
                    {product.sku} · {t("stockLabel")}: {product.availableStock ?? "—"} ·{" "}
                    {formatMoney(product.costPrice ?? 0, currency)}
                  </span>
                </button>
              ))
            ) : (
              <div className="px-3 py-2.5 text-[12px] text-[#95a4bd]">
                {t("noMatchFound")}{" "}
                <Link
                  href={ROUTES.productsAdd}
                  target="_blank"
                  className="font-semibold text-[#2878ff] hover:underline"
                >
                  {t("addFromProducts")}
                </Link>
              </div>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-[12px] border border-[#e1e7f0] bg-[#f7f9fd] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className={cn("text-[12px] font-semibold", MUTED)}>{t("taxLevelLabel")}</span>
          <LevelToggle value={taxLevel} onChange={onTaxLevelChange} />
        </div>
      </div>

      <div className={cn(PANEL, "overflow-x-auto")}>
        <table className="w-full min-w-[44rem] text-[12.5px]">
          <thead>
            <tr className="border-b border-[#e1e7f0] bg-[#f7f9fd] text-start">
              <th className={cn("px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.product")}
              </th>
              <th className={cn("px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.unitCost")}
              </th>
              <th className={cn("px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.currentStock")}
              </th>
              <th className={cn("w-20 px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.qty")}
              </th>
              <th className={cn("w-24 px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.discount")}
              </th>
              <th className={cn("w-20 px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.taxPercent")}
              </th>
              <th className={cn("px-3 py-2.5 text-start font-semibold", MUTED)}>
                {t("table.subtotal")}
              </th>
              <th className="w-10 px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={8} className={cn("px-3 py-8 text-center text-[13px]", MUTED)}>
                  {t("emptyRow")}
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-b border-[#eef1f6] last:border-b-0">
                  <td className={cn("px-3 py-2.5 font-medium", HEADING)}>
                    {item.productName}
                    <span className={cn("block text-[10.5px] font-normal", MUTED)}>{item.sku}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={item.netUnitCost}
                      onChange={(event) =>
                        updateItem(item.id, {
                          netUnitCost: Math.max(0, Number(event.target.value) || 0),
                        })
                      }
                      className={cn(
                        "h-9 w-full rounded-[8px] border px-2 text-[12.5px]",
                        FIELD_CLASS,
                        "h-9"
                      )}
                    />
                  </td>
                  <td className={cn("px-3 py-2.5", MUTED)}>
                    {productById.get(item.productId)?.availableStock ?? "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={1}
                      value={item.qty}
                      onChange={(event) =>
                        updateItem(item.id, { qty: Math.max(1, Number(event.target.value) || 1) })
                      }
                      className={cn(
                        "h-9 w-full rounded-[8px] border px-2 text-[12.5px]",
                        FIELD_CLASS,
                        "h-9"
                      )}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={0}
                      value={item.discount}
                      onChange={(event) =>
                        updateItem(item.id, {
                          discount: Math.max(0, Number(event.target.value) || 0),
                        })
                      }
                      className={cn(
                        "h-9 w-full rounded-[8px] border px-2 text-[12.5px]",
                        FIELD_CLASS,
                        "h-9"
                      )}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={item.taxPercent}
                      disabled={taxLevel === "invoice"}
                      onChange={(event) =>
                        updateItem(item.id, {
                          taxPercent: Math.min(100, Math.max(0, Number(event.target.value) || 0)),
                        })
                      }
                      className={cn(
                        "h-9 w-full rounded-[8px] border px-2 text-[12.5px]",
                        FIELD_CLASS,
                        "h-9",
                        taxLevel === "invoice" && "bg-[#f7f9fd] opacity-60"
                      )}
                    />
                  </td>
                  <td className={cn("px-3 py-2.5 font-bold", HEADING)}>
                    {formatMoney(lineItemSubtotal(item), currency)}
                  </td>
                  <td className="px-3 py-2.5">
                    <AppButton
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("remove")}
                      className="border border-rose-100 bg-rose-50 text-rose-600 hover:bg-rose-100"
                      onClick={() => removeItem(item.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </AppButton>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end">
        <div className="w-full max-w-[22rem] space-y-2 rounded-[12px] border border-[#e1e7f0] p-4">
          <div className="flex items-center justify-between text-[12.5px]">
            <span className={MUTED}>{t("summary.subtotal")}</span>
            <span className={cn("font-semibold", HEADING)}>{formatMoney(subtotal, currency)}</span>
          </div>
          <div className="flex items-center justify-between text-[12.5px]">
            <span className={MUTED}>{t("summary.tax")}</span>
            <span className={cn("font-semibold", HEADING)}>
              {formatMoney(displayedTax, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[12.5px]">
            <span className={MUTED}>{t("summary.discount")}</span>
            <span
              className={cn("font-semibold", displayedDiscount > 0 ? "text-rose-600" : HEADING)}
            >
              {displayedDiscount > 0 ? "-" : ""}
              {formatMoney(displayedDiscount, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[12.5px]">
            <span className={MUTED}>{t("summary.shipping")}</span>
            <span className={cn("font-semibold", HEADING)}>
              {formatMoney(shippingAmount, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[12.5px]">
            <span className={MUTED}>{t("summary.otherCosts")}</span>
            <span className={cn("font-semibold", HEADING)}>
              {formatMoney(Number.isFinite(otherCosts) ? otherCosts : 0, currency)}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-[#e1e7f0] pt-2 text-[14px]">
            <span className={cn("font-extrabold", HEADING)}>{t("summary.grandTotal")}</span>
            <span className="font-extrabold text-[#2878ff]">
              {formatMoney(grandTotal, currency)}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
