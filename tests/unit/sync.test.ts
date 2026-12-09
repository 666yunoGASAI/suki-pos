/**
 * The outbox under failure. A real SyncServer sits behind a fake network that can drop
 * requests, drop replies (after the server already stored the events), or answer 500.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PosEvent } from '../../src/lib/events';
import { MemoryEventStore } from '../../src/lib/storage';
import { backoffDelay, BATCH_SIZE, describeError, fetchTransport, HttpError, MAX_BACKOFF_MS, SyncEngine, type Transport } from '../../src/lib/sync';
import { SyncServer } from '../../server/syncServer';

const STORE = 'store-under-test';
type Fault = 'ok' | 'down' | 'lost-reply' | '500';

function payment(i: number): PosEvent {
  return { type: 'payment', id: `e${String(i).padStart(3, '0')}`, at: 1000 + i, customerId: 'rosa', amount: 100 };
}

/** A network whose next requests fail as scripted; after the script runs out, it works. */
function network(server: SyncServer, script: Fault[] = []) {
  const calls: number[] = [];
  const transport: Transport = {
    async send(storeId, events) {
      calls.push(events.length);
      const fault = script.shift() ?? 'ok';
      if (fault === 'down') throw new TypeError('Failed to fetch');
      if (fault === '500') throw new HttpError(500);
      const res = server.receive(storeId, events);
      if (fault === 'lost-reply') throw new TypeError('Failed to fetch'); // stored, but the phone never hears back
      return { accepted: res.accepted };
    },
  };
  return { transport, calls };
}

/** Timers we fire by hand, so retries happen instantly and in order. */
function manualTimers() {
  const queue: { fn: () => void; ms: number }[] = [];
  return {
    setTimer: (fn: () => void, ms: number) => queue.push({ fn, ms }),
    clearTimer: () => queue.splice(0),
    pending: () => queue.map((t) => t.ms),
    async fireAll(engine: SyncEngine, max = 100) {
      for (let i = 0; i < max && queue.length; i++) {
        queue.shift()!.fn();
        await engine.idle(); // wait for the retry it started
      }
    },
  };
}

async function setup(count: number, script: Fault[] = [], online = () => true) {
  const store = new MemoryEventStore();
  for (let i = 0; i < count; i++) await store.add(payment(i));
  const server = new SyncServer();
  const net = network(server, script);
  const timers = manualTimers();
  const statuses: string[] = [];
  const engine = new SyncEngine({ store, transport: net.transport, storeId: STORE, now: () => 5000, random: () => 0.5, isOnline: online, setTimer: timers.setTimer, clearTimer: timers.clearTimer, onStatus: (s) => statuses.push(s.state) });
  return { store, server, net, timers, engine, statuses };
}

describe('backoff', () => {
  it('doubles from about a second, with jitter, capped at 30 s', () => {
    expect(backoffDelay(1, 0)).toBe(500);
    expect(backoffDelay(1, 1)).toBe(1000);
    expect(backoffDelay(3, 1)).toBe(4000);
    expect(backoffDelay(3, 0.5)).toBe(3000);
    expect(backoffDelay(6, 1)).toBe(MAX_BACKOFF_MS);
    expect(backoffDelay(40, 1)).toBe(MAX_BACKOFF_MS);
  });
});

describe('sending', () => {
  it('sends in batches, oldest first, and marks only what the server confirmed', async () => {
    const { engine, net, store, server, statuses } = await setup(60);
    await engine.run();
    expect(net.calls).toEqual([BATCH_SIZE, BATCH_SIZE, 10]);
    expect(await store.unsynced(1000)).toEqual([]);
    expect(server.summary(STORE).events).toBe(60);
    expect(engine.status).toMatchObject({ state: 'idle', pending: 0, attempt: 0, lastSyncedAt: 5000, lastError: null });
    expect(statuses).toContain('syncing');
  });

  it('does nothing when there is nothing to send', async () => {
    const { engine, net } = await setup(0);
    await engine.run();
    expect(net.calls).toEqual([]);
    expect(engine.status.state).toBe('idle');
  });

  it('waits while offline, without trying', async () => {
    const { engine, net, timers } = await setup(3, [], () => false);
    await engine.run();
    expect(net.calls).toEqual([]);
    expect(engine.status).toMatchObject({ state: 'offline', pending: 3 });
    expect(timers.pending()).toEqual([]); // no retry loop: the "online" event wakes it
  });

  it('a reply that confirms nothing counts as a failure', async () => {
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const timers = manualTimers();
    const engine = new SyncEngine({ store, storeId: STORE, transport: { send: async () => ({ accepted: ['someone-else'] }) }, setTimer: timers.setTimer, random: () => 1 });
    await engine.run();
    expect(engine.status).toMatchObject({ state: 'retrying', pending: 1, attempt: 1, lastError: 'Couldn’t reach the server' });
    expect(await store.unsynced(10)).toHaveLength(1);
  });

  it('something saved while a send is in flight goes out straight after', async () => {
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const server = new SyncServer();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const engine = new SyncEngine({
      store,
      storeId: STORE,
      transport: {
        async send(id, events) {
          await gate;
          return { accepted: server.receive(id, events).accepted };
        },
      },
    });
    const first = engine.run();
    await store.add(payment(2));
    engine.kick(); // a new sale while the first request is still out
    release();
    await first;
    expect(server.summary(STORE).events).toBe(2);
  });
});

describe('failures', () => {
  it('retries after the network is down, waiting longer each time', async () => {
    const { engine, timers, server } = await setup(2, ['down', 'down', '500']);
    await engine.run();
    expect(engine.status).toMatchObject({ state: 'retrying', attempt: 1, nextRetryAt: 5000 + 750, lastError: 'Couldn’t reach the server' });
    expect(timers.pending()).toEqual([750]);
    await timers.fireAll(engine, 1);
    expect(timers.pending()).toEqual([1500]);
    await timers.fireAll(engine, 1);
    expect(engine.status.lastError).toBe('Server answered 500');
    expect(timers.pending()).toEqual([3000]);
    await timers.fireAll(engine);
    expect(engine.status).toMatchObject({ state: 'idle', attempt: 0 });
    expect(server.summary(STORE).events).toBe(2);
  });

  it('a lost reply is retried, and the server still counts each sale once', async () => {
    const { engine, timers, server, store } = await setup(5, ['lost-reply', 'lost-reply']);
    await engine.run();
    expect(server.summary(STORE).events).toBe(5); // stored the first time…
    expect(await store.unsynced(10)).toHaveLength(5); // …but the phone doesn't know yet
    await timers.fireAll(engine);
    expect(await store.unsynced(10)).toEqual([]);
    expect(server.summary(STORE)).toMatchObject({ events: 5, payments: 5, paymentsTotal: 500 });
  });

  it('"Retry now" cancels the waiting timer and tries at once', async () => {
    const { engine, timers, server } = await setup(1, ['down']);
    await engine.run();
    expect(timers.pending()).toHaveLength(1);
    engine.kick();
    await engine.idle();
    expect(timers.pending()).toEqual([]);
    expect(server.summary(STORE).events).toBe(1);
  });

  it('whatever fails, every event reaches the server exactly once (property)', async () => {
    const fault = fc.constantFrom<Fault>('ok', 'down', 'lost-reply', '500');
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 80 }), fc.array(fault, { maxLength: 30 }), async (count, script) => {
        const { engine, timers, server, store } = await setup(count, [...script]);
        await engine.run();
        await timers.fireAll(engine, 200);
        expect(await store.unsynced(1000)).toEqual([]);
        expect(server.summary(STORE).events).toBe(count);
        expect(server.summary(STORE).paymentsTotal).toBe(count * 100);
      }),
      { numRuns: 150 },
    );
  });

  it('explains errors in plain words', () => {
    expect(describeError(new HttpError(503))).toBe('Server answered 503');
    expect(describeError(new DOMException('x', 'AbortError'))).toBe('The server took too long to answer');
    expect(describeError(new TypeError('Failed to fetch'))).toBe('Couldn’t reach the server');
    expect(describeError(new DOMException('x', 'NetworkError'))).toBe('Couldn’t reach the server');
  });
});

describe('several tabs', () => {
  it('a tab that can’t get the lock still shows the right status', async () => {
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const send = { calls: 0 };
    let online = true;
    const engine = new SyncEngine({
      store,
      storeId: STORE,
      isOnline: () => online,
      transport: { send: async () => (send.calls++, { accepted: [] }) },
      withLock: async () => false, // another tab holds it
    });
    await engine.run();
    expect(send.calls).toBe(0);
    expect(engine.status).toMatchObject({ state: 'syncing', pending: 1 });
    await store.markSynced(['e001'], 1); // the other tab finished
    await engine.run();
    expect(engine.status).toMatchObject({ state: 'idle', pending: 0 });
    online = false;
    await engine.run();
    expect(engine.status.state).toBe('offline');
  });
});

describe('the engine itself', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts idle with nothing pending', () => {
    const engine = new SyncEngine({ store: new MemoryEventStore(), storeId: STORE, transport: { send: async () => ({ accepted: [] }) } });
    expect(engine.status).toEqual({ state: 'idle', pending: 0, lastSyncedAt: null, attempt: 0, nextRetryAt: null, lastError: null });
  });

  it('two overlapping runs send once', async () => {
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const server = new SyncServer();
    let calls = 0;
    const engine = new SyncEngine({
      store,
      storeId: STORE,
      transport: {
        async send(id, events) {
          calls++;
          await new Promise((r) => setTimeout(r, 5));
          return { accepted: server.receive(id, events).accepted };
        },
      },
    });
    await Promise.all([engine.run(), engine.run()]);
    expect(calls).toBe(1);
  });

  it('a sale saved just as the outbox finishes still goes out', async () => {
    const inner = new MemoryEventStore();
    await inner.add(payment(1));
    const server = new SyncServer();
    let engine!: SyncEngine;
    let sneaked = false;
    const store = Object.assign(Object.create(inner) as MemoryEventStore, {
      async unsynced(limit: number) {
        const rows = await inner.unsynced(limit);
        // Only the outbox's own "anything left?" check (a full batch request), not a status refresh.
        if (rows.length === 0 && limit === BATCH_SIZE && !sneaked) {
          sneaked = true;
          await inner.add(payment(2)); // saved at this exact moment…
          engine.kick(); // …and the sale screen asks for a sync
        }
        return rows;
      },
    });
    engine = new SyncEngine({ store, storeId: STORE, transport: { send: async (id, events) => ({ accepted: server.receive(id, events).accepted }) } });
    await engine.run();
    expect(server.summary(STORE).events).toBe(2);
  });

  it('uses real timers by default to retry', async () => {
    vi.useFakeTimers();
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const server = new SyncServer();
    let down = true;
    const engine = new SyncEngine({
      store,
      storeId: STORE,
      random: () => 1,
      transport: {
        async send(id, events) {
          if (down) throw new TypeError('Failed to fetch');
          return { accepted: server.receive(id, events).accepted };
        },
      },
    });
    await engine.run();
    expect(vi.getTimerCount()).toBe(1);
    down = false;
    await vi.advanceTimersByTimeAsync(1000);
    await engine.idle();
    expect(server.summary(STORE).events).toBe(1);
    engine.kick(); // nothing waiting: no timer left behind
    await engine.idle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('"Retry now" cancels the pending real timer', async () => {
    vi.useFakeTimers();
    const store = new MemoryEventStore();
    await store.add(payment(1));
    const engine = new SyncEngine({ store, storeId: STORE, transport: { send: async () => { throw new TypeError('x'); } } });
    await engine.run();
    expect(vi.getTimerCount()).toBe(1);
    engine.kick();
    await engine.idle();
    expect(vi.getTimerCount()).toBe(1); // the old timer was cleared and one new retry was scheduled
  });
});

describe('the browser transport', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('POSTs JSON and returns the server’s answer', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ accepted: ['e001'] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    const res = await fetchTransport('/api/sync').send(STORE, [payment(1)]);
    expect(res).toEqual({ accepted: ['e001'] });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/sync');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({ storeId: STORE, events: [payment(1)] });
    expect(vi.getTimerCount()).toBe(0); // the timeout was cleared
  });

  it('uses /api/sync by default and turns an error status into HttpError', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchTransport().send(STORE, [])).rejects.toThrow('Server answered 503');
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('/api/sync');
  });

  it('gives up on a server that never answers', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const error = await fetchTransport('/api/sync', 20).send(STORE, []).catch((e: unknown) => e);
    expect(describeError(error)).toBe('The server took too long to answer');
  });
});
