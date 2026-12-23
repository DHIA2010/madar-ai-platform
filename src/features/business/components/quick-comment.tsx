"use client"

// A comment written straight into the history, without opening a dialog: type it, or press the
// microphone and say it. The browser turns the speech into text (Arabic first, English at a
// press), which lands in the box where it can be corrected before it is saved. Only the text is
// kept; the sound itself is not recorded.

import { useEffect, useRef, useState } from "react"
import { Mic, Send, Square } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton } from "@/components/app"

import type { ActivityInput } from "./history"

// What the browser's speech reader looks like (it has no types of its own everywhere).
interface SpeechResult {
  isFinal: boolean
  0: { transcript: string }
}
interface Listener {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type ListenerMaker = new () => Listener

function listenerMaker(): ListenerMaker | null {
  if (typeof window === "undefined") return null
  const scope = window as unknown as {
    SpeechRecognition?: ListenerMaker
    webkitSpeechRecognition?: ListenerMaker
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

const LANGUAGES = [
  ["ar-SA", "عربي"],
  ["en-US", "English"],
] as const
// A comment's first line is its title in the history; the rest goes under it.
const TITLE = 300

export function QuickComment({ onSave }: { onSave: (input: ActivityInput) => Promise<void> }) {
  const [text, setText] = useState("")
  // What is being heard right now, before the browser settles on the words.
  const [hearing, setHearing] = useState("")
  const [listening, setListening] = useState(false)
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number][0]>("ar-SA")
  const [busy, setBusy] = useState(false)
  // Known only in the browser: the server draws the box without the microphone.
  const [canListen, setCanListen] = useState(false)
  const show = useRef(setCanListen)
  const listener = useRef<Listener | null>(null)

  useEffect(() => {
    show.current(listenerMaker() !== null)
    return () => listener.current?.stop()
  }, [])

  function stop() {
    listener.current?.stop()
  }

  function listen() {
    const Maker = listenerMaker()
    if (!Maker) return
    const next = new Maker()
    next.lang = language
    next.continuous = true
    next.interimResults = true
    next.onresult = (event) => {
      let settled = ""
      let passing = ""
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        if (result.isFinal) settled += result[0].transcript
        else passing += result[0].transcript
      }
      if (settled.trim()) {
        setText(
          (current) => `${current}${current && !/\s$/.test(current) ? " " : ""}${settled.trim()}`
        )
      }
      setHearing(passing)
    }
    next.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        toast.error("اسمحوا للمتصفح باستخدام الميكروفون ثم حاولوا مرة أخرى.")
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        toast.error("تعذّر سماع الصوت. حاولوا مرة أخرى أو اكتبوا التعليق.")
      }
    }
    next.onend = () => {
      setListening(false)
      setHearing("")
      listener.current = null
    }
    listener.current = next
    try {
      next.start()
      setListening(true)
    } catch {
      listener.current = null
      toast.error("تعذّر تشغيل الميكروفون.")
    }
  }

  async function save() {
    const written = text.trim()
    if (!written) return
    stop()
    setBusy(true)
    try {
      // One short line is the whole comment. A longer one: its first line is the title in the
      // history and the rest goes under it; a single long line is kept whole under a short title.
      const [first, ...others] = written.split("\n")
      const rest = others.join("\n").trim()
      const fits = first.trim().length <= TITLE
      await onSave({
        kind: "note",
        subject: fits ? first.trim() : `${first.trim().slice(0, 80)}…`,
        body: fits ? rest || null : written,
        at: null,
      })
      setText("")
      toast.success("أُضيف التعليق")
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={cn(
        "mb-4 rounded-2xl border bg-background p-3 transition-colors focus-within:border-primary",
        listening ? "border-rose-400 ring-2 ring-rose-500/15" : "border-border/70"
      )}
    >
      <textarea
        rows={2}
        value={text}
        maxLength={4000}
        dir="auto"
        aria-label="تعليق جديد"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Ctrl or ⌘ with Enter saves; Enter alone is a new line.
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save()
        }}
        placeholder={
          canListen
            ? "اكتبوا تعليقًا، أو اضغطوا الميكروفون وتكلّموا…"
            : "اكتبوا تعليقًا: ما الذي قيل أو اتُّفق عليه…"
        }
        className="block w-full resize-none bg-transparent text-[13.5px] leading-6 text-foreground outline-none placeholder:text-muted-foreground"
      />
      {listening ? (
        <p className="mt-1 flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-rose-500" />
          <span className="min-w-0 truncate" dir="auto">
            {hearing || "نسمعكم… تكلّموا الآن"}
          </span>
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canListen ? (
          <>
            <button
              type="button"
              onClick={listening ? stop : listen}
              aria-pressed={listening}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-bold transition-colors",
                listening
                  ? "border-rose-500 bg-rose-500 text-white hover:bg-rose-600"
                  : "border-border/70 text-foreground hover:bg-muted"
              )}
            >
              {listening ? <Square className="size-3.5" /> : <Mic className="size-4" />}
              {listening ? "إيقاف" : "تسجيل صوتي"}
            </button>
            {listening ? null : (
              <div className="flex rounded-full border border-border/70 p-0.5">
                {LANGUAGES.map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={language === code}
                    onClick={() => setLanguage(code)}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[11.5px] font-bold transition-colors",
                      language === code
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : null}
        <span className="ms-auto" />
        <AppButton
          size="sm"
          icon={<Send />}
          loading={busy}
          disabled={text.trim().length === 0}
          onClick={() => void save()}
        >
          إضافة التعليق
        </AppButton>
      </div>
    </div>
  )
}
