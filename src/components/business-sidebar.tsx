"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import {
  Building2,
  CalendarCheck,
  Blocks,
  ChartNoAxesCombined,
  BookText,
  Cable,
  CreditCard,
  FileBarChart,
  FileSignature,
  FileText,
  Globe,
  HandCoins,
  Handshake,
  Kanban,
  LifeBuoy,
  Sparkles,
  UserRoundCheck,
  Landmark,
  LayoutDashboard,
  ListTree,
  Lock,
  Megaphone,
  MessageCircle,
  Zap,
  MessagesSquare,
  NotebookPen,
  Repeat,
  Scale,
  Search,
  Settings2,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Workflow,
  Wallet,
  Banknote,
  Gauge,
  List,
  Plus,
} from "lucide-react"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"
import { NavMain } from "@/components/nav-main"
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import {
  type ApplicationCategoryId,
  getActiveApplications,
  useEntitlementsState,
} from "@/features/applications"
import { usePermissions } from "@/features/authentication"
import { opensPart, partOfPage } from "@/features/business/services/plan-parts"
import { useTicketAlerts } from "@/features/business/services/ticket-alerts"
import { useWorkspace } from "@/features/workspace"

import { ScrollArea } from "./ui/scroll-area"

type BusinessSidebarProps = React.ComponentProps<typeof Sidebar> & {
  onHoverChange?: (value: boolean) => void
}

// Madar Business's own menu (see features/business use-business-shell): the money pages first,
// then the ad pages Madar already has, then where the data comes from.
export function BusinessSidebar({ onHoverChange, ...props }: BusinessSidebarProps) {
  const { can } = usePermissions()
  const { currentOrganization } = useWorkspace()
  const active = getActiveApplications(currentOrganization?.settings)
  // The new tickets, watched from every page: the count beside «التذاكر» and a note on arrival.
  const plan = useEntitlementsState()
  const newTickets = useTicketAlerts(
    plan.loaded && plan.entitlements?.businessSupport === true && can("campaigns:view")
  )
  // A page of a part the company has not bought shows with a lock and leads to the packages.
  const closed = (url: string) =>
    plan.loaded && plan.entitlements !== null && !opensPart(plan.entitlements, partOfPage(url))

  // The edition's look rides on <html>, so dialogs and menus drawn outside the page wear it too.
  React.useEffect(() => {
    document.documentElement.classList.add("madar-business")
    return () => document.documentElement.classList.remove("madar-business")
  }, [])

  // The browser tab carries Madar Business's own name and icon. Pages set the title as they
  // open, so it is put right each time it changes.
  React.useEffect(() => {
    const home = "Madar Business | مدار للأعمال"
    const rename = () => {
      const page = document.title
        .replace(home, "")
        .replace(/^MADAR\s*\|\s*Madar One$/, "")
        .replace(/\s*\|\s*(MADAR|Madar Business)\s*$/, "")
        .trim()
      const wanted = page ? `${page} | Madar Business` : home
      if (document.title !== wanted) document.title = wanted
    }
    rename()
    const watcher = new MutationObserver(rename)
    watcher.observe(document.head, { childList: true, subtree: true, characterData: true })

    // The tab's icon: Madar Business's ring in place of Madar One's.
    const icons = [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')]
    const before = icons.map((icon) => icon.href)
    for (const icon of icons) icon.href = ASSETS.businessMark
    return () => {
      watcher.disconnect()
      icons.forEach((icon, index) => (icon.href = before[index]))
    }
  }, [])

  const groups = [
    {
      label: "الأداء",
      items: [
        { title: "نظرة عامة", url: ROUTES.business, icon: <LayoutDashboard />, exact: true },
        { title: "أداء الحملات", url: ROUTES.businessCampaigns, icon: <Target /> },
        { title: "التحليل التفصيلي", url: ROUTES.businessAnalytics, icon: <ChartNoAxesCombined /> },
        { title: "التقارير", url: ROUTES.businessReports, icon: <FileBarChart /> },
      ],
    },
    {
      label: "خدمة العملاء",
      items: [
        {
          title: "التذاكر",
          url: ROUTES.businessTickets,
          icon: <LifeBuoy />,
          badge: newTickets,
        },
        { title: "المحادثات", url: ROUTES.businessInbox, icon: <MessagesSquare /> },
      ],
    },
    {
      label: "المبيعات",
      items: [
        { title: "العملاء المحتملون", url: ROUTES.businessLeads, icon: <Users /> },
        { title: "تحليل العملاء المحتملين", url: ROUTES.businessInsights, icon: <Sparkles /> },
        { title: "مسار المبيعات (SQL)", url: ROUTES.businessPipeline, icon: <Kanban /> },
        { title: "الصفقات", url: ROUTES.businessDeals, icon: <Handshake /> },
        { title: "العملاء", url: ROUTES.businessCustomers, icon: <Building2 /> },
        { title: "المهام والمواعيد", url: ROUTES.businessAgenda, icon: <CalendarCheck /> },
        { title: "فريق المبيعات", url: ROUTES.businessTeam, icon: <UserRoundCheck /> },
      ],
    },
    {
      label: "الأتمتة",
      items: [
        { title: "أتمتة المبيعات", url: ROUTES.businessAutomation, icon: <Zap /> },
        { title: "أتمتة التذاكر", url: ROUTES.businessAutomationTickets, icon: <LifeBuoy /> },
        { title: "مسارات المحادثة", url: ROUTES.businessChatFlows, icon: <Workflow /> },
      ],
    },
    {
      label: "الفوترة والمحاسبة",
      items: [
        { title: "الاشتراكات", url: ROUTES.businessSubscriptions, icon: <Repeat /> },
        { title: "المدفوعات", url: ROUTES.businessPayments, icon: <HandCoins /> },
        {
          title: "عروض الأسعار",
          url: ROUTES.quotations,
          icon: <FileSignature />,
          permission: "invoicing:view",
        },
        {
          title: "فواتير المبيعات",
          url: ROUTES.salesInvoices,
          icon: <FileText />,
          permission: "invoicing:view",
        },
        {
          title: "المحاسبة",
          url: ROUTES.accounting,
          icon: <Landmark />,
          permission: "accounting:view",
          items: [
            { title: "نظرة عامة", url: ROUTES.accounting, icon: <LayoutDashboard /> },
            { title: "قيود اليومية", url: ROUTES.accountingJournal, icon: <NotebookPen /> },
            { title: "دليل الحسابات", url: ROUTES.accountingAccounts, icon: <ListTree /> },
            { title: "ميزان المراجعة", url: ROUTES.accountingTrialBalance, icon: <Scale /> },
            { title: "قائمة الدخل", url: ROUTES.accountingIncomeStatement, icon: <TrendingUp /> },
            { title: "الميزانية العمومية", url: ROUTES.accountingBalanceSheet, icon: <Wallet /> },
            { title: "دفتر الأستاذ", url: ROUTES.accountingLedger, icon: <BookText /> },
            { title: "إعدادات المحاسبة", url: ROUTES.accountingSettings, icon: <Lock /> },
          ],
        },
        {
          title: "المصروفات",
          url: ROUTES.expenses,
          icon: <Banknote />,
          permission: "expenses:view",
          // Comes with Madar Business; a Madar One account opened here needs its own.
          application: "expenses",
          items: [
            { title: "نظرة عامة", url: ROUTES.expenses, icon: <Gauge /> },
            { title: "قائمة المصروفات", url: ROUTES.expensesList, icon: <List /> },
            { title: "المصروفات المتكررة", url: ROUTES.expensesRecurring, icon: <Repeat /> },
            { title: "إضافة مصروف", url: ROUTES.expensesAdd, icon: <Plus /> },
          ],
        },
      ],
    },
    {
      label: "الحملات",
      items: [
        { title: "إدارة الحملات", url: ROUTES.campaigns, icon: <Megaphone /> },
        { title: "حملات واتساب", url: ROUTES.businessWhatsApp, icon: <MessageCircle /> },
      ],
    },
    {
      label: "الموقع",
      items: [
        { title: "تحليلات الموقع", url: ROUTES.websiteAnalytics, icon: <Globe /> },
        { title: "الظهور في بحث جوجل", url: ROUTES.businessSearch, icon: <Search /> },
      ],
    },
    {
      label: "الربط",
      items: [
        { title: "مصادر البيانات", url: ROUTES.businessConnect, icon: <Cable /> },
        {
          title: "الحسابات المرتبطة",
          url: ROUTES.integrations,
          icon: <Blocks />,
          permission: "connections:view",
        },
      ],
    },
    {
      label: "الحساب",
      items: [
        { title: "الاشتراك والفوترة", url: ROUTES.accountBilling, icon: <CreditCard /> },
        {
          title: "فريق العمل",
          url: ROUTES.administration,
          icon: <ShieldCheck />,
          permission: "users:view",
        },
        { title: "الإعدادات", url: ROUTES.settings, icon: <Settings2 /> },
      ],
    },
  ]
    .map((group) => ({
      ...group,
      items: group.items
        .filter(
          (item) =>
            (!("permission" in item) || !item.permission || can(item.permission)) &&
            (!("application" in item) ||
              active.includes(item.application as ApplicationCategoryId) ||
              closed(item.url))
        )
        .map((item) =>
          closed(item.url)
            ? {
                title: item.title,
                // (Marked, so the packages page does not light every closed item as "here".)
                url: `${ROUTES.businessPlans}?locked=1`,
                exact: true,
                icon: <Lock className="text-muted-foreground" />,
              }
            : item
        ),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <div onMouseEnter={() => onHoverChange?.(true)} onMouseLeave={() => onHoverChange?.(false)}>
      <Sidebar
        side="right"
        collapsible="icon"
        {...props}
        className="border-none border-e border-e-sidebar-border"
      >
        <SidebarHeader className="border-b border-sidebar-border px-4 pt-5 pb-4" dir="rtl">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" asChild className="h-auto p-0 hover:bg-transparent">
                <Link href={ROUTES.business} className="flex items-center justify-center">
                  {/* The Madar logo in Madar Business's green; the ring alone when the menu is
                      narrowed to icons. */}
                  <Image
                    src={ASSETS.businessMark}
                    alt="مدار للأعمال"
                    width={270}
                    height={270}
                    className="hidden size-9 shrink-0 group-data-[collapsible=icon]:block"
                  />
                  <Image
                    src={ASSETS.businessLogoLight}
                    alt="مدار للأعمال MADAR BUSINESS"
                    width={778}
                    height={372}
                    priority
                    className="h-[72px] w-auto group-data-[collapsible=icon]:hidden"
                  />
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent className="overflow-hidden">
          <ScrollArea className="h-full">
            <div className="flex min-h-full flex-col gap-1 pb-3 pt-2" dir="rtl">
              {groups.map((group) => (
                <div key={group.label}>
                  <p className="px-5 pb-0.5 pt-3 text-[10.5px] font-bold tracking-wide text-sidebar-icon group-data-[collapsible=icon]:hidden">
                    {group.label}
                  </p>
                  <NavMain items={group.items} />
                </div>
              ))}
            </div>
          </ScrollArea>
        </SidebarContent>
      </Sidebar>
    </div>
  )
}
