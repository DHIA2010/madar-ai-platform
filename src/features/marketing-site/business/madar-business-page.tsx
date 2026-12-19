import Image from "next/image"
import Link from "next/link"
import {
  ArrowLeft,
  BadgeCheck,
  Cable,
  FileSpreadsheet,
  LineChart,
  ScanSearch,
  Target,
  Users,
  Wallet,
} from "lucide-react"

import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { MADAR_LOGIN_URL, MADAR_REGISTER_URL } from "../marketing-constants"

import { PlatformBadge } from "@/components/platform-badge"

// Madar Business's own public page: for companies that buy ads to get leads and close them in
// a CRM. Its sign-up link carries product=business, so the new organization opens in that
// edition. Says only what the product does today; the CRM connections are marked as coming.
const REGISTER = `${MADAR_REGISTER_URL}?product=business&utm_source=madar-site&utm_medium=business-page`

const PLATFORMS = ["Google Ads", "Meta", "Snapchat", "TikTok"]

const STEPS = [
  {
    icon: Cable,
    title: "اربط منصات إعلانك",
    text: "جوجل وميتا وسناب شات وتيك توك. يقرأ مدار الحملات والإنفاق والنقرات تلقائيًا.",
  },
  {
    icon: FileSpreadsheet,
    title: "أدخل عملاءك وصفقاتك",
    text: "ارفع ملفًا من نظام إدارة عملائك، أو أضف سطرًا واحدًا إلى موقعك ليصل كل عميل مع مصدره.",
  },
  {
    icon: LineChart,
    title: "شاهد العائد الحقيقي",
    text: "تكلفة كل عميل وكل صفقة، وإيراد كل حملة، في لوحة واحدة.",
  },
]

const FEATURES = [
  {
    icon: Target,
    title: "أداء كل حملة حتى الإيراد",
    text: "الإنفاق، العملاء المحتملون، المؤهلون، الصفقات المكسوبة والإيراد لكل حملة، جنبًا إلى جنب.",
  },
  {
    icon: Users,
    title: "كل عميل ومصدره",
    text: "المنصة والحملة والإعلان التي جاء منها كل عميل محتمل، وما آل إليه بعد ذلك.",
  },
  {
    icon: Wallet,
    title: "تكلفة العميل والصفقة",
    text: "كم كلّفك العميل المحتمل، والعميل المؤهل، والصفقة المكسوبة، لكل منصة وحملة.",
  },
  {
    icon: ScanSearch,
    title: "تتبّع بلا تعقيد",
    text: "كود واحد يحفظ مصدر الزائر ويكتبه في الحقول المخفية لنماذجك، فيُحفظ في نظامك أيضًا.",
  },
  {
    icon: BadgeCheck,
    title: "الصفقات والفواتير",
    text: "ما كُسب وما حُصّل فعلًا، والحملة التي يعود إليها كل مبلغ.",
  },
  {
    icon: LineChart,
    title: "ملاحظات جاهزة",
    text: "حملة تصرف بلا عملاء، أفضل عائد، وأرخص عملاء: تظهر لك دون بحث.",
  },
]

const CRMS = ["Zoho CRM", "HubSpot", "Salesforce", "Pipedrive", "Odoo", "Bitrix24"]

const EXAMPLE_ROWS = [
  {
    name: "بحث - برنامج محاسبة",
    spend: "15,300",
    leads: 11,
    revenue: "123,500",
    roas: "8.1×",
    good: true,
  },
  {
    name: "إعادة استهداف الزوار",
    spend: "4,100",
    leads: 5,
    revenue: "18,500",
    roas: "4.5×",
    good: true,
  },
  { name: "فيديو تعريفي", spend: "6,900", leads: 6, revenue: "0", roas: "0×", good: false },
]

function Mark() {
  return (
    <Image
      src={ASSETS.businessLogoLight}
      alt="مدار للأعمال MADAR BUSINESS"
      width={778}
      height={372}
      priority
      className="h-16 w-auto"
    />
  )
}

export function MadarBusinessLandingPage() {
  return (
    <div lang="ar" dir="rtl" className="min-h-screen bg-[#070b12] text-slate-200">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link href={ROUTES.businessLanding} aria-label="مدار للأعمال">
          <Mark />
        </Link>
        <div className="flex items-center gap-2">
          <a
            href={MADAR_LOGIN_URL}
            className="hidden rounded-xl px-4 py-2 text-sm font-bold text-slate-300 hover:text-white sm:block"
          >
            تسجيل الدخول
          </a>
          <a
            href={REGISTER}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-extrabold text-[#04130d] transition-colors hover:bg-emerald-400"
          >
            ابدأ مجانًا
          </a>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-[520px] max-w-4xl rounded-full bg-emerald-500/15 blur-[120px]"
          />
          <div className="relative mx-auto max-w-6xl px-5 pb-16 pt-12 text-center md:pt-20">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-1.5 text-xs font-bold text-emerald-300">
              للشركات التي تعلن لتحصل على عملاء
            </span>
            <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-black leading-[1.25] tracking-tight text-white md:text-6xl md:leading-[1.2]">
              اعرف أي إعلان جاب لك <span className="text-emerald-400">صفقات</span>، لا نقرات فقط
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-slate-400 md:text-lg">
              مدار للأعمال يربط إنفاقك الإعلاني بالعملاء المحتملين والصفقات والفواتير، فترى تكلفة كل
              عميل وكل صفقة والعائد الحقيقي لكل حملة.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <a
                href={REGISTER}
                className="inline-flex items-center gap-2 rounded-2xl bg-emerald-500 px-6 py-3.5 text-base font-extrabold text-[#04130d] shadow-xl shadow-emerald-500/20 transition-colors hover:bg-emerald-400"
              >
                ابدأ تجربتك المجانية
                <ArrowLeft className="size-5" />
              </a>
              <Link
                href={ROUTES.businessContact}
                className="rounded-2xl border border-white/15 px-6 py-3.5 text-base font-bold text-white transition-colors hover:bg-white/5"
              >
                تحدث مع المبيعات
              </Link>
            </div>

            <div className="mx-auto mt-14 max-w-4xl rounded-3xl border border-white/10 bg-[#0d1422] p-4 text-start shadow-2xl shadow-black/50 md:p-6">
              <div className="mb-4 flex items-center justify-between">
                <span className="text-sm font-bold text-white">أداء الحملات</span>
                <span className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                  مثال توضيحي
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                {[
                  ["الإنفاق الإعلاني", "48,000 ر.س"],
                  ["عملاء محتملون", "56"],
                  ["إيراد الصفقات", "211,500 ر.س"],
                  ["العائد", "3.3×"],
                ].map(([label, value], index) => (
                  <div
                    key={label}
                    className={`rounded-2xl border p-3.5 ${index === 3 ? "border-emerald-400/30 bg-emerald-400/10" : "border-white/10 bg-white/[0.03]"}`}
                  >
                    <div className="text-xs font-semibold text-slate-400">{label}</div>
                    <div className="mt-1.5 text-xl font-extrabold text-white tabular-nums">
                      <bdi>{value}</bdi>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-white/[0.03] text-xs text-slate-400">
                      {["الحملة", "الإنفاق", "عملاء", "الإيراد", "العائد"].map((head) => (
                        <th
                          key={head}
                          className="whitespace-nowrap px-4 py-2.5 text-start font-semibold"
                        >
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {EXAMPLE_ROWS.map((row) => (
                      <tr key={row.name} className="border-t border-white/10">
                        <td className="whitespace-nowrap px-4 py-3 font-bold text-white">
                          {row.name}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">{row.spend}</td>
                        <td className="px-4 py-3 tabular-nums">{row.leads}</td>
                        <td className="whitespace-nowrap px-4 py-3 font-bold text-white tabular-nums">
                          {row.revenue}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-bold ${row.good ? "bg-emerald-400/15 text-emerald-300" : "bg-rose-400/15 text-rose-300"}`}
                          >
                            <span dir="ltr">{row.roas}</span> {row.good ? "رابحة" : "خاسرة"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="mt-10 flex flex-wrap items-center justify-center gap-3 text-sm text-slate-400">
              <span className="font-semibold">يتكامل مع</span>
              {PLATFORMS.map((platform) => (
                <span
                  key={platform}
                  className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] py-1.5 pe-4 ps-1.5 font-bold text-slate-200"
                >
                  <PlatformBadge platform={platform} className="size-7 rounded-full" />
                  {platform}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-white/10 bg-[#0a0f18]">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="text-center text-2xl font-black text-white md:text-3xl">
              ثلاث خطوات، ومن اليوم الأول
            </h2>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <div
                  key={step.title}
                  className="rounded-3xl border border-white/10 bg-white/[0.03] p-6"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex size-12 items-center justify-center rounded-2xl bg-emerald-400/10 text-emerald-300">
                      <step.icon className="size-6" />
                    </span>
                    <span className="text-4xl font-black text-white/10 tabular-nums">
                      {index + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-extrabold text-white">{step.title}</h3>
                  <p className="mt-2 text-sm leading-7 text-slate-400">{step.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-center text-2xl font-black text-white md:text-3xl">
            كل ما تحتاجه لتقرر أين تضع ميزانيتك
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => (
              <div
                key={feature.title}
                className="rounded-3xl border border-white/10 bg-[#0d1422] p-6"
              >
                <feature.icon className="size-6 text-emerald-400" />
                <h3 className="mt-4 text-base font-extrabold text-white">{feature.title}</h3>
                <p className="mt-2 text-sm leading-7 text-slate-400">{feature.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-y border-white/10 bg-[#0a0f18]">
          <div className="mx-auto max-w-6xl px-5 py-14 text-center">
            <h2 className="text-2xl font-black text-white">يعمل مع نظام إدارة عملائك</h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-7 text-slate-400">
              اليوم: استورد ملفًا من أي نظام، أو استخدم كود الموقع. الربط المباشر مع هذه الأنظمة
              قادم.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              {CRMS.map((crm) => (
                <span
                  key={crm}
                  dir="ltr"
                  className="rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-sm font-bold text-slate-300"
                >
                  {crm}
                </span>
              ))}
            </div>
            <p className="mt-3 text-xs font-semibold text-slate-500">الربط المباشر: قريبًا</p>
          </div>
        </section>

        <section className="mx-auto max-w-4xl px-5 py-20 text-center">
          <h2 className="text-3xl font-black leading-snug text-white md:text-4xl">
            توقف عن الدفع لإعلانات لا تجلب صفقات
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-base leading-8 text-slate-400">
            اربط حساباتك الإعلانية وشاهد أرقامك خلال دقائق.
          </p>
          <a
            href={REGISTER}
            className="mt-8 inline-flex items-center gap-2 rounded-2xl bg-emerald-500 px-7 py-4 text-base font-extrabold text-[#04130d] shadow-xl shadow-emerald-500/20 transition-colors hover:bg-emerald-400"
          >
            ابدأ تجربتك المجانية
            <ArrowLeft className="size-5" />
          </a>
        </section>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-slate-500">
          <Mark />
          <div className="flex flex-wrap items-center gap-5">
            <Link href={ROUTES.privacy} className="hover:text-slate-300">
              سياسة الخصوصية
            </Link>
            <Link href={ROUTES.terms} className="hover:text-slate-300">
              الشروط والأحكام
            </Link>
            <span>من مدار للحلول التجارية</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
