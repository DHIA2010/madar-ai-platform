"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Search,
  Smartphone,
  UserPlus,
  Users,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"
import { ROUTES } from "@/constants/routes"

import { type RepairCustomer, repairService, type RepairSettings } from "../services/repair.service"
import {
  ACCESSORY_LABEL,
  AddEntryChip,
  Choice,
  DateTimeField,
  DEVICE_LABEL,
  EntryChip,
  entryLabel,
  errorText,
  FAULT_LABEL,
  FIELD,
  HEADING,
  LABEL,
  ListInput,
  MUTED,
  PANEL,
  PRIMARY,
  RepairPage,
  SECONDARY,
  showAutoSendProblem,
  SwitchRow,
  useRepairAccess,
  useTx,
  withEntry,
} from "./shell"

type ListKey = "deviceTypes" | "faultTypes" | "accessories" | "brands"
const LIST_LABELS: Record<ListKey, Record<string, { ar: string; en: string }>> = {
  deviceTypes: DEVICE_LABEL,
  faultTypes: FAULT_LABEL,
  accessories: ACCESSORY_LABEL,
  brands: {},
}

// Receiving a device: who it belongs to, what it is, what came with it and how it looks, the
// complaint, an estimate and a ready date, the technician, and a deposit. Saving prints the
// customer's receipt with the ticket number.
export function RepairNewTicketPage() {
  const { tx, ar, money } = useTx()
  const router = useRouter()
  const { canManage } = useRepairAccess()
  const [staff, setStaff] = useState<Array<{ userId: string; name: string }>>([])
  const [methods, setMethods] = useState<Array<{ code: string; name: string }>>([])
  // The business's own lists (repair settings), and a new entry added here goes into them too.
  const [lists, setLists] = useState<Pick<RepairSettings, ListKey> | null>(null)

  // The customer: one picked from the customers app, or a new one (saved into it on intake).
  const [customer, setCustomer] = useState<RepairCustomer | null>(null)
  const [newCustomer, setNewCustomer] = useState(false)
  const [search, setSearch] = useState("")
  const [results, setResults] = useState<RepairCustomer[]>([])
  const [searching, setSearching] = useState(false)
  // The customer list is open (on a click in the box, or while typing).
  const [listOpen, setListOpen] = useState(false)
  const [phone, setPhone] = useState("")
  const [name, setName] = useState("")
  const [deviceType, setDeviceType] = useState("")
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
  const [fault, setFault] = useState("")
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
        setLists({
          deviceTypes: loaded.deviceTypes,
          faultTypes: loaded.faultTypes,
          accessories: loaded.accessories,
          brands: loaded.brands,
        })
        setDeviceType((current) => current || loaded.deviceTypes[0] || "")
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

  // The customers while the list is open: all of them (first 30 by name) until something is
  // typed, then those matching, a moment after typing stops.
  useEffect(() => {
    if (!listOpen) return
    const term = search.trim()
    const timer = setTimeout(
      () => {
        setSearching(true)
        void repairService
          .customers(term)
          .then(setResults)
          .catch(() => setResults([]))
          .finally(() => setSearching(false))
      },
      term ? 250 : 0
    )
    return () => clearTimeout(timer)
  }, [search, listOpen])

  function pickCustomer(picked: RepairCustomer) {
    setCustomer(picked)
    setSearch("")
    setResults([])
    setListOpen(false)
  }

  function startNewCustomer() {
    // What was typed in the search becomes the new customer's mobile or name.
    const typed = search.trim()
    if (typed) {
      if (/^[\d\s+()-]+$/.test(typed)) setPhone(typed)
      else setName(typed)
    }
    setSearch("")
    setResults([])
    setNewCustomer(true)
  }

  // A new entry typed here: chosen on this ticket, and saved into the business's list.
  async function addEntry(key: ListKey, typed: string): Promise<string | null> {
    if (!lists) return null
    const { list, entry } = withEntry(LIST_LABELS[key], lists[key], typed)
    if (list !== lists[key]) {
      setLists({ ...lists, [key]: list })
      try {
        await repairService.saveSettings({ [key]: list })
      } catch (error) {
        toast.error(errorText(error, ar))
      }
    }
    return entry
  }

  // Drops an entry from the business's list (older tickets keep it).
  async function removeEntry(key: ListKey, entry: string) {
    if (!lists) return
    const list = lists[key].filter((value) => value !== entry)
    setLists({ ...lists, [key]: list })
    if (key === "deviceTypes" && deviceType === entry) setDeviceType("")
    if (key === "faultTypes" && fault === entry) setFault("")
    if (key === "accessories") {
      const label = entryLabel(ACCESSORY_LABEL, entry, ar)
      setAccessories((current) => current.filter((value) => value !== label))
    }
    try {
      await repairService.saveSettings({ [key]: list })
    } catch (error) {
      toast.error(errorText(error, ar))
    }
  }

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
    if (depositAmount > 0 && !customer && !phone.trim()) {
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
        customerId: customer?.id ?? null,
        customerName: customer ? null : name.trim() || null,
        customerPhone: customer ? null : phone.trim() || null,
        // No type picked (the business has none yet): "other".
        deviceType: deviceType || "other",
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
      // A brand typed for the first time joins the business's list for next time.
      if (canManage && brand.trim()) void addEntry("brands", brand.trim())
      toast.success(
        ticket.messageSent === "sent"
          ? tx(
              `استُلم الجهاز برقم ${ticket.ticketNumber}، وأُرسلت رسالة للعميل.`,
              `Received as ${ticket.ticketNumber}, and the customer got a message.`
            )
          : tx(`استُلم الجهاز برقم ${ticket.ticketNumber}.`, `Received as ${ticket.ticketNumber}.`)
      )
      showAutoSendProblem(ticket.messageSent, tx)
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
            customer ? (
              <div className="flex items-center justify-between gap-3 rounded-[12px] border border-[#e1e7f0] bg-[#f7f9fc] px-4 py-3">
                <div className="min-w-0">
                  <p className={cn("truncate text-[14px] font-bold", HEADING)}>{customer.name}</p>
                  <p className={cn("text-[12.5px]", MUTED)} dir="ltr">
                    {customer.phone ?? tx("بدون جوال", "No mobile")}
                  </p>
                </div>
                <button type="button" className={SECONDARY} onClick={() => setCustomer(null)}>
                  {tx("تغيير", "Change")}
                </button>
              </div>
            ) : newCustomer ? (
              <>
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
                </div>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 self-start text-[12.5px] font-semibold text-[#2563eb]"
                  onClick={() => {
                    setNewCustomer(false)
                    setPhone("")
                    setName("")
                  }}
                >
                  <Users className="size-3.5" />
                  {tx("اختيار عميل مسجّل", "Pick an existing customer")}
                </button>
              </>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className={cn(
                      "pointer-events-none absolute inset-y-0 start-3 my-auto size-4",
                      MUTED
                    )}
                  />
                  <input
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value)
                      setListOpen(true)
                    }}
                    onFocus={() => setListOpen(true)}
                    onClick={() => setListOpen(true)}
                    // Lets a click on the list land before it closes.
                    onBlur={() => window.setTimeout(() => setListOpen(false), 150)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setListOpen(false)
                    }}
                    placeholder={tx(
                      "اختر عميلًا أو ابحث بالاسم أو الجوال",
                      "Pick a customer or search by name or mobile"
                    )}
                    className={cn(FIELD, "ps-9 pe-9")}
                  />
                  <ChevronDown
                    className={cn(
                      "pointer-events-none absolute inset-y-0 end-3 my-auto size-4",
                      MUTED
                    )}
                  />
                  {listOpen ? (
                    <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-[12px] border border-[#e1e7f0] bg-white shadow-lg">
                      {results.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => pickCustomer(entry)}
                          className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start hover:bg-[#f7f9fc]"
                        >
                          <span className={cn("truncate text-[13px] font-semibold", HEADING)}>
                            {entry.name}
                          </span>
                          <span className={cn("text-[12px]", MUTED)} dir="ltr">
                            {entry.phone ?? ""}
                          </span>
                        </button>
                      ))}
                      {!searching && results.length === 0 ? (
                        <p className={cn("px-4 py-2.5 text-[12.5px]", MUTED)}>
                          {search.trim()
                            ? tx("لا يوجد عميل بهذا الاسم أو الجوال.", "No customer matches.")
                            : tx("لا يوجد عملاء بعد.", "No customers yet.")}
                        </p>
                      ) : null}
                      {searching ? (
                        <p className={cn("px-4 py-2.5 text-[12.5px]", MUTED)}>
                          <Loader2 className="inline size-3.5 animate-spin" />
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <button type="button" className={SECONDARY} onClick={startNewCustomer}>
                  <UserPlus className="size-4" />
                  {tx("عميل جديد", "New customer")}
                </button>
              </div>
            ),
            tx(
              "العميل الجديد يُضاف إلى «العملاء». بالجوال يُربط الطلب برصيده وتصله رسائل الحالة.",
              "A new customer is added to Customers. The mobile links the ticket to their balance and gets the status messages."
            )
          )}

          {section(
            tx("الجهاز", "Device"),
            <>
              <div className="flex flex-wrap gap-2">
                {(lists?.deviceTypes ?? []).map((type) => (
                  <EntryChip
                    key={type}
                    active={deviceType === type}
                    onSelect={() => setDeviceType(type)}
                    onRemove={canManage ? () => void removeEntry("deviceTypes", type) : undefined}
                  >
                    {entryLabel(DEVICE_LABEL, type, ar)}
                  </EntryChip>
                ))}
                {canManage && lists ? (
                  <AddEntryChip
                    onAdd={async (typed) => {
                      const entry = await addEntry("deviceTypes", typed)
                      if (entry) setDeviceType(entry)
                    }}
                  />
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  <span className={LABEL}>{tx("الماركة", "Brand")}</span>
                  <ListInput
                    value={brand}
                    onChange={setBrand}
                    entries={lists?.brands ?? []}
                    onRemove={canManage ? (entry) => void removeEntry("brands", entry) : undefined}
                    placeholder="Apple, Samsung..."
                  />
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
                    // Not a field the browser should fill in (it put the owner's email here).
                    name="device-colour"
                    autoComplete="off"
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
                      // The customer's code, never the browser's saved password.
                      name="device-lock-code"
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore="true"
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
                {(lists?.accessories ?? []).map((entry) => {
                  // The ticket keeps the accessory's name as printed on the receipt.
                  const label = entryLabel(ACCESSORY_LABEL, entry, ar)
                  const on = accessories.includes(label)
                  return (
                    <EntryChip
                      key={label}
                      active={on}
                      onSelect={() => toggleAccessory(label)}
                      onRemove={
                        canManage ? () => void removeEntry("accessories", entry) : undefined
                      }
                    >
                      {on ? <Check className="me-1 inline size-3.5" /> : null}
                      {label}
                    </EntryChip>
                  )
                })}
                {canManage && lists ? (
                  <AddEntryChip
                    onAdd={async (typed) => {
                      const entry = await addEntry("accessories", typed)
                      if (!entry) return
                      const label = entryLabel(ACCESSORY_LABEL, entry, ar)
                      setAccessories((current) =>
                        current.includes(label) ? current : [...current, label]
                      )
                    }}
                  />
                ) : null}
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
                {(lists?.faultTypes ?? []).map((key) => (
                  <EntryChip
                    key={key}
                    active={fault === key}
                    onSelect={() => setFault((current) => (current === key ? "" : key))}
                    onRemove={canManage ? () => void removeEntry("faultTypes", key) : undefined}
                  >
                    {entryLabel(FAULT_LABEL, key, ar)}
                  </EntryChip>
                ))}
                {canManage && lists ? (
                  <AddEntryChip
                    onAdd={async (typed) => {
                      const entry = await addEntry("faultTypes", typed)
                      if (entry) setFault(entry)
                    }}
                  />
                ) : null}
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
