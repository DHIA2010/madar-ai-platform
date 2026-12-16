import { RefreshCw, Smartphone, Store } from "lucide-react"

// The top of the "مخزون واحد" ad's form page (contact-sales/?lp=unified-stock): the shop and the
// online store side by side, a sale at the cashier taking the count from 23 to 22 on both, and the
// sync turning between them. CSS only -- nothing to download -- and still for anyone who asked
// their phone for less motion.

const STYLES = `
@keyframes us-roll { 0%, 30% { transform: translateY(0) } 42%, 88% { transform: translateY(-50%) } 100% { transform: translateY(0) } }
@keyframes us-roll-late { 0%, 40% { transform: translateY(0) } 52%, 88% { transform: translateY(-50%) } 100% { transform: translateY(0) } }
@keyframes us-tag { 0%, 28% { opacity: 0; transform: translateY(4px) } 34%, 86% { opacity: 1; transform: none } 94%, 100% { opacity: 0 } }
@keyframes us-tag-late { 0%, 40% { opacity: 0; transform: translateY(4px) } 46%, 86% { opacity: 1; transform: none } 94%, 100% { opacity: 0 } }
@keyframes us-flow { 0% { transform: translateX(14px); opacity: 0 } 30%, 70% { opacity: 1 } 100% { transform: translateX(-14px); opacity: 0 } }
@keyframes us-rise { from { opacity: 0; transform: translateY(10px) } to { opacity: 1; transform: none } }
.us-roll { animation: us-roll 4s ease-in-out infinite }
.us-roll-late { animation: us-roll-late 4s ease-in-out infinite }
.us-tag { animation: us-tag 4s ease-in-out infinite }
.us-tag-late { animation: us-tag-late 4s ease-in-out infinite }
.us-flow { animation: us-flow 1.6s linear infinite }
.us-rise { animation: us-rise .6s ease-out both }
@media (prefers-reduced-motion: reduce) {
  .us-roll, .us-roll-late, .us-tag, .us-tag-late, .us-flow, .us-rise, .us-spin, .us-ping { animation: none !important }
  .us-tag, .us-tag-late { opacity: 1 }
}
`

function MiniCard({
  title,
  icon,
  tone,
  note,
  late,
}: {
  title: string
  icon: React.ReactNode
  tone: "shop" | "store"
  note: string
  late?: boolean
}) {
  const shop = tone === "shop"
  return (
    <div className="overflow-hidden rounded-[18px] bg-white text-[#0b1738] shadow-[0_16px_40px_rgba(3,10,40,0.45)]">
      <div
        className={
          shop
            ? "flex items-center justify-center gap-1.5 bg-[#eef4ff] py-2 text-[#1d4ed8]"
            : "flex items-center justify-center gap-1.5 bg-[#ecfdf8] py-2 text-[#0f766e]"
        }
      >
        {icon}
        <span className="text-[15px] font-black">{title}</span>
      </div>
      <div className="px-2.5 pt-2 pb-2.5 text-center">
        <p className="text-[12px] font-bold text-slate-500">عطر عود · المتوفر</p>
        <p className="relative mx-auto h-9 overflow-hidden text-[30px] leading-9 font-black">
          <span className={`block ${late ? "us-roll-late" : "us-roll"}`}>
            <span className="block">23</span>
            <span className="block">22</span>
          </span>
        </p>
        <p
          className={`mt-1 rounded-full px-2 py-1 text-[11.5px] leading-tight font-bold ${
            shop ? "bg-[#fee2e2] text-[#b91c1c]" : "bg-[#dcfce7] text-[#15803d]"
          } ${late ? "us-tag-late" : "us-tag"}`}
        >
          {note}
        </p>
      </div>
    </div>
  )
}

export function UnifiedStockHero() {
  return (
    <div className="us-rise mt-5 text-center text-white">
      <style>{STYLES}</style>
      <h1 className="text-[34px] leading-tight font-black sm:text-[42px]">
        مخزون <span className="text-[#5eead4]">واحد</span>
      </h1>
      <p className="mt-1 text-[18px] font-extrabold text-[#c7d5ff] sm:text-[20px]">
        لمحلك ومتجرك الإلكتروني
      </p>

      <div className="mx-auto mt-5 grid max-w-[420px] grid-cols-[1fr_auto_1fr] items-center gap-2">
        <MiniCard
          title="المحل"
          tone="shop"
          icon={<Store className="size-4" />}
          note="بعت حبة من الكاشير"
        />
        <div className="relative flex flex-col items-center gap-1.5">
          <span className="us-ping absolute size-14 animate-ping rounded-full bg-[#5eead4]/25" />
          <span className="relative flex size-12 items-center justify-center rounded-full bg-white shadow-[0_0_0_6px_rgba(94,234,212,0.25)]">
            <RefreshCw className="us-spin size-6 animate-[spin_3s_linear_infinite] text-[#2563eb]" />
          </span>
          {/* The update travelling from the shop (right) to the store (left). */}
          <span className="relative flex h-2 w-10 items-center justify-center overflow-hidden">
            <span className="us-flow size-1.5 rounded-full bg-[#5eead4]" />
          </span>
        </div>
        <MiniCard
          title="المتجر"
          tone="store"
          icon={<Smartphone className="size-4" />}
          note="ينقص تلقائياً"
          late
        />
      </div>

      <p className="mt-5 text-[19px] leading-snug font-black sm:text-[21px]">
        لا عاد تبيع أونلاين منتج <span className="text-[#fbbf24]">خلصان في المحل</span>
      </p>
      <p className="mt-1.5 text-[13.5px] font-semibold text-[#c7d5ff]">
        يرتبط مع سلة وزد وشوبيفاي · كاشير متوافق مع الفوترة الإلكترونية
      </p>
    </div>
  )
}
