import {
  CompanyProfileId,
  ErrorCode,
  isCompanyProfilePlaceholder,
  type CompanyProfileItem,
  type CompanyProfileUpdate,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import type { AuthRequestUser } from "../auth/auth.types";
import { AppException } from "../common/errors/app.exception";
import type { CompanyProfile } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";

/**
 * Throws 422 COMPANY_PROFILE_NOT_SET while the singleton still holds the
 * migration placeholder legal name. Used by invoice issue.
 * Accepts a PrismaService or a transaction client.
 */
export async function assertCompanyProfileReady(prisma: {
  companyProfile: {
    findUnique: (args: { where: { id: string } }) => Promise<{ legalName: string } | null>;
  };
}): Promise<void> {
  const profile = await prisma.companyProfile.findUnique({ where: { id: CompanyProfileId } });
  if (!profile || isCompanyProfilePlaceholder(profile.legalName)) {
    throw new AppException(
      ErrorCode.COMPANY_PROFILE_NOT_SET,
      "Company profile must be completed before issuing invoices",
    );
  }
}

/** Loads the profile for PDF rendering; missing row is an internal error. */
export async function loadCompanyProfileOrThrow(prisma: {
  companyProfile: {
    findUnique: (args: { where: { id: string } }) => Promise<CompanyProfile | null>;
  };
}): Promise<CompanyProfile> {
  const profile = await prisma.companyProfile.findUnique({ where: { id: CompanyProfileId } });
  if (!profile) {
    throw new AppException(ErrorCode.INTERNAL, "Company profile row is missing");
  }
  return profile;
}

@Injectable()
export class CompanyProfileService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private toItem(row: CompanyProfile): CompanyProfileItem {
    return {
      id: CompanyProfileId,
      legalName: row.legalName,
      eik: row.eik,
      vatNumber: row.vatNumber,
      registeredAddress: row.registeredAddress,
      mol: row.mol,
      iban: row.iban,
      bankName: row.bankName,
      phone: row.phone,
      email: row.email,
      logoFileId: row.logoFileId,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedById,
      isPlaceholder: isCompanyProfilePlaceholder(row.legalName),
    };
  }

  async get(): Promise<CompanyProfileItem> {
    return this.toItem(await loadCompanyProfileOrThrow(this.prisma));
  }

  async update(user: AuthRequestUser, body: CompanyProfileUpdate): Promise<CompanyProfileItem> {
    await loadCompanyProfileOrThrow(this.prisma);
    const row = await this.prisma.companyProfile.update({
      where: { id: CompanyProfileId },
      data: {
        legalName: body.legalName,
        eik: body.eik,
        vatNumber: body.vatNumber ?? null,
        registeredAddress: body.registeredAddress,
        mol: body.mol,
        iban: body.iban,
        bankName: body.bankName,
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.logoFileId !== undefined ? { logoFileId: body.logoFileId } : {}),
        updatedById: user.id,
      },
    });
    return this.toItem(row);
  }
}
