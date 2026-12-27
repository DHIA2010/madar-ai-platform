"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Layers,
  Loader2,
  Plus,
  RefreshCcw,
  Search,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import {
  AppButton,
  AppConfirmDialog,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
  AppSkeleton,
  RelativeTime,
} from "@/components/app"

import {
  type ApplicationCategoryId,
  getActiveApplications,
  useEntitlements,
  usePricingCatalog,
} from "@/features/applications"
import { Can } from "@/features/authentication"
import { CrmAccountCard, CrmIntegrationsSection, useBusinessShell } from "@/features/business"
import { useWorkspace } from "@/features/workspace"

import { useConnectionsCenter } from "../hooks"
import {
  CONNECTION_ACTION_IDS,
  type ConnectionActionDefinition,
  connectionActionPolicy,
  localizeConnectionActionTranslated,
} from "../services"
import type { ConnectionCenterRecord, ConnectionsFilterState } from "../types"
import { ConnectionActionsMenu } from "./connection-actions-menu"
import { ConnectorLogo } from "./connector-logo"
import { SyncAllDialog } from "./sync-all-dialog"

import { cairo } from "@/components/design/fonts"
import { type Locale, localeDirection } from "@/i18n/locales"

type IntegrationsTranslator = ReturnType<typeof useTranslations<"integrations">>

const CATEGORY_OPTIONS = ["All", "Marketing Platforms", "Ecommerce", "CRM", "Analytics"]

const CATEGORY_PLATFORM_MAP: Record<string, string[]> = {
  All: [],
  "Marketing Platforms": [
    "Google Ads",
    "Meta Ads",
    "TikTok Ads",
    "Snapchat Ads",
    "ChatGPT Ads",
    "Google Analytics 4",
  ],
  Ecommerce: ["Salla", "Zid", "Shopify", "WooCommerce"],
  CRM: ["HubSpot", "Salesforce", "Pipedrive"],
  Analytics: ["PostHog", "Mixpanel"],
}

// Which activated applications each category belongs to -- a category (and its connections) only
// shows once one of them is active. CRM and Analytics have no application and no real connectors,
// so they never show.
const CATEGORY_APPLICATIONS: Record<string, ApplicationCategoryId[]> = {
  "Marketing Platforms": ["advertising"],
  Ecommerce: ["ecommerce"],
  CRM: [],
  Analytics: [],
}

// Google Analytics is listed with the ad platforms, but it measures website visits, so an account
// with only e-commerce gets it too (the other ad platforms stay hidden there).
const PLATFORM_APPLICATIONS: Record<string, ApplicationCategoryId[]> = {
  "Google Analytics 4": ["advertising", "ecommerce"],
}

// Each category's platforms the account's active applications open up.
function getVisiblePlatformsByCategory(activeApplications: string[]) {
  const visible: Record<string, string[]> = {}
  for (const category of CATEGORY_OPTIONS) {
    const platforms = (CATEGORY_PLATFORM_MAP[category] ?? []).filter((platform) =>
      (PLATFORM_APPLICATIONS[platform] ?? CATEGORY_APPLICATIONS[category] ?? []).some(
        (application) => activeApplications.includes(application)
      )
    )
    if (platforms.length > 0) visible[category] = platforms
  }
  return visible
}

// Display label only -- the keys above (used for the AppSelect value, CATEGORY_PLATFORM_MAP
// lookups, and the activeCategory filter state) stay as plain English tokens.
const CATEGORY_LABEL_KEYS: Record<string, string> = {
  "Marketing Platforms": "marketingPlatforms",
  Ecommerce: "ecommerce",
  CRM: "crm",
  Analytics: "analytics",
}

function categoryLabel(category: string, t: IntegrationsTranslator) {
  const key = CATEGORY_LABEL_KEYS[category]
  return key
    ? t(`connectionsOverview.categories.${key}` as "connectionsOverview.categories.ecommerce")
    : category
}

const CONNECTION_STATUS_ICON: Record<string, string> = {
  connected: "🟢",
  valid: "🟢",
  authorized: "🟢",
  paused: "⏸",
  disconnected: "🔴",
  error: "🔴",
  draft: "⚪",
  syncing: "⟳",
}

const CONNECTION_STATUS_CLASSNAME: Record<string, string> = {
  connected: "bg-[#ecfdf5] text-[#10b981]",
  valid: "bg-[#ecfdf5] text-[#10b981]",
  authorized: "bg-[#ecfdf5] text-[#10b981]",
  paused: "bg-[#fffbeb] text-[#f59e0b]",
  disconnected: "bg-[#fef2f2] text-[#ef4444]",
  error: "bg-[#fef2f2] text-[#ef4444]",
  draft: "bg-[#f1f5f9] text-[#64748b]",
  syncing: "bg-[#eff6ff] text-[#2563eb]",
}

// Status label keys mirror the status ids themselves -- disconnected/error intentionally share the
// same displayed label (matches the data this replaced), authorized/valid/connected all read as
// "connected" to the user.
const CONNECTION_STATUS_LABEL_KEY: Record<string, string> = {
  connected: "connected",
  valid: "connected",
  authorized: "connected",
  paused: "paused",
  disconnected: "error",
  error: "error",
  draft: "draft",
  syncing: "syncing",
}

function connectionStatusMeta(status: string, t: IntegrationsTranslator) {
  const labelKey = CONNECTION_STATUS_LABEL_KEY[status]
  if (!labelKey) {
    return undefined
  }
  return {
    icon: CONNECTION_STATUS_ICON[status],
    label: t(
      `connectionsOverview.statusLabels.${labelKey}` as "connectionsOverview.statusLabels.connected"
    ),
    className: CONNECTION_STATUS_CLASSNAME[status],
  }
}

function getCategoryPlatformOptions(
  category: string,
  platforms: string[],
  visiblePlatformsByCategory: Record<string, string[]>
) {
  const allowedPlatforms = (
    category === "All" ? Object.keys(visiblePlatformsByCategory) : [category]
  ).flatMap((key) => visiblePlatformsByCategory[key] ?? [])
  return platforms.filter((platform) => allowedPlatforms.includes(platform))
}

function getEmptyState(
  recordsCount: number,
  searchQuery: string,
  hasNonDefaultFilters: boolean,
  t: IntegrationsTranslator
): { title: string; subtitle: string } | null {
  if (recordsCount > 0) {
    return null
  }

  if (searchQuery.trim()) {
    return {
      title: t("connectionsOverview.empty.noSearchTitle"),
      subtitle: t("connectionsOverview.empty.noSearchSubtitle"),
    }
  }

  if (hasNonDefaultFilters) {
    return {
      title: t("connectionsOverview.empty.noFilteredTitle"),
      subtitle: t("connectionsOverview.empty.noFilteredSubtitle"),
    }
  }

  return {
    title: t("connectionsOverview.empty.noConnectorsTitle"),
    subtitle: t("connectionsOverview.empty.noConnectorsSubtitle"),
  }
}

export function ConnectionsOverview() {
  const t = useTranslations("integrations")
  const tCommon = useTranslations("common")
  const locale = useLocale() as Locale
  const dir = localeDirection(locale)
  const router = useRouter()
  const { availableWorkspaces, currentWorkspace, currentOrganization } = useWorkspace()
  const isCurrentWorkspaceArchived = currentWorkspace?.status === "archived"
  const {
    isLoading,
    error,
    filteredRecords,
    filters,
    availableFilters,
    updateFilters,
    connect,
    disconnect,
    deleteConnection,
    pauseSync,
    resumeSync,
    retrySync,
    runSync,
    records,
  } = useConnectionsCenter()
  const [activeCategory, setActiveCategory] = useState("All")
  const [syncAllDialogOpen, setSyncAllDialogOpen] = useState(false)
  const [isSyncingAll, setIsSyncingAll] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [pendingDeleteAction, setPendingDeleteAction] = useState<{
    connectionId: string
    action: ConnectionActionDefinition
  } | null>(null)
  const [isDeletingConnection, setIsDeletingConnection] = useState(false)
  const [syncProgress, setSyncProgress] = useState<
    Record<string, "queued" | "running" | "completed" | "failed">
  >({})

  useEffect(() => {
    if (typeof window === "undefined") {
      return
    }

    const params = new URLSearchParams(window.location.search)
    if (params.get("google_oauth") !== "connected") {
      return
    }

    if (!params.get("google_connection_id")) {
      return
    }

    const query = params.toString()
    router.replace(query.length > 0 ? `${ROUTES.integrationsNew}?${query}` : ROUTES.integrationsNew)
  }, [router])

  const statuses = [
    "all",
    "draft",
    "authorized",
    "connected",
    "valid",
    "paused",
    "disconnected",
    "error",
  ]
  // Joined into a string so the memos below don't re-run on every render --
  // getActiveApplications returns a fresh array each call.
  // Madar Business has no stores: an account that also has them in Madar One sees its ad
  // platforms only here.
  const inBusiness = useBusinessShell().active
  const hasCrm = useEntitlements()?.businessSales === true
  // The CRM app is shown in التطبيقات (Madar Admin hides it until it is sold).
  const crmOnSale =
    usePricingCatalog()?.find((entry) => entry.application === "crm")?.visible === true
  const activeApplicationsKey = getActiveApplications(currentOrganization?.settings)
    .filter((application) => !(inBusiness && application === "ecommerce"))
    .join(",")
  const visiblePlatformsByCategory = useMemo(
    () => getVisiblePlatformsByCategory(activeApplicationsKey.split(",")),
    [activeApplicationsKey]
  )
  const visibleCategories = Object.keys(visiblePlatformsByCategory)
  const categoryOptions = ["All", ...visibleCategories]
  // A category hidden because its application was deactivated falls back to "All".
  const effectiveCategory = categoryOptions.includes(activeCategory) ? activeCategory : "All"
  const categoryFilteredRecords = useMemo(() => {
    const allowedPlatforms = (
      effectiveCategory === "All" ? Object.keys(visiblePlatformsByCategory) : [effectiveCategory]
    ).flatMap((key) => visiblePlatformsByCategory[key] ?? [])
    return filteredRecords.filter((record) => allowedPlatforms.includes(record.platformName))
  }, [effectiveCategory, visiblePlatformsByCategory, filteredRecords])

  const emptyState = getEmptyState(
    categoryFilteredRecords.length,
    "",
    filters.platform !== "all" ||
      filters.workspace !== "all" ||
      filters.capability !== "all" ||
      filters.status !== "all" ||
      filters.health !== "all" ||
      activeCategory !== "All",
    t
  )

  // Four KPIs, matching the design's cards: value plus a short factual hint underneath. Every
  // hint is derived, never a placeholder -- "+2 this month" in the mock has no data behind it
  // here, so each card states something the records actually support.
  const summaryCards = useMemo(() => {
    const total = categoryFilteredRecords.length
    const active = categoryFilteredRecords.filter(
      (record) =>
        record.connection.status === "connected" ||
        record.connection.status === "valid" ||
        record.connection.status === "authorized"
    ).length
    const attention = categoryFilteredRecords.filter((record) =>
      ["Warning", "Error", "Expired Token", "Disconnected"].includes(record.healthState)
    ).length
    const syncing = categoryFilteredRecords.filter(
      (record) => record.healthState === "Running Sync" || record.connection.status === "syncing"
    ).length

    return [
      {
        label: t("connectionsOverview.sections.summaryTotal"),
        value: total,
        hint: t("connectionsOverview.hints.allPlatforms"),
        icon: <Layers className="size-[18px] text-[#8b5cf6]" />,
        iconClassName: "bg-[#8b5cf6]/12",
      },
      {
        label: t("connectionsOverview.sections.summaryActive"),
        value: active,
        hint:
          total === 0
            ? t("connectionsOverview.hints.noConnections")
            : `${Math.round((active / total) * 100)}${t("connectionsOverview.hints.percentOfTotal")}`,
        icon: <CheckCircle2 className="size-[18px] text-[#19c98c]" />,
        iconClassName: "bg-[#19c98c]/12",
      },
      {
        label: t("connectionsOverview.sections.summaryAttention"),
        value: attention,
        hint:
          attention === 0
            ? t("connectionsOverview.hints.noIssues")
            : t("connectionsOverview.hints.needsReview"),
        icon: <AlertTriangle className="size-[18px] text-[#f59e0b]" />,
        iconClassName: "bg-[#f59e0b]/12",
      },
      {
        label: t("connectionsOverview.sections.summarySyncing"),
        value: syncing,
        hint:
          syncing === 0
            ? t("connectionsOverview.hints.noOperations")
            : t("connectionsOverview.hints.operationsRunning"),
        icon: <RefreshCcw className="size-[18px] text-[#2878ff]" />,
        iconClassName: "bg-[#2878ff]/12",
      },
    ]
  }, [categoryFilteredRecords, t])

  const requestDeleteConnection = (connectionId: string, action: ConnectionActionDefinition) => {
    setPendingDeleteAction({ connectionId, action })
    setDeleteDialogOpen(true)
  }

  const confirmDeleteConnection = async () => {
    if (!pendingDeleteAction || isDeletingConnection) {
      return
    }

    setIsDeletingConnection(true)
    try {
      await deleteConnection(pendingDeleteAction.connectionId)
      setDeleteDialogOpen(false)
      setPendingDeleteAction(null)
      toast.success(t("connectionsOverview.toasts.deleted"))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("connectionsOverview.toasts.deleteFailed")
      )
    } finally {
      setIsDeletingConnection(false)
    }
  }

  const handleConnectionAction = async (
    record: ConnectionCenterRecord,
    action: ConnectionActionDefinition
  ) => {
    switch (action.id) {
      case CONNECTION_ACTION_IDS.RECONNECT:
        await connect(record.connection.connectionId)
        return
      case CONNECTION_ACTION_IDS.PAUSE_SYNC:
        await pauseSync(record)
        return
      case CONNECTION_ACTION_IDS.RESUME_SYNC:
        await resumeSync(record)
        return
      case CONNECTION_ACTION_IDS.RETRY:
        await retrySync(record)
        return
      case CONNECTION_ACTION_IDS.DISCONNECT:
        await disconnect(record.connection.connectionId)
        return
      case CONNECTION_ACTION_IDS.DELETE_CONNECTION:
        requestDeleteConnection(record.connection.connectionId, action)
        return
      default:
        return
    }
  }

  const runSyncFor = async (record: ConnectionCenterRecord) => {
    const connectionId = record.connection.connectionId
    setSyncProgress((prev) => ({ ...prev, [connectionId]: "running" }))
    try {
      await runSync(connectionId)
      toast.success(t("connectionsOverview.toasts.syncStarted"))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("connectionsOverview.toasts.syncFailed")
      )
    } finally {
      setSyncProgress((prev) => {
        const next = { ...prev }
        delete next[connectionId]
        return next
      })
    }
  }

  return (
    <div className={cn(cairo.className, "min-h-full bg-[#f7f9fd] px-6 py-5")} dir={dir}>
      {/* Header */}
      <div className="mb-3.5 rounded-[14px] border border-[#e1e7f0] bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 text-right">
            <div className="mb-1 text-[11px] text-[#8190a8]">
              {t("connectionsOverview.breadcrumb")}
            </div>
            <h1 className="text-[30px] font-bold leading-tight text-[#0b1738]">
              {t("connectionsOverview.pageTitle")}
              <span className="sr-only">{t("connectionsOverview.legacyTitle")}</span>
            </h1>
            <p className="mt-1.5 text-[13px] text-[#71809a]">
              {inBusiness
                ? "أدر ربط منصاتك الإعلانية وتحليلات موقعك في مكان واحد."
                : t("connectionsOverview.pageSubtitle")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Can permission="connections:create">
              {isCurrentWorkspaceArchived ? (
                <AppButton
                  className="h-11 rounded-[10px] bg-[#2878ff] px-5 text-[13px] font-bold hover:bg-[#1f66e0]"
                  disabled
                >
                  {t("connectionsOverview.buttons.newConnection")}
                </AppButton>
              ) : (
                <Link href={ROUTES.integrationsNew}>
                  <AppButton
                    className="h-11 rounded-[10px] bg-[#2878ff] px-5 text-[13px] font-bold hover:bg-[#1f66e0]"
                    icon={<Plus className="size-4" />}
                    iconPosition="end"
                  >
                    {t("connectionsOverview.buttons.newConnection")}
                  </AppButton>
                </Link>
              )}
            </Can>
            <AppButton
              variant="outline"
              className="h-11 rounded-[10px] border-[#e1e7f0] bg-white px-4 text-xs font-semibold text-[#253756] hover:bg-[#f7f9fd]"
              onClick={() => setSyncAllDialogOpen(true)}
              disabled={isSyncingAll || records.length === 0}
              icon={
                isSyncingAll ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RefreshCcw className="size-4" />
                )
              }
              iconPosition="end"
            >
              {isSyncingAll
                ? t("connectionsOverview.buttons.syncing")
                : t("connectionsOverview.buttons.syncAll")}
            </AppButton>
          </div>
        </div>
      </div>

      {error ? (
        <div className="mb-3.5 rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          {t("connectionsOverview.sections.failedLoadTitle")}: {error}
        </div>
      ) : null}

      {/* KPI row */}
      <div className="mb-3.5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {summaryCards.map((card) => (
          <div
            key={card.label}
            className="rounded-[14px] border border-[#e1e7f0] bg-white px-5 py-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div
                className={cn(
                  "flex size-10 shrink-0 items-center justify-center rounded-full",
                  card.iconClassName
                )}
              >
                {card.icon}
              </div>
              <div className="min-w-0 text-right">
                <div className="text-[13px] font-semibold text-[#4c5d79]">{card.label}</div>
                <div className="mt-2 text-2xl font-bold text-[#0b1738]" dir="ltr">
                  {card.value}
                </div>
                <div className="mt-1.5 text-[10px] text-[#7d8ba2]">{card.hint}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* The CRM: Madar's own, Zoho or HubSpot (the CRM app). */}
      {hasCrm || crmOnSale ? <CrmIntegrationsSection hasCrm={hasCrm} /> : null}

      {/* Platform cards */}
      {categoryFilteredRecords.length > 0 || hasCrm ? (
        <div className="mb-3.5 grid gap-3.5 empty:hidden sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {categoryFilteredRecords.map((record) => {
            const statusMeta = connectionStatusMeta(record.connection.status, t)
            return (
              <div
                key={record.connection.connectionId}
                className="flex flex-col rounded-[14px] border border-[#e1e7f0] bg-white p-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <ConnectionActionsMenu
                    actions={connectionActionPolicy
                      .getAvailableActions({
                        connection: record.connection,
                        integrationStatus: record.integrationStatus,
                        workspaceStatus: availableWorkspaces.find(
                          (workspace) => workspace.id === record.connection.workspaceId
                        )?.status,
                      })
                      .map((action) => localizeConnectionActionTranslated(action, t))}
                    menuLabel={t("connectionsOverview.overflow.moreActions")}
                    onActionSelect={(action) => {
                      void handleConnectionAction(record, action)
                    }}
                  />
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f8ef] px-2.5 py-1 text-[11px] font-semibold text-[#07945e]">
                    <span className="size-1.5 rounded-full bg-[#07945e]" />
                    {statusMeta?.label ?? record.connection.status}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#f4f7fb]">
                    <ConnectorLogo platformName={record.platformName} />
                  </div>
                  <div className="min-w-0 text-right text-[15px] font-bold text-[#172649]">
                    {record.platformName}
                  </div>
                </div>

                <div className="mt-3 text-right">
                  <div className="text-[11px] text-[#7b89a1]">
                    {t("connectionsOverview.sections.accountLinked")}
                  </div>
                  <div className="mt-1 text-[15px] font-bold text-[#12a56b]" dir="ltr">
                    {Math.max(record.connectedAccounts?.length ?? 0, 1)}
                  </div>
                </div>

                <Link
                  href={ROUTES.integrationsDetails(record.connection.connectionId)}
                  className="mt-3"
                >
                  <span className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#f4f8ff] text-[11px] font-semibold text-[#2878ff] transition-colors hover:bg-[#eaf1ff]">
                    <ArrowRight className="size-3.5 rtl:rotate-180" />
                    {t("connectionsOverview.buttons.viewDetails")}
                  </span>
                </Link>
              </div>
            )
          })}
          {/* The CRM app: the company's CRM (Madar's own, Zoho, HubSpot) with its other accounts. */}
          {hasCrm ? <CrmAccountCard /> : null}
        </div>
      ) : null}

      {/* Table */}
      <div className="rounded-[16px] border border-[#e1e7f0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 lg:flex-nowrap">
          <h2 className="shrink-0 text-[17px] font-bold text-[#0b1738]">
            {t("connectionsOverview.sections.tableTitle")}
          </h2>

          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-9 w-full min-w-0 items-center gap-2 rounded-[10px] border border-[#e1e7f0] bg-[#f7f9fd] px-3 lg:max-w-[390px]">
              <Search className="size-4 shrink-0 text-[#9aa6b8]" />
              <input
                aria-label={t("connectionsOverview.searchAria")}
                value={filters.search}
                onChange={(event) => updateFilters({ search: event.target.value })}
                placeholder={t("connectionsOverview.searchPlaceholder")}
                className="min-w-0 flex-1 border-none bg-transparent text-[11px] text-[#40506d] outline-none placeholder:text-[#9aa6b8]"
              />
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <AppSelect
              value={effectiveCategory}
              onValueChange={(value) => {
                setActiveCategory(value)
                const nextPlatforms = getCategoryPlatformOptions(
                  value,
                  availableFilters.platforms,
                  visiblePlatformsByCategory
                )
                if (filters.platform !== "all" && !nextPlatforms.includes(filters.platform)) {
                  updateFilters({ platform: "all" })
                }
              }}
            >
              <AppSelectTrigger className="h-9 w-[152px] rounded-[10px] border-[#e1e7f0] bg-white px-3 text-[11px] font-medium text-[#40506d]">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent className="z-[90] rounded-[10px] border-[#e1e7f0]">
                {categoryOptions.map((option) => (
                  <AppSelectItem key={option} value={option} className="text-[12px]">
                    {option === "All"
                      ? t("connectionsOverview.filters.allIntegrations")
                      : categoryLabel(option, t)}
                  </AppSelectItem>
                ))}
              </AppSelectContent>
            </AppSelect>

            <AppSelect
              value={filters.status}
              onValueChange={(value) =>
                updateFilters({ status: value as ConnectionsFilterState["status"] })
              }
            >
              <AppSelectTrigger className="h-9 w-[152px] rounded-[10px] border-[#e1e7f0] bg-white px-3 text-[11px] font-medium text-[#40506d]">
                <AppSelectValue />
              </AppSelectTrigger>
              <AppSelectContent className="z-[90] rounded-[10px] border-[#e1e7f0]">
                {statuses.map((option) => (
                  <AppSelectItem key={option} value={option} className="text-[12px]">
                    {option === "all"
                      ? t("connectionsOverview.filters.allStatuses")
                      : (connectionStatusMeta(option, t)?.label ?? option)}
                  </AppSelectItem>
                ))}
              </AppSelectContent>
            </AppSelect>
          </div>
        </div>

        <div className="overflow-x-auto px-2 pb-2">
          <table className="w-full min-w-[900px] text-center">
            <thead>
              <tr>
                {[
                  t("connectionsOverview.sections.platform"),
                  t("connectionsOverview.sections.connectedAccounts"),
                  t("connectionsOverview.sections.status"),
                  t("connectionsOverview.sections.lastSync"),
                  t("connectionsOverview.sections.nextSync"),
                  t("connectionsOverview.sections.actions"),
                ].map((heading) => (
                  <th
                    key={heading}
                    className="border-b border-[#e7ecf3] px-4 py-3 text-[11px] font-semibold text-[#73819a]"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({ length: 4 }).map((_, index) => (
                  <tr key={`skeleton-${index}`}>
                    <td colSpan={6} className="border-b border-[#e7ecf3] px-4 py-3">
                      <AppSkeleton className="h-7 w-full" />
                    </td>
                  </tr>
                ))
              ) : categoryFilteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <p className="text-sm font-semibold text-[#1d2d4c]">
                      {emptyState?.title ?? t("connectionsOverview.empty.noConnectorsTitle")}
                    </p>
                    <p className="mt-1 text-xs text-[#7b879b]">
                      {inBusiness &&
                      emptyState?.subtitle === t("connectionsOverview.empty.noConnectorsSubtitle")
                        ? "ابدأ بربط أول منصة إعلانية لك."
                        : (emptyState?.subtitle ?? t("connectionsOverview.empty.tableNoRows"))}
                    </p>
                  </td>
                </tr>
              ) : (
                categoryFilteredRecords.map((record) => {
                  const statusMeta = connectionStatusMeta(record.connection.status, t)
                  const workspaceStatus = availableWorkspaces.find(
                    (workspace) => workspace.id === record.connection.workspaceId
                  )?.status
                  const availableActions = connectionActionPolicy
                    .getAvailableActions({
                      connection: record.connection,
                      integrationStatus: record.integrationStatus,
                      workspaceStatus,
                    })
                    .map((action) => localizeConnectionActionTranslated(action, t))
                  const syncState = syncProgress[record.connection.connectionId]

                  return (
                    <tr
                      key={record.connection.connectionId}
                      className="transition-colors hover:bg-[#f9fbfe]"
                    >
                      <td className="border-b border-[#e7ecf3] px-4 py-3">
                        <div className="flex items-center justify-center gap-2.5">
                          <ConnectorLogo platformName={record.platformName} />
                          <span className="text-[11px] font-semibold text-[#1d2d4c]">
                            {record.platformName}
                          </span>
                        </div>
                      </td>
                      <td className="border-b border-[#e7ecf3] px-4 py-3 text-[11px] text-[#52627e]">
                        {t("connectionsOverview.sections.accountCount", {
                          count: Math.max(record.connectedAccounts?.length ?? 0, 1),
                        })}
                      </td>
                      <td className="border-b border-[#e7ecf3] px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f8ef] px-3 py-1 text-[10px] font-semibold text-[#07945e]">
                          <span className="size-1.5 rounded-full bg-[#07945e]" />
                          {statusMeta?.label ?? record.connection.status}
                        </span>
                      </td>
                      <td className="border-b border-[#e7ecf3] px-4 py-3 text-[10px] text-[#61708a]">
                        <RelativeTime value={record.lastSyncAt} fallback="—" />
                      </td>
                      <td className="border-b border-[#e7ecf3] px-4 py-3 text-[11px] text-[#7b879b]">
                        <RelativeTime value={record.nextSyncAt} fallback="—" />
                      </td>
                      <td className="border-b border-[#e7ecf3] px-4 py-3">
                        <div className="flex items-center justify-center gap-1.5">
                          <Link href={ROUTES.integrationsDetails(record.connection.connectionId)}>
                            <span className="flex h-[25px] items-center rounded-[7px] border border-[#dfe6ef] bg-[#f4f7fb] px-3 text-[10px] font-semibold text-[#2878ff] transition-colors hover:bg-[#eaf1ff]">
                              {t("connectionsOverview.buttons.open")}
                            </span>
                          </Link>
                          <AppButton
                            size="sm"
                            variant="ghost"
                            className="h-[25px] rounded-[7px] px-2 text-[10px] font-semibold text-[#2878ff] hover:bg-[#f4f7fb]"
                            disabled={Boolean(syncState)}
                            icon={
                              syncState ? <Loader2 className="size-3 animate-spin" /> : undefined
                            }
                            iconPosition="end"
                            onClick={() => void runSyncFor(record)}
                          >
                            {t("connectionsOverview.buttons.runSync")}
                          </AppButton>
                          <ConnectionActionsMenu
                            actions={availableActions}
                            menuLabel={t("connectionsOverview.overflow.moreActions")}
                            onActionSelect={(action) => {
                              void handleConnectionAction(record, action)
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <SyncAllDialog
        open={syncAllDialogOpen}
        onOpenChange={setSyncAllDialogOpen}
        records={records}
        isSyncing={isSyncingAll}
        onSyncStart={() => setIsSyncingAll(true)}
        onSyncEnd={() => {
          setIsSyncingAll(false)
          setSyncProgress({})
        }}
        onRunSync={runSync}
      />

      <AppConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!isDeletingConnection) {
            setDeleteDialogOpen(open)
            if (!open) {
              setPendingDeleteAction(null)
            }
          }
        }}
        title={pendingDeleteAction?.action.confirmation?.title ?? ""}
        description={pendingDeleteAction?.action.confirmation?.description ?? ""}
        cancelLabel={tCommon("cancel")}
        confirmLabel={pendingDeleteAction?.action.confirmation?.confirmLabel ?? ""}
        confirmTone="destructive"
        loading={isDeletingConnection}
        onCancel={() => {
          if (!isDeletingConnection) {
            setDeleteDialogOpen(false)
            setPendingDeleteAction(null)
          }
        }}
        onConfirm={() => {
          void confirmDeleteConnection()
        }}
      />
    </div>
  )
}
