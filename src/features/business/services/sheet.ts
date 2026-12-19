import type { ImportKind } from "../types/business.types"

// Reading a file exported from a CRM (Excel or CSV) in the browser, and guessing which of its
// columns is which -- by the names Zoho, HubSpot, Salesforce and Arabic sheets give them. The
// person can correct every guess before anything is sent.

export interface SheetField {
  key: string
  label: string
  // Recognises the column's header.
  match: RegExp
}

const utm = (name: string) => new RegExp(`utm[\\s_-]*${name}`, "i")

export const IMPORT_FIELDS: Record<ImportKind, SheetField[]> = {
  leads: [
    {
      key: "fullName",
      label: "الاسم",
      match: /^(full[\s_]*)?name$|lead name|contact name|الاسم|اسم العميل/i,
    },
    { key: "firstName", label: "الاسم الأول", match: /first[\s_]*name|الاسم الأول/i },
    { key: "lastName", label: "اسم العائلة", match: /last[\s_]*name|اسم العائلة|الاسم الأخير/i },
    {
      key: "company",
      label: "الشركة",
      match: /company|account[\s_]*name|organi[sz]ation|الشركة|المنشأة|الجهة/i,
    },
    { key: "email", label: "البريد الإلكتروني", match: /e-?mail|البريد/i },
    { key: "phone", label: "الجوال", match: /phone|mobile|جوال|هاتف|رقم/i },
    { key: "status", label: "الحالة", match: /lead[\s_]*status|^status$|lifecycle|الحالة/i },
    { key: "owner", label: "المسؤول", match: /owner|assigned|المسؤول|الموظف/i },
    {
      key: "utmSource",
      label: "utm_source (المصدر)",
      match: /utm[\s_-]*source|lead[\s_]*source|^source$|المصدر/i,
    },
    { key: "utmMedium", label: "utm_medium (الوسيط)", match: utm("medium") },
    {
      key: "utmCampaign",
      label: "utm_campaign (الحملة)",
      match: /utm[\s_-]*campaign|^campaign([\s_]*name)?$|الحملة/i,
    },
    { key: "utmContent", label: "utm_content (الإعلان)", match: utm("content") },
    { key: "utmTerm", label: "utm_term (الكلمة)", match: utm("term") },
    { key: "gclid", label: "GCLID (جوجل)", match: /gclid|google[\s_]*click/i },
    { key: "fbclid", label: "FBCLID (ميتا)", match: /fbclid|facebook[\s_]*click/i },
    { key: "ttclid", label: "TTCLID (تيك توك)", match: /ttclid|tiktok[\s_]*click/i },
    { key: "sccid", label: "ScCid (سناب شات)", match: /sccid|snap(chat)?[\s_]*click/i },
    { key: "landingPage", label: "صفحة الهبوط", match: /landing|first[\s_]*page|صفحة الهبوط/i },
    {
      key: "contactedAt",
      label: "تاريخ أول تواصل",
      match:
        /first[\s_]*(contact|response|touch)|contacted[\s_]*(at|on|date|time)|أول تواصل|تاريخ التواصل/i,
    },
    {
      key: "createdAt",
      label: "تاريخ الإنشاء",
      match: /created|create[\s_]*date|تاريخ الإنشاء|التاريخ/i,
    },
    {
      key: "externalId",
      label: "رقم السجل في النظام",
      match: /record[\s_]*id|lead[\s_]*id|^id$|المعرف/i,
    },
    { key: "notes", label: "ملاحظات", match: /description|notes?|ملاحظ/i },
  ],
  deals: [
    {
      key: "title",
      label: "اسم الصفقة",
      match: /deal[\s_]*name|opportunity[\s_]*name|potential[\s_]*name|^name$|الصفقة|الفرصة/i,
    },
    { key: "company", label: "الشركة", match: /company|account[\s_]*name|الشركة|العميل/i },
    { key: "stage", label: "المرحلة", match: /stage|status|المرحلة|الحالة/i },
    { key: "amount", label: "المبلغ", match: /amount|value|revenue|المبلغ|القيمة/i },
    { key: "email", label: "بريد العميل", match: /e-?mail|البريد/i },
    { key: "phone", label: "جوال العميل", match: /phone|mobile|جوال|هاتف/i },
    {
      key: "leadExternalId",
      label: "رقم العميل المحتمل في النظام",
      match: /lead[\s_]*id|contact[\s_]*id/i,
    },
    { key: "owner", label: "المسؤول", match: /owner|المسؤول/i },
    { key: "openedAt", label: "تاريخ الإنشاء", match: /created|create[\s_]*date|تاريخ الإنشاء/i },
    {
      key: "closedAt",
      label: "تاريخ الإغلاق",
      match: /clos(e|ing)[\s_]*date|closed|تاريخ الإغلاق/i,
    },
    { key: "lostReason", label: "سبب الخسارة", match: /lost[\s_]*reason|reason|سبب/i },
    {
      key: "externalId",
      label: "رقم السجل في النظام",
      match: /record[\s_]*id|deal[\s_]*id|^id$|المعرف/i,
    },
  ],
  invoices: [
    {
      key: "number",
      label: "رقم الفاتورة",
      match: /invoice[\s_]*(number|no|#)|^number$|رقم الفاتورة/i,
    },
    { key: "customer", label: "العميل", match: /customer|account|company|client|العميل|الشركة/i },
    { key: "amount", label: "المبلغ", match: /grand[\s_]*total|total|amount|المبلغ|الإجمالي/i },
    { key: "status", label: "الحالة", match: /status|الحالة/i },
    {
      key: "issuedAt",
      label: "تاريخ الفاتورة",
      match: /invoice[\s_]*date|issue|^date$|تاريخ الفاتورة|التاريخ/i,
    },
    { key: "paidAt", label: "تاريخ الدفع", match: /paid|payment[\s_]*date|تاريخ الدفع/i },
    { key: "email", label: "بريد العميل", match: /e-?mail|البريد/i },
    {
      key: "dealExternalId",
      label: "رقم الصفقة في النظام",
      match: /deal[\s_]*id|opportunity[\s_]*id/i,
    },
    {
      key: "externalId",
      label: "رقم السجل في النظام",
      match: /record[\s_]*id|invoice[\s_]*id|^id$|المعرف/i,
    },
  ],
  subscriptions: [
    {
      key: "customer",
      label: "العميل",
      match: /customer|account|company|client|subscriber|^name$|العميل|المشترك|الشركة/i,
    },
    { key: "email", label: "بريد العميل", match: /e-?mail|البريد/i },
    { key: "phone", label: "جوال العميل", match: /phone|mobile|جوال|هاتف/i },
    { key: "plan", label: "الباقة", match: /plan|product|package|tier|الباقة|الخطة|المنتج/i },
    { key: "amount", label: "المبلغ", match: /amount|price|mrr|value|total|المبلغ|السعر|القيمة/i },
    {
      key: "interval",
      label: "دورة الفوترة",
      match: /interval|billing[\s_]*(cycle|period)|frequency|term|الدورة|الفترة/i,
    },
    { key: "status", label: "الحالة", match: /status|state|الحالة/i },
    { key: "startedAt", label: "تاريخ البدء", match: /start|created|activat|تاريخ البدء|البداية/i },
    {
      key: "renewsAt",
      label: "تاريخ التجديد",
      match: /renew|next[\s_]*(billing|payment)|expir|التجديد|الانتهاء/i,
    },
    {
      key: "cancelledAt",
      label: "تاريخ الإلغاء",
      match: /cancel(l?ed|lation)?[\s_]*(at|date)|churn|ended|تاريخ الإلغاء/i,
    },
    { key: "cancelReason", label: "سبب الإلغاء", match: /reason|سبب/i },
    {
      key: "externalId",
      label: "رقم السجل في النظام",
      match: /subscription[\s_]*id|record[\s_]*id|^id$|المعرف/i,
    },
  ],
}

export interface ParsedSheet {
  fileName: string
  headers: string[]
  rows: string[][]
}

export async function readSheet(file: File): Promise<ParsedSheet> {
  const XLSX = await import("xlsx")
  // A CSV is read as text so Arabic survives whatever the workbook reader would assume.
  const isText = /\.(csv|txt)$/i.test(file.name)
  const workbook = isText
    ? XLSX.read(await file.text(), { type: "string" })
    : XLSX.read(await file.arrayBuffer(), { type: "array" })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const table = (
    XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as unknown[][]
  )
    .map((row) => row.map((cell) => String(cell ?? "").trim()))
    .filter((row) => row.some((cell) => cell !== ""))
  if (table.length < 2) return { fileName: file.name, headers: [], rows: [] }
  const width = Math.max(...table.map((row) => row.length))
  const headers = Array.from(
    { length: width },
    (_, index) => table[0][index] || `العمود ${index + 1}`
  )
  return { fileName: file.name, headers, rows: table.slice(1) }
}

// For each field, the column that looks like it (-1 = none). A column serves one field only.
export function guessColumns(kind: ImportKind, headers: string[]): Record<string, number> {
  const used = new Set<number>()
  const mapping: Record<string, number> = {}
  for (const field of IMPORT_FIELDS[kind]) {
    const index = headers.findIndex((header, at) => !used.has(at) && field.match.test(header))
    mapping[field.key] = index
    if (index >= 0) used.add(index)
  }
  return mapping
}

const CLICK_COLUMNS: Array<[string, string]> = [
  ["gclid", "google"],
  ["fbclid", "meta"],
  ["ttclid", "tiktok"],
  ["sccid", "snapchat"],
]

// The sheet's rows as the server takes them.
export function mapRows(kind: ImportKind, sheet: ParsedSheet, mapping: Record<string, number>) {
  return sheet.rows.map((cells) => {
    const value = (key: string) => {
      const index = mapping[key] ?? -1
      return index >= 0 ? cells[index] || null : null
    }
    const row: Record<string, string | null> = {}
    for (const field of IMPORT_FIELDS[kind]) row[field.key] = value(field.key)
    if (kind === "leads") {
      // First and last name make the name when the sheet has no single name column.
      const joined = [row.firstName, row.lastName].filter(Boolean).join(" ")
      row.fullName = row.fullName ?? (joined || null)
      delete row.firstName
      delete row.lastName
      const click = CLICK_COLUMNS.find(([key]) => row[key])
      row.clickId = click ? row[click[0]] : null
      row.clickIdType = click ? click[1] : null
      for (const [key] of CLICK_COLUMNS) delete row[key]
    }
    return row
  })
}
