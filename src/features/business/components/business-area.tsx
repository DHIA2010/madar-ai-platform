"use client"

import { type ReactNode, useEffect, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { BadgeCheck, LineChart, LockKeyhole, Target, Users } from "lucide-react"
import { toast } from "sonner"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import {
  getActiveApplications,
  isTrialAvailable,
  useEntitlementsState,
} from "@/features/applications"
import { useWorkspace } from "@/features/workspace"

import { useBusinessShell } from "@/hooks/use-business-shell"

// The pages that are beyond the CRM: in the packages from الاحترافية up.
const PRO_PAGES = [
  ROUTES.businessCampaigns,
  ROUTES.businessAnalytics,
  ROUTES.businessSearch,
  ROUTES.businessInbox,
  ROUTES.businessAutomation,
  ROUTES.businessWhatsApp,
  ROUTES.businessInsights,
  ROUTES.businessTickets,
]

// Wraps every Madar Business page. Only a Madar Business organization sees it; one that has not
// started the Ad Campaigns app it runs on is shown the way in.
export function BusinessArea({ children }: { children: ReactNode }) {
  const { currentOrganization, startApplicationTrial } = useWorkspace()
  const { edition, loaded } = useBusinessShell()
  const router = useRouter()
  const [starting, setStarting] = useState(false)
  const pathname = usePathname() ?? ""
  const plan = useEntitlementsState()

  // Madar Business is not part of Madar One: an organization of that product goes back to it.
  const outsider = loaded && !edition
  useEffect(() => {
    if (outsider) router.replace(ROUTES.dashboard)
  }, [outsider, router])

  if (!currentOrganization || outsider) return null
  const settings = currentOrganization.settings
  const ready = getActiveApplications(settings).includes("advertising")
  // Locked only once the package is known, and known not to include the page. Until it is
  // known such a page draws nothing: it would ask the server for what may be closed.
  const beyond = PRO_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))
  const locked =
    ready &&
    beyond &&
    plan.loaded &&
    plan.entitlements !== null &&
    plan.entitlements.businessPro !== true
  if (ready && beyond && !plan.loaded) return null
  if (locked) {
    return (
      <div
        dir="rtl"
        className="biz-area mx-auto flex w-full max-w-2xl flex-col items-center py-16 text-center"
      >
        <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <LockKeyhole className="size-7" />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-foreground">
          هذه الصفحة ضمن باقة «الاحترافية»
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-7 text-muted-foreground">
          باقتكم الحالية تشمل إدارة العملاء والصفقات. أداء الحملات الإعلانية، حملات واتساب،
          المحادثات والتذاكر والأتمتة تأتي مع باقة «الاحترافية» وما فوقها.
        </p>
        <AppButton size="lg" className="mt-6" asChild>
          <Link href={ROUTES.businessPlans}>عرض الباقات</Link>
        </AppButton>
      </div>
    )
  }
  if (ready) {
    return (
      <div dir="rtl" className="biz-area mx-auto w-full max-w-[1440px] space-y-5 pb-8">
        {children}
      </div>
    )
  }

  const canTry = isTrialAvailable("advertising", settings)
  async function start() {
    if (!currentOrganization) return
    setStarting(true)
    try {
      await startApplicationTrial(currentOrganization.id, "advertising")
      toast.success("بدأت تجربتك المجانية")
    } catch {
      toast.error("تعذّر بدء التجربة. حاول مرة أخرى.")
    } finally {
      setStarting(false)
    }
  }

  return (
    <div
      dir="rtl"
      className="biz-area mx-auto flex w-full max-w-4xl flex-col items-center py-10 text-center"
    >
      <Image
        src={ASSETS.businessLogo}
        alt="مدار للأعمال MADAR BUSINESS"
        width={778}
        height={372}
        className="h-24 w-auto"
      />
      <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-foreground md:text-4xl">
        اعرف أي إعلان جاب لك صفقات فعلًا
      </h1>
      <p className="mt-3 max-w-2xl text-base leading-8 text-muted-foreground">
        مدار للأعمال يربط إنفاقك على جوجل وميتا وسناب شات وتيك توك بالعملاء المحتملين والصفقات
        والفواتير في نظام إدارة عملائك، فترى تكلفة كل عميل وكل صفقة والعائد الحقيقي لكل حملة.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        {canTry ? (
          <AppButton size="lg" onClick={start} loading={starting}>
            ابدأ تجربتك المجانية لمدة 14 يومًا
          </AppButton>
        ) : (
          <AppButton size="lg" asChild>
            <Link href={ROUTES.businessPlans}>فعّل الاشتراك</Link>
          </AppButton>
        )}
      </div>
      <div className="mt-10 grid w-full gap-3 text-start sm:grid-cols-2 lg:grid-cols-4">
        {[
          { icon: Target, title: "إنفاقك في مكان واحد", text: "كل منصات الإعلان في لوحة واحدة." },
          { icon: Users, title: "كل عميل ومصدره", text: "الحملة والإعلان اللذان جاءا به." },
          { icon: BadgeCheck, title: "من النقرة إلى الفاتورة", text: "صفقات وإيراد كل حملة." },
          { icon: LineChart, title: "قرارات بالأرقام", text: "أوقف ما يخسر وزد ما يربح." },
        ].map((point) => (
          <div key={point.title} className="rounded-2xl border border-border/70 bg-card p-4">
            <point.icon className="size-5 text-primary" />
            <p className="mt-3 text-sm font-bold text-foreground">{point.title}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{point.text}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
