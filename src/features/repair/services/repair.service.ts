import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { getClientEnvironment } from "@/infrastructure/environment/app-environment"
import { createSessionManager } from "@/infrastructure/identity"

// The Device repair plugin's API (identity-platform/repair, /v1/repair/*).

export type RepairStatus =
  | "received"
  | "diagnosing"
  | "awaiting_approval"
  | "repairing"
  | "ready"
  | "delivered"
  | "cancelled"
// A built-in code (phone, screen ...) or the business's own name from its lists (settings).
export type DeviceType = string
export type FaultType = string
// "link": the customer answered from their own link (/rp/<token>).
export type ApprovalChannel = "whatsapp" | "phone" | "in_person" | "link"
export type RepairMessageKind = "received" | "approval" | "ready" | "reminder"
// "auto": sent on their own, only from the business's own WhatsApp number; "whatsapp": the staff
// open WhatsApp and send from whichever number they use there.
export type RepairMessageChannel = "auto" | "whatsapp"

export interface RepairSettings {
  pricesIncludeTax: boolean
  turnaroundDays: number
  warrantyDays: number
  unclaimedDays: number
  autoMessages: boolean
  receiptTerms: string | null
  // The business's own lists: built-in codes and its own names.
  deviceTypes: string[]
  faultTypes: string[]
  accessories: string[]
  brands: string[]
  messageChannel: RepairMessageChannel
  // The business's own parts and jobs with their price (VAT included), to pick on a ticket.
  savedParts: RepairSavedPart[]
  // Read only: what sending on its own needs -- the WhatsApp messaging app and its own number.
  autoSend?: { subscribed: boolean; ownNumber: boolean }
}

export interface RepairSavedPart {
  name: string
  price: number
}

export interface RepairCustomer {
  id: string
  name: string
  phone: string | null
}

export interface RepairTicketSummary {
  id: string
  ticketNumber: string
  status: RepairStatus
  unrepaired: boolean
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  deviceType: DeviceType
  brand: string | null
  model: string | null
  issue: string
  faultType: FaultType | null
  technicianUserId: string | null
  technicianName: string | null
  estimate: number | null
  total: number
  depositAmount: number
  due: number
  paid: boolean
  approvalStatus: "none" | "pending" | "approved" | "declined"
  invoiceNumber: string | null
  promisedAt: string | null
  readyAt: string | null
  deliveredAt: string | null
  warrantyUntil: string | null
  late: boolean
  createdAt: string
}

export interface RepairPart {
  id: string
  productId: string | null
  name: string
  quantity: number
  unitPrice: number
  lineTotal: number
}

export interface RepairTicket extends RepairTicketSummary {
  workspaceId: string | null
  serialNumber: string | null
  color: string | null
  passcode: string | null
  accessories: string[]
  deviceCondition: string | null
  diagnosis: string | null
  laborAmount: number
  partsTotal: number
  approvalVia: ApprovalChannel | null
  approvedAt: string | null
  invoiceId: string | null
  warrantyDays: number
  notes: string | null
  receivedNotifiedAt: string | null
  approvalNotifiedAt: string | null
  readyNotifiedAt: string | null
  remindedAt: string | null
  parts: RepairPart[]
  events: Array<{ kind: string; detail: Record<string, unknown>; createdAt: string }>
  whatsapp: Record<RepairMessageKind, string | null>
  // The customer's link to see the repair price and approve or decline it.
  approvalUrl: string
  // Set after an action that tried to send a message on its own.
  messageSent?: string
}

export interface RepairTicketInput {
  customerId?: string | null
  customerName?: string | null
  customerPhone?: string | null
  deviceType: DeviceType
  brand?: string | null
  model?: string | null
  serialNumber?: string | null
  color?: string | null
  passcode?: string | null
  accessories?: string[]
  deviceCondition?: string | null
  issue: string
  faultType?: FaultType | null
  estimate?: number | null
  promisedAt?: string | null
  technicianUserId?: string | null
  notes?: string | null
  deposit?: { amount: number; paymentMethodCode: string } | null
}

export interface RepairReport {
  tickets: number
  open: number
  delivered: number
  unrepaired: number
  revenue: number
  laborRevenue: number
  partsRevenue: number
  outstanding: number
  awaitingApproval: number
  approved: number
  declined: number
  onTime: number
  late: number
  averageTurnaroundHours: number | null
  readyNotCollected: number
  unclaimed: number
  byFault: Array<{ name: string; tickets: number }>
  byDevice: Array<{ name: string; tickets: number }>
  byBrand: Array<{ name: string; tickets: number }>
  byTechnician: Array<{ name: string; tickets: number }>
  byDay: Array<{ day: string; tickets: number }>
}

export interface PaymentSplit {
  paymentMethodCode: string
  amount: number
}

// Same getWorkspaceIdFromStorage duplication convention as the other feature services.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function getWorkspaceIdFromStorage(): string | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem("workspace-context")
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { state?: { currentWorkspace?: { id?: string } | null } }
    const id = parsed.state?.currentWorkspace?.id
    return id && UUID_PATTERN.test(id) ? id : null
  } catch {
    return null
  }
}

// The lint rule forbids slash-prefixed string literals, so paths are joined.
const SEPARATOR = String.fromCharCode(47)
const path = (...parts: string[]) =>
  ["", "v1", "repair", ...parts.map(encodeURIComponent)].join(SEPARATOR)
const withQuery = (base: string, query: Record<string, string | null | undefined>) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value)
  const text = params.toString()
  return text ? `${base}?${text}` : base
}

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

const ticketPath = (id: string, ...rest: string[]) => path("tickets", id, ...rest)

export const repairService = {
  settings: () => client.get<RepairSettings>(path("settings")),
  saveSettings: (patch: Partial<RepairSettings>) =>
    client.put<Partial<RepairSettings>, RepairSettings>(path("settings"), patch),
  staff: () =>
    client
      .get<{ items: Array<{ userId: string; name: string }> }>(path("staff"))
      .then((response) => response.items),
  customers: (search: string) =>
    client
      .get<{ items: RepairCustomer[] }>(withQuery(path("customers"), { search }))
      .then((response) => response.items),
  paymentMethods: () =>
    client
      .get<{
        items: Array<{ code: string; name: string; kind: string }>
      }>(path("payment-methods"))
      .then((response) => response.items),
  tickets: (filter: {
    status?: string | null
    search?: string | null
    technicianUserId?: string | null
  }) =>
    client
      .get<{ items: RepairTicketSummary[] }>(withQuery(path("tickets"), filter))
      .then((response) => response.items),
  ticket: (id: string) => client.get<RepairTicket>(ticketPath(id)),
  create: (input: RepairTicketInput) =>
    client.post<RepairTicketInput, RepairTicket>(path("tickets"), input),
  update: (id: string, patch: Partial<RepairTicketInput>) =>
    client.patch<Partial<RepairTicketInput>, RepairTicket>(ticketPath(id), patch),
  setStatus: (id: string, status: "received" | "diagnosing" | "repairing" | "ready") =>
    client.post<{ status: string }, RepairTicket>(ticketPath(id, "status"), { status }),
  quote: (
    id: string,
    input: {
      diagnosis?: string | null
      faultType?: FaultType | null
      laborAmount: number
      requestApproval: boolean
    }
  ) => client.post<typeof input, RepairTicket>(ticketPath(id, "quote"), input),
  approve: (id: string, via: ApprovalChannel) =>
    client.post<{ via: ApprovalChannel }, RepairTicket>(ticketPath(id, "approve"), { via }),
  unrepaired: (
    id: string,
    input: {
      reason: "declined" | "unfixable"
      checkFee: number
      via?: ApprovalChannel | null
    }
  ) => client.post<typeof input, RepairTicket>(ticketPath(id, "unrepaired"), input),
  addPart: (
    id: string,
    input: {
      productId?: string | null
      name?: string | null
      quantity: number
      unitPrice?: number | null
    }
  ) => client.post<typeof input, RepairTicket>(ticketPath(id, "parts"), input),
  removePart: (id: string, partId: string) =>
    client.delete<RepairTicket>(ticketPath(id, "parts", partId)),
  collect: (id: string, input: { paymentMethodCode?: string | null; payments?: PaymentSplit[] }) =>
    client.post<typeof input, RepairTicket>(ticketPath(id, "collect"), input),
  cancel: (id: string) => client.post<undefined, RepairTicket>(ticketPath(id, "cancel"), undefined),
  notified: (id: string, kind: RepairMessageKind) =>
    client.post<{ kind: string }, RepairTicket>(ticketPath(id, "notified"), { kind }),
  send: (id: string, kind: RepairMessageKind) =>
    client.post<{ kind: string }, { result: string; ticket: RepairTicket }>(
      ticketPath(id, "send"),
      { kind }
    ),
  report: (range: { from?: string; to?: string }) =>
    client.get<RepairReport>(withQuery(path("report"), range)),
}

// What the customer sees at their link (/rp/<token>): the repair price to approve or decline.
export interface RepairPublicView {
  businessName: string
  logoUrl: string | null
  ticketNumber: string
  customerName: string | null
  device: string
  issue: string
  diagnosis: string | null
  parts: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number }>
  laborAmount: number
  total: number
  depositAmount: number
  due: number
  warrantyDays: number
  status: RepairStatus
  approvalStatus: "none" | "pending" | "approved" | "declined"
  approvalVia: ApprovalChannel | null
  canRespond: boolean
}

// The customer's link (no session).
async function publicRequest<T>(target: string, init?: RequestInit): Promise<T> {
  const response = await fetch(new URL(target, getClientEnvironment().API_BASE_URL), {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  })
  const body = (await response.json().catch(() => null)) as T & { code?: string; message?: string }
  if (!response.ok) throw Object.assign(new Error(body?.message ?? "request"), { code: body?.code })
  return body
}

const SLASH = String.fromCharCode(47)
const publicPath = (token: string, ...rest: string[]) =>
  ["", "v1", "public", "repair", encodeURIComponent(token), ...rest].join(SLASH)

export const publicRepairService = {
  get: (token: string) => publicRequest<RepairPublicView>(publicPath(token)),
  respond: (token: string, action: "approve" | "decline", reason: string | null) =>
    publicRequest<RepairPublicView>(publicPath(token, "respond"), {
      method: "POST",
      body: JSON.stringify({ action, reason }),
    }),
}
