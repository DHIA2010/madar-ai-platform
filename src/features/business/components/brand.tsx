"use client"

import { type ReactNode, useEffect } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import {
  BellRing,
  Boxes,
  CalendarCheck,
  ChartNoAxesCombined,
  Gift,
  Globe,
  Handshake,
  ScanBarcode,
  ShieldCheck,
  Target,
  Users,
  WalletCards,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"

import { useBusinessDoor } from "../hooks/use-business-door"

import { useBusinessShell } from "@/hooks/use-business-shell"
import { PORTAL_PRODUCT, type PortalProduct, portalProductOf } from "@/hooks/use-portal"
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
  // A portal's own door (Madar Booking, Madar POS): Madar's own mark with the portal's name
  // beside it, in its colour when it has one.
  const product = portalProductOf(usePortalDoor())
  const look = product?.lookClassName ?? null
  useEffect(() => {
    if (!look) return
    document.documentElement.classList.add(look)
    return () => document.documentElement.classList.remove(look)
  }, [look])
  // Madar Business's colours ride on <html> (the same switch its menu uses inside the app).
  useEffect(() => {
    if (!business) return
    document.documentElement.classList.add("madar-business")
    return () => document.documentElement.classList.remove("madar-business")
  }, [business])
  if (product) {
    return (
      <span className="inline-flex items-center gap-2.5" dir="rtl">
        <Image
          src={ASSETS.logo}
          alt={product.alt}
          width={778}
          height={325}
          priority
          className={className}
        />
        <span
          className={cn(
            "rounded-full px-3 py-1 text-[13px] font-extrabold text-white",
            look ? "bg-[#6d28d9]" : "bg-blue-600"
          )}
        >
          {product.badge}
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
export function BrandSwitch({ children, business }: { children: ReactNode; business: ReactNode }) {
  const businessDoor = useBusinessDoor()
  // A portal's own door (hooks/use-portal-door): its own brand side, nothing of Madar One's.
  const door = usePortalDoor()
  if (door !== "one") return <PortalAuthPanel portal={door} />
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

const POS_POINTS = [
  {
    icon: ScanBarcode,
    title: "كاشير سريع ومعتمد من هيئة الزكاة",
    text: "فواتير إلكترونية معتمدة، باركود ودفع متعدد، ويعمل حتى بدون إنترنت.",
  },
  {
    icon: Boxes,
    title: "مخزون كل فرع تحت يدك",
    text: "المنتجات والموردون والمشتريات والتحويل بين الفروع والجرد في مكان واحد.",
  },
  {
    icon: Gift,
    title: "ولاء وعروض تزيد مبيعاتك",
    text: "نقاط ومكافآت لعملائك، وخصومات تلقائية يطبّقها الكاشير بنفسه.",
  },
  {
    icon: ChartNoAxesCombined,
    title: "محاسبة وتقارير جاهزة",
    text: "قيود فواتيرك تُسجَّل تلقائيًا، مع المصروفات وصافي الدخل وإقرار الضريبة.",
  },
]

// What each portal's brand side says, in its colour (the classes are written whole: Tailwind
// reads them from the source).
const PORTAL_PANEL: Record<
  PortalProduct,
  {
    points: typeof BOOKING_POINTS
    heading: string
    highlight: string
    description: string
    background: string
    glow: string
    badge: string
    accent: string
    iconBox: string
  }
> = {
  booking: {
    points: BOOKING_POINTS,
    heading: "مواعيدك كلها",
    highlight: "تحت نظرك",
    description:
      "مدار للحجوزات نظام سحابي بالعربي للصالونات والعيادات والمراكز وكل نشاط يعمل بالمواعيد: من الحجز إلى التذكير إلى الفاتورة.",
    background: "bg-[#150a33]",
    glow: "bg-violet-500/25",
    badge: "bg-violet-500",
    accent: "text-violet-300",
    iconBox: "border-violet-300/20 bg-violet-300/10 text-violet-200",
  },
  pos: {
    points: POS_POINTS,
    heading: "مبيعاتك ومخزونك",
    highlight: "في نظام واحد",
    description:
      "مدار لنقاط البيع نظام كاشير سحابي بالعربي للمتاجر والمطاعم والمقاهي: من البيع والفاتورة إلى المخزون والمحاسبة والتقارير.",
    background: "bg-[#07142e]",
    glow: "bg-blue-500/25",
    badge: "bg-blue-600",
    accent: "text-sky-300",
    iconBox: "border-sky-300/20 bg-sky-300/10 text-sky-200",
  },
}

// The brand side of the sign-in and sign-up pages for a portal of its own (Madar Booking,
// Madar POS).
export function PortalAuthPanel({
  portal,
  className,
}: {
  portal: PortalProduct
  className?: string
}) {
  const look = PORTAL_PANEL[portal]
  return (
    <div
      dir="rtl"
      lang="ar"
      className={cn(
        "relative hidden overflow-hidden text-slate-200 lg:flex",
        look.background,
        className
      )}
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 mx-auto h-[420px] max-w-3xl rounded-full blur-[130px]",
          look.glow
        )}
      />
      <div className="relative mx-auto flex w-full max-w-[36rem] flex-col justify-center gap-10 px-10 py-12 xl:px-12">
        <p className="flex items-center gap-3 self-start text-2xl font-black text-white">
          مدار
          <span className={cn("rounded-full px-3.5 py-1 text-base font-extrabold", look.badge)}>
            {PORTAL_PRODUCT[portal].badge}
          </span>
        </p>
        <div className="space-y-4">
          <h2 className="text-[34px] font-bold leading-[1.3] tracking-tight text-white xl:text-[38px]">
            {look.heading} <span className={look.accent}>{look.highlight}</span>
          </h2>
          <p className="max-w-lg text-base leading-relaxed text-slate-300">{look.description}</p>
        </div>
        <ul className="space-y-5">
          {look.points.map((point) => (
            <li key={point.title} className="flex items-start gap-3.5">
              <span
                className={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-xl border",
                  look.iconBox
                )}
              >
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
          <ShieldCheck className={cn("size-4", look.accent)} />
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
