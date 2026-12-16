import Image from "next/image"
import Link from "next/link"
import {
  ArrowLeft,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ListOrdered,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Store,
  TrendingUp,
  WifiOff,
} from "lucide-react"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { BlogShell } from "../blog/blog-shared"
import { MADAR_REGISTER_URL } from "../marketing-constants"

// The landing page of the "مخزون واحد" ad (madar.my/unified-inventory): one stock for the shop and
// the online store. It says only what Madar does: a sale or a return at the cashier updates the
// linked product's stock on Salla and Zid by itself; Shopify connects its products and orders.
// Ad clicks keep their source on the way to sign-up (AttributionCapture in the root layout).

const SLUG = "unified-inventory"

function registerUrl(spot: string) {
  const params = new URLSearchParams({
    utm_source: "madar-site",
    utm_medium: "landing-page",
    utm_campaign: SLUG,
    utm_content: spot,
  })
  return `${MADAR_REGISTER_URL}?${params.toString()}`
}

const CTA =
  "group inline-flex items-center justify-center gap-2 rounded-full bg-[#fbbf24] px-8 py-4 text-lg font-black text-[#0b1738] shadow-[0_14px_34px_rgba(251,191,36,0.35)] transition-all hover:-translate-y-0.5 hover:bg-[#f59e0b]"

// A bottle like the ad's: the product on both cards.
function Bottle() {
  return (
    <div aria-hidden className="relative h-11 w-8 shrink-0 sm:h-16 sm:w-12">
      <div className="absolute top-0 left-1/2 h-3 w-4 -translate-x-1/2 rounded-t-[4px] bg-[#7c2d12]" />
      <div className="absolute inset-x-0 top-2.5 bottom-0 rounded-[12px] bg-gradient-to-b from-[#fde68a] via-[#f59e0b] to-[#c2410c] shadow-inner" />
    </div>
  )
}

function StockCard({
  title,
  icon,
  tone,
  note,
}: {
  title: string
  icon: React.ReactNode
  tone: "shop" | "store"
  note: string
}) {
  const shop = tone === "shop"
  return (
    <div className="flex flex-col overflow-hidden rounded-[22px] bg-white text-[#0b1738] shadow-[0_20px_50px_rgba(3,10,40,0.45)]">
      <div
        className={
          shop
            ? "flex items-center justify-center gap-2 bg-[#eef4ff] py-3 text-[#1d4ed8]"
            : "flex items-center justify-center gap-2 bg-[#ecfdf8] py-3 text-[#0f766e]"
        }
      >
        {icon}
        <span className="text-lg font-black sm:text-xl">{title}</span>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <Bottle />
          <div className="min-w-0 text-start">
            <p className="text-[14px] leading-tight font-black sm:text-lg">عطر عود</p>
            <p className="text-[13px] font-semibold text-slate-500">250 ر.س</p>
          </div>
        </div>
        <div className="rounded-[14px] bg-[#f1f5fb] py-3 text-center">
          <p className="text-[12.5px] font-bold text-slate-500">المتوفر</p>
          {/* 23 → 22: the sale at the cashier, then the store follows. */}
          <p className="relative mt-0.5 h-10 overflow-hidden text-4xl leading-10 font-black sm:h-12 sm:text-5xl sm:leading-[3rem]">
            <span className="stock-roll block">
              <span className="block">23</span>
              <span className="block">22</span>
            </span>
          </p>
          <p className="text-[12px] font-bold text-slate-500">حبة</p>
        </div>
        <p
          className={
            shop
              ? "mt-auto rounded-full bg-[#fee2e2] px-2 py-1.5 text-center text-[11.5px] leading-tight font-bold text-[#b91c1c] sm:text-[13px]"
              : "mt-auto rounded-full bg-[#dcfce7] px-2 py-1.5 text-center text-[11.5px] leading-tight font-bold text-[#15803d] sm:text-[13px]"
          }
        >
          {note}
        </p>
      </div>
    </div>
  )
}

function SyncVisual() {
  return (
    <div className="relative mx-auto grid max-w-xl grid-cols-[1fr_auto_1fr] items-stretch gap-2 sm:gap-4">
      <StockCard
        title="المحل"
        tone="shop"
        icon={<Store className="size-5" />}
        note="بعت حبة من الكاشير"
      />
      <div className="relative flex flex-col items-center justify-center gap-2">
        <span className="absolute size-16 animate-ping rounded-full bg-[#5eead4]/30 sm:size-20" />
        <span className="relative flex size-14 items-center justify-center rounded-full bg-white shadow-[0_0_0_8px_rgba(94,234,212,0.25)] sm:size-20">
          <RefreshCw className="size-7 animate-[spin_4s_linear_infinite] text-[#2563eb] sm:size-10" />
        </span>
        <span className="relative rounded-full bg-[#5eead4] px-2.5 py-1 text-[11px] font-black whitespace-nowrap text-[#0b1738] sm:text-[13px]">
          تحديث تلقائي
        </span>
      </div>
      <StockCard
        title="المتجر"
        tone="store"
        icon={<Smartphone className="size-5" />}
        note="ينقص تلقائياً"
      />
    </div>
  )
}

const PLATFORMS = [
  { name: "سلة", src: ASSETS.platforms.salla },
  { name: "زد", src: ASSETS.platforms.zid },
  { name: "شوبيفاي", src: ASSETS.platforms.shopify },
]

const PAINS = [
  {
    title: "طلب أونلاين على منتج خلصان",
    text: "آخر حبة انباعت في المحل، والمتجر لسه يعرضها متوفرة.",
  },
  {
    title: "إلغاء واعتذار للعميل",
    text: "تلغي الطلب وترجع المبلغ، والعميل ما يرجع لك مرة ثانية.",
  },
  {
    title: "تحديث المخزون باليد",
    text: "كل يوم تعدّل الكميات في المتجر بنفسك، وأي غلطة تكلفك.",
  },
]

const STEPS = [
  {
    title: "اربط متجرك",
    text: "سلة أو زد أو شوبيفاي، بضغطة من مدار أو من متجر التطبيقات.",
  },
  {
    title: "منتجاتك في مكان واحد",
    text: "منتجات المتجر ومنتجات المحل في كتالوج واحد بنفس المخزون.",
  },
  {
    title: "بِع من الكاشير",
    text: "كل بيع أو مرتجع في المحل يحدّث كمية المنتج في متجر سلة وزد تلقائياً.",
  },
]

const BENEFITS = [
  {
    icon: RefreshCw,
    title: "تحديث تلقائي بعد كل بيع",
    text: "البيع والمرتجع من الكاشير يحدّثان المخزون في متجرك على سلة وزد بدون ما تلمس شي.",
  },
  {
    icon: ListOrdered,
    title: "طلبات المتجر ومبيعات المحل معاً",
    text: "قائمة واحدة وتقارير واحدة للمحل والمتجر الإلكتروني.",
  },
  {
    icon: Boxes,
    title: "مخزون كل فرع واضح",
    text: "كمية كل منتج في كل فرع، والتحويل بين الفروع والجرد بالباركود.",
  },
  {
    icon: TrendingUp,
    title: "مبيعاتك حسب القناة",
    text: "اعرف كم بعت من المحل وكم من المتجر، وأي منتج يمشي أكثر.",
  },
  {
    icon: ShieldCheck,
    title: "كاشير متوافق مع الفوترة الإلكترونية",
    text: "فواتير متوافقة مع متطلبات هيئة الزكاة، مع رمز QR على كل فاتورة.",
  },
  {
    icon: WifiOff,
    title: "يشتغل حتى بدون إنترنت",
    text: "الكاشير يكمل البيع إذا انقطع الإنترنت.",
  },
]

const FAQ = [
  {
    question: "هل ينقص المخزون في متجري تلقائياً إذا بعت من المحل؟",
    answer:
      "نعم. عند البيع أو المرتجع من كاشير مدار يتحدث مخزون المنتج المرتبط في متجرك على سلة أو زد تلقائياً، فلا يُعرض للبيع أونلاين منتج خلص في المحل.",
  },
  {
    question: "مع أي منصات يرتبط مدار؟",
    answer:
      "يرتبط مع سلة وزد وشوبيفاي. التحديث التلقائي للمخزون متاح مع سلة وزد، وشوبيفاي يرتبط بالمنتجات والطلبات.",
  },
  {
    question: "هل أحتاج أغيّر متجري أو أنقله؟",
    answer: "لا. متجرك يبقى على سلة أو زد كما هو، ومدار يرتبط معه.",
  },
  {
    question: "كيف أبدأ؟",
    answer:
      "سجّل في مدار وجرّبه مجاناً ٧ أيام، ثم اربط متجرك بضغطة. تجار سلة وزد يقدرون يثبتون مدار مباشرة من متجر التطبيقات.",
  },
]

export function UnifiedInventoryLandingPage() {
  return (
    <BlogShell>
      <style>{`
        @keyframes stock-roll { 0%, 35% { transform: translateY(0) } 50%, 85% { transform: translateY(-50%) } 100% { transform: translateY(0) } }
        .stock-roll { animation: stock-roll 4.5s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .stock-roll { animation: none } }
      `}</style>

      {/* Hero: the ad, as a page. */}
      <section className="relative overflow-hidden bg-gradient-to-b from-[#0b1a4a] via-[#10267a] to-[#0b1a4a] pt-12 pb-16 text-white sm:pt-16 sm:pb-20">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute top-1/2 left-1/2 size-[720px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-white/10" />
          <div className="absolute top-1/2 left-1/2 size-[1080px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-white/5" />
        </div>
        <div className="relative mx-auto flex w-full max-w-5xl flex-col items-center px-4 text-center sm:px-6">
          <h1 className="text-5xl leading-tight font-black sm:text-7xl">
            مخزون <span className="text-[#5eead4]">واحد</span>
          </h1>
          <p className="mt-3 text-2xl font-black text-[#c7d5ff] sm:text-4xl">
            لمحلك ومتجرك الإلكتروني
          </p>
          <div className="mt-10 w-full">
            <SyncVisual />
          </div>
          <p className="mt-10 text-2xl leading-snug font-black sm:text-3xl">
            لا عاد تبيع أونلاين منتج
            <br />
            <span className="text-[#fbbf24]">خلصان في المحل</span>
          </p>
          <div className="mt-6 flex items-center gap-3 rounded-full border border-white/15 bg-white/5 px-4 py-2">
            <span className="text-sm font-bold text-[#c7d5ff]">يرتبط مع</span>
            {PLATFORMS.map((platform) => (
              <span
                key={platform.name}
                className="flex h-10 w-16 items-center justify-center rounded-full bg-white px-2"
              >
                <Image
                  src={platform.src}
                  alt={platform.name}
                  width={56}
                  height={28}
                  className="h-6 w-auto object-contain"
                />
              </span>
            ))}
          </div>
          <a href={registerUrl("hero")} className={`${CTA} mt-8`}>
            جرّب مدار مجاناً ٧ أيام
            <ArrowLeft className="size-5 transition-transform group-hover:-translate-x-1" />
          </a>
          <p className="mt-4 flex items-center gap-1.5 text-sm font-semibold text-[#c7d5ff]">
            <CheckCircle2 className="size-4 text-[#5eead4]" />
            تجربة مجانية · بالعربي · كاشير متوافق مع الفوترة الإلكترونية
          </p>
        </div>
      </section>

      {/* The problem it ends. */}
      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto w-full max-w-5xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-black sm:text-4xl">
            بعت آخر حبة في المحل… <span className="text-[#dc2626]">والمتجر لسه يعرضها؟</span>
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {PAINS.map((pain) => (
              <div
                key={pain.title}
                className="rounded-[20px] border border-[#fde2e2] bg-[#fff7f7] p-6"
              >
                <h3 className="text-lg font-black text-[#991b1b]">{pain.title}</h3>
                <p className="mt-2 leading-7 text-slate-600">{pain.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-8 text-center text-xl font-black sm:text-2xl">
            مع مدار: المحل والمتجر على <span className="text-[#2563eb]">نفس المخزون</span>.
          </p>
        </div>
      </section>

      {/* How it works. */}
      <section className="bg-[#f7f9fc] py-16 sm:py-20">
        <div className="mx-auto w-full max-w-5xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-black sm:text-4xl">كيف يشتغل؟</h2>
          <ol className="mt-10 grid gap-4 sm:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="rounded-[20px] bg-white p-6 shadow-sm">
                <span className="flex size-10 items-center justify-center rounded-full bg-[#2563eb] text-lg font-black text-white">
                  {index + 1}
                </span>
                <h3 className="mt-4 text-lg font-black">{step.title}</h3>
                <p className="mt-2 leading-7 text-slate-600">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Benefits. */}
      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-black sm:text-4xl">
            محلك ومتجرك في <span className="text-[#0f766e]">نظام واحد</span>
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {BENEFITS.map((benefit) => (
              <div key={benefit.title} className="rounded-[20px] border border-slate-100 p-6">
                <span className="flex size-11 items-center justify-center rounded-[14px] bg-[#eef4ff] text-[#2563eb]">
                  <benefit.icon className="size-5" />
                </span>
                <h3 className="mt-4 text-lg font-black">{benefit.title}</h3>
                <p className="mt-2 leading-7 text-slate-600">{benefit.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ. */}
      <section className="bg-[#f7f9fc] py-16 sm:py-20">
        <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-black sm:text-4xl">أسئلة شائعة</h2>
          <div className="mt-8 flex flex-col gap-3">
            {FAQ.map((entry) => (
              <details key={entry.question} className="group rounded-[16px] bg-white p-5 shadow-sm">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-black">
                  {entry.question}
                  <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-3 leading-7 text-slate-600">{entry.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Last call. */}
      <section className="bg-gradient-to-b from-[#10267a] to-[#0b1a4a] py-16 text-center text-white sm:py-20">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 sm:px-6">
          <PlugZap className="size-10 text-[#5eead4]" />
          <h2 className="mt-4 text-3xl font-black sm:text-4xl">اربط محلك بمتجرك اليوم</h2>
          <p className="mt-3 text-lg text-[#c7d5ff]">
            كاشير ومخزون ومتجرك الإلكتروني في مدار واحد.
          </p>
          <a href={registerUrl("footer")} className={`${CTA} mt-8`}>
            جرّب مدار مجاناً ٧ أيام
            <ArrowLeft className="size-5 transition-transform group-hover:-translate-x-1" />
          </a>
          <Link
            href={ROUTES.contactSales}
            className="mt-4 text-sm font-bold text-[#c7d5ff] underline-offset-4 hover:underline"
          >
            أو تحدث مع المبيعات
          </Link>
        </div>
      </section>
    </BlogShell>
  )
}
