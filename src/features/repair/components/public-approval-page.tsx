"use client"

import { useEffect, useState } from "react"
import { BadgeCheck, Check, CircleSlash, Loader2, ShieldCheck, Smartphone, X } from "lucide-react"

import { cn } from "@/lib/utils"

import { publicRepairService, type RepairPublicView } from "../services/repair.service"

// The page a repair customer opens from the link in their WhatsApp message (/rp/<token>): what
// was found, the parts and the labour, the total, and two buttons -- approve the repair, or
// decline it (with a reason if they like). The answer reaches the ticket at once.

const money = (value: number) =>
  `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`

type Loaded =
  | { state: "loading" }
  | { state: "missing" }
  | { state: "ready"; view: RepairPublicView }

export function PublicRepairApprovalPage({ token }: { token: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" })
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState("")
  const [sending, setSending] = useState<"approve" | "decline" | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    publicRepairService
      .get(token)
      .then((view) => active && setLoaded({ state: "ready", view }))
      .catch(() => active && setLoaded({ state: "missing" }))
    return () => {
      active = false
    }
  }, [token])

  async function answer(action: "approve" | "decline") {
    setSending(action)
    setFailed(false)
    try {
      const view = await publicRepairService.respond(
        token,
        action,
        action === "decline" ? reason.trim() || null : null
      )
      setLoaded({ state: "ready", view })
      setDeclining(false)
    } catch {
      setFailed(true)
    } finally {
      setSending(null)
    }
  }

  if (loaded.state === "loading") {
    return (
      <Shell>
        <div className="flex justify-center py-24 text-[#6b7b96]">
          <Loader2 className="size-6 animate-spin" />
        </div>
      </Shell>
    )
  }
  if (loaded.state === "missing") {
    return (
      <Shell>
        <div className="rounded-[20px] bg-white p-8 text-center shadow-sm">
          <p className="text-lg font-black text-[#0b1738]">الرابط غير صالح</p>
          <p className="mt-2 text-[14px] text-[#6b7b96]">تواصل مع المحل للحصول على رابط جديد.</p>
        </div>
      </Shell>
    )
  }

  const view = loaded.view
  const answered =
    view.approvalStatus === "approved"
      ? "approved"
      : view.approvalStatus === "declined"
        ? "declined"
        : null

  return (
    <Shell business={view.businessName} logoUrl={view.logoUrl}>
      <div className="overflow-hidden rounded-[22px] bg-white shadow-[0_10px_30px_rgba(11,23,56,0.08)]">
        <div className="bg-gradient-to-l from-[#1d4ed8] to-[#2563eb] px-5 py-5 text-white">
          <p className="text-[13px] font-semibold text-white/80">سعر إصلاح جهازك</p>
          <p className="mt-1 text-2xl font-black">{money(view.total)}</p>
          <p className="mt-2 flex items-center gap-1.5 text-[13px] text-white/90">
            <Smartphone className="size-4" />
            {view.device} · <span dir="ltr">{view.ticketNumber}</span>
          </p>
        </div>

        <div className="flex flex-col gap-4 p-5">
          {view.customerName ? (
            <p className="text-[14px] text-[#344054]">مرحباً {view.customerName}،</p>
          ) : null}
          {view.issue ? <Block title="المشكلة">{view.issue}</Block> : null}
          {view.diagnosis ? <Block title="ما وجده الفني">{view.diagnosis}</Block> : null}

          <div className="rounded-[14px] border border-[#eef2f7]">
            {view.parts.map((part, index) => (
              <Row
                key={`${part.name}-${index}`}
                label={part.quantity === 1 ? part.name : `${part.name} × ${part.quantity}`}
                value={money(part.lineTotal)}
              />
            ))}
            {view.laborAmount > 0 ? (
              <Row label="أجرة الإصلاح" value={money(view.laborAmount)} />
            ) : null}
            <Row label="الإجمالي شامل الضريبة" value={money(view.total)} strong />
            {view.depositAmount > 0 ? (
              <>
                <Row label="العربون المدفوع" value={`- ${money(view.depositAmount)}`} />
                <Row label="المتبقي عند الاستلام" value={money(view.due)} strong />
              </>
            ) : null}
          </div>

          {view.warrantyDays > 0 ? (
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-[#047857]">
              <ShieldCheck className="size-4" />
              ضمان الإصلاح {view.warrantyDays} يوم
            </p>
          ) : null}

          {answered === "approved" ? (
            <Result tone="ok" icon={<BadgeCheck className="size-6" />}>
              شكراً، وصلت موافقتك. نبدأ إصلاح جهازك الآن، ونبلغك حين يجهز.
            </Result>
          ) : answered === "declined" ? (
            <Result tone="no" icon={<CircleSlash className="size-6" />}>
              وصلنا ردك بعدم الموافقة. سيتواصل معك المحل بخصوص استلام جهازك.
            </Result>
          ) : !view.canRespond ? (
            <Result tone="info" icon={<Check className="size-6" />}>
              لا يحتاج هذا الطلب موافقتك الآن.
            </Result>
          ) : declining ? (
            <div className="flex flex-col gap-3">
              <label className="text-[13px] font-bold text-[#344054]">
                سبب الرفض (اختياري)
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="مثلاً: السعر أعلى من المتوقع"
                  className="mt-1.5 w-full rounded-[12px] border border-[#e1e7f0] p-3 text-[14px] outline-none focus:border-[#2563eb]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={sending !== null}
                  onClick={() => void answer("decline")}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-[14px] bg-[#b42318] text-[15px] font-black text-white disabled:opacity-60"
                >
                  {sending === "decline" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <X className="size-4" />
                  )}
                  تأكيد الرفض
                </button>
                <button
                  type="button"
                  onClick={() => setDeclining(false)}
                  className="h-12 rounded-[14px] border border-[#e1e7f0] text-[15px] font-bold text-[#0b1738]"
                >
                  رجوع
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={sending !== null}
                onClick={() => void answer("approve")}
                className="inline-flex h-13 items-center justify-center gap-2 rounded-[14px] bg-[#047857] py-3.5 text-[16px] font-black text-white shadow-[0_10px_24px_rgba(4,120,87,0.3)] disabled:opacity-60"
              >
                {sending === "approve" ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <Check className="size-5" />
                )}
                أوافق على الإصلاح
              </button>
              <button
                type="button"
                disabled={sending !== null}
                onClick={() => setDeclining(true)}
                className="h-12 rounded-[14px] border border-[#fecdca] text-[15px] font-bold text-[#b42318]"
              >
                لا أوافق
              </button>
            </div>
          )}
          {failed ? (
            <p className="text-center text-[13px] font-semibold text-[#b42318]">
              تعذر إرسال ردك. حاول مرة أخرى.
            </p>
          ) : null}
        </div>
      </div>
    </Shell>
  )
}

function Shell({
  business,
  logoUrl,
  children,
}: {
  business?: string
  logoUrl?: string | null
  children: React.ReactNode
}) {
  return (
    <div dir="rtl" lang="ar" className="min-h-screen bg-[#f3f5f9] text-[#0b1738]">
      <header className="border-b border-[#e4e9f2] bg-white">
        <div className="mx-auto flex h-16 w-full max-w-lg items-center gap-3 px-4">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- the merchant's own logo URL
            <img src={logoUrl} alt="" className="size-10 rounded-[10px] object-contain" />
          ) : null}
          <p className="truncate text-[16px] font-black">{business ?? ""}</p>
        </div>
      </header>
      <main className="mx-auto w-full max-w-lg px-4 py-6">{children}</main>
      <p className="pb-8 text-center text-[11.5px] text-[#98a2b3]">عبر مدار</p>
    </div>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[12.5px] font-bold text-[#6b7b96]">{title}</p>
      <p className="mt-0.5 text-[14px] leading-6 text-[#0b1738]">{children}</p>
    </div>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 border-b border-[#eef2f7] px-4 py-3 text-[14px] last:border-b-0",
        strong && "bg-[#f7f9fc] font-black"
      )}
    >
      <span>{label}</span>
      <span dir="ltr">{value}</span>
    </div>
  )
}

function Result({
  tone,
  icon,
  children,
}: {
  tone: "ok" | "no" | "info"
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[14px] p-4 text-[14px] font-semibold leading-6",
        tone === "ok" && "bg-[#ecfdf3] text-[#047857]",
        tone === "no" && "bg-[#fef3f2] text-[#b42318]",
        tone === "info" && "bg-[#f1f5f9] text-[#475569]"
      )}
    >
      <span className="shrink-0">{icon}</span>
      <p>{children}</p>
    </div>
  )
}
