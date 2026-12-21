// App shell: Swiggy-style top bar (address + search), bottom navigation on phones, side navigation on desktop.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BarChart3, ChevronDown, Home as HomeIcon, MapPin, MessageCircle, Repeat2, ShoppingBag, Store, User, Users } from 'lucide-react';
import { SessionProvider, useSession } from './lib/session';
import { go, useRoute } from './lib/router';
import { CartProvider } from './lib/cart';
import { CartBar, CartDialogs, CartIconButton } from './ui/cart';
import { FavouritesProvider } from './ui/favourites';
import { ErrorNote, Sheet, Skeleton, Spinner } from './ui/kit';
import SignIn from './screens/SignIn';
import Home from './screens/Home';
// Everything past Home loads on demand, so the first screen paints quickly on phones.
const Search = lazy(() => import('./screens/Search'));
const Compare = lazy(() => import('./screens/Compare'));
const Cart = lazy(() => import('./screens/Cart'));
const Similar = lazy(() => import('./screens/Similar'));
const BudgetMeal = lazy(() => import('./screens/BudgetMeal'));
const Saved = lazy(() => import('./screens/Saved'));
const Usual = lazy(() => import('./screens/Usual'));
const Reorder = lazy(() => import('./screens/Reorder'));
const Group = lazy(() => import('./screens/Group'));
const Me = lazy(() => import('./screens/Me'));
const Assistant = lazy(() => import('./screens/Assistant'));
const Insights = lazy(() => import('./screens/Insights'));
const Partner = lazy(() => import('./screens/Partner'));

function ScreenFallback() {
  return <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-8 w-56" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div>;
}

const NAV = [
  { path: '/', label: 'Home', icon: HomeIcon },
  { path: '/usual', label: 'My meal', icon: ShoppingBag },
  { path: '/reorder', label: 'Reorder', icon: Repeat2 },
  { path: '/group', label: 'Group', icon: Users },
  { path: '/me', label: 'Account', icon: User },
];
const DESKTOP_EXTRA = [
  { path: '/assistant', label: 'Ask AI', icon: MessageCircle },
  { path: '/insights', label: 'Insights', icon: BarChart3 },
  { path: '/partner', label: 'Partners', icon: Store },
];

function Brand() {
  return (
    <button onClick={() => go('/')} className="flex items-center gap-2" aria-label="MealCompare home">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-swiggy text-[15px] font-black text-white">MC</span>
      <span className="hidden flex-col leading-none sm:flex">
        <span className="text-[16px] font-extrabold tracking-tight text-ink">MealCompare</span>
        <span className="mt-0.5 text-[11px] font-semibold text-swiggy">in Swiggy Food</span>
      </span>
    </button>
  );
}

function AddressButton() {
  const { status, setAddress } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  if (!status?.signedIn) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex min-w-0 items-center gap-1.5 text-left" aria-label="Change delivery address">
        <MapPin size={20} className="shrink-0 fill-swiggy/15 text-swiggy" />
        <span className="min-w-0">
          <span className="flex items-center gap-0.5 text-[15px] font-extrabold text-ink">
            <span className="truncate">{status.address?.label || 'Choose address'}</span><ChevronDown size={16} className="shrink-0" />
          </span>
          <span className="block truncate text-xs text-mute">{status.address?.area}</span>
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Deliver to">
        <p className="mb-3 text-sm text-mute">Your saved Swiggy addresses. Prices, ETAs and offers change with the address.</p>
        <ul className="divide-y divide-line">
          {status.addresses.map((a) => (
            <li key={a.id}>
              <button disabled={!!busy} onClick={async () => { setBusy(a.id); await setAddress(a.id); setBusy(null); setOpen(false); }}
                className="flex w-full items-center gap-3 py-3.5 text-left">
                <MapPin size={18} className={a.id === status.address?.id ? 'text-swiggy' : 'text-mute'} />
                <span className="flex-1"><span className="block font-bold text-ink">{a.label}</span><span className="text-sm text-mute">{a.area}</span></span>
                {busy === a.id ? <Spinner /> : a.id === status.address?.id ? <span className="text-xs font-bold text-swiggy">SELECTED</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}

function Shell({ children, path }: { children: ReactNode; path: string }) {
  const { status } = useSession();
  const active = (p: string) => (p === '/' ? ['/', '/search', '/compare', '/similar', '/meal'].includes(path) : path === p || path.startsWith(p + '/'));
  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 md:px-6">
          <Brand />
          <div className="min-w-0 flex-1 md:ml-4 md:flex-none md:max-w-xs"><AddressButton /></div>
          <nav className="ml-auto hidden items-center gap-1 lg:flex" aria-label="Main">
            {[...NAV, ...DESKTOP_EXTRA].map((n) => (
              <button key={n.path} onClick={() => go(n.path)} className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-[14px] font-bold ${active(n.path) ? 'text-swiggy' : 'text-ink-2 hover:text-swiggy'}`}>
                <n.icon size={18} />{n.label}
              </button>
            ))}
          </nav>
          {status?.signedIn && <div className={path === '/cart' ? 'hidden lg:block' : ''}><CartIconButton /></div>}
          {status?.signedIn && <button onClick={() => go('/assistant')} className="flex h-10 w-10 items-center justify-center rounded-full bg-swiggy-soft text-swiggy lg:hidden" aria-label="Ask MealCompare AI"><MessageCircle size={20} /></button>}
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 pb-44 pt-4 md:px-6 lg:pb-12"><Suspense fallback={<ScreenFallback />}>{children}</Suspense></main>
      {status?.signedIn && <CartBar hidden={path === '/cart'} />}
      {status?.signedIn && <CartDialogs />}
      {status?.signedIn && (
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white lg:hidden" aria-label="Main">
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {NAV.map((n) => (
              <button key={n.path} onClick={() => go(n.path)} className={`flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-bold ${active(n.path) ? 'text-swiggy' : 'text-mute'}`} aria-current={active(n.path) ? 'page' : undefined}>
                <n.icon size={22} strokeWidth={active(n.path) ? 2.4 : 2} />{n.label}
              </button>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}

function Router() {
  const { status, loading, error, refresh } = useSession();
  const route = useRoute();
  const [banner, setBanner] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const err = q.get('authError');
    if (err) setBanner(err);
    if (err || q.get('signedIn')) window.history.replaceState(null, '', '/' + window.location.hash);
  }, []);
  if (loading && !status) return <div className="flex min-h-screen items-center justify-center text-swiggy"><Spinner size={28} /></div>;
  const p = route.path;
  if (p === '/insights') return <Shell path={p}><Insights /></Shell>;
  if (p === '/partner') return <Shell path={p}><Partner /></Shell>;
  // Session check failed (e.g. Swiggy rate limit): say so instead of pretending the user is signed out.
  if (!status && error) return <Shell path={p}><div className="mx-auto max-w-md py-16"><ErrorNote onRetry={() => void refresh()}>{error}</ErrorNote></div></Shell>;
  if (!status?.signedIn) return <Shell path={p}><SignIn error={banner || status?.warning || null} /></Shell>;
  const screens: Record<string, ReactNode> = {
    '/': <Home />,
    '/search': <Search params={route.params} />,
    '/compare': <Compare params={route.params} />,
    '/usual': <Usual />,
    '/reorder': <Reorder />,
    '/group': <Group params={route.params} />,
    '/me': <Me />,
    '/assistant': <Assistant />,
    '/cart': <Cart />,
    '/similar': <Similar params={route.params} />,
    '/meal': <BudgetMeal params={route.params} />,
    '/saved': <Saved />,
  };
  return <Shell path={p}>{screens[p] ?? <Home />}</Shell>;
}

export default function App() {
  return <SessionProvider><CartProvider><FavouritesProvider><Router /></FavouritesProvider></CartProvider></SessionProvider>;
}
