import { z } from "zod"

// What the Electronic Menu's routes accept. The lists (allergens, tags) are the app's own, so a
// page never has to show a code it does not know.

export const MENU_ALLERGENS = [
  "gluten",
  "dairy",
  "eggs",
  "nuts",
  "peanuts",
  "sesame",
  "soy",
  "fish",
  "shellfish",
  "mustard",
] as const
export const MENU_TAGS = [
  "new",
  "popular",
  "signature",
  "spicy",
  "vegetarian",
  "vegan",
  "healthy",
  "kids",
] as const
export const ORDERING_MODES = ["view", "madar", "whatsapp"] as const
export const ORDER_TYPES = ["dine_in", "pickup"] as const
export const ORDER_STATUSES = [
  "new",
  "preparing",
  "ready",
  "served",
  "completed",
  "rejected",
  "cancelled",
] as const

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null))
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable()
  .optional()
  .transform((value) => value || null)
const price = z.number().min(0).max(100000)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const imageUrl = z
  .string()
  .trim()
  .url()
  .max(600)
  .nullable()
  .optional()
  .transform((value) => value || null)

export const menuSettingsSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/)
      .nullable(),
    published: z.boolean(),
    displayName: optionalText(80),
    displayNameEn: optionalText(80),
    tagline: optionalText(140),
    taglineEn: optionalText(140),
    logoUrl: imageUrl,
    coverUrl: imageUrl,
    accentColor: color,
    theme: z.enum(["light", "dark"]),
    layout: z.enum(["list", "grid"]),
    defaultLanguage: z.enum(["ar", "en"]),
    englishEnabled: z.boolean(),
    phone: optionalText(32),
    whatsapp: optionalText(32),
    address: optionalText(200),
    mapUrl: optionalText(600),
    instagram: optionalText(80),
    wifiName: optionalText(60),
    wifiPassword: optionalText(60),
    notice: optionalText(160),
    noticeEn: optionalText(160),
    hours: z
      .array(
        z.object({
          day: z.number().int().min(0).max(6),
          closed: z.boolean(),
          open: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          close: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        })
      )
      .length(7)
      .nullable(),
    orderingMode: z.enum(ORDERING_MODES),
    dineInEnabled: z.boolean(),
    pickupEnabled: z.boolean(),
    acceptingOrders: z.boolean(),
    autoAccept: z.boolean(),
    callWaiterEnabled: z.boolean(),
    askTableCustomer: z.boolean(),
    showCalories: z.boolean(),
    prepMinutes: z.number().int().min(1).max(240).nullable(),
  })
  .partial()

export const menuImageSchema = z.object({
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  dataBase64: z.string().min(1).max(8_000_000),
})

export const menuSectionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  nameEn: optionalText(80),
  availableFrom: clock,
  availableTo: clock,
  isVisible: z.boolean().optional().default(true),
})

const optionChoice = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  nameEn: optionalText(80),
  price,
})
const optionGroup = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(80),
  nameEn: optionalText(80),
  // single: exactly one (a size). multi: any number, up to max when set (extras).
  type: z.enum(["single", "multi"]),
  required: z.boolean(),
  max: z.number().int().min(1).max(20).nullable().optional().default(null),
  choices: z.array(optionChoice).min(1).max(30),
})

export const menuItemSchema = z.object({
  sectionId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  nameEn: optionalText(120),
  description: optionalText(600),
  descriptionEn: optionalText(600),
  price,
  comparePrice: price.nullable().optional().default(null),
  imageUrl,
  calories: z.number().int().min(0).max(20000).nullable().optional().default(null),
  allergens: z.array(z.enum(MENU_ALLERGENS)).max(10).optional().default([]),
  tags: z.array(z.enum(MENU_TAGS)).max(8).optional().default([]),
  optionGroups: z.array(optionGroup).max(12).optional().default([]),
  isVisible: z.boolean().optional().default(true),
  isAvailable: z.boolean().optional().default(true),
})

export const menuAvailabilitySchema = z.object({ isAvailable: z.boolean() })
export const menuOrderIdsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) })
export const menuItemOrderSchema = z.object({
  sectionId: z.string().uuid(),
  ids: z.array(z.string().uuid()).min(1).max(500),
})

export const menuImportSchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(300),
  // The section the items go to; without one, a section is made for each product category.
  sectionId: z.string().uuid().nullable().optional().default(null),
})

export const menuTableSchema = z.object({
  name: z.string().trim().min(1).max(40),
  area: optionalText(40),
  isActive: z.boolean().optional().default(true),
})
export const menuTablesBulkSchema = z.object({
  from: z.number().int().min(1).max(999),
  to: z.number().int().min(1).max(999),
  area: optionalText(40),
})

export const menuOrderListSchema = z.object({
  // active: still being worked on. done: closed (completed, rejected, cancelled).
  scope: z.enum(["active", "done"]).optional().default("active"),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
})
export const menuOrderStatusSchema = z.object({
  status: z.enum(["preparing", "ready", "served", "completed", "rejected"]),
  reason: optionalText(200),
})
export const menuOrderInvoiceSchema = z.object({
  paymentMethodCode: z.string().trim().min(1).max(60),
  workspaceId: z.string().uuid().nullable().optional().default(null),
})
export const menuOrderPaySchema = z.object({
  // Needed when the business has the cashier: the payment makes the invoice.
  paymentMethodCode: z.string().trim().min(1).max(60).nullable().optional().default(null),
  workspaceId: z.string().uuid().nullable().optional().default(null),
})
export const menuOverviewSchema = z.object({
  days: z.coerce.number().int().min(1).max(90).optional().default(14),
})

// ---- The customer's side ----

const chosenOption = z.object({
  groupId: z.string().trim().min(1).max(40),
  choiceIds: z.array(z.string().trim().min(1).max(40)).max(20),
})
export const publicOrderSchema = z.object({
  type: z.enum(ORDER_TYPES),
  tableCode: optionalText(16),
  customerName: optionalText(80),
  customerPhone: optionalText(32),
  note: optionalText(300),
  language: z.enum(["ar", "en"]).optional().default("ar"),
  items: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
        note: optionalText(200),
        options: z.array(chosenOption).max(12).optional().default([]),
      })
    )
    .min(1)
    .max(60),
})
export const publicCallSchema = z.object({
  tableCode: z.string().trim().min(1).max(16),
  kind: z.enum(["waiter", "bill"]),
})
// The address a phone's push service gave it, to be told about its order.
export const publicMenuPushSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(20).max(300),
    auth: z.string().min(8).max(100),
  }),
})
export const publicRatingSchema = z.object({
  rating: z.number().int().min(1).max(5),
  feedback: optionalText(500),
})
