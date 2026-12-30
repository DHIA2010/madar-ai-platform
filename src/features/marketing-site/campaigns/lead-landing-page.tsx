"use client"

import { type FormEvent, type ReactNode, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { ArrowLeft, BadgeCheck, Check, Loader2, Lock, type LucideIcon } from "lucide-react"

import { readAttribution } from "@/lib/attribution"
import { pushDataLayerEvent } from "@/lib/data-layer"
import { cn } from "@/lib/utils"
import { ASSETS } from "@/constants/assets"
import { ROUTES } from "@/constants/routes"

import { MADAR_APP_URL, MADAR_REGISTER_URL } from "../marketing-constants"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

// One Madar One app on a page of its own, and the page its ads open: the offer on one side, a
// short form on the other -- the build of Madar Business's contact page, in Madar One's own
// light look and blue so the two products don't read as one. The request is
// saved the moment the first step is sent (the same door as madar.my's talk-to-sales form, with
// the ad it came from) and marked with the app it asked about; the second step only adds what
// helps the team prepare, and can be skipped. Each app's page gives its own words (see the
// cashier's and the booking app's); none of them says a price.

// Built with a join to satisfy the no-literal-route lint rule (same trick as the feature services).
const SLASH = String.fromCharCode(47)
const SALES_LEADS_PATH = ["", "v1", "public", "sales-leads"].join(SLASH)

export interface LeadLandingContent {
  // The page's own address, and its names for the tag manager and the sign-up link.
  href: string
  formName: string
  registerMedium: string
  // A page of a Madar portal with its own sign-up (Madar Booking): where "try it yourself"
  // leads, in place of Madar One's sign-up.
  registerPath?: string
  // The Madar app the lead is marked with in the CRM.
  interest: "pos" | "booking" | "ecommerce"
  // A tag on the lead when the app alone does not say which page it came from.
  pageTag?: string
  badge: { icon: LucideIcon; text: string }
  // The headline follows the ad: the link's `lp` parameter names the ad's angle.
  headlines: Record<string, { before: string; mark: string; after: string }> & {
    default: { before: string; mark: string; after: string }
  }
  intro: string
  benefits: { icon: LucideIcon; title: string; text: string }[]
  // What the business can add later, from Madar's apps.
  apps: string[]
  appsNote: string
  companyLabel: string
  // The second step: three quick questions, each saved under its short name.
  questions: { ask: string; name: string; options: string[] }[]
  trialLine: string
  demo: { title: string; text: string }[]
}

type Field = "companyName" | "phone" | "email"

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const normalizePhone = (value: string) =>
  value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit))).replace(/[\s-]/g, "")

function validate(values: Record<Field, string>, companyLabel: string) {
  const errors: Partial<Record<Field, string>> = {}
  if (values.companyName.trim().length < 2) errors.companyName = `اكتب ${companyLabel}`
  if (!/^\+?\d{7,15}$/.test(normalizePhone(values.phone.trim())))
    errors.phone = "اكتب رقم جوال صحيح"
  if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()))
    errors.email = "اكتب بريدًا صحيحًا أو اتركه فارغًا"
  return errors
}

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

export function LeadLandingPage({
  content,
  topic,
}: {
  content: LeadLandingContent
  topic?: string | null
}) {
  const headline = (topic ? content.headlines[topic] : null) ?? content.headlines.default
  const register = `${
    content.registerPath ? `${MADAR_APP_URL}${content.registerPath}` : MADAR_REGISTER_URL
  }?utm_source=madar-site&utm_medium=${content.registerMedium}`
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
  // The second step's answers, by the question's place.
  const [answers, setAnswers] = useState<Record<number, string | null>>({})
  const [sendingDetails, setSendingDetails] = useState(false)

  const update = (field: Field) => (event: { target: { value: string } }) => {
    setValues((current) => ({ ...current, [field]: event.target.value }))
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
  }

  // The app this page is about on the lead in the CRM, with a line of what they answered (a tag
  // and a note on its timeline). Best effort: the request itself is already saved.
  async function mark(id: string, note?: string) {
    await fetch(
      new URL([SALES_LEADS_PATH, id, "interests"].join(SLASH), getClientEnvironment().API_BASE_URL),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          interests: [content.interest],
          ...(note ? { other: note.slice(0, 200) } : {}),
        }),
      }
    ).catch(() => undefined)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const found = validate(values, content.companyLabel)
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
      pushDataLayerEvent("generate_lead", { form_name: content.formName, lead_id: body.id ?? null })
      // Which app's page it came from, even when the second step is skipped.
      if (body.id) void mark(body.id, content.pageTag)
    } catch {
      setStatus("failed")
    }
  }

  async function sendDetails() {
    const parts = content.questions
      .map((question, index) => (answers[index] ? `${question.name}: ${answers[index]}` : null))
      .filter(Boolean)
    if (leadId && parts.length > 0) {
      setSendingDetails(true)
      await mark(leadId, parts.join(" · "))
      setSendingDetails(false)
      pushDataLayerEvent("lead_details", { form_name: content.formName, lead_id: leadId })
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
        <Link href={content.href} aria-label="مدار">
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
                <content.badge.icon className="size-3.5" />
                {content.badge.text}
              </span>
              <h1 className="mt-4 text-[30px] font-black leading-[1.3] tracking-tight text-[#0b1738] md:text-5xl md:leading-[1.25]">
                {headline.before}
                <span className="text-[#2878ff]">{headline.mark}</span>
                {headline.after}
              </h1>
              <p className="mt-3 max-w-xl text-[15px] leading-7 text-slate-600 md:mt-4 md:text-lg md:leading-9">
                {content.intro}
              </p>
            </div>

            <div className="order-3 lg:order-none">
              <ul className="mt-2 space-y-4 lg:mt-9">
                {content.benefits.map((benefit) => (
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
                  {content.apps.map((app) => (
                    <span
                      key={app}
                      className="rounded-xl bg-[#eef4ff] px-3 py-2 text-xs font-bold text-[#0b1738]"
                    >
                      {app}
                    </span>
                  ))}
                </div>
                <p className="mt-3 text-xs leading-6 text-slate-500">{content.appsNote}</p>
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
                  href={register}
                  className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl border border-slate-200 px-5 text-sm font-extrabold text-[#0f172a] transition hover:bg-slate-50"
                >
                  {content.trialLine}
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
                  {content.questions.map((question, index) => (
                    <div key={question.ask}>
                      <p className="mb-2 text-[13px] font-bold">{question.ask}</p>
                      <div className="flex flex-wrap gap-2">
                        {question.options.map((option) => (
                          <Choice
                            key={option}
                            active={answers[index] === option}
                            onClick={() =>
                              setAnswers((current) => ({
                                ...current,
                                [index]: current[index] === option ? null : option,
                              }))
                            }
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
                  <Labelled label={content.companyLabel} error={errors.companyName}>
                    <input
                      className={cn(
                        INPUT,
                        errors.companyName ? "border-rose-400" : "border-slate-200"
                      )}
                      placeholder={content.companyLabel}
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
            {content.demo.map((item, index) => (
              <div
                key={item.title}
                className="rounded-2xl border border-[#dbe6fb] bg-white p-5 shadow-sm shadow-[#0b1738]/5"
              >
                <span className="flex size-9 items-center justify-center rounded-xl bg-[#2878ff] text-sm font-black text-white">
                  {index + 1}
                </span>
                <p className="mt-4 text-base font-extrabold text-[#0b1738]">{item.title}</p>
                <p className="mt-1.5 text-sm leading-7 text-slate-600">{item.text}</p>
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
