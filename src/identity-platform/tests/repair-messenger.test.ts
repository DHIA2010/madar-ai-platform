// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- light fakes of the WhatsApp services */
//
// The repair customer messages sent on their own (repair/messenger.ts) only ever leave from the
// business's own WhatsApp number -- never from Madar's.

import { describe, expect, it, vi } from "vitest"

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
} as unknown as RepairTicketDetail

function messenger(options: { own: WhatsAppSendingContext | null; approved: boolean }) {
  const logged: unknown[][] = []
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("INSERT INTO whatsapp_messages")) logged.push(params)
      return { rows: sql.includes("FROM organizations") ? [{ name: "مركز الريم" }] : [] }
    }),
  }
  const templates = {
    requireApproved: vi.fn(async () => {
      if (!options.approved) throw new Error("not approved")
    }),
  }
  const connections = { sendingContext: vi.fn(async () => options.own) }
  const plan = { plan: vi.fn(async () => ({ autoSend: true })) }
  const submit = vi.fn(async () => undefined)
  const send = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "wamid.1")
  const instance = new RepairMessenger(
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

describe("repair messenger", () => {
  it("sends from the business's own number once the text is approved there", async () => {
    const { instance, send } = messenger({ own: OWN, approved: true })
    expect(await instance.send("org-1", "received", ticket)).toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0]).toBe(OWN.auth)
    expect(send.mock.calls[0]?.[1]).toBe("own-phone-id")
    expect(await instance.hasOwnNumber("org-1")).toBe(true)
  })

  it("sends nothing without the business's own number", async () => {
    const { instance, send, logged } = messenger({ own: null, approved: true })
    expect(await instance.send("org-1", "ready", ticket)).toBe("no_own_number")
    expect(send).not.toHaveBeenCalled()
    expect(logged).toEqual([])
    expect(await instance.hasOwnNumber("org-1")).toBe(false)
  })

  it("asks Meta for the text on the business's number and sends nothing meanwhile", async () => {
    const { instance, send, submit } = messenger({ own: OWN, approved: false })
    expect(await instance.send("org-1", "approval", ticket)).toBe("not_approved")
    expect(send).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
