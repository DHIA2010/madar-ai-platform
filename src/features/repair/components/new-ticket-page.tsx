"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Check, Eye, EyeOff, Loader2, Smartphone } from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { type DeviceType, type FaultType, repairService } from "../services/repair.service"
import {
  ACCESSORY_SUGGESTIONS,
  BRAND_SUGGESTIONS,
  CHIP,
  Choice,
  DateTimeField,
  DEVICE_LABEL,
  errorText,
  FAULT_LABEL,
  FIELD,
  HEADING,
  LABEL,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  SECONDARY,
  SwitchRow,
  useRepairAccess,
  useTx,
} from "./shell"

const DEVICE_TYPES: DeviceType[] = [
  "phone",
  "tablet",
  "laptop",
  "computer",
  "watch",
  "console",
  "other",
]

// Receiving a device: who it belongs to, what it is, what came with it and how it looks, the
// complaint, an estimate and a ready date, the technician, and a deposit. Saving prints the
// customer's receipt with the ticket number.
export function RepairNewTicketPage() {
  const { tx, ar, money } = useTx()
  const router = useRouter()
  const { canManage } = useRepairAccess()
  const [staff, setStaff] = useState<Array<{ userId: string; name: string }>>([])
  const [methods, setMethods] = useState<Array<{ code: string; name: string }>>([])

  const [phone, setPhone] = useState("")
  const [name, setName] = useState("")
  const [deviceType, setDeviceType] = useState<DeviceType>("phone")
  const [brand, setBrand] = useState("")
  const [model, setModel] = useState("")
  const [serial, setSerial] = useState("")
  const [color, setColor] = useState("")
  const [passcode, setPasscode] = useState("")
  const [showPasscode, setShowPasscode] = useState(false)
  const [accessories, setAccessories] = useState<string[]>([])
  const [otherAccessory, setOtherAccessory] = useState("")
  const [condition, setCondition] = useState("")
  const [issue, setIssue] = useState("")
  const [fault, setFault] = useState<FaultType | "">("")
  const [estimate, setEstimate] = useState("")
  const [promisedAt, setPromisedAt] = useState("")
  const [technician, setTechnician] = useState("")
  const [notes, setNotes] = useState("")
  const [deposit, setDeposit] = useState("")
  const [method, setMethod] = useState("")
  const [printAfter, setPrintAfter] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void repairService
      .settings()
      .then((loaded) => {
        setPromisedAt(new Date(Date.now() + loaded.turnaroundDays * 86_400_000).toISOString())
      })
      .catch(() => undefined)
    void repairService
      .staff()
      .then(setStaff)
      .catch(() => undefined)
    void repairService
      .paymentMethods()
      .then((items) => {
        setMethods(items)
        setMethod((current) => current || items[0]?.code || "")
      })
      .catch(() => undefined)
  }, [])

  const accessoryLabel = (entry: { ar: string; en: string }) => (ar ? entry.ar : entry.en)
  function toggleAccessory(label: string) {
    setAccessories((current) =>
      current.includes(label) ? current.filter((entry) => entry !== label) : [...current, label]
    )
  }

  async function save() {
    if (!issue.trim()) {
      toast.error(tx("اكتب مشكلة الجهاز.", "Describe the problem."))
      return
    }
    const depositAmount = Number(deposit) || 0
    if (depositAmount > 0 && !phone.trim()) {
      toast.error(tx("العربون يحتاج جوال العميل.", "A deposit needs the customer's mobile."))
      return
    }
    if (depositAmount > 0 && !method) {
      toast.error(tx("اختر طريقة دفع العربون.", "Choose how the deposit was paid."))
      return
    }
    setSaving(true)
    try {
      const extra = otherAccessory.trim()
      const ticket = await repairService.create({
        customerName: name.trim() || null,
        customerPhone: phone.trim() || null,
        deviceType,
        brand: brand.trim() || null,
        model: model.trim() || null,
        serialNumber: serial.trim() || null,
        color: color.trim() || null,
        passcode: passcode.trim() || null,
        accessories: extra ? [...accessories, extra] : accessories,
        deviceCondition: condition.trim() || null,
        issue: issue.trim(),
        faultType: fault || null,
        estimate: estimate.trim() ? Number(estimate) : null,
        promisedAt: promisedAt || null,
        technicianUserId: technician || null,
        notes: notes.trim() || null,
        deposit: depositAmount > 0 ? { amount: depositAmount, paymentMethodCode: method } : null,
      })
      toast.success(
        ticket.messageSent === "sent"
          ? tx(
              `استُلم الجهاز برقم ${ticket.ticketNumber}، وأُرسلت رسالة للعميل.`,
              `Received as ${ticket.ticketNumber}, and the customer got a message.`
            )
          : tx(`استُلم الجهاز برقم ${ticket.ticketNumber}.`, `Received as ${ticket.ticketNumber}.`)
      )
      // The ticket page prints the customer's receipt as it opens.
      router.push(`${ROUTES.repairTicket(ticket.id)}${printAfter ? "&print=1" : ""}`)
    } catch (error) {
      toast.error(errorText(error, ar))
    } finally {
      setSaving(false)
    }
  }

  const section = (title: string, children: React.ReactNode, hint?: string) => (
    <section className={cn(PANEL, "flex flex-col gap-4 p-5")}>
      <div>
        <h2 className={cn("text-[15px] font-extrabold", HEADING)}>{title}</h2>
        {hint ? <p className={cn("mt-0.5 text-[12px]", MUTED)}>{hint}</p> : null}
      </div>
      {children}
    </section>
  )

  return (
    <RepairPage
      title={tx("استلام جهاز", "Receive a device")}
      subtitle={tx(
        "سجّل الجهاز ومشكلته، واطبع للعميل إيصالًا برقم الطلب.",
        "Record the device and its problem, and print the customer a receipt with the ticket number."
      )}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-4">
          {section(
            tx("العميل", "Customer"),
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <span className={LABEL}>{tx("جوال العميل", "Customer mobile")}</span>
                <input
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="05XXXXXXXX"
                  inputMode="tel"
                  dir="ltr"
                  className={FIELD}
                />
              </label>
              <label>
                <span className={LABEL}>{tx("اسم العميل", "Customer name")}</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className={FIELD}
                />
              </label>
            </div>,
            tx(
              "بالجوال يُربط الطلب بالعميل ورصيده، وتصله رسائل الحالة.",
              "The mobile links the ticket to the customer and their balance, and gets the status messages."
            )
          )}

          {section(
            tx("الجهاز", "Device"),
            <>
              <div className="flex flex-wrap gap-2">
                {DEVICE_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={CHIP(deviceType === type)}
                    onClick={() => setDeviceType(type)}
                  >
                    {ar ? DEVICE_LABEL[type].ar : DEVICE_LABEL[type].en}
                  </button>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  <span className={LABEL}>{tx("الماركة", "Brand")}</span>
                  <input
                    value={brand}
                    onChange={(event) => setBrand(event.target.value)}
                    list="repair-brands"
                    placeholder="Apple, Samsung..."
                    className={FIELD}
                  />
                  <datalist id="repair-brands">
                    {BRAND_SUGGESTIONS.map((entry) => (
                      <option key={entry} value={entry} />
                    ))}
                  </datalist>
                </label>
                <label>
                  <span className={LABEL}>{tx("الموديل", "Model")}</span>
                  <input
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder="iPhone 13, Galaxy S23..."
                    className={FIELD}
                  />
                </label>
                <label>
                  <span className={LABEL}>{tx("الرقم التسلسلي أو IMEI", "Serial or IMEI")}</span>
                  <input
                    value={serial}
                    onChange={(event) => setSerial(event.target.value)}
                    dir="ltr"
                    className={FIELD}
                  />
                </label>
                <label>
                  <span className={LABEL}>{tx("اللون", "Colour")}</span>
                  <input
                    value={color}
                    onChange={(event) => setColor(event.target.value)}
                    className={FIELD}
                  />
                </label>
                <label className="sm:col-span-2">
                  <span className={LABEL}>
                    {tx("رمز قفل الشاشة (اختياري)", "Screen lock code (optional)")}
                  </span>
                  <div className="relative">
                    <input
                      value={passcode}
                      onChange={(event) => setPasscode(event.target.value)}
                      type={showPasscode ? "text" : "password"}
                      autoComplete="off"
                      dir="ltr"
                      className={cn(FIELD, "pe-11")}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasscode((value) => !value)}
                      className={cn("absolute inset-y-0 end-3 my-auto", MUTED)}
                      aria-label={tx("إظهار الرمز", "Show code")}
                    >
                      {showPasscode ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <span className={cn("mt-1 block text-[11.5px]", MUTED)}>
                    {tx(
                      "فقط إذا وافق العميل، لفحص الجهاز بعد الإصلاح.",
                      "Only if the customer agrees, to test the device after the repair."
                    )}
                  </span>
                </label>
              </div>
            </>
          )}

          {section(
            tx("الملحقات وحالة الجهاز", "Accessories and condition"),
            <>
              <div className="flex flex-wrap gap-2">
                {ACCESSORY_SUGGESTIONS.map((entry) => {
                  const label = accessoryLabel(entry)
                  const on = accessories.includes(label)
                  return (
                    <button
                      key={label}
                      type="button"
                      className={CHIP(on)}
                      onClick={() => toggleAccessory(label)}
                    >
                      {on ? <Check className="me-1 inline size-3.5" /> : null}
                      {label}
                    </button>
                  )
                })}
              </div>
              <input
                value={otherAccessory}
                onChange={(event) => setOtherAccessory(event.target.value)}
                placeholder={tx("ملحق آخر", "Something else")}
                className={FIELD}
              />
              <label>
                <span className={LABEL}>
                  {tx("حالة الجهاز عند الاستلام", "Condition as received")}
                </span>
                <textarea
                  value={condition}
                  onChange={(event) => setCondition(event.target.value)}
                  rows={2}
                  placeholder={tx(
                    "خدوش، كسر في الشاشة، انحناء...",
                    "Scratches, a cracked screen, a bend..."
                  )}
                  className={cn(FIELD, "h-auto py-2.5")}
                />
              </label>
            </>,
            tx(
              "ما يُسجّل هنا يُطبع على إيصال العميل.",
              "What you record here is printed on the customer's receipt."
            )
          )}

          {section(
            tx("المشكلة", "Problem"),
            <>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(FAULT_LABEL) as FaultType[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={CHIP(fault === key)}
                    onClick={() => setFault((current) => (current === key ? "" : key))}
                  >
                    {ar ? FAULT_LABEL[key].ar : FAULT_LABEL[key].en}
                  </button>
                ))}
              </div>
              <textarea
                value={issue}
                onChange={(event) => setIssue(event.target.value)}
                rows={3}
                placeholder={tx("ماذا يشتكي العميل؟", "What is the customer's complaint?")}
                className={cn(FIELD, "h-auto py-2.5")}
              />
            </>
          )}
        </div>

        <div className="flex flex-col gap-4">
          {section(
            tx("الموعد والفني", "Date and technician"),
            <>
              <label>
                <span className={LABEL}>{tx("السعر التقديري", "Estimated price")}</span>
                <input
                  value={estimate}
                  onChange={(event) => setEstimate(event.target.value.replace(/[^\d.]/g, ""))}
                  inputMode="decimal"
                  placeholder="0.00"
                  className={FIELD}
                />
                <span className={cn("mt-1 block text-[11.5px]", MUTED)}>
                  {tx(
                    "يُطبع على الإيصال كتقدير، والسعر النهائي بعد الفحص.",
                    "Printed as an estimate; the final price comes after checking."
                  )}
                </span>
              </label>
              <div>
                <span className={LABEL}>{tx("موعد الجاهزية", "Ready by")}</span>
                <DateTimeField value={promisedAt} onChange={setPromisedAt} />
              </div>
              <div>
                <span className={LABEL}>{tx("الفني", "Technician")}</span>
                <Choice
                  value={technician}
                  onChange={setTechnician}
                  options={[
                    { value: "", label: tx("بدون", "None") },
                    ...staff.map((person) => ({ value: person.userId, label: person.name })),
                  ]}
                />
              </div>
              <label>
                <span className={LABEL}>{tx("ملاحظات داخلية", "Internal notes")}</span>
                <textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  rows={2}
                  className={cn(FIELD, "h-auto py-2.5")}
                />
              </label>
            </>
          )}

          {section(
            tx("العربون", "Deposit"),
            <>
              <input
                value={deposit}
                onChange={(event) => setDeposit(event.target.value.replace(/[^\d.]/g, ""))}
                inputMode="decimal"
                placeholder="0.00"
                className={FIELD}
              />
              {Number(deposit) > 0 ? (
                <Choice
                  value={method}
                  onChange={setMethod}
                  options={methods.map((entry) => ({ value: entry.code, label: entry.name }))}
                  placeholder={tx("طريقة الدفع", "Payment method")}
                />
              ) : null}
            </>,
            tx(
              "يُضاف لرصيد العميل ويُخصم من الفاتورة عند التسليم.",
              "Goes onto the customer's balance and comes off the invoice at pickup."
            )
          )}

          <div className={cn(PANEL, "flex flex-col gap-3 p-5")}>
            <SwitchRow
              checked={printAfter}
              onChange={setPrintAfter}
              label={tx("طباعة إيصال العميل", "Print the customer's receipt")}
              hint={tx("بعد الحفظ مباشرة.", "Right after saving.")}
            />
            {Number(deposit) > 0 ? (
              <p className={cn("text-[12.5px]", MUTED)}>
                {tx("عربون", "Deposit")} {money(Number(deposit))}
              </p>
            ) : null}
            <button
              type="button"
              disabled={!canManage || saving}
              onClick={() => void save()}
              className={PRIMARY}
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Smartphone className="size-4" />
              )}
              {tx("استلام الجهاز", "Receive the device")}
            </button>
            <button type="button" className={SECONDARY} onClick={() => router.push(ROUTES.repair)}>
              {tx("إلغاء", "Cancel")}
            </button>
          </div>
        </div>
      </div>
    </RepairPage>
  )
}
