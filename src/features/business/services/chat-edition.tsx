"use client"

import { createContext, type ReactNode, useContext } from "react"

import { ROUTES } from "@/constants/routes"

import { useEntitlements } from "@/features/applications"

import { businessService, type ChatApi } from "./business.service"

// The inbox and the conversation flows (one platform, 27 December 2026): one set of screens for
// every account with the WhatsApp app's AI package. What they offer follows the account's apps:
// "add as a potential customer" and lead steps with the CRM app; tickets and the company's own
// data sources come with the AI package itself (the support desk).
export interface ChatEdition {
  api: ChatApi
  // The CRM app is on: leads in the inbox, lead steps and sales templates in the flows.
  crm: boolean
  // The permissions that answer and change settings and flows (either one).
  manage: Array<"customers:edit" | "campaigns:manage">
  routes: {
    inbox: string
    // المساعد الذكي: what the assistant knows, how it speaks, its test chat.
    assistant: string
    flows: string
    flowNew: string
    flowEdit: (id: string) => string
    // Where the WhatsApp app's packages are.
    plans: string
    // Where 1,000 more AI conversations for this month are bought.
    morePack: string
  }
}

const ROUTES_OF: ChatEdition["routes"] = {
  inbox: ROUTES.whatsappInbox,
  assistant: ROUTES.whatsappAssistant,
  flows: ROUTES.whatsappChatFlows,
  flowNew: ROUTES.whatsappChatFlowNew,
  flowEdit: ROUTES.whatsappChatFlowEdit,
  plans: ROUTES.marketplaceDetails("whatsapp"),
  // The pack's one price is read from its yearly field.
  morePack: `${ROUTES.marketplaceBillingCheckout}?purpose=addon&addon=business_ai_pack&interval=yearly`,
}

const ChatEditionContext = createContext<boolean>(false)

// The plan is read once, by the page's StoreChatEdition, and handed down.
export function useChatEdition(): ChatEdition {
  const crm = useContext(ChatEditionContext)
  return {
    api: businessService,
    crm,
    manage: ["customers:edit", "campaigns:manage"],
    routes: ROUTES_OF,
  }
}

// Wraps the inbox and flow pages: reads what the account has once for all of them.
export function StoreChatEdition({ children }: { children: ReactNode }) {
  const entitlements = useEntitlements()
  return (
    <ChatEditionContext.Provider value={entitlements?.businessSales === true}>
      {children}
    </ChatEditionContext.Provider>
  )
}
