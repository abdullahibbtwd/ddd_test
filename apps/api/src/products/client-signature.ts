import { ErrorCode } from "@ddcrm/shared";
import { Logger } from "@nestjs/common";
import { AppException } from "../common/errors/app.exception";
import type { AppTransactionClient } from "../prisma/run-transaction";
import type { StorageService } from "../storage/storage.service";

const logger = new Logger("ClientSignature");

const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/;
const MAX_PNG_BYTES = 200_000;

/** Decode a `data:image/png;base64,...` payload. Rejects anything that is not a PNG. */
export function decodeSignaturePng(image: string): Buffer {
  const match = PNG_DATA_URL.exec(image.trim());
  if (!match) {
    throw new AppException(
      ErrorCode.VALIDATION_FAILED,
      "Signature image must be a PNG data URL",
    );
  }
  const buffer = Buffer.from(match[1].replace(/\s/g, ""), "base64");
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  if (!isPng || buffer.length > MAX_PNG_BYTES) {
    throw new AppException(
      ErrorCode.VALIDATION_FAILED,
      "Signature image must be a PNG of at most 200 KB",
    );
  }
  return buffer;
}

export function signatureSignedOnLabel(signedAt: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Sofia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(signedAt);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Client line on the service-report PDF. Blank when nobody has signed. */
export function clientRepresentativeBlock(options: {
  pngDataUrl: string | null;
  signedName: string | null;
  signedOn: string | null;
}): string {
  const caption =
    options.signedName != null
      ? `Представител на клиента<br/>${escapeHtml(options.signedName)}${
          options.signedOn ? ` · ${escapeHtml(options.signedOn)}` : ""
        }`
      : "Представител на клиента";
  const image =
    options.pngDataUrl != null
      ? `<img src="${options.pngDataUrl}" alt="" style="display:block;height:72px;max-width:240px;margin-bottom:6px;background:#fff" />`
      : "";
  return `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end">${image}<div style="border-top:1px solid #111827;padding-top:6px">${caption}</div></div>`;
}

/**
 * Drop the signature inside an open transaction. Returns the storage key to
 * delete after the transaction commits, or null when the visit was unsigned.
 */
export async function clearClientSignature(
  tx: AppTransactionClient,
  visitId: string,
): Promise<string | null> {
  const visit = await tx.visit.findUnique({
    where: { id: visitId },
    select: {
      clientSignatureFileId: true,
      clientSignatureFile: { select: { storageKey: true } },
    },
  });
  if (!visit?.clientSignatureFileId) return null;
  const storageKey: string | null = visit.clientSignatureFile?.storageKey ?? null;
  await tx.visit.update({
    where: { id: visitId },
    data: {
      clientSignedName: null,
      clientSignedAt: null,
      clientSignatureFileId: null,
    },
  });
  await tx.storedFile.delete({ where: { id: visit.clientSignatureFileId } });
  return storageKey;
}

/** Best-effort removal of a signature object after the database row is gone. */
export async function forgetSignatureObject(
  storage: StorageService,
  storageKey: string | null,
): Promise<void> {
  if (!storageKey) return;
  try {
    await storage.delete(storageKey);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`Failed to delete client signature object ${storageKey}: ${message}`);
  }
}
