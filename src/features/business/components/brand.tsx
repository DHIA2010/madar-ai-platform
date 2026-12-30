"use client"

import { type ReactNode, useEffect } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import {
  BellRing,
  CalendarCheck,
  ChartNoAxesCombined,
  Globe,
  Handshake,
  ShieldCheck,
  Target,
  Users,
  WalletCards,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"

import { useBusinessDoor } from "../hooks/use-business-door"

import { useBusinessShell } from "@/hooks/use-business-shell"
import { usePortalDoor } from "@/hooks/use-portal-door"

// Madar Business has no apps page: it is one product, subscribed to from its billing page.
// Wraps a Madar One page so that Madar Business is sent to `to` instead of seeing it.
export function NotInBusiness({ children, to }: { children: ReactNode; to: string }) {
  const { active } = useBusinessShell()
  const router = useRouter()
  useEffect(() => {
    if (active) router.replace(to)
  }, [active, router, to])
  return active ? null : children
}

// The logo on the pages before sign-in: Madar Business's for its own visitors.
export function BrandLogo({ className }: { className?: string }) {
  const business = useBusinessDoor()
  // Madar Booking's door: Madar's own mark with the portal's name beside it, in its colour.
  const booking = usePortalDoor() === "booking"
  useEffect(() => {
    if (!booking) return
    document.documentElement.classList.add("madar-booking")
    return () => document.documentElement.classList.remove("madar-booking")
  }, [booking])
  // Madar Business's colours ride on <html> (the same switch its menu uses inside the app).
  useEffect(() => {
    if (!business) return
    document.documentElement.classList.add("madar-business")
    return () => document.documentElement.classList.remove("madar-business")
  }, [business])
  if (booking) {
    return (
      <span className="inline-flex items-center gap-2.5" dir="rtl">
        <Image
          src={ASSETS.logo}
          alt="مدار للحجوزات Madar Booking"
          width={778}
          height={325}
          priority
          className={className}
        />
        <span className="rounded-full bg-[#6d28d9] px-3 py-1 text-[13px] font-extrabold text-white">
          للحجوزات
        </span>
      </span>
    )
  }
  return business ? (
    <Image
      src={ASSETS.businessLogo}
      alt="مدار للأعمال Madar Business"
      width={778}
      height={372}
      priority
      className={className}
    />
  ) : (
    <Image
      src={ASSETS.logo}
      alt="مدار MADAR"
      width={778}
      height={325}
      priority
      className={className}
    />
  )
}

// Whatever only Madar One's visitors should see (its own side panel, the Google button that
// opens a Madar One account): Madar Business's visitors get `business` instead.
export function BrandSwitch({
  children,
  business,
  booking,
}: {
  children: ReactNode
  business: ReactNode
  // Madar Booking's own (its door: hooks/use-portal-door). Without it, its visitors get nothing
  // of Madar One's here.
  booking?: ReactNode
}) {
  const businessDoor = useBusinessDoor()
  const door = usePortalDoor()
  if (door === "booking") return booking ?? null
  return businessDoor ? business : children
}

const BOOKING_POINTS = [
  {
    icon: Globe,
    title: "صفحة حجز باسم نشاطك",
    text: "عملاؤك يحجزون ويدفعون من رابطك في أي وقت، دون اتصال أو انتظار.",
  },
  {
    icon: CalendarCheck,
    title: "تقويم لكل موظف بلا تعارض",
    text: "مواعيد الموظفين والغرف والمعدات في تقويم واحد، وقائمة انتظار تملأ الفراغات.",
  },
  {
    icon: BellRing,
    title: "تأكيد وتذكير على واتساب",
    text: "رسالة عند الحجز وتذكير قبل الموعد، فيقلّ من يحجز ولا يحضر.",
  },
  {
    icon: WalletCards,
    title: "باقات وعضويات وبطاقات هدايا",
    text: "بِع الزيارات مقدمًا، وامنح عملاءك نقاط الولاء، والفاتورة الضريبية تصدر تلقائيًا.",
  },
]

// The brand side of the sign-in and sign-up pages for Madar Booking.
export function BookingAuthPanel({ className }: { className?: string }) {
  return (
    <div
      dir="rtl"
      lang="ar"
      className={cn(
        "relative hidden overflow-hidden bg-[#150a33] text-slate-200 lg:flex",
        className
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[420px] max-w-3xl rounded-full bg-violet-500/25 blur-[130px]"
      />
      <div className="relative mx-auto flex w-full max-w-[36rem] flex-col justify-center gap-10 px-10 py-12 xl:px-12">
        <p className="flex items-center gap-3 self-start text-2xl font-black text-white">
          مدار
          <span className="rounded-full bg-violet-500 px-3.5 py-1 text-base font-extrabold">
            للحجوزات
          </span>
        </p>
        <div className="space-y-4">
          <h2 className="text-[34px] font-bold leading-[1.3] tracking-tight text-white xl:text-[38px]">
            مواعيدك كلها <span className="text-violet-300">تحت نظرك</span>
          </h2>
          <p className="max-w-lg text-base leading-relaxed text-slate-300">
            مدار للحجوزات نظام سحابي بالعربي للصالونات والعيادات والمراكز وكل نشاط يعمل بالمواعيد:
            من الحجز إلى التذكير إلى الفاتورة.
          </p>
        </div>
        <ul className="space-y-5">
          {BOOKING_POINTS.map((point) => (
            <li key={point.title} className="flex items-start gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-violet-300/20 bg-violet-300/10 text-violet-200">
                <point.icon className="size-5" />
              </span>
              <div>
                <p className="text-[15px] font-bold text-white">{point.title}</p>
                <p className="text-sm leading-relaxed text-slate-300">{point.text}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 border-t border-white/10 pt-6 text-sm text-slate-300">
          <ShieldCheck className="size-4 text-violet-300" />
          بياناتك محفوظة ومشفّرة، ولا يراها غير فريقك.
        </p>
      </div>
    </div>
  )
}

const POINTS = [
  {
    icon: Target,
    title: "أداء كل حملة حتى الصفقة",
    text: "الإنفاق والعملاء المحتملون والصفقات والإيراد لكل منصة وحملة وإعلان.",
  },
  {
    icon: Users,
    title: "عملاؤك المحتملون في مكان واحد",
    text: "من موقعك ونماذج الإعلانات وملفاتك، مع الحملة التي جاءت بكل عميل.",
  },
  {
    icon: Handshake,
    title: "فريق مبيعات تحت المتابعة",
    text: "سرعة الرد ونسبة الإغلاق وأسباب الخسارة لكل موظف.",
  },
  {
    icon: ChartNoAxesCombined,
    title: "تكلفة كل مرحلة",
    text: "تكلفة العميل المحتمل والمؤهل والصفقة الرابحة، يوماً بيوم.",
  },
]

// The brand side of the sign-in and sign-up pages for Madar Business.
export function BusinessAuthPanel({ className }: { className?: string }) {
  return (
    <div
      dir="rtl"
      lang="ar"
      className={cn(
        "relative hidden overflow-hidden bg-[#070b12] text-slate-200 lg:flex",
        className
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[420px] max-w-3xl rounded-full bg-emerald-500/15 blur-[130px]"
      />
      <div className="relative mx-auto flex w-full max-w-[36rem] flex-col justify-center gap-10 px-10 py-12 xl:px-12">
        <Image
          src={ASSETS.businessLogoLight}
          alt="مدار للأعمال Madar Business"
          width={778}
          height={372}
          className="h-16 w-auto self-start"
        />
        <div className="space-y-4">
          <h2 className="text-[34px] font-bold leading-[1.3] tracking-tight text-white xl:text-[38px]">
            اعرف أي إعلان <span className="text-emerald-400">يجلب لك الصفقات</span>
          </h2>
          <p className="max-w-lg text-base leading-relaxed text-slate-400">
            مدار للأعمال يربط منصاتك الإعلانية بعملائك المحتملين وصفقاتك وفواتيرك، لتعرف أين يذهب
            إنفاقك وماذا يعود منه.
          </p>
        </div>
        <ul className="space-y-5">
          {POINTS.map((point) => (
            <li key={point.title} className="flex items-start gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
                <point.icon className="size-5" />
              </span>
              <div>
                <p className="text-[15px] font-bold text-white">{point.title}</p>
                <p className="text-sm leading-relaxed text-slate-400">{point.text}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 border-t border-white/10 pt-6 text-sm text-slate-400">
          <ShieldCheck className="size-4 text-emerald-400" />
          بياناتك محفوظة ومشفّرة، ولا يراها غير فريقك.
        </p>
      </div>
    </div>
  )
}
