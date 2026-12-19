import { render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SavedViews } from "./crm-filters"

const { listViews } = vi.hoisted(() => ({ listViews: vi.fn() }))
vi.mock("../services", () => ({
  crmService: { listViews, saveView: vi.fn(), deleteView: vi.fn() },
}))

const KEY = "madar-crm-view:leads"
const VIEW = { id: "v1", name: "نموذج الموقع", page: "leads", definition: {}, createdBy: null }

describe("saved views keep the page as it was left", () => {
  beforeEach(() => {
    window.localStorage.clear()
    listViews.mockReset()
    listViews.mockResolvedValue([VIEW])
  })

  it("opens as usual when nothing was kept, then keeps each change (not the search)", async () => {
    const onApply = vi.fn()
    const { rerender } = render(
      <SavedViews page="leads" current={{ search: "", source: "all" }} onApply={onApply} />
    )
    await waitFor(() => expect(listViews).toHaveBeenCalled())
    expect(onApply).not.toHaveBeenCalled()

    rerender(
      <SavedViews page="leads" current={{ search: "كوفي", source: "snapchat" }} onApply={onApply} />
    )
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(KEY) ?? "{}").state).toEqual({
        source: "snapchat",
      })
    )
  })

  it("puts the kept filters and the chosen view's name back after a refresh", async () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ activeId: "v1", state: { source: "snapchat", groupBy: "owner" } })
    )
    const onApply = vi.fn()
    render(<SavedViews page="leads" current={{ search: "", source: "all" }} onApply={onApply} />)

    await waitFor(() =>
      expect(onApply).toHaveBeenCalledWith({ source: "snapchat", groupBy: "owner" })
    )
    expect(await screen.findByText("نموذج الموقع")).toBeTruthy()
    // What was kept is still there: opening the page did not wipe it with the page's defaults.
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "{}").activeId).toBe("v1")
  })

  it("survives a kept value that cannot be read", async () => {
    window.localStorage.setItem(KEY, "not json")
    const onApply = vi.fn()
    render(<SavedViews page="leads" current={{ search: "" }} onApply={onApply} />)
    await waitFor(() => expect(listViews).toHaveBeenCalled())
    expect(onApply).not.toHaveBeenCalled()
  })
})
