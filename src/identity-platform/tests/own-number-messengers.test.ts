// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- light fakes of the WhatsApp services */
//
// The repair and laundry customer messages sent on their own (repair/messenger.ts,
// laundry/messenger.ts) only ever leave from the business's own WhatsApp number -- never from
// Madar's.

import { describe, expect, it, vi } from "vitest"

import { LaundryMessenger } from "../laundry/messenger"
import type { LaundryOrderDetail } from "../laundry/service"
import { RepairMessenger } from "../repair/messenger"
import type { RepairTicketDetail } from "../repair/service"
import type { WhatsAppSendingContext } from "../whatsapp/platform-config"

const OWN: WhatsAppSendingContext = {
  auth: { accessToken: "own-token" } as any,
  phoneNumberId: "own-phone-id",
  wabaId: "own-waba",
  appId: "app",
}

const ticket = {
  id: "ticket-1",
  ticketNumber: "REP-00001",
  customerName: "خالد",
  customerPhone: "0551230009",
  deviceType: "phone",
  brand: "Apple",
  model: "iPhone 13",
  total: 0,
  due: 0,
  readyAt: null,
  approvalUrl: "https://app.madar.my/rp/abc123",
} as unknown as RepairTicketDetail

const order = {
  id: "order-1",
  orderNumber: "LND-00001",
  customerName: "خالد",
  customerPhone: "0551230009",
  pieces: 3,
  due: 0,
  readyAt: null,
} as unknown as LaundryOrderDetail

function messenger(
  // `approved`: every message text approved, or only the ones named.
  options: { own: WhatsAppSendingContext | null; approved: boolean | string[] },
  Kind: typeof RepairMessenger | typeof LaundryMessenger = RepairMessenger
) {
  const logged: unknown[][] = []
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("INSERT INTO whatsapp_messages")) logged.push(params)
      return { rows: sql.includes("FROM organizations") ? [{ name: "مركز الريم" }] : [] }
    }),
  }
  const templates = {
    requireApproved: vi.fn(async (template: { name: string }) => {
      const ok = Array.isArray(options.approved)
        ? options.approved.includes(template.name)
        : options.approved
      if (!ok) throw new Error("not approved")
    }),
  }
  const connections = { sendingContext: vi.fn(async () => options.own) }
  const plan = { plan: vi.fn(async () => ({ autoSend: true })) }
  const submit = vi.fn(async () => undefined)
  const send = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "wamid.1")
  const instance = new Kind(
    db as any,
    templates as any,
    connections as any,
    plan as any,
    null,
    submit as any,
    send as any
  )
  return { instance, submit, send, logged }
}

describe("repair and laundry messengers", () => {
  it("sends from the business's own number once the text is approved there", async () => {
    const { instance, send } = messenger({ own: OWN, approved: true })
    expect(await (instance as RepairMessenger).send("org-1", "received", ticket)).toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0]).toBe(OWN.auth)
    expect(send.mock.calls[0]?.[1]).toBe("own-phone-id")
    expect(await instance.hasOwnNumber("org-1")).toBe(true)
  })

  it("sends nothing without the business's own number", async () => {
    const { instance, send, logged } = messenger({ own: null, approved: true })
    expect(await (instance as RepairMessenger).send("org-1", "ready", ticket)).toBe("no_own_number")
    expect(send).not.toHaveBeenCalled()
    expect(logged).toEqual([])
    expect(await instance.hasOwnNumber("org-1")).toBe(false)
  })

  it("asks Meta for the text on the business's number and sends nothing meanwhile", async () => {
    const { instance, send, submit } = messenger({ own: OWN, approved: false })
    expect(await (instance as RepairMessenger).send("org-1", "approval", ticket)).toBe(
      "not_approved"
    )
    expect(send).not.toHaveBeenCalled()
    // Both price texts go for review: the one with the link and the one without.
    expect(submit.mock.calls.map((call: any) => call[1].template.name)).toEqual([
      "madar_repair_approval_link",
      "madar_repair_approval",
    ])
  })

  it("sends laundry messages from the business's own number only", async () => {
    const approved = messenger({ own: OWN, approved: true }, LaundryMessenger)
    expect(await (approved.instance as LaundryMessenger).send("org-1", "ready", order)).toBe("sent")
    expect(approved.send.mock.calls[0]?.[1]).toBe("own-phone-id")

    const none = messenger({ own: null, approved: true }, LaundryMessenger)
    expect(await (none.instance as LaundryMessenger).send("org-1", "reminder", order)).toBe(
      "no_own_number"
    )
    expect(none.send).not.toHaveBeenCalled()

    const pending = messenger({ own: OWN, approved: false }, LaundryMessenger)
    expect(await (pending.instance as LaundryMessenger).send("org-1", "ready", order)).toBe(
      "not_approved"
    )
    expect(pending.send).not.toHaveBeenCalled()
    expect(pending.submit).toHaveBeenCalledTimes(1)
  })

  it("says what automatic sending still needs", async () => {
    const ready = messenger({ own: OWN, approved: true })
    expect(await ready.instance.status("org-1")).toEqual({ subscribed: true, ownNumber: true })
    const noNumber = messenger({ own: null, approved: true }, LaundryMessenger)
    expect(await noNumber.instance.status("org-1")).toEqual({ subscribed: true, ownNumber: false })
  })

  it("sends the repair price with the approval link once Meta approved that text", async () => {
    const withLink = messenger({ own: OWN, approved: true })
    expect(await (withLink.instance as RepairMessenger).send("org-1", "approval", ticket)).toBe(
      "sent"
    )
    const message = withLink.send.mock.calls[0]?.[2] as any
    expect(message.templateName).toBe("madar_repair_approval_link")
    expect(message.bodyParameters).toHaveLength(6)
    expect(message.bodyParameters[5]).toBe("https://app.madar.my/rp/abc123")
  })

  it("keeps sending the approved price text, without the link, while Meta reviews the new one", async () => {
    const pending = messenger({ own: OWN, approved: ["madar_repair_approval"] })
    expect(await (pending.instance as RepairMessenger).send("org-1", "approval", ticket)).toBe(
      "sent"
    )
    const message = pending.send.mock.calls[0]?.[2] as any
    expect(message.templateName).toBe("madar_repair_approval")
    expect(message.bodyParameters).toHaveLength(5)
    // The text with the link went to Meta for review.
    expect((pending.submit.mock.calls[0] as any)?.[1]?.template?.name).toBe(
      "madar_repair_approval_link"
    )
  })
})
