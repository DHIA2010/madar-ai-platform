"use client"

import { type ReactNode, useState } from "react"
import Link from "next/link"
import { useLocale } from "next-intl"
import { Bike, CarFront, Check, Loader2, Puzzle, Smartphone, WashingMachine } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppSwitch } from "@/components/app"

import { usePermissions } from "@/features/authentication"

import { type PluginId, pluginsService, usePlugins } from "./plugins"

import { type Locale, localeDirection } from "@/i18n/locales"

const PANEL =
  "rounded-[18px] border border-[#e4e9f2] bg-white shadow-[0_1px_3px_rgba(11,23,56,0.05)]"

// الإضافات: the sector plugins that complete the cashier, each switched on or off here.
// embedded: inside the Apps page's "الإضافات" section (no title row of its own).
// compact: small tiles (an icon, a name, a line and the switch), for the page of their own in a
// portal with no Apps page (Madar POS).
// hasPos: whether the organization has the cashier app (the plugins need it).
export function PluginsPage({
  embedded = false,
  compact = false,
  hasPos,
}: {
  embedded?: boolean
  compact?: boolean
  hasPos: boolean
}) {
  const locale = useLocale() as Locale
  const ar = locale === "ar"
  const tx = (arabic: string, english: string) => (ar ? arabic : english)
  const { can } = usePermissions()
  const plugins = usePlugins(hasPos)
  const canToggle = can("settings:edit")
  const [busy, setBusy] = useState<PluginId | null>(null)

  async function toggle(id: PluginId, enabled: boolean) {
    setBusy(id)
    try {
      await pluginsService.setEnabled(id, enabled)
      toast.success(
        enabled
          ? tx("فُعّلت الإضافة.", "Plugin switched on.")
          : tx("أُوقفت الإضافة. بياناتها محفوظة.", "Plugin switched off. Its data is kept.")
      )
    } catch {
      toast.error(tx("تعذر تغيير الإضافة.", "Couldn't change the plugin."))
    } finally {
      setBusy(null)
    }
  }

  const laundryOn = plugins?.find((plugin) => plugin.id === "laundry")?.enabled ?? false
  const repairOn = plugins?.find((plugin) => plugin.id === "repair")?.enabled ?? false
  const deliveryOn = plugins?.find((plugin) => plugin.id === "delivery")?.enabled ?? false
  const autopartsOn = plugins?.find((plugin) => plugin.id === "autoparts")?.enabled ?? false

  return (
    <div dir={localeDirection(locale)} className="flex flex-col gap-4 pb-10">
      {embedded ? (
        <p className="text-[13px] text-[#4c5d79]">
          {tx(
            "إضافات مجانية تكمّل نقطة البيع لنشاطك. فعّلها أو أوقفها في أي وقت، وتبقى بياناتها محفوظة.",
            "Free plugins that complete the cashier for your kind of business. Switch them on or off any time; their data is kept."
          )}
        </p>
      ) : (
        <header>
          <h1 className="flex items-center gap-2 text-[22px] leading-8 font-extrabold text-[#0b1738]">
            <Puzzle className="size-5 text-[#2563eb]" />
            {tx("الإضافات", "Plugins")}
          </h1>
          <p className="mt-0.5 text-[13px] text-[#6b7b96]">
            {tx(
              "إضافات مجانية تكمّل نقطة البيع لنشاطك. فعّلها أو أوقفها في أي وقت، وتبقى بياناتها محفوظة.",
              "Free plugins that complete the cashier for your kind of business. Switch them on or off any time; their data is kept."
            )}
          </p>
        </header>
      )}

      {!hasPos ? (
        <div className={cn(PANEL, "p-6 text-center")}>
          <p className="text-[14px] font-bold text-[#0b1738]">
            {tx("الإضافات تعمل مع نقطة البيع", "Plugins work with the cashier")}
          </p>
          <p className="mt-1 text-[13px] text-[#6b7b96]">
            {tx(
              "اشترك في تطبيق نقطة البيع لتستخدم الإضافات.",
              "Subscribe to the POS app to use plugins."
            )}
          </p>
          <Link
            href={compact ? ROUTES.accountBilling : ROUTES.marketplaceDetails("pos")}
            className="mt-4 inline-flex h-11 items-center rounded-[12px] bg-[#2563eb] px-5 text-[13.5px] font-bold text-white hover:bg-[#1d4ed8]"
          >
            {tx("نقطة البيع", "Point of sale")}
          </Link>
        </div>
      ) : plugins === null ? (
        <div className="flex justify-center py-16 text-[#6b7b96]">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : (
        <div
          className={cn(
            "grid",
            compact
              ? "gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
              : "gap-4 md:grid-cols-2 xl:grid-cols-3"
          )}
        >
          <PluginCard
            on={deliveryOn}
            disabled={!canToggle || busy === "delivery"}
            onToggle={(checked) => void toggle("delivery", checked)}
            icon={<Bike className="size-6" />}
            iconClassName="bg-[#ecfdf3] text-[#067647]"
            title={tx("التوصيل والطلب أونلاين", "Online orders & delivery")}
            description={tx(
              "رابط متجر تشاركونه مع عملائكم: يرون منتجاتكم والمتوفر منها ويطلبون للتوصيل أو الاستلام، ويصل الطلب للكاشير.",
              "A shop link you share with customers: they see your products and what is in stock, order for delivery or pickup, and the order reaches the cashier."
            )}
            features={[
              tx(
                "منتجات الكاشير وأسعارها ومخزون الفرع مباشرة، بلا إدخال مرتين",
                "The cashier's products, prices and branch stock, entered once"
              ),
              tx(
                "العميل يكتب اسمه وجواله ويُلتقط موقعه تلقائيًا",
                "The customer gives name and mobile; their location is picked by itself"
              ),
              tx(
                "لوحة طلبات بصوت تنبيه: قبول، تجهيز، خروج للتوصيل",
                "Orders board with a sound: accept, prepare, send out"
              ),
              tx(
                "الدفع عند التسليم يصدر فاتورة الكاشير ويخصم المخزون",
                "Payment at the door issues the cashier invoice and takes the stock"
              ),
            ]}
            href={ROUTES.delivery}
            openLabel={tx("افتح الطلبات", "Open orders")}
            compact={compact}
            tx={tx}
          />
          <PluginCard
            on={laundryOn}
            disabled={!canToggle || busy === "laundry"}
            onToggle={(checked) => void toggle("laundry", checked)}
            icon={<WashingMachine className="size-6" />}
            iconClassName="bg-[#eff6ff] text-[#2563eb]"
            title={tx("المغاسل", "Laundry")}
            description={tx(
              "طلبات المغسلة من الاستلام حتى التسليم، مربوطة بالكاشير والورديات والفواتير.",
              "Laundry orders from drop-off to collection, tied to the cashier, shifts and invoices."
            )}
            features={[
              tx(
                "طلبات بمراحل وموعد جاهزية وتنبيه بالمتأخر",
                "Staged orders, ready-by times, late alerts"
              ),
              tx(
                "قائمة أسعار بالقطعة والخدمة ورسوم الاستعجال",
                "Price per piece and service, urgent charge"
              ),
              tx("رسالة واتساب عند الجاهزية وتذكير لمن لم يستلم", "WhatsApp when ready, reminders"),
              tx(
                "ملصقات القطع، الصور، العربون، التوصيل والاشتراكات",
                "Piece tags, photos, deposits, delivery, plans"
              ),
            ]}
            href={ROUTES.laundry}
            openLabel={tx("افتح المغسلة", "Open laundry")}
            compact={compact}
            tx={tx}
          />
          <PluginCard
            on={repairOn}
            disabled={!canToggle || busy === "repair"}
            onToggle={(checked) => void toggle("repair", checked)}
            icon={<Smartphone className="size-6" />}
            iconClassName="bg-[#f5f3ff] text-[#6d28d9]"
            title={tx("صيانة الأجهزة", "Device repair")}
            description={tx(
              "استلام الأجهزة للصيانة وتتبع حالتها وتسليمها، مربوطة بالكاشير والمخزون والفواتير.",
              "Taking devices in for repair, tracking and handing them back, tied to the cashier, stock and invoices."
            )}
            features={[
              tx(
                "استلام الجهاز برقم تذكرة وإيصال، مع الملحقات وحالة الجهاز",
                "Intake with a ticket number and receipt, accessories and condition"
              ),
              tx(
                "مراحل من الفحص حتى التسليم، وموافقة العميل على السعر",
                "Stages from checking to pickup, and the customer's price approval"
              ),
              tx(
                "قطع الغيار من مخزونك على فاتورة الاستلام مع العربون",
                "Spare parts from your stock on the pickup invoice, with the deposit"
              ),
              tx(
                "ضمان على الإصلاح، رسائل واتساب، الفنيون والتقارير",
                "Repair warranty, WhatsApp messages, technicians and reports"
              ),
            ]}
            href={ROUTES.repair}
            openLabel={tx("افتح الصيانة", "Open repair")}
            compact={compact}
            tx={tx}
          />
          <PluginCard
            on={autopartsOn}
            disabled={!canToggle || busy === "autoparts"}
            onToggle={(checked) => void toggle("autoparts", checked)}
            icon={<CarFront className="size-6" />}
            iconClassName="bg-[#eff8ff] text-[#026aa2]"
            title={tx("قطع غيار السيارات", "Auto parts")}
            description={tx(
              "لمحلات قطع الغيار والزيوت: رقم القطعة والسيارات المناسبة على المنتج نفسه، والبحث في الكاشير برقم القطعة أو بالسيارة.",
              "For parts and oil shops: the part number and the cars it fits on the product itself, and cashier search by part number or by car."
            )}
            features={[
              tx(
                "رقم القطعة وأرقام بديلة، الماركة، أصلي أو تجاري، موقع الرف والضمان",
                "Part number and other numbers, brand, original or aftermarket, shelf and warranty"
              ),
              tx(
                "السيارات المناسبة لكل قطعة: الشركة والموديل وسنوات الصنع",
                "The cars each part fits: make, model and years"
              ),
              tx(
                "الكاشير يجد القطعة بأي رقم، أو يعرض قطع سيارة العميل فقط",
                "The cashier finds a part by any number, or shows only the customer's car's parts"
              ),
              tx(
                "سيارة العميل والعداد على الفاتورة، وتذكير تغيير الزيت على واتساب",
                "The customer's car and odometer on the invoice, and the oil change reminder on WhatsApp"
              ),
            ]}
            href={ROUTES.autoparts}
            openLabel={tx("افتح قطع الغيار", "Open auto parts")}
            compact={compact}
            tx={tx}
          />
        </div>
      )}
      {!canToggle && hasPos ? (
        <p className="text-[12px] text-[#6b7b96]">
          {tx(
            "تفعيل الإضافات لمن يملك صلاحية الإعدادات.",
            "Switching plugins needs the settings permission."
          )}
        </p>
      ) : null}
    </div>
  )
}

// One plugin: what it does, its switch, and a link into it once it is on.
function PluginCard({
  on,
  disabled,
  onToggle,
  icon,
  iconClassName,
  title,
  description,
  features,
  href,
  openLabel,
  compact,
  tx,
}: {
  compact: boolean
  on: boolean
  disabled: boolean
  onToggle: (checked: boolean) => void
  icon: ReactNode
  iconClassName: string
  title: string
  description: string
  features: string[]
  href: string
  openLabel: string
  tx: (arabic: string, english: string) => string
}) {
  if (compact) {
    return (
      <article
        className={cn(
          PANEL,
          "flex items-center gap-3 p-3.5 transition",
          on && "border-[#bfd3ff] bg-[#f7faff]"
        )}
      >
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5",
            iconClassName
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[14px] font-extrabold text-[#0b1738]">{title}</h2>
          <p className="line-clamp-2 text-[12px] leading-5 text-[#6b7b96]" title={description}>
            {description}
          </p>
          {on ? (
            <Link href={href} className="text-[12.5px] font-bold text-[#2563eb] hover:underline">
              {openLabel}
            </Link>
          ) : null}
        </div>
        <AppSwitch checked={on} disabled={disabled} onCheckedChange={onToggle} aria-label={title} />
      </article>
    )
  }
  return (
    <article className={cn(PANEL, "flex flex-col gap-3 p-5")}>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("flex size-12 items-center justify-center rounded-2xl", iconClassName)}>
          {icon}
        </span>
        <AppSwitch checked={on} disabled={disabled} onCheckedChange={onToggle} aria-label={title} />
      </div>
      <div>
        <h2 className="text-[16px] font-extrabold text-[#0b1738]">{title}</h2>
        <p className="mt-1 text-[12.5px] leading-6 text-[#6b7b96]">{description}</p>
      </div>
      <ul className="flex flex-col gap-1.5 text-[12.5px] text-[#0b1738]">
        {features.map((line) => (
          <li key={line} className="flex items-start gap-1.5">
            <Check className="mt-0.5 size-3.5 shrink-0 text-[#16a34a]" />
            {line}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#eef2f8] pt-3">
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-[11.5px] font-bold",
            on ? "bg-[#ecfdf5] text-[#047857]" : "bg-[#f1f5f9] text-[#64748b]"
          )}
        >
          {on ? tx("مفعّلة", "On") : tx("موقوفة", "Off")}
        </span>
        {on ? (
          <Link href={href} className="text-[13px] font-bold text-[#2563eb] hover:underline">
            {openLabel}
          </Link>
        ) : (
          <span className="text-[12px] text-[#6b7b96]">
            {tx("مجانية مع نقطة البيع", "Free with POS")}
          </span>
        )}
      </div>
    </article>
  )
}
