"use client"

// Tables and their QR codes. Each table's code opens the menu knowing which table it is, so an
// order (and a call for the waiter) arrives with the table's name. The codes print as cards to
// stand on the tables.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Copy, Download, Pencil, Plus, Printer, QrCode, Rows3, Trash2 } from "lucide-react"
import QRCode from "qrcode"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { AppConfirmDialog, AppDialog, AppSwitch } from "@/components/app"

import { menuService } from "../services/menu.service"
import type { MenuSettings, MenuTable } from "../types/menu.types"
import {
  CHIP,
  Empty,
  errorText,
  FIELD,
  Field,
  HEADING,
  ICON_BUTTON,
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

const qrOf = (link: string, width = 700) =>
  QRCode.toDataURL(link, { margin: 1, width, errorCorrectionLevel: "M" })

interface PrintCard {
  title: string
  link: string
}

// Opens a sheet of cards ready to print: six to an A4 page, each with the business's name, the
// code and where it belongs. Built as plain elements so it prints the same in every browser.
async function printCards(cards: PrintCard[], settings: MenuSettings, ar: boolean) {
  const sheet = window.open("", "_blank")
  if (!sheet) return false
  const page = sheet.document
  page.title = settings.displayName || settings.organizationName
  const style = page.createElement("style")
  style.textContent = `
    @page { size: A4; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, "Segoe UI", Tahoma, sans-serif; color: #111827; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
    .card { break-inside: avoid; border: 1.5px solid #111827; border-radius: 7mm; padding: 7mm 6mm;
            text-align: center; height: 86mm; display: flex; flex-direction: column;
            align-items: center; justify-content: space-between; }
    .name { font-size: 15pt; font-weight: 800; }
    .qr { width: 42mm; height: 42mm; }
    .line { font-size: 10.5pt; font-weight: 600; line-height: 1.5; }
    .line span { display: block; font-size: 9pt; font-weight: 500; color: #4b5563; }
    .table { font-size: 13pt; font-weight: 900; background: ${settings.accentColor}; color: #fff;
             border-radius: 99px; padding: 1.2mm 6mm; -webkit-print-color-adjust: exact;
             print-color-adjust: exact; }
  `
  page.head.append(style)
  page.body.dir = ar ? "rtl" : "ltr"
  const grid = page.createElement("div")
  grid.className = "grid"
  for (const card of cards) {
    const box = page.createElement("div")
    box.className = "card"
    const name = page.createElement("div")
    name.className = "name"
    name.textContent = settings.displayName || settings.organizationName
    const image = page.createElement("img")
    image.className = "qr"
    image.src = await qrOf(card.link, 900)
    const line = page.createElement("div")
    line.className = "line"
    line.textContent =
      settings.orderingMode === "view"
        ? "امسح الرمز لتصفّح المنيو"
        : "امسح الرمز لتصفّح المنيو والطلب"
    const english = page.createElement("span")
    english.textContent =
      settings.orderingMode === "view" ? "Scan to view the menu" : "Scan to view the menu and order"
    line.append(english)
    const table = page.createElement("div")
    table.className = "table"
    table.textContent = card.title
    box.append(name, image, line, table)
    grid.append(box)
  }
  page.body.append(grid)
  window.setTimeout(() => sheet.print(), 400)
  return true
}

export function MenuTablesPage() {
  const { ar, tx } = useTx()
  const { canManage } = useMenuAccess()
  const settings = useLoad(() => menuService.settings())
  const tables = useLoad(() => menuService.tables())
  const [dialog, setDialog] = useState<MenuTable | "new" | "bulk" | null>(null)
  const [removing, setRemoving] = useState<MenuTable | null>(null)
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState<Record<string, string>>({})

  const slug = settings.data?.slug ?? null
  const list = useMemo(() => tables.data ?? [], [tables.data])
  const generalLink = slug ? menuLink(slug) : null

  // A small QR picture for each card on the screen.
  useEffect(() => {
    if (!slug) return
    let cancelled = false
    const wanted: Array<[string, string]> = [
      ["general", menuLink(slug)],
      ...list.map((table): [string, string] => [table.id, menuLink(slug, table.code)]),
    ]
    void Promise.all(wanted.map(async ([key, link]) => [key, await qrOf(link, 360)] as const)).then(
      (made) => {
        if (!cancelled) setCodes(Object.fromEntries(made))
      }
    )
    return () => {
      cancelled = true
    }
  }, [slug, list])

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) toast.success(done)
      tables.reload()
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setBusy(false)
    }
  }

  const print = async (cards: PrintCard[]) => {
    if (!settings.data) return
    if (!(await printCards(cards, settings.data, ar))) {
      toast.error(tx("اسمح بالنوافذ المنبثقة لطباعة الرموز.", "Allow pop-ups to print the codes."))
    }
  }
  const cardOf = (table: MenuTable): PrintCard => ({
    title: table.name,
    link: menuLink(slug ?? "", table.code),
  })
  const download = async (link: string, name: string) => {
    const anchor = document.createElement("a")
    anchor.href = await qrOf(link, 1200)
    anchor.download = `${name}.png`
    anchor.click()
  }
  const copy = (link: string) =>
    void navigator.clipboard
      .writeText(link)
      .then(() => toast.success(tx("تم نسخ الرابط", "Link copied")))

  const areas = [...new Set(list.map((table) => table.area ?? ""))]

  const tableCard = (table: MenuTable) => {
    const link = menuLink(slug ?? "", table.code)
    return (
      <div
        key={table.id}
        className={cn(PANEL, "flex flex-col p-3.5", !table.isActive && "opacity-60")}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={cn("truncate text-[15px] font-extrabold", HEADING)}>{table.name}</p>
            <p className={cn("text-[12px]", MUTED)}>
              {table.isActive
                ? (table.area ?? tx("بدون منطقة", "No area"))
                : tx("موقوفة", "Switched off")}
            </p>
          </div>
          {canManage ? (
            <AppSwitch
              checked={table.isActive}
              disabled={busy}
              onCheckedChange={(next) =>
                void run(() =>
                  menuService.updateTable(table.id, {
                    name: table.name,
                    area: table.area,
                    isActive: next,
                  })
                )
              }
              aria-label={tx("مفعّلة", "Active")}
            />
          ) : null}
        </div>
        <div className="my-3 flex justify-center">
          {codes[table.id] ? (
            // eslint-disable-next-line @next/next/no-img-element -- a QR made on the spot
            <img src={codes[table.id]} alt="" width={132} height={132} className="rounded-[10px]" />
          ) : (
            <span className="block size-[132px] rounded-[10px] bg-[#f3f6fb]" />
          )}
        </div>
        <div className="mt-auto flex items-center justify-center gap-1 border-t border-[#eef2f8] pt-2.5">
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => void print([cardOf(table)])}
            title={tx("طباعة", "Print")}
            aria-label={tx("طباعة", "Print")}
          >
            <Printer className="size-4" />
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => void download(link, table.name)}
            title={tx("تنزيل الرمز", "Download the code")}
            aria-label={tx("تنزيل الرمز", "Download the code")}
          >
            <Download className="size-4" />
          </button>
          <button
            type="button"
            className={ICON_BUTTON}
            onClick={() => copy(link)}
            title={tx("نسخ الرابط", "Copy the link")}
            aria-label={tx("نسخ الرابط", "Copy the link")}
          >
            <Copy className="size-4" />
          </button>
          {canManage ? (
            <>
              <button
                type="button"
                className={ICON_BUTTON}
                onClick={() => setDialog(table)}
                title={tx("تعديل", "Edit")}
                aria-label={tx("تعديل", "Edit")}
              >
                <Pencil className="size-4" />
              </button>
              <button
                type="button"
                className={cn(ICON_BUTTON, "hover:bg-[#fef3f2] hover:text-[#b42318]")}
                onClick={() => setRemoving(table)}
                title={tx("حذف", "Delete")}
                aria-label={tx("حذف", "Delete")}
              >
                <Trash2 className="size-4" />
              </button>
            </>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <MenuPage
      title={tx("الطاولات ورموز QR", "Tables & QR codes")}
      subtitle={tx(
        "لكل طاولة رمز خاص بها: يطلب العميل فيصلك الطلب باسم طاولته.",
        "Each table has its own code: the customer orders and it arrives under their table's name."
      )}
      actions={
        slug && canManage ? (
          <>
            {list.length > 0 ? (
              <button
                type="button"
                className={SECONDARY}
                onClick={() => void print(list.filter((table) => table.isActive).map(cardOf))}
              >
                <Printer className="size-4" />
                {tx("طباعة كل الرموز", "Print all codes")}
              </button>
            ) : null}
            <button type="button" className={SECONDARY} onClick={() => setDialog("bulk")}>
              <Rows3 className="size-4" />
              {tx("إضافة عدة طاولات", "Add several tables")}
            </button>
            <button type="button" className={PRIMARY} onClick={() => setDialog("new")}>
              <Plus className="size-4" />
              {tx("طاولة جديدة", "New table")}
            </button>
          </>
        ) : null
      }
    >
      {settings.failed || tables.failed ? (
        <LoadFailed
          onRetry={() => {
            settings.reload()
            tables.reload()
          }}
        />
      ) : settings.data === null || tables.data === null ? (
        <Loading />
      ) : !slug ? (
        <div className={PANEL}>
          <Empty
            icon={<QrCode className="size-7" />}
            title={tx("اختر رابط المنيو أولًا", "Choose the menu's address first")}
            action={
              <Link href={ROUTES.menuSettings} className={PRIMARY}>
                {tx("فتح الإعدادات", "Open the settings")}
              </Link>
            }
          >
            {tx(
              "رموز QR تفتح رابط المنيو، فحدد الرابط من الإعدادات ثم عد لطباعة الرموز.",
              "QR codes open the menu's address, so set it in the settings, then come back to print the codes."
            )}
          </Empty>
        </div>
      ) : (
        <>
          {/* ---- The one code for everywhere else ---- */}
          <section className={cn(PANEL, "flex flex-col items-center gap-4 p-4 sm:flex-row")}>
            {codes.general ? (
              // eslint-disable-next-line @next/next/no-img-element -- a QR made on the spot
              <img
                src={codes.general}
                alt=""
                width={120}
                height={120}
                className="shrink-0 rounded-[12px]"
              />
            ) : (
              <span className="block size-[120px] shrink-0 rounded-[12px] bg-[#f3f6fb]" />
            )}
            <div className="min-w-0 flex-1 text-center sm:text-start">
              <p className={cn("text-[15px] font-extrabold", HEADING)}>
                {tx("رمز المنيو العام", "The menu's general code")}
              </p>
              <p className={cn("mt-0.5 text-[12.5px] leading-6", MUTED)}>
                {tx(
                  "للواجهة والكاونتر وحسابات التواصل. يفتح المنيو بدون طاولة: للتصفح وطلبات الاستلام.",
                  "For the storefront, the counter and social media. It opens the menu with no table: for browsing and pickup orders."
                )}
              </p>
              <p className="mt-1.5 text-[12.5px] break-all text-[#0b1738]" dir="ltr">
                {generalLink}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap justify-center gap-2">
              <button
                type="button"
                className={SECONDARY}
                onClick={() => generalLink && copy(generalLink)}
              >
                <Copy className="size-4" />
                {tx("نسخ الرابط", "Copy link")}
              </button>
              <button
                type="button"
                className={SECONDARY}
                onClick={() => generalLink && void download(generalLink, "menu-qr")}
              >
                <Download className="size-4" />
                {tx("تنزيل", "Download")}
              </button>
              <button
                type="button"
                className={SECONDARY}
                onClick={() =>
                  generalLink && void print([{ title: tx("المنيو", "Menu"), link: generalLink }])
                }
              >
                <Printer className="size-4" />
                {tx("طباعة", "Print")}
              </button>
            </div>
          </section>

          {!settings.data.published ? (
            <p className="rounded-[14px] border border-[#fedf89] bg-[#fffaeb] px-4 py-3 text-[13px] leading-6 font-semibold text-[#93370d]">
              {tx(
                "المنيو غير منشور بعد: الرموز لن تفتح للعملاء حتى تنشره من الإعدادات.",
                "The menu isn't published yet: the codes won't open for customers until you publish it in the settings."
              )}
            </p>
          ) : null}

          {list.length === 0 ? (
            <div className={PANEL}>
              <Empty
                icon={<QrCode className="size-7" />}
                title={tx("أضف طاولاتك", "Add your tables")}
                action={
                  canManage ? (
                    <>
                      <button type="button" className={PRIMARY} onClick={() => setDialog("bulk")}>
                        <Rows3 className="size-4" />
                        {tx("إضافة عدة طاولات", "Add several tables")}
                      </button>
                      <button type="button" className={SECONDARY} onClick={() => setDialog("new")}>
                        <Plus className="size-4" />
                        {tx("طاولة واحدة", "One table")}
                      </button>
                    </>
                  ) : null
                }
              >
                {tx(
                  "أضف الطاولات من 1 إلى آخر رقم بضغطة، ثم اطبع الرموز وضعها على الطاولات. يمكنك تسمية أي مكان: «الكاونتر»، «الجلسة الخارجية 3».",
                  "Add tables from 1 to the last number in one press, then print the codes and put them on the tables. Any spot can have a name: Counter, Terrace 3."
                )}
              </Empty>
            </div>
          ) : (
            areas.map((area) => (
              <section key={area || "none"}>
                {areas.length > 1 || area ? (
                  <h2 className={cn("mb-2 text-[14px] font-extrabold", HEADING)}>
                    {area || tx("بدون منطقة", "No area")}
                  </h2>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {list.filter((table) => (table.area ?? "") === area).map(tableCard)}
                </div>
              </section>
            ))
          )}
        </>
      )}

      {dialog === "bulk" ? (
        <BulkDialog
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            tables.reload()
          }}
        />
      ) : dialog ? (
        <TableDialog
          table={dialog === "new" ? null : dialog}
          areas={areas.filter(Boolean)}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            tables.reload()
          }}
        />
      ) : null}

      {removing ? (
        <AppConfirmDialog
          open
          onOpenChange={(value) => !value && setRemoving(null)}
          title={tx(`حذف «${removing.name}»؟`, `Delete "${removing.name}"?`)}
          description={tx(
            "رمزها المطبوع لن يفتح طلبات الطاولة بعد الحذف.",
            "Its printed code will no longer open table orders."
          )}
          confirmLabel={tx("حذف", "Delete")}
          cancelLabel={tx("إلغاء", "Cancel")}
          confirmTone="destructive"
          loading={busy}
          onConfirm={async () => {
            await run(() => menuService.removeTable(removing.id), tx("تم الحذف", "Deleted"))
            setRemoving(null)
          }}
        />
      ) : null}
    </MenuPage>
  )
}

function DialogFooter({
  problem,
  saving,
  label,
  onClose,
  onSave,
}: {
  problem: string | null
  saving: boolean
  label: string
  onClose: () => void
  onSave: () => void
}) {
  const { tx } = useTx()
  return (
    <div className="flex w-full flex-col gap-2">
      {problem ? (
        <p className="rounded-[10px] bg-[#fef3f2] px-3 py-2 text-[12.5px] font-semibold text-[#b42318]">
          {problem}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" className={SECONDARY} onClick={onClose}>
          {tx("إلغاء", "Cancel")}
        </button>
        <button type="button" className={PRIMARY} disabled={saving} onClick={onSave}>
          {label}
        </button>
      </div>
    </div>
  )
}

function TableDialog({
  table,
  areas,
  onClose,
  onDone,
}: {
  table: MenuTable | null
  areas: string[]
  onClose: () => void
  onDone: () => void
}) {
  const { ar, tx } = useTx()
  const [name, setName] = useState(table?.name ?? "")
  const [area, setArea] = useState(table?.area ?? "")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async () => {
    if (name.trim().length === 0)
      return setProblem(tx("اكتب اسم الطاولة.", "Enter the table's name."))
    setSaving(true)
    try {
      const input = { name: name.trim(), area: area.trim() || null }
      if (table) await menuService.updateTable(table.id, { ...input, isActive: table.isActive })
      else await menuService.createTable(input)
      onDone()
    } catch (error) {
      setProblem(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={table ? tx("تعديل الطاولة", "Edit table") : tx("طاولة جديدة", "New table")}
      contentClassName="max-w-[30rem]"
      footer={
        <DialogFooter
          problem={problem}
          saving={saving}
          label={table ? tx("حفظ", "Save") : tx("إضافة", "Add")}
          onClose={onClose}
          onSave={() => void save()}
        />
      }
    >
      <div className="grid gap-3 pb-1">
        <Field
          label={tx("الاسم", "Name")}
          hint={tx(
            "كما يظهر في الطلب: «طاولة 7» أو «الكاونتر».",
            "As it shows on the order: Table 7, or Counter."
          )}
        >
          <input
            className={FIELD}
            autoFocus
            value={name}
            maxLength={40}
            onChange={(event) => {
              setName(event.target.value)
              setProblem(null)
            }}
            placeholder={tx("طاولة 7", "Table 7")}
          />
        </Field>
        <Field label={tx("المنطقة", "Area")} optional>
          <input
            className={FIELD}
            value={area}
            maxLength={40}
            onChange={(event) => setArea(event.target.value)}
            placeholder={tx(
              "الصالة، الجلسة الخارجية، قسم العائلات",
              "Hall, terrace, family section"
            )}
          />
          {areas.length > 0 ? (
            <span className="mt-2 flex flex-wrap gap-2">
              {areas.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className={CHIP(area === entry)}
                  onClick={() => setArea(entry)}
                >
                  {entry}
                </button>
              ))}
            </span>
          ) : null}
        </Field>
      </div>
    </AppDialog>
  )
}

function BulkDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { ar, tx } = useTx()
  const [from, setFrom] = useState("1")
  const [to, setTo] = useState("10")
  const [area, setArea] = useState("")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async () => {
    const first = Number(from)
    const last = Number(to)
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first) {
      return setProblem(
        tx("اكتب رقم أول طاولة ورقم آخر طاولة.", "Enter the first and the last table numbers.")
      )
    }
    setSaving(true)
    try {
      await menuService.createTables({ from: first, to: last, area: area.trim() || null })
      toast.success(tx("تمت إضافة الطاولات", "Tables added"))
      onDone()
    } catch (error) {
      setProblem(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx("إضافة عدة طاولات", "Add several tables")}
      description={tx(
        "تُسمّى «طاولة 1»، «طاولة 2»... والموجود منها لا يتكرر.",
        "They're named Table 1, Table 2... Any that already exist aren't repeated."
      )}
      contentClassName="max-w-[30rem]"
      footer={
        <DialogFooter
          problem={problem}
          saving={saving}
          label={tx("إضافة الطاولات", "Add the tables")}
          onClose={onClose}
          onSave={() => void save()}
        />
      }
    >
      <div className="grid gap-3 pb-1">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tx("من رقم", "From number")}>
            <input
              className={FIELD}
              inputMode="numeric"
              dir="ltr"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </Field>
          <Field label={tx("إلى رقم", "To number")}>
            <input
              className={FIELD}
              inputMode="numeric"
              dir="ltr"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </Field>
        </div>
        <Field label={tx("المنطقة", "Area")} optional>
          <input
            className={FIELD}
            value={area}
            maxLength={40}
            onChange={(event) => setArea(event.target.value)}
            placeholder={tx("الصالة", "Hall")}
          />
        </Field>
      </div>
    </AppDialog>
  )
}
