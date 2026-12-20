"use client"

import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, Eye, FileText, Loader2, Paperclip, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppDialog } from "@/components/app"

import { expenseService } from "../services"
import {
  type Expense,
  EXPENSE_RECEIPT_MAX_BYTES,
  EXPENSE_RECEIPT_MAX_FILES,
  EXPENSE_RECEIPT_TYPES,
} from "../types"
import { HEADING, MUTED } from "./expense-field"

import { type Locale, localeDirection } from "@/i18n/locales"

// Which of the picked files can be attached, and why the others cannot. `room` is how many more
// files the expense takes.
export function acceptReceipts(
  picked: File[],
  room: number
): { files: File[]; problem: "tooBig" | "badType" | "tooMany" | null } {
  let problem: "tooBig" | "badType" | "tooMany" | null = null
  const files: File[] = []
  for (const file of picked) {
    if (!EXPENSE_RECEIPT_TYPES.includes(file.type)) problem = "badType"
    else if (file.size === 0 || file.size > EXPENSE_RECEIPT_MAX_BYTES) problem = "tooBig"
    else if (files.length >= room) problem = "tooMany"
    else files.push(file)
  }
  return { files, problem }
}

const isImage = (url: string) => !/\.pdf(\?|$)/i.test(url)

// An expense's receipts: look at each one, add more, take one off. A repeating expense's
// receipt arrives after the expense itself, so this is where it is attached.
export function ExpenseReceiptsDialog({
  expense,
  canManage,
  onClose,
  onChanged,
}: {
  expense: Expense | null
  canManage: boolean
  onClose: () => void
  onChanged: (next: Expense) => void
}) {
  const t = useTranslations("expenses.receipts")
  const locale = useLocale()
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // The file being looked at, as an address the browser can show.
  const [shown, setShown] = useState<{ url: string; address: string; image: boolean } | null>(null)

  // The address is the browser's own copy of the file: let go of it when another is shown.
  useEffect(() => {
    return () => {
      if (shown) URL.revokeObjectURL(shown.address)
    }
  }, [shown])

  if (!expense) return null
  const urls = expense.attachmentUrls

  async function show(url: string) {
    setBusy(url)
    try {
      const file = await expenseService.readReceipt(url)
      const bytes = Uint8Array.from(window.atob(file.dataBase64), (char) => char.charCodeAt(0))
      const address = URL.createObjectURL(new Blob([bytes], { type: file.contentType }))
      setShown({ url, address, image: file.contentType.startsWith("image/") })
    } catch {
      toast.error(t("openError"))
    } finally {
      setBusy(null)
    }
  }

  async function add(picked: FileList | null) {
    if (!expense || !picked || picked.length === 0) return
    const { files, problem } = acceptReceipts([...picked], EXPENSE_RECEIPT_MAX_FILES - urls.length)
    if (problem) toast.error(t(problem))
    if (files.length === 0) return
    setBusy("add")
    try {
      onChanged(await expenseService.addReceipts(expense.id, files))
      toast.success(t("addSuccess"))
    } catch {
      toast.error(t("addError"))
    } finally {
      setBusy(null)
      if (picker.current) picker.current.value = ""
    }
  }

  async function remove(url: string) {
    if (!expense) return
    setBusy(url)
    try {
      onChanged(await expenseService.removeReceipt(expense.id, url))
      if (shown?.url === url) setShown(null)
      toast.success(t("removeSuccess"))
    } catch {
      toast.error(t("addError"))
    } finally {
      setBusy(null)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t("title")}
      description={expense.name}
      contentClassName="sm:max-w-xl"
      footer={
        <AppButton variant="outline" onClick={onClose}>
          {t("close")}
        </AppButton>
      }
    >
      <div dir={localeDirection(locale as Locale)} className="space-y-3">
        {urls.length === 0 ? (
          <p className={cn("py-6 text-center text-[13px]", MUTED)}>{t("empty")}</p>
        ) : (
          <ul className="space-y-2">
            {urls.map((url, index) => (
              <li
                key={url}
                className="flex items-center gap-2 rounded-[12px] border border-[#e1e7f0] bg-white px-3 py-2"
              >
                <FileText className={cn("size-4 shrink-0", MUTED)} />
                <span className={cn("min-w-0 flex-1 truncate text-[13px] font-semibold", HEADING)}>
                  {t("file", { number: index + 1 })}
                </span>
                <span className="rounded-full bg-[#f1f5fb] px-2 py-0.5 text-[10.5px] font-semibold text-[#6b7b96]">
                  {isImage(url) ? "IMG" : "PDF"}
                </span>
                <AppButton
                  size="sm"
                  variant="outline"
                  loading={busy === url}
                  icon={<Eye className="size-3.5" />}
                  onClick={() => void show(url)}
                >
                  {t("open")}
                </AppButton>
                {canManage ? (
                  <button
                    type="button"
                    aria-label={t("remove")}
                    title={t("remove")}
                    disabled={busy !== null}
                    onClick={() => void remove(url)}
                    className="flex size-8 items-center justify-center rounded-[8px] text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-40"
                  >
                    <Trash2 className="size-4" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {shown ? (
          <div className="space-y-2 rounded-[12px] border border-[#e1e7f0] bg-[#f7f9fd] p-2">
            {shown.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- a private file held in memory
              <img
                src={shown.address}
                alt={t("title")}
                className="mx-auto max-h-[420px] rounded-[8px] object-contain"
              />
            ) : (
              <iframe
                src={shown.address}
                title={t("title")}
                className="h-[420px] w-full rounded-[8px]"
              />
            )}
            <a
              href={shown.address}
              download={`receipt-${expense.expenseDate}${shown.image ? "" : ".pdf"}`}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#2878ff] hover:underline"
            >
              <Download className="size-3.5" />
              {t("download")}
            </a>
          </div>
        ) : null}

        {canManage && urls.length < EXPENSE_RECEIPT_MAX_FILES ? (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              accept={EXPENSE_RECEIPT_TYPES.join(",")}
              onChange={(event) => void add(event.target.files)}
            />
            <AppButton
              variant="outline"
              loading={busy === "add"}
              icon={
                busy === "add" ? <Loader2 className="size-4" /> : <Paperclip className="size-4" />
              }
              onClick={() => picker.current?.click()}
            >
              {t("add")}
            </AppButton>
          </>
        ) : null}
      </div>
    </AppDialog>
  )
}
