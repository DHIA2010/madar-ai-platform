"use client"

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
  Puzzle,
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

function BookingAddons() {
  return (
    <div dir="rtl" className="flex flex-col gap-6 pb-10">
      <header>
        <h1 className="flex items-center gap-2 text-[22px] leading-8 font-extrabold text-[#0b1738]">
          <Puzzle className="size-5 text-primary" />
          متجر التطبيقات
        </h1>
        <p className="mt-0.5 text-[13px] text-[#6b7b96]">
          كل ما يأتي مع مدار للحجوزات وما يرتبط به، من مكان واحد.
        </p>
      </header>
      {BOOKING_APPS.map((group) => (
        <section key={group.title}>
          <h2 className="mb-2 text-[14px] font-extrabold text-[#344054]">{group.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.apps.map((app) => {
              const body = (
                <>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-primary/10 text-primary">
                    <app.icon className="size-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-[14px] font-extrabold text-[#0b1738]">
                      {app.title}
                      <span
                        className={
                          app.href
                            ? "rounded-full bg-[#e7f8ee] px-2 py-0.5 text-[10.5px] font-bold text-[#137a41]"
                            : "rounded-full bg-[#f1f4f9] px-2 py-0.5 text-[10.5px] font-bold text-[#667085]"
                        }
                      >
                        {app.href ? "متاح" : "قريبًا"}
                      </span>
                    </span>
                    <span className="block text-[11.5px] text-[#98a2b3]">{app.by}</span>
                    <span className="mt-0.5 block text-[12.5px] leading-6 text-[#6b7b96]">
                      {app.text}
                    </span>
                  </span>
                </>
              )
              const shape =
                "flex items-start gap-3 rounded-[16px] border border-[#e4e9f2] bg-white p-4 text-start"
              return app.href ? (
                <Link
                  key={app.title}
                  href={app.href}
                  className={`${shape} transition hover:border-primary hover:bg-primary/5`}
                >
                  {body}
                </Link>
              ) : (
                <div key={app.title} className={`${shape} opacity-70`}>
                  {body}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
