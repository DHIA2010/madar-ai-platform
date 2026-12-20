import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useBusinessShell } from "./use-business-shell"

let organization: { id: string; settings: Record<string, unknown> } | null = null

vi.mock("@/features/workspace", () => ({
  useWorkspace: () => ({ currentOrganization: organization }),
}))

describe("useBusinessShell", () => {
  beforeEach(() => {
    window.localStorage.clear()
    organization = null
  })

  it("is always on for a Madar Business organization", () => {
    organization = { id: "company", settings: { edition: "business" } }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current).toMatchObject({ active: true, edition: true, loaded: true })
  })

  it("is remembered for the account that opened it, not for the browser", () => {
    organization = { id: "shop-a", settings: {} }
    const first = renderHook(() => useBusinessShell())
    expect(first.result.current.active).toBe(false)
    act(() => first.result.current.enter())
    expect(first.result.current.active).toBe(true)
    first.unmount()

    // Another Madar One account signs in on the same browser: it opens in Madar One.
    organization = { id: "shop-b", settings: {} }
    const second = renderHook(() => useBusinessShell())
    expect(second.result.current.active).toBe(false)
    second.unmount()

    // The first account comes back: still in Madar Business, until it leaves.
    organization = { id: "shop-a", settings: {} }
    const back = renderHook(() => useBusinessShell())
    expect(back.result.current.active).toBe(true)
    act(() => back.result.current.leave())
    expect(back.result.current.active).toBe(false)
  })

  it("does not treat the old browser-wide mark as any account's", () => {
    window.localStorage.setItem("madar-shell", "business")
    organization = { id: "shop-a", settings: {} }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current.active).toBe(false)
  })
})
