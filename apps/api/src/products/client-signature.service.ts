import {
  createId,
  defineAbilityFor,
  ErrorCode,
  Role,
  VisitStatus,
  isFieldWindowErrorForEdit,
  type ClientSignatureBody,
  type ClientSignatureResult,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import { accessibleVisitWhere } from "../auth/accessible-where";
import type { AuthRequestUser } from "../auth/auth.types";
import { AppException } from "../common/errors/app.exception";
import { PrismaService } from "../prisma/prisma.service";
import { buildKey } from "../storage/build-key";
import { StorageService } from "../storage/storage.service";
import {
  clearClientSignature,
  decodeSignaturePng,
  forgetSignatureObject,
} from "./client-signature";

@Injectable()
export class ClientSignatureService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  private async loadWritable(user: AuthRequestUser, visitId: string) {
    const ability = this.abilityFor(user);
    if (!ability.can("update", "Visit") && !ability.can("manage", "all")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Cannot update visit");
    }

    const visit = await this.prisma.visit.findFirst({
      where: { AND: [{ id: visitId }, accessibleVisitWhere(ability)] },
      select: {
        id: true,
        status: true,
        createdById: true,
        createdAt: true,
        clientSignatureFileId: true,
        clientSignatureFile: { select: { storageKey: true } },
      },
    });
    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    if (visit.status === VisitStatus.CANCELLED) {
      throw new AppException(ErrorCode.VISIT_ALREADY_CANCELLED, "Visit already cancelled");
    }
    if (user.role === Role.FIELD && visit.createdById !== user.id) {
      throw new AppException(ErrorCode.VISIT_NOT_OWNER, "FIELD may only edit own visits");
    }
    if (user.role === Role.FIELD) {
      const code = isFieldWindowErrorForEdit(visit.createdAt.toISOString(), new Date().toISOString());
      if (code) {
        throw new AppException(ErrorCode.VISIT_EDIT_WINDOW_EXPIRED, "FIELD edit window expired");
      }
    }
    return visit;
  }

  async save(
    user: AuthRequestUser,
    visitId: string,
    body: ClientSignatureBody,
  ): Promise<ClientSignatureResult> {
    const png = decodeSignaturePng(body.image);
    const visit = await this.loadWritable(user, visitId);
    const previousKey = visit.clientSignatureFile?.storageKey ?? null;
    const storageKey = buildKey("client-signatures", "png");
    const signedAt = new Date();

    await this.storage.put(storageKey, png, "image/png");
    try {
      await this.prisma.transaction(async (tx) => {
        const fileId = createId();
        await tx.storedFile.create({
          data: {
            id: fileId,
            storageKey,
            contentType: "image/png",
            originalFilename: "client-signature.png",
            byteSize: png.length,
            createdById: user.id,
          },
        });
        await tx.visit.update({
          where: { id: visitId },
          data: {
            clientSignedName: body.signedName,
            clientSignedAt: signedAt,
            clientSignatureFileId: fileId,
          },
        });
        if (visit.clientSignatureFileId) {
          await tx.storedFile.delete({ where: { id: visit.clientSignatureFileId } });
        }
      });
    } catch (error) {
      await forgetSignatureObject(this.storage, storageKey);
      throw error;
    }

    await forgetSignatureObject(this.storage, previousKey);
    return {
      signedName: body.signedName,
      signedAt: signedAt.toISOString(),
    };
  }

  async remove(user: AuthRequestUser, visitId: string): Promise<void> {
    await this.loadWritable(user, visitId);
    const storageKey = await this.prisma.transaction((tx) =>
      clearClientSignature(tx, visitId),
    );
    await forgetSignatureObject(this.storage, storageKey);
  }

  async readPng(
    user: AuthRequestUser,
    visitId: string,
  ): Promise<{ buffer: Buffer }> {
    const ability = this.abilityFor(user);
    if (!ability.can("read", "Visit") && !ability.can("manage", "all")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Cannot read visit");
    }

    const visit = await this.prisma.visit.findFirst({
      where: { AND: [{ id: visitId }, accessibleVisitWhere(ability)] },
      select: {
        clientSignatureFile: { select: { storageKey: true } },
      },
    });
    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    const storageKey = visit.clientSignatureFile?.storageKey;
    if (!storageKey) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit has no client signature");
    }
    const buffer = await this.storage.getBuffer(storageKey);
    return { buffer };
  }
}
