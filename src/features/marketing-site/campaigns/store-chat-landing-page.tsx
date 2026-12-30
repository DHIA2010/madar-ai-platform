"use client"

import { BookOpen, MessagesSquare, PackageSearch, ShoppingCart } from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { type LeadLandingContent, LeadLandingPage } from "./lead-landing-page"

// Madar's AI chat assistant for online stores, on a page of its own, and the page its ads open.
// Says only what the assistant does today (it answers on WhatsApp, Instagram and Messenger), and
// no prices.
const CONTENT: LeadLandingContent = {
  href: ROUTES.storeChatLanding,
  formName: "madar_store_chat_contact",
  registerMedium: "store-chat-page",
  interest: "ecommerce",
  pageTag: "مساعد المحادثات للمتاجر",
  badge: { icon: MessagesSquare, text: "لمتاجر سلة وزد وشوبيفاي" },
  headlines: {
    default: { before: "عميلك يسأل «وين طلبي؟» ", mark: "ومدار يرد فورًا", after: "" },
    order: { before: "حالة الطلب تصل عميلك ", mark: "قبل أن يسأل", after: "" },
    cart: { before: "سلة تُركت؟ ", mark: "مدار يذكّر عميلك على واتساب", after: "" },
    support: { before: "رد فوري لعملاء متجرك، ", mark: "ليلًا ونهارًا", after: "" },
  },
  intro:
    "مساعد ذكي يرد على عملاء متجرك بالعربي على واتساب وإنستغرام وماسنجر: يجيب عن حالة الطلب والمنتجات وسياسات المتجر، ويحوّل المحادثة لفريقك متى احتاجت. سجّل الآن وراح يتواصل معك فريق مبيعات مدار.",
  benefits: [
    {
      icon: PackageSearch,
      title: "«وين طلبي؟» يجاب في لحظتها",
      text: "المساعد يقرأ طلبات متجرك ومنتجاته، فيخبر العميل بحالة طلبه، وبتوفّر المنتج وسعره، دون أن ينتظر موظفًا.",
    },
    {
      icon: BookOpen,
      title: "يتعلّم من متجرك",
      text: "أضف رابط موقعك أو ملفاتك أو أسئلتك المتكررة، فيجيب من سياسة الشحن والاسترجاع الخاصة بك. وما لا يعرفه يحوّله لفريقك ويُسجَّل لتعلّمه إياه.",
    },
    {
      icon: ShoppingCart,
      title: "تحديثات الطلب وتذكير السلة",
      text: "رسائل واتساب تلقائية عند تأكيد الطلب وشحنه وتوصيله، وتذكير للعميل الذي ترك سلته دون أن يكمل الشراء، مع نتائج ما عاد من مبيعات.",
    },
  ],
  apps: [
    "صندوق محادثات واحد لفريقك",
    "التذاكر",
    "حملات واتساب",
    "تحليلات المتجر",
    "الحملات الإعلانية",
  ],
  appsNote: "ابدأ بالرد على عملائك، وأضف من تطبيقات مدار ما يحتاجه متجرك متى شئت.",
  companyLabel: "اسم المتجر",
  questions: [
    {
      ask: "على أي منصة متجرك؟",
      name: "المنصة",
      options: ["سلة", "زد", "شوبيفاي", "منصة أخرى"],
    },
    {
      ask: "كم طلبًا يصلكم في الشهر؟",
      name: "الطلبات شهريًا",
      options: ["أقل من 100", "100 – 500", "500 – 2000", "أكثر من 2000"],
    },
    {
      ask: "من يرد على العملاء الآن؟",
      name: "الرد الحالي",
      options: ["أنا بنفسي", "موظف أو فريق", "بوت آخر", "لا أحد بانتظام"],
    },
  ],
  trialLine: "أو أنشئ حسابك في مدار الآن",
  demo: [
    {
      title: "تجربة المساعد",
      text: "اسأله كما يسأل عميلك، وشاهد كيف يجيب من معلومات متجرك قبل أن يبدأ مع العملاء.",
    },
    {
      title: "صندوق المحادثات",
      text: "محادثات واتساب وإنستغرام وماسنجر في مكان واحد، وفريقك يكمل أي محادثة متى أراد.",
    },
    {
      title: "الرسائل التلقائية ونتائجها",
      text: "تحديثات الطلب وتذكير السلة المتروكة، وكم سلة عادت وكم كانت قيمتها.",
    },
  ],
}

export function StoreChatLandingPage({ topic }: { topic?: string | null }) {
  return <LeadLandingPage content={CONTENT} topic={topic} />
}
