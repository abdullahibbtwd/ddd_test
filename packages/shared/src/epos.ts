import { z } from "zod";

/**
 * myPOS Carbon Fiscal ePOS (Task 33 / 33b).
 *
 * The CRM asks the terminal to take a card payment. The terminal prints the
 * fiscal receipt itself. Terminal ids live in the registry, not in env.
 */
const moneyString = z.string().regex(/^\d+\.\d{2}$/);

export const EposPaymentStatusSchema = z.enum([
  "PENDING",
  "SUCCESS",
  "DECLINED",
  "CANCELLED",
  "FAILED",
]);
export type EposPaymentStatusValue = z.infer<typeof EposPaymentStatusSchema>;

export const EposTerminalUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});

export const EposTerminalSchema = z.object({
  id: z.uuid(),
  tid: z.string(),
  label: z.string(),
  isActive: z.boolean(),
  /** True when the last ePOS list reported the terminal Active/Online. */
  online: z.boolean(),
  createdAt: z.string().datetime(),
  users: z.array(EposTerminalUserSchema),
});
export type EposTerminal = z.infer<typeof EposTerminalSchema>;

export const EposTerminalListSchema = z.object({
  gatewayConfigured: z.boolean(),
  items: z.array(EposTerminalSchema),
});
export type EposTerminalList = z.infer<typeof EposTerminalListSchema>;

const tidSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4,32}$/, "TID must be 4–32 letters or digits");

export const EposTerminalCreateSchema = z.object({
  tid: tidSchema,
  label: z.string().trim().min(1).max(80),
  userIds: z.array(z.uuid()).default([]),
});
export type EposTerminalCreate = z.infer<typeof EposTerminalCreateSchema>;

export const EposTerminalUpdateSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  isActive: z.boolean().optional(),
  /** Replaces the assignment set when present. */
  userIds: z.array(z.uuid()).optional(),
});
export type EposTerminalUpdate = z.infer<typeof EposTerminalUpdateSchema>;

export const EposDiscoveredTerminalSchema = z.object({
  tid: z.string(),
  label: z.string(),
  online: z.boolean(),
});
export type EposDiscoveredTerminal = z.infer<typeof EposDiscoveredTerminalSchema>;

export const EposTerminalSyncSchema = z.object({
  items: z.array(EposTerminalSchema),
  discovered: z.array(EposDiscoveredTerminalSchema),
});
export type EposTerminalSync = z.infer<typeof EposTerminalSyncSchema>;

export const EposMyTerminalSchema = z.object({
  id: z.uuid(),
  tid: z.string(),
  label: z.string(),
  online: z.boolean(),
});
export type EposMyTerminal = z.infer<typeof EposMyTerminalSchema>;

export const EposMyTerminalListSchema = z.object({
  gatewayConfigured: z.boolean(),
  items: z.array(EposMyTerminalSchema),
});
export type EposMyTerminalList = z.infer<typeof EposMyTerminalListSchema>;

export const EposPaymentStartSchema = z.object({
  /** CRM terminal id. Required when the user has more than one active terminal. */
  terminalId: z.uuid().optional(),
});
export type EposPaymentStart = z.infer<typeof EposPaymentStartSchema>;

export const EposPaymentViewSchema = z.object({
  id: z.uuid(),
  status: EposPaymentStatusSchema,
  amount: moneyString,
  terminalId: z.uuid(),
  tid: z.string(),
  label: z.string(),
  eposPaymentId: z.string().nullable(),
  paymentId: z.uuid().nullable(),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
});
export type EposPaymentView = z.infer<typeof EposPaymentViewSchema>;

export const EposPaymentStartedSchema = EposPaymentViewSchema.extend({
  invoiceNumber: z.string(),
});
export type EposPaymentStarted = z.infer<typeof EposPaymentStartedSchema>;

export const EposPaymentPollSchema = z.object({
  invoiceNumber: z.string(),
  outstanding: moneyString,
  gatewayConfigured: z.boolean(),
  payment: EposPaymentViewSchema.nullable(),
});
export type EposPaymentPoll = z.infer<typeof EposPaymentPollSchema>;
