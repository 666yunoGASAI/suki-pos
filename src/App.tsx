import { useEffect, useState } from 'react';
import SyncChip from './components/SyncChip';
import SellPage from './pages/SellPage';
import ListahanPage from './pages/ListahanPage';
import CustomerPage from './pages/CustomerPage';
import ReportPage from './pages/ReportPage';
import HeadOfficePage from './pages/HeadOfficePage';
import { usePos } from './state/PosContext';

function useRoute(): string {
  const read = () => window.location.hash.replace(/^#/, '') || '/';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

const NAV = [
  { href: '#/', label: 'Tinda', sub: 'Sell', match: (r: string) => r === '/' },
  { href: '#/listahan', label: 'Listahan', sub: 'Credit', match: (r: string) => r.startsWith('/listahan') },
  { href: '#/ulat', label: 'Ulat', sub: 'Today', match: (r: string) => r === '/ulat' },
  { href: '#/head-office', label: 'Head office', sub: 'Sync', match: (r: string) => r === '/head-office' },
];

function Page({ route }: { route: string }) {
  if (route.startsWith('/listahan/')) return <CustomerPage customerId={decodeURIComponent(route.slice('/listahan/'.length))} />;
  if (route === '/listahan') return <ListahanPage />;
  if (route === '/ulat') return <ReportPage />;
  if (route === '/head-office') return <HeadOfficePage />;
  return <SellPage />;
}

export default function App() {
  const route = useRoute();
  const { ready } = usePos();
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <a href="#/" className="brand">
          <svg viewBox="0 0 40 40" aria-hidden="true" className="brand-mark">
            <path d="M4 16h32l-3-9H7z" fill="#f4c430" />
            <path d="M7 16v18h26V16" fill="none" stroke="currentColor" strokeWidth="3" />
            <path d="M14 21v13M20 21v13M26 21v13" stroke="currentColor" strokeWidth="2.2" />
          </svg>
          <span>
            <strong>Tindahan sa Kanto</strong> <small>Suki POS</small>
          </span>
        </a>
        <SyncChip />
      </header>
      <nav className="tabs" aria-label="Main">
        {NAV.map((n) => (
          <a key={n.href} href={n.href} aria-current={n.match(route) ? 'page' : undefined}>
            <span className="tab-label">{n.label}</span>
            <span className="tab-sub">{n.sub}</span>
          </a>
        ))}
      </nav>
      <main id="main" tabIndex={-1}>
        {ready ? <Page route={route} /> : <p className="loading">Opening the store…</p>}
      </main>
      <footer className="footer">
        Suki POS is a demo for a QA portfolio, built by Akinon. Sales are saved on this device and sent to a demo server.
      </footer>
    </>
  );
}
