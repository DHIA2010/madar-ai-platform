"use client"

// The menu builder: the sections down the side, the chosen section's items beside them. Adding,
// editing, reordering, hiding, "sold out", and making items out of the cashier's products.

import { useEffect, useMemo, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Flame,
  ImageIcon,
  Link2,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppCheckbox, AppConfirmDialog, AppDialog, AppSwitch } from "@/components/app"

import { getActiveApplications } from "@/features/applications"
import { useWorkspace } from "@/features/workspace"

import { menuService } from "../services/menu.service"
import type { LinkableProduct, MenuItem, MenuSection } from "../types/menu.types"
import { ItemDialog } from "./item-dialog"
import {
  Choice,
  clockLabel,
  Empty,
  errorText,
  FIELD,
  Field,
  HEADING,
  ICON_BUTTON,
  LoadFailed,
  Loading,
  MenuPage,
  MUTED,
  PANEL,
  PRIMARY,
  SECONDARY,
  SwitchRow,
  TAGS,
  TimeChoice,
  useLoad,
  useMenuAccess,
  useTx,
} from "./shell"

export function MenuItemsPage() {
  const { ar, tx, money } = useTx()
  const { canManage } = useMenuAccess()
  const { currentOrganization } = useWorkspace()
  const hasPos = getActiveApplications(currentOrganization?.settings).includes("pos")
  const loaded = useLoad(() => menuService.menu())
  const sections = useMemo(() => loaded.data ?? [], [loaded.data])
  const [selected, setSelected] = useState<string | null>(null)
  const [term, setTerm] = useState("")
  const [sectionDialog, setSectionDialog] = useState<MenuSection | "new" | null>(null)
  const [itemDialog, setItemDialog] = useState<MenuItem | "new" | null>(null)
  const [importing, setImporting] = useState(false)
  const [removing, setRemoving] = useState<
    { kind: "section"; section: MenuSection } | { kind: "item"; item: MenuItem } | null
  >(null)
  const [busy, setBusy] = useState(false)

  // The first section is open until another is chosen; a deleted one gives way to the first.
  useEffect(() => {
    if (sections.length === 0) return
    if (!selected || !sections.some((section) => section.id === selected))
      setSelected(sections[0].id)
  }, [sections, selected])

  const current = sections.find((section) => section.id === selected) ?? null
  const search = term.trim().toLowerCase()
  const found = search
    ? sections.flatMap((section) =>
        section.items.filter((item) =>
          [item.name, item.nameEn].some((value) => value?.toLowerCase().includes(search))
        )
      )
    : null
  const totalItems = sections.reduce((sum, section) => sum + section.items.length, 0)

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) toast.success(done)
      loaded.reload()
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setBusy(false)
    }
  }

  const moveSection = (id: string, by: number) => {
    const ids = sections.map((section) => section.id)
    const index = ids.indexOf(id)
    const target = index + by
    if (index < 0 || target < 0 || target >= ids.length) return
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    // Shown at once; the server follows.
    loaded.setData(
      ids.map((entry) => sections.find((section) => section.id === entry) as MenuSection)
    )
    void run(() => menuService.orderSections(ids))
  }

  const moveItem = (section: MenuSection, id: string, by: number) => {
    const ids = section.items.map((item) => item.id)
    const index = ids.indexOf(id)
    const target = index + by
    if (index < 0 || target < 0 || target >= ids.length) return
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    loaded.setData(
      sections.map((entry) =>
        entry.id === section.id
          ? {
              ...entry,
              items: ids.map(
                (itemId) => section.items.find((item) => item.id === itemId) as MenuItem
              ),
            }
          : entry
      )
    )
    void run(() => menuService.orderItems(section.id, ids))
  }

  const patchItem = (updated: MenuItem) =>
    loaded.setData(
      sections.map((section) => ({
        ...section,
        items: section.items.map((item) => (item.id === updated.id ? updated : item)),
      }))
    )

  const setAvailable = async (item: MenuItem, isAvailable: boolean) => {
    patchItem({ ...item, isAvailable })
    try {
      patchItem(await menuService.setAvailability(item.id, isAvailable))
    } catch (error) {
      patchItem(item)
      toast.error(errorText(error, ar))
    }
  }

  const setVisible = (item: MenuItem, isVisible: boolean) =>
    run(() => {
      return menuService.updateItem(item.id, {
        sectionId: item.sectionId,
        name: item.name,
        nameEn: item.nameEn,
        description: item.description,
        descriptionEn: item.descriptionEn,
        price: item.price,
        comparePrice: item.comparePrice,
        imageUrl: item.imageUrl,
        calories: item.calories,
        allergens: item.allergens,
        tags: item.tags,
        optionGroups: item.optionGroups,
        isAvailable: item.isAvailable,
        isVisible,
      })
    })

  const row = (item: MenuItem, section: MenuSection | null) => (
    <div
      key={item.id}
      className={cn(
        "flex flex-wrap items-center gap-3 border-b border-[#eef2f8] px-4 py-3 last:border-b-0 sm:flex-nowrap",
        !item.isVisible && "bg-[#fafbfd]"
      )}
    >
      <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-[#f3f6fb] text-[#a3b0c6]">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
          <img src={item.imageUrl} alt="" className="size-full object-cover" />
        ) : (
          <ImageIcon className="size-5" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={cn("flex flex-wrap items-center gap-x-2 text-[13.5px] font-bold", HEADING)}>
          <span className={cn(!item.isVisible && "text-[#98a4b8] line-through")}>{item.name}</span>
          {item.nameEn ? (
            <span className={cn("text-[12px] font-normal", MUTED)} dir="ltr">
              {item.nameEn}
            </span>
          ) : null}
        </p>
        <p
          className={cn("mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]", MUTED)}
        >
          <span className="font-bold text-[#0b1738]">{money(item.price)}</span>
          {item.comparePrice ? (
            <span className="line-through">{money(item.comparePrice)}</span>
          ) : null}
          {item.calories !== null ? (
            <span className="flex items-center gap-0.5">
              <Flame className="size-3" />
              {item.calories}
            </span>
          ) : null}
          {item.optionGroups.length > 0 ? (
            <span>
              {tx(
                `${item.optionGroups.length} مجموعة خيارات`,
                `${item.optionGroups.length} option groups`
              )}
            </span>
          ) : null}
          {item.productId ? (
            <span className="flex items-center gap-1 text-[#1d4fd8]">
              <Link2 className="size-3" />
              {tx("منتج الكاشير", "Cashier product")}
            </span>
          ) : null}
          {item.tags
            .filter((tag) => TAGS[tag])
            .map((tag) => (
              <span
                key={tag}
                className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-bold", TAGS[tag].tone)}
              >
                {tx(TAGS[tag].ar, TAGS[tag].en)}
              </span>
            ))}
          {!item.isVisible ? (
            <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10.5px] font-bold text-[#475569]">
              {tx("مخفي", "Hidden")}
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <label className="me-1 flex items-center gap-2 text-[12px] font-semibold text-[#344054]">
          <span className={cn(!item.isAvailable && "text-[#b42318]")}>
            {item.isAvailable ? tx("متوفر", "Available") : tx("نفذ", "Sold out")}
          </span>
          <AppSwitch
            checked={item.isAvailable}
            onCheckedChange={(next) => void setAvailable(item, next)}
            aria-label={tx("متوفر", "Available")}
          />
        </label>
        {canManage ? (
          <>
            {section && !search ? (
              <>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  disabled={busy || section.items[0]?.id === item.id}
                  onClick={() => moveItem(section, item.id, -1)}
                  aria-label={tx("تحريك للأعلى", "Move up")}
                  title={tx("تحريك للأعلى", "Move up")}
                >
                  <ArrowUp className="size-4" />
                </button>
                <button
                  type="button"
                  className={ICON_BUTTON}
                  disabled={busy || section.items[section.items.length - 1]?.id === item.id}
                  onClick={() => moveItem(section, item.id, 1)}
                  aria-label={tx("تحريك للأسفل", "Move down")}
                  title={tx("تحريك للأسفل", "Move down")}
                >
                  <ArrowDown className="size-4" />
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={busy}
              onClick={() => void setVisible(item, !item.isVisible)}
              aria-label={
                item.isVisible
                  ? tx("إخفاء من المنيو", "Hide from the menu")
                  : tx("إظهار في المنيو", "Show on the menu")
              }
              title={
                item.isVisible
                  ? tx("إخفاء من المنيو", "Hide from the menu")
                  : tx("إظهار في المنيو", "Show on the menu")
              }
            >
              {item.isVisible ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={busy}
              onClick={() =>
                void run(
                  () => menuService.duplicateItem(item.id),
                  tx("تم نسخ الصنف", "Item copied")
                )
              }
              aria-label={tx("نسخ الصنف", "Copy the item")}
              title={tx("نسخ الصنف", "Copy the item")}
            >
              <Copy className="size-4" />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              onClick={() => setItemDialog(item)}
              aria-label={tx("تعديل", "Edit")}
              title={tx("تعديل", "Edit")}
            >
              <Pencil className="size-4" />
            </button>
            <button
              type="button"
              className={cn(ICON_BUTTON, "hover:bg-[#fef3f2] hover:text-[#b42318]")}
              onClick={() => setRemoving({ kind: "item", item })}
              aria-label={tx("حذف", "Delete")}
              title={tx("حذف", "Delete")}
            >
              <Trash2 className="size-4" />
            </button>
          </>
        ) : null}
      </div>
    </div>
  )

  return (
    <MenuPage
      title={tx("المنيو", "Menu")}
      subtitle={tx(
        `${sections.length} قسم · ${totalItems} صنف. ما تغيّره هنا يظهر للعملاء فورًا.`,
        `${sections.length} sections · ${totalItems} items. What you change here shows to customers at once.`
      )}
      actions={
        canManage && sections.length > 0 ? (
          <>
            {hasPos ? (
              <button type="button" className={SECONDARY} onClick={() => setImporting(true)}>
                <PackagePlus className="size-4" />
                {tx("استيراد من منتجات الكاشير", "Import cashier products")}
              </button>
            ) : null}
            <button type="button" className={PRIMARY} onClick={() => setItemDialog("new")}>
              <Plus className="size-4" />
              {tx("صنف جديد", "New item")}
            </button>
          </>
        ) : null
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : loaded.data === null ? (
        <Loading />
      ) : sections.length === 0 ? (
        <div className={PANEL}>
          <Empty
            icon={<UtensilsCrossed className="size-7" />}
            title={tx("ابدأ ببناء المنيو", "Start building your menu")}
            action={
              canManage ? (
                <>
                  <button type="button" className={PRIMARY} onClick={() => setSectionDialog("new")}>
                    <Plus className="size-4" />
                    {tx("أضف أول قسم", "Add the first section")}
                  </button>
                  {hasPos ? (
                    <button type="button" className={SECONDARY} onClick={() => setImporting(true)}>
                      <PackagePlus className="size-4" />
                      {tx("استيراد من منتجات الكاشير", "Import cashier products")}
                    </button>
                  ) : null}
                </>
              ) : null
            }
          >
            {tx(
              "المنيو أقسام (مثل: المشروبات الساخنة، الحلويات) وداخل كل قسم أصنافه. أضف قسمًا ثم أصنافه، أو استورد منتجاتك من الكاشير بضغطة.",
              "A menu is sections (hot drinks, desserts) with their items inside. Add a section then its items, or import your cashier products in one press."
            )}
          </Empty>
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* ---- Sections ---- */}
          <aside className={cn(PANEL, "p-2.5")}>
            <div className="flex gap-2 overflow-x-auto lg:flex-col lg:gap-1 lg:overflow-visible">
              {sections.map((section, index) => {
                const active = section.id === selected && !search
                return (
                  <div
                    key={section.id}
                    className={cn(
                      "group flex shrink-0 items-center gap-1 rounded-[12px] border px-3 py-2 transition-colors lg:border-transparent",
                      active
                        ? "border-[#2563eb] bg-[#eef4ff] lg:border-transparent"
                        : "border-[#e1e7f0] hover:bg-[#f7f9fc]"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(section.id)
                        setTerm("")
                      }}
                      className="min-w-0 flex-1 text-start"
                    >
                      <span
                        className={cn(
                          "block truncate text-[13.5px] font-bold",
                          active ? "text-[#1d4fd8]" : HEADING,
                          !section.isVisible && "text-[#98a4b8]"
                        )}
                      >
                        {section.name}
                      </span>
                      <span
                        className={cn(
                          "flex items-center gap-1.5 text-[11.5px] whitespace-nowrap",
                          MUTED
                        )}
                      >
                        {tx(`${section.items.length} صنف`, `${section.items.length} items`)}
                        {!section.isVisible ? <EyeOff className="size-3" /> : null}
                        {section.availableFrom ? <Clock className="size-3" /> : null}
                      </span>
                    </button>
                    {canManage ? (
                      <span className="hidden items-center lg:flex">
                        <button
                          type="button"
                          className={cn(ICON_BUTTON, "size-7")}
                          disabled={busy || index === 0}
                          onClick={() => moveSection(section.id, -1)}
                          aria-label={tx("تحريك للأعلى", "Move up")}
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          className={cn(ICON_BUTTON, "size-7")}
                          disabled={busy || index === sections.length - 1}
                          onClick={() => moveSection(section.id, 1)}
                          aria-label={tx("تحريك للأسفل", "Move down")}
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                      </span>
                    ) : null}
                  </div>
                )
              })}
              {canManage ? (
                <button
                  type="button"
                  onClick={() => setSectionDialog("new")}
                  className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-dashed border-[#2563eb] px-4 text-[13px] font-bold text-[#2563eb] lg:mt-1"
                >
                  <Plus className="size-4" />
                  {tx("قسم جديد", "New section")}
                </button>
              ) : null}
            </div>
          </aside>

          {/* ---- The chosen section's items ---- */}
          <section className={cn(PANEL, "overflow-hidden")}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef2f8] px-4 py-3.5">
              <div className="min-w-0">
                <h2
                  className={cn(
                    "flex flex-wrap items-center gap-2 text-[16px] font-extrabold",
                    HEADING
                  )}
                >
                  {search ? tx("نتائج البحث", "Search results") : current?.name}
                  {!search && current?.nameEn ? (
                    <span className={cn("text-[12.5px] font-normal", MUTED)} dir="ltr">
                      {current.nameEn}
                    </span>
                  ) : null}
                  {!search && current && !current.isVisible ? (
                    <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10.5px] font-bold text-[#475569]">
                      {tx("مخفي", "Hidden")}
                    </span>
                  ) : null}
                </h2>
                {!search && current?.availableFrom && current.availableTo ? (
                  <p className={cn("mt-0.5 flex items-center gap-1 text-[12px]", MUTED)}>
                    <Clock className="size-3.5" />
                    {tx(
                      `يُقدَّم من ${clockLabel(current.availableFrom, true)} إلى ${clockLabel(current.availableTo, true)}`,
                      `Served ${clockLabel(current.availableFrom, false)} to ${clockLabel(current.availableTo, false)}`
                    )}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#a3b0c6]" />
                  <input
                    className={cn(FIELD, "w-52 ps-9")}
                    value={term}
                    onChange={(event) => setTerm(event.target.value)}
                    placeholder={tx("ابحث عن صنف", "Find an item")}
                  />
                </div>
                {canManage && current && !search ? (
                  <>
                    <button
                      type="button"
                      className={cn(SECONDARY, "px-3")}
                      onClick={() => setSectionDialog(current)}
                    >
                      <Pencil className="size-4" />
                      {tx("تعديل القسم", "Edit section")}
                    </button>
                    <button
                      type="button"
                      className={cn(ICON_BUTTON, "size-11 hover:bg-[#fef3f2] hover:text-[#b42318]")}
                      onClick={() => setRemoving({ kind: "section", section: current })}
                      aria-label={tx("حذف القسم", "Delete the section")}
                      title={tx("حذف القسم", "Delete the section")}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {found ? (
              found.length === 0 ? (
                <Empty title={tx("لا توجد أصناف بهذا الاسم", "No items by that name")} />
              ) : (
                found.map((item) => row(item, null))
              )
            ) : current && current.items.length > 0 ? (
              current.items.map((item) => row(item, current))
            ) : (
              <Empty
                icon={<UtensilsCrossed className="size-6" />}
                title={tx("لا توجد أصناف في هذا القسم", "No items in this section yet")}
                action={
                  canManage ? (
                    <button type="button" className={PRIMARY} onClick={() => setItemDialog("new")}>
                      <Plus className="size-4" />
                      {tx("أضف صنفًا", "Add an item")}
                    </button>
                  ) : null
                }
              />
            )}
          </section>
        </div>
      )}

      {sectionDialog ? (
        <SectionDialog
          section={sectionDialog === "new" ? null : sectionDialog}
          onClose={() => setSectionDialog(null)}
          onSaved={(saved) => {
            setSectionDialog(null)
            setSelected(saved.id)
            loaded.reload()
          }}
        />
      ) : null}

      {itemDialog && (current || itemDialog !== "new") ? (
        <ItemDialog
          item={itemDialog === "new" ? null : itemDialog}
          sectionId={current?.id ?? sections[0]?.id ?? ""}
          sections={sections}
          onClose={() => setItemDialog(null)}
          onSaved={() => {
            setItemDialog(null)
            loaded.reload()
          }}
        />
      ) : null}

      {importing ? (
        <ImportDialog
          sections={sections}
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false)
            loaded.reload()
          }}
        />
      ) : null}

      {removing ? (
        <AppConfirmDialog
          open
          onOpenChange={(value) => !value && setRemoving(null)}
          title={
            removing.kind === "section"
              ? tx(
                  `حذف قسم «${removing.section.name}»؟`,
                  `Delete the "${removing.section.name}" section?`
                )
              : tx(`حذف «${removing.item.name}»؟`, `Delete "${removing.item.name}"?`)
          }
          description={
            removing.kind === "section"
              ? tx(
                  `سيُحذف القسم مع أصنافه (${removing.section.items.length}). لإخفائه مؤقتًا استخدم «تعديل القسم».`,
                  `The section goes with its ${removing.section.items.length} items. To hide it for a while, use Edit section.`
                )
              : tx(
                  "لإخفائه مؤقتًا استخدم زر العين بدل الحذف.",
                  "To hide it for a while, use the eye button instead."
                )
          }
          confirmLabel={tx("حذف", "Delete")}
          cancelLabel={tx("إلغاء", "Cancel")}
          confirmTone="destructive"
          loading={busy}
          onConfirm={async () => {
            await run(
              () =>
                removing.kind === "section"
                  ? menuService.removeSection(removing.section.id)
                  : menuService.removeItem(removing.item.id),
              tx("تم الحذف", "Deleted")
            )
            setRemoving(null)
          }}
        />
      ) : null}
    </MenuPage>
  )
}

function SectionDialog({
  section,
  onClose,
  onSaved,
}: {
  section: MenuSection | null
  onClose: () => void
  onSaved: (saved: MenuSection) => void
}) {
  const { ar, tx } = useTx()
  const [name, setName] = useState(section?.name ?? "")
  const [nameEn, setNameEn] = useState(section?.nameEn ?? "")
  const [timed, setTimed] = useState(Boolean(section?.availableFrom))
  const [from, setFrom] = useState(section?.availableFrom ?? "06:00")
  const [to, setTo] = useState(section?.availableTo ?? "11:00")
  const [isVisible, setIsVisible] = useState(section?.isVisible ?? true)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async () => {
    if (name.trim().length === 0)
      return setProblem(tx("اكتب اسم القسم.", "Enter the section's name."))
    const input = {
      name: name.trim(),
      nameEn: nameEn.trim() || null,
      availableFrom: timed ? from : null,
      availableTo: timed ? to : null,
      isVisible,
    }
    setSaving(true)
    try {
      onSaved(
        section
          ? await menuService.updateSection(section.id, input)
          : await menuService.createSection(input)
      )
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
      title={section ? tx("تعديل القسم", "Edit section") : tx("قسم جديد", "New section")}
      contentClassName="max-w-[34rem]"
      footer={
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
            <button type="button" className={PRIMARY} disabled={saving} onClick={() => void save()}>
              {section ? tx("حفظ", "Save") : tx("إضافة القسم", "Add section")}
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx("اسم القسم", "Section name")}>
            <input
              className={FIELD}
              autoFocus
              value={name}
              maxLength={80}
              onChange={(event) => {
                setName(event.target.value)
                setProblem(null)
              }}
              placeholder={tx("مثال: المشروبات الساخنة", "e.g. المشروبات الساخنة")}
            />
          </Field>
          <Field label={tx("الاسم بالإنجليزية", "Name in English")} optional>
            <input
              className={FIELD}
              dir="ltr"
              value={nameEn}
              maxLength={80}
              onChange={(event) => setNameEn(event.target.value)}
              placeholder="Hot drinks"
            />
          </Field>
        </div>
        <SwitchRow
          checked={timed}
          onChange={setTimed}
          label={tx("يُقدَّم في وقت محدد", "Served at set hours")}
          hint={tx(
            "مثل الفطور: يظهر القسم دائمًا، ويُطلب في وقته فقط.",
            "Like breakfast: the section always shows, and can be ordered only in its hours."
          )}
        />
        {timed ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label={tx("من", "From")}>
              <TimeChoice value={from} onChange={setFrom} />
            </Field>
            <Field label={tx("إلى", "To")}>
              <TimeChoice value={to} onChange={setTo} />
            </Field>
          </div>
        ) : null}
        <SwitchRow
          checked={isVisible}
          onChange={setIsVisible}
          label={tx("يظهر في المنيو", "Shown on the menu")}
          hint={tx(
            "أوقفه لإخفاء القسم كله دون حذفه.",
            "Switch off to hide the whole section without deleting it."
          )}
        />
      </div>
    </AppDialog>
  )
}

const EACH_CATEGORY = "__categories__"

// The cashier's products, to make menu items of. Each stays tied to its product, so its price
// follows the cashier and its stock leaves with an invoiced order.
function ImportDialog({
  sections,
  onClose,
  onDone,
}: {
  sections: MenuSection[]
  onClose: () => void
  onDone: () => void
}) {
  const { ar, tx, money } = useTx()
  const loaded = useLoad(() => menuService.products())
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [term, setTerm] = useState("")
  const [target, setTarget] = useState(EACH_CATEGORY)
  const [saving, setSaving] = useState(false)

  const products = loaded.data ?? []
  const search = term.trim().toLowerCase()
  const shown = products.filter(
    (product) =>
      !search ||
      product.name.toLowerCase().includes(search) ||
      (product.category ?? "").toLowerCase().includes(search)
  )
  const open = shown.filter((product) => !product.onMenu)
  const allPicked = open.length > 0 && open.every((product) => picked.has(product.id))

  const toggle = (product: LinkableProduct) =>
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(product.id)) next.delete(product.id)
      else next.add(product.id)
      return next
    })

  const save = async () => {
    setSaving(true)
    try {
      const result = await menuService.importProducts(
        [...picked],
        target === EACH_CATEGORY ? null : target
      )
      toast.success(
        tx(`تمت إضافة ${result.created} صنف للمنيو`, `${result.created} items added to the menu`)
      )
      onDone()
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={tx("استيراد من منتجات الكاشير", "Import cashier products")}
      description={tx(
        "كل صنف يبقى مرتبطًا بمنتجه: يتبع سعره، وينقص مخزونه عند فوترة الطلب.",
        "Each item stays tied to its product: it follows its price, and its stock goes down when an order is invoiced."
      )}
      contentClassName="max-w-[44rem]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className={cn("text-[12.5px] font-semibold", MUTED)}>
            {tx(`${picked.size} منتج محدد`, `${picked.size} selected`)}
          </span>
          <div className="flex gap-2">
            <button type="button" className={SECONDARY} onClick={onClose}>
              {tx("إلغاء", "Cancel")}
            </button>
            <button
              type="button"
              className={PRIMARY}
              disabled={saving || picked.size === 0}
              onClick={() => void save()}
            >
              {tx("إضافة للمنيو", "Add to the menu")}
            </button>
          </div>
        </div>
      }
    >
      {loaded.failed ? (
        <LoadFailed onRetry={loaded.reload} />
      ) : loaded.data === null ? (
        <Loading />
      ) : products.length === 0 ? (
        <Empty title={tx("لا توجد منتجات في الكاشير بعد", "No cashier products yet")}>
          {tx(
            "أضف منتجاتك من صفحة المنتجات، أو أضف الأصناف هنا مباشرة.",
            "Add your products on the Products page, or add items here directly."
          )}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3 pb-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-[#a3b0c6]" />
              <input
                className={cn(FIELD, "ps-9")}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                placeholder={tx("ابحث عن منتج أو تصنيف", "Find a product or category")}
              />
            </div>
            <Choice
              value={target}
              onChange={setTarget}
              ariaLabel={tx("القسم", "Section")}
              options={[
                {
                  value: EACH_CATEGORY,
                  label: tx("قسم لكل تصنيف (تلقائي)", "A section per category (automatic)"),
                },
                ...sections.map((section) => ({
                  value: section.id,
                  label: tx(`إلى قسم: ${section.name}`, `To section: ${section.name}`),
                })),
              ]}
            />
          </div>
          <label className="flex items-center gap-2.5 rounded-[12px] bg-[#f7f9fc] px-3.5 py-2.5 text-[13px] font-bold text-[#0b1738]">
            <AppCheckbox
              className="size-5"
              checked={allPicked}
              onCheckedChange={() =>
                setPicked((current) => {
                  const next = new Set(current)
                  for (const product of open) {
                    if (allPicked) next.delete(product.id)
                    else next.add(product.id)
                  }
                  return next
                })
              }
            />
            {tx(`تحديد الكل (${open.length})`, `Select all (${open.length})`)}
          </label>
          <div className="overflow-hidden rounded-[14px] border border-[#e4e9f2]">
            {shown.map((product) => (
              <label
                key={product.id}
                className={cn(
                  "flex items-center gap-3 border-b border-[#eef2f8] px-3.5 py-2.5 last:border-b-0",
                  product.onMenu ? "bg-[#fafbfd] opacity-60" : "cursor-pointer hover:bg-[#f7f9fc]"
                )}
              >
                <AppCheckbox
                  className="size-5"
                  disabled={product.onMenu}
                  checked={product.onMenu || picked.has(product.id)}
                  onCheckedChange={() => toggle(product)}
                />
                <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-[#f3f6fb] text-[#a3b0c6]">
                  {product.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the business's own picture
                    <img src={product.imageUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <ImageIcon className="size-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-[13px] font-bold", HEADING)}>
                    {product.name}
                  </span>
                  <span className={cn("block text-[11.5px]", MUTED)}>
                    {product.onMenu
                      ? tx("موجود في المنيو", "Already on the menu")
                      : (product.category ?? tx("بدون تصنيف", "No category"))}
                  </span>
                </span>
                <span className={cn("shrink-0 text-[13px] font-bold", HEADING)}>
                  {money(product.price)}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </AppDialog>
  )
}
