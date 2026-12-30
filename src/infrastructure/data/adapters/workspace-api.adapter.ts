import type {
  ConnectedPlatformsCountDto,
  OrganizationDto,
  OrganizationSettingsDto,
  PurchasableApplication,
  SubscriptionActivationRequestDto,
  SubscriptionRequestStatus,
  WorkspaceDto,
  WorkspaceSelectionDto,
  WorkspaceServiceSelectionDto,
} from "@/application/contracts/workspace.contracts"
import type { ApiClient } from "@/infrastructure/http"

interface RawOrganization {
  id: string
  name: string
  logoUrl?: string | null
  currency?: string
  timezone?: string
  locale?: string
  createdAt?: string
  settings?: Record<string, unknown>
  subscriptionReference?: string | null
  status?: "active" | "archived" | "deleted"
}

// Allow-list shaped, like toOrganizationDto: a key absent from this list is dropped on the way
// in, so every settings field the UI reads has to be named here.
const SETTINGS_TEXT_KEYS = [
  "storeName",
  "country",
  "commercialRegistration",
  "taxNumber",
  "phone",
  "email",
  "website",
  "addressShort",
  "buildingNumber",
  "street",
  "secondaryNumber",
  "district",
  "postalCode",
  "city",
  "taxPriceEntryMode",
  "currentPlanTier",
  "advertisingTrialEndsAt",
  "ecommerceTrialEndsAt",
  "posTrialEndsAt",
  "madarAppsTrialEndsAt",
  "procurementTrialEndsAt",
  "expensesTrialEndsAt",
  "aiTrialEndsAt",
  "customReportsTrialEndsAt",
  "promotionsTrialEndsAt",
  "invoicingTrialEndsAt",
  "accountingTrialEndsAt",
  "bookingTrialEndsAt",
  "loyaltyTrialEndsAt",
  "menuTrialEndsAt",
  "whatsappTrialEndsAt",
  // "business" for an organization that signed up to Madar Business.
  "edition",
  // Madar's portals the organization is in ("booking", "one,booking"): see hooks/use-portal.
  "portals",
] as const

// Booleans get their own list rather than folding into SETTINGS_TEXT_KEYS above (a `typeof ===
// "string"` check would always drop them) -- every boolean settings field the UI reads has to be
// named here, same allow-list discipline as the text keys. taxAutoApplyToProducts/
// taxPricesIncludeTax were missing here even though TaxesSettings.tsx reads them: harmless for a
// fresh GET /v1/organizations (that response bypasses this mapper entirely, see getOrganizations
// below), but updateOrganization()'s PATCH response DOES go through it -- so flipping either
// toggle wiped it back to undefined in the freshly-updated in-memory organization until the next
// full reload re-fetched via GET, even though the write itself had already persisted correctly.
const SETTINGS_BOOLEAN_KEYS = [
  "notifyEmail",
  "taxAutoApplyToProducts",
  "taxPricesIncludeTax",
] as const

// Application-activation flags default to `false` (not `undefined` like the boolean keys above)
// when absent from organizations.settings -- every organization starts with every application
// inactive, and the sidebar/Integrations filtering logic needs a real boolean to check, not a
// possibly-missing one.
const APPLICATION_BOOLEAN_KEYS = [
  "advertisingEnabled",
  "ecommerceEnabled",
  "posEnabled",
  "madarAppsEnabled",
  "procurementEnabled",
  "expensesEnabled",
  "aiEnabled",
  "customReportsEnabled",
  "promotionsEnabled",
  "invoicingEnabled",
  "accountingEnabled",
  "bookingEnabled",
  "loyaltyEnabled",
  "menuEnabled",
  "whatsappEnabled",
  // Trial-used flags share the same "default false, not undefined" reasoning -- a trial being
  // available is a real boolean the activation dialog has to check, not a possibly-missing one.
  "advertisingTrialUsed",
  "ecommerceTrialUsed",
  "posTrialUsed",
  "madarAppsTrialUsed",
  "procurementTrialUsed",
  "expensesTrialUsed",
  "aiTrialUsed",
  "customReportsTrialUsed",
  "promotionsTrialUsed",
  "invoicingTrialUsed",
  "accountingTrialUsed",
  "bookingTrialUsed",
  "loyaltyTrialUsed",
  "menuTrialUsed",
  "whatsappTrialUsed",
] as const

function toOrganizationSettingsDto(
  raw: Record<string, unknown> | undefined
): OrganizationSettingsDto {
  const settings = raw ?? {}
  const mapped: Record<string, string | boolean | undefined> = {}
  for (const key of SETTINGS_TEXT_KEYS) {
    mapped[key] = typeof settings[key] === "string" ? (settings[key] as string) : undefined
  }
  for (const key of SETTINGS_BOOLEAN_KEYS) {
    mapped[key] = typeof settings[key] === "boolean" ? (settings[key] as boolean) : undefined
  }
  for (const key of APPLICATION_BOOLEAN_KEYS) {
    mapped[key] = typeof settings[key] === "boolean" ? (settings[key] as boolean) : false
  }
  return mapped as OrganizationSettingsDto
}

interface RawWorkspace {
  id: string
  organizationId: string
  name: string
  settings?: Record<string, unknown>
  status?: "active" | "archived"
  metadata?: Record<string, unknown>
  createdAt?: string
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
}

// The backend's organization/workspace records don't carry slug or
// subscription data -- those are frontend-only display concepts, so they're
// synthesized here rather than sent to or expected from the API. logoUrl/currency/settings ARE
// real backend fields (organizations.logo_url/currency/settings, migration 002) -- they're
// mapped through as-is, not synthesized.
function toOrganizationDto(raw: RawOrganization): OrganizationDto {
  return {
    id: raw.id,
    name: raw.name,
    slug: slugify(raw.name) || raw.id,
    logoUrl: raw.logoUrl ?? null,
    currency: raw.currency ?? "SAR",
    // Carried through explicitly: this mapper is allow-list shaped, so a field missing here is
    // silently dropped. These three were, which is why a saved timezone came back blank even
    // though the PATCH had returned it.
    timezone: raw.timezone,
    locale: raw.locale,
    createdAt: raw.createdAt,
    settings: toOrganizationSettingsDto(raw.settings),
    subscription: {
      id: raw.subscriptionReference ?? raw.id,
      status: "active",
      seats: 1,
      renewsAt: null,
      plan: {
        id: "default",
        code: "default",
        name: "Default",
        tier: "starter",
        workspaceLimit: 25,
        memberLimit: 100,
      },
    },
    status: raw.status,
  }
}

function toWorkspaceDto(raw: RawWorkspace): WorkspaceDto {
  const settings = raw.settings ?? {}
  const metadata = raw.metadata ?? {}
  const stringMetadata: Record<string, string> = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === "string") {
      stringMetadata[key] = value
    }
  }
  return {
    id: raw.id,
    organizationId: raw.organizationId,
    name: raw.name,
    slug: slugify(raw.name) || raw.id,
    settings: {
      locale: typeof settings.locale === "string" ? settings.locale : "en-US",
      timezone: typeof settings.timezone === "string" ? settings.timezone : "UTC",
      currency: typeof settings.currency === "string" ? settings.currency : "SAR",
      dateFormat: typeof settings.dateFormat === "string" ? settings.dateFormat : "dd/MM/yyyy",
    },
    status: raw.status,
    metadata: stringMetadata,
    createdAt: raw.createdAt,
  }
}

export class WorkspaceApiAdapter {
  constructor(private readonly client: ApiClient) {}

  getOrganizations(): Promise<OrganizationDto[]> {
    return this.client
      .get<{ items: OrganizationDto[] }>("/v1/organizations")
      .then((response) => response.items)
  }

  getWorkspaces(organizationId?: string): Promise<WorkspaceDto[]> {
    return this.client
      .get<{ items: Array<{ workspace: WorkspaceDto }> }>("/v1/workspaces")
      .then((response) => {
        const workspaces = response.items.map((item) => item.workspace)
        return organizationId
          ? workspaces.filter((workspace) => workspace.organizationId === organizationId)
          : workspaces
      })
  }

  getCurrentWorkspace(selection: WorkspaceServiceSelectionDto): Promise<WorkspaceDto | null> {
    return this.client
      .get<{ items: Array<{ workspace: WorkspaceDto }> }>("/v1/workspaces")
      .then((response) => {
        const workspaces = response.items.map((item) => item.workspace)

        if (selection.workspaceId) {
          return workspaces.find((workspace) => workspace.id === selection.workspaceId) ?? null
        }

        if (selection.organizationId) {
          return (
            workspaces.find((workspace) => workspace.organizationId === selection.organizationId) ??
            null
          )
        }

        return workspaces[0] ?? null
      })
  }

  switchWorkspace(payload: WorkspaceSelectionDto): Promise<WorkspaceDto> {
    return this.client
      .post<{ workspaceId: string }, { success: boolean; activeWorkspaceId: string }>(
        "/v1/workspaces/switch",
        { workspaceId: payload.workspaceId }
      )
      .then(() => this.client.get<{ items: Array<{ workspace: WorkspaceDto }> }>("/v1/workspaces"))
      .then((response) => {
        const workspaces = response.items.map((item) => item.workspace)
        const selectedWorkspace =
          workspaces.find((workspace) => workspace.id === payload.workspaceId) ??
          workspaces.find((workspace) => workspace.organizationId === payload.organizationId)

        if (!selectedWorkspace) {
          throw new Error("Workspace not found")
        }

        return selectedWorkspace
      })
  }

  createOrganization(payload: {
    name: string
    metadata?: Record<string, string>
  }): Promise<OrganizationDto> {
    return this.client
      .post<typeof payload, RawOrganization>("/v1/organizations", payload)
      .then(toOrganizationDto)
  }

  updateOrganization(
    organizationId: string,
    payload: {
      name?: string
      currency?: string
      timezone?: string
      locale?: string
      settings?: OrganizationSettingsDto
    }
  ): Promise<OrganizationDto> {
    return this.client
      .patch<typeof payload, RawOrganization>(`/v1/organizations/${organizationId}`, payload)
      .then(toOrganizationDto)
  }

  uploadOrganizationLogo(
    organizationId: string,
    payload: { contentType: string; dataBase64: string }
  ): Promise<OrganizationDto> {
    return this.client
      .post<typeof payload, RawOrganization>(`/v1/organizations/${organizationId}/logo`, payload)
      .then(toOrganizationDto)
  }

  getConnectedPlatformsCount(organizationId: string): Promise<ConnectedPlatformsCountDto> {
    return this.client.get<ConnectedPlatformsCountDto>(
      `/v1/organizations/${organizationId}/connected-platforms`
    )
  }

  // The backend returns its domain entity state as-is (already camelCase, no raw-row shaping
  // needed the way toOrganizationDto's allow-list mapping is) -- these are plain typed passthrough
  // calls, unlike the organization methods above.
  requestApplicationActivation(
    organizationId: string,
    payload: {
      application: SubscriptionActivationRequestDto["application"]
      packageId: string
      interval: "monthly" | "yearly"
      attachmentContentType: string
      attachmentDataBase64: string
    }
  ): Promise<SubscriptionActivationRequestDto> {
    return this.client.post<typeof payload, SubscriptionActivationRequestDto>(
      `/v1/organizations/${organizationId}/subscription-requests`,
      payload
    )
  }

  listMyOrganizationSubscriptionRequests(
    organizationId: string
  ): Promise<SubscriptionActivationRequestDto[]> {
    return this.client.get<SubscriptionActivationRequestDto[]>(
      `/v1/organizations/${organizationId}/subscription-requests`
    )
  }

  // Unlike requestApplicationActivation, the backend activates the application immediately and
  // returns the updated organization itself -- so this goes through toOrganizationDto like
  // updateOrganization/uploadOrganizationLogo above, not the raw passthrough the subscription-
  // request methods use.
  startApplicationTrial(
    organizationId: string,
    application: PurchasableApplication
  ): Promise<OrganizationDto> {
    return this.client
      .post<
        { application: typeof application },
        RawOrganization
      >(`/v1/organizations/${organizationId}/application-trials`, { application })
      .then(toOrganizationDto)
  }

  activateFreeApplication(
    organizationId: string,
    application: PurchasableApplication
  ): Promise<OrganizationDto> {
    return this.client
      .post<
        { application: PurchasableApplication },
        RawOrganization
      >(`/v1/organizations/${organizationId}/free-activations`, { application })
      .then(toOrganizationDto)
  }

  listAllSubscriptionActivationRequests(
    status?: SubscriptionRequestStatus
  ): Promise<SubscriptionActivationRequestDto[]> {
    return this.client.get<SubscriptionActivationRequestDto[]>("/v1/subscription-requests", {
      query: status ? { status } : undefined,
    })
  }

  approveSubscriptionActivationRequest(
    requestId: string
  ): Promise<SubscriptionActivationRequestDto> {
    return this.client.post<Record<string, never>, SubscriptionActivationRequestDto>(
      `/v1/subscription-requests/${requestId}/approve`,
      {}
    )
  }

  rejectSubscriptionActivationRequest(
    requestId: string,
    reason: string
  ): Promise<SubscriptionActivationRequestDto> {
    return this.client.post<{ reason: string }, SubscriptionActivationRequestDto>(
      `/v1/subscription-requests/${requestId}/reject`,
      { reason }
    )
  }

  archiveOrganization(organizationId: string): Promise<OrganizationDto> {
    return this.client
      .post<
        Record<string, never>,
        RawOrganization
      >(`/v1/organizations/${organizationId}/archive`, {})
      .then(toOrganizationDto)
  }

  restoreOrganization(organizationId: string): Promise<OrganizationDto> {
    return this.client
      .post<
        Record<string, never>,
        RawOrganization
      >(`/v1/organizations/${organizationId}/restore`, {})
      .then(toOrganizationDto)
  }

  deleteOrganization(organizationId: string): Promise<OrganizationDto> {
    return this.client
      .post<
        Record<string, never>,
        RawOrganization
      >(`/v1/organizations/${organizationId}/delete`, {})
      .then(toOrganizationDto)
  }

  createWorkspace(payload: {
    organizationId: string
    name: string
    metadata?: Record<string, string>
    settings?: Record<string, string | boolean | number>
  }): Promise<WorkspaceDto> {
    return this.client
      .post<typeof payload, RawWorkspace>("/v1/workspaces", payload)
      .then(toWorkspaceDto)
  }

  updateWorkspace(
    workspaceId: string,
    payload: {
      name?: string
      status?: "active" | "archived"
      metadata?: Record<string, string>
      settings?: Record<string, string | boolean | number>
    }
  ): Promise<WorkspaceDto> {
    return this.client
      .patch<typeof payload, RawWorkspace>(`/v1/workspaces/${workspaceId}`, payload)
      .then(toWorkspaceDto)
  }

  archiveWorkspace(workspaceId: string): Promise<WorkspaceDto> {
    return this.client
      .post<Record<string, never>, RawWorkspace>(`/v1/workspaces/${workspaceId}/archive`, {})
      .then(toWorkspaceDto)
  }

  restoreWorkspace(workspaceId: string): Promise<WorkspaceDto> {
    return this.client
      .post<Record<string, never>, RawWorkspace>(`/v1/workspaces/${workspaceId}/restore`, {})
      .then(toWorkspaceDto)
  }
}
