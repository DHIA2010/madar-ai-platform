// A barcode scanner types like a keyboard: it presses the keys of the code. With the computer's
// keyboard set to Arabic those same keys type Arabic letters ("SKU-1" arrives as "سنع-1"), so the
// typed text no longer matches. The browser still reports WHICH key was pressed (event.code), so
// the Latin text the scanner meant can be rebuilt from the keys -- whatever the keyboard language.

const SHIFTED_DIGITS = ")!@#$%^&*("

// [unshifted, shifted] for the punctuation keys of a US layout.
const PUNCTUATION: Record<string, [string, string]> = {
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Backquote: ["`", "~"],
  Space: [" ", " "],
  NumpadSubtract: ["-", "-"],
  NumpadAdd: ["+", "+"],
  NumpadDecimal: [".", "."],
  NumpadDivide: ["/", "/"],
  NumpadMultiply: ["*", "*"],
}

// The character a key types on an English (US) keyboard, or null for keys that type nothing.
export function latinFromKey(code: string, shift: boolean, capsLock = false): string | null {
  const letter = /^Key([A-Z])$/.exec(code)
  if (letter) return shift !== capsLock ? letter[1] : letter[1].toLowerCase()
  const digit = /^Digit(\d)$/.exec(code)
  if (digit) return shift ? SHIFTED_DIGITS[Number(digit[1])] : digit[1]
  const numpad = /^Numpad(\d)$/.exec(code)
  if (numpad) return numpad[1]
  const punctuation = PUNCTUATION[code]
  return punctuation ? punctuation[shift ? 1 : 0] : null
}

// Arabic letters (and Arabic-Indic digits) in what was typed: the keyboard was set to Arabic.
export function hasArabic(text: string): boolean {
  return /[؀-ۿ]/.test(text)
}

// Follows the keys pressed in one input to rebuild their Latin text: call `key` from onKeyDown,
// `reset` when the input is cleared, and read `text` on Enter.
export function createScanKeyBuffer() {
  let keys: string[] = []
  return {
    key(event: {
      key: string
      code: string
      shiftKey: boolean
      ctrlKey: boolean
      metaKey: boolean
      altKey: boolean
      getModifierState?: (key: "CapsLock") => boolean
    }) {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === "Backspace") {
        keys.pop()
        return
      }
      // The physical key first: on an Arabic keyboard some keys type two letters ("B" types "لا").
      const latin = latinFromKey(
        event.code,
        event.shiftKey,
        event.getModifierState?.("CapsLock") ?? false
      )
      if (latin !== null) keys.push(latin)
      else if (event.key.length === 1) keys.push(event.key)
    },
    reset() {
      keys = []
    },
    text() {
      return keys.join("").trim()
    },
  }
}
