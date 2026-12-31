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

const LOOK: Partial<Record<Portal, { className: string; name: string }>> = {
  booking: { className: "madar-booking", name: "مدار للحجوزات" },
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
      ROUTES.customers,
      ROUTES.invoices,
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

  useEffect(() => {
    if (!loaded || !look) return
    document.documentElement.classList.add(look.className)
    return () => document.documentElement.classList.remove(look.className)
  }, [loaded, look])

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
