import type { QueueItem } from "./queue-types";

/** Persistence for the sync queue. IndexedDB in the app, memory in unit tests. */
export interface QueueStore {
  list(): Promise<QueueItem[]>;
  get(id: string): Promise<QueueItem | undefined>;
  put(item: QueueItem): Promise<void>;
  delete(id: string): Promise<void>;
}

const DB_NAME = "ddcrm-offline";
const DB_VERSION = 1;
const STORE = "sync_queue";

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class IndexedDbQueueStore implements QueueStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: "id" });
            store.createIndex("userId", "userId");
            store.createIndex("status", "status");
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          this.dbPromise = null;
          reject(request.error);
        };
      });
    }
    return this.dbPromise;
  }

  private async run<T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.db();
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const [result] = await Promise.all([promisify(fn(tx.objectStore(STORE))), done]);
    return result;
  }

  list(): Promise<QueueItem[]> {
    return this.run("readonly", (s) => s.getAll() as IDBRequest<QueueItem[]>);
  }

  get(id: string): Promise<QueueItem | undefined> {
    return this.run("readonly", (s) => s.get(id) as IDBRequest<QueueItem | undefined>);
  }

  async put(item: QueueItem): Promise<void> {
    await this.run("readwrite", (s) => s.put(item));
  }

  async delete(id: string): Promise<void> {
    await this.run("readwrite", (s) => s.delete(id));
  }
}

export class MemoryQueueStore implements QueueStore {
  private readonly items = new Map<string, QueueItem>();

  async list(): Promise<QueueItem[]> {
    return [...this.items.values()].map((item) => structuredClone(item));
  }

  async get(id: string): Promise<QueueItem | undefined> {
    const item = this.items.get(id);
    return item ? structuredClone(item) : undefined;
  }

  async put(item: QueueItem): Promise<void> {
    this.items.set(item.id, structuredClone(item));
  }

  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }
}
