/**
 * The device's copy of every event, in IndexedDB (it survives reloads, closed tabs and dead batteries).
 * `syncedAt` is null until the server has confirmed it holds the event.
 */
import { openDB, type IDBPDatabase } from 'idb';
import { eventOrder, type PosEvent } from './events';

export interface StoredEvent {
  id: string;
  event: PosEvent;
  syncedAt: number | null;
}

export interface EventStore {
  add(event: PosEvent): Promise<void>;
  all(): Promise<StoredEvent[]>;
  /** Oldest unsynced events first. */
  unsynced(limit: number): Promise<PosEvent[]>;
  markSynced(ids: string[], at: number): Promise<void>;
  clear(): Promise<void>;
}

const byTime = (a: StoredEvent, b: StoredEvent) => eventOrder(a.event, b.event);

/** In-memory store, for unit tests. */
export class MemoryEventStore implements EventStore {
  private rows = new Map<string, StoredEvent>();
  async add(event: PosEvent) {
    if (!this.rows.has(event.id)) this.rows.set(event.id, { id: event.id, event, syncedAt: null });
  }
  async all() {
    return [...this.rows.values()].sort(byTime);
  }
  async unsynced(limit: number) {
    return (await this.all()).filter((r) => r.syncedAt === null).slice(0, limit).map((r) => r.event);
  }
  async markSynced(ids: string[], at: number) {
    for (const id of ids) {
      const row = this.rows.get(id);
      if (row && row.syncedAt === null) row.syncedAt = at;
    }
  }
  async clear() {
    this.rows.clear();
  }
}

const DB_NAME = 'suki-pos';
const EVENTS = 'events';

export class IdbEventStore implements EventStore {
  private db: Promise<IDBPDatabase>;
  constructor(name = DB_NAME) {
    this.db = openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore(EVENTS, { keyPath: 'id' });
      },
    });
  }
  async add(event: PosEvent) {
    const db = await this.db;
    const tx = db.transaction(EVENTS, 'readwrite');
    // Never overwrite: re-adding an event must not reset its "synced" mark.
    if (!(await tx.store.get(event.id))) await tx.store.put({ id: event.id, event, syncedAt: null } satisfies StoredEvent);
    await tx.done;
  }
  async all() {
    const rows = (await (await this.db).getAll(EVENTS)) as StoredEvent[];
    return rows.sort(byTime);
  }
  async unsynced(limit: number) {
    return (await this.all()).filter((r) => r.syncedAt === null).slice(0, limit).map((r) => r.event);
  }
  async markSynced(ids: string[], at: number) {
    const db = await this.db;
    const tx = db.transaction(EVENTS, 'readwrite');
    for (const id of ids) {
      const row = (await tx.store.get(id)) as StoredEvent | undefined;
      if (row && row.syncedAt === null) await tx.store.put({ ...row, syncedAt: at });
    }
    await tx.done;
  }
  async clear() {
    await (await this.db).clear(EVENTS);
  }
}

const STORE_ID_KEY = 'suki-pos:store-id';

/** Each device is its own store on the demo server. */
export function storeId(): string {
  try {
    let id = localStorage.getItem(STORE_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(STORE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'no-storage';
  }
}
