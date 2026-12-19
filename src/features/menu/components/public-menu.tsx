"use client"

// The menu as the customer's phone shows it, opened from a QR code: the business's look, its
// sections and items, an item's sizes and extras, the cart, sending the order and following it,
// and a table's call for the waiter or the bill. No sign-in and nothing to install.

import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Flame,
  Globe,
  Info,
  Instagram,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  ReceiptText,
  Search,
  ShoppingBag,
  Star,
  Trash2,
  UtensilsCrossed,
  Wifi,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"

import { type Chime, soundChannel } from "../services/chime"
import { menuService } from "../services/menu.service"
import type {
  MenuLanguage,
  OptionGroup,
  OrderStatus,
  OrderType,
  PublicItem,
  PublicMenu,
  PublicOrder,
  PublicSection,
} from "../types/menu.types"
import { OrderNotify } from "./order-notify"
import { ALLERGENS, TAGS } from "./shell"

// ---------------------------------------------------------------- helpers

interface CartLine {
  key: string
  itemId: string
  name: string
  nameEn: string | null
  imageUrl: string | null
  unitPrice: number
  quantity: number
  note: string | null
  options: Array<{ groupId: string; choiceIds: string[] }>
  // What was chosen, in both languages, for the cart's own lines.
  summary: Array<{ ar: string; en: string | null }>
}

const round = (value: number) => Math.round(value * 100) / 100

// White or near-black, whichever reads on the business's own colour.
function readableOn(hex: string) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "c2410c"
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16))
  return (red * 299 + green * 587 + blue * 114) / 1000 > 165 ? "#111827" : "#ffffff"
}

// "0501234567" as WhatsApp wants it: digits with the country code.
function whatsAppNumber(raw: string) {
  const digits = raw.replace(/\D/g, "")
  if (digits.startsWith("00")) return digits.slice(2)
  if (digits.startsWith("05") && digits.length === 10) return `966${digits.slice(1)}`
  if (digits.startsWith("5") && digits.length === 9) return `966${digits}`
  return digits
}

function useCopy() {
  const [copied, setCopied] = useState(false)
  return {
    copied,
    copy: (value: string) => {
      void navigator.clipboard?.writeText(value).then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1800)
      })
    },
  }
}

const STORE = {
  read<T>(key: string, fallback: T): T {
    try {
      const raw = window.localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : fallback
    } catch {
      return fallback
    }
  },
  write(key: string, value: unknown) {
    try {
      if (value === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // A phone in private mode keeps nothing: the page still works for this visit.
    }
  },
}

type Words = (arabic: string, english: string) => string

// ---------------------------------------------------------------- small pieces

// A panel rising from the bottom of the screen, the way a phone's own sheets do.
function Sheet({
  open,
  onClose,
  children,
  label,
  tall,
}: {
  open: boolean
  onClose: () => void
  children: ReactNode
  label: string
  tall?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener("keydown", onKey)
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      role="dialog"
      aria-label={label}
    >
      <button
        type="button"
        aria-label="close"
        onClick={onClose}
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
      />
      <div
        className={cn(
          "relative flex w-full max-w-[520px] flex-col overflow-hidden rounded-t-[28px] bg-[var(--card)] text-[var(--text)] shadow-2xl",
          "animate-in slide-in-from-bottom-8 duration-200",
          tall ? "h-[92dvh]" : "max-h-[92dvh]"
        )}
      >
        {children}
      </div>
    </div>
  )
}

function CloseButton({ onClose, floating }: { onClose: () => void; floating?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="close"
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full",
        floating
          ? "absolute end-3 top-3 z-10 bg-black/45 text-white backdrop-blur"
          : "bg-[var(--soft)] text-[var(--text)]"
      )}
    >
      <X className="size-5" />
    </button>
  )
}

// An item's picture. One that fails to load (a deleted file, a weak signal) gives way to a
// quiet placeholder rather than the browser's broken-picture mark.
function Picture({ src, eager }: { src: string; eager?: boolean }) {
  const [broken, setBroken] = useState(false)
  if (broken) {
    return (
      <span className="flex size-full items-center justify-center text-[var(--muted)] opacity-40">
        <UtensilsCrossed className="size-7" />
      </span>
    )
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
    <img
      src={src}
      alt=""
      loading={eager ? "eager" : "lazy"}
      className="size-full object-cover"
      onError={() => setBroken(true)}
    />
  )
}

function Stepper({
  value,
  onChange,
  min = 1,
  max = 50,
  small,
}: {
  value: number
  onChange: (next: number) => void
  min?: number
  max?: number
  small?: boolean
}) {
  const button = cn(
    "flex items-center justify-center rounded-full border border-[var(--line)] text-[var(--text)] transition active:scale-95 disabled:opacity-35",
    small ? "size-8" : "size-10"
  )
  return (
    <div className="flex items-center gap-2.5" dir="ltr">
      <button
        type="button"
        className={button}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label="less"
      >
        {value <= min && min === 0 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}
      </button>
      <span
        className={cn(
          "min-w-5 text-center font-extrabold tabular-nums",
          small ? "text-[14px]" : "text-[16px]"
        )}
      >
        {value}
      </span>
      <button
        type="button"
        className={button}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label="more"
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- the page

// The sound the customer's phone makes when their order reaches a step.
const STATUS_SOUND: Partial<Record<OrderStatus, Chime>> = {
  preparing: "preparing",
  ready: "ready",
  rejected: "sorry",
}

export function PublicMenuView({ slug }: { slug: string }) {
  const [page, setPage] = useState<PublicMenu | null>(null)
  const [missing, setMissing] = useState(false)
  const [lang, setLang] = useState<MenuLanguage>("ar")
  // The table's code as the link carried it (the page answers with the table it names).
  const linkCode = useRef<string | null>(null)
  const [query, setQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [activeSection, setActiveSection] = useState<string | null>(null)
  const [openItem, setOpenItem] = useState<{ item: PublicItem; section: PublicSection } | null>(
    null
  )
  const [cart, setCart] = useState<CartLine[]>([])
  const [cartOpen, setCartOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [callOpen, setCallOpen] = useState(false)
  const [order, setOrder] = useState<PublicOrder | null>(null)
  const [orderOpen, setOrderOpen] = useState(false)
  const ready = useRef(false)
  // The order's step as this phone last saw it, to tell a change from a repeat.
  const lastStatus = useRef<{ token: string; status: OrderStatus } | null>(null)

  const ar = lang === "ar"
  const w: Words = useCallback((arabic, english) => (ar ? arabic : english), [ar])
  // The business's own words in the reader's language, Arabic when it wrote no English.
  const pick = useCallback(
    (arabic: string | null, english: string | null) => (ar ? arabic : english || arabic) ?? "",
    [ar]
  )
  const money = useCallback(
    (value: number) => {
      const amount = new Intl.NumberFormat("en-US", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(value || 0)
      return ar ? `${amount} ر.س` : `SAR ${amount}`
    },
    [ar]
  )

  const cartKey = `madar-menu-cart:${slug}`
  const orderKey = `madar-menu-order:${slug}`
  const langKey = `madar-menu-lang:${slug}`

  // The menu again, after the server said the cart no longer matches it. A failed try leaves
  // the page as it is.
  const refresh = useCallback(() => {
    void menuService
      .publicMenu(slug, linkCode.current)
      .then(setPage)
      .catch(() => undefined)
  }, [slug])

  // First open: the table from the link, the page, what this phone left here before (its
  // language, its cart, its order), and one view counted for this visit.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("t")
    linkCode.current = code
    void menuService
      .publicMenu(slug, code)
      .catch(() => null)
      .then((loaded) => {
        if (!loaded) return setMissing(true)
        setPage(loaded)
        const remembered = STORE.read<MenuLanguage | null>(langKey, null)
        setLang(
          loaded.englishEnabled && (remembered === "ar" || remembered === "en")
            ? remembered
            : loaded.englishEnabled
              ? loaded.defaultLanguage
              : "ar"
        )
        const itemIds = new Set(
          loaded.sections.flatMap((section) => section.items.map((item) => item.id))
        )
        setCart(STORE.read<CartLine[]>(cartKey, []).filter((line) => itemIds.has(line.itemId)))
        ready.current = true
        const token = STORE.read<string | null>(orderKey, null)
        if (token) {
          menuService
            .publicOrderStatus(token)
            .then((found) => {
              lastStatus.current = { token: found.token, status: found.status }
              setOrder(found)
            })
            .catch(() => STORE.write(orderKey, null))
        }
        try {
          const seen = `madar-menu-seen:${slug}`
          if (!window.sessionStorage.getItem(seen)) {
            window.sessionStorage.setItem(seen, "1")
            void menuService.publicView(slug).catch(() => undefined)
          }
        } catch {
          // Counting the visit is never worth breaking the page for.
        }
      })
  }, [slug, cartKey, orderKey, langKey])

  useEffect(() => {
    if (ready.current) STORE.write(cartKey, cart)
  }, [cart, cartKey])

  // The phone's sound for the order moving on. A browser lets a page make sound only after it
  // was touched, so every touch keeps the sound awake.
  const channel = useRef<ReturnType<typeof soundChannel> | null>(null)
  useEffect(() => {
    const made = soundChannel()
    channel.current = made
    document.addEventListener("pointerdown", made.wake)
    return () => {
      document.removeEventListener("pointerdown", made.wake)
      made.close()
      channel.current = null
    }
  }, [])

  // An order still in the kitchen is asked about every few seconds, and again the moment the
  // customer comes back to the page. Each step it moves is told with a sound and a buzz, and
  // the order opens by itself.
  const orderToken = order?.token ?? null
  const orderActive = order ? ["new", "preparing", "ready", "served"].includes(order.status) : false
  const follow = useCallback((next: PublicOrder) => {
    const last = lastStatus.current
    lastStatus.current = { token: next.token, status: next.status }
    setOrder(next)
    if (!last || last.token !== next.token || last.status === next.status) return
    const sound = STATUS_SOUND[next.status]
    if (!sound) return
    channel.current?.play(sound)
    try {
      navigator.vibrate?.(next.status === "ready" ? [220, 120, 220, 120, 420] : [180, 90, 180])
    } catch {
      // A phone that doesn't buzz still rings.
    }
    setOrderOpen(true)
  }, [])
  useEffect(() => {
    if (!orderToken || !orderActive) return
    const ask = () => {
      menuService
        .publicOrderStatus(orderToken)
        .then(follow)
        .catch(() => undefined)
    }
    const timer = window.setInterval(ask, 7000)
    const onBack = () => {
      if (document.visibilityState === "visible") ask()
    }
    document.addEventListener("visibilitychange", onBack)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onBack)
    }
  }, [orderToken, orderActive, follow])

  const sections = useMemo(() => page?.sections ?? [], [page])

  // The tab of the section on screen follows the scroll.
  useEffect(() => {
    if (sections.length === 0 || query) return
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (visible) setActiveSection(visible.target.id.replace("menu-section-", ""))
      },
      { rootMargin: "-120px 0px -65% 0px" }
    )
    for (const section of sections) {
      const node = document.getElementById(`menu-section-${section.id}`)
      if (node) observer.observe(node)
    }
    return () => observer.disconnect()
  }, [sections, query])

  // Back at the top of the page, the first section's tab is the one lit.
  const firstSection = sections[0]?.id ?? null
  useEffect(() => {
    if (!firstSection) return
    const onScroll = () => {
      if (window.scrollY < 80) setActiveSection(firstSection)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [firstSection])

  useEffect(() => {
    if (!activeSection) return
    document
      .getElementById(`menu-tab-${activeSection}`)
      ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" })
  }, [activeSection])

  const found = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return null
    return sections.flatMap((section) =>
      section.items
        .filter((item) =>
          [item.name, item.nameEn, item.description, item.descriptionEn].some((value) =>
            value?.toLowerCase().includes(term)
          )
        )
        .map((item) => ({ item, section }))
    )
  }, [query, sections])

  if (missing) return <Missing />
  if (!page) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#faf7f2] text-[#8a8170]">
        <Loader2 className="size-7 animate-spin" />
      </div>
    )
  }

  const dark = page.theme === "dark"
  const accent = page.accentColor
  const onAccent = readableOn(accent)
  const theme = {
    "--accent": accent,
    "--on-accent": onAccent,
    "--bg": dark ? "#0e0f12" : "#f7f5f1",
    "--card": dark ? "#191b20" : "#ffffff",
    "--soft": dark ? "#24272e" : "#f3f1ec",
    "--text": dark ? "#f4f4f5" : "#1a1814",
    "--muted": dark ? "#a1a1aa" : "#7a7468",
    "--line": dark ? "#2e323a" : "#e9e5dd",
  } as CSSProperties

  const takesOrders =
    page.ordering.mode === "madar" && (page.ordering.dineIn || page.ordering.pickup)
  const overWhatsApp = page.ordering.mode === "whatsapp" && Boolean(page.whatsapp)
  const canAdd = (takesOrders && page.ordering.accepting) || overWhatsApp
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0)
  const cartTotal = round(cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0))
  const businessName = pick(page.name, page.nameEn)

  const switchLanguage = () => {
    const next: MenuLanguage = ar ? "en" : "ar"
    setLang(next)
    STORE.write(langKey, next)
  }

  const open = (item: PublicItem, section: PublicSection) => {
    setOpenItem({ item, section })
    void menuService.publicItemView(slug, item.id).catch(() => undefined)
  }

  const addToCart = (line: CartLine) => {
    setCart((current) => {
      const same = current.find((entry) => entry.key === line.key)
      return same
        ? current.map((entry) =>
            entry.key === line.key
              ? { ...entry, quantity: Math.min(50, entry.quantity + line.quantity) }
              : entry
          )
        : [...current, line]
    })
    setOpenItem(null)
  }

  const jumpTo = (id: string) => {
    setActiveSection(id)
    const node = document.getElementById(`menu-section-${id}`)
    if (node)
      window.scrollTo({
        top: node.getBoundingClientRect().top + window.scrollY - 108,
        behavior: "smooth",
      })
  }

  const notice = pick(page.notice, page.noticeEn)
  const closedNow = page.openNow === false
  const Forward = ar ? ChevronLeft : ChevronRight

  return (
    <div
      dir={ar ? "rtl" : "ltr"}
      lang={lang}
      style={theme}
      className="min-h-dvh overflow-x-clip bg-[var(--bg)] text-[var(--text)]"
    >
      <div className="mx-auto min-h-dvh w-full max-w-[520px] bg-[var(--bg)] pb-32 shadow-[0_0_80px_rgba(0,0,0,0.08)]">
        {/* ---- The business ---- */}
        <header className="relative">
          <div
            className="relative h-[168px] w-full overflow-hidden"
            style={{ background: `linear-gradient(135deg, ${accent}, ${accent}cc)` }}
          >
            {page.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
              <img src={page.coverUrl} alt="" className="size-full object-cover" />
            ) : (
              <UtensilsCrossed
                className="absolute -end-6 -bottom-8 size-44 opacity-15"
                style={{ color: onAccent }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-black/25" />
            <div className="absolute inset-x-3 top-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setInfoOpen(true)}
                className="flex h-9 items-center gap-1.5 rounded-full bg-black/45 px-3 text-[12.5px] font-bold text-white backdrop-blur"
              >
                <Info className="size-4" />
                {w("معلومات", "Info")}
              </button>
              {page.englishEnabled ? (
                <button
                  type="button"
                  onClick={switchLanguage}
                  className="flex h-9 items-center gap-1.5 rounded-full bg-black/45 px-3 text-[12.5px] font-bold text-white backdrop-blur"
                >
                  <Globe className="size-4" />
                  {ar ? "English" : "العربية"}
                </button>
              ) : null}
            </div>
          </div>

          <div className="relative -mt-9 px-4">
            <div className="rounded-[22px] bg-[var(--card)] p-4 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.25)]">
              <div className="flex items-start gap-3">
                <div className="-mt-10 flex size-[76px] shrink-0 items-center justify-center overflow-hidden rounded-[20px] border-4 border-[var(--card)] bg-[var(--soft)] shadow-md">
                  {page.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the business's own logo
                    <img src={page.logoUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <span className="text-[28px] font-black" style={{ color: accent }}>
                      {businessName.trim().charAt(0)}
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-[19px] leading-7 font-black">{businessName}</h1>
                  {pick(page.tagline, page.taglineEn) ? (
                    <p className="text-[12.5px] leading-5 text-[var(--muted)]">
                      {pick(page.tagline, page.taglineEn)}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11.5px] font-bold">
                {page.openNow !== null ? (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 rounded-full px-2.5 py-1",
                      page.openNow
                        ? "bg-emerald-500/12 text-emerald-600"
                        : "bg-rose-500/12 text-rose-500"
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        page.openNow ? "bg-emerald-500" : "bg-rose-500"
                      )}
                    />
                    {page.openNow ? w("مفتوح الآن", "Open now") : w("مغلق الآن", "Closed now")}
                  </span>
                ) : null}
                {page.table ? (
                  <span
                    className="rounded-full px-2.5 py-1"
                    style={{ background: `${accent}1c`, color: dark ? "#fff" : accent }}
                  >
                    {page.table.name}
                  </span>
                ) : null}
                {page.ordering.prepMinutes && takesOrders ? (
                  <span className="flex items-center gap-1 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[var(--muted)]">
                    <Clock className="size-3.5" />
                    {w(
                      `${page.ordering.prepMinutes} دقيقة تقريبًا`,
                      `About ${page.ordering.prepMinutes} min`
                    )}
                  </span>
                ) : null}
                {page.wifiName ? (
                  <button
                    type="button"
                    onClick={() => setInfoOpen(true)}
                    className="flex items-center gap-1 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[var(--muted)]"
                  >
                    <Wifi className="size-3.5" />
                    Wi-Fi
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </header>

        {notice ? (
          <div
            className="mx-4 mt-3 rounded-[16px] px-4 py-3 text-[13px] leading-6 font-bold"
            style={{ background: `${accent}18`, color: dark ? "#fff" : accent }}
          >
            {notice}
          </div>
        ) : null}

        {takesOrders && (page.ordering.paused || closedNow) ? (
          <div className="mx-4 mt-3 rounded-[16px] bg-amber-500/12 px-4 py-3 text-[13px] leading-6 font-bold text-amber-600">
            {closedNow
              ? w(
                  "نحن مغلقون الآن. تصفّح المنيو، والطلب متاح في أوقات العمل.",
                  "We're closed now. Browse the menu; ordering opens with our hours."
                )
              : w(
                  "الطلبات متوقفة مؤقتًا لانشغال المطبخ. حاول بعد قليل.",
                  "Orders are paused while the kitchen catches up. Try again shortly."
                )}
          </div>
        ) : null}

        {page.ordering.scanToOrder && !page.ordering.pickup ? (
          <div className="mx-4 mt-3 rounded-[16px] bg-[var(--card)] px-4 py-3 text-[13px] leading-6 font-bold ring-1 ring-[var(--line)]">
            {w(
              "للطلب من طاولتك، امسح رمز QR الموجود عليها.",
              "To order from your table, scan the QR code on it."
            )}
          </div>
        ) : null}

        {order && !orderOpen ? (
          <button
            type="button"
            onClick={() => setOrderOpen(true)}
            className="mx-4 mt-3 flex w-[calc(100%-2rem)] items-center gap-3 rounded-[18px] bg-[var(--card)] p-3 text-start shadow-sm ring-1 ring-[var(--line)]"
          >
            <span
              className="flex size-11 shrink-0 items-center justify-center rounded-full"
              style={{ background: `${accent}1c`, color: dark ? "#fff" : accent }}
            >
              <ReceiptText className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-extrabold">
                {w(`طلبك رقم ${order.number}`, `Your order #${order.number}`)}
              </span>
              <span className="block text-[12px] text-[var(--muted)]">{statusLine(order, w)}</span>
            </span>
            <Forward className="size-5 text-[var(--muted)]" />
          </button>
        ) : null}

        {/* ---- Search and the sections' tabs ---- */}
        <div className="sticky top-0 z-30 mt-3 bg-[var(--bg)]/95 pt-2 pb-2 backdrop-blur">
          {searching ? (
            <div className="flex items-center gap-2 px-4">
              <div className="flex h-11 flex-1 items-center gap-2 rounded-full bg-[var(--card)] px-4 ring-1 ring-[var(--line)]">
                <Search className="size-4 text-[var(--muted)]" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={w("ابحث في المنيو", "Search the menu")}
                  className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[var(--muted)]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearching(false)
                  setQuery("")
                }}
                className="h-11 px-1 text-[13px] font-bold text-[var(--muted)]"
              >
                {w("إلغاء", "Cancel")}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 ps-4">
              <button
                type="button"
                onClick={() => setSearching(true)}
                aria-label={w("بحث", "Search")}
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--card)] ring-1 ring-[var(--line)]"
              >
                <Search className="size-4" />
              </button>
              <div className="no-scrollbar flex flex-1 gap-2 overflow-x-auto pe-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {sections.map((section) => {
                  const active = (activeSection ?? sections[0]?.id) === section.id
                  return (
                    <button
                      key={section.id}
                      id={`menu-tab-${section.id}`}
                      type="button"
                      onClick={() => jumpTo(section.id)}
                      className={cn(
                        "h-10 shrink-0 rounded-full px-4 text-[13px] font-bold whitespace-nowrap transition-colors",
                        active
                          ? ""
                          : "bg-[var(--card)] text-[var(--text)] ring-1 ring-[var(--line)]"
                      )}
                      style={active ? { background: accent, color: onAccent } : undefined}
                    >
                      {pick(section.name, section.nameEn)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* ---- The menu ---- */}
        <main className="px-4">
          {sections.length === 0 ? (
            <p className="py-20 text-center text-[14px] text-[var(--muted)]">
              {w("المنيو قيد التجهيز. عد قريبًا.", "The menu is being prepared. Check back soon.")}
            </p>
          ) : found ? (
            found.length === 0 ? (
              <p className="py-16 text-center text-[14px] text-[var(--muted)]">
                {w("لا توجد نتائج لبحثك.", "Nothing matches your search.")}
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-2.5">
                {found.map(({ item, section }) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    layout="list"
                    orderable={canAdd && section.availableNow}
                    showCalories={page.showCalories}
                    onOpen={() => open(item, section)}
                    pick={pick}
                    money={money}
                    w={w}
                    inCart={cart
                      .filter((line) => line.itemId === item.id)
                      .reduce((sum, line) => sum + line.quantity, 0)}
                  />
                ))}
              </div>
            )
          ) : (
            sections.map((section) => (
              <section key={section.id} id={`menu-section-${section.id}`} className="pt-4">
                <div className="mb-2.5 flex items-end justify-between gap-3">
                  <h2 className="text-[17px] font-black">{pick(section.name, section.nameEn)}</h2>
                  <span className="text-[11.5px] text-[var(--muted)]">
                    {w(`${section.items.length} صنف`, `${section.items.length} items`)}
                  </span>
                </div>
                {section.availableFrom && section.availableTo ? (
                  <p
                    className={cn(
                      "mb-2.5 flex items-center gap-1.5 rounded-[12px] px-3 py-2 text-[12px] font-bold",
                      section.availableNow
                        ? "bg-[var(--soft)] text-[var(--muted)]"
                        : "bg-amber-500/12 text-amber-600"
                    )}
                  >
                    <Clock className="size-3.5" />
                    {w(
                      `يُقدَّم من ${clock(section.availableFrom, true)} إلى ${clock(section.availableTo, true)}`,
                      `Served ${clock(section.availableFrom, false)} to ${clock(section.availableTo, false)}`
                    )}
                    {section.availableNow ? null : ` · ${w("غير متاح الآن", "not available now")}`}
                  </p>
                ) : null}
                <div
                  className={cn(
                    page.layout === "grid" ? "grid grid-cols-2 gap-2.5" : "flex flex-col gap-2.5"
                  )}
                >
                  {section.items.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      layout={page.layout}
                      orderable={canAdd && section.availableNow}
                      showCalories={page.showCalories}
                      onOpen={() => open(item, section)}
                      pick={pick}
                      money={money}
                      w={w}
                      inCart={cart
                        .filter((line) => line.itemId === item.id)
                        .reduce((sum, line) => sum + line.quantity, 0)}
                    />
                  ))}
                </div>
              </section>
            ))
          )}

          <footer className="mt-10 text-center text-[11.5px] leading-6 text-[var(--muted)]">
            <p>
              {w(
                "الأسعار بالريال السعودي وتشمل ضريبة القيمة المضافة.",
                "Prices are in Saudi riyals and include VAT."
              )}
            </p>
            {page.showCalories ? (
              <p>
                {w(
                  "يحتاج البالغون إلى 2000 سعرة حرارية يوميًا في المتوسط، وقد تختلف الاحتياجات من شخص لآخر.",
                  "Adults need about 2,000 calories a day on average; individual needs vary."
                )}
              </p>
            ) : null}
            <a
              href="https://www.madar.my"
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block font-bold opacity-70"
            >
              {w("منيو إلكتروني من مدار", "Electronic menu by Madar")}
            </a>
          </footer>
        </main>
      </div>

      {/* ---- What stays within reach of the thumb ---- */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center">
        <div className="pointer-events-auto flex w-full max-w-[520px] items-end gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {page.callWaiter ? (
            <button
              type="button"
              onClick={() => setCallOpen(true)}
              aria-label={w("النادل أو الحساب", "Waiter or bill")}
              className={cn(
                "flex h-14 shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--card)] text-[var(--text)] shadow-[0_10px_30px_-8px_rgba(0,0,0,0.35)] ring-1 ring-[var(--line)]",
                cartCount > 0 && canAdd ? "flex-col gap-0 px-3" : "flex-1 px-5"
              )}
            >
              <BellRing className={cartCount > 0 && canAdd ? "size-5" : "size-[22px]"} />
              <span
                className={cn(
                  "font-extrabold whitespace-nowrap",
                  cartCount > 0 && canAdd ? "text-[10.5px] leading-4" : "text-[14.5px]"
                )}
              >
                {cartCount > 0 && canAdd
                  ? w("نادل · حساب", "Waiter · bill")
                  : w("اطلب النادل أو الحساب", "Call the waiter or ask for the bill")}
              </span>
            </button>
          ) : null}
          {cartCount > 0 && canAdd ? (
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="flex h-14 min-w-0 flex-1 items-center justify-between gap-2 rounded-full px-3.5 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.45)] transition active:scale-[0.99] min-[380px]:px-5"
              style={{ background: accent, color: onAccent }}
            >
              <span className="flex items-center gap-2 text-[14px] font-extrabold min-[380px]:gap-2.5 min-[380px]:text-[15px]">
                <span className="flex size-7 items-center justify-center rounded-full bg-black/15 text-[13px] tabular-nums">
                  {cartCount}
                </span>
                <span className="whitespace-nowrap">{w("عرض السلة", "View cart")}</span>
              </span>
              <span className="text-[15px] font-black whitespace-nowrap">{money(cartTotal)}</span>
            </button>
          ) : null}
        </div>
      </div>

      {openItem ? (
        <ItemSheet
          key={openItem.item.id}
          item={openItem.item}
          onClose={() => setOpenItem(null)}
          onAdd={addToCart}
          orderable={canAdd && openItem.section.availableNow}
          showCalories={page.showCalories}
          pick={pick}
          money={money}
          w={w}
          accent={accent}
          onAccent={onAccent}
        />
      ) : null}

      <CartSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        page={page}
        slug={slug}
        tableCode={page.table?.code ?? null}
        cart={cart}
        setCart={setCart}
        total={cartTotal}
        lang={lang}
        pick={pick}
        money={money}
        w={w}
        accent={accent}
        onAccent={onAccent}
        onSent={(sent) => {
          lastStatus.current = { token: sent.token, status: sent.status }
          setOrder(sent)
          STORE.write(orderKey, sent.token)
          setCart([])
          setCartOpen(false)
          setOrderOpen(true)
        }}
        onStale={refresh}
      />

      <OrderSheet
        open={orderOpen && order !== null}
        slug={slug}
        order={order}
        onClose={() => setOrderOpen(false)}
        onChange={follow}
        onForget={() => {
          STORE.write(orderKey, null)
          setOrder(null)
          setOrderOpen(false)
        }}
        pick={pick}
        money={money}
        w={w}
        accent={accent}
        onAccent={onAccent}
      />

      <InfoSheet
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        page={page}
        pick={pick}
        w={w}
        ar={ar}
        accent={accent}
      />

      {callOpen ? (
        <CallSheet
          onClose={() => setCallOpen(false)}
          slug={slug}
          tableCode={page.table?.code ?? null}
          tableName={page.table?.name ?? ""}
          w={w}
          accent={accent}
          onAccent={onAccent}
        />
      ) : null}
    </div>
  )
}

function clock(value: string, ar: boolean) {
  const [hours, minutes] = value.split(":").map(Number)
  return new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn" : "en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(2026, 0, 1, hours, minutes))
}

function statusLine(order: PublicOrder, w: Words) {
  if (order.status === "new")
    return w("بانتظار تأكيد المطعم", "Waiting for the restaurant to confirm")
  if (order.status === "preparing") return w("قيد التحضير", "Being prepared")
  if (order.status === "ready")
    return order.type === "pickup"
      ? w("جاهز للاستلام", "Ready for pickup")
      : w("جاهز، في طريقه إليك", "Ready, on its way to you")
  if (order.status === "served" || order.status === "completed")
    return w("تم، بالعافية!", "Done. Enjoy!")
  if (order.status === "rejected") return w("تعذر تنفيذ الطلب", "The order couldn't be made")
  return w("ألغيت الطلب", "You cancelled the order")
}

function Missing() {
  return (
    <div
      dir="rtl"
      className="flex min-h-dvh flex-col items-center justify-center bg-[#faf7f2] px-8 text-center"
    >
      <span className="flex size-16 items-center justify-center rounded-3xl bg-white text-[#c2410c] shadow-sm">
        <UtensilsCrossed className="size-8" />
      </span>
      <h1 className="mt-5 text-[20px] font-black text-[#1a1814]">هذا المنيو غير متاح</h1>
      <p className="mt-1.5 text-[14px] leading-6 text-[#7a7468]">
        تأكد من الرابط أو اطلب من الموظف رمز QR الصحيح.
        <span className="mt-1 block" dir="ltr">
          This menu isn&apos;t available. Check the link or ask the staff.
        </span>
      </p>
    </div>
  )
}

// ---------------------------------------------------------------- an item on the menu

function Price({
  item,
  money,
  w,
  large,
}: {
  item: PublicItem
  money: (value: number) => string
  w: Words
  large?: boolean
}) {
  // "From": the price can only go up with a required size.
  const from = item.optionGroups.some(
    (group) =>
      group.required && group.type === "single" && group.choices.some((choice) => choice.price > 0)
  )
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <span className={cn("font-black", large ? "text-[19px]" : "text-[14.5px]")}>
        {from ? (
          <span className="me-1 text-[11px] font-bold text-[var(--muted)]">{w("من", "from")}</span>
        ) : null}
        {money(item.price)}
      </span>
      {item.comparePrice ? (
        <span className="text-[12px] text-[var(--muted)] line-through">
          {money(item.comparePrice)}
        </span>
      ) : null}
    </span>
  )
}

function TagRow({ item, w, max }: { item: PublicItem; w: Words; max?: number }) {
  const tags = item.tags.filter((tag) => TAGS[tag]).slice(0, max ?? 8)
  if (tags.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full bg-[var(--soft)] px-2 py-0.5 text-[10.5px] font-bold"
        >
          {TAGS[tag].icon} {w(TAGS[tag].ar, TAGS[tag].en)}
        </span>
      ))}
    </span>
  )
}

function ItemCard({
  item,
  layout,
  orderable,
  showCalories,
  onOpen,
  pick,
  money,
  w,
  inCart,
}: {
  item: PublicItem
  layout: "list" | "grid"
  orderable: boolean
  showCalories: boolean
  onOpen: () => void
  pick: (arabic: string | null, english: string | null) => string
  money: (value: number) => string
  w: Words
  inCart: number
}) {
  const soldOut = !item.isAvailable
  const description = pick(item.description, item.descriptionEn)
  const badge =
    inCart > 0 ? (
      <span
        className="absolute end-1.5 top-1.5 flex size-6 items-center justify-center rounded-full text-[11.5px] font-black shadow"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
      >
        {inCart}
      </span>
    ) : null
  const sold = soldOut ? (
    <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-[12px] font-black text-white">
      {w("نفذ", "Sold out")}
    </span>
  ) : null
  const add =
    orderable && !soldOut ? (
      <span
        className="flex size-8 shrink-0 items-center justify-center rounded-full"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
      >
        <Plus className="size-4.5" />
      </span>
    ) : null

  if (layout === "grid") {
    return (
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "flex flex-col overflow-hidden rounded-[20px] bg-[var(--card)] text-start shadow-sm ring-1 ring-[var(--line)] transition active:scale-[0.99]",
          soldOut && "opacity-70"
        )}
      >
        <span className="relative block aspect-[4/3] w-full bg-[var(--soft)]">
          {item.imageUrl ? (
            <Picture src={item.imageUrl} />
          ) : (
            <span className="flex size-full items-center justify-center text-[var(--muted)] opacity-40">
              <UtensilsCrossed className="size-8" />
            </span>
          )}
          {sold}
          {badge}
        </span>
        <span className="flex flex-1 flex-col gap-1 p-3">
          <span className="text-[13.5px] leading-5 font-extrabold">
            {pick(item.name, item.nameEn)}
          </span>
          <TagRow item={item} w={w} max={1} />
          <span className="mt-auto flex items-end justify-between gap-2 pt-1.5">
            <Price item={item} money={money} w={w} />
            {add}
          </span>
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full items-stretch gap-3 rounded-[20px] bg-[var(--card)] p-3 text-start shadow-sm ring-1 ring-[var(--line)] transition active:scale-[0.995]",
        soldOut && "opacity-70"
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[14.5px] leading-6 font-extrabold">
          {pick(item.name, item.nameEn)}
        </span>
        {description ? (
          <span className="line-clamp-2 text-[12.5px] leading-5 text-[var(--muted)]">
            {description}
          </span>
        ) : null}
        <TagRow item={item} w={w} max={2} />
        <span className="mt-auto flex items-center gap-2 pt-1.5">
          <Price item={item} money={money} w={w} />
          {showCalories && item.calories !== null ? (
            <span className="flex items-center gap-0.5 text-[11px] text-[var(--muted)]">
              <Flame className="size-3" />
              {item.calories} {w("سعرة", "cal")}
            </span>
          ) : null}
        </span>
      </span>
      <span className="relative flex shrink-0 flex-col items-end justify-between">
        {item.imageUrl ? (
          <span className="relative block size-[92px] overflow-hidden rounded-[16px] bg-[var(--soft)]">
            <Picture src={item.imageUrl} />
            {sold}
            {badge}
            {add ? (
              <span className="absolute end-1.5 bottom-1.5 rounded-full shadow-md">{add}</span>
            ) : null}
          </span>
        ) : (
          <>
            {soldOut ? (
              <span className="rounded-full bg-[var(--soft)] px-2.5 py-1 text-[11px] font-black text-[var(--muted)]">
                {w("نفذ", "Sold out")}
              </span>
            ) : inCart > 0 ? (
              <span
                className="flex size-6 items-center justify-center rounded-full text-[11.5px] font-black"
                style={{ background: "var(--accent)", color: "var(--on-accent)" }}
              >
                {inCart}
              </span>
            ) : (
              <span />
            )}
            {add}
          </>
        )}
      </span>
    </button>
  )
}

// ---------------------------------------------------------------- an item, opened

function ItemSheet({
  item,
  onClose,
  onAdd,
  orderable,
  showCalories,
  pick,
  money,
  w,
  accent,
  onAccent,
}: {
  item: PublicItem
  onClose: () => void
  onAdd: (line: CartLine) => void
  orderable: boolean
  showCalories: boolean
  pick: (arabic: string | null, english: string | null) => string
  money: (value: number) => string
  w: Words
  accent: string
  onAccent: string
}) {
  // A fresh item: nothing chosen, except the first choice of a required size.
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => {
    const start: Record<string, string[]> = {}
    for (const group of item.optionGroups) {
      if (group.type === "single" && group.required) start[group.id] = [group.choices[0].id]
    }
    return start
  })
  const [quantity, setQuantity] = useState(1)
  const [note, setNote] = useState("")
  const [missed, setMissed] = useState<string | null>(null)

  const toggle = (group: OptionGroup, choiceId: string) => {
    setMissed(null)
    setChosen((current) => {
      const picked = current[group.id] ?? []
      if (group.type === "single") {
        // A size that isn't required can be un-picked.
        return {
          ...current,
          [group.id]: picked[0] === choiceId && !group.required ? [] : [choiceId],
        }
      }
      if (picked.includes(choiceId)) {
        return { ...current, [group.id]: picked.filter((id) => id !== choiceId) }
      }
      if (group.max !== null && picked.length >= group.max) return current
      return { ...current, [group.id]: [...picked, choiceId] }
    })
  }

  const extras = item.optionGroups.reduce(
    (sum, group) =>
      sum +
      group.choices
        .filter((choice) => (chosen[group.id] ?? []).includes(choice.id))
        .reduce((inner, choice) => inner + choice.price, 0),
    0
  )
  const unitPrice = round(item.price + extras)
  const soldOut = !item.isAvailable

  const add = () => {
    const lacking = item.optionGroups.find(
      (group) => group.required && (chosen[group.id] ?? []).length === 0
    )
    if (lacking) {
      setMissed(lacking.id)
      document
        .getElementById(`menu-group-${lacking.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" })
      return
    }
    const options = item.optionGroups
      .map((group) => ({ groupId: group.id, choiceIds: chosen[group.id] ?? [] }))
      .filter((entry) => entry.choiceIds.length > 0)
    const summary = item.optionGroups.flatMap((group) =>
      group.choices
        .filter((choice) => (chosen[group.id] ?? []).includes(choice.id))
        .map((choice) => ({ ar: choice.name, en: choice.nameEn }))
    )
    const cleanNote = note.trim() || null
    onAdd({
      key: JSON.stringify([item.id, options, cleanNote]),
      itemId: item.id,
      name: item.name,
      nameEn: item.nameEn,
      imageUrl: item.imageUrl,
      unitPrice,
      quantity,
      note: cleanNote,
      options,
      summary,
    })
  }

  const description = pick(item.description, item.descriptionEn)
  const allergens = item.allergens.filter((code) => ALLERGENS[code])

  return (
    <Sheet open onClose={onClose} label={pick(item.name, item.nameEn)}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {item.imageUrl ? (
          <div className="relative aspect-[4/3] max-h-[38dvh] w-full bg-[var(--soft)]">
            <Picture src={item.imageUrl} eager />
            <CloseButton onClose={onClose} floating />
          </div>
        ) : (
          <div className="flex justify-end px-4 pt-4">
            <CloseButton onClose={onClose} />
          </div>
        )}

        <div className="px-5 pt-4 pb-5">
          <TagRow item={item} w={w} />
          <h2 className="mt-1.5 text-[21px] leading-8 font-black">
            {pick(item.name, item.nameEn)}
          </h2>
          {description ? (
            <p className="mt-1 text-[13.5px] leading-6 text-[var(--muted)]">{description}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <Price item={item} money={money} w={w} large />
            {showCalories && item.calories !== null ? (
              <span className="flex items-center gap-1 text-[12.5px] font-bold text-[var(--muted)]">
                <Flame className="size-4" />
                {item.calories} {w("سعرة حرارية", "calories")}
              </span>
            ) : null}
          </div>
          {allergens.length > 0 ? (
            <div className="mt-3 rounded-[14px] bg-[var(--soft)] px-3 py-2.5">
              <p className="text-[11.5px] font-extrabold text-[var(--muted)]">
                {w("يحتوي على", "Contains")}
              </p>
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-bold">
                {allergens.map((code) => (
                  <span key={code}>
                    {ALLERGENS[code].icon} {w(ALLERGENS[code].ar, ALLERGENS[code].en)}
                  </span>
                ))}
              </p>
            </div>
          ) : null}

          {item.optionGroups.map((group) => {
            const picked = chosen[group.id] ?? []
            return (
              <div
                key={group.id}
                id={`menu-group-${group.id}`}
                className={cn(
                  "mt-5 rounded-[18px] border p-3.5 transition-colors",
                  missed === group.id ? "border-rose-400 bg-rose-500/5" : "border-[var(--line)]"
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[14.5px] font-extrabold">{pick(group.name, group.nameEn)}</p>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold",
                      group.required
                        ? "bg-rose-500/12 text-rose-500"
                        : "bg-[var(--soft)] text-[var(--muted)]"
                    )}
                  >
                    {group.required
                      ? w("مطلوب", "Required")
                      : group.type === "multi" && group.max
                        ? w(`اختياري · حتى ${group.max}`, `Optional · up to ${group.max}`)
                        : w("اختياري", "Optional")}
                  </span>
                </div>
                <div className="mt-2 flex flex-col">
                  {group.choices.map((choice) => {
                    const on = picked.includes(choice.id)
                    const full =
                      group.type === "multi" &&
                      group.max !== null &&
                      picked.length >= group.max &&
                      !on
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        disabled={full || !orderable}
                        onClick={() => toggle(group, choice.id)}
                        className="flex items-center gap-3 border-b border-[var(--line)] py-3 text-start last:border-b-0 disabled:opacity-45"
                      >
                        <span
                          className={cn(
                            "flex size-[22px] shrink-0 items-center justify-center border-2 transition-colors",
                            group.type === "single" ? "rounded-full" : "rounded-[7px]",
                            on ? "border-transparent" : "border-[var(--line)]"
                          )}
                          style={on ? { background: accent, color: onAccent } : undefined}
                        >
                          {on ? <Check className="size-3.5" strokeWidth={3.5} /> : null}
                        </span>
                        <span className="flex-1 text-[13.5px] font-semibold">
                          {pick(choice.name, choice.nameEn)}
                        </span>
                        {choice.price > 0 ? (
                          <span className="text-[12.5px] font-bold text-[var(--muted)]">
                            + {money(choice.price)}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
                {missed === group.id ? (
                  <p className="mt-1 text-[12px] font-bold text-rose-500">
                    {w("اختر واحدًا للمتابعة", "Choose one to continue")}
                  </p>
                ) : null}
              </div>
            )
          })}

          {orderable && !soldOut ? (
            <label className="mt-5 block">
              <span className="text-[13px] font-extrabold">
                {w("ملاحظة على الصنف", "A note for this item")}
              </span>
              <input
                value={note}
                maxLength={200}
                onChange={(event) => setNote(event.target.value)}
                placeholder={w("مثال: بدون بصل", "e.g. no onions")}
                className="mt-1.5 h-12 w-full rounded-[14px] border border-[var(--line)] bg-transparent px-4 text-[16px] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]"
              />
            </label>
          ) : null}
        </div>
      </div>

      {orderable ? (
        <div className="flex items-center gap-3 border-t border-[var(--line)] px-4 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
          {soldOut ? (
            <p className="flex h-13 flex-1 items-center justify-center rounded-full bg-[var(--soft)] py-4 text-[14px] font-extrabold text-[var(--muted)]">
              {w("نفذ هذا الصنف اليوم", "Sold out for today")}
            </p>
          ) : (
            <>
              <Stepper value={quantity} onChange={setQuantity} />
              <button
                type="button"
                onClick={add}
                className="flex h-13 flex-1 items-center justify-between rounded-full px-5 py-4 text-[14.5px] font-extrabold transition active:scale-[0.99]"
                style={{ background: accent, color: onAccent }}
              >
                <span>{w("أضف للسلة", "Add to cart")}</span>
                <span className="font-black">{money(round(unitPrice * quantity))}</span>
              </button>
            </>
          )}
        </div>
      ) : null}
    </Sheet>
  )
}

// ---------------------------------------------------------------- the cart and sending it

function CartSheet({
  open,
  onClose,
  page,
  slug,
  tableCode,
  cart,
  setCart,
  total,
  lang,
  pick,
  money,
  w,
  accent,
  onAccent,
  onSent,
  onStale,
}: {
  open: boolean
  onClose: () => void
  page: PublicMenu
  slug: string
  tableCode: string | null
  cart: CartLine[]
  setCart: (next: CartLine[] | ((current: CartLine[]) => CartLine[])) => void
  total: number
  lang: MenuLanguage
  pick: (arabic: string | null, english: string | null) => string
  money: (value: number) => string
  w: Words
  accent: string
  onAccent: string
  onSent: (order: PublicOrder) => void
  onStale: () => void
}) {
  const overWhatsApp = page.ordering.mode === "whatsapp"
  const [type, setType] = useState<OrderType>("dine_in")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    setType(page.ordering.dineIn ? "dine_in" : "pickup")
  }, [page.ordering.dineIn])
  useEffect(() => {
    if (!open) return
    setProblem(null)
    const saved = STORE.read<{ name?: string; phone?: string }>("madar-menu-customer", {})
    setName((current) => current || saved.name || "")
    setPhone((current) => current || saved.phone || "")
  }, [open])
  // An emptied cart has nothing to show.
  useEffect(() => {
    if (open && cart.length === 0) onClose()
  }, [open, cart.length, onClose])

  const pickup = overWhatsApp ? !page.table : type === "pickup"
  // A table order offers the name and mobile without asking for them, when the business wants.
  const asksCustomer = !pickup && page.table !== null && page.ordering.askCustomer
  const phoneDigits = phone
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\D/g, "")

  const setQuantity = (key: string, quantity: number) =>
    setCart((current) =>
      quantity <= 0
        ? current.filter((line) => line.key !== key)
        : current.map((line) => (line.key === key ? { ...line, quantity } : line))
    )

  const problemFor = (
    code: string | undefined,
    details: { name?: string; nameEn?: string | null } | undefined
  ) => {
    if (code === "MENU_ITEM_UNAVAILABLE") {
      const named = details?.name ? pick(details.name, details.nameEn ?? null) : null
      return named
        ? w(
            `«${named}» غير متاح الآن. احذفه من السلة وأعد الإرسال.`,
            `"${named}" isn't available now. Remove it and send again.`
          )
        : w("أحد الأصناف غير متاح الآن.", "An item isn't available now.")
    }
    if (code === "MENU_ORDERS_PAUSED")
      return w(
        "الطلبات متوقفة مؤقتًا. حاول بعد قليل.",
        "Orders are paused for now. Try again shortly."
      )
    if (code === "MENU_CLOSED") return w("نحن مغلقون الآن.", "We're closed now.")
    if (code === "MENU_ITEM_GONE" || code === "MENU_OPTIONS_CHANGED")
      return w(
        "تغيّر المنيو منذ فتحت الصفحة. راجع سلتك وأضف الصنف من جديد.",
        "The menu changed since you opened it. Check your cart and add the item again."
      )
    if (code === "MENU_TABLE_REQUIRED")
      return w("امسح رمز QR الموجود على طاولتك للطلب.", "Scan the QR code on your table to order.")
    if (code === "MENU_RATE_LIMITED")
      return w(
        "محاولات كثيرة. انتظر قليلًا ثم حاول.",
        "Too many tries. Wait a moment and try again."
      )
    return w(
      "تعذر إرسال الطلب. تأكد من الاتصال وحاول مرة أخرى.",
      "Couldn't send the order. Check your connection and try again."
    )
  }

  const send = async () => {
    setProblem(null)
    if (pickup && (name.trim().length < 2 || phoneDigits.length < 9)) {
      setProblem(
        w(
          "اكتب اسمك ورقم جوالك لنجهّز طلبك.",
          "Enter your name and mobile so we can prepare your order."
        )
      )
      return
    }
    // A table order may carry them too; a mobile that isn't one is asked for again, not sent.
    if (!pickup && asksCustomer && phone.trim() && phoneDigits.length < 9) {
      setProblem(
        w(
          "رقم الجوال غير مكتمل. صحّحه أو اتركه فارغًا.",
          "The mobile number is incomplete. Fix it or leave it empty."
        )
      )
      return
    }
    if (pickup || (asksCustomer && (name.trim() || phone.trim()))) {
      STORE.write("madar-menu-customer", { name: name.trim(), phone: phone.trim() })
    }

    if (overWhatsApp) {
      const lines = cart.map((line) => {
        const options = line.summary.map((entry) => entry.ar).join("، ")
        return `• ${line.quantity} × ${line.name}${options ? ` (${options})` : ""}${line.note ? ` — ${line.note}` : ""} = ${round(line.unitPrice * line.quantity)} ر.س`
      })
      const message = [
        `طلب جديد من المنيو${page.table ? ` — ${page.table.name}` : ""}`,
        ...lines,
        `الإجمالي: ${total} ر.س`,
        pickup || (asksCustomer && name.trim() && phone.trim())
          ? `الاسم: ${name.trim()} — الجوال: ${phone.trim()}`
          : null,
        note.trim() ? `ملاحظة: ${note.trim()}` : null,
      ]
        .filter(Boolean)
        .join("\n")
      window.open(
        `https://wa.me/${whatsAppNumber(page.whatsapp ?? "")}?text=${encodeURIComponent(message)}`,
        "_blank"
      )
      return
    }

    setSending(true)
    try {
      const sent = await menuService.publicOrder(slug, {
        type,
        tableCode: type === "dine_in" ? tableCode : null,
        customerName: pickup || asksCustomer ? name.trim() || null : null,
        customerPhone: pickup || asksCustomer ? phoneDigits || null : null,
        note: note.trim() || null,
        language: lang,
        items: cart.map((line) => ({
          itemId: line.itemId,
          quantity: line.quantity,
          note: line.note,
          options: line.options,
        })),
      })
      setNote("")
      onSent(sent)
    } catch (error) {
      const failure = error as {
        code?: string
        details?: { name?: string; nameEn?: string | null }
      }
      setProblem(problemFor(failure.code, failure.details))
      if (failure.code?.startsWith("MENU_")) onStale()
    } finally {
      setSending(false)
    }
  }

  const input =
    "h-12 w-full rounded-[14px] border border-[var(--line)] bg-transparent px-4 text-[16px] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]"

  return (
    <Sheet open={open} onClose={onClose} label={w("السلة", "Cart")}>
      <div className="flex items-center justify-between px-5 pt-5 pb-3">
        <h2 className="flex items-center gap-2 text-[19px] font-black">
          <ShoppingBag className="size-5" />
          {w("سلتك", "Your cart")}
        </h2>
        <CloseButton onClose={onClose} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        <div className="flex flex-col">
          {cart.map((line) => (
            <div
              key={line.key}
              className="flex items-center gap-3 border-b border-[var(--line)] py-3.5 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[14px] leading-6 font-extrabold">
                  {pick(line.name, line.nameEn)}
                </p>
                {line.summary.length > 0 ? (
                  <p className="text-[12px] leading-5 text-[var(--muted)]">
                    {line.summary.map((entry) => pick(entry.ar, entry.en)).join(w("، ", ", "))}
                  </p>
                ) : null}
                {line.note ? (
                  <p className="text-[12px] leading-5 text-[var(--muted)]">“{line.note}”</p>
                ) : null}
                <p className="mt-1 text-[13.5px] font-black">
                  {money(round(line.unitPrice * line.quantity))}
                </p>
              </div>
              <Stepper
                small
                min={0}
                value={line.quantity}
                onChange={(next) => setQuantity(line.key, next)}
              />
            </div>
          ))}
        </div>

        {!overWhatsApp && page.ordering.dineIn && page.ordering.pickup ? (
          <div className="mt-4 grid grid-cols-2 gap-2 rounded-full bg-[var(--soft)] p-1">
            {(
              [
                [
                  "dine_in",
                  w(
                    `على ${page.table?.name ?? "الطاولة"}`,
                    `At ${page.table?.name ?? "the table"}`
                  ),
                ],
                ["pickup", w("استلام من الفرع", "Pickup")],
              ] as Array<[OrderType, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setType(value)}
                className={cn(
                  "h-10 rounded-full text-[13px] font-extrabold transition-colors",
                  type === value ? "bg-[var(--card)] shadow-sm" : "text-[var(--muted)]"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : !pickup && page.table ? (
          <p className="mt-4 flex items-center gap-2 rounded-[14px] bg-[var(--soft)] px-4 py-3 text-[13px] font-bold">
            <UtensilsCrossed className="size-4" />
            {w(`يصلك الطلب على ${page.table.name}`, `We'll bring it to ${page.table.name}`)}
          </p>
        ) : null}

        {pickup || asksCustomer ? (
          <div className="mt-4 grid gap-2.5">
            {pickup ? null : (
              <p className="text-[12.5px] leading-5 font-bold text-[var(--muted)]">
                {w(
                  "اسمك وجوالك (اختياري) لنخدمك أفضل في المرات القادمة",
                  "Your name and mobile (optional), so we serve you better next time"
                )}
              </p>
            )}
            <input
              value={name}
              maxLength={80}
              autoComplete="name"
              onChange={(event) => setName(event.target.value)}
              placeholder={pickup ? w("الاسم *", "Name *") : w("الاسم", "Name")}
              className={input}
            />
            <input
              value={phone}
              maxLength={20}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              onChange={(event) => setPhone(event.target.value)}
              placeholder={
                pickup
                  ? w("رقم الجوال * (05XXXXXXXX)", "Mobile * (05XXXXXXXX)")
                  : w("رقم الجوال (05XXXXXXXX)", "Mobile (05XXXXXXXX)")
              }
              className={cn(input, "text-start placeholder:text-start")}
            />
          </div>
        ) : null}

        <input
          value={note}
          maxLength={300}
          onChange={(event) => setNote(event.target.value)}
          placeholder={w("ملاحظة على الطلب (اختياري)", "A note for the order (optional)")}
          className={cn(input, "mt-2.5")}
        />

        {problem ? (
          <p className="mt-3 rounded-[14px] bg-rose-500/10 px-4 py-3 text-[13px] leading-6 font-bold text-rose-500">
            {problem}
          </p>
        ) : null}
      </div>

      <div className="border-t border-[var(--line)] px-5 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
        <div className="mb-3 flex items-baseline justify-between">
          <span className="text-[13px] text-[var(--muted)]">
            {w("الإجمالي شامل الضريبة", "Total, VAT included")}
          </span>
          <span className="text-[20px] font-black">{money(total)}</span>
        </div>
        <button
          type="button"
          disabled={sending}
          onClick={() => void send()}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-full text-[15.5px] font-extrabold transition active:scale-[0.99] disabled:opacity-70"
          style={
            overWhatsApp
              ? { background: "#25d366", color: "#ffffff" }
              : { background: accent, color: onAccent }
          }
        >
          {sending ? (
            <Loader2 className="size-5 animate-spin" />
          ) : overWhatsApp ? (
            <MessageCircle className="size-5" />
          ) : null}
          {overWhatsApp
            ? w("أرسل الطلب عبر واتساب", "Send the order on WhatsApp")
            : w("أرسل الطلب", "Send the order")}
        </button>
        {!overWhatsApp ? (
          <p className="mt-2 text-center text-[11.5px] text-[var(--muted)]">
            {w("الدفع عند الاستلام أو لدى الكاشير.", "Pay at pickup or at the cashier.")}
          </p>
        ) : null}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- following the order

function OrderSheet({
  open,
  slug,
  order,
  onClose,
  onChange,
  onForget,
  pick,
  money,
  w,
  accent,
  onAccent,
}: {
  open: boolean
  slug: string
  order: PublicOrder | null
  onClose: () => void
  onChange: (order: PublicOrder) => void
  onForget: () => void
  pick: (arabic: string | null, english: string | null) => string
  money: (value: number) => string
  w: Words
  accent: string
  onAccent: string
}) {
  const [busy, setBusy] = useState(false)
  const [stars, setStars] = useState(0)
  const [feedback, setFeedback] = useState("")
  const [rateFailed, setRateFailed] = useState(false)
  const [feedbackSent, setFeedbackSent] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)

  if (!order) return null

  const failed = order.status === "rejected" || order.status === "cancelled"
  const steps: Array<{ key: string; label: string }> = [
    { key: "new", label: w("استلمنا طلبك", "Order received") },
    { key: "preparing", label: w("قيد التحضير", "Being prepared") },
    {
      key: "ready",
      label: order.type === "pickup" ? w("جاهز للاستلام", "Ready for pickup") : w("جاهز", "Ready"),
    },
    {
      key: "served",
      label: order.type === "pickup" ? w("تم الاستلام", "Picked up") : w("بالعافية", "Enjoy"),
    },
  ]
  const reached = steps.findIndex((step) => step.key === order.status)
  // Paid or not is the business's matter: for the customer the order ends when it is handed over.
  const finished = order.status === "served" || order.status === "completed"
  const closed = failed || finished

  const cancel = async () => {
    setBusy(true)
    try {
      onChange(await menuService.publicCancel(order.token))
    } catch {
      // It was accepted in the meantime: the next status check shows it.
      onChange(await menuService.publicOrderStatus(order.token))
    } finally {
      setBusy(false)
      setConfirmCancel(false)
    }
  }

  // A star is saved the moment it is tapped: nothing else to press, nothing to lose. A few
  // words can follow it.
  const rate = async (value: number, words: string | null) => {
    setStars(value)
    setBusy(true)
    try {
      onChange(await menuService.publicRate(order.token, value, words))
      setRateFailed(false)
      if (words) setFeedbackSent(true)
    } catch {
      setRateFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const served = order.status === "ready" || finished
  const shownStars = order.rating ?? stars

  return (
    <Sheet open={open} onClose={onClose} label={w("طلبك", "Your order")} tall>
      <div className="flex items-center justify-between px-5 pt-5 pb-2">
        <div>
          <p className="text-[12.5px] font-bold text-[var(--muted)]">
            {order.type === "pickup"
              ? w("طلب استلام", "Pickup order")
              : (order.tableName ?? w("طلب من الطاولة", "Table order"))}
          </p>
          <h2 className="text-[24px] font-black">
            {w("طلب رقم", "Order")} <span dir="ltr">#{order.number}</span>
          </h2>
        </div>
        <CloseButton onClose={onClose} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        {failed ? (
          <div className="mt-2 rounded-[18px] bg-rose-500/10 p-4 text-rose-500">
            <p className="text-[15px] font-black">
              {order.status === "rejected"
                ? w("نعتذر، تعذر تنفيذ طلبك", "Sorry, we couldn't make your order")
                : w("ألغيت هذا الطلب", "You cancelled this order")}
            </p>
            {order.rejectReason ? (
              <p className="mt-1 text-[13px] leading-6 font-semibold">{order.rejectReason}</p>
            ) : null}
          </div>
        ) : (
          <div className="mt-2 rounded-[20px] bg-[var(--soft)] p-4">
            <ol className="flex flex-col">
              {steps.map((step, index) => {
                const done = index < reached || finished
                const current = index === reached && !finished
                return (
                  <li key={step.key} className="flex gap-3">
                    <span className="flex flex-col items-center">
                      <span
                        className={cn(
                          "flex size-7 items-center justify-center rounded-full border-2 text-[12px] font-black transition-colors",
                          done || current
                            ? "border-transparent"
                            : "border-[var(--line)] text-[var(--muted)]"
                        )}
                        style={
                          done || current ? { background: accent, color: onAccent } : undefined
                        }
                      >
                        {done ? (
                          <Check className="size-4" strokeWidth={3.5} />
                        ) : current ? (
                          <span className="size-2 animate-pulse rounded-full bg-current" />
                        ) : (
                          index + 1
                        )}
                      </span>
                      {index < steps.length - 1 ? (
                        <span
                          className="my-1 h-6 w-0.5 rounded-full"
                          style={{ background: done ? accent : "var(--line)" }}
                        />
                      ) : null}
                    </span>
                    <span
                      className={cn(
                        "pt-0.5 text-[14px]",
                        done || current ? "font-extrabold" : "text-[var(--muted)]"
                      )}
                    >
                      {step.label}
                      {current && step.key === "new" ? (
                        <span className="block text-[12px] font-semibold text-[var(--muted)]">
                          {w("بانتظار تأكيد المطعم", "Waiting for the restaurant to confirm")}
                        </span>
                      ) : null}
                      {current && step.key === "preparing" && order.prepMinutes ? (
                        <span className="block text-[12px] font-semibold text-[var(--muted)]">
                          {w(
                            `يجهز خلال ${order.prepMinutes} دقيقة تقريبًا`,
                            `Ready in about ${order.prepMinutes} minutes`
                          )}
                        </span>
                      ) : null}
                    </span>
                  </li>
                )
              })}
            </ol>
          </div>
        )}

        {order.status === "new" || order.status === "preparing" ? (
          <OrderNotify
            key={order.token}
            slug={slug}
            token={order.token}
            w={w}
            accent={accent}
            onAccent={onAccent}
          />
        ) : null}

        <div className="mt-4 rounded-[20px] border border-[var(--line)] p-4">
          {order.items.map((line) => (
            <div key={line.id} className="flex items-start justify-between gap-3 py-1.5">
              <div className="min-w-0">
                <p className="text-[13.5px] font-bold">
                  <span className="mx-1.5 tabular-nums" dir="ltr">
                    {line.quantity}×
                  </span>
                  {pick(line.name, line.nameEn)}
                </p>
                {line.options.length > 0 ? (
                  <p className="text-[12px] text-[var(--muted)]">
                    {line.options
                      .map((option) => pick(option.choice, option.choiceEn))
                      .join(w("، ", ", "))}
                  </p>
                ) : null}
                {line.note ? (
                  <p className="text-[12px] text-[var(--muted)]">“{line.note}”</p>
                ) : null}
              </div>
              <p className="shrink-0 text-[13px] font-extrabold">
                {money(round(line.unitPrice * line.quantity))}
              </p>
            </div>
          ))}
          <div className="mt-2 flex items-baseline justify-between border-t border-[var(--line)] pt-3">
            <span className="text-[13px] text-[var(--muted)]">
              {w("الإجمالي شامل الضريبة", "Total, VAT included")}
            </span>
            <span className="text-[18px] font-black">{money(order.total)}</span>
          </div>
        </div>

        {served ? (
          <div className="mt-4 rounded-[20px] border border-[var(--line)] p-4 text-center">
            <p className="text-[14.5px] font-extrabold">
              {order.rating === null
                ? w("كيف كانت تجربتك؟", "How was it?")
                : w("شكرًا على تقييمك", "Thanks for your rating")}
            </p>
            <div className="mt-2 flex justify-center gap-1.5" dir="ltr">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  disabled={busy}
                  onClick={() => void rate(value, null)}
                  aria-label={`${value}`}
                >
                  <Star
                    className="size-10 transition-colors"
                    style={{ color: value <= shownStars ? "#f59e0b" : "var(--line)" }}
                    fill={value <= shownStars ? "#f59e0b" : "transparent"}
                  />
                </button>
              ))}
            </div>
            {rateFailed ? (
              <p className="mt-2 text-[12.5px] font-bold text-rose-500">
                {w("تعذر حفظ التقييم. حاول مرة أخرى.", "The rating didn't save. Try again.")}
              </p>
            ) : null}
            {order.rating !== null && !feedbackSent ? (
              <div className="mt-3 flex gap-2">
                <input
                  value={feedback}
                  maxLength={500}
                  onChange={(event) => setFeedback(event.target.value)}
                  placeholder={w("أخبرنا أكثر (اختياري)", "Tell us more (optional)")}
                  className="h-12 min-w-0 flex-1 rounded-[14px] border border-[var(--line)] bg-transparent px-4 text-[16px] outline-none placeholder:text-[var(--muted)]"
                />
                <button
                  type="button"
                  disabled={busy || !feedback.trim()}
                  onClick={() => void rate(order.rating ?? stars, feedback.trim())}
                  className="h-12 shrink-0 rounded-[14px] px-4 text-[14px] font-extrabold disabled:opacity-50"
                  style={{ background: accent, color: onAccent }}
                >
                  {w("إرسال", "Send")}
                </button>
              </div>
            ) : feedbackSent ? (
              <p className="mt-2 text-[12.5px] font-bold text-[var(--muted)]">
                {w("وصلتنا ملاحظتك، شكرًا لك.", "We got your note, thank you.")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="border-t border-[var(--line)] px-5 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
        {order.status === "new" ? (
          confirmCancel ? (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void cancel()}
                className="h-12 flex-1 rounded-full bg-rose-500 text-[14px] font-extrabold text-white disabled:opacity-70"
              >
                {w("نعم، ألغِ الطلب", "Yes, cancel it")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                className="h-12 flex-1 rounded-full bg-[var(--soft)] text-[14px] font-extrabold"
              >
                {w("رجوع", "Back")}
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-12 flex-1 rounded-full text-[14px] font-extrabold"
                style={{ background: accent, color: onAccent }}
              >
                {w("العودة للمنيو", "Back to the menu")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="h-12 rounded-full bg-[var(--soft)] px-5 text-[13.5px] font-extrabold text-rose-500"
              >
                {w("إلغاء الطلب", "Cancel order")}
              </button>
            </div>
          )
        ) : (
          <button
            type="button"
            onClick={closed ? onForget : onClose}
            className="h-12 w-full rounded-full text-[14px] font-extrabold"
            style={{ background: accent, color: onAccent }}
          >
            {closed ? w("طلب جديد", "New order") : w("العودة للمنيو", "Back to the menu")}
          </button>
        )}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- about the business

function InfoSheet({
  open,
  onClose,
  page,
  pick,
  w,
  ar,
  accent,
}: {
  open: boolean
  onClose: () => void
  page: PublicMenu
  pick: (arabic: string | null, english: string | null) => string
  w: Words
  ar: boolean
  accent: string
}) {
  const wifi = useCopy()
  const days = ar
    ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
  // Today on the business's clock (Riyadh, three hours ahead of UTC).
  const [today] = useState(() => new Date(Date.now() + 3 * 60 * 60_000).getUTCDay())
  const row =
    "flex items-center gap-3 rounded-[16px] bg-[var(--soft)] px-4 py-3.5 text-start text-[13.5px] font-bold"
  const instagram = page.instagram
    ?.replace(/^@/, "")
    .replace(/^https?:\/\/(www\.)?instagram\.com\//, "")
    .replace(/\/$/, "")
  return (
    <Sheet open={open} onClose={onClose} label={w("معلومات", "Info")}>
      <div className="flex items-center justify-between px-5 pt-5 pb-3">
        <h2 className="text-[19px] font-black">{pick(page.name, page.nameEn)}</h2>
        <CloseButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="grid gap-2">
          {page.wifiName ? (
            <div className={row}>
              <Wifi className="size-5 shrink-0" style={{ color: accent }} />
              <div className="min-w-0 flex-1">
                <p>{page.wifiName}</p>
                {page.wifiPassword ? (
                  <p className="text-[12.5px] font-semibold text-[var(--muted)]">
                    <span dir="ltr">{page.wifiPassword}</span>
                  </p>
                ) : (
                  <p className="text-[12px] font-semibold text-[var(--muted)]">
                    {w("شبكة مفتوحة", "Open network")}
                  </p>
                )}
              </div>
              {page.wifiPassword ? (
                <button
                  type="button"
                  onClick={() => wifi.copy(page.wifiPassword ?? "")}
                  className="flex h-9 items-center gap-1.5 rounded-full bg-[var(--card)] px-3 text-[12px] font-extrabold"
                >
                  {wifi.copied ? (
                    <Check className="size-4 text-emerald-500" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                  {wifi.copied ? w("تم النسخ", "Copied") : w("نسخ الرمز", "Copy")}
                </button>
              ) : null}
            </div>
          ) : null}
          {page.phone ? (
            <a href={`tel:${page.phone}`} className={row}>
              <Phone className="size-5 shrink-0" style={{ color: accent }} />
              <span dir="ltr">{page.phone}</span>
            </a>
          ) : null}
          {page.whatsapp ? (
            <a
              href={`https://wa.me/${whatsAppNumber(page.whatsapp)}`}
              target="_blank"
              rel="noreferrer"
              className={row}
            >
              <MessageCircle className="size-5 shrink-0 text-[#25d366]" />
              {w("تواصل عبر واتساب", "Chat on WhatsApp")}
            </a>
          ) : null}
          {page.address || page.mapUrl ? (
            <a
              href={page.mapUrl ?? undefined}
              target="_blank"
              rel="noreferrer"
              className={cn(row, !page.mapUrl && "pointer-events-none")}
            >
              <MapPin className="size-5 shrink-0" style={{ color: accent }} />
              <span className="min-w-0 flex-1 leading-6">
                {page.address ?? w("الموقع على الخريطة", "Find us on the map")}
              </span>
              {page.mapUrl ? (
                <span className="text-[12px] text-[var(--muted)]">{w("الخريطة", "Map")}</span>
              ) : null}
            </a>
          ) : null}
          {instagram ? (
            <a
              href={`https://instagram.com/${instagram}`}
              target="_blank"
              rel="noreferrer"
              className={row}
            >
              <Instagram className="size-5 shrink-0" style={{ color: accent }} />
              <span dir="ltr">@{instagram}</span>
            </a>
          ) : null}
        </div>

        {page.hours ? (
          <div className="mt-4 rounded-[18px] border border-[var(--line)] p-4">
            <p className="mb-2 flex items-center gap-2 text-[14px] font-extrabold">
              <Clock className="size-4" />
              {w("ساعات العمل", "Opening hours")}
            </p>
            {page.hours.map((entry) => (
              <div
                key={entry.day}
                className={cn(
                  "flex items-center justify-between py-1.5 text-[13px]",
                  entry.day === today ? "font-extrabold" : "text-[var(--muted)]"
                )}
              >
                <span>{days[entry.day]}</span>
                <span>
                  {entry.closed
                    ? w("مغلق", "Closed")
                    : `${clock(entry.open, ar)} – ${clock(entry.close, ar)}`}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------- the waiter and the bill

function CallSheet({
  onClose,
  slug,
  tableCode,
  tableName,
  w,
  accent,
  onAccent,
}: {
  onClose: () => void
  slug: string
  tableCode: string | null
  tableName: string
  w: Words
  accent: string
  onAccent: string
}) {
  const [state, setState] = useState<"idle" | "sending" | "waiter" | "bill" | "failed">("idle")

  const call = async (kind: "waiter" | "bill") => {
    if (!tableCode) return
    setState("sending")
    try {
      await menuService.publicCall(slug, tableCode, kind)
      setState(kind)
    } catch {
      setState("failed")
    }
  }

  const sent = state === "waiter" || state === "bill"
  return (
    <Sheet open onClose={onClose} label={w("استدعاء النادل", "Call the waiter")}>
      <div className="flex items-center justify-between px-5 pt-5 pb-2">
        <h2 className="text-[19px] font-black">
          {sent
            ? w("تم إبلاغ الفريق", "The team has been told")
            : w("كيف نخدمك؟", "How can we help?")}
        </h2>
        <CloseButton onClose={onClose} />
      </div>
      <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {sent ? (
          <div className="py-6 text-center">
            <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-500">
              <Check className="size-8" strokeWidth={3} />
            </span>
            <p className="mt-4 text-[14.5px] leading-7 font-bold">
              {state === "bill"
                ? w(
                    `طلبنا لك الحساب على ${tableName}.`,
                    `We've asked for the bill at ${tableName}.`
                  )
                : w(`النادل في طريقه إلى ${tableName}.`, `A waiter is on the way to ${tableName}.`)}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 h-12 w-full rounded-full text-[14px] font-extrabold"
              style={{ background: accent, color: onAccent }}
            >
              {w("تم", "Done")}
            </button>
          </div>
        ) : (
          <>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {(
                [
                  ["waiter", BellRing, w("استدعاء النادل", "Call the waiter")],
                  ["bill", ReceiptText, w("طلب الحساب", "Ask for the bill")],
                ] as const
              ).map(([kind, Icon, label]) => (
                <button
                  key={kind}
                  type="button"
                  disabled={state === "sending"}
                  onClick={() => void call(kind)}
                  className="flex flex-col items-center gap-3 rounded-[22px] border border-[var(--line)] px-3 py-6 text-[14px] font-extrabold transition active:scale-[0.98] disabled:opacity-60"
                >
                  <span
                    className="flex size-14 items-center justify-center rounded-full"
                    style={{ background: `${accent}1c`, color: accent }}
                  >
                    {state === "sending" ? (
                      <Loader2 className="size-6 animate-spin" />
                    ) : (
                      <Icon className="size-6" />
                    )}
                  </span>
                  {label}
                </button>
              ))}
            </div>
            {state === "failed" ? (
              <p className="mt-3 rounded-[14px] bg-rose-500/10 px-4 py-3 text-center text-[13px] font-bold text-rose-500">
                {w("تعذر الإرسال. حاول مرة أخرى.", "Couldn't send. Try again.")}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Sheet>
  )
}
