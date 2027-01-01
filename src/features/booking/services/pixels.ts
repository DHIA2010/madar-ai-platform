// The business's own advertising pixels on its booking page: each one the business set is loaded
// once, told of the page view, and told when a booking is made -- so the business's ads can be
// measured against the bookings they bring. The ids come from the server, which keeps only ids
// in each platform's own shape. Nothing is loaded for a business that set none.

export interface BookingPixels {
  meta: string | null
  snap: string | null
  tiktok: string | null
  ga: string | null
  gtm: string | null
}

type Queue = ((...args: unknown[]) => void) & { q?: unknown[][]; loaded?: boolean }
type PixelWindow = Window & {
  fbq?: Queue
  snaptr?: Queue
  ttq?: {
    load?: (id: string) => void
    page?: () => void
    track?: (name: string, data?: unknown) => void
  } & unknown[]
  gtag?: (...args: unknown[]) => void
  dataLayer?: unknown[]
}

let loadedFor = ""

function script(src: string) {
  const tag = document.createElement("script")
  tag.async = true
  tag.src = src
  document.head.appendChild(tag)
}

// A function that keeps its calls until the platform's own script arrives and takes them.
function queue(): Queue {
  const fn: Queue = (...args: unknown[]) => {
    ;(fn.q ??= []).push(args)
  }
  return fn
}

export function loadBookingPixels(pixels: BookingPixels | null | undefined) {
  if (typeof window === "undefined" || !pixels) return
  const key = JSON.stringify(pixels)
  if (loadedFor === key) return
  loadedFor = key
  const page = window as PixelWindow
  try {
    if (pixels.meta) {
      if (!page.fbq) {
        page.fbq = queue()
        script("https://connect.facebook.net/en_US/fbevents.js")
      }
      page.fbq("init", pixels.meta)
      page.fbq("track", "PageView")
    }
    if (pixels.snap) {
      if (!page.snaptr) {
        page.snaptr = queue()
        script("https://sc-static.net/scevent.min.js")
      }
      page.snaptr("init", pixels.snap)
      page.snaptr("track", "PAGE_VIEW")
    }
    if (pixels.tiktok) {
      script(
        `https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=${encodeURIComponent(pixels.tiktok)}&lib=ttq`
      )
      const ttq = (page.ttq ??= [] as unknown as NonNullable<PixelWindow["ttq"]>)
      ;(ttq as unknown[]).push(["page"])
    }
    if (pixels.ga || pixels.gtm) {
      page.dataLayer ??= []
      page.gtag ??= (...args: unknown[]) => {
        page.dataLayer?.push(args)
      }
    }
    if (pixels.ga) {
      script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(pixels.ga)}`)
      page.gtag?.("js", new Date())
      page.gtag?.("config", pixels.ga)
    }
    if (pixels.gtm) {
      page.dataLayer?.push({ "gtm.start": Date.now(), event: "gtm.js" })
      script(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(pixels.gtm)}`)
    }
  } catch {
    // A blocked or broken pixel never gets in the way of booking.
  }
}

// A booking was made on the page: each pixel is told, with what the visit costs.
export function trackBooking(pixels: BookingPixels | null | undefined, value: number) {
  if (typeof window === "undefined" || !pixels) return
  const page = window as PixelWindow
  try {
    if (pixels.meta) page.fbq?.("track", "Schedule", { value, currency: "SAR" })
    if (pixels.snap) page.snaptr?.("track", "RESERVE", { price: value, currency: "SAR" })
    if (pixels.tiktok) {
      ;(page.ttq as unknown[] | undefined)?.push([
        "track",
        "PlaceAnOrder",
        { value, currency: "SAR" },
      ])
    }
    if (pixels.ga) page.gtag?.("event", "generate_lead", { value, currency: "SAR" })
    if (pixels.gtm) page.dataLayer?.push({ event: "booking_completed", value, currency: "SAR" })
  } catch {
    // Not reported, that is all.
  }
}
