"use client"

// What is waiting for the staff, known on every page of Madar: the new orders not yet accepted
// and the tables calling. One watcher asks the server every few seconds, rings when something
// new arrives (and again while an order still waits), and feeds the count in the sidebar.

import { useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { useLocale } from "next-intl"
import { toast } from "sonner"

import { ROUTES } from "@/constants/routes"

import { soundChannel } from "./chime"
import { menuService } from "./menu.service"

const SOUND_KEY = "madar-menu-sound"
const ASK_MS = 8000
// What still waits (an order not accepted, a table calling) rings again this often.
const REMIND_MS = 30_000

export interface WaitingNow {
  orders: Array<{ id: string; number: number; place: string | null; total: number }>
  calls: Array<{ id: string; tableName: string; kind: "waiter" | "bill" }>
}

export interface OrderAlerts {
  // New orders not yet accepted.
  orders: number
  // Tables calling for the waiter or the bill.
  calls: number
  sound: boolean
  // The sound is on, but the browser holds it until the page is touched once.
  blocked: boolean
}

const QUIET: OrderAlerts = { orders: 0, calls: 0, sound: true, blocked: false }

let snapshot: OrderAlerts = QUIET
const listeners = new Set<() => void>()
let known: Set<string> | null = null
let channel: ReturnType<typeof soundChannel> | null = null
let users = 0
let timer: number | null = null
let lastRing = 0
let onFresh: ((fresh: WaitingNow) => void) | null = null

function set(next: Partial<OrderAlerts>) {
  const merged = { ...snapshot, ...next }
  if (
    merged.orders === snapshot.orders &&
    merged.calls === snapshot.calls &&
    merged.sound === snapshot.sound &&
    merged.blocked === snapshot.blocked
  ) {
    return
  }
  snapshot = merged
  for (const listener of listeners) listener()
}

function ring() {
  if (!snapshot.sound || !channel) return
  channel.play("order")
  lastRing = Date.now()
}

// The latest look at what is waiting, from this watcher or from the orders board itself.
function feed(now: WaitingNow) {
  const ids = new Set([...now.orders.map((order) => order.id), ...now.calls.map((call) => call.id)])
  const seen = known
  known = ids
  set({ orders: now.orders.length, calls: now.calls.length })
  if (seen) {
    const fresh: WaitingNow = {
      orders: now.orders.filter((order) => !seen.has(order.id)),
      calls: now.calls.filter((call) => !seen.has(call.id)),
    }
    if (fresh.orders.length > 0 || fresh.calls.length > 0) {
      ring()
      onFresh?.(fresh)
      return
    }
  }
  // An order nobody accepted, or a table still waiting for the waiter or its bill.
  const waiting = now.orders.length > 0 || now.calls.length > 0
  if (waiting && Date.now() - lastRing >= REMIND_MS) ring()
}

function ask() {
  menuService
    .alerts()
    .then(feed)
    .catch(() => undefined)
}

function recheck() {
  set({ blocked: snapshot.sound && channel !== null && !channel.awake() })
}

function onTouch() {
  if (snapshot.sound) channel?.wake()
  window.setTimeout(recheck, 300)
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
  window.setTimeout(recheck, 600)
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

export const orderAlerts = {
  feed,
  refresh: ask,
  // The staff's own switch, remembered on this device until they change it.
  setSound(on: boolean) {
    set({ sound: on })
    // This press is a touch: the sound plays once so the staff hear what it is like.
    if (on) ring()
    window.setTimeout(recheck, 300)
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

// Watches while `enabled` (the business has the menu and this person works its orders).
export function useOrderAlerts(enabled: boolean): OrderAlerts {
  const router = useRouter()
  const ar = useLocale() === "ar"

  useEffect(() => {
    if (!enabled) return
    start()
    return stop
  }, [enabled])

  // Away from the orders board, something new also shows as a note with a way there.
  useEffect(() => {
    if (!enabled) return
    const tell = (fresh: WaitingNow) => {
      if (window.location.pathname.startsWith(ROUTES.menuOrders)) return
      const order = fresh.orders[0]
      const call = fresh.calls[0]
      const title = order
        ? ar
          ? `طلب جديد من المنيو رقم ${order.number}`
          : `New menu order #${order.number}`
        : call
          ? ar
            ? `${call.tableName} ${call.kind === "bill" ? "تطلب الحساب" : "تطلب النادل"}`
            : `${call.tableName} is asking for the ${call.kind === "bill" ? "bill" : "waiter"}`
          : null
      if (!title) return
      toast.info(title, {
        description: order?.place ?? undefined,
        duration: 15_000,
        action: {
          label: ar ? "فتح الطلبات" : "Open orders",
          onClick: () => router.push(ROUTES.menuOrders),
        },
      })
    }
    onFresh = tell
    return () => {
      if (onFresh === tell) onFresh = null
    }
  }, [enabled, ar, router])

  return useSyncExternalStore(subscribe, read, readOnServer)
}
