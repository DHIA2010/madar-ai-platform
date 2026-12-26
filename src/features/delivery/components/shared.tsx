"use client"

import { ROUTES } from "@/constants/routes"

// The shop page's own address on this site.
export function shopLink(slug: string) {
  const origin = typeof window === "undefined" ? "" : window.location.origin
  return `${origin}${ROUTES.publicShop(slug)}`
}

// The server's error in the reader's language, for the codes the add-on raises.
export function deliveryErrorText(error: unknown, ar: boolean): string {
  const code = error && typeof error === "object" ? (error as { code?: string }).code : undefined
  const known: Record<string, [string, string]> = {
    DELIVERY_SLUG_TAKEN: [
      "هذا الرابط مستخدم، اختاروا رابطًا آخر.",
      "This link is taken. Choose another.",
    ],
    DELIVERY_BRANCH_UNKNOWN: ["أحد الفروع غير صحيح.", "One of the branches is not valid."],
    DELIVERY_IMAGE_TOO_LARGE: ["الصورة أكبر من 5 ميجابايت.", "The picture is larger than 5 MB."],
    DELIVERY_ORDER_CLOSED: ["هذا الطلب مغلق.", "This order is closed."],
    DELIVERY_ORDER_INVOICED: [
      "الطلب مفوتر ولا يمكن رفضه.",
      "This order is invoiced and can't be rejected.",
    ],
    DELIVERY_NOT_A_DELIVERY: ["طلب الاستلام لا يخرج للتوصيل.", "A pickup order is not sent out."],
    DELIVERY_PAYMENT_METHOD_REQUIRED: ["اختاروا طريقة الدفع.", "Choose how it was paid."],
    DELIVERY_PLUGIN_OFF: [
      "الإضافة متوقفة. فعّلوها من التطبيقات ← الإضافات.",
      "The add-on is off. Switch it on in Apps → Add-ons.",
    ],
    POS_INVOICE_INVALID_PAYMENT_METHOD: [
      "اختاروا طريقة دفع مفعّلة.",
      "Choose an enabled payment method.",
    ],
    VALIDATION_ERROR: ["راجعوا البيانات المدخلة.", "Check what you entered."],
  }
  const entry = code ? known[code] : undefined
  if (entry) return ar ? entry[0] : entry[1]
  return ar ? "تعذر تنفيذ الطلب. حاولوا مرة أخرى." : "Something went wrong. Try again."
}
