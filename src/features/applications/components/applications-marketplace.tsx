"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { BadgePercent, Crown, LayoutGrid, PlayCircle, Puzzle, Search, Sparkles } from "lucide-react"

import { cn } from "@/lib/utils"

import { AppInput } from "@/components/app"

import { PluginsPage } from "@/features/plugins"
import { useWorkspace } from "@/features/workspace"

import { useApplicationsCatalog, useSubscriptionPeriods } from "../hooks"
import { getActiveApplications } from "../services/applications-catalog.service"
import { type MarketplaceOffer, offersService } from "../services/offers.service"
import type { ApplicationDefinition } from "../types"
import { ActivationRequestDialog, type ActivationRequestTarget } from "./activation-request-dialog"
import { ApplicationCard } from "./application-card"
import { ApplicationCategoryTabs } from "./application-category-tabs"
import { MadarCompleteCard } from "./madar-complete-card"
import { OffersSection } from "./offers-section"
import { periodFor } from "./subscription-remaining"

import { cairo } from "@/components/design/fonts"
import { type Locale, localeDirection } from "@/i18n/locales"

export function ApplicationsMarketplace() {
  const t = useTranslations("applications")
  const locale = useLocale()
  const ar = locale === "ar"
  // Sections on one page: the apps (first), the sector plugins that complete the cashier, and
  // Madar Admin's offers while any is on sale. Kept in the address (?section=plugins|offers) so a
  // link can open one directly.
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const requested = params.get("section")
  const section: "apps" | "plugins" | "offers" =
    requested === "plugins" || requested === "offers" ? requested : "apps"
  const { currentOrganization } = useWorkspace()
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  const showSection = (next: "apps" | "plugins" | "offers") =>
    router.replace(next === "apps" ? pathname : `${pathname}?section=${next}`, { scroll: false })
  const [offers, setOffers] = useState<MarketplaceOffer[] | null>(null)
  useEffect(() => {
    offersService
      .list()
      .then(setOffers)
      .catch(() => setOffers([]))
  }, [])
  const {
    searchQuery,
    setSearchQuery,
    activeCategory,
    setActiveCategory,
    categoryTabs,
    visibleApplications,
    bundle,
    bundleVisible,
    submitActivationRequest,
    activatingId,
    trialAvailableByCategory,
    bundleTrialAvailable,
    startTrial,
    activateFreeApplication,
  } = useApplicationsCatalog()

  const { periods, loadedAt } = useSubscriptionPeriods()
  const [pendingRequest, setPendingRequest] = useState<ActivationRequestTarget | null>(null)

  function requestApplicationActivation(application: ApplicationDefinition) {
    if (!application.primaryCta.label) return
    setPendingRequest({
      applicationId: application.id,
      category: application.category,
      name: application.name,
      icon: application.icon,
      iconWrapperClassName: application.accent.iconWrapperClassName,
      trialAvailable: trialAvailableByCategory[application.category],
    })
  }

  // The bundle is bought like any application -- its own packages, card or bank transfer -- and
  // can be tried once for free.
  function requestBundleActivation() {
    setPendingRequest({
      applicationId: bundle.id,
      category: "madarComplete",
      name: bundle.name,
      icon: Crown,
      iconWrapperClassName: "bg-[#fff3d6] text-[#c2900c]",
      trialAvailable: bundleTrialAvailable,
    })
  }

  return (
    <div
      className={cn(
        cairo.className,
        "h-full overflow-y-auto bg-[#f7f9fd] px-4 py-4 lg:flex lg:min-h-0 lg:flex-col lg:overflow-visible lg:px-6 lg:py-5"
      )}
      dir={localeDirection(locale as Locale)}
    >
      {/* Header */}
      <div className="mb-3.5 shrink-0 overflow-hidden rounded-[14px] border border-[#e1e7f0] bg-gradient-to-l from-[#eef4ff] to-white px-4 py-5 sm:px-6 sm:py-6">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between sm:gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-[#2878ff]">
              <Sparkles className="size-4" />
              <span className="text-[12.5px] font-semibold">{t("header.tagline")}</span>
            </div>
            <h1 className="mt-1.5 text-[26px] font-extrabold leading-tight text-[#0b1738]">
              {t("header.title")}
            </h1>
            <p className="mt-2 max-w-2xl text-[13px] leading-[22px] text-[#4c5d79]">
              {t("header.description")}
            </p>
          </div>
          <button
            type="button"
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#dbe6ff] bg-white px-3 py-1.5 text-[11.5px] font-semibold text-[#2878ff] transition-colors hover:border-[#c4d5f0]"
          >
            <PlayCircle className="size-3.5" />
            {t("header.howItWorks")}
          </button>
        </div>
      </div>

      {/* Section: apps, plugins or offers */}
      <div className="mb-3.5 flex shrink-0">
        <div className="inline-flex max-w-full overflow-x-auto rounded-[12px] border border-[#e1e7f0] bg-white p-1">
          {(
            [
              ["apps", ar ? "التطبيقات" : "Apps", LayoutGrid],
              ["plugins", ar ? "الإضافات" : "Plugins", Puzzle],
              ...(offers && offers.length > 0
                ? ([["offers", ar ? "العروض" : "Offers", BadgePercent]] as const)
                : []),
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => showSection(key)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 text-[13px] font-bold transition-colors sm:px-4",
                section === key ? "bg-[#2563eb] text-white" : "text-[#4c5d79] hover:text-[#0b1738]"
              )}
            >
              <Icon className="size-4" />
              {label}
              {key === "offers" && section !== "offers" ? (
                <span className="flex size-5 items-center justify-center rounded-full bg-[#ef4444] text-[10.5px] text-white">
                  {offers?.length}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      {section === "offers" ? (
        <div className="pb-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <OffersSection offers={offers ?? []} />
        </div>
      ) : section === "plugins" ? (
        <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          <PluginsPage embedded hasPos={hasPos} />
        </div>
      ) : (
        <>
          {/* Search */}
          <div className="mb-3.5 shrink-0">
            <AppInput
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchAriaLabel")}
              startIcon={<Search className="size-4 text-[#95a4bd]" />}
              className="h-11 rounded-[10px] border-[#e1e7f0] bg-white text-[12.5px] text-[#0b1738] placeholder:text-[#95a4bd]"
            />
          </div>

          {/* Category tabs */}
          <div className="mb-3.5 shrink-0">
            <ApplicationCategoryTabs
              tabs={categoryTabs}
              activeCategory={activeCategory}
              onSelect={setActiveCategory}
            />
          </div>

          {/* Application cards -- on large screens the only flexible child, so it's the only thing that ever
          scrolls; header/search/tabs above and مدار الكامل below are shrink-0 and always
          fully visible. The panel border + visible (not hover-only) scrollbar make it read
          as a distinct scroll area instead of looking like clipped/broken content. On phones and
          tablets the whole page scrolls instead: the header and filters alone fill a phone's height,
          which left the cards no room at all. */}
          <div className="mb-3.5 rounded-[14px] border border-[#e1e7f0] bg-white/60 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
            <div
              className={cn(
                "p-3.5 lg:h-full lg:overflow-y-auto",
                "[&::-webkit-scrollbar]:w-1.5",
                "[&::-webkit-scrollbar-track]:bg-transparent",
                "[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#d8e0ee]"
              )}
            >
              {visibleApplications.length === 0 ? (
                <div className="rounded-[14px] border border-[#e1e7f0] bg-white px-5 py-10 text-center text-[13px] text-[#6b7b96]">
                  {t("emptyState")}
                </div>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
                  {visibleApplications.map((application) => (
                    <ApplicationCard
                      key={application.id}
                      application={application}
                      activating={activatingId === application.id}
                      onActivate={requestApplicationActivation}
                      period={periodFor(application, periods)}
                      now={loadedAt}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* مدار الكامل */}
          {bundleVisible ? (
            <div className="shrink-0">
              <MadarCompleteCard bundle={bundle} onSubscribe={requestBundleActivation} />
            </div>
          ) : null}
        </>
      )}

      <ActivationRequestDialog
        key={pendingRequest?.applicationId ?? "none"}
        target={pendingRequest}
        onOpenChange={(open) => {
          if (!open) setPendingRequest(null)
        }}
        onSubmit={submitActivationRequest}
        onStartTrial={startTrial}
        onActivateFree={activateFreeApplication}
      />
    </div>
  )
}
