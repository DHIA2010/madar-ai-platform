"use client"

import { useEffect, useState } from "react"

import {
  type ApplicationPricing,
  pricingService,
  type PublicPlatformSettings,
} from "../services/pricing.service"

import { useBusinessShell } from "@/hooks/use-business-shell"

// Pricing and the trial length change only when Madar staff edit them -- one fetch per page load,
// shared by every marketplace component that asks.
// One per product: Madar Business has its own prices (see use-business-shell).
const catalogRequests: Record<string, Promise<ApplicationPricing[]> | undefined> = {}
let settingsRequest: Promise<PublicPlatformSettings> | null = null

export function usePricingCatalog(): ApplicationPricing[] | null {
  const business = useBusinessShell().active
  const [loaded, setLoaded] = useState<{ business: boolean; catalog: ApplicationPricing[] } | null>(
    null
  )
  useEffect(() => {
    const key = business ? "business" : "one"
    catalogRequests[key] ??= pricingService.getCatalog(business).catch((error: unknown) => {
      catalogRequests[key] = undefined
      throw error
    })
    let cancelled = false
    catalogRequests[key]
      .then((next) => {
        if (!cancelled) setLoaded({ business, catalog: next })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [business])
  // Never the other product's prices while this one's are on their way.
  return loaded && loaded.business === business ? loaded.catalog : null
}

export function usePublicPlatformSettings(): PublicPlatformSettings | null {
  const [settings, setSettings] = useState<PublicPlatformSettings | null>(null)
  useEffect(() => {
    settingsRequest ??= pricingService.getPublicSettings().catch((error: unknown) => {
      settingsRequest = null
      throw error
    })
    let cancelled = false
    settingsRequest
      .then((next) => {
        if (!cancelled) setSettings(next)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return settings
}
