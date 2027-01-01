"use client"

// «مساعد مدار»: the business's own assistant inside Madar Booking. The person writes what they
// want, or says it into the microphone; the assistant answers from the business's bookings, and
// anything it is asked to change comes back as a card that does nothing until "confirm" is
// pressed. The same assistant can be reached from the person's own WhatsApp once linked.

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import {
  Check,
  Copy,
  Loader2,
  MessageCircle,
  Mic,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppInput } from "@/components/app"

import { dayOf, useBookingAccess, useBookingError, useBookingFormat } from "../hooks/use-booking"
import { bookingService } from "../services/booking.service"
import type {
  AssistantConversation,
  AssistantMessage,
  AssistantWhatsAppStatus,
} from "../types/booking.types"
import { BookingPage, LoadFailed, Loading } from "./shell"
import { FIELD, MUTED, PANEL, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXTAREA } from "./styles"

const SUGGESTIONS = ["today", "book", "service", "report"] as const
// A recording stops by itself after this long.
const MAX_RECORDING_MS = 60_000

function ActionCard({
  message,
  canManage,
  busy,
  onDecide,
}: {
  message: AssistantMessage
  canManage: boolean
  busy: boolean
  onDecide: (accept: boolean) => void
}) {
  const t = useTranslations("booking.assistant")
  const explain = useBookingError()
  const format = useBookingFormat()
  const action = message.action
  if (!action) return null
  const { view, status } = action
  const moment = (instant: string) => `${format.day(dayOf(instant))} · ${format.time(instant)}`
  const when = view.startsAt ? moment(view.startsAt) : null
  const rows: Array<[string, string]> = []
  if (view.kind === "create_booking") {
    rows.push([t("card.customer"), view.customerName ?? ""])
    if (view.customerPhone) rows.push([t("card.phone"), view.customerPhone])
    rows.push([t("card.service"), view.serviceName ?? ""])
    if (when) rows.push([t("card.time"), when])
    if (view.providerName) rows.push([t("card.staff"), view.providerName])
    if (view.price !== undefined) rows.push([t("card.price"), format.money(view.price)])
  } else if (view.kind === "create_service") {
    rows.push([t("card.service"), view.serviceName ?? ""])
    if (view.durationMinutes) rows.push([t("card.duration"), format.duration(view.durationMinutes)])
    if (view.price !== undefined) rows.push([t("card.price"), format.money(view.price)])
  } else if (view.kind === "create_provider") {
    rows.push([t("card.name"), view.providerName ?? ""])
    if (view.customerPhone) rows.push([t("card.phone"), view.customerPhone])
    if (view.serviceNames?.length) rows.push([t("card.services"), view.serviceNames.join("، ")])
    if (view.workDays?.length) {
      rows.push([
        t("card.days"),
        view.workDays.length === 7
          ? t("card.everyDay")
          : view.workDays.map((day) => format.weekday(day, "short")).join("، "),
      ])
    }
    if (view.startMinute !== undefined && view.endMinute !== undefined) {
      rows.push([
        t("card.hours"),
        `${format.clock(view.startMinute)} – ${format.clock(view.endMinute)}`,
      ])
    }
  } else if (view.kind === "update_service") {
    rows.push([t("card.service"), view.serviceName ?? ""])
    if (view.newName) rows.push([t("card.newName"), view.newName])
    if (view.newPrice !== undefined) rows.push([t("card.newPrice"), format.money(view.newPrice)])
    if (view.newDurationMinutes !== undefined) {
      rows.push([t("card.newDuration"), format.duration(view.newDurationMinutes)])
    }
    if (view.newActive !== undefined) {
      rows.push([t("card.newState"), t(view.newActive ? "card.on" : "card.off")])
    }
  } else if (view.kind === "create_time_off") {
    rows.push([t("card.who"), view.providerName ?? t("card.wholeBusiness")])
    if (when) rows.push([t("card.from"), when])
    if (view.endsAt) rows.push([t("card.to"), moment(view.endsAt)])
    if (view.note) rows.push([t("card.reason"), view.note])
  } else {
    rows.push([t("card.booking"), `#${view.bookingNumber ?? ""} · ${view.customerName ?? ""}`])
    rows.push([t("card.service"), view.serviceName ?? ""])
    if (view.kind === "move_booking") {
      if (view.previousStartsAt) rows.push([t("card.from"), moment(view.previousStartsAt)])
      if (when) rows.push([t("card.to"), when])
      if (view.providerName) rows.push([t("card.staff"), view.providerName])
    } else if (view.kind === "request_payment") {
      if (when) rows.push([t("card.time"), when])
      if (view.price !== undefined) rows.push([t("card.amount"), format.money(view.price)])
    } else {
      if (when) rows.push([t("card.time"), when])
      rows.push([t("card.newState"), t(`states.${view.status ?? "confirmed"}`)])
    }
  }
  const link = action.link
  // Where the thing that was made or changed can be seen.
  const open =
    view.kind === "create_service" || view.kind === "update_service"
      ? { href: ROUTES.bookingServices, label: t("card.openServices") }
      : view.kind === "create_provider" || view.kind === "create_time_off"
        ? { href: ROUTES.bookingProviders, label: t("card.openStaff") }
        : { href: ROUTES.bookingList, label: t("card.openBookings") }

  return (
    <div className="mt-2 rounded-[14px] border border-[#ddd6fe] bg-[#faf8ff] p-4">
      <p className="text-[13.5px] font-extrabold text-[#0b1738]">
        {t(status === "pending" ? `card.${view.kind}` : `card.named.${view.kind}`)}
      </p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className={MUTED}>{label}</dt>
            <dd className="font-semibold text-[#0b1738]">{value}</dd>
          </div>
        ))}
      </dl>
      {status === "pending" ? (
        canManage ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={cn(PRIMARY_BUTTON, "h-10")}
              disabled={busy}
              onClick={() => onDecide(true)}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {t("card.confirm")}
            </button>
            <button
              type="button"
              className={cn(SECONDARY_BUTTON, "h-10")}
              disabled={busy}
              onClick={() => onDecide(false)}
            >
              <X className="size-4" />
              {t("card.decline")}
            </button>
          </div>
        ) : (
          <p className={cn("mt-3 text-[12.5px]", MUTED)}>{t("card.viewOnly")}</p>
        )
      ) : null}
      {status === "done" ? (
        <div className="mt-3 space-y-2">
          <p className="flex flex-wrap items-center gap-3 text-[13px] font-bold text-[#137a41]">
            <span className="inline-flex items-center gap-1">
              <Check className="size-4" />
              {t("card.done")}
            </span>
            <Link
              href={open.href}
              className="font-semibold text-[#6d28d9] underline-offset-4 hover:underline"
            >
              {open.label}
            </Link>
          </p>
          {link ? (
            <div className="flex flex-wrap items-center gap-2">
              <code
                dir="ltr"
                className="max-w-full truncate rounded-[10px] border border-[#e1e7f0] bg-white px-3 py-2 text-[12px] text-[#0b1738]"
              >
                {link}
              </code>
              <button
                type="button"
                className={cn(SECONDARY_BUTTON, "h-10")}
                onClick={() =>
                  navigator.clipboard
                    .writeText(link)
                    .then(() => toast.success(t("card.linkCopied")))
                    .catch(() => undefined)
                }
              >
                <Copy className="size-4" />
                {t("card.copyLink")}
              </button>
              {action.whatsappLink ? (
                <a
                  href={action.whatsappLink}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(SECONDARY_BUTTON, "h-10")}
                >
                  <MessageCircle className="size-4 text-[#16a34a]" />
                  {t("card.sendOnWhatsApp")}
                </a>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {status === "declined" ? (
        <p className={cn("mt-3 text-[12.5px] font-semibold", MUTED)}>{t("card.declined")}</p>
      ) : null}
      {status === "failed" ? (
        <p role="alert" className="mt-3 text-[13px] font-semibold text-[#b42318]">
          {t("card.failed")} {explain({ code: action.error ?? undefined })}
        </p>
      ) : null}
    </div>
  )
}

// A form the assistant shows when it needs several details: filled here and sent as one answer.
function FormCard({
  message,
  busy,
  onAnswer,
}: {
  message: AssistantMessage
  busy: boolean
  onAnswer: (answers: Record<string, string>) => void
}) {
  const t = useTranslations("booking.assistant")
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const action = message.action
  if (!action || action.view.kind !== "ask") return null
  const fields = action.view.fields ?? []
  const set = (key: string, value: string) =>
    setAnswers((current) => ({ ...current, [key]: value }))
  const ready = fields.every((field) => !field.required || (answers[field.key] ?? "").trim())

  return (
    <form
      className="mt-2 space-y-3 rounded-[14px] border border-[#ddd6fe] bg-[#faf8ff] p-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (action.status === "pending" && ready) onAnswer(answers)
      }}
    >
      <p className="text-[13.5px] font-extrabold text-[#0b1738]">{action.view.title}</p>
      {action.status !== "pending" ? (
        <p className={cn("text-[12.5px] font-semibold", MUTED)}>
          {t(action.status === "done" ? "form.answered" : "form.closed")}
        </p>
      ) : (
        <>
          {fields.map((field) => (
            <div key={field.key}>
              <label
                className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
                htmlFor={`form-${message.id}-${field.key}`}
              >
                {field.label}
                {field.required ? <span className="text-[#b42318]"> *</span> : null}
              </label>
              {field.type === "choice" ? (
                <div className="flex flex-wrap gap-1.5">
                  {(field.options ?? []).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={answers[field.key] === option}
                      onClick={() => set(field.key, option)}
                      className={cn(
                        "min-h-9 rounded-full border px-3 py-1 text-[12.5px] font-semibold transition",
                        answers[field.key] === option
                          ? "border-[#6d28d9] bg-[#6d28d9] text-white"
                          : "border-[#e1e7f0] bg-white text-[#3b4a66] hover:bg-[#f7f9fc]"
                      )}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              ) : (
                <AppInput
                  id={`form-${message.id}-${field.key}`}
                  className={FIELD}
                  dir={field.type === "text" ? undefined : "ltr"}
                  inputMode={
                    field.type === "number" ? "decimal" : field.type === "phone" ? "tel" : undefined
                  }
                  placeholder={
                    field.type === "date"
                      ? "2027-01-31"
                      : field.type === "time"
                        ? "17:30"
                        : undefined
                  }
                  maxLength={200}
                  value={answers[field.key] ?? ""}
                  onChange={(event) => set(field.key, event.target.value)}
                />
              )}
            </div>
          ))}
          <button type="submit" className={cn(PRIMARY_BUTTON, "h-10")} disabled={busy || !ready}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {t("form.send")}
          </button>
        </>
      )}
    </form>
  )
}

// The person's own WhatsApp linked to the assistant: their number, the code that proves it, and
// Madar's number to write to.
function WhatsAppLink({
  status,
  onChange,
}: {
  status: AssistantWhatsAppStatus
  onChange: (next: AssistantWhatsAppStatus) => void
}) {
  const t = useTranslations("booking.assistant.whatsapp")
  const explain = useBookingError()
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)

  const run = async (work: () => Promise<AssistantWhatsAppStatus>) => {
    setBusy(true)
    try {
      onChange(await work())
      setCode("")
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setBusy(false)
    }
  }
  const chat = status.number ? `https://wa.me/${status.number.replace(/\D/g, "")}` : null

  return (
    <div className={cn(PANEL, "space-y-3 p-4 sm:p-5")}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#e7f8ee] text-[#16a34a]">
          <MessageCircle className="size-5" />
        </span>
        <div>
          <h2 className="text-[15px] font-extrabold text-[#0b1738]">{t("title")}</h2>
          <p className={cn("mt-0.5 text-[13px] leading-6", MUTED)}>{t("hint")}</p>
        </div>
      </div>
      {status.verified ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13px] font-semibold text-[#137a41]">
            <Check className="me-1 inline size-4" />
            {t("linked", { phone: status.phone ?? "" })}
          </p>
          {chat ? (
            <a href={chat} target="_blank" rel="noreferrer" className={cn(PRIMARY_BUTTON, "h-10")}>
              <MessageCircle className="size-4" />
              {t("open")}
            </a>
          ) : null}
          <button
            type="button"
            className={cn(SECONDARY_BUTTON, "h-10")}
            disabled={busy}
            onClick={() => run(() => bookingService.unlinkAssistantWhatsApp())}
          >
            {t("unlink")}
          </button>
        </div>
      ) : status.phone ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => bookingService.verifyAssistantWhatsApp(code))
          }}
        >
          <div>
            <label
              className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
              htmlFor="wa-code"
            >
              {t("codeLabel", { phone: status.phone })}
            </label>
            <AppInput
              id="wa-code"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className={cn(FIELD, "w-40")}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
            />
          </div>
          <button type="submit" className={PRIMARY_BUTTON} disabled={busy || code.length < 6}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("verify")}
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            disabled={busy}
            onClick={() => run(() => bookingService.unlinkAssistantWhatsApp())}
          >
            {t("changeNumber")}
          </button>
        </form>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => bookingService.linkAssistantWhatsApp(phone))
          }}
        >
          <div>
            <label
              className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]"
              htmlFor="wa-phone"
            >
              {t("phoneLabel")}
            </label>
            <AppInput
              id="wa-phone"
              dir="ltr"
              inputMode="tel"
              autoComplete="tel"
              placeholder="05xxxxxxxx"
              className={cn(FIELD, "w-52")}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>
          <button
            type="submit"
            className={PRIMARY_BUTTON}
            disabled={busy || phone.trim().length < 9}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("sendCode")}
          </button>
        </form>
      )}
    </div>
  )
}

// Reads an answer aloud with the device's own voice, where it has one.
function speak(words: string) {
  try {
    if (!("speechSynthesis" in window) || !words.trim()) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(words)
    utterance.lang = /[؀-ۿ]/.test(words) ? "ar-SA" : "en-US"
    window.speechSynthesis.speak(utterance)
  } catch {
    // No voice on this device: the answer is on screen all the same.
  }
}

const asBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(new Error("read"))
    reader.readAsDataURL(blob)
  })

export function BookingAssistantPage() {
  const t = useTranslations("booking.assistant")
  const explain = useBookingError()
  const format = useBookingFormat()
  const { canManage } = useBookingAccess()
  const [conversation, setConversation] = useState<AssistantConversation | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState("")
  // What the person just sent, shown at once while the assistant is thinking ("" for a
  // recording still being written down).
  const [sending, setSending] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bookingService
      .assistant()
      .then(setConversation)
      .catch(() => setFailed(true))
    return () => {
      recorder.current?.stream.getTracks().forEach((track) => track.stop())
      if (stopTimer.current) clearTimeout(stopTimer.current)
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  const count = conversation?.messages.length ?? 0
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [count, sending])

  const send = async (words: string) => {
    const message = words.trim()
    if (!message || sending !== null) return
    setDraft("")
    setSending(message)
    try {
      setConversation(await bookingService.askAssistant(message))
    } catch (error) {
      toast.error(explain(error))
      setDraft(message)
    } finally {
      setSending(null)
    }
  }

  // A recording: sent to be written down and answered, and the answer is read aloud.
  const sendRecording = async (blob: Blob) => {
    if (blob.size === 0 || sending !== null) return
    setSending("")
    try {
      const answered = await bookingService.askAssistantByVoice(
        await asBase64(blob),
        blob.type || "audio/webm"
      )
      setConversation(answered)
      const reply = answered.messages[answered.messages.length - 1]
      if (reply?.role === "assistant") speak(reply.content)
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setSending(null)
    }
  }

  const stopRecording = () => {
    if (stopTimer.current) clearTimeout(stopTimer.current)
    if (recorder.current?.state === "recording") recorder.current.stop()
  }

  const startRecording = async () => {
    if (recording || sending !== null) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const kind = ["audio/webm", "audio/mp4", "audio/ogg"].find((one) =>
        MediaRecorder.isTypeSupported(one)
      )
      const next = new MediaRecorder(stream, kind ? { mimeType: kind } : undefined)
      const parts: Blob[] = []
      next.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data)
      }
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        setRecording(false)
        void sendRecording(new Blob(parts, { type: next.mimeType || kind || "audio/webm" }))
      }
      recorder.current = next
      next.start()
      setRecording(true)
      stopTimer.current = setTimeout(stopRecording, MAX_RECORDING_MS)
    } catch {
      toast.error(t("voice.denied"))
    }
  }

  const decide = async (id: string, accept: boolean) => {
    setDeciding(id)
    try {
      setConversation(await bookingService.decideAssistantAction(id, accept))
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setDeciding(null)
    }
  }

  const answerForm = async (id: string, answers: Record<string, string>) => {
    setDeciding(id)
    try {
      setConversation(await bookingService.answerAssistantForm(id, answers))
    } catch (error) {
      toast.error(explain(error))
    } finally {
      setDeciding(null)
    }
  }

  const startOver = async () => {
    try {
      setConversation(await bookingService.clearAssistant())
    } catch (error) {
      toast.error(explain(error))
    }
  }

  const messages = conversation?.messages ?? []
  const empty = messages.length === 0 && sending === null
  const canRecord =
    Boolean(conversation?.voice) &&
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)

  return (
    <BookingPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        messages.length > 0 ? (
          <button type="button" className={SECONDARY_BUTTON} onClick={startOver}>
            <RotateCcw className="size-4" />
            {t("startOver")}
          </button>
        ) : null
      }
    >
      {failed ? <LoadFailed onRetry={() => window.location.reload()} /> : null}
      {!failed && !conversation ? <Loading /> : null}
      {conversation && !conversation.available ? (
        <p className={cn(PANEL, "p-5 text-[14px] leading-7 text-[#52607a]")}>{t("unavailable")}</p>
      ) : null}
      {conversation?.available ? (
        <div className={cn(PANEL, "flex h-[calc(100dvh-230px)] min-h-[420px] flex-col")}>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
            {empty ? (
              <div className="mx-auto max-w-[560px] py-8 text-center">
                <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-[#f5f3ff] text-[#6d28d9]">
                  <Sparkles className="size-6" />
                </span>
                <p className="mt-3 text-[18px] font-extrabold text-[#0b1738]">{t("hello")}</p>
                <p className={cn("mt-1 text-[13.5px] leading-6", MUTED)}>{t("helloHint")}</p>
                <div className="mt-5 grid gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="rounded-[12px] border border-[#e1e7f0] bg-white px-3 py-3 text-start text-[13px] font-semibold text-[#0b1738] transition hover:border-[#6d28d9] hover:bg-[#faf8ff]"
                      onClick={() => send(t(`suggestions.${key}`))}
                    >
                      {t(`suggestions.${key}`)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-start">
                  <p className="max-w-[85%] rounded-[16px] rounded-ss-[4px] bg-[#6d28d9] px-4 py-2.5 text-[14px] leading-7 whitespace-pre-wrap text-white">
                    {message.content}
                  </p>
                </div>
              ) : (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[92%] sm:max-w-[80%]">
                    <p className="rounded-[16px] rounded-se-[4px] bg-[#f4f6fa] px-4 py-2.5 text-[14px] leading-7 whitespace-pre-wrap text-[#0b1738]">
                      {message.content}
                    </p>
                    {message.action?.view.kind === "ask" ? (
                      <FormCard
                        message={message}
                        busy={deciding === message.id}
                        onAnswer={(answers) => answerForm(message.id, answers)}
                      />
                    ) : (
                      <ActionCard
                        message={message}
                        canManage={canManage}
                        busy={deciding === message.id}
                        onDecide={(accept) => decide(message.id, accept)}
                      />
                    )}
                  </div>
                </div>
              )
            )}
            {sending !== null ? (
              <>
                {sending ? (
                  <div className="flex justify-start">
                    <p className="max-w-[85%] rounded-[16px] rounded-ss-[4px] bg-[#6d28d9] px-4 py-2.5 text-[14px] leading-7 whitespace-pre-wrap text-white">
                      {sending}
                    </p>
                  </div>
                ) : null}
                <div className="flex justify-end">
                  <p className="inline-flex items-center gap-2 rounded-[16px] bg-[#f4f6fa] px-4 py-2.5 text-[13.5px] text-[#52607a]">
                    <Loader2 className="size-4 animate-spin" />
                    {sending ? t("thinking") : t("voice.listening")}
                  </p>
                </div>
              </>
            ) : null}
            <div ref={end} />
          </div>
          <form
            className="border-t border-[#e4e9f2] p-3 sm:p-4"
            onSubmit={(event) => {
              event.preventDefault()
              void send(draft)
            }}
          >
            <div className="flex items-end gap-2">
              {canRecord ? (
                <button
                  type="button"
                  className={cn(
                    "flex size-11 shrink-0 items-center justify-center rounded-[12px] border transition disabled:cursor-not-allowed disabled:opacity-60",
                    recording
                      ? "animate-pulse border-[#fecdca] bg-[#fef3f2] text-[#b42318]"
                      : "border-[#e1e7f0] bg-white text-[#6d28d9] hover:bg-[#faf8ff]"
                  )}
                  disabled={sending !== null}
                  aria-label={recording ? t("voice.stop") : t("voice.start")}
                  title={recording ? t("voice.stop") : t("voice.start")}
                  onClick={() => (recording ? stopRecording() : void startRecording())}
                >
                  {recording ? (
                    <Square className="size-4 fill-current" />
                  ) : (
                    <Mic className="size-5" />
                  )}
                </button>
              ) : null}
              <textarea
                rows={1}
                className={cn(TEXTAREA, "max-h-40 min-h-11 flex-1 resize-none")}
                placeholder={recording ? t("voice.recording") : t("placeholder")}
                aria-label={t("placeholder")}
                maxLength={2000}
                disabled={recording}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void send(draft)
                  }
                }}
              />
              <button
                type="submit"
                className={cn(PRIMARY_BUTTON, "shrink-0")}
                disabled={!draft.trim() || sending !== null || recording}
                aria-label={t("send")}
              >
                <SendHorizontal className="size-4 rtl:-scale-x-100" />
                <span className="hidden sm:inline">{t("send")}</span>
              </button>
            </div>
            <p className={cn("mt-2 text-[12px]", MUTED)}>
              {t("note")}{" "}
              {t("usage", {
                used: format.number(conversation.usage.used),
                limit: format.number(conversation.usage.limit),
              })}
            </p>
          </form>
        </div>
      ) : null}
      {conversation?.available && conversation.whatsapp?.available ? (
        <WhatsAppLink
          status={conversation.whatsapp}
          onChange={(whatsapp) =>
            setConversation((current) => (current ? { ...current, whatsapp } : current))
          }
        />
      ) : null}
    </BookingPage>
  )
}
