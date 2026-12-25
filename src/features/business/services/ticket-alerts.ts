"use client"

// The tickets nobody has touched yet, known on every page of Madar Business: one watcher asks
// the server now and then, feeds the count beside «التذاكر», and shows a note with a way to the
// ticket when a new one arrives.

import { useEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { ROUTES } from "@/constants/routes"

import type { TicketAlert } from "../types/business.types"
import { businessService } from "./business.service"

const ASK_MS = 20_000
const DOOR: Record<string, string> = {
  chat: "المحادثات",
  whatsapp: "واتساب",
  messenger: "ماسنجر",
  instagram: "إنستغرام",
  website: "الموقع",
  platform: "المنصة",
}

let count = 0
const listeners = new Set<() => void>()
let known: Set<string> | null = null
let users = 0
let timer: number | null = null
let onFresh: ((fresh: TicketAlert[]) => void) | null = null

function set(next: number) {
  if (next === count) return
  count = next
  for (const listener of listeners) listener()
}

function halt() {
  if (timer !== null) window.clearInterval(timer)
  timer = null
}

function ask() {
  businessService
    .ticketAlerts()
    .then(({ items }) => {
      const seen = known
      known = new Set(items.map((item) => item.id))
      set(items.length)
      // The first look only counts: what was already waiting is not news.
      const fresh = seen ? items.filter((item) => !seen.has(item.id)) : []
      if (fresh.length > 0) onFresh?.(fresh)
    })
    .catch((error: unknown) => {
      // The package has no tickets, or this person may not see them: nothing to watch.
      const status = (error as { status?: number; response?: { status?: number } } | null)?.status
      const inner = (error as { response?: { status?: number } } | null)?.response?.status
      if ([401, 402, 403].includes(status ?? inner ?? 0)) halt()
    })
}

function start() {
  users += 1
  if (users > 1) return
  ask()
  timer = window.setInterval(() => {
    // A tab nobody is looking at does not ask.
    if (document.visibilityState === "visible") ask()
  }, ASK_MS)
}

function stop() {
  users -= 1
  if (users > 0) return
  halt()
  known = null
  set(0)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const read = () => count
const readOnServer = () => 0

// The pages that change a ticket ask again at once, so the count follows.
export const ticketAlerts = { refresh: ask }

// Watches while `enabled` (the package has the tickets). Returns how many tickets are new.
export function useTicketAlerts(enabled: boolean): number {
  const router = useRouter()

  useEffect(() => {
    if (!enabled) return
    start()
    return stop
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    const tell = (fresh: TicketAlert[]) => {
      const first = fresh[0]
      const door = DOOR[first.source === "chat" ? (first.channel ?? "chat") : first.source]
      const more = fresh.length > 1
      toast.info(more ? `${fresh.length} تذاكر جديدة` : `تذكرة جديدة #${first.number}`, {
        description: more
          ? undefined
          : [first.subject, door ? `من ${door}` : null].filter(Boolean).join(" · "),
        duration: 15_000,
        action: {
          label: more ? "فتح التذاكر" : "فتح التذكرة",
          onClick: () =>
            router.push(more ? ROUTES.businessTickets : ROUTES.businessTicket(first.id)),
        },
      })
    }
    onFresh = tell
    return () => {
      if (onFresh === tell) onFresh = null
    }
  }, [enabled, router])

  return useSyncExternalStore(subscribe, read, readOnServer)
}
