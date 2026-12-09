/**
 * The counter: cart, stock checks, cash and change, putting a sale on someone's listahan.
 */
import { findProduct } from './catalog';
import type { Customer, SaleEvent, SalePayment, Unit } from './events';
import { formatPeso, type Centavos } from './money';

export interface CartLine {
  productId: string;
  unit: Unit;
  qty: number;
}

export const MAX_QTY = 99;

export function unitPrice(productId: string, unit: Unit): Centavos {
  const p = findProduct(productId);
  if (unit === 'pack') {
    if (!p.pack) throw new Error(`${p.name} is not sold by the pack`);
    return p.pack.price;
  }
  return p.piecePrice;
}

export function piecesPer(productId: string, unit: Unit): number {
  return unit === 'pack' ? findProduct(productId).pack!.size : 1;
}

export function lineTotal(line: CartLine): Centavos {
  return unitPrice(line.productId, line.unit) * line.qty;
}

export function cartTotal(cart: CartLine[]): Centavos {
  return cart.reduce((sum, l) => sum + lineTotal(l), 0);
}

export function itemCount(cart: CartLine[]): number {
  return cart.reduce((n, l) => n + l.qty, 0);
}

/** Pieces of one product the cart would take from stock. */
export function piecesInCart(cart: CartLine[], productId: string): number {
  return cart.filter((l) => l.productId === productId).reduce((n, l) => n + l.qty * piecesPer(l.productId, l.unit), 0);
}

/** Can one more of this product/unit be taken from what's on the shelf? */
export function canAdd(cart: CartLine[], stock: Record<string, number>, productId: string, unit: Unit): boolean {
  return piecesInCart(cart, productId) + piecesPer(productId, unit) <= (stock[productId] ?? 0);
}

export function addToCart(cart: CartLine[], productId: string, unit: Unit): CartLine[] {
  const existing = cart.find((l) => l.productId === productId && l.unit === unit);
  if (existing) return setQty(cart, productId, unit, existing.qty + 1);
  return [...cart, { productId, unit, qty: 1 }];
}

export function setQty(cart: CartLine[], productId: string, unit: Unit, qty: number): CartLine[] {
  if (qty <= 0) return cart.filter((l) => !(l.productId === productId && l.unit === unit));
  const clamped = Math.min(MAX_QTY, Math.floor(qty));
  return cart.map((l) => (l.productId === productId && l.unit === unit ? { ...l, qty: clamped } : l));
}

/** Lines that want more pieces than the shelf has (stock can change while a cart is open, e.g. from another tab). */
export function stockProblems(cart: CartLine[], stock: Record<string, number>): string[] {
  const ids = [...new Set(cart.map((l) => l.productId))];
  return ids
    .filter((id) => piecesInCart(cart, id) > (stock[id] ?? 0))
    .map((id) => `Only ${stock[id] ?? 0} ${findProduct(id).name} left, but the cart needs ${piecesInCart(cart, id)}.`);
}

// ---------------------------------------------------------------------------
// Paying
// ---------------------------------------------------------------------------

export function cashError(total: Centavos, tendered: Centavos | null): string | null {
  if (tendered === null) return 'Enter how much cash the customer gave.';
  if (tendered < total) return `That’s ${formatPeso(total - tendered)} short.`;
  return null;
}

export function change(total: Centavos, tendered: Centavos): Centavos {
  return tendered - total;
}

const BILLS: Centavos[] = [2000, 5000, 10000, 20000, 50000, 100000];

/** One-tap amounts for the cash screen: exact, then the bills a customer is likely to hand over. */
export function quickCash(total: Centavos): Centavos[] {
  const options = [total];
  for (const bill of BILLS) {
    const rounded = Math.ceil(total / bill) * bill;
    if (rounded > total && !options.includes(rounded)) options.push(rounded);
    if (options.length === 4) break;
  }
  return options;
}

/** Why this sale can't go on the customer's listahan, if it can't. */
export function utangError(customer: Customer | undefined, total: Centavos): string | null {
  if (!customer) return 'Choose whose listahan this goes on.';
  const after = customer.balance + total;
  if (after > customer.limit) {
    return `${customer.name} would owe ${formatPeso(after)}, over the ${formatPeso(customer.limit)} limit. Ask for a payment first, or take cash.`;
  }
  return null;
}

export function buildSale(cart: CartLine[], payment: SalePayment, id: string, at: number): SaleEvent {
  return {
    type: 'sale',
    id,
    at,
    total: cartTotal(cart),
    payment,
    lines: cart.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, unitPrice: unitPrice(l.productId, l.unit), pieces: l.qty * piecesPer(l.productId, l.unit) })),
  };
}

// ---------------------------------------------------------------------------
// Listahan
// ---------------------------------------------------------------------------

export function paymentError(customer: Customer, amount: Centavos | null): string | null {
  if (amount === null || amount <= 0) return 'Enter the amount paid.';
  if (amount > customer.balance) return `${customer.name} only owes ${formatPeso(customer.balance)}.`;
  return null;
}

export function customerNameError(name: string, existing: Customer[]): string | null {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length < 2) return 'Enter a name, at least 2 letters.';
  if (clean.length > 40) return 'Keep the name under 40 letters.';
  if (existing.some((c) => c.name.toLowerCase() === clean.toLowerCase())) return `${clean} is already on the listahan.`;
  return null;
}
