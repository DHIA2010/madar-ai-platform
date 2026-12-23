// A phone number as people type it, read the same way everywhere in the Booking app: on the
// customer's page and in the staff's forms.

const ARABIC = "٠١٢٣٤٥٦٧٨٩"
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹"

// Arabic and Persian digits as the ones a phone number is kept in (an Arabic keyboard types
// ٠٥٠١٢٣٤٥٦٧, and it is the same number as 0501234567).
export const latinDigits = (value: string) =>
  value
    .replace(/[٠-٩]/g, (digit) => String(ARABIC.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(PERSIAN.indexOf(digit)))

// The number in the one form it is saved in, or null when it is not a number that can be
// reached: a Saudi mobile becomes 05XXXXXXXX however it was typed (5XXXXXXXX, +9665XXXXXXXX,
// 009665XXXXXXXX, with spaces or dashes); a number from another country keeps its "+" and code.
export function normalPhone(value: string): string | null {
  const typed = latinDigits(value).trim()
  const digits = typed.replace(/\D/g, "")
  const abroad = typed.startsWith("+") || digits.startsWith("00")
  const bare = digits.startsWith("00") ? digits.slice(2) : digits
  if (/^9665\d{8}$/.test(bare)) return `0${bare.slice(3)}`
  if (!abroad && /^05\d{8}$/.test(bare)) return bare
  if (!abroad && /^5\d{8}$/.test(bare)) return `0${bare}`
  // Typed as a Saudi mobile, with a digit missing or one too many: not a number.
  if (!abroad || bare.startsWith("966")) return null
  return /^[1-9]\d{8,14}$/.test(bare) ? `+${bare}` : null
}
