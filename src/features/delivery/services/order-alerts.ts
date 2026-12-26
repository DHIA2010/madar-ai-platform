"use client"

// The online orders waiting for the shop, known on every page of Madar: one watcher asks the
// server every few seconds, rings when a new order arrives (and again while one still waits),
// and feeds the count in the side menu and in the cashier.

import { useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { useLocale } from "next-intl"
import { toast } from "sonner"

import { ROUTES } from "@/constants/routes"

import { soundChannel } from "@/features/menu"

import type { DeliveryAlerts } from "../types/delivery.types"
import { deliveryService } from "./delivery.service"

const SOUND_KEY = "madar-delivery-sound"
const ASK_MS = 8000
// An order nobody accepted rings again this often.
const REMIND_MS = 30_000

export interface DeliveryOrderAlerts {
  // New orders not yet accepted.
  orders: number
  sound: boolean
}

const QUIET: DeliveryOrderAlerts = { orders: 0, sound: true }

let snapshot: DeliveryOrderAlerts = QUIET
const listeners = new Set<() => void>()
let known: Set<string> | null = null
let channel: ReturnType<typeof soundChannel> | null = null
let users = 0
let timer: number | null = null
let lastRing = 0
let onFresh: ((fresh: DeliveryAlerts["orders"]) => void) | null = null

function set(next: Partial<DeliveryOrderAlerts>) {
  const merged = { ...snapshot, ...next }
  if (merged.orders === snapshot.orders && merged.sound === snapshot.sound) return
  snapshot = merged
  for (const listener of listeners) listener()
}

function ring() {
  if (!snapshot.sound || !channel) return
  channel.play("order")
  lastRing = Date.now()
}

// The latest look at what is waiting, from this watcher or from the orders board itself.
function feed(now: DeliveryAlerts) {
  const ids = new Set(now.orders.map((order) => order.id))
  const seen = known
  known = ids
  set({ orders: now.orders.length })
  if (seen) {
    const fresh = now.orders.filter((order) => !seen.has(order.id))
    if (fresh.length > 0) {
      ring()
      onFresh?.(fresh)
      return
    }
  }
  if (now.orders.length > 0 && Date.now() - lastRing >= REMIND_MS) ring()
}

function ask() {
  deliveryService
    .alerts()
    .then(feed)
    .catch(() => undefined)
}

function onTouch() {
  if (snapshot.sound) channel?.wake()
}

function start() {
  users += 1
  if (users > 1) return
  channel = soundChannel()
  let sound = true
  try {
    sound = window.localStorage.getItem(SOUND_KEY) !== "0"
  } catch {
    sound = true
  }
  set({ sound })
  if (sound) channel.wake()
  document.addEventListener("pointerdown", onTouch)
  document.addEventListener("keydown", onTouch)
  ask()
  timer = window.setInterval(ask, ASK_MS)
}

function stop() {
  users -= 1
  if (users > 0) return
  if (timer !== null) window.clearInterval(timer)
  timer = null
  document.removeEventListener("pointerdown", onTouch)
  document.removeEventListener("keydown", onTouch)
  channel?.close()
  channel = null
  known = null
  lastRing = 0
  snapshot = QUIET
}

export const deliveryOrderAlerts = {
  feed,
  refresh: ask,
  // The staff's own switch, remembered on this device until they change it.
  setSound(on: boolean) {
    set({ sound: on })
    // This press is a touch: the sound plays once so the staff hear what it is like.
    if (on) ring()
    try {
      window.localStorage.setItem(SOUND_KEY, on ? "1" : "0")
    } catch {
      // Not remembered on this device; it still works for this visit.
    }
  },
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const read = () => snapshot
const readOnServer = () => QUIET

// Watches while `enabled` (the shop has the add-on on and this person works the cashier).
export function useDeliveryOrderAlerts(enabled: boolean): DeliveryOrderAlerts {
  const router = useRouter()
  const ar = useLocale() === "ar"

  useEffect(() => {
    if (!enabled) return
    start()
    return stop
  }, [enabled])

  // Away from the orders board, a new order also shows as a note with a way there.
  useEffect(() => {
    if (!enabled) return
    const tell = (fresh: DeliveryAlerts["orders"]) => {
      if (window.location.pathname.replace(/\/$/, "") === ROUTES.delivery) return
      const order = fresh[0]
      if (!order) return
      toast.info(
        ar ? `طلب أونلاين جديد رقم ${order.number}` : `New online order #${order.number}`,
        {
          description: `${order.customer} · ${
            order.type === "delivery" ? (ar ? "توصيل" : "Delivery") : ar ? "استلام" : "Pickup"
          }`,
          duration: 15_000,
          action: {
            label: ar ? "فتح الطلبات" : "Open orders",
            onClick: () => router.push(ROUTES.delivery),
          },
        }
      )
    }
    onFresh = tell
    return () => {
      if (onFresh === tell) onFresh = null
    }
  }, [enabled, ar, router])

  return useSyncExternalStore(subscribe, read, readOnServer)
}
