"use client"

// Adding or editing one item of the menu: its picture and names, price and calories, what it
// contains, and its option groups (a size to choose, extras to add).

import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { AppDialog } from "@/components/app"

import { menuService } from "../services/menu.service"
import type {
  MenuItem,
  MenuItemInput,
  MenuSection,
  OptionChoice,
  OptionGroup,
} from "../types/menu.types"
import {
  ALLERGENS,
  AREA,
  CHIP,
  Choice,
  errorText,
  FIELD,
  Field,
  HEADING,
  ICON_BUTTON,
  ImageField,
  MUTED,
  PRIMARY,
  SECONDARY,
  SwitchRow,
  TAGS,
  useTx,
} from "./shell"

const newId = () => Math.random().toString(36).slice(2, 10)

// A number typed by hand: Arabic digits and a comma for the decimal point are understood.
const toNumber = (raw: string) => {
  const latin = raw
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[٫,]/g, ".")
    .trim()
  if (latin === "") return null
  const value = Number(latin)
  return Number.isFinite(value) && value >= 0 ? value : Number.NaN
}

interface Draft {
  sectionId: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  price: string
  comparePrice: string
  calories: string
  imageUrl: string | null
  allergens: string[]
  tags: string[]
  optionGroups: Array<
    Omit<OptionGroup, "choices" | "max"> & {
      max: string
      choices: Array<Omit<OptionChoice, "price"> & { price: string }>
    }
  >
  isVisible: boolean
  isAvailable: boolean
}

const draftOf = (item: MenuItem | null, sectionId: string): Draft => ({
  sectionId: item?.sectionId ?? sectionId,
  name: item?.name ?? "",
  nameEn: item?.nameEn ?? "",
  description: item?.description ?? "",
  descriptionEn: item?.descriptionEn ?? "",
  price: item ? String(item.price) : "",
  comparePrice: item?.comparePrice ? String(item.comparePrice) : "",
  calories: item?.calories !== null && item?.calories !== undefined ? String(item.calories) : "",
  imageUrl: item?.imageUrl ?? null,
  allergens: item?.allergens ?? [],
  tags: item?.tags ?? [],
  optionGroups: (item?.optionGroups ?? []).map((group) => ({
    ...group,
    max: group.max ? String(group.max) : "",
    choices: group.choices.map((choice) => ({
      ...choice,
      price: choice.price ? String(choice.price) : "",
    })),
  })),
  isVisible: item?.isVisible ?? true,
  isAvailable: item?.isAvailable ?? true,
})

export function ItemDialog({
  item,
  sectionId,
  sections,
  onClose,
  onSaved,
}: {
  // The item being edited; null for a new one in `sectionId`.
  item: MenuItem | null
  sectionId: string
  sections: MenuSection[]
  onClose: () => void
  onSaved: () => void
}) {
  const { ar, tx } = useTx()
  const [draft, setDraft] = useState<Draft>(() => draftOf(item, sectionId))
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setProblem(null)
    setDraft((current) => ({ ...current, [key]: value }))
  }
  const toggleIn = (key: "allergens" | "tags", code: string) =>
    set(
      key,
      draft[key].includes(code)
        ? draft[key].filter((entry) => entry !== code)
        : [...draft[key], code]
    )

  const setGroup = (id: string, patch: Partial<Draft["optionGroups"][number]>) =>
    set(
      "optionGroups",
      draft.optionGroups.map((group) => (group.id === id ? { ...group, ...patch } : group))
    )
  const setChoice = (
    groupId: string,
    choiceId: string,
    patch: Partial<Draft["optionGroups"][number]["choices"][number]>
  ) =>
    setGroup(groupId, {
      choices: (draft.optionGroups.find((group) => group.id === groupId)?.choices ?? []).map(
        (choice) => (choice.id === choiceId ? { ...choice, ...patch } : choice)
      ),
    })
  const addGroup = (kind: "sizes" | "extras" | "empty") => {
    const choice = (name: string, nameEn: string) => ({ id: newId(), name, nameEn, price: "" })
    const group: Draft["optionGroups"][number] =
      kind === "sizes"
        ? {
            id: newId(),
            name: "الحجم",
            nameEn: "Size",
            type: "single",
            required: true,
            max: "",
            choices: [choice("صغير", "Small"), choice("وسط", "Medium"), choice("كبير", "Large")],
          }
        : kind === "extras"
          ? {
              id: newId(),
              name: "إضافات",
              nameEn: "Extras",
              type: "multi",
              required: false,
              max: "",
              choices: [choice("", "")],
            }
          : {
              id: newId(),
              name: "",
              nameEn: "",
              type: "single",
              required: false,
              max: "",
              choices: [choice("", "")],
            }
    set("optionGroups", [...draft.optionGroups, group])
  }

  const save = async () => {
    const price = toNumber(draft.price)
    const comparePrice = toNumber(draft.comparePrice)
    const calories = toNumber(draft.calories)
    if (draft.name.trim().length === 0)
      return setProblem(tx("اكتب اسم الصنف.", "Enter the item's name."))
    if (price === null || Number.isNaN(price))
      return setProblem(tx("اكتب سعر الصنف.", "Enter the item's price."))
    if (Number.isNaN(comparePrice) || Number.isNaN(calories)) {
      return setProblem(tx("راجع الأرقام المدخلة.", "Check the numbers you entered."))
    }
    const optionGroups: OptionGroup[] = []
    for (const group of draft.optionGroups) {
      const choices = group.choices.filter((choice) => choice.name.trim().length > 0)
      if (group.name.trim().length === 0 && choices.length === 0) continue
      if (group.name.trim().length === 0) {
        return setProblem(tx("اكتب اسم مجموعة الخيارات.", "Name the option group."))
      }
      if (choices.length === 0) {
        return setProblem(
          tx(
            `أضف خيارًا واحدًا على الأقل في «${group.name}».`,
            `Add at least one choice to "${group.name}".`
          )
        )
      }
      const prices = choices.map((choice) => toNumber(choice.price))
      if (prices.some((value) => Number.isNaN(value))) {
        return setProblem(tx("راجع أسعار الخيارات.", "Check the choices' prices."))
      }
      const max = toNumber(group.max)
      optionGroups.push({
        id: group.id,
        name: group.name.trim(),
        nameEn: group.nameEn?.trim() || null,
        type: group.type,
        required: group.required,
        max: group.type === "multi" && max && !Number.isNaN(max) ? Math.round(max) : null,
        choices: choices.map((choice, index) => ({
          id: choice.id,
          name: choice.name.trim(),
          nameEn: choice.nameEn?.trim() || null,
          price: prices[index] ?? 0,
        })),
      })
    }
    const input: MenuItemInput = {
      sectionId: draft.sectionId,
      name: draft.name.trim(),
      nameEn: draft.nameEn.trim() || null,
      description: draft.description.trim() || null,
      descriptionEn: draft.descriptionEn.trim() || null,
      price,
      comparePrice: comparePrice || null,
      imageUrl: draft.imageUrl,
      calories: calories === null ? null : Math.round(calories),
      allergens: draft.allergens,
      tags: draft.tags,
      optionGroups,
      isVisible: draft.isVisible,
      isAvailable: draft.isAvailable,
    }
    setSaving(true)
    try {
      if (item) await menuService.updateItem(item.id, input)
      else await menuService.createItem(input)
      toast.success(item ? tx("تم حفظ الصنف", "Item saved") : tx("تمت إضافة الصنف", "Item added"))
      onSaved()
    } catch (error) {
      setProblem(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  const numeric = { inputMode: "decimal" as const, dir: "ltr" as const }

  return (
    <AppDialog
      open
      onOpenChange={(value) => !value && onClose()}
      title={item ? tx("تعديل الصنف", "Edit item") : tx("صنف جديد", "New item")}
      contentClassName="max-w-[52rem]"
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
              {item ? tx("حفظ", "Save") : tx("إضافة الصنف", "Add item")}
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5 pb-1">
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="shrink-0">
            <span className="mb-1.5 block text-[12.5px] font-semibold text-[#344054]">
              {tx("الصورة", "Picture")}
            </span>
            <ImageField
              shape="square"
              value={draft.imageUrl}
              onChange={(next) => set("imageUrl", next)}
              label={tx("اختر صورة", "Choose a picture")}
            />
            <p className={cn("mt-1.5 w-[132px] text-[11px] leading-4", MUTED)}>
              {tx("الأصناف المصوّرة تُطلب أكثر.", "Items with pictures sell more.")}
            </p>
          </div>
          <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
            <Field label={tx("اسم الصنف", "Item name")}>
              <input
                className={FIELD}
                value={draft.name}
                maxLength={120}
                autoFocus={!item}
                onChange={(event) => set("name", event.target.value)}
                placeholder={tx("مثال: لاتيه", "e.g. لاتيه")}
              />
            </Field>
            <Field label={tx("الاسم بالإنجليزية", "Name in English")} optional>
              <input
                className={FIELD}
                dir="ltr"
                value={draft.nameEn}
                maxLength={120}
                onChange={(event) => set("nameEn", event.target.value)}
                placeholder="Latte"
              />
            </Field>
            <Field label={tx("القسم", "Section")}>
              <Choice
                value={draft.sectionId}
                onChange={(next) => set("sectionId", next)}
                options={sections.map((section) => ({ value: section.id, label: section.name }))}
              />
            </Field>
            <Field
              label={tx("السعر (شامل الضريبة)", "Price (VAT included)")}
              hint={
                item?.productId
                  ? tx(
                      "مرتبط بمنتج في الكاشير: يتبع سعره عند تغييره هناك.",
                      "Linked to a cashier product: follows its price when changed there."
                    )
                  : undefined
              }
            >
              <input
                className={FIELD}
                {...numeric}
                value={draft.price}
                onChange={(event) => set("price", event.target.value)}
                placeholder="0.00"
              />
            </Field>
            <Field
              label={tx("السعر قبل العرض", "Price before the offer")}
              optional
              hint={tx("يظهر مشطوبًا بجانب السعر.", "Shown struck through beside the price.")}
            >
              <input
                className={FIELD}
                {...numeric}
                value={draft.comparePrice}
                onChange={(event) => set("comparePrice", event.target.value)}
                placeholder="0.00"
              />
            </Field>
            <Field label={tx("السعرات الحرارية", "Calories")} optional>
              <input
                className={FIELD}
                {...numeric}
                inputMode="numeric"
                value={draft.calories}
                onChange={(event) => set("calories", event.target.value)}
                placeholder="250"
              />
            </Field>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx("الوصف", "Description")} optional>
            <textarea
              className={AREA}
              value={draft.description}
              maxLength={600}
              onChange={(event) => set("description", event.target.value)}
              placeholder={tx(
                "المكوّنات وطريقة التقديم في سطر أو سطرين.",
                "Ingredients and how it's served, in a line or two."
              )}
            />
          </Field>
          <Field label={tx("الوصف بالإنجليزية", "Description in English")} optional>
            <textarea
              className={AREA}
              dir="ltr"
              value={draft.descriptionEn}
              maxLength={600}
              onChange={(event) => set("descriptionEn", event.target.value)}
            />
          </Field>
        </div>

        <div>
          <p className={cn("mb-2 text-[13px] font-bold", HEADING)}>{tx("شارات الصنف", "Badges")}</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(TAGS).map(([code, tag]) => (
              <button
                key={code}
                type="button"
                className={CHIP(draft.tags.includes(code))}
                onClick={() => toggleIn("tags", code)}
              >
                <span>{tag.icon}</span>
                {tx(tag.ar, tag.en)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className={cn("mb-2 text-[13px] font-bold", HEADING)}>
            {tx("مسببات الحساسية", "Allergens")}
          </p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(ALLERGENS).map(([code, allergen]) => (
              <button
                key={code}
                type="button"
                className={CHIP(draft.allergens.includes(code))}
                onClick={() => toggleIn("allergens", code)}
              >
                <span>{allergen.icon}</span>
                {tx(allergen.ar, allergen.en)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className={cn("text-[13px] font-bold", HEADING)}>
                {tx("الأحجام والإضافات", "Sizes and extras")}
              </p>
              <p className={cn("text-[12px]", MUTED)}>
                {tx(
                  "ما يختاره العميل عند الطلب. سعر الخيار يُضاف على سعر الصنف.",
                  "What the customer chooses when ordering. A choice's price is added to the item's."
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={cn(SECONDARY, "h-9 px-3")}
                onClick={() => addGroup("sizes")}
              >
                <Plus className="size-4" />
                {tx("أحجام", "Sizes")}
              </button>
              <button
                type="button"
                className={cn(SECONDARY, "h-9 px-3")}
                onClick={() => addGroup("extras")}
              >
                <Plus className="size-4" />
                {tx("إضافات", "Extras")}
              </button>
              <button
                type="button"
                className={cn(SECONDARY, "h-9 px-3")}
                onClick={() => addGroup("empty")}
              >
                <Plus className="size-4" />
                {tx("مجموعة أخرى", "Another group")}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            {draft.optionGroups.map((group) => (
              <div
                key={group.id}
                className="rounded-[14px] border border-[#e4e9f2] bg-[#fafbfd] p-3.5"
              >
                <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <input
                    className={FIELD}
                    value={group.name}
                    maxLength={80}
                    onChange={(event) => setGroup(group.id, { name: event.target.value })}
                    placeholder={tx("اسم المجموعة: الحجم", "Group name: الحجم")}
                  />
                  <input
                    className={FIELD}
                    dir="ltr"
                    value={group.nameEn ?? ""}
                    maxLength={80}
                    onChange={(event) => setGroup(group.id, { nameEn: event.target.value })}
                    placeholder="Size"
                  />
                  <button
                    type="button"
                    className={cn(
                      ICON_BUTTON,
                      "size-11 text-[#b42318] hover:bg-[#fef3f2] hover:text-[#b42318]"
                    )}
                    aria-label={tx("حذف المجموعة", "Remove the group")}
                    title={tx("حذف المجموعة", "Remove the group")}
                    onClick={() =>
                      set(
                        "optionGroups",
                        draft.optionGroups.filter((entry) => entry.id !== group.id)
                      )
                    }
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={CHIP(group.type === "single")}
                    onClick={() => setGroup(group.id, { type: "single" })}
                  >
                    {tx("اختيار واحد", "One choice")}
                  </button>
                  <button
                    type="button"
                    className={CHIP(group.type === "multi")}
                    onClick={() => setGroup(group.id, { type: "multi" })}
                  >
                    {tx("عدة اختيارات", "Several choices")}
                  </button>
                  <button
                    type="button"
                    className={CHIP(group.required)}
                    onClick={() => setGroup(group.id, { required: !group.required })}
                  >
                    {group.required ? tx("إجباري", "Required") : tx("اختياري", "Optional")}
                  </button>
                  {group.type === "multi" ? (
                    <label className="flex items-center gap-2 text-[12.5px] font-semibold text-[#344054]">
                      {tx("الحد الأقصى", "At most")}
                      <input
                        className={cn(FIELD, "h-10 w-20")}
                        inputMode="numeric"
                        dir="ltr"
                        value={group.max}
                        onChange={(event) => setGroup(group.id, { max: event.target.value })}
                        placeholder="∞"
                      />
                    </label>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-col gap-2">
                  {group.choices.map((choice) => (
                    <div
                      key={choice.id}
                      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6.5rem_auto] items-center gap-2"
                    >
                      <input
                        className={FIELD}
                        value={choice.name}
                        maxLength={80}
                        onChange={(event) =>
                          setChoice(group.id, choice.id, { name: event.target.value })
                        }
                        placeholder={tx("الخيار: كبير", "Choice: كبير")}
                      />
                      <input
                        className={FIELD}
                        dir="ltr"
                        value={choice.nameEn ?? ""}
                        maxLength={80}
                        onChange={(event) =>
                          setChoice(group.id, choice.id, { nameEn: event.target.value })
                        }
                        placeholder="Large"
                      />
                      <input
                        className={FIELD}
                        {...numeric}
                        value={choice.price}
                        onChange={(event) =>
                          setChoice(group.id, choice.id, { price: event.target.value })
                        }
                        placeholder={tx("+ السعر", "+ price")}
                        aria-label={tx("سعر الخيار", "The choice's price")}
                      />
                      <button
                        type="button"
                        className={ICON_BUTTON}
                        disabled={group.choices.length === 1}
                        aria-label={tx("حذف الخيار", "Remove the choice")}
                        onClick={() =>
                          setGroup(group.id, {
                            choices: group.choices.filter((entry) => entry.id !== choice.id),
                          })
                        }
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="inline-flex h-10 w-fit items-center gap-1.5 rounded-full border border-dashed border-[#2563eb] px-4 text-[13px] font-semibold text-[#2563eb]"
                    onClick={() =>
                      setGroup(group.id, {
                        choices: [
                          ...group.choices,
                          { id: newId(), name: "", nameEn: "", price: "" },
                        ],
                      })
                    }
                  >
                    <Plus className="size-4" />
                    {tx("خيار", "Choice")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <SwitchRow
            checked={draft.isAvailable}
            onChange={(next) => set("isAvailable", next)}
            label={tx("متوفر الآن", "Available now")}
            hint={tx(
              "أوقفه عند نفاد الصنف: يظهر «نفذ» ولا يمكن طلبه.",
              "Switch off when it runs out: it shows as sold out and can't be ordered."
            )}
          />
          <SwitchRow
            checked={draft.isVisible}
            onChange={(next) => set("isVisible", next)}
            label={tx("يظهر في المنيو", "Shown on the menu")}
            hint={tx(
              "أوقفه لإخفاء الصنف دون حذفه.",
              "Switch off to hide the item without deleting it."
            )}
          />
        </div>
      </div>
    </AppDialog>
  )
}
