"use client"

import { X } from "lucide-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import {
  AppDialog,
  AppSelect,
  AppSelectContent,
  AppSelectItem,
  AppSelectTrigger,
  AppSelectValue,
} from "@/components/app"

// Madar Business's dialogs: a header with what the dialog is for, the form on a quiet surface,
// and the actions on their own bar -- with Madar's own dropdown and calendar inside, never the
// browser's.

const WIDTH = { md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-3xl" }

export function BizDialog({
  open,
  onClose,
  title,
  description,
  icon,
  footer,
  size = "lg",
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  icon?: ReactNode
  footer?: ReactNode
  size?: keyof typeof WIDTH
  children: ReactNode
}) {
  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onClose())}
      showCloseButton={false}
      contentClassName={cn(
        "biz-area gap-0 rounded-2xl bg-card p-0 shadow-2xl ring-1 ring-border",
        WIDTH[size]
      )}
      title={
        <span
          dir="rtl"
          className="-me-8 flex items-start gap-3 border-b border-border/70 px-5 py-4"
        >
          {icon ? (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary [&>svg]:size-5">
              {icon}
            </span>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] font-extrabold leading-7 text-foreground">
              {title}
            </span>
            {description ? (
              <span className="mt-0.5 block text-[12.5px] font-normal leading-5 text-muted-foreground">
                {description}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </span>
      }
      footer={
        footer ? (
          <div
            dir="rtl"
            className="flex w-full flex-wrap items-center justify-end gap-2 border-t border-border/70 bg-muted/40 px-5 py-3.5"
          >
            {footer}
          </div>
        ) : undefined
      }
    >
      {/* A question with nothing but its buttons has no body. */}
      {children === null || children === undefined ? null : (
        <div dir="rtl" className="px-5 py-5">
          {children}
        </div>
      )}
    </AppDialog>
  )
}

// A labelled field. `wide` takes the whole row of a two-column form.
export function Field({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string
  hint?: string
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <span className="mb-1.5 block text-[12.5px] font-bold text-foreground">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11.5px] text-muted-foreground">{hint}</span> : null}
    </div>
  )
}

// Madar's dropdown with a plain list of choices.
export function BizSelect<T extends string>({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  className,
}: {
  value: T
  onChange: (next: T) => void
  options: Array<{ value: T; label: string }>
  placeholder?: string
  ariaLabel?: string
  className?: string
}) {
  return (
    <AppSelect value={value} onValueChange={(next) => onChange(next as T)} dir="rtl">
      <AppSelectTrigger aria-label={ariaLabel} className={cn("w-full bg-transparent", className)}>
        <AppSelectValue placeholder={placeholder} />
      </AppSelectTrigger>
      <AppSelectContent>
        {options.map((option) => (
          <AppSelectItem key={option.value} value={option.value}>
            {option.label}
          </AppSelectItem>
        ))}
      </AppSelectContent>
    </AppSelect>
  )
}
