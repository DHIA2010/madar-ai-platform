"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"

import { ROUTES } from "@/constants/routes"

import { type ApplicationCategoryId, getActiveApplications } from "@/features/applications"
import { useWorkspace } from "@/features/workspace"

import { type Portal, usePortal } from "@/hooks/use-portal"
import { rememberPortalDoor } from "@/hooks/use-portal-door"

// What a portal other than Madar One changes around the pages (hooks/use-portal): its colour on
// <html> (so dialogs and menus drawn outside the page wear it too), its name on the browser tab,
// the door this device shows next, and the pages it is kept to. Draws nothing itself.

const LOOK: Partial<Record<Portal, { className: string | null; name: string }>> = {
  booking: { className: "madar-booking", name: "مدار للحجوزات" },
  // Madar POS keeps Madar's own blue.
  pos: { className: null, name: "مدار لنقاط البيع" },
}

// The pages of each portal. Anything else is another Madar product's, and is not opened.
const PAGES: Partial<
  Record<
    Portal,
    {
      home: string
      allowed: string[]
      // Pages that open with an application the account also has (the WhatsApp inbox).
      withApplication: Partial<Record<ApplicationCategoryId, string[]>>
      sent: [string, string][]
    }
  >
> = {
  booking: {
    home: ROUTES.booking,
    withApplication: {
      whatsapp: ["/whatsapp", ROUTES.businessTickets, ROUTES.businessAutomationTickets],
    },
    allowed: [
      ROUTES.booking,
      ROUTES.loyalty,
      ROUTES.accounting,
      // Its add-ons page (the middle of the menu's three parts).
      ROUTES.addons,
      ROUTES.customers,
      ROUTES.invoices,
      // Rent, salaries and supplies, beside the income (they come with the booking package).
      ROUTES.expenses,
      // The cashier's drawer: opening and closing a shift.
      ROUTES.shifts,
      // The products its cashier sells beside the services.
      ROUTES.products,
      "/reports",
      ROUTES.administration,
      ROUTES.settings,
      "/account",
      ROUTES.marketplaceBillingCheckout,
      ROUTES.marketplaceBillingCallback,
    ],
    // A page that has the portal's own counterpart leads there.
    sent: [[ROUTES.marketplace, ROUTES.accountBilling]],
  },
  // Madar POS: the cashier and everything that comes with it (stock, suppliers, the books,
  // loyalty, discounts, the electronic menu, its plugins). No apps page: the plugins have a page
  // of their own, and the packages are on the billing page.
  pos: {
    home: ROUTES.dashboard,
    withApplication: {
      whatsapp: ["/whatsapp", ROUTES.businessTickets, ROUTES.businessAutomationTickets],
    },
    allowed: [
      "/dashboard",
      ROUTES.pos,
      ROUTES.shifts,
      ROUTES.invoices,
      ROUTES.quotations,
      ROUTES.salesInvoices,
      ROUTES.products,
      "/eCommerce",
      "/inventory",
      ROUTES.suppliers,
      ROUTES.purchases,
      ROUTES.expenses,
      ROUTES.customers,
      ROUTES.promotions,
      ROUTES.loyalty,
      ROUTES.menu,
      ROUTES.laundry,
      ROUTES.repair,
      ROUTES.autoparts,
      ROUTES.delivery,
      ROUTES.accounting,
      ROUTES.addons,
      "/reports",
      ROUTES.administration,
      ROUTES.settings,
      "/account",
      ROUTES.marketplaceBillingCheckout,
      ROUTES.marketplaceBillingCallback,
    ],
    // The cashier's own page on the apps page (where a locked feature sends for a bigger
    // package) is the subscription here, and the rest of the apps page is the plugins.
    sent: [
      [ROUTES.marketplaceDetails("pos"), ROUTES.accountBilling],
      [ROUTES.marketplace, ROUTES.addons],
    ],
  },
}

const within = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`)

// Whether the page on screen is outside the account's portal.
function useOutside() {
  const { portal, loaded } = usePortal()
  const { currentOrganization } = useWorkspace()
  const pathname = usePathname()
  const pages = PAGES[portal]
  if (!loaded || !pages) return { outside: false, pages, pathname }
  const active = getActiveApplications(currentOrganization?.settings)
  const allowed = [
    ...pages.allowed,
    ...active.flatMap((application) => pages.withApplication[application] ?? []),
  ]
  return { outside: !allowed.some((prefix) => within(pathname, prefix)), pages, pathname }
}

export function PortalShell() {
  const { portal, loaded } = usePortal()
  const router = useRouter()
  const look = LOOK[portal]
  const { outside, pages, pathname } = useOutside()

  // The sign-in page this device shows next wears the portal of the account last used on it.
  useEffect(() => {
    if (loaded) rememberPortalDoor(portal)
  }, [loaded, portal])

  const lookClassName = look?.className ?? null
  useEffect(() => {
    if (!loaded || !lookClassName) return
    document.documentElement.classList.add(lookClassName)
    return () => document.documentElement.classList.remove(lookClassName)
  }, [loaded, lookClassName])

  // The browser tab carries the portal's own name. Pages set the title as they open, so it is
  // put right each time it changes.
  useEffect(() => {
    if (!loaded || !look) return
    const rename = () => {
      const page = document.title
        .replace(/^MADAR\s*\|\s*Madar One$/, "")
        .replace(/\s*\|\s*(MADAR|Madar One)\s*$/, "")
        .replace(new RegExp(`\\s*\\|\\s*${look.name}$`), "")
        .trim()
      const wanted = page && page !== look.name ? `${page} | ${look.name}` : look.name
      if (document.title !== wanted) document.title = wanted
    }
    rename()
    const watcher = new MutationObserver(rename)
    watcher.observe(document.head, { childList: true, subtree: true, characterData: true })
    return () => watcher.disconnect()
  }, [loaded, look])

  // Kept to the portal's own pages.
  useEffect(() => {
    if (!outside || !pages) return
    const counterpart = pages.sent.find(([from]) => within(pathname, from))
    router.replace(counterpart ? counterpart[1] : pages.home)
  }, [outside, pages, pathname, router])

  return null
}

// True while the page on screen is not one of the account's portal (it is being left): the
// layout shows nothing of it meanwhile.
export function usePortalOutside(): boolean {
  return useOutside().outside
}
