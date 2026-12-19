"use client"

// The menu's settings: its address and whether it is published, how it takes orders, its
// languages, opening hours, how to reach the business, and the Wi-Fi it shares with guests.

import { type ReactNode, useEffect, useMemo, useState } from "react"
import { BookOpen, Copy, ExternalLink, MessageCircle, UtensilsCrossed } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppSwitch } from "@/components/app"

import { menuService } from "../services/menu.service"
import type { MenuHours, MenuSettings, MenuSettingsPatch, OrderingMode } from "../types/menu.types"
import {
  Choice,
  errorText,
  FIELD,
  Field,
  HEADING,
  LoadFailed,
  Loading,
  menuLink,
  MenuPage,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  SwitchRow,
  TimeChoice,
  useLoad,
  useMenuAccess,
  useTx,
} from "./shell"

type Draft = Omit<MenuSettings, "organizationName" | "invoicing" | "prepMinutes" | "slug"> & {
  slug: string
  prepMinutes: string
}

const draftOf = (settings: MenuSettings): Draft => {
  const rest: Partial<MenuSettings> = { ...settings }
  delete rest.organizationName
  delete rest.invoicing
  return {
    ...(rest as Omit<MenuSettings, "organizationName" | "invoicing">),
    slug: settings.slug ?? "",
    prepMinutes: settings.prepMinutes ? String(settings.prepMinutes) : "",
  }
}

const DEFAULT_HOURS: MenuHours[] = Array.from({ length: 7 }, (_, day) => ({
  day,
  closed: false,
  open: "08:00",
  close: "23:00",
}))

// Letters, digits and dashes only, as an address allows.
const cleanSlug = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 60)

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className={cn(PANEL, "p-5")}>
      <h2 className={cn("text-[15px] font-extrabold", HEADING)}>{title}</h2>
      {hint ? <p className={cn("mt-0.5 text-[12.5px] leading-5", MUTED)}>{hint}</p> : null}
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </section>
  )
}

export function MenuSettingsPage() {
  const { ar, tx } = useTx()
  const { canManage } = useMenuAccess()
  const loaded = useLoad(() => menuService.settings())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (loaded.data) setDraft(draftOf(loaded.data))
  }, [loaded.data])

  const dirty = useMemo(
    () =>
      Boolean(
        draft && loaded.data && JSON.stringify(draft) !== JSON.stringify(draftOf(loaded.data))
      ),
    [draft, loaded.data]
  )
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setProblem(null)
    setDraft((current) => (current ? { ...current, [key]: value } : current))
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin
  const savedLink = loaded.data?.slug ? menuLink(loaded.data.slug) : null

  const save = async () => {
    if (!draft) return
    const slug = draft.slug.trim()
    if (slug && !/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/.test(slug)) {
      return setProblem(
        tx(
          "الرابط: 3 أحرف على الأقل، بحروف إنجليزية صغيرة وأرقام وشرطة (-).",
          "The address: at least 3 characters, lowercase English letters, digits and dashes."
        )
      )
    }
    const prep = draft.prepMinutes.trim() === "" ? null : Number(draft.prepMinutes)
    if (prep !== null && (!Number.isInteger(prep) || prep < 1 || prep > 240)) {
      return setProblem(
        tx("مدة التحضير بالدقائق: من 1 إلى 240.", "Preparation time in minutes: 1 to 240.")
      )
    }
    const text = (value: string | null) => value?.trim() || null
    const patch: MenuSettingsPatch = {
      ...draft,
      slug: slug || null,
      prepMinutes: prep,
      phone: text(draft.phone),
      whatsapp: text(draft.whatsapp),
      address: text(draft.address),
      mapUrl: text(draft.mapUrl),
      instagram: text(draft.instagram),
      wifiName: text(draft.wifiName),
      wifiPassword: text(draft.wifiPassword),
    }
    setSaving(true)
    try {
      loaded.setData(await menuService.updateSettings(patch))
      toast.success(tx("تم حفظ الإعدادات", "Settings saved"))
    } catch (error) {
      setProblem(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  const days = ar
    ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
  const setDay = (day: number, patch: Partial<MenuHours>) =>
    set(
      "hours",
      (draft?.hours ?? DEFAULT_HOURS).map((entry) =>
        entry.day === day ? { ...entry, ...patch } : entry
      )
    )

  const modes: Array<{ value: OrderingMode; icon: ReactNode; title: string; text: string }> = [
    {
      value: "view",
      icon: <BookOpen className="size-5" />,
      title: tx("عرض فقط", "View only"),
      text: tx(
        "يتصفح العميل المنيو ويطلب من الموظف كالعادة.",
        "Customers read the menu and order from the staff as usual."
      ),
    },
    {
      value: "madar",
      icon: <UtensilsCrossed className="size-5" />,
      title: tx("الطلب عبر مدار", "Order through Madar"),
      text: tx(
        "يطلب العميل من جواله ويصلك الطلب في لوحة الطلبات بتنبيه.",
        "Customers order on their phone; it reaches your orders board with a sound."
      ),
    },
    {
      value: "whatsapp",
      icon: <MessageCircle className="size-5" />,
      title: tx("الطلب عبر واتساب", "Order over WhatsApp"),
      text: tx(
        "تُرسل السلة كرسالة جاهزة إلى رقم واتساب نشاطك.",
        "The cart is sent as a ready message to your business's WhatsApp."
      ),
    },
  ]

  return (
    <MenuPage
      title={tx("الإعدادات", "Settings")}
      subtitle={tx(
        "رابط المنيو، طريقة الطلب، ساعات العمل ومعلومات التواصل.",
        "The menu's address, how it takes orders, opening hours and contact details."
      )}
      actions={
        canManage && draft ? (
          <button
            type="button"
            className={PRIMARY}
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            {tx("حفظ الإعدادات", "Save settings")}
          </button>
        ) : null
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : !loaded.data || !draft ? (
        <Loading />
      ) : (
        <fieldset disabled={!canManage} className="flex min-w-0 flex-col gap-4">
          {problem ? (
            <p className="rounded-[12px] border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-[13px] font-semibold text-[#b42318]">
              {problem}
            </p>
          ) : null}

          <Section
            title={tx("الرابط والنشر", "Address and publishing")}
            hint={tx(
              "رابط المنيو هو ما تفتحه رموز QR. تغييره بعد الطباعة يعطّل الرموز المطبوعة.",
              "The menu's address is what the QR codes open. Changing it after printing breaks the printed codes."
            )}
          >
            <Field label={tx("رابط المنيو", "Menu address")}>
              <div
                className="flex h-11 items-center overflow-hidden rounded-[12px] border border-[#e1e7f0] bg-white focus-within:border-[#2563eb] focus-within:ring-2 focus-within:ring-[#2563eb]/15"
                dir="ltr"
              >
                <span className="flex h-full items-center bg-[#f7f9fc] px-3 text-[12.5px] text-[#6b7b96]">
                  {origin.replace(/^https?:\/\//, "")}
                  {ROUTES.publicMenu("")}
                </span>
                <input
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-[13px] text-[#0b1738] outline-none"
                  value={draft.slug}
                  onChange={(event) => set("slug", cleanSlug(event.target.value))}
                  placeholder="my-cafe"
                  aria-label={tx("رابط المنيو", "Menu address")}
                />
              </div>
            </Field>
            <SwitchRow
              checked={draft.published}
              onChange={(next) => set("published", next)}
              label={tx("المنيو منشور", "The menu is published")}
              hint={tx(
                "عند الإيقاف لا يفتح المنيو للعملاء، وتبقى بياناتك كما هي.",
                "When off, the menu doesn't open for customers; your data stays as it is."
              )}
            />
            {savedLink && loaded.data.published ? (
              <div className="flex flex-wrap items-center gap-2 rounded-[12px] bg-[#f3f6fb] px-3.5 py-2.5">
                <span className="min-w-0 flex-1 text-[12.5px] break-all text-[#0b1738]" dir="ltr">
                  {savedLink}
                </span>
                <button
                  type="button"
                  className={cn(SECONDARY, "h-9 px-3")}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(savedLink)
                      .then(() => toast.success(tx("تم نسخ الرابط", "Link copied")))
                  }
                >
                  <Copy className="size-4" />
                  {tx("نسخ", "Copy")}
                </button>
                <a
                  href={savedLink}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(SECONDARY, "h-9 px-3")}
                >
                  <ExternalLink className="size-4" />
                  {tx("فتح", "Open")}
                </a>
              </div>
            ) : null}
          </Section>

          <Section title={tx("طريقة الطلب", "How customers order")}>
            <div className="grid gap-2.5 md:grid-cols-3">
              {modes.map((mode) => {
                const active = draft.orderingMode === mode.value
                return (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => set("orderingMode", mode.value)}
                    className={cn(
                      "flex flex-col items-start gap-2 rounded-[14px] border p-4 text-start transition-colors",
                      active
                        ? "border-[#2563eb] bg-[#eef4ff]"
                        : "border-[#e1e7f0] hover:bg-[#f7f9fc]"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-10 items-center justify-center rounded-[12px]",
                        active ? "bg-[#2563eb] text-white" : "bg-[#f3f6fb] text-[#52607a]"
                      )}
                    >
                      {mode.icon}
                    </span>
                    <span
                      className={cn(
                        "text-[14px] font-extrabold",
                        active ? "text-[#1d4fd8]" : HEADING
                      )}
                    >
                      {mode.title}
                    </span>
                    <span className={cn("text-[12.5px] leading-5", MUTED)}>{mode.text}</span>
                  </button>
                )
              })}
            </div>

            {draft.orderingMode === "madar" ? (
              <>
                <div className="grid gap-2.5 md:grid-cols-2">
                  <SwitchRow
                    checked={draft.dineInEnabled}
                    onChange={(next) => set("dineInEnabled", next)}
                    label={tx("الطلب من الطاولة", "Ordering from the table")}
                    hint={tx(
                      "للعميل الذي مسح رمز طاولته.",
                      "For a customer who scanned their table's code."
                    )}
                  />
                  <SwitchRow
                    checked={draft.pickupEnabled}
                    onChange={(next) => set("pickupEnabled", next)}
                    label={tx("طلبات الاستلام", "Pickup orders")}
                    hint={tx(
                      "يكتب العميل اسمه وجواله ويستلم من الفرع.",
                      "The customer gives a name and mobile and collects at the branch."
                    )}
                  />
                  <SwitchRow
                    checked={draft.autoAccept}
                    onChange={(next) => set("autoAccept", next)}
                    label={tx("قبول الطلبات تلقائيًا", "Accept orders automatically")}
                    hint={tx(
                      "يبدأ الطلب «قيد التحضير» مباشرة دون انتظار قبول الموظف.",
                      "An order starts as being prepared, without waiting for the staff to accept."
                    )}
                  />
                  <SwitchRow
                    checked={draft.acceptingOrders}
                    onChange={(next) => set("acceptingOrders", next)}
                    label={tx("نستقبل الطلبات الآن", "Taking orders now")}
                    hint={tx(
                      "أوقفه عند انشغال المطبخ. يوجد المفتاح نفسه في لوحة الطلبات.",
                      "Switch off when the kitchen is too busy. The same switch is on the orders board."
                    )}
                  />
                </div>
                <Field
                  className="max-w-xs"
                  label={tx("مدة التحضير التقريبية (بالدقائق)", "Usual preparation time (minutes)")}
                  optional
                  hint={tx(
                    "تظهر للعميل أثناء انتظار طلبه.",
                    "Shown to the customer while they wait."
                  )}
                >
                  <input
                    className={FIELD}
                    inputMode="numeric"
                    dir="ltr"
                    value={draft.prepMinutes}
                    onChange={(event) =>
                      set("prepMinutes", event.target.value.replace(/\D/g, "").slice(0, 3))
                    }
                    placeholder="15"
                  />
                </Field>
                {loaded.data.invoicing ? (
                  <p className="rounded-[12px] bg-[#ecfdf5] px-3.5 py-2.5 text-[12.5px] leading-6 font-semibold text-[#047857]">
                    {tx(
                      "لديك نقطة البيع: من لوحة الطلبات تتحول أي طلبية إلى فاتورة ضريبية بضغطة.",
                      "You have the cashier: on the orders board, any order becomes a tax invoice in one press."
                    )}
                  </p>
                ) : null}
              </>
            ) : null}

            {draft.orderingMode === "whatsapp" ? (
              <Field
                className="max-w-sm"
                label={tx("رقم واتساب الذي تصله الطلبات", "The WhatsApp number orders are sent to")}
              >
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="tel"
                  value={draft.whatsapp ?? ""}
                  maxLength={32}
                  onChange={(event) => set("whatsapp", event.target.value)}
                  placeholder="05XXXXXXXX"
                />
              </Field>
            ) : null}

            <SwitchRow
              checked={draft.callWaiterEnabled}
              onChange={(next) => set("callWaiterEnabled", next)}
              label={tx("استدعاء النادل وطلب الحساب", "Call the waiter and ask for the bill")}
              hint={tx(
                "زر يظهر لمن مسح رمز طاولته، ويصل التنبيه إلى لوحة الطلبات.",
                "A button for whoever scanned a table's code; the call reaches the orders board."
              )}
            />
            <SwitchRow
              checked={draft.askTableCustomer}
              onChange={(next) => set("askTableCustomer", next)}
              label={tx(
                "اسم وجوال العميل في طلبات الطاولة (اختياري)",
                "Customer's name and mobile on table orders (optional)"
              )}
              hint={tx(
                "عند إرسال الطلب من الطاولة يظهر للعميل حقلا الاسم والجوال، وله أن يتركهما فارغين. من يكتبهما يُحفظ في عملائك. طلبات الاستلام تطلبهما دائمًا.",
                "When sending a table order the customer sees name and mobile fields and may leave them empty. Whoever fills them is saved in your customers. Pickup orders always ask."
              )}
            />
          </Section>

          <Section title={tx("اللغة والعرض", "Language and display")}>
            <div className="grid gap-2.5 md:grid-cols-2">
              <SwitchRow
                checked={draft.englishEnabled}
                onChange={(next) => set("englishEnabled", next)}
                label={tx("زر اللغة الإنجليزية", "English language button")}
                hint={tx(
                  "الصنف الذي لا اسم إنجليزي له يظهر بالعربية.",
                  "An item with no English name shows in Arabic."
                )}
              />
              <SwitchRow
                checked={draft.showCalories}
                onChange={(next) => set("showCalories", next)}
                label={tx("عرض السعرات الحرارية", "Show calories")}
                hint={tx("تظهر للأصناف التي أدخلت سعراتها.", "Shown for items you gave calories.")}
              />
            </div>
            {draft.englishEnabled ? (
              <Field
                className="max-w-xs"
                label={tx("اللغة عند فتح المنيو", "Language when the menu opens")}
              >
                <Choice
                  value={draft.defaultLanguage}
                  onChange={(next) => set("defaultLanguage", next === "en" ? "en" : "ar")}
                  options={[
                    { value: "ar", label: "العربية" },
                    { value: "en", label: "English" },
                  ]}
                />
              </Field>
            ) : null}
          </Section>

          <Section
            title={tx("ساعات العمل", "Opening hours")}
            hint={tx(
              "تظهر «مفتوح الآن» أو «مغلق الآن» أعلى المنيو، ويتوقف الطلب خارج ساعات العمل.",
              "The menu shows Open now or Closed now, and ordering stops outside the hours."
            )}
          >
            <SwitchRow
              checked={draft.hours !== null}
              onChange={(next) => set("hours", next ? DEFAULT_HOURS : null)}
              label={tx("تحديد ساعات العمل", "Set opening hours")}
              hint={tx(
                "عند الإيقاف لا تظهر الساعات والطلب متاح دائمًا.",
                "When off, no hours are shown and ordering is always available."
              )}
            />
            {draft.hours ? (
              <div className="overflow-hidden rounded-[14px] border border-[#eef2f8]">
                {draft.hours.map((entry) => (
                  <div
                    key={entry.day}
                    className="grid grid-cols-[5.5rem_auto_minmax(0,1fr)] items-center gap-3 border-b border-[#eef2f8] px-3.5 py-2.5 last:border-b-0"
                  >
                    <span className={cn("text-[13px] font-bold", HEADING)}>{days[entry.day]}</span>
                    <AppSwitch
                      checked={!entry.closed}
                      onCheckedChange={(next) => setDay(entry.day, { closed: !next })}
                      aria-label={days[entry.day]}
                    />
                    {entry.closed ? (
                      <span className={cn("text-[12.5px] font-semibold", MUTED)}>
                        {tx("مغلق", "Closed")}
                      </span>
                    ) : (
                      <div className="grid max-w-[22rem] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                        <TimeChoice
                          value={entry.open}
                          onChange={(next) => setDay(entry.day, { open: next })}
                          ariaLabel={tx("من", "From")}
                        />
                        <span className={cn("text-[12px]", MUTED)}>{tx("إلى", "to")}</span>
                        <TimeChoice
                          value={entry.close}
                          onChange={(next) => setDay(entry.day, { close: next })}
                          ariaLabel={tx("إلى", "To")}
                        />
                      </div>
                    )}
                  </div>
                ))}
                <div className="flex justify-end bg-[#fafbfd] px-3.5 py-2">
                  <button
                    type="button"
                    className="text-[12.5px] font-bold text-[#2563eb]"
                    onClick={() => {
                      const first = draft.hours?.[0]
                      if (first)
                        set(
                          "hours",
                          (draft.hours ?? []).map((entry) => ({ ...first, day: entry.day }))
                        )
                    }}
                  >
                    {tx("انسخ ساعات الأحد لكل الأيام", "Copy Sunday's hours to every day")}
                  </button>
                </div>
              </div>
            ) : null}
          </Section>

          <Section
            title={tx("معلومات التواصل", "Contact details")}
            hint={tx(
              "تظهر للعميل عند الضغط على «معلومات» أعلى المنيو.",
              "Shown to the customer under Info at the top of the menu."
            )}
          >
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={tx("رقم الهاتف", "Phone")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  inputMode="tel"
                  value={draft.phone ?? ""}
                  maxLength={32}
                  onChange={(event) => set("phone", event.target.value)}
                  placeholder="05XXXXXXXX"
                />
              </Field>
              {draft.orderingMode !== "whatsapp" ? (
                <Field label={tx("واتساب", "WhatsApp")} optional>
                  <input
                    className={FIELD}
                    dir="ltr"
                    inputMode="tel"
                    value={draft.whatsapp ?? ""}
                    maxLength={32}
                    onChange={(event) => set("whatsapp", event.target.value)}
                    placeholder="05XXXXXXXX"
                  />
                </Field>
              ) : null}
              <Field label={tx("العنوان", "Address")} optional>
                <input
                  className={FIELD}
                  value={draft.address ?? ""}
                  maxLength={200}
                  onChange={(event) => set("address", event.target.value)}
                  placeholder={tx(
                    "الرياض، حي الملقا، طريق أنس بن مالك",
                    "Riyadh, Al Malqa, Anas Ibn Malik Rd"
                  )}
                />
              </Field>
              <Field label={tx("رابط الموقع على الخريطة", "Map link")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  value={draft.mapUrl ?? ""}
                  maxLength={600}
                  onChange={(event) => set("mapUrl", event.target.value)}
                  placeholder="https://maps.app.goo.gl/..."
                />
              </Field>
              <Field label={tx("حساب إنستقرام", "Instagram")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  value={draft.instagram ?? ""}
                  maxLength={80}
                  onChange={(event) => set("instagram", event.target.value)}
                  placeholder="@mycafe"
                />
              </Field>
            </div>
          </Section>

          <Section
            title={tx("واي فاي الضيوف", "Guest Wi-Fi")}
            hint={tx(
              "يجده العميل في المنيو وينسخ الرمز بضغطة، بدل أن يسأل الموظف.",
              "Customers find it on the menu and copy the password in one press, instead of asking the staff."
            )}
          >
            <div className="grid gap-3 md:grid-cols-2">
              <Field label={tx("اسم الشبكة", "Network name")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  value={draft.wifiName ?? ""}
                  maxLength={60}
                  onChange={(event) => set("wifiName", event.target.value)}
                />
              </Field>
              <Field label={tx("كلمة المرور", "Password")} optional>
                <input
                  className={FIELD}
                  dir="ltr"
                  value={draft.wifiPassword ?? ""}
                  maxLength={60}
                  onChange={(event) => set("wifiPassword", event.target.value)}
                />
              </Field>
            </div>
          </Section>

          {canManage ? (
            <div className="flex justify-end">
              <button
                type="button"
                className={PRIMARY}
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {tx("حفظ الإعدادات", "Save settings")}
              </button>
            </div>
          ) : null}
        </fieldset>
      )}
    </MenuPage>
  )
}
