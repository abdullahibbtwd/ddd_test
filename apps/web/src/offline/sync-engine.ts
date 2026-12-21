import type { QueueStore } from "./queue-store";
import {
  SYNC_RANK,
  visitKeyOf,
  type QueueError,
  type QueueItem,
  type QueueResult,
} from "./queue-types";

/** The request never got an answer (offline, DNS, dropped connection). Retry later. */
export class SyncNetworkError extends Error {
  constructor(message = "Network error") {
    super(message);
    this.name = "SyncNetworkError";
  }
}

/** The server answered with an error. `retryable` keeps the item pending (401/429). */
export class SyncHttpError extends Error implements QueueError {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SyncHttpError";
    this.status = status;
    this.code = code;
  }

  get retryable(): boolean {
    return this.status === 401 || this.status === 429;
  }
}

export interface SyncTransport {
  /** Replays one item. `visitId` is the resolved server visit id (null for a visit). */
  send(item: QueueItem, visitId: string | null): Promise<QueueResult>;
}

export type SyncSummary = {
  synced: number;
  failed: number;
  /** Waiting on an earlier step of the same visit that has not synced. */
  blocked: number;
  /** The run stopped early because the network (or session) went away. */
  interrupted: boolean;
};

export const VISIT_MISSING = "OFFLINE_VISIT_MISSING";

export function compareForSync(a: QueueItem, b: QueueItem): number {
  return (
    SYNC_RANK[a.type] - SYNC_RANK[b.type] ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

/** An earlier step of the same visit (lower rank) has not synced yet. */
export function isBlocked(item: QueueItem, items: Iterable<QueueItem>): boolean {
  const key = visitKeyOf(item);
  const rank = SYNC_RANK[item.type];
  for (const other of items) {
    if (other.id === item.id || other.status === "synced") continue;
    if (visitKeyOf(other) === key && SYNC_RANK[other.type] < rank) return true;
  }
  return false;
}

function toQueueError(error: unknown): QueueError {
  if (error instanceof SyncHttpError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  return {
    status: 0,
    code: "UNKNOWN",
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * Replays the user's pending items in order: visits → products/checks →
 * draft invoice → cash payment. Failed items stay failed until retried;
 * a network error stops the run and leaves the rest pending.
 */
export async function runSync(deps: {
  store: QueueStore;
  transport: SyncTransport;
  userId: string;
  now?: () => Date;
}): Promise<SyncSummary> {
  const now = deps.now ?? (() => new Date());
  const summary: SyncSummary = { synced: 0, failed: 0, blocked: 0, interrupted: false };
  const items = new Map(
    (await deps.store.list())
      .filter((item) => item.userId === deps.userId)
      .map((item) => [item.id, item]),
  );
  // "syncing" survives only when the app died mid-request: replay it (same key).
  const queue = [...items.values()]
    .filter((item) => item.status === "pending" || item.status === "syncing")
    .sort(compareForSync);

  const save = async (item: QueueItem) => {
    items.set(item.id, item);
    await deps.store.put(item);
  };

  for (const queued of queue) {
    const item = items.get(queued.id)!;
    if (isBlocked(item, items.values())) {
      summary.blocked += 1;
      continue;
    }

    let visitId: string | null = null;
    if (item.type !== "visit") {
      const ref = item.payload.visit;
      if ("visitId" in ref) {
        visitId = ref.visitId;
      } else {
        visitId = items.get(ref.localVisitId)?.result?.id ?? null;
        if (!visitId) {
          await save({
            ...item,
            status: "failed",
            error: {
              status: 0,
              code: VISIT_MISSING,
              message: "The offline visit was removed",
            },
          });
          summary.failed += 1;
          continue;
        }
      }
    }

    await save({ ...item, status: "syncing", error: null });
    try {
      const result = await deps.transport.send(item, visitId);
      await save({
        ...item,
        status: "synced",
        error: null,
        result,
        syncedAt: now().toISOString(),
      });
      summary.synced += 1;
    } catch (error) {
      if (
        error instanceof SyncNetworkError ||
        (error instanceof SyncHttpError && error.retryable)
      ) {
        await save({ ...item, status: "pending", error: null });
        summary.interrupted = true;
        break;
      }
      await save({ ...item, status: "failed", error: toQueueError(error) });
      summary.failed += 1;
    }
  }

  return summary;
}
