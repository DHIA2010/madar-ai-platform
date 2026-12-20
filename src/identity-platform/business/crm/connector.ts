import type { BusinessDealRow, BusinessInvoiceRow, BusinessLeadRow } from "../schemas"
import type { ExternalCrm } from "./flow"

// What Madar needs from a CRM outside it, the same for every one: a sign-in, and a reading of
// its people, deals and invoices as the rows Madar's own imports already take. A new CRM is one
// more file that fills this in (zoho.ts is the first); nothing else in Madar Business changes.

export type Fetch = typeof fetch

// Madar's own registration with that CRM (set once in Madar Admin).
export interface CrmClient {
  clientId: string
  clientSecret: string
  // Where the CRM sends the person back after they allow Madar.
  redirectUri: string
}

// A signed-in company, for one read.
export interface CrmSession {
  accessToken: string
  apiDomain: string
}

export interface CrmTokens {
  refreshToken: string
  accessToken: string
  // Seconds the access token lasts.
  expiresIn: number
  apiDomain: string
  // The address that issued the tokens and renews them (per region in some CRMs).
  accountsServer: string
}

export interface CrmRead {
  leads: BusinessLeadRow[]
  deals: BusinessDealRow[]
  invoices: BusinessInvoiceRow[]
  // The stage names that CRM has, in its own order, for the matching page.
  labels: { lead: string[]; deal: string[] }
  // The deal stages that CRM itself marks as closing a deal, won or lost (empty when it
  // does not say).
  closed: { won: string[]; lost: string[] }
  // The latest change seen: the next read starts from here.
  latest: Date | null
  // Something the CRM would not give (a module the plan lacks), in its words. The rest is kept.
  warning: string | null
}

export interface CrmConnector {
  provider: ExternalCrm
  // The CRM's page where the person allows Madar to read.
  authorizeUrl(client: CrmClient, state: string): string
  // The CRM's answer (the address it sent the person back to) into tokens.
  exchange(client: CrmClient, params: Record<string, string>): Promise<CrmTokens>
  renew(
    client: CrmClient,
    held: { refreshToken: string; accountsServer: string; apiDomain: string }
  ): Promise<{ accessToken: string; expiresIn: number; apiDomain: string }>
  // Who signed in, as that CRM names them (shown on the page). Null when it will not say.
  account(session: CrmSession): Promise<string | null>
  // Everything changed since `since` (everything, the first time).
  read(session: CrmSession, since: Date | null): Promise<CrmRead>
  // Lets go of the sign-in on the CRM's side. Never throws.
  revoke(held: { refreshToken: string; accountsServer: string }): Promise<void>
}

// The CRM refused, in its own words.
export class CrmRefused extends Error {
  constructor(
    message: string,
    // The sign-in itself is no longer good (the person must connect again).
    readonly signedOut = false
  ) {
    super(message)
  }
}

// A row with every field a lead row has, so a connector states only what it knows.
export function leadRow(known: Partial<BusinessLeadRow>): BusinessLeadRow {
  return {
    externalId: null,
    fullName: null,
    company: null,
    email: null,
    phone: null,
    status: null,
    owner: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmContent: null,
    utmTerm: null,
    clickId: null,
    clickIdType: null,
    landingPage: null,
    referrer: null,
    notes: null,
    createdAt: null,
    contactedAt: null,
    ...known,
  }
}

export function dealRow(known: Partial<BusinessDealRow>): BusinessDealRow {
  return {
    externalId: null,
    title: null,
    company: null,
    email: null,
    phone: null,
    leadExternalId: null,
    stage: null,
    amount: null,
    owner: null,
    lostReason: null,
    openedAt: null,
    closedAt: null,
    ...known,
  }
}
