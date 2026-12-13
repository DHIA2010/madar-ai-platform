"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useLocale } from "next-intl"
import { FileText, Loader2, PenLine, RotateCcw, Send } from "lucide-react"
import { toast } from "sonner"

import { AppError } from "@/lib/errors/app-error"
import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"
import {
  type WhatsAppCustomText,
  type WhatsAppCustomTexts,
  whatsAppConnectionService,
} from "@/features/settings/services/whatsapp-connection.service"

import { AppDialog } from "@/components/app"

const PANEL = "rounded-2xl border border-[#E8EBF0] bg-white shadow-[0_2px_10px_rgba(16,42,92,0.04)]"
const MUTED = "text-[#667085]"

const GROUPS: Array<{ id: WhatsAppCustomText["group"]; ar: string; en: string }> = [
  { id: "invoices", ar: "الفواتير", en: "Invoices" },
  { id: "booking", ar: "الحجوزات", en: "Bookings" },
  { id: "laundry", ar: "المغسلة", en: "Laundry" },
  { id: "repair", ar: "صيانة الأجهزة", en: "Device repair" },
]

const STATUS: Record<string, { ar: string; en: string; tone: string }> = {
  APPROVED: {
    ar: "نصك معتمد ويُرسل",
    en: "Your text, approved",
    tone: "bg-[#ecfdf5] text-[#047857]",
  },
  PENDING: {
    ar: "نصك قيد مراجعة ميتا",
    en: "Your text, in Meta's review",
    tone: "bg-[#fffbeb] text-[#b45309]",
  },
  IN_APPEAL: { ar: "قيد المراجعة", en: "In review", tone: "bg-[#fffbeb] text-[#b45309]" },
  REJECTED: { ar: "رفضته ميتا", en: "Rejected by Meta", tone: "bg-[#fef2f2] text-[#b91c1c]" },
  PAUSED: { ar: "موقوف مؤقتًا", en: "Paused", tone: "bg-[#fffbeb] text-[#b45309]" },
  DISABLED: { ar: "معطّل", en: "Disabled", tone: "bg-[#fef2f2] text-[#b91c1c]" },
  FAILED: { ar: "لم يُقبل", en: "Not accepted", tone: "bg-[#fef2f2] text-[#b91c1c]" },
}

// What went wrong, in the reader's language, for the codes the server raises.
const ERRORS: Record<string, [string, string]> = {
  WHATSAPP_TEXT_EMPTY: ["اكتب نص الرسالة.", "Write the message."],
  WHATSAPP_TEXT_TOO_LONG: ["النص طويل: أقل من 1000 حرف.", "Keep it under 1000 characters."],
  WHATSAPP_TEXT_BRACES: [
    "استخدم أزرار الحقول للأجزاء المتغيرة.",
    "Use the field buttons for the changing parts.",
  ],
  WHATSAPP_TEXT_UNKNOWN_FIELD: [
    "أحد الحقول غير معروف. أضف الحقول من الأزرار فقط.",
    "A field isn't recognised. Add fields from the buttons only.",
  ],
  WHATSAPP_TEXT_REPEATED: ["استخدم كل حقل مرة واحدة فقط.", "Use each field only once."],
  WHATSAPP_TEXT_FIELD_EDGE: [
    "لا تبدأ الرسالة أو تنهِها بحقل: أضف كلمة قبله أو بعده.",
    "Don't start or end the message with a field: add a word before or after it.",
  ],
  WHATSAPP_NOT_CONNECTED: ["اربط رقمك التجاري أولًا.", "Connect your business number first."],
  WHATSAPP_MESSAGING_REQUIRED: [
    "النصوص الخاصة ضمن تطبيق «مراسلة واتساب».",
    "Your own texts are part of the WhatsApp Messaging app.",
  ],
}

// The message as the customer would see it, with the sample values in place of the fields.
function preview(item: WhatsAppCustomText, body: string): string {
  return body.replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const index = item.fields.indexOf(name.trim())
    return index >= 0 ? (item.examples[index] ?? match) : match
  })
}

// Settings -> WhatsApp -> نصوص الرسائل: Madar's customer messages, each with Madar's text (the
// default) or the business's own wording, sent to Meta for approval on its own number.
export function WhatsAppMessageTexts({ canEdit }: { canEdit: boolean }) {
  const ar = (useLocale() as string) === "ar"
  const tx = (arabic: string, english: string) => (ar ? arabic : english)
  const [data, setData] = useState<WhatsAppCustomTexts | null>(null)
  const [editing, setEditing] = useState<WhatsAppCustomText | null>(null)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    void whatsAppConnectionService
      .texts()
      .then(setData)
      .catch(() => setData(null))
  }, [])

  const open = (item: WhatsAppCustomText) => {
    setEditing(item)
    setDraft(item.custom?.body ?? item.defaultText)
  }

  const insert = (field: string) => {
    const token = `{${field}}`
    const element = area.current
    if (!element) {
      setDraft((current) => current + token)
      return
    }
    const start = element.selectionStart ?? draft.length
    const end = element.selectionEnd ?? draft.length
    const next = draft.slice(0, start) + token + draft.slice(end)
    setDraft(next)
    window.setTimeout(() => {
      element.focus()
      element.setSelectionRange(start + token.length, start + token.length)
    }, 0)
  }

  async function submit() {
    if (!editing) return
    setBusy("save")
    try {
      setData(await whatsAppConnectionService.saveText(editing.baseName, draft))
      setEditing(null)
      toast.success(
        tx(
          "أُرسل نصك لميتا للمراجعة. نص مدار يبقى يُرسل حتى يُعتمد نصك.",
          "Sent to Meta for review. Madar's text keeps going out until yours is approved."
        )
      )
    } catch (error) {
      const known = error instanceof AppError && error.code ? ERRORS[error.code] : undefined
      toast.error(
        known
          ? tx(known[0], known[1])
          : error instanceof AppError && error.code === "WHATSAPP_TEXT_REFUSED"
            ? `${tx("رفضت ميتا النص:", "Meta refused the text:")} ${error.message}`
            : tx("تعذر إرسال النص.", "Couldn't send the text.")
      )
    } finally {
      setBusy(null)
    }
  }

  async function reset(item: WhatsAppCustomText) {
    setBusy(item.baseName)
    try {
      setData(await whatsAppConnectionService.removeText(item.baseName))
      toast.success(tx("عاد نص مدار الافتراضي.", "Back to Madar's text."))
    } catch {
      toast.error(tx("تعذر التغيير.", "Couldn't change it."))
    } finally {
      setBusy(null)
    }
  }

  const grouped = useMemo(
    () =>
      GROUPS.map((group) => ({
        ...group,
        items: (data?.items ?? []).filter((item) => item.group === group.id),
      })).filter((group) => group.items.length > 0),
    [data]
  )
  const editable = canEdit && data?.connected === true && data.allowed

  return (
    <section className={cn(PANEL, "flex flex-col gap-4 p-5")}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-[#eef4ff] text-[#2563eb]">
          <PenLine className="size-5" />
        </span>
        <div>
          <h2 className="text-[16px] font-extrabold text-[#0b1738]">
            {tx("نصوص الرسائل", "Message texts")}
          </h2>
          <p className={cn("mt-0.5 text-[12.5px] leading-6", MUTED)}>
            {tx(
              "نصوص مدار هي الافتراضية لكل الرسائل. اكتب نصك الخاص لأي رسالة، ويُرسل لميتا للمراجعة على رقمك، ويحل محل نص مدار بعد اعتماده فقط.",
              "Madar's texts are the default for every message. Write your own for any of them; it goes to Meta for review on your number and replaces Madar's only once approved."
            )}
          </p>
        </div>
      </div>

      {data === null ? (
        <div className={cn("flex justify-center py-8", MUTED)}>
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : !data.connected ? (
        <p className="rounded-[12px] bg-[#f7f9fc] p-3 text-[12.5px] text-[#475467]">
          {tx(
            "اربط رقمك التجاري أعلاه لتكتب نصوصك الخاصة. تُرسل الرسائل بنصوص مدار حتى ذلك الحين.",
            "Connect your business number above to write your own texts. Messages use Madar's texts until then."
          )}
        </p>
      ) : !data.allowed ? (
        <p className="rounded-[12px] bg-[#eff6ff] p-3 text-[12.5px] text-[#1e3a8a]">
          {tx(
            "النصوص الخاصة ضمن تطبيق «مراسلة واتساب».",
            "Your own texts are part of the WhatsApp Messaging app."
          )}{" "}
          <Link href={ROUTES.marketplaceDetails("whatsapp")} className="font-bold underline">
            {tx("عرض الباقات", "See the packages")}
          </Link>
        </p>
      ) : null}

      {data
        ? grouped.map((group) => (
            <div key={group.id} className="flex flex-col gap-2">
              <p className="text-[12px] font-bold text-[#344054]">{ar ? group.ar : group.en}</p>
              {group.items.map((item) => {
                const status = item.custom ? (STATUS[item.custom.status] ?? STATUS.PENDING) : null
                return (
                  <div
                    key={item.baseName}
                    className="flex flex-col gap-2 rounded-[14px] border border-[#eef2f8] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-bold text-[#0b1738]">{item.label}</span>
                        {item.hasDocument ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#667085]">
                            <FileText className="size-3" />
                            PDF
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-bold",
                            status ? status.tone : "bg-[#f1f5f9] text-[#475569]"
                          )}
                        >
                          {status
                            ? ar
                              ? status.ar
                              : status.en
                            : tx("نص مدار (افتراضي)", "Madar's text (default)")}
                        </span>
                      </div>
                      {editable ? (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => open(item)}
                            className="inline-flex h-8 items-center gap-1 rounded-[10px] bg-[#eff6ff] px-2.5 text-[12px] font-bold text-[#2563eb] hover:bg-[#dbeafe]"
                          >
                            <PenLine className="size-3.5" />
                            {item.custom ? tx("تعديل نصك", "Edit") : tx("اكتب نصك", "Write yours")}
                          </button>
                          {item.custom ? (
                            <button
                              type="button"
                              disabled={busy === item.baseName}
                              onClick={() => void reset(item)}
                              className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[#e1e7f0] px-2.5 text-[12px] font-semibold text-[#344054] hover:bg-[#f7f9fc] disabled:opacity-60"
                            >
                              <RotateCcw className="size-3.5" />
                              {tx("نص مدار", "Madar's text")}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    <p className="text-[12.5px] leading-6 whitespace-pre-line text-[#475467]">
                      {preview(
                        item,
                        item.custom?.status === "APPROVED" ? item.custom.body : item.defaultText
                      )}
                    </p>
                    {item.custom && item.custom.status !== "APPROVED" ? (
                      <p className="rounded-[10px] bg-[#f7f9fc] p-2 text-[12px] leading-5 whitespace-pre-line text-[#667085]">
                        {tx("نصك المرسل للمراجعة:", "Your text in review:")}{" "}
                        {preview(item, item.custom.body)}
                        {item.custom.rejectedReason ? (
                          <span className="mt-1 block font-semibold text-[#b91c1c]">
                            {tx("سبب ميتا:", "Meta's reason:")} {item.custom.rejectedReason}
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ))
        : null}

      {editing ? (
        <AppDialog
          open
          onOpenChange={(value) => !value && setEditing(null)}
          title={`${tx("نصك لرسالة", "Your text for")} «${editing.label}»`}
          contentClassName="max-w-2xl"
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDraft(editing.defaultText)}
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[#e1e7f0] px-4 text-[13px] font-semibold text-[#344054] hover:bg-[#f7f9fc]"
              >
                <RotateCcw className="size-4" />
                {tx("ابدأ من نص مدار", "Start from Madar's text")}
              </button>
              <button
                type="button"
                disabled={busy === "save" || !draft.trim()}
                onClick={() => void submit()}
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#2563eb] px-4 text-[13px] font-bold text-white hover:bg-[#1d4ed8] disabled:opacity-60"
              >
                {busy === "save" ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Send className="size-4" />
                )}
                {tx("أرسل لميتا للمراجعة", "Send to Meta for review")}
              </button>
            </div>
          }
        >
          <div className="flex flex-col gap-3" dir={ar ? "rtl" : "ltr"}>
            <div>
              <p className="mb-1.5 text-[12px] font-semibold text-[#344054]">
                {tx("أضف ما يتغير في كل رسالة:", "Add what changes in each message:")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {editing.fields.map((field) => (
                  <button
                    key={field}
                    type="button"
                    onClick={() => insert(field)}
                    className="rounded-full border border-[#c7d9ff] bg-[#eff6ff] px-2.5 py-1 text-[12px] font-bold text-[#2563eb] hover:bg-[#dbeafe]"
                  >
                    + {field}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              ref={area}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={7}
              className="w-full rounded-[12px] border border-[#e1e7f0] p-3 text-[13px] leading-6 text-[#0b1738] outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
            />
            <div className="rounded-[14px] bg-[#e7f8ee] p-3">
              <p className="mb-1 text-[11.5px] font-bold text-[#047857]">
                {tx("كما يراها العميل (مثال):", "As the customer sees it (example):")}
              </p>
              <p className="text-[13px] leading-6 whitespace-pre-line text-[#0b1738]">
                {preview(editing, draft)}
              </p>
            </div>
            <ul className={cn("list-disc ps-5 text-[11.5px] leading-5", MUTED)}>
              <li>
                {tx(
                  "لا تبدأ الرسالة أو تنهِها بحقل: ضع كلمة قبله أو بعده.",
                  "Don't start or end the message with a field: add a word before or after it."
                )}
              </li>
              <li>
                {tx(
                  "بلا عروض أو خصومات، وإلا تصنفها ميتا تسويقية وقد لا تصل.",
                  "No offers or discounts, or Meta files it as marketing and it may not arrive."
                )}
              </li>
              <li>
                {tx(
                  "المراجعة من دقائق إلى يوم. حتى الاعتماد يُرسل نص مدار.",
                  "Review takes minutes to a day. Madar's text goes out until then."
                )}
              </li>
            </ul>
          </div>
        </AppDialog>
      ) : null}
    </section>
  )
}
