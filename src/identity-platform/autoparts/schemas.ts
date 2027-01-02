import { z } from "zod"

import { PART_QUALITIES } from "./service"

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const year = z.number().int().min(1950).max(2100).nullable().optional()
const odometer = z.number().int().min(0).max(5_000_000).nullable().optional()

export const autoPartSchema = z.object({
  partNumber: optionalText(80).transform((value) => value ?? null),
  altNumbers: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  brand: optionalText(80).transform((value) => value ?? null),
  quality: z
    .enum(PART_QUALITIES)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  shelf: optionalText(60).transform((value) => value ?? null),
  warrantyDays: z
    .number()
    .int()
    .min(0)
    .max(3650)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  fitments: z
    .array(
      z.object({
        make: z.string().trim().min(1).max(80),
        model: z.string().trim().max(80).default(""),
        yearFrom: year.transform((value) => value ?? null),
        yearTo: year.transform((value) => value ?? null),
      })
    )
    .max(200)
    .default([]),
})

export const autoVehicleSchema = z.object({
  customerName: optionalText(160),
  customerPhone: optionalText(40),
  plate: optionalText(40),
  make: optionalText(80),
  model: optionalText(80),
  year,
  vin: optionalText(40),
  odometer,
  notes: optionalText(1000),
})

export const autoVisitSchema = z.object({
  vehicleId: z.string().uuid().nullable().optional(),
  vehicle: autoVehicleSchema.nullable().optional(),
  invoiceNumber: optionalText(60),
  odometer,
  note: optionalText(500),
  oilReminder: z
    .object({
      dueDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      dueOdometer: odometer,
    })
    .nullable()
    .optional(),
})

export const autoReminderStatusSchema = z.object({ status: z.enum(["pending", "sent", "done"]) })

export const autoSettingsSchema = z
  .object({
    oilIntervalKm: z.number().int().min(500).max(50_000),
    oilIntervalMonths: z.number().int().min(1).max(36),
    reminderText: optionalText(900),
  })
  .partial()
