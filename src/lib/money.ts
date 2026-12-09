/**
 * Money is stored in centavos (whole numbers), never as floating-point pesos,
 * so ₱0.10 + ₱0.20 is exactly ₱0.30 and totals always add up to the centavo.
 */
export type Centavos = number;

export function pesos(amount: number): Centavos {
  return Math.round(amount * 100);
}

const formatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2 });

export function formatPeso(c: Centavos): string {
  return formatter.format(c / 100);
}

/** Reads what the cashier typed ("150", "₱1,000", "99.5") as centavos. Returns null if it isn't an amount. */
export function parsePeso(input: string): Centavos | null {
  const clean = input.replace(/[₱,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return pesos(Number(clean));
}
