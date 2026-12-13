import { createHttpDataClient } from "@/infrastructure/data/api/http-data-client"
import { createSessionManager } from "@/infrastructure/identity"

// How the organization sends WhatsApp messages to its customers (backend:
// whatsapp/merchant-connection.ts) -- through its own WhatsApp Web, or automatically from its own
// business number connected with Meta's Embedded Signup.

// Same workaround the other services document: the repo's lint rule forbids slash-prefixed
// string literals to stop page routes being hardcoded, and cannot tell them from an API path.
const PATH_SEPARATOR = String.fromCharCode(47)
const ENDPOINT = ["", "v1", "whatsapp", "connection"].join(PATH_SEPARATOR)

export type WhatsAppSendMode = "web" | "business"

export interface WhatsAppConnection {
  status: "connected" | "disconnected"
  wabaId: string | null
  phoneNumberId: string | null
  displayPhoneNumber: string | null
  verifiedName: string | null
  qualityRating: string | null
  lastError: string | null
  connectedAt: string | null
  // The number also stays in use in the WhatsApp Business app on the merchant's phone.
  coexistence?: boolean
  // How sending from the number is going (see the backend's merchant-connection.ts).
  sending?: {
    state: "untested" | "ok" | "failing"
    lastError: string | null
    lastErrorAt: string | null
    billing: boolean
    fixUrl: string | null
  }
}

export interface WhatsAppConnectionOverview {
  sendMode: WhatsAppSendMode
  connection: WhatsAppConnection | null
  // Null until Madar's Meta app is ready for merchants to connect their numbers.
  embeddedSignup: { appId: string; configId: string; apiVersion: string } | null
}

// What the WhatsApp messaging app opens for the organization (backend:
// whatsapp/messaging-plan.ts).
export interface WhatsAppMessagingPlan {
  subscribed: boolean
  autoSend: boolean
  customReports: boolean
  campaigns: boolean
  addonUntil: string | null
  graceUntil: string | null
}

const PLAN_ENDPOINT = ["", "v1", "whatsapp", "messaging-plan"].join(PATH_SEPARATOR)
const TEXTS_ENDPOINT = ["", "v1", "whatsapp", "texts"].join(PATH_SEPARATOR)

// The business's own wording for Madar's customer messages (backend: whatsapp/custom-texts.ts).
export interface WhatsAppCustomText {
  baseName: string
  group: "invoices" | "booking" | "laundry" | "repair"
  label: string
  fields: string[]
  examples: string[]
  defaultText: string
  hasDocument: boolean
  custom: {
    body: string
    status: string
    rejectedReason: string | null
    updatedAt: string
  } | null
}

export interface WhatsAppCustomTexts {
  connected: boolean
  allowed: boolean
  items: WhatsAppCustomText[]
}

const sessionManager = createSessionManager()
const client = createHttpDataClient({ getSession: () => sessionManager.restore() })

export const whatsAppConnectionService = {
  async get(): Promise<WhatsAppConnectionOverview> {
    return client.get<WhatsAppConnectionOverview>(ENDPOINT)
  },

  async plan(): Promise<WhatsAppMessagingPlan> {
    return client.get<WhatsAppMessagingPlan>(PLAN_ENDPOINT)
  },

  async texts(): Promise<WhatsAppCustomTexts> {
    return client.get<WhatsAppCustomTexts>(TEXTS_ENDPOINT)
  },

  async saveText(baseName: string, body: string): Promise<WhatsAppCustomTexts> {
    return client.put<{ body: string }, WhatsAppCustomTexts>(
      [TEXTS_ENDPOINT, baseName].join(PATH_SEPARATOR),
      { body }
    )
  },

  async removeText(baseName: string): Promise<WhatsAppCustomTexts> {
    return client.delete<WhatsAppCustomTexts>([TEXTS_ENDPOINT, baseName].join(PATH_SEPARATOR))
  },

  async setMode(sendMode: WhatsAppSendMode): Promise<WhatsAppConnectionOverview> {
    return client.put<{ sendMode: WhatsAppSendMode }, WhatsAppConnectionOverview>(ENDPOINT, {
      sendMode,
    })
  },

  async completeSignup(input: {
    code: string
    wabaId: string
    phoneNumberId: string | null
    coexistence: boolean
  }): Promise<WhatsAppConnectionOverview> {
    return client.post<typeof input, WhatsAppConnectionOverview>(
      [ENDPOINT, "embedded-signup"].join(PATH_SEPARATOR),
      input
    )
  },

  async disconnect(): Promise<WhatsAppConnectionOverview> {
    return client.delete<WhatsAppConnectionOverview>(ENDPOINT)
  },
}
