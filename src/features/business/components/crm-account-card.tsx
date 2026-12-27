"use client"

import Image from "next/image"
import Link from "next/link"
import { ArrowRight, Handshake } from "lucide-react"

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

// التكاملات → «نظام إدارة العملاء (CRM)» (one platform, 27 December 2026): which CRM the
// account's sales pages read -- Madar's own, Zoho or HubSpot -- and the way to change it. An
// account without the CRM app is shown what the app does.
export function CrmIntegrationsSection({ hasCrm }: { hasCrm: boolean }) {
  const crm = useLoad(() => (hasCrm ? businessService.crm() : Promise.resolve(null)), [hasCrm])
  const status = crm.data
  const outside = status && status.provider !== "madar" && status.connected
  const tiles: Array<{ key: CrmProvider; name: string }> = [
    { key: "zoho", name: CRM_NAME.zoho },
    { key: "hubspot", name: CRM_NAME.hubspot },
  ]
  return (
    <section className="mb-3.5 rounded-[16px] border border-[#e1e7f0] bg-white p-5" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-[#0b1738]">نظام إدارة العملاء (CRM)</h2>
          <p className="mt-1 text-[12.5px] leading-6 text-[#71809a]">
            {!hasCrm
              ? "العملاء المحتملون ومسار المبيعات والصفقات في مدار، مع ربط Zoho وHubSpot. يأتي مع تطبيق إدارة العملاء."
              : outside
                ? `صفحات المبيعات تقرأ من ${CRM_NAME[status.provider]} (${status.account ?? ""}) كل 15 دقيقة.`
                : "تعمل الآن على CRM مدار: العملاء المحتملون والصفقات تُحفظ في مدار نفسه. أو اربط نظامك."}
          </p>
        </div>
        <Link
          href={hasCrm ? `${ROUTES.businessConnect}#crm` : ROUTES.marketplaceDetails("crm")}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2878ff] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#1f68e5]"
        >
          {hasCrm ? "إدارة الربط" : "عرض تطبيق إدارة العملاء"}
          <ArrowRight className="size-3.5 rtl:rotate-180" />
        </Link>
      </div>
      {hasCrm ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-3 rounded-[12px] border border-[#e1e7f0] p-3">
            <span className="flex size-8 items-center justify-center rounded-lg bg-[#eef2ff] text-[#4f46e5]">
              <Handshake className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-[#0b1738]">CRM مدار</p>
              <p className="text-[11.5px] text-[#71809a]">
                {outside ? "متاح عند فصل النظام الخارجي" : "يعمل الآن"}
              </p>
            </div>
          </div>
          {tiles.map((tile) => {
            const on = outside && status.provider === tile.key
            return (
              <Link
                key={tile.key}
                href={`${ROUTES.businessConnect}#crm`}
                className="flex items-center gap-3 rounded-[12px] border border-[#e1e7f0] p-3 hover:border-[#2878ff]/50"
              >
                {ICON[tile.key] ? (
                  <Image src={ICON[tile.key]!} alt="" width={32} height={32} className="size-8" />
                ) : null}
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-[#0b1738]">{tile.name}</p>
                  <p className="text-[11.5px] text-[#71809a]">
                    {on ? "متصل" : "ربط (باقة الاحترافية)"}
                  </p>
                </div>
              </Link>
            )
          })}
        </div>
      ) : null}
    </section>
  )
}
