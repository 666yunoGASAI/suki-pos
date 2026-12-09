import { useState, type FormEvent } from 'react';
import { newId } from '../lib/events';
import { clock, shortDate } from '../lib/format';
import { formatPeso, parsePeso } from '../lib/money';
import { paymentError } from '../lib/pos';
import { usePos } from '../state/PosContext';

/** One suki's page in the notebook: every utang and bayad, and a place to record a payment. */
export default function CustomerPage({ customerId }: { customerId: string }) {
  const { state, record, unsyncedIds } = usePos();
  const customer = state.customers[customerId];
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  if (!customer) {
    return (
      <div className="page-head">
        <h1>Not on the listahan</h1>
        <p>
          <a href="#/listahan">Back to the listahan</a>
        </p>
      </div>
    );
  }

  let running = 0;
  const rows = customer.entries.map((e) => {
    running += e.kind === 'utang' ? e.amount : -e.amount;
    return { ...e, running };
  });

  async function onPay(e: FormEvent) {
    e.preventDefault();
    const paid = parsePeso(amount);
    const problem = paymentError(customer, paid);
    setError(problem);
    setSaved(null);
    if (problem) return;
    await record({ type: 'payment', id: newId(), at: Date.now(), customerId: customer.id, amount: paid! });
    setAmount('');
    setSaved(`Recorded ${formatPeso(paid!)} from ${customer.name}.`);
  }

  return (
    <div className="customer">
      <p className="crumb">
        <a href="#/listahan">Listahan</a> / {customer.name}
      </p>
      <div className="page-head">
        <h1 className="hand-title">{customer.name}</h1>
        <p className="page-sub">
          Owes <strong className={customer.balance > 0 ? 'owes' : ''} data-testid="customer-balance">{formatPeso(customer.balance)}</strong> · limit {formatPeso(customer.limit)}
        </p>
      </div>

      <div className="customer-layout">
        <div className="notebook">
          {rows.length === 0 ? (
            <p className="hand notebook-empty">Walang utang. Nothing written yet.</p>
          ) : (
            <table className="ledger">
              <caption className="sr-only">Every utang and payment for {customer.name}</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">What</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.eventId} data-testid="ledger-entry">
                    <td>
                      {shortDate(r.at)} {clock(r.at)}
                      {unsyncedIds.has(r.eventId) && <span className="pending-mark" title="Not sent to head office yet"> · not sent</span>}
                    </td>
                    <td className="hand">{r.kind === 'utang' ? `Utang · ${r.note}` : 'Bayad'}</td>
                    <td className={`hand ${r.kind === 'utang' ? 'owes' : 'paid'}`}>
                      {r.kind === 'utang' ? '+' : '−'}
                      {formatPeso(r.amount)}
                    </td>
                    <td className="hand">{formatPeso(r.running)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <form className="card" onSubmit={onPay} noValidate>
          <h2>Record a payment</h2>
          <div className="field">
            <label htmlFor="pay-amount">Amount paid</label>
            <input id="pay-amount" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? 'pay-amount-error' : undefined} />
          </div>
          {customer.balance > 0 && (
            <button type="button" className="chip" onClick={() => setAmount(String(customer.balance / 100))}>
              Paid in full · {formatPeso(customer.balance)}
            </button>
          )}
          {error && (
            <p id="pay-amount-error" className="field-error" role="alert">
              {error}
            </p>
          )}
          {saved && (
            <p className="saved" role="status">
              {saved}
            </p>
          )}
          <button type="submit" className="btn btn-dark btn-block" disabled={customer.balance === 0}>
            Record payment
          </button>
        </form>
      </div>
    </div>
  );
}
