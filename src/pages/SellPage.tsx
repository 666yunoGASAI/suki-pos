import { useState } from 'react';
import PaySheet from '../components/PaySheet';
import { CATEGORIES, findProduct, PRODUCTS, stockLabel, type Category } from '../lib/catalog';
import { formatPeso } from '../lib/money';
import { addToCart, canAdd, cartTotal, itemCount, lineTotal, MAX_QTY, setQty, stockProblems } from '../lib/pos';
import { plural } from '../lib/format';
import { usePos } from '../state/PosContext';

export default function SellPage() {
  const { state, cart, setCart } = usePos();
  const [category, setCategory] = useState<Category | 'All'>('All');
  const [paying, setPaying] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const shown = PRODUCTS.filter((p) => category === 'All' || p.category === category);
  const total = cartTotal(cart);
  const count = itemCount(cart);
  const problems = stockProblems(cart, state.stock);

  return (
    <div className="sell">
      <section className="shelf" aria-labelledby="shelf-title">
        <h1 id="shelf-title" className="sr-only">
          Sell
        </h1>
        <div className="filters" role="group" aria-label="Show category">
          {(['All', ...CATEGORIES] as const).map((c) => (
            <button key={c} type="button" className="filter" aria-pressed={category === c} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
        <ul className="tags" aria-label="Products">
          {shown.map((p) => {
            const left = state.stock[p.id] ?? 0;
            const canPiece = canAdd(cart, state.stock, p.id, 'piece');
            const canPack = p.pack ? canAdd(cart, state.stock, p.id, 'pack') : false;
            return (
              <li key={p.id} className={`tag ${left === 0 ? 'tag-out' : ''}`} data-testid="product">
                <span className="tag-hole" aria-hidden="true" />
                <h2 className="tag-name">{p.name}</h2>
                <p className="tag-price">
                  {formatPeso(p.piecePrice)} <span>{p.unitLabel}</span>
                </p>
                <p className="tag-stock" data-testid="stock">
                  {left === 0 ? 'Out of stock' : stockLabel(p, left)}
                </p>
                <div className="tag-actions">
                  <button type="button" className="btn btn-add" disabled={!canPiece} onClick={() => setCart((c) => addToCart(c, p.id, 'piece'))} aria-label={`Add 1 ${p.name}`}>
                    + 1
                  </button>
                  {p.pack && (
                    <button type="button" className="btn btn-pack" disabled={!canPack} onClick={() => setCart((c) => addToCart(c, p.id, 'pack'))} aria-label={`+ ${p.pack.label} · ${formatPeso(p.pack.price)}, ${p.name}`}>
                      + {p.pack.label} · {formatPeso(p.pack.price)}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <aside className={`order ${cartOpen ? 'order-open' : ''}`} aria-labelledby="order-title">
        <button type="button" className="order-bar" aria-expanded={cartOpen} aria-controls="order-body" onClick={() => setCartOpen((o) => !o)}>
          <span>{count ? plural(count, 'item') : 'No items yet'}</span>
          <strong data-testid="bar-total">{formatPeso(total)}</strong>
        </button>
        <div id="order-body" className="order-body">
          <h2 id="order-title">Order</h2>
          {cart.length === 0 ? (
            <p className="order-empty">Tap a price tag to add it.</p>
          ) : (
            <ul className="order-lines" aria-label="Items in this order">
              {cart.map((l) => {
                const p = findProduct(l.productId);
                const unit = l.unit === 'pack' ? p.pack!.label : p.unitLabel.replace('per ', '');
                const canMore = l.qty < MAX_QTY && canAdd(cart, state.stock, l.productId, l.unit);
                return (
                  <li key={`${l.productId}-${l.unit}`} className="order-line" data-testid="order-line">
                    <div>
                      <p className="order-name">{p.name}</p>
                      <p className="order-unit">{unit}</p>
                    </div>
                    <div className="stepper" role="group" aria-label={`Quantity of ${p.name}, ${unit}`}>
                      <button type="button" aria-label="One less" onClick={() => setCart((c) => setQty(c, l.productId, l.unit, l.qty - 1))}>
                        −
                      </button>
                      <output data-testid="line-qty">{l.qty}</output>
                      <button type="button" aria-label="One more" disabled={!canMore} onClick={() => setCart((c) => setQty(c, l.productId, l.unit, l.qty + 1))}>
                        +
                      </button>
                    </div>
                    <p className="order-amount">{formatPeso(lineTotal(l))}</p>
                  </li>
                );
              })}
            </ul>
          )}
          {problems.length > 0 && (
            <div className="alert" role="alert">
              {problems.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          )}
          <div className="signboard">
            <span>Total</span>
            <strong data-testid="total">{formatPeso(total)}</strong>
          </div>
          <div className="order-actions">
            <button type="button" className="btn btn-pay" disabled={cart.length === 0 || problems.length > 0} onClick={() => setPaying(true)}>
              Bayaran · Pay
            </button>
            {cart.length > 0 && (
              <button type="button" className="btn-text" onClick={() => setCart([])}>
                Clear order
              </button>
            )}
          </div>
        </div>
      </aside>
      {paying && <PaySheet onClose={() => setPaying(false)} />}
    </div>
  );
}
