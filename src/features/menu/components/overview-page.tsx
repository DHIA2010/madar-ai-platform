"use client"

// The menu at a glance: whether it is live and where, the steps left to get it there, and what
// customers did with it -- views, orders, what sold and what was looked at most.

import { useEffect, useState } from "react"
import Link from "next/link"
import {
  Check,
  ClipboardList,
  Copy,
  ExternalLink,
  Eye,
  Palette,
  QrCode,
  Settings2,
  Star,
  UtensilsCrossed,
  Wallet,
} from "lucide-react"
import QRCode from "qrcode"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { menuService } from "../services/menu.service"
import {
  CHIP,
  HEADING,
  LoadFailed,
  Loading,
  menuLink,
  MenuPage,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  useLoad,
  useTx,
} from "./shell"

export function MenuOverviewPage() {
  const { ar, tx, money, number } = useTx()
  const [days, setDays] = useState(14)
  const loaded = useLoad(() => menuService.overview(days), [days])
  const [code, setCode] = useState<{ link: string; picture: string } | null>(null)

  const data = loaded.data
  const slug = data?.setup.slug ?? null
  const live = Boolean(slug && data?.setup.published)
  const link = slug ? menuLink(slug) : null

  useEffect(() => {
    if (!link || !live) return
    let cancelled = false
    void QRCode.toDataURL(link, { margin: 1, width: 360 }).then((picture) => {
      if (!cancelled) setCode({ link, picture })
    })
    return () => {
      cancelled = true
    }
  }, [link, live])
  const qr = live && code?.link === link ? code.picture : null

  const steps = data
    ? [
        {
          done: data.setup.items > 0,
          title: tx("أضف الأقسام والأصناف", "Add your sections and items"),
          text:
            data.setup.items > 0
              ? tx(
                  `${data.setup.sections} قسم و${data.setup.items} صنف، ${data.setup.itemsWithPictures} منها بصورة.`,
                  `${data.setup.sections} sections and ${data.setup.items} items, ${data.setup.itemsWithPictures} with a picture.`
                )
              : tx(
                  "اكتبها هنا أو استوردها من منتجات الكاشير.",
                  "Type them in, or import them from your cashier products."
                ),
          href: ROUTES.menuItems,
          icon: UtensilsCrossed,
        },
        {
          done: data.setup.hasLook,
          title: tx("أضف شعارك وصورة الغلاف", "Add your logo and cover"),
          text: tx(
            "اختر لون نشاطك وشكل عرض الأصناف.",
            "Choose your colour and how items are shown."
          ),
          href: ROUTES.menuDesign,
          icon: Palette,
        },
        {
          done: Boolean(data.setup.slug) && data.setup.published,
          title: tx("اختر الرابط وانشر المنيو", "Choose the address and publish"),
          text: tx(
            "حدد طريقة الطلب وساعات العمل، ثم انشر.",
            "Set how customers order and your hours, then publish."
          ),
          href: ROUTES.menuSettings,
          icon: Settings2,
        },
        {
          done: data.setup.tables > 0,
          title: tx("اطبع رموز QR للطاولات", "Print the tables' QR codes"),
          text:
            data.setup.tables > 0
              ? tx(
                  `${data.setup.tables} طاولة جاهزة للطباعة.`,
                  `${data.setup.tables} tables ready to print.`
                )
              : tx(
                  "لكل طاولة رمزها، فيصلك الطلب باسم الطاولة.",
                  "Each table has its own code, so an order arrives under its name."
                ),
          href: ROUTES.menuTables,
          icon: QrCode,
        },
      ]
    : []
  const stepsLeft = steps.filter((step) => !step.done).length
  const peak = Math.max(
    1,
    ...(data?.series.map((entry) => Math.max(entry.views, entry.orders)) ?? [1])
  )
  const dayLabel = (day: string) =>
    new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`))

  const tiles = data
    ? [
        {
          icon: Eye,
          tone: "bg-[#eef4ff] text-[#1d4fd8]",
          label: tx("مرات فتح المنيو", "Menu opens"),
          value: number(data.views),
          note: tx(`${number(data.viewsToday)} اليوم`, `${number(data.viewsToday)} today`),
        },
        {
          icon: ClipboardList,
          tone: "bg-[#fff7ed] text-[#c2410c]",
          label: tx("الطلبات", "Orders"),
          value: number(data.orders),
          note: tx(`${number(data.ordersToday)} اليوم`, `${number(data.ordersToday)} today`),
        },
        {
          icon: Wallet,
          tone: "bg-[#ecfdf5] text-[#047857]",
          label: tx("قيمة الطلبات", "Orders value"),
          value: money(data.revenue),
          note:
            data.orders > 0
              ? tx(
                  `متوسط الطلب ${money(data.revenue / data.orders)}`,
                  `Average order ${money(data.revenue / data.orders)}`
                )
              : "—",
        },
        {
          icon: Star,
          tone: "bg-[#fffbeb] text-[#b45309]",
          label: tx("تقييم العملاء", "Customer rating"),
          value: data.rating === null ? "—" : `${data.rating} / 5`,
          note: tx(`${number(data.ratingsCount)} تقييم`, `${number(data.ratingsCount)} ratings`),
        },
      ]
    : []

  return (
    <MenuPage
      title={tx("المنيو الإلكتروني", "Electronic menu")}
      subtitle={tx(
        "منيو نشاطك على جوال العميل برمز QR.",
        "Your menu on the customer's phone, by QR code."
      )}
      actions={
        <>
          <Link href={ROUTES.menuOrders} className={SECONDARY}>
            <ClipboardList className="size-4" />
            {tx("لوحة الطلبات", "Orders board")}
          </Link>
          <Link href={ROUTES.menuItems} className={PRIMARY}>
            <UtensilsCrossed className="size-4" />
            {tx("تعديل المنيو", "Edit the menu")}
          </Link>
        </>
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {/* ---- Where the menu stands ---- */}
          {live && link ? (
            <section className={cn(PANEL, "flex flex-col items-center gap-4 p-4 sm:flex-row")}>
              {qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- a QR made on the spot
                <img src={qr} alt="" width={104} height={104} className="shrink-0 rounded-[12px]" />
              ) : (
                <span className="block size-[104px] shrink-0 rounded-[12px] bg-[#f3f6fb]" />
              )}
              <div className="min-w-0 flex-1 text-center sm:text-start">
                <p className="inline-flex items-center gap-1.5 rounded-full bg-[#ecfdf5] px-2.5 py-1 text-[12px] font-bold text-[#047857]">
                  <span className="size-1.5 rounded-full bg-[#10b981]" />
                  {tx("المنيو منشور", "The menu is live")}
                </p>
                <p className="mt-1.5 text-[13.5px] font-bold break-all text-[#0b1738]" dir="ltr">
                  {link}
                </p>
                <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
                  {data.setup.orderingMode === "madar"
                    ? tx("يستقبل الطلبات عبر مدار.", "Taking orders through Madar.")
                    : data.setup.orderingMode === "whatsapp"
                      ? tx("يستقبل الطلبات عبر واتساب.", "Taking orders over WhatsApp.")
                      : tx(
                          "للعرض فقط. يمكنك تفعيل الطلب من الإعدادات.",
                          "View only. You can switch ordering on in the settings."
                        )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className={SECONDARY}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(link)
                      .then(() => toast.success(tx("تم نسخ الرابط", "Link copied")))
                  }
                >
                  <Copy className="size-4" />
                  {tx("نسخ الرابط", "Copy link")}
                </button>
                <a href={link} target="_blank" rel="noreferrer" className={SECONDARY}>
                  <ExternalLink className="size-4" />
                  {tx("فتح المنيو", "Open the menu")}
                </a>
                <Link href={ROUTES.menuTables} className={SECONDARY}>
                  <QrCode className="size-4" />
                  {tx("رموز QR", "QR codes")}
                </Link>
              </div>
            </section>
          ) : null}

          {stepsLeft > 0 ? (
            <section className={cn(PANEL, "p-5")}>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className={cn("text-[16px] font-extrabold", HEADING)}>
                    {live
                      ? tx("أكمل تجهيز المنيو", "Finish setting up")
                      : tx("جهّز المنيو في أربع خطوات", "Get your menu ready in four steps")}
                  </h2>
                  <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
                    {tx(
                      `أنجزت ${steps.length - stepsLeft} من ${steps.length}.`,
                      `${steps.length - stepsLeft} of ${steps.length} done.`
                    )}
                  </p>
                </div>
                <div className="h-2 w-40 overflow-hidden rounded-full bg-[#eef2f8]">
                  <div
                    className="h-full rounded-full bg-[#2563eb] transition-all"
                    style={{ width: `${((steps.length - stepsLeft) / steps.length) * 100}%` }}
                  />
                </div>
              </div>
              <div className="mt-4 grid gap-2.5 md:grid-cols-2">
                {steps.map((step, index) => (
                  <Link
                    key={step.href}
                    href={step.href}
                    className={cn(
                      "flex items-center gap-3 rounded-[14px] border p-3.5 transition-colors",
                      step.done
                        ? "border-[#d1fadf] bg-[#f6fef9]"
                        : "border-[#e1e7f0] hover:border-[#2563eb] hover:bg-[#f7faff]"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-10 shrink-0 items-center justify-center rounded-full text-[14px] font-black",
                        step.done ? "bg-[#12b76a] text-white" : "bg-[#eef4ff] text-[#1d4fd8]"
                      )}
                    >
                      {step.done ? <Check className="size-5" strokeWidth={3} /> : index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-[13.5px] font-bold", HEADING)}>
                        {step.title}
                      </span>
                      <span className={cn("block text-[12px] leading-5", MUTED)}>{step.text}</span>
                    </span>
                    <step.icon
                      className={cn(
                        "size-5 shrink-0",
                        step.done ? "text-[#12b76a]" : "text-[#a3b0c6]"
                      )}
                    />
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {/* ---- What customers did ---- */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={cn("text-[15px] font-extrabold", HEADING)}>
              {tx("أداء المنيو", "How the menu is doing")}
            </h2>
            <div className="flex gap-2">
              {[7, 14, 30].map((value) => (
                <button
                  key={value}
                  type="button"
                  className={cn(CHIP(days === value), "h-9 px-3.5 text-[12.5px]")}
                  onClick={() => setDays(value)}
                >
                  {tx(`آخر ${value} يومًا`, `Last ${value} days`)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {tiles.map((tile) => (
              <div key={tile.label} className={cn(PANEL, "p-4")}>
                <span
                  className={cn(
                    "flex size-10 items-center justify-center rounded-[12px]",
                    tile.tone
                  )}
                >
                  <tile.icon className="size-5" />
                </span>
                <p className={cn("mt-3 text-[12.5px] font-semibold", MUTED)}>{tile.label}</p>
                <p className={cn("mt-0.5 text-[24px] leading-8 font-black", HEADING)}>
                  {tile.value}
                </p>
                <p className={cn("text-[12px]", MUTED)}>{tile.note}</p>
              </div>
            ))}
          </div>

          <section className={cn(PANEL, "p-5")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={cn("text-[14px] font-extrabold", HEADING)}>
                {tx("يومًا بيوم", "Day by day")}
              </h3>
              <div className={cn("flex items-center gap-4 text-[12px] font-semibold", MUTED)}>
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-[3px] bg-[#93b4fd]" />
                  {tx("فتح المنيو", "Opens")}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-[3px] bg-[#ea580c]" />
                  {tx("طلبات", "Orders")}
                </span>
              </div>
            </div>
            <div className="mt-4 flex h-40 items-end gap-1" dir="ltr">
              {data.series.map((entry) => (
                <div
                  key={entry.day}
                  className="group relative flex h-full flex-1 items-end justify-center gap-[2px]"
                  title={`${dayLabel(entry.day)} · ${entry.views} / ${entry.orders}`}
                >
                  <span
                    className="w-full max-w-4 rounded-t-[4px] bg-[#93b4fd] transition-all group-hover:bg-[#2563eb]"
                    style={{
                      height: `${Math.max(entry.views > 0 ? 4 : 1, (entry.views / peak) * 100)}%`,
                    }}
                  />
                  <span
                    className="w-full max-w-4 rounded-t-[4px] bg-[#ea580c]"
                    style={{
                      height: `${Math.max(entry.orders > 0 ? 4 : 1, (entry.orders / peak) * 100)}%`,
                    }}
                  />
                </div>
              ))}
            </div>
            <div className={cn("mt-2 flex justify-between text-[11px]", MUTED)} dir="ltr">
              <span>{dayLabel(data.series[0].day)}</span>
              <span>{dayLabel(data.series[data.series.length - 1].day)}</span>
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className={cn(PANEL, "p-5")}>
              <h3 className={cn("text-[14px] font-extrabold", HEADING)}>
                {tx("الأكثر طلبًا", "Most ordered")}
              </h3>
              {data.topSold.length === 0 ? (
                <p className={cn("py-8 text-center text-[13px]", MUTED)}>
                  {tx(
                    "تظهر هنا أكثر الأصناف طلبًا بعد أول الطلبات.",
                    "Your most ordered items show here after the first orders."
                  )}
                </p>
              ) : (
                <ol className="mt-3 flex flex-col">
                  {data.topSold.map((entry, index) => (
                    <li
                      key={entry.name}
                      className="flex items-center gap-3 border-b border-[#eef2f8] py-2.5 last:border-b-0"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#fff7ed] text-[12px] font-black text-[#c2410c]">
                        {index + 1}
                      </span>
                      <span
                        className={cn("min-w-0 flex-1 truncate text-[13.5px] font-bold", HEADING)}
                      >
                        {entry.name}
                      </span>
                      <span className={cn("text-[12.5px]", MUTED)}>
                        {tx(`${number(entry.quantity)} مرة`, `${number(entry.quantity)}×`)}
                      </span>
                      <span className={cn("w-24 text-end text-[13px] font-bold", HEADING)}>
                        {money(entry.revenue)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className={cn(PANEL, "p-5")}>
              <h3 className={cn("text-[14px] font-extrabold", HEADING)}>
                {tx("الأكثر مشاهدة", "Most viewed")}
              </h3>
              {data.topViewed.length === 0 ? (
                <p className={cn("py-8 text-center text-[13px]", MUTED)}>
                  {tx(
                    "تظهر هنا الأصناف التي يفتحها العملاء أكثر.",
                    "The items customers open most show here."
                  )}
                </p>
              ) : (
                <ol className="mt-3 flex flex-col">
                  {data.topViewed.map((entry, index) => (
                    <li
                      key={entry.name}
                      className="flex items-center gap-3 border-b border-[#eef2f8] py-2.5 last:border-b-0"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#eef4ff] text-[12px] font-black text-[#1d4fd8]">
                        {index + 1}
                      </span>
                      <span
                        className={cn("min-w-0 flex-1 truncate text-[13.5px] font-bold", HEADING)}
                      >
                        {entry.name}
                      </span>
                      <span className={cn("flex items-center gap-1 text-[12.5px]", MUTED)}>
                        <Eye className="size-3.5" />
                        {number(entry.views)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </>
      )}
    </MenuPage>
  )
}
