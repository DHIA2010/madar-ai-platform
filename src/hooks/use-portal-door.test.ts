// Each portal's own addresses wear that portal, whatever this device opened last.
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { rememberPortalDoor, signInPathFrom, usePortalDoor } from "./use-portal-door"

const at = (path: string) => window.history.pushState({}, "", path)
const door = () => renderHook(() => usePortalDoor()).result.current

afterEach(() => {
  window.localStorage.clear()
  at("/")
})

describe("the portal's door", () => {
  it("shows Madar One at Madar One's own sign-in and sign-up addresses", () => {
    rememberPortalDoor("booking")
    at("/auth/basic/login/")
    expect(door()).toBe("one")
    // And the device follows it from then on.
    at("/auth/basic/forgot-password/")
    expect(door()).toBe("one")

    rememberPortalDoor("booking")
    at("/auth/basic/register/")
    expect(door()).toBe("one")
  })

  it("shows Madar Booking at its own addresses and on its links", () => {
    at("/auth/booking/login/")
    expect(door()).toBe("booking")
    window.localStorage.clear()
    // A link from one of Madar Booking's emails.
    at("/auth/basic/login/?product=booking")
    expect(door()).toBe("booking")
  })

  it("shows Madar POS at its own addresses, and sends its signed-out visitor back to them", () => {
    at("/auth/pos/register/")
    expect(door()).toBe("pos")
    at("/auth/basic/verify-email/?token=abc")
    expect(door()).toBe("pos")
    expect(signInPathFrom("/pos/")).toBe("/auth/pos/login")
    at("/auth/basic/login/?product=pos")
    expect(door()).toBe("pos")
    at("/auth/basic/login/")
    expect(door()).toBe("one")
  })

  it("keeps the remembered portal on the pages every portal shares", () => {
    rememberPortalDoor("booking")
    at("/auth/basic/forgot-password/")
    expect(door()).toBe("booking")
    at("/auth/basic/verify-email/?token=abc")
    expect(door()).toBe("booking")
  })

  it("sends a signed-out visitor to the sign-in page of the portal last used", () => {
    expect(signInPathFrom("/booking/calendar/")).toBe("/auth/basic/login")
    rememberPortalDoor("booking")
    expect(signInPathFrom("/booking/calendar/")).toBe("/auth/booking/login")
    // Madar's own staff console has no portal.
    expect(signInPathFrom("/madar-admin/customers/")).toBe("/auth/basic/login")
  })
})
