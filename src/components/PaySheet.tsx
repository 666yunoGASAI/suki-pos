import { useEffect, useRef, useState, type FormEvent } from 'react';
import { newId, type SaleEvent } from '../lib/events';
import { formatPeso, parsePeso } from '../lib/money';
import { buildSale, cartTotal, cashError, change, quickCash, utangError } from '../lib/pos';
import { usePos } from '../state/PosContext';

type Mode = 'cash' | 'utang';

/** Taking payment: cash with change, or onto a suki's listahan. */
export default function PaySheet({ onClose }: { onClose: () => void }) {
  const { cart, setCart, record, state, online } = usePos();
  const total = cartTotal(cart);
  const [mode, setMode] = useState<Mode>('cash');
  const [cash, setCash] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SaleEvent | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // state updates too late to stop a fast double tap
  const firstRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // After a sale the Pay button is disabled (empty cart), so go back to the shelf instead.
      if (opener && !(opener as HTMLButtonElement).disabled) opener.focus();
      else document.querySelector<HTMLElement>('.tags button:not(:disabled)')?.focus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const tendered = parsePeso(cash);
  const customers = Object.values(state.customers).sort((a, b) => a.name.localeCompare(b.name));
  const customer = state.customers[customerId];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (savingRef.current) return; // a double tap must not make two sales
    const problem = mode === 'cash' ? cashError(total, tendered) : utangError(customer, total);
    setError(problem);
    if (problem) return;
    savingRef.current = true;
    setSaving(true);
    const payment = mode === 'cash' ? { kind: 'cash' as const, tendered: tendered!, change: change(total, tendered!) } : { kind: 'utang' as const, customerId };
    const sale = buildSale(cart, payment, newId(), Date.now());
    await record(sale);
    setCart([]);
    setDone(sale);
    setSaving(false);
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="pay-title">
        {done ? (
          <div className="done" data-testid="sale-done">
            <h2 id="pay-title" ref={doneRef} tabIndex={-1}>
              Sale saved
            </h2>
            {done.payment.kind === 'cash' ? (
              <p className="done-change">
                Sukli <strong data-testid="change">{formatPeso(done.payment.change)}</strong>
              </p>
            ) : (
              <p className="done-change">
                On the listahan of <strong>{state.customers[done.payment.customerId]?.name}</strong>
                <span className="done-owes" data-testid="now-owes">
                  now owes {formatPeso(state.customers[done.payment.customerId]?.balance ?? 0)}
                </span>
              </p>
            )}
            <p className="done-note" data-testid="saved-note">
              {online ? 'Saved on this phone and sending to head office.' : 'Saved on this phone. It will be sent when you’re back online.'}
            </p>
            <button type="button" className="btn btn-pay" onClick={onClose}>
              Next customer
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <div className="sheet-head">
              <h2 id="pay-title">Pay {formatPeso(total)}</h2>
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Close payment">
                ✕
              </button>
            </div>
            <div className="modes" role="radiogroup" aria-label="How is the customer paying?">
              <label className="mode">
                <input type="radio" name="mode" checked={mode === 'cash'} onChange={() => (setMode('cash'), setError(null))} />
                <span>Cash</span>
              </label>
              <label className="mode">
                <input type="radio" name="mode" checked={mode === 'utang'} onChange={() => (setMode('utang'), setError(null))} />
                <span>Ilista · Listahan</span>
              </label>
            </div>

            {mode === 'cash' ? (
              <div className="pay-cash">
                <label htmlFor="cash">Cash received</label>
                <input
                  id="cash"
                  ref={firstRef}
                  inputMode="decimal"
                  autoComplete="off"
                  value={cash}
                  onChange={(e) => setCash(e.target.value)}
                  aria-describedby={error ? 'pay-error' : 'change-preview'}
                  aria-invalid={error ? true : undefined}
                />
                <div className="quick" role="group" aria-label="Quick amounts">
                  {quickCash(total).map((amount, i) => (
                    <button key={amount} type="button" className="chip" onClick={() => setCash(String(amount / 100))}>
                      {i === 0 ? `Exact ${formatPeso(amount)}` : formatPeso(amount)}
                    </button>
                  ))}
                </div>
                <p id="change-preview" className="change-preview" aria-live="polite">
                  {tendered !== null && tendered >= total ? `Sukli (change): ${formatPeso(change(total, tendered))}` : ' '}
                </p>
              </div>
            ) : (
              <fieldset className="pay-utang">
                <legend>Whose listahan?</legend>
                <ul className="suki-pick">
                  {customers.map((c) => (
                    <li key={c.id}>
                      <label className="suki-option">
                        <input type="radio" name="customer" value={c.id} checked={customerId === c.id} onChange={() => (setCustomerId(c.id), setError(null))} />
                        <span className="suki-name">{c.name}</span>
                        <span className="suki-owed">
                          owes {formatPeso(c.balance)} of {formatPeso(c.limit)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}

            {error && (
              <p id="pay-error" className="field-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn-pay btn-block" disabled={saving}>
              {mode === 'cash' ? 'Complete sale' : customer ? `Put on ${customer.name}’s listahan` : 'Put on listahan'}
            </button>
          </form>
        )}
      </div>
    </>
  );
}
