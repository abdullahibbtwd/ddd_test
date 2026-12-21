import type {
  CreateVisitBody,
  MeasurementUnit,
  MonitoringPointStatus,
} from "@ddcrm/shared";

/** Field operations that can be recorded offline (docs/OFFLINE.md). */
export type QueueItemType =
  "visit" | "visit_product" | "point_checks" | "draft_invoice" | "cash_payment";

export type QueueItemStatus = "pending" | "syncing" | "failed" | "synced";

/**
 * The visit an item belongs to: a server id, or the queue id of a visit that
 * was itself created offline (resolved to the server id once it syncs).
 */
export type VisitRef = { visitId: string } | { localVisitId: string };

export type VisitPayload = {
  body: Omit<CreateVisitBody, "clientMutationId">;
  display: {
    siteName: string;
    clientName: string | null;
  };
};

export type VisitProductPayload = {
  visit: VisitRef;
  body: {
    productId: string;
    quantity: string;
    unit: MeasurementUnit;
    notes: string | null;
  };
  display: { productName: string };
};

export type PointChecksPayload = {
  visit: VisitRef;
  body: {
    checks: Array<{
      pointId: string;
      status: MonitoringPointStatus;
      notes: string | null;
    }>;
  };
  display: { pointLabels: Record<string, string> };
};

export type DraftInvoicePayload = {
  visit: VisitRef;
  /** `DRAFT-<id>` until the server assigns the real number at sync. */
  provisionalNumber: string;
};

export type CashPaymentPayload = {
  visit: VisitRef;
  body: { amount: string; paidAt: string; notes: string | null };
  display: { collectedByName: string };
};

export type QueuePayloadByType = {
  visit: VisitPayload;
  visit_product: VisitProductPayload;
  point_checks: PointChecksPayload;
  draft_invoice: DraftInvoicePayload;
  cash_payment: CashPaymentPayload;
};

export type QueueError = { status: number; code: string; message: string };

/** What the server returned on sync; kept so the UI can show real ids/numbers. */
export type QueueResult = { id: string; number?: string };

type QueueItemOf<T extends QueueItemType> = {
  /** Also the `clientMutationId` sent to the server (idempotency key). */
  id: string;
  /** Owner — a shared device must never replay one user's queue as another. */
  userId: string;
  type: T;
  payload: QueuePayloadByType[T];
  status: QueueItemStatus;
  error: QueueError | null;
  createdAt: string;
  syncedAt?: string;
  result?: QueueResult;
};

export type QueueItem = {
  [T in QueueItemType]: QueueItemOf<T>;
}[QueueItemType];

export type QueueItemFor<T extends QueueItemType> = QueueItemOf<T>;

/** Sync order: each rank waits for the lower ranks of the same visit. */
export const SYNC_RANK: Record<QueueItemType, number> = {
  visit: 0,
  visit_product: 1,
  point_checks: 1,
  draft_invoice: 2,
  cash_payment: 3,
};

/** Key that groups an item with the rest of its visit's work. */
export function visitKeyOf(item: QueueItem): string {
  if (item.type === "visit") return item.id;
  const ref = item.payload.visit;
  return "visitId" in ref ? ref.visitId : ref.localVisitId;
}
