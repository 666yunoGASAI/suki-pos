import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { newId, replay, type PosEvent, type StoreState } from '../lib/events';
import type { CartLine } from '../lib/pos';
import { IdbEventStore, storeId, type EventStore, type StoredEvent } from '../lib/storage';
import { fetchTransport, SyncEngine, type SyncStatus } from '../lib/sync';

const CART_KEY = 'suki-pos:cart';
const SEQ_KEY = 'suki-pos:seq';

/** Next number in the device's record order. Never goes backwards, even if storage was cleared. */
function nextSeq(rows: StoredEvent[]): number {
  let stored = 0;
  try {
    stored = Number(localStorage.getItem(SEQ_KEY)) || 0;
  } catch {
    /* storage blocked */
  }
  const next = Math.max(stored, ...rows.map((r) => r.event.seq ?? 0)) + 1;
  try {
    localStorage.setItem(SEQ_KEY, String(next));
  } catch {
    /* storage blocked */
  }
  return next;
}
const CHANNEL = 'suki-pos';

interface PosValue {
  ready: boolean;
  state: StoreState;
  rows: StoredEvent[];
  unsyncedIds: Set<string>;
  sync: SyncStatus;
  online: boolean;
  storeId: string;
  cart: CartLine[];
  setCart: (next: CartLine[] | ((c: CartLine[]) => CartLine[])) => void;
  /** Saves an event on this device first, then asks the outbox to send it. */
  record: (event: PosEvent) => Promise<void>;
  syncNow: () => void;
  resetDemo: () => Promise<void>;
}

const PosContext = createContext<PosValue | null>(null);

function loadCart(): CartLine[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CART_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Only one tab sends at a time; the others wait for its "synced" broadcast. */
async function withTabLock(fn: () => Promise<void>): Promise<boolean> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) {
    await fn();
    return true;
  }
  return locks.request('suki-pos-sync', { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await fn();
    return true;
  });
}

export function PosProvider({ children, store: injected }: { children: ReactNode; store?: EventStore }) {
  const store = useMemo(() => injected ?? new IdbEventStore(), [injected]);
  const id = useMemo(storeId, []);
  const [rows, setRows] = useState<StoredEvent[]>([]);
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [cart, setCartState] = useState<CartLine[]>(loadCart);
  const channel = useRef<BroadcastChannel | null>(null);
  const [sync, setSync] = useState<SyncStatus>({ state: 'idle', pending: 0, lastSyncedAt: null, attempt: 0, nextRetryAt: null, lastError: null });

  const reload = useCallback(async () => {
    setRows(await store.all());
  }, [store]);

  const engine = useMemo(
    () =>
      new SyncEngine({
        store,
        transport: fetchTransport(),
        storeId: id,
        isOnline: () => navigator.onLine,
        withLock: withTabLock,
        onStatus: setSync,
        onSynced: () => {
          void reload();
          channel.current?.postMessage('changed');
        },
      }),
    [store, id, reload],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      await reload();
      await engine.refreshPending();
      if (alive) setReady(true);
      engine.kick();
    })();
    const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;
    channel.current = bc;
    if (bc) {
      bc.onmessage = () => {
        void reload();
        void engine.refreshPending().then(() => engine.kick());
      };
    }
    const goOnline = () => {
      setOnline(true);
      engine.kick();
    };
    const goOffline = () => {
      setOnline(false);
      engine.kick(); // updates the status to "offline"
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    // A safety net: if a retry timer was lost (e.g. the tab slept), try again every 30 s.
    const interval = window.setInterval(() => engine.status.pending > 0 && engine.kick(), 30_000);
    return () => {
      alive = false;
      bc?.close();
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.clearInterval(interval);
    };
  }, [engine, reload]);

  const setCart = useCallback((next: CartLine[] | ((c: CartLine[]) => CartLine[])) => {
    setCartState((current) => {
      const value = typeof next === 'function' ? next(current) : next;
      try {
        localStorage.setItem(CART_KEY, JSON.stringify(value));
      } catch {
        /* storage blocked: the cart still works for this visit */
      }
      return value;
    });
  }, []);

  const state = useMemo(() => replay(rows.map((r) => r.event)), [rows]);
  const unsyncedIds = useMemo(() => new Set(rows.filter((r) => r.syncedAt === null).map((r) => r.id)), [rows]);

  const value: PosValue = {
    ready,
    state,
    rows,
    unsyncedIds,
    sync,
    online,
    storeId: id,
    cart,
    setCart,
    record: async (incoming) => {
      const event = { ...incoming, seq: nextSeq(rows) };
      await store.add(event); // saved on the device before anything else
      setRows((r) => (r.some((x) => x.id === event.id) ? r : [...r, { id: event.id, event, syncedAt: null }]));
      channel.current?.postMessage('changed');
      await engine.refreshPending();
      engine.kick();
    },
    syncNow: () => engine.kick(),
    resetDemo: async () => {
      await store.clear();
      try {
        localStorage.removeItem('suki-pos:store-id');
        localStorage.removeItem(CART_KEY);
        localStorage.removeItem(SEQ_KEY);
      } catch {
        /* ignore */
      }
      window.location.reload();
    },
  };

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}

export function usePos(): PosValue {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used inside PosProvider');
  return ctx;
}

export { newId };

/** Re-renders every `ms` (for "retrying in 8 s" countdowns and relative times). */
export function useTick(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}
