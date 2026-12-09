import { findProduct } from '../lib/catalog';
import { clock, longDate, plural } from '../lib/format';
import { formatPeso } from '../lib/money';
import { dailyReport, manilaDay } from '../lib/report';
import { usePos, useTick } from '../state/PosContext';

/** Today's ulat (report): sales, how they were paid, cash expected in the drawer. */
export default function ReportPage() {
  const { state, unsyncedIds } = usePos();
  const now = useTick(60_000);
  const day = manilaDay(now);
  const r = dailyReport(state, day);
  const todays = state.sales.filter((s) => manilaDay(s.at) === day).reverse();

  return (
    <div className="report">
      <div className="page-head">
        <h1>Ulat ngayong araw</h1>
        <p className="page-sub">{longDate(now)}</p>
      </div>

      <dl className="figures">
        <div className="figure figure-main">
          <dt>Benta (sales)</dt>
          <dd data-testid="gross">{formatPeso(r.gross)}</dd>
          <dd className="figure-note">{plural(r.salesCount, 'sale')}</dd>
        </div>
        <div className="figure">
          <dt>Cash expected in the drawer</dt>
          <dd data-testid="expected-cash">{formatPeso(r.expectedCash)}</dd>
          <dd className="figure-note">cash sales + listahan payments</dd>
        </div>
        <div className="figure">
          <dt>Cash sales</dt>
          <dd data-testid="cash-sales">{formatPeso(r.cashSales)}</dd>
        </div>
        <div className="figure">
          <dt>Put on listahan</dt>
          <dd data-testid="utang-sales">{formatPeso(r.utangSales)}</dd>
        </div>
        <div className="figure">
          <dt>Listahan payments</dt>
          <dd data-testid="collections">{formatPeso(r.collections)}</dd>
        </div>
      </dl>

      <div className="report-cols">
        <section className="card" aria-labelledby="best-title">
          <h2 id="best-title">Best sellers</h2>
          {r.bestSellers.length === 0 ? (
            <p className="muted">No sales yet today.</p>
          ) : (
            <ol className="best" data-testid="best-sellers">
              {r.bestSellers.map((b) => (
                <li key={b.productId}>
                  <span>{b.name}</span>
                  <span className="muted">{plural(b.pieces, 'pc', 'pcs')}</span>
                  <strong>{formatPeso(b.revenue)}</strong>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card" aria-labelledby="sales-title">
          <h2 id="sales-title">Today’s sales</h2>
          {todays.length === 0 ? (
            <p className="muted">Sales will appear here.</p>
          ) : (
            <ul className="sales-list">
              {todays.map((s) => (
                <li key={s.id} data-testid="sale-row" data-synced={unsyncedIds.has(s.id) ? 'false' : 'true'}>
                  <span className="sale-time">{clock(s.at)}</span>
                  <span className="sale-items">{s.lines.map((l) => `${l.qty}× ${findProduct(l.productId).name}${l.unit === 'pack' ? ` (${findProduct(l.productId).pack!.label})` : ''}`).join(', ')}</span>
                  <span className="sale-pay">{s.payment.kind === 'cash' ? 'Cash' : `Listahan · ${state.customers[s.payment.customerId]?.name ?? ''}`}</span>
                  <strong>{formatPeso(s.total)}</strong>
                  <span className={`sent ${unsyncedIds.has(s.id) ? 'sent-no' : 'sent-yes'}`}>{unsyncedIds.has(s.id) ? 'Not sent yet' : 'Sent'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
