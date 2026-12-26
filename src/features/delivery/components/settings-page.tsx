"use client"

// The shop page's settings: its link and QR code, how it looks, how orders are received
// (delivery, pickup, fees, the smallest order), which branches take orders, and which of the
// cashier's products the page shows.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  Search,
  Trash2,
} from "lucide-react"
import QRCode from "qrcode"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppSwitch } from "@/components/app"

import { usePermissions } from "@/features/authentication"
import {
  AREA,
  FIELD,
  Field,
  HEADING,
  LoadFailed,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  SwitchRow,
  useLoad,
  useTx,
} from "@/features/menu"

import { deliveryService } from "../services/delivery.service"
import type { DeliverySettings, DeliverySettingsPatch } from "../types/delivery.types"
import { deliveryErrorText, shopLink } from "./shared"

const COLORS = ["#0f766e", "#2563eb", "#7c3aed", "#c2410c", "#be123c", "#15803d", "#0b1738"]
const MAX_SIDE = 800

// A logo chosen by the staff, made no larger than a phone needs and saved.
async function uploadLogo(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("image"))
    image.src = URL.createObjectURL(file)
  })
  const scale = Math.min(1, MAX_SIDE / Math.max(source.naturalWidth, source.naturalHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale))
  const pen = canvas.getContext("2d")
  if (!pen) throw new Error("canvas")
  pen.fillStyle = "#ffffff"
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(source, 0, 0, canvas.width, canvas.height)
  URL.revokeObjectURL(source.src)
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85)
  return deliveryService.uploadImage({
    contentType: "image/jpeg",
    dataBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
  })
}

const numberOf = (value: string) => {
  const parsed = Number(value.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

export function DeliverySettingsPage() {
  const { ar, tx, money } = useTx()
  const { can } = usePermissions()
  const canManage = can("pos:manage")
  const loaded = useLoad(() => deliveryService.settings(), [])
  const catalog = useLoad(() => deliveryService.products(), [])
  const [draft, setDraft] = useState<DeliverySettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [qr, setQr] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!loaded.data || draft) return
    const timer = window.setTimeout(() => setDraft(loaded.data), 0)
    return () => window.clearTimeout(timer)
  }, [loaded.data, draft])

  const savedSlug = loaded.data?.slug ?? null
  const link = savedSlug ? shopLink(savedSlug) : ""
  useEffect(() => {
    if (!link) return
    let stale = false
    QRCode.toDataURL(link, { margin: 1, width: 480, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!stale) setQr(url)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [link])

  const typed = search.trim().toLowerCase()
  const products = useMemo(
    () =>
      (catalog.data?.items ?? []).filter(
        (product) => !typed || product.name.toLowerCase().includes(typed)
      ),
    [catalog.data, typed]
  )

  if (loaded.failed) return <LoadFailed onRetry={loaded.reload} />
  if (!draft) return <Loading />
  const set = (patch: Partial<DeliverySettings>) =>
    setDraft((now) => (now ? { ...now, ...patch } : now))
  const toggleIn = (list: string[], value: string, on: boolean) =>
    on ? [...new Set([...list, value])] : list.filter((entry) => entry !== value)

  async function save(more: DeliverySettingsPatch = {}) {
    if (!draft) return
    if (!/^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$/.test(draft.slug.trim().toLowerCase())) {
      toast.error(
        tx(
          "الرابط: حروف إنجليزية صغيرة وأرقام وشرطة، من 3 أحرف.",
          "The link: lowercase English letters, digits and dashes, 3 characters or more."
        )
      )
      return
    }
    if (!draft.deliveryEnabled && !draft.pickupEnabled) {
      toast.error(
        tx("فعّلوا التوصيل أو الاستلام على الأقل.", "Turn on delivery or pickup at least.")
      )
      return
    }
    setSaving(true)
    try {
      const { organizationName: _n, invoicing: _i, branches: _b, ...patch } = { ...draft, ...more }
      void _n
      void _i
      void _b
      const saved = await deliveryService.updateSettings({
        ...patch,
        slug: patch.slug.trim().toLowerCase(),
      })
      loaded.setData(saved)
      setDraft(saved)
      catalog.reload()
      toast.success(tx("حُفظت الإعدادات", "Settings saved"))
    } catch (error) {
      toast.error(deliveryErrorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  async function chooseLogo(picked: File | undefined) {
    if (!picked) return
    setUploading(true)
    try {
      set({ logoUrl: await uploadLogo(picked) })
    } catch {
      toast.error(
        tx("تعذر رفع الصورة. جرّبوا صورة أخرى.", "Couldn't upload the picture. Try another.")
      )
    } finally {
      setUploading(false)
      if (file.current) file.current.value = ""
    }
  }

  const hiddenCount = (catalog.data?.items ?? []).filter((product) => {
    const byCategory = product.category ? draft.hiddenCategories.includes(product.category) : false
    return byCategory || draft.hiddenProducts.includes(product.id)
  }).length

  return (
    <div dir={ar ? "rtl" : "ltr"} className="flex flex-col gap-4 pb-24">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={ROUTES.delivery}
            aria-label={tx("رجوع للطلبات", "Back to orders")}
            className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-[#e1e7f0] bg-white text-[#52607a] hover:bg-[#f7f9fc]"
          >
            <ArrowRight className={cn("size-5", !ar && "rotate-180")} />
          </Link>
          <div className="min-w-0">
            <h1 className={cn("text-[22px] leading-8 font-extrabold", HEADING)}>
              {tx("إعدادات المتجر", "Shop settings")}
            </h1>
            <p className={cn("mt-0.5 text-[13px]", MUTED)}>
              {tx(
                "صفحة يشاركها متجركم مع عملائه ليطلبوا منها. المنتجات والأسعار والمخزون من الكاشير نفسه.",
                "A page your shop shares with its customers to order from. Products, prices and stock come from the cashier itself."
              )}
            </p>
          </div>
        </div>
        {canManage ? (
          <button type="button" className={PRIMARY} disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {tx("حفظ", "Save")}
          </button>
        ) : null}
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className={cn(PANEL, "space-y-4 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("الرابط والنشر", "Link and publishing")}
            </h2>
            <SwitchRow
              checked={draft.published}
              disabled={!canManage}
              onChange={(published) => set({ published })}
              label={tx("نشر صفحة المتجر", "Publish the shop page")}
              hint={tx(
                "ما دامت غير منشورة لا يراها أحد. انشروها بعد مراجعة المنتجات المعروضة.",
                "Nobody sees it until it is published. Publish after checking the products shown."
              )}
            />
            <Field
              label={tx("رابط المتجر", "Shop link")}
              hint={tx(
                "حروف إنجليزية صغيرة وأرقام وشرطة. تغيير الرابط يُبطل الرابط القديم.",
                "Lowercase English letters, digits and dashes. Changing it breaks the old link."
              )}
            >
              <div className="flex items-center gap-2" dir="ltr">
                <span className="shrink-0 text-[12.5px] text-[#6b7b96]">
                  {shopLink("").replace(/^https?:\/\//, "")}
                </span>
                <input
                  className={FIELD}
                  value={draft.slug}
                  maxLength={60}
                  disabled={!canManage}
                  aria-label={tx("رابط المتجر", "Shop link")}
                  onChange={(event) => set({ slug: event.target.value })}
                />
              </div>
            </Field>
            <SwitchRow
              checked={draft.acceptingOrders}
              disabled={!canManage}
              onChange={(acceptingOrders) => set({ acceptingOrders })}
              label={tx("استقبال الطلبات", "Taking orders")}
              hint={tx(
                "أطفئوه وقت الزحام أو الإغلاق: تبقى الصفحة للتصفح ويتوقف الطلب.",
                "Turn it off when busy or closed: the page stays for browsing, ordering stops."
              )}
            />
          </section>

          <section className={cn(PANEL, "space-y-4 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("هوية المتجر", "The shop's look")}
            </h2>
            <div className="flex flex-wrap items-start gap-4">
              <div>
                <input
                  ref={file}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => void chooseLogo(event.target.files?.[0])}
                />
                <div className="relative size-[112px] overflow-hidden rounded-[16px] border border-dashed border-[#cfd8e6] bg-[#f7f9fc]">
                  {draft.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the shop's own logo, shown as-is
                    <img src={draft.logoUrl} alt="" className="size-full object-cover" />
                  ) : null}
                  <button
                    type="button"
                    disabled={!canManage || uploading}
                    aria-label={tx("شعار المتجر", "Shop logo")}
                    onClick={() => file.current?.click()}
                    className={cn(
                      "absolute inset-0 flex flex-col items-center justify-center gap-1 text-[12px] font-semibold transition",
                      draft.logoUrl
                        ? "text-transparent hover:bg-black/45 hover:text-white"
                        : "text-[#52607a] hover:bg-[#eef2f8]"
                    )}
                  >
                    {uploading ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : (
                      <ImagePlus className="size-5" />
                    )}
                    {draft.logoUrl ? tx("تغيير", "Change") : tx("الشعار", "Logo")}
                  </button>
                  {draft.logoUrl && canManage ? (
                    <button
                      type="button"
                      aria-label={tx("حذف الشعار", "Remove the logo")}
                      onClick={() => set({ logoUrl: null })}
                      className="absolute end-1.5 top-1.5 flex size-7 items-center justify-center rounded-full bg-white/95 text-[#b42318] shadow"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="grid min-w-0 flex-1 gap-4 sm:grid-cols-2">
                <Field
                  label={tx("اسم المتجر", "Shop name")}
                  hint={tx(
                    "إن تُرك فارغًا يظهر اسم المنشأة.",
                    "Left empty, the business's name shows."
                  )}
                >
                  <input
                    className={FIELD}
                    value={draft.displayName ?? ""}
                    maxLength={120}
                    disabled={!canManage}
                    placeholder={draft.organizationName}
                    onChange={(event) => set({ displayName: event.target.value || null })}
                  />
                </Field>
                <Field label={tx("وصف قصير", "Short line")} optional>
                  <input
                    className={FIELD}
                    value={draft.tagline ?? ""}
                    maxLength={200}
                    disabled={!canManage}
                    placeholder={tx("خضار وفواكه ومواد غذائية", "Groceries, fruit and vegetables")}
                    onChange={(event) => set({ tagline: event.target.value || null })}
                  />
                </Field>
                <Field label={tx("جوال المتجر", "Shop phone")} optional>
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={draft.phone ?? ""}
                    maxLength={32}
                    disabled={!canManage}
                    placeholder="05xxxxxxxx"
                    onChange={(event) => set({ phone: event.target.value || null })}
                  />
                </Field>
                <Field
                  label={tx("واتساب المتجر", "Shop WhatsApp")}
                  optional
                  hint={tx("بالصيغة الدولية: 9665xxxxxxxx", "International form: 9665xxxxxxxx")}
                >
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={draft.whatsapp ?? ""}
                    maxLength={32}
                    disabled={!canManage}
                    placeholder="9665xxxxxxxx"
                    onChange={(event) => set({ whatsapp: event.target.value || null })}
                  />
                </Field>
              </div>
            </div>
            <div>
              <p className={cn("mb-2 text-[12.5px] font-semibold text-[#344054]")}>
                {tx("لون الصفحة", "Page colour")}
              </p>
              <div className="flex flex-wrap gap-2">
                {COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    disabled={!canManage}
                    aria-label={color}
                    onClick={() => set({ accentColor: color })}
                    style={{ backgroundColor: color }}
                    className={cn(
                      "size-9 rounded-full ring-offset-2 transition",
                      draft.accentColor.toLowerCase() === color ? "ring-2 ring-[#0b1738]" : ""
                    )}
                  />
                ))}
              </div>
            </div>
            <Field label={tx("تنبيه أعلى الصفحة", "Notice at the top")} optional>
              <textarea
                className={AREA}
                value={draft.notice ?? ""}
                maxLength={300}
                disabled={!canManage}
                placeholder={tx(
                  "مثال: التوصيل داخل حي النرجس والياسمين فقط.",
                  "e.g. Delivery inside two districts only."
                )}
                onChange={(event) => set({ notice: event.target.value || null })}
              />
            </Field>
          </section>

          <section className={cn(PANEL, "space-y-4 p-5")}>
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("استلام الطلب والرسوم", "Receiving the order and fees")}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <SwitchRow
                checked={draft.deliveryEnabled}
                disabled={!canManage}
                onChange={(deliveryEnabled) => set({ deliveryEnabled })}
                label={tx("التوصيل", "Delivery")}
                hint={tx(
                  "يرسل العميل موقعه مع الطلب.",
                  "The customer sends their location with the order."
                )}
              />
              <SwitchRow
                checked={draft.pickupEnabled}
                disabled={!canManage}
                onChange={(pickupEnabled) => set({ pickupEnabled })}
                label={tx("الاستلام من المتجر", "Pickup")}
                hint={tx("يطلب ثم يأتي ليستلم.", "They order, then come to collect.")}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label={tx("رسوم التوصيل (ر.س)", "Delivery fee (SAR)")}
                hint={tx("شاملة الضريبة.", "VAT included.")}
              >
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="decimal"
                  disabled={!canManage}
                  value={String(draft.deliveryFee)}
                  onChange={(event) => set({ deliveryFee: numberOf(event.target.value) })}
                />
              </Field>
              <Field label={tx("توصيل مجاني من (ر.س)", "Free delivery from (SAR)")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="decimal"
                  disabled={!canManage}
                  value={draft.freeDeliveryFrom === null ? "" : String(draft.freeDeliveryFrom)}
                  onChange={(event) =>
                    set({
                      freeDeliveryFrom: event.target.value.trim()
                        ? numberOf(event.target.value)
                        : null,
                    })
                  }
                />
              </Field>
              <Field label={tx("أقل قيمة للطلب (ر.س)", "Smallest order (SAR)")}>
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="decimal"
                  disabled={!canManage}
                  value={String(draft.minOrder)}
                  onChange={(event) => set({ minOrder: numberOf(event.target.value) })}
                />
              </Field>
            </div>
            <Field
              label={tx("مدة التوصيل كما يقرؤها العميل", "Delivery time, as the customer reads it")}
              optional
            >
              <input
                className={FIELD}
                value={draft.deliveryTimeNote ?? ""}
                maxLength={120}
                disabled={!canManage}
                placeholder={tx("التوصيل خلال 45 دقيقة", "Delivered within 45 minutes")}
                onChange={(event) => set({ deliveryTimeNote: event.target.value || null })}
              />
            </Field>
            <p
              className={cn(
                "rounded-[12px] bg-[#f7f9fc] px-3.5 py-3 text-[12.5px] leading-6",
                MUTED
              )}
            >
              {tx(
                "الدفع عند التسليم أو الاستلام (نقدًا أو بالشبكة). عند «إتمام الدفع» تصدر فاتورة الكاشير وتُخصم المنتجات من مخزون الفرع.",
                "Payment is at the door or at pickup (cash or card machine). «Complete payment» issues the cashier invoice and takes the products from the branch's stock."
              )}
            </p>
          </section>

          {draft.branches.length > 1 ? (
            <section className={cn(PANEL, "space-y-3 p-5")}>
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("الفروع التي تستقبل الطلبات", "Branches that take orders")}
              </h2>
              <p className={cn("text-[12.5px] leading-5", MUTED)}>
                {tx(
                  "يختار العميل الفرع، ويرى مخزون ذلك الفرع، ويصل الطلب إليه. إن لم تختاروا شيئًا فالفرع الأول.",
                  "The customer picks the branch, sees its stock, and the order goes to it. With none chosen, the first branch."
                )}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {draft.branches.map((branch) => (
                  <label
                    key={branch.id}
                    className="flex items-center justify-between gap-3 rounded-[14px] border border-[#eef2f8] p-3"
                  >
                    <span className={cn("text-[13px] font-bold", HEADING)} dir="auto">
                      {branch.name}
                    </span>
                    <AppSwitch
                      checked={draft.workspaceIds.includes(branch.id)}
                      disabled={!canManage}
                      onCheckedChange={(on) =>
                        set({ workspaceIds: toggleIn(draft.workspaceIds, branch.id, on) })
                      }
                      aria-label={branch.name}
                    />
                  </label>
                ))}
              </div>
            </section>
          ) : null}

          <section className={cn(PANEL, "space-y-4 p-5")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("المنتجات المعروضة", "Products shown")}
              </h2>
              <span className={cn("text-[12.5px]", MUTED)}>
                {catalog.data
                  ? tx(
                      `${catalog.data.items.length - hiddenCount} معروض · ${hiddenCount} مخفي`,
                      `${catalog.data.items.length - hiddenCount} shown · ${hiddenCount} hidden`
                    )
                  : ""}
              </span>
            </div>
            <p className={cn("text-[12.5px] leading-5", MUTED)}>
              {tx(
                "تظهر منتجات الكاشير المفعّلة ذات السعر (البسيطة، بالوزن، والمجموعات). المنتجات ذات المقاسات لا تظهر في هذه النسخة.",
                "The cashier's active, priced products show (simple, by weight and bundles). Products with sizes do not show in this version."
              )}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <SwitchRow
                checked={draft.showStock}
                disabled={!canManage}
                onChange={(showStock) => set({ showStock })}
                label={tx("إظهار الكمية المتوفرة", "Show how many are left")}
                hint={tx("مثل: متوفر 12.", "e.g. 12 left.")}
              />
              <SwitchRow
                checked={draft.hideSoldOut}
                disabled={!canManage}
                onChange={(hideSoldOut) => set({ hideSoldOut })}
                label={tx("إخفاء ما نفد مخزونه", "Hide what is sold out")}
                hint={tx(
                  "وإلا يظهر مكتوبًا عليه «غير متوفر الآن».",
                  "Otherwise it shows as not available now."
                )}
              />
            </div>
            {(catalog.data?.categories ?? []).length > 0 ? (
              <div>
                <p className="mb-2 text-[12.5px] font-semibold text-[#344054]">
                  {tx("الأقسام (اضغطوا لإخفاء قسم كامل)", "Categories (press to hide a whole one)")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(catalog.data?.categories ?? []).map((category) => {
                    const hidden = draft.hiddenCategories.includes(category)
                    return (
                      <button
                        key={category}
                        type="button"
                        disabled={!canManage}
                        onClick={() =>
                          set({
                            hiddenCategories: toggleIn(draft.hiddenCategories, category, !hidden),
                          })
                        }
                        className={cn(
                          "inline-flex h-9 items-center rounded-full border px-3.5 text-[12.5px] font-semibold transition",
                          hidden
                            ? "border-[#e1e7f0] bg-[#f2f4f7] text-[#98a4b8] line-through"
                            : "border-[#abefc6] bg-[#ecfdf3] text-[#067647]"
                        )}
                      >
                        {category}
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
            <label className="relative block">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#98a4b8]" />
              <input
                className={cn(FIELD, "ps-9")}
                value={search}
                placeholder={tx("ابحثوا عن منتج", "Search a product")}
                aria-label={tx("ابحثوا عن منتج", "Search a product")}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {catalog.data === null ? (
              <Loading />
            ) : products.length === 0 ? (
              <p className={cn("py-8 text-center text-[13px]", MUTED)}>
                {catalog.data.items.length === 0
                  ? tx(
                      "لا توجد منتجات مفعّلة بسعر في الكاشير بعد.",
                      "No active, priced products in the cashier yet."
                    )
                  : tx("لا يوجد منتج بهذا الاسم.", "No product with this name.")}
              </p>
            ) : (
              <ul className="max-h-[420px] divide-y divide-[#f3f6fb] overflow-y-auto rounded-[14px] border border-[#eef2f8]">
                {products.slice(0, 300).map((product) => {
                  const byCategory = product.category
                    ? draft.hiddenCategories.includes(product.category)
                    : false
                  const shown = !byCategory && !draft.hiddenProducts.includes(product.id)
                  return (
                    <li key={product.id} className="flex items-center gap-3 px-3 py-2.5">
                      {product.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- the shop's own picture
                        <img
                          src={product.imageUrl}
                          alt=""
                          className="size-10 shrink-0 rounded-[10px] object-cover"
                        />
                      ) : (
                        <span className="size-10 shrink-0 rounded-[10px] bg-[#f3f6fb]" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={cn("truncate text-[13px] font-bold", HEADING)} dir="auto">
                          {product.name}
                        </p>
                        <p className={cn("text-[12px]", MUTED)}>
                          {money(product.price)}
                          {product.category ? ` · ${product.category}` : ""}
                          {product.available !== null
                            ? ` · ${tx(`المتوفر ${product.available}`, `${product.available} left`)}`
                            : ""}
                        </p>
                      </div>
                      <AppSwitch
                        checked={shown}
                        disabled={!canManage || byCategory}
                        onCheckedChange={(on) =>
                          set({ hiddenProducts: toggleIn(draft.hiddenProducts, product.id, !on) })
                        }
                        aria-label={tx(`عرض ${product.name}`, `Show ${product.name}`)}
                      />
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>

        <aside className={cn(PANEL, "space-y-3 p-5 lg:sticky lg:top-24")}>
          <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
            {tx("شاركوا المتجر", "Share the shop")}
          </h2>
          {loaded.data?.published ? (
            <>
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- a QR code drawn on this device
                <img
                  src={qr}
                  alt={tx("رمز QR للمتجر", "The shop's QR code")}
                  className="mx-auto w-full max-w-[220px] rounded-[14px] border border-[#eef2f8]"
                />
              ) : null}
              <p
                className="break-all rounded-[12px] bg-[#f3f6fb] px-3 py-2 text-center font-mono text-[12px] text-[#344054]"
                dir="ltr"
              >
                {link}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={cn(SECONDARY, "h-10")}
                  onClick={() => {
                    void navigator.clipboard.writeText(link)
                    toast.success(tx("نُسخ الرابط", "Link copied"))
                  }}
                >
                  <Copy className="size-4" />
                  {tx("نسخ الرابط", "Copy link")}
                </button>
                <a href={link} target="_blank" rel="noreferrer" className={cn(SECONDARY, "h-10")}>
                  <ExternalLink className="size-4" />
                  {tx("فتح الصفحة", "Open page")}
                </a>
                {qr ? (
                  <a
                    href={qr}
                    download={`shop-${savedSlug}.png`}
                    className={cn(SECONDARY, "col-span-2 h-10")}
                  >
                    <Download className="size-4" />
                    {tx("تنزيل رمز QR للطباعة", "Download the QR code")}
                  </a>
                ) : null}
              </div>
              <p className={cn("text-[12px] leading-5", MUTED)}>
                {tx(
                  "أرسلوا الرابط لعملائكم في واتساب، أو اطبعوا الرمز على الفاتورة وباب المتجر.",
                  "Send the link to your customers on WhatsApp, or print the code on receipts and the shop door."
                )}
              </p>
            </>
          ) : (
            <p
              className={cn(
                "rounded-[12px] bg-[#fffaeb] px-3.5 py-3 text-[13px] leading-6 font-semibold text-[#93370d]"
              )}
            >
              {tx(
                "فعّلوا «نشر صفحة المتجر» ثم اضغطوا حفظ ليظهر الرابط ورمز QR هنا.",
                "Turn on «Publish the shop page» and press Save: the link and QR code appear here."
              )}
            </p>
          )}
        </aside>
      </div>
    </div>
  )
}
