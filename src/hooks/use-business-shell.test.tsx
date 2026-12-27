import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useBusinessShell } from "./use-business-shell"

let organization: { id: string; settings: Record<string, unknown> } | null = null

vi.mock("@/features/workspace", () => ({
  useWorkspace: () => ({ currentOrganization: organization }),
}))

// One platform (27 December 2026): there is no separate Madar Business menu or look any more.
describe("useBusinessShell", () => {
  beforeEach(() => {
    window.localStorage.clear()
    organization = null
  })

  it("is off even for an account that was Madar Business", () => {
    organization = { id: "company", settings: { edition: "business" } }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current).toMatchObject({ active: false, edition: false, loaded: true })
  })

  it("forgets the old device switches", () => {
    window.localStorage.setItem("madar-shell", "business:shop-a")
    window.localStorage.setItem("madar-door", "business")
    organization = { id: "shop-a", settings: {} }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current).toMatchObject({ active: false, edition: false, loaded: true })
    expect(window.localStorage.getItem("madar-shell")).toBeNull()
    expect(window.localStorage.getItem("madar-door")).toBeNull()
  })
})
