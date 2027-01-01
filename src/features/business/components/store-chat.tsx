"use client"

import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  Bot,
  CalendarCheck,
  LifeBuoy,
  Loader2,
  MessagesSquare,
  PackageSearch,
  Truck,
  Workflow,
  Zap,
} from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { useEntitlementsState } from "@/features/applications"

import { StoreChatEdition } from "../services/chat-edition"
import { BusinessAssistantPage } from "./assistant-page"
import { BusinessAutomationPage } from "./automation-page"
import { BusinessChatFlowEditorPage, BusinessChatFlowsPage } from "./chat-flows-page"
import { BusinessInboxPage } from "./inbox-page"
import { BusinessTicketsPage } from "./tickets-page"

const POINTS = [
  {
    icon: Truck,
    title: "وين طلبي؟",
    text: "يرد بحالة طلب العميل من سلة وزد وشوبيفاي ورابط التتبع، ولا يعرض إلا طلباته هو.",
  },
  {
    icon: PackageSearch,
    title: "المنتجات والأسعار",
    text: "يجيب عن السعر والمتوفر في المخزون ويرسل رابط المنتج أو المتجر.",
  },
  {
    icon: CalendarCheck,
    title: "المواعيد",
    text: "لعملاء الحجوزات: المواعيد المتاحة لكل خدمة ورابط الحجز.",
  },
  {
    icon: LifeBuoy,
    title: "مكتب دعم كامل",
    text: "التذاكر وأتمتتها، وواتساب وماسنجر وإنستغرام في صفحة واحدة، والتحويل لموظف حين يلزم.",
  },
]

// The WhatsApp app's AI package: shown inside it (or an account that was Madar Business), or an
// invitation to it.
function StoreAiGate({ children }: { children: ReactNode }) {
  const plan = useEntitlementsState()
  if (!plan.loaded) {
    return (
      <p className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        جارٍ التحميل…
      </p>
    )
  }
  if (plan.entitlements?.businessAgent) {
    return (
      <StoreChatEdition>
        <div dir="rtl" className="biz-area mx-auto w-full max-w-[1440px] space-y-5 pb-8">
          {children}
        </div>
      </StoreChatEdition>
    )
  }
  return (
    <div
      dir="rtl"
      className="biz-area mx-auto flex w-full max-w-4xl flex-col items-center py-10 text-center"
    >
      <span className="flex size-16 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
        <Bot className="size-8" />
      </span>
      <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
        مساعد ذكي يرد على عملائك في واتساب
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-7 text-muted-foreground">
        باقة «الذكاء الاصطناعي» من تطبيق «مراسلة واتساب»: كل محادثات متجرك في مكان واحد، ومساعد يرد
        من طلبات العميل ومنتجاتك ومواعيده، مع مكتب دعم كامل بالتذاكر. فيها كل مزايا الباقة المتقدمة،
        و500 محادثة آلية كل شهر.
      </p>
      <AppButton size="lg" className="mt-6" asChild>
        <Link href={ROUTES.marketplaceDetails("whatsapp")}>عرض الباقة والاشتراك</Link>
      </AppButton>
      <div className="mt-10 grid w-full gap-3 text-start sm:grid-cols-2 lg:grid-cols-4">
        {POINTS.map((point) => (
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

export function StoreInboxPage() {
  return (
    <StoreAiGate>
      <BusinessInboxPage />
    </StoreAiGate>
  )
}

export function StoreAssistantPage() {
  return (
    <StoreAiGate>
      <BusinessAssistantPage />
    </StoreAiGate>
  )
}

export function StoreChatFlowsPage() {
  return (
    <StoreAiGate>
      <BusinessChatFlowsPage />
    </StoreAiGate>
  )
}

export function StoreChatFlowEditorPage({ id }: { id?: string }) {
  return (
    <StoreAiGate>
      <BusinessChatFlowEditorPage id={id} />
    </StoreAiGate>
  )
}

// صندوق الوارد: everything about the customers' conversations in one page -- the chats, the AI
// that answers them, the support tickets, the chat flows and the tickets' automation -- each a
// tab, so the menu holds one entry instead of five.
const INBOX_TABS = [
  { key: "chats", label: "المحادثات", icon: MessagesSquare },
  { key: "assistant", label: "المساعد الذكي", icon: Bot },
  { key: "tickets", label: "التذاكر", icon: LifeBuoy },
  { key: "flows", label: "مسارات المحادثة", icon: Workflow },
  { key: "automation", label: "أتمتة التذاكر", icon: Zap },
] as const

export function StoreInboxHub() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname() ?? ROUTES.whatsappInbox
  const active = INBOX_TABS.find((tab) => tab.key === params.get("tab"))?.key ?? "chats"
  return (
    <StoreAiGate>
      <div
        role="tablist"
        aria-label="صندوق الوارد"
        className="flex gap-1 overflow-x-auto rounded-2xl border border-border/70 bg-card p-1"
      >
        {INBOX_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active === tab.key}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition",
              active === tab.key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
            onClick={() => router.replace(`${pathname}?tab=${tab.key}`, { scroll: false })}
          >
            <tab.icon className="size-4" />
            {tab.label}
          </button>
        ))}
      </div>
      {active === "chats" ? <BusinessInboxPage /> : null}
      {active === "assistant" ? <BusinessAssistantPage /> : null}
      {active === "tickets" ? <BusinessTicketsPage /> : null}
      {active === "flows" ? <BusinessChatFlowsPage /> : null}
      {active === "automation" ? <BusinessAutomationPage scope="tickets" /> : null}
    </StoreAiGate>
  )
}
