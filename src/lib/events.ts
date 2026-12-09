/**
 * Everything the store does is recorded as an EVENT: a sale, a listahan payment, a new suki.
 * Events never change once written; the store's state (stock, who owes what, today's sales)
 * is worked out by replaying them. That is what makes offline work safe:
 *  - an event is created on the device with its own id, and saved before anything else happens;
 *  - it is sent to the server whenever the network allows, as many times as it takes;
 *  - the server and `replay` both ignore an id they've already seen, so a retry never counts twice.
 *
 * Order comes from `seq`, a counter that goes up by one for every record saved on the device,
 * not from the clock: two taps can land in the same millisecond, and a phone's clock can be
 * set backwards. `at` is only for showing the time and grouping by day.
 */
import { PRODUCTS } from './catalog.js';
import type { Centavos } from './money';

export type Unit = 'piece' | 'pack';

export interface SaleLine {
  productId: string;
  unit: Unit;
  qty: number;
  /** Price at the time of sale, so old receipts never change. */
  unitPrice: Centavos;
  /** Pieces taken from stock (qty × pack size for packs). */
  pieces: number;
}

export type SalePayment = { kind: 'cash'; tendered: Centavos; change: Centavos } | { kind: 'utang'; customerId: string };

interface EventBase {
  id: string;
  at: number;
  /** Position in the order things were recorded on this device (1, 2, 3…). */
  seq?: number;
}

export interface SaleEvent extends EventBase {
  type: 'sale';
  lines: SaleLine[];
  total: Centavos;
  payment: SalePayment;
}

export interface PaymentEvent extends EventBase {
  type: 'payment';
  customerId: string;
  amount: Centavos;
}

export interface CustomerEvent extends EventBase {
  type: 'customer';
  customerId: string;
  name: string;
  limit: Centavos;
}

export type PosEvent = SaleEvent | PaymentEvent | CustomerEvent;

export interface LedgerEntry {
  eventId: string;
  at: number;
  kind: 'utang' | 'bayad';
  amount: Centavos;
  note: string;
}

export interface Customer {
  id: string;
  name: string;
  limit: Centavos;
  balance: Centavos;
  entries: LedgerEntry[];
}

export interface StoreState {
  stock: Record<string, number>;
  customers: Record<string, Customer>;
  sales: SaleEvent[];
  payments: PaymentEvent[];
}

export const DEFAULT_LIMIT: Centavos = 50000;

/** The store's regulars when the app is first opened. */
export const SEED_CUSTOMERS: Omit<Customer, 'balance' | 'entries'>[] = [
  { id: 'rosa', name: 'Aling Rosa', limit: 50000 },
  { id: 'ben', name: 'Mang Ben', limit: 30000 },
  { id: 'jun', name: 'Kuya Jun', limit: 100000 },
];

export function initialState(): StoreState {
  return {
    stock: Object.fromEntries(PRODUCTS.map((p) => [p.id, p.stock])),
    customers: Object.fromEntries(SEED_CUSTOMERS.map((c) => [c.id, { ...c, balance: 0, entries: [] }])),
    sales: [],
    payments: [],
  };
}

function describeSale(sale: SaleEvent): string {
  const count = sale.lines.reduce((n, l) => n + l.qty, 0);
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}

/** Applies one event. Pure: returns a new state, never edits the old one. */
export function apply(state: StoreState, event: PosEvent): StoreState {
  switch (event.type) {
    case 'sale': {
      const stock = { ...state.stock };
      for (const line of event.lines) stock[line.productId] = (stock[line.productId] ?? 0) - line.pieces;
      let customers = state.customers;
      if (event.payment.kind === 'utang') {
        const c = customers[event.payment.customerId];
        if (c) {
          const entry: LedgerEntry = { eventId: event.id, at: event.at, kind: 'utang', amount: event.total, note: describeSale(event) };
          customers = { ...customers, [c.id]: { ...c, balance: c.balance + event.total, entries: [...c.entries, entry] } };
        }
      }
      return { ...state, stock, customers, sales: [...state.sales, event] };
    }
    case 'payment': {
      const c = state.customers[event.customerId];
      if (!c) return state;
      const entry: LedgerEntry = { eventId: event.id, at: event.at, kind: 'bayad', amount: event.amount, note: 'Payment' };
      return {
        ...state,
        customers: { ...state.customers, [c.id]: { ...c, balance: c.balance - event.amount, entries: [...c.entries, entry] } },
        payments: [...state.payments, event],
      };
    }
    case 'customer':
      if (state.customers[event.customerId]) return state;
      return {
        ...state,
        customers: { ...state.customers, [event.customerId]: { id: event.customerId, name: event.name, limit: event.limit, balance: 0, entries: [] } },
      };
  }
}

/** The order events happened in: device sequence first, then time, then id (so it's always the same). */
export function eventOrder(a: PosEvent, b: PosEvent): number {
  return (a.seq ?? 0) - (b.seq ?? 0) || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Replays events in the order they happened. An id seen twice is applied once. */
export function replay(events: PosEvent[], from: StoreState = initialState()): StoreState {
  const seen = new Set<string>();
  const ordered = [...events].sort(eventOrder);
  let state = from;
  for (const e of ordered) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    state = apply(state, e);
  }
  return state;
}

export function newId(): string {
  return crypto.randomUUID();
}
