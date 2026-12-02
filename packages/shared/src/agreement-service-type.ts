import { z } from "zod";

/**
 * Service types for commercial agreements (СЖП / food sampling / other).
 * Distinct from ServiceType, which is used for subscriptions and visits.
 */
export const AgreementServiceType = {
  SMS: "SMS",
  FOOD_SAMPLING: "FOOD_SAMPLING",
  OTHER: "OTHER",
} as const;

export const AgreementServiceTypeSchema = z.enum([
  AgreementServiceType.SMS,
  AgreementServiceType.FOOD_SAMPLING,
  AgreementServiceType.OTHER,
]);

export type AgreementServiceType = z.infer<typeof AgreementServiceTypeSchema>;
