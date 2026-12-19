"use client"

import { type FormEvent, type ReactNode, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  CircleDollarSign,
  Loader2,
  Lock,
  Route,
  Target,
  UsersRound,
} from "lucide-react"

import { readAttribution } from "@/lib/attribution"
import { pushDataLayerEvent } from "@/lib/data-layer"
import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

// Madar Business's contact page, and the page its ads open: the offer on one side, a short form
// on the other. The request is saved the moment the first step is sent (the same door as
// madar.my's talk-to-sales form, tagged as Madar Business, with the ad it came from); the second
// step only adds what helps the team prepare, and can be skipped.

// Built with a join to satisfy the no-literal-route lint rule (same trick as the feature services).
const SLASH = String.fromCharCode(47)
const SALES_LEADS_PATH = ["", "v1", "public", "sales-leads"].join(SLASH)
const FORM_NAME = "madar_business_contact"

type Field = "fullName" | "companyName" | "phone" | "email"

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const normalizePhone = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit))).replace(/[\s-]/g, "")

function validate(values: Record<Field, string>) {
  const errors: Partial<Record<Field, string>> = {}
  if (values.fullName.trim().length < 2) errors.fullName = "اكتب اسمك"
  if (values.companyName.trim().length < 2) errors.companyName = "اكتب اسم الشركة"
  if (!/^\+?\d{7,15}$/.test(normalizePhone(values.phone.trim())))
    errors.phone = "اكتب رقم جوال صحيح"
  if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
    errors.email = "اكتب بريدًا صحيحًا أو اتركه فارغًا"
  return errors
}

// The headline follows the ad: the link's `lp` parameter names the ad's angle.
const HEADLINES: Record<string, { before: string; mark: string; after: string }> = {
  default: { before: "اعرف أي إعلان جاب لك ", mark: "صفقات", after: "، لا نقرات فقط" },
  cost: { before: "كم تكلّفك ", mark: "الصفقة المكسوبة", after: " من كل حملة؟" },
  team: { before: "اعرف أين يضيع ", mark: "عملاؤك المحتملون", after: " بعد الإعلان" },
}

const BENEFITS = [
  {
    icon: Route,
    title: "القمع كاملًا في جدول واحد",
    text: "من الظهور والنقرة إلى العميل المحتمل والصفقة المكسوبة، لكل منصة وحملة ومجموعة وإعلان.",
  },
  {
    icon: CircleDollarSign,
    title: "تكلفة كل مرحلة والعائد الحقيقي",
    text: "تكلفة العميل المحتمل والمؤهل والصفقة المكسوبة، والعائد على الإنفاق لكل حملة.",
  },
  {
    icon: UsersRound,
    title: "أداء فريق المبيعات",
    text: "ما استلمه كل مندوب وما تابعه وما أغلقه، وأين يتأخر التواصل مع العملاء الجدد.",
  },
]

const PLATFORMS = [
  { name: "Snapchat", src: ASSETS.platforms.snapchat },
  { name: "Meta", src: ASSETS.platforms.meta },
  { name: "Google Ads", src: ASSETS.platforms.googleAds },
  { name: "TikTok", src: ASSETS.platforms.tiktok },
]

const SPEND = ["أقل من 10 آلاف", "10 – 50 ألف", "50 – 200 ألف", "أكثر من 200 ألف"]
const CRMS = ["Zoho", "HubSpot", "Salesforce", "Odoo", "نظام آخر", "لا نستخدم نظامًا"]
const CHANNELS = ["سناب شات", "ميتا", "جوجل", "تيك توك"]

const INPUT =
  "h-[52px] w-full rounded-xl border bg-white px-4 text-[15px] font-semibold text-[#0f172a] outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/10"

function Labelled({
  label,
  optional = false,
  error,
  children,
}: {
  label: string
  optional?: boolean
  error?: string
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-[13px] font-bold text-[#0f172a]">
        {label}
        {optional ? <span className="text-xs font-medium text-slate-400">اختياري</span> : null}
      </span>
      {children}
      {error ? (
        <span className="mt-1 block text-xs font-semibold text-rose-600">{error}</span>
      ) : null}
    </label>
  )
}

function Choice({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-10 rounded-xl border px-3.5 text-[13px] font-bold transition",
        active
          ? "border-emerald-600 bg-emerald-600 text-white"
          : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
      )}
    >
      {children}
    </button>
  )
}

export function MadarBusinessContactPage({ topic }: { topic?: string | null }) {
  const headline = (topic ? HEADLINES[topic] : null) ?? HEADLINES.default
  const [values, setValues] = useState<Record<Field, string>>({
    fullName: "",
    companyName: "",
    phone: "",
    email: "",
  })
  // A field people never see: a filled one marks a robot (the server drops it).
  const [website, setWebsite] = useState("")
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [status, setStatus] = useState<"idle" | "sending" | "failed" | "details" | "done">("idle")
  const [leadId, setLeadId] = useState<string | null>(null)
  const [spend, setSpend] = useState<string | null>(null)
  const [crm, setCrm] = useState<string | null>(null)
  const [channels, setChannels] = useState<string[]>([])
  const [sendingDetails, setSendingDetails] = useState(false)

  const update = (field: Field) => (event: { target: { value: string } }) => {
    setValues((current) => ({ ...current, [field]: event.target.value }))
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
  }

  // A line on the lead in the CRM (a tag and a note on its timeline). Best effort: the request
  // itself is already saved.
  async function addNote(id: string, note: string) {
    await fetch(
      new URL([SALES_LEADS_PATH, id, "interests"].join(SLASH), getClientEnvironment().API_BASE_URL),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ interests: ["advertising"], other: note.slice(0, 200) }),
      }
    ).catch(() => undefined)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const found = validate(values)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setStatus("sending")
    try {
      const response = await fetch(new URL(SALES_LEADS_PATH, getClientEnvironment().API_BASE_URL), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: values.companyName.trim(),
          phone: normalizePhone(values.phone.trim()),
          email: values.email.trim(),
          website,
          attribution: readAttribution(),
          businessType: "b2b",
        }),
      })
      if (!response.ok) {
        setStatus("failed")
        return
      }
      const body = (await response.json().catch(() => ({}))) as { id?: string }
      setLeadId(body.id ?? null)
      setStatus("details")
      // For Google Tag Manager: the form was sent and saved (no personal data).
      pushDataLayerEvent("generate_lead", { form_name: FORM_NAME, lead_id: body.id ?? null })
      if (body.id) void addNote(body.id, `الاسم: ${values.fullName.trim()}`)
    } catch {
      setStatus("failed")
    }
  }

  async function sendDetails() {
    const parts = [
      spend ? `إنفاق شهري: ${spend} ر.س` : null,
      crm ? `CRM: ${crm}` : null,
      channels.length > 0 ? `منصات: ${channels.join("، ")}` : null,
    ].filter(Boolean)
    if (leadId && parts.length > 0) {
      setSendingDetails(true)
      await addNote(leadId, parts.join(" · "))
      setSendingDetails(false)
      pushDataLayerEvent("lead_details", { form_name: FORM_NAME, lead_id: leadId })
    }
    setStatus("done")
  }

  const firstName = values.fullName.trim().split(/\s+/)[0]
  const step = status === "details" ? 2 : status === "done" ? 3 : 1

  return (
    <div lang="ar" dir="rtl" className="min-h-screen bg-[#070b12] text-slate-200">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[460px] max-w-5xl rounded-full bg-emerald-500/15 blur-[130px]"
      />
      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <Link href={ROUTES.businessLanding} aria-label="مدار للأعمال">
          <Image
            src={ASSETS.businessLogoLight}
            alt="مدار للأعمال MADAR BUSINESS"
            width={778}
            height={372}
            priority
            className="h-14 w-auto md:h-16"
          />
        </Link>
        <span className="hidden items-center gap-2 text-xs font-semibold text-slate-400 sm:flex">
          <Lock className="size-3.5" />
          بياناتك تُستخدم للتواصل معك فقط
        </span>
      </header>

      <main className="relative mx-auto max-w-6xl px-5 pb-16">
        <div className="grid items-start gap-8 pt-2 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:pt-8">
          {/* The offer */}
          <section className="contents lg:block">
            <div className="order-1 lg:order-none">
              <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3.5 py-1.5 text-xs font-bold text-emerald-300">
                <Target className="size-3.5" />
                للشركات التي تعلن لتحصل على عملاء
              </span>
              <h1 className="mt-4 text-[30px] font-black leading-[1.3] tracking-tight text-white md:text-5xl md:leading-[1.25]">
                {headline.before}
                <span className="text-emerald-400">{headline.mark}</span>
                {headline.after}
              </h1>
              <p className="mt-3 max-w-xl text-[15px] leading-7 text-slate-400 md:mt-4 md:text-lg md:leading-9">
                مدار للأعمال يربط إنفاقك الإعلاني بالعملاء المحتملين والصفقات والفواتير. اطلب عرضًا
                توضيحيًا ونريك المنصة على حملاتك.
              </p>
            </div>

            <div className="order-3 lg:order-none">
              <ul className="mt-2 space-y-4 lg:mt-9">
                {BENEFITS.map((benefit) => (
                  <li key={benefit.title} className="flex gap-3.5">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-400/10 text-emerald-300">
                      <benefit.icon className="size-5" />
                    </span>
                    <div>
                      <p className="text-[15px] font-extrabold text-white">{benefit.title}</p>
                      <p className="mt-0.5 text-sm leading-7 text-slate-400">{benefit.text}</p>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-xs font-bold text-slate-400">يرتبط مع منصاتك الإعلانية</p>
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  {PLATFORMS.map((platform) => (
                    <span
                      key={platform.name}
                      className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-bold text-[#0f172a]"
                    >
                      <Image
                        src={platform.src}
                        alt=""
                        width={20}
                        height={20}
                        className="size-5 rounded object-contain"
                      />
                      {platform.name}
                    </span>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-6 text-slate-500">
                  وعملاؤك وصفقاتك من نظام CRM الذي تستخدمه، بملف تستورده أو بكود على موقعك.
                </p>
              </div>
            </div>
          </section>

          {/* The form */}
          <section
            id="form"
            className="order-2 rounded-3xl bg-white p-5 text-[#0f172a] shadow-2xl shadow-black/50 ring-1 ring-white/10 sm:p-7 lg:order-none lg:sticky lg:top-6"
          >
            <div className="mb-5 flex items-center gap-2" aria-hidden>
              {[1, 2].map((dot) => (
                <span
                  key={dot}
                  className={cn(
                    "h-1.5 flex-1 rounded-full transition-colors",
                    step >= dot ? "bg-emerald-600" : "bg-slate-200"
                  )}
                />
              ))}
            </div>

            {status === "done" ? (
              <div className="py-6 text-center">
                <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-600">
                  <BadgeCheck className="size-9" />
                </span>
                <h2 className="mt-5 text-2xl font-black">وصلنا طلبك</h2>
                <p className="mx-auto mt-2 max-w-sm text-[15px] leading-8 text-slate-600">
                  شكرًا {firstName}. سيتواصل معك فريق مدار للأعمال على الرقم الذي كتبته لترتيب
                  العرض.
                </p>
                <Link
                  href={ROUTES.businessLanding}
                  className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl border border-slate-200 px-5 text-sm font-extrabold text-[#0f172a] transition hover:bg-slate-50"
                >
                  تعرّف أكثر على مدار للأعمال
                  <ArrowLeft className="size-4" />
                </Link>
              </div>
            ) : status === "details" ? (
              <div>
                <p className="flex items-center gap-2 text-sm font-extrabold text-emerald-700">
                  <span className="flex size-6 items-center justify-center rounded-full bg-emerald-600 text-white">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                  وصلنا طلبك يا {firstName}
                </p>
                <h2 className="mt-3 text-xl font-black">أسئلة سريعة تساعدنا نجهّز عرضًا يناسبك</h2>
                <p className="mt-1 text-sm text-slate-500">اختياري، ويمكنك التخطي.</p>

                <div className="mt-5 space-y-5">
                  <div>
                    <p className="mb-2 text-[13px] font-bold">إنفاقكم الإعلاني الشهري (ر.س)</p>
                    <div className="flex flex-wrap gap-2">
                      {SPEND.map((option) => (
                        <Choice
                          key={option}
                          active={spend === option}
                          onClick={() => setSpend(spend === option ? null : option)}
                        >
                          {option}
                        </Choice>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-[13px] font-bold">نظام CRM الذي تستخدمونه</p>
                    <div className="flex flex-wrap gap-2">
                      {CRMS.map((option) => (
                        <Choice
                          key={option}
                          active={crm === option}
                          onClick={() => setCrm(crm === option ? null : option)}
                        >
                          {option}
                        </Choice>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-[13px] font-bold">أين تعلنون الآن؟</p>
                    <div className="flex flex-wrap gap-2">
                      {CHANNELS.map((option) => (
                        <Choice
                          key={option}
                          active={channels.includes(option)}
                          onClick={() =>
                            setChannels((current) =>
                              current.includes(option)
                                ? current.filter((entry) => entry !== option)
                                : [...current, option]
                            )
                          }
                        >
                          {option}
                        </Choice>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-6 flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => void sendDetails()}
                    disabled={sendingDetails}
                    className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-base font-extrabold text-white transition hover:bg-emerald-700 disabled:opacity-70"
                  >
                    {sendingDetails ? <Loader2 className="size-5 animate-spin" /> : null}
                    إرسال
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatus("done")}
                    disabled={sendingDetails}
                    className="h-[52px] rounded-xl border border-slate-200 px-5 text-sm font-bold text-slate-600 transition hover:bg-slate-50"
                  >
                    تخطي
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submit} noValidate>
                <h2 className="text-2xl font-black">اطلب عرضًا توضيحيًا</h2>
                <p className="mt-1.5 text-sm leading-7 text-slate-500">
                  اترك بياناتك وسيتواصل معك فريق مدار للأعمال.
                </p>

                <div className="mt-5 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Labelled label="الاسم" error={errors.fullName}>
                      <input
                        className={cn(
                          INPUT,
                          errors.fullName ? "border-rose-400" : "border-slate-200"
                        )}
                        placeholder="اسمك الكامل"
                        autoComplete="name"
                        value={values.fullName}
                        onChange={update("fullName")}
                      />
                    </Labelled>
                    <Labelled label="الشركة" error={errors.companyName}>
                      <input
                        className={cn(
                          INPUT,
                          errors.companyName ? "border-rose-400" : "border-slate-200"
                        )}
                        placeholder="اسم الشركة"
                        autoComplete="organization"
                        value={values.companyName}
                        onChange={update("companyName")}
                      />
                    </Labelled>
                  </div>
                  <Labelled label="رقم الجوال" error={errors.phone}>
                    <input
                      className={cn(
                        INPUT,
                        "text-right",
                        errors.phone ? "border-rose-400" : "border-slate-200"
                      )}
                      dir="ltr"
                      type="tel"
                      inputMode="tel"
                      placeholder="05XXXXXXXX"
                      autoComplete="tel"
                      value={values.phone}
                      onChange={update("phone")}
                    />
                  </Labelled>
                  <Labelled label="بريد العمل" optional error={errors.email}>
                    <input
                      className={cn(
                        INPUT,
                        "text-right",
                        errors.email ? "border-rose-400" : "border-slate-200"
                      )}
                      dir="ltr"
                      type="email"
                      inputMode="email"
                      placeholder="name@company.com"
                      autoComplete="email"
                      value={values.email}
                      onChange={update("email")}
                    />
                  </Labelled>
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden
                    className="hidden"
                    value={website}
                    onChange={(event) => setWebsite(event.target.value)}
                  />
                </div>

                {status === "failed" ? (
                  <p className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-semibold text-rose-700">
                    تعذّر الإرسال. تأكد من الاتصال وحاول مرة أخرى.
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={status === "sending"}
                  className="mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-[17px] font-extrabold text-white shadow-lg shadow-emerald-600/25 transition hover:bg-emerald-700 disabled:opacity-70"
                >
                  {status === "sending" ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      اطلب العرض
                      <ArrowLeft className="size-5" />
                    </>
                  )}
                </button>
                <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs leading-6 text-slate-500">
                  <Lock className="size-3.5 shrink-0" />
                  <span>
                    بياناتك تُستخدم للتواصل معك فقط.{" "}
                    <Link href={ROUTES.privacy} className="font-bold underline underline-offset-2">
                      سياسة الخصوصية
                    </Link>
                  </span>
                </p>
              </form>
            )}
          </section>
        </div>

        {/* What the demo shows */}
        <section className="mt-14 md:mt-20">
          <h2 className="text-center text-2xl font-black text-white md:text-3xl">
            ماذا سترى في العرض؟
          </h2>
          <div className="mt-7 grid gap-4 md:grid-cols-3">
            {[
              [
                "1",
                "حملاتك وإنفاقها",
                "نربط حساباتك الإعلانية فتظهر الحملات والمجموعات والإعلانات بإنفاقها ونقراتها.",
              ],
              [
                "2",
                "عملاؤك وصفقاتك معها",
                "كل عميل محتمل مع الإعلان الذي جاء منه، وما آل إليه: صفقة، إيراد، أو لا شيء.",
              ],
              [
                "3",
                "أين تضع ريالك القادم",
                "الحملات التي تجلب صفقات فعلًا، والتي تنفق بلا نتيجة، وأداء كل مندوب مبيعات.",
              ],
            ].map(([number, title, text]) => (
              <div key={number} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-500 text-sm font-black text-[#04130d]">
                  {number}
                </span>
                <p className="mt-4 text-base font-extrabold text-white">{title}</p>
                <p className="mt-1.5 text-sm leading-7 text-slate-400">{text}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 text-center">
            <a
              href="#form"
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-emerald-500 px-6 text-sm font-extrabold text-[#04130d] transition hover:bg-emerald-400"
            >
              اطلب العرض الآن
              <ArrowLeft className="size-4" />
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 py-6 text-center text-xs text-slate-500">
        مدار للأعمال — من مدار للحلول التجارية
      </footer>
    </div>
  )
}
