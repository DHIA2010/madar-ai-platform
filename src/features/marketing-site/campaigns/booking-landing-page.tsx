"use client"

import { CalendarCheck, CalendarDays, Gift, Smartphone } from "lucide-react"

import { ROUTES } from "@/constants/routes"

import { type LeadLandingContent, LeadLandingPage } from "./lead-landing-page"

// Madar One's booking app on a page of its own, for salons and every business that works by
// appointment, and the page its ads open. Says only what the booking app does today, and no
// prices.
const CONTENT: LeadLandingContent = {
  href: ROUTES.bookingLanding,
  formName: "madar_booking_contact",
  registerMedium: "booking-page",
  // Madar Booking's own sign-up: the account opens in the Booking portal.
  registerPath: ROUTES.bookingRegister,
  interest: "booking",
  badge: { icon: CalendarCheck, text: "للصالونات والعيادات والمراكز وكل نشاط يعمل بالمواعيد" },
  headlines: {
    default: { before: "حجوزاتك منظمة، ", mark: "وعملاؤك يحجزون بأنفسهم", after: "" },
    salon: { before: "صالونك يستقبل الحجوزات ", mark: "على مدار الساعة", after: "" },
    barber: { before: "كرسي الحلاقة ", mark: "محجوز بدون اتصالات", after: "" },
    clinic: { before: "مواعيد عيادتك ", mark: "بدون تعارض ولا انتظار", after: "" },
    spa: { before: "جلسات مركزك ", mark: "تُحجز من الجوال", after: "" },
    sports: { before: "ملعبك وناديك ", mark: "يُحجزان أونلاين", after: "" },
  },
  intro:
    "تطبيق الحجوزات من مدار، سحابي وبالعربي: صفحة حجز باسمك وشعارك، وتقويم لكل موظف، ورسائل تأكيد وتذكير على واتساب. سجّل الآن وراح يتواصل معك فريق مبيعات مدار.",
  benefits: [
    {
      icon: Smartphone,
      title: "صفحة حجز باسمك وشعارك",
      text: "رابط واحد تضعه في إنستقرام وواتساب: العميل يختار الخدمة والموظف والوقت ويحجز بنفسه في أي ساعة، وتظهر له الأوقات المتاحة فقط.",
    },
    {
      icon: CalendarDays,
      title: "تقويم لكل موظف بدون تعارض",
      text: "ساعات دوام كل موظف وإجازاته، ومدة كل خدمة، والغرف والأجهزة. الوقت المحجوز لا يُحجز مرتين، ومع كل حجز رسالة تأكيد وتذكير على واتساب.",
    },
    {
      icon: Gift,
      title: "باقات وكوبونات وبطاقات هدايا",
      text: "بِع باقات الجلسات والاشتراكات، وأرسل بطاقات الهدايا على واتساب، واجمع تقييمات عملائك. وعند انتهاء الزيارة تصدر الفاتورة الإلكترونية تلقائيًا.",
    },
  ],
  apps: ["برنامج الولاء", "قائمة الانتظار", "الحجوزات المتكررة", "عمولات الموظفين", "المحاسبة"],
  appsNote: "برنامج الولاء يأتي مع الحجوزات، وأضف من تطبيقات مدار ما تحتاجه متى احتجته.",
  companyLabel: "اسم الصالون أو النشاط",
  questions: [
    {
      ask: "ما نوع نشاطكم؟",
      name: "النشاط",
      options: [
        "صالون نسائي",
        "حلاقة رجالية",
        "عيادة أو مركز طبي",
        "سبا ومساج",
        "نادي أو ملعب",
        "نشاط آخر",
      ],
    },
    {
      ask: "كم موظفًا يستقبل الحجوزات؟",
      name: "الموظفون",
      options: ["موظف واحد", "2 – 5", "6 – 15", "أكثر من 15"],
    },
    {
      ask: "كيف تستقبلون الحجوزات الآن؟",
      name: "الحجز الحالي",
      options: ["واتساب واتصال", "دفتر أو ورقة", "نظام آخر", "نشاط جديد سيفتح قريبًا"],
    },
  ],
  trialLine: "أو جرّب الحجوزات بنفسك مجانًا",
  demo: [
    {
      title: "صفحة الحجز كما يراها عميلك",
      text: "نحجز أمامك موعدًا كاملًا من الجوال: الخدمة، الموظف، الوقت، ثم رسالة التأكيد.",
    },
    {
      title: "تقويم اليوم والموظفين",
      text: "حجوزات كل موظف في يومه، والحجز من الاستقبال، وتغيير الموعد والإلغاء وعدم الحضور.",
    },
    {
      title: "الباقات والفواتير والتقارير",
      text: "بيع باقة وخصم زيارة منها، وبطاقة هدية، وفاتورة الزيارة، وأرقام الحجوزات والإيراد.",
    },
  ],
}

export function BookingLandingPage({ topic }: { topic?: string | null }) {
  return <LeadLandingPage content={CONTENT} topic={topic} />
}
