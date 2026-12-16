import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { WhatsAppCustomTextsService } from "../whatsapp/custom-texts"
import type { WhatsAppMerchantConnectionService } from "../whatsapp/merchant-connection"
import { sendTemplateMessage, submitTemplate, type TemplateDefinition } from "../whatsapp/messaging"
import type { WhatsAppMessagingAccess } from "../whatsapp/messaging-plan"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { WhatsAppSendingContext } from "../whatsapp/platform-config"
import {
  LAUNDRY_READY_TEMPLATE,
  LAUNDRY_REMINDER_TEMPLATE,
  type WhatsAppTemplatesService,
} from "../whatsapp/templates"
import type { LaundryMessageResult, LaundryMessengerPort, LaundryOrderDetail } from "./service"

type Row = Record<string, unknown>

// A template value can be neither empty nor hold a line break, and is kept short.
function param(value: string, max = 60): string {
  const clean = value.replace(/\s+/g, " ").trim()
  if (!clean) return "—"
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean
}

// Sends a laundry customer "your order is ready" and "still waiting to be collected" on
// WhatsApp on its own -- only for a business with the WhatsApp messaging app and its own number
// connected (otherwise the staff send them from their own WhatsApp). Only ever from the
// business's own number, never from Madar's: until Meta approves the message there (it is
// submitted on first use) nothing is sent. Never fails the action that asked for it.
export class LaundryMessenger implements LaundryMessengerPort {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly templates: Pick<WhatsAppTemplatesService, "requireApproved">,
    private readonly merchantConnections: Pick<
      WhatsAppMerchantConnectionService,
      "sendingContext"
    > | null,
    private readonly messaging: Pick<WhatsAppMessagingAccess, "plan"> | null,
    // Optional: the business's own approved wording for these messages.
    private readonly customTexts: Pick<WhatsAppCustomTextsService, "forOwnNumber"> | null = null,
    private readonly submit: typeof submitTemplate = submitTemplate,
    private readonly sendTemplate: typeof sendTemplateMessage = sendTemplateMessage
  ) {}

  async hasOwnNumber(organizationId: string): Promise<boolean> {
    return Boolean(await this.merchantConnections?.sendingContext(organizationId).catch(() => null))
  }

  // Whether sending on its own can work: subscribed to the WhatsApp messaging app, and its own
  // number connected -- for the settings page to say what is missing.
  async status(organizationId: string): Promise<{ subscribed: boolean; ownNumber: boolean }> {
    const [plan, ownNumber] = await Promise.all([
      this.messaging
        ? this.messaging.plan(organizationId).catch(() => null)
        : Promise.resolve({ autoSend: true }),
      this.hasOwnNumber(organizationId),
    ])
    return { subscribed: plan?.autoSend === true, ownNumber }
  }

  // The business's own number, when Madar's wording is approved on it (else asks Meta for it).
  private async sender(
    own: WhatsAppSendingContext,
    template: TemplateDefinition
  ): Promise<WhatsAppSendingContext | null> {
    try {
      await this.templates.requireApproved(template, own)
      return own
    } catch {
      void this.submit(own.auth, { wabaId: own.wabaId, appId: own.appId, template }).catch(
        () => undefined
      )
      return null
    }
  }

  async send(
    organizationId: string,
    kind: "ready" | "reminder",
    order: LaundryOrderDetail
  ): Promise<LaundryMessageResult> {
    const to = order.customerPhone ? toWhatsAppNumber(order.customerPhone) : null
    if (!to) return "no_phone"
    if (this.messaging) {
      const plan = await this.messaging.plan(organizationId).catch(() => null)
      if (!plan?.autoSend) return "not_subscribed"
    }
    const own = (await this.merchantConnections?.sendingContext(organizationId)) ?? null
    if (!own) return "no_own_number"
    const template = kind === "ready" ? LAUNDRY_READY_TEMPLATE : LAUNDRY_REMINDER_TEMPLATE
    let wamid: string | null = null
    let error: string | null = null
    let templateName = template.name
    try {
      const business = await this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [
        organizationId,
      ])
      const due = order.due > 0 ? `${order.due.toFixed(2)} ر.س` : "لا يوجد"
      const days = order.readyAt
        ? Math.max(1, Math.floor((Date.now() - new Date(order.readyAt).getTime()) / 86_400_000))
        : 1
      const values = [
        param(order.customerName ?? "عميلنا", 40),
        param(order.orderNumber, 20),
        param(String(business.rows[0]?.name ?? ""), 50),
        kind === "ready" ? String(order.pieces) : String(days),
        param(due, 20),
      ]
      // The business's own wording, once Meta approved it on its number; Madar's otherwise.
      const custom = this.customTexts
        ? await this.customTexts.forOwnNumber(organizationId, template, values).catch(() => null)
        : null
      const context = custom ? custom.context : await this.sender(own, template)
      // Not approved on the business's number yet: nothing goes out (never from Madar's).
      if (!context) return "not_approved"
      templateName = custom?.templateName ?? template.name
      wamid = await this.sendTemplate(context.auth, context.phoneNumberId, {
        to,
        templateName,
        language: template.language,
        bodyParameters: custom?.bodyParameters ?? values,
      })
    } catch (caught) {
      error = caught instanceof Error ? caught.message.slice(0, 500) : String(caught)
    }
    await this.db
      .query(
        `INSERT INTO whatsapp_messages
           (id, organization_id, kind, reference_id, to_phone, template_name, wa_message_id,
            status, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          randomUUID(),
          organizationId,
          kind === "ready" ? "laundry_ready" : "laundry_reminder",
          order.id,
          to,
          templateName,
          wamid,
          wamid ? "sent" : "failed",
          error,
        ]
      )
      .catch((logError: unknown) => console.error("laundry.message_log_failed", logError))
    return wamid ? "sent" : "failed"
  }
}
