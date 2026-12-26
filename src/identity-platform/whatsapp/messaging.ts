import { type GraphAuth, graphRequest, WhatsAppApiError, whatsAppErrorMessage } from "./cloud-api"

// Sending through the Cloud API: uploading a file as WhatsApp media, sending an approved template
// (with a document header), and the message templates themselves -- their status, and submitting
// one for Meta's review.

function baseUrl(version?: string) {
  const pinned = (version || "v26.0").trim()
  return `https://graph.facebook.com/${pinned.startsWith("v") ? pinned : `v${pinned}`}`
}

async function readResponse<T>(response: Response, path: string): Promise<T> {
  const text = await response.text()
  let parsed: unknown = text
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    // Non-JSON body -- surfaced as is.
  }
  if (!response.ok) {
    throw new WhatsAppApiError(
      whatsAppErrorMessage(parsed) ?? `Meta API request to ${path} failed (${response.status})`,
      response.status,
      parsed
    )
  }
  return parsed as T
}

// Uploads a file to WhatsApp's media store for this phone number; returns the media id to send.
export async function uploadMedia(
  auth: GraphAuth,
  phoneNumberId: string,
  file: { bytes: Buffer; mimeType: string; filename: string }
): Promise<string> {
  const form = new FormData()
  form.append("messaging_product", "whatsapp")
  form.append("type", file.mimeType)
  form.append(
    "file",
    new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
    file.filename
  )
  const path = `/${encodeURIComponent(phoneNumberId)}/media`
  const response = await fetch(`${baseUrl(auth.version)}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}` },
    body: form,
  })
  const result = await readResponse<{ id?: string }>(response, path)
  if (!result.id) throw new WhatsAppApiError("Meta returned no media id.", 502, result)
  return result.id
}

// A picture, file, video or sound already in WhatsApp's media store, sent as a plain message
// (inside the 24 hours, like any direct message). A caption goes with all but a sound.
export async function sendMediaMessage(
  auth: GraphAuth,
  phoneNumberId: string,
  message: {
    to: string
    kind: "image" | "document" | "video" | "audio"
    mediaId: string
    caption?: string | null
    filename?: string | null
  }
): Promise<string> {
  const media: Record<string, string> = { id: message.mediaId }
  if (message.caption && message.kind !== "audio") media.caption = message.caption
  if (message.filename && message.kind === "document") media.filename = message.filename
  const path = `/${encodeURIComponent(phoneNumberId)}/messages`
  const response = await fetch(`${baseUrl(auth.version)}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.to,
      type: message.kind,
      [message.kind]: media,
    }),
  })
  const result = await readResponse<{ messages?: Array<{ id: string }> }>(response, path)
  const id = result.messages?.[0]?.id
  if (!id) throw new WhatsAppApiError("Meta returned no message id.", 502, result)
  return id
}

// Fetches a file from WhatsApp's media store: Meta answers with a short-lived address, read
// with the same token. Meta keeps media for 30 days.
export async function downloadMedia(
  auth: GraphAuth,
  mediaId: string
): Promise<{ bytes: Buffer; mimeType: string }> {
  const path = `/${encodeURIComponent(mediaId)}`
  const found = await readResponse<{ url?: string; mime_type?: string }>(
    await fetch(`${baseUrl(auth.version)}${path}`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    }),
    path
  )
  if (!found.url) throw new WhatsAppApiError("Meta returned no media address.", 502, found)
  const response = await fetch(found.url, { headers: { Authorization: `Bearer ${auth.token}` } })
  if (!response.ok) {
    throw new WhatsAppApiError(`Media download failed (${response.status})`, response.status, null)
  }
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    mimeType: found.mime_type ?? response.headers.get("content-type") ?? "application/octet-stream",
  }
}

export interface TemplateMessage {
  to: string
  templateName: string
  language: string
  document?: { mediaId: string; filename: string }
  // A picture header, by its public link (a marketing offer's image).
  imageLink?: string
  bodyParameters: string[]
  // A URL button whose link ends in a value of its own (a campaign's tracked link).
  urlButton?: { index: number; suffix: string }
  // A sign-in code template: the code goes in the body and again in its "copy code" button.
  codeButton?: string
}

// Sends an approved template; returns WhatsApp's message id (wamid...).
export async function sendTemplateMessage(
  auth: GraphAuth,
  phoneNumberId: string,
  message: TemplateMessage
): Promise<string> {
  const components: unknown[] = []
  if (message.document) {
    components.push({
      type: "header",
      parameters: [
        {
          type: "document",
          document: { id: message.document.mediaId, filename: message.document.filename },
        },
      ],
    })
  }
  if (message.imageLink) {
    components.push({
      type: "header",
      parameters: [{ type: "image", image: { link: message.imageLink } }],
    })
  }
  if (message.bodyParameters.length > 0) {
    components.push({
      type: "body",
      parameters: message.bodyParameters.map((text) => ({ type: "text", text })),
    })
  }
  if (message.urlButton) {
    components.push({
      type: "button",
      sub_type: "url",
      index: String(message.urlButton.index),
      parameters: [{ type: "text", text: message.urlButton.suffix }],
    })
  }
  if (message.codeButton) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: message.codeButton }],
    })
  }
  const path = `/${encodeURIComponent(phoneNumberId)}/messages`
  const response = await fetch(`${baseUrl(auth.version)}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.to,
      type: "template",
      template: {
        name: message.templateName,
        language: { code: message.language },
        components,
      },
    }),
  })
  const result = await readResponse<{ messages?: Array<{ id: string }> }>(response, path)
  const id = result.messages?.[0]?.id
  if (!id) throw new WhatsAppApiError("Meta returned no message id.", 502, result)
  return id
}

export interface DirectMessage {
  to: string
  body: string
  // One reply button under the text. A tap comes back on the webhook as a message from the
  // recipient, like anything they type.
  button?: { id: string; title: string }
  // A question with choices: up to three as reply buttons, more (up to ten) as a list the
  // recipient opens. A tap comes back as a message carrying the choice's own words.
  choices?: string[]
}

// A plain message, no template. Meta only delivers it within 24 hours of the recipient's last
// message to this number; in return it isn't reviewed, categorised or capped.
export async function sendDirectMessage(
  auth: GraphAuth,
  phoneNumberId: string,
  message: DirectMessage
): Promise<string> {
  const choices = (message.choices ?? []).filter(Boolean).slice(0, 10)
  const content =
    choices.length > 3
      ? {
          type: "interactive",
          interactive: {
            type: "list",
            body: { text: message.body },
            action: {
              button: "اختر",
              sections: [
                {
                  title: "الخيارات",
                  rows: choices.map((title, index) => ({
                    id: `c${index + 1}`,
                    title: title.slice(0, 24),
                  })),
                },
              ],
            },
          },
        }
      : choices.length > 0
        ? {
            type: "interactive",
            interactive: {
              type: "button",
              body: { text: message.body },
              action: {
                buttons: choices.map((title, index) => ({
                  type: "reply",
                  reply: { id: `c${index + 1}`, title: title.slice(0, 20) },
                })),
              },
            },
          }
        : message.button
          ? {
              type: "interactive",
              interactive: {
                type: "button",
                body: { text: message.body },
                action: {
                  buttons: [
                    {
                      type: "reply",
                      reply: { id: message.button.id, title: message.button.title },
                    },
                  ],
                },
              },
            }
          : { type: "text", text: { body: message.body } }
  const path = `/${encodeURIComponent(phoneNumberId)}/messages`
  const response = await fetch(`${baseUrl(auth.version)}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.to,
      ...content,
    }),
  })
  const result = await readResponse<{ messages?: Array<{ id: string }> }>(response, path)
  const id = result.messages?.[0]?.id
  if (!id) throw new WhatsAppApiError("Meta returned no message id.", 502, result)
  return id
}

export interface TemplateStatus {
  name: string
  language: string
  // APPROVED, PENDING, REJECTED, PAUSED, DISABLED -- or MISSING when never submitted.
  status: string
  rejectedReason: string | null
  // How Meta itself filed it (UTILITY, MARKETING...), null when never submitted. Meta files a
  // template sent in as utility under marketing when it reads as one, and marketing messages are
  // capped per recipient (error 131049), so some of them never arrive.
  metaCategory: string | null
}

export async function getTemplateStatus(
  auth: GraphAuth,
  wabaId: string,
  name: string,
  language: string
): Promise<TemplateStatus> {
  const result = await graphRequest<{
    data: Array<{
      name: string
      language: string
      status: string
      rejected_reason?: string
      category?: string
    }>
  }>("GET", `/${encodeURIComponent(wabaId)}/message_templates`, auth, {
    name,
    fields: "name,language,status,rejected_reason,category",
  })
  const match = result.data.find((entry) => entry.name === name && entry.language === language)
  return {
    name,
    language,
    status: match?.status ?? "MISSING",
    rejectedReason:
      match?.rejected_reason && match.rejected_reason !== "NONE" ? match.rejected_reason : null,
    metaCategory: match?.category ?? null,
  }
}

// A sample file for a template's document header must be uploaded first, through Meta's
// Resumable Upload API (on the app), which returns the handle the template references.
export async function uploadTemplateSample(
  auth: GraphAuth,
  appId: string,
  file: { bytes: Buffer; mimeType: string; filename: string }
): Promise<string> {
  const session = await graphRequest<{ id: string }>(
    "POST",
    `/${encodeURIComponent(appId)}/uploads?file_name=${encodeURIComponent(file.filename)}&file_length=${file.bytes.length}&file_type=${encodeURIComponent(file.mimeType)}`,
    auth
  )
  const path = `/${session.id}`
  const response = await fetch(`${baseUrl(auth.version)}${path}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${auth.token}`, file_offset: "0" },
    body: new Uint8Array(file.bytes),
  })
  const result = await readResponse<{ h?: string }>(response, path)
  if (!result.h) throw new WhatsAppApiError("Meta returned no upload handle.", 502, result)
  return result.h
}

export interface TemplateDefinition {
  name: string
  language: string
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION"
  // Body text with {{1}}, {{2}}... and one example value for each.
  body: string
  bodyExamples: string[]
  footer?: string
  documentHeader?: boolean
  // A sign-in code (category AUTHENTICATION). Meta writes these itself, in the template's
  // language: "<code> is your verification code", a line not to share it, how long it lasts
  // and a "copy code" button. `body` is only what Madar Admin shows for it.
  code?: { expiresMinutes: number; buttonText: string }
}

export async function submitTemplate(
  auth: GraphAuth,
  input: {
    wabaId: string
    appId: string
    template: TemplateDefinition
    sampleDocument?: { bytes: Buffer; filename: string }
  }
): Promise<{ id: string; status: string }> {
  if (input.template.code) {
    return graphRequest<{ id: string; status: string }>(
      "POST",
      `/${encodeURIComponent(input.wabaId)}/message_templates`,
      auth,
      {
        name: input.template.name,
        language: input.template.language,
        category: input.template.category,
        components: [
          { type: "BODY", add_security_recommendation: true },
          { type: "FOOTER", code_expiration_minutes: input.template.code.expiresMinutes },
          {
            type: "BUTTONS",
            buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: input.template.code.buttonText }],
          },
        ],
      }
    )
  }
  const components: unknown[] = []
  if (input.template.documentHeader) {
    if (!input.sampleDocument) throw new Error("A document header template needs a sample file.")
    const handle = await uploadTemplateSample(auth, input.appId, {
      bytes: input.sampleDocument.bytes,
      mimeType: "application/pdf",
      filename: input.sampleDocument.filename,
    })
    components.push({ type: "HEADER", format: "DOCUMENT", example: { header_handle: [handle] } })
  }
  components.push({
    type: "BODY",
    text: input.template.body,
    example: { body_text: [input.template.bodyExamples] },
  })
  if (input.template.footer) components.push({ type: "FOOTER", text: input.template.footer })
  return graphRequest<{ id: string; status: string }>(
    "POST",
    `/${encodeURIComponent(input.wabaId)}/message_templates`,
    auth,
    {
      name: input.template.name,
      language: input.template.language,
      category: input.template.category,
      components,
    }
  )
}
