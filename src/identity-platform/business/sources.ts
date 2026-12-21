// Madar Business: reading what arrives with a lead, a deal or an invoice -- where the lead came
// from, what its status means, when it happened -- whatever CRM or sheet wrote it.

export const LEAD_PLATFORMS = [
  "google_ads",
  "meta_ads",
  "snapchat_ads",
  "tiktok_ads",
  "chatgpt_ads",
  "organic",
  "social",
  "email",
  "referral",
  "direct",
  "other",
  "unknown",
] as const
export type LeadPlatform = (typeof LEAD_PLATFORMS)[number]

export const AD_PLATFORMS: LeadPlatform[] = [
  "google_ads",
  "meta_ads",
  "snapchat_ads",
  "tiktok_ads",
  "chatgpt_ads",
]

// mql: marketing qualified (fits and showed interest). sql: sales qualified (sales accepted
// it as a real opportunity).
export const LEAD_STATUSES = ["new", "contacted", "mql", "sql", "unqualified", "converted"] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]
export const DEAL_STAGES = ["open", "won", "lost"] as const
export type DealStage = (typeof DEAL_STAGES)[number]
export const INVOICE_STATUSES = ["draft", "sent", "paid", "overdue", "void"] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

const CLICK_PLATFORM: Record<string, LeadPlatform> = {
  google: "google_ads",
  meta: "meta_ads",
  snapchat: "snapchat_ads",
  tiktok: "tiktok_ads",
}

function adPlatformOf(source: string): LeadPlatform | null {
  if (/tiktok/.test(source)) return "tiktok_ads"
  if (/snap/.test(source)) return "snapchat_ads"
  if (/facebook|meta|instagram|^fb$|^ig$/.test(source)) return "meta_ads"
  if (/chatgpt|openai/.test(source)) return "chatgpt_ads"
  if (/google|adwords|youtube|gads/.test(source)) return "google_ads"
  return null
}

// Where a lead came from. A click id is the strongest sign (only a paid click carries one); then
// the UTM tags; then the page it came from.
export function classifySource(input: {
  utmSource?: string | null
  utmMedium?: string | null
  clickIdType?: string | null
  referrer?: string | null
  hasTracking?: boolean
}): LeadPlatform {
  const clickPlatform = input.clickIdType ? CLICK_PLATFORM[input.clickIdType.toLowerCase()] : null
  if (clickPlatform) return clickPlatform
  const source = (input.utmSource ?? "").trim().toLowerCase()
  const medium = (input.utmMedium ?? "").trim().toLowerCase()
  if (source || medium) {
    const paid = /cpc|ppc|paid|ads?$|display|cpm|cpv|sponsored/.test(medium)
    if (/e-?mail|newsletter/.test(medium) || /e-?mail|newsletter/.test(source)) return "email"
    const platform = adPlatformOf(source)
    if (platform) {
      if (paid || !medium) return platform
      if (/organic|seo/.test(medium)) return platform === "google_ads" ? "organic" : "social"
      if (/social/.test(medium)) return "social"
      if (/referr/.test(medium)) return "referral"
      return platform
    }
    if (/organic|seo/.test(medium) || /bing|yahoo|duckduckgo/.test(source)) return "organic"
    if (/social/.test(medium) || /linkedin|twitter|^x$|whatsapp|telegram/.test(source)) {
      return "social"
    }
    if (/referr|partner|affiliate/.test(medium)) return "referral"
    if (/direct|\(none\)/.test(source) || /\(none\)/.test(medium)) return "direct"
    return "other"
  }
  const referrer = (input.referrer ?? "").trim().toLowerCase()
  if (referrer) {
    if (/google\.|bing\.|yahoo\.|duckduckgo\./.test(referrer)) return "organic"
    if (/facebook|instagram|tiktok|snapchat|linkedin|t\.co|twitter|x\.com/.test(referrer)) {
      return "social"
    }
    return "referral"
  }
  // The website script saw the visit and it carried nothing: the person typed the address.
  return input.hasTracking ? "direct" : "unknown"
}

// The click id columns a sheet or a form may carry, and the platform each one names.
export const CLICK_ID_FIELDS: Array<{ names: string[]; type: string }> = [
  { names: ["gclid", "gbraid", "wbraid"], type: "google" },
  { names: ["fbclid"], type: "meta" },
  { names: ["ttclid"], type: "tiktok" },
  { names: ["sccid", "sc_click_id", "scclid"], type: "snapchat" },
  { names: ["msclkid"], type: "microsoft" },
  { names: ["twclid"], type: "x" },
]

export function leadStatusOf(label: string | null | undefined): LeadStatus {
  const text = (label ?? "").trim().toLowerCase()
  if (!text) return "new"
  if (/convert|تم التحويل|محوّ?ل|عميل فعلي|customer|won|مكسوب/.test(text)) return "converted"
  if (
    /unqualif|not qualif|disqualif|junk|spam|invalid|lost|duplicat|archiv|wrong number|not interested|غير مؤهل|غير مهتم|مرفوض|ملغ|خاطئ|وهمي|مكرر|مؤرشف/.test(
      text
    )
  ) {
    return "unqualified"
  }
  // Called and nobody picked up: the team has tried, so the lead is no longer "new".
  if (/no answer|no response|not answer|unreachable|لا يرد|لم يرد|لا رد|مغلق/.test(text)) {
    return "contacted"
  }
  if (/mql|marketing[\s_-]*qualif|مؤهل تسويق|مهتم|warm|engaged/.test(text)) return "mql"
  // "Qualified" with nothing else is the sales team's word in most CRMs.
  if (/sql|qualif|مؤهل|opportunit|فرصة|hot|proposal|عرض سعر/.test(text)) return "sql"
  if (
    /contact|attempt|working|progress|follow|nurtur|reached|تم التواصل|تواصل|متابعة|جار|قيد/.test(
      text
    )
  ) {
    return "contacted"
  }
  return "new"
}

export function dealStageOf(label: string | null | undefined): DealStage {
  const text = (label ?? "").trim().toLowerCase()
  if (!text) return "open"
  if (/lost|خاسر|خسر|مفقود|ملغ|مرفوض|cancel|abandon|dead/.test(text)) return "lost"
  if (/won|مكسوب|ناجح|ربح|فوز|تم البيع|closed$|signed|paid|مدفوع|تم التعاقد/.test(text)) {
    return "won"
  }
  return "open"
}

export function invoiceStatusOf(label: string | null | undefined): InvoiceStatus {
  const text = (label ?? "").trim().toLowerCase()
  if (!text) return "sent"
  if (/void|cancel|ملغ|باطل/.test(text)) return "void"
  if (/unpaid|غير مدفوع/.test(text)) return "sent"
  if (/overdue|late|متأخر|مستحق/.test(text)) return "overdue"
  if (/paid|مدفوع|closed|settled|مسدد/.test(text)) return "paid"
  if (/draft|مسودة/.test(text)) return "draft"
  return "sent"
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const asciiDigits = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))

// The phone as digits only, Saudi mobiles in one form, so the same person matches whatever way
// the number was typed. Null when it is not a phone.
export function phoneKey(value: string | null | undefined): string | null {
  const digits = asciiDigits(value ?? "").replace(/\D/g, "")
  if (digits.length < 7) return null
  if (/^05\d{8}$/.test(digits)) return `966${digits.slice(1)}`
  if (/^5\d{8}$/.test(digits)) return `966${digits}`
  if (/^009665\d{8}$/.test(digits)) return digits.slice(2)
  return digits.slice(0, 20)
}

export function emailKey(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text.slice(0, 254) : null
}

// An amount as a sheet writes it: "12,500.00", "SAR 4,000", "٤٥٠٠ ر.س".
export function amountOf(value: string | number | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, value) : 0
  const text = asciiDigits(value ?? "")
    .replace(/٫/g, ".")
    .replace(/[^\d.,-]/g, "")
  if (!text) return 0
  // A comma followed by exactly two digits at the end is a decimal comma; any other is a
  // thousands mark.
  const normalized =
    /,\d{2}$/.test(text) && !text.includes(".")
      ? text.replace(/\./g, "").replace(",", ".")
      : text.replace(/,/g, "")
  const amount = Number.parseFloat(normalized)
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0
}

// A date as a sheet writes it: ISO, "2026-11-03 14:20", "03/11/2026", "3-11-2026 9:05".
// Day comes before month in the slashed form (the way it is written here). Null when unreadable.
export function dateOf(value: string | null | undefined): Date | null {
  const text = asciiDigits(value ?? "").trim()
  if (!text) return null
  const slashed = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2}))?/)
  if (slashed) {
    const year = Number(slashed[3]) < 100 ? 2000 + Number(slashed[3]) : Number(slashed[3])
    let day = Number(slashed[1])
    let month = Number(slashed[2])
    if (month > 12 && day <= 12) [day, month] = [month, day]
    const date = new Date(
      Date.UTC(year, month - 1, day, Number(slashed[4] ?? 9), Number(slashed[5] ?? 0))
    )
    return Number.isNaN(date.getTime()) || month > 12 ? null : date
  }
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T09:00:00Z` : text)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getUTCFullYear()
  return year < 2000 || year > 2100 ? null : date
}
