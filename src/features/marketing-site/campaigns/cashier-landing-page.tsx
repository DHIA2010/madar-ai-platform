"use client"

import { Boxes, QrCode, ScanBarcode, Store } from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { type LeadLandingContent, LeadLandingPage } from "./lead-landing-page"

// Madar One's cashier on a page of its own, and the page its ads open. Says only what the
// cashier does today, and no prices.
const CONTENT: LeadLandingContent = {
  href: ROUTES.cashierLanding,
  formName: "madar_cashier_contact",
  registerMedium: "cashier-page",
  // Its sign-up is Madar POS's own (a product of its own, see hooks/use-portal).
  registerPath: ROUTES.posRegister,
  interest: "pos",
  badge: { icon: Store, text: "للمحلات والمطاعم والفروع المتعددة" },
  headlines: {
    default: { before: "كاشير سريع في البيع، ", mark: "وفاتورته نظامية", after: "" },
    invoice: { before: "فاتورة إلكترونية ", mark: "مع QR", after: " من أول بيع" },
    offline: { before: "كاشير يكمل البيع ", mark: "حتى بدون إنترنت", after: "" },
    branches: { before: "كل فروعك ومخزونها ", mark: "في شاشة واحدة", after: "" },
  },
  intro:
    "كاشير مدار سحابي وبالعربي: تبيع بالباركود، وتطلع فاتورة إلكترونية مع QR، ومبيعاتك ومخزونك وورديّاتك في مكان واحد. سجّل الآن وراح يتواصل معك فريق مبيعات مدار.",
  benefits: [
    {
      icon: ScanBarcode,
      title: "بيع سريع بالباركود",
      text: "شاشة كاشير بالتصنيفات والبحث ومسح الباركود، والدفع بأكثر من طريقة في الفاتورة نفسها. ويكمل البيع لو انقطع الإنترنت.",
    },
    {
      icon: QrCode,
      title: "فاتورة إلكترونية مع QR",
      text: "فواتير متوافقة مع متطلبات الفوترة الإلكترونية (هيئة الزكاة والضريبة والجمارك)، مع المرتجعات والإشعارات الدائنة.",
    },
    {
      icon: Boxes,
      title: "الورديات والمخزون لكل فرع",
      text: "فتح الوردية وإغلاقها وإجمالي كل كاشير، ومخزون كل فرع ينقص مع كل بيع، مع التحويل والجرد بالباركود.",
    },
  ],
  apps: ["برنامج الولاء", "الحجوزات", "المنيو الإلكتروني", "المحاسبة", "متاجر سلة وزد"],
  appsNote: "ابدأ بالكاشير وحده، وأضف من تطبيقات مدار ما تحتاجه متى احتجته.",
  companyLabel: "اسم المحل أو الشركة",
  questions: [
    {
      ask: "ما نوع نشاطكم؟",
      name: "النشاط",
      options: ["محل تجزئة", "سوبرماركت", "مطعم أو مقهى", "خدمات", "نشاط آخر"],
    },
    {
      ask: "كم فرعًا لديكم؟",
      name: "الفروع",
      options: ["فرع واحد", "2 – 3 فروع", "4 – 10 فروع", "أكثر من 10"],
    },
    {
      ask: "هل تستخدمون كاشيرًا الآن؟",
      name: "الكاشير الحالي",
      options: ["نستخدم كاشيرًا الآن", "لا نستخدم كاشيرًا", "محل جديد سيفتح قريبًا"],
    },
  ],
  trialLine: "أو جرّب الكاشير بنفسك مجانًا ٧ أيام",
  demo: [
    {
      title: "البيع على شاشة الكاشير",
      text: "نبيع أمامك فاتورة كاملة: مسح الباركود، الخصم، الدفع بأكثر من طريقة، والطباعة.",
    },
    {
      title: "الفاتورة الإلكترونية والوردية",
      text: "الفاتورة مع QR كما تصل لعميلك، والمرتجع، وإغلاق الوردية بإجمالي كل كاشير.",
    },
    {
      title: "المخزون والتقارير",
      text: "مخزون كل فرع بعد البيع، والتحويل والجرد، وتقارير المبيعات وإقرار الضريبة.",
    },
  ],
}

export function CashierLandingPage({ topic }: { topic?: string | null }) {
  return <LeadLandingPage content={CONTENT} topic={topic} />
}
