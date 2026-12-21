import { createHash } from "node:crypto";
import { ErrorCode } from "@ddcrm/shared";
import type { AppTransactionClient } from "../prisma/create-prisma";
import type { PrismaService } from "../prisma/prisma.service";
import { AppException } from "./errors/app.exception";

/**
 * Idempotency for offline-replayed creates (Task 34, see docs/OFFLINE.md).
 * The ledger row is written in the same transaction as the mutation, so a
 * retry either finds it (and replays the first result) or the first attempt
 * never committed.
 */
export const ClientMutationKind = {
  VISIT_PRODUCT: "VISIT_PRODUCT",
  POINT_CHECK: "POINT_CHECK",
  POINT_CHECK_BATCH: "POINT_CHECK_BATCH",
  VISIT_PAYMENT: "VISIT_PAYMENT",
  VISIT_INVOICE: "VISIT_INVOICE",
} as const;

export type ClientMutationKind = (typeof ClientMutationKind)[keyof typeof ClientMutationKind];

export type ClientMutationKey = {
  userId: string;
  clientMutationId: string;
  kind: ClientMutationKind;
  requestHash: string;
};

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Hash of the target + parsed body, excluding the key itself. */
export function clientMutationHash(target: string, body: object): string {
  const { clientMutationId: _key, ...rest } = body as { clientMutationId?: string };
  return createHash("sha256").update(`${target}|${stableStringify(rest)}`).digest("hex");
}

export function clientMutationKey(
  userId: string,
  kind: ClientMutationKind,
  target: string,
  body: { clientMutationId?: string },
): ClientMutationKey | null {
  if (!body.clientMutationId) return null;
  return {
    userId,
    clientMutationId: body.clientMutationId,
    kind,
    requestHash: clientMutationHash(target, body),
  };
}

/**
 * Returns the entity id recorded for this key, or null when the key is new.
 * Throws 409 when the key was used for a different request.
 */
export async function findClientMutation(
  prisma: PrismaService,
  key: ClientMutationKey | null,
): Promise<string | null> {
  if (!key) return null;
  const row = await prisma.clientMutation.findUnique({
    where: {
      createdById_clientMutationId: {
        createdById: key.userId,
        clientMutationId: key.clientMutationId,
      },
    },
  });
  if (!row) return null;
  if (row.kind !== key.kind || row.requestHash !== key.requestHash) {
    throw new AppException(
      ErrorCode.IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY,
      "Idempotency key reused with a different body",
    );
  }
  return row.entityId;
}

export async function recordClientMutation(
  tx: AppTransactionClient,
  key: ClientMutationKey | null,
  entityId: string,
): Promise<void> {
  if (!key) return;
  await tx.clientMutation.create({
    data: {
      createdById: key.userId,
      clientMutationId: key.clientMutationId,
      kind: key.kind,
      requestHash: key.requestHash,
      entityId,
    },
  });
}

/**
 * After a failed keyed write: if a concurrent request with the same key won,
 * return its entity id so the caller can replay; otherwise null (rethrow).
 */
export function raceWinner(
  prisma: PrismaService,
  key: ClientMutationKey | null,
): Promise<string | null> {
  return findClientMutation(prisma, key);
}
