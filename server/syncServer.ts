/**
 * The "head office" server. It stores each store's events and answers two requests:
 *   POST /api/sync  { storeId, events }  → { accepted: ids }   (idempotent by event id)
 *   GET  /api/sync?storeId=…             → a summary of what it holds
 *
 * Demo storage is in memory: fine for a portfolio demo and for tests, and capped so a
 * public demo can't grow without limit. A real store would use a database with the
 * same rule: insert an event only if its id isn't there yet.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { replay, type PosEvent } from '../src/lib/events.js';

export const MAX_BATCH = 100;
export const MAX_EVENTS_PER_STORE = 5000;
export const MAX_STORES = 1000;

interface StoreRecord {
  events: Map<string, PosEvent>;
  lastReceivedAt: number;
}

export class SyncServer {
  private stores = new Map<string, StoreRecord>();

  receive(storeId: string, events: PosEvent[], now = Date.now()): { accepted: string[]; added: number; duplicates: number } {
    let store = this.stores.get(storeId);
    if (!store) {
      if (this.stores.size >= MAX_STORES) {
        const oldest = [...this.stores.entries()].sort((a, b) => a[1].lastReceivedAt - b[1].lastReceivedAt)[0][0];
        this.stores.delete(oldest);
      }
      store = { events: new Map(), lastReceivedAt: now };
      this.stores.set(storeId, store);
    }
    let added = 0;
    let duplicates = 0;
    const accepted: string[] = [];
    for (const e of events) {
      if (store.events.has(e.id)) {
        duplicates++;
        accepted.push(e.id);
      } else if (store.events.size < MAX_EVENTS_PER_STORE) {
        store.events.set(e.id, e);
        added++;
        accepted.push(e.id);
      }
    }
    store.lastReceivedAt = now;
    return { accepted, added, duplicates };
  }

  summary(storeId: string) {
    const store = this.stores.get(storeId);
    const events = store ? [...store.events.values()] : [];
    const state = replay(events);
    return {
      events: events.length,
      sales: state.sales.length,
      salesTotal: state.sales.reduce((s, e) => s + e.total, 0),
      payments: state.payments.length,
      paymentsTotal: state.payments.reduce((s, e) => s + e.amount, 0),
      utangOutstanding: Object.values(state.customers).reduce((s, c) => s + c.balance, 0),
      lastReceivedAt: store?.lastReceivedAt ?? null,
    };
  }
}

const STORE_ID = /^[\w-]{8,64}$/;

/** Checks the shape of what a client sent. Returns an error message, or null if it's fine. */
export function validateBatch(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return 'Send JSON: { storeId, events }';
  const { storeId, events } = body as { storeId?: unknown; events?: unknown };
  if (typeof storeId !== 'string' || !STORE_ID.test(storeId)) return 'storeId is missing or invalid';
  if (!Array.isArray(events)) return 'events must be a list';
  if (events.length > MAX_BATCH) return `Send at most ${MAX_BATCH} events at a time`;
  for (const e of events) {
    if (typeof e !== 'object' || e === null || typeof e.id !== 'string' || !e.id || typeof e.at !== 'number') {
      return 'Every event needs an id and a time';
    }
    if (e.seq !== undefined && !Number.isInteger(e.seq)) return `Event ${e.id} has an invalid sequence number`;
    const fine =
      (e.type === 'sale' && Array.isArray(e.lines) && Number.isInteger(e.total) && typeof e.payment === 'object' && e.payment !== null) ||
      (e.type === 'payment' && typeof e.customerId === 'string' && Number.isInteger(e.amount)) ||
      (e.type === 'customer' && typeof e.customerId === 'string' && typeof e.name === 'string' && Number.isInteger(e.limit));
    if (!fine) return `Event ${e.id} is not a valid sale, payment or customer`;
  }
  return null;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body; // already parsed (Vercel)
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : undefined;
}

/** Node-style handler, used by the Vite dev/preview server and by the Vercel function. */
export function createHandler(server = new SyncServer()) {
  return async (req: IncomingMessage & { body?: unknown }, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    try {
      if (req.method === 'GET') {
        const storeId = url.searchParams.get('storeId') ?? '';
        if (!STORE_ID.test(storeId)) return send(res, 400, { error: 'storeId is missing or invalid' });
        return send(res, 200, server.summary(storeId));
      }
      if (req.method === 'POST') {
        let body: unknown;
        try {
          body = await readBody(req);
        } catch {
          return send(res, 400, { error: 'Body is not valid JSON' });
        }
        const error = validateBatch(body);
        if (error) return send(res, 400, { error });
        const { storeId, events } = body as { storeId: string; events: PosEvent[] };
        return send(res, 200, server.receive(storeId, events));
      }
      res.setHeader('Allow', 'GET, POST');
      return send(res, 405, { error: 'Use GET or POST' });
    } catch {
      return send(res, 500, { error: 'Something went wrong on the server' });
    }
  };
}
