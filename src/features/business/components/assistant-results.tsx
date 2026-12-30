"use client"

// المساعد الذكي ← النتائج: what the assistant and the automatic messages brought in over a
// period. Two money numbers first (orders after a chat, carts won back), then the counts.

import { type ReactNode, useState } from "react"
import { Banknote, ChartNoAxesColumn, ShoppingCart } from "lucide-react"

import { cn } from "@/lib/utils"

import { useLoad } from "../hooks/use-load"
import { useChatEdition } from "../services/chat-edition"
import type { StoreMessageResults } from "../types/business.types"
import { formatMoney, formatNumber, formatPercent, Panel, SkeletonBlock } from "./business-ui"

const PERIODS = [7, 30, 90] as const
type Period = (typeof PERIODS)[number]

const nothingYet = (results: StoreMessageResults) =>
  [
    ...Object.values(results.assistant),
    ...Object.values(results.orderUpdates),
    ...Object.values(results.carts),
    ...Object.values(results.afterChat),
  ].every((value) => value === 0)

export function ResultsTab({ onLearning }: { onLearning: () => void }) {
  const { api } = useChatEdition()
  const [days, setDays] = useState<Period>(30)
  const results = useLoad(() => api.storeMessageResults(days), [api, days])
  const data = results.data

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] leading-6 text-muted-foreground">
          ما حققه المساعد والرسائل التلقائية لمتجركم.
        </p>
        <div
          role="radiogroup"
          aria-label="الفترة"
          className="flex gap-1 rounded-full border border-border/70 bg-card p-1"
        >
          {PERIODS.map((period) => {
            const chosen = period === days
            return (
              <button
                key={period}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => setDays(period)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-xs font-bold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20",
                  chosen
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {period} يومًا
              </button>
            )
          })}
        </div>
      </div>

      {results.error && !data ? (
        <p className="rounded-2xl border border-border/70 bg-card py-14 text-center text-sm text-muted-foreground">
          تعذّر تحميل النتائج.{" "}
          <button
            type="button"
            className="font-bold text-primary"
            onClick={() => void results.reload()}
          >
            إعادة المحاولة
          </button>
        </p>
      ) : !data ? (
        <div className="space-y-4">
          <SkeletonBlock className="h-36" />
          <SkeletonBlock className="h-48" />
        </div>
      ) : nothingYet(data) ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/70 bg-card px-6 py-14 text-center shadow-xs">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
            <ChartNoAxesColumn className="size-7" />
          </span>
          <p className="text-base font-extrabold text-foreground">
            لا توجد نتائج في هذه الفترة بعد
          </p>
          <p className="max-w-md text-sm leading-6 text-muted-foreground">
            تظهر الأرقام هنا حين يبدأ المساعد بالرد على عملائكم وتُشغَّل الرسائل التلقائية.
          </p>
        </div>
      ) : (
        <div
          className={cn("space-y-5 transition-opacity", results.loading && "opacity-60")}
          aria-busy={results.loading}
        >
          <section className="grid gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70 shadow-xs sm:grid-cols-2">
            <Money
              icon={<Banknote className="size-5" />}
              label="مبيعات بعد محادثة المساعد"
              amount={data.afterChat.amount}
              detail={`${formatNumber(data.afterChat.orders)} طلب`}
            />
            <Money
              icon={<ShoppingCart className="size-5" />}
              label="سلات استُرجعت"
              amount={data.carts.recoveredAmount}
              detail={`${formatNumber(data.carts.recovered)} من ${formatNumber(data.carts.reminded)} تذكير`}
            />
          </section>

          <div className="grid items-start gap-5 lg:grid-cols-3">
            <Panel title="المساعد">
              <dl className="space-y-2.5">
                <Stat label="محادثات أجاب فيها" value={data.assistant.conversations} />
                <Stat label="ردود" value={data.assistant.replies} />
                <Stat label="بانتظار موظف الآن" value={data.assistant.waitingForPerson} />
                <Stat
                  label={
                    <button
                      type="button"
                      onClick={onLearning}
                      className="font-semibold text-primary hover:underline"
                    >
                      أسئلة بلا جواب
                    </button>
                  }
                  value={data.assistant.unanswered}
                />
                <Stat label="أسئلة تعلّمها" value={data.assistant.learned} />
              </dl>
            </Panel>
            <Panel title="تحديثات الطلب" hint="الرسائل التي أُرسلت للعملاء.">
              <dl className="space-y-2.5">
                <Stat label="استلام الطلب" value={data.orderUpdates.confirmed} />
                <Stat label="شحن الطلب" value={data.orderUpdates.shipped} />
                <Stat label="توصيل الطلب" value={data.orderUpdates.delivered} />
              </dl>
            </Panel>
            <Panel title="السلات">
              <dl className="space-y-2.5">
                <Stat label="تُركت" value={data.carts.left} />
                <Stat label="ذُكّر بها" value={data.carts.reminded} />
                <Stat label="استُرجعت" value={data.carts.recovered} />
                {data.carts.reminded > 0 ? (
                  <Stat
                    label="نسبة الاسترجاع"
                    value={formatPercent(data.carts.recovered / data.carts.reminded, 0)}
                  />
                ) : null}
              </dl>
            </Panel>
          </div>

          <p
            role="note"
            className="rounded-2xl bg-muted/60 px-5 py-4 text-xs leading-6 text-muted-foreground"
          >
            <b className="text-foreground">كيف نحسب المبلغين؟</b> «مبيعات بعد محادثة المساعد» هي
            طلبات المتجر التي أتمّها العميل خلال 3 أيام من ردّ المساعد عليه في واتساب. و«سلات
            استُرجعت» هي السلات التي صارت طلبًا خلال 3 أيام من رسالة التذكير. الرقمان يعدّان ما جاء
            بعد المحادثة أو التذكير، ولا يعنيان أن الطلب ما كان ليتم لولاهما. المبالغ بالريال
            السعودي.
          </p>
        </div>
      )}
    </div>
  )
}

function Money({
  icon,
  label,
  amount,
  detail,
}: {
  icon: ReactNode
  label: string
  amount: number
  detail: string
}) {
  return (
    <div className="flex items-start gap-3.5 bg-card p-5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-muted-foreground">{label}</p>
        <p className="mt-1 text-[28px] font-extrabold leading-9 tracking-tight text-foreground tabular-nums">
          {formatMoney(amount, "SAR")}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{detail}</p>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: ReactNode; value: number | string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-[15px] font-extrabold text-foreground tabular-nums">
        {typeof value === "number" ? formatNumber(value) : value}
      </dd>
    </div>
  )
}
