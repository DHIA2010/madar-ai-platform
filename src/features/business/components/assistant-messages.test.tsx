import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ROUTES } from "@/constants/routes"

import type {
  StoreMessage,
  StoreMessageKind,
  StoreMessageResults,
  StoreMessages,
} from "../types/business.types"
import { delayWord, MessagesTab } from "./assistant-messages"
import { BusinessAssistantPage } from "./assistant-page"
import { ResultsTab } from "./assistant-results"

const api = vi.hoisted(() => ({
  storeMessages: vi.fn(),
  submitStoreMessageTemplate: vi.fn(),
  saveStoreMessage: vi.fn(),
  storeMessageResults: vi.fn(),
  inboxSettings: vi.fn(),
  knowledge: vi.fn(),
  knowledgeGaps: vi.fn(),
}))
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
  usePermissions: () => ({ can: () => true }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const message = (kind: StoreMessageKind, patch: Partial<StoreMessage> = {}): StoreMessage => ({
  kind,
  enabled: false,
  delayMinutes: 60,
  category: kind === "cart_reminder" ? "MARKETING" : "UTILITY",
  preview: `نص ${kind}`,
  footer: null,
  template: "APPROVED",
  sent30: 0,
  ...patch,
})
const list = (patch: Partial<Record<StoreMessageKind, Partial<StoreMessage>>> = {}) => ({
  connected: true,
  items: [
    message("order_confirmed", { template: "MISSING", ...patch.order_confirmed }),
    message("order_shipped", { template: "PENDING", ...patch.order_shipped }),
    message("order_delivered", {
      template: "APPROVED",
      enabled: true,
      sent30: 12,
      preview: "مرحبًا سارة،\nوصل طلبك رقم 1042.",
      footer: "متجر الورد",
      ...patch.order_delivered,
    }),
    message("cart_reminder", { template: "REJECTED", ...patch.cart_reminder }),
  ],
})
const cardOf = (title: string) => screen.findByRole("article", { name: title })

describe("the automatic messages", () => {
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockReset()
    toast.success.mockReset()
    toast.error.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows each message with its preview, its state at Meta and the action that fits", async () => {
    api.storeMessages.mockResolvedValue(list())
    render(<MessagesTab canManage />)

    const confirmed = await cardOf("تم استلام الطلب")
    expect(within(confirmed).getByText("لم يُرسل للاعتماد بعد")).toBeTruthy()
    expect(within(confirmed).getByRole("button", { name: "إرسال للاعتماد" })).toBeTruthy()
    expect(within(confirmed).queryByRole("switch")).toBeNull()
    expect(within(confirmed).getByText("لم تُرسل في آخر 30 يومًا")).toBeTruthy()

    const shipped = await cardOf("تم شحن الطلب")
    expect(within(shipped).getByText("بانتظار اعتماد ميتا")).toBeTruthy()
    const waiting = within(shipped).getByRole("button", { name: "بانتظار الاعتماد" })
    expect((waiting as HTMLButtonElement).disabled).toBe(true)
    expect(within(shipped).getByRole("button", { name: "تحديث" })).toBeTruthy()
    expect(within(shipped).queryByRole("switch")).toBeNull()

    const delivered = await cardOf("تم توصيل الطلب")
    expect(within(delivered).getByText("معتمد من ميتا")).toBeTruthy()
    expect(within(delivered).getByText(/وصل طلبك رقم 1042/)).toBeTruthy()
    expect(within(delivered).getByText("متجر الورد")).toBeTruthy()
    expect(within(delivered).getByText("أُرسلت 12 مرة في آخر 30 يومًا")).toBeTruthy()
    const on = within(delivered).getByRole("switch", { name: "تشغيل رسالة «تم توصيل الطلب»" })
    expect(on.getAttribute("aria-checked")).toBe("true")
    expect(within(delivered).queryByRole("button", { name: "إرسال للاعتماد" })).toBeNull()

    const cart = await cardOf("تذكير بالسلة المتروكة")
    expect(within(cart).getByText("مرفوض من ميتا")).toBeTruthy()
    expect(within(cart).getByRole("button", { name: "إرسال للاعتماد" })).toBeTruthy()
    expect(within(cart).queryByRole("radiogroup")).toBeNull()

    expect(screen.getByText("تحديثات الطلب")).toBeTruthy()
    expect(screen.getByText("استرجاع السلات المتروكة")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("sends a template to Meta and shows it waiting", async () => {
    api.storeMessages.mockResolvedValue(list())
    api.submitStoreMessageTemplate.mockResolvedValue(
      list({ order_confirmed: { template: "PENDING" } })
    )
    render(<MessagesTab canManage />)
    const confirmed = await cardOf("تم استلام الطلب")
    fireEvent.click(within(confirmed).getByRole("button", { name: "إرسال للاعتماد" }))

    await waitFor(() =>
      expect(within(confirmed).getByRole("button", { name: "بانتظار الاعتماد" })).toBeTruthy()
    )
    expect(api.submitStoreMessageTemplate).toHaveBeenCalledWith("order_confirmed")
    expect(toast.success).toHaveBeenCalledWith("أُرسل القالب إلى ميتا للاعتماد")
  })

  it("says so when Meta does not take the template", async () => {
    api.storeMessages.mockResolvedValue(list())
    api.submitStoreMessageTemplate.mockRejectedValue(new Error("down"))
    render(<MessagesTab canManage />)
    const cart = await cardOf("تذكير بالسلة المتروكة")
    fireEvent.click(within(cart).getByRole("button", { name: "إرسال للاعتماد" }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("تعذّر إرسال القالب إلى ميتا. حاول مرة أخرى.")
    )
  })

  it("switches an approved message on, and says it covers new orders only", async () => {
    api.storeMessages.mockResolvedValue(list({ order_delivered: { enabled: false } }))
    api.saveStoreMessage.mockResolvedValue(list())
    render(<MessagesTab canManage />)
    const delivered = await cardOf("تم توصيل الطلب")
    const toggle = within(delivered).getByRole("switch")
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(toggle)

    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))
    expect(api.saveStoreMessage).toHaveBeenCalledWith("order_delivered", { enabled: true })
    expect(String(toast.success.mock.calls[0][0])).toContain("للطلبات الجديدة من الآن")
  })

  it("says in Arabic when the template is not approved yet, and stays off", async () => {
    api.storeMessages.mockResolvedValue(list({ order_delivered: { enabled: false } }))
    api.saveStoreMessage.mockRejectedValue({
      code: "BUSINESS_STORE_MESSAGE_NOT_APPROVED",
      status: 400,
    })
    render(<MessagesTab canManage />)
    const delivered = await cardOf("تم توصيل الطلب")
    fireEvent.click(within(delivered).getByRole("switch"))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(String(toast.error.mock.calls[0][0])).toContain("لم تعتمد ميتا قالب هذه الرسالة بعد")
    expect(within(delivered).getByRole("switch").getAttribute("aria-checked")).toBe("false")
  })

  it("saves the cart reminder's delay through the same call", async () => {
    api.storeMessages.mockResolvedValue(
      list({ cart_reminder: { template: "APPROVED", enabled: true, delayMinutes: 60 } })
    )
    api.saveStoreMessage.mockResolvedValue(
      list({ cart_reminder: { template: "APPROVED", enabled: true, delayMinutes: 180 } })
    )
    render(<MessagesTab canManage />)
    const cart = await cardOf("تذكير بالسلة المتروكة")
    const choices = within(cart).getAllByRole("radio")
    expect(choices.map((choice) => choice.textContent)).toEqual([
      "30 دقيقة",
      "ساعة",
      "3 ساعات",
      "6 ساعات",
    ])
    expect(choices[1].getAttribute("aria-checked")).toBe("true")
    expect(within(cart).getByText(/تُرسل بعد ساعة من ترك العميل سلته/)).toBeTruthy()

    fireEvent.click(choices[2])
    await waitFor(() => expect(choices[2].getAttribute("aria-checked")).toBe("true"))
    expect(api.saveStoreMessage).toHaveBeenCalledWith("cart_reminder", {
      enabled: true,
      delayMinutes: 180,
    })
    expect(within(cart).getByText(/تُرسل بعد 3 ساعات من ترك العميل سلته/)).toBeTruthy()
  })

  it("is read only for someone who cannot manage", async () => {
    api.storeMessages.mockResolvedValue(
      list({ cart_reminder: { template: "APPROVED", enabled: true } })
    )
    render(<MessagesTab canManage={false} />)
    const delivered = await cardOf("تم توصيل الطلب")
    expect((within(delivered).getByRole("switch") as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "إرسال للاعتماد" })).toBeNull()
    const cart = await cardOf("تذكير بالسلة المتروكة")
    for (const choice of within(cart).getAllByRole("radio")) {
      expect((choice as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it("asks for the number first when none is connected, with the cards left without actions", async () => {
    const none: StoreMessages = {
      connected: false,
      items: list().items.map((item) => ({ ...item, template: "NO_NUMBER", enabled: false })),
    }
    api.storeMessages.mockResolvedValue(none)
    render(<MessagesTab canManage />)

    const notice = await screen.findByRole("alert")
    expect(notice.textContent).toContain("لم تربطوا رقم واتساب متجركم بعد")
    expect(within(notice).getByRole("link", { name: "ربط رقم واتساب" }).getAttribute("href")).toBe(
      ROUTES.whatsappInbox
    )
    expect(screen.getAllByText("لا يوجد رقم واتساب مربوط")).toHaveLength(4)
    expect(screen.getAllByRole("article")).toHaveLength(4)
    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.queryByRole("button", { name: "إرسال للاعتماد" })).toBeNull()
  })

  it("asks again every 20 seconds while a template waits for Meta, and on «تحديث»", async () => {
    vi.useFakeTimers()
    api.storeMessages.mockResolvedValue(list())
    render(<MessagesTab canManage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(api.storeMessages).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(api.storeMessages).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole("button", { name: "تحديث" }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(api.storeMessages).toHaveBeenCalledTimes(3)

    // Approved: nothing waits, so nothing is asked again.
    api.storeMessages.mockResolvedValue(list({ order_shipped: { template: "APPROVED" } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(api.storeMessages).toHaveBeenCalledTimes(4)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(api.storeMessages).toHaveBeenCalledTimes(4)
  })

  it("explains how it works on demand, and offers another try when the list fails", async () => {
    api.storeMessages.mockRejectedValueOnce(new Error("down"))
    api.storeMessages.mockResolvedValueOnce(list())
    render(<MessagesTab canManage />)
    const how = screen.getByRole("button", { name: "كيف تعمل؟" })
    expect(how.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(how)
    expect(screen.getAllByRole("listitem")).toHaveLength(4)

    fireEvent.click(await screen.findByRole("button", { name: "إعادة المحاولة" }))
    expect(await cardOf("تم شحن الطلب")).toBeTruthy()
  })

  it("words a delay in Arabic", () => {
    expect([30, 60, 120, 180, 360, 720, 45].map(delayWord)).toEqual([
      "30 دقيقة",
      "ساعة",
      "ساعتين",
      "3 ساعات",
      "6 ساعات",
      "12 ساعة",
      "45 دقيقة",
    ])
  })
})

const results = (patch: Partial<StoreMessageResults> = {}): StoreMessageResults => ({
  days: 30,
  assistant: { conversations: 210, replies: 1840, waitingForPerson: 3, unanswered: 7, learned: 12 },
  orderUpdates: { confirmed: 320, shipped: 300, delivered: 280 },
  carts: { left: 90, reminded: 40, recovered: 10, recoveredAmount: 4250 },
  afterChat: { orders: 18, amount: 12500 },
  ...patch,
})
const nothing: StoreMessageResults = {
  days: 30,
  assistant: { conversations: 0, replies: 0, waitingForPerson: 0, unanswered: 0, learned: 0 },
  orderUpdates: { confirmed: 0, shipped: 0, delivered: 0 },
  carts: { left: 0, reminded: 0, recovered: 0, recoveredAmount: 0 },
  afterChat: { orders: 0, amount: 0 },
}

describe("the assistant's results", () => {
  const onLearning = vi.fn()
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockReset()
    onLearning.mockReset()
  })

  it("shows the two amounts big, then the counts and how they are counted", async () => {
    api.storeMessageResults.mockResolvedValue(results())
    render(<ResultsTab onLearning={onLearning} />)

    expect(await screen.findByText("12,500 ر.س")).toBeTruthy()
    expect(api.storeMessageResults).toHaveBeenCalledWith(30)
    expect(screen.getByText("مبيعات بعد محادثة المساعد")).toBeTruthy()
    expect(screen.getByText("18 طلب")).toBeTruthy()
    expect(screen.getByText("4,250 ر.س")).toBeTruthy()
    expect(screen.getByText("10 من 40 تذكير")).toBeTruthy()

    expect(screen.getByText("210")).toBeTruthy()
    expect(screen.getByText("1,840")).toBeTruthy()
    expect(screen.getByText("320")).toBeTruthy()
    expect(screen.getByText("300")).toBeTruthy()
    expect(screen.getByText("280")).toBeTruthy()
    expect(screen.getByText("90")).toBeTruthy()
    expect(screen.getByText("نسبة الاسترجاع")).toBeTruthy()
    expect(screen.getByText("25%")).toBeTruthy()
    expect(screen.getByRole("note").textContent).toContain("خلال 3 أيام من ردّ المساعد")

    fireEvent.click(screen.getByRole("button", { name: "أسئلة بلا جواب" }))
    expect(onLearning).toHaveBeenCalled()
  })

  it("leaves the recovery rate out when no reminder went out", async () => {
    api.storeMessageResults.mockResolvedValue(
      results({ carts: { left: 5, reminded: 0, recovered: 0, recoveredAmount: 0 } })
    )
    render(<ResultsTab onLearning={onLearning} />)
    await screen.findByText("12,500 ر.س")
    expect(screen.queryByText("نسبة الاسترجاع")).toBeNull()
  })

  it("asks again for the chosen period", async () => {
    api.storeMessageResults.mockResolvedValueOnce(results())
    api.storeMessageResults.mockResolvedValueOnce(
      results({ days: 7, afterChat: { orders: 4, amount: 2100 } })
    )
    render(<ResultsTab onLearning={onLearning} />)
    await screen.findByText("12,500 ر.س")
    expect(screen.getByRole("radio", { name: "30 يومًا" }).getAttribute("aria-checked")).toBe(
      "true"
    )

    fireEvent.click(screen.getByRole("radio", { name: "7 يومًا" }))
    expect(await screen.findByText("2,100 ر.س")).toBeTruthy()
    expect(api.storeMessageResults).toHaveBeenLastCalledWith(7)
    expect(screen.getByRole("radio", { name: "7 يومًا" }).getAttribute("aria-checked")).toBe("true")

    api.storeMessageResults.mockResolvedValueOnce(results({ days: 90 }))
    fireEvent.click(screen.getByRole("radio", { name: "90 يومًا" }))
    await waitFor(() => expect(api.storeMessageResults).toHaveBeenLastCalledWith(90))
  })

  it("has an empty state when nothing happened yet, and another try when it fails", async () => {
    api.storeMessageResults.mockResolvedValueOnce(nothing)
    const first = render(<ResultsTab onLearning={onLearning} />)
    expect(await screen.findByText("لا توجد نتائج في هذه الفترة بعد")).toBeTruthy()
    expect(screen.getByText(/حين يبدأ المساعد بالرد على عملائكم وتُشغَّل الرسائل/)).toBeTruthy()
    expect(screen.queryByText("مبيعات بعد محادثة المساعد")).toBeNull()
    expect(screen.getAllByRole("radio")).toHaveLength(3)
    first.unmount()

    api.storeMessageResults.mockRejectedValueOnce(new Error("down"))
    api.storeMessageResults.mockResolvedValueOnce(results())
    render(<ResultsTab onLearning={onLearning} />)
    fireEvent.click(await screen.findByRole("button", { name: "إعادة المحاولة" }))
    expect(await screen.findByText("12,500 ر.س")).toBeTruthy()
  })
})

describe("the two tabs on the assistant's page", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", ROUTES.whatsappAssistant)
    for (const mock of Object.values(api)) mock.mockReset()
    api.inboxSettings.mockResolvedValue(null)
    api.knowledge.mockResolvedValue({ items: [], chars: 0, maxChars: 1, openGaps: 0, pdf: true })
    api.knowledgeGaps.mockResolvedValue({ items: [] })
    api.storeMessages.mockResolvedValue(list())
    api.storeMessageResults.mockResolvedValue(results())
  })

  it("puts the messages after the style and the results last, each kept in the address", async () => {
    render(<BusinessAssistantPage />)
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "المعرفة",
      "الأسلوب",
      "الرسائل التلقائية",
      "التجربة",
      "التعلّم",
      "النتائج",
    ])
    expect(api.storeMessages).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("tab", { name: /الرسائل التلقائية/ }))
    expect(window.location.search).toBe("?tab=messages")
    expect(await cardOf("تم استلام الطلب")).toBeTruthy()

    fireEvent.click(screen.getByRole("tab", { name: /النتائج/ }))
    expect(window.location.search).toBe("?tab=results")
    expect(await screen.findByText("12,500 ر.س")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "أسئلة بلا جواب" }))
    expect(window.location.search).toBe("?tab=learning")
    expect(screen.getByRole("tab", { name: /التعلّم/ }).getAttribute("aria-selected")).toBe("true")
  })
})
