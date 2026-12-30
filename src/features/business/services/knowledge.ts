import type {
  InboxSettings,
  InboxSettingsInput,
  KnowledgeFileInput,
  KnowledgePassage,
} from "../types/business.types"

// معرفة المساعد, the browser's side: a file read into the text the assistant learns from, the
// server's refusals in the store's words, and the small sums the page shows.

// What the server takes: a file's text, and a PDF's bytes.
export const KNOWLEDGE_TEXT_MAX = 400_000
export const KNOWLEDGE_PDF_MAX = 8_000_000
export const KNOWLEDGE_ACCEPT = ".pdf,.xlsx,.xls,.csv,.txt,.md"

// A refusal the person can do something about, already in Arabic.
export class KnowledgeFileError extends Error {}

const cellText = (cell: unknown) =>
  String(cell ?? "")
    .replace(/\s+/g, " ")
    .trim()

// A table as lines: one line a row, its cells joined with " | ", the header row first. Rows
// with nothing in them are left out; empty cells at a row's end are dropped.
export function rowsToText(rows: unknown[][]): string {
  const lines: string[] = []
  for (const row of rows) {
    const cells = row.map(cellText)
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop()
    if (cells.some((cell) => cell !== "")) lines.push(cells.join(" | "))
  }
  return lines.join("\n")
}

// A workbook as text: each sheet under "## <its name>", then its rows. A sheet with nothing in
// it is left out. `headings: false` for a file that is one unnamed table (a CSV).
export function sheetsToText(
  sheets: Array<{ name: string; rows: unknown[][] }>,
  headings = true
): string {
  const parts: string[] = []
  for (const sheet of sheets) {
    const body = rowsToText(sheet.rows)
    if (!body) continue
    parts.push(headings ? `## ${sheet.name.trim()}\n${body}` : body)
  }
  return parts.join("\n\n")
}

// No longer than the server takes, cut at a line's end (the server says the file was long).
function fitted(text: string) {
  if (text.length <= KNOWLEDGE_TEXT_MAX) return text
  const cut = text.lastIndexOf("\n", KNOWLEDGE_TEXT_MAX)
  return text.slice(0, cut > KNOWLEDGE_TEXT_MAX / 2 ? cut : KNOWLEDGE_TEXT_MAX)
}

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function readWorkbook(file: File, asText: boolean) {
  const XLSX = await import("xlsx")
  // A CSV is read as text so Arabic survives whatever the workbook reader would assume.
  const workbook = asText
    ? XLSX.read(await file.text(), { type: "string" })
    : XLSX.read(await file.arrayBuffer(), { type: "array" })
  return workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], {
      header: 1,
      raw: false,
      defval: "",
    }) as unknown[][],
  }))
}

// A file the store picked, as the server takes it: Excel, CSV and text are read here; a PDF
// goes as it is and the AI reads it on the server.
export async function readKnowledgeFile(
  file: File,
  options: { pdf: boolean }
): Promise<KnowledgeFileInput> {
  const name = file.name.slice(0, 200)
  const extension = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? "").toLowerCase()
  if (extension === "pdf") {
    if (!options.pdf) {
      throw new KnowledgeFileError(
        "قراءة ملفات PDF غير متاحة حاليًا. ارفعوا Excel أو CSV، أو الصقوا النص كملاحظة."
      )
    }
    if (file.size > KNOWLEDGE_PDF_MAX) {
      throw new KnowledgeFileError("ملف PDF أكبر من 8 ميجابايت. قسّموه أو ارفعوا نسخة أصغر.")
    }
    return { name, data: await readBase64(file) }
  }
  if (extension === "doc" || extension === "docx") {
    throw new KnowledgeFileError("ملفات Word غير مدعومة بعد. احفظوا الملف بصيغة PDF ثم ارفعوه.")
  }
  let text: string
  try {
    if (extension === "xlsx" || extension === "xls") {
      text = sheetsToText(await readWorkbook(file, false))
    } else if (extension === "csv") {
      text = sheetsToText(await readWorkbook(file, true), false)
    } else if (extension === "txt" || extension === "md") {
      text = (await file.text()).trim()
    } else {
      throw new KnowledgeFileError(
        "هذا النوع من الملفات غير مدعوم. المقبول: PDF وExcel وCSV والملفات النصية."
      )
    }
  } catch (error) {
    if (error instanceof KnowledgeFileError) throw error
    throw new KnowledgeFileError("تعذّرت قراءة الملف. تأكدوا أنه سليم وغير محمي بكلمة مرور.")
  }
  if (!text) throw new KnowledgeFileError("الملف فارغ: لا يوجد فيه نص يقرؤه المساعد.")
  return { name, text: fitted(text) }
}

// The server's refusals, in the store's words.
const REFUSAL: Record<string, string> = {
  BUSINESS_KNOWLEDGE_FULL:
    "وصلت معرفة المساعد إلى حدّها. احذفوا مصدرًا لا تحتاجونه ثم أضيفوا الجديد.",
  BUSINESS_KNOWLEDGE_BAD_ADDRESS:
    "هذا ليس عنوان موقع صحيحًا. اكتبوه كاملًا، مثل: https://example.com",
  BUSINESS_KNOWLEDGE_BAD_FILE: "تعذّرت قراءة هذا الملف. تأكدوا أنه ملف PDF سليم.",
  BUSINESS_KNOWLEDGE_FILE_TOO_BIG: "الملف أكبر من 8 ميجابايت. قسّموه أو ارفعوا نسخة أصغر.",
  BUSINESS_KNOWLEDGE_PDF_LIMIT: "وصلتم إلى حد ملفات PDF لهذا اليوم. حاولوا غدًا.",
  BUSINESS_KNOWLEDGE_NOT_A_SITE: "إعادة القراءة للمواقع فقط.",
  BUSINESS_AGENT_NEEDS_INFO:
    "علّموا المساعد أولًا: أضيفوا مصدرًا واحدًا على الأقل (موقعكم أو ملفًا أو سؤالًا وجوابًا) ثم شغّلوه.",
  BUSINESS_AI_TESTS_USED: "انتهت تجارب اليوم. حاولوا غدًا.",
  BUSINESS_AI_NOT_IN_PLAN: "المساعد الذكي ليس ضمن باقتكم الحالية.",
  PLAN_FEATURE_NOT_INCLUDED: "المساعد الذكي ليس ضمن باقتكم الحالية.",
  BUSINESS_UNAVAILABLE: "خدمة الذكاء الاصطناعي غير متاحة الآن. حاولوا بعد قليل.",
  BUSINESS_NOT_FOUND: "هذا المصدر لم يعد موجودًا.",
  BUSINESS_STORE_MESSAGE_NOT_APPROVED:
    "لم تعتمد ميتا قالب هذه الرسالة بعد. أرسلوه للاعتماد وانتظروا الموافقة ثم شغّلوها.",
  BUSINESS_STORE_MESSAGE_NO_NUMBER: "اربطوا رقم واتساب متجركم أولًا، ثم أعيدوا المحاولة.",
}

export function assistantErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === "string" ? code : null
}

// What to tell the person: the refusal's own words when it is one we know, else `fallback`.
export function assistantErrorWord(error: unknown, fallback: string): string {
  if (error instanceof KnowledgeFileError) return error.message
  const code = assistantErrorCode(error)
  if (code && REFUSAL[code]) return REFUSAL[code]
  if ((error as { status?: unknown } | null)?.status === 403) {
    return "لا تملكون صلاحية تعديل إعدادات المساعد."
  }
  return fallback
}

// The settings as the server takes them back (one part is changed, the rest goes as it is).
export const settingsInput = (settings: InboxSettings): InboxSettingsInput => ({
  enabled: settings.enabled,
  businessInfo: settings.businessInfo,
  instructions: settings.instructions,
  dataKinds: settings.dataKinds ?? [],
  verifyOtherNumber: settings.verifyOtherNumber === true,
  assistantName: settings.assistantName ?? "",
  tone: settings.tone === "formal" ? "formal" : "friendly",
  sells: settings.sells !== false,
})

// A size people can picture: about six characters to an Arabic word with its space.
export const wordsOfChars = (chars: number) => Math.max(chars > 0 ? 1 : 0, Math.round(chars / 6))

// A note's text as it was written, from its passages: a passage under "<title> · <heading>"
// began with a "## <heading>" line.
export function noteBody(title: string, passages: KnowledgePassage[]): string {
  const parts: string[] = []
  let last = title
  for (const passage of passages) {
    const prefix = `${title} · `
    if (passage.heading !== last && passage.heading.startsWith(prefix)) {
      parts.push(`## ${passage.heading.slice(prefix.length)}\n${passage.body}`)
    } else {
      parts.push(passage.body)
    }
    last = passage.heading
  }
  return parts.join("\n\n")
}
