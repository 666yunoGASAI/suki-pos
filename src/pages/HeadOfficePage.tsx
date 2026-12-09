import { useCallback, useEffect, useState } from 'react';
import { clock, plural } from '../lib/format';
import { formatPeso } from '../lib/money';
import { usePos } from '../state/PosContext';

interface Summary {
  events: number;
  sales: number;
  salesTotal: number;
  payments: number;
  paymentsTotal: number;
  utangOutstanding: number;
  lastReceivedAt: number | null;
}

/** What head office (the server) has, next to what this phone has. They should match once everything is sent. */
export default function HeadOfficePage() {
  const { state, rows, sync, storeId, online, resetDemo } = usePos();
  const [server, setServer] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/sync?storeId=${encodeURIComponent(storeId)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setServer((await res.json()) as Summary);
    } catch {
      setError('Can’t reach head office right now. Everything is still saved on this phone.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load, sync.lastSyncedAt]);

  const device = {
    events: rows.length,
    sales: state.sales.length,
    salesTotal: state.sales.reduce((s, e) => s + e.total, 0),
    payments: state.payments.length,
    paymentsTotal: state.payments.reduce((s, e) => s + e.amount, 0),
    utangOutstanding: Object.values(state.customers).reduce((s, c) => s + c.balance, 0),
  };
  const rowsToShow: { label: string; key: keyof typeof device; money?: boolean }[] = [
    { label: 'Sales', key: 'sales' },
    { label: 'Sales total', key: 'salesTotal', money: true },
    { label: 'Listahan payments', key: 'payments' },
    { label: 'Payments total', key: 'paymentsTotal', money: true },
    { label: 'Owed on the listahan', key: 'utangOutstanding', money: true },
    { label: 'Records', key: 'events' },
  ];
  const matches = server !== null && rowsToShow.every((r) => server[r.key] === device[r.key]);

  return (
    <div className="office">
      <div className="page-head">
        <h1>Head office</h1>
        <p className="page-sub">What the server has received, next to what this phone recorded. Once everything is sent they match exactly: nothing lost, nothing counted twice.</p>
      </div>

      <section className="card" aria-labelledby="compare-title">
        <div className="card-head">
          <h2 id="compare-title">This phone vs head office</h2>
          <button type="button" className="btn btn-quiet" onClick={() => void load()} disabled={loading}>
            {loading ? 'Checking…' : 'Check again'}
          </button>
        </div>
        <table className="compare">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Figure</span>
              </th>
              <th scope="col">This phone</th>
              <th scope="col">Head office</th>
            </tr>
          </thead>
          <tbody>
            {rowsToShow.map((r) => {
              const fmt = (v: number) => (r.money ? formatPeso(v) : String(v));
              const differs = server !== null && server[r.key] !== device[r.key];
              return (
                <tr key={r.key} className={differs ? 'differs' : ''}>
                  <th scope="row">{r.label}</th>
                  <td data-testid={`device-${r.key}`}>{fmt(device[r.key])}</td>
                  <td data-testid={`server-${r.key}`}>{server ? fmt(server[r.key]) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className={`verdict ${matches ? 'verdict-ok' : 'verdict-wait'}`} data-testid="verdict" role="status">
          {error
            ? error
            : !server
              ? 'Checking head office…'
              : matches
                ? `Everything matches.${server.lastReceivedAt ? ` Last received ${clock(server.lastReceivedAt)}.` : ''}`
                : sync.pending > 0
                  ? `${plural(sync.pending, 'record')} still on this phone, waiting to send${online ? '' : ' (offline)'}.`
                  : 'Head office is behind. Press “Check again”.'}
        </p>
      </section>

      <section className="card demo-card" aria-labelledby="demo-title">
        <h2 id="demo-title">Demo store</h2>
        <p className="muted">
          Each device is its own store on the demo server. The demo server keeps data in memory, so it may forget a store after a while; this phone never does.
        </p>
        <button type="button" className="btn btn-quiet" onClick={() => void resetDemo()}>
          Start a fresh demo store
        </button>
      </section>
    </div>
  );
}
