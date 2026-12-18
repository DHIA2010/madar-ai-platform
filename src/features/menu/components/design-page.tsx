"use client"

// How the menu looks on the customer's phone: logo, cover, name, colour, light or dark, list or
// grid, and a line across the top. A phone beside the form shows the change as it is made.

import { useEffect, useMemo, useState } from "react"
import {
  Check,
  ExternalLink,
  Globe,
  Info,
  LayoutGrid,
  List,
  Moon,
  Plus,
  Sun,
  UtensilsCrossed,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { menuService } from "../services/menu.service"
import type { MenuItem, MenuSettings, MenuSettingsPatch } from "../types/menu.types"
import {
  errorText,
  FIELD,
  Field,
  HEADING,
  ImageField,
  LoadFailed,
  Loading,
  menuLink,
  MenuPage,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  useLoad,
  useMenuAccess,
  useTx,
} from "./shell"

const COLORS = [
  "#c2410c",
  "#b91c1c",
  "#be185d",
  "#7c3aed",
  "#1d4ed8",
  "#0e7490",
  "#047857",
  "#4d7c0f",
  "#a16207",
  "#78350f",
  "#1f2937",
  "#0b1738",
]

type Look = Pick<
  MenuSettings,
  | "displayName"
  | "displayNameEn"
  | "tagline"
  | "taglineEn"
  | "logoUrl"
  | "coverUrl"
  | "accentColor"
  | "theme"
  | "layout"
  | "notice"
  | "noticeEn"
>

const lookOf = (settings: MenuSettings): Look => ({
  displayName: settings.displayName,
  displayNameEn: settings.displayNameEn,
  tagline: settings.tagline,
  taglineEn: settings.taglineEn,
  logoUrl: settings.logoUrl,
  coverUrl: settings.coverUrl,
  accentColor: settings.accentColor,
  theme: settings.theme,
  layout: settings.layout,
  notice: settings.notice,
  noticeEn: settings.noticeEn,
})

function readableOn(hex: string) {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "c2410c"
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(value.slice(start, start + 2), 16))
  return (red * 299 + green * 587 + blue * 114) / 1000 > 165 ? "#111827" : "#ffffff"
}

export function MenuDesignPage() {
  const { ar, tx, money } = useTx()
  const { canManage } = useMenuAccess()
  const loaded = useLoad(() => menuService.settings())
  const menu = useLoad(() => menuService.menu())
  const [look, setLook] = useState<Look | null>(null)
  const [saving, setSaving] = useState(false)
  const [hex, setHex] = useState("")

  useEffect(() => {
    if (loaded.data) {
      setLook(lookOf(loaded.data))
      setHex(loaded.data.accentColor)
    }
  }, [loaded.data])

  const dirty = useMemo(
    () =>
      Boolean(look && loaded.data && JSON.stringify(look) !== JSON.stringify(lookOf(loaded.data))),
    [look, loaded.data]
  )
  const set = <K extends keyof Look>(key: K, value: Look[K]) =>
    setLook((current) => (current ? { ...current, [key]: value } : current))

  const save = async () => {
    if (!look) return
    setSaving(true)
    try {
      const patch: MenuSettingsPatch = {
        ...look,
        displayName: look.displayName?.trim() || null,
        displayNameEn: look.displayNameEn?.trim() || null,
        tagline: look.tagline?.trim() || null,
        taglineEn: look.taglineEn?.trim() || null,
        notice: look.notice?.trim() || null,
        noticeEn: look.noticeEn?.trim() || null,
      }
      loaded.setData(await menuService.updateSettings(patch))
      toast.success(tx("تم حفظ المظهر", "Design saved"))
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  const sample: MenuItem[] = (menu.data ?? []).flatMap((section) => section.items).slice(0, 4)

  return (
    <MenuPage
      title={tx("المظهر", "Design")}
      subtitle={tx(
        "شكل المنيو على جوال العميل: شعارك وألوانك.",
        "How the menu looks on the customer's phone: your logo and colours."
      )}
      actions={
        loaded.data ? (
          <>
            {loaded.data.slug && loaded.data.published ? (
              <a
                href={menuLink(loaded.data.slug)}
                target="_blank"
                rel="noreferrer"
                className={SECONDARY}
              >
                <ExternalLink className="size-4" />
                {tx("فتح المنيو", "Open the menu")}
              </a>
            ) : null}
            {canManage ? (
              <button
                type="button"
                className={PRIMARY}
                disabled={!dirty || saving}
                onClick={() => void save()}
              >
                {tx("حفظ المظهر", "Save design")}
              </button>
            ) : null}
          </>
        ) : null
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : !loaded.data || !look ? (
        <Loading />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-4">
            <section className={cn(PANEL, "p-5")}>
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("الهوية", "Identity")}
              </h2>
              <div className="mt-4 flex flex-col gap-4 sm:flex-row">
                <div className="shrink-0">
                  <span className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]">
                    {tx("الشعار", "Logo")}
                  </span>
                  <ImageField
                    shape="square"
                    value={look.logoUrl}
                    onChange={(next) => set("logoUrl", next)}
                    label={tx("اختر الشعار", "Choose the logo")}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]">
                    {tx("صورة الغلاف", "Cover picture")}
                  </span>
                  <ImageField
                    value={look.coverUrl}
                    onChange={(next) => set("coverUrl", next)}
                    label={tx(
                      "اختر صورة عريضة لمكانك أو لأشهر أطباقك",
                      "Choose a wide picture of your place or your best dish"
                    )}
                  />
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field
                  label={tx("الاسم في المنيو", "Name on the menu")}
                  hint={tx(
                    `يُستخدم اسم المنشأة «${loaded.data.organizationName}» إن تُرك فارغًا.`,
                    `"${loaded.data.organizationName}" is used when left empty.`
                  )}
                >
                  <input
                    className={FIELD}
                    value={look.displayName ?? ""}
                    maxLength={80}
                    onChange={(event) => set("displayName", event.target.value)}
                    placeholder={loaded.data.organizationName}
                  />
                </Field>
                <Field label={tx("الاسم بالإنجليزية", "Name in English")} optional>
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={look.displayNameEn ?? ""}
                    maxLength={80}
                    onChange={(event) => set("displayNameEn", event.target.value)}
                  />
                </Field>
                <Field label={tx("سطر تعريفي", "Tagline")} optional>
                  <input
                    className={FIELD}
                    value={look.tagline ?? ""}
                    maxLength={140}
                    onChange={(event) => set("tagline", event.target.value)}
                    placeholder={tx(
                      "قهوة مختصة ومخبوزات طازجة",
                      "Specialty coffee and fresh bakes"
                    )}
                  />
                </Field>
                <Field label={tx("السطر بالإنجليزية", "Tagline in English")} optional>
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={look.taglineEn ?? ""}
                    maxLength={140}
                    onChange={(event) => set("taglineEn", event.target.value)}
                  />
                </Field>
              </div>
            </section>

            <section className={cn(PANEL, "p-5")}>
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("الألوان والشكل", "Colours and layout")}
              </h2>
              <p className={cn("mt-4 mb-2 text-[12.5px] font-semibold text-[#344054]")}>
                {tx("لون نشاطك", "Your colour")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => {
                      set("accentColor", color)
                      setHex(color)
                    }}
                    className={cn(
                      "flex size-10 items-center justify-center rounded-full ring-offset-2 transition",
                      look.accentColor === color && "ring-2 ring-[#0b1738]"
                    )}
                    style={{ background: color }}
                  >
                    {look.accentColor === color ? (
                      <Check className="size-4 text-white" strokeWidth={3} />
                    ) : null}
                  </button>
                ))}
                <input
                  className={cn(FIELD, "h-10 w-28")}
                  dir="ltr"
                  value={hex}
                  maxLength={7}
                  onChange={(event) => {
                    const next = event.target.value.trim()
                    setHex(next)
                    if (/^#[0-9a-fA-F]{6}$/.test(next)) set("accentColor", next.toLowerCase())
                  }}
                  placeholder="#c2410c"
                  aria-label={tx("رمز اللون", "Colour code")}
                />
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-[12.5px] font-semibold text-[#344054]">
                    {tx("الخلفية", "Background")}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["light", Sun, tx("فاتح", "Light")],
                        ["dark", Moon, tx("داكن", "Dark")],
                      ] as const
                    ).map(([value, Icon, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => set("theme", value)}
                        className={cn(
                          "flex h-11 items-center justify-center gap-2 rounded-[12px] border text-[13px] font-bold transition-colors",
                          look.theme === value
                            ? "border-[#2563eb] bg-[#eef4ff] text-[#1d4fd8]"
                            : "border-[#e1e7f0] text-[#0b1738]"
                        )}
                      >
                        <Icon className="size-4" />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-[12.5px] font-semibold text-[#344054]">
                    {tx("عرض الأصناف", "Items shown as")}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["list", List, tx("قائمة", "List")],
                        ["grid", LayoutGrid, tx("شبكة صور", "Picture grid")],
                      ] as const
                    ).map(([value, Icon, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => set("layout", value)}
                        className={cn(
                          "flex h-11 items-center justify-center gap-2 rounded-[12px] border text-[13px] font-bold transition-colors",
                          look.layout === value
                            ? "border-[#2563eb] bg-[#eef4ff] text-[#1d4fd8]"
                            : "border-[#e1e7f0] text-[#0b1738]"
                        )}
                      >
                        <Icon className="size-4" />
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className={cn("mt-1.5 text-[11.5px] leading-5", MUTED)}>
                    {tx(
                      "الشبكة تناسب المنيو المصوّر بالكامل.",
                      "The grid suits a menu with a picture for every item."
                    )}
                  </p>
                </div>
              </div>
            </section>

            <section className={cn(PANEL, "p-5")}>
              <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("شريط الإعلان", "Notice line")}
              </h2>
              <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
                {tx(
                  "سطر يظهر أعلى المنيو: عرض اليوم، صنف جديد، تنبيه.",
                  "A line at the top of the menu: today's offer, a new item, a notice."
                )}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label={tx("النص", "Text")} optional>
                  <input
                    className={FIELD}
                    value={look.notice ?? ""}
                    maxLength={160}
                    onChange={(event) => set("notice", event.target.value)}
                    placeholder={tx("خصم 20% على الحلويات اليوم", "20% off desserts today")}
                  />
                </Field>
                <Field label={tx("النص بالإنجليزية", "Text in English")} optional>
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={look.noticeEn ?? ""}
                    maxLength={160}
                    onChange={(event) => set("noticeEn", event.target.value)}
                  />
                </Field>
              </div>
            </section>
          </div>

          {/* ---- The phone ---- */}
          <aside className="xl:sticky xl:top-4">
            <p className={cn("mb-2 text-center text-[12.5px] font-semibold", MUTED)}>
              {tx("معاينة مباشرة", "Live preview")}
            </p>
            <PhonePreview
              look={look}
              name={look.displayName?.trim() || loaded.data.organizationName}
              english={loaded.data.englishEnabled}
              items={sample}
              money={money}
              tx={tx}
            />
          </aside>
        </div>
      )}
    </MenuPage>
  )
}

// A small phone showing the top of the menu with the look being edited. A likeness of the real
// page, not the page itself: enough to judge the colour, the cover and the layout.
function PhonePreview({
  look,
  name,
  english,
  items,
  money,
  tx,
}: {
  look: Look
  name: string
  english: boolean
  items: MenuItem[]
  money: (value: number) => string
  tx: (arabic: string, english: string) => string
}) {
  const dark = look.theme === "dark"
  const accent = look.accentColor
  const onAccent = readableOn(accent)
  const colors = {
    bg: dark ? "#0e0f12" : "#f7f5f1",
    card: dark ? "#191b20" : "#ffffff",
    soft: dark ? "#24272e" : "#f3f1ec",
    text: dark ? "#f4f4f5" : "#1a1814",
    muted: dark ? "#a1a1aa" : "#7a7468",
    line: dark ? "#2e323a" : "#e9e5dd",
  }
  const shown =
    items.length > 0
      ? items.map((item) => ({
          id: item.id,
          name: item.name,
          text: item.description,
          price: item.price,
          image: item.imageUrl,
        }))
      : [
          {
            id: "1",
            name: tx("لاتيه", "Latte"),
            text: tx("إسبريسو مع حليب مبخر", "Espresso with steamed milk"),
            price: 18,
            image: null,
          },
          {
            id: "2",
            name: tx("كرواسون زبدة", "Butter croissant"),
            text: tx("مخبوز طازج كل صباح", "Baked fresh every morning"),
            price: 12,
            image: null,
          },
          {
            id: "3",
            name: tx("تشيز كيك", "Cheesecake"),
            text: tx("بصوص التوت", "With berry sauce"),
            price: 24,
            image: null,
          },
        ]
  const pill =
    "flex h-6 items-center gap-1 rounded-full bg-black/45 px-2 text-[9px] font-bold text-white"

  return (
    <div className="mx-auto w-[300px] rounded-[42px] border-[9px] border-[#0b1738] bg-[#0b1738] shadow-[0_30px_60px_-25px_rgba(11,23,56,0.55)]">
      <div
        className="h-[560px] overflow-hidden rounded-[32px]"
        style={{ background: colors.bg, color: colors.text }}
      >
        <div
          className="relative h-[104px]"
          style={{ background: `linear-gradient(135deg, ${accent}, ${accent}cc)` }}
        >
          {look.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
            <img src={look.coverUrl} alt="" className="size-full object-cover" />
          ) : (
            <UtensilsCrossed
              className="absolute -end-3 -bottom-4 size-24 opacity-15"
              style={{ color: onAccent }}
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-black/20" />
          <div className="absolute inset-x-2.5 top-2.5 flex justify-between">
            <span className={pill}>
              <Info className="size-3" />
              {tx("معلومات", "Info")}
            </span>
            {english ? (
              <span className={pill}>
                <Globe className="size-3" />
                English
              </span>
            ) : null}
          </div>
        </div>
        <div className="relative -mt-6 px-3">
          <div className="rounded-[16px] p-3 shadow-lg" style={{ background: colors.card }}>
            <div className="flex items-start gap-2.5">
              <div
                className="-mt-7 flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-[14px] border-[3px] shadow"
                style={{ background: colors.soft, borderColor: colors.card }}
              >
                {look.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the business's own logo
                  <img src={look.logoUrl} alt="" className="size-full object-cover" />
                ) : (
                  <span className="text-[18px] font-black" style={{ color: accent }}>
                    {name.trim().charAt(0)}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-black">{name}</p>
                {look.tagline ? (
                  <p className="truncate text-[9.5px]" style={{ color: colors.muted }}>
                    {look.tagline}
                  </p>
                ) : null}
              </div>
            </div>
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[8.5px] font-bold text-emerald-600">
              <span className="size-1 rounded-full bg-emerald-500" />
              {tx("مفتوح الآن", "Open now")}
            </span>
          </div>
        </div>
        {look.notice ? (
          <p
            className="mx-3 mt-2 truncate rounded-[10px] px-2.5 py-1.5 text-[9.5px] font-bold"
            style={{ background: `${accent}18`, color: dark ? "#fff" : accent }}
          >
            {look.notice}
          </p>
        ) : null}
        <div className="mt-2.5 flex gap-1.5 px-3">
          <span
            className="rounded-full px-3 py-1.5 text-[9.5px] font-bold"
            style={{ background: accent, color: onAccent }}
          >
            {tx("الأكثر طلبًا", "Popular")}
          </span>
          {[tx("المشروبات", "Drinks"), tx("الحلويات", "Desserts")].map((label) => (
            <span
              key={label}
              className="rounded-full px-3 py-1.5 text-[9.5px] font-bold"
              style={{ background: colors.card, boxShadow: `inset 0 0 0 1px ${colors.line}` }}
            >
              {label}
            </span>
          ))}
        </div>
        <div
          className={cn(
            "mt-2.5 px-3",
            look.layout === "grid" ? "grid grid-cols-2 gap-2" : "flex flex-col gap-2"
          )}
        >
          {shown.slice(0, look.layout === "grid" ? 4 : 3).map((item) =>
            look.layout === "grid" ? (
              <div
                key={item.id}
                className="overflow-hidden rounded-[14px]"
                style={{ background: colors.card, boxShadow: `inset 0 0 0 1px ${colors.line}` }}
              >
                <div
                  className="flex aspect-[4/3] items-center justify-center"
                  style={{ background: colors.soft }}
                >
                  {item.image ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
                    <img src={item.image} alt="" className="size-full object-cover" />
                  ) : (
                    <UtensilsCrossed className="size-5 opacity-30" />
                  )}
                </div>
                <div className="p-2">
                  <p className="truncate text-[10px] font-extrabold">{item.name}</p>
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-[10px] font-black">{money(item.price)}</span>
                    <span
                      className="flex size-5 items-center justify-center rounded-full"
                      style={{ background: accent, color: onAccent }}
                    >
                      <Plus className="size-3" />
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div
                key={item.id}
                className="flex items-center gap-2 rounded-[14px] p-2"
                style={{ background: colors.card, boxShadow: `inset 0 0 0 1px ${colors.line}` }}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[10.5px] font-extrabold">{item.name}</p>
                  {item.text ? (
                    <p className="truncate text-[8.5px]" style={{ color: colors.muted }}>
                      {item.text}
                    </p>
                  ) : null}
                  <p className="mt-1 text-[10px] font-black">{money(item.price)}</p>
                </div>
                <div
                  className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[12px]"
                  style={{ background: colors.soft }}
                >
                  {item.image ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
                    <img src={item.image} alt="" className="size-full object-cover" />
                  ) : (
                    <UtensilsCrossed className="size-4 opacity-30" />
                  )}
                  <span
                    className="absolute end-1 bottom-1 flex size-5 items-center justify-center rounded-full"
                    style={{ background: accent, color: onAccent }}
                  >
                    <Plus className="size-3" />
                  </span>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
