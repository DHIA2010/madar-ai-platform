"use client"

import { useState } from "react"
import Link from "next/link"
import {
  BookOpen,
  Bot,
  Calculator,
  CalendarDays,
  CreditCard,
  DoorOpen,
  FileText,
  Gift,
  type LucideIcon,
  Megaphone,
  MessageCircle,
  Search,
  Smartphone,
  Wallet,
} from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { getActiveApplications } from "@/features/applications"
import { PluginsPage } from "@/features/plugins"
import { useWorkspace } from "@/features/workspace"

import { usePortal } from "@/hooks/use-portal"

// الإضافات as a page of its own, for a portal with no Apps page (the middle of its menu's three
// parts). Madar POS: the cashier's plugins as small tiles, each with its switch. Madar Booking:
// its app store -- what comes with it and what it connects to. Madar One has the plugins inside
// its Apps page.
export default function Page() {
  const { currentOrganization } = useWorkspace()
  const { portal } = usePortal()
  if (portal === "booking") return <BookingAddons />
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  return <PluginsPage compact hasPos={hasPos} />
}

// متجر التطبيقات in Madar Booking: what Madar Booking connects to or comes with, each opening
// where it is set up, and what is still to come.
interface BookingApp {
  icon: LucideIcon
  title: string
  by: string
  text: string
  href?: string
}

const BOOKING_APPS: Array<{ title: string; apps: BookingApp[] }> = [
  {
    title: "مزايا مدار",
    apps: [
      {
        icon: Bot,
        title: "مساعد مدار",
        by: "مدار",
        text: "اسأله عن حجوزاتك ومبيعاتك، واطلب منه أن يحجز أو يضيف خدمة، بالكتابة أو الصوت أو واتساب.",
        href: ROUTES.bookingAssistant,
      },
      {
        icon: Calculator,
        title: "الكاشير",
        by: "مدار",
        text: "بيع الخدمات للعميل الحاضر وإصدار فاتورته فورًا.",
        href: ROUTES.bookingCashier,
      },
      {
        icon: DoorOpen,
        title: "بوابة التحضير",
        by: "مدار",
        text: "تسجيل حضور العميل عند وصوله بضغطة.",
        href: ROUTES.bookingCheckIn,
      },
      {
        icon: Gift,
        title: "برنامج الولاء",
        by: "مدار",
        text: "نقاط ومكافآت وبطاقة ولاء على جوال العميل.",
        href: ROUTES.loyalty,
      },
      {
        icon: BookOpen,
        title: "المحاسبة",
        by: "مدار",
        text: "قيود اليومية وقائمة الدخل من فواتيرك ومصروفاتك.",
        href: ROUTES.accounting,
      },
      {
        icon: Wallet,
        title: "المصروفات",
        by: "مدار",
        text: "الإيجار والرواتب والمستلزمات بجانب الإيرادات.",
        href: ROUTES.expenses,
      },
      {
        icon: Smartphone,
        title: "تطبيق جوال لعملائك",
        by: "مدار",
        text: "عميلك يحفظ صفحة حجزك على شاشة جواله فتفتح كتطبيق باسمك وشعارك. شارك رابط صفحتك من إعدادات الحجز.",
        href: ROUTES.bookingSettings,
      },
    ],
  },
  {
    title: "التواصل والتقويم",
    apps: [
      {
        icon: MessageCircle,
        title: "واتساب أعمال",
        by: "Meta",
        text: "إشعارات الحجز والحملات ومحادثات العملاء من رقمك الرسمي.",
        href: ROUTES.whatsappInbox,
      },
      {
        icon: CalendarDays,
        title: "تقويم Google و Apple و Outlook",
        by: "ربط برابط",
        text: "تظهر حجوزاتك في تقويمك. الرابط في إعدادات الحجز.",
        href: ROUTES.bookingSettings,
      },
      {
        icon: CalendarDays,
        title: "تقويم Google بالاتجاهين",
        by: "Google",
        text: "ما تحجبه في تقويم Google يُحجب في مدار.",
      },
    ],
  },
  {
    title: "الدفع",
    apps: [
      {
        icon: CreditCard,
        title: "الدفع الإلكتروني (ميسر)",
        by: "Moyasar",
        text: "مدى وفيزا وماستركارد عند الحجز، إلى حسابك مباشرة.",
        href: ROUTES.bookingSettings,
      },
      {
        icon: CreditCard,
        title: "تابي وتمارا",
        by: "Tabby · Tamara",
        text: "تقسيط مشتريات عملائك.",
      },
    ],
  },
  {
    title: "الجهات الحكومية والمحاسبة",
    apps: [
      {
        icon: FileText,
        title: "الفاتورة الإلكترونية (المرحلة الثانية)",
        by: "هيئة الزكاة والضريبة والجمارك",
        text: "فواتير ضريبية تُرسل للهيئة تلقائيًا.",
        href: ROUTES.settingsZatca,
      },
      {
        icon: BookOpen,
        title: "قيود · أودو · دفترة",
        by: "برامج محاسبة خارجية",
        text: "مزامنة الفواتير مع برنامجك المحاسبي.",
      },
    ],
  },
  {
    title: "التسويق والإعلانات",
    apps: [
      {
        icon: Megaphone,
        title: "احجز مع مدار",
        by: "مدار",
        text: "دليل مدار العام الذي يجلب لك حجوزات جديدة.",
        href: ROUTES.bookingSettings,
      },
      {
        icon: Megaphone,
        title: "بكسلات الإعلانات وخرائط جوجل",
        by: "Meta · Snap · TikTok · Google",
        text: "تتبع إعلاناتك على صفحة حجزك، وربط ملف خرائط جوجل.",
      },
    ],
  },
  {
    title: "أجهزة الدخول",
    apps: [
      {
        icon: DoorOpen,
        title: "أجهزة البصمة والأقفال الذكية",
        by: "ZKTeco · TTLock",
        text: "فتح الباب للعميل تلقائيًا عند تأكيد حجزه.",
      },
    ],
  },
]

const POPULAR = ["فواتير", "واتساب", "تقويم", "دفع", "ولاء"]
const EVERYTHING = "الكل"
const AVAILABLE = "المتاحة الآن"

// The tiles floating around the page's title: what the store connects to, at a glance.
const FLOATING: Array<{ icon: LucideIcon; place: string; tint: string }> = [
  { icon: MessageCircle, place: "start-[6%] top-[14%]", tint: "text-emerald-600" },
  { icon: CalendarDays, place: "start-[17%] top-[9%]", tint: "text-blue-600" },
  { icon: Megaphone, place: "start-[11%] top-[44%]", tint: "text-rose-500" },
  { icon: Gift, place: "start-[7%] bottom-[12%]", tint: "text-amber-500" },
  { icon: Bot, place: "end-[6%] top-[14%]", tint: "text-violet-600" },
  { icon: CreditCard, place: "end-[11%] top-[42%]", tint: "text-sky-600" },
  { icon: FileText, place: "end-[7%] bottom-[12%]", tint: "text-indigo-600" },
  { icon: Calculator, place: "end-[17%] top-[9%]", tint: "text-fuchsia-600" },
]

function BookingAddons() {
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState(EVERYTHING)
  const all = BOOKING_APPS.flatMap((entry) =>
    entry.apps.map((app) => ({ ...app, group: entry.title }))
  )
  const needle = search.trim().toLowerCase()
  const shown = all.filter(
    (app) =>
      (group === EVERYTHING || (group === AVAILABLE ? Boolean(app.href) : app.group === group)) &&
      (!needle || `${app.title} ${app.text} ${app.by} ${app.group}`.toLowerCase().includes(needle))
  )
  const filters = [
    { title: EVERYTHING, count: all.length },
    { title: AVAILABLE, count: all.filter((app) => app.href).length },
    ...BOOKING_APPS.map((entry) => ({ title: entry.title, count: entry.apps.length })),
  ]

  return (
    <div dir="rtl" className="flex flex-col gap-6 pb-10">
      <section className="relative overflow-hidden rounded-[28px] border border-[#ede9fe] bg-[radial-gradient(circle_at_1px_1px,#ddd6fe_1px,transparent_0)] bg-[length:22px_22px] px-4 py-12 text-center sm:py-16">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/70 via-[#f5f3ff]/80 to-white/90" />
        {FLOATING.map((tile, index) => (
          <span
            key={index}
            className={`absolute hidden size-14 items-center justify-center rounded-2xl border border-[#ede9fe] bg-white shadow-[0_8px_24px_rgba(109,40,217,0.10)] lg:flex ${tile.place}`}
          >
            <tile.icon className={`size-7 ${tile.tint}`} />
          </span>
        ))}
        <div className="relative mx-auto max-w-2xl">
          <h1 className="text-[34px] leading-tight font-extrabold text-[#0b1738] sm:text-[52px]">
            متجر التطبيقات
          </h1>
          <p className="mt-3 text-[14px] leading-7 text-[#6b7b96] sm:text-[15px]">
            كل ما يأتي مع مدار للحجوزات وما يرتبط به من أدواتك، من مكان واحد.
          </p>
          <div className="relative mt-6">
            <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-[#98a2b3]" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ابحث باسم التطبيق أو بما تريد فعله… مثل: فواتير، واتساب، تقويم"
              aria-label="ابحث في متجر التطبيقات"
              className="h-14 w-full rounded-2xl border border-[#e1e7f0] bg-white ps-12 pe-4 text-[14px] text-[#0b1738] shadow-sm outline-none placeholder:text-[#a3b0c6] focus:border-[#6d28d9] focus:ring-2 focus:ring-[#6d28d9]/15"
            />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[12.5px]">
            <span className="text-[#6b7b96]">الأكثر بحثًا:</span>
            {POPULAR.map((word) => (
              <button
                key={word}
                type="button"
                onClick={() => setSearch(word)}
                className="h-9 rounded-full border border-[#e1e7f0] bg-white px-4 font-semibold text-[#3b4a66] transition hover:border-[#6d28d9] hover:text-[#6d28d9]"
              >
                {word}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section>
        <h2 className="text-[18px] font-extrabold text-[#0b1738]">
          كل التطبيقات{" "}
          <span className="text-[13px] font-semibold text-[#98a2b3]">({all.length})</span>
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {filters.map((filter) => (
            <button
              key={filter.title}
              type="button"
              aria-pressed={group === filter.title}
              onClick={() => setGroup(filter.title)}
              className={`flex h-11 items-center gap-3 rounded-2xl border px-4 text-[13px] font-bold transition ${
                group === filter.title
                  ? "border-[#0b1738] bg-white text-[#0b1738] shadow-[0_0_0_1px_#0b1738]"
                  : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
              }`}
            >
              {filter.title}
              <span className="rounded-full bg-[#f1f4f9] px-2 py-0.5 text-[11.5px] text-[#52607a] tabular-nums">
                {filter.count}
              </span>
            </button>
          ))}
        </div>
      </section>

      {shown.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-[#d6deeb] bg-white p-10 text-center text-[14px] text-[#6b7b96]">
          لا يوجد تطبيق بهذا الاسم. جرّب كلمة أخرى.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((app) => (
            <div
              key={app.title}
              className="flex flex-col rounded-[22px] border border-[#e4e9f2] bg-white p-5 transition hover:shadow-[0_8px_28px_rgba(11,23,56,0.07)]"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="flex size-16 items-center justify-center rounded-2xl border border-[#eef1f6] bg-[#fbfcfe] text-primary">
                  <app.icon className="size-8" />
                </span>
                {app.href ? (
                  <Link
                    href={app.href}
                    className="inline-flex h-9 items-center rounded-xl border border-[#e1e7f0] px-4 text-[12.5px] font-bold text-[#0b1738] transition hover:border-[#6d28d9] hover:text-[#6d28d9]"
                  >
                    فتح
                  </Link>
                ) : (
                  <span className="rounded-full bg-[#f1f4f9] px-3 py-1.5 text-[11.5px] font-bold text-[#667085]">
                    قريبًا
                  </span>
                )}
              </div>
              <p className="mt-4 text-[17px] font-extrabold text-[#0b1738]">{app.title}</p>
              <p className="mt-0.5 text-[12px] text-[#98a2b3]">
                {app.by} · {app.href ? "ضمن باقتك" : "غير متاح بعد"}
              </p>
              <p className="mt-2 text-[13px] leading-6 text-[#6b7b96]">{app.text}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
