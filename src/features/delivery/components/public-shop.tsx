"use client"

// The shop's page for its customers (app.madar.my/shop/<slug>): the shop's products with their
// prices and what is in stock, a cart, and an order sent with the customer's name, mobile and
// location, for delivery or pickup. After sending, the same page follows the order.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Bike,
  Check,
  ChevronRight,
  Loader2,
  LocateFixed,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBasket,
  Store,
  Trash2,
  UserRound,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"

import { deliveryService } from "../services/delivery.service"
import type {
  DeliveryOrderType,
  DeliveryStatus,
  PublicAccount,
  PublicAccountOrder,
  PublicShop,
  PublicShopOrder,
  ShopProduct,
} from "../types/delivery.types"

const money = (value: number) =>
  `${new Intl.NumberFormat("ar-SA-u-nu-latn", { maximumFractionDigits: 2 }).format(value || 0)} ر.س`
const amount = (value: number) =>
  new Intl.NumberFormat("ar-SA-u-nu-latn", { maximumFractionDigits: 3 }).format(value)

// The server's refusals, in the customer's words.
const REFUSALS: Record<string, string> = {
  DELIVERY_CLOSED: "المتجر لا يستقبل طلبات الآن. حاولوا لاحقًا.",
  DELIVERY_TYPE_OFF: "طريقة الاستلام هذه غير متاحة الآن.",
  DELIVERY_LOCATION_REQUIRED: "حدّدوا موقعكم أو اكتبوا العنوان ليصلكم الطلب.",
  DELIVERY_PRODUCT_GONE: "أحد المنتجات لم يعد متاحًا. حدّثنا السلة، راجعوها ثم أرسلوا.",
  DELIVERY_OUT_OF_STOCK: "الكمية المتوفرة من أحد المنتجات أقل مما في السلة. حدّثنا السلة.",
  DELIVERY_QUANTITY: "راجعوا الكميات في السلة.",
  DELIVERY_MIN_ORDER: "قيمة الطلب أقل من الحد الأدنى.",
  DELIVERY_RATE_LIMITED: "طلبات كثيرة في وقت قصير. حاولوا بعد دقائق.",
  DELIVERY_ORDER_UNDERWAY: "بدأ المتجر تجهيز الطلب، ولا يمكن إلغاؤه من هنا. تواصلوا مع المتجر.",
  DELIVERY_PHONE_INVALID: "رقم الجوال غير صحيح.",
  DELIVERY_SIGN_IN_UNAVAILABLE: "الدخول برقم الجوال غير متاح الآن.",
  DELIVERY_CODE_WAIT: "أرسلنا رمزًا قبل قليل. انتظروا دقيقة ثم اطلبوا رمزًا آخر.",
  DELIVERY_CODE_WRONG: "الرمز غير صحيح أو انتهت مدته.",
  VALIDATION_ERROR: "راجعوا الاسم ورقم الجوال.",
}
const refusal = (error: unknown) => {
  const code = error && typeof error === "object" ? (error as { code?: string }).code : undefined
  return (code && REFUSALS[code]) || "تعذّر إرسال الطلب. تأكدوا من الاتصال وحاولوا مرة أخرى."
}

const STEPS: Record<DeliveryOrderType, Array<{ status: DeliveryStatus; label: string }>> = {
  delivery: [
    { status: "new", label: "وصل الطلب للمتجر" },
    { status: "preparing", label: "يُجهَّز الآن" },
    { status: "ready", label: "جاهز" },
    { status: "out", label: "في الطريق إليكم" },
    { status: "completed", label: "تم التسليم" },
  ],
  pickup: [
    { status: "new", label: "وصل الطلب للمتجر" },
    { status: "preparing", label: "يُجهَّز الآن" },
    { status: "ready", label: "جاهز للاستلام" },
    { status: "completed", label: "تم الاستلام" },
  ],
}

const cartKey = (slug: string) => `madar-shop-cart:${slug}`
const orderKey = (slug: string) => `madar-shop-order:${slug}`
const accountKey = (slug: string) => `madar-shop-account:${slug}`
const WHO_KEY = "madar-shop-customer"
const remembered = <T,>(key: string, fallback: T): T => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
const remember = (key: string, value: unknown) => {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not remembered on this phone; the page still works for this visit.
  }
}

const FIELD =
  "h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-[16px] text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15"

function Picture({ product, className }: { product: ShopProduct; className?: string }) {
  return product.imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- the shop's own picture, shown as-is
    <img src={product.imageUrl} alt="" loading="lazy" className={cn("object-cover", className)} />
  ) : (
    <span className={cn("flex items-center justify-center bg-slate-100 text-slate-300", className)}>
      <ShoppingBasket className="size-8" />
    </span>
  )
}

// One step up or down for a product: whole pieces, or quarters of what is sold by weight.
const stepOf = (product: ShopProduct) => (product.weighted ? 0.25 : 1)

function Stepper({
  product,
  quantity,
  onChange,
  small,
}: {
  product: ShopProduct
  quantity: number
  onChange: (next: number) => void
  small?: boolean
}) {
  const step = stepOf(product)
  const atMost = product.available === null ? 999 : product.available
  const size = small ? "size-8" : "size-10"
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label="أقل"
        onClick={() => onChange(Math.max(0, Math.round((quantity - step) * 100) / 100))}
        className={cn(
          size,
          "flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 active:scale-95"
        )}
      >
        {quantity <= step ? (
          <Trash2 className="size-4 text-rose-500" />
        ) : (
          <Minus className="size-4" />
        )}
      </button>
      <span className="min-w-9 text-center text-[15px] font-extrabold tabular-nums text-slate-900">
        {amount(quantity)}
      </span>
      <button
        type="button"
        aria-label="أكثر"
        disabled={quantity + step > atMost + 1e-9}
        onClick={() => onChange(Math.round((quantity + step) * 100) / 100)}
        className={cn(
          size,
          "flex items-center justify-center rounded-full bg-[var(--accent)] text-white active:scale-95 disabled:opacity-35"
        )}
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}

// ---- the order, followed by the customer ----

// What is ordered again: the lines of an earlier order.
type AgainLine = { productId: string | null; name: string; quantity: number }

function OrderView({
  token,
  onNew,
  onAgain,
  onAccount,
}: {
  token: string
  onNew: () => void
  onAgain: (lines: AgainLine[]) => void
  onAccount: () => void
}) {
  const [view, setView] = useState<PublicShopOrder | null>(null)
  const [gone, setGone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    const ask = () =>
      deliveryService
        .publicOrder(token)
        .then((next) => {
          if (!stopped) setView(next)
        })
        .catch((failure: unknown) => {
          if (!stopped && (failure as { status?: number }).status === 404) setGone(true)
        })
    void ask()
    const timer = window.setInterval(() => void ask(), 8000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [token])

  if (gone) {
    return (
      <div className="mx-auto max-w-md px-5 py-20 text-center">
        <p className="text-[15px] font-bold text-slate-900">لم نجد هذا الطلب.</p>
        <button
          type="button"
          onClick={onNew}
          className="mt-4 h-12 rounded-2xl bg-[var(--accent)] px-6 text-[15px] font-bold text-white"
        >
          العودة للمتجر
        </button>
      </div>
    )
  }
  if (!view) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Loader2 className="size-6 animate-spin" />
      </div>
    )
  }
  const { order, shop } = view
  const steps = STEPS[order.type]
  const at = steps.findIndex((step) => step.status === order.status)
  const ended = order.status === "rejected" || order.status === "cancelled"
  const whatsapp = shop.whatsapp?.replace(/[^0-9]/g, "")

  async function cancel() {
    setBusy(true)
    setError(null)
    try {
      setView(await deliveryService.publicCancel(token))
    } catch (failure) {
      setError(refusal(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 pb-16 pt-6">
      <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
        <p className="text-[13px] font-semibold text-slate-500">{shop.name}</p>
        <h1 className="mt-1 text-[22px] font-extrabold text-slate-900">طلب رقم {order.number}</h1>
        <p className="mt-1 text-[13px] text-slate-500">
          {order.type === "delivery" ? "توصيل" : "استلام من المتجر"}
          {order.branchName ? ` · ${order.branchName}` : ""}
        </p>

        {ended ? (
          <div className="mt-4 rounded-2xl bg-rose-50 p-4 text-[14px] leading-6 text-rose-800">
            <p className="font-bold">
              {order.status === "rejected" ? "اعتذر المتجر عن هذا الطلب." : "أُلغي الطلب."}
            </p>
            {order.rejectReason ? <p className="mt-1">{order.rejectReason}</p> : null}
          </div>
        ) : (
          <ol className="mt-5 space-y-3">
            {steps.map((step, index) => {
              const done = index <= at
              return (
                <li key={step.status} className="flex items-center gap-3">
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold",
                      done ? "bg-[var(--accent)] text-white" : "bg-slate-100 text-slate-400"
                    )}
                  >
                    {done ? <Check className="size-4" /> : index + 1}
                  </span>
                  <span
                    className={cn(
                      "text-[15px]",
                      index === at
                        ? "font-extrabold text-slate-900"
                        : done
                          ? "text-slate-700"
                          : "text-slate-400"
                    )}
                  >
                    {step.label}
                    {step.status === "out" && index === at && order.driverName
                      ? ` (${order.driverName})`
                      : ""}
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        {!ended && order.status !== "completed" && shop.deliveryTimeNote ? (
          <p className="mt-4 rounded-2xl bg-slate-50 px-4 py-3 text-[13px] text-slate-600">
            {shop.deliveryTimeNote}
          </p>
        ) : null}
      </div>

      <div className="mt-4 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
        <ul className="space-y-2.5">
          {order.items.map((line) => (
            <li key={line.id} className="flex items-baseline justify-between gap-3 text-[14px]">
              <span className="min-w-0 text-slate-800">
                <b className="tabular-nums">{amount(line.quantity)}</b> × {line.name}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                {money(line.unitPrice * line.quantity)}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-[14px]">
          {order.deliveryFee > 0 ? (
            <p className="flex justify-between text-slate-600">
              <span>التوصيل</span>
              <span className="tabular-nums">{money(order.deliveryFee)}</span>
            </p>
          ) : null}
          <p className="flex justify-between text-[16px] font-extrabold text-slate-900">
            <span>الإجمالي</span>
            <span className="tabular-nums">{money(order.total)}</span>
          </p>
          <p className="text-[12.5px] text-slate-500">
            الدفع عند {order.type === "delivery" ? "الاستلام من المندوب" : "الاستلام"}:{" "}
            {order.payWith === "card" ? "بطاقة (شبكة)" : "نقدًا"}
          </p>
        </div>
        {order.address ? (
          <p className="mt-3 flex gap-2 text-[13px] leading-6 text-slate-600">
            <MapPin className="mt-1 size-4 shrink-0" />
            {order.address}
          </p>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-center text-[13px] text-rose-600">{error}</p> : null}
      <div className="mt-4 grid gap-2">
        {shop.phone || whatsapp ? (
          <div className="grid grid-cols-2 gap-2">
            {shop.phone ? (
              <a
                href={`tel:${shop.phone}`}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-white text-[14px] font-bold text-slate-800 ring-1 ring-slate-200"
              >
                <Phone className="size-4" />
                اتصال بالمتجر
              </a>
            ) : null}
            {whatsapp ? (
              <a
                href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(`بخصوص الطلب رقم ${order.number}`)}`}
                target="_blank"
                rel="noreferrer"
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-white text-[14px] font-bold text-slate-800 ring-1 ring-slate-200"
              >
                <MessageCircle className="size-4" />
                واتساب
              </a>
            ) : null}
          </div>
        ) : null}
        {order.status === "new" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void cancel()}
            className="h-12 rounded-2xl text-[14px] font-bold text-rose-600 ring-1 ring-rose-200 disabled:opacity-60"
          >
            إلغاء الطلب
          </button>
        ) : null}
        {ended || order.status === "completed" ? (
          <button
            type="button"
            onClick={() => onAgain(order.items)}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-[15px] font-bold text-white"
          >
            <RotateCcw className="size-4" />
            إعادة الطلب نفسه
          </button>
        ) : null}
        <button
          type="button"
          onClick={onNew}
          className={cn(
            "h-12 rounded-2xl text-[15px] font-bold",
            ended || order.status === "completed"
              ? "bg-white text-slate-800 ring-1 ring-slate-200"
              : "bg-[var(--accent)] text-white"
          )}
        >
          {ended || order.status === "completed" ? "طلب جديد" : "العودة للمتجر"}
        </button>
        <button
          type="button"
          onClick={onAccount}
          className="flex h-12 items-center justify-center gap-2 rounded-2xl text-[14px] font-bold text-slate-700"
        >
          <UserRound className="size-4" />
          حسابي وطلباتي
        </button>
      </div>
      <p className="mt-6 text-center text-[11.5px] text-slate-400">هذه الصفحة تتحدّث تلقائيًا.</p>
    </div>
  )
}

// ---- the customer's account ----

const STATUS_WORD: Record<DeliveryStatus, { label: string; tone: string }> = {
  new: { label: "وصل للمتجر", tone: "bg-sky-50 text-sky-700" },
  preparing: { label: "يُجهَّز", tone: "bg-amber-50 text-amber-700" },
  ready: { label: "جاهز", tone: "bg-emerald-50 text-emerald-700" },
  out: { label: "في الطريق", tone: "bg-violet-50 text-violet-700" },
  completed: { label: "مكتمل", tone: "bg-slate-100 text-slate-600" },
  rejected: { label: "اعتذر المتجر", tone: "bg-rose-50 text-rose-700" },
  cancelled: { label: "ملغي", tone: "bg-slate-100 text-slate-500" },
}
const dayOf = (value: string) =>
  new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))

// Signing in with a code sent to the mobile on WhatsApp: proves the number, so the orders made
// for it show on this phone too.
function SignIn({
  slug,
  accountToken,
  startWith,
  onToken,
}: {
  slug: string
  accountToken: string | null
  startWith: string
  onToken: (token: string) => void
}) {
  const [phone, setPhone] = useState(startWith)
  const [code, setCode] = useState("")
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start() {
    setError(null)
    setBusy(true)
    try {
      await deliveryService.publicSignInStart(slug, phone.trim())
      setSent(true)
    } catch (failure) {
      setError(refusal(failure))
    } finally {
      setBusy(false)
    }
  }
  async function finish() {
    setError(null)
    setBusy(true)
    try {
      const done = await deliveryService.publicSignInFinish(slug, {
        phone: phone.trim(),
        code: code.trim(),
        accountToken,
      })
      onToken(done.accountToken)
    } catch (failure) {
      setError(refusal(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <input
        className={FIELD}
        dir="ltr"
        inputMode="tel"
        value={phone}
        maxLength={20}
        disabled={sent}
        placeholder="05xxxxxxxx"
        aria-label="رقم الجوال"
        onChange={(event) => setPhone(event.target.value)}
      />
      {sent ? (
        <>
          <p className="text-[13px] leading-6 text-slate-600">
            إن كان لهذا الرقم طلب سابق هنا فستصله الآن رسالة واتساب فيها رمز من 6 أرقام.
          </p>
          <input
            className={cn(FIELD, "text-center tracking-[0.4em]")}
            dir="ltr"
            inputMode="numeric"
            value={code}
            maxLength={6}
            placeholder="······"
            aria-label="رمز التحقق"
            onChange={(event) => setCode(event.target.value)}
          />
        </>
      ) : null}
      {error ? <p className="text-[13px] text-rose-600">{error}</p> : null}
      <button
        type="button"
        disabled={
          busy || (sent ? code.trim().length < 4 : phone.replace(/[^0-9٠-٩]/g, "").length < 9)
        }
        onClick={() => void (sent ? finish() : start())}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-[15px] font-bold text-white disabled:opacity-50"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {sent ? "تأكيد الرمز" : "أرسلوا لي رمزًا على واتساب"}
      </button>
      {sent ? (
        <button
          type="button"
          onClick={() => {
            setSent(false)
            setCode("")
            setError(null)
          }}
          className="w-full text-center text-[13px] font-semibold text-slate-500"
        >
          تغيير الرقم
        </button>
      ) : null}
    </div>
  )
}

function AccountView({
  slug,
  accountToken,
  onToken,
  onBack,
  onOpen,
  onAgain,
  onProfile,
}: {
  slug: string
  accountToken: string | null
  onToken: (token: string) => void
  onBack: () => void
  onOpen: (orderToken: string) => void
  onAgain: (order: PublicAccountOrder) => void
  // The saved details changed: the next order starts from them.
  onProfile: (profile: PublicAccount["profile"]) => void
}) {
  const [account, setAccount] = useState<PublicAccount | null>(null)
  const [state, setState] = useState<"loading" | "none" | "ready">("loading")
  const [offered, setOffered] = useState(false)
  const [name, setName] = useState("")
  const [address, setAddress] = useState("")
  const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [proving, setProving] = useState(false)
  const told = useRef(onProfile)
  useEffect(() => {
    told.current = onProfile
  })

  const take = useCallback((next: PublicAccount) => {
    setAccount(next)
    setName(next.profile.name)
    setAddress(next.profile.address ?? "")
    setPoint(
      next.profile.latitude !== null && next.profile.longitude !== null
        ? { latitude: next.profile.latitude, longitude: next.profile.longitude }
        : null
    )
    setState("ready")
    told.current(next.profile)
  }, [])

  useEffect(() => {
    let stale = false
    const timer = window.setTimeout(() => {
      if (!accountToken) {
        setState("none")
        void deliveryService
          .publicSignInOffered(slug)
          .then((value) => {
            if (!stale) setOffered(value)
          })
          .catch(() => undefined)
        return
      }
      deliveryService
        .publicAccount(slug, accountToken)
        .then((next) => {
          if (!stale) take(next)
        })
        .catch(() => {
          if (!stale) setState("none")
        })
    }, 0)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [slug, accountToken, take])

  function locate() {
    if (!("geolocation" in navigator)) return setNote("المتصفح لا يسمح بتحديد الموقع.")
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPoint({
          latitude: Math.round(position.coords.latitude * 1e6) / 1e6,
          longitude: Math.round(position.coords.longitude * 1e6) / 1e6,
        })
        setLocating(false)
      },
      () => {
        setLocating(false)
        setNote("لم نتمكن من تحديد موقعكم. اسمحوا للمتصفح بالوصول للموقع.")
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
    )
  }

  async function save() {
    if (!accountToken) return
    if (name.trim().length < 2) return setNote("اكتبوا الاسم.")
    setSaving(true)
    setNote(null)
    try {
      take(
        await deliveryService.publicUpdateAccount(slug, {
          accountToken,
          name: name.trim(),
          address: address.trim() || null,
          latitude: point?.latitude ?? null,
          longitude: point?.longitude ?? null,
        })
      )
      setNote("حُفظت بياناتكم.")
    } catch (failure) {
      setNote(refusal(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-dvh bg-slate-50 pb-12">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-100 bg-white px-4 py-3">
        <button
          type="button"
          aria-label="رجوع للمتجر"
          onClick={onBack}
          className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-700"
        >
          <ChevronRight className="size-5" />
        </button>
        <h1 className="text-[18px] font-extrabold text-slate-900">حسابي وطلباتي</h1>
      </header>
      <div className="mx-auto max-w-md space-y-4 px-4 pt-4">
        {state === "loading" ? (
          <div className="flex justify-center py-24 text-slate-400">
            <Loader2 className="size-6 animate-spin" />
          </div>
        ) : state === "none" || !account ? (
          <section className="space-y-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
            <h2 className="text-[16px] font-extrabold text-slate-900">
              لا يوجد حساب على هذا الجهاز بعد
            </h2>
            <p className="text-[13.5px] leading-6 text-slate-600">
              يُنشأ حسابكم تلقائيًا مع أول طلب من هذا الجهاز، وتُحفظ فيه بياناتكم وطلباتكم.
            </p>
            {offered ? (
              <>
                <p className="pt-1 text-[13.5px] font-bold text-slate-900">
                  طلبتم من قبل برقم جوالكم؟ ادخلوا به لتروا طلباتكم.
                </p>
                <SignIn slug={slug} accountToken={null} startWith="" onToken={onToken} />
              </>
            ) : null}
          </section>
        ) : (
          <>
            <section className="space-y-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
              <h2 className="text-[15px] font-extrabold text-slate-900">بياناتي</h2>
              <input
                className={FIELD}
                value={name}
                maxLength={120}
                placeholder="الاسم"
                aria-label="الاسم"
                onChange={(event) => setName(event.target.value)}
              />
              <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 px-4 py-3">
                <span className="text-[15px] font-bold tabular-nums text-slate-900" dir="ltr">
                  {account.profile.phone}
                </span>
                {account.profile.verified ? (
                  <span className="flex items-center gap-1 text-[12.5px] font-bold text-emerald-700">
                    <ShieldCheck className="size-4" />
                    رقم موثّق
                  </span>
                ) : (
                  <span className="text-[12px] text-slate-500">رقم الجوال في آخر طلب</span>
                )}
              </div>
              <textarea
                className={cn(FIELD, "h-24 resize-none py-3 leading-6")}
                value={address}
                maxLength={400}
                placeholder="عنوان التوصيل: الحي، الشارع، رقم المنزل أو الشقة"
                aria-label="عنوان التوصيل"
                onChange={(event) => setAddress(event.target.value)}
              />
              {point ? (
                <iframe
                  title="موقع التوصيل المحفوظ"
                  className="h-40 w-full rounded-2xl border-0"
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${point.longitude - 0.004}%2C${point.latitude - 0.003}%2C${point.longitude + 0.004}%2C${point.latitude + 0.003}&layer=mapnik&marker=${point.latitude}%2C${point.longitude}`}
                />
              ) : null}
              <button
                type="button"
                onClick={locate}
                disabled={locating}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-bold text-[var(--accent)] ring-1 ring-[var(--accent)]/40 disabled:opacity-60"
              >
                {locating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <LocateFixed className="size-4" />
                )}
                {point ? "تحديث موقع التوصيل إلى مكاني الآن" : "حفظ مكاني الآن موقعًا للتوصيل"}
              </button>
              {note ? <p className="text-[13px] text-slate-600">{note}</p> : null}
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-[15px] font-bold text-white disabled:opacity-60"
              >
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                حفظ بياناتي
              </button>
            </section>

            {!account.profile.verified && account.signInOffered ? (
              <section className="space-y-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
                <h2 className="text-[15px] font-extrabold text-slate-900">طلباتي على كل أجهزتي</h2>
                <p className="text-[13px] leading-6 text-slate-600">
                  وثّقوا رقم جوالكم برمز على واتساب لتظهر كل طلباتكم بهذا الرقم، من أي جهاز.
                </p>
                {proving ? (
                  <SignIn
                    slug={slug}
                    accountToken={accountToken}
                    startWith={account.profile.phone}
                    onToken={onToken}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setProving(true)}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-bold text-slate-800 ring-1 ring-slate-200"
                  >
                    <ShieldCheck className="size-4" />
                    توثيق رقم الجوال
                  </button>
                )}
              </section>
            ) : null}

            <section className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
              <h2 className="text-[15px] font-extrabold text-slate-900">
                طلباتي ({account.orders.length})
              </h2>
              {account.orders.length === 0 ? (
                <p className="py-6 text-center text-[13.5px] text-slate-500">لا توجد طلبات بعد.</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100">
                  {account.orders.map((order) => (
                    <li key={order.token} className="py-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[15px] font-extrabold text-slate-900">
                            طلب رقم {order.number}
                          </p>
                          <p className="text-[12.5px] text-slate-500">
                            {dayOf(order.createdAt)} ·{" "}
                            {order.type === "delivery" ? "توصيل" : "استلام"}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold",
                            STATUS_WORD[order.status].tone
                          )}
                        >
                          {STATUS_WORD[order.status].label}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[13px] leading-6 text-slate-600">
                        {order.items
                          .map((line) => `${amount(line.quantity)} × ${line.name}`)
                          .join("، ")}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="text-[15px] font-extrabold tabular-nums text-slate-900">
                          {money(order.total)}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => onOpen(order.token)}
                            className="h-10 rounded-2xl px-4 text-[13.5px] font-bold text-slate-700 ring-1 ring-slate-200"
                          >
                            التفاصيل
                          </button>
                          <button
                            type="button"
                            onClick={() => onAgain(order)}
                            className="flex h-10 items-center gap-1.5 rounded-2xl bg-[var(--accent)] px-4 text-[13.5px] font-bold text-white"
                          >
                            <RotateCcw className="size-4" />
                            إعادة الطلب
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

// ---- the shop ----

export function PublicShopView({ slug }: { slug: string }) {
  const [data, setData] = useState<PublicShop | null>(null)
  const [missing, setMissing] = useState(false)
  const [branchId, setBranchId] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState<string | null>(null)
  const [cart, setCart] = useState<Record<string, number>>({})
  const [screen, setScreen] = useState<"shop" | "cart" | "account">("shop")
  const [token, setToken] = useState<string | null>(null)
  // The secret of the customer's account on this page, kept in this browser.
  const [accountToken, setAccountToken] = useState<string | null>(null)
  // An earlier order asked for again, when not all of it can be had now.
  const [again, setAgain] = useState<{
    cart: Record<string, number>
    short: Array<{ name: string; wanted: number; can: number }>
  } | null>(null)
  const [checking, setChecking] = useState(false)

  const [type, setType] = useState<DeliveryOrderType>("delivery")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [address, setAddress] = useState("")
  const [note, setNote] = useState("")
  const [payWith, setPayWith] = useState<"cash" | "card">("cash")
  const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locating, setLocating] = useState<"idle" | "asking" | "refused">("idle")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const counted = useRef(false)

  const load = useCallback(
    (branch: string | null) =>
      deliveryService
        .publicShop(slug, branch)
        .then((next) => {
          setData(next)
          setBranchId(next.branchId)
          // What is no longer on sale, or more than is left, leaves the cart.
          setCart((now) => {
            const kept: Record<string, number> = {}
            for (const [id, quantity] of Object.entries(now)) {
              const product = next.products.find((entry) => entry.id === id)
              if (!product) continue
              const most =
                product.available === null ? quantity : Math.min(quantity, product.available)
              if (most > 0) kept[id] = most
            }
            return kept
          })
          return next
        })
        .catch((failure: unknown) => {
          if ((failure as { status?: number }).status === 404) setMissing(true)
          return null
        }),
    [slug]
  )

  // The first look: what this phone kept (the cart, who they are, an order under way).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setCart(remembered<Record<string, number>>(cartKey(slug), {}))
      const who = remembered<{ name?: string; phone?: string; address?: string }>(WHO_KEY, {})
      setName(who.name ?? "")
      setPhone(who.phone ?? "")
      setAddress(who.address ?? "")
      const asked = new URLSearchParams(window.location.search).get("o")
      setToken(asked ?? remembered<string | null>(orderKey(slug), null))
      const mine = remembered<string | null>(accountKey(slug), null)
      setAccountToken(mine)
      // The account's saved details fill what this phone did not keep.
      if (mine) {
        void deliveryService
          .publicAccount(slug, mine)
          .then(({ profile }) => {
            setName((now) => now || profile.name)
            setPhone((now) => now || profile.phone)
            setAddress((now) => now || (profile.address ?? ""))
            if (profile.latitude !== null && profile.longitude !== null) {
              setPoint(
                (now) => now ?? { latitude: profile.latitude!, longitude: profile.longitude! }
              )
            }
          })
          .catch(() => undefined)
      }
      void load(null)
      if (!counted.current) {
        counted.current = true
        void deliveryService.publicView(slug).catch(() => undefined)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [slug, load])

  useEffect(() => {
    if (data) remember(cartKey(slug), cart)
  }, [cart, data, slug])

  // The shop offers one way only: that one is chosen.
  useEffect(() => {
    if (!data) return
    const timer = window.setTimeout(() => {
      if (!data.shop.deliveryEnabled) setType("pickup")
      else if (!data.shop.pickupEnabled) setType("delivery")
    }, 0)
    return () => window.clearTimeout(timer)
  }, [data])

  const locate = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setLocating("refused")
      return
    }
    setLocating("asking")
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPoint({
          latitude: Math.round(position.coords.latitude * 1e6) / 1e6,
          longitude: Math.round(position.coords.longitude * 1e6) / 1e6,
        })
        setLocating("idle")
      },
      () => setLocating("refused"),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 }
    )
  }, [])

  // Opening the cart for a delivery asks the phone where it is, once.
  useEffect(() => {
    if (screen !== "cart" || type !== "delivery" || point || locating !== "idle") return
    const timer = window.setTimeout(locate, 0)
    return () => window.clearTimeout(timer)
  }, [screen, type, point, locating, locate])

  const products = useMemo(() => data?.products ?? [], [data])
  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, quantity]) => ({ product: products.find((entry) => entry.id === id), quantity }))
        .filter((line): line is { product: ShopProduct; quantity: number } =>
          Boolean(line.product)
        ),
    [cart, products]
  )
  const subtotal =
    Math.round(lines.reduce((sum, line) => sum + line.product.price * line.quantity, 0) * 100) / 100
  const pieces = lines.length

  if (missing) {
    return (
      <div
        dir="rtl"
        className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-6 text-center"
      >
        <Store className="size-10 text-slate-300" />
        <p className="mt-3 text-[16px] font-bold text-slate-900">هذا المتجر غير متاح الآن.</p>
        <p className="mt-1 text-[13px] text-slate-500">تأكدوا من الرابط أو تواصلوا مع المتجر.</p>
      </div>
    )
  }
  if (!data) {
    return (
      <div
        dir="rtl"
        className="flex min-h-dvh items-center justify-center bg-slate-50 text-slate-400"
      >
        <Loader2 className="size-6 animate-spin" />
      </div>
    )
  }
  const { shop } = data
  const accent = { "--accent": shop.accentColor } as React.CSSProperties

  const leaveOrder = (to: "shop" | "cart" | "account") => {
    setToken(null)
    remember(orderKey(slug), null)
    window.history.replaceState(null, "", window.location.pathname)
    setScreen(to)
    window.scrollTo({ top: 0 })
  }

  // An earlier order, asked for again in one press. The shelves are read afresh: what can be
  // had in full goes to the cart and the cart opens; when something is short or gone, the
  // customer is shown it first and chooses to go on without it or to leave it.
  async function orderAgain(wanted: AgainLine[], branch?: string | null) {
    if (checking) return
    setChecking(true)
    try {
      const target =
        branch && data?.branches.some((entry) => entry.id === branch) ? branch : branchId
      const fresh = await load(target)
      if (!fresh) return
      const next: Record<string, number> = {}
      const short: Array<{ name: string; wanted: number; can: number }> = []
      for (const line of wanted) {
        const product = line.productId
          ? fresh.products.find((entry) => entry.id === line.productId)
          : undefined
        const step = product?.weighted ? 0.25 : 1
        const left = !product ? 0 : product.available === null ? line.quantity : product.available
        const can = Math.max(0, Math.floor(Math.min(line.quantity, left) / step + 1e-9) * step)
        if (product && can > 0) next[product.id] = (next[product.id] ?? 0) + can
        if (can < line.quantity) short.push({ name: line.name, wanted: line.quantity, can })
      }
      if (short.length === 0) {
        setCart(next)
        setError(null)
        leaveOrder("cart")
        return
      }
      setAgain({ cart: next, short })
    } finally {
      setChecking(false)
    }
  }

  const againDialog = again ? (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center">
      <div
        role="dialog"
        aria-label="منتجات غير متوفرة"
        className="w-full max-w-md rounded-3xl bg-white p-5 shadow-xl"
      >
        <h2 className="text-[17px] font-extrabold text-slate-900">بعض المنتجات غير متوفرة الآن</h2>
        <ul className="mt-3 space-y-2">
          {again.short.map((line) => (
            <li
              key={line.name}
              className="flex items-baseline justify-between gap-3 rounded-2xl bg-rose-50 px-4 py-2.5 text-[14px]"
            >
              <span className="min-w-0 font-bold text-slate-900">{line.name}</span>
              <span className="shrink-0 text-[12.5px] font-semibold text-rose-700">
                {line.can > 0
                  ? `المتوفر ${amount(line.can)} من ${amount(line.wanted)}`
                  : "غير متوفر الآن"}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] leading-6 text-slate-600">
          {Object.keys(again.cart).length > 0
            ? "يمكنكم إكمال الطلب بالمتوفر فقط، أو إلغاء إعادة الطلب."
            : "لا يتوفر الآن أي منتج من هذا الطلب."}
        </p>
        <div className="mt-4 grid gap-2">
          {Object.keys(again.cart).length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setCart(again.cart)
                setAgain(null)
                setError(null)
                leaveOrder("cart")
              }}
              className="h-12 rounded-2xl bg-[var(--accent)] text-[15px] font-bold text-white"
            >
              إكمال الطلب بدون غير المتوفر
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setAgain(null)}
            className="h-12 rounded-2xl text-[15px] font-bold text-slate-700 ring-1 ring-slate-200"
          >
            إلغاء إعادة الطلب
          </button>
        </div>
      </div>
    </div>
  ) : null

  if (token) {
    return (
      <div dir="rtl" style={accent} className="min-h-dvh bg-slate-50">
        <OrderView
          token={token}
          onNew={() => {
            leaveOrder("shop")
            void load(branchId)
          }}
          onAgain={(wanted) => void orderAgain(wanted)}
          onAccount={() => leaveOrder("account")}
        />
        {againDialog}
      </div>
    )
  }

  if (screen === "account") {
    return (
      <div dir="rtl" style={accent}>
        <AccountView
          slug={slug}
          accountToken={accountToken}
          onToken={(next) => {
            remember(accountKey(slug), next)
            setAccountToken(next)
          }}
          onBack={() => setScreen("shop")}
          onOpen={(orderToken) => {
            window.history.replaceState(null, "", `${window.location.pathname}?o=${orderToken}`)
            window.scrollTo({ top: 0 })
            setToken(orderToken)
          }}
          onAgain={(order) => void orderAgain(order.items, order.branchId)}
          onProfile={(profile) => {
            setName(profile.name)
            setPhone((now) => now || profile.phone)
            setAddress(profile.address ?? "")
            if (profile.latitude !== null && profile.longitude !== null) {
              setPoint({ latitude: profile.latitude, longitude: profile.longitude })
            }
          }}
        />
        {againDialog}
      </div>
    )
  }

  const setQuantity = (product: ShopProduct, quantity: number) =>
    setCart((now) => {
      const next = { ...now }
      const most = product.available === null ? quantity : Math.min(quantity, product.available)
      if (most <= 0) delete next[product.id]
      else next[product.id] = most
      return next
    })

  const free = shop.freeDeliveryFrom !== null && subtotal >= shop.freeDeliveryFrom
  const fee = type === "delivery" && !free ? shop.deliveryFee : 0
  const total = Math.round((subtotal + fee) * 100) / 100
  const underMinimum = subtotal < shop.minOrder
  const typed = search.trim().toLowerCase()
  const shown = products.filter(
    (product) =>
      (!category || product.category === category) &&
      (!typed || product.name.toLowerCase().includes(typed))
  )

  async function send() {
    setError(null)
    if (name.trim().length < 2) return setError("اكتبوا الاسم.")
    if (phone.replace(/[^0-9٠-٩]/g, "").length < 9) return setError("اكتبوا رقم الجوال كاملًا.")
    if (type === "delivery" && !point && address.trim().length < 5) {
      return setError("حدّدوا موقعكم أو اكتبوا العنوان ليصلكم الطلب.")
    }
    setSending(true)
    try {
      const made = await deliveryService.publicSend(slug, {
        branchId,
        type,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        latitude: type === "delivery" ? (point?.latitude ?? null) : null,
        longitude: type === "delivery" ? (point?.longitude ?? null) : null,
        address: type === "delivery" ? address.trim() || null : null,
        note: note.trim() || null,
        payWith,
        accountToken,
        items: lines.map((line) => ({ productId: line.product.id, quantity: line.quantity })),
      })
      if (made.accountToken) {
        remember(accountKey(slug), made.accountToken)
        setAccountToken(made.accountToken)
      }
      remember(WHO_KEY, { name: name.trim(), phone: phone.trim(), address: address.trim() })
      remember(orderKey(slug), made.token)
      remember(cartKey(slug), {})
      setCart({})
      setNote("")
      window.history.replaceState(null, "", `${window.location.pathname}?o=${made.token}`)
      window.scrollTo({ top: 0 })
      setToken(made.token)
    } catch (failure) {
      setError(refusal(failure))
      // The shelves changed since the page opened: the cart is brought up to date.
      void load(branchId)
    } finally {
      setSending(false)
    }
  }

  if (screen === "cart") {
    return (
      <div dir="rtl" style={accent} className="min-h-dvh bg-slate-50 pb-10">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-100 bg-white px-4 py-3">
          <button
            type="button"
            aria-label="رجوع للمتجر"
            onClick={() => setScreen("shop")}
            className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-700"
          >
            <ChevronRight className="size-5" />
          </button>
          <h1 className="text-[18px] font-extrabold text-slate-900">السلة وإتمام الطلب</h1>
        </header>
        <div className="mx-auto max-w-md space-y-4 px-4 pt-4">
          {lines.length === 0 ? (
            <p className="py-16 text-center text-[14px] text-slate-500">السلة فارغة.</p>
          ) : (
            <>
              <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <ul className="divide-y divide-slate-100">
                  {lines.map(({ product, quantity }) => (
                    <li key={product.id} className="flex items-center gap-3 py-3">
                      <Picture product={product} className="size-14 shrink-0 rounded-2xl" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-bold text-slate-900">
                          {product.name}
                        </p>
                        <p className="text-[13px] tabular-nums text-slate-500">
                          {money(product.price * quantity)}
                        </p>
                      </div>
                      <Stepper
                        small
                        product={product}
                        quantity={quantity}
                        onChange={(next) => setQuantity(product, next)}
                      />
                    </li>
                  ))}
                </ul>
              </section>

              {shop.deliveryEnabled && shop.pickupEnabled ? (
                <div className="grid grid-cols-2 gap-2 rounded-3xl bg-white p-2 shadow-sm ring-1 ring-slate-100">
                  {(
                    [
                      ["delivery", "توصيل", <Bike key="d" className="size-4" />],
                      ["pickup", "استلام من المتجر", <Store key="p" className="size-4" />],
                    ] as const
                  ).map(([value, label, icon]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setType(value)}
                      className={cn(
                        "flex h-12 items-center justify-center gap-2 rounded-2xl text-[14px] font-bold transition",
                        type === value ? "bg-[var(--accent)] text-white" : "text-slate-600"
                      )}
                    >
                      {icon}
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}

              <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h2 className="text-[15px] font-extrabold text-slate-900">بياناتكم</h2>
                <input
                  className={FIELD}
                  value={name}
                  maxLength={120}
                  autoComplete="name"
                  placeholder="الاسم"
                  aria-label="الاسم"
                  onChange={(event) => setName(event.target.value)}
                />
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="tel"
                  value={phone}
                  maxLength={20}
                  autoComplete="tel"
                  placeholder="05xxxxxxxx"
                  aria-label="رقم الجوال"
                  onChange={(event) => setPhone(event.target.value)}
                />
              </section>

              {type === "delivery" ? (
                <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                  <h2 className="text-[15px] font-extrabold text-slate-900">موقع التوصيل</h2>
                  {point ? (
                    <>
                      <iframe
                        title="موقعكم على الخريطة"
                        className="h-44 w-full rounded-2xl border-0"
                        loading="lazy"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${point.longitude - 0.004}%2C${point.latitude - 0.003}%2C${point.longitude + 0.004}%2C${point.latitude + 0.003}&layer=mapnik&marker=${point.latitude}%2C${point.longitude}`}
                      />
                      <p className="flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700">
                        <Check className="size-4" />
                        التقطنا موقعكم الحالي، وسيصل للمتجر مع الطلب.
                      </p>
                    </>
                  ) : locating === "refused" ? (
                    <p className="rounded-2xl bg-amber-50 px-4 py-3 text-[13px] leading-6 text-amber-800">
                      لم نتمكن من تحديد موقعكم. اسمحوا للمتصفح بالوصول للموقع ثم اضغطوا الزر، أو
                      اكتبوا العنوان بالتفصيل.
                    </p>
                  ) : null}
                  <button
                    type="button"
                    onClick={locate}
                    disabled={locating === "asking"}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-bold text-[var(--accent)] ring-1 ring-[var(--accent)]/40 disabled:opacity-60"
                  >
                    {locating === "asking" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <LocateFixed className="size-4" />
                    )}
                    {point ? "تحديث موقعي" : "تحديد موقعي الحالي"}
                  </button>
                  <textarea
                    className={cn(FIELD, "h-24 resize-none py-3 leading-6")}
                    value={address}
                    maxLength={400}
                    placeholder="تفاصيل العنوان: الحي، الشارع، رقم المنزل أو الشقة، علامة قريبة"
                    aria-label="تفاصيل العنوان"
                    onChange={(event) => setAddress(event.target.value)}
                  />
                </section>
              ) : null}

              <section className="space-y-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <h2 className="text-[15px] font-extrabold text-slate-900">
                  الدفع عند {type === "delivery" ? "التسليم" : "الاستلام"}
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ["cash", "نقدًا"],
                      ["card", "بطاقة (شبكة)"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setPayWith(value)}
                      className={cn(
                        "h-12 rounded-2xl text-[14px] font-bold ring-1 transition",
                        payWith === value
                          ? "bg-[var(--accent)]/10 text-[var(--accent)] ring-[var(--accent)]"
                          : "text-slate-600 ring-slate-200"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <textarea
                  className={cn(FIELD, "h-20 resize-none py-3 leading-6")}
                  value={note}
                  maxLength={400}
                  placeholder="ملاحظة للمتجر (اختياري)"
                  aria-label="ملاحظة للمتجر"
                  onChange={(event) => setNote(event.target.value)}
                />
              </section>

              <section className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                <div className="space-y-1.5 text-[14px]">
                  <p className="flex justify-between text-slate-600">
                    <span>المنتجات</span>
                    <span className="tabular-nums">{money(subtotal)}</span>
                  </p>
                  {type === "delivery" ? (
                    <p className="flex justify-between text-slate-600">
                      <span>التوصيل</span>
                      <span className="tabular-nums">{fee > 0 ? money(fee) : "مجانًا"}</span>
                    </p>
                  ) : null}
                  <p className="flex justify-between pt-1 text-[17px] font-extrabold text-slate-900">
                    <span>الإجمالي</span>
                    <span className="tabular-nums">{money(total)}</span>
                  </p>
                  <p className="text-[12px] text-slate-400">الأسعار شاملة ضريبة القيمة المضافة.</p>
                </div>
                {underMinimum ? (
                  <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-[13px] text-amber-800">
                    الحد الأدنى للطلب {money(shop.minOrder)}. أضيفوا بقيمة{" "}
                    {money(shop.minOrder - subtotal)}.
                  </p>
                ) : null}
                {error ? (
                  <p className="mt-3 rounded-2xl bg-rose-50 px-4 py-3 text-[13px] leading-6 text-rose-700">
                    {error}
                  </p>
                ) : null}
                <button
                  type="button"
                  disabled={sending || underMinimum || !shop.acceptingOrders}
                  onClick={() => void send()}
                  className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-[16px] font-extrabold text-white disabled:opacity-50"
                >
                  {sending ? <Loader2 className="size-5 animate-spin" /> : null}
                  {shop.acceptingOrders ? "إرسال الطلب" : "المتجر لا يستقبل طلبات الآن"}
                </button>
              </section>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div dir="rtl" style={accent} className="min-h-dvh bg-slate-50 pb-28">
      <header className="bg-white px-4 pb-4 pt-5 shadow-sm">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          {shop.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- the shop's own logo
            <img src={shop.logoUrl} alt="" className="size-14 shrink-0 rounded-2xl object-cover" />
          ) : (
            <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)]/10 text-[var(--accent)]">
              <Store className="size-7" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[20px] font-extrabold text-slate-900">{shop.name}</h1>
            {shop.tagline ? (
              <p className="truncate text-[13px] text-slate-500">{shop.tagline}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              setScreen("account")
              window.scrollTo({ top: 0 })
            }}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-3.5 text-[13px] font-bold text-slate-800"
          >
            <UserRound className="size-4" />
            حسابي
          </button>
        </div>
        <div className="mx-auto mt-3 flex max-w-5xl flex-wrap gap-1.5 text-[12px] font-semibold">
          {shop.deliveryEnabled ? (
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-700">
              التوصيل {shop.deliveryFee > 0 ? money(shop.deliveryFee) : "مجانًا"}
              {shop.freeDeliveryFrom !== null && shop.deliveryFee > 0
                ? ` · مجانًا من ${money(shop.freeDeliveryFrom)}`
                : ""}
            </span>
          ) : null}
          {shop.pickupEnabled ? (
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-700">
              استلام من المتجر
            </span>
          ) : null}
          {shop.minOrder > 0 ? (
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-700">
              أقل طلب {money(shop.minOrder)}
            </span>
          ) : null}
          {shop.deliveryTimeNote ? (
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-slate-700">
              {shop.deliveryTimeNote}
            </span>
          ) : null}
        </div>
        {!shop.acceptingOrders ? (
          <p className="mx-auto mt-3 max-w-5xl rounded-2xl bg-amber-50 px-4 py-3 text-[13px] font-semibold text-amber-800">
            المتجر لا يستقبل طلبات الآن. يمكنكم تصفّح المنتجات.
          </p>
        ) : shop.notice ? (
          <p className="mx-auto mt-3 max-w-5xl rounded-2xl bg-[var(--accent)]/[0.07] px-4 py-3 text-[13px] leading-6 text-slate-700">
            {shop.notice}
          </p>
        ) : null}
        {data.branches.length > 1 ? (
          <div className="mx-auto mt-3 flex max-w-5xl gap-1.5 overflow-x-auto">
            {data.branches.map((branch) => (
              <button
                key={branch.id}
                type="button"
                onClick={() => {
                  if (branch.id !== branchId) void load(branch.id)
                }}
                className={cn(
                  "h-9 shrink-0 rounded-full px-4 text-[13px] font-bold ring-1 transition",
                  branch.id === branchId
                    ? "bg-slate-900 text-white ring-slate-900"
                    : "bg-white text-slate-700 ring-slate-200"
                )}
              >
                {branch.name}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      <div className="sticky top-0 z-10 border-b border-slate-100 bg-slate-50/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto max-w-5xl">
          <label className="relative block">
            <Search className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              className={cn(FIELD, "ps-11")}
              value={search}
              placeholder="ابحثوا عن منتج"
              aria-label="ابحثوا عن منتج"
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <button
                type="button"
                aria-label="مسح البحث"
                onClick={() => setSearch("")}
                className="absolute end-3 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full bg-slate-100 text-slate-500"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </label>
          {data.categories.length > 1 ? (
            <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
              {[null, ...data.categories].map((entry) => (
                <button
                  key={entry ?? "all"}
                  type="button"
                  onClick={() => setCategory(entry)}
                  className={cn(
                    "h-9 shrink-0 rounded-full px-4 text-[13px] font-bold transition",
                    category === entry
                      ? "bg-[var(--accent)] text-white"
                      : "bg-white text-slate-700 ring-1 ring-slate-200"
                  )}
                >
                  {entry ?? "الكل"}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-4 pt-4">
        {shown.length === 0 ? (
          <p className="py-20 text-center text-[14px] text-slate-500">
            {products.length === 0 ? "لا توجد منتجات معروضة الآن." : "لا يوجد منتج بهذا الاسم."}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((product) => {
              const quantity = cart[product.id] ?? 0
              const soldOut = product.available !== null && product.available <= 0
              return (
                <article
                  key={product.id}
                  className={cn(
                    "flex flex-col overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-100",
                    soldOut && "opacity-60"
                  )}
                >
                  <Picture product={product} className="aspect-square w-full" />
                  <div className="flex flex-1 flex-col p-3">
                    <h3 className="line-clamp-2 min-h-10 text-[14px] font-bold leading-5 text-slate-900">
                      {product.name}
                    </h3>
                    <p className="mt-1 text-[15px] font-extrabold tabular-nums text-slate-900">
                      {money(product.price)}
                      {product.unit ? (
                        <span className="text-[11.5px] font-semibold text-slate-400">
                          {" "}
                          / {product.unit}
                        </span>
                      ) : null}
                    </p>
                    <p
                      className={cn(
                        "mt-0.5 text-[11.5px] font-semibold",
                        soldOut ? "text-rose-600" : "text-emerald-700"
                      )}
                    >
                      {soldOut
                        ? "غير متوفر الآن"
                        : shop.showStock && product.available !== null
                          ? `متوفر ${amount(product.available)}`
                          : "متوفر"}
                    </p>
                    <div className="mt-2.5 flex-1" />
                    {quantity > 0 ? (
                      <div className="flex justify-center">
                        <Stepper
                          product={product}
                          quantity={quantity}
                          onChange={(next) => setQuantity(product, next)}
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={soldOut}
                        onClick={() => setQuantity(product, stepOf(product))}
                        className="flex h-10 w-full items-center justify-center gap-1.5 rounded-2xl bg-[var(--accent)]/10 text-[13.5px] font-bold text-[var(--accent)] active:scale-[0.98] disabled:bg-slate-100 disabled:text-slate-400"
                      >
                        <Plus className="size-4" />
                        أضف
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>

      {pieces > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-20 px-4 pb-4">
          <button
            type="button"
            onClick={() => {
              setError(null)
              setScreen("cart")
              window.scrollTo({ top: 0 })
            }}
            className="mx-auto flex h-14 w-full max-w-md items-center justify-between rounded-2xl bg-[var(--accent)] px-5 text-white shadow-lg"
          >
            <span className="flex items-center gap-2 text-[15px] font-extrabold">
              <ShoppingBasket className="size-5" />
              عرض السلة ({pieces})
            </span>
            <span className="text-[15px] font-extrabold tabular-nums">{money(subtotal)}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
