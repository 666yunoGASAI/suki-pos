/** The end-of-day report: what sold, how it was paid, and the cash that should be in the drawer. */
import { findProduct } from './catalog';
import type { StoreState } from './events';
import type { Centavos } from './money';

/** The calendar day in the Philippines (YYYY-MM-DD), whatever time zone the device is in. */
export function manilaDay(at: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export interface BestSeller {
  productId: string;
  name: string;
  pieces: number;
  revenue: Centavos;
}

export interface DailyReport {
  day: string;
  salesCount: number;
  gross: Centavos;
  cashSales: Centavos;
  utangSales: Centavos;
  /** Listahan payments received today. */
  collections: Centavos;
  /** Cash sales plus listahan payments: what the drawer should hold beyond the opening float. */
  expectedCash: Centavos;
  bestSellers: BestSeller[];
}

export function dailyReport(state: StoreState, day: string): DailyReport {
  const sales = state.sales.filter((s) => manilaDay(s.at) === day);
  const payments = state.payments.filter((p) => manilaDay(p.at) === day);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const cashSales = sum(sales.filter((s) => s.payment.kind === 'cash').map((s) => s.total));
  const utangSales = sum(sales.filter((s) => s.payment.kind === 'utang').map((s) => s.total));
  const collections = sum(payments.map((p) => p.amount));

  const byProduct = new Map<string, BestSeller>();
  for (const line of sales.flatMap((s) => s.lines)) {
    const row = byProduct.get(line.productId) ?? { productId: line.productId, name: findProduct(line.productId).name, pieces: 0, revenue: 0 };
    row.pieces += line.pieces;
    row.revenue += line.unitPrice * line.qty;
    byProduct.set(line.productId, row);
  }
  const bestSellers = [...byProduct.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 5);

  return {
    day,
    salesCount: sales.length,
    gross: cashSales + utangSales,
    cashSales,
    utangSales,
    collections,
    expectedCash: cashSales + collections,
    bestSellers,
  };
}
