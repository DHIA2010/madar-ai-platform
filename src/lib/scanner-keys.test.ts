import { describe, expect, it } from "vitest"

import { createScanKeyBuffer, hasArabic, latinFromKey } from "./scanner-keys"

// What an Arabic (101) keyboard types for each key a scanner presses, with and without Shift.
const ARABIC: Record<string, [string, string]> = {
  KeyS: ["س", "ٍ"],
  KeyK: ["ن", "،"],
  KeyU: ["ع", "‘"],
  KeyC: ["ؤ", "}"],
  KeyP: ["ح", "؛"],
  KeyW: ["ص", "ً"],
  KeyB: ["لا", "لآ"],
  Minus: ["-", "_"],
}

// Presses the keys a scanner sends for `code` on an Arabic keyboard.
function scanWithArabicKeyboard(code: string) {
  const buffer = createScanKeyBuffer()
  let typed = ""
  for (const char of code) {
    const upper = /[A-Z]/.test(char)
    const keyCode = /[A-Za-z]/.test(char)
      ? `Key${char.toUpperCase()}`
      : /\d/.test(char)
        ? `Digit${char}`
        : char === "-"
          ? "Minus"
          : "Space"
    const key = ARABIC[keyCode]?.[upper ? 1 : 0] ?? char
    typed += key
    buffer.key({
      key,
      code: keyCode,
      shiftKey: upper,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    })
  }
  return { typed, latin: buffer.text() }
}

describe("scanner keys", () => {
  it("rebuilds a SKU scanned with the keyboard set to Arabic", () => {
    const { typed, latin } = scanWithArabicKeyboard("SKU-261216-C3PW")
    expect(hasArabic(typed)).toBe(true)
    expect(latin).toBe("SKU-261216-C3PW")
  })

  it("keeps a key that types two Arabic letters as one Latin letter", () => {
    expect(scanWithArabicKeyboard("Bb").latin).toBe("Bb")
  })

  it("reads digits, the number pad and punctuation", () => {
    expect(latinFromKey("Digit7", false)).toBe("7")
    expect(latinFromKey("Numpad4", false)).toBe("4")
    expect(latinFromKey("Minus", true)).toBe("_")
    expect(latinFromKey("KeyA", false, true)).toBe("A")
    expect(latinFromKey("ArrowLeft", false)).toBeNull()
  })

  it("forgets a key taken back with Backspace, and starts over on reset", () => {
    const buffer = createScanKeyBuffer()
    const press = (key: string, code: string) =>
      buffer.key({ key, code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false })
    press("س", "KeyS")
    press("ن", "KeyK")
    press("Backspace", "Backspace")
    expect(buffer.text()).toBe("s")
    buffer.reset()
    expect(buffer.text()).toBe("")
  })

  it("leaves a number-only code alone: digits are the same in both languages", () => {
    expect(hasArabic("2612160427")).toBe(false)
  })
})
