import { z } from "zod"

import { APPROVAL_CHANNELS, MESSAGE_CHANNELS } from "./service"

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
// A device or fault type: a built-in code or the business's own name for it (repair settings).
const listEntry = z.string().trim().min(1).max(60)
const entries = z.array(listEntry).max(60)
const faultType = z
  .string()
  .trim()
  .max(60)
  .nullable()
  .optional()
  .transform((value) => value || null)
const instant = z.string().datetime({ offset: true }).nullable().optional()
const amount = z.number().min(0).max(1000000)

// Paid with more than one method (the cashier's split payment).
const paymentSplits = z
  .array(z.object({ paymentMethodCode: z.string().min(1).max(60), amount }))
  .max(10)
  .optional()

export const repairSettingsSchema = z
  .object({
    pricesIncludeTax: z.boolean(),
    turnaroundDays: z.number().int().min(0).max(365),
    warrantyDays: z.number().int().min(0).max(3650),
    unclaimedDays: z.number().int().min(1).max(365),
    autoMessages: z.boolean(),
    receiptTerms: optionalText(1000),
    deviceTypes: entries,
    faultTypes: entries,
    accessories: entries,
    brands: entries,
    messageChannel: z.enum(MESSAGE_CHANNELS),
    savedParts: z.array(z.object({ name: listEntry, price: amount })).max(500),
  })
  .partial()

const deviceFields = {
  customerName: optionalText(160),
  customerPhone: optionalText(32),
  deviceType: listEntry,
  brand: optionalText(60),
  model: optionalText(80),
  serialNumber: optionalText(80),
  color: optionalText(40),
  passcode: optionalText(60),
  accessories: z.array(z.string().trim().max(60)).max(20).optional(),
  deviceCondition: optionalText(1000),
  // Optional: the fault type chips often say enough.
  issue: z.string().trim().max(2000).optional().default(""),
  faultType,
  estimate: amount.nullable().optional(),
  promisedAt: instant,
  technicianUserId: z.string().uuid().nullable().optional(),
  notes: optionalText(2000),
}

export const repairTicketSchema = z.object({
  ...deviceFields,
  customerId: z.string().uuid().nullable().optional(),
  deposit: z
    .object({ amount, paymentMethodCode: z.string().min(1).max(60) })
    .nullable()
    .optional(),
})

export const repairTicketPatchSchema = z.object(deviceFields).partial()

export const repairStatusSchema = z.object({
  status: z.enum(["received", "diagnosing", "repairing", "ready"]),
})

export const repairQuoteSchema = z.object({
  diagnosis: optionalText(2000),
  faultType,
  laborAmount: amount,
  requestApproval: z.boolean(),
})

export const repairApproveSchema = z.object({ via: z.enum(APPROVAL_CHANNELS) })

export const repairUnrepairedSchema = z.object({
  reason: z.enum(["declined", "unfixable"]),
  checkFee: amount,
  via: z.enum(APPROVAL_CHANNELS).nullable().optional(),
})

export const repairPartSchema = z
  .object({
    productId: z.string().uuid().nullable().optional(),
    name: optionalText(200),
    quantity: z.number().positive().max(10000),
    unitPrice: amount.nullable().optional(),
  })
  .refine((value) => value.productId || value.name, { message: "Pick a product or name the part." })

export const repairCollectSchema = z.object({
  paymentMethodCode: z.string().min(1).max(60).nullable().optional(),
  payments: paymentSplits,
})

export const repairMessageSchema = z.object({
  kind: z.enum(["received", "approval", "ready", "reminder"]),
})
