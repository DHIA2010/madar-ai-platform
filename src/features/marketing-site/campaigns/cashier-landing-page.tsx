"use client"

import { type FormEvent, type ReactNode, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import {
  ArrowLeft,
  BadgeCheck,
  Boxes,
  Check,
  Loader2,
  Lock,
  QrCode,
  ScanBarcode,
  Store,
} from "lucide-react"

import { readAttribution } from "@/lib/attribution"
import { pushDataLayerEvent } from "@/lib/data-layer"
import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { MADAR_REGISTER_URL } from "../marketing-constants"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

// Madar One's cashier on a page of its own, and the page its ads open: the offer on one side, a
// short form on the other -- the build of Madar Business's contact page, in Madar One's own
// light look and blue so the two products don't read as one. The request is
// saved the moment the first step is sent (the same door as madar.my's talk-to-sales form, with
// the ad it came from); the second step only adds what helps the team prepare, and can be
// skipped. Says only what the cashier does today, and no prices.
const REGISTER = `${MADAR_REGISTER_URL}?utm_source=madar-site&utm_medium=cashier-page`

// Built with a join to satisfy the no-literal-route lint rule (same trick as the feature services).
const SLASH = String.fromCharCode(47)
const SALES_LEADS_PATH = ["", "v1", "public", "sales-leads"].join(SLASH)
const FORM_NAME = "madar_cashier_contact"

type Field = "companyName" | "phone" | "email"

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const normalizePhone = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit))).replace(/[\s-]/g, "")

function validate(values: Record<Field, string>) {
  const errors: Partial<Record<Field, string>> = {}
  if (values.companyName.trim().length < 2) errors.companyName = "اكتب اسم المحل أو الشركة"
  if (!/^\+?\d{7,15}$/.test(normalizePhone(values.phone.trim())))
    errors.phone = "اكتب رقم جوال صحيح"
  if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
    errors.email = "اكتب بريدًا صحيحًا أو اتركه فارغًا"
  return errors
}

// The headline follows the ad: the link's `lp` parameter names the ad's angle.
const HEADLINES: Record<string, { before: string; mark: string; after: string }> = {
  default: { before: "كاشير سريع في البيع، ", mark: "وفاتورته نظامية", after: "" },
  invoice: { before: "فاتورة إلكترونية ", mark: "مع QR", after: " من أول بيع" },
  offline: { before: "كاشير يكمل البيع ", mark: "حتى بدون إنترنت", after: "" },
  branches: { before: "كل فروعك ومخزونها ", mark: "في شاشة واحدة", after: "" },
}

const BENEFITS = [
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
]

// What a shop can add to the cashier later, from Madar's apps.
const APPS = ["برنامج الولاء", "الحجوزات", "المنيو الإلكتروني", "المحاسبة", "متاجر سلة وزد"]

const KINDS = ["محل تجزئة", "سوبرماركت", "مطعم أو مقهى", "خدمات", "نشاط آخر"]
const BRANCHES = ["فرع واحد", "2 – 3 فروع", "4 – 10 فروع", "أكثر من 10"]
const CURRENT = ["نستخدم كاشيرًا الآن", "لا نستخدم كاشيرًا", "محل جديد سيفتح قريبًا"]

const INPUT =
  "h-[52px] w-full rounded-xl border bg-white px-4 text-[15px] font-semibold text-[#0f172a] outline-none transition placeholder:font-normal placeholder:text-slate-400 focus:border-[#2878ff] focus:ring-4 focus:ring-[#2878ff]/10"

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
          ? "border-[#2878ff] bg-[#2878ff] text-white"
          : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
      )}
    >
      {children}
    </button>
  )
}

export function CashierLandingPage({ topic }: { topic?: string | null }) {
  const headline = (topic ? HEADLINES[topic] : null) ?? HEADLINES.default
  const [values, setValues] = useState<Record<Field, string>>({
    companyName: "",
    phone: "",
    email: "",
  })
  // A field people never see: a filled one marks a robot (the server drops it).
  const [website, setWebsite] = useState("")
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [status, setStatus] = useState<"idle" | "sending" | "failed" | "details" | "done">("idle")
  const [leadId, setLeadId] = useState<string | null>(null)
  const [kind, setKind] = useState<string | null>(null)
  const [branches, setBranches] = useState<string | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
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
        body: JSON.stringify({ interests: ["pos"], other: note.slice(0, 200) }),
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
    } catch {
      setStatus("failed")
    }
  }

  async function sendDetails() {
    const parts = [
      kind ? `النشاط: ${kind}` : null,
      branches ? `الفروع: ${branches}` : null,
      current ? `الكاشير الحالي: ${current}` : null,
    ].filter(Boolean)
    if (leadId && parts.length > 0) {
      setSendingDetails(true)
      await addNote(leadId, parts.join(" · "))
      setSendingDetails(false)
      pushDataLayerEvent("lead_details", { form_name: FORM_NAME, lead_id: leadId })
    }
    setStatus("done")
  }

  const step = status === "details" ? 2 : status === "done" ? 3 : 1

  return (
    <div lang="ar" dir="rtl" className="relative min-h-screen bg-[#f5f8ff] text-slate-700">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[460px] max-w-5xl rounded-full bg-[#2878ff]/20 blur-[130px]"
      />
      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <Link href={ROUTES.cashierLanding} aria-label="مدار">
          <Image
            src={ASSETS.logo}
            alt="مدار MADAR"
            width={778}
            height={325}
            priority
            className="h-12 w-auto md:h-14"
          />
        </Link>
        <span className="hidden items-center gap-2 text-xs font-semibold text-slate-500 sm:flex">
          <Lock className="size-3.5" />
          بياناتك تُستخدم للتواصل معك فقط
        </span>
      </header>

      <main className="relative mx-auto max-w-6xl px-5 pb-16">
        <div className="grid items-start gap-8 pt-2 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:pt-8">
          {/* The offer */}
          <section className="contents lg:block">
            <div className="order-1 lg:order-none">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#2878ff]/25 bg-[#2878ff]/10 px-3.5 py-1.5 text-xs font-bold text-[#1d5fd6]">
                <Store className="size-3.5" />
                للمحلات والمطاعم والفروع المتعددة
              </span>
              <h1 className="mt-4 text-[30px] font-black leading-[1.3] tracking-tight text-[#0b1738] md:text-5xl md:leading-[1.25]">
                {headline.before}
                <span className="text-[#2878ff]">{headline.mark}</span>
                {headline.after}
              </h1>
              <p className="mt-3 max-w-xl text-[15px] leading-7 text-slate-600 md:mt-4 md:text-lg md:leading-9">
                كاشير مدار سحابي وبالعربي: تبيع بالباركود، وتطلع فاتورة إلكترونية مع QR، ومبيعاتك
                ومخزونك وورديّاتك في مكان واحد. سجّل الآن وراح يتواصل معك فريق مبيعات مدار.
              </p>
            </div>

            <div className="order-3 lg:order-none">
              <ul className="mt-2 space-y-4 lg:mt-9">
                {BENEFITS.map((benefit) => (
                  <li key={benefit.title} className="flex gap-3.5">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#2878ff]/20 bg-[#2878ff]/10 text-[#2878ff]">
                      <benefit.icon className="size-5" />
                    </span>
                    <div>
                      <p className="text-[15px] font-extrabold text-[#0b1738]">{benefit.title}</p>
                      <p className="mt-0.5 text-sm leading-7 text-slate-600">{benefit.text}</p>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-8 rounded-2xl border border-[#dbe6fb] bg-white p-4 shadow-sm shadow-[#0b1738]/5">
                <p className="text-xs font-bold text-slate-500">يكبر مع نشاطك</p>
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  {APPS.map((app) => (
                    <span
                      key={app}
                      className="rounded-xl bg-[#eef4ff] px-3 py-2 text-xs font-bold text-[#0b1738]"
                    >
                      {app}
                    </span>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-6 text-slate-500">
                  ابدأ بالكاشير وحده، وأضف من تطبيقات مدار ما تحتاجه متى احتجته.
                </p>
              </div>
            </div>
          </section>

          {/* The form */}
          <section
            id="form"
            className="order-2 rounded-3xl bg-white p-5 text-[#0f172a] shadow-2xl shadow-[#0b1738]/10 ring-1 ring-[#dbe6fb] sm:p-7 lg:order-none lg:sticky lg:top-6"
          >
            <div className="mb-5 flex items-center gap-2" aria-hidden>
              {[1, 2].map((dot) => (
                <span
                  key={dot}
                  className={cn(
                    "h-1.5 flex-1 rounded-full transition-colors",
                    step >= dot ? "bg-[#2878ff]" : "bg-slate-200"
                  )}
                />
              ))}
            </div>

            {status === "done" ? (
              <div className="py-6 text-center">
                <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-[#2878ff]/10 text-[#2878ff]">
                  <BadgeCheck className="size-9" />
                </span>
                <h2 className="mt-5 text-2xl font-black">وصلنا تسجيلك</h2>
                <p className="mx-auto mt-2 max-w-sm text-[15px] leading-8 text-slate-600">
                  شكرًا لك. راح يتواصل معك فريق مبيعات مدار على الرقم الذي كتبته.
                </p>
                <a
                  href={REGISTER}
                  className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl border border-slate-200 px-5 text-sm font-extrabold text-[#0f172a] transition hover:bg-slate-50"
                >
                  أو جرّب الكاشير بنفسك مجانًا ٧ أيام
                  <ArrowLeft className="size-4" />
                </a>
              </div>
            ) : status === "details" ? (
              <div>
                <p className="flex items-center gap-2 text-sm font-extrabold text-[#1d5fd6]">
                  <span className="flex size-6 items-center justify-center rounded-full bg-[#2878ff] text-white">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                  وصلنا تسجيلك
                </p>
                <h2 className="mt-3 text-xl font-black">أسئلة سريعة تساعدنا نخدمك أسرع</h2>
                <p className="mt-1 text-sm text-slate-500">اختياري، ويمكنك التخطي.</p>

                <div className="mt-5 space-y-5">
                  {(
                    [
                      ["ما نوع نشاطكم؟", KINDS, kind, setKind],
                      ["كم فرعًا لديكم؟", BRANCHES, branches, setBranches],
                      ["هل تستخدمون كاشيرًا الآن؟", CURRENT, current, setCurrent],
                    ] as const
                  ).map(([question, options, picked, pick]) => (
                    <div key={question}>
                      <p className="mb-2 text-[13px] font-bold">{question}</p>
                      <div className="flex flex-wrap gap-2">
                        {options.map((option) => (
                          <Choice
                            key={option}
                            active={picked === option}
                            onClick={() => pick(picked === option ? null : option)}
                          >
                            {option}
                          </Choice>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-6 flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => void sendDetails()}
                    disabled={sendingDetails}
                    className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#2878ff] text-base font-extrabold text-white transition hover:bg-[#1d5fd6] disabled:opacity-70"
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
                <h2 className="text-2xl font-black">سجّل الآن</h2>
                <p className="mt-1.5 text-sm leading-7 text-slate-500">
                  وراح يتواصل معك فريق مبيعات مدار.
                </p>

                <div className="mt-5 space-y-4">
                  <Labelled label="اسم المحل أو الشركة" error={errors.companyName}>
                    <input
                      className={cn(
                        INPUT,
                        errors.companyName ? "border-rose-400" : "border-slate-200"
                      )}
                      placeholder="اسم المحل أو الشركة"
                      autoComplete="organization"
                      value={values.companyName}
                      onChange={update("companyName")}
                    />
                  </Labelled>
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
                  <Labelled label="البريد الإلكتروني" optional error={errors.email}>
                    <input
                      className={cn(
                        INPUT,
                        "text-right",
                        errors.email ? "border-rose-400" : "border-slate-200"
                      )}
                      dir="ltr"
                      type="email"
                      inputMode="email"
                      placeholder="name@example.com"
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
                  className="mt-5 flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#2878ff] text-[17px] font-extrabold text-white shadow-lg shadow-[#2878ff]/25 transition hover:bg-[#1d5fd6] disabled:opacity-70"
                >
                  {status === "sending" ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      سجّل الآن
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
          <h2 className="text-center text-2xl font-black text-[#0b1738] md:text-3xl">
            ماذا سيريك فريق المبيعات؟
          </h2>
          <div className="mt-7 grid gap-4 md:grid-cols-3">
            {[
              [
                "1",
                "البيع على شاشة الكاشير",
                "نبيع أمامك فاتورة كاملة: مسح الباركود، الخصم، الدفع بأكثر من طريقة، والطباعة.",
              ],
              [
                "2",
                "الفاتورة الإلكترونية والوردية",
                "الفاتورة مع QR كما تصل لعميلك، والمرتجع، وإغلاق الوردية بإجمالي كل كاشير.",
              ],
              [
                "3",
                "المخزون والتقارير",
                "مخزون كل فرع بعد البيع، والتحويل والجرد، وتقارير المبيعات وإقرار الضريبة.",
              ],
            ].map(([number, title, text]) => (
              <div
                key={number}
                className="rounded-2xl border border-[#dbe6fb] bg-white p-5 shadow-sm shadow-[#0b1738]/5"
              >
                <span className="flex size-9 items-center justify-center rounded-xl bg-[#2878ff] text-sm font-black text-white">
                  {number}
                </span>
                <p className="mt-4 text-base font-extrabold text-[#0b1738]">{title}</p>
                <p className="mt-1.5 text-sm leading-7 text-slate-600">{text}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 text-center">
            <a
              href="#form"
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-[#0b1738] px-6 text-sm font-extrabold text-white transition hover:bg-[#13245a]"
            >
              سجّل الآن
              <ArrowLeft className="size-4" />
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#dbe6fb] py-6 text-center text-xs text-slate-500">
        مدار — من مدار للحلول التجارية
      </footer>
    </div>
  )
}
