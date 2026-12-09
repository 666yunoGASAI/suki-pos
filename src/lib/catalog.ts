/**
 * What the store sells. Stock is always counted in PIECES; a product sold "tingi"
 * (per piece) can also be sold as a whole pack, which takes `packSize` pieces.
 */
import type { Centavos } from './money';

export type Category = 'Drinks' | 'Snacks' | 'Pantry' | 'Household';

export interface Product {
  id: string;
  name: string;
  category: Category;
  /** Price of one piece (sachet, stick, egg…). */
  piecePrice: Centavos;
  /** Products sold tingi come in packs; selling the whole pack is usually cheaper. */
  pack?: { size: number; price: Centavos; label: string };
  /** Opening stock in pieces. */
  stock: number;
  /** Shown on the price tag, e.g. "per sachet". */
  unitLabel: string;
}

export const PRODUCTS: Product[] = [
  { id: 'kape', name: 'Kape 3-in-1', category: 'Drinks', piecePrice: 1000, pack: { size: 10, price: 9500, label: 'strip of 10' }, stock: 60, unitLabel: 'per sachet' },
  { id: 'softdrink', name: 'Softdrink 8 oz', category: 'Drinks', piecePrice: 1500, stock: 24, unitLabel: 'per bottle' },
  { id: 'yelo', name: 'Yelo', category: 'Drinks', piecePrice: 500, stock: 40, unitLabel: 'per bag' },
  { id: 'candy', name: 'Kendi', category: 'Snacks', piecePrice: 100, pack: { size: 50, price: 4500, label: 'pack of 50' }, stock: 150, unitLabel: 'per piece' },
  { id: 'biskwit', name: 'Biskwit', category: 'Snacks', piecePrice: 700, pack: { size: 10, price: 6500, label: 'pack of 10' }, stock: 40, unitLabel: 'per piece' },
  { id: 'chichirya', name: 'Chichirya', category: 'Snacks', piecePrice: 1200, stock: 30, unitLabel: 'per pack' },
  { id: 'pancit', name: 'Pancit canton', category: 'Pantry', piecePrice: 1800, stock: 36, unitLabel: 'per pack' },
  { id: 'sardinas', name: 'Sardinas', category: 'Pantry', piecePrice: 2400, stock: 24, unitLabel: 'per can' },
  { id: 'itlog', name: 'Itlog', category: 'Pantry', piecePrice: 900, pack: { size: 30, price: 25500, label: 'tray of 30' }, stock: 60, unitLabel: 'per egg' },
  { id: 'toyo', name: 'Toyo', category: 'Pantry', piecePrice: 1000, stock: 20, unitLabel: 'per sachet' },
  { id: 'shampoo', name: 'Shampoo', category: 'Household', piecePrice: 800, pack: { size: 12, price: 9000, label: 'strip of 12' }, stock: 48, unitLabel: 'per sachet' },
  { id: 'sabon', name: 'Sabong panlaba', category: 'Household', piecePrice: 2200, stock: 18, unitLabel: 'per bar' },
];

export const CATEGORIES: Category[] = ['Drinks', 'Snacks', 'Pantry', 'Household'];

export function findProduct(id: string): Product {
  const p = PRODUCTS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown product "${id}"`);
  return p;
}

/** "3 packs + 4 pcs" style stock label. */
export function stockLabel(product: Product, pieces: number): string {
  if (!product.pack || pieces < product.pack.size) return `${pieces} left`;
  const packs = Math.floor(pieces / product.pack.size);
  const loose = pieces % product.pack.size;
  const packWord = packs === 1 ? 'pack' : 'packs';
  return loose ? `${packs} ${packWord} + ${loose} pcs left` : `${packs} ${packWord} left`;
}
