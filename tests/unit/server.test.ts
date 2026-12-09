/** The head-office server: validation, idempotency, the HTTP handler. And the device's IndexedDB store. */
import 'fake-indexeddb/auto';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PosEvent } from '../../src/lib/events';
import { IdbEventStore, MemoryEventStore, storeId } from '../../src/lib/storage';
import { createHandler, MAX_BATCH, MAX_EVENTS_PER_STORE, MAX_STORES, SyncServer, validateBatch } from '../../server/syncServer';

const STORE = 'store-under-test';
const pay = (id: string, at = 1): PosEvent => ({ type: 'payment', id, at, customerId: 'rosa', amount: 100 });

describe('validation', () => {
  it('accepts a well-formed batch of each event type', () => {
    expect(
      validateBatch({
        storeId: STORE,
        events: [
          pay('a'),
          { type: 'customer', id: 'b', at: 1, customerId: 'c1', name: 'Mang Lito', limit: 30000 },
          { type: 'sale', id: 'c', at: 1, lines: [], total: 0, payment: { kind: 'cash', tendered: 0, change: 0 } },
        ],
      }),
    ).toBeNull();
  });

  it('takes up to 100 events at once', () => {
    expect(validateBatch({ storeId: STORE, events: Array.from({ length: MAX_BATCH }, (_, i) => pay(`e${i}`)) })).toBeNull();
  });

  it('checks every field of every event type', () => {
    const bad = (e: unknown) => validateBatch({ storeId: STORE, events: [e] });
    const sale = { type: 'sale', id: 'x', at: 1, lines: [], total: 0, payment: { kind: 'cash' } };
    const payment = { type: 'payment', id: 'x', at: 1, customerId: 'rosa', amount: 100 };
    const customer = { type: 'customer', id: 'x', at: 1, customerId: 'c', name: 'Lito', limit: 30000 };
    const invalid = 'Event x is not a valid sale, payment or customer';
    for (const e of [null, 5, 'x', { ...payment, id: 7 }, { ...payment, id: '' }, { ...payment, at: undefined }]) expect(bad(e)).toBe('Every event needs an id and a time');
    for (const e of [
      { ...sale, lines: 'x' },
      { ...sale, total: 1.5 },
      { ...sale, payment: 'cash' },
      { ...sale, type: 'payment' },
      { ...payment, customerId: 1 },
      { ...payment, amount: '100' },
      { ...payment, type: 'customer' },
      { ...customer, customerId: 1 },
      { ...customer, name: 5 },
      { ...customer, limit: 'big' },
      { ...customer, type: 'sale' },
    ]) {
      expect(bad(e), JSON.stringify(e)).toBe(invalid);
    }
    for (const e of [sale, payment, customer]) expect(bad(e)).toBeNull();
    expect(bad({ ...payment, seq: 4 })).toBeNull();
    expect(bad({ ...payment, seq: '4' })).toBe('Event x has an invalid sequence number');
    expect(bad({ ...payment, seq: 1.5 })).toBe('Event x has an invalid sequence number');
  });

  it('rejects anything else with a reason', () => {
    expect(validateBatch(null)).toBe('Send JSON: { storeId, events }');
    expect(validateBatch({ storeId: 'short', events: [] })).toBe('storeId is missing or invalid');
    expect(validateBatch({ storeId: STORE, events: 'x' })).toBe('events must be a list');
    expect(validateBatch({ storeId: STORE, events: Array.from({ length: MAX_BATCH + 1 }, (_, i) => pay(`e${i}`)) })).toBe('Send at most 100 events at a time');
    expect(validateBatch({ storeId: STORE, events: [{ id: '', at: 1, type: 'payment' }] })).toBe('Every event needs an id and a time');
    expect(validateBatch({ storeId: STORE, events: [{ id: 'x', at: '1', type: 'payment' }] })).toBe('Every event needs an id and a time');
    expect(validateBatch({ storeId: STORE, events: [{ id: 'x', at: 1, type: 'refund' }] })).toBe('Event x is not a valid sale, payment or customer');
    expect(validateBatch({ storeId: STORE, events: [{ id: 'x', at: 1, type: 'payment', customerId: 'rosa', amount: 1.5 }] })).toBe('Event x is not a valid sale, payment or customer');
    expect(validateBatch({ storeId: STORE, events: [{ id: 'x', at: 1, type: 'sale', lines: [], total: 1, payment: null }] })).toBe('Event x is not a valid sale, payment or customer');
  });
});

describe('storing events', () => {
  it('keeps each event id once, and confirms duplicates too', () => {
    const server = new SyncServer();
    expect(server.receive(STORE, [pay('a'), pay('b')])).toEqual({ accepted: ['a', 'b'], added: 2, duplicates: 0 });
    expect(server.receive(STORE, [pay('b'), pay('c')])).toEqual({ accepted: ['b', 'c'], added: 1, duplicates: 1 });
    expect(server.summary(STORE)).toMatchObject({ events: 3, payments: 3, paymentsTotal: 300 });
  });

  it('keeps stores apart', () => {
    const server = new SyncServer();
    server.receive(STORE, [pay('a')]);
    expect(server.summary('another-store').events).toBe(0);
    expect(server.summary('another-store').lastReceivedAt).toBeNull();
  });

  it('stops accepting new events when a store is full, without confirming them', () => {
    const server = new SyncServer();
    for (let i = 0; i < MAX_EVENTS_PER_STORE / 100; i++) server.receive(STORE, Array.from({ length: 100 }, (_, j) => pay(`e${i}-${j}`)));
    expect(server.receive(STORE, [pay('one-too-many'), pay('e0-0')])).toEqual({ accepted: ['e0-0'], added: 0, duplicates: 1 });
  });

  it('forgets the least recently used store once 1000 stores are in memory', () => {
    const server = new SyncServer();
    server.receive('store-first-0000', [pay('a')], 1);
    for (let i = 1; i < MAX_STORES; i++) server.receive(`store-${String(i).padStart(10, '0')}`, [pay('a')], 1 + i);
    expect(server.summary('store-first-0000').events).toBe(1); // exactly full: nothing forgotten yet
    server.receive('store-latest-000', [pay('a')], 5000);
    expect(server.summary('store-first-0000').events).toBe(0);
    expect(server.summary('store-0000000001').events).toBe(1);
    expect(server.summary('store-latest-000').events).toBe(1);
  });

  it('summarises what it holds', () => {
    const server = new SyncServer();
    server.receive(
      STORE,
      [
        { type: 'sale', id: 's', at: 1, total: 4800, lines: [{ productId: 'sardinas', unit: 'piece', qty: 2, unitPrice: 2400, pieces: 2 }], payment: { kind: 'utang', customerId: 'rosa' } },
        pay('p', 2),
      ],
      99,
    );
    expect(server.summary(STORE)).toEqual({ events: 2, sales: 1, salesTotal: 4800, payments: 1, paymentsTotal: 100, utangOutstanding: 4700, lastReceivedAt: 99 });
  });
});

function call(handler: ReturnType<typeof createHandler>, method: string, url: string, body?: unknown) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]), { method, url });
  return new Promise<{ status: number; json: Record<string, unknown>; headers: Record<string, string> }>((resolve) => {
    const res = {
      statusCode: 0,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k] = v;
      },
      end(text: string) {
        resolve({ status: this.statusCode, json: JSON.parse(text), headers: this.headers });
      },
    };
    void handler(req as never, res as never);
  });
}

describe('HTTP handler', () => {
  it('stores with POST and summarises with GET', async () => {
    const handler = createHandler();
    expect(await call(handler, 'POST', '/api/sync', { storeId: STORE, events: [pay('a')] })).toEqual({
      status: 200,
      json: { accepted: ['a'], added: 1, duplicates: 0 },
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
    const got = await call(handler, 'GET', `/api/sync?storeId=${STORE}`);
    expect(got.status).toBe(200);
    expect(got.json.events).toBe(1);
  });

  it('accepts a body that Vercel already parsed, as an object or a string', async () => {
    const handler = createHandler();
    const asString = Object.assign(Readable.from([]), { method: 'POST', url: '/api/sync', body: JSON.stringify({ storeId: STORE, events: [pay('b')] }) });
    const res1 = { statusCode: 0, setHeader() {}, end() {} };
    await handler(asString as never, res1 as never);
    expect(res1.statusCode).toBe(200);
    const req = Object.assign(Readable.from([]), { method: 'POST', url: '/api/sync', body: { storeId: STORE, events: [pay('a')] } });
    const res = { statusCode: 0, setHeader() {}, end() {} };
    await handler(req as never, res as never);
    const result = res.statusCode;
    expect(result).toBe(200);
  });

  it('answers bad requests with 400 and other methods with 405', async () => {
    const handler = createHandler();
    expect(await call(handler, 'POST', '/api/sync', '{oops')).toMatchObject({ status: 400, json: { error: 'Body is not valid JSON' } });
    expect(await call(handler, 'POST', '/api/sync', 'null')).toMatchObject({ status: 400, json: { error: 'Send JSON: { storeId, events }' } });
    expect(await call(handler, 'POST', '/api/sync', '7')).toMatchObject({ status: 400, json: { error: 'Send JSON: { storeId, events }' } });
    expect((await call(handler, 'POST', '/api/sync', { storeId: STORE })).json).toEqual({ error: 'events must be a list' });
    expect((await call(handler, 'POST', '/api/sync', { storeId: 42, events: [] })).json).toEqual({ error: 'storeId is missing or invalid' });
    expect(await call(handler, 'GET', '/api/sync?storeId=x')).toMatchObject({ status: 400, json: { error: 'storeId is missing or invalid' } });
    expect(await call(handler, 'GET', '/api/sync')).toMatchObject({ status: 400 });
    const del = await call(handler, 'DELETE', '/api/sync');
    expect(del).toMatchObject({ status: 405, json: { error: 'Use GET or POST' } });
    expect(del.headers.Allow).toBe('GET, POST');
  });

  it('answers 500, not a crash, if storing fails', async () => {
    const broken = { receive: () => { throw new Error('disk full'); }, summary: () => ({}) } as unknown as SyncServer;
    expect(await call(createHandler(broken), 'POST', '/api/sync', { storeId: STORE, events: [] })).toMatchObject({ status: 500, json: { error: 'Something went wrong on the server' } });
  });
});

describe('the device store (IndexedDB)', () => {
  it('survives reopening, and re-adding never resets "synced"', async () => {
    const name = `test-${Math.random()}`;
    const first = new IdbEventStore(name);
    await first.add(pay('a', 3)); // stored by id, but must come back in time order
    await first.add(pay('b', 1));
    await first.add(pay('c', 2));
    await first.markSynced(['b'], 50);
    await first.add(pay('b', 1)); // the same event again
    const reopened = new IdbEventStore(name);
    expect((await reopened.all()).map((r) => [r.id, r.syncedAt])).toEqual([
      ['b', 50],
      ['c', null],
      ['a', null],
    ]);
    expect((await reopened.unsynced(10)).map((e) => e.id)).toEqual(['c', 'a']);
    expect((await reopened.unsynced(1)).map((e) => e.id)).toEqual(['c']);
    await reopened.markSynced(['b', 'c', 'a', 'missing'], 60);
    expect((await reopened.all()).map((r) => r.syncedAt)).toEqual([50, 60, 60]); // b keeps its first time
    expect(await reopened.unsynced(10)).toEqual([]);
    await reopened.clear();
    expect(await reopened.all()).toEqual([]);
  });
});

describe('the in-memory store (used by unit tests)', () => {
  it('behaves like the real one', async () => {
    const store = new MemoryEventStore();
    await store.add(pay('a', 3));
    await store.add(pay('b', 1));
    await store.add(pay('c', 1)); // same moment as b: id order
    await store.markSynced(['b'], 50);
    await store.add(pay('b', 1));
    await store.markSynced(['b', 'missing'], 99);
    expect((await store.all()).map((r) => [r.id, r.syncedAt])).toEqual([
      ['b', 50],
      ['c', null],
      ['a', null],
    ]);
    expect((await store.unsynced(1)).map((e) => e.id)).toEqual(['c']);
    await store.clear();
    expect(await store.all()).toEqual([]);
  });
});

describe('store id', () => {
  function fakeStorage(fail = false) {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => {
        if (fail) throw new Error('blocked');
        return data.get(k) ?? null;
      },
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  }

  it('is made once per device and kept', () => {
    globalThis.localStorage = fakeStorage() as unknown as Storage;
    const id = storeId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(storeId()).toBe(id);
    expect(localStorage.getItem('suki-pos:store-id')).toBe(id);
  });

  it('falls back when storage is blocked', () => {
    globalThis.localStorage = fakeStorage(true) as unknown as Storage;
    expect(storeId()).toBe('no-storage');
  });
});
