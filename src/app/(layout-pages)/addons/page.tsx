"use client"

import { CalendarDays, Puzzle } from "lucide-react"

import { getActiveApplications } from "@/features/applications"
import { PluginsPage } from "@/features/plugins"
import { useWorkspace } from "@/features/workspace"

import { usePortal } from "@/hooks/use-portal"

// الإضافات as a page of its own, for a portal with no Apps page (the middle of its menu's three
// parts). Madar POS: the cashier's plugins as small tiles, each with its switch. Madar Booking:
// its integrations, which are still to come. Madar One has the plugins inside its Apps page.
export default function Page() {
  const { currentOrganization } = useWorkspace()
  const { portal } = usePortal()
  if (portal === "booking") return <BookingAddons />
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  return <PluginsPage compact hasPos={hasPos} />
}

function BookingAddons() {
  return (
    <div dir="rtl" className="flex flex-col gap-4 pb-10">
      <header>
        <h1 className="flex items-center gap-2 text-[22px] leading-8 font-extrabold text-[#0b1738]">
          <Puzzle className="size-5 text-primary" />
          الإضافات والربط
        </h1>
        <p className="mt-0.5 text-[13px] text-[#6b7b96]">
          إضافات تربط مدار للحجوزات بأدواتك الأخرى، تفعّلها من هنا.
        </p>
      </header>
      <div className="rounded-[18px] border border-dashed border-[#d6deeb] bg-white p-8 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <CalendarDays className="size-6" />
        </span>
        <p className="mt-3 text-[15px] font-extrabold text-[#0b1738]">الإضافات قادمة قريبًا</p>
        <p className="mx-auto mt-1 max-w-md text-[13px] leading-6 text-[#6b7b96]">
          ستظهر هنا إضافات مدار للحجوزات، مثل ربط تقويم Google بمواعيدك، فور توفرها.
        </p>
      </div>
    </div>
  )
}
