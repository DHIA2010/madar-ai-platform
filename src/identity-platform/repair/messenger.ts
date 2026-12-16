import { randomUUID } from "node:crypto"

import type { PostgresDatabase } from "../infrastructure/postgres/database"
import type { WhatsAppCustomTextsService } from "../whatsapp/custom-texts"
import type { WhatsAppMerchantConnectionService } from "../whatsapp/merchant-connection"
import type { WhatsAppMessagingAccess } from "../whatsapp/messaging-plan"
import { sendTemplateMessage, submitTemplate, type TemplateDefinition } from "../whatsapp/messaging"
import { toWhatsAppNumber } from "../whatsapp/phone"
import type { WhatsAppSendingContext } from "../whatsapp/platform-config"
import {
  REPAIR_APPROVAL_LINK_TEMPLATE,
  REPAIR_APPROVAL_TEMPLATE,
  REPAIR_READY_TEMPLATE,
  REPAIR_RECEIVED_TEMPLATE,
  REPAIR_REMINDER_TEMPLATE,
  type WhatsAppTemplatesService,
} from "../whatsapp/templates"
import {
  deviceTitle,
  type RepairMessageKind,
  type RepairMessageResult,
  type RepairMessengerPort,
  type RepairTicketDetail,
} from "./service"

type Row = Record<string, unknown>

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
// WhatsApp messaging app and its own number connected (otherwise the staff send them from their
// own WhatsApp). Only ever from the business's own number, never from Madar's: until Meta
// approves the message there (it is submitted on first use) nothing is sent. Never fails the
// action that asked for it.
export class RepairMessenger implements RepairMessengerPort {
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
    kind: RepairMessageKind,
    ticket: RepairTicketDetail
  ): Promise<RepairMessageResult> {
    const to = ticket.customerPhone ? toWhatsAppNumber(ticket.customerPhone) : null
    if (!to) return "no_phone"
    if (this.messaging) {
      const plan = await this.messaging.plan(organizationId).catch(() => null)
      if (!plan?.autoSend) return "not_subscribed"
    }
    const own = (await this.merchantConnections?.sendingContext(organizationId)) ?? null
    if (!own) return "no_own_number"
    let template = TEMPLATES[kind]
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
      // The price with the customer's link to approve it, once Meta approved that message on the
      // business's number (asked for on first use); until then the message without the link.
      const linked =
        kind === "approval" ? await this.sender(own, REPAIR_APPROVAL_LINK_TEMPLATE) : null
      if (linked) {
        template = REPAIR_APPROVAL_LINK_TEMPLATE
        parameters.approval = [...parameters.approval, param(ticket.approvalUrl, 300)]
      }
      // The business's own wording, once Meta approved it on its number; Madar's otherwise.
      const custom =
        this.customTexts && !linked
          ? await this.customTexts
              .forOwnNumber(organizationId, template, parameters[kind])
              .catch(() => null)
          : null
      const context = linked ?? (custom ? custom.context : await this.sender(own, template))
      // Not approved on the business's number yet: nothing goes out (never from Madar's).
      if (!context) return "not_approved"
      templateName = custom?.templateName ?? template.name
      wamid = await this.sendTemplate(context.auth, context.phoneNumberId, {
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
