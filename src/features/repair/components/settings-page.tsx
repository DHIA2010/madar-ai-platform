"use client"

import { useEffect, useState } from "react"
import { Loader2, Plus, X } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { repairService, type RepairSettings } from "../services/repair.service"
import {
  ACCESSORY_LABEL,
  AddEntryChip,
  AutoSendNotice,
  CHIP,
  DEVICE_LABEL,
  entryLabel,
  errorText,
  FAULT_LABEL,
  FIELD,
  HEADING,
  LABEL,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  SwitchRow,
  useRepairAccess,
  useTx,
  withEntry,
} from "./shell"

type ListKey = "deviceTypes" | "faultTypes" | "accessories" | "brands"

const LABELS: Record<ListKey, Record<string, { ar: string; en: string }>> = {
  deviceTypes: DEVICE_LABEL,
  faultTypes: FAULT_LABEL,
  accessories: ACCESSORY_LABEL,
  brands: {},
}

export function RepairSettingsPage() {
  const { tx, ar, money } = useTx()
  const { canManage } = useRepairAccess()
  const [settings, setSettings] = useState<RepairSettings | null>(null)
  const [saving, setSaving] = useState(false)
  // A new saved part being typed.
  const [partName, setPartName] = useState("")
  const [partPrice, setPartPrice] = useState("")

  useEffect(() => {
    void repairService.settings().then(setSettings)
  }, [])

  async function save() {
    if (!settings) return
    setSaving(true)
    try {
      setSettings(await repairService.saveSettings(settings))
      toast.success(tx("حُفظت الإعدادات.", "Settings saved."))
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  const number = (
    key: "turnaroundDays" | "warrantyDays" | "unclaimedDays",
    label: string,
    hint?: string
  ) => (
    <label className="block">
      <span className={LABEL}>{label}</span>
      <input
        inputMode="numeric"
        className={FIELD}
        disabled={!canManage}
        value={String(settings?.[key] ?? "")}
        onChange={(event) =>
          setSettings((current) =>
            current
              ? { ...current, [key]: Number(event.target.value.replace(/\D/g, "")) || 0 }
              : current
          )
        }
      />
      {hint ? <span className={cn("mt-1 block text-[11.5px]", MUTED)}>{hint}</span> : null}
    </label>
  )
  const toggle = (key: "pricesIncludeTax" | "autoMessages", label: string, hint: string) => (
    <SwitchRow
      checked={Boolean(settings?.[key])}
      disabled={!canManage}
      label={label}
      hint={hint}
      onChange={(checked) =>
        setSettings((current) => (current ? { ...current, [key]: checked } : current))
      }
    />
  )

  // One of the business's lists: its entries as chips to remove, and «+ إضافة».
  const listEditor = (key: ListKey, title: string, hint: string) => {
    const entries = settings?.[key] ?? []
    const setList = (next: string[]) =>
      setSettings((current) => (current ? { ...current, [key]: next } : current))
    return (
      <div className="flex flex-col gap-2 border-t border-[#eef2f7] pt-4">
        <div>
          <h3 className={cn("text-[13.5px] font-bold", HEADING)}>{title}</h3>
          <p className={cn("text-[11.5px]", MUTED)}>{hint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entries.length === 0 ? (
            <span className={cn("text-[12px]", MUTED)}>
              {tx("لا يوجد شيء بعد، أضف ما يناسب محلك.", "Nothing yet. Add what fits your shop.")}
            </span>
          ) : null}
          {entries.map((entry) => (
            <span
              key={entry}
              className="inline-flex items-center gap-1 rounded-full border border-[#e1e7f0] bg-[#f7f9fc] py-1 ps-3 pe-1.5 text-[12.5px] font-semibold text-[#0b1738]"
            >
              {entryLabel(LABELS[key], entry, ar)}
              {canManage ? (
                <button
                  type="button"
                  onClick={() => setList(entries.filter((value) => value !== entry))}
                  className={cn("rounded-full p-0.5 hover:bg-[#e4e9f2]", MUTED)}
                  aria-label={tx("حذف", "Remove")}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </span>
          ))}
          {canManage ? (
            <AddEntryChip onAdd={(name) => setList(withEntry(LABELS[key], entries, name).list)} />
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <RepairPage title={tx("إعدادات الصيانة", "Repair settings")}>
      {!settings ? (
        <Loading />
      ) : (
        <section className={cn(PANEL, "flex max-w-3xl flex-col gap-4 p-5")}>
          <div className="grid gap-4 sm:grid-cols-3">
            {number(
              "turnaroundDays",
              tx("مدة الجاهزية (أيام)", "Turnaround (days)"),
              tx("موعد الجاهزية المقترح عند الاستلام.", "The ready date suggested at intake.")
            )}
            {number(
              "warrantyDays",
              tx("ضمان الإصلاح (أيام)", "Repair warranty (days)"),
              tx("0 بدون ضمان. يُكتب على الفاتورة.", "0 for none. Written on the invoice.")
            )}
            {number(
              "unclaimedDays",
              tx("يُعد الجهاز غير مستلم بعد (أيام)", "Unclaimed after (days)"),
              tx("بعدها يظهر في «جاهزة ولم تُستلم».", "After this it shows under Unclaimed.")
            )}
          </div>
          {toggle(
            "pricesIncludeTax",
            tx("سعر الإصلاح شامل الضريبة", "The repair price includes VAT"),
            tx(
              "كما تقوله للعميل. الفاتورة تفصل الضريبة تلقائيًا. قطع الغيار من منتجاتك تتبع إعداد المنتج.",
              "As you tell the customer. The invoice breaks VAT out. Parts from your products follow the product's own setting."
            )
          )}
          <div className="flex flex-col gap-2">
            <span className={LABEL}>
              {tx("إرسال رسائل العميل", "Sending the customer messages")}
            </span>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  [
                    "whatsapp",
                    tx("من واتساب (أختار الرقم بنفسي)", "From WhatsApp (I pick the number)"),
                  ],
                  ["auto", tx("تلقائي من رقمي التجاري", "Automatic from my business number")],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={!canManage}
                  className={CHIP(settings.messageChannel === value)}
                  onClick={() =>
                    setSettings((current) =>
                      current ? { ...current, messageChannel: value } : current
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <span className={cn("text-[11.5px]", MUTED)}>
              {settings.messageChannel === "auto"
                ? tx(
                    "تُرسل من رقمك التجاري المربوط في تطبيق «مراسلة واتساب» فقط، ولا تُرسل أبدًا من رقم مدار. تحتاج موافقة ميتا على نص كل رسالة على رقمك.",
                    "Sent only from your own number connected in the WhatsApp Messaging app, never from Madar's. Each text needs Meta's approval on your number."
                  )
                : tx(
                    "زر «واتساب» في صفحة الطلب يفتح واتساب ويب والرسالة جاهزة، وترسلها من الرقم الذي تختاره.",
                    "The WhatsApp button on the ticket opens WhatsApp Web with the message ready; send it from the number you choose."
                  )}
            </span>
            {settings.messageChannel === "auto" ? (
              <AutoSendNotice
                status={settings.autoSend}
                onUseWhatsApp={
                  canManage
                    ? () =>
                        setSettings((current) =>
                          current ? { ...current, messageChannel: "whatsapp" } : current
                        )
                    : undefined
                }
              />
            ) : null}
          </div>
          {settings.messageChannel === "auto"
            ? toggle(
                "autoMessages",
                tx("أرسلها تلقائيًا عند كل مرحلة", "Send them on their own at each stage"),
                tx(
                  "عند الاستلام وطلب الموافقة والجاهزية. وإلا تُرسل بضغطة من صفحة الطلب.",
                  "At intake, approval and ready. Otherwise send them with a tap from the ticket page."
                )
              )
            : null}
          <label className="block">
            <span className={LABEL}>{tx("شروط الإيصال", "Receipt terms")}</span>
            <textarea
              rows={3}
              disabled={!canManage}
              value={settings.receiptTerms ?? ""}
              onChange={(event) =>
                setSettings((current) =>
                  current ? { ...current, receiptTerms: event.target.value || null } : current
                )
              }
              placeholder={tx(
                "السعر النهائي بعد الفحص وبموافقتك. يُرجى الاحتفاظ بنسخة من بياناتك قبل الصيانة.",
                "The final price comes after checking, with your approval. Back up your data."
              )}
              className={cn(FIELD, "h-auto py-2.5")}
            />
            <span className={cn("mt-1 block text-[11.5px]", MUTED)}>
              {tx(
                "تُطبع أسفل إيصال استلام الجهاز.",
                "Printed at the bottom of the intake receipt."
              )}
            </span>
          </label>
          {listEditor(
            "deviceTypes",
            tx("أنواع الأجهزة", "Device types"),
            tx(
              "ما تستلمه في محلك: جوال، لابتوب، طابعة...",
              "What your shop takes in: phones, laptops, printers..."
            )
          )}
          {listEditor(
            "faultTypes",
            tx("أنواع الأعطال", "Fault types"),
            tx(
              "تظهر عند الاستلام والتسعير وفي التقارير.",
              "Shown at intake, pricing and in reports."
            )
          )}
          {listEditor(
            "accessories",
            tx("الملحقات", "Accessories"),
            tx(
              "ما قد يأتي مع الجهاز، ويُطبع على الإيصال.",
              "What may come with the device, printed on the receipt."
            )
          )}
          {listEditor(
            "brands",
            tx("الماركات", "Brands"),
            tx(
              "تظهر كاقتراحات في خانة الماركة عند الاستلام.",
              "Suggested in the brand box at intake."
            )
          )}
          <div className="flex flex-col gap-2 border-t border-[#eef2f7] pt-4">
            <div>
              <h3 className={cn("text-[13.5px] font-bold", HEADING)}>
                {tx("قطع الغيار المحفوظة", "Saved spare parts")}
              </h3>
              <p className={cn("text-[11.5px]", MUTED)}>
                {tx(
                  "قطع وأعمال بسعرها شامل الضريبة، تظهر عند إضافة قطعة للطلب مع منتجاتك. القطعة الجديدة في الطلب تُحفظ هنا تلقائيًا.",
                  "Parts and jobs with their price incl. VAT, offered on a ticket next to your products. A new part on a ticket is saved here on its own."
                )}
              </p>
            </div>
            {(settings.savedParts ?? []).length > 0 ? (
              <div className="divide-y divide-[#eef2f7] rounded-[12px] border border-[#eef2f7]">
                {settings.savedParts.map((part) => (
                  <div
                    key={part.name}
                    className="flex items-center justify-between gap-3 px-3 py-2"
                  >
                    <span className={cn("truncate text-[13px] font-semibold", HEADING)}>
                      {part.name}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={cn("text-[12.5px]", MUTED)}>{money(part.price)}</span>
                      {canManage ? (
                        <button
                          type="button"
                          aria-label={tx("حذف", "Remove")}
                          onClick={() =>
                            setSettings((current) =>
                              current
                                ? {
                                    ...current,
                                    savedParts: current.savedParts.filter(
                                      (entry) => entry !== part
                                    ),
                                  }
                                : current
                            )
                          }
                          className={cn(
                            "rounded-full p-1 hover:bg-[#fee4e2] hover:text-[#b42318]",
                            MUTED
                          )}
                        >
                          <X className="size-3.5" />
                        </button>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <input
                  value={partName}
                  onChange={(event) => setPartName(event.target.value)}
                  maxLength={60}
                  placeholder={tx(
                    "اسم القطعة، مثل: شاشة iPhone 13",
                    "Part name, e.g. iPhone 13 screen"
                  )}
                  className={cn(FIELD, "min-w-0 flex-1")}
                />
                <input
                  value={partPrice}
                  onChange={(event) => setPartPrice(event.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  placeholder={tx("السعر", "Price")}
                  className={cn(FIELD, "w-28")}
                />
                <button
                  type="button"
                  disabled={!partName.trim() || !partPrice.trim()}
                  onClick={() => {
                    const name = partName.trim()
                    setSettings((current) =>
                      current
                        ? {
                            ...current,
                            savedParts: [
                              ...current.savedParts.filter(
                                (entry) => entry.name.trim().toLowerCase() !== name.toLowerCase()
                              ),
                              { name, price: Number(partPrice) },
                            ],
                          }
                        : current
                    )
                    setPartName("")
                    setPartPrice("")
                  }}
                  className="inline-flex h-11 items-center gap-1 rounded-[12px] border border-dashed border-[#2563eb] px-4 text-[13px] font-semibold text-[#2563eb] disabled:opacity-50"
                >
                  <Plus className="size-4" />
                  {tx("إضافة", "Add")}
                </button>
              </div>
            ) : null}
          </div>
          <p className={cn("text-[11.5px]", MUTED)}>
            {tx(
              "حذف نوع من القائمة لا يغيّر الطلبات القديمة. ويمكن إضافة نوع جديد أيضًا من شاشة «استلام جهاز».",
              "Removing an entry doesn't change older tickets. You can also add a new one from Receive a device."
            )}
          </p>
          {canManage ? (
            <button
              type="button"
              className={cn(PRIMARY, "self-start")}
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {tx("حفظ", "Save")}
            </button>
          ) : null}
        </section>
      )}
    </RepairPage>
  )
}
