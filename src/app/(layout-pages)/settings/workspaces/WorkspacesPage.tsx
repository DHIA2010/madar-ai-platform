"use client"

// إدارة مساحات العمل -- the workspaces this organization sells through (what this screen used to
// call "branches" before that separate naming was retired in favor of one term, workspace).
//
// This screen is the admin view over the exact same workspace records the header switcher and
// every workspace-scoped feature (POS device settings, payment methods, tax rates...) already use
// -- not a separate registry. Figma's own reference mocks a hardcoded workspace list with fabricated
// POS-terminal counts and creation dates; neither is reproduced here. What's shown is the
// organization's real workspaces with their real status and creation date, and the extra
// storefront fields (city, address, phone...) the backend has nowhere dedicated to store are kept
// in the workspace's own free-form metadata column -- the same place description already lives
// for the header switcher's own "add workspace" flow.
//
// "عدد نقاط البيع" counts each workspace's registered pos_devices rows -- the closest real thing
// to a point-of-sale count this platform has, since the standalone POS-terminal concept is gone.
// list() only ever sees the caller's *current* session workspace, so this reads a dedicated
// organization-wide aggregate (GET /v1/pos/devices/counts-by-workspace) instead of one list()
// call per workspace.

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import type { LucideIcon } from "lucide-react"
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  CheckCircle,
  Loader2,
  Lightbulb,
  MapPin,
  MoreVertical,
  PauseCircle,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Smartphone,
  Store,
} from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"

import { AppError } from "@/lib/errors/app-error"
import { localeDirection, type Locale } from "@/i18n/locales"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"
import { useWorkspace, type Workspace } from "@/features/workspace"
import { useUsersQuery } from "@/features/administration/queries/use-users-query"
import { useUserMutations } from "@/features/administration/queries/use-user-mutations"
import { useApplicationServices } from "@/application/context"
import type { AdministrationUserDto } from "@/application/contracts/administration.contracts"
import { useBusinessShell } from "@/features/business"
import { posDevicesService } from "@/features/pos/services/pos-device-settings.service"
import { type BranchAllowance, branchAllowanceService } from "@/features/billing"

import {
  AppCheckbox,
  AppDateField,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

const PHONE_CODES = ["+966", "+971", "+973", "+965", "+974"]

type WorkspacesTranslator = ReturnType<typeof useTranslations<"settings.workspaces">>
type GeneralTranslator = ReturnType<typeof useTranslations<"settings.general">>

const PANEL =
  "rounded-2xl border border-[#e8edf3] bg-white shadow-[0_1px_4px_rgba(15,30,62,0.07),0_0_1px_rgba(15,30,62,0.05)]"
const HEADING = "text-[#0d1b3e]"
const MUTED = "text-[#8098b4]"
const FIELD_CLASS =
  "h-11 rounded-[10px] border-[#e8edf3] bg-white text-[13px] text-[#0d1b3e] placeholder:text-[#8098b4]"
const BLUE_TINT = "bg-[#eff6ff] text-[#2563eb]"

// A value domain (which Saudi cities are selectable), not fabricated data -- the workspaces
// themselves come entirely from the organization's real records below.
const CITY_OPTIONS = [
  "الرياض",
  "جدة",
  "الدمام",
  "الخبر",
  "مكة المكرمة",
  "المدينة المنورة",
  "الطائف",
  "بريدة",
  "تبوك",
  "الأحساء",
]

const CURRENCY_CODES = ["SAR", "USD"] as const
const TIMEZONE_CODES = ["Asia/Riyadh", "Asia/Dubai", "Africa/Cairo"] as const

function currencyOptions(t: GeneralTranslator) {
  return CURRENCY_CODES.map((code) => ({
    code,
    label: t(`currencies.${code}` as "currencies.SAR"),
  }))
}
function timezoneOptions(t: GeneralTranslator) {
  return TIMEZONE_CODES.map((code) => ({
    code,
    label: t(`timezones.${code}` as "timezones.Asia/Riyadh"),
  }))
}

type StatusFilter = "all" | "active" | "archived"

function statusLabel(status: "active" | "archived", t: WorkspacesTranslator): string {
  return t(`statuses.${status}` as "statuses.active")
}

interface WorkspaceDraft {
  name: string
  city: string
  district: string
  address: string
  phoneCode: string
  phone: string
  code: string
  managerId: string
  email: string
  currency: string
  timezone: string
  openedAt: string
}

function emptyDraft(): WorkspaceDraft {
  return {
    name: "",
    city: "",
    district: "",
    address: "",
    phoneCode: "+966",
    phone: "",
    code: "",
    managerId: "",
    email: "",
    currency: "SAR",
    timezone: "Asia/Riyadh",
    openedAt: "",
  }
}

// The stored phone is one plain string ("+966 5X XXX XXXX"); split the known code back off so the
// edit form's two fields do not just show the whole thing crammed into the number field.
function splitPhone(stored: string | undefined): { code: string; number: string } {
  const value = stored?.trim() ?? ""
  const code = PHONE_CODES.find((candidate) => value.startsWith(candidate))
  return code ? { code, number: value.slice(code.length).trim() } : { code: "+966", number: value }
}

function draftFromWorkspace(workspace: Workspace): WorkspaceDraft {
  const metadata = workspace.metadata ?? {}
  const phone = splitPhone(metadata.phone)
  return {
    name: workspace.name,
    city: metadata.city ?? "",
    district: metadata.district ?? "",
    address: metadata.address ?? "",
    phoneCode: phone.code,
    phone: phone.number,
    code: metadata.code ?? "",
    managerId: metadata.managerId ?? "",
    email: metadata.email ?? "",
    currency: workspace.settings.currency || "SAR",
    timezone: workspace.settings.timezone || "Asia/Riyadh",
    openedAt: metadata.openedAt ?? "",
  }
}

function dateFormatter(locale: Locale): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
}

function formatDate(value: string | undefined, locale: Locale): string {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter(locale).format(date)
}

export default function WorkspacesPage() {
  const t = useTranslations("settings.workspaces")
  const tGeneral = useTranslations("settings.general")
  // Madar Business has no cashier: the page drops what is about points of sale.
  const business = useBusinessShell().active
  const locale = useLocale() as Locale
  const router = useRouter()
  const searchParams = useSearchParams()
  const {
    currentOrganization,
    availableWorkspaces,
    createWorkspace,
    updateWorkspace,
    archiveWorkspace,
    restoreWorkspace,
  } = useWorkspace()

  const { administrationApplicationService } = useApplicationServices()
  // Real madar.app users (Administration → Users), the same roster a cashier will log in as now
  // that the POS terminal shares the app's own session instead of a separate employee account.
  const { data: usersData } = useUsersQuery(
    administrationApplicationService,
    currentOrganization?.id
  )
  const employees = useMemo(() => usersData ?? [], [usersData])
  const { assignWorkspaces } = useUserMutations(currentOrganization?.id)

  const [deviceCounts, setDeviceCounts] = useState<Record<string, number>>({})

  // Every package includes one branch; more are an add-on (see the backend's
  // subscriptions/branches.ts). Re-read after a branch is added or brought back.
  const [allowance, setAllowance] = useState<BranchAllowance | null>(null)
  const [allowanceVersion, setAllowanceVersion] = useState(0)
  useEffect(() => {
    let cancelled = false
    branchAllowanceService
      .get()
      .then((next) => {
        if (!cancelled) setAllowance(next)
      })
      .catch(() => {
        if (!cancelled) setAllowance(null)
      })
    return () => {
      cancelled = true
    }
  }, [allowanceVersion])
  // Ads and E-commerce sell the same records as workspaces; POS calls them branches.
  const isWorkspaceUnit =
    allowance?.subscription?.application === "advertising" ||
    allowance?.subscription?.application === "ecommerce"
  const atBranchLimit =
    !!allowance?.enforced && allowance.allowed !== null && allowance.used >= allowance.allowed

  // The checkout page in "add branches" mode, for the running POS / Madar Complete subscription.
  function buyBranches() {
    const subscription = allowance?.subscription
    if (!allowance?.canBuyBranches || !subscription?.interval) return
    const params = new URLSearchParams({
      purpose: "branches",
      application: subscription.application,
      interval: subscription.interval,
      name: t(
        `branchAllowance.applications.${subscription.application as "pos" | "madarComplete" | "advertising" | "ecommerce"}`
      ),
      count: "1",
    })
    router.push(`${ROUTES.marketplaceBillingCheckout}?${params.toString()}`)
  }

  function showBranchLimit() {
    toast.error(
      isWorkspaceUnit ? t("branchAllowance.limitTitleWorkspaces") : t("branchAllowance.limitTitle"),
      {
        description: allowance?.canBuyBranches
          ? isWorkspaceUnit
            ? t("branchAllowance.limitBuyWorkspaces")
            : t("branchAllowance.limitBuy")
          : t("branchAllowance.limitUpgrade"),
        // Always a way to pay: one more branch on the running package, or the packages page
        // when the plan in use cannot take branches (a free trial, or a package without them).
        action: allowance?.canBuyBranches
          ? {
              label: isWorkspaceUnit ? t("branchAllowance.buyWorkspace") : t("branchAllowance.buy"),
              onClick: buyBranches,
            }
          : {
              label: t("branchAllowance.viewPlans"),
              onClick: () => router.push(ROUTES.marketplace),
            },
      }
    )
  }

  const isBranchLimitError = (error: unknown) =>
    error instanceof AppError && error.code === "BRANCH_LIMIT_REACHED"

  useEffect(() => {
    let cancelled = false
    void posDevicesService
      .countsByWorkspace()
      .then((counts) => {
        if (!cancelled) setDeviceCounts(counts)
      })
      .catch(() => {
        // A workspace with no confirmed count just shows 0 rather than blocking the rest of the
        // page -- the same fail-open the manager-picker fetch already uses.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const [search, setSearch] = useState("")
  const [cityFilter, setCityFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")

  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<WorkspaceDraft>(emptyDraft())
  const [isActive, setIsActive] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [pendingActionId, setPendingActionId] = useState<string | null>(null)
  // Real memberships (memberships.workspace_id) this workspace already grants -- distinct from the
  // "مدير مساحة العمل" field above, which is just a display label in metadata. Access here is
  // additive-only (no real unassign endpoint exists), so users already granted are shown checked
  // and locked; only newly-checked users produce a real assignUserWorkspaces call on save.
  const [assignedUserIds, setAssignedUserIds] = useState<string[]>([])
  const [existingUserIds, setExistingUserIds] = useState<Set<string>>(new Set())

  const workspaces = useMemo(
    () =>
      currentOrganization
        ? availableWorkspaces.filter(
            (workspace) => workspace.organizationId === currentOrganization.id
          )
        : [],
    [availableWorkspaces, currentOrganization]
  )

  const cities = useMemo(() => {
    const set = new Set<string>()
    for (const workspace of workspaces) {
      const city = workspace.metadata?.city
      if (city) set.add(city)
    }
    return Array.from(set).sort()
  }, [workspaces])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return workspaces.filter((workspace) => {
      const metadata = workspace.metadata ?? {}
      const matchesQuery =
        !query ||
        workspace.name.toLowerCase().includes(query) ||
        (metadata.address ?? "").toLowerCase().includes(query)
      const matchesCity = cityFilter === "all" || metadata.city === cityFilter
      const status = workspace.status ?? "active"
      const matchesStatus = statusFilter === "all" || status === statusFilter
      return matchesQuery && matchesCity && matchesStatus
    })
  }, [workspaces, search, cityFilter, statusFilter])

  const activeCount = workspaces.filter(
    (workspace) => (workspace.status ?? "active") === "active"
  ).length
  const archivedCount = workspaces.length - activeCount

  function openCreate() {
    if (atBranchLimit) {
      showBranchLimit()
      return
    }
    setEditingId(null)
    setDraft(emptyDraft())
    setIsActive(true)
    setAssignedUserIds([])
    setExistingUserIds(new Set())
    setIsFormOpen(true)
  }

  // Lets the header's workspace switcher deep-link straight into this real create form (e.g.
  // "/settings/workspaces?new=1") instead of duplicating a second, lighter-weight creation flow
  // there. The param is stripped right away so navigating back or refreshing does not reopen it.
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      openCreate()
      router.replace(ROUTES.settingsWorkspaces)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Same deep-link pattern for the switcher's per-workspace "تعديل" action
  // ("/settings/workspaces?edit=<id>") -- waits for the real workspace list before opening, since
  // the edit form needs the actual record to prefill from.
  useEffect(() => {
    const editId = searchParams.get("edit")
    if (!editId) return
    const target = workspaces.find((workspace) => workspace.id === editId)
    if (target) {
      openEdit(target)
      router.replace(ROUTES.settingsWorkspaces)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, workspaces])

  function openEdit(workspace: Workspace) {
    setEditingId(workspace.id)
    setDraft(draftFromWorkspace(workspace))
    setIsActive((workspace.status ?? "active") === "active")
    const alreadyAssigned = employees
      .filter((employee) => employee.workspaceIds.includes(workspace.id))
      .map((employee) => employee.id)
    setAssignedUserIds(alreadyAssigned)
    setExistingUserIds(new Set(alreadyAssigned))
    setIsFormOpen(true)
  }

  async function handleSave() {
    if (!currentOrganization) return
    if (!draft.name.trim()) {
      toast.error(t("toasts.nameRequired"))
      return
    }

    setIsSaving(true)
    try {
      const manager = employees.find((employee) => employee.id === draft.managerId)
      const phone = draft.phone.trim() ? `${draft.phoneCode} ${draft.phone.trim()}` : undefined
      let workspaceId = editingId

      if (editingId) {
        const existing = workspaces.find((workspace) => workspace.id === editingId)
        const metadataEntries: Array<[string, string | undefined]> = [
          ["description", existing?.metadata?.description],
          ["city", draft.city],
          ["district", draft.district],
          ["address", draft.address],
          ["phone", phone],
          ["code", draft.code],
          ["email", draft.email],
          ["managerId", manager?.id],
          ["managerName", manager?.fullName],
          ["openedAt", draft.openedAt],
        ]
        const metadata = Object.fromEntries(
          metadataEntries.filter((entry): entry is [string, string] => Boolean(entry[1]?.trim()))
        )

        await updateWorkspace(editingId, {
          name: draft.name.trim(),
          status: isActive ? "active" : "archived",
          metadata,
          settings: { currency: draft.currency, timezone: draft.timezone },
        })
        toast.success(t("toasts.updated"))
      } else {
        const created = await createWorkspace({
          organizationId: currentOrganization.id,
          name: draft.name.trim(),
          description: "",
          language: "ar",
          timezone: draft.timezone,
          currency: draft.currency,
          city: draft.city,
          district: draft.district,
          address: draft.address,
          phone,
          code: draft.code,
          email: draft.email,
          managerId: manager?.id,
          managerName: manager?.fullName,
          openedAt: draft.openedAt,
        })
        // A new workspace always starts active (WorkspaceEntity.create has no initial-status
        // input) -- honoring an unchecked "تفعيل مساحة العمل" takes a real follow-up archive call
        // rather than silently ignoring the toggle.
        if (!isActive) {
          await archiveWorkspace(created.id)
        }
        workspaceId = created.id
        toast.success(t("toasts.created"))
      }

      const newlyGranted = assignedUserIds.filter((id) => !existingUserIds.has(id))
      if (workspaceId && newlyGranted.length > 0) {
        try {
          await Promise.all(
            newlyGranted.map((userId) =>
              assignWorkspaces.mutateAsync({
                organizationId: currentOrganization.id,
                userId,
                workspaceIds: [workspaceId as string],
              })
            )
          )
        } catch {
          toast.error(t("toasts.accessPartialFailure"))
        }
      }

      setIsFormOpen(false)
      setAllowanceVersion((version) => version + 1)
    } catch (error) {
      if (isBranchLimitError(error)) showBranchLimit()
      else toast.error(error instanceof AppError ? error.message : t("toasts.saveFailed"))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleToggleStatus(workspace: Workspace) {
    setPendingActionId(workspace.id)
    try {
      if ((workspace.status ?? "active") === "active") {
        await archiveWorkspace(workspace.id)
        toast.success(t("toasts.deactivated", { name: workspace.name }))
      } else {
        await restoreWorkspace(workspace.id)
        toast.success(t("toasts.activated", { name: workspace.name }))
      }
      setAllowanceVersion((version) => version + 1)
    } catch (error) {
      if (isBranchLimitError(error)) showBranchLimit()
      else toast.error(error instanceof AppError ? error.message : t("toasts.statusUpdateFailed"))
    } finally {
      setPendingActionId(null)
    }
  }

  if (isFormOpen) {
    return (
      <WorkspaceFormView
        editingId={editingId}
        draft={draft}
        setDraft={setDraft}
        employees={employees}
        isActive={isActive}
        setIsActive={setIsActive}
        isSaving={isSaving}
        assignedUserIds={assignedUserIds}
        setAssignedUserIds={setAssignedUserIds}
        existingUserIds={existingUserIds}
        locale={locale}
        t={t}
        tGeneral={tGeneral}
        onCancel={() => setIsFormOpen(false)}
        onSave={handleSave}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5" dir={localeDirection(locale)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span
              className={cn("flex size-9 items-center justify-center rounded-[10px]", BLUE_TINT)}
            >
              <Store className="size-[18px]" />
            </span>
            <h1 className={cn("text-[20px] font-extrabold", HEADING)}>{t("title")}</h1>
          </div>
          <p className={cn("mt-1 text-[12.5px]", MUTED)}>
            {business
              ? "مساحات عمل الشركة: لكل فرع أو فريق أو علامة تجارية مساحته، بحساباته الإعلانية وأعضائه."
              : t("subtitle")}
          </p>
        </div>
        <Button
          className="h-10 gap-2 rounded-[10px] bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground hover:bg-primary/90"
          onClick={openCreate}
        >
          <Plus className="size-4" />
          {t("addWorkspace")}
        </Button>
      </div>

      {allowance?.enforced && allowance.allowed !== null ? (
        <div
          className={cn(
            PANEL,
            "flex flex-wrap items-center justify-between gap-3 p-4",
            atBranchLimit && "border-[#fed7aa] bg-[#fffaf5]"
          )}
        >
          <div className="flex items-center gap-3">
            <span
              className={cn(
                "flex size-10 items-center justify-center rounded-[10px]",
                atBranchLimit ? "bg-[#fff4e5] text-[#ea580c]" : BLUE_TINT
              )}
            >
              <Building2 className="size-5" />
            </span>
            <div>
              <p className={cn("text-[13.5px] font-bold", HEADING)}>
                {t(isWorkspaceUnit ? "branchAllowance.usageWorkspaces" : "branchAllowance.usage", {
                  used: allowance.used,
                  allowed: allowance.allowed,
                })}
              </p>
              <p className={cn("text-[12px]", MUTED)}>
                {allowance.subscription?.packageName
                  ? t(
                      isWorkspaceUnit
                        ? "branchAllowance.includedWorkspaces"
                        : "branchAllowance.included",
                      {
                        plan: allowance.subscription.packageName,
                        included: allowance.subscription.includedBranches,
                        extra: allowance.subscription.extraBranches,
                      }
                    )
                  : t("branchAllowance.includedNoPlan", {
                      included: allowance.subscription?.includedBranches ?? 1,
                      extra: allowance.subscription?.extraBranches ?? 0,
                    })}
              </p>
            </div>
          </div>
          {allowance.canBuyBranches && allowance.extraBranchPriceHalalas !== null ? (
            <Button
              variant="outline"
              className="h-10 gap-2 rounded-[10px] border-[#2563eb] px-4 text-[12.5px] font-semibold text-[#2563eb] hover:bg-[#eff6ff]"
              onClick={buyBranches}
            >
              <Plus className="size-4" />
              {t(
                isWorkspaceUnit
                  ? "branchAllowance.buyWorkspaceWithPrice"
                  : "branchAllowance.buyWithPrice",
                {
                  price: (allowance.extraBranchPriceHalalas / 100).toLocaleString("en-US"),
                  period:
                    allowance.subscription?.interval === "yearly"
                      ? t("branchAllowance.perYear")
                      : t("branchAllowance.perMonth"),
                }
              )}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t("stats.total")}
          value={workspaces.length}
          icon={Store}
          tint={BLUE_TINT}
        />
        <StatCard
          label={t("stats.active")}
          value={activeCount}
          icon={CheckCircle2}
          tint="bg-[#f0fdf4] text-[#16a34a]"
        />
        <StatCard
          label={t("stats.archived")}
          value={archivedCount}
          icon={PauseCircle}
          tint="bg-[#fff7ed] text-[#ea580c]"
        />
        <StatCard
          label={t("stats.cities")}
          value={cities.length}
          icon={MapPin}
          tint="bg-[#f0fdfa] text-[#0d9488]"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
        <section className={cn(PANEL, "p-5")}>
          <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-[#8098b4]" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("search.placeholder")}
                className={cn(FIELD_CLASS, "ps-9")}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-right">
              <thead>
                <tr className="bg-[#f8faff]">
                  {[
                    t("table.columns.name"),
                    t("table.columns.city"),
                    t("table.columns.address"),
                    ...(business ? [] : [t("table.columns.posCount")]),
                    t("table.columns.status"),
                    t("table.columns.createdAt"),
                    t("table.columns.actions"),
                  ].map((label) => (
                    <th
                      key={label}
                      className={cn(
                        "whitespace-nowrap px-4 py-2.5 text-[12px] font-semibold",
                        MUTED
                      )}
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((workspace, index) => {
                  const status = workspace.status ?? "active"
                  return (
                    <tr
                      key={workspace.id}
                      className={cn("border-b border-[#f2f4f8]", index % 2 === 1 && "bg-[#fafbfd]")}
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              "flex size-8 shrink-0 items-center justify-center rounded-[9px]",
                              BLUE_TINT
                            )}
                          >
                            <Building2 className="size-4" />
                          </span>
                          <span className={cn("text-[13.5px] font-bold", HEADING)}>
                            {workspace.name}
                          </span>
                        </div>
                      </td>
                      <td className={cn("px-4 py-3.5 text-[13px]", HEADING)}>
                        {workspace.metadata?.city ?? "—"}
                      </td>
                      <td className={cn("max-w-[220px] truncate px-4 py-3.5 text-[13px]", HEADING)}>
                        {workspace.metadata?.address ?? "—"}
                      </td>
                      {business ? null : (
                        <td
                          className={cn(
                            "px-4 py-3.5 text-center text-[13px] font-semibold",
                            HEADING
                          )}
                        >
                          {deviceCounts[workspace.id] ?? 0}
                        </td>
                      )}
                      <td className="px-4 py-3.5">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-bold",
                            status === "active"
                              ? "bg-[#f0fdf4] text-[#16a34a]"
                              : "bg-[#fff7ed] text-[#ea580c]"
                          )}
                        >
                          <span
                            className={cn(
                              "size-[6px] rounded-full",
                              status === "active" ? "bg-[#16a34a]" : "bg-[#ea580c]"
                            )}
                          />
                          {statusLabel(status, t)}
                        </span>
                      </td>
                      <td className={cn("px-4 py-3.5 text-[13px]", MUTED)}>
                        {formatDate(workspace.createdAt, locale)}
                      </td>
                      <td className="px-4 py-3.5">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={t("table.rowActions.ariaLabel")}
                              disabled={pendingActionId === workspace.id}
                              className="flex size-8 items-center justify-center rounded-[8px] text-[#8098b4] hover:bg-[#f4f7fc] hover:text-[#0d1b3e] disabled:opacity-50"
                            >
                              {pendingActionId === workspace.id ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : (
                                <MoreVertical className="size-4" />
                              )}
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start">
                            <DropdownMenuItem onSelect={() => openEdit(workspace)}>
                              {t("table.rowActions.edit")}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => handleToggleStatus(workspace)}>
                              {status === "active"
                                ? t("table.rowActions.deactivate")
                                : t("table.rowActions.activate")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            {filtered.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-14 text-center">
                <Store className="size-8 text-[#c7d3e3]" />
                <p className={cn("text-[13px] font-semibold", HEADING)}>
                  {workspaces.length === 0
                    ? t("table.empty.noneTitle")
                    : t("table.empty.noMatchTitle")}
                </p>
                <p className={cn("text-[12px]", MUTED)}>
                  {workspaces.length === 0
                    ? t("table.empty.noneDescription")
                    : t("table.empty.noMatchDescription")}
                </p>
              </div>
            ) : null}
          </div>

          <div className={cn("mt-3 text-[12px]", MUTED)}>
            {t("table.showingCount", { filtered: filtered.length, total: workspaces.length })}
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <section className={cn(PANEL, "p-4")}>
            <h2 className={cn("mb-3 text-[13px] font-bold", HEADING)}>{t("filters.title")}</h2>

            <div className="mb-3">
              <Label className={cn("mb-1.5 block text-[11.5px] font-semibold", HEADING)}>
                {t("filters.cityLabel")}
              </Label>
              <AppSelect value={cityFilter} onValueChange={setCityFilter}>
                <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                  <AppSelectValue />
                </AppSelectTrigger>
                <AppSelectContent>
                  <AppSelectItem value="all">{t("filters.allCities")}</AppSelectItem>
                  {cities.map((city) => (
                    <AppSelectItem key={city} value={city}>
                      {city}
                    </AppSelectItem>
                  ))}
                </AppSelectContent>
              </AppSelect>
            </div>

            <div className="mb-1">
              <Label className={cn("mb-1.5 block text-[11.5px] font-semibold", HEADING)}>
                {t("filters.statusLabel")}
              </Label>
              <AppSelect
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value as StatusFilter)}
              >
                <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                  <AppSelectValue />
                </AppSelectTrigger>
                <AppSelectContent>
                  <AppSelectItem value="all">{t("filters.allStatuses")}</AppSelectItem>
                  <AppSelectItem value="active">{statusLabel("active", t)}</AppSelectItem>
                  <AppSelectItem value="archived">{statusLabel("archived", t)}</AppSelectItem>
                </AppSelectContent>
              </AppSelect>
            </div>

            {search || cityFilter !== "all" || statusFilter !== "all" ? (
              <Button
                variant="outline"
                className="mt-3 h-9 w-full gap-1.5 rounded-[9px] border-[#e8edf3] text-[12px] font-semibold text-[#5b6b85]"
                onClick={() => {
                  setSearch("")
                  setCityFilter("all")
                  setStatusFilter("all")
                }}
              >
                <RotateCcw className="size-3.5" />
                {t("filters.reset")}
              </Button>
            ) : null}
          </section>

          <div className="rounded-2xl border border-[#e0eaf8] bg-[#f8faff] p-4">
            <p className={cn("mb-1 text-[12.5px] font-bold", HEADING)}>{t("infoNote.title")}</p>
            <p className={cn("text-[11.5px] leading-6", MUTED)}>
              {business
                ? "كل مساحة عمل مستقلة بحساباتها الإعلانية المرتبطة وأعضائها. بدّل بينها من أعلى الصفحة."
                : t("infoNote.description")}
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}

// The Figma source colors every label here the same dark navy, required and optional alike --
// unlike the device-settings screens, where blue marks a required field. Just a trailing " *" in
// the same color distinguishes required fields.
function Field({
  label,
  required,
  children,
}: {
  label: string
  required?: boolean
  children: ReactNode
}) {
  return (
    <div>
      <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
        {label}
        {required ? " *" : null}
      </Label>
      {children}
    </div>
  )
}

function FormCardHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: LucideIcon
  title: string
  subtitle: string
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h2 className={cn("text-[15px] font-bold", HEADING)}>{title}</h2>
        <p className={cn("mt-0.5 text-[11.5px]", MUTED)}>{subtitle}</p>
      </div>
      <span
        className={cn("flex size-9 shrink-0 items-center justify-center rounded-[9px]", BLUE_TINT)}
      >
        <Icon className="size-[17px]" />
      </span>
    </div>
  )
}

function WorkspaceFormView({
  editingId,
  draft,
  setDraft,
  employees,
  isActive,
  setIsActive,
  isSaving,
  assignedUserIds,
  setAssignedUserIds,
  existingUserIds,
  locale,
  t,
  tGeneral,
  onCancel,
  onSave,
}: {
  editingId: string | null
  draft: WorkspaceDraft
  setDraft: (updater: (prev: WorkspaceDraft) => WorkspaceDraft) => void
  employees: AdministrationUserDto[]
  isActive: boolean
  setIsActive: (value: boolean) => void
  isSaving: boolean
  assignedUserIds: string[]
  setAssignedUserIds: (updater: (prev: string[]) => string[]) => void
  existingUserIds: Set<string>
  locale: Locale
  t: WorkspacesTranslator
  tGeneral: GeneralTranslator
  onCancel: () => void
  onSave: () => void
}) {
  function set<K extends keyof WorkspaceDraft>(key: K, value: WorkspaceDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  function toggleAssignedUser(userId: string, checked: boolean) {
    setAssignedUserIds((prev) => (checked ? [...prev, userId] : prev.filter((id) => id !== userId)))
  }

  return (
    <div className="flex flex-col gap-5" dir={localeDirection(locale)}>
      <div>
        <Button
          variant="outline"
          onClick={onCancel}
          className="h-10 gap-1.5 rounded-[10px] border-[#e8edf3] px-4 text-[12.5px] font-semibold text-[#5b6b85] hover:border-[#c7d9ff] hover:text-[#0d1b3e]"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {t("form.backToList")}
        </Button>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex flex-col gap-4">
          <section className={cn(PANEL, "p-5")}>
            <FormCardHeader
              icon={Store}
              title={t("form.basicInfo.sectionTitle")}
              subtitle={t("form.basicInfo.sectionSubtitle")}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("form.basicInfo.nameLabel")} required>
                <Input
                  value={draft.name}
                  onChange={(event) => set("name", event.target.value)}
                  placeholder={t("form.basicInfo.namePlaceholder")}
                  className={FIELD_CLASS}
                />
              </Field>
              <Field label={t("form.basicInfo.cityLabel")} required>
                <AppSelect value={draft.city} onValueChange={(value) => set("city", value)}>
                  <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                    <AppSelectValue placeholder={t("form.basicInfo.cityPlaceholder")} />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {CITY_OPTIONS.map((city) => (
                      <AppSelectItem key={city} value={city}>
                        {city}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              </Field>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t("form.basicInfo.addressLabel")} required>
                <Input
                  value={draft.address}
                  onChange={(event) => set("address", event.target.value)}
                  placeholder={t("form.basicInfo.addressPlaceholder")}
                  className={FIELD_CLASS}
                />
              </Field>
              <Field label={t("form.basicInfo.districtLabel")}>
                <Input
                  value={draft.district}
                  onChange={(event) => set("district", event.target.value)}
                  placeholder={t("form.basicInfo.districtPlaceholder")}
                  className={FIELD_CLASS}
                />
              </Field>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t("form.basicInfo.codeLabel")} required>
                <Input
                  value={draft.code}
                  onChange={(event) => set("code", event.target.value)}
                  placeholder={t("form.basicInfo.codePlaceholder")}
                  className={cn(FIELD_CLASS, "[direction:ltr]")}
                />
                <p className={cn("mt-1 text-[10.5px]", MUTED)}>{t("form.basicInfo.codeHint")}</p>
              </Field>
              <Field label={t("form.basicInfo.phoneLabel")}>
                <div className="flex gap-2">
                  <div className="w-[100px] shrink-0">
                    <AppSelect
                      value={draft.phoneCode}
                      onValueChange={(value) => set("phoneCode", value)}
                    >
                      <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                        <AppSelectValue />
                      </AppSelectTrigger>
                      <AppSelectContent>
                        {PHONE_CODES.map((code) => (
                          <AppSelectItem key={code} value={code}>
                            {code}
                          </AppSelectItem>
                        ))}
                      </AppSelectContent>
                    </AppSelect>
                  </div>
                  <Input
                    value={draft.phone}
                    onChange={(event) => set("phone", event.target.value)}
                    placeholder={t("form.basicInfo.phonePlaceholder")}
                    className={cn(FIELD_CLASS, "flex-1 [direction:ltr]")}
                  />
                </div>
              </Field>
            </div>
          </section>

          <section className={cn(PANEL, "p-5")}>
            <FormCardHeader
              icon={Smartphone}
              title={t("form.additionalInfo.sectionTitle")}
              subtitle={t("form.additionalInfo.sectionSubtitle")}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("form.additionalInfo.managerLabel")}>
                <AppSelect
                  value={draft.managerId || "none"}
                  onValueChange={(value) => set("managerId", value === "none" ? "" : value)}
                >
                  <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                    <AppSelectValue placeholder={t("form.additionalInfo.managerPlaceholder")} />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    <AppSelectItem value="none">
                      {t("form.additionalInfo.managerNone")}
                    </AppSelectItem>
                    {employees.length === 0 ? (
                      <div className={cn("px-2 py-2 text-[12px]", MUTED)}>
                        {t("form.additionalInfo.noEmployees")}
                      </div>
                    ) : (
                      employees.map((employee) => (
                        <AppSelectItem key={employee.id} value={employee.id}>
                          {employee.fullName}
                        </AppSelectItem>
                      ))
                    )}
                  </AppSelectContent>
                </AppSelect>
              </Field>
              <Field label={t("form.additionalInfo.emailLabel")}>
                <Input
                  value={draft.email}
                  onChange={(event) => set("email", event.target.value)}
                  placeholder="example@madar.local"
                  className={cn(FIELD_CLASS, "[direction:ltr]")}
                />
              </Field>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t("form.additionalInfo.currencyLabel")}>
                <AppSelect value={draft.currency} onValueChange={(value) => set("currency", value)}>
                  <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                    <AppSelectValue />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {currencyOptions(tGeneral).map((option) => (
                      <AppSelectItem key={option.code} value={option.code}>
                        {option.label}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              </Field>
              <Field label={t("form.additionalInfo.timezoneLabel")}>
                <AppSelect value={draft.timezone} onValueChange={(value) => set("timezone", value)}>
                  <AppSelectTrigger className={cn(FIELD_CLASS, "w-full")}>
                    <AppSelectValue />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    {timezoneOptions(tGeneral).map((option) => (
                      <AppSelectItem key={option.code} value={option.code}>
                        {option.label}
                      </AppSelectItem>
                    ))}
                  </AppSelectContent>
                </AppSelect>
              </Field>
            </div>
          </section>

          <section className={cn(PANEL, "p-5")}>
            <FormCardHeader
              icon={Smartphone}
              title={t("form.employees.sectionTitle")}
              subtitle={t("form.employees.sectionSubtitle")}
            />

            {employees.length === 0 ? (
              <p className={cn("text-[12.5px]", MUTED)}>{t("form.employees.none")}</p>
            ) : (
              <div className="flex flex-col gap-1">
                {employees.map((employee) => {
                  const alreadyAssigned = existingUserIds.has(employee.id)
                  return (
                    <label
                      key={employee.id}
                      htmlFor={`workspace-user-${employee.id}`}
                      className={cn(
                        "flex items-center gap-2.5 rounded-[9px] px-2 py-2",
                        alreadyAssigned ? "cursor-default" : "cursor-pointer hover:bg-[#f4f7fc]"
                      )}
                    >
                      <AppCheckbox
                        id={`workspace-user-${employee.id}`}
                        checked={assignedUserIds.includes(employee.id)}
                        disabled={alreadyAssigned}
                        onCheckedChange={(checked) =>
                          toggleAssignedUser(employee.id, checked === true)
                        }
                      />
                      <span className={cn("flex-1 text-[13px]", HEADING)}>{employee.fullName}</span>
                      {alreadyAssigned ? (
                        <span className={cn("text-[11px]", MUTED)}>
                          {t("form.employees.alreadyHasAccess")}
                        </span>
                      ) : null}
                    </label>
                  )
                })}
              </div>
            )}
            <p className={cn("mt-2 text-[10.5px]", MUTED)}>{t("form.employees.hint")}</p>
          </section>

          <section className={cn(PANEL, "p-5")}>
            <FormCardHeader
              icon={Settings2}
              title={t("form.status.sectionTitle")}
              subtitle={t("form.status.sectionSubtitle")}
            />

            <div className="mb-4 flex items-center justify-between border-b border-[#f1f4f9] pb-4">
              <div>
                <p className={cn("text-[13.5px] font-semibold", HEADING)}>
                  {t("form.status.activateLabel")}
                </p>
                <p className={cn("mt-0.5 text-[11.5px]", MUTED)}>
                  {t("form.status.activateDescription")}
                </p>
              </div>
              <Switch
                checked={isActive}
                onCheckedChange={setIsActive}
                className="data-[state=checked]:bg-[#2563eb]"
              />
            </div>

            <div>
              <Label className={cn("mb-1.5 block text-[12px] font-semibold", HEADING)}>
                {t("form.status.openedAtLabel")}
              </Label>
              <div className="ms-auto max-w-[220px]">
                <AppDateField
                  value={draft.openedAt}
                  onChange={(value: string) => set("openedAt", value)}
                  ariaLabel={t("form.status.openedAtAriaLabel")}
                />
              </div>
            </div>
          </section>

          <div className="flex items-center justify-between">
            <Button variant="outline" onClick={onCancel} disabled={isSaving}>
              {t("form.cancel")}
            </Button>
            <Button
              onClick={onSave}
              disabled={isSaving}
              className="gap-2 bg-[#2563eb] hover:bg-[#1d4ed8]"
            >
              {isSaving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CheckCircle className="size-4" />
              )}
              {editingId ? t("form.saveChanges") : t("form.saveNew")}
            </Button>
          </div>
        </div>

        <aside className="flex flex-col gap-4">
          <section className={cn(PANEL, "p-5 text-center")}>
            <div className="relative mb-3.5 flex h-[130px] items-center justify-center overflow-hidden rounded-[10px] bg-gradient-to-br from-[#e8f5e9] to-[#c8e6c9]">
              <Store className="size-12 text-[#16a34a]" />
              <span className="absolute end-2.5 top-2.5 rounded-[6px] bg-[#2563eb] px-2 py-0.5 text-[10px] font-bold text-white">
                MADAR
              </span>
            </div>
            <p className={cn("text-[14px] font-bold", HEADING)}>
              {editingId ? t("form.sidebar.editTitle") : t("form.sidebar.addTitle")}
            </p>
            <p className={cn("mt-1.5 text-[11.5px] leading-6", MUTED)}>
              {t("form.sidebar.description")}
            </p>
          </section>

          <section className={cn(PANEL, "p-4")}>
            <div className="mb-3.5 flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-[8px] bg-[#fffbe6]">
                <Lightbulb className="size-3.5 text-[#f5a623]" />
              </span>
              <h2 className={cn("text-[13.5px] font-bold", HEADING)}>{t("form.tips.title")}</h2>
            </div>
            <ol className="flex flex-col gap-2.5">
              {(t.raw("form.tips.items") as string[]).map((tip, index) => (
                <li key={tip} className="flex items-start gap-2.5">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-[6px] bg-[#2563eb] text-[11px] font-bold text-white">
                    {index + 1}
                  </span>
                  <span className={cn("text-[12px] leading-6", MUTED)}>{tip}</span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </div>
  )
}

function StatCard({
  label,
  value,
  icon: Icon,
  tint,
}: {
  label: string
  value: number
  icon: typeof Store
  tint: string
}) {
  return (
    <div className={cn(PANEL, "flex items-center justify-between p-4")}>
      <div>
        <p className={cn("text-[24px] font-extrabold leading-none", HEADING)}>{value}</p>
        <p className={cn("mt-1.5 text-[11.5px]", MUTED)}>{label}</p>
      </div>
      <span
        className={cn("flex size-10 shrink-0 items-center justify-center rounded-[12px]", tint)}
      >
        <Icon className="size-5" />
      </span>
    </div>
  )
}
