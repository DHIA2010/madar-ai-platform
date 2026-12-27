"use client"

import { createContext, type ReactNode, useContext } from "react"

import { ROUTES } from "@/constants/routes"

import { businessService, type ChatApi, storeChatService } from "./business.service"

// The inbox and the conversation flows are one set of screens for two products: Madar Business,
// and the WhatsApp app's AI package in Madar One (a store: its AI reads Salla and Zid orders, the
// products and the bookings; it has no tickets, no potential customers, no other channels).
export interface ChatEdition {
  store: boolean
  api: ChatApi
  // The permission to answer and to change settings and flows.
  manage: "campaigns:manage" | "customers:edit"
  routes: {
    inbox: string
    flows: string
    flowNew: string
    flowEdit: (id: string) => string
    // Where more AI conversations or a bigger package are bought.
    plans: string
    // Where 1,000 more AI conversations for this month are bought.
    morePack: string
  }
}

const BUSINESS: ChatEdition = {
  store: false,
  api: businessService,
  manage: "campaigns:manage",
  routes: {
    inbox: ROUTES.businessInbox,
    flows: ROUTES.businessChatFlows,
    flowNew: ROUTES.businessChatFlowNew,
    flowEdit: ROUTES.businessChatFlowEdit,
    plans: ROUTES.businessPlans,
    morePack: ROUTES.businessPlans,
  },
}

const STORE: ChatEdition = {
  store: true,
  api: storeChatService,
  manage: "customers:edit",
  routes: {
    inbox: ROUTES.whatsappInbox,
    flows: ROUTES.whatsappChatFlows,
    flowNew: ROUTES.whatsappChatFlowNew,
    flowEdit: ROUTES.whatsappChatFlowEdit,
    plans: ROUTES.marketplaceDetails("whatsapp"),
    // The pack's one price is read from its yearly field.
    morePack: `${ROUTES.marketplaceBillingCheckout}?purpose=addon&addon=business_ai_pack&interval=yearly`,
  },
}

const ChatEditionContext = createContext<ChatEdition>(BUSINESS)

export function useChatEdition() {
  return useContext(ChatEditionContext)
}

// Wraps a Madar One page: the screens inside talk to the store's addresses.
export function StoreChatEdition({ children }: { children: ReactNode }) {
  return <ChatEditionContext.Provider value={STORE}>{children}</ChatEditionContext.Provider>
}
