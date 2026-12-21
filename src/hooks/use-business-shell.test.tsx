import { renderHook } from "@testing-library/react"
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

  it("is on for a Madar Business organization", () => {
    organization = { id: "company", settings: { edition: "business" } }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current).toMatchObject({ active: true, edition: true, loaded: true })
  })

  it("is never on for a Madar One organization, and forgets the old device switch", () => {
    window.localStorage.setItem("madar-shell", "business:shop-a")
    organization = { id: "shop-a", settings: {} }
    const { result } = renderHook(() => useBusinessShell())
    expect(result.current).toMatchObject({ active: false, edition: false, loaded: true })
    expect(window.localStorage.getItem("madar-shell")).toBeNull()
  })
})
