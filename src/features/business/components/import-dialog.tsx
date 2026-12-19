"use client"

import { useMemo, useRef, useState } from "react"
import { CheckCircle2, FileSpreadsheet, UploadCloud } from "lucide-react"
import { toast } from "sonner"

import { AppButton } from "@/components/app"

import { businessService } from "../services/business.service"
import {
  guessColumns,
  IMPORT_FIELDS,
  mapRows,
  type ParsedSheet,
  readSheet,
} from "../services/sheet"
import type { ImportKind, ImportResult } from "../types/business.types"
import { BizDialog, BizSelect } from "./biz-dialog"
import { formatNumber } from "./business-ui"

const KIND: Record<ImportKind, { title: string; what: string; needs: string[]; hint: string }> = {
  leads: {
    title: "استيراد العملاء المحتملين",
    what: "عميلًا محتملًا",
    needs: ["fullName", "firstName", "company", "email", "phone"],
    hint: "صدّر العملاء المحتملين من نظامك (Zoho أو HubSpot أو غيرهما) كملف Excel أو CSV. إن كان الملف يحوي أعمدة utm أو معرّف النقرة فسنربط كل عميل بحملته.",
  },
  deals: {
    title: "استيراد الصفقات",
    what: "صفقة",
    needs: ["title", "company"],
    hint: "صدّر الصفقات من نظامك. نربط كل صفقة بعميلها المحتمل عن طريق رقمه في النظام أو بريده أو جواله.",
  },
  subscriptions: {
    title: "استيراد الاشتراكات",
    what: "اشتراكًا",
    needs: ["customer", "email", "phone"],
    hint: "صدّر الاشتراكات من نظام الفوترة لديك (Excel أو CSV). نربط كل مشترك بالعميل المحتمل صاحب البريد أو الجوال نفسه، فيظهر الإعلان الذي جاء به.",
  },
  invoices: {
    title: "استيراد الفواتير",
    what: "فاتورة",
    needs: ["number", "customer", "externalId"],
    hint: "صدّر الفواتير من نظامك. نربط كل فاتورة بصفقتها عن طريق رقم الصفقة أو اسم العميل.",
  },
}

export function ImportDialog({
  kind,
  open,
  onClose,
  onImported,
}: {
  kind: ImportKind
  open: boolean
  onClose: () => void
  onImported: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [sheet, setSheet] = useState<ParsedSheet | null>(null)
  const [mapping, setMapping] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const fields = IMPORT_FIELDS[kind]
  const copy = KIND[kind]

  function reset() {
    setSheet(null)
    setMapping({})
    setResult(null)
    if (input.current) input.current.value = ""
  }

  function close() {
    reset()
    onClose()
  }

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const parsed = await readSheet(file)
      if (parsed.rows.length === 0) {
        toast.error("لم نجد صفوفًا في الملف. تأكد أن أول صف يحوي أسماء الأعمدة.")
        return
      }
      setSheet(parsed)
      setMapping(guessColumns(kind, parsed.headers))
    } catch {
      toast.error("تعذّر قراءة الملف. جرّب حفظه بصيغة Excel أو CSV.")
    } finally {
      setBusy(false)
    }
  }

  const ready = copy.needs.some((key) => (mapping[key] ?? -1) >= 0)
  const preview = useMemo(() => {
    if (!sheet) return []
    const shown = fields.filter((field) => (mapping[field.key] ?? -1) >= 0).slice(0, 6)
    return sheet.rows.slice(0, 4).map((cells) => shown.map((field) => cells[mapping[field.key]]))
  }, [sheet, mapping, fields])
  const shownFields = fields.filter((field) => (mapping[field.key] ?? -1) >= 0).slice(0, 6)

  async function run() {
    if (!sheet) return
    setBusy(true)
    try {
      const done = await businessService.importRows(kind, mapRows(kind, sheet, mapping))
      setResult(done)
      onImported()
    } catch {
      toast.error("تعذّر الاستيراد. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={close}
      size="xl"
      icon={<FileSpreadsheet />}
      title={copy.title}
      description={copy.hint}
      footer={
        result ? (
          <AppButton onClick={close}>تم</AppButton>
        ) : (
          <>
            <AppButton variant="outline" onClick={close}>
              إلغاء
            </AppButton>
            <AppButton onClick={run} disabled={!sheet || !ready} loading={busy && !!sheet}>
              {sheet ? `استيراد ${formatNumber(sheet.rows.length)} صفًّا` : "استيراد"}
            </AppButton>
          </>
        )
      }
    >
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={(event) => void pick(event.target.files?.[0])}
      />
      {result ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 className="size-12 text-emerald-500" />
          <p className="text-lg font-bold text-foreground">اكتمل الاستيراد</p>
          <div className="flex flex-wrap justify-center gap-2 text-sm">
            <span className="rounded-full bg-emerald-500/10 px-3 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
              {formatNumber(result.created)} {copy.what} جديدة
            </span>
            <span className="rounded-full bg-muted px-3 py-1 font-semibold text-muted-foreground">
              {formatNumber(result.updated)} محدّثة
            </span>
            {kind !== "leads" ? (
              <span className="rounded-full bg-sky-500/10 px-3 py-1 font-semibold text-sky-700 dark:text-sky-300">
                {formatNumber(result.linked ?? 0)} مرتبطة بمصدرها
              </span>
            ) : null}
            {result.invalid > 0 ? (
              <span className="rounded-full bg-amber-500/10 px-3 py-1 font-semibold text-amber-700 dark:text-amber-300">
                {formatNumber(result.invalid)} صف ناقص تم تجاوزه
              </span>
            ) : null}
          </div>
        </div>
      ) : !sheet ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className="flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-border bg-muted/30 px-6 py-12 text-center transition-colors hover:border-primary/50 hover:bg-accent/40"
        >
          <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <UploadCloud className="size-7" />
          </span>
          <span className="text-base font-bold text-foreground">
            {busy ? "جارٍ قراءة الملف…" : "اختر ملف Excel أو CSV"}
          </span>
          <span className="text-sm text-muted-foreground">
            أول صف في الملف يجب أن يحوي أسماء الأعمدة
          </span>
        </button>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <FileSpreadsheet className="size-5 shrink-0 text-primary" />
              <span className="truncate text-sm font-semibold text-foreground" dir="auto">
                {sheet.fileName}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatNumber(sheet.rows.length)} صفًّا
              </span>
            </div>
            <AppButton variant="ghost" size="sm" onClick={reset}>
              ملف آخر
            </AppButton>
          </div>

          <div>
            <p className="mb-2 text-sm font-bold text-foreground">
              طابقنا الأعمدة تلقائيًا — صحّح ما يلزم
            </p>
            <div className="grid max-h-64 gap-x-4 gap-y-2 overflow-y-auto pe-1 sm:grid-cols-2">
              {fields.map((field) => (
                <label key={field.key} className="flex items-center gap-2 text-[13px]">
                  <span className="w-40 shrink-0 truncate text-muted-foreground">
                    {field.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <BizSelect
                      value={String(mapping[field.key] ?? -1)}
                      onChange={(next) =>
                        setMapping((current) => ({ ...current, [field.key]: Number(next) }))
                      }
                      ariaLabel={field.label}
                      options={[
                        { value: "-1", label: "— لا يوجد —" },
                        ...sheet.headers.map((header, index) => ({
                          value: String(index),
                          label: header,
                        })),
                      ]}
                    />
                  </div>
                </label>
              ))}
            </div>
          </div>

          {shownFields.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-border/70">
              <table className="w-full text-start text-xs">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    {shownFields.map((field) => (
                      <th
                        key={field.key}
                        className="whitespace-nowrap px-3 py-2 text-start font-semibold"
                      >
                        {field.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.map((cells, row) => (
                    <tr key={row} className="border-t border-border/60">
                      {cells.map((cell, index) => (
                        <td key={index} className="max-w-40 truncate px-3 py-2" dir="auto">
                          {cell || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {!ready ? (
            <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">
              اختر عمودًا واحدًا على الأقل يعرّف {copy.what} (الاسم أو البريد أو الجوال أو الرقم).
            </p>
          ) : null}
        </div>
      )}
    </BizDialog>
  )
}
