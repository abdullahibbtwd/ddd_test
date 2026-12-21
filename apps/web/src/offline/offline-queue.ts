import { useMemo, useSyncExternalStore } from "react";
import { IndexedDbQueueStore, MemoryQueueStore, type QueueStore } from "./queue-store";
import {
  compareForSync,
  runSync,
  SyncNetworkError,
  type SyncSummary,
  type SyncTransport,
} from "./sync-engine";
import { httpTransport } from "./transport";
import {
  visitKeyOf,
  type QueueItem,
  type QueueItemFor,
  type QueueItemType,
  type QueuePayloadByType,
  type QueueResult,
} from "./queue-types";

/** Synced items stay visible this long (real invoice number, links), then are purged. */
const SYNCED_RETENTION_MS = 24 * 60 * 60 * 1000;

let store: QueueStore =
  typeof indexedDB !== "undefined" ? new IndexedDbQueueStore() : new MemoryQueueStore();
let transport: SyncTransport = httpTransport;

type State = { items: QueueItem[]; syncing: boolean; lastSummary: SyncSummary | null };
let state: State = { items: [], syncing: false, lastSummary: null };
const listeners = new Set<() => void>();

function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getState() {
  return state;
}

/** Test seam: swap persistence/transport and reset state. */
export function configureOfflineQueue(deps: {
  store?: QueueStore;
  transport?: SyncTransport;
}) {
  if (deps.store) store = deps.store;
  if (deps.transport) transport = deps.transport;
  state = { items: [], syncing: false, lastSummary: null };
}

export async function refreshQueue(): Promise<QueueItem[]> {
  const items = (await store.list()).sort(compareForSync);
  setState({ items });
  return items;
}

export function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function hasUnsyncedForVisit(userId: string, key: string): boolean {
  return state.items.some(
    (item) =>
      item.userId === userId && item.status !== "synced" && visitKeyOf(item) === key,
  );
}

export function newQueueItem<T extends QueueItemType>(
  userId: string,
  type: T,
  payload: QueuePayloadByType[T],
  id: string = crypto.randomUUID(),
): QueueItemFor<T> {
  return {
    id,
    userId,
    type,
    payload,
    status: "pending",
    error: null,
    createdAt: new Date().toISOString(),
  };
}

export async function enqueue(item: QueueItem): Promise<void> {
  await store.put(item);
  await refreshQueue();
}

const syncedListeners = new Set<() => void | Promise<void>>();

/** Called after a sync run that wrote something, so screens can refetch. */
export function onQueueSynced(listener: () => void | Promise<void>): () => void {
  syncedListeners.add(listener);
  return () => syncedListeners.delete(listener);
}

let inFlight: Promise<SyncSummary | null> | null = null;

/** Single-flight sync of the user's queue. Returns null when offline. */
export function syncNow(userId: string): Promise<SyncSummary | null> {
  if (inFlight) return inFlight;
  if (!isOnline()) return Promise.resolve(null);
  inFlight = (async () => {
    setState({ syncing: true });
    try {
      const summary = await runSync({ store, transport, userId });
      setState({ lastSummary: summary });
      if (summary.synced > 0) {
        await Promise.all([...syncedListeners].map((listener) => listener()));
      }
      return summary;
    } finally {
      await refreshQueue();
      setState({ syncing: false });
      inFlight = null;
    }
  })();
  return inFlight;
}

export async function retryItem(userId: string, id: string): Promise<void> {
  const item = await store.get(id);
  if (!item || item.userId !== userId) return;
  await store.put({ ...item, status: "pending", error: null });
  await refreshQueue();
  await syncNow(userId);
}

/** Removes an item; discarding an offline visit also removes the work recorded on it. */
export async function discardItem(userId: string, id: string): Promise<void> {
  const items = await store.list();
  const doomed = items.filter(
    (item) =>
      item.userId === userId &&
      (item.id === id ||
        (item.type !== "visit" &&
          "localVisitId" in item.payload.visit &&
          item.payload.visit.localVisitId === id)),
  );
  for (const item of doomed) await store.delete(item.id);
  await refreshQueue();
}

/** Drops synced items older than a day, unless unsynced work still points at them. */
export async function purgeSynced(userId: string, now: Date = new Date()): Promise<void> {
  const items = await store.list();
  const referenced = new Set(
    items
      .filter((item) => item.status !== "synced" && item.type !== "visit")
      .map((item) => visitKeyOf(item)),
  );
  for (const item of items) {
    if (item.userId !== userId || item.status !== "synced" || !item.syncedAt) continue;
    if (now.getTime() - Date.parse(item.syncedAt) < SYNCED_RETENTION_MS) continue;
    if (item.type === "visit" && referenced.has(item.id)) continue;
    await store.delete(item.id);
  }
  await refreshQueue();
}

export type SubmitResult =
  { queued: true; item: QueueItem } | { queued: false; result: QueueResult };

/**
 * Online: send now (same idempotency key the queue would use). Offline, a lost
 * connection, or earlier unsynced work on the same visit: queue it instead so
 * the server sees the steps in order. Server errors are thrown to the caller.
 */
export async function submitOrQueue(item: QueueItem): Promise<SubmitResult> {
  const key = visitKeyOf(item);
  const mustQueue =
    !isOnline() ||
    (item.type !== "visit" && "localVisitId" in item.payload.visit) ||
    hasUnsyncedForVisit(item.userId, key);
  if (mustQueue) {
    await enqueue(item);
    if (isOnline()) void syncNow(item.userId);
    return { queued: true, item };
  }

  const visitId =
    item.type === "visit" || !("visitId" in item.payload.visit)
      ? null
      : item.payload.visit.visitId;
  try {
    return { queued: false, result: await transport.send(item, visitId) };
  } catch (error) {
    if (error instanceof SyncNetworkError) {
      await enqueue(item);
      return { queued: true, item };
    }
    throw error;
  }
}

export function useOfflineQueueState() {
  return useSyncExternalStore(subscribe, getState, getState);
}

/** The signed-in user's queue (all statuses), in sync order. */
export function useUserQueue(userId: string): QueueItem[] {
  const { items } = useOfflineQueueState();
  return useMemo(() => items.filter((item) => item.userId === userId), [items, userId]);
}

/** Queue items recorded against one visit (server id or offline visit id). */
export function useVisitQueue(userId: string, visitKey: string): QueueItem[] {
  const items = useUserQueue(userId);
  return useMemo(
    () => items.filter((item) => visitKeyOf(item) === visitKey),
    [items, visitKey],
  );
}

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function useIsOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}
