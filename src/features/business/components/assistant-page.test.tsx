import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ROUTES } from "@/constants/routes"

import type { InboxSettings, KnowledgeList, KnowledgeSource } from "../types/business.types"
import { BusinessAssistantPage } from "./assistant-page"

const api = vi.hoisted(() => ({
  inboxSettings: vi.fn(),
  saveInboxSettings: vi.fn(),
  knowledge: vi.fn(),
  knowledgeGaps: vi.fn(),
  knowledgeSource: vi.fn(),
  patchKnowledge: vi.fn(),
  addKnowledgeQa: vi.fn(),
}))
let allowed = true
vi.mock("../services/chat-edition", async () => {
  const { ROUTES } = await import("@/constants/routes")
  return {
    useChatEdition: () => ({
      api,
      crm: false,
      manage: ["customers:edit"],
      routes: {
        inbox: ROUTES.whatsappInbox,
        assistant: ROUTES.whatsappAssistant,
        morePack: ROUTES.marketplaceBillingCheckout,
      },
    }),
  }
})
vi.mock("@/features/authentication", () => ({
  usePermissions: () => ({ can: () => allowed }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const settings: InboxSettings = {
  enabled: false,
  businessInfo: "",
  instructions: "",
  connected: true,
  social: false,
  aiAvailable: true,
  dataKinds: [],
  verifyOtherNumber: false,
  codeTemplate: "APPROVED",
  assistantName: "نورة",
  tone: "friendly",
  sells: true,
  hasKnowledge: true,
  aiUsage: { month: "2026-12", used: 120, included: 500, packs: 0, limit: 500, reached: false },
}
const source = (patch: Partial<KnowledgeSource>): KnowledgeSource => ({
  id: "s1",
  kind: "website",
  title: "متجر الورد",
  url: "https://ward.example",
  fileName: null,
  status: "ready",
  detail: null,
  chars: 6000,
  pages: 4,
  enabled: true,
  learned: false,
  createdAt: "2026-12-29T10:00:00Z",
  readAt: "2026-12-29T10:01:00Z",
  ...patch,
})
const list: KnowledgeList = {
  items: [
    source({}),
    source({
      id: "s2",
      kind: "file",
      title: "الأسعار.pdf",
      url: null,
      fileName: "الأسعار.pdf",
      status: "failed",
      detail: "الملف محمي بكلمة مرور.",
      chars: 0,
      pages: 0,
    }),
    source({ id: "s3", kind: "qa", title: "هل تشحنون للكويت؟", url: null, learned: true }),
  ],
  chars: 12_000,
  maxChars: 1_500_000,
  openGaps: 2,
  pdf: true,
}

describe("the assistant's page", () => {
  beforeEach(() => {
    allowed = true
    window.history.replaceState(null, "", ROUTES.whatsappAssistant)
    for (const mock of Object.values(api)) mock.mockReset()
    api.inboxSettings.mockResolvedValue(settings)
    api.knowledge.mockResolvedValue(list)
    api.knowledgeGaps.mockResolvedValue({
      items: [
        {
          id: "g1",
          conversationId: null,
          question: "سؤال أول",
          asked: 3,
          lastAskedAt: "2026-12-29",
        },
        {
          id: "g2",
          conversationId: null,
          question: "سؤال ثان",
          asked: 1,
          lastAskedAt: "2026-12-29",
        },
      ],
    })
  })

  it("shows the state, the month's usage, the sources and the open questions' count", async () => {
    render(<BusinessAssistantPage />)
    expect(await screen.findByText("متوقف")).toBeTruthy()
    expect(screen.getByText("120 / 500 محادثة آلية هذا الشهر")).toBeTruthy()
    expect(await screen.findByText("متجر الورد")).toBeTruthy()
    expect(screen.getByText(/4 صفحات · ≈ 1,000 كلمة/)).toBeTruthy()
    expect(screen.getByText("تعذّرت القراءة")).toBeTruthy()
    expect(screen.getByText("الملف محمي بكلمة مرور.")).toBeTruthy()
    expect(screen.getByText("تعلّمه من محادثة")).toBeTruthy()
    expect(screen.getByLabelText("2 سؤال بلا جواب")).toBeTruthy()
    expect(screen.getByRole("tab", { name: /المعرفة/ }).getAttribute("aria-selected")).toBe("true")
  })

  it("keeps the chosen tab in the address and opens on it", async () => {
    const first = render(<BusinessAssistantPage />)
    await screen.findByText("متجر الورد")
    fireEvent.click(screen.getByRole("tab", { name: /التعلّم/ }))
    expect(window.location.search).toBe("?tab=learning")
    expect(await screen.findByText("سؤال أول")).toBeTruthy()
    first.unmount()

    render(<BusinessAssistantPage />)
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /التعلّم/ }).getAttribute("aria-selected")).toBe(
        "true"
      )
    )
    fireEvent.click(screen.getByRole("tab", { name: /المعرفة/ }))
    expect(window.location.search).toBe("")
  })

  it("turns the assistant on with everything else as saved", async () => {
    api.saveInboxSettings.mockResolvedValue({ ...settings, enabled: true })
    render(<BusinessAssistantPage />)
    fireEvent.click(await screen.findByRole("switch", { name: "تشغيل المساعد الذكي" }))
    expect(await screen.findByText("يرد على العملاء الآن")).toBeTruthy()
    expect(api.saveInboxSettings).toHaveBeenCalledWith({
      enabled: true,
      businessInfo: "",
      instructions: "",
      dataKinds: [],
      verifyOtherNumber: false,
      assistantName: "نورة",
      tone: "friendly",
      sells: true,
    })
  })

  it("says what is missing when it cannot be turned on yet", async () => {
    api.saveInboxSettings.mockRejectedValue({ code: "BUSINESS_AGENT_NEEDS_INFO", status: 400 })
    render(<BusinessAssistantPage />)
    fireEvent.click(await screen.findByRole("switch", { name: "تشغيل المساعد الذكي" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(String(toast.error.mock.calls[0][0])).toContain("أضيفوا مصدرًا واحدًا على الأقل")
    expect(screen.getByText("متوقف")).toBeTruthy()
  })

  it("switches one source off", async () => {
    api.patchKnowledge.mockResolvedValue({})
    render(<BusinessAssistantPage />)
    fireEvent.click(await screen.findByRole("switch", { name: "إيقاف «متجر الورد»" }))
    await waitFor(() => expect(api.patchKnowledge).toHaveBeenCalledWith("s1", { enabled: false }))
    await waitFor(() => expect(api.knowledge).toHaveBeenCalledTimes(2))
  })

  it("saves a question and its answer from the add card", async () => {
    api.addKnowledgeQa.mockResolvedValue({})
    render(<BusinessAssistantPage />)
    fireEvent.click(await screen.findByRole("button", { name: /سؤال وجواب/ }))
    fireEvent.change(screen.getByLabelText("السؤال"), { target: { value: "متى تفتحون؟" } })
    fireEvent.change(screen.getByLabelText("الجواب"), { target: { value: "من 9 صباحًا" } })
    fireEvent.click(screen.getByRole("button", { name: "حفظ الجواب" }))
    await waitFor(() =>
      expect(api.addKnowledgeQa).toHaveBeenCalledWith({
        question: "متى تفتحون؟",
        answer: "من 9 صباحًا",
      })
    )
    await waitFor(() => expect(screen.queryByLabelText("السؤال")).toBeNull())
  })

  it("is read only for someone who cannot manage", async () => {
    allowed = false
    render(<BusinessAssistantPage />)
    await screen.findByText("متجر الورد")
    expect(screen.queryByRole("button", { name: /موقع إلكتروني/ })).toBeNull()
    const main = screen.getByRole("switch", { name: "تشغيل المساعد الذكي" }) as HTMLButtonElement
    expect(main.disabled).toBe(true)
  })
})
