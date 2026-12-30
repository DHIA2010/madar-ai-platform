import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ROUTES } from "@/constants/routes"

import type { AssistantTestReply, InboxMessage, KnowledgeGap } from "../types/business.types"
import { LearningTab, timesWord } from "./assistant-learning"
import { SandboxTab } from "./assistant-sandbox"
import { questionBefore } from "./inbox-page"

const api = vi.hoisted(() => ({
  testAssistant: vi.fn(),
  dismissKnowledgeGap: vi.fn(),
}))
vi.mock("../services/chat-edition", async () => {
  const { ROUTES } = await import("@/constants/routes")
  return {
    useChatEdition: () => ({
      api,
      crm: false,
      manage: ["customers:edit"],
      routes: { inbox: ROUTES.whatsappInbox, assistant: ROUTES.whatsappAssistant },
    }),
  }
})
vi.mock("@/features/authentication", () => ({
  usePermissions: () => ({ can: () => true }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const reply = (patch: Partial<AssistantTestReply> = {}): AssistantTestReply => ({
  reply: "التوصيل خلال يومين.",
  handoff: false,
  sources: [],
  asked: null,
  unanswered: "",
  testsLeft: 59,
  ...patch,
})

describe("the assistant's test chat", () => {
  const onView = vi.fn()
  const onQa = vi.fn()
  const sandbox = (canManage = true) =>
    render(
      <SandboxTab
        assistantName="نورة"
        canManage={canManage}
        aiAvailable
        onView={onView}
        onQa={onQa}
      />
    )
  const write = (text: string) => {
    fireEvent.change(screen.getByLabelText("رسالة العميل"), { target: { value: text } })
    fireEvent.click(screen.getByRole("button", { name: "إرسال" }))
  }

  beforeEach(() => {
    api.testAssistant.mockReset()
  })

  it("shows the answer with the sources it came from and the store data it looked up", async () => {
    api.testAssistant.mockResolvedValue(
      reply({
        sources: [
          { id: "s1", title: "سياسة الشحن", kind: "text" },
          { id: "s2", title: "متجرنا", kind: "website" },
        ],
        asked: "المنتجات والأسعار",
      })
    )
    sandbox()
    expect(screen.getByText("نورة")).toBeTruthy()
    write("كم مدة التوصيل؟")

    expect(await screen.findByText("التوصيل خلال يومين.")).toBeTruthy()
    expect(api.testAssistant).toHaveBeenCalledWith([{ from: "customer", text: "كم مدة التوصيل؟" }])
    expect(screen.getByText(/بحث في بيانات المتجر: المنتجات والأسعار/)).toBeTruthy()
    expect(screen.queryByText("هنا كان سيحوّل المحادثة لموظف")).toBeNull()
    expect(screen.getByText("بقي 59 تجربة اليوم")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "سياسة الشحن" }))
    expect(onView).toHaveBeenCalledWith("s1")
    expect(screen.getByRole("button", { name: "متجرنا" })).toBeTruthy()
  })

  it("marks a handoff and offers to add the missing answer", async () => {
    api.testAssistant.mockResolvedValue(
      reply({
        reply: "سأحوّلك لأحد الزملاء.",
        handoff: true,
        unanswered: "هل عندكم تقسيط؟",
      })
    )
    sandbox()
    write("هل عندكم تقسيط؟")

    const note = await screen.findByRole("note")
    expect(within(note).getByText("هنا كان سيحوّل المحادثة لموظف")).toBeTruthy()
    fireEvent.click(within(note).getByRole("button", { name: "أضف الجواب" }))
    expect(onQa).toHaveBeenCalledWith({ question: "هل عندكم تقسيط؟", answer: "" })
  })

  it("sends the whole conversation each time, and a new conversation starts empty", async () => {
    api.testAssistant.mockResolvedValueOnce(reply({ reply: "أهلًا" }))
    api.testAssistant.mockResolvedValueOnce(reply({ reply: "نعم", testsLeft: 58 }))
    sandbox()
    write("السلام عليكم")
    await screen.findByText("أهلًا")
    write("عندكم توصيل؟")
    await screen.findByText("نعم")
    expect(api.testAssistant).toHaveBeenLastCalledWith([
      { from: "customer", text: "السلام عليكم" },
      { from: "company", text: "أهلًا" },
      { from: "customer", text: "عندكم توصيل؟" },
    ])

    fireEvent.click(screen.getAllByRole("button", { name: "محادثة جديدة" })[0])
    expect(screen.queryByText("أهلًا")).toBeNull()
    expect(screen.getByText("اكتبوا كأنكم عميل")).toBeTruthy()
  })

  it("starts from a suggested question and shows the typing dots while waiting", async () => {
    let answer: (value: AssistantTestReply) => void = () => {}
    api.testAssistant.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    sandbox()
    fireEvent.click(screen.getByRole("button", { name: "كم مدة التوصيل وكم تكلفته؟" }))
    expect(screen.getByRole("status", { name: "المساعد يكتب" })).toBeTruthy()
    answer(reply())
    await screen.findByText("التوصيل خلال يومين.")
    expect(screen.queryByRole("status", { name: "المساعد يكتب" })).toBeNull()
  })

  it("says in Arabic when today's tests are used up, and stops", async () => {
    api.testAssistant.mockRejectedValue({ code: "BUSINESS_AI_TESTS_USED", status: 429 })
    sandbox()
    write("مرحبا")
    expect((await screen.findByRole("alert")).textContent).toContain("انتهت تجارب اليوم")
    expect((screen.getByLabelText("رسالة العميل") as HTMLTextAreaElement).disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "إعادة المحاولة" })).toBeNull()
  })

  it("offers another try after a failure", async () => {
    api.testAssistant.mockRejectedValueOnce({ code: "BUSINESS_UNAVAILABLE", status: 503 })
    api.testAssistant.mockResolvedValueOnce(reply())
    sandbox()
    write("مرحبا")
    fireEvent.click(await screen.findByRole("button", { name: "إعادة المحاولة" }))
    expect(await screen.findByText("التوصيل خلال يومين.")).toBeTruthy()
    expect(api.testAssistant).toHaveBeenLastCalledWith([{ from: "customer", text: "مرحبا" }])
  })
})

describe("the unanswered questions", () => {
  const gaps: KnowledgeGap[] = [
    {
      id: "g1",
      conversationId: "c1",
      question: "هل تشحنون للكويت؟",
      asked: 5,
      lastAskedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    },
    {
      id: "g2",
      conversationId: null,
      question: "عندكم فرع في أبها؟",
      asked: 1,
      lastAskedAt: new Date().toISOString(),
    },
  ]
  const onQa = vi.fn()
  const onGaps = vi.fn()
  const learning = (items: KnowledgeGap[] | null, canManage = true) =>
    render(
      <LearningTab
        gaps={items}
        failed={false}
        learned={[]}
        canManage={canManage}
        onReload={vi.fn()}
        onGaps={onGaps}
        onQa={onQa}
        onView={vi.fn()}
      />
    )

  beforeEach(() => {
    api.dismissKnowledgeGap.mockReset()
  })

  it("lists them with how often they were asked and a link to the conversation", () => {
    learning(gaps)
    expect(screen.getByText("هل تشحنون للكويت؟")).toBeTruthy()
    expect(screen.getByText("سُئل 5 مرات")).toBeTruthy()
    expect(screen.getByText("سُئل مرة واحدة")).toBeTruthy()
    const links = screen.getAllByRole("link", { name: "فتح المحادثة" })
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute("href")).toBe(`${ROUTES.whatsappInbox}?chat=c1`)
  })

  it("opens the answer form with the question and its id", () => {
    learning(gaps)
    fireEvent.click(screen.getAllByRole("button", { name: "اكتب الجواب" })[0])
    expect(onQa).toHaveBeenCalledWith({ question: "هل تشحنون للكويت؟", answer: "", gapId: "g1" })
  })

  it("dismisses one and hands back the new list", async () => {
    api.dismissKnowledgeGap.mockResolvedValue({ items: [gaps[0]] })
    learning(gaps)
    fireEvent.click(screen.getAllByRole("button", { name: "تجاهل" })[1])
    await waitFor(() => expect(onGaps).toHaveBeenCalledWith([gaps[0]]))
    expect(api.dismissKnowledgeGap).toHaveBeenCalledWith("g2")
    expect(toast.success).toHaveBeenCalled()
  })

  it("says so when a dismissal fails", async () => {
    api.dismissKnowledgeGap.mockRejectedValue(new Error("down"))
    learning(gaps)
    fireEvent.click(screen.getAllByRole("button", { name: "تجاهل" })[0])
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("تعذّر التجاهل. حاول مرة أخرى."))
    expect(onGaps).not.toHaveBeenCalled()
  })

  it("has a friendly empty state, and no actions for someone who cannot manage", () => {
    const { unmount } = learning([])
    expect(screen.getByText("لا توجد أسئلة بلا جواب")).toBeTruthy()
    unmount()
    learning(gaps, false)
    expect(screen.queryByRole("button", { name: "اكتب الجواب" })).toBeNull()
    expect(screen.queryByRole("button", { name: "تجاهل" })).toBeNull()
  })

  it("counts in Arabic", () => {
    expect([1, 2, 3, 10, 11].map(timesWord)).toEqual([
      "مرة واحدة",
      "مرتين",
      "3 مرات",
      "10 مرات",
      "11 مرة",
    ])
  })
})

describe("teaching the assistant from a conversation", () => {
  const message = (sender: InboxMessage["sender"], body: string): InboxMessage => ({
    id: body,
    direction: sender === "customer" ? "in" : "out",
    sender,
    senderName: null,
    body,
    status: "sent",
    error: null,
    media: null,
    at: "2026-12-30T10:00:00Z",
  })

  it("takes the customer's message just before the reply as the question", () => {
    const thread = [
      message("customer", "السلام عليكم"),
      message("ai", "وعليكم السلام"),
      message("customer", " هل تشحنون للكويت؟ "),
      message("customer", ""),
      message("ai", "سأحوّلك لموظف"),
      message("agent", "نعم نشحن خلال 5 أيام"),
    ]
    expect(questionBefore(thread, 5)).toBe("هل تشحنون للكويت؟")
    expect(questionBefore(thread, 0)).toBe("")
  })
})
