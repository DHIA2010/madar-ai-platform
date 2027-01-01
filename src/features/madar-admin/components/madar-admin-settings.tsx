"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"

import { AppButton, AppCard, AppInput, AppSwitch, AppTextarea } from "@/components/app"

import { platformAdminService } from "../services"
import type {
  AdminBookingDirectoryRequest,
  AdminPlatformSettings,
} from "../types/platform-admin.types"
import { MadarAdminWhatsAppSettings } from "./madar-admin-whatsapp-settings"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

// Where Cal.com sends bookings: this backend's public webhook route.
const CALCOM_WEBHOOK_URL = new URL(
  ["", "v1", "public", "webhooks", "calcom"].join(String.fromCharCode(47)),
  getClientEnvironment().API_BASE_URL
).toString()

type GeneralSettings = Pick<
  AdminPlatformSettings,
  | "platformName"
  | "supportEmail"
  | "announcementBanner"
  | "maintenanceMode"
  | "newSignupsEnabled"
  | "legalName"
  | "vatNumber"
  | "commercialRegistration"
  | "address"
  | "calcomWebhookSecret"
  | "quoteTerms"
  | "invoiceTerms"
  | "metaManageAdsEmails"
  | "metaLeadFormsEmails"
  | "zohoClientId"
  | "zohoClientSecret"
  | "zohoAccountsUrl"
  | "hubspotClientId"
  | "hubspotClientSecret"
  | "ownLeadsAccountEmail"
  | "googlePlacesApiKey"
  | "bookingSitesDomain"
  | "speechApiKey"
>

// Platform-wide settings, saved to the backend and applied immediately: the announcement banner
// shows on every customer's dashboard, maintenance mode keeps everyone but Madar staff out, and
// turning sign-ups off closes registration. Trial length and renewal policy live on the packages
// page, next to the prices they go with.
// Brings what the CRM already holds (the site's forms and sign-ups from before the email was
// written) into that account. Safe to press again: a lead already there is not added twice.
const DIRECTORY_KINDS: Record<string, string> = {
  salon: "صالون نسائي",
  barber: "حلاقة رجالية",
  clinic: "عيادة أو مركز",
  spa: "سبا ومساج",
  sports: "رياضة ولياقة",
  other: "أخرى",
}
const DIRECTORY_STATES: Record<AdminBookingDirectoryRequest["status"], string> = {
  pending: "بانتظار الموافقة",
  approved: "ظاهر في الدليل",
  rejected: "مرفوض",
}

// «احجز مع مدار»: the businesses that asked to be shown in the public directory. Nothing shows
// there until it is approved here.
function BookingDirectoryRequests() {
  const [items, setItems] = useState<AdminBookingDirectoryRequest[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    platformAdminService
      .getBookingDirectory()
      .then((found) => setItems(found.items))
      .catch(() => setItems([]))
  }, [])

  const decide = async (organizationId: string, approve: boolean) => {
    setBusy(organizationId)
    try {
      setItems((await platformAdminService.decideBookingDirectory(organizationId, approve)).items)
      toast.success(approve ? "ظهر النشاط في الدليل." : "رُفض الطلب.")
    } catch {
      toast.error("تعذر حفظ القرار.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
      <h2 className="text-base font-bold text-foreground">دليل «احجز مع مدار»</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        الأنشطة التي طلبت الظهور في الدليل العام على madar.my/explore. لا يظهر أي نشاط إلا بعد
        موافقتكم هنا، وما دامت صفحة حجزه مفتوحة.
      </p>
      {items === null ? (
        <p className="mt-3 text-sm text-muted-foreground">جارٍ التحميل…</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">لا توجد طلبات بعد.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {items.map((item) => (
            <li
              key={item.organizationId}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-foreground">{item.name}</p>
                <p className="text-xs leading-5 text-muted-foreground">
                  {item.city ?? "—"} · {DIRECTORY_KINDS[item.category] ?? item.category} ·{" "}
                  {DIRECTORY_STATES[item.status]}
                  {item.pageOpen ? "" : " · صفحة الحجز مغلقة"}
                </p>
                {item.slug ? (
                  <a
                    href={`/b/${item.slug}/`}
                    target="_blank"
                    rel="noreferrer"
                    dir="ltr"
                    className="text-xs font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    /b/{item.slug}
                  </a>
                ) : null}
              </div>
              <div className="flex gap-2">
                {item.status !== "approved" ? (
                  <AppButton
                    size="sm"
                    disabled={busy === item.organizationId}
                    onClick={() => decide(item.organizationId, true)}
                  >
                    موافقة
                  </AppButton>
                ) : null}
                {item.status !== "rejected" ? (
                  <AppButton
                    size="sm"
                    variant="outline"
                    disabled={busy === item.organizationId}
                    onClick={() => decide(item.organizationId, false)}
                  >
                    {item.status === "approved" ? "إخفاء من الدليل" : "رفض"}
                  </AppButton>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </AppCard>
  )
}

function OwnLeadsImport() {
  const [state, setState] = useState<"idle" | "working">("idle")
  const [result, setResult] = useState<string | null>(null)
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={state === "working"}
        onClick={async () => {
          setState("working")
          setResult(null)
          try {
            const done = await platformAdminService.importOwnLeads()
            setResult(
              done.ready
                ? `أُضيف ${done.added} عميلًا محتملًا من أصل ${done.found} في CRM إدارة مدار، والباقي موجود في الحساب من قبل. ونُقل ${done.comments ?? 0} من التعليقات والمكالمات والمهام السابقة إلى صفحات أصحابها.`
                : "احفظ بريد مالك حساب مدار للأعمال أولًا، ثم أعد المحاولة."
            )
          } catch {
            setResult("تعذّر الجلب. حاول مرة أخرى.")
          } finally {
            setState("idle")
          }
        }}
        className="rounded-[10px] border border-border bg-white px-4 py-2 text-sm font-bold text-foreground hover:bg-slate-50 disabled:opacity-60"
      >
        {state === "working" ? "جارٍ الجلب…" : "جلب العملاء السابقين إلى الحساب"}
      </button>
      {result ? <span className="text-sm text-muted-foreground">{result}</span> : null}
    </div>
  )
}

export function MadarAdminSettings() {
  const [settings, setSettings] = useState<GeneralSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    platformAdminService
      .getSettings()
      .then((loaded) =>
        setSettings({
          platformName: loaded.platformName,
          supportEmail: loaded.supportEmail,
          announcementBanner: loaded.announcementBanner,
          maintenanceMode: loaded.maintenanceMode,
          newSignupsEnabled: loaded.newSignupsEnabled,
          legalName: loaded.legalName ?? "",
          vatNumber: loaded.vatNumber ?? "",
          commercialRegistration: loaded.commercialRegistration ?? "",
          address: loaded.address ?? "",
          calcomWebhookSecret: loaded.calcomWebhookSecret ?? "",
          quoteTerms: loaded.quoteTerms ?? "",
          invoiceTerms: loaded.invoiceTerms ?? "",
          metaManageAdsEmails: loaded.metaManageAdsEmails ?? "",
          metaLeadFormsEmails: loaded.metaLeadFormsEmails ?? "",
          zohoClientId: loaded.zohoClientId ?? "",
          zohoClientSecret: loaded.zohoClientSecret ?? "",
          zohoAccountsUrl: loaded.zohoAccountsUrl ?? "",
          hubspotClientId: loaded.hubspotClientId ?? "",
          hubspotClientSecret: loaded.hubspotClientSecret ?? "",
          ownLeadsAccountEmail: loaded.ownLeadsAccountEmail ?? "",
          googlePlacesApiKey: loaded.googlePlacesApiKey ?? "",
          bookingSitesDomain: loaded.bookingSitesDomain ?? "",
          speechApiKey: loaded.speechApiKey ?? "",
        })
      )
      .catch(() => toast.error("تعذر تحميل إعدادات المنصة."))
  }, [])

  function update<K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current))
  }

  async function handleSave() {
    if (!settings) return
    if (!settings.platformName.trim() || !settings.supportEmail.includes("@")) {
      toast.error("يرجى إدخال اسم المنصة وبريد دعم صحيح.")
      return
    }
    setSaving(true)
    try {
      await platformAdminService.updateSettings(settings)
      toast.success("تم حفظ إعدادات المنصة.")
    } catch {
      toast.error("تعذر حفظ إعدادات المنصة.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div dir="rtl" className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-foreground">إعدادات المنصة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          إعدادات عامة تؤثر على منصة مدار بالكامل لجميع العملاء.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <AppCard
          title="الإعدادات العامة"
          state={settings === null ? "loading" : "idle"}
          className="rounded-2xl border-border/60 shadow-sm"
        >
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-foreground">اسم المنصة</label>
              <AppInput
                value={settings?.platformName ?? ""}
                onChange={(event) => update("platformName", event.target.value)}
                className="h-11 rounded-[10px]"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-foreground">
                البريد الإلكتروني للدعم الفني
              </label>
              <AppInput
                type="email"
                dir="ltr"
                value={settings?.supportEmail ?? ""}
                onChange={(event) => update("supportEmail", event.target.value)}
                className="h-11 rounded-[10px] text-right"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                يظهر للعملاء عند الاشتراك في تطبيق بخيار &quot;تواصل معنا&quot;.
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-foreground">
                شريط إعلان (اختياري)
              </label>
              <AppTextarea
                value={settings?.announcementBanner ?? ""}
                onChange={(event) => update("announcementBanner", event.target.value)}
                placeholder="يظهر في أعلى لوحة تحكم جميع العملاء..."
                rows={3}
                maxLength={300}
                className="rounded-[10px]"
              />
              <p className="mt-1 text-xs text-muted-foreground">اتركه فارغاً لإخفاء الشريط.</p>
            </div>
          </div>
        </AppCard>

        <AppCard
          title="التشغيل والوصول"
          state={settings === null ? "loading" : "idle"}
          className="rounded-2xl border-border/60 shadow-sm"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-[10px] bg-muted/40 px-3.5 py-3">
              <div>
                <p className="text-sm text-foreground">وضع الصيانة</p>
                <p className="text-xs text-muted-foreground">
                  يمنع دخول جميع العملاء مؤقتاً (فريق مدار مستثنى)
                </p>
              </div>
              <AppSwitch
                checked={settings?.maintenanceMode ?? false}
                onCheckedChange={(checked) => update("maintenanceMode", checked)}
              />
            </div>
            <div className="flex items-center justify-between rounded-[10px] bg-muted/40 px-3.5 py-3">
              <div>
                <p className="text-sm text-foreground">السماح بتسجيل عملاء جدد</p>
                <p className="text-xs text-muted-foreground">
                  إيقافها يغلق التسجيل الجديد فقط (الدعوات للفرق تبقى متاحة)
                </p>
              </div>
              <AppSwitch
                checked={settings?.newSignupsEnabled ?? true}
                onCheckedChange={(checked) => update("newSignupsEnabled", checked)}
              />
            </div>
            {settings?.maintenanceMode ? (
              <p className="rounded-[10px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-700">
                عند الحفظ سيتم إخراج جميع العملاء من حساباتهم حتى إيقاف وضع الصيانة.
              </p>
            ) : null}
          </div>
        </AppCard>
      </div>

      <AppCard
        title="بيانات الفوترة"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="-mt-1 mb-4 text-sm text-muted-foreground">
          تظهر على عروض الأسعار والفواتير التي يرسلها فريق المبيعات.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {(
            [
              ["legalName", "الاسم القانوني للمنشأة", "rtl"],
              ["vatNumber", "الرقم الضريبي", "ltr"],
              ["commercialRegistration", "رقم السجل التجاري", "ltr"],
              ["address", "العنوان", "rtl"],
            ] as const
          ).map(([key, label, direction]) => (
            <div key={key}>
              <label className="mb-1.5 block text-sm font-medium text-foreground">{label}</label>
              <AppInput
                value={settings?.[key] ?? ""}
                dir={direction}
                onChange={(event) => update(key, event.target.value)}
              />
            </div>
          ))}
        </div>
      </AppCard>

      <AppCard
        title="الشروط والأحكام"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="-mt-1 mb-4 text-sm text-muted-foreground">
          تُطبع أسفل كل عرض سعر وفاتورة. يمكن تعديلها لمستند واحد من صفحته دون تغيير البقية.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {(
            [
              [
                "quoteTerms",
                "شروط عروض الأسعار",
                "مثال: العرض صالح لمدة 14 يومًا من تاريخ الإصدار.",
              ],
              [
                "invoiceTerms",
                "شروط الفواتير",
                "مثال: يُستحق الدفع خلال 7 أيام من تاريخ الفاتورة.",
              ],
            ] as const
          ).map(([key, label, placeholder]) => (
            <div key={key}>
              <label className="mb-1.5 block text-sm font-medium text-foreground">{label}</label>
              <AppTextarea
                rows={8}
                value={settings?.[key] ?? ""}
                placeholder={placeholder}
                onChange={(event) => update(key, event.target.value)}
                className="text-sm leading-6"
              />
            </div>
          ))}
        </div>
      </AppCard>

      <AppCard
        title="ربط Cal.com"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="-mt-1 mb-4 text-sm leading-6 text-muted-foreground">
          تصل الاجتماعات المحجوزة من رابط Cal.com إلى العملاء المحتملين تلقائيًا. في Cal.com أضف
          Webhook بالرابط أدناه، واختر أحداث الحجز (الإنشاء، الطلب، إعادة الجدولة، الإلغاء، الرفض)،
          ثم الصق السر نفسه هنا.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground">رابط المشترك</label>
            <AppInput
              readOnly
              dir="ltr"
              value={CALCOM_WEBHOOK_URL}
              onFocus={(event) => event.target.select()}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground">السر</label>
            <AppInput
              type="password"
              dir="ltr"
              autoComplete="off"
              placeholder="نفس السر المكتوب في Cal.com"
              value={settings?.calcomWebhookSecret ?? ""}
              onChange={(event) => update("calcomWebhookSecret", event.target.value)}
            />
          </div>
        </div>
      </AppCard>

      <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
        <h2 className="text-base font-bold text-foreground">البحث عن عملاء في خرائط قوقل</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          مفتاح خدمة Google Places (New) من حسابكم في Google Cloud. تستخدمه صفحة «البحث عن عملاء» في
          المبيعات. كل بحث يُحسب على حسابكم في قوقل.
        </p>
        <AppInput
          type="password"
          dir="ltr"
          autoComplete="off"
          className="mt-3"
          placeholder="AIza..."
          aria-label="مفتاح Google Places"
          value={settings?.googlePlacesApiKey ?? ""}
          onChange={(event) => update("googlePlacesApiKey", event.target.value)}
        />
      </AppCard>

      <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
        <h2 className="text-base font-bold text-foreground">
          عناوين صفحات الحجز الخاصة (Apple Pay)
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          النطاق الذي يأخذ كل نشاط عنوانه الخاص تحته، مثل lamsa.madar.my عند كتابة madar.my. عليه
          يدفع العميل بـ Apple Pay. اتركه فارغًا إلى أن يُجهَّز النطاق وشهادته على الموقع، فلا يظهر
          Apple Pay لأحد.
        </p>
        <AppInput
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          className="mt-3"
          placeholder="madar.my"
          aria-label="نطاق عناوين صفحات الحجز"
          value={settings?.bookingSitesDomain ?? ""}
          onChange={(event) => update("bookingSitesDomain", event.target.value)}
        />
      </AppCard>

      <BookingDirectoryRequests />

      <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
        <h2 className="text-base font-bold text-foreground">التحدث مع مساعد مدار بالصوت</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          مفتاح خدمة تحويل الصوت إلى نص من حسابكم في OpenAI. به يظهر زر الميكروفون في «مساعد مدار»
          ليكتب ما يقوله صاحب النشاط. كل تسجيل يُحسب على حسابكم هناك. اتركه فارغًا لإخفاء الزر.
        </p>
        <AppInput
          type="password"
          dir="ltr"
          autoComplete="off"
          className="mt-3"
          placeholder="sk-..."
          aria-label="مفتاح خدمة الصوت"
          value={settings?.speechApiKey ?? ""}
          onChange={(event) => update("speechApiKey", event.target.value)}
        />
      </AppCard>

      <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
        <h2 className="text-base font-bold text-foreground">إدارة إعلانات ميتا من مدار</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          الحسابات المكتوبة هنا يُطلب لها عند ربط ميتا إذن إدارة الإعلانات، فتظهر لها أزرار التشغيل
          والإيقاف والحذف في قائمة الحملات. اكتب بريد الدخول إلى مدار، بريدًا في كل سطر. بعد موافقة
          ميتا على الإذن للتطبيق اكتب * ليشمل الجميع. من كان مربوطًا من قبل يعيد ربط ميتا مرة واحدة.
        </p>
        <textarea
          dir="ltr"
          rows={3}
          spellCheck={false}
          placeholder="name@example.com"
          aria-label="حسابات إدارة إعلانات ميتا"
          className="mt-3 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1d4fd8]"
          value={settings?.metaManageAdsEmails ?? ""}
          onChange={(event) => update("metaManageAdsEmails", event.target.value)}
        />
      </AppCard>

      <AppCard className="rounded-[14px] border-border bg-white p-5 shadow-none">
        <h2 className="text-base font-bold text-foreground">نماذج ميتا الفورية (مدار للأعمال)</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          الحسابات المكتوبة هنا يُطلب لها عند ربط ميتا إذن قراءة عملاء النماذج الفورية مع إذن إدارة
          الإعلانات، فيجلب مدار للأعمال عملاء نماذج فيسبوك وإنستغرام تلقائيًا. اكتب بريد الدخول إلى
          مدار، بريدًا في كل سطر. بعد موافقة ميتا على الأذونات للتطبيق اكتب * ليشمل الجميع. من كان
          مربوطًا من قبل يعيد ربط ميتا مرة واحدة.
        </p>
        <textarea
          dir="ltr"
          rows={3}
          spellCheck={false}
          placeholder="name@example.com"
          aria-label="حسابات نماذج ميتا الفورية"
          className="mt-3 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1d4fd8]"
          value={settings?.metaLeadFormsEmails ?? ""}
          onChange={(event) => update("metaLeadFormsEmails", event.target.value)}
        />
      </AppCard>

      <AppCard
        title="ربط Zoho CRM (مدار للأعمال)"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          تسجيل مدار لدى Zoho، مرة واحدة: من api-console.zoho.com أنشئ تطبيقًا من نوع Server-based
          Application، وضع عنوان العودة أدناه في Authorized Redirect URIs، وفعّل Multi-DC ليتمكن
          العملاء في كل مناطق Zoho من الربط. بعد الحفظ يظهر زر «ربط Zoho CRM» لشركات مدار للأعمال.
        </p>
        <p
          dir="ltr"
          className="mt-3 select-all rounded-[10px] bg-muted px-3 py-2.5 text-left font-mono text-xs text-foreground"
        >
          https://api.madar.my/v1/public/business/crm/callback
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(
            [
              ["zohoClientId", "Client ID", "1000.XXXXXXXX"],
              ["zohoClientSecret", "Client Secret", ""],
            ] as const
          ).map(([key, label, placeholder]) => (
            <label key={key} className="block text-sm font-semibold text-foreground">
              {label}
              <input
                dir="ltr"
                spellCheck={false}
                autoComplete="off"
                type={key === "zohoClientSecret" ? "password" : "text"}
                placeholder={placeholder}
                className="mt-1.5 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-[#1d4fd8]"
                value={settings?.[key] ?? ""}
                onChange={(event) => update(key, event.target.value)}
              />
            </label>
          ))}
        </div>
        <label className="mt-3 block text-sm font-semibold text-foreground">
          منطقة التسجيل في Zoho
          <select
            dir="ltr"
            className="mt-1.5 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-[#1d4fd8] md:w-1/2"
            value={settings?.zohoAccountsUrl ?? ""}
            onChange={(event) => update("zohoAccountsUrl", event.target.value)}
          >
            <option value="">zoho.com (United States)</option>
            <option value="https://accounts.zoho.sa">zoho.sa (Saudi Arabia)</option>
            <option value="https://accounts.zoho.eu">zoho.eu (Europe)</option>
            <option value="https://accounts.zoho.in">zoho.in (India)</option>
            <option value="https://accounts.zoho.ae">zoho.ae (UAE)</option>
          </select>
        </label>
      </AppCard>

      <AppCard
        title="عملاء مدار المحتملون إلى حسابنا في مدار للأعمال"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          نتابع مبيعاتنا من حسابنا نحن في مدار للأعمال. اكتب بريد مالك ذلك الحساب، فيصله كل طلب
          تواصل من نماذج موقع مدار (مدار ون ومدار للأعمال) وكل تسجيل جديد في أي منهما كعميل محتمل،
          مع الإعلان الذي جاء به، وفي ملاحظته اسم المنتج. تبقى هذه العملاء تصل إلى CRM إدارة مدار
          كما هي. اتركه فارغًا للإيقاف.
        </p>
        <label className="mt-3 block text-sm font-semibold text-foreground md:w-1/2">
          بريد مالك الحساب
          <input
            dir="ltr"
            type="email"
            spellCheck={false}
            autoComplete="off"
            placeholder="owner@company.com"
            className="mt-1.5 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-[#1d4fd8]"
            value={settings?.ownLeadsAccountEmail ?? ""}
            onChange={(event) => update("ownLeadsAccountEmail", event.target.value)}
          />
        </label>
        <OwnLeadsImport />
      </AppCard>

      <AppCard
        title="ربط HubSpot (مدار للأعمال)"
        state={settings === null ? "loading" : "idle"}
        className="rounded-2xl border-border/60 shadow-sm"
      >
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          تطبيق مدار في HubSpot، مرة واحدة: من حساب المطوّر في HubSpot افتح Development ثم Projects
          ثم المشروع madar-business ثم التطبيق، ومن تبويب Auth انسخ Client ID و Client secret إلى
          الحقلين أدناه. بعد الحفظ يظهر زر «ربط HubSpot» لشركات مدار للأعمال.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(
            [
              ["hubspotClientId", "Client ID", "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"],
              ["hubspotClientSecret", "Client Secret", ""],
            ] as const
          ).map(([key, label, placeholder]) => (
            <label key={key} className="block text-sm font-semibold text-foreground">
              {label}
              <input
                dir="ltr"
                spellCheck={false}
                autoComplete="off"
                type={key === "hubspotClientSecret" ? "password" : "text"}
                placeholder={placeholder}
                className="mt-1.5 w-full rounded-[10px] border border-border bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-[#1d4fd8]"
                value={settings?.[key] ?? ""}
                onChange={(event) => update(key, event.target.value)}
              />
            </label>
          ))}
        </div>
      </AppCard>

      <div className="flex justify-end">
        <AppButton
          className="h-11 rounded-[10px] px-8 font-semibold"
          loading={saving}
          disabled={settings === null}
          onClick={handleSave}
        >
          حفظ الإعدادات
        </AppButton>
      </div>

      <MadarAdminWhatsAppSettings />
    </div>
  )
}
