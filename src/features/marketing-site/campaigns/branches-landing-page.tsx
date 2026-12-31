"use client"

import { ArrowLeftRight, BarChart3, Building2, ShieldCheck } from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { type LeadLandingContent, LeadLandingPage } from "./lead-landing-page"

// Running several branches from Madar One, on a page of its own, and the page its ads open.
// Says only what Madar does for branches today, and no prices.
const CONTENT: LeadLandingContent = {
  href: ROUTES.branchesLanding,
  formName: "madar_branches_contact",
  registerMedium: "branches-page",
  // Its sign-up is Madar POS's own (a product of its own, see hooks/use-portal).
  registerPath: ROUTES.posRegister,
  interest: "pos",
  pageTag: "إدارة الفروع",
  badge: { icon: Building2, text: "للسلاسل والمحلات والمطاعم متعددة الفروع" },
  headlines: {
    default: { before: "كل فروعك ", mark: "في شاشة واحدة", after: "" },
    stock: { before: "مخزون كل فرع واضح، ", mark: "والتحويل بضغطة", after: "" },
    reports: { before: "مبيعات كل فرع ", mark: "أمامك لحظة بلحظة", after: "" },
    control: { before: "كل موظف يرى ", mark: "فرعه وصلاحياته فقط", after: "" },
    chain: { before: "افتح فرعك الجديد ", mark: "على النظام نفسه", after: "" },
  },
  intro:
    "إدارة الفروع من مدار، سحابية وبالعربي: مبيعات كل فرع ومخزونه وموظفوه في حساب واحد، تتابعها من أي مكان. سجّل الآن وراح يتواصل معك فريق مبيعات مدار.",
  benefits: [
    {
      icon: BarChart3,
      title: "مبيعات كل فرع أمامك",
      text: "تقارير المبيعات حسب الفرع والكاشير وطريقة الدفع، وورديات كل فرع وإجمالي كل كاشير، من الجوال أو الكمبيوتر دون أن تزور الفرع.",
    },
    {
      icon: ArrowLeftRight,
      title: "مخزون لكل فرع وتحويل بينها",
      text: "لكل فرع كميته، تنقص مع كل بيع وتزيد مع كل شراء. تحويل المخزون بين الفروع برقم مرجعي وسجل كامل، وجرد الفرع بمسح الباركود.",
    },
    {
      icon: ShieldCheck,
      title: "صلاحيات وإعدادات لكل فرع",
      text: "أدوار وصلاحيات للموظفين، ولكل فرع وجهاز إعدادات الكاشير وطرق الدفع الخاصة به، ومنتجات وأسعار موحدة لكل الفروع.",
    },
  ],
  apps: ["الموردون والمشتريات", "المصروفات لكل فرع", "برنامج الولاء", "المحاسبة", "متاجر سلة وزد"],
  appsNote: "ابدأ بفروعك الحالية، وأضف فرعًا جديدًا أو تطبيقًا من مدار متى احتجته.",
  companyLabel: "اسم المحل أو الشركة",
  questions: [
    {
      ask: "ما نوع نشاطكم؟",
      name: "النشاط",
      options: ["محلات تجزئة", "سوبرماركت", "مطاعم أو مقاهي", "خدمات", "نشاط آخر"],
    },
    {
      ask: "كم فرعًا لديكم؟",
      name: "الفروع",
      options: ["2 – 3 فروع", "4 – 10 فروع", "11 – 30 فرعًا", "أكثر من 30"],
    },
    {
      ask: "كيف تديرون الفروع الآن؟",
      name: "الإدارة الحالية",
      options: [
        "نظام واحد لكل الفروع",
        "نظام مختلف في كل فرع",
        "إكسل أو دفاتر",
        "نفتتح فروعًا قريبًا",
      ],
    },
  ],
  trialLine: "أو جرّب مدار بنفسك مجانًا ٧ أيام",
  demo: [
    {
      title: "تقارير الفروع",
      text: "تقرير المبيعات حسب الفرع، وحسب الكاشير وطريقة الدفع، وصافي الدخل وإقرار الضريبة.",
    },
    {
      title: "المخزون بين الفروع",
      text: "كمية كل منتج في كل فرع، وتحويل من فرع إلى آخر أمامك، وجرد فرع بالباركود مع الفروقات.",
    },
    {
      title: "الموظفون والصلاحيات",
      text: "إضافة موظف لفرع وتحديد ما يراه وما يفعله، وفتح الوردية وإغلاقها بإجمالي كل كاشير.",
    },
  ],
}

export function BranchesLandingPage({ topic }: { topic?: string | null }) {
  return <LeadLandingPage content={CONTENT} topic={topic} />
}
