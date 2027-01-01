import type { PurchasableApplication, SubscriptionPlanTier } from "../subscriptions/types"
import type { PackageEntitlements, PackageOffer, PricingMode } from "./types"

// Starting pricing, written once per application the first time pricing is read (seed.ts) and
// edited from Madar Admin after that. The November 2026 pricing: per-branch POS packages (one
// branch included, more as an add-on), two months free on yearly. An environment that already had
// pricing got the same figures once through migration 158.

interface DefaultPackage {
  name: string
  description: string
  features: string[]
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
  // Branches (workspaces) the package includes (default 1), and each further one; null = not sold.
  includedBranches?: number
  extraBranchMonthlyHalalas?: number | null
  extraBranchYearlyHalalas?: number | null
  // What the package unlocks beyond its app (subscriptions/entitlements.ts).
  entitlements?: PackageEntitlements
  isRecommended: boolean
  legacyPlanTier: SubscriptionPlanTier | null
  // A multi-year offer the package starts with (edited or removed in Madar Admin afterwards).
  offer?: PackageOffer
}

const sar = (amount: number) => amount * 100

// Every app package includes the free WhatsApp daily report. The paid add-on (more numbers and
// sends, subscriptions/addons.ts) is deliberately not mentioned here: it's offered only from
// Settings -> scheduled reports, never while buying an app. Migration 163 added the same line to
// environments that already had pricing.
export const DAILY_REPORT_FEATURE = "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)"

// Every package sells extra branches / workspaces at the same price: 99 a month, 999 a year.
function tier(
  legacyPlanTier: "starter" | "growth" | "pro",
  name: string,
  monthly: number,
  features: string[],
  options: {
    recommended?: boolean
    includedBranches?: number
    entitlements?: PackageEntitlements
    sellsBranches?: boolean
    offer?: PackageOffer
  } = {}
): DefaultPackage {
  const sellsBranches = options.sellsBranches ?? true
  return {
    name,
    description: "",
    features: options.sellsBranches === false ? features : [...features, DAILY_REPORT_FEATURE],
    monthlyPriceHalalas: sar(monthly),
    // Two months free.
    yearlyPriceHalalas: sar(monthly * 10),
    includedBranches: options.includedBranches ?? 1,
    extraBranchMonthlyHalalas: sellsBranches ? sar(99) : null,
    extraBranchYearlyHalalas: sellsBranches ? sar(999) : null,
    entitlements: options.entitlements ?? {},
    isRecommended: options.recommended ?? false,
    legacyPlanTier,
    offer: options.offer,
  }
}

const POS_PACKAGES: DefaultPackage[] = [
  tier(
    "starter",
    "أساسي",
    149,
    [
      "فرع واحد (فروع إضافية بـ 99 ر.س/شهر)",
      "أجهزة كاشير غير محدودة في الفرع",
      "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)",
      "العمل بدون إنترنت",
      "إدارة الورديات وحركات النقد وتقاريرها",
      "إدارة المخزون والعملاء",
      "الموردون والمشتريات والمصروفات",
      "التقارير الجاهزة",
    ],
    {
      // Suppliers, purchases and expenses are part of every cashier package (decided 28
      // December 2026): they are no longer apps of their own.
      entitlements: { shiftCash: true, procurement: true },
      // Two years for 1,699 instead of 2 x 1,490. Migration 169 gave the same offer to
      // environments that already had pricing.
      offer: { title: "عرض السنتين", priceHalalas: sar(1699), years: 2, endsOn: null },
    }
  ),
  tier(
    "growth",
    "نمو",
    249,
    [
      "كل مزايا الأساسي",
      "فرعان (فروع إضافية بـ 99 ر.س/شهر)",
      "أجهزة كاشير غير محدودة في كل فرع",
      "الأدوار والصلاحيات المخصصة",
      "قارئ فواتير المشتريات بالذكاء الاصطناعي",
    ],
    {
      recommended: true,
      includedBranches: 2,
      entitlements: { invoiceReader: true, shiftCash: true, customRoles: true, procurement: true },
    }
  ),
  tier(
    "pro",
    "احترافي",
    399,
    [
      "كل مزايا النمو",
      "3 فروع (فروع إضافية بـ 99 ر.س/شهر)",
      "أجهزة كاشير غير محدودة في كل فرع",
      "التقارير المخصصة",
      "فواتير الأعمال وعروض الأسعار",
      "دعم بأولوية",
    ],
    {
      includedBranches: 3,
      entitlements: {
        invoiceReader: true,
        shiftCash: true,
        customRoles: true,
        procurement: true,
        customReports: true,
        invoicing: true,
      },
    }
  ),
]

// Ads and E-commerce sell workspaces the same way POS sells branches (they're the same records).
const ADVERTISING_PACKAGES: DefaultPackage[] = [
  tier(
    "starter",
    "أساسي",
    149,
    [
      "مساحة عمل واحدة (مساحات إضافية بـ 99 ر.س/شهر)",
      "منصتان إعلانيتان (مثل ميتا وسناب)",
      "لوحة موحدة للحملات",
      "التقارير الجاهزة",
    ],
    { entitlements: { maxAdPlatforms: 2 } }
  ),
  tier(
    "growth",
    "نمو",
    299,
    [
      "كل مزايا الأساسي",
      "مساحتان عمل (مساحات إضافية بـ 99 ر.س/شهر)",
      "كل المنصات الإعلانية: ميتا، جوجل، تيك توك، سناب",
      "الأدوار والصلاحيات المخصصة",
    ],
    { recommended: true, includedBranches: 2, entitlements: { customRoles: true } }
  ),
  tier(
    "pro",
    "احترافي",
    549,
    [
      "كل مزايا النمو",
      "3 مساحات عمل (مساحات إضافية بـ 99 ر.س/شهر)",
      "التقارير المخصصة",
      "دعم بأولوية",
    ],
    { includedBranches: 3, entitlements: { customRoles: true, customReports: true } }
  ),
]

// One package with everything (the user's decision, 21 November 2026): every store, custom roles
// and reports, one workspace, more workspaces as the usual add-on. Migration 178 moved an
// environment that already had the three earlier packages onto it.
const ECOMMERCE_PACKAGES: DefaultPackage[] = [
  tier(
    "pro",
    "الباقة الشاملة",
    299,
    [
      "ربط متجرك بضغطة واحدة (سلة، زد، Shopify وغيرها)",
      "متاجر غير محدودة",
      "لوحة مبيعات المتجر: الطلبات والإيرادات ومتوسط قيمة الطلب",
      "متابعة المنتجات والطلبات والعملاء",
      "الزوار المباشرون على المتجر",
      "تتبع مصدر كل طلب (UTM ومعرّفات النقر)",
      "التقارير الجاهزة والتقارير المخصصة",
      "أدوار وصلاحيات مخصصة لفريقك",
      "مساحة عمل واحدة (مساحات إضافية بـ 99 ر.س/شهر أو 999 ر.س/سنة)",
      "دعم بأولوية",
    ],
    { recommended: true, entitlements: { customRoles: true, customReports: true } }
  ),
]

// The rest of the apps (supplies, expenses, the retired madarApps card) keep the original
// account-wide tiers until priced on their own, and don't sell branches.
const TIERED_PACKAGES: DefaultPackage[] = [
  tier("starter", "Starter", 99, ["متجر واحد", "تقارير أساسية", "دعم عبر البريد"], {
    sellsBranches: false,
  }),
  tier("growth", "Growth", 299, ["حتى 3 متاجر", "تقارير متقدمة", "دعم أولوية"], {
    recommended: true,
    sellsBranches: false,
  }),
  tier("pro", "Pro", 499, ["حتى 10 متاجر", "جميع المزايا", "دعم مخصص"], {
    sellsBranches: false,
  }),
]

// What the one Booking package lists. Migration 180 wrote the same lines to environments that
// already had pricing.
// What every Madar Booking package has; each package adds its own limits on top (below).
const BOOKING_SHARED_FEATURES = [
  "صفحة حجز باسم نشاطك يحفظها العميل على جواله كتطبيق",
  "تقويم يومي وشهري يمنع تعارض المواعيد، مع قائمة الانتظار وطلبات الإلغاء وتغيير الموعد",
  "الدفع أونلاين عند الحجز: عربون أو كامل المبلغ",
  "كاشير الحجوزات: فاتورة ضريبية واحدة معتمدة من هيئة الزكاة للخدمات والمنتجات، مع الورديات",
  "تأكيد وتذكير وطلب تقييم على واتساب، وحملات واتساب لعملائك",
  "العروض والكوبونات والباقات وبطاقات الهدايا",
  "الولاء والمحاسبة والمصروفات مشمولة",
  "بوابة التحضير وتقارير الحجوزات وتذكير الحجوزات غير المكتملة",
  "الظهور في دليل «احجز مع مدار» وأدوات محركات البحث وبكسلات الإعلانات",
  "أدوار وصلاحيات مخصصة وتقارير مخصصة",
]

// Madar Booking's three packages (decided 2 January 2027): the same product in each, sized by
// service providers, branches and how much the AI answers. Each is 500 riyals a year under the
// matching package of the market's main booking platform. Migration 269 matches.
const bookingFeatures = (limits: string[]) => [...limits, ...BOOKING_SHARED_FEATURES]

export const BOOKING_FEATURES = bookingFeatures([
  "حتى 10 مقدّمي خدمة",
  "فرع واحد (فروع إضافية بـ 99 ر.س/شهر أو 999 ر.س/سنة)",
  "مساعد مدار: 300 رسالة شهريًا",
  "رد الذكاء الاصطناعي على واتساب: 500 محادثة شهريًا",
])
const BOOKING_ADVANCED_FEATURES = bookingFeatures([
  "حتى 25 مقدّم خدمة",
  "3 فروع",
  "مساعد مدار: 1,000 رسالة شهريًا",
  "رد الذكاء الاصطناعي على واتساب: 1,500 محادثة شهريًا",
])
const BOOKING_PRO_FEATURES = bookingFeatures([
  "عدد غير محدود من مقدّمي الخدمة",
  "5 فروع",
  "مساعد مدار: 3,000 رسالة شهريًا",
  "رد الذكاء الاصطناعي على واتساب: 4,000 محادثة شهريًا",
])

// The WhatsApp messaging app (decided 28 November 2026): two packages, from the merchant's own
// business number. It replaces the daily report's paid add-on, which is no longer sold. Meta bills
// the merchant's WhatsApp account for the messages themselves. Migration 208 matches.
export const WHATSAPP_BASIC_FEATURES = [
  "إرسال الفاتورة للعميل تلقائيًا على واتساب بعد كل عملية بيع",
  "إرسال الفواتير وعروض الأسعار من رقم منشأتك",
  "التقرير اليومي المخصص: حتى 5 أرقام و3 مرات يوميًا وفترة تختارها",
  "تقرير الإعلانات اليومي على واتساب",
  "رسوم رسائل واتساب تُدفع لميتا مباشرة من حساب منشأتك",
]
export const WHATSAPP_ADVANCED_FEATURES = [
  "كل مزايا الأساسية",
  "حملات واتساب: أرسل عروضك لعملائك من رقم منشأتك",
  "شرائح العملاء: الجدد والمنقطعون والأكثر شراءً وأعضاء الولاء",
  "جدولة الحملات ونتائج الإرسال والقراءة",
  "إلغاء الاشتراك تلقائيًا لمن لا يرغب بالعروض",
]

// The CRM app (one platform, 27 December 2026): Madar's own CRM, and from الاحترافية the outside
// CRMs, automation, AI insights and billing.
export const CRM_BASIC_FEATURES = [
  "العملاء المحتملون ومسار المبيعات والصفقات",
  "الشركات وجهات الاتصال وكل ما حدث مع كل عميل",
  "المهام والمواعيد والتعليقات والمكالمات",
  "استيراد العملاء من ملف، ونماذج الموقع ونماذج ميتا",
  "معرفة مصدر كل عميل: الحملة والمنصة",
  "فريق المبيعات وتوزيع العملاء",
]
export const CRM_PRO_FEATURES = [
  "كل مزايا الأساسية",
  "ربط Zoho وHubSpot",
  "أتمتة المبيعات: متابعة ورسائل ومهام تلقائية",
  "تحليل العملاء المحتملين بالذكاء الاصطناعي",
  "الاشتراكات والمدفوعات لعملائك",
  "تقارير المبيعات والفريق والأهداف",
]

const single = (name: string, monthly: number, features: string[]): DefaultPackage => ({
  ...tier("starter", name, monthly, features, { recommended: true, sellsBranches: false }),
})

export function defaultPricingFor(application: PurchasableApplication): {
  mode: PricingMode
  packages: DefaultPackage[]
} {
  switch (application) {
    case "pos":
      return { mode: "packages", packages: POS_PACKAGES }
    case "advertising":
      return { mode: "packages", packages: ADVERTISING_PACKAGES }
    case "ecommerce":
      return { mode: "packages", packages: ECOMMERCE_PACKAGES }
    case "promotions":
      return {
        mode: "fixed",
        packages: [
          single("العروض الترويجية", 59, [
            "خصومات تلقائية في الكاشير",
            "على كل المنتجات أو منتجات وفئات محددة",
            "جدولة بالأيام والساعات لكل فرع",
          ]),
        ],
      }
    case "invoicing":
      return {
        mode: "fixed",
        packages: [
          single("الفواتير وعروض الأسعار", 79, [
            "عروض أسعار بمراجعات وقبول إلكتروني من العميل",
            "فواتير ضريبية للمنشآت معتمدة من هيئة الزكاة (الربط والاعتماد)",
            "مستخلصات المقاولات والدفعات المقدمة والمحتجزات",
            "إشعارات دائنة ومدينة وتحصيل الدفعات",
          ]),
        ],
      }
    case "accounting":
      return {
        mode: "fixed",
        packages: [
          {
            ...single("المحاسبة", 149, [
              "قيود تلقائية من المبيعات والمشتريات والمصروفات",
              "دليل حسابات جاهز وقيود يدوية وأرصدة افتتاحية",
              "ميزان المراجعة وقائمة الدخل والمركز المالي",
              "ذمم العملاء والموردين وملخص ضريبة القيمة المضافة",
              "إقفال الفترات المحاسبية",
            ]),
            // Its own app, not a tier of the account-wide plan.
            legacyPlanTier: null,
          },
        ],
      }
    case "booking": {
      // Three packages (2 January 2027; one package with everything before that). Loyalty,
      // accounting, WhatsApp and expenses come with each (subscriptions/types.ts's
      // INCLUDED_APPLICATIONS).
      const bookingTier = (
        name: string,
        monthly: number,
        yearly: number,
        features: string[],
        includedBranches: number,
        entitlements: PackageEntitlements,
        recommended = false
      ): DefaultPackage => ({
        ...tier("starter", name, monthly, features, {
          recommended,
          includedBranches,
          entitlements: { customRoles: true, customReports: true, ...entitlements },
        }),
        yearlyPriceHalalas: sar(yearly),
        // Its own app, not a tier of the account-wide plan.
        legacyPlanTier: null,
      })
      return {
        mode: "packages",
        packages: [
          bookingTier("الأساسية", 249, 2499, BOOKING_FEATURES, 1, {
            bookingProviders: 10,
            assistantMessages: 300,
            aiConversations: 500,
          }),
          bookingTier(
            "المتقدمة",
            549,
            5499,
            BOOKING_ADVANCED_FEATURES,
            3,
            { bookingProviders: 25, assistantMessages: 1000, aiConversations: 1500 },
            true
          ),
          // No bookingProviders: as many as the business has.
          bookingTier("الاحترافية", 1449, 14499, BOOKING_PRO_FEATURES, 5, {
            assistantMessages: 3000,
            aiConversations: 4000,
          }),
        ],
      }
    }
    case "loyalty":
      return {
        mode: "fixed",
        packages: [
          {
            ...single("الولاء", 99, [
              "نقاط على كل ريال يدفعه العميل في الحجوزات والكاشير",
              "مكافآت يستبدلها العميل بنقاطه: خصم أو منتج أو خدمة مجانية",
              "نقاط إضافية على تقييم قوقل والطلب عبر الإنترنت",
              "بطاقة ولاء بتصميم نشاطك ورمز QR للانضمام",
              "بطاقة في Apple Wallet بتنبيهات الرصيد والقرب من المتجر",
            ]),
            // Its own app, not a tier of the account-wide plan.
            legacyPlanTier: null,
          },
        ],
      }
    case "menu":
      return {
        mode: "fixed",
        packages: [
          {
            ...single("المنيو الإلكتروني", 99, [
              "منيو برمز QR بالعربية والإنجليزية وبصور الأصناف",
              "طلب من الطاولة أو للاستلام ولوحة طلبات مباشرة",
              "رمز QR لكل طاولة مع استدعاء النادل وطلب الحساب",
              "الأحجام والإضافات والسعرات ومسببات الحساسية",
              "فاتورة ضريبية من الطلب مع الكاشير",
            ]),
            // Its own app, not a tier of the account-wide plan.
            legacyPlanTier: null,
          },
        ],
      }
    case "whatsapp":
      return {
        mode: "packages",
        packages: [
          {
            ...tier("starter", "الأساسية", 79, WHATSAPP_BASIC_FEATURES, { sellsBranches: false }),
            legacyPlanTier: null,
          },
          {
            ...tier("growth", "المتقدمة", 149, WHATSAPP_ADVANCED_FEATURES, {
              recommended: true,
              sellsBranches: false,
              entitlements: { whatsappCampaigns: true },
            }),
            legacyPlanTier: null,
          },
        ],
      }
    case "crm":
      return {
        mode: "packages",
        packages: [
          {
            ...tier("starter", "الأساسية", 199, CRM_BASIC_FEATURES, { sellsBranches: false }),
            legacyPlanTier: null,
          },
          {
            ...tier("growth", "الاحترافية", 399, CRM_PRO_FEATURES, {
              recommended: true,
              sellsBranches: false,
              entitlements: { crmPro: true },
            }),
            legacyPlanTier: null,
          },
        ],
      }
    case "customReports":
      return {
        mode: "fixed",
        packages: [
          single("التقارير المخصصة", 79, [
            "منشئ تقارير بالحقول والفلاتر",
            "حفظ التقارير ومشاركتها",
            "تصدير التقارير",
          ]),
        ],
      }
    case "ai":
      return {
        mode: "fixed",
        packages: [
          {
            ...single("الذكاء الاصطناعي", 99, [
              "إجابات فورية بلغة طبيعية",
              "تحليلات ورسوم بيانية تلقائية",
              "يعمل مع كل تطبيقاتك المفعّلة",
            ]),
            legacyPlanTier: null,
          },
        ],
      }
    case "madarComplete":
      return {
        mode: "fixed",
        packages: [
          {
            name: "مدار الكامل",
            description: "جميع تطبيقات مدار في اشتراك واحد",
            features: [
              "جميع التطبيقات الحالية والمستقبلية",
              "فرع واحد (فروع إضافية بـ 99 ر.س/شهر)",
              "دعم فني مخصص",
              "أولوية في الميزات الجديدة",
              DAILY_REPORT_FEATURE,
            ],
            monthlyPriceHalalas: sar(899),
            yearlyPriceHalalas: sar(8990),
            extraBranchMonthlyHalalas: sar(99),
            extraBranchYearlyHalalas: sar(999),
            entitlements: {
              invoiceReader: true,
              shiftCash: true,
              customRoles: true,
              procurement: true,
              customReports: true,
              invoicing: true,
              whatsappCampaigns: true,
            },
            isRecommended: true,
            legacyPlanTier: null,
          },
        ],
      }
    default:
      return { mode: "packages", packages: TIERED_PACKAGES }
  }
}
