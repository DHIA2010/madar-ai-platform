"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { repairService, type RepairSettings } from "../services/repair.service"
import {
  AutoSendNotice,
  CHIP,
  errorText,
  FIELD,
  LABEL,
  Loading,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  SwitchRow,
  useRepairAccess,
  useTx,
} from "./shell"

export function RepairSettingsPage() {
  const { tx, ar } = useTx()
  const { canManage } = useRepairAccess()
  const [settings, setSettings] = useState<RepairSettings | null>(null)
  const [saving, setSaving] = useState(false)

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
