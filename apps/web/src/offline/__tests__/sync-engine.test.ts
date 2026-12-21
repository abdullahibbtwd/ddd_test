import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureOfflineQueue,
  discardItem,
  enqueue,
  newQueueItem,
  refreshQueue,
  retryItem,
  submitOrQueue,
  syncNow,
} from "../offline-queue";
import { MemoryQueueStore } from "../queue-store";
import type { QueueItem, QueueResult, VisitRef } from "../queue-types";
import {
  runSync,
  SyncHttpError,
  SyncNetworkError,
  VISIT_MISSING,
  type SyncTransport,
} from "../sync-engine";

const USER = "user-1";

/**
 * In-memory stand-in for the API: keyed by clientMutationId, so a replay
 * returns the first result instead of creating a second record.
 */
class FakeServer implements SyncTransport {
  readonly sent: Array<{ type: QueueItem["type"]; id: string; visitId: string | null }> =
    [];
  readonly records = new Map<string, QueueResult>();
  /** Item id → error to throw (once per entry in the array). */
  readonly failures = new Map<string, Error[]>();
  /** Item id → record it but lose the response (simulated dropped connection). */
  readonly dropResponse = new Set<string>();
  private counter = 0;

  async send(item: QueueItem, visitId: string | null): Promise<QueueResult> {
    this.sent.push({ type: item.type, id: item.id, visitId });
    const failure = this.failures.get(item.id)?.shift();
    if (failure) throw failure;
    let record = this.records.get(item.id);
    if (!record) {
      this.counter += 1;
      record =
        item.type === "draft_invoice"
          ? {
              id: `invoice-${this.counter}`,
              number: String(this.counter).padStart(10, "0"),
            }
          : { id: `${item.type}-${this.counter}` };
      this.records.set(item.id, record);
    }
    if (this.dropResponse.delete(item.id)) throw new SyncNetworkError();
    return record;
  }
}

function visitItem(id: string, userId = USER) {
  return newQueueItem(
    userId,
    "visit",
    {
      body: {
        siteId: "site-1",
        visitDate: "2026-12-21",
        treatmentType: "DISINSECTION",
        employees: [],
        notes: null,
      } as never,
      display: { siteName: "Site", clientName: "Client" },
    },
    id,
  );
}

function at(item: QueueItem, createdAt: string): QueueItem {
  return { ...item, createdAt };
}

function child(
  type: "visit_product" | "point_checks" | "draft_invoice" | "cash_payment",
  visit: VisitRef,
  id: string,
) {
  switch (type) {
    case "visit_product":
      return newQueueItem(
        USER,
        type,
        {
          visit,
          body: { productId: "p1", quantity: "1.000", unit: "KG" as never, notes: null },
          display: { productName: "Product" },
        },
        id,
      );
    case "point_checks":
      return newQueueItem(
        USER,
        type,
        {
          visit,
          body: { checks: [{ pointId: "pt1", status: "OK" as never, notes: null }] },
          display: { pointLabels: { pt1: "1" } },
        },
        id,
      );
    case "draft_invoice":
      return newQueueItem(USER, type, { visit, provisionalNumber: `DRAFT-${id}` }, id);
    case "cash_payment":
      return newQueueItem(
        USER,
        type,
        {
          visit,
          body: { amount: "10.00", paidAt: "2026-12-21", notes: null },
          display: { collectedByName: "Field" },
        },
        id,
      );
  }
}

/** A full offline visit, enqueued in reverse order to prove the engine sorts. */
async function seedOfflineVisit(store: MemoryQueueStore) {
  const local = { localVisitId: "v" };
  const items = [
    at(child("cash_payment", local, "cash"), "2026-12-21T10:00:05.000Z"),
    at(child("draft_invoice", local, "inv"), "2026-12-21T10:00:04.000Z"),
    at(child("point_checks", local, "chk"), "2026-12-21T10:00:03.000Z"),
    at(child("visit_product", local, "prod"), "2026-12-21T10:00:02.000Z"),
    at(visitItem("v"), "2026-12-21T10:00:01.000Z"),
  ];
  for (const item of items) await store.put(item);
}

describe("runSync", () => {
  let store: MemoryQueueStore;
  let server: FakeServer;

  beforeEach(() => {
    store = new MemoryQueueStore();
    server = new FakeServer();
  });

  it("syncs visit → products/checks → draft invoice → cash and resolves the offline visit id", async () => {
    await seedOfflineVisit(store);

    const summary = await runSync({ store, transport: server, userId: USER });

    expect(summary).toEqual({ synced: 5, failed: 0, blocked: 0, interrupted: false });
    expect(server.sent.map((s) => s.type)).toEqual([
      "visit",
      "visit_product",
      "point_checks",
      "draft_invoice",
      "cash_payment",
    ]);
    const visitServerId = server.records.get("v")!.id;
    expect(server.sent.slice(1).every((s) => s.visitId === visitServerId)).toBe(true);
    const invoice = await store.get("inv");
    expect(invoice?.status).toBe("synced");
    expect(invoice?.result?.number).toMatch(/^\d{10}$/);
  });

  it("a failed step blocks the later steps of that visit; retry then syncs everything", async () => {
    await seedOfflineVisit(store);
    server.failures.set("v", [
      new SyncHttpError(
        409,
        "VISIT_DUPLICATE",
        "A visit already exists for this site and date",
      ),
    ]);

    const first = await runSync({ store, transport: server, userId: USER });

    expect(first).toEqual({ synced: 0, failed: 1, blocked: 4, interrupted: false });
    const failed = await store.get("v");
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toEqual({
      status: 409,
      code: "VISIT_DUPLICATE",
      message: "A visit already exists for this site and date",
    });
    for (const id of ["prod", "chk", "inv", "cash"]) {
      expect((await store.get(id))?.status).toBe("pending");
    }

    // Failed items stay failed until the user retries them.
    const idle = await runSync({ store, transport: server, userId: USER });
    expect(idle.synced).toBe(0);

    await store.put({ ...failed!, status: "pending", error: null });
    const second = await runSync({ store, transport: server, userId: USER });

    expect(second).toEqual({ synced: 5, failed: 0, blocked: 0, interrupted: false });
  });

  it("a lost response leaves the item pending; the replay reuses the key and creates nothing new", async () => {
    await seedOfflineVisit(store);
    server.dropResponse.add("prod");

    const first = await runSync({ store, transport: server, userId: USER });

    expect(first.interrupted).toBe(true);
    expect(first.synced).toBe(1);
    expect((await store.get("prod"))?.status).toBe("pending");
    expect((await store.get("inv"))?.status).toBe("pending");
    expect(server.records.size).toBe(2);

    const second = await runSync({ store, transport: server, userId: USER });

    expect(second).toEqual({ synced: 4, failed: 0, blocked: 0, interrupted: false });
    // "prod" was sent twice with the same id but recorded once.
    expect(server.sent.filter((s) => s.id === "prod")).toHaveLength(2);
    expect(server.records.size).toBe(5);
  });

  it("treats 401/429 as transient and keeps the item pending", async () => {
    await store.put(visitItem("v"));
    server.failures.set("v", [
      new SyncHttpError(429, "RATE_LIMITED", "Too many requests"),
    ]);

    const summary = await runSync({ store, transport: server, userId: USER });

    expect(summary).toMatchObject({ synced: 0, failed: 0, interrupted: true });
    expect((await store.get("v"))?.status).toBe("pending");
  });

  it("replays an item left in 'syncing' by a crash", async () => {
    await store.put({ ...visitItem("v"), status: "syncing" });

    const summary = await runSync({ store, transport: server, userId: USER });

    expect(summary.synced).toBe(1);
    expect((await store.get("v"))?.status).toBe("synced");
  });

  it("ignores other users' items", async () => {
    await store.put(visitItem("mine"));
    await store.put(visitItem("theirs", "user-2"));

    await runSync({ store, transport: server, userId: USER });

    expect(server.sent.map((s) => s.id)).toEqual(["mine"]);
    expect((await store.get("theirs"))?.status).toBe("pending");
  });

  it("fails an item whose offline visit was removed", async () => {
    await store.put(child("visit_product", { localVisitId: "gone" }, "prod"));

    const summary = await runSync({ store, transport: server, userId: USER });

    expect(summary.failed).toBe(1);
    expect((await store.get("prod"))?.error?.code).toBe(VISIT_MISSING);
    expect(server.sent).toHaveLength(0);
  });

  it("items on a server visit do not wait for other visits", async () => {
    server.failures.set("v", [new SyncHttpError(422, "VALIDATION_FAILED", "bad")]);
    await store.put(visitItem("v"));
    await store.put(child("visit_product", { visitId: "server-visit" }, "prod"));

    const summary = await runSync({ store, transport: server, userId: USER });

    expect(summary).toMatchObject({ synced: 1, failed: 1, blocked: 0 });
    expect(server.sent.find((s) => s.id === "prod")?.visitId).toBe("server-visit");
  });
});

describe("offline queue (submitOrQueue / retry / discard)", () => {
  let store: MemoryQueueStore;
  let server: FakeServer;
  let online = true;

  beforeEach(() => {
    online = true;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
    store = new MemoryQueueStore();
    server = new FakeServer();
    configureOfflineQueue({ store, transport: server });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("queues while offline and sends directly while online", async () => {
    online = false;
    const queued = await submitOrQueue(child("visit_product", { visitId: "sv" }, "a"));
    expect(queued.queued).toBe(true);
    expect(server.sent).toHaveLength(0);

    online = true;
    await discardItem(USER, "a");
    const sent = await submitOrQueue(child("visit_product", { visitId: "sv" }, "b"));
    expect(sent).toEqual({ queued: false, result: { id: "visit_product-1" } });
    expect(await store.list()).toHaveLength(0);
  });

  it("queues behind unsynced work on the same visit instead of jumping ahead", async () => {
    online = false;
    await submitOrQueue(child("visit_product", { visitId: "sv" }, "prod"));
    online = true;
    server.failures.set("prod", [new SyncNetworkError()]);

    const result = await submitOrQueue(child("draft_invoice", { visitId: "sv" }, "inv"));
    await syncNow(USER);

    expect(result.queued).toBe(true);
    expect(server.sent.map((s) => s.id)).toEqual(["prod"]);
    expect((await store.get("inv"))?.status).toBe("pending");
  });

  it("queues when the connection drops mid-request, and throws server errors", async () => {
    server.failures.set("net", [new SyncNetworkError()]);
    const dropped = await submitOrQueue(child("cash_payment", { visitId: "sv" }, "net"));
    expect(dropped.queued).toBe(true);
    expect((await store.get("net"))?.status).toBe("pending");

    server.failures.set("bad", [
      new SyncHttpError(422, "VISIT_NOT_INVOICED", "no invoice"),
    ]);
    await expect(
      submitOrQueue(child("cash_payment", { visitId: "other" }, "bad")),
    ).rejects.toBeInstanceOf(SyncHttpError);
  });

  it("retryItem re-sends a failed item with the same key", async () => {
    await enqueue({
      ...visitItem("v"),
      status: "failed",
      error: { status: 409, code: "VISIT_DUPLICATE", message: "dup" },
    });

    await retryItem(USER, "v");

    expect(server.sent.map((s) => s.id)).toEqual(["v"]);
    expect((await store.get("v"))?.status).toBe("synced");
  });

  it("discarding an offline visit removes the work recorded on it", async () => {
    online = false;
    await seedOfflineVisit(store);
    await refreshQueue();

    await discardItem(USER, "v");

    expect(await store.list()).toHaveLength(0);
  });
});
