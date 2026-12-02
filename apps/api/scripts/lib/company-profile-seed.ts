import { Role } from "@ddcrm/shared";
import type { PrismaClient } from "../../src/generated/prisma/client";

/**
 * Realistic (NOT migration-placeholder) supplier data for dev screenshots and
 * Playwright. Intentionally does NOT reuse the old hardcoded SUPPLIER brand
 * strings from config/supplier.ts (`ДД Пест Контрол`, `Примерна`, `BG00XXXX`,
 * EIK `000000000`) — D5 acceptance forbids those on issued PDFs.
 */
export const DD_COMPANY_PROFILE = {
  legalName: "Дезинсект Груп ЕООД",
  eik: "206341289",
  vatNumber: "BG206341289",
  registeredAddress: "гр. София 1784, бул. Цариградско шосе 125, ет. 3",
  mol: "Димитър Димитров Петров",
  iban: "BG18UNCR70001523456789",
  bankName: "УниКредит Булбанк АД",
} as const;

/** Inactive bootstrap actor created by the Task 22 migration. */
const SYSTEM_COMPANY_PROFILE_USER_ID = "00000000-0000-7000-8000-0000000000c1";

/**
 * Upserts company_profile (id = 'default'). `updatedBy` is an existing active
 * ADMIN when available (preferring `preferredEmail`), else the system seed user.
 */
export async function upsertRealCompanyProfile(
  prisma: PrismaClient,
  preferredEmail?: string,
): Promise<void> {
  const admin =
    (preferredEmail
      ? await prisma.user.findUnique({ where: { email: preferredEmail } })
      : null) ??
    (await prisma.user.findFirst({
      where: { role: Role.ADMIN, isActive: true },
      orderBy: { createdAt: "asc" },
    }));
  const updatedById = admin?.id ?? SYSTEM_COMPANY_PROFILE_USER_ID;
  await prisma.companyProfile.upsert({
    where: { id: "default" },
    create: { id: "default", ...DD_COMPANY_PROFILE, updatedById },
    update: { ...DD_COMPANY_PROFILE, updatedById },
  });
  console.log(`company_profile set to "${DD_COMPANY_PROFILE.legalName}" (updatedBy ${updatedById})`);
}
