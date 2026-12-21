"use client"

import { useState } from "react"
import Link from "next/link"
import { CalendarClock, CheckSquare } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppButton } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { AgendaItem } from "../types/business.types"
import { formatNumber, PageHeader, Panel, SkeletonBlock } from "./business-ui"
import { Chip } from "./campaigns-page"

// What the sales team has to do: every meeting still to come and every task not done yet, from
// all the potential customers and customers, in three groups -- late, today, and after today.

const ALL = "all"

const formatMoment = (value: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value))

// The same calendar day, in the person's own time.
const sameDay = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate()

function Row({
  entry,
  canWork,
  busy,
  onDone,
}: {
  entry: AgendaItem
  canWork: boolean
  busy: boolean
  onDone: () => void
}) {
  const about = entry.lead
    ? { href: ROUTES.businessLead(entry.lead.id), name: entry.lead.name }
    : entry.customer
      ? { href: ROUTES.businessCustomer(entry.customer.id), name: entry.customer.name }
      : null
  return (
    <li className="flex items-start gap-3 py-3">
      <span
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full [&>svg]:size-4",
          entry.kind === "meeting"
            ? "bg-indigo-500/10 text-indigo-600"
            : "bg-slate-500/10 text-slate-600"
        )}
      >
        {entry.kind === "meeting" ? <CalendarClock /> : <CheckSquare />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-bold text-foreground" dir="auto">
          {entry.title || (entry.kind === "meeting" ? "اجتماع" : "مهمة")}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {about ? (
            <Link href={about.href} className="font-semibold text-primary hover:underline">
              <span dir="auto">{about.name || "فتح الصفحة"}</span>
            </Link>
          ) : null}
          <span className={cn("tabular-nums", entry.late && "font-bold text-rose-600")}>
            {formatMoment(entry.at)}
          </span>
          {entry.by ? <span>{entry.by}</span> : null}
        </p>
        {entry.detail ? (
          <p
            className="mt-1 whitespace-pre-line text-xs leading-5 text-muted-foreground"
            dir="auto"
          >
            {entry.detail}
          </p>
        ) : null}
      </div>
      {entry.kind === "task" && entry.own && canWork ? (
        <AppButton size="sm" variant="outline" disabled={busy} onClick={onDone}>
          أُنجزت
        </AppButton>
      ) : null}
    </li>
  )
}

export function BusinessAgendaPage() {
  const { can } = usePermissions()
  const canWork = can("campaigns:manage")
  const agenda = useLoad(() => businessService.agenda(), [])
  const [person, setPerson] = useState(ALL)
  const [busy, setBusy] = useState(false)

  async function done(id: string) {
    setBusy(true)
    try {
      await businessService.setActivityDone(id, true)
      await agenda.reload()
      toast.success("أُنجزت المهمة")
    } catch {
      toast.error("تعذّر الحفظ. حاول مرة أخرى.")
    } finally {
      setBusy(false)
    }
  }

  const all = agenda.data?.items ?? []
  const people = [...new Set(all.map((entry) => entry.by).filter((name): name is string => !!name))]
  const items = person === ALL ? all : all.filter((entry) => entry.by === person)
  const today = new Date()
  const late = items.filter((entry) => entry.late)
  const dueToday = items.filter((entry) => !entry.late && sameDay(new Date(entry.at), today))
  const later = items.filter((entry) => !entry.late && !sameDay(new Date(entry.at), today))
  const groups = [
    { key: "late", title: "متأخرة", hint: "فات موعدها ولم تُنجز.", rows: late },
    { key: "today", title: "اليوم", hint: "ما بقي من اليوم.", rows: dueToday },
    { key: "later", title: "القادمة", hint: "بعد اليوم، الأقرب أولًا.", rows: later },
  ].filter((group) => group.rows.length > 0)

  return (
    <>
      <PageHeader
        title="المهام والمواعيد"
        description="كل اجتماع قادم وكل مهمة لم تُنجز، من جميع العملاء المحتملين والعملاء، في مكان واحد."
      />

      {people.length > 1 ? (
        <div className="flex flex-wrap gap-1.5">
          <Chip active={person === ALL} onClick={() => setPerson(ALL)}>
            الكل ({formatNumber(all.length)})
          </Chip>
          {people.map((name) => (
            <Chip key={name} active={person === name} onClick={() => setPerson(name)}>
              {name} ({formatNumber(all.filter((entry) => entry.by === name).length)})
            </Chip>
          ))}
        </div>
      ) : null}

      {agenda.error && !agenda.data ? (
        <p className="py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل القائمة.{" "}
          <button className="font-bold text-primary" onClick={() => void agenda.reload()}>
            إعادة المحاولة
          </button>
        </p>
      ) : !agenda.data ? (
        <SkeletonBlock className="h-64 rounded-2xl" />
      ) : groups.length === 0 ? (
        <Panel>
          <p className="py-10 text-center text-sm leading-7 text-muted-foreground">
            لا شيء مستحق الآن.
            <br />
            افتح أي عميل محتمل واضغط «جدولة اجتماع» أو «مهمة» ليظهر هنا.
          </p>
        </Panel>
      ) : (
        groups.map((group) => (
          <Panel
            key={group.key}
            title={`${group.title} (${formatNumber(group.rows.length)})`}
            hint={group.hint}
          >
            <ul className="divide-y divide-border/60">
              {group.rows.map((entry) => (
                <Row
                  key={entry.id}
                  entry={entry}
                  canWork={canWork}
                  busy={busy}
                  onDone={() => void done(entry.id)}
                />
              ))}
            </ul>
          </Panel>
        ))
      )}
    </>
  )
}
