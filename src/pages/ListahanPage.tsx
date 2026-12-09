import { useState, type FormEvent } from 'react';
import { DEFAULT_LIMIT, newId } from '../lib/events';
import { formatPeso } from '../lib/money';
import { customerNameError } from '../lib/pos';
import { usePos } from '../state/PosContext';

const LIMITS = [30000, 50000, 100000];

/** The credit notebook: who owes what. */
export default function ListahanPage() {
  const { state, record } = usePos();
  const customers = Object.values(state.customers).sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  const owed = customers.reduce((s, c) => s + c.balance, 0);
  const [name, setName] = useState('');
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [error, setError] = useState<string | null>(null);

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    const problem = customerNameError(name, customers);
    setError(problem);
    if (problem) return;
    await record({ type: 'customer', id: newId(), at: Date.now(), customerId: newId(), name: name.trim().replace(/\s+/g, ' '), limit });
    setName('');
  }

  return (
    <div className="listahan">
      <div className="page-head">
        <h1>Listahan</h1>
        <p className="page-sub">
          Suki owe <strong data-testid="total-owed">{formatPeso(owed)}</strong> in total
        </p>
      </div>
      <div className="notebook">
        <ul className="ledger-list" aria-label="Customers">
          {customers.map((c) => (
            <li key={c.id} data-testid="suki">
              <a href={`#/listahan/${encodeURIComponent(c.id)}`} className="ledger-row">
                <span className="hand ledger-name">{c.name}</span>
                <span className={`hand ledger-amount ${c.balance > 0 ? 'owes' : ''}`} data-testid="balance">
                  {c.balance > 0 ? formatPeso(c.balance) : 'bayad na'}
                </span>
                <span className="ledger-limit">limit {formatPeso(c.limit)}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>

      <form className="card add-suki" onSubmit={onAdd} noValidate>
        <h2>Add a suki</h2>
        <div className="row">
          <div className="field">
            <label htmlFor="suki-name">Name</label>
            <input id="suki-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={error ? 'suki-error' : undefined} />
          </div>
          <div className="field">
            <label htmlFor="suki-limit">Credit limit</label>
            <select id="suki-limit" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              {LIMITS.map((l) => (
                <option key={l} value={l}>
                  {formatPeso(l)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-dark">
            Add
          </button>
        </div>
        {error && (
          <p id="suki-error" className="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
