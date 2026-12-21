"use client"

import Image from "next/image"
import Link from "next/link"
import { ArrowRight } from "lucide-react"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { useLoad } from "../hooks/use-load"
import { businessService } from "../services/business.service"
import type { CrmProvider } from "../types/business.types"
import { CRM_NAME } from "./business-ui"

// The company's connected CRM, as a card among the linked accounts (the ad platforms' page), in
// that page's own look. Nothing shows while the company works in Madar's own CRM.

const ICON: Partial<Record<CrmProvider, string>> = {
  zoho: ASSETS.crmZoho,
  hubspot: ASSETS.crmHubspot,
  salesforce: ASSETS.crmSalesforce,
  dynamics: ASSETS.crmDynamics,
}

export function CrmAccountCard() {
  const crm = useLoad(() => businessService.crm(), [])
  const status = crm.data
  if (!status || status.provider === "madar" || !status.connected) return null
  const icon = ICON[status.provider]
  const broken = status.problem === "signed_out" || status.problem === "refused"

  return (
    <div className="flex flex-col rounded-[14px] border border-[#e1e7f0] bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="rounded-full bg-[#f4f7fb] px-2.5 py-1 text-[11px] font-semibold text-[#5b6b85]">
          CRM
        </span>
        {broken ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff4e5] px-2.5 py-1 text-[11px] font-semibold text-[#b45309]">
            <span className="size-1.5 rounded-full bg-[#b45309]" />
            يحتاج انتباهًا
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f8ef] px-2.5 py-1 text-[11px] font-semibold text-[#07945e]">
            <span className="size-1.5 rounded-full bg-[#07945e]" />
            متصل
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#f4f7fb]">
          {icon ? (
            <Image src={icon} alt="" width={26} height={26} unoptimized />
          ) : (
            <span className="text-[13px] font-extrabold text-[#172649]">CRM</span>
          )}
        </div>
        <div className="min-w-0 text-right text-[15px] font-bold text-[#172649]">
          {CRM_NAME[status.provider]}
        </div>
      </div>

      <div className="mt-3 text-right">
        <div className="text-[11px] text-[#7b89a1]">الحساب المتصل</div>
        <div className="mt-1 truncate text-[13px] font-bold text-[#12a56b]" dir="ltr">
          {status.account || "1"}
        </div>
      </div>

      <Link href={ROUTES.businessConnect} className="mt-3">
        <span className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#f4f8ff] text-[11px] font-semibold text-[#2878ff] transition-colors hover:bg-[#eaf1ff]">
          <ArrowRight className="size-3.5 rtl:rotate-180" />
          عرض التفاصيل
        </span>
      </Link>
    </div>
  )
}
