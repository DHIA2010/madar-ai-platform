"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import JsBarcode from "jsbarcode"
import { AlertTriangle, Loader2, Minus, Plus, Printer } from "lucide-react"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

import {
  AppButton,
  AppDialog,
  AppInput,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
  AppSwitch,
} from "@/components/app"

import { taxRatesService } from "@/features/pos"
import { useWorkspace } from "@/features/workspace"

import { productListService, type ProductRecord } from "../services/product-list.service"

import { cairo } from "@/components/design/fonts"

// Products → طباعة الملصقات: shelf / barcode labels for the selected products.
// - The barcode is the product's SKU (the variant's own SKU for a variable product) -- exactly what
//   the cashier's scanner looks up, so a printed label always scans. Code 128 (any Latin SKU);
//   EAN-13 when the SKU is already a valid 13-digit retail barcode.
// - The price is what the customer pays, VAT included (Saudi rules require shelf prices with VAT),
//   worked out with the same rates and precedence as the cashier.
// - Printed with the browser's own print dialog at the label's exact size (@page), one label per
//   page for thermal label printers (Xprinter, Zebra, TSC...), or a 3×8 grid on an A4 sticker sheet.

type SizeKey = "50x25" | "40x30" | "58x40" | "a4"
const SIZES: Record<SizeKey, { width: number; height: number; sheet: boolean }> = {
  "50x25": { width: 50, height: 25, sheet: false },
  "40x30": { width: 40, height: 30, sheet: false },
  "58x40": { width: 58, height: 40, sheet: false },
  // A4 sticker sheet: 3 columns × 8 rows of 70 × 37 mm.
  a4: { width: 70, height: 37, sheet: true },
}
const MAX_LABELS = 1000
const SETTINGS_KEY = "madar.productLabels"

interface LabelSettings {
  size: SizeKey
  showCompany: boolean
  showName: boolean
  showPrice: boolean
  company: string
}

interface LabelItem {
  key: string
  name: string
  variant: string | null
  sku: string
  // VAT included; null when the product has no price.
  price: number | null
  copies: number
}

function readSettings(): Partial<LabelSettings> {
  try {
    return JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<LabelSettings>
  } catch {
    return {}
  }
}

function saveSettings(settings: LabelSettings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Private window: the choices just aren't remembered.
  }
}

function isEan13(code: string) {
  if (!/^\d{13}$/.test(code)) return false
  const digits = code.split("").map(Number)
  const sum = digits
    .slice(0, 12)
    .reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === digits[12]
}

// Only printable ASCII fits in Code 128 (an Arabic SKU can't be a barcode).
export function canPrintBarcode(sku: string) {
  return /^[\x20-\x7e]+$/.test(sku)
}

function Barcode({ code }: { code: string }) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    try {
      JsBarcode(svg, code, {
        format: isEan13(code) ? "EAN13" : "CODE128",
        displayValue: false,
        margin: 0,
        width: 2,
        height: 80,
        background: "transparent",
      })
      // Stretch to the label's barcode box; bars keep their proportions across the width.
      svg.setAttribute("width", "100%")
      svg.setAttribute("height", "100%")
      svg.setAttribute("preserveAspectRatio", "none")
    } catch {
      svg.replaceChildren()
    }
  }, [code])
  return <svg ref={ref} className="block size-full" aria-hidden />
}

function formatPrice(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// One label, at its real size in millimetres.
function Label({
  item,
  settings,
  vatNote,
}: {
  item: LabelItem
  settings: LabelSettings
  vatNote: string
}) {
  const size = SIZES[settings.size]
  // Type grows with the label's height (designed at 25 mm).
  const scale = Math.min(size.height / 25, 1.45)
  const pt = (value: number) => `${(value * scale).toFixed(2)}pt`
  return (
    <div
      className="product-label"
      dir="rtl"
      style={{
        width: `${size.width}mm`,
        height: `${size.height}mm`,
        padding: `${1.2 * scale}mm 2mm ${0.8 * scale}mm`,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        overflow: "hidden",
        background: "#fff",
        color: "#000",
        lineHeight: 1.15,
        textAlign: "center",
      }}
    >
      {settings.showCompany && settings.company.trim() ? (
        <div
          style={{
            fontSize: pt(6),
            fontWeight: 700,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {settings.company.trim()}
        </div>
      ) : null}
      {settings.showName ? (
        <div
          style={{
            fontSize: pt(7.5),
            fontWeight: 700,
            display: "-webkit-box",
            WebkitLineClamp: size.height >= 30 ? 2 : 1,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {item.name}
          {item.variant ? <span style={{ fontWeight: 600 }}> — {item.variant}</span> : null}
        </div>
      ) : null}
      {settings.showPrice && item.price !== null ? (
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "center",
            gap: "1.2mm",
          }}
        >
          <span style={{ fontSize: pt(10.5), fontWeight: 800 }} dir="ltr">
            {formatPrice(item.price)}
          </span>
          <span style={{ fontSize: pt(6.5), fontWeight: 700 }}>ر.س</span>
          <span style={{ fontSize: pt(5), fontWeight: 600 }}>{vatNote}</span>
        </div>
      ) : null}
      {/* Side padding keeps the scanner's quiet zone clear of the label's edge. */}
      <div style={{ flex: 1, minHeight: "5mm", padding: `0.6mm ${1 * scale}mm 0` }}>
        <Barcode code={item.sku} />
      </div>
      <div
        dir="ltr"
        style={{
          fontSize: pt(6),
          fontFamily: "ui-monospace, Menlo, Consolas, monospace",
          letterSpacing: "0.04em",
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        {item.sku}
      </div>
    </div>
  )
}

// The labels to print, kept off screen; the print stylesheet shows only them.
function PrintSheet({
  items,
  settings,
  vatNote,
}: {
  items: LabelItem[]
  settings: LabelSettings
  vatNote: string
}) {
  const size = SIZES[settings.size]
  const labels = items.flatMap((item) =>
    Array.from({ length: item.copies }, (_, copy) => ({ item, key: `${item.key}-${copy}` }))
  )
  return createPortal(
    <div id="product-labels-print" className={cairo.className}>
      <div
        style={
          size.sheet
            ? {
                display: "grid",
                gridTemplateColumns: `repeat(3, ${size.width}mm)`,
                gridAutoRows: `${size.height}mm`,
                paddingTop: "0.5mm",
              }
            : undefined
        }
      >
        {labels.map(({ item, key }) => (
          <div key={key} className={size.sheet ? undefined : "product-label-page"}>
            <Label item={item} settings={settings} vatNote={vatNote} />
          </div>
        ))}
      </div>
    </div>,
    document.body
  )
}

function printStyles(settings: LabelSettings) {
  const size = SIZES[settings.size]
  const page = size.sheet ? "A4 portrait" : `${size.width}mm ${size.height}mm`
  return `
#product-labels-print { display: none; }
@media print {
  @page { size: ${page}; margin: 0; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  body > *:not(#product-labels-print) { display: none !important; }
  #product-labels-print { display: block !important; }
  #product-labels-print * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .product-label-page { break-after: page; page-break-after: always; }
  .product-label-page:last-child { break-after: auto; page-break-after: auto; }
  #product-labels-print .product-label { break-inside: avoid; }
}`
}

export function ProductLabelsDialog({
  open,
  products,
  onOpenChange,
}: {
  open: boolean
  products: ProductRecord[]
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("products.labels")
  const locale = useLocale()
  const { currentOrganization } = useWorkspace()
  const [items, setItems] = useState<LabelItem[] | null>(null)
  const [skipped, setSkipped] = useState<string[]>([])
  const [settings, setSettings] = useState<LabelSettings>(() => ({
    size: "50x25",
    showCompany: true,
    showName: true,
    showPrice: true,
    company: "",
    ...readSettings(),
  }))

  // Builds the label list: one per simple product, one per variant of a variable product, each
  // with its VAT-inclusive price.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      const rates = await taxRatesService.list().catch(() => [])
      const autoApplyTax = currentOrganization?.settings.taxAutoApplyToProducts !== false
      const defaultRate =
        (rates.find((rate) => rate.isDefault && rate.isActive)?.ratePercent ?? 15) / 100
      const rateOf = (product: ProductRecord) => {
        if (!autoApplyTax) return 0
        const own = product.taxRateId
          ? rates.find((rate) => rate.id === product.taxRateId && rate.isActive)
          : undefined
        return own ? own.ratePercent / 100 : defaultRate
      }
      const withVat = (product: ProductRecord, price: number) =>
        Math.round((product.priceIncludesTax ? price : price * (1 + rateOf(product))) * 100) / 100

      const next: LabelItem[] = []
      const missing: string[] = []
      for (const product of products) {
        if (product.productType === "variable") {
          const detail = await productListService.getProduct(product.id).catch(() => null)
          for (const variant of detail?.variants ?? []) {
            const label = `${product.name} (${variant.optionValues.join(" / ")})`
            if (!variant.sku || !canPrintBarcode(variant.sku)) {
              missing.push(label)
              continue
            }
            next.push({
              key: variant.id,
              name: product.name,
              variant: variant.optionValues.join(" / "),
              sku: variant.sku,
              price: withVat(product, variant.price ?? product.sellingPrice),
              copies: 1,
            })
          }
          if (!detail) missing.push(product.name)
          continue
        }
        if (!product.sku || !canPrintBarcode(product.sku)) {
          missing.push(product.name)
          continue
        }
        next.push({
          key: product.id,
          name: product.name,
          variant: null,
          sku: product.sku,
          price: withVat(product, product.sellingPrice),
          copies: 1,
        })
      }
      if (cancelled) return
      setItems(next)
      setSkipped(missing)
    })()
    return () => {
      cancelled = true
    }
  }, [open, products, currentOrganization?.settings.taxAutoApplyToProducts])

  const total = useMemo(() => (items ?? []).reduce((sum, item) => sum + item.copies, 0), [items])
  const update = (patch: Partial<LabelSettings>) =>
    setSettings((current) => {
      const next = { ...current, ...patch }
      saveSettings(next)
      return next
    })
  const setCopies = (key: string, copies: number) =>
    setItems((current) =>
      (current ?? []).map((item) =>
        item.key === key ? { ...item, copies: Math.max(0, Math.min(500, copies || 0)) } : item
      )
    )

  function print() {
    window.print()
  }

  // The company name defaults to the business's own name.
  const shown = { ...settings, company: settings.company || currentOrganization?.name || "" }
  const vatNote = t("vatIncluded")
  const size = SIZES[settings.size]
  const previewItem = items?.find((item) => item.copies > 0) ?? items?.[0]
  // The preview at a readable size, whatever the label's real size.
  const previewScale = 230 / (size.width * 3.78)

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("title")}
        description={t("description")}
        contentClassName={cn(cairo.className, "max-w-3xl")}
        footer={
          <div
            className="flex flex-wrap items-center justify-between gap-3"
            dir={locale === "ar" ? "rtl" : "ltr"}
          >
            <span className="text-xs text-muted-foreground">
              {t("total", { count: total })}
              {total > MAX_LABELS ? ` · ${t("tooMany", { max: MAX_LABELS })}` : ""}
            </span>
            <div className="flex gap-2">
              <AppButton variant="outline" onClick={() => onOpenChange(false)}>
                {t("cancel")}
              </AppButton>
              <AppButton
                disabled={!items || total === 0 || total > MAX_LABELS}
                onClick={print}
                icon={<Printer className="size-4" />}
              >
                {t("print")}
              </AppButton>
            </div>
          </div>
        }
      >
        <div
          dir={locale === "ar" ? "rtl" : "ltr"}
          className="grid min-h-0 gap-5 overflow-y-auto pe-1 md:grid-cols-[1fr_260px]"
        >
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold">{t("size")}</label>
                <AppSelect
                  value={settings.size}
                  onValueChange={(value) => update({ size: value as SizeKey })}
                >
                  <AppSelectTrigger className="h-10 w-full rounded-[10px]">
                    <AppSelectValue />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {(Object.keys(SIZES) as SizeKey[]).map((key) => (
                      <AppSelectItem key={key} value={key}>
                        {t(`sizes.${key}`)}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">{t("company")}</label>
                <AppInput
                  value={shown.company}
                  maxLength={60}
                  onChange={(event) => update({ company: event.target.value })}
                  className="h-10 rounded-[10px]"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(
                [
                  ["showCompany", t("showCompany")],
                  ["showName", t("showName")],
                  ["showPrice", t("showPrice")],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-xs font-semibold">
                  <AppSwitch
                    checked={settings[key]}
                    onCheckedChange={(checked) => update({ [key]: checked })}
                  />
                  {label}
                </label>
              ))}
            </div>

            <div className="rounded-xl border border-border/60">
              <div className="flex items-center justify-between border-b border-border/60 px-3 py-2 text-xs font-semibold text-muted-foreground">
                <span>{t("product")}</span>
                <span>{t("copies")}</span>
              </div>
              {items === null ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  {t("loading")}
                </div>
              ) : items.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("nothing")}
                </p>
              ) : (
                <div className="max-h-[260px] overflow-y-auto">
                  {items.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 border-b border-border/40 px-3 py-2 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold">
                          {item.name}
                          {item.variant ? (
                            <span className="text-muted-foreground"> — {item.variant}</span>
                          ) : null}
                        </p>
                        <p className="text-[11px] text-muted-foreground" dir="ltr">
                          {item.sku}
                          {item.price !== null ? ` · ${formatPrice(item.price)} SAR` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1" dir="ltr">
                        <AppButton
                          variant="outline"
                          size="icon-sm"
                          aria-label={t("less")}
                          onClick={() => setCopies(item.key, item.copies - 1)}
                        >
                          <Minus className="size-3.5" />
                        </AppButton>
                        <AppInput
                          type="number"
                          min={0}
                          max={500}
                          value={String(item.copies)}
                          onChange={(event) => setCopies(item.key, Number(event.target.value))}
                          className="h-8 w-14 rounded-[8px] text-center"
                        />
                        <AppButton
                          variant="outline"
                          size="icon-sm"
                          aria-label={t("more")}
                          onClick={() => setCopies(item.key, item.copies + 1)}
                        >
                          <Plus className="size-3.5" />
                        </AppButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {skipped.length > 0 ? (
              <p className="flex items-start gap-1.5 text-xs font-semibold text-[#b45309]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {t("skipped", { names: skipped.slice(0, 5).join("، "), count: skipped.length })}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col items-center gap-2 md:sticky md:top-0 md:self-start">
            <p className="self-start text-xs font-semibold">{t("preview")}</p>
            <div
              className="flex w-full items-center justify-center rounded-xl bg-muted/50 p-4"
              dir="ltr"
            >
              {previewItem ? (
                <div
                  style={{
                    width: `${size.width * previewScale}mm`,
                    height: `${size.height * previewScale}mm`,
                  }}
                >
                  <div
                    className="rounded-[3px] shadow-md ring-1 ring-black/10"
                    style={{
                      width: `${size.width}mm`,
                      height: `${size.height}mm`,
                      transform: `scale(${previewScale})`,
                      transformOrigin: "top left",
                    }}
                  >
                    <Label item={previewItem} settings={shown} vatNote={vatNote} />
                  </div>
                </div>
              ) : (
                <div className="h-24" />
              )}
            </div>
            <p className="text-[11px] leading-5 text-muted-foreground">{t("printerTip")}</p>
          </div>
        </div>
      </AppDialog>
      {open && items ? (
        <>
          <style>{printStyles(shown)}</style>
          <PrintSheet items={items} settings={shown} vatNote={vatNote} />
        </>
      ) : null}
    </>
  )
}
