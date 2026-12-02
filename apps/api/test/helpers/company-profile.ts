import type { PrismaClient } from "../../src/generated/prisma/client";

/** Bootstrap actor seeded by the Task 22 migration (inactive ADMIN). */
export const SYSTEM_COMPANY_PROFILE_USER_ID = "00000000-0000-7000-8000-0000000000c1";

/**
 * Realistic, non-placeholder supplier values used by tests. PDF assertions
 * must check these strings and must NOT find the old hardcoded SUPPLIER
 * constants (`ДД Пест Контрол`, `Примерна`, `BG00XXXX`).
 */
export const REAL_SUPPLIER = {
  legalName: "Тест ДД ЕООД",
  eik: "175374414",
  vatNumber: "BG175374414",
  registeredAddress: "гр. Пловдив, бул. Христо Ботев 55",
  mol: "Георги Петров Тестов",
  iban: "BG80BNBG96611020345678",
  bankName: "Банка ДСК АД",
} as const;

/** Strings from the removed hardcoded SUPPLIER that must never appear on a PDF. */
export const FORBIDDEN_OLD_SUPPLIER_STRINGS = [
  "ДД Пест Контрол",
  "Примерна",
  "BG00XXXX",
] as const;

type ProfileClient = Pick<PrismaClient, "companyProfile">;

export type ConfigureCompanyProfileOptions = Partial<typeof REAL_SUPPLIER> & {
  /** Existing user id; defaults to the migration's system bootstrap actor. */
  updatedById?: string;
};

/**
 * Replaces the placeholder `company_profile` singleton (id = 'default') with
 * real-looking values so invoice issue no longer returns
 * 422 COMPANY_PROFILE_NOT_SET. Call after `resetDb()` (which restores the
 * placeholder) and, ideally, after creating the admin/office user.
 */
export async function configureCompanyProfile(
  prisma: ProfileClient,
  opts: ConfigureCompanyProfileOptions = {},
): Promise<typeof REAL_SUPPLIER & { updatedById: string }> {
  const { updatedById = SYSTEM_COMPANY_PROFILE_USER_ID, ...overrides } = opts;
  const values = { ...REAL_SUPPLIER, ...overrides };
  await prisma.companyProfile.upsert({
    where: { id: "default" },
    create: { id: "default", ...values, updatedById },
    update: { ...values, updatedById },
  });
  return { ...values, updatedById };
}
