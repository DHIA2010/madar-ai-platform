"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"
import { localeDirection, type Locale } from "@/i18n/locales"
import { NavMain } from "@/components/nav-main"
import { cn } from "@/lib/utils"
import { PORTAL_HOME, portalProductOf, usePortal } from "@/hooks/use-portal"
import { SettingsHelpCard } from "@/components/settings-help-card"
import {
  applicationsFromEntitlements,
  getActiveApplications,
  type ApplicationCategoryId,
  useEntitlements,
  useEntitlementsState,
} from "@/features/applications"
import { usePermissions } from "@/features/authentication"
import { useOrderAlerts } from "@/features/menu"
import { useWorkspace } from "@/features/workspace"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import {
  ArrowLeftRight,
  BadgePercent,
  BarChart3,
  Bike,
  Blocks,
  BookOpenCheck,
  BookText,
  Bot,
  Building2,
  Cable,
  Calculator,
  CalendarCheck,
  CalendarDays,
  CarFront,
  ChartNoAxesCombined,
  CircleUserRound,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  DoorOpen,
  FileBarChart,
  FileSignature,
  FileText,
  Gauge,
  Gift,
  Globe,
  Grid2x2,
  HandCoins,
  Handshake,
  House,
  Kanban,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  List,
  ListChecks,
  ListTree,
  Lock,
  Megaphone,
  MessagesSquare,
  NotebookPen,
  Package,
  PackageSearch,
  Palette,
  Puzzle,
  QrCode,
  Radio,
  ReceiptText,
  Repeat,
  RotateCcw,
  Scale,
  ScanBarcode,
  Search,
  SendIcon,
  Settings,
  Settings2,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Star,
  Tags,
  Target,
  Ticket,
  TrendingUp,
  Truck,
  Tv,
  UserRoundCheck,
  Users,
  UtensilsCrossed,
  Wallet,
  Warehouse,
  WashingMachine,
  Workflow,
  Wrench,
  Zap,
} from "lucide-react"
import { useTicketAlerts } from "@/features/business/services/ticket-alerts"
import { ScrollArea } from "./ui/scroll-area"
import { useDeliveryOrderAlerts } from "@/features/delivery"
import { usePlugins } from "@/features/plugins"

// This is the sidebar component used in the app layout.
type AppSidebarProps = React.ComponentProps<typeof Sidebar> & {
  onHoverChange?: (value: boolean) => void
}

// Home/Reports/AI/Integrations/Administration/Settings aren't owned by any one application, but
// they're not core-platform-always-on either -- a brand-new organization with nothing activated
// sees ONLY "التطبيقات" in the sidebar (the page that lets it activate its first application);
// these six reappear together the moment any single application goes active.
const ANY_APPLICATION: ApplicationCategoryId[] = [
  "advertising",
  "ecommerce",
  "pos",
  "madarApps",
  "procurement",
  "expenses",
  "invoicing",
  "accounting",
  "booking",
  "loyalty",
  "menu",
  // An account with only one of these still needs reports, its team and its settings (the
  // WhatsApp number is connected from the settings).
  "whatsapp",
  "crm",
]

// The sidebar component used in the app layout. It receives an `onHoverChange` prop to notify the parent layout when the sidebar is hovered or not.
export function AppSidebar({ onHoverChange, ...props }: AppSidebarProps) {
  const locale = useLocale() as Locale
  const dir = localeDirection(locale)
  const t = useTranslations("sidebar.nav")
  const { can } = usePermissions()
  const { currentOrganization } = useWorkspace()
  // The portal this account is in (hooks/use-portal): Madar Booking has its own menu.
  const { portal } = usePortal()

  // Which applications (see src/features/applications) this organization has activated -- a
  // brand-new org has none active, so only "التطبيقات" (the one item with no `applications` gate
  // at all) shows until something is activated from /marketplace. Shared with HomeTabs.tsx's own
  // tab-filtering rather than each re-deriving this independently.
  // Plus the apps a plan brings along (POS نمو / احترافي: suppliers, purchases, expenses, custom
  // reports) -- see the backend's subscriptions/entitlements.ts.
  const entitlements = useEntitlements()
  const activeApplications = [
    ...getActiveApplications(currentOrganization?.settings),
    ...applicationsFromEntitlements(entitlements),
  ]
  // The sector plugins switched on (they come with the cashier app).
  // New menu orders and calling tables, watched from every page (with their sound), so the
  // staff see the count beside "Orders" wherever they are.
  const menuAlerts = useOrderAlerts(activeApplications.includes("menu") && can("menu:view"))
  const menuWaiting = menuAlerts.orders + menuAlerts.calls
  const enabledPlugins = usePlugins(activeApplications.includes("pos"))
  // New online orders (the delivery add-on), watched from every page with their sound.
  const deliveryAlerts = useDeliveryOrderAlerts(
    activeApplications.includes("pos") &&
      can("pos:view") &&
      (enabledPlugins ?? []).some((plugin) => plugin.id === "delivery" && plugin.enabled)
  )

  // New support tickets, watched from every page: the count beside «التذاكر» and a note on
  // arrival (with the WhatsApp app's AI package, which brings the support desk).
  const plan = useEntitlementsState()
  const newTickets = useTicketAlerts(
    plan.loaded && plan.entitlements?.businessSupport === true && can("customers:view")
  )

  const navMain = [
    {
      title: t("home"),
      url: ROUTES.dashboard,
      icon: <House className="text-blue-500" />,
      isActive: true,
      permission: "dashboard:view",
      // Home's tabs (HomeTabs.tsx) are all pos/advertising/ecommerce analytics -- an org with only
      // procurement/expenses/ai/etc. would just be redirected to the marketplace from there.
      applications: ["pos", "advertising", "ecommerce"],
    },
    // No permission key and no `applications` gate: unlike every other item here, this is the ONE
    // item that must always be reachable, since it's the page a brand-new organization (with
    // nothing activated yet) uses to activate its first application.
    {
      title: t("applications"),
      url: ROUTES.marketplace,
      icon: <Blocks className="text-violet-500" />,
    },
    {
      title: t("liveVisitors"),
      url: ROUTES.liveVisitors,
      icon: <Radio className="text-rose-500" />,
      // Same permission the underlying GET /v1/tracking/live-dashboard enforces -- hiding the
      // nav entry from someone the API would reject anyway.
      permission: "liveVisitors:view",
      applications: ["ecommerce"],
    },
    // What Google Analytics says about the site: visits, pages, sources. Open to the same apps
    // that can connect Google Analytics.
    {
      title: t("websiteAnalytics"),
      url: ROUTES.websiteAnalytics,
      icon: <Globe className="text-amber-500" />,
      permission: "dashboard:view",
      applications: ["ecommerce", "advertising"],
    },
    {
      title: t("channels"),
      url: "/channels",
      icon: <Tv className="text-cyan-500" />,
      permission: "campaigns:view",
      applications: ["advertising"],
    },
    {
      title: t("campaigns"),
      url: "/campaigns",
      icon: <SendIcon className="text-indigo-500" />,
      permission: "campaigns:view",
      applications: ["advertising"],
      items: [
        { title: t("campaignsManage"), url: ROUTES.campaigns, icon: <SendIcon /> },
        // The ad spend set against the leads and deals it brought (the CRM's numbers).
        { title: t("campaignsLeads"), url: ROUTES.businessCampaigns, icon: <Target /> },
        {
          title: t("campaignsAnalysis"),
          url: ROUTES.businessAnalytics,
          icon: <ChartNoAxesCombined />,
        },
        { title: t("googleSearch"), url: ROUTES.businessSearch, icon: <Search /> },
      ],
    },
    // "Link Builder" (ROUTES.campaignLinks) intentionally hidden from the nav: Zid/Salla orders
    // now carry their own marketing-source attribution, so manually building UTM links in Madar
    // is no longer the primary flow. The page, its API routes, and existing campaign_links rows
    // all stay fully live -- only this discoverable entry point is removed.
    {
      title: t("stores"),
      url: "/stores",
      icon: <ShoppingBag className="text-amber-500" />,
      permission: "stores:view",
      applications: ["ecommerce"],
    },
    // Shared: a merchant running only POS (no online store) still needs Products, and an
    // ecommerce-only merchant needs Invoices too -- neither belongs to exactly one application.
    {
      title: t("products"),
      url: ROUTES.products,
      icon: <Grid2x2 className="text-sky-500" />,
      permission: "products:view",
      applications: ["ecommerce", "pos"],
      items: [
        { title: t("productsList"), url: ROUTES.products, icon: <List /> },
        { title: t("productCategories"), url: ROUTES.productCategories, icon: <Tags /> },
      ],
    },
    // Stock per branch: moving it between branches (more inventory pages will join this group).
    {
      title: t("inventory"),
      url: ROUTES.inventoryTransfers,
      icon: <Warehouse className="text-teal-500" />,
      permission: "products:view",
      applications: ["ecommerce", "pos", "procurement"],
      items: [
        {
          title: t("stockTransfers"),
          url: ROUTES.inventoryTransfers,
          icon: <ArrowLeftRight />,
        },
        {
          title: t("stockCounts"),
          url: ROUTES.inventoryStockCounts,
          icon: <ClipboardCheck />,
        },
      ],
    },
    // Gated on the dedicated "procurement" app (Supply & Purchase), not ecommerce/pos -- these
    // used to ride free on either of those, but now require their own subscription (see
    // procurement/guards.ts's requireApplicationEnabled for the real backend enforcement).
    // Sub-items aren't separately gated (NavItem only checks permission/applications at this top
    // level), which is fine here since both live under the same real suppliers:view permission
    // (see system-roles.ts).
    {
      title: t("suppliers"),
      url: ROUTES.suppliers,
      icon: <Truck className="text-emerald-500" />,
      permission: "suppliers:view",
      applications: ["procurement"],
      items: [
        { title: t("suppliersList"), url: ROUTES.suppliers, icon: <List /> },
        {
          title: t("suppliersVouchers"),
          url: ROUTES.suppliersVouchers,
          icon: <FileText />,
        },
      ],
    },
    // Same reasoning as Suppliers above, gated on the real purchases:view permission. "Add
    // Purchase"/"Add Return" are reached from each list page's own button, not the nav.
    {
      title: t("purchases"),
      url: ROUTES.purchases,
      icon: <PackageSearch className="text-orange-500" />,
      permission: "purchases:view",
      applications: ["procurement"],
      items: [
        { title: t("purchasesList"), url: ROUTES.purchases, icon: <List /> },
        { title: t("purchasesReturns"), url: ROUTES.purchasesReturns, icon: <RotateCcw /> },
      ],
    },
    // Gated on the dedicated "expenses" app, not ecommerce/pos -- used to ride free on either of
    // those, but now requires its own subscription (see expenses/guards.ts's
    // requireExpensesEnabled for the real backend enforcement), same move procurement got. "Add
    // Expense" is reached from each list page's own button, not the nav -- this first pass only
    // ships Overview + the expenses list (see src/features/expenses).
    {
      title: t("expenses"),
      url: ROUTES.expenses,
      icon: <Wallet className="text-red-500" />,
      permission: "expenses:view",
      applications: ["expenses"],
      items: [
        { title: t("expensesOverview"), url: ROUTES.expenses, icon: <Gauge /> },
        { title: t("expensesList"), url: ROUTES.expensesList, icon: <List /> },
        { title: t("expensesRecurring"), url: ROUTES.expensesRecurring, icon: <Repeat /> },
      ],
    },
    {
      title: t("orders"),
      url: ROUTES.orders,
      icon: <ClipboardList className="text-fuchsia-500" />,
      permission: "orders:view",
      applications: ["ecommerce"],
    },
    {
      title: t("pos"),
      url: ROUTES.pos,
      icon: <CreditCard className="text-emerald-600" />,
      permission: "pos:view",
      applications: ["pos"],
    },
    {
      title: t("invoices"),
      url: ROUTES.invoices,
      icon: <FileText className="text-blue-600" />,
      permission: "pos:view",
      // Booking too: a finished visit's invoice lands here, with its returns.
      applications: ["ecommerce", "pos", "booking"],
    },
    // Invoicing & Quotations -- its own subscription (invoicingEnabled), enforced server-side by
    // subscriptions/app-access.ts on every /v1/invoicing/ route.
    {
      title: t("invoicing"),
      url: ROUTES.quotations,
      icon: <FileSignature className="text-indigo-600" />,
      permission: "invoicing:view",
      applications: ["invoicing"],
      items: [
        { title: t("quotations"), url: ROUTES.quotations, icon: <FileText /> },
        { title: t("salesInvoices"), url: ROUTES.salesInvoices, icon: <ReceiptText /> },
        { title: t("salesNotes"), url: ROUTES.salesNotes, icon: <RotateCcw /> },
      ],
    },
    // Accounting -- its own subscription (accountingEnabled), enforced server-side by
    // subscriptions/app-access.ts on every /v1/accounting/ route.
    {
      title: t("booking"),
      url: ROUTES.booking,
      icon: <CalendarCheck className="text-violet-700" />,
      permission: "booking:view",
      applications: ["booking"],
      items: [
        { title: t("bookingOverview"), url: ROUTES.booking, icon: <LayoutDashboard /> },
        { title: t("bookingAssistant"), url: ROUTES.bookingAssistant, icon: <Bot /> },
        { title: t("bookingCalendar"), url: ROUTES.bookingCalendar, icon: <CalendarDays /> },
        { title: t("bookingCashier"), url: ROUTES.bookingCashier, icon: <Calculator /> },
        { title: t("bookingList"), url: ROUTES.bookingList, icon: <ListChecks /> },
        { title: t("bookingWaitlist"), url: ROUTES.bookingWaitlist, icon: <Clock /> },
        { title: t("bookingServices"), url: ROUTES.bookingServices, icon: <Sparkles /> },
        { title: t("bookingProviders"), url: ROUTES.bookingProviders, icon: <Users /> },
        { title: t("bookingResources"), url: ROUTES.bookingResources, icon: <LayoutGrid /> },
        { title: t("bookingPlans"), url: ROUTES.bookingPlans, icon: <Tags /> },
        { title: t("bookingPromotions"), url: ROUTES.bookingPromotions, icon: <BadgePercent /> },
        { title: t("bookingOffers"), url: ROUTES.bookingOffers, icon: <Ticket /> },
        { title: t("bookingReviews"), url: ROUTES.bookingReviews, icon: <ClipboardCheck /> },
        { title: t("bookingSettings"), url: ROUTES.bookingSettings, icon: <Settings2 /> },
      ],
    },
    // Loyalty -- its own subscription (loyaltyEnabled), enforced server-side by
    // subscriptions/app-access.ts on every /v1/loyalty/ route.
    {
      title: t("loyalty"),
      url: ROUTES.loyalty,
      icon: <Gift className="text-pink-700" />,
      permission: "loyalty:view",
      applications: ["loyalty"],
      items: [
        { title: t("loyaltyOverview"), url: ROUTES.loyalty, icon: <LayoutDashboard /> },
        { title: t("loyaltyMembers"), url: ROUTES.loyaltyMembers, icon: <Users /> },
        { title: t("loyaltyRewards"), url: ROUTES.loyaltyRewards, icon: <Gift /> },
        { title: t("loyaltyCampaigns"), url: ROUTES.loyaltyCampaigns, icon: <Megaphone /> },
        { title: t("loyaltyCard"), url: ROUTES.loyaltyCard, icon: <CreditCard /> },
        { title: t("loyaltySettings"), url: ROUTES.loyaltySettings, icon: <Settings2 /> },
      ],
    },
    // The Electronic Menu -- its own subscription (menuEnabled), enforced server-side by
    // subscriptions/app-access.ts on every /v1/menu/ route.
    {
      title: t("menu"),
      url: ROUTES.menu,
      badge: menuWaiting,
      icon: <UtensilsCrossed className="text-orange-700" />,
      permission: "menu:view",
      applications: ["menu"],
      items: [
        { title: t("menuOverview"), url: ROUTES.menu, icon: <LayoutDashboard /> },
        {
          title: t("menuOrders"),
          url: ROUTES.menuOrders,
          icon: <ClipboardList />,
          badge: menuWaiting,
        },
        { title: t("menuItems"), url: ROUTES.menuItems, icon: <UtensilsCrossed /> },
        { title: t("menuTables"), url: ROUTES.menuTables, icon: <QrCode /> },
        { title: t("menuRatings"), url: ROUTES.menuRatings, icon: <Star /> },
        { title: t("menuDesign"), url: ROUTES.menuDesign, icon: <Palette /> },
        { title: t("menuSettings"), url: ROUTES.menuSettings, icon: <Settings2 /> },
      ],
    },
    // Laundry -- a sector plugin of the cashier: shown while the business has it switched on
    // (الإضافات), enforced server-side on every /v1/laundry/ route.
    {
      title: t("laundry"),
      url: ROUTES.laundry,
      icon: <WashingMachine className="text-blue-600" />,
      permission: "pos:view",
      applications: ["pos"],
      plugin: "laundry",
      items: [
        { title: t("laundryOrders"), url: ROUTES.laundry, icon: <LayoutDashboard /> },
        { title: t("laundryNewOrder"), url: ROUTES.laundryNew, icon: <Shirt /> },
        { title: t("laundryPrices"), url: ROUTES.laundryPrices, icon: <Tags /> },
        { title: t("laundryPlans"), url: ROUTES.laundryPlans, icon: <Repeat /> },
        { title: t("laundryDeliveries"), url: ROUTES.laundryDeliveries, icon: <Truck /> },
        { title: t("laundryReports"), url: ROUTES.laundryReports, icon: <BarChart3 /> },
        { title: t("laundrySettings"), url: ROUTES.laundrySettings, icon: <Settings2 /> },
      ],
    },
    // Online orders and delivery -- a cashier add-on, shown while switched on (الإضافات),
    // enforced server-side on every /v1/delivery/ route.
    {
      title: t("delivery"),
      url: ROUTES.delivery,
      icon: <Bike className="text-emerald-700" />,
      permission: "pos:view",
      applications: ["pos"],
      plugin: "delivery",
      badge: deliveryAlerts.orders,
      items: [
        {
          title: t("deliveryOrders"),
          url: ROUTES.delivery,
          icon: <LayoutDashboard />,
          badge: deliveryAlerts.orders,
        },
        { title: t("deliverySettings"), url: ROUTES.deliverySettings, icon: <Settings2 /> },
      ],
    },
    // Device repair -- a sector plugin of the cashier, shown while switched on (الإضافات),
    // enforced server-side on every /v1/repair/ route.
    {
      title: t("repair"),
      url: ROUTES.repair,
      icon: <Smartphone className="text-violet-700" />,
      permission: "pos:view",
      applications: ["pos"],
      plugin: "repair",
      items: [
        { title: t("repairTickets"), url: ROUTES.repair, icon: <LayoutDashboard /> },
        { title: t("repairNew"), url: ROUTES.repairNew, icon: <Wrench /> },
        { title: t("repairReports"), url: ROUTES.repairReports, icon: <BarChart3 /> },
        { title: t("repairSettings"), url: ROUTES.repairSettings, icon: <Settings2 /> },
      ],
    },
    // Auto parts -- a sector plugin of the cashier, shown while switched on (الإضافات), enforced
    // server-side on every /v1/autoparts/ route. One page: its parts are tabs inside it.
    {
      title: t("autoparts"),
      url: ROUTES.autoparts,
      icon: <CarFront className="text-sky-700" />,
      permission: "pos:view",
      applications: ["pos"],
      plugin: "autoparts",
    },
    {
      title: t("accounting"),
      url: ROUTES.accounting,
      icon: <BookOpenCheck className="text-emerald-700" />,
      permission: "accounting:view",
      applications: ["accounting"],
      items: [
        { title: t("accountingOverview"), url: ROUTES.accounting, icon: <LayoutDashboard /> },
        { title: t("accountingJournal"), url: ROUTES.accountingJournal, icon: <NotebookPen /> },
        { title: t("accountingAccounts"), url: ROUTES.accountingAccounts, icon: <ListTree /> },
        {
          title: t("accountingTrialBalance"),
          url: ROUTES.accountingTrialBalance,
          icon: <Scale />,
        },
        {
          title: t("accountingIncomeStatement"),
          url: ROUTES.accountingIncomeStatement,
          icon: <TrendingUp />,
        },
        {
          title: t("accountingBalanceSheet"),
          url: ROUTES.accountingBalanceSheet,
          icon: <Landmark />,
        },
        { title: t("accountingLedger"), url: ROUTES.accountingLedger, icon: <BookText /> },
        { title: t("accountingBalances"), url: ROUTES.accountingBalances, icon: <Users /> },
        { title: t("accountingSettings"), url: ROUTES.accountingSettings, icon: <Lock /> },
      ],
    },
    {
      title: t("shifts"),
      url: ROUTES.shifts,
      icon: <Clock className="text-purple-500" />,
      permission: "pos:view",
      applications: ["pos"],
    },
    {
      title: t("promotions"),
      url: ROUTES.promotions,
      icon: <BadgePercent className="text-orange-500" />,
      permission: "pos:manage",
      applications: ["promotions"],
    },
    {
      title: t("customers"),
      url: "/customers",
      icon: <CircleUserRound className="text-pink-500" />,
      permission: "customers:view",
      applications: ["ecommerce", "pos", "invoicing"],
      items: [
        { title: t("customersList"), url: ROUTES.customers, icon: <List /> },
        // Offers to customers on WhatsApp, from the business's own connected number.
        { title: t("whatsappCampaigns"), url: ROUTES.whatsappCampaigns, icon: <Megaphone /> },
      ],
    },
    {
      // The CRM app (one platform, 27 December 2026): the sales flow from the first contact to the
      // deal. Its الاحترافية pages say so on the page itself when the package doesn't have them.
      title: t("crm"),
      url: ROUTES.business,
      icon: <Handshake className="text-indigo-600" />,
      permission: "customers:view",
      applications: ["crm"],
      items: [
        { title: t("crmOverview"), url: ROUTES.business, icon: <LayoutDashboard />, exact: true },
        { title: t("crmLeads"), url: ROUTES.businessLeads, icon: <Users /> },
        { title: t("crmPipeline"), url: ROUTES.businessPipeline, icon: <Kanban /> },
        { title: t("crmDeals"), url: ROUTES.businessDeals, icon: <Handshake /> },
        { title: t("crmCompanies"), url: ROUTES.businessCustomers, icon: <Building2 /> },
        { title: t("crmAgenda"), url: ROUTES.businessAgenda, icon: <CalendarCheck /> },
        { title: t("crmInsights"), url: ROUTES.businessInsights, icon: <Sparkles /> },
        { title: t("crmTeam"), url: ROUTES.businessTeam, icon: <UserRoundCheck /> },
        { title: t("crmAutomation"), url: ROUTES.businessAutomation, icon: <Zap />, exact: true },
        { title: t("crmSubscriptions"), url: ROUTES.businessSubscriptions, icon: <Repeat /> },
        { title: t("crmPayments"), url: ROUTES.businessPayments, icon: <HandCoins /> },
        { title: t("crmReports"), url: ROUTES.businessReports, icon: <FileBarChart /> },
        { title: t("whatsappCampaigns"), url: ROUTES.whatsappCampaigns, icon: <Megaphone /> },
        { title: t("crmConnect"), url: ROUTES.businessConnect, icon: <Cable /> },
      ],
    },
    {
      // The WhatsApp app's AI package: the conversations (WhatsApp, Messenger, Instagram), the
      // AI, the flows and the support desk (the pages invite an account without it).
      title: t("whatsappChat"),
      url: ROUTES.whatsappInbox,
      icon: <MessagesSquare className="text-emerald-600" />,
      permission: "customers:view",
      applications: ["whatsapp"],
      badge: newTickets,
      items: [
        { title: t("whatsappInbox"), url: ROUTES.whatsappInbox, icon: <MessagesSquare /> },
        { title: t("whatsappAssistant"), url: ROUTES.whatsappAssistant, icon: <Bot /> },
        { title: t("tickets"), url: ROUTES.businessTickets, icon: <LifeBuoy />, badge: newTickets },
        { title: t("whatsappFlows"), url: ROUTES.whatsappChatFlows, icon: <Workflow /> },
        {
          title: t("ticketAutomation"),
          url: ROUTES.businessAutomationTickets,
          icon: <Zap />,
        },
      ],
    },
    {
      title: t("reports"),
      url: "/reports",
      icon: <ChartNoAxesCombined className="text-green-500" />,
      permission: "reports:view",
      applications: ANY_APPLICATION,
    },
    {
      title: t("ai"),
      url: "/ai",
      icon: <Gauge className="text-violet-600" />,
      permission: "ai:view",
      // Its own independent subscription now (see ai-chat/app-guard.ts), not unlocked by any
      // other active app the way it used to ride on ANY_APPLICATION -- a user with only POS or
      // only Supply & Purchase active must separately subscribe to AI to see this at all.
      applications: ["ai"],
    },
    {
      title: t("integrations"),
      url: "/integrations",
      icon: <LayoutGrid className="text-blue-500" />,
      permission: "connections:view",
      // Only the apps that actually connect to external platforms (ecommerce stores, ad
      // platforms) -- not pos/procurement/expenses/madarApps/ai. The page itself further filters
      // its connectors down to whichever of these two is active.
      applications: ["ecommerce", "advertising"],
    },
    {
      title: t("administration"),
      url: ROUTES.administration,
      icon: <ShieldCheck className="text-red-600" />,
      permission: "users:view",
      applications: ANY_APPLICATION,
    },
    // No sub-items: the settings screens carry their own section rail beside the content, and
    // duplicating it here gave two navigations for the same set of pages.
    {
      title: t("settings"),
      url: ROUTES.settings,
      icon: <Settings2 className="text-slate-500" />,
      applications: ANY_APPLICATION,
    },
  ]
    .filter((item) => !item.permission || can(item.permission))
    .filter(
      (item) =>
        !("plugin" in item) ||
        !item.plugin ||
        (enabledPlugins ?? []).some((plugin) => plugin.id === item.plugin && plugin.enabled)
    )
    .filter(
      (item) =>
        !item.applications ||
        item.applications.some((app) => activeApplications.includes(app as ApplicationCategoryId))
    )

  // Madar Booking's menu: the product's own features, one after the other. No apps page, and no
  // page of another Madar product (admin-layout keeps the portal to these pages).
  const bookingNav = [
    {
      title: t("home"),
      url: ROUTES.booking,
      icon: <House className="text-violet-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingAssistant"),
      url: ROUTES.bookingAssistant,
      icon: <Bot className="text-violet-600" />,
      permission: "booking:view",
    },
    // The WhatsApp inbox and its assistant, for an account that has the WhatsApp app (its
    // package, or given by Madar Admin): the same group Madar One shows.
    ...navMain
      .filter((item) => item.url === ROUTES.whatsappInbox)
      // One entry: its five parts are tabs inside the page.
      .map((group) => ({ ...group, title: t("inbox"), items: undefined })),
    {
      title: t("bookingCalendar"),
      url: ROUTES.bookingCalendar,
      icon: <CalendarDays className="text-violet-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingCashier"),
      url: ROUTES.bookingCashier,
      icon: <Calculator className="text-violet-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingProducts"),
      url: ROUTES.products,
      icon: <Package className="text-violet-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingShifts"),
      url: ROUTES.shifts,
      icon: <Wallet className="text-violet-600" />,
      permission: "pos:view",
    },
    {
      title: t("bookingCheckIn"),
      url: ROUTES.bookingCheckIn,
      icon: <DoorOpen className="text-violet-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingList"),
      url: ROUTES.bookingList,
      icon: <ListChecks className="text-sky-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingWaitlist"),
      url: ROUTES.bookingWaitlist,
      icon: <Clock className="text-amber-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingServices"),
      url: ROUTES.bookingServices,
      icon: <Sparkles className="text-fuchsia-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingProviders"),
      url: ROUTES.bookingProviders,
      icon: <Users className="text-teal-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingResources"),
      url: ROUTES.bookingResources,
      icon: <LayoutGrid className="text-slate-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingPlans"),
      url: ROUTES.bookingPlans,
      icon: <Tags className="text-indigo-600" />,
      permission: "booking:view",
    },
    {
      title: t("bookingPromotions"),
      url: ROUTES.bookingPromotions,
      icon: <BadgePercent className="text-rose-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingOffers"),
      url: ROUTES.bookingOffers,
      icon: <Ticket className="text-orange-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingReviews"),
      url: ROUTES.bookingReviews,
      icon: <ClipboardCheck className="text-emerald-600" />,
      permission: "booking:view",
    },
    {
      title: t("customers"),
      url: ROUTES.customers,
      icon: <CircleUserRound className="text-pink-500" />,
      permission: "customers:view",
      items: [
        { title: t("customersList"), url: ROUTES.customers, icon: <List /> },
        // Offers to customers on WhatsApp, from the business's own connected number.
        { title: t("whatsappCampaigns"), url: ROUTES.whatsappCampaigns, icon: <Megaphone /> },
      ],
    },
    {
      title: t("loyalty"),
      url: ROUTES.loyalty,
      icon: <Gift className="text-amber-600" />,
      permission: "loyalty:view",
      items: [
        { title: t("loyaltyOverview"), url: ROUTES.loyalty, icon: <LayoutDashboard /> },
        { title: t("loyaltyMembers"), url: ROUTES.loyaltyMembers, icon: <Users /> },
        { title: t("loyaltyRewards"), url: ROUTES.loyaltyRewards, icon: <Gift /> },
        { title: t("loyaltyCampaigns"), url: ROUTES.loyaltyCampaigns, icon: <Megaphone /> },
        { title: t("loyaltyCard"), url: ROUTES.loyaltyCard, icon: <CreditCard /> },
        { title: t("loyaltySettings"), url: ROUTES.loyaltySettings, icon: <Settings2 /> },
      ],
    },
    {
      title: t("invoices"),
      url: ROUTES.invoices,
      icon: <FileText className="text-blue-600" />,
      permission: "pos:view",
    },
    // Rent, salaries and supplies (they come with the booking package too).
    ...navMain.filter((item) => item.url === ROUTES.expenses),
    // The books of the business's invoices: the same group Madar One shows (it comes with the
    // booking package, subscriptions/types.ts).
    ...navMain.filter((item) => item.url === ROUTES.accounting),
    {
      title: t("bookingMarketing"),
      url: ROUTES.bookingMarketing,
      icon: <Megaphone className="text-rose-500" />,
      permission: "booking:view",
    },
    {
      title: t("bookingReports"),
      url: ROUTES.bookingReports,
      icon: <BarChart3 className="text-green-600" />,
      permission: "booking:view",
    },
    {
      title: t("reports"),
      url: "/reports",
      icon: <ChartNoAxesCombined className="text-green-500" />,
      permission: "reports:view",
    },
    {
      title: t("portalTeam"),
      url: ROUTES.administration,
      icon: <ShieldCheck className="text-red-600" />,
      permission: "users:view",
    },
    {
      title: t("portalBilling"),
      url: ROUTES.accountBilling,
      icon: <CreditCard className="text-emerald-600" />,
      permission: "settings:edit",
    },
    {
      title: t("settings"),
      url: ROUTES.bookingSettings,
      icon: <Settings2 className="text-slate-500" />,
      items: [
        { title: t("bookingSettings"), url: ROUTES.bookingSettings, icon: <CalendarDays /> },
        { title: t("portalAccountSettings"), url: ROUTES.settings, icon: <Settings2 /> },
      ],
    },
  ].filter((item) => !item.permission || can(item.permission))
  // Madar POS's menu: the cashier and everything that comes with it, as Madar One shows each
  // (stock, suppliers, the books, loyalty, discounts, the electronic menu, the plugins that are
  // on), with the plugins' own page and the subscription in place of the apps page.
  const posPages: string[] = [
    ROUTES.dashboard,
    ROUTES.pos,
    ROUTES.invoices,
    ROUTES.quotations,
    ROUTES.products,
    ROUTES.inventoryTransfers,
    ROUTES.suppliers,
    ROUTES.purchases,
    ROUTES.expenses,
    ROUTES.customers,
    ROUTES.promotions,
    ROUTES.loyalty,
    ROUTES.menu,
    ROUTES.delivery,
    ROUTES.laundry,
    ROUTES.repair,
    ROUTES.autoparts,
    ROUTES.accounting,
    ROUTES.whatsappInbox,
    "/reports",
    ROUTES.administration,
    ROUTES.settings,
  ]
  const posNav: Array<(typeof navMain)[number] | (typeof bookingNav)[number]> = []
  // Online orders are a way of selling, not a side tool: once the add-on is on, its entry sits
  // in the main list right after the invoices (its switch stays on the plugins' page).
  const onlineOrders = navMain.find((item) => item.url === ROUTES.delivery)
  for (const item of navMain) {
    if (!posPages.includes(item.url) || item.url === ROUTES.delivery) continue
    // The plugins' own page before the reports, the subscription before the settings.
    if (item.url === "/reports" && can("settings:edit")) {
      posNav.push({
        title: t("plugins"),
        url: ROUTES.addons,
        icon: <Puzzle className="text-indigo-500" />,
        permission: "settings:edit",
      })
    }
    if (item.url === ROUTES.settings && can("settings:edit")) {
      posNav.push({
        title: t("portalBilling"),
        url: ROUTES.accountBilling,
        icon: <CreditCard className="text-emerald-600" />,
        permission: "settings:edit",
      })
    }
    posNav.push(item)
    if (item.url === ROUTES.invoices && onlineOrders) posNav.push(onlineOrders)
  }
  const shownNav = portal === "booking" ? bookingNav : portal === "pos" ? posNav : navMain
  const home = PORTAL_HOME[portal]
  // A portal of its own wears its name under Madar's mark.
  const product = portalProductOf(portal)

  // A portal's menu is in three parts, switched by the three small icons above it: the product's
  // own features, its add-ons (the cashier's plugins and their pages. Madar Booking's are still
  // to come), and everything about the account (settings, the team, the subscription).
  const pathname = usePathname()
  const router = useRouter()
  const addonPages: string[] = [ROUTES.addons, ROUTES.laundry, ROUTES.repair, ROUTES.autoparts]
  const settingsPages: string[] = [
    ROUTES.settings,
    ROUTES.bookingSettings,
    ROUTES.administration,
    ROUTES.accountBilling,
  ]
  const accountItems = [
    {
      title: t("settings"),
      url: ROUTES.settings,
      icon: <Settings2 className="text-slate-500" />,
    },
    {
      title: t("portalTeam"),
      url: ROUTES.administration,
      icon: <ShieldCheck className="text-red-600" />,
      permission: "users:view",
    },
    {
      title: t("portalBilling"),
      url: ROUTES.accountBilling,
      icon: <CreditCard className="text-emerald-600" />,
      permission: "settings:edit",
    },
  ].filter((item) => !item.permission || can(item.permission))
  const portalSections = product
    ? {
        home: shownNav.filter(
          (item) => !addonPages.includes(item.url) && !settingsPages.includes(item.url)
        ),
        addons: [
          {
            title: t("plugins"),
            url: ROUTES.addons,
            icon: <Puzzle className="text-indigo-500" />,
          },
          ...shownNav.filter((item) => item.url !== ROUTES.addons && addonPages.includes(item.url)),
        ],
        settings:
          portal === "booking"
            ? [
                {
                  title: t("bookingSettings"),
                  url: ROUTES.bookingSettings,
                  icon: <CalendarDays className="text-violet-600" />,
                },
                { ...accountItems[0], title: t("portalAccountSettings") },
                ...accountItems.slice(1),
              ]
            : accountItems,
      }
    : null
  // The part the page on screen belongs to: the one holding the longest address that leads it.
  const within = (url: string) => pathname === url || pathname.startsWith(`${url}/`)
  const sectionOfPage = (["home", "addons", "settings"] as const)
    .flatMap((section) =>
      (portalSections?.[section] ?? []).flatMap((item) => [
        { section, url: item.url },
        ...("items" in item && item.items
          ? item.items.map((leaf) => ({ section, url: leaf.url }))
          : []),
      ])
    )
    .filter((entry) => within(entry.url))
    .sort((a, b) => b.url.length - a.url.length)[0]?.section
  const section = sectionOfPage ?? "home"
  const sectionTabs = [
    { key: "home" as const, label: t("home"), icon: <House className="size-[19px]" /> },
    { key: "addons" as const, label: t("plugins"), icon: <Blocks className="size-[19px]" /> },
    { key: "settings" as const, label: t("settings"), icon: <Settings className="size-[19px]" /> },
  ]

  return (
    <div onMouseEnter={() => onHoverChange?.(true)} onMouseLeave={() => onHoverChange?.(false)}>
      <Sidebar
        side={locale === "ar" ? "right" : "left"}
        collapsible="icon"
        {...props}
        className="border-none border-e border-e-sidebar-border"
      >
        <SidebarHeader
          className="justify-center border-b border-sidebar-border px-4 pt-[18px] pb-[14px]"
          dir={dir}
        >
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                asChild
                className={cn("p-1 hover:bg-transparent", product && "h-auto")}
              >
                <Link
                  href={home}
                  className={cn(
                    "flex items-center justify-center",
                    // A portal's name sits under Madar's mark: beside it, the rail has no room.
                    product
                      ? "h-auto flex-col gap-1 group-data-[collapsible=icon]:flex-row"
                      : "gap-2.5"
                  )}
                >
                  <div className="hidden aspect-square size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow-sm group-data-[collapsible=icon]:flex">
                    {portal === "booking" ? (
                      <CalendarDays className="size-5" />
                    ) : portal === "pos" ? (
                      <ScanBarcode className="size-5" />
                    ) : (
                      <Sparkles className="size-5" />
                    )}
                  </div>
                  <Image
                    src={ASSETS.logo}
                    alt={product ? product.alt : "مدار MADAR"}
                    width={778}
                    height={325}
                    priority
                    className={cn(
                      "w-auto group-data-[collapsible=icon]:hidden",
                      product ? "h-10" : "h-12"
                    )}
                  />
                  {product ? (
                    <span className="rounded-full bg-primary px-3 py-0.5 text-[11.5px] font-extrabold whitespace-nowrap text-primary-foreground group-data-[collapsible=icon]:hidden">
                      {product.badge}
                    </span>
                  ) : null}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent className="overflow-hidden">
          {/* Radix sizes the viewport's wrapper as a table, which grows to the widest label and
              lets the rail scroll sideways; as a block it stays the rail's width. */}
          <ScrollArea className="h-full [&_[data-slot=scroll-area-viewport]>div]:block!">
            <div className="flex min-h-full flex-col">
              {portalSections ? (
                <div
                  role="tablist"
                  aria-label={product?.alt}
                  dir={dir}
                  className="mx-3 mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-sidebar-accent/70 p-1 group-data-[collapsible=icon]:mx-1.5 group-data-[collapsible=icon]:grid-cols-1"
                >
                  {sectionTabs.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={section === tab.key}
                      aria-label={tab.label}
                      title={tab.label}
                      onClick={() => {
                        const first = portalSections[tab.key][0]
                        if (first && section !== tab.key) router.push(first.url)
                      }}
                      className={cn(
                        "flex h-10 items-center justify-center rounded-xl transition",
                        section === tab.key
                          ? "bg-background text-primary shadow-sm"
                          : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
                      )}
                    >
                      {tab.icon}
                    </button>
                  ))}
                </div>
              ) : null}
              <NavMain
                items={portalSections ? portalSections[section] : shownNav}
                // One or two apps with their own pages (the CRM alone, the CRM with WhatsApp):
                // their pages laid open under each app's name; more keep their dropdowns.
                openSections={
                  portal === "one" &&
                  navMain.filter((item) => "items" in item && (item.items?.length ?? 0) > 0)
                    .length <= 2
                }
              />
            </div>
          </ScrollArea>
        </SidebarContent>
        {/* The account/workspace switcher and the signed-in user used to live here; they now sit
            in the header (admin-layout.tsx) instead, one click away regardless of whether this
            rail is expanded or collapsed to icons. The theme toggle, settings shortcut, and help
            icon that replaced them are gone too -- settings is already the last item in the nav
            list above, and this help card is the one thing worth always having in reach.
            group-data-[collapsible=icon]:hidden matches every other piece of sidebar text: there
            is no room for a paragraph of Arabic in a 40px-wide collapsed rail. */}
        <SidebarFooter className="px-3 pb-4 group-data-[collapsible=icon]:hidden" dir={dir}>
          <SettingsHelpCard />
        </SidebarFooter>
      </Sidebar>
    </div>
  )
}
