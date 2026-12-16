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
  // The white space inside the label's edges, in millimetres (0-10), and the text size (0.85-1.3).
  padding: { top: number; right: number; bottom: number; left: number }
  textSize: number
}

const DEFAULT_PADDING = { top: 1.2, right: 2.5, bottom: 1.2, left: 2.5 }
const TEXT_SIZES = [0.85, 1, 1.15, 1.3]

interface LabelItem {
  key: string
  name: string
  variant: string | null
  // What the barcode encodes (and prints under it): the product's «الباركود» / store EAN-13, or
  // the SKU for a variant.
  code: string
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

// The label paper this browser prints on (Products → طباعة الملصقات), for other labels that go on
// the same roll -- e.g. the sticker on a device in for repair. An A4 sticker sheet counts as one
// sheet label (70 × 37 mm).
export function readLabelPaper(): {
  width: number
  height: number
  padding: { top: number; right: number; bottom: number; left: number }
  textSize: number
} {
  const saved = readSettings()
  const size = SIZES[saved.size ?? "50x25"] ?? SIZES["50x25"]
  const textSize = saved.textSize ?? 1
  return {
    width: size.width,
    height: size.height,
    padding: { ...DEFAULT_PADDING, ...saved.padding },
    textSize: TEXT_SIZES.includes(textSize) ? textSize : 1,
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

// Bar module width on a 203 dpi thermal printer (Zebra GK420t, Xprinter; one dot = 0.125 mm).
// Whole dots when the code fits the preferred width: three, else two. A longer code (a 15-character
// SKU needs about 47 mm at two dots) is squeezed into the preferred width, but never below 1.5 dots
// per module -- tested: thinner bars print too unevenly, and scanners then type a wrong number
// instead of the SKU. Such a code runs wider instead, up to the label's full width.
const DOT_MM = 0.125
const MIN_MODULE_MM = 1.5 * DOT_MM

function moduleWidthMm(modules: number, preferredMm: number, maxMm: number) {
  for (const dots of [3, 2]) {
    if (modules * dots * DOT_MM <= preferredMm) return dots * DOT_MM
  }
  return Math.min(Math.max(preferredMm / modules, MIN_MODULE_MM), maxMm / modules)
}

// The barcode's preferred share of the label's width, so it sits narrower than the label.
const BARCODE_WIDTH_SHARE = 0.7

// The label barcode (whole printer dots, see moduleWidthMm), for other labels too.
export function LabelBarcode(props: {
  code: string
  heightMm: number
  preferredWidthMm: number
  maxWidthMm: number
}) {
  return <Barcode {...props} />
}

function Barcode({
  code,
  heightMm,
  preferredWidthMm,
  maxWidthMm,
}: {
  code: string
  heightMm: number
  preferredWidthMm: number
  maxWidthMm: number
}) {
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    try {
      JsBarcode(svg, code, {
        format: isEan13(code) ? "EAN13" : "CODE128",
        displayValue: false,
        margin: 0,
        width: 1,
        height: 40,
        background: "transparent",
      })
      // Drawn one unit per module, so its width ("189px") is the module count.
      const modules = Number.parseFloat(svg.getAttribute("width") ?? "")
      if (!(modules > 0)) throw new Error("barcode not drawn")
      svg.setAttribute(
        "width",
        `${modules * moduleWidthMm(modules, preferredWidthMm, maxWidthMm)}mm`
      )
      svg.setAttribute("height", `${heightMm}mm`)
      svg.setAttribute("preserveAspectRatio", "none")
      // Hard bar edges: no grey anti-aliasing for the thermal printer to turn into dots.
      svg.setAttribute("shape-rendering", "crispEdges")
    } catch {
      svg.replaceChildren()
    }
  }, [code, heightMm, preferredWidthMm, maxWidthMm])
  // Centred even when a long code runs past the label's side padding.
  return (
    <div style={{ display: "flex", justifyContent: "center" }}>
      <svg ref={ref} className="block shrink-0" aria-hidden />
    </div>
  )
}

function formatPrice(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// One label, at its real size in millimetres, laid out like a shop's price sticker: the business
// name, the product, the barcode with its code, and the price (VAT included, as Saudi rules want
// shelf prices).
function Label({ item, settings }: { item: LabelItem; settings: LabelSettings }) {
  const size = SIZES[settings.size]
  // Type grows with the label's height (designed at 25 mm).
  const scale = Math.min(size.height / 25, 1.45)
  const textSize = TEXT_SIZES.includes(settings.textSize) ? settings.textSize : 1
  const pt = (value: number) => `${(value * scale * textSize).toFixed(2)}pt`
  const pad = { ...DEFAULT_PADDING, ...settings.padding }
  const line = {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  } as const
  return (
    <div
      className="product-label"
      dir="rtl"
      style={{
        width: `${size.width}mm`,
        height: `${size.height}mm`,
        padding: `${pad.top}mm ${pad.right}mm ${pad.bottom}mm ${pad.left}mm`,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        justifyContent: "center",
        gap: `${0.45 * scale}mm`,
        overflow: "hidden",
        background: "#fff",
        color: "#000",
        lineHeight: 1.2,
        textAlign: "center",
      }}
    >
      {settings.showCompany && settings.company.trim() ? (
        <div style={{ ...line, fontSize: pt(7.5), fontWeight: 800 }}>{settings.company.trim()}</div>
      ) : null}
      {settings.showName ? (
        <div style={{ ...line, fontSize: pt(6), fontWeight: 600 }}>
          {item.name}
          {item.variant ? ` — ${item.variant}` : ""}
        </div>
      ) : null}
      <div>
        <Barcode
          code={item.code}
          heightMm={6 * scale}
          preferredWidthMm={Math.min(
            size.width * BARCODE_WIDTH_SHARE,
            size.width - pad.left - pad.right
          )}
          maxWidthMm={size.width - 2}
        />
        <div
          dir="ltr"
          style={{
            ...line,
            marginTop: `${0.3 * scale}mm`,
            fontSize: pt(6.5),
            fontFamily: "ui-monospace, Menlo, Consolas, monospace",
            letterSpacing: "0.03em",
          }}
        >
          {item.code}
        </div>
      </div>
      {settings.showPrice && item.price !== null ? (
        <div style={{ fontSize: pt(9), fontWeight: 800 }}>
          <span dir="ltr">{formatPrice(item.price)}</span> ر.س
        </div>
      ) : null}
    </div>
  )
}

// The labels to print, kept off screen; the print stylesheet shows only them.
function PrintSheet({ items, settings }: { items: LabelItem[]; settings: LabelSettings }) {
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
            <Label item={item} settings={settings} />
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
    padding: DEFAULT_PADDING,
    textSize: 1,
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
              code: variant.sku,
              price: withVat(product, variant.price ?? product.sellingPrice),
              copies: 1,
            })
          }
          if (!detail) missing.push(product.name)
          continue
        }
        const code = product.sku
        if (!code || !canPrintBarcode(code)) {
          missing.push(product.name)
          continue
        }
        next.push({
          key: product.id,
          name: product.name,
          variant: null,
          code,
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
            <div className="rounded-xl bg-muted/40 px-3 py-3">
              <p className="mb-2 text-xs font-semibold">{t("layout")}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {(["top", "right", "bottom", "left"] as const).map((side) => (
                  <label key={side} className="text-[11px] text-muted-foreground">
                    {t(`padding.${side}`)}
                    <AppInput
                      type="number"
                      min={0}
                      max={10}
                      step={0.5}
                      dir="ltr"
                      value={String(settings.padding?.[side] ?? DEFAULT_PADDING[side])}
                      onChange={(event) =>
                        update({
                          padding: {
                            ...DEFAULT_PADDING,
                            ...settings.padding,
                            [side]: Math.min(10, Math.max(0, Number(event.target.value) || 0)),
                          },
                        })
                      }
                      className="mt-1 h-9 rounded-[8px] text-center"
                    />
                  </label>
                ))}
                <label className="text-[11px] text-muted-foreground">
                  {t("textSize")}
                  <AppSelect
                    value={String(settings.textSize ?? 1)}
                    onValueChange={(value) => update({ textSize: Number(value) })}
                  >
                    <AppSelectTrigger className="mt-1 h-9 w-full rounded-[8px]">
                      <AppSelectValue />
                    </AppSelectTrigger>
                    <AppSelectContent>
                      {TEXT_SIZES.map((value) => (
                        <AppSelectItem key={value} value={String(value)}>
                          {t(`textSizes.${Math.round(value * 100)}`)}
                        </AppSelectItem>
                      ))}
                    </AppSelectContent>
                  </AppSelect>
                </label>
              </div>
              <button
                type="button"
                className="mt-2 text-[11px] font-semibold text-[#2878ff] hover:underline"
                onClick={() => update({ padding: DEFAULT_PADDING, textSize: 1 })}
              >
                {t("resetLayout")}
              </button>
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
                          {item.code}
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
                    <Label item={previewItem} settings={shown} />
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
          <PrintSheet items={items} settings={shown} />
        </>
      ) : null}
    </>
  )
}
