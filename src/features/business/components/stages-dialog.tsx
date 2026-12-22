"use client"

import { useState } from "react"
import { ChevronDown, ChevronUp, GripVertical, Plus, Settings2, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppButton, AppInput } from "@/components/app"

import { BizDialog } from "./biz-dialog"
import { formatNumber } from "./business-ui"

// The stages a company names itself, edited as one list: the potential customers' stages and
// the sales pipeline's stages are both changed here.

const MOST_STAGES = 12
export const STAGE_TONES = [
  "bg-sky-500",
  "bg-violet-500",
  "bg-amber-500",
  "bg-teal-500",
  "bg-pink-500",
  "bg-indigo-500",
  "bg-orange-500",
  "bg-cyan-500",
]
const TONES = STAGE_TONES

type StageDraft = { key: string; id: string | null; name: string }

// The company's own stages, edited as one list: drag a row (or use its arrows) to reorder,
// type to rename, add at the end, delete. Nothing changes until it is saved.
export function StagesDialog<Saved extends { id: string; name: string }>({
  open,
  title,
  description,
  // What stands in a stage, for the note about deleted stages ("صفقة مفتوحة", "عميلًا محتملًا").
  noun,
  stages,
  counts = {},
  save: saveStages,
  onClose,
  onSaved,
}: {
  open: boolean
  title: string
  description: string
  noun: string
  stages: Saved[]
  // How many records stand in each stage, by its id (when the screen knows).
  counts?: Record<string, number>
  save: (stages: Array<{ id: string | null; name: string }>) => Promise<{ items: Saved[] }>
  onClose: () => void
  onSaved: (stages: Saved[]) => void
}) {
  const [rows, setRows] = useState<StageDraft[]>(() =>
    stages.map((stage) => ({ key: stage.id, id: stage.id, name: stage.name }))
  )
  const [dragged, setDragged] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const move = (from: number, to: number) =>
    setRows((current) => {
      if (to < 0 || to >= current.length || from === to) return current
      const next = [...current]
      const [row] = next.splice(from, 1)
      next.splice(to, 0, row)
      return next
    })
  const names = rows.map((row) => row.name.trim().toLowerCase())
  const problem = rows.some((row) => !row.name.trim())
    ? "اكتب اسمًا لكل مرحلة."
    : new Set(names).size !== names.length
      ? "لا يمكن أن تحمل مرحلتان الاسم نفسه."
      : null
  // The open deals of the stages being deleted: they move to the first stage.
  const kept = new Set(rows.map((row) => row.id))
  const orphans = stages
    .filter((stage) => !kept.has(stage.id))
    .reduce((sum, stage) => sum + (counts[stage.id] ?? 0), 0)

  async function save() {
    setSaving(true)
    try {
      const saved = await saveStages(rows.map((row) => ({ id: row.id, name: row.name.trim() })))
      toast.success("حُفظت المراحل")
      onSaved(saved.items)
      onClose()
    } catch {
      toast.error("تعذّر حفظ المراحل. حاول مرة أخرى.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <BizDialog
      open={open}
      onClose={onClose}
      size="md"
      icon={<Settings2 />}
      title={title}
      description={description}
      footer={
        <>
          <AppButton variant="outline" onClick={onClose}>
            إلغاء
          </AppButton>
          <AppButton loading={saving} disabled={problem !== null} onClick={() => void save()}>
            حفظ المراحل
          </AppButton>
        </>
      }
    >
      <ol className="space-y-2">
        {rows.map((row, index) => (
          <li
            key={row.key}
            draggable
            onDragStart={(event) => {
              setDragged(row.key)
              event.dataTransfer.effectAllowed = "move"
              event.dataTransfer.setData("text/plain", row.key)
            }}
            onDragEnd={() => setDragged(null)}
            onDragOver={(event) => {
              if (dragged === null || dragged === row.key) return
              event.preventDefault()
              move(
                rows.findIndex((entry) => entry.key === dragged),
                index
              )
            }}
            className={cn(
              "flex items-center gap-2 rounded-xl border border-border/70 bg-card px-2 py-1.5 transition-opacity",
              dragged === row.key && "opacity-40"
            )}
          >
            <GripVertical
              className="size-4 shrink-0 cursor-grab text-muted-foreground"
              aria-hidden
            />
            <span
              className={cn("size-2.5 shrink-0 rounded-full", TONES[index % TONES.length])}
              aria-hidden
            />
            <AppInput
              value={row.name}
              maxLength={60}
              placeholder="اسم المرحلة"
              aria-label={`اسم المرحلة ${index + 1}`}
              className="h-9 flex-1"
              onChange={(event) =>
                setRows((current) =>
                  current.map((entry) =>
                    entry.key === row.key ? { ...entry, name: event.target.value } : entry
                  )
                )
              }
            />
            <button
              type="button"
              title="تقديم"
              aria-label="تقديم المرحلة"
              disabled={index === 0}
              onClick={() => move(index, index - 1)}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-30"
            >
              <ChevronUp className="size-4" />
            </button>
            <button
              type="button"
              title="تأخير"
              aria-label="تأخير المرحلة"
              disabled={index === rows.length - 1}
              onClick={() => move(index, index + 1)}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-30"
            >
              <ChevronDown className="size-4" />
            </button>
            <button
              type="button"
              title="حذف المرحلة"
              aria-label="حذف المرحلة"
              disabled={rows.length === 1}
              onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))}
              className="flex size-8 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-500/10 disabled:opacity-30"
            >
              <Trash2 className="size-4" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        disabled={rows.length >= MOST_STAGES}
        onClick={() =>
          setRows((current) => [
            ...current,
            { key: `new-${Date.now()}-${current.length}`, id: null, name: "" },
          ])
        }
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2.5 text-[13px] font-bold text-primary hover:bg-primary/5 disabled:opacity-40"
      >
        <Plus className="size-4" />
        إضافة مرحلة
      </button>
      {problem ? <p className="mt-3 text-xs font-semibold text-rose-600">{problem}</p> : null}
      {orphans > 0 ? (
        <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-800 dark:text-amber-200">
          في المراحل المحذوفة {formatNumber(orphans)} {noun}. تنتقل إلى أول مرحلة ولا تُحذف.
        </p>
      ) : null}
    </BizDialog>
  )
}
