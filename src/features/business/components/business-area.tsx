"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { LockKeyhole } from "lucide-react"
import type { ReactNode } from "react"

import { AppButton } from "@/components/app"

import { useEntitlementsState } from "@/features/applications"
import { useWorkspace } from "@/features/workspace"

import { opensPart, PART_WORDS, partApp, partOfPage } from "../services/plan-parts"

// Wraps every CRM, support desk and inbox page (one platform, 27 December 2026). A page opens with
// the app its part comes with (plan-parts.ts); otherwise it says which app opens it.
export function BusinessArea({ children }: { children: ReactNode }) {
  const { currentOrganization } = useWorkspace()
  const pathname = usePathname() ?? ""
  const plan = useEntitlementsState()

  if (!currentOrganization) return null
  const part = partOfPage(pathname)
  // Until the plan is known such a page draws nothing: it would ask the server for what may be
  // closed.
  if (part !== null && !plan.loaded) return null
  const locked = part !== null && plan.entitlements !== null && !opensPart(plan.entitlements, part)
  if (locked && part) {
    return (
      <div
        dir="rtl"
        className="biz-area mx-auto flex w-full max-w-2xl flex-col items-center py-16 text-center"
      >
        <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <LockKeyhole className="size-7" />
        </span>
        <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-foreground">
          {PART_WORDS[part].title}
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-7 text-muted-foreground">
          {PART_WORDS[part].text}
        </p>
        <AppButton size="lg" className="mt-6" asChild>
          <Link href={partApp(part)}>{PART_WORDS[part].cta}</Link>
        </AppButton>
      </div>
    )
  }
  return (
    <div dir="rtl" className="biz-area mx-auto w-full max-w-[1440px] space-y-5 pb-8">
      {children}
    </div>
  )
}
