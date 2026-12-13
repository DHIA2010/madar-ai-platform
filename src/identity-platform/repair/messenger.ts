import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { WhatsAppCustomTextsService } from "../whatsapp/custom-texts"
import type { WhatsAppMerchantConnectionService } from "../whatsapp/merchant-connection"
import type { WhatsAppMessagingAccess } from "../whatsapp/messaging-plan"
import { sendTemplateMessage, submitTemplate, type TemplateDefinition } from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { WhatsAppPlatformService, WhatsAppSendingContext } from "../whatsapp/platform-config"
import {
  REPAIR_APPROVAL_TEMPLATE,
  REPAIR_READY_TEMPLATE,
  REPAIR_RECEIVED_TEMPLATE,
  REPAIR_REMINDER_TEMPLATE,
  type WhatsAppTemplatesService,
} from "../whatsapp/templates"
import {
  deviceTitle,
  type RepairMessageKind,
  type RepairMessengerPort,
  type RepairTicketDetail,
} from "./service"

type Row = Record<string, unknown>

// The same ceiling the other messages from Madar's own number keep, per organization per day.
const DAILY_MESSAGES_PER_ORGANIZATION = 200

const TEMPLATES: Record<RepairMessageKind, TemplateDefinition> = {
  received: REPAIR_RECEIVED_TEMPLATE,
  approval: REPAIR_APPROVAL_TEMPLATE,
  ready: REPAIR_READY_TEMPLATE,
  reminder: REPAIR_REMINDER_TEMPLATE,
}

// A template value can be neither empty nor hold a line break, and is kept short.
function param(value: string, max = 60): string {
  const clean = value.replace(/\s+/g, " ").trim()
  if (!clean) return "—"
  return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean
}

// Sends a repair customer their messages on WhatsApp on its own -- only for a business with the
// WhatsApp messaging app (otherwise the staff send them from their own WhatsApp). From the
// business's own number once the template is approved there (it is submitted on first use),
// else from Madar's. Never fails the action that asked for it.
export class RepairMessenger implements RepairMessengerPort {
  constructor(
    private readonly db: PostgresDatabase,
    private readonly platform: WhatsAppPlatformService,
    private readonly templates: WhatsAppTemplatesService,
    private readonly merchantConnections: WhatsAppMerchantConnectionService | null,
    private readonly messaging: Pick<WhatsAppMessagingAccess, "plan"> | null,
    // Optional: the business's own approved wording for these messages.
    private readonly customTexts: Pick<WhatsAppCustomTextsService, "forOwnNumber"> | null = null
  ) {}

  private async sender(
    organizationId: string,
    template: TemplateDefinition
  ): Promise<{ context: WhatsAppSendingContext; own: boolean }> {
    const own = (await this.merchantConnections?.sendingContext(organizationId)) ?? null
    if (own) {
      try {
        await this.templates.requireApproved(template, own)
        return { context: own, own: true }
      } catch {
        // Not approved on the business's number yet: ask Meta for it there, and send from
        // Madar's number this time.
        void submitTemplate(own.auth, { wabaId: own.wabaId, appId: own.appId, template }).catch(
          () => undefined
        )
      }
    }
    const context = await this.platform.sendingContext()
    await this.templates.requireApproved(template, context)
    return { context, own: false }
  }

  async send(
    organizationId: string,
    kind: RepairMessageKind,
    ticket: RepairTicketDetail
  ): Promise<"sent" | "no_phone" | "not_subscribed" | "limit" | "failed"> {
    const to = ticket.customerPhone ? toWhatsAppNumber(ticket.customerPhone) : null
    if (!to) return "no_phone"
    if (this.messaging) {
      const plan = await this.messaging.plan(organizationId).catch(() => null)
      if (!plan?.autoSend) return "not_subscribed"
    }
    const template = TEMPLATES[kind]
    let wamid: string | null = null
    let error: string | null = null
    let templateName = template.name
    try {
      const business = await this.db.query<Row>(`SELECT name FROM organizations WHERE id = $1`, [
        organizationId,
      ])
      const businessName = param(String(business.rows[0]?.name ?? ""), 50)
      const customer = param(ticket.customerName ?? "عميلنا", 40)
      const device = param(deviceTitle(ticket), 40)
      const number = param(ticket.ticketNumber, 20)
      const due = ticket.due > 0 ? `${ticket.due.toFixed(2)} ر.س` : "لا يوجد"
      const days = ticket.readyAt
        ? Math.max(1, Math.floor((Date.now() - new Date(ticket.readyAt).getTime()) / 86_400_000))
        : 1
      const parameters: Record<RepairMessageKind, string[]> = {
        received: [customer, device, businessName, number],
        approval: [customer, device, `${ticket.total.toFixed(2)} ر.س`, number, businessName],
        ready: [customer, device, businessName, number, param(due, 20)],
        reminder: [customer, device, businessName, String(days), number],
      }
      // The business's own wording, once Meta approved it on its number; Madar's otherwise.
      const custom = this.customTexts
        ? await this.customTexts
            .forOwnNumber(organizationId, template, parameters[kind])
            .catch(() => null)
        : null
      const { context, own } = custom
        ? { context: custom.context, own: true }
        : await this.sender(organizationId, template)
      if (!own) {
        const sent = await this.db.query<Row>(
          `SELECT id FROM whatsapp_messages WHERE organization_id = $1 AND created_at > $2`,
          [organizationId, new Date(Date.now() - 86_400_000).toISOString()]
        )
        if (sent.rows.length >= DAILY_MESSAGES_PER_ORGANIZATION) return "limit"
      }
      templateName = custom?.templateName ?? template.name
      wamid = await sendTemplateMessage(context.auth, context.phoneNumberId, {
        to,
        templateName,
        language: template.language,
        bodyParameters: custom?.bodyParameters ?? parameters[kind],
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
          `repair_${kind}`,
          ticket.id,
          to,
          templateName,
          wamid,
          wamid ? "sent" : "failed",
          error,
        ]
      )
      .catch((logError: unknown) => console.error("repair.message_log_failed", logError))
    return wamid ? "sent" : "failed"
  }
}
