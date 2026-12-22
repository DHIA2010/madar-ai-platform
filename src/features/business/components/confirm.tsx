"use client"

import { useEffect, useState } from "react"
import { CircleHelp, TriangleAlert } from "lucide-react"

import { AppButton } from "@/components/app"

import { BizDialog } from "./biz-dialog"

// Madar Business asks "are you sure?" in its own dialog, never the browser's box. Any page a
// Madar Business user sees calls confirmAction() and waits for the answer; the dialog itself is
// drawn once, by <ConfirmHost /> in the app's frame.
//
// Where no host is on the page (Madar One's own pages share some of these screens), the
// browser's box is asked as before, so nothing is ever deleted without a question.

export interface ConfirmQuestion {
  title: string
  // What happens if they go on, in a sentence.
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  // Deleting or disconnecting: the button says so in red.
  danger?: boolean
}

type Ask = (question: ConfirmQuestion) => Promise<boolean>
let host: Ask | null = null

export function confirmAction(question: ConfirmQuestion): Promise<boolean> {
  if (host) return host(question)
  return Promise.resolve(
    window.confirm([question.title, question.description].filter(Boolean).join("\n"))
  )
}

export function ConfirmHost() {
  const [asked, setAsked] = useState<{
    question: ConfirmQuestion
    answer: (yes: boolean) => void
  } | null>(null)

  useEffect(() => {
    const ask: Ask = (question) =>
      new Promise<boolean>((resolve) => {
        setAsked((before) => {
          // A second question while one is open: the first is taken as "no".
          before?.answer(false)
          return { question, answer: resolve }
        })
      })
    host = ask
    return () => {
      if (host === ask) host = null
    }
  }, [])

  const close = (yes: boolean) => {
    asked?.answer(yes)
    setAsked(null)
  }
  const question = asked?.question

  return (
    <BizDialog
      open={asked !== null}
      onClose={() => close(false)}
      size="md"
      icon={question?.danger ? <TriangleAlert /> : <CircleHelp />}
      title={question?.title ?? ""}
      description={question?.description}
      footer={
        <>
          <AppButton variant="outline" onClick={() => close(false)}>
            {question?.cancelLabel ?? "إلغاء"}
          </AppButton>
          <AppButton
            variant={question?.danger ? "destructive" : "default"}
            autoFocus
            onClick={() => close(true)}
          >
            {question?.confirmLabel ?? "متابعة"}
          </AppButton>
        </>
      }
    >
      {null}
    </BizDialog>
  )
}
