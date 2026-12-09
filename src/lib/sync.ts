/**
 * The outbox: sends unsynced events to the server, and keeps trying until it gets through.
 *
 *  - Events go in batches, oldest first. Only the ids the server confirms are marked synced.
 *  - Any failure (offline, timeout, 500, a reply lost on the way back) schedules a retry,
 *    waiting longer each time: about 1 s, 2 s, 4 s … up to 30 s, with jitter so many
 *    devices coming back online don't all hit the server at the same moment.
 *  - Sending the same event twice is harmless: the server keeps the first copy.
 *
 * Time, timers, randomness and the network are all passed in, so every case is unit-testable.
 */
import type { PosEvent } from './events';
import type { EventStore } from './storage';

export const BATCH_SIZE = 25;
export const MAX_BACKOFF_MS = 30_000;
export const REQUEST_TIMEOUT_MS = 10_000;

export interface SyncResponse {
  accepted: string[];
}

export interface Transport {
  send(storeId: string, events: PosEvent[]): Promise<SyncResponse>;
}

export type SyncState = 'idle' | 'syncing' | 'offline' | 'retrying';

export interface SyncStatus {
  state: SyncState;
  pending: number;
  lastSyncedAt: number | null;
  attempt: number;
  nextRetryAt: number | null;
  lastError: string | null;
}

/** Wait before retry number `attempt` (1-based): doubles each time, capped, with jitter between 50% and 100%. */
export function backoffDelay(attempt: number, random: number): number {
  const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempt - 1));
  return Math.round(base * (0.5 + random / 2));
}

export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Server answered ${status}`);
  }
}

export function fetchTransport(url = '/api/sync', timeoutMs = REQUEST_TIMEOUT_MS): Transport {
  return {
    async send(storeId, events) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId, events }),
          signal: controller.signal,
        });
        if (!res.ok) throw new HttpError(res.status);
        return (await res.json()) as SyncResponse;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function describeError(error: unknown): string {
  if (error instanceof HttpError) return error.message;
  if (error instanceof DOMException && error.name === 'AbortError') return 'The server took too long to answer';
  return 'Couldn’t reach the server';
}

export interface SyncOptions {
  store: EventStore;
  transport: Transport;
  storeId: string;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  isOnline?: () => boolean;
  /**
   * Runs the send loop while holding a lock, so only one tab syncs at a time.
   * Resolves false if another tab holds the lock (and `fn` didn't run).
   */
  withLock?: (fn: () => Promise<void>) => Promise<boolean>;
  onStatus?: (status: SyncStatus) => void;
  /** Called after events are confirmed, so the UI can refresh. */
  onSynced?: (ids: string[]) => void;
}

export class SyncEngine {
  status: SyncStatus = { state: 'idle', pending: 0, lastSyncedAt: null, attempt: 0, nextRetryAt: null, lastError: null };
  private current: Promise<void> | null = null;
  private again = false;
  private timer: unknown = null;
  private readonly o: Required<Omit<SyncOptions, 'onStatus' | 'onSynced'>> & Pick<SyncOptions, 'onStatus' | 'onSynced'>;

  constructor(options: SyncOptions) {
    this.o = {
      now: Date.now,
      random: Math.random,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      isOnline: () => true,
      withLock: async (fn) => {
        await fn();
        return true;
      },
      ...options,
    };
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    this.o.onStatus?.(this.status);
  }

  async refreshPending() {
    const pending = (await this.o.store.unsynced(Number.MAX_SAFE_INTEGER)).length;
    this.set({ pending });
  }

  /** Ask for a sync soon (after a sale, when the network comes back…). Safe to call any time. */
  kick() {
    if (this.timer !== null) {
      this.o.clearTimer(this.timer);
      this.timer = null;
    }
    void this.run();
  }

  /** Resolves when no send is in progress (a scheduled retry doesn't count). */
  idle(): Promise<void> {
    return this.current ?? Promise.resolve();
  }

  /**
   * Sends everything that's waiting. Resolves when done or when a retry has been scheduled.
   * If a run is already going, it's asked to go round once more, and you get the same promise.
   */
  run(): Promise<void> {
    if (this.current) {
      this.again = true;
      return this.current;
    }
    this.current = (async () => {
      try {
        do {
          this.again = false;
          const ran = await this.o.withLock(() => this.drain());
          if (!ran) await this.otherTabIsSending();
        } while (this.again);
      } finally {
        this.current = null;
      }
    })();
    return this.current;
  }

  /** Another tab is sending: just show where things stand; its "synced" broadcast wakes us again. */
  private async otherTabIsSending() {
    await this.refreshPending();
    const state: SyncState = !this.o.isOnline() ? 'offline' : this.status.pending > 0 ? 'syncing' : 'idle';
    this.set({ state, attempt: 0, nextRetryAt: null, lastError: null });
  }

  private async drain() {
    for (;;) {
      const batch = await this.o.store.unsynced(BATCH_SIZE);
      if (batch.length === 0) {
        this.set({ state: 'idle', pending: 0, attempt: 0, nextRetryAt: null, lastError: null });
        return;
      }
      if (!this.o.isOnline()) {
        await this.refreshPending();
        this.set({ state: 'offline', nextRetryAt: null });
        return;
      }
      this.set({ state: 'syncing' });
      try {
        const res = await this.o.transport.send(this.o.storeId, batch);
        const sent = new Set(batch.map((e) => e.id));
        const confirmed = res.accepted.filter((id) => sent.has(id));
        if (confirmed.length === 0) throw new Error('The server confirmed none of the events');
        await this.o.store.markSynced(confirmed, this.o.now());
        this.o.onSynced?.(confirmed);
        this.set({ lastSyncedAt: this.o.now(), attempt: 0, lastError: null });
        await this.refreshPending();
      } catch (error) {
        const attempt = this.status.attempt + 1;
        const delay = backoffDelay(attempt, this.o.random());
        await this.refreshPending();
        this.set({ state: 'retrying', attempt, nextRetryAt: this.o.now() + delay, lastError: describeError(error) });
        this.timer = this.o.setTimer(() => {
          this.timer = null;
          void this.run();
        }, delay);
        return;
      }
    }
  }
}
