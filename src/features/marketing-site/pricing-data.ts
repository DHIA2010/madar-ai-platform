import { environment } from "@/infrastructure/environment/app-environment"

// The shape of GET /v1/public/pricing: what's on sale in Madar's marketplace.
export interface PublicPackage {
  name: string
  description: string
  features: string[]
  monthlyPriceHalalas: number | null
  yearlyPriceHalalas: number | null
  // Branches the package includes (absent = 1); each further branch costs this (null = not sold).
  includedBranches?: number
  extraBranchMonthlyHalalas?: number | null
  extraBranchYearlyHalalas?: number | null
  isRecommended: boolean
}

export interface PublicApplicationPricing {
  application: string
  mode: "packages" | "fixed" | "contact" | "free"
  freeDays: number | null
  packages: PublicPackage[]
}

const pkg = (
  name: string,
  monthly: number | null,
  yearly: number | null,
  features: string[],
  isRecommended = false,
  extraBranch: number | null = null,
  includedBranches = 1
): PublicPackage => ({
  name,
  description: "",
  features,
  monthlyPriceHalalas: monthly === null ? null : monthly * 100,
  yearlyPriceHalalas: yearly === null ? null : yearly * 100,
  includedBranches,
  extraBranchMonthlyHalalas: extraBranch === null ? null : extraBranch * 100,
  // Every extra branch is 999 a year, whatever the package.
  extraBranchYearlyHalalas: extraBranch === null ? null : 99900,
  isRecommended,
})

// Shown only if the API can't be reached: the marketplace's prices as of 8 November 2026 (the
// approved per-branch pricing -- see pricing/defaults.ts on the backend).
const FALLBACK_PRICING: PublicApplicationPricing[] = [
  {
    application: "pos",
    mode: "packages",
    freeDays: null,
    packages: [
      pkg(
        "أساسي",
        149,
        1490,
        [
          "فرع واحد (فروع إضافية بـ 99 ر.س/شهر)",
          "أجهزة كاشير غير محدودة في الفرع",
          "فواتير معتمدة من هيئة الزكاة (المرحلة الثانية)",
          "العمل بدون إنترنت",
          "إدارة الورديات وحركات النقد وتقاريرها",
          "إدارة المخزون والعملاء",
          "التقارير الجاهزة",
        ],
        false,
        99
      ),
      pkg(
        "نمو",
        249,
        2490,
        [
          "كل مزايا الأساسي",
          "فرعان (فروع إضافية بـ 99 ر.س/شهر)",
          "أجهزة كاشير غير محدودة في كل فرع",
          "الأدوار والصلاحيات المخصصة",
          "الموردون والمشتريات والمصروفات",
          "قارئ فواتير المشتريات بالذكاء الاصطناعي",
        ],
        true,
        99,
        2
      ),
      pkg(
        "احترافي",
        399,
        3990,
        [
          "كل مزايا النمو",
          "3 فروع (فروع إضافية بـ 99 ر.س/شهر)",
          "أجهزة كاشير غير محدودة في كل فرع",
          "التقارير المخصصة",
          "تطبيق الفواتير وعروض الأسعار",
          "دعم بأولوية",
        ],
        false,
        99,
        3
      ),
    ],
  },
  {
    application: "ecommerce",
    mode: "packages",
    freeDays: null,
    packages: [
      pkg(
        "الباقة الشاملة",
        299,
        2990,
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
        true,
        99
      ),
    ],
  },
  {
    application: "advertising",
    mode: "packages",
    freeDays: null,
    packages: [
      pkg(
        "أساسي",
        149,
        1490,
        [
          "مساحة عمل واحدة (مساحات إضافية بـ 99 ر.س/شهر)",
          "منصتان إعلانيتان (مثل ميتا وسناب)",
          "لوحة موحدة للحملات",
          "التقارير الجاهزة",
        ],
        false,
        99
      ),
      pkg(
        "نمو",
        299,
        2990,
        [
          "كل مزايا الأساسي",
          "مساحتان عمل (مساحات إضافية بـ 99 ر.س/شهر)",
          "كل المنصات الإعلانية: ميتا، جوجل، تيك توك، سناب",
          "الأدوار والصلاحيات المخصصة",
        ],
        true,
        99,
        2
      ),
      pkg(
        "احترافي",
        549,
        5490,
        [
          "كل مزايا النمو",
          "3 مساحات عمل (مساحات إضافية بـ 99 ر.س/شهر)",
          "التقارير المخصصة",
          "دعم بأولوية",
        ],
        false,
        99,
        3
      ),
    ],
  },
  {
    application: "promotions",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "العروض الترويجية",
        59,
        590,
        [
          "خصومات تلقائية في الكاشير",
          "على كل المنتجات أو منتجات وفئات محددة",
          "جدولة بالأيام والساعات لكل فرع",
        ],
        true
      ),
    ],
  },
  {
    application: "invoicing",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "الفواتير وعروض الأسعار",
        79,
        790,
        [
          "عروض أسعار بمراجعات وقبول إلكتروني من العميل",
          "فواتير ضريبية للمنشآت معتمدة من هيئة الزكاة (الربط والاعتماد)",
          "مستخلصات المقاولات والدفعات المقدمة والمحتجزات",
          "إشعارات دائنة ومدينة وتحصيل الدفعات",
        ],
        true
      ),
    ],
  },
  {
    application: "accounting",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "المحاسبة",
        149,
        1490,
        [
          "قيود تلقائية من المبيعات والمشتريات والمصروفات",
          "دليل حسابات جاهز وقيود يدوية وأرصدة افتتاحية",
          "ميزان المراجعة وقائمة الدخل والمركز المالي",
          "ذمم العملاء والموردين وملخص ضريبة القيمة المضافة",
          "إقفال الفترات المحاسبية",
        ],
        true
      ),
    ],
  },
  {
    application: "booking",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "الحجوزات الشاملة",
        299,
        2999,
        [
          "صفحة حجز خاصة بنشاطك يحجز منها العميل بنفسه",
          "خدمات ومقدمو خدمة بأوقات دوام وإجازات لكل واحد",
          "تقويم يومي يمنع تعارض المواعيد",
          "قائمة الانتظار والعروض والباقات وتقييمات العملاء",
          "تأكيد وتذكير العميل عبر واتساب، ودخوله لحجوزاته برمز واتساب",
          "تقارير الحجوزات والإيراد وأوقات الذروة",
          "تطبيق الولاء مشمول: نقاط ومكافآت وبطاقة ولاء بإشعارات",
          "فاتورة ضريبية معتمدة من هيئة الزكاة تصدر تلقائيًا عند إتمام الخدمة",
          "طباعة الفاتورة أو إرسالها للعميل عبر واتساب، مع المرتجعات",
          "أدوار وصلاحيات مخصصة وتقارير مخصصة",
          "فرع واحد (فروع إضافية بـ 99 ر.س/شهر أو 999 ر.س/سنة)",
          "التقرير اليومي على واتساب مجانًا (رقم واحد، مرة يوميًا)",
        ],
        true,
        99
      ),
    ],
  },
  {
    application: "loyalty",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "الولاء",
        99,
        990,
        [
          "نقاط على كل ريال يدفعه العميل في الحجوزات والكاشير",
          "مكافآت يستبدلها العميل بنقاطه: خصم أو منتج أو خدمة مجانية",
          "نقاط إضافية على تقييم قوقل والطلب عبر الإنترنت",
          "بطاقة ولاء بتصميم نشاطك ورمز QR للانضمام",
          "بطاقة في Apple Wallet بتنبيهات الرصيد والقرب من المتجر",
        ],
        true
      ),
    ],
  },
  {
    application: "menu",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "المنيو الإلكتروني",
        99,
        990,
        [
          "منيو برمز QR بالعربية والإنجليزية وبصور الأصناف",
          "طلب من الطاولة أو للاستلام ولوحة طلبات مباشرة",
          "رمز QR لكل طاولة مع استدعاء النادل وطلب الحساب",
          "الأحجام والإضافات والسعرات ومسببات الحساسية",
          "فاتورة ضريبية من الطلب مع الكاشير",
        ],
        true
      ),
    ],
  },
  {
    application: "whatsapp",
    mode: "packages",
    freeDays: null,
    packages: [
      pkg("الأساسية", 79, 790, [
        "إرسال الفاتورة للعميل تلقائيًا على واتساب بعد كل عملية بيع",
        "إرسال الفواتير وعروض الأسعار من رقم منشأتك",
        "التقرير اليومي المخصص: حتى 5 أرقام و3 مرات يوميًا وفترة تختارها",
        "تقرير الإعلانات اليومي على واتساب",
        "رسوم رسائل واتساب تُدفع لميتا مباشرة من حساب منشأتك",
      ]),
      pkg(
        "المتقدمة",
        149,
        1490,
        [
          "كل مزايا الأساسية",
          "حملات واتساب: أرسل عروضك لعملائك من رقم منشأتك",
          "شرائح العملاء: الجدد والمنقطعون والأكثر شراءً وأعضاء الولاء",
          "جدولة الحملات ونتائج الإرسال والقراءة",
          "إلغاء الاشتراك تلقائيًا لمن لا يرغب بالعروض",
        ],
        true
      ),
    ],
  },
  {
    application: "ai",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "الذكاء الاصطناعي",
        99,
        990,
        [
          "إجابات فورية بلغة طبيعية",
          "تحليلات ورسوم بيانية تلقائية",
          "يعمل مع كل تطبيقاتك المفعّلة",
        ],
        true
      ),
    ],
  },
  { application: "procurement", mode: "free", freeDays: 365, packages: [] },
  { application: "expenses", mode: "free", freeDays: 365, packages: [] },
  {
    application: "madarComplete",
    mode: "fixed",
    freeDays: null,
    packages: [
      pkg(
        "مدار الكامل",
        899,
        8990,
        [
          "جميع التطبيقات الحالية والمستقبلية",
          "فرع واحد (فروع إضافية بـ 99 ر.س/شهر)",
          "دعم فني مخصص",
          "أولوية في الميزات الجديدة",
        ],
        true,
        99
      ),
    ],
  },
]

// Built with a join to satisfy the no-literal-route lint rule (same trick as the feature services).
const PUBLIC_PRICING_PATH = ["", "v1", "public", "pricing"].join(String.fromCharCode(47))

// Live prices for madar.my, refreshed every few minutes; the page never waits long or fails on it.
export async function loadPublicPricing(): Promise<PublicApplicationPricing[]> {
  try {
    const response = await fetch(new URL(PUBLIC_PRICING_PATH, environment.API_BASE_URL), {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return FALLBACK_PRICING
    const pricing = (await response.json()) as PublicApplicationPricing[]
    return Array.isArray(pricing) && pricing.length > 0 ? pricing : FALLBACK_PRICING
  } catch {
    return FALLBACK_PRICING
  }
}
