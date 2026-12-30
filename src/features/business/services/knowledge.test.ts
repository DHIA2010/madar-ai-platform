import { describe, expect, it } from "vitest"
import * as XLSX from "xlsx"

import {
  assistantErrorWord,
  KnowledgeFileError,
  noteBody,
  readKnowledgeFile,
  rowsToText,
  sheetsToText,
} from "./knowledge"

// jsdom's File has no text()/arrayBuffer() in every version: a file that surely has both.
function fileOf(name: string, content: string | ArrayBuffer, size?: number) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content).buffer : content
  return {
    name,
    size: size ?? bytes.byteLength,
    text: async () => (typeof content === "string" ? content : ""),
    arrayBuffer: async () => bytes,
  } as unknown as File
}

describe("a table as the text the assistant reads", () => {
  it("writes one line a row, the header first, cells joined with a bar", () => {
    expect(
      rowsToText([
        ["المنتج", "السعر", "المتوفر"],
        ["عباية سوداء", 250, "نعم"],
        ["طرحة", 60, "لا"],
      ])
    ).toBe("المنتج | السعر | المتوفر\nعباية سوداء | 250 | نعم\nطرحة | 60 | لا")
  })

  it("skips empty rows, keeps an empty cell in the middle and drops the ones at the end", () => {
    expect(
      rowsToText([
        ["الاسم", "اللون", "السعر"],
        ["", "  ", null],
        ["قميص", "", 90, "", ""],
        [],
        ["  حذاء \n رياضي ", "أبيض", "120"],
      ])
    ).toBe("الاسم | اللون | السعر\nقميص |  | 90\nحذاء رياضي | أبيض | 120")
  })

  it("puts each sheet under its name and leaves an empty sheet out", () => {
    expect(
      sheetsToText([
        {
          name: "الأسعار",
          rows: [
            ["المنتج", "السعر"],
            ["قهوة", 18],
          ],
        },
        { name: "فارغة", rows: [[""], []] },
        { name: " الفروع ", rows: [["المدينة"], ["الرياض"]] },
      ])
    ).toBe("## الأسعار\nالمنتج | السعر\nقهوة | 18\n\n## الفروع\nالمدينة\nالرياض")
  })

  it("writes a single unnamed table with no heading", () => {
    expect(sheetsToText([{ name: "Sheet1", rows: [["a", "b"]] }], false)).toBe("a | b")
  })
})

describe("a file picked for the assistant", () => {
  it("reads a CSV in the browser, Arabic kept", async () => {
    const sent = await readKnowledgeFile(
      fileOf("الأسعار.csv", "المنتج,السعر\nقهوة مختصة,18\n,\nشاي,9\n"),
      { pdf: true }
    )
    expect(sent).toEqual({
      name: "الأسعار.csv",
      text: "المنتج | السعر\nقهوة مختصة | 18\nشاي | 9",
    })
  })

  it("reads every sheet of an Excel file under its name", async () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["المنتج", "السعر"],
        ["عطر", 320],
      ]),
      "العطور"
    )
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["الفرع"], ["جدة"]]), "الفروع")
    const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    const sent = await readKnowledgeFile(fileOf("catalog.xlsx", bytes), { pdf: true })
    expect(sent).toEqual({
      name: "catalog.xlsx",
      text: "## العطور\nالمنتج | السعر\nعطر | 320\n\n## الفروع\nالفرع\nجدة",
    })
  })

  it("takes a text file as it is", async () => {
    expect(
      await readKnowledgeFile(fileOf("policy.md", "  ## الاسترجاع\nخلال 7 أيام.\n"), { pdf: true })
    ).toEqual({
      name: "policy.md",
      text: "## الاسترجاع\nخلال 7 أيام.",
    })
  })

  it("says to save a Word file as PDF", async () => {
    await expect(readKnowledgeFile(fileOf("menu.docx", "x"), { pdf: true })).rejects.toThrow(
      /Word غير مدعومة بعد.*PDF/
    )
  })

  it("refuses another kind of file, an empty one, and a PDF too big or not readable here", async () => {
    await expect(readKnowledgeFile(fileOf("photo.png", "x"), { pdf: true })).rejects.toBeInstanceOf(
      KnowledgeFileError
    )
    await expect(readKnowledgeFile(fileOf("empty.csv", "\n\n"), { pdf: true })).rejects.toThrow(
      /الملف فارغ/
    )
    await expect(
      readKnowledgeFile(fileOf("big.pdf", "x", 9_000_000), { pdf: true })
    ).rejects.toThrow(/8 ميجابايت/)
    await expect(readKnowledgeFile(fileOf("a.pdf", "x"), { pdf: false })).rejects.toThrow(
      /PDF غير متاحة/
    )
  })

  it("cuts a very long file at a line's end", async () => {
    const line = `${"س".repeat(99)}\n`
    const sent = await readKnowledgeFile(fileOf("long.txt", line.repeat(5000)), { pdf: true })
    expect("text" in sent && sent.text.length).toBeLessThanOrEqual(400_000)
    expect("text" in sent && sent.text.endsWith("س")).toBe(true)
  })
})

describe("the words around it", () => {
  it("words the server's refusals, and falls back otherwise", () => {
    expect(assistantErrorWord({ code: "BUSINESS_KNOWLEDGE_FULL" }, "x")).toMatch(/حدّها/)
    expect(assistantErrorWord({ code: "BUSINESS_KNOWLEDGE_BAD_ADDRESS" }, "x")).toMatch(/عنوان/)
    expect(assistantErrorWord({ code: "BUSINESS_KNOWLEDGE_PDF_LIMIT" }, "x")).toMatch(/غدًا/)
    expect(assistantErrorWord(new KnowledgeFileError("الملف فارغ"), "x")).toBe("الملف فارغ")
    expect(assistantErrorWord(new Error("boom"), "تعذّر الحفظ.")).toBe("تعذّر الحفظ.")
  })

  it("gives a note's text back with its sub-headings", () => {
    expect(
      noteBody("السياسات", [
        { heading: "السياسات", body: "مقدمة" },
        { heading: "السياسات · الشحن", body: "خلال يومين" },
        { heading: "السياسات · الشحن", body: "ورسومه 25" },
      ])
    ).toBe("مقدمة\n\n## الشحن\nخلال يومين\n\nورسومه 25")
  })
})
