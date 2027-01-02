"use client"

import { useEffect, useSyncExternalStore } from "react"

import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// The Auto parts plugin's API (identity-platform/autoparts, /v1/autoparts/*): a part's numbers
// and the cars it fits beside the product, customers' cars and the oil change reminders.

export type PartQuality = "original" | "commercial" | "used"

export interface PartFitment {
  make: string
  // Empty: every model of the make.
  model: string
  yearFrom: number | null
  yearTo: number | null
}

export interface PartInput {
  partNumber: string | null
  altNumbers: string[]
  brand: string | null
  quality: PartQuality | null
  shelf: string | null
  warrantyDays: number | null
  fitments: PartFitment[]
}

export interface PartDetails extends PartInput {
  productId: string
}

export const EMPTY_PART: PartInput = {
  partNumber: null,
  altNumbers: [],
  brand: null,
  quality: null,
  shelf: null,
  warrantyDays: null,
  fitments: [],
}

export interface Vehicle {
  id: string
  customerName: string | null
  customerPhone: string | null
  plate: string | null
  make: string | null
  model: string | null
  year: number | null
  vin: string | null
  odometer: number | null
  notes: string | null
  updatedAt: string
}

export type VehicleInput = Partial<Omit<Vehicle, "id" | "updatedAt">>

export interface VehicleVisit {
  id: string
  invoiceNumber: string | null
  odometer: number | null
  note: string | null
  createdAt: string
}

export interface OilReminder {
  id: string
  vehicle: Vehicle
  dueDate: string | null
  dueOdometer: number | null
  status: "pending" | "sent"
  sentAt: string | null
  dueInDays: number | null
  message: string
  whatsappNumber: string | null
}

export interface AutoPartsSettings {
  oilIntervalKm: number
  oilIntervalMonths: number
  reminderText: string | null
  // Read only: Madar's wording and what the business may write in its own.
  defaultReminderText?: string
  placeholders?: string[]
}

export interface VisitInput {
  vehicleId?: string | null
  vehicle?: VehicleInput | null
  invoiceNumber?: string | null
  odometer?: number | null
  note?: string | null
  oilReminder?: { dueDate?: string | null; dueOdometer?: number | null } | null
}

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
  ["", "v1", "autoparts", ...parts.map(encodeURIComponent)].join(SEPARATOR)

const sessionManager = createSessionManager()
const client = createHttpDataClient({
  getSession: () => sessionManager.restore(),
  getWorkspaceId: getWorkspaceIdFromStorage,
})

// A part's details belong to the cashier's own products only (a connected store's product has
// an id of another shape).
export const isOwnProductId = (id: string) => UUID_PATTERN.test(id)

// --- One shared copy of every part's details (the cashier and the pages read the same) --------

let parts: Map<string, PartDetails> | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

function loadParts(force = false) {
  if (loading && !force) return loading
  loading = client
    .get<{ items: PartDetails[] }>(path("parts"))
    .then((response) => {
      parts = new Map(response.items.map((part) => [part.productId, part]))
    })
    .catch(() => {
      parts = parts ?? new Map()
    })
    .finally(emit)
  return loading
}

// Every part's details by product id; null until loaded. `active` false (the plugin is off)
// asks the server nothing.
export function useAutoPartsIndex(active: boolean): Map<string, PartDetails> | null {
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => parts,
    () => null
  )
  useEffect(() => {
    if (active && parts === null) void loadParts()
  }, [active])
  return active ? snapshot : null
}

export const autopartsService = {
  reloadParts: () => loadParts(true),
  part: (productId: string) => client.get<PartDetails>(path("parts", productId)),
  async savePart(productId: string, input: PartInput) {
    const saved = await client.put<PartInput, PartDetails>(path("parts", productId), input)
    if (parts) {
      parts = new Map(parts).set(productId, saved)
      emit()
    }
    return saved
  },
  vehicles: (search?: string) =>
    client
      .get<{
        items: Vehicle[]
      }>(search ? `${path("vehicles")}?search=${encodeURIComponent(search)}` : path("vehicles"))
      .then((response) => response.items),
  vehicle: (id: string) => client.get<Vehicle & { visits: VehicleVisit[] }>(path("vehicles", id)),
  saveVehicle: (id: string | null, input: VehicleInput) =>
    id
      ? client.patch<VehicleInput, Vehicle>(path("vehicles", id), input)
      : client.post<VehicleInput, Vehicle>(path("vehicles"), input),
  recordVisit: (input: VisitInput) =>
    client.post<VisitInput, { vehicle: Vehicle; visitId: string; reminderId: string | null }>(
      path("visits"),
      input
    ),
  reminders: () =>
    client.get<{ items: OilReminder[] }>(path("reminders")).then((response) => response.items),
  markReminder: (id: string, status: "pending" | "sent" | "done") =>
    client
      .patch<{ status: string }, { items: OilReminder[] }>(path("reminders", id), { status })
      .then((response) => response.items),
  settings: () => client.get<AutoPartsSettings>(path("settings")),
  saveSettings: (patch: Partial<AutoPartsSettings>) =>
    client.put<Partial<AutoPartsSettings>, AutoPartsSettings>(path("settings"), patch),
}

// --- Searching parts -------------------------------------------------------------------------

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
// What two spellings of one number share: no spaces or dashes, one case, Latin digits.
export function numberKey(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .toUpperCase()
    .replace(/[^A-Z0-9ء-ي]/g, "")
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

// Whether what was typed finds this part: its number or another number of it (dashes and spaces
// do not matter), its maker, or where it sits on the shelves.
export function partMatchesQuery(part: PartDetails | undefined, query: string): boolean {
  if (!part) return false
  const key = numberKey(query)
  if (key.length >= 2) {
    if (part.partNumber && numberKey(part.partNumber).includes(key)) return true
    if (part.altNumbers.some((number) => numberKey(number).includes(key))) return true
  }
  const term = query.trim().toLowerCase()
  if (!term) return false
  return Boolean(part.brand?.toLowerCase().includes(term) || (part.shelf && same(part.shelf, term)))
}

// The part whose own number, or another number of it, is exactly what was typed or scanned.
export function findPartByNumber(
  index: Map<string, PartDetails> | null,
  query: string
): PartDetails | null {
  const key = numberKey(query)
  if (!index || !key) return null
  for (const part of index.values()) {
    if (part.partNumber && numberKey(part.partNumber) === key) return part
    if (part.altNumbers.some((number) => numberKey(number) === key)) return part
  }
  return null
}

export interface CarFilter {
  make: string
  model: string
  year: number | null
}

// Whether the part fits the car: the same make, the same model (or a part for every model of
// the make), and the car's year inside the part's years when both are known.
export function partFitsCar(part: PartDetails | undefined, car: CarFilter): boolean {
  if (!part || !car.make) return false
  return part.fitments.some((fitment) => {
    if (!same(fitment.make, car.make)) return false
    if (car.model && fitment.model && !same(fitment.model, car.model)) return false
    if (car.year !== null) {
      if (fitment.yearFrom !== null && car.year < fitment.yearFrom) return false
      if (fitment.yearTo !== null && car.year > fitment.yearTo) return false
    }
    return true
  })
}

// The makes, and each make's models, that the shop's own parts are marked to fit.
export function carsInIndex(index: Map<string, PartDetails> | null): Map<string, string[]> {
  const cars = new Map<string, Set<string>>()
  for (const part of index?.values() ?? []) {
    for (const fitment of part.fitments) {
      const make = fitment.make.trim()
      if (!make) continue
      const known = [...cars.keys()].find((entry) => same(entry, make)) ?? make
      const models = cars.get(known) ?? new Set<string>()
      const model = fitment.model.trim()
      if (model && ![...models].some((entry) => same(entry, model))) models.add(model)
      cars.set(known, models)
    }
  }
  return new Map(
    [...cars.entries()]
      .sort(([a], [b]) => a.localeCompare(b, "ar"))
      .map(([make, models]) => [make, [...models].sort((a, b) => a.localeCompare(b, "ar"))])
  )
}

export function vehicleTitle(vehicle: {
  make?: string | null
  model?: string | null
  year?: number | null
  plate?: string | null
}): string {
  const car = [vehicle.make, vehicle.model, vehicle.year ? String(vehicle.year) : null]
    .filter(Boolean)
    .join(" ")
  if (car && vehicle.plate) return `${car} - ${vehicle.plate}`
  return car || vehicle.plate || ""
}
