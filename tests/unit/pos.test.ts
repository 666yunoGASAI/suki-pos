/** Counter rules: money, cart, tingi stock, cash and change, listahan limits. */
import { describe, expect, it } from 'vitest';
import { findProduct, PRODUCTS, stockLabel } from '../../src/lib/catalog';
import { initialState, type Customer } from '../../src/lib/events';
import { formatPeso, parsePeso, pesos } from '../../src/lib/money';
import {
  addToCart,
  buildSale,
  canAdd,
  cartTotal,
  cashError,
  change,
  customerNameError,
  itemCount,
  lineTotal,
  MAX_QTY,
  paymentError,
  piecesInCart,
  quickCash,
  setQty,
  stockProblems,
  unitPrice,
  utangError,
  type CartLine,
} from '../../src/lib/pos';

const rosa = (balance: number, limit = 50000): Customer => ({ id: 'rosa', name: 'Aling Rosa', balance, limit, entries: [] });

describe('money', () => {
  it('reads what a cashier types', () => {
    expect(parsePeso('150')).toBe(15000);
    expect(parsePeso('₱1,000')).toBe(100000);
    expect(parsePeso(' 99.5 ')).toBe(9950);
    expect(parsePeso('0.05')).toBe(5);
    for (const bad of ['', 'abc', '1.234', '-5', '1e3', '12..5']) expect(parsePeso(bad)).toBeNull();
  });

  it('formats pesos with centavos', () => {
    expect(formatPeso(141000)).toBe('₱1,410.00');
    expect(formatPeso(5)).toBe('₱0.05');
    expect(pesos(0.1) + pesos(0.2)).toBe(pesos(0.3));
  });
});

describe('the cart', () => {
  it('adds pieces and packs as separate lines, and merges repeats', () => {
    let cart: CartLine[] = [];
    cart = addToCart(cart, 'kape', 'piece');
    cart = addToCart(cart, 'kape', 'pack');
    cart = addToCart(cart, 'kape', 'piece');
    expect(cart).toEqual([
      { productId: 'kape', unit: 'piece', qty: 2 },
      { productId: 'kape', unit: 'pack', qty: 1 },
    ]);
    expect(itemCount(cart)).toBe(3);
  });

  it('prices pieces and packs', () => {
    expect(unitPrice('kape', 'piece')).toBe(1000);
    expect(unitPrice('kape', 'pack')).toBe(9500);
    expect(lineTotal({ productId: 'candy', unit: 'piece', qty: 7 })).toBe(700);
    expect(cartTotal([{ productId: 'kape', unit: 'pack', qty: 2 }, { productId: 'yelo', unit: 'piece', qty: 3 }])).toBe(20500);
    expect(() => unitPrice('yelo', 'pack')).toThrow('not sold by the pack');
  });

  it('a pack takes its size in pieces from stock', () => {
    const cart: CartLine[] = [{ productId: 'kape', unit: 'pack', qty: 2 }, { productId: 'kape', unit: 'piece', qty: 3 }];
    expect(piecesInCart(cart, 'kape')).toBe(23);
    expect(piecesInCart(cart, 'yelo')).toBe(0);
  });

  it('a different product or unit gets its own line', () => {
    let cart: CartLine[] = addToCart([], 'kape', 'piece');
    cart = addToCart(cart, 'candy', 'piece');
    expect(cart.map((l) => l.productId)).toEqual(['kape', 'candy']);
  });

  it('changing or removing one line leaves the others alone', () => {
    const cart: CartLine[] = [
      { productId: 'kape', unit: 'piece', qty: 2 },
      { productId: 'kape', unit: 'pack', qty: 1 },
      { productId: 'yelo', unit: 'piece', qty: 1 },
    ];
    expect(setQty(cart, 'kape', 'pack', 3).map((l) => l.qty)).toEqual([2, 3, 1]);
    expect(setQty(cart, 'kape', 'pack', 0)).toEqual([cart[0], cart[2]]);
    expect(setQty(cart, 'yelo', 'piece', -1)).toEqual([cart[0], cart[1]]);
  });

  it('removes a line at zero and caps the quantity', () => {
    const cart: CartLine[] = [{ productId: 'yelo', unit: 'piece', qty: 2 }];
    expect(setQty(cart, 'yelo', 'piece', 0)).toEqual([]);
    expect(setQty(cart, 'yelo', 'piece', 500)[0].qty).toBe(MAX_QTY);
    expect(setQty(cart, 'yelo', 'piece', 3.7)[0].qty).toBe(3);
  });
});

describe('stock', () => {
  it('can add up to exactly what is on the shelf, not one more', () => {
    const stock = { biskwit: 12 };
    let cart: CartLine[] = [{ productId: 'biskwit', unit: 'pack', qty: 1 }]; // 10 pieces
    expect(canAdd(cart, stock, 'biskwit', 'piece')).toBe(true); // 11
    cart = [...cart, { productId: 'biskwit', unit: 'piece', qty: 1 }]; // 11
    expect(canAdd(cart, stock, 'biskwit', 'piece')).toBe(true); // 12: exactly the shelf
    cart = [...cart.slice(0, 1), { productId: 'biskwit', unit: 'piece', qty: 2 }]; // 12
    expect(canAdd(cart, stock, 'biskwit', 'piece')).toBe(false);
    expect(canAdd([], stock, 'biskwit', 'pack')).toBe(true);
    expect(canAdd([], { biskwit: 9 }, 'biskwit', 'pack')).toBe(false);
  });

  it('flags a cart that needs more than the shelf has', () => {
    const cart: CartLine[] = [{ productId: 'sardinas', unit: 'piece', qty: 5 }];
    expect(stockProblems(cart, { sardinas: 5 })).toEqual([]);
    expect(stockProblems(cart, { sardinas: 4 })).toEqual(['Only 4 Sardinas left, but the cart needs 5.']);
  });

  it('labels stock in packs and loose pieces', () => {
    expect(stockLabel(findProduct('kape'), 60)).toBe('6 packs left');
    expect(stockLabel(findProduct('kape'), 23)).toBe('2 packs + 3 pcs left');
    expect(stockLabel(findProduct('kape'), 10)).toBe('1 pack left');
    expect(stockLabel(findProduct('kape'), 9)).toBe('9 left');
    expect(stockLabel(findProduct('yelo'), 40)).toBe('40 left');
  });

  it('every pack is cheaper than buying its pieces one by one', () => {
    for (const p of PRODUCTS.filter((x) => x.pack)) expect(p.pack!.price).toBeLessThan(p.piecePrice * p.pack!.size);
  });
});

describe('cash and change', () => {
  it('needs enough cash', () => {
    expect(cashError(14100, null)).toBe('Enter how much cash the customer gave.');
    expect(cashError(14100, 14000)).toBe('That’s ₱1.00 short.');
    expect(cashError(14100, 14100)).toBeNull();
    expect(change(14100, 20000)).toBe(5900);
  });

  it('suggests exact, then likely bills', () => {
    expect(quickCash(14100)).toEqual([14100, 16000, 15000, 20000]);
    expect(quickCash(2000)).toEqual([2000, 5000, 10000, 20000]); // ₱20 exactly: no point suggesting a ₱20 bill twice
    expect(quickCash(150000)).toEqual([150000, 160000, 200000]);
    expect(quickCash(9000)).toEqual([9000, 10000, 20000, 50000]); // ₱20s and ₱50s both make ₱100: listed once
  });
});

describe('listahan', () => {
  it('allows utang up to exactly the limit', () => {
    expect(utangError(undefined, 100)).toBe('Choose whose listahan this goes on.');
    expect(utangError(rosa(40000), 10000)).toBeNull();
    expect(utangError(rosa(40000), 10001)).toBe('Aling Rosa would owe ₱500.01, over the ₱500.00 limit. Ask for a payment first, or take cash.');
  });

  it('a payment must be more than zero and no more than what is owed', () => {
    expect(paymentError(rosa(2400), null)).toBe('Enter the amount paid.');
    expect(paymentError(rosa(2400), 0)).toBe('Enter the amount paid.');
    expect(paymentError(rosa(2400), 2401)).toBe('Aling Rosa only owes ₱24.00.');
    expect(paymentError(rosa(2400), 2400)).toBeNull();
    expect(paymentError(rosa(2400), 1)).toBeNull();
  });

  it('names must be real and not already on the list', () => {
    const existing = Object.values(initialState().customers);
    expect(customerNameError(' A ', existing)).toBe('Enter a name, at least 2 letters.');
    expect(customerNameError('Jo', existing)).toBeNull();
    expect(customerNameError('x'.repeat(41), existing)).toBe('Keep the name under 40 letters.');
    expect(customerNameError('x'.repeat(40), existing)).toBeNull();
    expect(customerNameError('  aling   ROSA ', existing)).toBe('aling ROSA is already on the listahan.');
  });
});

describe('a sale', () => {
  it('snapshots prices and pieces', () => {
    const sale = buildSale([{ productId: 'kape', unit: 'pack', qty: 1 }, { productId: 'yelo', unit: 'piece', qty: 2 }], { kind: 'cash', tendered: 20000, change: 9500 }, 'id-1', 5);
    expect(sale).toEqual({
      type: 'sale',
      id: 'id-1',
      at: 5,
      total: 10500,
      payment: { kind: 'cash', tendered: 20000, change: 9500 },
      lines: [
        { productId: 'kape', unit: 'pack', qty: 1, unitPrice: 9500, pieces: 10 },
        { productId: 'yelo', unit: 'piece', qty: 2, unitPrice: 500, pieces: 2 },
      ],
    });
  });
});

describe('the catalog', () => {
  it('knows every product, and complains about unknown ones', () => {
    expect(findProduct('yelo').name).toBe('Yelo');
    expect(() => findProduct('rice')).toThrow('Unknown product "rice"');
  });
});
