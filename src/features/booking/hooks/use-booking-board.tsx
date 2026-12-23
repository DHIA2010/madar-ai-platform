"use client"

// What the calendar, the list and the overview share: the services and providers, and the two
// windows a booking is taken and handled in. A screen asks for `openNew` or `openDetails`, puts
// `windows` somewhere in its output, and reloads its own bookings whenever `version` changes.

import { useCallback, useEffect, useState } from "react"

import { BookingDetails } from "../components/booking-details"
import { BookingDialog } from "../components/booking-dialog"
import { bookingService } from "../services/booking.service"
import type { Booking } from "../types/booking.types"
import { useLoad } from "./use-booking"

// Where a new booking starts from: a spot on the calendar, or someone on the waiting list.
export interface NewBooking {
  date?: string
  providerId?: string
  serviceId?: string
  customerName?: string
  customerPhone?: string
  // The time pressed on the calendar ("HH:MM").
  time?: string
}

// How often an open screen asks again, so an online booking shows up by itself.
const REFRESH_MS = 45_000

export function useBookingBoard() {
  const base = useLoad(
    () =>
      Promise.all([
        bookingService.services(),
        bookingService.providers(),
        bookingService.settings(),
      ]).then(([services, providers, settings]) => ({ services, providers, settings })),
    []
  )
  const [version, setVersion] = useState(0)
  const [creating, setCreating] = useState<NewBooking | null>(null)
  // What to do once the booking being taken is saved (the waiting list closes its entry).
  const [afterSave, setAfterSave] = useState<(() => void) | null>(null)
  const [moving, setMoving] = useState<Booking | null>(null)
  const [viewing, setViewing] = useState<Booking | null>(null)
  const bump = useCallback(() => setVersion((value) => value + 1), [])

  // A screen left open at reception stays true: it asks again every little while, and at once
  // when the person comes back to it -- never while it is hidden.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") bump()
    }
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener("visibilitychange", refresh)
    window.addEventListener("focus", refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
      window.removeEventListener("focus", refresh)
    }
  }, [bump])

  const services = base.data?.services ?? []
  const providers = base.data?.providers ?? []

  const windows = (
    <>
      <BookingDialog
        open={creating !== null || moving !== null}
        onClose={() => {
          setCreating(null)
          setMoving(null)
        }}
        onSaved={(saved) => {
          bump()
          if (moving) setViewing(saved)
          else afterSave?.()
          setAfterSave(null)
        }}
        services={services}
        providers={providers}
        initial={creating ?? undefined}
        moving={moving}
      />
      <BookingDetails
        booking={moving ? null : viewing}
        businessName={base.data?.settings.displayName ?? null}
        onClose={() => setViewing(null)}
        onChanged={(changed) => {
          setViewing(changed)
          bump()
        }}
        onMove={(booking) => setMoving(booking)}
        onBookAgain={(booking) => {
          setViewing(null)
          setAfterSave(null)
          setCreating({
            serviceId: booking.serviceId,
            providerId: booking.providerId,
            customerName: booking.customerName,
            customerPhone: booking.customerPhone ?? undefined,
          })
        }}
      />
    </>
  )

  return {
    ready: base.data !== null,
    failed: base.failed,
    reload: base.reload,
    services,
    providers,
    settings: base.data?.settings ?? null,
    version,
    openNew: (initial: NewBooking = {}, then?: () => void) => {
      setAfterSave(then ? () => then : null)
      setCreating(initial)
    },
    // Shown at once from the list, then as it stands now: the customer may have cancelled or
    // moved it since the list was read.
    openDetails: (booking: Booking) => {
      setViewing(booking)
      bookingService
        .booking(booking.id)
        .then((fresh) => setViewing((current) => (current?.id === fresh.id ? fresh : current)))
        .catch(() => undefined)
    },
    windows,
  }
}
