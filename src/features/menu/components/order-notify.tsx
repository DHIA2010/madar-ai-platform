"use client"

// "Tell me when my order is ready": a notification on the customer's phone even when the menu
// is closed or behind another app. The phone only asks "Allow?" after a tap, so the customer
// switches it on here, for this one order. Where a phone cannot do it from the browser (an
// iPhone, outside a page saved to its home screen), the customer is told to keep the page
// open instead, where the sound still works.

import { useEffect, useState } from "react"
import { BellRing, Check, Loader2 } from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { menuService } from "../services/menu.service"

type State = "checking" | "unsupported" | "blocked" | "off" | "on"

const supported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window

// The key as the bytes a phone's push service asks for.
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const padded = key.replace(/-/g, "+").replace(/_/g, String.fromCharCode(47))
  const raw = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}

// A worker just registered needs a moment before it can take a subscription.
const working = (registration: ServiceWorkerRegistration) =>
  new Promise<void>((resolve) => {
    if (registration.active) return resolve()
    const worker = registration.installing ?? registration.waiting
    if (!worker) return resolve()
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve()
    })
  })

const remembered = (token: string) => {
  try {
    return window.localStorage.getItem(`madar-menu-push:${token}`) === "1"
  } catch {
    return false
  }
}

export function OrderNotify({
  slug,
  token,
  w,
  accent,
  onAccent,
}: {
  slug: string
  token: string
  w: (arabic: string, english: string) => string
  accent: string
  onAccent: string
}) {
  const [state, setState] = useState<State>("checking")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const found: State = !supported()
      ? "unsupported"
      : Notification.permission === "denied"
        ? "blocked"
        : Notification.permission === "granted" && remembered(token)
          ? "on"
          : "off"
    // Read from the phone after the page is drawn, so the server's page and the phone's agree.
    const timer = window.setTimeout(() => setState(found), 0)
    return () => window.clearTimeout(timer)
  }, [token])

  const switchOn = async () => {
    setBusy(true)
    setFailed(false)
    try {
      // Asked first, straight from the tap: a phone ignores a question that comes later.
      const answer = await Notification.requestPermission()
      if (answer !== "granted") {
        setState(answer === "denied" ? "blocked" : "off")
        return
      }
      const registration = await navigator.serviceWorker.register(ROUTES.menuServiceWorker.script, {
        scope: ROUTES.menuServiceWorker.scope(encodeURIComponent(slug)),
      })
      await working(registration)
      const publicKey = await menuService.publicPushKey()
      if (!publicKey) throw new Error("no key")
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(publicKey),
        }))
      const saved = await menuService.publicPushOn(token, subscription.toJSON())
      if (!saved.ok) throw new Error("not saved")
      try {
        window.localStorage.setItem(`madar-menu-push:${token}`, "1")
      } catch {
        // Private browsing: it still works for this order.
      }
      setState("on")
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (state === "checking") return null
  if (state === "on") {
    return (
      <p className="mt-3 flex items-center gap-2 rounded-[16px] bg-emerald-500/10 px-4 py-3 text-[13px] leading-5 font-bold text-emerald-600">
        <Check className="size-4 shrink-0" strokeWidth={3} />
        {w(
          "سنرسل لك إشعارًا عند جاهزية طلبك، حتى لو أغلقت الصفحة.",
          "We'll notify you when your order is ready, even if you close this page."
        )}
      </p>
    )
  }
  if (state === "unsupported" || state === "blocked") {
    return (
      <p className="mt-3 flex items-center gap-2 rounded-[16px] bg-[var(--soft)] px-4 py-3 text-[12.5px] leading-5 font-bold text-[var(--muted)]">
        <BellRing className="size-4 shrink-0" />
        {w(
          "أبقِ هذه الصفحة مفتوحة لتسمع تنبيه جاهزية طلبك.",
          "Keep this page open to hear when your order is ready."
        )}
      </p>
    )
  }
  return (
    <div className="mt-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void switchOn()}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-[14px] font-extrabold disabled:opacity-70"
        style={{ background: accent, color: onAccent }}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <BellRing className="size-4" />}
        {w("نبّهني عند جاهزية طلبي", "Notify me when my order is ready")}
      </button>
      {failed ? (
        <p className="mt-2 text-center text-[12.5px] font-bold text-[var(--muted)]">
          {w(
            "تعذر تفعيل الإشعارات. أبقِ الصفحة مفتوحة لتسمع التنبيه.",
            "Notifications couldn't be switched on. Keep the page open to hear the alert."
          )}
        </p>
      ) : null}
    </div>
  )
}
