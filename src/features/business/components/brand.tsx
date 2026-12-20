"use client"

import { type ReactNode, useEffect } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { ChartNoAxesCombined, Handshake, ShieldCheck, Target, Users } from "lucide-react"

import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"

import { useBusinessDoor } from "../hooks/use-business-door"

import { useBusinessShell } from "@/hooks/use-business-shell"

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
  // Madar Business's colours ride on <html> (the same switch its menu uses inside the app).
  useEffect(() => {
    if (!business) return
    document.documentElement.classList.add("madar-business")
    return () => document.documentElement.classList.remove("madar-business")
  }, [business])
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
  return useBusinessDoor() ? business : children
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
    text: "سرعة الرد ونسبة الإغلاق وأسباب الخسارة لكل مندوب.",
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
