import { z } from "zod";

/**
 * Seed / migration placeholder legal name. Invoice issue rejects with
 * COMPANY_PROFILE_NOT_SET while this value is still set.
 */
export const COMPANY_PROFILE_PLACEHOLDER_LEGAL_NAME = "Настройте фирмените данни";

export const CompanyProfileId = "default" as const;

const requiredText = (min: number) => z.string().trim().min(min).max(500);

export const CompanyProfileItemSchema = z.object({
  id: z.literal(CompanyProfileId),
  legalName: z.string(),
  eik: z.string(),
  vatNumber: z.string().nullable(),
  registeredAddress: z.string(),
  mol: z.string(),
  iban: z.string(),
  bankName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  logoFileId: z.uuid().nullable(),
  updatedAt: z.string().datetime(),
  updatedBy: z.uuid(),
  /** True while legalName is still the migration placeholder. */
  isPlaceholder: z.boolean(),
});

export type CompanyProfileItem = z.infer<typeof CompanyProfileItemSchema>;

/**
 * PATCH body for /api/company-profile.
 * logoFileId is optional in the schema; the UI hides upload in Task 22.
 */
export const CompanyProfileUpdateSchema = z.object({
  legalName: requiredText(2),
  eik: requiredText(1),
  vatNumber: z
    .string()
    .trim()
    .max(32)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
  registeredAddress: requiredText(2),
  mol: requiredText(2),
  iban: requiredText(2),
  bankName: requiredText(2),
  phone: z
    .string()
    .trim()
    .max(40)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
  logoFileId: z.uuid().nullable().optional(),
});

export type CompanyProfileUpdate = z.infer<typeof CompanyProfileUpdateSchema>;

export function isCompanyProfilePlaceholder(legalName: string): boolean {
  return legalName.trim() === COMPANY_PROFILE_PLACEHOLDER_LEGAL_NAME;
}
