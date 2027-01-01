"use client"

import Link from "next/link"
import {
  BadgePercent,
  Bot,
  ClipboardCheck,
  Gift,
  type LucideIcon,
  MapPinned,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Search,
  ShoppingCart,
  Sparkles,
  Ticket,
} from "lucide-react"

import { ROUTES } from "@/constants/routes"

// أدوات التسويق in Madar Booking: every tool that brings customers in or back, on one page.
// The ones that exist open their own page; the ones still to come say so.
interface Tool {
  icon: LucideIcon
  title: string
  text: string
  href?: string
}

const GROUPS: Array<{ title: string; tools: Tool[] }> = [
  {
    title: "زيادة الحجوزات",
    tools: [
      {
        icon: MessageCircle,
        title: "إشعارات واتساب",
        text: "تأكيد الحجز والتذكير بالموعد وطلب التقييم، تُرسل تلقائيًا.",
        href: ROUTES.bookingSettings,
      },
      {
        icon: BadgePercent,
        title: "العروض التلقائية",
        text: "خصم يطبَّق تلقائيًا على خدمات وأيام تختارها، بدون كود.",
        href: ROUTES.bookingPromotions,
      },
      {
        icon: Ticket,
        title: "الكوبونات وبطاقات الهدايا",
        text: "أكواد خصم لعملائك، وبطاقات هدايا تُرسل على واتساب.",
        href: ROUTES.bookingOffers,
      },
      {
        icon: ShoppingCart,
        title: "السلات المتروكة",
        text: "من بدأ الحجز ولم يدفع: ذكّره على واتساب برابط يكمل منه.",
        href: ROUTES.bookingAbandoned,
      },
      {
        icon: PhoneCall,
        title: "الهاتف الآلي",
        text: "اتصال آلي يؤكد حضور العميل قبل موعده.",
      },
    ],
  },
  {
    title: "جذب عملاء جدد",
    tools: [
      {
        icon: Sparkles,
        title: "احجز مع مدار",
        text: "أظهر نشاطك في دليل مدار العام ليحجز منك زوار جدد.",
        href: ROUTES.bookingSettings,
      },
      {
        icon: MapPinned,
        title: "ملف خرائط جوجل",
        text: "ربط فرعك بخرائط جوجل ومتابعة تقييماته.",
      },
      {
        icon: Search,
        title: "تحسين محركات البحث وبكسلات الإعلانات",
        text: "درجة ظهور صفحة حجزك في جوجل وما ينقصها، وبكسلات ميتا وسناب وتيك توك وجوجل.",
        href: ROUTES.bookingSeo,
      },
      {
        icon: Megaphone,
        title: "الإعلانات",
        text: "إطلاق إعلانات جوجل وميتا من داخل مدار.",
      },
    ],
  },
  {
    title: "التواصل مع العملاء",
    tools: [
      {
        icon: Megaphone,
        title: "حملات واتساب",
        text: "عروضك تصل عملاءك على واتساب من رقمك الرسمي.",
        href: ROUTES.whatsappCampaigns,
      },
      {
        icon: Bot,
        title: "المساعد الذكي في المحادثات",
        text: "يرد على رسائل عملائك تلقائيًا ويحوّلها لفريقك متى لزم.",
        href: `${ROUTES.whatsappInbox}?tab=assistant`,
      },
    ],
  },
  {
    title: "ولاء العملاء",
    tools: [
      {
        icon: Gift,
        title: "برنامج الولاء",
        text: "نقاط ومكافآت تشجع عميلك على تكرار الزيارة.",
        href: ROUTES.loyalty,
      },
      {
        icon: ClipboardCheck,
        title: "تقييمات العملاء",
        text: "تقييم بعد كل زيارة يظهر في صفحة حجزك.",
        href: ROUTES.bookingReviews,
      },
    ],
  },
]

export default function Page() {
  return (
    <div dir="rtl" className="flex flex-col gap-6 pb-10">
      <header>
        <h1 className="text-[22px] leading-8 font-extrabold text-[#0b1738]">أدوات التسويق</h1>
        <p className="mt-0.5 text-[13px] text-[#6b7b96]">
          كل ما يجلب لك عملاء جددًا ويعيد عملاءك الحاليين، في صفحة واحدة.
        </p>
      </header>
      {GROUPS.map((group) => (
        <section key={group.title}>
          <h2 className="mb-2 text-[14px] font-extrabold text-[#344054]">{group.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.tools.map((tool) => {
              const body = (
                <>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-[#f5f3ff] text-[#6d28d9]">
                    <tool.icon className="size-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-[14px] font-extrabold text-[#0b1738]">
                      {tool.title}
                      {tool.href ? null : (
                        <span className="rounded-full bg-[#f1f4f9] px-2 py-0.5 text-[10.5px] font-bold text-[#667085]">
                          قريبًا
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[12.5px] leading-6 text-[#6b7b96]">
                      {tool.text}
                    </span>
                  </span>
                </>
              )
              const shape =
                "flex items-start gap-3 rounded-[16px] border border-[#e4e9f2] bg-white p-4 text-start"
              return tool.href ? (
                <Link
                  key={tool.title}
                  href={tool.href}
                  className={`${shape} transition hover:border-[#6d28d9] hover:bg-[#faf8ff]`}
                >
                  {body}
                </Link>
              ) : (
                <div key={tool.title} className={`${shape} opacity-70`}>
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
