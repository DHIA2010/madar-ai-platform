"use client"

// «احجز مع مدار»: Madar's public directory of the businesses that take bookings through Madar
// Booking. A visitor picks a city or a kind of business, and each card opens that business's
// own booking page. Only businesses that asked to be listed and were approved by Madar show.

import { useEffect, useState } from "react"
import Link from "next/link"
import { CalendarCheck, Loader2, MapPin, Search } from "lucide-react"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { MarketingFooter } from "../components/marketing-footer"
import { MarketingHeader } from "../components/marketing-header"
import { MADAR_APP_URL } from "../marketing-constants"

import { getClientEnvironment } from "@/infrastructure/environment/app-environment"

interface Entry {
  slug: string
  name: string
  tagline: string | null
  logoUrl: string | null
  coverUrl: string | null
  accentColor: string | null
  city: string
  category: string
}

// The API's address for the list (not one of this site's own pages).
const DIRECTORY_PATH = ["", "v1", "public", "booking", "directory"].join(String.fromCharCode(47))

const CATEGORIES: Array<{ key: string; label: string }> = [
  { key: "", label: "الكل" },
  { key: "salon", label: "صالونات نسائية" },
  { key: "barber", label: "حلاقة رجالية" },
  { key: "clinic", label: "عيادات ومراكز" },
  { key: "spa", label: "سبا ومساج" },
  { key: "sports", label: "رياضة ولياقة" },
  { key: "other", label: "أخرى" },
]
const labelOf = (key: string) => CATEGORIES.find((one) => one.key === key)?.label ?? "أخرى"
const chip = (on: boolean) =>
  cn(
    "h-10 shrink-0 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition",
    on
      ? "border-[#6d28d9] bg-[#6d28d9] text-white"
      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
  )

export function ExplorePage() {
  const [city, setCity] = useState("")
  const [category, setCategory] = useState("")
  const [search, setSearch] = useState("")
  const [needle, setNeedle] = useState("")
  const [loaded, setLoaded] = useState<{ items: Entry[]; cities: string[] } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setNeedle(search.trim()), 350)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let current = true
    const target = new URL(DIRECTORY_PATH, getClientEnvironment().API_BASE_URL)
    if (city) target.searchParams.set("city", city)
    if (category) target.searchParams.set("category", category)
    if (needle) target.searchParams.set("q", needle)
    fetch(target)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("load"))))
      .then((body: { items: Entry[]; cities: string[] }) => {
        if (!current) return
        setLoaded(body)
        setFailed(false)
      })
      .catch(() => {
        if (current) setFailed(true)
      })
    return () => {
      current = false
    }
  }, [city, category, needle])

  const items = loaded?.items ?? []

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 text-slate-900">
      <MarketingHeader door="booking" />
      <main>
        <section className="bg-gradient-to-b from-[#f5f3ff] to-slate-50 px-4 pt-14 pb-8 text-center">
          <span className="mx-auto inline-flex items-center gap-2 rounded-full bg-white px-4 py-1.5 text-sm font-bold text-[#6d28d9] shadow-sm">
            <CalendarCheck className="size-4" />
            احجز مع مدار
          </span>
          <h1 className="mx-auto mt-4 max-w-3xl text-3xl leading-tight font-extrabold md:text-5xl">
            احجز موعدك في دقيقة
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-base leading-8 text-slate-600">
            صالونات وعيادات ومراكز تستقبل حجوزاتها عبر مدار. اختر مدينتك ونوع النشاط، واحجز من صفحة
            النشاط مباشرة.
          </p>
          <div className="relative mx-auto mt-6 max-w-xl">
            <Search className="pointer-events-none absolute start-4 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ابحث باسم النشاط"
              aria-label="ابحث باسم النشاط"
              className="h-13 w-full rounded-2xl border border-slate-200 bg-white ps-12 pe-4 text-base shadow-sm outline-none focus:border-[#6d28d9] focus:ring-2 focus:ring-[#6d28d9]/15"
            />
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-16">
          <div className="flex gap-2 overflow-x-auto pb-2" aria-label="نوع النشاط">
            {CATEGORIES.map((one) => (
              <button
                key={one.key || "all"}
                type="button"
                aria-pressed={category === one.key}
                className={chip(category === one.key)}
                onClick={() => setCategory(one.key)}
              >
                {one.label}
              </button>
            ))}
          </div>
          {(loaded?.cities.length ?? 0) > 0 ? (
            <div className="mt-2 flex gap-2 overflow-x-auto pb-2" aria-label="المدينة">
              {["", ...(loaded?.cities ?? [])].map((one) => (
                <button
                  key={one || "all"}
                  type="button"
                  aria-pressed={city === one}
                  className={chip(city === one)}
                  onClick={() => setCity(one)}
                >
                  {one || "كل المدن"}
                </button>
              ))}
            </div>
          ) : null}

          {failed ? (
            <p role="alert" className="py-16 text-center text-slate-600">
              تعذّر تحميل القائمة. حدّث الصفحة وحاول مرة أخرى.
            </p>
          ) : !loaded ? (
            <p className="flex items-center justify-center gap-2 py-16 text-slate-500">
              <Loader2 className="size-5 animate-spin" />
              جارٍ التحميل…
            </p>
          ) : items.length === 0 ? (
            <div className="mx-auto max-w-xl py-16 text-center">
              <p className="text-lg font-bold">لا توجد أنشطة هنا بعد</p>
              <p className="mt-2 leading-7 text-slate-600">
                جرّب مدينة أو نوعًا آخر. وإن كان لديك نشاط يعمل بالمواعيد، أضفه ليظهر لعملائك هنا.
              </p>
              <a
                href={`${MADAR_APP_URL}${ROUTES.bookingRegister}/`}
                className="mt-5 inline-flex h-12 items-center rounded-xl bg-[#6d28d9] px-6 font-bold text-white hover:bg-[#5b21b6]"
              >
                أضف نشاطك
              </a>
            </div>
          ) : (
            <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((entry) => (
                <li key={entry.slug}>
                  <Link
                    href={ROUTES.publicBookingPage(entry.slug)}
                    className="group flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                  >
                    <span
                      className="block h-28 bg-cover bg-center"
                      style={{
                        backgroundColor: entry.accentColor ?? "#6d28d9",
                        backgroundImage: entry.coverUrl ? `url(${entry.coverUrl})` : undefined,
                      }}
                    />
                    <span className="flex flex-1 flex-col gap-2 p-4">
                      <span className="flex items-center gap-3">
                        {entry.logoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a business's own picture, from its own storage
                          <img
                            src={entry.logoUrl}
                            alt=""
                            className="size-11 rounded-full border border-slate-200 object-cover"
                          />
                        ) : (
                          <span className="flex size-11 items-center justify-center rounded-full bg-slate-100 text-lg font-extrabold text-slate-600">
                            {entry.name.slice(0, 1)}
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="block truncate text-base font-extrabold">
                            {entry.name}
                          </span>
                          <span className="flex items-center gap-1 text-xs text-slate-500">
                            <MapPin className="size-3.5" />
                            {entry.city} · {labelOf(entry.category)}
                          </span>
                        </span>
                      </span>
                      {entry.tagline ? (
                        <span className="line-clamp-2 text-sm leading-6 text-slate-600">
                          {entry.tagline}
                        </span>
                      ) : null}
                      <span className="mt-auto inline-flex h-11 items-center justify-center rounded-xl bg-[#6d28d9] text-sm font-bold text-white group-hover:bg-[#5b21b6]">
                        احجز الآن
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <MarketingFooter door="booking" />
    </div>
  )
}
