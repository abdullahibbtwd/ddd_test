import type { PrismaClient } from "../generated/prisma/client";

export type SupplierSnapshot = {
  supplierName: string;
  supplierEik: string;
  supplierVat: string | null;
  supplierAddress: string;
  supplierIban: string;
};

type ProfileDb = Pick<PrismaClient, "companyProfile">;

/** Freeze company_profile onto the invoice at issue time. */
export async function supplierSnapshotData(db: ProfileDb): Promise<SupplierSnapshot> {
  const profile = await db.companyProfile.findUniqueOrThrow({
    where: { id: "default" },
  });
  return {
    supplierName: profile.legalName,
    supplierEik: profile.eik,
    supplierVat: profile.vatNumber,
    supplierAddress: profile.registeredAddress,
    supplierIban: profile.iban,
  };
}
