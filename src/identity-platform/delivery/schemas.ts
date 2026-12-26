import { z } from "zod"

// The add-on «التوصيل والطلب أونلاين»: what its routes accept.

const money = z.coerce.number().min(0).max(999_999)
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null))

export const deliverySettingsSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$/)
    .optional(),
  published: z.boolean().optional(),
  displayName: optionalText(120),
  tagline: optionalText(200),
  logoUrl: optionalText(1000),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  phone: optionalText(32),
  whatsapp: optionalText(32),
  notice: optionalText(300),
  acceptingOrders: z.boolean().optional(),
  deliveryEnabled: z.boolean().optional(),
  pickupEnabled: z.boolean().optional(),
  deliveryFee: money.optional(),
  freeDeliveryFrom: money.nullable().optional(),
  minOrder: money.optional(),
  deliveryTimeNote: optionalText(120),
  showStock: z.boolean().optional(),
  hideSoldOut: z.boolean().optional(),
  workspaceIds: z.array(z.string().uuid()).max(50).optional(),
  hiddenProducts: z.array(z.string().uuid()).max(5000).optional(),
  hiddenCategories: z.array(z.string().trim().max(200)).max(500).optional(),
})

export const deliveryImageSchema = z.object({
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  dataBase64: z.string().min(1),
})

export const publicDeliveryOrderSchema = z.object({
  branchId: z.string().uuid().nullable().optional(),
  type: z.enum(["delivery", "pickup"]),
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z
    .string()
    .trim()
    .min(9)
    .max(20)
    .regex(/^[+0-9٠-٩ ]+$/),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  address: optionalText(400),
  note: optionalText(400),
  payWith: z.enum(["cash", "card"]).default("cash"),
  // The secret of the customer's account in this browser, when it has one.
  accountToken: z.string().trim().max(80).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.coerce.number().positive().max(999),
      })
    )
    .min(1)
    .max(100),
})

export const deliveryStatusSchema = z.object({
  status: z.enum(["preparing", "ready", "out", "rejected"]),
  reason: optionalText(300),
  driverName: optionalText(120),
})

export const deliveryPaySchema = z.object({
  paymentMethodCode: z.string().trim().max(60).nullable().optional(),
})

const accountToken = z.string().trim().min(20).max(80)
const mobile = z
  .string()
  .trim()
  .min(9)
  .max(20)
  .regex(/^[+0-9٠-٩ ]+$/)

export const publicAccountPatchSchema = z.object({
  accountToken,
  name: z.string().trim().min(2).max(120).optional(),
  address: optionalText(400),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
})

export const publicSignInStartSchema = z.object({ phone: mobile })
export const publicSignInFinishSchema = z.object({
  phone: mobile,
  code: z.string().trim().min(4).max(8),
  accountToken: accountToken.nullable().optional(),
})
