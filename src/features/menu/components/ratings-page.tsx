"use client"

// The customers' ratings, one by one: who rated, which order and what was in it, the stars and
// what they wrote. Above them, the average and how the stars are spread.

import { useMemo, useState } from "react"
import { MessageSquareText, Phone, ShoppingBag, Star, UtensilsCrossed } from "lucide-react"

import { cn } from "@/lib/utils"

import { menuService } from "../services/menu.service"
import type { MenuOrder } from "../types/menu.types"
import {
  CHIP,
  Empty,
  HEADING,
  LoadFailed,
  Loading,
  MenuPage,
  MUTED,
  PANEL,
  useLoad,
  useTx,
} from "./shell"

function Stars({ value, size = "size-4" }: { value: number; size?: string }) {
  return (
    <span className="flex items-center gap-0.5" dir="ltr" aria-label={`${value}/5`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={cn(size, star <= value ? "fill-[#f59e0b] text-[#f59e0b]" : "text-[#d5dbe6]")}
        />
      ))}
    </span>
  )
}

export function MenuRatingsPage() {
  const { ar, tx, number, money } = useTx()
  const ratings = useLoad(() => menuService.ratings())
  const [stars, setStars] = useState<number | null>(null)
  const [wordsOnly, setWordsOnly] = useState(false)

  const shown = useMemo(
    () =>
      (ratings.data?.items ?? []).filter(
        (order) =>
          (stars === null || order.rating === stars) && (!wordsOnly || Boolean(order.feedback))
      ),
    [ratings.data, stars, wordsOnly]
  )

  const when = (value: string) =>
    new Intl.DateTimeFormat(ar ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Riyadh",
    }).format(new Date(value))

  const who = (order: MenuOrder) => order.customerName ?? order.tableName ?? tx("زائر", "Guest")

  return (
    <MenuPage
      title={tx("التقييمات", "Ratings")}
      subtitle={tx(
        "تقييم كل عميل لطلبه، مع ما كتبه.",
        "Each customer's rating of their order, with what they wrote."
      )}
    >
      {ratings.failed ? (
        <div className={PANEL}>
          <LoadFailed onRetry={ratings.reload} />
        </div>
      ) : ratings.data === null ? (
        <div className={PANEL}>
          <Loading />
        </div>
      ) : ratings.data.count === 0 ? (
        <div className={PANEL}>
          <Empty
            icon={<Star className="size-6" />}
            title={tx("لا توجد تقييمات بعد", "No ratings yet")}
          >
            {tx(
              "عندما يجهز الطلب يظهر للعميل على جواله سؤال التقييم، وتصل تقييماته إلى هنا.",
              "When an order is ready the customer is asked to rate it on their phone, and the ratings arrive here."
            )}
          </Empty>
        </div>
      ) : (
        <>
          <div className={cn(PANEL, "flex flex-wrap items-center gap-x-10 gap-y-5 p-5")}>
            <div className="flex items-center gap-4">
              <p className={cn("text-[44px] leading-none font-black", HEADING)}>
                {number(ratings.data.average ?? 0)}
              </p>
              <div>
                <Stars value={Math.round(ratings.data.average ?? 0)} size="size-5" />
                <p className={cn("mt-1.5 text-[12.5px] font-semibold", MUTED)}>
                  {tx(
                    `${number(ratings.data.count)} تقييم · ${number(ratings.data.withWords)} مع تعليق`,
                    `${number(ratings.data.count)} ratings · ${number(ratings.data.withWords)} with a comment`
                  )}
                </p>
              </div>
            </div>
            <div className="flex min-w-[240px] flex-1 flex-col gap-1.5">
              {[5, 4, 3, 2, 1].map((value) => {
                const count = ratings.data?.stars[value - 1] ?? 0
                const share = ratings.data?.count ? (count / ratings.data.count) * 100 : 0
                return (
                  <div key={value} className="flex items-center gap-2.5 text-[12px] font-bold">
                    <span className={cn("flex w-7 items-center gap-0.5", HEADING)}>
                      {value}
                      <Star className="size-3 fill-[#f59e0b] text-[#f59e0b]" />
                    </span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-[#eef2f8]">
                      <span
                        className="block h-full rounded-full bg-[#f59e0b]"
                        style={{ width: `${share}%` }}
                      />
                    </span>
                    <span className={cn("w-8 text-end tabular-nums", MUTED)}>{number(count)}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={CHIP(stars === null)} onClick={() => setStars(null)}>
              {tx("الكل", "All")}
            </button>
            {[5, 4, 3, 2, 1].map((value) => (
              <button
                key={value}
                type="button"
                className={cn(CHIP(stars === value), "gap-1")}
                onClick={() => setStars(stars === value ? null : value)}
              >
                {value}
                <Star className="size-3.5 fill-current" />
              </button>
            ))}
            <span className="mx-1 h-6 w-px bg-[#e1e7f0]" />
            <button
              type="button"
              className={cn(CHIP(wordsOnly), "gap-1.5")}
              onClick={() => setWordsOnly(!wordsOnly)}
            >
              <MessageSquareText className="size-3.5" />
              {tx("مع تعليق فقط", "With a comment only")}
            </button>
          </div>

          {shown.length === 0 ? (
            <div className={PANEL}>
              <Empty
                icon={<Star className="size-6" />}
                title={tx("لا توجد تقييمات بهذا الاختيار", "No ratings match this choice")}
              />
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {shown.map((order) => (
                <article key={order.id} className={cn(PANEL, "flex flex-col gap-3 p-4")}>
                  <header className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#fff7ed] text-[#c2410c]">
                        {order.type === "pickup" ? (
                          <ShoppingBag className="size-5" />
                        ) : (
                          <UtensilsCrossed className="size-5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className={cn("truncate text-[14.5px] font-extrabold", HEADING)}>
                          {who(order)}
                        </p>
                        {order.customerPhone ? (
                          <a
                            href={`tel:${order.customerPhone}`}
                            className={cn(
                              "flex items-center gap-1 text-[12px] font-semibold",
                              MUTED
                            )}
                          >
                            <Phone className="size-3" />
                            <span dir="ltr">{order.customerPhone}</span>
                          </a>
                        ) : (
                          <p className={cn("text-[12px] font-semibold", MUTED)}>
                            {order.type === "pickup"
                              ? tx("طلب استلام", "Pickup order")
                              : tx("طلب من الطاولة", "Table order")}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Stars value={order.rating ?? 0} />
                      <p className={cn("text-[11.5px]", MUTED)}>
                        {when(order.ratedAt ?? order.closedAt ?? order.createdAt)}
                      </p>
                    </div>
                  </header>

                  {order.feedback ? (
                    <p
                      className={cn(
                        "rounded-[12px] bg-[#f7f9fc] px-3.5 py-2.5 text-[13.5px] leading-6 font-semibold",
                        HEADING
                      )}
                    >
                      “{order.feedback}”
                    </p>
                  ) : (
                    <p className={cn("text-[12.5px]", MUTED)}>
                      {tx("لم يكتب العميل تعليقًا.", "The customer left no comment.")}
                    </p>
                  )}

                  <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eef2f8] pt-3 text-[12.5px]">
                    <p className={cn("min-w-0 flex-1 font-semibold", MUTED)}>
                      <span className={cn("font-extrabold", HEADING)}>
                        {tx("طلب رقم", "Order")} <span dir="ltr">#{order.number}</span>
                      </span>
                      <span className="mx-1.5">·</span>
                      {order.items
                        .map((line) => `${line.quantity}× ${line.name}`)
                        .join(tx("، ", ", "))}
                    </p>
                    <p className={cn("shrink-0 font-black", HEADING)}>{money(order.total)}</p>
                  </footer>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </MenuPage>
  )
}
