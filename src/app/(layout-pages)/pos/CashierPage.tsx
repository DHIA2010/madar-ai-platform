"use client"

// الكاشير -- replaces the old standalone POS portal. The cashier screen lives inside madar.app
// itself: same session, same users (Administration → Users), same real product/customer/payment
// data as the rest of the app.
//
// Gated behind a real open shift (pos_shifts): a sale has to be attributed to a counted cash
// float the same way a physical till works, and the top bar's "وردية مفتوحة" widget reads that
// same real record. Checkout calls the real POST /v1/pos/invoices this session already built --
// a completed sale here is a real row in pos_invoices, not a client-only demo total.
//
// Held orders (معلقة) are real, backend-persisted rows (pos_held_orders) rather than
// browser-only state -- a crash or refresh must not silently lose a customer's in-progress cart.
// Returns (إرجاع) reuse the same real PATCH /v1/pos/invoices/:id/status the Invoices page's
// "تسجيل إرجاع" action already calls -- one real implementation, not a second one here.
// Deliberately still absent: favorites (no such backend).

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import QRCode from "qrcode"
import { useLocale, useTranslations } from "next-intl"
import {
  ArrowLeftRight,
  BadgePercent,
  WashingMachine,
  Banknote,
  Calendar,
  Check,
  Clock,
  Coins,
  CreditCard,
  EllipsisVertical,
  Eye,
  Grid2x2,
  Landmark,
  Layers,
  List,
  Lock,
  Loader2,
  LayoutGrid,
  Maximize,
  Minus,
  PackagePlus,
  Pencil,
  Percent,
  PiggyBank,
  Plus,
  Receipt,
  Search,
  ShoppingCart,
  Bike,
  Smartphone,
  StickyNote,
  Store,
  Tag,
  Trash2,
  Undo2,
  UserPlus,
  UserCheck,
  UserRound,
  Wallet,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { AppError } from "@/lib/errors/app-error"
import { printA4Invoice, printThermalReceipt } from "@/lib/print-thermal-receipt"
import { createScanKeyBuffer, hasArabic } from "@/lib/scanner-keys"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"
import { localeDirection, type Locale } from "@/i18n/locales"
import { useAuth } from "@/features/authentication"
import { useWorkspace } from "@/features/workspace"
import {
  posInvoicesService,
  VAT_RATE,
  type Invoice,
  type InvoicePayment,
  type InvoiceReturn,
} from "@/features/pos/services/pos-invoices.service"
import { taxRatesService, type TaxRate } from "@/features/pos/services/tax-rates.service"
import { posShiftsService, type Shift } from "@/features/pos/services/pos-shifts.service"
import {
  posHeldOrdersService,
  type HeldOrder,
} from "@/features/pos/services/pos-held-orders.service"
import {
  posSavedNotesService,
  type NoteLine,
  type SavedNote,
} from "@/features/pos/services/pos-saved-notes.service"
import { FormattedNoteEditor } from "@/features/pos/components/FormattedNoteEditor"
import { CashMovementDialog } from "@/app/(layout-pages)/shifts/CashMovementDialog"
import { ShiftCloseDialog } from "@/app/(layout-pages)/shifts/ShiftCloseDialog"
import {
  posPaymentMethodsService,
  type PaymentKind,
} from "@/features/pos/services/pos-payment-methods.service"
import {
  productCategoryService,
  productListService,
  type ProductDetail,
  type ProductRecord,
} from "@/features/products/services/product-list.service"
import { customerListService } from "@/features/customers/services/customer-list.service"
import type { CustomerRecord } from "@/features/customers/types"
import {
  posSettingsService,
  DEFAULT_POS_SETTINGS,
  type PosSettings,
} from "@/features/pos/services/pos-settings.service"
import { openCashDrawerIfPaired } from "@/features/pos/services/pos-hardware"
import { fetchWithOfflineFallback } from "@/features/pos/offline/cached-data"
import { getActiveApplications } from "@/features/applications"
import { CashierLoyaltyBox, type CashierReward } from "@/features/loyalty"
import {
  type AppliedPromotion,
  bestPromotionFor,
  type Promotion,
  promotionService,
} from "@/features/promotions"
import { useOnlineStatus } from "@/features/pos/offline/use-online-status"
import { useOfflineAwareCheckout } from "@/features/pos/offline/use-offline-aware-checkout"
import { isNetworkLevelFailure } from "@/features/pos/offline/offline-invoice-queue"
import { usePendingInvoices } from "@/features/pos/offline/use-pending-invoices"
import { enqueueShiftOpen } from "@/features/pos/offline/offline-shift-queue"
import { usePendingShiftOpen } from "@/features/pos/offline/use-pending-shift-open"
import { PendingSalesIndicator } from "@/features/pos/offline/PendingSalesIndicator"
import { PosServiceWorkerRegistration } from "@/features/pos/offline/PosServiceWorkerRegistration"

import { CreditNoteReceipt } from "./CreditNoteReceipt"
import { A4CreditNoteSheet, A4InvoiceSheet } from "./A4InvoiceSheet"
import { ThermalInvoiceReceipt } from "./ThermalInvoiceReceipt"
import {
  type ExchangeDraft,
  ReturnDialog,
  takePendingExchange,
  useInvoiceReturn,
} from "@/app/(layout-pages)/invoices/invoice-return-dialog"
import { ExchangeSettleDialog, type ExchangeSettlement } from "./ExchangeSettleDialog"
import { CashierLaundryMode } from "@/features/laundry"
import { CashierRepairMode } from "@/features/repair"
import {
  autopartsService,
  type CarFilter,
  CashierAutoPartsBar,
  findPartByNumber,
  partFitsCar,
  partMatchesQuery,
  type SaleVehicle,
  saleVehicleNote,
  saleVehicleVisit,
  useAutoPartsIndex,
} from "@/features/autoparts"
import { whatsAppConnectionService } from "@/features/settings/services/whatsapp-connection.service"
import { useDeliveryOrderAlerts } from "@/features/delivery"
import { usePluginEnabled } from "@/features/plugins"
import {
  toWhatsAppNumber,
  WhatsAppSendDialog,
  whatsAppUrl,
} from "@/app/(layout-pages)/invoices/whatsapp-send-dialog"
import { ReceiptDeliveryDialog } from "@/app/(layout-pages)/pos/ReceiptDeliveryDialog"

import {
  AppSearchableSelect,
  type AppSearchableSelectOption,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

const HEADING = "text-[#0d1b3e]"
// A darker secondary gray than the app's usual #8098b4 -- that shade read as too faint for this
// screen's own labels and captions.
const MUTED = "text-[#5b6b85]"
const FIELD_CLASS =
  "h-10 rounded-[10px] border-[#e8edf3] bg-white text-[13px] text-[#0d1b3e] placeholder:text-[#8098b4]"

// A short generated tone (Web Audio API) rather than an external asset file -- there is no real
// "beep.mp3" anywhere in this app to reuse, and generating one is simpler and lighter than
// adding a binary asset for a single short sound.
function playScanBeep() {
  if (typeof window === "undefined") return
  try {
    const AudioContextCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextCtor) return
    const context = new AudioContextCtor()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = "square"
    oscillator.frequency.value = 1800
    gain.gain.value = 0.08
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.08)
    oscillator.onended = () => void context.close()
  } catch {
    // Best-effort only -- a failed beep must never interrupt a real sale.
  }
}

function amountFormatter(locale: Locale) {
  return new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
function formatAmount(value: number, locale: Locale): string {
  return `${amountFormatter(locale).format(value)} ${locale === "ar" ? "ر.س" : "SAR"}`
}

// Categories are free-text, workspace-defined data (not a fixed known set like the main nav), so
// there's no real icon per name -- instead every row gets the same generic tag glyph, tinted from
// a small fixed palette keyed off the category's own first character so the list still reads as
// visually distinct rows rather than one flat list, same hash-to-color approach already used for
// store logos in stores-integration-hub.tsx.
const CATEGORY_TINTS = [
  "bg-sky-50 text-sky-600",
  "bg-emerald-50 text-emerald-600",
  "bg-amber-50 text-amber-600",
  "bg-rose-50 text-rose-600",
  "bg-indigo-50 text-indigo-600",
  "bg-violet-50 text-violet-600",
  "bg-teal-50 text-teal-600",
]
function categoryTint(name: string) {
  return CATEGORY_TINTS[name.charCodeAt(0) % CATEGORY_TINTS.length]
}

// One real icon per real payment kind -- not brand logos (no Visa/Mastercard/mada/Apple mark
// assets exist in this app), just an honest category glyph.
const PAYMENT_KIND_ICON: Record<PaymentKind, typeof Wallet> = {
  cash: Banknote,
  card: CreditCard,
  wallet: Smartphone,
  transfer: Landmark,
  bnpl: Calendar,
  credit: UserRound,
  prepaid: PiggyBank,
}

// Per-browser/till, not a real backend record -- "remember" here means "what this specific
// till's browser last used," which is what Settings -> الكاشير -> "الاحتفاظ بآخر وسيلة دفع"
// actually promises (a shared, cross-device "last payment method" isn't a real concept the
// backend tracks anywhere).
const LAST_PAYMENT_METHOD_STORAGE_KEY = "pos-last-payment-method"
// Never a real saved note's id (those are uuids) -- the Note dialog's "Load a saved note" picker's
// own explicit "Without a note" choice, so a cashier can deliberately clear a default note that
// auto-filled for this one sale, not just leave the picker on a stale previous selection.
const NO_NOTE_PICKER_VALUE = "__none__"

function timeFormatter(locale: Locale) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    hour: "numeric",
    minute: "2-digit",
  })
}
function dateFormatter(locale: Locale) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
}

interface CartLine {
  productId: string
  // Set only for a "variable" product (size/color etc.) -- which specific combination was
  // picked, so its OWN stock (product_variants.stock, not the parent product's, which a variable
  // product never carries any of) is what actually gets decremented at checkout. Two different
  // variants of the same product are two different cart lines -- see lineKey below, the identity
  // every cart lookup/update uses instead of productId alone.
  variantId: string | null
  // Display only (e.g. "L / أحمر") -- the picked combination's own option values joined the same
  // way the Add Product page's variants table already does.
  variantLabel: string | null
  productName: string
  unitPrice: number
  quantity: number
  // Snapshotted from the product at add-to-cart time, same as productName/unitPrice -- null
  // means "use the organization's default rate". Lets this screen's own live total match what
  // invoices-service.ts will actually charge for a cart mixing standard and exempt/custom-rated
  // products, instead of applying one blanket rate to the whole cart.
  taxRateId: string | null
  // Also snapshotted at add-to-cart time -- whether unitPrice already includes VAT (Settings ->
  // الضرائب -> "الأسعار تشمل الضريبة", or a per-product conversion). Splits the same shown price
  // into net/tax instead of always adding tax on top, matching invoices-service.ts's own
  // gross/net handling.
  priceIncludesTax: boolean
  // A discount on just this one line -- independent of, and stacks with, the order-wide discount
  // dialog below. Kept as the same three raw fields (type/value/includesTax) as the order-wide
  // discount rather than a single resolved amount, so reopening this line's own discount dialog
  // shows exactly what was chosen instead of a reverse-engineered guess. discountValue === ""
  // means no discount, the default for every new line.
  discountType: "percent" | "fixed"
  discountValue: string
  discountIncludesTax: boolean
}

// One settling method's row in the split-payment section -- an invoice can use more than one of
// these, each with its own amount, rather than picking a single method for the whole total.
// One settling method's tile in the split-payment grid -- radio at the outer edge, icon+name at
// the inner edge, a subtitle, then an amount field with a "ر.س" suffix. An invoice can use more
// than one of these at once, each with its own amount.
function PaymentTile({
  icon: Icon,
  name,
  subtitle,
  amount,
  selected,
  onAmountChange,
  onSelectFull,
}: {
  icon: typeof Wallet
  name: string
  subtitle: string
  amount: string
  selected: boolean
  onAmountChange: (value: string) => void
  // Clicking the card itself (not the field) fills in the full amount this method still needs to
  // cover -- the common "tap to pay with this" gesture. Clicking directly into the field instead
  // just focuses/selects its current text, for typing a deliberate split amount.
  onSelectFull: () => void
}) {
  const t = useTranslations("pos.cashier")
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div
      onClick={onSelectFull}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col gap-2.5 rounded-[18px] border bg-white p-3.5 transition-colors",
        selected ? "border-[#2563eb]" : "border-[#e5e9f0]"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border-2",
            selected ? "border-[#2563eb] bg-[#2563eb]" : "border-[#c7d2e0] bg-white"
          )}
        >
          {selected ? <span className="size-2 rounded-full bg-white" /> : null}
        </span>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("whitespace-nowrap text-[15px] font-bold", HEADING)}>{name}</span>
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[11px] bg-[#eaf1fe] text-[#2563eb]">
            <Icon className="size-[18px]" />
          </span>
        </div>
      </div>
      <p className={cn("text-[12px] leading-5", MUTED)}>{subtitle}</p>
      <div dir="ltr" className="relative mt-auto">
        <Input
          ref={inputRef}
          type="number"
          min={0}
          step="0.01"
          value={amount}
          onChange={(event) => onAmountChange(event.target.value)}
          onFocus={(event) => event.target.select()}
          onClick={(event) => event.stopPropagation()}
          placeholder="0.00"
          className={cn(FIELD_CLASS, "h-11 pe-11 text-[14px] text-left")}
        />
        <span
          className={cn(
            "pointer-events-none absolute inset-y-0 end-3.5 my-auto h-fit text-[13px] font-semibold",
            MUTED
          )}
        >
          {t("common.currency")}
        </span>
      </div>
    </div>
  )
}

// One choice in the discount dialog's "نوع الخصم" row -- same radio-left, icon+label-right card
// pattern as PaymentTile, just without a subtitle or amount field of its own.
function DiscountTypeOption({
  icon: Icon,
  label,
  selected,
  onClick,
}: {
  icon: typeof Wallet
  label: string
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center justify-between gap-2 rounded-[14px] border bg-white px-3.5 py-3 transition-colors",
        selected ? "border-[#2563eb] bg-[#eff6ff]" : "border-[#e5e9f0]"
      )}
    >
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full border-2",
          selected ? "border-[#2563eb] bg-[#2563eb]" : "border-[#c7d2e0] bg-white"
        )}
      >
        {selected ? <span className="size-2 rounded-full bg-white" /> : null}
      </span>
      <span className="flex items-center gap-2.5">
        <span className={cn("whitespace-nowrap text-[13.5px] font-bold", HEADING)}>{label}</span>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-[#eaf1fe] text-[#2563eb]">
          <Icon className="size-4" />
        </span>
      </span>
    </button>
  )
}

// One cart row's own overflow menu -- replaces what used to be a single standalone "%" button
// with a small popover offering both per-line actions (adding a discount, and overriding this
// sale's own sell price) side by side, so a third one can be added later without the row itself
// running out of room for more icon buttons.
function CartLineActionsMenu({
  hasDiscount,
  onAddDiscount,
  onEditPrice,
  compact = false,
  // Both default true so every existing call site keeps working unchanged -- these only go
  // false when Settings -> الكاشير has turned "تطبيق الخصومات" / "السماح بتعديل السعر يدوياً"
  // off, matching the platform's original unconditional behavior otherwise.
  showDiscountOption = true,
  showPriceEditOption = true,
}: {
  hasDiscount: boolean
  onAddDiscount: () => void
  onEditPrice: () => void
  compact?: boolean
  showDiscountOption?: boolean
  showPriceEditOption?: boolean
}) {
  const t = useTranslations("pos.cashier")
  const locale = useLocale() as Locale
  const [open, setOpen] = useState(false)
  if (!showDiscountOption && !showPriceEditOption) {
    return null
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("lineActions.moreAriaLabel")}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-md border",
            compact ? "size-6" : "size-7",
            hasDiscount
              ? "border-[#2563eb] bg-[#eff6ff] text-[#2563eb]"
              : "border-[#e8edf3] text-[#5b6b85]"
          )}
        >
          <EllipsisVertical className={compact ? "size-3" : "size-3.5"} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className={cn("w-48 gap-1 p-1.5", locale === "ar" ? "[direction:rtl]" : "[direction:ltr]")}
      >
        {showDiscountOption ? (
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onAddDiscount()
            }}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-right text-[12.5px] font-semibold hover:bg-[#f4f7fc]",
              HEADING
            )}
          >
            <Percent className="size-4 text-[#5b6b85]" />
            {t("lineActions.addItemDiscount")}
          </button>
        ) : null}
        {showPriceEditOption ? (
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onEditPrice()
            }}
            className={cn(
              "flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-right text-[12.5px] font-semibold hover:bg-[#f4f7fc]",
              HEADING
            )}
          >
            <Pencil className="size-4 text-[#5b6b85]" />
            {t("lineActions.editSellPrice")}
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

// A per-browser preference, not tied to any one sale -- read once on mount so a refresh or a trip
// to another screen and back lands the cashier exactly where they left the cart/products switch.
const CART_PREVIEW_STORAGE_KEY = "madar.pos.cartPreviewOpen"

function readStoredCartPreviewOpen(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(CART_PREVIEW_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

export default function CashierPage() {
  const t = useTranslations("pos.cashier")
  const loyaltyErrors = useTranslations("loyalty.errors")
  const locale = useLocale() as Locale
  const TIME_FORMAT = useMemo(() => timeFormatter(locale), [locale])
  const DATE_FORMAT = useMemo(() => dateFormatter(locale), [locale])
  const { currentUser } = useAuth()
  const { currentOrganization, currentWorkspace } = useWorkspace()

  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])

  // The organization's real configured tax rates (Settings -> الضرائب), not the hardcoded 15%
  // VAT_RATE fallback -- fetched once so this screen's own live total/change-due preview always
  // matches what POST /v1/pos/invoices will actually charge (invoices-service.ts's create()
  // resolves the exact same default rate and per-product overrides). autoApplyTax off zeroes
  // every line regardless of any override, mirroring the backend's own precedence exactly.
  const [taxRates, setTaxRates] = useState<TaxRate[]>([])
  useEffect(() => {
    taxRatesService
      .list()
      .then(setTaxRates)
      .catch(() => setTaxRates([]))
  }, [])
  const autoApplyTax = currentOrganization?.settings.taxAutoApplyToProducts !== false
  // Starts at VAT_RATE so the page has an immediate number to render before the fetch above
  // resolves, same reasoning as VAT_RATE's own comment.
  const vatRate = !autoApplyTax
    ? 0
    : (taxRates.find((rate) => rate.isDefault && rate.isActive)?.ratePercent ?? VAT_RATE * 100) /
      100
  const ratePercentById = useMemo(
    () =>
      new Map(
        taxRates.filter((rate) => rate.isActive).map((rate) => [rate.id, rate.ratePercent / 100])
      ),
    [taxRates]
  )
  // A cart line's own effective rate: its product's override if it has one and that override
  // still resolves to a real active rate, otherwise the organization's default -- identical
  // precedence to invoices-service.ts's create().
  const lineTaxRate = useCallback(
    (line: Pick<CartLine, "taxRateId">) => {
      if (!autoApplyTax) return 0
      if (line.taxRateId) {
        const overridden = ratePercentById.get(line.taxRateId)
        if (overridden !== undefined) return overridden
      }
      return vatRate
    },
    [autoApplyTax, ratePercentById, vatRate]
  )

  // Resolves one cart line's own discount (type/value/includesTax) to a plain currency amount --
  // the same treatment the order-wide `discount` memo below gives its own fields: a percentage is
  // computed against the line's raw (gross) subtotal, a fixed amount is converted from
  // tax-inclusive to net first when requested (using this line's own effective rate, not one
  // blanket VAT rate). Clamped to [0, lineNet] regardless of type -- exactly the same clamp
  // invoices-service.ts's create() independently applies to whatever number it receives here, so
  // the two never disagree about how much of this one line a discount can actually reach.
  const resolveLineDiscount = useCallback(
    (line: CartLine) => {
      const raw = Number(line.discountValue)
      if (!raw || raw <= 0) return 0
      const lineSubtotal = line.unitPrice * line.quantity
      const lineRate = lineTaxRate(line)
      const lineNet = line.priceIncludesTax ? lineSubtotal / (1 + lineRate) : lineSubtotal
      const amountOff =
        line.discountType === "percent"
          ? lineSubtotal * (Math.min(100, Math.max(0, raw)) / 100)
          : line.discountIncludesTax
            ? raw / (1 + lineRate)
            : raw
      return Math.round(Math.min(Math.max(0, amountOff), lineNet) * 100) / 100
    },
    [lineTaxRate]
  )

  // Real, persisted POS behavior settings (Settings -> الكاشير) -- see pos-settings-service.ts
  // on the backend for the exact defaults, every one of which matches this screen's own
  // hardcoded behavior before this settings page existed, so a workspace that never opens it
  // sees no change here either.
  const [posSettings, setPosSettings] = useState<PosSettings>(DEFAULT_POS_SETTINGS)
  const isOnline = useOnlineStatus()
  useEffect(() => {
    if (!currentWorkspace) return
    fetchWithOfflineFallback(
      currentWorkspace.id,
      "pos-settings",
      () => posSettingsService.get(),
      !isOnline
    )
      .then(setPosSettings)
      .catch(() => setPosSettings(DEFAULT_POS_SETTINGS))
    // Settings themselves decide whether offline mode is even on -- re-running this whenever
    // connectivity flips is what lets the very first online load prime the offline fallback that
    // a later outage then reads back, without the cashier needing to do anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id, isOnline])

  // One client-generated id per sale attempt, queued in IndexedDB on a network-level failure
  // instead of surfacing an error -- see features/pos/offline/.
  const offlineCheckout = useOfflineAwareCheckout(
    currentWorkspace?.id ?? null,
    posSettings.offlineModeEnabled
  )
  const pendingInvoices = usePendingInvoices(
    currentWorkspace?.id ?? null,
    posSettings.offlineModeEnabled
  )

  // --- Real shift status ---------------------------------------------------------------------

  const [shifts, setShifts] = useState<Shift[] | null>(null)
  const loadShifts = useCallback(() => {
    if (!currentWorkspace) return Promise.resolve()
    return fetchWithOfflineFallback(
      currentWorkspace.id,
      "shifts",
      () => posShiftsService.list(),
      !isOnline
    )
      .then(setShifts)
      .catch(() => setShifts([]))
  }, [currentWorkspace, isOnline])
  useEffect(() => {
    void loadShifts()
  }, [loadShifts])

  // A shift opened while offline (see startShift below) that hasn't synced to the server yet --
  // queued the same way an offline sale is (see features/pos/offline/offline-shift-queue.ts),
  // since opening one is exactly as much "write a real row" as completing a sale is. Without
  // this, a cashier who opened a shift offline and then reloaded the page would lose all record
  // of it (shifts, unlike products/settings, are a real backend row, not something this screen
  // can just assume) and get stuck unable to reopen one or sell anything -- confirmed live.
  const pendingShiftOpen = usePendingShiftOpen(
    currentWorkspace?.id ?? null,
    posSettings.offlineModeEnabled,
    () => void loadShifts()
  )
  const provisionalShift = useMemo((): Shift | null => {
    const queued = pendingShiftOpen.pending.find((item) => item.status !== "failed")
    if (!queued || !currentUser) return null
    return {
      id: queued.localId,
      shiftNumber: null,
      workspaceId: queued.payload.workspaceId,
      cashierUserId: queued.payload.cashierUserId,
      status: "open",
      openingCashAmount: queued.payload.openingCashAmount,
      openingNotes: queued.payload.openingNotes,
      openedAt: new Date(queued.createdAt).toISOString(),
      openedBy: currentUser.id,
      closingCashAmount: null,
      closingNotes: null,
      closedAt: null,
      closedBy: null,
    }
  }, [pendingShiftOpen.pending, currentUser])

  const myOpenShift = useMemo(
    () =>
      shifts?.find(
        (shift) =>
          shift.status === "open" &&
          shift.cashierUserId === currentUser?.id &&
          shift.workspaceId === currentWorkspace?.id
      ) ??
      provisionalShift ??
      null,
    [shifts, currentUser?.id, currentWorkspace?.id, provisionalShift]
  )

  const [isOpenShiftDialogOpen, setIsOpenShiftDialogOpen] = useState(false)
  const [openingCashAmount, setOpeningCashAmount] = useState("")
  const [openingShift, setOpeningShift] = useState(false)

  const startShift = async () => {
    if (!currentUser || !currentWorkspace) return
    setOpeningShift(true)
    const payload = {
      workspaceId: currentWorkspace.id,
      cashierUserId: currentUser.id,
      openingCashAmount: Number(openingCashAmount) || 0,
      openingNotes: null,
    }

    const queueOffline = async () => {
      await enqueueShiftOpen(crypto.randomUUID(), currentWorkspace.id, payload)
      void pendingShiftOpen.refresh()
      toast.success(t("toasts.shiftOpenedOffline"), {
        description: t("toasts.shiftOpenedOfflineDescription"),
      })
      setIsOpenShiftDialogOpen(false)
      setOpeningCashAmount("")
    }

    try {
      // Known offline already -- skip straight to queuing rather than waiting out a request that
      // cannot succeed, same as useOfflineAwareCheckout's own short-circuit for a sale.
      if (posSettings.offlineModeEnabled && !isOnline) {
        await queueOffline()
        return
      }

      await posShiftsService.open(payload)
      toast.success(t("toasts.shiftOpened"))
      setIsOpenShiftDialogOpen(false)
      setOpeningCashAmount("")
      await loadShifts()
    } catch (error) {
      if (posSettings.offlineModeEnabled && isNetworkLevelFailure(error)) {
        await queueOffline()
      } else {
        toast.error(t("toasts.shiftOpenFailed"))
      }
    } finally {
      setOpeningShift(false)
    }
  }

  // --- Real cash-drawer withdrawals/deposits, mid-shift -----------------------------------------
  // The dialog itself is shared with the shift detail page -- see CashMovementDialog.tsx.

  const [isCashMovementOpen, setIsCashMovementOpen] = useState(false)

  // --- Closing the open shift, right from its own badge -----------------------------------------
  // Same shared dialog the shifts list and shift detail page already use.

  const [isCloseShiftOpen, setIsCloseShiftOpen] = useState(false)

  // --- Real today's totals for this branch ---------------------------------------------------

  const [todaySummary, setTodaySummary] = useState<{
    totalCompletedAmount: number
    completedCount: number
  } | null>(null)
  const loadTodaySummary = () => {
    if (!currentWorkspace) return
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    void posInvoicesService
      .summary({ workspaceId: currentWorkspace.id, from: startOfDay.toISOString() })
      .then(setTodaySummary)
      .catch(() => setTodaySummary(null))
  }
  useEffect(() => {
    loadTodaySummary()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id])

  // --- Real products + categories -------------------------------------------------------------

  const [products, setProducts] = useState<ProductRecord[]>([])
  // Categories switched off in Products -> Categories, lowercased -- they and their products stay
  // out of the cashier. Cached like the products themselves, so it holds offline too.
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (!currentWorkspace) return
    void fetchWithOfflineFallback(
      currentWorkspace.id,
      "product-categories",
      () => productCategoryService.list(),
      !isOnline
    )
      .then((categories) =>
        setHiddenCategories(
          new Set(
            categories
              .filter((category) => category.status === "inactive")
              .map((category) => category.name.trim().toLowerCase())
          )
        )
      )
      .catch(() => setHiddenCategories(new Set()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id, isOnline])
  // A hidden category only leaves the browsing side of the screen (the categories panel and the
  // default grid). Searching by name/SKU or scanning a barcode still reaches its products, so a
  // cashier can always sell an item they know is there.
  const browsableProducts = useMemo(
    () =>
      hiddenCategories.size === 0
        ? products
        : products.filter(
            (product) => !hiddenCategories.has((product.category ?? "").trim().toLowerCase())
          ),
    [products, hiddenCategories]
  )
  const [loadingProducts, setLoadingProducts] = useState(true)
  useEffect(() => {
    if (!currentWorkspace) return
    setLoadingProducts(true)
    void fetchWithOfflineFallback(
      currentWorkspace.id,
      "products",
      () => productListService.listProducts(),
      !isOnline
    )
      .then(setProducts)
      .catch(() => setProducts([]))
      .finally(() => setLoadingProducts(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id, isOnline])

  // --- Promotions (the Promotions app): automatic discounts, applied per line on this device so
  // they keep working offline. The best matching promotion wins per line and stacks with the
  // cashier's own line discount; the server records what was applied (see invoices-service.ts).
  const promotionsEnabled = getActiveApplications(currentOrganization?.settings).includes(
    "promotions"
  )
  const [promotions, setPromotions] = useState<Promotion[]>([])
  // Promotions can start/stop by the hour -- re-check every minute.
  const [promotionClock, setPromotionClock] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setPromotionClock(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!currentWorkspace || !promotionsEnabled) {
      setPromotions([])
      return
    }
    void fetchWithOfflineFallback(
      currentWorkspace.id,
      "promotions",
      () => promotionService.listForCashier(),
      !isOnline
    )
      .then(setPromotions)
      .catch(() => setPromotions([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id, isOnline, promotionsEnabled])
  const productCategoryById = useMemo(
    () => new Map(products.map((product) => [product.id, product.category || null])),
    [products]
  )
  const linePromotion = useCallback(
    (line: CartLine): AppliedPromotion | null => {
      if (promotions.length === 0) return null
      return bestPromotionFor(
        promotions,
        {
          productId: line.productId,
          category: productCategoryById.get(line.productId) ?? null,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          priceIncludesTax: line.priceIncludesTax,
          taxRate: lineTaxRate(line),
        },
        promotionClock,
        currentWorkspace?.id ?? null
      )
    },
    [promotions, productCategoryById, lineTaxRate, promotionClock, currentWorkspace?.id]
  )
  // The promotion a product card shows (one unit at its listed price). A variable product's own
  // price may be 0 -- its variants carry the prices -- so it's matched at a nominal price just to
  // know a promotion covers it; its card then shows only the badge, not a crossed-out price.
  const productPromotion = useCallback(
    (product: ProductRecord): AppliedPromotion | null => {
      if (promotions.length === 0) return null
      const isVariable = product.productType === "variable"
      // Nothing to take off a free (0-priced) simple product.
      if (!isVariable && product.sellingPrice <= 0) return null
      return bestPromotionFor(
        promotions,
        {
          productId: product.id,
          category: product.category || null,
          unitPrice: isVariable && product.sellingPrice <= 0 ? 100 : product.sellingPrice,
          quantity: 1,
          priceIncludesTax: product.priceIncludesTax,
          taxRate: lineTaxRate(product),
        },
        promotionClock,
        currentWorkspace?.id ?? null
      )
    },
    [promotions, lineTaxRate, promotionClock, currentWorkspace?.id]
  )

  // The line's whole discount -- the cashier's own plus the promotion's -- clamped to the line's
  // net, exactly as invoices-service.ts's create() does.
  const lineTotalDiscount = useCallback(
    (line: CartLine) => {
      const lineSubtotal = line.unitPrice * line.quantity
      const lineNet = line.priceIncludesTax ? lineSubtotal / (1 + lineTaxRate(line)) : lineSubtotal
      const combined = resolveLineDiscount(line) + (linePromotion(line)?.netDiscount ?? 0)
      return Math.round(Math.min(combined, lineNet) * 100) / 100
    },
    [resolveLineDiscount, linePromotion, lineTaxRate]
  )

  // Warms the per-product variant-detail cache (see openVariantPicker/handleScanFallback below)
  // for every variable product up front, instead of waiting for a cashier to have happened to
  // open each one at least once while online -- without this, "offline mode works" would really
  // only mean "offline mode works for whichever handful of products someone already clicked
  // through," which isn't a realistic expectation for a real catalog. Only runs while online
  // (nothing to warm the cache FROM otherwise); a small sequential batch size keeps this from
  // firing dozens of requests at once on a large catalog. Best-effort throughout -- a product
  // this can't reach stays exactly as uncached as it already was, no worse off.
  useEffect(() => {
    if (!isOnline || !posSettings.offlineModeEnabled || !currentWorkspace || products.length === 0)
      return
    let cancelled = false
    const workspaceId = currentWorkspace.id
    const variableProductIds = products
      .filter((product) => product.productType === "variable")
      .map((product) => product.id)

    async function warmCache() {
      const BATCH_SIZE = 3
      for (let i = 0; i < variableProductIds.length; i += BATCH_SIZE) {
        if (cancelled) return
        const batch = variableProductIds.slice(i, i + BATCH_SIZE)
        await Promise.all(
          batch.map((id) =>
            fetchWithOfflineFallback(
              workspaceId,
              `product-detail:${id}`,
              () => productListService.getProduct(id),
              false
            ).catch(() => {})
          )
        )
      }
    }

    void warmCache()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, posSettings.offlineModeEnabled, currentWorkspace?.id, products])

  // Built from whatever categories the real products actually carry -- not a fixed list, since
  // pos_invoices/products has no seeded taxonomy to match a fixed set against.
  const categories = useMemo(() => {
    const set = new Set(browsableProducts.map((product) => product.category).filter(Boolean))
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ar"))
  }, [browsableProducts])

  const [selectedCategory, setSelectedCategory] = useState("all")
  const [search, setSearch] = useState("")
  // Lets a cashier switch to a clear, focused view of everything already in the cart -- useful
  // once it's grown long enough that the small always-visible cart panel gets hard to scan -- and
  // back to browsing products, the same two-icon switch this replaced. Persisted to localStorage
  // (per-browser, not per-sale) so a page refresh or a trip to another screen and back to the
  // cashier keeps whichever view the cashier was actually looking at -- only switching the grid
  // icon itself, or picking a category, ever forces it back to the products board (see
  // selectCategory below and the grid button's own onClick).
  const [isCartPreviewOpen, setIsCartPreviewOpenState] = useState(readStoredCartPreviewOpen)
  const setIsCartPreviewOpen = useCallback((next: boolean) => {
    setIsCartPreviewOpenState(next)
    try {
      window.localStorage.setItem(CART_PREVIEW_STORAGE_KEY, String(next))
    } catch {
      // Best-effort only -- losing this preference across a reload isn't worth surfacing an
      // error over (a private window, blocked site data, etc.).
    }
  }, [])

  // Settings -> الكاشير -> "زر عرض الشبكة" / "زر عرض القائمة" -- when one of the two view
  // buttons is turned off, force the OTHER view instead of leaving the cashier stuck on a view
  // whose own switch-back button no longer exists. Both off is a real, if unlikely,
  // configuration -- there's simply no button to switch either way then, so whichever view is
  // already active just stays.
  useEffect(() => {
    // The `&& posSettings.show*View` guard on the DESTINATION view is what matters here -- with
    // both off, switching away from whichever view is active would just flip it back next
    // render (its own condition would then fire), an infinite loop React actually throws on
    // ("Maximum update depth exceeded"), confirmed live. Only ever switch toward a view that's
    // still actually enabled.
    if (!posSettings.showListView && isCartPreviewOpen && posSettings.showGridView) {
      setIsCartPreviewOpen(false)
    } else if (!posSettings.showGridView && !isCartPreviewOpen && posSettings.showListView) {
      setIsCartPreviewOpen(true)
    }
  }, [posSettings.showGridView, posSettings.showListView, isCartPreviewOpen, setIsCartPreviewOpen])

  const searchInputRef = useRef<HTMLInputElement>(null)

  // Picking a category is a browsing action -- it only makes sense against the products board, so
  // it always jumps back there even if the cart view was open. The cart view otherwise stays up
  // for as long as the cashier left it that way (switching categories on its own never touches
  // it), which is what lets a cashier flip to it, glance at a long cart, and not have it get
  // silently swapped back by anything except this or the grid icon itself.
  function selectCategory(category: string) {
    setSelectedCategory(category)
    setIsCartPreviewOpen(false)
  }

  // A barcode scanner is just a very fast keyboard: it types the SKU then sends Enter on its
  // own, with no click ever touching the search box. Focus it as soon as the page opens (and
  // again once a sale completes, below) so a cashier can scan immediately without reaching for
  // the mouse. Depends on `shifts` (null while the page's own "جارٍ التحميل" screen is still
  // showing, before the search box even exists in the DOM) so this actually fires once the real
  // page mounts, not just once on the very first (loading) render.
  useEffect(() => {
    if (shifts === null) return
    searchInputRef.current?.focus()
  }, [shifts])

  // --- Auto parts plugin ---------------------------------------------------------------------
  // For a shop of car parts and oils (features/autoparts): the search also finds a part by its
  // number or another number of it, the row under the search box shows only the parts that fit
  // a car, and the customer's car goes on the sale.
  const autopartsOn = usePluginEnabled("autoparts") === true
  const partsIndex = useAutoPartsIndex(autopartsOn)
  const [carFilter, setCarFilter] = useState<CarFilter | null>(null)
  const [saleVehicle, setSaleVehicle] = useState<SaleVehicle | null>(null)
  // What a product's tile says under its name: the part's number and shelf, else its SKU.
  const productCode = (product: ProductRecord) => {
    const part = partsIndex?.get(product.id)
    if (!part?.partNumber) return `SKU: ${product.sku || "—"}`
    // Each code keeps its own direction beside the Arabic word.
    return (
      <span className="flex flex-wrap gap-x-1.5">
        <bdi dir="ltr" className="whitespace-nowrap">
          {part.partNumber}
        </bdi>
        {part.shelf ? (
          <span className="whitespace-nowrap">
            {`${locale === "ar" ? "رف" : "Shelf"} `}
            <bdi dir="ltr">{part.shelf}</bdi>
          </span>
        ) : null}
      </span>
    )
  }

  const filteredProducts = useMemo(() => {
    const query = search.trim()
    // Searching by car needs a make at least.
    const car = carFilter?.make.trim() ? carFilter : null
    return (query || car ? products : browsableProducts).filter((product) => {
      const part = partsIndex?.get(product.id)
      const matchesCategory = selectedCategory === "all" || product.category === selectedCategory
      const matchesQuery =
        !query ||
        product.name.includes(query) ||
        product.sku.includes(query) ||
        partMatchesQuery(part, query)
      const matchesCar = !car || partFitsCar(part, car)
      return matchesCategory && matchesQuery && matchesCar && product.status === "Active"
    })
  }, [products, browsableProducts, selectedCategory, search, partsIndex, carFilter])

  // The local product list only ever carries a variable product's PARENT sku -- each real
  // combination (product_variants.sku) has its own code the aggregated list never includes, so
  // a code that doesn't match anything here isn't necessarily unknown; it may just be one of
  // those. Falls back to a real lookup (productListService.lookupBySku) rather than giving up,
  // and resolves straight to that exact variant on a hit instead of opening the picker -- the
  // whole point of scanning that specific code was to skip picking it by hand.
  async function handleScanFallback(sku: string) {
    const lookup = await productListService.lookupBySku(sku).catch(() => null)
    if (!lookup) return

    const parent = products.find((product) => product.id === lookup.productId)
    if (!parent || parent.status !== "Active") return

    if (posSettings.playScanSound) playScanBeep()

    if (!lookup.variantId) {
      if (parent.productType === "variable") {
        void openVariantPicker(parent)
      } else {
        addToCart(parent)
      }
      setSearch("")
      return
    }

    try {
      const detail = await fetchWithOfflineFallback(
        currentWorkspace?.id ?? "no-workspace",
        `product-detail:${parent.id}`,
        () => productListService.getProduct(parent.id),
        !isOnline
      )
      const variant = detail.variants.find((entry) => entry.id === lookup.variantId)
      if (!variant) return
      addToCart(parent, {
        id: variant.id,
        label: variant.optionValues.join(" / "),
        unitPrice: variant.price,
      })
      setSearch("")
    } catch {
      toast.error(t("toasts.variantLoadFailed"))
    }
  }

  // The keys typed in the search box, to rebuild a scan typed with the keyboard set to Arabic.
  const scanKeys = useRef(createScanKeyBuffer())

  // Enter is what a scanner sends right after typing the code -- an exact SKU match adds the
  // product straight to the cart and clears the box for the next scan, instead of leaving the
  // scanned code sitting in the search field as a name/SKU filter.
  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      scanKeys.current.key(event)
      return
    }
    // This exact-SKU-on-Enter fast path is what a real barcode gun's input looks like -- typing
    // a full SKU by hand and pressing Enter is indistinguishable from it, so "تفعيل قارئ
    // الباركود" off narrows to just this shortcut rather than the search box itself (which stays
    // usable for manual lookups either way via the suggestion dropdown below).
    if (!posSettings.enableBarcodeScanner) return
    // With the keyboard set to Arabic a scanner's "SKU-1" arrives as "سنع-1": use the Latin text
    // of the keys it pressed instead (lib/scanner-keys).
    const typed = search.trim()
    const latin = hasArabic(typed) ? scanKeys.current.text() : ""
    scanKeys.current.reset()
    const query = latin || typed
    if (!query) return

    // A part's own number (or another number of it) typed or scanned in full is the part.
    const partProductId = findPartByNumber(partsIndex, query)?.productId
    const match =
      products.find((product) => product.status === "Active" && product.sku === query) ??
      (partProductId
        ? products.find((product) => product.status === "Active" && product.id === partProductId)
        : undefined)
    if (!match) {
      void handleScanFallback(query)
      return
    }

    event.preventDefault()
    if (posSettings.playScanSound) playScanBeep()
    // A variable product's own SKU is its PARENT's -- each real combination has its own SKU the
    // aggregated product list here doesn't carry, so an exact match on the parent can never mean
    // "this one specific combination" was scanned. Ask which one, same as clicking its tile would.
    if (match.productType === "variable") {
      void openVariantPicker(match)
    } else {
      addToCart(match)
    }
    setSearch("")
  }

  // A live type-ahead dropdown under the search box itself -- lets a cashier see and pick a
  // match without first looking down at the (possibly hidden, if cart view is open) products
  // board below. Only shown while the box actually has focus, and only for the first handful of
  // matches -- this is a quick-pick shortcut, not a second copy of the full grid.
  const [isSearchFocused, setIsSearchFocused] = useState(false)
  const searchSuggestions = useMemo(
    () => (search.trim() ? filteredProducts.slice(0, 6) : []),
    [search, filteredProducts]
  )

  function selectSearchSuggestion(product: ProductRecord) {
    if (product.productType === "variable") {
      void openVariantPicker(product)
    } else {
      addToCart(product)
    }
    setSearch("")
    searchInputRef.current?.focus()
  }

  // Quick "product doesn't exist yet" escape hatch, reachable straight from the search box's own
  // empty-results state -- a cashier facing a walk-in item that was never catalogued shouldn't
  // have to leave the till and go create it from the Products page first. Creates a real
  // pos_products row via the same POST /v1/products the Products page itself uses, then drops the
  // new product straight into both the local catalog list and the current cart.
  const [isQuickAddProductOpen, setIsQuickAddProductOpen] = useState(false)
  const [quickAddName, setQuickAddName] = useState("")
  const [quickAddSku, setQuickAddSku] = useState("")
  const [quickAddCategory, setQuickAddCategory] = useState("")
  const [quickAddStock, setQuickAddStock] = useState("")
  const [quickAddPrice, setQuickAddPrice] = useState("")
  const [quickAddPriceIncludesTax, setQuickAddPriceIncludesTax] = useState(false)
  const [savingQuickAddProduct, setSavingQuickAddProduct] = useState(false)

  function openQuickAddProduct(prefillName: string) {
    setQuickAddName(prefillName)
    setQuickAddSku("")
    // Left unset on purpose -- the combobox shows "غير محدد" (see its placeholder below) rather
    // than silently pre-picking one of the store's real categories for the cashier. Only stock
    // quantity gets a real prefilled default (see submitQuickAddProduct for the category's own
    // fallback, used only if this is truly never touched).
    setQuickAddCategory("")
    setQuickAddStock("1")
    setQuickAddPrice("")
    setQuickAddPriceIncludesTax(false)
    setIsQuickAddProductOpen(true)
  }

  // Same searchable/creatable combobox the full Add Product page's own category field uses (see
  // AddProduct.tsx) -- lets a cashier pick one of the store's real existing categories, or type a
  // new one on the spot exactly the same way that page's "إضافة فئة ..." option works. A real,
  // always-present "غير محدد" entry (value "") sits at the top of the list -- without it, once a
  // cashier picked a real category there was no way back to the unset state shown when the dialog
  // first opens; this makes that state a normal, clickable choice instead of just an initial one.
  const quickAddCategoryOptions = useMemo<AppSearchableSelectOption[]>(() => {
    const extra =
      quickAddCategory.trim() !== "" && !categories.includes(quickAddCategory)
        ? [quickAddCategory]
        : []
    return [
      { value: "", label: t("quickAddDialog.categoryUnspecified") },
      ...[...extra, ...categories].map((category) => ({ value: category, label: category })),
    ]
  }, [categories, quickAddCategory, t])

  const submitQuickAddProduct = async () => {
    const name = quickAddName.trim()
    if (!name) {
      toast.error(t("toasts.productNameRequired"))
      return
    }
    const price = Number(quickAddPrice)
    if (!Number.isFinite(price) || price < 0) {
      toast.error(t("toasts.priceRequired"))
      return
    }
    // The persisted category name stays this fixed Arabic string regardless of UI locale when
    // left unset -- it's stored product data (shows up in every locale's category filters later),
    // not display text; only the dropdown's own label above is translated.
    const category = quickAddCategory.trim() || "غير محدد"
    const stockQuantity = Math.max(0, Math.trunc(Number(quickAddStock) || 0))
    // A barcode-less walk-in item still needs a stock code for this product type -- generated
    // rather than left blank, since typing one by hand is exactly the friction this dialog exists
    // to skip.
    const sku = quickAddSku.trim() || `POS-${Date.now()}`
    setSavingQuickAddProduct(true)
    try {
      const created = await productListService.createProduct({
        productType: "simple",
        name,
        sku,
        category,
        description: "",
        status: "active",
        baseUnit: null,
        sellPrice: price,
        costPrice: null,
        stockQuantity,
        minStock: null,
        imageUrls: [],
        attributes: {},
        components: [],
        variantOptions: [],
        variants: [],
        taxRateId: null,
        priceIncludesTax: quickAddPriceIncludesTax,
        // A walk-in item added mid-sale belongs to whichever branch is actually running this
        // register -- the same workspace the invoice itself is about to be created under.
        workspaceId: currentWorkspace?.id ?? null,
      })
      // POST /v1/products only ever echoes back the fields it itself decided (id/status/tax
      // settings) -- sellPrice/category/stock aren't among them, so what was just submitted is
      // carried over by hand rather than re-fetched.
      const newProduct: ProductRecord = {
        id: created.id,
        name: created.name,
        sku: created.sku ?? sku,
        category,
        status: "Active",
        availableStock: stockQuantity,
        costPrice: null,
        sellingPrice: price,
        currency: "SAR",
        platform: "Madar",
        productType: created.productType,
        baseUnit: null,
        taxRateId: created.taxRateId,
        priceIncludesTax: created.priceIncludesTax,
        image: null,
        activityDate: new Date().toISOString(),
        isNative: true,
      }
      setProducts((current) => [...current, newProduct])
      addToCart(newProduct)
      toast.success(t("toasts.productAdded"))
      setIsQuickAddProductOpen(false)
      setSearch("")
      searchInputRef.current?.focus()
    } catch {
      toast.error(t("toasts.productAddFailed"))
    } finally {
      setSavingQuickAddProduct(false)
    }
  }

  // Lets a cashier type an exact quantity instead of clicking +/- one at a time -- kept as
  // per-line draft text (rather than binding the input straight to line.quantity) so clearing the
  // field to retype a new number doesn't get read as "quantity 0" and delete the line before the
  // cashier finishes typing.
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({})

  function handleQuantityInputChange(key: string, raw: string) {
    const parsed = Number(raw)
    if (raw.trim() !== "" && Number.isInteger(parsed) && parsed >= 1) {
      updateQuantity(key, parsed)
      setQuantityDrafts((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
    } else {
      setQuantityDrafts((current) => ({ ...current, [key]: raw }))
    }
  }

  function handleQuantityInputBlur(key: string) {
    setQuantityDrafts((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  // --- Cart ------------------------------------------------------------------------------------

  const [cart, setCart] = useState<CartLine[]>([])

  // A variable product's own id is never a unique cart-line identity by itself -- two different
  // variants (Red/L and Blue/M) must stay two separate lines with their own quantities, not
  // collapse into one. Every cart lookup/update below (and every JSX call site that used to key
  // directly off line.productId) uses this instead.
  function lineKey(line: Pick<CartLine, "productId" | "variantId">): string {
    return line.variantId ? `${line.productId}::${line.variantId}` : line.productId
  }

  function addToCart(
    product: ProductRecord,
    variant?: { id: string; label: string; unitPrice: number | null }
  ) {
    const variantId = variant?.id ?? null
    const key = variantId ? `${product.id}::${variantId}` : product.id
    setCart((current) => {
      const existing = current.find((line) => lineKey(line) === key)
      if (existing) {
        return current.map((line) =>
          lineKey(line) === key ? { ...line, quantity: line.quantity + 1 } : line
        )
      }
      return [
        ...current,
        {
          productId: product.id,
          variantId,
          variantLabel: variant?.label ?? null,
          productName: product.name,
          unitPrice: variant?.unitPrice ?? product.sellingPrice,
          quantity: 1,
          taxRateId: product.taxRateId,
          priceIncludesTax: product.priceIncludesTax,
          discountType: "percent",
          discountValue: "",
          discountIncludesTax: true,
        },
      ]
    })
  }

  function updateQuantity(key: string, quantity: number) {
    if (quantity <= 0) {
      setCart((current) => current.filter((line) => lineKey(line) !== key))
      return
    }
    setCart((current) =>
      current.map((line) => (lineKey(line) === key ? { ...line, quantity } : line))
    )
  }

  function clearCart() {
    setCart([])
  }

  // A "variable" product (size/color etc.) carries no stock and no single price of its own --
  // GET /v1/products (the list this whole grid is built from) deliberately collapses it down to
  // an aggregate stock/price, so which exact combination is being sold has to be asked for
  // separately, right before it's added to the cart. Fetched fresh on every open (not cached
  // alongside `products`) since a variant's own stock/price can change between page load and the
  // moment a cashier actually picks one.
  const [variantPickerProduct, setVariantPickerProduct] = useState<ProductRecord | null>(null)
  const [variantPickerDetail, setVariantPickerDetail] = useState<ProductDetail | null>(null)
  const [loadingVariantPicker, setLoadingVariantPicker] = useState(false)

  async function openVariantPicker(product: ProductRecord) {
    setVariantPickerProduct(product)
    setVariantPickerDetail(null)
    setLoadingVariantPicker(true)
    try {
      // Offline, falls back to this exact product's last-cached detail (see
      // features/pos/offline/cached-data.ts) -- only ever populated once this picker, or the
      // barcode scan-fallback below, has successfully opened it while online at least once. A
      // variable product never opened before offline is the same disclosed gap as an unrecognized
      // barcode scan: nothing to fall back to, the error toast is the honest outcome.
      const detail = await fetchWithOfflineFallback(
        currentWorkspace?.id ?? "no-workspace",
        `product-detail:${product.id}`,
        () => productListService.getProduct(product.id),
        !isOnline
      )
      setVariantPickerDetail(detail)
    } catch {
      toast.error(t("toasts.variantsLoadFailed"))
      setVariantPickerProduct(null)
    } finally {
      setLoadingVariantPicker(false)
    }
  }

  function pickVariant(variant: ProductDetail["variants"][number]) {
    if (!variantPickerProduct) return
    addToCart(variantPickerProduct, {
      id: variant.id,
      label: variant.optionValues.join(" / "),
      unitPrice: variant.price,
    })
    setVariantPickerProduct(null)
    setVariantPickerDetail(null)
  }

  const subtotal = cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)

  // --- Checkout ---------------------------------------------------------------------------------

  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false)
  const [customerName, setCustomerName] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  // A real customer this sale is attributed to -- only ever set from an actual native ("Madar")
  // customer record (picking a synced storefront customer, or free-typing the name, leaves this
  // null). Required for any "credit" (آجل) or "prepaid" (محفظة العميل) amount, since both move a
  // real balance on that customer's own account. selectedCustomer carries their real
  // accountBalance for the checkout dialog's live context panel.
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null)
  // --- Loyalty (the Loyalty app): the customer's points on the sale and a reward used as a
  // discount. A reward belongs to the customer it was chosen for, so changing or clearing the
  // customer drops it; it needs the server, so it is never offered offline.
  const loyaltyEnabled = getActiveApplications(currentOrganization?.settings).includes("loyalty")
  const [chosenLoyaltyReward, setChosenLoyaltyReward] = useState<CashierReward | null>(null)
  const [loyaltyRefresh, setLoyaltyRefresh] = useState(0)
  const loyaltyReward =
    loyaltyEnabled && isOnline && chosenLoyaltyReward?.customerId === customerId
      ? chosenLoyaltyReward
      : null
  // Committed discount configuration -- what the sale actually uses. A percentage is always
  // equivalent whether or not it's "of the tax-inclusive total" (tax scales both sides the same
  // way), so discountIncludesTax only changes the math for a fixed SAR value: it means the typed
  // amount is meant to come off the tax-INCLUSIVE total, so what actually gets subtracted from
  // the pre-tax subtotal is discountValue / (1 + VAT_RATE) -- see the `discount` memo below.
  const [isDiscountDialogOpen, setIsDiscountDialogOpen] = useState(false)
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent")
  const [discountValue, setDiscountValue] = useState("")
  const [discountIncludesTax, setDiscountIncludesTax] = useState(true)
  // Draft copies edited inside the dialog -- only committed to the state above on "تأكيد", so
  // opening the dialog and cancelling never silently changes the discount already applied.
  const [draftDiscountType, setDraftDiscountType] = useState<"percent" | "fixed">("percent")
  const [draftDiscountValue, setDraftDiscountValue] = useState("")
  const [draftDiscountIncludesTax, setDraftDiscountIncludesTax] = useState(true)
  // Same open/draft/commit pattern as the order-wide discount above, scoped to one cart line --
  // lineDiscountTargetId is that line's productId, or null when the dialog is closed.
  const [lineDiscountTargetId, setLineDiscountTargetId] = useState<string | null>(null)
  const [draftLineDiscountType, setDraftLineDiscountType] = useState<"percent" | "fixed">("percent")
  const [draftLineDiscountValue, setDraftLineDiscountValue] = useState("")
  const [draftLineDiscountIncludesTax, setDraftLineDiscountIncludesTax] = useState(true)

  function openLineDiscountDialog(line: CartLine) {
    setLineDiscountTargetId(lineKey(line))
    setDraftLineDiscountType(line.discountType)
    setDraftLineDiscountValue(line.discountValue)
    setDraftLineDiscountIncludesTax(line.discountIncludesTax)
  }

  function confirmLineDiscount() {
    if (!lineDiscountTargetId) return
    setCart((current) =>
      current.map((line) =>
        lineKey(line) === lineDiscountTargetId
          ? {
              ...line,
              discountType: draftLineDiscountType,
              discountValue: draftLineDiscountValue,
              discountIncludesTax: draftLineDiscountIncludesTax,
            }
          : line
      )
    )
    setLineDiscountTargetId(null)
  }

  function removeLineDiscount(key: string) {
    setCart((current) =>
      current.map((line) => (lineKey(line) === key ? { ...line, discountValue: "" } : line))
    )
  }

  // Lets a cashier override one line's own unit price for just this sale -- a one-off markdown or
  // negotiated price, say -- without touching the product's own catalogue price (products state,
  // ProductRecord.sellingPrice) at all. Only this cart line's own snapshot changes; the next time
  // this product is added fresh, addToCart reads the real, unaffected catalogue price again.
  const [priceEditTargetId, setPriceEditTargetId] = useState<string | null>(null)
  const [draftSellPrice, setDraftSellPrice] = useState("")

  function openPriceEditDialog(line: CartLine) {
    setPriceEditTargetId(lineKey(line))
    setDraftSellPrice(String(line.unitPrice))
  }

  function confirmPriceEdit() {
    if (!priceEditTargetId) return
    const price = Number(draftSellPrice)
    if (!Number.isFinite(price) || price < 0) {
      toast.error(t("toasts.priceRequired"))
      return
    }
    setCart((current) =>
      current.map((line) =>
        lineKey(line) === priceEditTargetId
          ? { ...line, unitPrice: Math.round(price * 100) / 100 }
          : line
      )
    )
    setPriceEditTargetId(null)
  }

  // One entry per enabled payment method, keyed by code -- an invoice can now be split across
  // more than one, so this replaces the old single `paymentMethodCode` selection.
  const [paymentAmounts, setPaymentAmounts] = useState<Record<string, string>>({})
  const [paymentMethods, setPaymentMethods] = useState<
    Array<{ code: string; name: string; subtitle: string; kind: PaymentKind }>
  >([])
  // Wallet ("prepaid") and deferred ("credit"/آجل) both check a customer's live balance
  // server-side (see invoices-service.ts's prepaidAmount/deferredAmount) -- offline, that balance
  // can only ever be stale, and checking it on two different offline terminals risks double-
  // spending it. Hidden here, not just blocked at submit time, so the cashier sees the
  // restriction up front rather than picking one and having it fail.
  const checkoutPaymentMethods = useMemo(
    () =>
      posSettings.offlineModeEnabled && !isOnline
        ? paymentMethods.filter((method) => method.kind !== "credit" && method.kind !== "prepaid")
        : paymentMethods,
    [paymentMethods, posSettings.offlineModeEnabled, isOnline]
  )
  const [checkingOut, setCheckingOut] = useState(false)
  // The just-issued invoice, rendered into the hidden #zatca-print-invoice target right after
  // checkout so the browser's print dialog opens straight onto the real receipt -- a real
  // response from POST /v1/pos/invoices, not cart state, so it stays correct even after the cart
  // itself is cleared for the next sale. successQrDataUrl is generated once, up front (see
  // completeCheckout), so window.print() never fires before the QR image is actually ready.
  const [successInvoice, setSuccessInvoice] = useState<Invoice | null>(null)
  // The sale whose receipt is being sent on WhatsApp by hand (no customer mobile at checkout, or
  // a retry after a failed send).
  const [whatsAppInvoice, setWhatsAppInvoice] = useState<Invoice | null>(null)

  // Sends a just-completed sale's receipt to the customer on WhatsApp (as a PDF), in the
  // background -- the sale is already done either way. With no mobile entered at checkout the
  // cashier is asked for one; a queued offline sale has nothing to send until it syncs.
  // "Both" in Settings -> طريقة تسليم الفاتورة: the cashier picks print or WhatsApp per sale.
  const [deliveryChoiceInvoice, setDeliveryChoiceInvoice] = useState<Invoice | null>(null)

  // Settings -> الكاشير -> نوع الطباعة: a sale prints as a thermal receipt or an A4 page. Returns and
  // exchanges always print thermal (their credit note has no A4 layout).
  const printSaleOnA4 = posSettings.printFormat === "a4"

  // Phones and tablets: the pinned cart bar steps aside while the cart itself is on screen, so it
  // never covers the cart's own checkout and quick-action buttons.
  const [cartInView, setCartInView] = useState(false)
  // A callback ref, not a lookup on mount: the cart only renders once the page has loaded.
  const [cartSection, setCartSection] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!cartSection || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), {
      threshold: [0, 0.15],
    })
    observer.observe(cartSection)
    return () => observer.disconnect()
  }, [cartSection])
  const printReceipt = () => {
    window.setTimeout(() => {
      if (printSaleOnA4) printA4Invoice()
      else printThermalReceipt("zatca-print-invoice")
      // window.print() blocks until the print dialog closes, so this runs right as the cashier
      // lands back on the POS screen -- ready for the next barcode scan with no click needed.
      searchInputRef.current?.focus()
    }, 150)
  }

  // The store connected its own business number (Settings -> WhatsApp -> رقمك التجاري): every
  // sale with a customer mobile is then sent from that number by Madar itself, as a PDF, in the
  // background -- no WhatsApp window, whatever the print setting is.
  const [businessWhatsApp, setBusinessWhatsApp] = useState(false)
  useEffect(() => {
    let active = true
    // Sending from the business number comes with the WhatsApp messaging app; without it the
    // sale falls back to the usual delivery (print or the cashier's own WhatsApp).
    Promise.all([whatsAppConnectionService.get(), whatsAppConnectionService.plan()])
      .then(([overview, plan]) => {
        if (active) {
          setBusinessWhatsApp(
            plan.autoSend &&
              overview.sendMode === "business" &&
              overview.connection?.status === "connected"
          )
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  const sendsFromBusinessNumber = (invoice: Invoice) =>
    businessWhatsApp && !!invoice.customerPhone && !!toWhatsAppNumber(invoice.customerPhone)
  const sendFromBusinessNumber = (invoice: Invoice) => {
    if (!sendsFromBusinessNumber(invoice) || !invoice.customerPhone) return
    const phone = invoice.customerPhone
    posInvoicesService
      .sendInvoiceWhatsApp(invoice.id, phone)
      .then(() =>
        toast.success(
          locale === "ar"
            ? `أُرسلت الفاتورة ${invoice.invoiceNumber} على واتساب إلى ${phone}`
            : `Invoice ${invoice.invoiceNumber} sent on WhatsApp to ${phone}`
        )
      )
      .catch((error: unknown) =>
        toast.error(
          locale === "ar"
            ? `لم تُرسل الفاتورة ${invoice.invoiceNumber} على واتساب`
            : `Invoice ${invoice.invoiceNumber} wasn't sent on WhatsApp`,
          {
            description: error instanceof AppError ? error.message : undefined,
            action: {
              label: locale === "ar" ? "إرسال يدوي" : "Send by hand",
              onClick: () => setWhatsAppInvoice(invoice),
            },
          }
        )
      )
  }

  // "WhatsApp only": straight to the customer's chat in the cashier's own WhatsApp, with the
  // invoice link ready to send. With no valid number on the sale -- or a browser that blocks the
  // new window -- the share dialog asks for it / offers the button instead.
  const deliverOnWhatsApp = (invoice: Invoice, queuedOffline: boolean) => {
    if (queuedOffline) {
      toast.info(t("toasts.whatsappOffline"))
      return
    }
    const number = invoice.customerPhone ? toWhatsAppNumber(invoice.customerPhone) : null
    if (!number) {
      setWhatsAppInvoice(invoice)
      return
    }
    // Opened now, inside the checkout click, so the browser allows it; pointed at WhatsApp once
    // the message is ready.
    const opened = window.open("", "_blank")
    posInvoicesService
      .getInvoiceWhatsAppLink(invoice.id)
      .then((link) => {
        const url = whatsAppUrl(number, link.message)
        if (opened && !opened.closed) opened.location.href = url
        else setWhatsAppInvoice(invoice)
      })
      .catch(() => {
        opened?.close()
        setWhatsAppInvoice(invoice)
      })
  }

  const [successQrDataUrl, setSuccessQrDataUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!isCheckoutOpen) return
    // A fast cashier can complete the whole sale (which clears paymentAmounts/the cart) before
    // this list() call resolves -- without this guard, the stale .then() below would land after
    // close and overwrite that just-cleared state with a prefilled amount again, right as the
    // dialog was supposed to be done with. The effect's own cleanup (fires on close or unmount)
    // flips this so the callback can tell it's no longer for the open dialog it started as.
    let isCurrent = true
    void fetchWithOfflineFallback(
      currentWorkspace?.id ?? "no-workspace",
      "payment-methods",
      () => posPaymentMethodsService.list(),
      !isOnline
    )
      .then((methods) => {
        if (!isCurrent) return
        const enabled = methods.filter((method) => method.enabled)
        setPaymentMethods(
          enabled.map((method) => ({
            code: method.code,
            name: method.name,
            subtitle: method.subtitle,
            kind: method.kind,
          }))
        )

        // Settings -> الكاشير -> "الاحتفاظ بآخر وسيلة دفع" / "إظهار شاشة الدفع السريع" -- both
        // land here as "pre-fill one method with the full total the moment the dialog opens,"
        // just from a different source for which method: the last one this browser actually
        // used (localStorage, per-till, not a real backend record), or simply the first enabled
        // one when there's no real "last" to remember yet.
        if (posSettings.rememberLastPaymentMethod) {
          const lastCode = window.localStorage.getItem(LAST_PAYMENT_METHOD_STORAGE_KEY)
          const remembered = lastCode ? enabled.find((method) => method.code === lastCode) : null
          if (remembered) {
            setPaymentAmounts({ [remembered.code]: total.toFixed(2) })
            return
          }
        }
        if (posSettings.showQuickPaymentScreen && enabled.length > 0) {
          setPaymentAmounts({ [enabled[0].code]: total.toFixed(2) })
        }
      })
      .catch(() => {
        if (isCurrent) setPaymentMethods([])
      })
    return () => {
      isCurrent = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCheckoutOpen])

  const manualDiscount = useMemo(() => {
    const raw = Number(discountValue)
    if (!raw || raw <= 0) return 0
    if (discountType === "percent") {
      const percent = Math.min(100, Math.max(0, raw))
      return Math.round(subtotal * (percent / 100) * 100) / 100
    }
    const amountOffSubtotal = discountIncludesTax ? raw / (1 + vatRate) : raw
    return Math.round(Math.min(Math.max(0, amountOffSubtotal), subtotal) * 100) / 100
  }, [discountType, discountValue, discountIncludesTax, subtotal, vatRate])
  // What a loyalty reward takes off, as a pre-tax amount like the cashier's own discount above.
  // A reward that names products covers only those lines: a percent is of their value, an
  // amount is capped at it, and a free item is one unit of the cheapest covered line. An amount
  // is what the customer sees come off the total, so it is turned back into its pre-tax part.
  const rewardDiscount = useMemo(() => {
    if (!loyaltyReward) return 0
    const covered = cart
      .filter(
        (line) =>
          !loyaltyReward.restricted ||
          (line.productId !== null && loyaltyReward.productIds.includes(line.productId))
      )
      .map((line) => {
        const lineSubtotal = line.unitPrice * line.quantity
        const rate = lineTaxRate(line)
        const net =
          (line.priceIncludesTax ? lineSubtotal / (1 + rate) : lineSubtotal) -
          lineTotalDiscount(line)
        return {
          net: Math.max(0, net),
          gross: Math.max(0, net) * (1 + rate),
          unit: net / line.quantity,
        }
      })
    const net = covered.reduce((sum, line) => sum + line.net, 0)
    const gross = covered.reduce((sum, line) => sum + line.gross, 0)
    if (net <= 0) return 0
    const worth =
      loyaltyReward.kind === "percent"
        ? net * (Math.min(100, Math.max(0, loyaltyReward.value)) / 100)
        : loyaltyReward.kind === "amount"
          ? Math.min(net, loyaltyReward.value * (net / gross))
          : Math.max(0, Math.min(...covered.map((line) => line.unit)))
    // Kept finer than halalas: a "10 SAR off" reward is 8.6957 before tax, and rounding that
    // to 8.70 would take 10.01 off the total.
    return Math.round(worth * 1e6) / 1e6
  }, [loyaltyReward, cart, lineTaxRate, lineTotalDiscount])
  // The order-wide discount the sale is charged with: the cashier's own plus the reward's.
  const discount = Math.round((manualDiscount + rewardDiscount) * 1e6) / 1e6
  // What "الخصم" actually shows below -- the order-wide discount above plus every line's own, so
  // that row never reads "0.00" while a line discount is genuinely reducing the total (a cashier
  // giving only an item-level discount would otherwise see no discount reflected anywhere in this
  // summary at all). Matches invoices-service.ts's own combined discount_amount exactly.
  const totalDiscount = useMemo(
    () =>
      Math.round((discount + cart.reduce((sum, line) => sum + lineTotalDiscount(line), 0)) * 100) /
      100,
    [discount, cart, lineTotalDiscount]
  )
  // Discount is spread across cart lines by their share of the subtotal, and each line is taxed
  // at its own effective rate -- identical arithmetic to invoices-service.ts's create(), so this
  // screen's own total always matches what the real invoice will actually charge for a cart
  // mixing standard and exempt/custom-rated products. Reduces to the old single-rate formula
  // whenever every line shares one rate, which is still the common case.
  const { taxable, tax } = useMemo(() => {
    // A gross-priced (tax-inclusive) line's shown price already contains VAT, so it is converted
    // to its real net amount BEFORE the discount is applied -- the discount reduces the taxable
    // base, VAT is then computed on what's left of it. Identical order of operations to
    // invoices-service.ts's create(); doing the conversion after the discount instead (as this
    // screen briefly did) can disagree with the backend's real total whenever a discount is
    // combined with a gross-priced line, reproducing the same payment-mismatch bug class already
    // fixed twice this session for mixed-rate carts.
    // A line's own discount (see resolveLineDiscount) is subtracted first, same order as
    // invoices-service.ts's create(); the order-wide discount above is then spread across
    // whatever each line has left, by its share of that already-line-discounted net subtotal.
    const lineNets = cart.map((line) => {
      const lineSubtotal = line.unitPrice * line.quantity
      const lineRate = lineTaxRate(line)
      const lineNet = line.priceIncludesTax ? lineSubtotal / (1 + lineRate) : lineSubtotal
      const lineNetAfterItemDiscount = lineNet - lineTotalDiscount(line)
      return { lineNetAfterItemDiscount, lineRate }
    })
    const netSubtotalAfterItemDiscounts = lineNets.reduce(
      (sum, line) => sum + line.lineNetAfterItemDiscount,
      0
    )

    let taxableSum = 0
    let taxSum = 0
    for (const line of lineNets) {
      const lineShare =
        netSubtotalAfterItemDiscounts > 0
          ? line.lineNetAfterItemDiscount / netSubtotalAfterItemDiscounts
          : 0
      const lineTaxable = Math.max(0, line.lineNetAfterItemDiscount - discount * lineShare)
      taxableSum += lineTaxable
      taxSum += lineTaxable * line.lineRate
    }
    return {
      taxable: Math.round(taxableSum * 100) / 100,
      tax: Math.round(taxSum * 100) / 100,
    }
  }, [cart, discount, lineTaxRate, lineTotalDiscount])
  const total = Math.round((taxable + tax) * 100) / 100
  // What the reward takes off the total as the customer sees it (tax included): the reward's
  // share of everything the order-wide discount removed.
  const rewardWorth = useMemo(() => {
    if (rewardDiscount <= 0) return 0
    const lineNets = cart.map((line) => {
      const lineSubtotal = line.unitPrice * line.quantity
      const rate = lineTaxRate(line)
      const net =
        (line.priceIncludesTax ? lineSubtotal / (1 + rate) : lineSubtotal) - lineTotalDiscount(line)
      return net * (1 + rate)
    })
    const undiscounted = lineNets.reduce((sum, value) => sum + value, 0)
    const removed = Math.max(0, undiscounted - total)
    return discount > 0 ? Math.round(removed * (rewardDiscount / discount) * 100) / 100 : 0
  }, [rewardDiscount, discount, cart, lineTaxRate, lineTotalDiscount, total])
  // Only meaningful to show a single "(15%)"-style label when every line in the cart actually
  // shares one effective rate -- a mixed cart's real rate varies per line, so the label just
  // says "الضريبة" with no percentage rather than naming one line's rate as if it applied to all.
  const cartTaxRatePercent =
    cart.length === 0 || cart.every((line) => lineTaxRate(line) === lineTaxRate(cart[0]))
      ? Math.round((cart[0] ? lineTaxRate(cart[0]) : vatRate) * 100)
      : null

  const paymentEntries = useMemo(
    () =>
      Object.entries(paymentAmounts)
        .map(([code, value]) => ({ code, amount: Math.round((Number(value) || 0) * 100) / 100 }))
        .filter((entry) => entry.amount > 0),
    [paymentAmounts]
  )
  const methodByCode = useMemo(
    () => new Map(paymentMethods.map((method) => [method.code, method])),
    [paymentMethods]
  )
  // Localized display name per payment method code, for the printed receipt -- the invoice
  // response itself only ever carries the code (see pos-invoices.service.ts's InvoicePayment).
  const paymentMethodNameByCode = useMemo(
    () => Object.fromEntries(paymentMethods.map((method) => [method.code, method.name])),
    [paymentMethods]
  )
  const sumByKind = (kind: PaymentKind) =>
    Math.round(
      paymentEntries
        .filter((entry) => methodByCode.get(entry.code)?.kind === kind)
        .reduce((sum, entry) => sum + entry.amount, 0) * 100
    ) / 100
  const deferredAmount = sumByKind("credit")
  const prepaidAmount = sumByKind("prepaid")
  const needsCustomerForDeferred = deferredAmount > 0 && !customerId
  const needsCustomerForPrepaid = prepaidAmount > 0 && !customerId
  // The customer's real account balance -- can be negative (they already owe money). Kept
  // separate from availableBalance below: that one is floored at 0 for validating how much the
  // wallet-kind payment method can actually deduct, which would wrongly hide a real debt if it
  // were also used for display (see the "رصيد العميل الحالي" summary panel below).
  const customerAccountBalance = selectedCustomer?.accountBalance ?? 0
  // A negative account balance (the customer already owes money) has nothing available to spend
  // via the wallet-kind method -- floored at 0 rather than showing a negative "available" figure.
  const availableBalance = Math.max(0, customerAccountBalance)
  const insufficientWallet =
    prepaidAmount > 0 && customerId !== null && prepaidAmount > availableBalance

  // Only cash can be handed over in excess and give change back -- a card/transfer/wallet/credit
  // tap is always for the exact amount asked, so any excess there is a real typo, not a tender to
  // make change from. cashEntries is practically ever at most one entry (the catalog has a single
  // "cash" code), but this stays correct if a branch ever adds a second cash-kind method.
  const cashEntries = paymentEntries.filter(
    (entry) => methodByCode.get(entry.code)?.kind === "cash"
  )
  const nonCashEntries = paymentEntries.filter(
    (entry) => methodByCode.get(entry.code)?.kind !== "cash"
  )
  const cashTendered =
    Math.round(cashEntries.reduce((sum, entry) => sum + entry.amount, 0) * 100) / 100
  const nonCashTotal =
    Math.round(nonCashEntries.reduce((sum, entry) => sum + entry.amount, 0) * 100) / 100
  const nonCashExcess = Math.max(0, Math.round((nonCashTotal - total) * 100) / 100)
  const neededFromCash = Math.max(0, Math.round((total - nonCashTotal) * 100) / 100)
  // The part of the cash handed over that actually settles the sale -- capped at what's still
  // owed once every other method is counted. Anything the cashier typed beyond that is real
  // physical cash to hand back as change, not extra revenue: only appliedCash is ever sent to
  // the backend as this invoice's cash payment line (see completeCheckout).
  const appliedCash = Math.min(cashTendered, neededFromCash)
  // Cash handed over beyond what the sale needed -- real change to hand back, shown in the same
  // "المبلغ المتبقي" bar once the sale is otherwise settled (see paymentSettled below).
  const changeDue = Math.max(0, Math.round((cashTendered - neededFromCash) * 100) / 100)
  const paidAmount = Math.round((nonCashTotal + cashTendered) * 100) / 100
  const stillOwed = Math.max(0, Math.round((total - (nonCashTotal + appliedCash)) * 100) / 100)
  const paymentSettled = stillOwed < 0.01 && nonCashExcess < 0.01 && paidAmount > 0
  const checkoutBlocked =
    !paymentSettled || needsCustomerForDeferred || needsCustomerForPrepaid || insufficientWallet

  // Settings -> الكاشير -> "السماح بأكثر من وسيلة دفع" -- on by default (the platform's
  // original, unconditional split-payment behavior). Off means typing into one method's field
  // clears every other one instead of adding to it, so the total can only ever come from a
  // single method at a time.
  const setPaymentAmount = (code: string, value: string) =>
    setPaymentAmounts((current) =>
      posSettings.allowSplitPayment ? { ...current, [code]: value } : { [code]: value }
    )

  // Settings -> الكاشير -> "تأكيد عملية البيع" -- off by default (the platform's original,
  // unconditional behavior: straight from the checkout button to the print preview). When on,
  // completeCheckout() stops here and opens this confirmation instead of calling
  // performCheckout() directly; the dialog's own confirm button is what actually calls it.
  const [isConfirmSaleOpen, setIsConfirmSaleOpen] = useState(false)

  // How much of each simple/raw/weighted product (variantId === null -- a variable product's own
  // stock lives on its variant, which this per-session net doesn't track; a known, disclosed gap,
  // not something this best-effort check can close without caching every variant's own stock too)
  // is already spoken for by a sale still sitting in this terminal's own offline queue. Nothing
  // server-side can check this while offline, so this is the only thing stopping two offline
  // sales on the SAME terminal from both selling the last cached unit -- it does not, and cannot,
  // protect against a second, different offline terminal doing the same thing.
  const offlineReservedStockByProductId = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of pendingInvoices.pending) {
      for (const line of item.payload.items) {
        if (!line.productId || line.variantId) continue
        map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity)
      }
    }
    return map
  }, [pendingInvoices.pending])

  const completeCheckout = () => {
    // The checkout button itself is only ever shown when myOpenShift exists (see the cart
    // section below) -- this is a second, defensive check against calling this directly.
    if (!myOpenShift) {
      toast.error(t("toasts.noOpenShift"))
      return
    }
    if (!paymentSettled) {
      toast.error(
        nonCashExcess > 0
          ? t("toasts.excessOtherMethod")
          : t("toasts.remainingAmount", { amount: formatAmount(stillOwed, locale) })
      )
      return
    }
    if (needsCustomerForDeferred) {
      toast.error(t("toasts.needCustomerForDeferred"))
      return
    }
    if (needsCustomerForPrepaid) {
      toast.error(t("toasts.needCustomerForPrepaid"))
      return
    }
    if (insufficientWallet) {
      toast.error(t("toasts.insufficientWallet"))
      return
    }
    if (posSettings.offlineModeEnabled && !isOnline && !posSettings.allowOutOfStockSale) {
      for (const line of cart) {
        if (!line.productId || line.variantId) continue
        const product = products.find((candidate) => candidate.id === line.productId)
        if (!product) continue
        const reserved = offlineReservedStockByProductId.get(line.productId) ?? 0
        if (product.availableStock - reserved < line.quantity) {
          toast.error(t("toasts.saleOutOfStock", { product: line.productName }), {
            description: t("toasts.saleOutOfStockDescription"),
          })
          return
        }
      }
    }

    if (posSettings.confirmSale) {
      setIsConfirmSaleOpen(true)
      return
    }
    void performCheckout()
  }

  // Built only when a sale is queued offline instead of actually created -- there is no real
  // server-assigned invoice number or ZATCA QR yet, so this is a best-effort local approximation
  // for the printed receipt and the success screen, not an authoritative record (the real
  // pos_invoices row this becomes once synced is what actually counts). subtotal/totalDiscount/
  // tax/total are the same already-computed values the checkout dialog itself displays --
  // identical arithmetic to invoices-service.ts's create() (see their own comments above), just
  // without the per-product tax-rate overrides and ZATCA signing only the server can do.
  const buildProvisionalInvoice = (localId: string, payments: InvoicePayment[]): Invoice => {
    const now = new Date().toISOString()
    return {
      id: localId,
      workspaceId: currentWorkspace?.id ?? "",
      invoiceNumber: `OFFLINE-${localId.slice(0, 8).toUpperCase()}`,
      // The real order number (if this org has it on) is only assigned by the server-side
      // counter once this sale actually syncs -- never fabricated here, same reasoning as
      // invoiceNumber's own "OFFLINE-" placeholder above never claiming to be the real number.
      orderNumber: null,
      status: "completed",
      customerName: customerName.trim() || null,
      customerPhone: customerPhone.trim() || null,
      customerId,
      cashierUserId: currentUser?.id ?? null,
      paymentMethodCode: payments.length === 1 ? payments[0].paymentMethodCode : "split",
      payments,
      subtotalAmount: subtotal,
      discountAmount: totalDiscount,
      taxAmount: tax,
      totalAmount: total,
      ...saleNotePayload(),
      createdAt: now,
      items: cart.map((line, index) => {
        const lineNet = Math.max(0, line.unitPrice * line.quantity - lineTotalDiscount(line))
        const promotion = linePromotion(line)
        return {
          id: String(index + 1),
          productId: line.productId,
          variantId: line.variantId,
          productName: line.productName,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          lineTotal: Math.round(line.unitPrice * line.quantity * 100) / 100,
          discountAmount: lineTotalDiscount(line),
          promotionId: promotion?.promotion.id ?? null,
          promotionName: promotion?.promotion.name ?? null,
          promotionDiscountAmount: promotion?.netDiscount ?? 0,
          netAmount: Math.round(lineNet * 100) / 100,
          taxAmount: Math.round(lineNet * lineTaxRate(line) * 100) / 100,
          returnedQuantity: 0,
        }
      }),
      // No ZATCA Phase 1 QR without the server -- the printed receipt just omits it, same as any
      // organization with no VAT number on file yet.
      qrCode: null,
      sellerName: null,
      sellerVatNumber: null,
      sellerAddress: null,
      customerVatNumber: null,
      salesPersonUserId: salesPerson?.userId ?? null,
      salesPersonName: salesPerson?.name ?? null,
      zatcaSigned: false,
      zatcaStatus: null,
      zatcaReportedAt: null,
      zatcaLastError: null,
      zatcaLastErrorAr: null,
    }
  }

  const performCheckout = async () => {
    setIsConfirmSaleOpen(false)
    setCheckingOut(true)
    try {
      const payments: InvoicePayment[] = [
        ...nonCashEntries.map((entry) => ({
          paymentMethodCode: entry.code,
          amount: entry.amount,
        })),
        ...(appliedCash > 0 && cashEntries[0]
          ? [{ paymentMethodCode: cashEntries[0].code, amount: appliedCash }]
          : []),
      ]
      const result = await offlineCheckout({
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        customerId,
        salesPersonUserId: salesPerson?.userId ?? null,
        // Cash is capped at what the sale actually needs -- any excess the cashier typed is
        // physical change handed back, not extra revenue, so it never reaches the invoice.
        payments,
        discountAmount: discount,
        ...saleNotePayload(),
        items: cart.map((line) => {
          const promotion = linePromotion(line)
          return {
            productId: line.productId,
            variantId: line.variantId,
            productName: line.productName,
            unitPrice: line.unitPrice,
            quantity: line.quantity,
            discountAmount: resolveLineDiscount(line),
            promotionId: promotion?.promotion.id ?? null,
            promotionDiscountAmount: promotion?.netDiscount ?? 0,
          }
        }),
        // The reward's points are taken by the sale itself, and only when it really took
        // something off (a free item that is not in the cart takes nothing).
        loyaltyReward:
          loyaltyReward && rewardDiscount > 0
            ? { rewardId: loyaltyReward.rewardId, redemptionId: loyaltyReward.redemptionId }
            : null,
      })
      const invoice: Invoice = result.queued
        ? buildProvisionalInvoice(result.localId, payments)
        : result.invoice!
      if (result.queued) {
        void pendingInvoices.refresh()
        toast.success(t("toasts.saleQueuedOffline"), {
          description: t("toasts.saleQueuedOfflineDescription"),
        })
      } else {
        toast.success(t("toasts.saleSuccess", { number: invoice.invoiceNumber }))
      }
      if (posSettings.rememberLastPaymentMethod) {
        const usedCode = nonCashEntries[0]?.code ?? cashEntries[0]?.code
        if (usedCode) window.localStorage.setItem(LAST_PAYMENT_METHOD_STORAGE_KEY, usedCode)
      }
      // Fire-and-forget -- silently a no-op when unsupported or nothing was ever paired via
      // Settings -> الكاشير -> اختبار الطباعة (see pos-hardware.ts), never blocks the sale.
      if (posSettings.autoOpenCashDrawer) {
        void openCashDrawerIfPaired()
      }
      // Auto parts: the customer's car, its visit and the next oil change, once the sale is
      // saved. Never holds the sale back.
      if (autopartsOn && saleVehicle) {
        void autopartsService
          .recordVisit(
            saleVehicleVisit(saleVehicle, {
              invoiceNumber: result.queued ? null : invoice.invoiceNumber,
              customerName: customerName.trim() || null,
              customerPhone: customerPhone.trim() || null,
            })
          )
          .catch(() =>
            toast.error(
              locale === "ar"
                ? "تمت الفاتورة، لكن تعذر حفظ سيارة العميل."
                : "The sale is done, but the customer's car was not saved."
            )
          )
        setSaleVehicle(null)
      }
      clearCart()
      setCustomerName("")
      setCustomerPhone("")
      setCustomerId(null)
      setSelectedCustomer(null)
      setSalesPerson(null)
      setChosenLoyaltyReward(null)
      // The points this sale earned are added a moment after it is saved.
      window.setTimeout(() => setLoyaltyRefresh((current) => current + 1), 1500)
      setDiscountValue("")
      setDiscountType("percent")
      setDiscountIncludesTax(true)
      setPaymentAmounts({})
      resetOrderNotes()
      setIsCheckoutOpen(false)
      loadTodaySummary()

      // Straight to the print preview -- no confirmation screen in between. The QR image is
      // generated up front (not left to ThermalInvoiceReceipt's own effect) so window.print()
      // never fires onto a still-loading QR; a short delay after mounting the hidden print target
      // gives the browser one paint cycle to actually render it before the print dialog opens.
      const qrDataUrl = invoice.qrCode
        ? await QRCode.toDataURL(invoice.qrCode, { margin: 0, width: 180 }).catch(() => null)
        : null

      // Same "Radix locks pointer events while a dialog is open and releases them as it closes"
      // issue the row-action dropdown's afterClose helper works around (see its own comment
      // above): opening the success dialog in the same tick the checkout dialog closes in -- which
      // this always was for an invoice with no QR to await, and could still race even with one --
      // sometimes left the checkout dialog looking "stuck" open on an already-emptied cart
      // (confirmed report: total shows 0.00, the sale had already gone through). Deferred by a
      // tick so the checkout dialog's close is never mid-flight when the success one mounts.
      window.setTimeout(() => {
        setSuccessQrDataUrl(qrDataUrl)
        setSuccessInvoice(invoice)
        // Settings -> الكاشير -> طريقة تسليم الفاتورة: print, WhatsApp, or the cashier's choice
        // per sale ("both" -- never print and WhatsApp at once). A sale queued offline has no
        // link to share yet, so it's printed.
        const delivery = posSettings.receiptDelivery ?? "print"
        const autoSent = !result.queued && sendsFromBusinessNumber(invoice)
        if (autoSent) sendFromBusinessNumber(invoice)
        if (delivery === "whatsapp") {
          if (!autoSent) deliverOnWhatsApp(invoice, result.queued)
          searchInputRef.current?.focus()
        } else if (delivery === "both" && !result.queued && !autoSent) {
          setDeliveryChoiceInvoice(invoice)
        } else if (posSettings.autoPrintInvoice) {
          printReceipt()
        } else {
          searchInputRef.current?.focus()
        }
      }, 0)
    } catch (error) {
      const status = error instanceof AppError ? error.status : undefined
      if (status === 403) {
        toast.error(t("toasts.salePermissionDenied"), {
          description: t("toasts.salePermissionDescription"),
        })
      } else if (
        error instanceof AppError &&
        error.code === "POS_INVOICE_OUT_OF_STOCK_SALE_NOT_ALLOWED"
      ) {
        // The backend's own message always leads with the exact product name in quotes (see
        // INVOICE_ERRORS.outOfStockSaleNotAllowed, invoices-service.ts) -- no structured field
        // carries it separately, so it's pulled out of the message text itself rather than
        // showing a vague "couldn't complete the sale" for what is actually a specific,
        // actionable "this one item is short" case.
        const product = /^"([^"]+)"/.exec(error.message)?.[1]
        toast.error(
          product ? t("toasts.saleOutOfStock", { product }) : t("toasts.saleOutOfStockGeneric"),
          { description: t("toasts.saleOutOfStockDescription") }
        )
      } else if (error instanceof AppError && error.code?.startsWith("LOYALTY_")) {
        // The reward could not be taken (points used elsewhere, or already handed over):
        // nothing was sold. The reward comes off the sale and the points are read again.
        toast.error(
          loyaltyErrors.has(error.code) ? loyaltyErrors(error.code) : loyaltyErrors("generic")
        )
        setChosenLoyaltyReward(null)
        setLoyaltyRefresh((current) => current + 1)
      } else {
        toast.error(t("toasts.saleFailed"))
      }
    } finally {
      setCheckingOut(false)
    }
  }

  // --- Order note --------------------------------------------------------------------------------
  // A per-line formatted note (see FormattedNoteEditor.tsx), sourced from a reusable saved-notes
  // library managed in Settings -> ملاحظات البيع (NotesSettings.tsx). Exactly one saved note can
  // be marked default, which auto-fills every brand-new sale -- see applyDefaultNoteOnce below --
  // while staying fully editable/overridable for that one sale.

  const [orderNotesLines, setOrderNotesLines] = useState<NoteLine[]>([])
  const [isNoteDialogOpen, setIsNoteDialogOpen] = useState(false)
  const [noteDraftLines, setNoteDraftLines] = useState<NoteLine[]>([])
  const [notePickerValue, setNotePickerValue] = useState("")
  const [savedNotes, setSavedNotes] = useState<SavedNote[]>([])
  const appliedDefaultNoteRef = useRef(false)

  useEffect(() => {
    void posSavedNotesService
      .list()
      .then(setSavedNotes)
      .catch(() => setSavedNotes([]))
  }, [])

  // Only ever auto-applies once, the first time the default note becomes known for a session that
  // hasn't typed/resumed a note yet -- a held-order resume (see resumeHeldOrder below) always sets
  // its own notesLines right after, which must not then be clobbered by this effect re-running.
  useEffect(() => {
    if (appliedDefaultNoteRef.current || orderNotesLines.length > 0) return
    const defaultNote = savedNotes.find((note) => note.isDefault)
    if (!defaultNote) return
    appliedDefaultNoteRef.current = true
    setOrderNotesLines(defaultNote.lines)
  }, [savedNotes, orderNotesLines])

  // What a fresh sale's note resets to after checkout/hold -- the default note again, if any,
  // keeping it "always on" for the next sale too.
  const resetOrderNotes = () => {
    const defaultNote = savedNotes.find((note) => note.isDefault)
    setOrderNotesLines(defaultNote ? defaultNote.lines : [])
  }

  const hasNoteContent = orderNotesLines.some((line) => line.text.trim().length > 0)
  const notePayload = (): { notes: string | null; notesLines: NoteLine[] | null } => {
    if (!hasNoteContent) return { notes: null, notesLines: null }
    return {
      notes:
        orderNotesLines
          .map((line) => line.text)
          .join("\n")
          .trim() || null,
      notesLines: orderNotesLines,
    }
  }

  // The note a paid sale carries: the cashier's own, under the customer's car (auto parts).
  const saleNotePayload = (): { notes: string | null; notesLines: NoteLine[] | null } => {
    const base = notePayload()
    const carLine = autopartsOn && saleVehicle ? saleVehicleNote(saleVehicle, locale === "ar") : ""
    if (!carLine) return base
    return {
      notes: [carLine, base.notes].filter(Boolean).join("\n"),
      notesLines: [
        { text: carLine, bold: true, align: "center", fontSize: 12, color: "#000000" },
        ...(base.notesLines ?? []),
      ],
    }
  }

  // --- Customer picker -----------------------------------------------------------------------
  // Prefills the free-text customerName/customerPhone snapshot from a real customer record --
  // an invoice's customer stays a snapshot either way (see pos-invoices.service.ts), not a link.

  const [isCustomerDialogOpen, setIsCustomerDialogOpen] = useState(false)
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [customerSearch, setCustomerSearch] = useState("")

  const loadCustomers = () =>
    void customerListService
      .listCustomers()
      .then(setCustomers)
      .catch(() => setCustomers([]))
  useEffect(() => {
    if (!isCustomerDialogOpen) return
    loadCustomers()
  }, [isCustomerDialogOpen])

  const filteredCustomers = useMemo(() => {
    const query = customerSearch.trim()
    if (!query) return customers
    return customers.filter(
      (customer) => customer.name.includes(query) || (customer.phone ?? "").includes(query)
    )
  }, [customers, customerSearch])

  // A customer found by their loyalty card: put on the sale like one picked from the list.
  const chooseLoyaltyCustomer = (member: {
    customerId: string
    name: string
    phone: string | null
  }) => {
    setCustomerName(member.name)
    setCustomerPhone(member.phone ?? "")
    setCustomerId(member.customerId)
    setSelectedCustomer(null)
    // Their full record (account balance, past sales) for the payment screen.
    void customerListService
      .listCustomers()
      .then((list) => {
        const record = list.find((entry) => entry.id === member.customerId)
        if (record) {
          setSelectedCustomer((current) => (current === null ? record : current))
          setCustomers(list)
        }
      })
      .catch(() => undefined)
  }

  // Creating a customer without leaving the cashier page -- a real row (platform: "Madar"),
  // merged into the same list a synced customer would appear in. See native-customers-service.ts.
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false)
  const [newCustomerName, setNewCustomerName] = useState("")
  const [newCustomerPhone, setNewCustomerPhone] = useState("")
  const [savingCustomer, setSavingCustomer] = useState(false)

  const createNewCustomer = async () => {
    if (!newCustomerName.trim()) {
      toast.error(t("toasts.customerNameRequired"))
      return
    }
    setSavingCustomer(true)
    try {
      const created = await customerListService.createCustomer({
        name: newCustomerName.trim(),
        phone: newCustomerPhone.trim() || null,
        email: null,
        notes: null,
        region: null,
      })
      toast.success(t("toasts.customerAdded"))
      setCustomerName(created.name)
      setCustomerPhone(created.phone ?? "")
      setCustomerId(created.id)
      setSelectedCustomer(created)
      setNewCustomerName("")
      setNewCustomerPhone("")
      setIsAddCustomerOpen(false)
      setIsCustomerDialogOpen(false)
    } catch {
      toast.error(t("toasts.customerAddFailed"))
    } finally {
      setSavingCustomer(false)
    }
  }

  // --- Wallet top-up -----------------------------------------------------------------------
  // Real money a cashier collected in advance, credited to the customer's real unified account
  // balance -- the exact same real event as a "سند قبض" (receipt), so it submits through that
  // same endpoint (see native-customers-service.ts's createAccountTransaction). Only ever
  // offered for a native ("Madar") customer, since a synced storefront one has no real account.

  const [topUpCustomer, setTopUpCustomer] = useState<CustomerRecord | null>(null)
  const [topUpAmount, setTopUpAmount] = useState("")
  const [topUpPaymentMethodCode, setTopUpPaymentMethodCode] = useState("")
  const [toppingUpWallet, setToppingUpWallet] = useState(false)

  // A top-up needs the real enabled catalog too (same data the checkout dialog fetches, just
  // triggered independently since this dialog can open without ever opening checkout).
  useEffect(() => {
    if (!topUpCustomer) return
    void posPaymentMethodsService
      .list()
      .then((methods) => {
        const enabled = methods.filter((method) => method.enabled)
        setPaymentMethods(
          enabled.map((method) => ({
            code: method.code,
            name: method.name,
            subtitle: method.subtitle,
            kind: method.kind,
          }))
        )
      })
      .catch(() => setPaymentMethods([]))
  }, [topUpCustomer])

  // Only a method that's real money handed over can fund a top-up -- آجل/محفظة العميل themselves
  // would be circular, same rule the backend enforces.
  const topUpEligibleMethods = paymentMethods.filter((method) =>
    (["cash", "card", "transfer", "wallet"] as PaymentKind[]).includes(method.kind)
  )

  const submitWalletTopUp = async () => {
    if (!topUpCustomer) return
    const amount = Math.round((Number(topUpAmount) || 0) * 100) / 100
    if (!(amount > 0)) {
      toast.error(t("toasts.topUpAmountRequired"))
      return
    }
    if (!topUpPaymentMethodCode) {
      toast.error(t("toasts.topUpMethodRequired"))
      return
    }
    setToppingUpWallet(true)
    try {
      const updated = await customerListService.createReceipt(topUpCustomer.id, {
        amount,
        taxInclusive: false,
        taxAmount: 0,
        paymentMethodCode: topUpPaymentMethodCode,
        notes: null,
        attachments: [],
      })
      toast.success(
        t("toasts.topUpSuccess", { name: updated.name, amount: formatAmount(amount, locale) })
      )
      setCustomers((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)))
      setSelectedCustomer((current) => (current?.id === updated.id ? updated : current))
      setTopUpCustomer(null)
      setTopUpAmount("")
      setTopUpPaymentMethodCode("")
    } catch {
      toast.error(t("toasts.topUpFailed"))
    } finally {
      setToppingUpWallet(false)
    }
  }

  // --- Salesperson -------------------------------------------------------------------------------
  // Who the sale is credited to -- one of the branch's active members, not necessarily the cashier.
  // Cleared with the customer (after each sale, or when the cart is cleared).
  const [salesPerson, setSalesPerson] = useState<{ userId: string; name: string } | null>(null)
  const [isSalesPersonDialogOpen, setIsSalesPersonDialogOpen] = useState(false)
  const [salesPeople, setSalesPeople] = useState<Array<{ userId: string; name: string }>>([])
  const [salesPersonSearch, setSalesPersonSearch] = useState("")
  useEffect(() => {
    if (!isSalesPersonDialogOpen) return
    setSalesPersonSearch("")
    void posInvoicesService
      .listSalesPeople()
      .then(setSalesPeople)
      .catch(() => setSalesPeople([]))
  }, [isSalesPersonDialogOpen])

  // --- Returns -------------------------------------------------------------------------------
  // Search a sale, then the same itemized return dialog the invoices page uses
  // (invoice-return-dialog.tsx): per-line quantities, refund method(s) and a note -- and the credit
  // note printed right after, as from the invoices page.

  const [isReturnDialogOpen, setIsReturnDialogOpen] = useState(false)
  const [returnSearch, setReturnSearch] = useState("")
  const [returnCandidates, setReturnCandidates] = useState<Invoice[]>([])
  const [loadingReturnCandidates, setLoadingReturnCandidates] = useState(false)
  // The credit note just created -- printed once, then cleared.
  const [lastReturn, setLastReturn] = useState<InvoiceReturn | null>(null)
  const [lastReturnQrDataUrl, setLastReturnQrDataUrl] = useState<string | null>(null)

  // The refund methods (the enabled catalogue) -- loaded with the return search, kept apart from
  // checkout's own list.
  const [returnPaymentMethods, setReturnPaymentMethods] = useState<
    Array<{ code: string; name: string }>
  >([])
  useEffect(() => {
    if (!isReturnDialogOpen) return
    void posPaymentMethodsService
      .list()
      .then((methods) =>
        setReturnPaymentMethods(
          methods
            .filter((method) => method.enabled)
            .map((method) => ({ code: method.code, name: method.name }))
        )
      )
      .catch(() => setReturnPaymentMethods([]))
  }, [isReturnDialogOpen])

  useEffect(() => {
    if (!isReturnDialogOpen) return
    setLoadingReturnCandidates(true)
    // A sale returned in part can still be returned or exchanged for what is left.
    void posInvoicesService
      .list({ search: returnSearch.trim() || undefined })
      .then((invoices) =>
        setReturnCandidates(
          invoices.filter(
            (invoice) => invoice.status === "completed" || invoice.status === "partially_returned"
          )
        )
      )
      .catch(() => setReturnCandidates([]))
      .finally(() => setLoadingReturnCandidates(false))
  }, [isReturnDialogOpen, returnSearch])

  const invoiceReturn = useInvoiceReturn({
    paymentMethods: returnPaymentMethods,
    // "استبدال": the chosen lines become an exchange credit on the cart; the cashier adds the new
    // items and completes it from the cart.
    onExchange: (draft) => {
      setExchangeDraft(draft)
      window.setTimeout(() => searchInputRef.current?.focus(), 0)
    },
    onReturned: async (created) => {
      loadTodaySummary()
      const qrDataUrl = created.qrCode
        ? await QRCode.toDataURL(created.qrCode, { margin: 0, width: 180 }).catch(() => null)
        : null
      setLastReturnQrDataUrl(qrDataUrl)
      setLastReturn(created)
      window.setTimeout(() => {
        if (printSaleOnA4) printA4Invoice()
        else printThermalReceipt("zatca-print-invoice")
        setLastReturn(null)
        searchInputRef.current?.focus()
      }, 150)
    },
  })

  // Closes the search first -- two Radix dialogs open in the same tick leave pointer events
  // locked (see the success dialog's own deferral above).
  const startReturn = (invoice: Invoice) => {
    setIsReturnDialogOpen(false)
    window.setTimeout(() => invoiceReturn.open(invoice), 0)
  }

  // --- Laundry plugin -----------------------------------------------------------------------
  // When the business has the Laundry plugin on, the cashier switches to laundry mode (the top
  // bar's المنتجات | المغسلة): pieces from the price list instead of products, a laundry cart, and
  // orders handed over at the counter. Whatever is paid goes through this shift, and the tax
  // invoice prints like a sale. Both modes stay mounted, so each keeps its own cart.
  const laundryOn = usePluginEnabled("laundry") === true
  // Device repair (the same idea): devices handed over and paid for at the counter.
  const repairOn = usePluginEnabled("repair") === true
  // Online orders (the delivery add-on): how many wait, with a way to the board.
  const deliveryOn = usePluginEnabled("delivery") === true
  const onlineOrders = useDeliveryOrderAlerts(deliveryOn)
  const [cashierMode, setCashierMode] = useState<"products" | "laundry" | "repair">("products")
  const inLaundry = laundryOn && cashierMode === "laundry"
  const inRepair = repairOn && cashierMode === "repair"
  const printLaundryInvoice = async (invoiceNumber: string) => {
    loadTodaySummary()
    try {
      const [invoice] = (await posInvoicesService.list({ search: invoiceNumber })).filter(
        (entry) => entry.invoiceNumber === invoiceNumber
      )
      if (!invoice) return
      const qrDataUrl = invoice.qrCode
        ? await QRCode.toDataURL(invoice.qrCode, { margin: 0, width: 180 }).catch(() => null)
        : null
      setSuccessQrDataUrl(qrDataUrl)
      setSuccessInvoice(invoice)
      printReceipt()
      sendFromBusinessNumber(invoice)
    } catch {
      // The order is handed over either way; the invoice can be printed from the invoices page.
    }
  }

  // --- Exchange (استبدال) --------------------------------------------------------------------
  // The lines coming back sit on the cart as a credit; the new items are added as in any sale,
  // and "إتمام الاستبدال" saves the credit note and the new invoice together, settling only the
  // difference (PosInvoicesService.createExchange).
  const [exchangeDraft, setExchangeDraft] = useState<ExchangeDraft | null>(null)
  // An exchange started on the invoices page arrives here to be completed.
  useEffect(() => {
    const pending = takePendingExchange()
    if (!pending) return
    void Promise.resolve().then(() => {
      setExchangeDraft(pending)
      toast.info(
        locale === "ar"
          ? "أضف المنتجات الجديدة ثم أتمم الاستبدال. قيمة المرتجع محسوبة في السلة."
          : "Add the new items, then complete the exchange. The returned value is on the cart."
      )
    })
  }, [locale])
  const [isExchangeSettleOpen, setIsExchangeSettleOpen] = useState(false)
  const [exchanging, setExchanging] = useState(false)
  // The credit note and new invoice just made -- printed together, then cleared.
  const [exchangePrint, setExchangePrint] = useState<{
    creditNote: InvoiceReturn
    creditQr: string | null
    invoice: Invoice
    invoiceQr: string | null
  } | null>(null)

  // The branch's enabled methods, loaded when the exchange's last step opens (checkout loads its
  // own list only when it opens).
  const [exchangePaymentMethods, setExchangePaymentMethods] = useState<
    Array<{ code: string; name: string; kind: PaymentKind }>
  >([])
  useEffect(() => {
    if (!isExchangeSettleOpen) return
    void posPaymentMethodsService
      .list()
      .then((methods) =>
        setExchangePaymentMethods(
          methods
            .filter((method) => method.enabled)
            .map((method) => ({ code: method.code, name: method.name, kind: method.kind }))
        )
      )
      .catch(() => setExchangePaymentMethods([]))
  }, [isExchangeSettleOpen])

  const exchangeDifference = exchangeDraft
    ? Math.round((total - exchangeDraft.credit) * 100) / 100
    : 0

  const cancelExchange = () => {
    setExchangeDraft(null)
    setIsExchangeSettleOpen(false)
  }

  const performExchange = async (settlement: ExchangeSettlement) => {
    if (!exchangeDraft) return
    if (!isOnline) {
      toast.error(
        locale === "ar"
          ? "الاستبدال يحتاج اتصالًا بالإنترنت."
          : "An exchange needs an internet connection."
      )
      return
    }
    setExchanging(true)
    try {
      const result = await posInvoicesService.createExchange(exchangeDraft.invoice.id, {
        returnItems: exchangeDraft.returnItems.map(({ invoiceItemId, quantity, restock }) => ({
          invoiceItemId,
          quantity,
          restock,
        })),
        reason: exchangeDraft.reason,
        notes: exchangeDraft.notes,
        items: cart.map((line) => {
          const promotion = linePromotion(line)
          return {
            productId: line.productId,
            variantId: line.variantId,
            productName: line.productName,
            unitPrice: line.unitPrice,
            quantity: line.quantity,
            discountAmount: resolveLineDiscount(line),
            promotionId: promotion?.promotion.id ?? null,
            promotionDiscountAmount: promotion?.netDiscount ?? 0,
          }
        }),
        discountAmount: manualDiscount,
        salesPersonUserId: salesPerson?.userId ?? null,
        payments: settlement.payments,
        refund: settlement.refund,
        idempotencyKey: crypto.randomUUID(),
      })
      toast.success(
        locale === "ar"
          ? `تم الاستبدال: إشعار دائن ${result.creditNote.returnNumber} وفاتورة ${result.invoice.invoiceNumber}`
          : `Exchanged: credit note ${result.creditNote.returnNumber}, invoice ${result.invoice.invoiceNumber}`
      )
      const cashInvolved = [...settlement.payments.map((p) => p.paymentMethodCode)].some(
        (code) => exchangePaymentMethods.find((method) => method.code === code)?.kind === "cash"
      )
      if (posSettings.autoOpenCashDrawer && cashInvolved) void openCashDrawerIfPaired()
      setIsExchangeSettleOpen(false)
      setExchangeDraft(null)
      clearCart()
      setSalesPerson(null)
      setDiscountValue("")
      setDiscountType("percent")
      setDiscountIncludesTax(true)
      loadTodaySummary()
      const [creditQr, invoiceQr] = await Promise.all([
        result.creditNote.qrCode
          ? QRCode.toDataURL(result.creditNote.qrCode, { margin: 0, width: 180 }).catch(() => null)
          : Promise.resolve(null),
        result.invoice.qrCode
          ? QRCode.toDataURL(result.invoice.qrCode, { margin: 0, width: 180 }).catch(() => null)
          : Promise.resolve(null),
      ])
      setExchangePrint({
        creditNote: result.creditNote,
        creditQr,
        invoice: result.invoice,
        invoiceQr,
      })
      window.setTimeout(() => {
        if (printSaleOnA4) printA4Invoice()
        else printThermalReceipt("zatca-print-invoice")
        setExchangePrint(null)
        searchInputRef.current?.focus()
      }, 200)
    } catch (error) {
      const code = error instanceof AppError ? error.code : undefined
      toast.error(
        code === "POS_EXCHANGE_OTHER_BRANCH"
          ? locale === "ar"
            ? "الاستبدال يتم في نفس الفرع الذي بيعت فيه الفاتورة."
            : "Exchanges are made in the branch of the original sale."
          : code === "POS_INVOICE_RETURN_QUANTITY_EXCEEDS_REMAINING"
            ? locale === "ar"
              ? "الكمية أكبر من المتبقي في الفاتورة."
              : "More than what is left on the invoice."
            : locale === "ar"
              ? "تعذر إتمام الاستبدال. لم يُحفظ شيء."
              : "Couldn't complete the exchange. Nothing was saved."
      )
    } finally {
      setExchanging(false)
    }
  }

  // --- Held orders -----------------------------------------------------------------------------
  // Real rows (pos_held_orders), not browser-only state -- a crash or refresh must not silently
  // lose a customer's in-progress cart. Scoped to this cashier's own workspace, same as shifts.

  const [isHeldOrdersOpen, setIsHeldOrdersOpen] = useState(false)
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([])
  const [holdingOrder, setHoldingOrder] = useState(false)
  const [heldOrderBusyId, setHeldOrderBusyId] = useState<string | null>(null)

  const loadHeldOrders = () => {
    if (!currentWorkspace) return
    void posHeldOrdersService
      .list(currentWorkspace.id)
      .then(setHeldOrders)
      .catch(() => setHeldOrders([]))
  }
  useEffect(() => {
    loadHeldOrders()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorkspace?.id])

  const holdCurrentOrder = async () => {
    if (!currentWorkspace || cart.length === 0) return
    setHoldingOrder(true)
    try {
      await posHeldOrdersService.hold({
        workspaceId: currentWorkspace.id,
        customerName: customerName.trim() || null,
        customerPhone: customerPhone.trim() || null,
        // A held order keeps the cashier's own discount; a loyalty reward is chosen again
        // when the order is resumed.
        discountAmount: manualDiscount,
        ...notePayload(),
        items: cart.map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          productName: line.productName,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          discountAmount: resolveLineDiscount(line),
        })),
      })
      toast.success(t("toasts.orderHeld"))
      clearCart()
      setCustomerName("")
      setCustomerPhone("")
      setCustomerId(null)
      setSelectedCustomer(null)
      setSalesPerson(null)
      setDiscountValue("")
      setDiscountType("percent")
      setDiscountIncludesTax(true)
      resetOrderNotes()
      loadHeldOrders()
    } catch {
      toast.error(t("toasts.orderHoldFailed"))
    } finally {
      setHoldingOrder(false)
    }
  }

  const resumeHeldOrder = async (id: string) => {
    setHeldOrderBusyId(id)
    try {
      const held = await posHeldOrdersService.remove(id)
      setCart(
        held.items
          .filter((item): item is typeof item & { productId: string } => item.productId !== null)
          .map((item) => ({
            productId: item.productId,
            variantId: item.variantId ?? null,
            variantLabel: item.variantLabel ?? null,
            productName: item.productName,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
            // A held cart's own stored item has no tax_rate_id of its own -- re-resolved from
            // the product's CURRENT setting, same as adding it fresh would, so a product's tax
            // assignment changing while a cart sat on hold is reflected correctly on resume.
            taxRateId: products.find((product) => product.id === item.productId)?.taxRateId ?? null,
            priceIncludesTax:
              products.find((product) => product.id === item.productId)?.priceIncludesTax ?? false,
            // A held item only ever kept a flat SAR amount too -- same "fixed, not tax-inclusive"
            // reconstruction as the order-wide discount just above.
            discountType: "fixed",
            discountValue: item.discountAmount ? String(item.discountAmount) : "",
            discountIncludesTax: false,
          }))
      )
      setCustomerName(held.customerName ?? "")
      setCustomerPhone(held.customerPhone ?? "")
      // A held cart has no real customer link of its own (pos_held_orders keeps only the
      // name/phone snapshot) -- resuming it starts fresh, not attributed to any customer account.
      setCustomerId(null)
      setSelectedCustomer(null)
      // A held cart only ever kept a flat SAR amount -- resumed as a "fixed value, not
      // tax-inclusive" discount, the one configuration that maps back to it exactly.
      setDiscountType("fixed")
      setDiscountValue(held.discountAmount ? String(held.discountAmount) : "")
      setDiscountIncludesTax(false)
      // Resuming always sets its own notesLines, overriding whatever the default-note effect
      // above might otherwise have applied -- an empty array here (no note saved on the held
      // cart) is a deliberate, real state, not "not yet decided."
      appliedDefaultNoteRef.current = true
      setOrderNotesLines(held.notesLines ?? [])
      setHeldOrders((current) => current.filter((order) => order.id !== id))
      setIsHeldOrdersOpen(false)
      toast.success(t("toasts.orderResumed"))
    } catch {
      toast.error(t("toasts.orderResumeFailed"))
    } finally {
      setHeldOrderBusyId(null)
    }
  }

  const discardHeldOrder = async (id: string) => {
    setHeldOrderBusyId(id)
    try {
      await posHeldOrdersService.remove(id)
      setHeldOrders((current) => current.filter((order) => order.id !== id))
      toast.success(t("toasts.heldOrderDeleted"))
    } catch {
      toast.error(t("toasts.heldOrderDeleteFailed"))
    } finally {
      setHeldOrderBusyId(null)
    }
  }

  // --- Render ------------------------------------------------------------------------------------

  if (shifts === null) {
    return (
      <div
        dir={localeDirection(locale)}
        className={cn("flex items-center gap-2 p-8 text-[13px]", MUTED)}
      >
        <Loader2 className="size-4 animate-spin" />
        {t("common.loading")}
      </div>
    )
  }

  return (
    // lg:h-[...] pins this whole screen to the viewport so the page itself never scrolls -- only
    // the products grid and the cart's own item list do (see their individual overflow-y-auto
    // below). The subtracted 10.5rem is every other piece of AdminLayout's vertical chrome this
    // page sits inside: the sticky h-16 (4rem) header, the p-6 content wrapper's own top+bottom
    // padding (3rem), and Footer's h-14 (3.5rem) rendered right after it -- missing any one of
    // these left the page a few pixels taller than one viewport, which was still enough for the
    // browser to show (and let a stray scroll gesture reach) a whole-page scrollbar. Below lg, the
    // three columns stack vertically instead, where a normal scrolling page is what a merchant
    // actually wants on a small screen.
    <div
      dir={localeDirection(locale)}
      className={cn(
        "flex flex-col gap-3 lg:h-[calc(100vh-10.5rem)] lg:overflow-hidden",
        cart.length > 0 && !inLaundry && !inRepair && "pb-20 lg:pb-0"
      )}
    >
      <PosServiceWorkerRegistration
        workspaceId={currentWorkspace?.id ?? null}
        offlineModeEnabled={posSettings.offlineModeEnabled}
      />

      {/* Top bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-2xl border border-[#e8edf3] bg-white px-3 py-2.5">
        <span
          className={cn(
            "hidden items-center gap-1.5 rounded-full border border-[#e8edf3] px-3 py-1.5 text-[11.5px] font-semibold sm:flex",
            HEADING
          )}
        >
          <Calendar className="size-3.5 text-[#8098b4]" />
          {DATE_FORMAT.format(now)}
        </span>
        <span
          className={cn(
            "hidden items-center gap-1.5 rounded-full border border-[#e8edf3] px-3 py-1.5 text-[11.5px] font-semibold sm:flex",
            HEADING
          )}
        >
          <Clock className="size-3.5 text-[#8098b4]" />
          {TIME_FORMAT.format(now)}
        </span>

        <span
          className={cn(
            "flex items-center gap-1.5 rounded-full border border-[#e8edf3] bg-[#f4f7fc] px-3 py-1.5 text-[11.5px] font-semibold",
            HEADING
          )}
        >
          <Eye className="size-3.5 text-[#8098b4]" />
          {t("topBar.invoices")}
          <span className={HEADING}>{todaySummary?.completedCount ?? "—"}</span>
        </span>

        <span className="flex items-center gap-1.5 rounded-full border border-[#e8edf3] bg-[#eff6ff] px-3 py-1.5 text-[11.5px] font-semibold text-[#2563eb]">
          <Wallet className="size-3.5" />
          {t("topBar.todaySales")}
          <span className={HEADING}>
            {todaySummary ? formatAmount(todaySummary.totalCompletedAmount, locale) : "—"}
          </span>
        </span>

        {posSettings.offlineModeEnabled ? (
          <PendingSalesIndicator
            pending={pendingInvoices.pending}
            pendingCount={pendingInvoices.pendingCount}
            failedCount={pendingInvoices.failedCount}
            isOnline={pendingInvoices.isOnline}
            onFlushNow={() => void pendingInvoices.flushNow()}
            onDiscard={(localId) => void pendingInvoices.discard(localId)}
          />
        ) : null}

        {myOpenShift ? (
          <>
            <span className="flex items-center gap-1.5 rounded-full border border-[#dcfce7] bg-[#f0fdf4] py-1.5 ps-3 pe-1.5 text-[11.5px] font-semibold text-[#15803d]">
              <span className="size-1.5 rounded-full bg-[#22c55e]" />
              {t("topBar.shiftOpen")}
              <span className={HEADING}>
                {t("topBar.shiftOpenSince", {
                  time: TIME_FORMAT.format(new Date(myOpenShift.openedAt)),
                })}
              </span>
              <button
                type="button"
                onClick={() => setIsCloseShiftOpen(true)}
                title={t("topBar.closeShift")}
                className="flex items-center gap-1 rounded-full bg-[#15803d] px-2.5 py-1 text-white hover:bg-[#166534]"
              >
                <Lock className="size-3" />
                {t("topBar.closeShift")}
              </button>
            </span>
            <button
              type="button"
              onClick={() => setIsCashMovementOpen(true)}
              className="flex h-9 items-center gap-1.5 rounded-full border border-[#e8edf3] px-3 text-[11.5px] font-semibold text-[#5b6b85] hover:border-[#c7d9ff]"
            >
              <Wallet className="size-3.5" />
              {t("topBar.cashMovement")}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setIsOpenShiftDialogOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-[#fde68a] bg-[#fffbeb] px-3 py-1.5 text-[11.5px] font-semibold text-[#92400e]"
          >
            <span className="size-1.5 rounded-full bg-[#f59e0b]" />
            {t("topBar.noOpenShift")}
          </button>
        )}

        <div className="mr-auto flex items-center gap-2">
          {laundryOn || repairOn ? (
            <div className="flex h-10 items-center rounded-[10px] border border-[#e8edf3] bg-[#f4f7fc] p-1">
              {(
                [
                  ["products", locale === "ar" ? "المنتجات" : "Products", LayoutGrid, true],
                  ["laundry", locale === "ar" ? "المغسلة" : "Laundry", WashingMachine, laundryOn],
                  ["repair", locale === "ar" ? "الصيانة" : "Repair", Smartphone, repairOn],
                ] as const
              )
                .filter(([, , , shown]) => shown)
                .map(([value, label, Icon]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setCashierMode(value)}
                    className={cn(
                      "flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-bold transition",
                      cashierMode === value
                        ? "bg-white text-[#2563eb] shadow-sm"
                        : "text-[#5b6b85] hover:text-[#0b1738]"
                    )}
                  >
                    <Icon className="size-3.5" />
                    {label}
                  </button>
                ))}
            </div>
          ) : null}
          {deliveryOn ? (
            <Link
              href={ROUTES.delivery}
              className={cn(
                "flex h-10 items-center gap-1.5 rounded-[10px] border px-3 text-[12.5px] font-bold transition",
                onlineOrders.orders > 0
                  ? "border-[#fda29b] bg-[#fef3f2] text-[#b42318]"
                  : "border-[#e8edf3] text-[#5b6b85] hover:border-[#c7d9ff]"
              )}
            >
              <Bike className="size-4" />
              {locale === "ar" ? "طلبات أونلاين" : "Online orders"}
              {onlineOrders.orders > 0 ? (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#d92d20] px-1 text-[11px] text-white">
                  {onlineOrders.orders}
                </span>
              ) : null}
            </Link>
          ) : null}
          <button
            type="button"
            aria-label={t("topBar.fullscreenAriaLabel")}
            onClick={() => {
              if (document.fullscreenElement) {
                void document.exitFullscreen().catch(() => {})
              } else {
                void document.documentElement.requestFullscreen().catch(() => {})
              }
            }}
            className="flex size-10 items-center justify-center rounded-[10px] border border-[#e8edf3] text-[#5b6b85] hover:border-[#c7d9ff]"
          >
            <Maximize className="size-4" />
          </button>
        </div>
      </div>

      {/* Main layout: categories (right) | products (middle) | cart (left). Default grid
          align-items:stretch (left as-is, not overridden) gives all three columns the exact same
          height as this row -- itself pinned to lg:flex-1 min-h-0 within the fixed-height wrapper
          above -- so each column can scroll its own overflow independently instead of the page
          growing with however many products or cart lines there are. */}
      {laundryOn ? (
        <div className={cn("flex min-h-0 flex-col lg:flex-1", !inLaundry && "hidden")}>
          <CashierLaundryMode
            shiftOpen={Boolean(myOpenShift)}
            onOpenShift={() => setIsOpenShiftDialogOpen(true)}
            onInvoiced={(invoiceNumber) => void printLaundryInvoice(invoiceNumber)}
          />
        </div>
      ) : null}
      {repairOn ? (
        <div className={cn("flex min-h-0 flex-col lg:flex-1", !inRepair && "hidden")}>
          <CashierRepairMode
            shiftOpen={Boolean(myOpenShift)}
            onOpenShift={() => setIsOpenShiftDialogOpen(true)}
            onInvoiced={(invoiceNumber) => void printLaundryInvoice(invoiceNumber)}
          />
        </div>
      ) : null}
      <div
        className={cn(
          "grid min-h-0 gap-3 lg:flex-1",
          (inLaundry || inRepair) && "hidden",
          posSettings.showCategoryPanel
            ? "lg:grid-cols-[200px_minmax(0,1fr)_400px]"
            : "lg:grid-cols-[minmax(0,1fr)_400px]"
        )}
      >
        {posSettings.showCategoryPanel ? (
          <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[#e8edf3] bg-white p-2 lg:p-3">
            <div className="mb-2 hidden shrink-0 items-center gap-1.5 px-1 lg:flex">
              <Grid2x2 className="size-4 text-[#8098b4]" />
              <span className={cn("text-[12.5px] font-bold", HEADING)}>
                {t("categories.title")}
              </span>
            </div>
            {/* Below lg: one sideways-scrolling row of chips, so the categories don't push the
                products a whole screen down on a phone. */}
            <div className="flex min-h-0 flex-1 flex-row gap-1 overflow-x-auto lg:flex-col lg:overflow-x-visible lg:overflow-y-auto">
              <button
                type="button"
                onClick={() => selectCategory("all")}
                className={cn(
                  "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] px-2.5 py-2 text-start text-[12.5px] font-semibold",
                  selectedCategory === "all"
                    ? "bg-[#eff6ff] text-[#2563eb]"
                    : "text-[#5b6b85] hover:bg-[#f7faff]"
                )}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-[#eff6ff] text-[#2563eb]">
                  <LayoutGrid className="size-3.5" />
                </span>
                {t("categories.all")}
              </button>
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => selectCategory(category)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] px-2.5 py-2 text-start text-[12.5px] font-semibold",
                    selectedCategory === category
                      ? "bg-[#eff6ff] text-[#2563eb]"
                      : "text-[#5b6b85] hover:bg-[#f7faff]"
                  )}
                >
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-[6px]",
                      categoryTint(category)
                    )}
                  >
                    <Tag className="size-3.5" />
                  </span>
                  {category}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <section className="flex h-full min-h-0 flex-col gap-3">
          <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-[#e8edf3] bg-white p-2.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
              <Input
                ref={searchInputRef}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  if (!event.target.value) scanKeys.current.reset()
                }}
                onKeyDown={handleSearchKeyDown}
                onFocus={() => setIsSearchFocused(true)}
                onBlur={() => setIsSearchFocused(false)}
                placeholder={t("search.placeholder")}
                className={cn(FIELD_CLASS, "ps-9")}
              />
              {isSearchFocused && search.trim() ? (
                // onMouseDown's preventDefault (not onClick's) is what matters here -- it stops
                // the browser from blurring the search input in the first place, before that
                // blur handler above could hide this dropdown out from under the very click
                // meant to land on it.
                <div
                  onMouseDown={(event) => event.preventDefault()}
                  className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-72 overflow-y-auto rounded-[12px] border border-[#e8edf3] bg-white p-1.5 shadow-lg"
                >
                  {searchSuggestions.length > 0 ? (
                    searchSuggestions.map((product) => (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => selectSearchSuggestion(product)}
                        className="flex w-full items-center justify-between gap-3 rounded-[8px] px-2.5 py-2 text-right hover:bg-[#f4f7fc]"
                      >
                        <div className="min-w-0">
                          <p className={cn("truncate text-[12.5px] font-semibold", HEADING)}>
                            {product.name}
                          </p>
                          <p className={cn("text-[10.5px]", MUTED)}>{productCode(product)}</p>
                        </div>
                        <span className={cn("shrink-0 text-[12.5px] font-bold", HEADING)}>
                          {formatAmount(product.sellingPrice, locale)}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="flex flex-col items-center gap-2 px-3 py-4 text-center">
                      <p className={cn("text-[12px] font-semibold", MUTED)}>
                        {t("search.noMatch", { query: search.trim() })}
                      </p>
                      <button
                        type="button"
                        onClick={() => openQuickAddProduct(search.trim())}
                        className="flex items-center gap-1.5 rounded-full bg-[#eff6ff] px-3 py-1.5 text-[12px] font-semibold text-[#2563eb] hover:bg-[#dbeafe]"
                      >
                        <PackagePlus className="size-3.5" />
                        {t("common.addNewProduct")}
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
            {posSettings.showGridView ? (
              <button
                type="button"
                aria-label={t("search.viewProductsAriaLabel")}
                onClick={() => setIsCartPreviewOpen(false)}
                className={cn(
                  "flex size-10 items-center justify-center rounded-[10px] border",
                  !isCartPreviewOpen
                    ? "border-[#2563eb] bg-[#eff6ff] text-[#2563eb]"
                    : "border-[#e8edf3] text-[#5b6b85]"
                )}
              >
                <Grid2x2 className="size-4" />
              </button>
            ) : null}
            {posSettings.showListView ? (
              <button
                type="button"
                aria-label={t("search.viewCartAriaLabel")}
                onClick={() => setIsCartPreviewOpen(true)}
                className={cn(
                  "flex size-10 items-center justify-center rounded-[10px] border",
                  isCartPreviewOpen
                    ? "border-[#2563eb] bg-[#eff6ff] text-[#2563eb]"
                    : "border-[#e8edf3] text-[#5b6b85]"
                )}
              >
                <List className="size-4" />
              </button>
            ) : null}
          </div>

          {autopartsOn ? (
            <CashierAutoPartsBar
              index={partsIndex}
              car={carFilter}
              onCarChange={setCarFilter}
              vehicle={saleVehicle}
              onVehicleChange={setSaleVehicle}
            />
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {isCartPreviewOpen ? (
              cart.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-center">
                  <span className="flex size-12 items-center justify-center rounded-2xl bg-[#eff6ff] text-[#2563eb]">
                    <ShoppingCart className="size-6" />
                  </span>
                  <p className={cn("text-[13px] font-bold", HEADING)}>{t("cart.emptyTitle")}</p>
                  <p className={cn("max-w-[220px] text-[11.5px]", MUTED)}>{t("cart.emptyHint")}</p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {cart.map((line) => (
                    <div
                      key={lineKey(line)}
                      className="flex items-center gap-3 rounded-2xl border border-[#e8edf3] bg-white p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className={cn("truncate text-[12.5px] font-semibold", HEADING)}>
                          {line.productName}
                          {line.variantLabel ? (
                            <span className={cn("font-normal", MUTED)}> · {line.variantLabel}</span>
                          ) : null}
                        </p>
                        <p className={cn("text-[10.5px]", MUTED)}>
                          {formatAmount(line.unitPrice, locale)}
                        </p>
                        {linePromotion(line) ? (
                          <p className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] font-semibold text-[#ea580c]">
                            <BadgePercent className="size-3 shrink-0" />
                            <span className="truncate">{linePromotion(line)!.promotion.name}</span>
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={t("common.decreaseQty")}
                          onClick={() => updateQuantity(lineKey(line), line.quantity - 1)}
                          className="flex size-10 items-center justify-center rounded-md border border-[#e8edf3] text-[#5b6b85]"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          inputMode="numeric"
                          aria-label={t("common.quantityLabel")}
                          value={quantityDrafts[lineKey(line)] ?? String(line.quantity)}
                          onChange={(event) =>
                            handleQuantityInputChange(lineKey(line), event.target.value)
                          }
                          onBlur={() => handleQuantityInputBlur(lineKey(line))}
                          onFocus={(event) => event.target.select()}
                          className={cn(
                            "h-10 min-w-12 max-w-20 rounded-md border border-[#e8edf3] px-1.5 text-center text-[14px] font-semibold [appearance:textfield] [field-sizing:content] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                            HEADING
                          )}
                        />
                        <button
                          type="button"
                          aria-label={t("common.increaseQty")}
                          onClick={() => updateQuantity(lineKey(line), line.quantity + 1)}
                          className="flex size-10 items-center justify-center rounded-md border border-[#e8edf3] text-[#5b6b85]"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <div className="flex w-20 shrink-0 flex-col items-end gap-0.5">
                        <span className={cn("text-[13px] font-extrabold", HEADING)}>
                          {formatAmount(line.unitPrice * line.quantity, locale)}
                        </span>
                        {linePromotion(line) ? (
                          <span className="text-[10px] font-semibold text-[#ea580c]">
                            -{formatAmount(linePromotion(line)!.netDiscount, locale)}
                          </span>
                        ) : null}
                        {resolveLineDiscount(line) > 0 ? (
                          <span className="text-[10px] font-semibold text-[#dc2626]">
                            -{formatAmount(resolveLineDiscount(line), locale)}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => updateQuantity(lineKey(line), 0)}
                        aria-label={t("common.delete")}
                        className="flex size-7 shrink-0 items-center justify-center rounded-md text-[#dc2626] hover:bg-[#fef2f2]"
                      >
                        <Trash2 className="size-4" />
                      </button>
                      <CartLineActionsMenu
                        hasDiscount={resolveLineDiscount(line) > 0}
                        onAddDiscount={() => openLineDiscountDialog(line)}
                        onEditPrice={() => openPriceEditDialog(line)}
                        showDiscountOption={posSettings.applyDiscounts}
                        showPriceEditOption={posSettings.allowManualPriceEdit}
                      />
                    </div>
                  ))}
                </div>
              )
            ) : loadingProducts ? (
              <div className={cn("flex items-center gap-2 p-8 text-[13px]", MUTED)}>
                <Loader2 className="size-4 animate-spin" />
                {t("products.loading")}
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[#e8edf3] bg-white p-10 text-center">
                <p className={cn("text-[12.5px]", MUTED)}>{t("products.noMatch")}</p>
                {search.trim() ? (
                  <button
                    type="button"
                    onClick={() => openQuickAddProduct(search.trim())}
                    className="flex items-center gap-1.5 rounded-full bg-[#eff6ff] px-3.5 py-2 text-[12.5px] font-semibold text-[#2563eb] hover:bg-[#dbeafe]"
                  >
                    <PackagePlus className="size-4" />
                    {t("common.addNewProduct")}
                  </button>
                ) : null}
              </div>
            ) : (
              <div
                className={cn(
                  "grid",
                  // Settings -> الكاشير -> "استخدام الوضع المبسط": a genuinely denser grid
                  // (more columns, tighter gaps/padding, no SKU line) so more products fit on
                  // screen with less scrolling -- not just a cosmetic relabel of the same layout.
                  posSettings.useCompactMode
                    ? "grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-6"
                    : "grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
                )}
              >
                {filteredProducts.map((product) => {
                  const promotion = productPromotion(product)
                  const showsPromotedPrice =
                    !!promotion && product.productType !== "variable" && product.sellingPrice > 0
                  // The discount in the card's own (shown) price terms.
                  const shownDiscount = promotion
                    ? promotion.unitDiscount *
                      (product.priceIncludesTax ? 1 + lineTaxRate(product) : 1)
                    : 0
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() =>
                        product.productType === "variable"
                          ? void openVariantPicker(product)
                          : addToCart(product)
                      }
                      className={cn(
                        "flex flex-col items-start rounded-2xl border bg-white text-right transition-colors",
                        promotion
                          ? "border-[#fed7aa] hover:border-[#fb923c]"
                          : "border-[#e8edf3] hover:border-[#c7d9ff]",
                        posSettings.useCompactMode ? "gap-1 p-1.5" : "gap-1.5 p-2 sm:gap-2 sm:p-3"
                      )}
                    >
                      <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[10px] bg-[#f4f7fc] sm:aspect-square">
                        {promotion ? (
                          <span
                            title={promotion.promotion.name}
                            className={cn(
                              "absolute start-1.5 top-1.5 z-10 flex items-center gap-1 rounded-full bg-[#ea580c] font-bold whitespace-nowrap text-white shadow-[0_2px_6px_rgba(234,88,12,0.35)]",
                              posSettings.useCompactMode
                                ? "px-1.5 py-0.5 text-[9.5px]"
                                : "px-2 py-1 text-[10.5px]"
                            )}
                          >
                            <BadgePercent
                              className={posSettings.useCompactMode ? "size-3" : "size-3.5"}
                            />
                            {promotion.promotion.discountType === "percent"
                              ? t("products.promoPercent", {
                                  value: promotion.promotion.discountValue,
                                })
                              : t("products.promoAmount", {
                                  value: formatAmount(shownDiscount, locale),
                                })}
                          </span>
                        ) : null}
                        {product.image && posSettings.showProductImages ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={product.image}
                            alt={product.name}
                            className="size-full object-cover"
                          />
                        ) : (
                          <Store className="size-6 text-[#c7d3e3]" />
                        )}
                      </div>
                      <p
                        className={cn(
                          "line-clamp-2 font-semibold leading-tight",
                          posSettings.useCompactMode ? "text-[11px]" : "text-[12px]",
                          HEADING
                        )}
                      >
                        {product.name}
                      </p>
                      {posSettings.useCompactMode ? null : (
                        <p className={cn("text-[10.5px]", MUTED)}>{productCode(product)}</p>
                      )}
                      <div className="flex w-full items-center justify-between">
                        <span
                          className={cn(
                            "font-extrabold",
                            posSettings.useCompactMode ? "text-[11.5px]" : "text-[13px]",
                            HEADING
                          )}
                        >
                          {showsPromotedPrice ? (
                            <span className="flex flex-wrap items-baseline gap-x-1.5">
                              <span className="text-[#ea580c]">
                                {formatAmount(
                                  Math.max(0, product.sellingPrice - shownDiscount),
                                  locale
                                )}
                              </span>
                              <span
                                className={cn(
                                  "font-semibold line-through",
                                  posSettings.useCompactMode ? "text-[9.5px]" : "text-[10.5px]",
                                  MUTED
                                )}
                              >
                                {formatAmount(product.sellingPrice, locale)}
                              </span>
                            </span>
                          ) : (
                            formatAmount(product.sellingPrice, locale)
                          )}
                        </span>
                        {posSettings.useCompactMode ? null : (
                          <span className="flex size-7 items-center justify-center rounded-full bg-[#2563eb] text-white">
                            <Plus className="size-4" />
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* Fixed to the full column height (see the grid comment above) with the item list as
            the only flexible, scrolling part below -- keeps this panel's size constant, and its
            totals/checkout/quick-action controls always visible, regardless of how many lines are
            in the cart. */}
        <section
          id="pos-cart"
          ref={setCartSection}
          className="flex h-full min-h-0 scroll-mt-4 flex-col gap-3 rounded-2xl border border-[#e8edf3] bg-white p-4"
        >
          <div className="flex shrink-0 items-center justify-between gap-2">
            <h2 className={cn("text-[14px] font-extrabold", HEADING)}>{t("cart.currentOrder")}</h2>
            {cart.length > 0 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={holdingOrder}
                  onClick={() => void holdCurrentOrder()}
                  className={cn(
                    "flex h-8 items-center gap-1.5 rounded-full border border-[#e8edf3] px-3 text-[11.5px] font-semibold disabled:opacity-50",
                    MUTED
                  )}
                >
                  <Layers className="size-3.5" />
                  {holdingOrder ? t("cart.holding") : t("cart.hold")}
                </button>
                <button
                  type="button"
                  onClick={clearCart}
                  aria-label={t("cart.clearAllAriaLabel")}
                  className="flex size-8 items-center justify-center rounded-full bg-[#fef2f2] text-[#dc2626] hover:bg-[#fee2e2]"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ) : null}
          </div>

          {exchangeDraft ? (
            <div className="shrink-0 rounded-[12px] border border-[#c7d7fe] bg-[#eef4ff] p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#1d4fd8]">
                    <ArrowLeftRight className="size-3.5" />
                    {locale === "ar"
                      ? `استبدال من الفاتورة ${exchangeDraft.invoice.invoiceNumber}`
                      : `Exchange from invoice ${exchangeDraft.invoice.invoiceNumber}`}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-5 text-[#334e88]">
                    {locale === "ar" ? "يرجع: " : "Back: "}
                    {exchangeDraft.returnItems
                      .map((item) => `${item.productName} ×${item.quantity}`)
                      .join("، ")}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#334e88]">
                    {locale === "ar"
                      ? "أضف المنتج الجديد في السلة، ثم اضغط «إتمام الاستبدال»."
                      : "Add the new items, then press “Complete exchange”."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={cancelExchange}
                  className="shrink-0 rounded-full px-2 py-1 text-[11px] font-bold text-[#dc2626] hover:bg-white"
                >
                  {locale === "ar" ? "إلغاء" : "Cancel"}
                </button>
              </div>
            </div>
          ) : null}

          {customerName ? (
            <div className="shrink-0">
              <Label className={cn("mb-1.5 block text-[11px] font-semibold", HEADING)}>
                {t("cart.customer")}
              </Label>
              <div className="relative">
                <Input
                  value={customerName}
                  readOnly
                  onClick={() => setIsCustomerDialogOpen(true)}
                  className={cn(FIELD_CLASS, "cursor-pointer caret-transparent ps-9")}
                />
                <button
                  type="button"
                  onClick={() => {
                    setCustomerName("")
                    setCustomerPhone("")
                    setCustomerId(null)
                    setSelectedCustomer(null)
                  }}
                  aria-label={t("cart.removeCustomerAriaLabel")}
                  className="absolute inset-y-0 start-2 my-auto flex size-6 items-center justify-center rounded-full text-[#8098b4] hover:bg-[#fef2f2] hover:text-[#dc2626]"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
          ) : null}

          {cart.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-[#eff6ff] text-[#2563eb]">
                <ShoppingCart className="size-6" />
              </span>
              <p className={cn("text-[13px] font-bold", HEADING)}>{t("cart.emptyTitle")}</p>
              <p className={cn("max-w-[220px] text-[11.5px]", MUTED)}>{t("cart.emptyHint")}</p>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
              {cart.map((line) => (
                <div
                  key={lineKey(line)}
                  className="flex items-center gap-2 rounded-[10px] border border-[#e8edf3] p-2"
                >
                  <div className="flex-1">
                    <p className={cn("text-[12px] font-semibold", HEADING)}>
                      {line.productName}
                      {line.variantLabel ? (
                        <span className={cn("font-normal", MUTED)}> · {line.variantLabel}</span>
                      ) : null}
                    </p>
                    <p className={cn("text-[10.5px]", MUTED)}>
                      {formatAmount(line.unitPrice, locale)}
                      {linePromotion(line) ? (
                        <span className="ms-1 font-semibold text-[#ea580c]">
                          {linePromotion(line)!.promotion.name} -
                          {formatAmount(linePromotion(line)!.netDiscount, locale)}
                        </span>
                      ) : null}
                      {resolveLineDiscount(line) > 0 ? (
                        <span className="ms-1 font-semibold text-[#dc2626]">
                          -{formatAmount(resolveLineDiscount(line), locale)}
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={t("common.decreaseQty")}
                      onClick={() => updateQuantity(lineKey(line), line.quantity - 1)}
                      className="flex size-10 items-center justify-center rounded-md border border-[#e8edf3] text-[#5b6b85]"
                    >
                      <Minus className="size-3" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      aria-label={t("common.quantityLabel")}
                      value={quantityDrafts[lineKey(line)] ?? String(line.quantity)}
                      onChange={(event) =>
                        handleQuantityInputChange(lineKey(line), event.target.value)
                      }
                      onBlur={() => handleQuantityInputBlur(lineKey(line))}
                      onFocus={(event) => event.target.select()}
                      className={cn(
                        "h-10 min-w-9 max-w-16 rounded-md border border-[#e8edf3] px-1.5 text-center text-[13px] font-semibold [appearance:textfield] [field-sizing:content] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
                        HEADING
                      )}
                    />
                    <button
                      type="button"
                      aria-label={t("common.increaseQty")}
                      onClick={() => updateQuantity(lineKey(line), line.quantity + 1)}
                      className="flex size-10 items-center justify-center rounded-md border border-[#e8edf3] text-[#5b6b85]"
                    >
                      <Plus className="size-3" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateQuantity(lineKey(line), 0)}
                    aria-label={t("common.delete")}
                    className="flex size-6 items-center justify-center rounded-md text-[#dc2626] hover:bg-[#fef2f2]"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                  <CartLineActionsMenu
                    hasDiscount={resolveLineDiscount(line) > 0}
                    onAddDiscount={() => openLineDiscountDialog(line)}
                    onEditPrice={() => openPriceEditDialog(line)}
                    showDiscountOption={posSettings.applyDiscounts}
                    showPriceEditOption={posSettings.allowManualPriceEdit}
                    compact
                  />
                </div>
              ))}
            </div>
          )}

          <div className="flex shrink-0 flex-col gap-2 border-t border-[#eef2f8] pt-3 text-[12.5px]">
            <div className="flex items-center justify-between">
              <span className={cn("font-semibold", HEADING)}>
                {t("cart.items")} <span className="text-[#2563eb]">{cart.length}</span>
              </span>
              <span className={cn("font-semibold", HEADING)}>
                {t("cart.subtotal")}{" "}
                <span className="font-bold">{formatAmount(subtotal, locale)}</span>
              </span>
            </div>

            <p className={cn("text-[13px] font-extrabold", HEADING)}>{t("cart.payment")}</p>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className={cn("font-semibold", HEADING)}>{t("cart.discount")}</span>
                {posSettings.applyDiscounts ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftDiscountType(discountType)
                      setDraftDiscountValue(discountValue)
                      setDraftDiscountIncludesTax(discountIncludesTax)
                      setIsDiscountDialogOpen(true)
                    }}
                    aria-label={t("cart.addDiscountAriaLabel")}
                    className="flex size-6 items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb] hover:bg-[#dbeafe]"
                  >
                    <Plus className="size-3.5" />
                  </button>
                ) : null}
                {manualDiscount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDiscountValue("")
                      setDiscountType("percent")
                      setDiscountIncludesTax(true)
                    }}
                    aria-label={t("cart.removeDiscountAriaLabel")}
                    className="flex size-6 items-center justify-center rounded-full bg-[#fef2f2] text-[#dc2626] hover:bg-[#fee2e2]"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                ) : null}
              </div>
              <span className={HEADING}>{formatAmount(totalDiscount, locale)}</span>
            </div>

            {loyaltyEnabled ? (
              <CashierLoyaltyBox
                customerId={customerId}
                online={isOnline}
                applied={loyaltyReward}
                appliedWorth={rewardWorth}
                saleTotal={total}
                refreshKey={loyaltyRefresh}
                formatAmount={(value) => formatAmount(value, locale)}
                onCustomer={chooseLoyaltyCustomer}
                onApply={setChosenLoyaltyReward}
              />
            ) : null}

            <div className="flex items-center justify-between">
              <span className={cn("font-semibold", HEADING)}>{t("cart.totalAfterDiscount")}</span>
              <span className={HEADING}>{formatAmount(taxable, locale)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className={cn("font-semibold", HEADING)}>
                {cartTaxRatePercent !== null
                  ? t("cart.taxWithPercent", { percent: cartTaxRatePercent })
                  : t("cart.tax")}
              </span>
              <span className={HEADING}>{formatAmount(tax, locale)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between text-[15px] font-extrabold">
              <span className={HEADING}>{t("cart.totalDue")}</span>
              <span className="text-[#2563eb]">{formatAmount(total, locale)}</span>
            </div>
            {exchangeDraft ? (
              <>
                <div className="flex items-center justify-between text-[#1d4fd8]">
                  <span className="font-semibold">
                    {locale === "ar" ? "رصيد الاستبدال" : "Exchange credit"}
                  </span>
                  <span>− {formatAmount(exchangeDraft.credit, locale)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-[#eef2f8] pt-1.5 text-[15px] font-extrabold">
                  <span className={HEADING}>
                    {exchangeDifference > 0.004
                      ? locale === "ar"
                        ? "المطلوب من العميل"
                        : "Customer pays"
                      : exchangeDifference < -0.004
                        ? locale === "ar"
                          ? "للعميل"
                          : "Back to the customer"
                        : locale === "ar"
                          ? "لا يوجد فرق"
                          : "No difference"}
                  </span>
                  <span
                    className={exchangeDifference < -0.004 ? "text-[#16a34a]" : "text-[#2563eb]"}
                  >
                    {formatAmount(Math.abs(exchangeDifference), locale)}
                  </span>
                </div>
              </>
            ) : null}
          </div>

          {myOpenShift ? (
            <Button
              disabled={cart.length === 0}
              className="h-12 shrink-0 gap-2 rounded-[12px] bg-[#2563eb] text-[13.5px] font-bold text-white hover:bg-[#1d4ed8] disabled:opacity-50"
              onClick={() =>
                exchangeDraft ? setIsExchangeSettleOpen(true) : setIsCheckoutOpen(true)
              }
            >
              {exchangeDraft ? (
                <ArrowLeftRight className="size-4" />
              ) : (
                <Wallet className="size-4" />
              )}
              {exchangeDraft
                ? locale === "ar"
                  ? "إتمام الاستبدال"
                  : "Complete exchange"
                : t("cart.proceedToPayment")}
            </Button>
          ) : (
            <div className="flex shrink-0 flex-col gap-2">
              <p className="rounded-[10px] bg-[#fffbeb] px-3 py-2.5 text-center text-[12px] font-semibold text-[#92400e]">
                {t("cart.noShiftWarning")}
              </p>
              <Button
                className="h-12 gap-2 rounded-[12px] bg-[#2563eb] text-[13.5px] font-bold text-white hover:bg-[#1d4ed8]"
                onClick={() => setIsOpenShiftDialogOpen(true)}
              >
                <Clock className="size-4" />
                {t("cart.openNewShift")}
              </Button>
            </div>
          )}

          {/* RTL: written in reverse of reading order so معلقة lands rightmost and ملاحظة
              leftmost, matching the reference (same first-child-is-rightmost rule already
              applied to the shift status strip). */}
          <div className="flex shrink-0 items-start justify-between gap-1 border-t border-[#eef2f8] pt-3">
            <button
              type="button"
              onClick={() => setIsHeldOrdersOpen(true)}
              className="flex flex-col items-center gap-1.5 rounded-[10px] p-1.5 hover:bg-[#f7faff]"
            >
              <span className="relative flex size-10 items-center justify-center rounded-[10px] bg-[#eff6ff] text-[#2563eb]">
                <Layers className="size-[18px]" />
                {heldOrders.length > 0 ? (
                  <span className="absolute -top-1.5 -end-1.5 flex size-[18px] items-center justify-center rounded-full bg-[#2563eb] text-[9px] font-bold text-white">
                    {heldOrders.length}
                  </span>
                ) : null}
              </span>
              <span className={cn("text-[11px] font-semibold", MUTED)}>{t("cart.heldAction")}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsCustomerDialogOpen(true)}
              className="flex flex-col items-center gap-1.5 rounded-[10px] p-1.5 hover:bg-[#f7faff]"
            >
              <span className="flex size-10 items-center justify-center rounded-[10px] bg-[#f0fdf4] text-[#16a34a]">
                <UserRound className="size-[18px]" />
              </span>
              <span className={cn("text-[11px] font-semibold", MUTED)}>
                {t("cart.customerAction")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsSalesPersonDialogOpen(true)}
              className="flex flex-col items-center gap-1.5 rounded-[10px] p-1.5 hover:bg-[#f7faff]"
            >
              <span className="relative flex size-10 items-center justify-center rounded-[10px] bg-[#f5f3ff] text-[#7c3aed]">
                <UserCheck className="size-[18px]" />
                {salesPerson ? (
                  <span className="absolute -top-1 -end-1 size-2 rounded-full bg-[#7c3aed]" />
                ) : null}
              </span>
              <span
                className={cn(
                  "max-w-full truncate text-[11px] font-semibold",
                  salesPerson ? "text-[#7c3aed]" : MUTED
                )}
              >
                {salesPerson ? salesPerson.name.split(" ")[0] : t("cart.salesPersonAction")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsReturnDialogOpen(true)}
              className="flex flex-col items-center gap-1.5 rounded-[10px] p-1.5 hover:bg-[#f7faff]"
            >
              <span className="flex size-10 items-center justify-center rounded-[10px] bg-[#fef2f2] text-[#dc2626]">
                <Undo2 className="size-[18px]" />
              </span>
              <span className={cn("text-[11px] font-semibold", MUTED)}>
                {t("cart.returnAction")}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setNoteDraftLines(orderNotesLines)
                setNotePickerValue("")
                setIsNoteDialogOpen(true)
              }}
              className="flex flex-col items-center gap-1.5 rounded-[10px] p-1.5 hover:bg-[#f7faff]"
            >
              <span className="relative flex size-10 items-center justify-center rounded-[10px] bg-[#fffbeb] text-[#d97706]">
                <StickyNote className="size-[18px]" />
                {hasNoteContent ? (
                  <span className="absolute -top-1 -end-1 size-2 rounded-full bg-[#d97706]" />
                ) : null}
              </span>
              <span className={cn("text-[11px] font-semibold", MUTED)}>{t("cart.noteAction")}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Open shift dialog -- reachable from the top bar's warning chip or the cart's own prompt,
          whichever the cashier notices first. The rest of the screen (browsing, building a cart)
          stays usable without a shift; only the actual sale is gated. */}
      <Dialog open={isOpenShiftDialogOpen} onOpenChange={setIsOpenShiftDialogOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[24rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("openShiftDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("openShiftDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
              {t("openShiftDialog.openingAmount")}
            </Label>
            <div className="relative">
              <Wallet className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
              <Input
                type="number"
                min={0}
                step="0.01"
                value={openingCashAmount}
                onChange={(event) => setOpeningCashAmount(event.target.value)}
                placeholder="0.00"
                className={cn(FIELD_CLASS, "h-11 ps-9")}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              className="h-11 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              disabled={openingShift}
              onClick={() => void startShift()}
            >
              {openingShift ? t("openShiftDialog.starting") : t("openShiftDialog.start")}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              disabled={openingShift}
              onClick={() => setIsOpenShiftDialogOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick "product doesn't exist" add -- reachable from the search box's own no-results
          state, so a walk-in item never means leaving the till to go create it from Products
          first. Minimal on purpose (name/SKU/price/tax), not the full product form. */}
      <Dialog
        open={isQuickAddProductOpen}
        onOpenChange={(open) => !savingQuickAddProduct && setIsQuickAddProductOpen(open)}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("quickAddDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("quickAddDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div>
              <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                {t("quickAddDialog.productName")}
              </Label>
              <Input
                value={quickAddName}
                onChange={(event) => setQuickAddName(event.target.value)}
                className={cn(FIELD_CLASS, "h-11")}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("quickAddDialog.skuLabel")}
                </Label>
                <Input
                  value={quickAddSku}
                  onChange={(event) => setQuickAddSku(event.target.value)}
                  placeholder={t("quickAddDialog.skuPlaceholder")}
                  className={cn(FIELD_CLASS, "h-11")}
                />
              </div>
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("quickAddDialog.category")}
                </Label>
                <AppSearchableSelect
                  value={quickAddCategory}
                  options={quickAddCategoryOptions}
                  onChange={setQuickAddCategory}
                  onCreate={setQuickAddCategory}
                  createLabel={(draft) => t("quickAddDialog.categoryCreateLabel", { draft })}
                  placeholder={t("quickAddDialog.categoryUnspecified")}
                  searchPlaceholder={t("quickAddDialog.categorySearchPlaceholder")}
                  emptyLabel={t("quickAddDialog.categoryEmptyLabel")}
                  ariaLabel={t("quickAddDialog.category")}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("quickAddDialog.price")}
                </Label>
                <div className="relative">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={quickAddPrice}
                    onChange={(event) => setQuickAddPrice(event.target.value)}
                    placeholder="0.00"
                    className={cn(FIELD_CLASS, "h-11 pe-10")}
                  />
                  <span
                    className={cn(
                      "pointer-events-none absolute inset-y-0 end-3 my-auto h-fit text-[12px] font-semibold",
                      MUTED
                    )}
                  >
                    {t("common.currency")}
                  </span>
                </div>
              </div>
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("quickAddDialog.stock")}
                </Label>
                <Input
                  type="number"
                  min={0}
                  step="1"
                  value={quickAddStock}
                  onChange={(event) => setQuickAddStock(event.target.value)}
                  className={cn(
                    FIELD_CLASS,
                    "h-11 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  )}
                />
              </div>
            </div>
            <label className={cn("flex items-center gap-2 text-[12.5px] font-semibold", MUTED)}>
              <Checkbox
                checked={quickAddPriceIncludesTax}
                onCheckedChange={(checked) => setQuickAddPriceIncludesTax(checked === true)}
              />
              {t("quickAddDialog.priceIncludesTax")}
            </label>
          </div>
          <DialogFooter className="gap-2">
            <Button
              className="h-11 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              disabled={savingQuickAddProduct}
              onClick={() => void submitQuickAddProduct()}
            >
              {savingQuickAddProduct ? t("quickAddDialog.adding") : t("quickAddDialog.addToCart")}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              disabled={savingQuickAddProduct}
              onClick={() => setIsQuickAddProductOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CashMovementDialog
        shiftId={isCashMovementOpen ? (myOpenShift?.id ?? null) : null}
        onOpenChange={setIsCashMovementOpen}
        onRecorded={() => setIsCashMovementOpen(false)}
      />

      <ShiftCloseDialog
        shift={isCloseShiftOpen ? myOpenShift : null}
        onOpenChange={setIsCloseShiftOpen}
        onClosed={() => {
          setIsCloseShiftOpen(false)
          void loadShifts()
        }}
      />

      {/* Checkout dialog -- a real split payment across one or more methods, opened by
          "المتابعة إلى الدفع". Customer and discount are set from the cart sidebar; this dialog
          is purely about settling the already-computed total. */}
      <Dialog
        open={isCheckoutOpen}
        onOpenChange={(open) => !checkingOut && setIsCheckoutOpen(open)}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[58rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="flex-row items-start gap-3 text-right">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#eff6ff] text-[#2563eb]">
              <Wallet className="size-5" />
            </span>
            <div>
              <DialogTitle className={cn("text-[18px] font-extrabold", HEADING)}>
                {t("checkoutDialog.pleasePay", { amount: formatAmount(total, locale) })}
              </DialogTitle>
              <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
                {t("checkoutDialog.viaMethods")}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto pe-1">
            {checkoutPaymentMethods.length === 0 ? (
              <p className="rounded-[10px] bg-[#fffbeb] px-3 py-2.5 text-center text-[12px] font-semibold text-[#92400e]">
                {t("checkoutDialog.noMethodEnabled")}
              </p>
            ) : (
              // flex-wrap, not CSS grid: grid's column tracks are shared across every row, so an
              // incomplete last row (7 enabled methods wrapping to 4 + 3, say) would sit at the
              // same narrow width as a full row with empty space beside it. Flex rows are
              // independent -- grow=1 spreads each row's own leftover space across just the
              // tiles actually on it, so a shorter last row's tiles end up wider, not squeezed.
              <div className="flex flex-wrap gap-2.5">
                {checkoutPaymentMethods.map((method) => (
                  <div key={method.code} className="grow shrink-0 basis-[260px]">
                    <PaymentTile
                      icon={PAYMENT_KIND_ICON[method.kind]}
                      name={method.name}
                      subtitle={method.subtitle}
                      amount={paymentAmounts[method.code] ?? ""}
                      selected={(Number(paymentAmounts[method.code]) || 0) > 0}
                      onAmountChange={(value) => setPaymentAmount(method.code, value)}
                      onSelectFull={() => {
                        // Tapping a card makes it the sole method for the whole total, clearing
                        // any other card -- if the whole total were already covered by another
                        // card (the common case, one method picked at a time), splitting it
                        // instead of switching to this one would always land the tap on 0.00 and
                        // read as "this card can't be picked." A deliberate split is still typed
                        // by hand into more than one field, not built by tapping cards in turn.
                        setPaymentAmounts({ [method.code]: total.toFixed(2) })
                      }}
                    />
                  </div>
                ))}
              </div>
            )}

            {selectedCustomer ? (
              <div className="flex items-center justify-between rounded-[16px] bg-[#f4f7fc] p-4">
                <div className="flex shrink-0 items-center gap-3">
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#eaf1fe] text-[#2563eb]">
                    <UserRound className="size-5" />
                  </span>
                  <div className="min-w-0 text-right">
                    <p className={cn("text-[11.5px]", MUTED)}>
                      {t("checkoutDialog.selectedCustomer")}
                    </p>
                    <p className={cn("max-w-[220px] truncate text-[15px] font-bold", HEADING)}>
                      {selectedCustomer.name}
                    </p>
                  </div>
                </div>
                <div className="h-10 w-px shrink-0 bg-[#dfe4ec]" />
                <div className="flex shrink-0 items-center gap-3">
                  <div className="min-w-0 text-right">
                    <p className={cn("text-[11.5px]", MUTED)}>
                      {t("checkoutDialog.currentBalance")}
                    </p>
                    <p
                      className={cn(
                        "text-[15px] font-bold",
                        customerAccountBalance >= 0 ? "text-[#2563eb]" : "text-[#dc2626]"
                      )}
                    >
                      {formatAmount(customerAccountBalance, locale)}
                    </p>
                  </div>
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#eaf1fe] text-[#2563eb]">
                    <PiggyBank className="size-5" />
                  </span>
                </div>
                <div className="h-10 w-px shrink-0 bg-[#dfe4ec]" />
                <div className="flex shrink-0 items-center gap-3">
                  <div className="min-w-0 text-right">
                    <p className={cn("text-[11.5px]", MUTED)}>
                      {t("checkoutDialog.totalInvoices")}
                    </p>
                    <p className={cn("text-[15px] font-bold", HEADING)}>
                      {t("checkoutDialog.invoiceCount", { count: selectedCustomer.totalOrders })}
                    </p>
                    <p className={cn("text-[10.5px]", MUTED)}>
                      {formatAmount(selectedCustomer.totalRevenue, locale)}
                    </p>
                  </div>
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-[12px] bg-[#eaf1fe] text-[#2563eb]">
                    <Receipt className="size-5" />
                  </span>
                </div>
              </div>
            ) : null}

            {paidAmount > 0 ? (
              <div
                className={cn(
                  "flex items-center justify-between rounded-[12px] px-3 py-2.5 text-[12.5px] font-bold",
                  nonCashExcess > 0
                    ? "bg-[#fef2f2] text-[#dc2626]"
                    : paymentSettled
                      ? "bg-[#f0fdf4] text-[#15803d]"
                      : "bg-[#fffbeb] text-[#92400e]"
                )}
              >
                <span>
                  {nonCashExcess > 0
                    ? t("checkoutDialog.excessOtherMethod")
                    : t("checkoutDialog.remainingAmount")}
                </span>
                <span>
                  {formatAmount(
                    nonCashExcess > 0 ? nonCashExcess : stillOwed > 0 ? stillOwed : changeDue,
                    locale
                  )}
                </span>
              </div>
            ) : null}
          </div>

          <DialogFooter className="gap-2">
            <Button
              className="h-11 flex-1 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              disabled={checkingOut || checkoutBlocked}
              onClick={() => void completeCheckout()}
            >
              {checkingOut ? t("checkoutDialog.confirming") : t("checkoutDialog.completeSale")}
              {checkingOut ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              disabled={checkingOut}
              onClick={() => setIsCheckoutOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Settings -> الكاشير -> "تأكيد عملية البيع". Only ever opened by completeCheckout() when
          that setting is on -- the actual sale still happens through performCheckout(), exactly
          the same call this dialog's own confirm button makes. */}
      <Dialog open={isConfirmSaleOpen} onOpenChange={setIsConfirmSaleOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle>{t("confirmSaleDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("confirmSaleDialog.description", { amount: formatAmount(total, locale) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              className="h-11 flex-1 rounded-[10px] bg-[#2563eb] text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              disabled={checkingOut}
              onClick={() => void performCheckout()}
            >
              {checkingOut ? t("confirmSaleDialog.confirming") : t("confirmSaleDialog.confirmSale")}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              disabled={checkingOut}
              onClick={() => setIsConfirmSaleOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discount -- a percentage (always equivalent whether or not it's "of the tax-inclusive
          total") or a fixed SAR value (where that toggle actually changes the math, see the
          `discount` memo above). Draft state only commits to the real discount on "تأكيد". */}
      <Dialog open={isDiscountDialogOpen} onOpenChange={setIsDiscountDialogOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[34rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="flex-row items-start gap-3 text-right">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#eff6ff] text-[#2563eb]">
              <BadgePercent className="size-5" />
            </span>
            <div>
              <DialogTitle className={cn("text-[17px] font-extrabold", HEADING)}>
                {t("discountDialog.addToInvoice")}
              </DialogTitle>
              <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
                {t("discountDialog.description")}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <span className={cn("shrink-0 text-[13px] font-bold", HEADING)}>
                {t("discountDialog.typeLabel")}
              </span>
              <div className="grid flex-1 grid-cols-2 gap-2.5">
                <DiscountTypeOption
                  icon={Percent}
                  label={t("discountDialog.percentOption")}
                  selected={draftDiscountType === "percent"}
                  onClick={() => setDraftDiscountType("percent")}
                />
                <DiscountTypeOption
                  icon={Coins}
                  label={t("discountDialog.fixedOption")}
                  selected={draftDiscountType === "fixed"}
                  onClick={() => setDraftDiscountType("fixed")}
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className={cn("shrink-0 text-[13px] font-bold", HEADING)}>
                {t("discountDialog.valueLabel")}
              </span>
              <div className="flex-1">
                <div className="flex items-center overflow-hidden rounded-[10px] border border-[#e8edf3] bg-white">
                  <input
                    dir="ltr"
                    type="number"
                    min={0}
                    max={draftDiscountType === "percent" ? 100 : undefined}
                    step="0.01"
                    value={draftDiscountValue}
                    onChange={(event) => setDraftDiscountValue(event.target.value)}
                    placeholder="0"
                    className="h-12 flex-1 border-0 bg-transparent px-4 text-left text-[15px] font-semibold text-[#0d1b3e] outline-none placeholder:text-[#8098b4]"
                  />
                  <span className="flex h-12 shrink-0 items-center justify-center bg-[#f4f7fc] px-5 text-[15px] font-bold text-[#5b6b85]">
                    {draftDiscountType === "percent" ? "%" : t("common.currency")}
                  </span>
                </div>
                <p className={cn("mt-1.5 text-[11px]", MUTED)}>
                  {draftDiscountType === "percent"
                    ? t("discountDialog.percentHint")
                    : t("discountDialog.fixedHint")}
                </p>
              </div>
            </div>

            <div className="rounded-[12px] bg-[#f4f7fc] p-3.5">
              <div className="flex items-center justify-between gap-3">
                <p className={cn("text-[13px] font-bold", HEADING)}>
                  {t("discountDialog.includesTaxQuestion")}
                </p>
                <button
                  type="button"
                  onClick={() => setDraftDiscountIncludesTax((current) => !current)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[10px] border px-3 py-2 transition-colors",
                    draftDiscountIncludesTax
                      ? "border-[#2563eb] bg-[#eff6ff]"
                      : "border-[#e5e9f0] bg-white"
                  )}
                >
                  <span
                    className={cn(
                      "text-[12.5px] font-bold",
                      draftDiscountIncludesTax ? "text-[#2563eb]" : HEADING
                    )}
                  >
                    {t("discountDialog.includesTax")}
                  </span>
                  <Checkbox
                    checked={draftDiscountIncludesTax}
                    onCheckedChange={(checked) => setDraftDiscountIncludesTax(checked === true)}
                    className="pointer-events-none size-5"
                  />
                </button>
              </div>
              <p className={cn("mt-1.5 text-[10.5px] leading-5", MUTED)}>
                {t("discountDialog.includesTaxHint")}
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              className="h-11 flex-1 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              onClick={() => {
                setDiscountType(draftDiscountType)
                setDiscountValue(draftDiscountValue)
                setDiscountIncludesTax(draftDiscountIncludesTax)
                setIsDiscountDialogOpen(false)
              }}
            >
              {t("common.confirm")}
              <Check className="size-4" />
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              onClick={() => setIsDiscountDialogOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Same shell as the order-wide discount dialog above, scoped to one cart line -- stacks
          with it rather than replacing it (see resolveLineDiscount / invoices-service.ts). */}
      <Dialog
        open={lineDiscountTargetId !== null}
        onOpenChange={(open) => !open && setLineDiscountTargetId(null)}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[34rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="flex-row items-start gap-3 text-right">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#eff6ff] text-[#2563eb]">
              <BadgePercent className="size-5" />
            </span>
            <div>
              <DialogTitle className={cn("text-[17px] font-extrabold", HEADING)}>
                {t("lineDiscountDialog.title")}
              </DialogTitle>
              <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
                {cart.find((line) => lineKey(line) === lineDiscountTargetId)?.productName ?? ""}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <span className={cn("shrink-0 text-[13px] font-bold", HEADING)}>
                {t("discountDialog.typeLabel")}
              </span>
              <div className="grid flex-1 grid-cols-2 gap-2.5">
                <DiscountTypeOption
                  icon={Percent}
                  label={t("discountDialog.percentOption")}
                  selected={draftLineDiscountType === "percent"}
                  onClick={() => setDraftLineDiscountType("percent")}
                />
                <DiscountTypeOption
                  icon={Coins}
                  label={t("discountDialog.fixedOption")}
                  selected={draftLineDiscountType === "fixed"}
                  onClick={() => setDraftLineDiscountType("fixed")}
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className={cn("shrink-0 text-[13px] font-bold", HEADING)}>
                {t("discountDialog.valueLabel")}
              </span>
              <div className="flex-1">
                <div className="flex items-center overflow-hidden rounded-[10px] border border-[#e8edf3] bg-white">
                  <input
                    dir="ltr"
                    type="number"
                    min={0}
                    max={draftLineDiscountType === "percent" ? 100 : undefined}
                    step="0.01"
                    value={draftLineDiscountValue}
                    onChange={(event) => setDraftLineDiscountValue(event.target.value)}
                    placeholder="0"
                    className="h-12 flex-1 border-0 bg-transparent px-4 text-left text-[15px] font-semibold text-[#0d1b3e] outline-none placeholder:text-[#8098b4]"
                  />
                  <span className="flex h-12 shrink-0 items-center justify-center bg-[#f4f7fc] px-5 text-[15px] font-bold text-[#5b6b85]">
                    {draftLineDiscountType === "percent" ? "%" : t("common.currency")}
                  </span>
                </div>
                <p className={cn("mt-1.5 text-[11px]", MUTED)}>
                  {draftLineDiscountType === "percent"
                    ? t("discountDialog.percentHint")
                    : t("discountDialog.fixedHint")}
                </p>
              </div>
            </div>

            <div className="rounded-[12px] bg-[#f4f7fc] p-3.5">
              <div className="flex items-center justify-between gap-3">
                <p className={cn("text-[13px] font-bold", HEADING)}>
                  {t("discountDialog.includesTaxQuestion")}
                </p>
                <button
                  type="button"
                  onClick={() => setDraftLineDiscountIncludesTax((current) => !current)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[10px] border px-3 py-2 transition-colors",
                    draftLineDiscountIncludesTax
                      ? "border-[#2563eb] bg-[#eff6ff]"
                      : "border-[#e5e9f0] bg-white"
                  )}
                >
                  <span
                    className={cn(
                      "text-[12.5px] font-bold",
                      draftLineDiscountIncludesTax ? "text-[#2563eb]" : HEADING
                    )}
                  >
                    {t("discountDialog.includesTax")}
                  </span>
                  <Checkbox
                    checked={draftLineDiscountIncludesTax}
                    onCheckedChange={(checked) => setDraftLineDiscountIncludesTax(checked === true)}
                    className="pointer-events-none size-5"
                  />
                </button>
              </div>
              <p className={cn("mt-1.5 text-[10.5px] leading-5", MUTED)}>
                {t("discountDialog.includesTaxHint")}
              </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              className="h-11 flex-1 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              onClick={confirmLineDiscount}
            >
              {t("common.confirm")}
              <Check className="size-4" />
            </Button>
            {lineDiscountTargetId &&
            cart.find((line) => lineKey(line) === lineDiscountTargetId)?.discountValue ? (
              <Button
                variant="outline"
                className="h-11 rounded-[10px] border-[#fecaca] px-5 text-[13px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]"
                onClick={() => {
                  if (lineDiscountTargetId) removeLineDiscount(lineDiscountTargetId)
                  setLineDiscountTargetId(null)
                }}
              >
                {t("lineDiscountDialog.removeDiscount")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              onClick={() => setLineDiscountTargetId(null)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Overrides just this cart line's own unitPrice for this sale only -- never calls
          productListService, so the product's real catalogue price is untouched (see
          openPriceEditDialog/confirmPriceEdit above). */}
      <Dialog
        open={priceEditTargetId !== null}
        onOpenChange={(open) => !open && setPriceEditTargetId(null)}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[24rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="flex-row items-start gap-3 text-right">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#eff6ff] text-[#2563eb]">
              <Pencil className="size-5" />
            </span>
            <div>
              <DialogTitle className={cn("text-[17px] font-extrabold", HEADING)}>
                {t("priceEditDialog.title")}
              </DialogTitle>
              <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
                {cart.find((line) => lineKey(line) === priceEditTargetId)?.productName ?? ""}
              </DialogDescription>
            </div>
          </DialogHeader>

          <div>
            <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
              {t("priceEditDialog.newPrice")}
            </Label>
            <div className="relative">
              <Input
                type="number"
                min={0}
                step="0.01"
                value={draftSellPrice}
                onChange={(event) => setDraftSellPrice(event.target.value)}
                placeholder="0.00"
                className={cn(FIELD_CLASS, "h-12 pe-10 text-[15px] font-semibold")}
              />
              <span
                className={cn(
                  "pointer-events-none absolute inset-y-0 end-3.5 my-auto h-fit text-[13px] font-semibold",
                  MUTED
                )}
              >
                {t("common.currency")}
              </span>
            </div>
            <p className={cn("mt-1.5 text-[11px] leading-5", MUTED)}>{t("priceEditDialog.hint")}</p>
          </div>

          <DialogFooter className="gap-2">
            <Button
              className="h-11 flex-1 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              onClick={confirmPriceEdit}
            >
              {t("common.confirm")}
              <Check className="size-4" />
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              onClick={() => setPriceEditTargetId(null)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Which combination of a "variable" product (size/color etc.) is actually being sold --
          see openVariantPicker/pickVariant above. Not every combination the author defined is
          necessarily sellable ("the page lets a combination be excluded" per the schema), so this
          lists only the real, stored rows -- never the full cartesian product. */}
      <Dialog
        open={variantPickerProduct !== null}
        onOpenChange={(open) => {
          if (!open) {
            setVariantPickerProduct(null)
            setVariantPickerDetail(null)
          }
        }}
      >
        <DialogContent
          className={cn(
            "flex max-h-[80vh] flex-col sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("variantDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px]", MUTED)}>
              {variantPickerProduct?.name ?? ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            {loadingVariantPicker ? (
              <div className={cn("flex items-center gap-2 p-6 text-[13px]", MUTED)}>
                <Loader2 className="size-4 animate-spin" />
                {t("common.loading")}
              </div>
            ) : variantPickerDetail && variantPickerDetail.variants.length > 0 ? (
              variantPickerDetail.variants.map((variant) => {
                const stock = variant.stock ?? 0
                const outOfStock = stock <= 0
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => pickVariant(variant)}
                    className="flex items-center justify-between rounded-[10px] border border-[#e8edf3] p-3 text-right transition-colors hover:border-[#c7d9ff] hover:bg-[#f7f9fc]"
                  >
                    <div>
                      <p className={cn("text-[13px] font-semibold", HEADING)}>
                        {variant.optionValues.join(" / ")}
                      </p>
                      <p className={cn("text-[11px]", outOfStock ? "text-[#dc2626]" : MUTED)}>
                        {outOfStock
                          ? t("variantDialog.outOfStock")
                          : t("variantDialog.available", { stock })}
                      </p>
                    </div>
                    <span className={cn("text-[13px] font-extrabold", HEADING)}>
                      {formatAmount(
                        variant.price ?? variantPickerProduct?.sellingPrice ?? 0,
                        locale
                      )}
                    </span>
                  </button>
                )
              })
            ) : (
              <p className={cn("p-6 text-center text-[12.5px]", MUTED)}>
                {t("variantDialog.noneAvailable")}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Order note */}
      <Dialog open={isNoteDialogOpen} onOpenChange={setIsNoteDialogOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("noteDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("noteDialog.description")}
            </DialogDescription>
          </DialogHeader>

          {savedNotes.length > 0 ? (
            <div>
              <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                {t("noteDialog.pickerLabel")}
              </Label>
              <AppSearchableSelect
                value={notePickerValue}
                options={[
                  { value: NO_NOTE_PICKER_VALUE, label: t("noteDialog.blankOption") },
                  ...savedNotes.map((note) => ({ value: note.id, label: note.title })),
                ]}
                onChange={(next) => {
                  setNotePickerValue(next)
                  if (next === NO_NOTE_PICKER_VALUE) {
                    setNoteDraftLines([])
                    return
                  }
                  const picked = savedNotes.find((note) => note.id === next)
                  setNoteDraftLines(picked ? picked.lines : [])
                }}
                placeholder={t("noteDialog.pickerPlaceholder")}
                ariaLabel={t("noteDialog.pickerLabel")}
              />
            </div>
          ) : null}

          <FormattedNoteEditor value={noteDraftLines} onChange={setNoteDraftLines} />

          <DialogFooter className="gap-2">
            <Button
              className="h-11 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              onClick={() => {
                setOrderNotesLines(noteDraftLines)
                setIsNoteDialogOpen(false)
              }}
            >
              {t("common.save")}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              onClick={() => setIsNoteDialogOpen(false)}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Customer picker */}
      <Dialog
        open={isCustomerDialogOpen}
        onOpenChange={(open) => {
          setIsCustomerDialogOpen(open)
          if (!open) setIsAddCustomerOpen(false)
        }}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[24rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("customerDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("customerDialog.description")}
            </DialogDescription>
          </DialogHeader>

          {isAddCustomerOpen ? (
            <div className="flex flex-col gap-3">
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("customerDialog.nameLabel")}
                </Label>
                <Input
                  value={newCustomerName}
                  onChange={(event) => setNewCustomerName(event.target.value)}
                  placeholder={t("customerDialog.namePlaceholder")}
                  className={cn(FIELD_CLASS, "h-11")}
                />
              </div>
              <div>
                <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                  {t("customerDialog.phoneLabel")}
                </Label>
                <Input
                  value={newCustomerPhone}
                  onChange={(event) => setNewCustomerPhone(event.target.value)}
                  placeholder="05xxxxxxxx"
                  className={cn(FIELD_CLASS, "h-11")}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  className="h-11 flex-1 gap-2 rounded-[10px] bg-[#2563eb] text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
                  disabled={savingCustomer}
                  onClick={() => void createNewCustomer()}
                >
                  {savingCustomer ? t("customerDialog.saving") : t("customerDialog.saveCustomer")}
                </Button>
                <Button
                  variant="outline"
                  className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
                  disabled={savingCustomer}
                  onClick={() => setIsAddCustomerOpen(false)}
                >
                  {t("customerDialog.back")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
                  <Input
                    value={customerSearch}
                    onChange={(event) => setCustomerSearch(event.target.value)}
                    placeholder={t("customerDialog.searchPlaceholder")}
                    className={cn(FIELD_CLASS, "h-11 ps-9")}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddCustomerOpen(true)}
                  aria-label={t("customerDialog.addNewAriaLabel")}
                  className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-[#c7d9ff] bg-[#eff6ff] px-3 text-[12px] font-semibold text-[#2563eb]"
                >
                  <UserPlus className="size-4" />
                </button>
              </div>
              <div className="flex max-h-[16rem] flex-col gap-1.5 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    setCustomerName("")
                    setCustomerPhone("")
                    setCustomerId(null)
                    setSelectedCustomer(null)
                    setIsCustomerDialogOpen(false)
                  }}
                  className="rounded-[10px] border border-dashed border-[#e8edf3] p-2.5 text-right text-[12.5px] font-semibold text-[#5b6b85] hover:border-[#c7d9ff]"
                >
                  {t("customerDialog.cashCustomerOption")}
                </button>
                {filteredCustomers.length === 0 ? (
                  <p className={cn("py-6 text-center text-[12px]", MUTED)}>
                    {t("customerDialog.noMatch")}
                  </p>
                ) : (
                  filteredCustomers.map((customer) => (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => {
                        setCustomerName(customer.name)
                        setCustomerPhone(customer.phone ?? "")
                        // Only a native ("Madar") customer has a real row this sale can be
                        // attributed to -- a synced storefront customer's id isn't a real
                        // customers.id, so it stays a name/phone snapshot only, same as before.
                        const isNative = customer.platform === "Madar"
                        setCustomerId(isNative ? customer.id : null)
                        setSelectedCustomer(isNative ? customer : null)
                        setIsCustomerDialogOpen(false)
                      }}
                      className="flex items-center justify-between gap-2 rounded-[10px] border border-[#e8edf3] p-2.5 text-right hover:border-[#c7d9ff]"
                    >
                      <div className="min-w-0">
                        <p className={cn("text-[12.5px] font-semibold", HEADING)}>
                          {customer.name}
                        </p>
                        <p className={cn("text-[11px]", MUTED)}>
                          {customer.phone ?? customer.email}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {customer.platform === "Madar" ? (
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              (customer.accountBalance ?? 0) >= 0
                                ? "bg-[#eafaf0] text-[#0f9d58]"
                                : "bg-[#fef2f2] text-[#dc2626]"
                            )}
                          >
                            {t("customerDialog.balance", {
                              amount: formatAmount(Math.abs(customer.accountBalance ?? 0), locale),
                            })}
                          </span>
                        ) : null}
                        {customer.platform === "Madar" ? (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(event) => {
                              event.stopPropagation()
                              setTopUpCustomer(customer)
                            }}
                            onKeyDown={(event) => {
                              if (event.key !== "Enter" && event.key !== " ") return
                              event.stopPropagation()
                              event.preventDefault()
                              setTopUpCustomer(customer)
                            }}
                            className="rounded-full border border-[#c7d9ff] px-2 py-0.5 text-[10px] font-semibold text-[#2563eb] hover:bg-[#eff6ff]"
                          >
                            {t("customerDialog.topUp")}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Wallet top-up -- real money collected in advance, credited to a native customer's real
          unified account balance via the same "سند قبض" endpoint (see
          native-customers-service.ts's createAccountTransaction). */}
      <Dialog
        open={topUpCustomer !== null}
        onOpenChange={(open) => {
          if (toppingUpWallet || open) return
          setTopUpCustomer(null)
          setTopUpAmount("")
          setTopUpPaymentMethodCode("")
        }}
      >
        <DialogContent
          className={cn(
            "sm:max-w-[24rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("topUpDialog.title", { name: topUpCustomer?.name ?? "" })}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("topUpDialog.currentBalance", {
                amount: formatAmount(topUpCustomer?.accountBalance ?? 0, locale),
              })}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div>
              <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                {t("topUpDialog.amount")}
              </Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                dir="ltr"
                value={topUpAmount}
                onChange={(event) => setTopUpAmount(event.target.value)}
                placeholder="0.00"
                className={cn(FIELD_CLASS, "h-11 text-left")}
              />
            </div>
            <div>
              <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                {t("topUpDialog.receivedVia")}
              </Label>
              {topUpEligibleMethods.length === 0 ? (
                <p className="text-[11px] text-[#e0484d]">{t("topUpDialog.noMethod")}</p>
              ) : (
                <AppSelect value={topUpPaymentMethodCode} onValueChange={setTopUpPaymentMethodCode}>
                  <AppSelectTrigger className={cn(FIELD_CLASS, "h-11 w-full")}>
                    <AppSelectValue placeholder={t("topUpDialog.methodPlaceholder")} />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {topUpEligibleMethods.map((method) => (
                      <AppSelectItem key={method.code} value={method.code}>
                        {method.name}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              className="h-11 gap-2 rounded-[10px] bg-[#2563eb] px-6 text-[13px] font-semibold text-white hover:bg-[#1d4ed8]"
              disabled={toppingUpWallet || !(Number(topUpAmount) > 0) || !topUpPaymentMethodCode}
              onClick={() => void submitWalletTopUp()}
            >
              {toppingUpWallet ? t("topUpDialog.charging") : t("topUpDialog.chargeWallet")}
            </Button>
            <Button
              variant="outline"
              className="h-11 rounded-[10px] border-[#e8edf3] px-5 text-[13px] font-semibold text-[#5b6b85]"
              disabled={toppingUpWallet}
              onClick={() => {
                setTopUpCustomer(null)
                setTopUpAmount("")
                setTopUpPaymentMethodCode("")
              }}
            >
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReturnDialog {...invoiceReturn.dialogProps} />
      <ExchangeSettleDialog
        key={isExchangeSettleOpen ? "open" : "closed"}
        open={isExchangeSettleOpen && exchangeDraft !== null}
        invoiceNumber={exchangeDraft?.invoice.invoiceNumber ?? ""}
        credit={exchangeDraft?.credit ?? 0}
        newTotal={total}
        hasCustomer={Boolean(exchangeDraft?.invoice.customerId)}
        methods={exchangePaymentMethods}
        busy={exchanging}
        onConfirm={(settlement) => void performExchange(settlement)}
        onClose={() => setIsExchangeSettleOpen(false)}
      />

      {/* Salesperson -- who this sale is credited to */}
      <Dialog open={isSalesPersonDialogOpen} onOpenChange={setIsSalesPersonDialogOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[24rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("salesPersonDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("salesPersonDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
            <Input
              value={salesPersonSearch}
              onChange={(event) => setSalesPersonSearch(event.target.value)}
              placeholder={t("salesPersonDialog.searchPlaceholder")}
              className={cn(FIELD_CLASS, "h-11 ps-9")}
            />
          </div>
          <div className="flex max-h-[18rem] flex-col gap-1.5 overflow-y-auto">
            {salesPerson ? (
              <button
                type="button"
                onClick={() => {
                  setSalesPerson(null)
                  setIsSalesPersonDialogOpen(false)
                }}
                className="rounded-[10px] border border-dashed border-[#e8edf3] p-2.5 text-start text-[12.5px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]"
              >
                {t("salesPersonDialog.clear")}
              </button>
            ) : null}
            {salesPeople
              .filter((person) =>
                person.name.toLowerCase().includes(salesPersonSearch.trim().toLowerCase())
              )
              .map((person) => {
                const selected = salesPerson?.userId === person.userId
                return (
                  <button
                    key={person.userId}
                    type="button"
                    onClick={() => {
                      setSalesPerson(person)
                      setIsSalesPersonDialogOpen(false)
                    }}
                    className={cn(
                      "flex items-center justify-between rounded-[10px] border p-2.5 text-start text-[12.5px] font-semibold transition-colors",
                      selected
                        ? "border-[#7c3aed] bg-[#f5f3ff] text-[#7c3aed]"
                        : cn("border-[#e8edf3] hover:bg-[#f7faff]", HEADING)
                    )}
                  >
                    {person.name}
                    {selected ? <Check className="size-4" /> : null}
                  </button>
                )
              })}
            {salesPeople.length === 0 ? (
              <p className={cn("py-6 text-center text-[12px]", MUTED)}>
                {t("salesPersonDialog.empty")}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {/* Returns -- find the sale to return; the return itself is the shared ReturnDialog */}
      <Dialog open={isReturnDialogOpen} onOpenChange={setIsReturnDialogOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("returnDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("returnDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
            <Input
              value={returnSearch}
              onChange={(event) => setReturnSearch(event.target.value)}
              placeholder={t("returnDialog.searchPlaceholder")}
              className={cn(FIELD_CLASS, "h-11 ps-9")}
            />
          </div>
          <div className="flex max-h-[18rem] flex-col gap-1.5 overflow-y-auto">
            {loadingReturnCandidates ? (
              <div
                className={cn("flex items-center justify-center gap-2 py-6 text-[12.5px]", MUTED)}
              >
                <Loader2 className="size-4 animate-spin" />
                {t("returnDialog.searching")}
              </div>
            ) : returnCandidates.length === 0 ? (
              <p className={cn("py-6 text-center text-[12px]", MUTED)}>
                {t("returnDialog.noMatch")}
              </p>
            ) : (
              returnCandidates.map((invoice) => (
                <div
                  key={invoice.id}
                  className="flex items-center justify-between gap-2 rounded-[10px] border border-[#e8edf3] p-2.5"
                >
                  <div>
                    <p className={cn("text-[12.5px] font-bold", HEADING)}>
                      {invoice.invoiceNumber}
                    </p>
                    <p className={cn("text-[11px]", MUTED)}>
                      {invoice.customerName ?? t("common.cashCustomer")} ·{" "}
                      {formatAmount(invoice.totalAmount, locale)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="h-8 rounded-[8px] border-[#fecaca] px-3 text-[11.5px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]"
                    onClick={() => startReturn(invoice)}
                  >
                    {t("returnDialog.registerReturn")}
                  </Button>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Held orders -- real backend-persisted parked carts (pos_held_orders) */}
      <Dialog open={isHeldOrdersOpen} onOpenChange={setIsHeldOrdersOpen}>
        <DialogContent
          className={cn(
            "sm:max-w-[26rem]",
            locale === "ar" ? "[direction:rtl]" : "[direction:ltr]"
          )}
        >
          <DialogHeader className="text-right">
            <DialogTitle className={cn("text-[15px] font-extrabold", HEADING)}>
              {t("heldOrdersDialog.title")}
            </DialogTitle>
            <DialogDescription className={cn("text-[12.5px] leading-6", MUTED)}>
              {t("heldOrdersDialog.description")}
            </DialogDescription>
          </DialogHeader>

          {cart.length > 0 ? (
            <Button
              variant="outline"
              disabled={holdingOrder}
              className="h-11 gap-2 rounded-[10px] border-[#c7d9ff] bg-[#eff6ff] text-[13px] font-semibold text-[#2563eb]"
              onClick={() => void holdCurrentOrder()}
            >
              <Layers className="size-4" />
              {holdingOrder ? t("heldOrdersDialog.holding") : t("heldOrdersDialog.holdCurrent")}
            </Button>
          ) : null}

          <div className="flex max-h-[18rem] flex-col gap-1.5 overflow-y-auto">
            {heldOrders.length === 0 ? (
              <p className={cn("py-6 text-center text-[12px]", MUTED)}>
                {t("heldOrdersDialog.noOrders")}
              </p>
            ) : (
              heldOrders.map((order) => {
                const orderTotal = order.items.reduce(
                  (sum, item) => sum + item.unitPrice * item.quantity,
                  0
                )
                const busy = heldOrderBusyId === order.id
                return (
                  <div
                    key={order.id}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-[#e8edf3] p-2.5"
                  >
                    <div>
                      <p className={cn("text-[12.5px] font-bold", HEADING)}>
                        {order.customerName ?? t("common.cashCustomer")}
                      </p>
                      <p className={cn("text-[11px]", MUTED)}>
                        {t("heldOrdersDialog.productsCount", { count: order.items.length })} ·{" "}
                        {formatAmount(orderTotal, locale)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        disabled={busy}
                        className="h-8 rounded-[8px] bg-[#2563eb] px-3 text-[11.5px] font-semibold text-white hover:bg-[#1d4ed8]"
                        onClick={() => void resumeHeldOrder(order.id)}
                      >
                        {t("heldOrdersDialog.resume")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        className="h-8 rounded-[8px] border-[#e8edf3] px-2.5 text-[#dc2626] hover:bg-[#fef2f2]"
                        aria-label={t("heldOrdersDialog.deleteAriaLabel")}
                        onClick={() => void discardHeldOrder(order.id)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Print target, portaled to a real direct child of <body> -- NOT left nested inside this
          component's own tree. A `position: fixed` element nested deep in the page (the previous
          approach) still let the browser paginate the printed document against the FULL, very
          tall POS page underneath (visibility:hidden hides content but does not collapse its
          layout height), and a fixed element repeats on every one of those generated pages --
          which is exactly why a single sale was printing as 3-4 duplicate copies. Portaling
          straight to <body> plus `display: none` (not just visibility) on every OTHER direct
          child of <body> during print (see the style block) collapses the rest of the document
          to zero height, so the printed page is sized to just this receipt -- one page, once. */}
      {deliveryChoiceInvoice ? (
        <ReceiptDeliveryDialog
          invoice={deliveryChoiceInvoice}
          onPrint={() => {
            setDeliveryChoiceInvoice(null)
            printReceipt()
          }}
          onClose={() => {
            setDeliveryChoiceInvoice(null)
            searchInputRef.current?.focus()
          }}
        />
      ) : null}
      {whatsAppInvoice ? (
        <WhatsAppSendDialog
          invoice={whatsAppInvoice}
          open
          onOpenChange={(open) => {
            if (!open) setWhatsAppInvoice(null)
          }}
        />
      ) : null}

      {/* Phones and tablets: the cart sits below every product, so a bar pinned to the bottom
          keeps the item count and total in sight and jumps to the cart (and checkout) in a tap. */}
      {cart.length > 0 && !inLaundry && !inRepair && !cartInView ? (
        <button
          type="button"
          onClick={() =>
            document
              .getElementById("pos-cart")
              ?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
          className="fixed inset-x-3 bottom-3 z-40 flex h-14 items-center justify-between gap-3 rounded-2xl bg-[#2563eb] px-4 text-white shadow-[0_8px_24px_rgba(37,99,235,0.35)] lg:hidden"
        >
          <span className="flex items-center gap-2 text-[13px] font-bold">
            <span className="relative">
              <ShoppingCart className="size-5" />
              <span className="absolute -end-2 -top-2 flex size-4.5 min-w-4.5 items-center justify-center rounded-full bg-white px-1 text-[10px] font-extrabold text-[#2563eb]">
                {cart.length}
              </span>
            </span>
            <span className="ms-1">{t("cart.viewCart")}</span>
          </span>
          <span className="text-[15px] font-extrabold">{formatAmount(total, locale)}</span>
        </button>
      ) : null}

      {(lastReturn || successInvoice || exchangePrint) &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="zatca-print-invoice"
            data-paper={printSaleOnA4 ? "a4" : "thermal"}
            className="hidden print:block"
          >
            {exchangePrint && printSaleOnA4 ? (
              // On A4 an exchange is two pages: the credit note, then the new invoice.
              <>
                <A4CreditNoteSheet
                  creditNote={exchangePrint.creditNote}
                  qrDataUrl={exchangePrint.creditQr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  paymentMethodNames={paymentMethodNameByCode}
                />
                <div className="break-before-page" />
                <A4InvoiceSheet
                  invoice={exchangePrint.invoice}
                  paymentMethodNames={paymentMethodNameByCode}
                  qrDataUrl={exchangePrint.invoiceQr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  receiptTitleLines={
                    posSettings.showReceiptTitle ? posSettings.receiptTitleLines : null
                  }
                  receiptDescriptionLines={
                    posSettings.showReceiptTitle ? posSettings.receiptDescriptionLines : null
                  }
                />
              </>
            ) : exchangePrint ? (
              // An exchange prints both documents on one roll: the credit note for what came
              // back, then the new invoice.
              <>
                <CreditNoteReceipt
                  creditNote={exchangePrint.creditNote}
                  qrDataUrl={exchangePrint.creditQr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  paymentMethodNames={paymentMethodNameByCode}
                />
                <div className="my-3 border-t border-dashed border-black" />
                <ThermalInvoiceReceipt
                  invoice={exchangePrint.invoice}
                  paymentMethodNames={paymentMethodNameByCode}
                  qrDataUrl={exchangePrint.invoiceQr}
                  sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                  receiptTitleLines={
                    posSettings.showReceiptTitle ? posSettings.receiptTitleLines : null
                  }
                  receiptDescriptionLines={
                    posSettings.showReceiptTitle ? posSettings.receiptDescriptionLines : null
                  }
                />
              </>
            ) : lastReturn && printSaleOnA4 ? (
              <A4CreditNoteSheet
                creditNote={lastReturn}
                qrDataUrl={lastReturnQrDataUrl}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                paymentMethodNames={paymentMethodNameByCode}
              />
            ) : lastReturn ? (
              <CreditNoteReceipt
                creditNote={lastReturn}
                qrDataUrl={lastReturnQrDataUrl}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                paymentMethodNames={paymentMethodNameByCode}
              />
            ) : successInvoice && printSaleOnA4 ? (
              <A4InvoiceSheet
                invoice={successInvoice}
                paymentMethodNames={paymentMethodNameByCode}
                qrDataUrl={successQrDataUrl}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                receiptTitleLines={
                  posSettings.showReceiptTitle ? posSettings.receiptTitleLines : null
                }
                receiptDescriptionLines={
                  posSettings.showReceiptTitle ? posSettings.receiptDescriptionLines : null
                }
              />
            ) : successInvoice ? (
              <ThermalInvoiceReceipt
                invoice={successInvoice}
                paymentMethodNames={paymentMethodNameByCode}
                qrDataUrl={successQrDataUrl}
                sellerLogoUrl={currentOrganization?.logoUrl ?? null}
                receiptTitleLines={
                  posSettings.showReceiptTitle ? posSettings.receiptTitleLines : null
                }
                receiptDescriptionLines={
                  posSettings.showReceiptTitle ? posSettings.receiptDescriptionLines : null
                }
              />
            ) : null}
          </div>,
          document.body
        )}
      <style>{`
        @media print {
          body > *:not(#zatca-print-invoice):not(#laundry-print) { display: none !important; }
          html, body { background: #ffffff !important; }
          /* 72mm, not the full 80mm roll width: a real thermal printer's actual printable area is
             narrower than the paper itself, and real browser print/PDF pipelines were still
             clipping the right edge of every RTL row even at 76mm -- flex "justify-between" rows
             push their end item flush to this box's own edge, so any mismatch between the
             browser's mm->px conversion and the OS print driver's own shows up there first
             (centered header text has natural slack and never revealed it). This single width
             here is the ONLY place page width is set; ThermalInvoiceReceipt just fills whatever
             it's given (w-full, with its own inner padding as a second buffer). */
          #zatca-print-invoice[data-paper="thermal"] { width: 72mm; }
          #zatca-print-invoice[data-paper="a4"] { width: 100%; }
        }
        /* The @page height itself is set dynamically by printThermalReceipt() right before
           calling window.print() -- "auto" doesn't reliably stay one page in Chrome's real print
           pipeline, and a fixed oversized height (the previous approach here) can get silently
           clamped by a real printer driver's own advertised max page length, which is exactly
           what pushed the QR block onto a second sheet on a longer receipt. */
      `}</style>
    </div>
  )
}
