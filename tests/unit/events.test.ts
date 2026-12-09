/** Replaying events into the store's state, and the daily report built from it. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { apply, initialState, newId, replay, type PosEvent, type SaleEvent } from '../../src/lib/events';
import { dailyReport, manilaDay } from '../../src/lib/report';

const T = Date.parse('2026-12-09T10:00:00+08:00');

const cashSale = (id: string, at: number, lines: SaleEvent['lines'], total: number): SaleEvent => ({ type: 'sale', id, at, lines, total, payment: { kind: 'cash', tendered: total, change: 0 } });
const utangSale = (id: string, at: number, total: number, customerId = 'rosa'): SaleEvent => ({
  type: 'sale',
  id,
  at,
  total,
  lines: [{ productId: 'sardinas', unit: 'piece', qty: total / 2400, unitPrice: 2400, pieces: total / 2400 }],
  payment: { kind: 'utang', customerId },
});

describe('replaying events', () => {
  it('a sale takes pieces from stock', () => {
    const s = apply(initialState(), cashSale('a', T, [{ productId: 'kape', unit: 'pack', qty: 2, unitPrice: 9500, pieces: 20 }], 19000));
    expect(s.stock.kape).toBe(40);
    expect(s.sales).toHaveLength(1);
    expect(initialState().stock.kape).toBe(60); // the old state is untouched
  });

  it('utang raises the balance and payments lower it, with a ledger line each', () => {
    const s = replay([utangSale('a', T, 4800), { type: 'payment', id: 'b', at: T + 1, customerId: 'rosa', amount: 2000 }]);
    expect(s.customers.rosa.balance).toBe(2800);
    expect(s.customers.rosa.entries.map((e) => [e.kind, e.amount, e.note])).toEqual([
      ['utang', 4800, '2 items'],
      ['bayad', 2000, 'Payment'],
    ]);
    expect(s.payments).toHaveLength(1);
  });

  it('ignores a payment or utang for someone not on the listahan', () => {
    const s = replay([utangSale('a', T, 2400, 'nobody'), { type: 'payment', id: 'b', at: T, customerId: 'nobody', amount: 1 }]);
    expect(s.customers.nobody).toBeUndefined();
    expect(s.sales).toHaveLength(1);
    expect(s.payments).toHaveLength(0);
  });

  it('adds a new suki once, even if the event repeats with a new id', () => {
    const add = (id: string): PosEvent => ({ type: 'customer', id, at: T, customerId: 'lito', name: 'Mang Lito', limit: 30000 });
    const s = replay([add('a'), add('b')]);
    expect(s.customers.lito).toEqual({ id: 'lito', name: 'Mang Lito', limit: 30000, balance: 0, entries: [] });
  });

  it('a new-suki event never resets someone already on the list', () => {
    const s = replay([utangSale('a', T, 2400), { type: 'customer', id: 'b', at: T + 1, customerId: 'rosa', name: 'Rosa again', limit: 1 }]);
    expect(s.customers.rosa).toMatchObject({ name: 'Aling Rosa', balance: 2400, limit: 50000 });
  });

  it('a one-item sale says "1 item"', () => {
    expect(replay([utangSale('a', T, 2400)]).customers.rosa.entries[0].note).toBe('1 item');
  });

  it('the same event twice counts once', () => {
    const sale = utangSale('a', T, 2400);
    expect(replay([sale, sale]).customers.rosa.balance).toBe(2400);
    expect(replay([sale, sale]).sales).toHaveLength(1);
  });

  it('order of arrival doesn’t matter: events replay in time order', () => {
    const events: PosEvent[] = [utangSale('a', T, 4800), { type: 'payment', id: 'b', at: T + 5, customerId: 'rosa', amount: 4800 }];
    expect(replay([...events].reverse())).toEqual(replay(events));
  });

  it('the device order wins over the clock: same millisecond, or a clock set backwards', () => {
    const sale = { ...utangSale('z-sale', T, 4800), seq: 1 };
    const sameMs: PosEvent = { type: 'payment', id: 'a-pay', at: T, customerId: 'rosa', amount: 3000, seq: 2 };
    const clockBack: PosEvent = { type: 'payment', id: 'b-pay', at: T - 3600_000, customerId: 'rosa', amount: 1000, seq: 3 };
    const s = replay([clockBack, sameMs, sale]);
    expect(s.customers.rosa.entries.map((e) => e.eventId)).toEqual(['z-sale', 'a-pay', 'b-pay']);
    expect(s.customers.rosa.balance).toBe(800);
  });

  it('replays ties at the same moment in id order', () => {
    const at = (id: string) => utangSale(id, T, 2400);
    for (const order of [['d', 'c', 'b', 'a'], ['b', 'd', 'a', 'c'], ['a', 'b', 'c', 'd']]) {
      expect(replay(order.map(at)).sales.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
    }
  });

  it('new ids are unique UUIDs', () => {
    const ids = new Set(Array.from({ length: 50 }, newId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('duplicates and shuffling never change the result (property)', () => {
    const event = fc.oneof(
      fc.record({ id: fc.uuid(), at: fc.integer({ min: T, max: T + 1e6 }), qty: fc.integer({ min: 1, max: 3 }) }).map(({ id, at, qty }) => utangSale(id, at, qty * 2400)),
      fc.record({ id: fc.uuid(), at: fc.integer({ min: T, max: T + 1e6 }), amount: fc.integer({ min: 1, max: 5000 }) }).map(({ id, at, amount }): PosEvent => ({ type: 'payment', id, at, customerId: 'rosa', amount })),
    );
    fc.assert(
      fc.property(fc.uniqueArray(event, { selector: (e) => e.id, maxLength: 30 }), fc.array(fc.nat()), (events, picks) => {
        const dupes = picks.slice(0, 10).map((p) => events[p % Math.max(1, events.length)]).filter(Boolean);
        const mixed = fc.sample(fc.shuffledSubarray([...events, ...dupes], { minLength: events.length + dupes.length }), 1)[0];
        expect(replay(mixed)).toEqual(replay(events));
      }),
      { numRuns: 200 },
    );
  });
});

describe('daily report', () => {
  it('uses the Philippine calendar day', () => {
    expect(manilaDay(Date.parse('2026-12-09T15:59:00Z'))).toBe('2026-12-09'); // 11:59 PM Manila
    expect(manilaDay(Date.parse('2026-12-09T16:00:00Z'))).toBe('2026-12-10'); // midnight Manila
  });

  it('adds up sales, listahan and the cash drawer for one day only', () => {
    const yesterday = T - 24 * 3600 * 1000;
    const s = replay([
      cashSale('y', yesterday, [{ productId: 'yelo', unit: 'piece', qty: 1, unitPrice: 500, pieces: 1 }], 500),
      cashSale('a', T, [{ productId: 'kape', unit: 'pack', qty: 1, unitPrice: 9500, pieces: 10 }, { productId: 'yelo', unit: 'piece', qty: 2, unitPrice: 500, pieces: 2 }], 10500),
      cashSale('b', T + 1, [{ productId: 'kape', unit: 'piece', qty: 3, unitPrice: 1000, pieces: 3 }], 3000),
      utangSale('c', T + 2, 4800),
      { type: 'payment', id: 'd', at: T + 3, customerId: 'rosa', amount: 2000 },
      { type: 'payment', id: 'e', at: yesterday, customerId: 'rosa', amount: 100 },
    ]);
    const r = dailyReport(s, '2026-12-09');
    expect(r).toMatchObject({ salesCount: 3, gross: 18300, cashSales: 13500, utangSales: 4800, collections: 2000, expectedCash: 15500 });
    expect(r.bestSellers).toEqual([
      { productId: 'kape', name: 'Kape 3-in-1', pieces: 13, revenue: 12500 },
      { productId: 'sardinas', name: 'Sardinas', pieces: 2, revenue: 4800 },
      { productId: 'yelo', name: 'Yelo', pieces: 2, revenue: 1000 },
    ]);
  });

  it('lists at most five best sellers, ties by name', () => {
    const ids = ['yelo', 'toyo', 'sabon', 'itlog', 'chichirya', 'pancit'];
    const s = replay(ids.map((id, i) => cashSale(`s${i}`, T + i, [{ productId: id, unit: 'piece', qty: 1, unitPrice: 100, pieces: 1 }], 100)));
    expect(dailyReport(s, '2026-12-09').bestSellers.map((b) => b.productId)).toEqual(['chichirya', 'itlog', 'pancit', 'sabon', 'toyo']);
  });

  it('an empty day is all zeros', () => {
    expect(dailyReport(initialState(), '2026-12-09')).toEqual({ day: '2026-12-09', salesCount: 0, gross: 0, cashSales: 0, utangSales: 0, collections: 0, expectedCash: 0, bestSellers: [] });
  });
});
