// Cart state for the whole app. The source of truth is the student's Swiggy cart (via /api/cart); this context
// shows changes instantly (optimistic), then replaces them with exactly what Swiggy returns. A copy is kept in
// localStorage only so the badge shows immediately after a refresh; it is re-read from Swiggy straight away.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiFailure } from '../api';
import { useSession } from './session';
import type { CartLineInput, CartState } from '../../shared/types';

const LS = 'mc.cart.v1';

export interface PendingAdd { input: CartLineInput; reason: 'other_restaurant' | 'needs_choices'; current?: string }

interface Ctx {
  cart: CartState | null;
  loading: boolean;
  busyKeys: Set<string>;
  error: string | null;
  pending: PendingAdd | null;
  add: (input: CartLineInput, opts?: { replace?: boolean }) => Promise<boolean>;
  setQty: (key: string, quantity: number) => Promise<void>;
  clear: () => Promise<void>;
  refresh: () => Promise<void>;
  qtyOf: (menuItemId: string, restaurantId: string) => number;
  lineKeyOf: (menuItemId: string, restaurantId: string) => string | null;
  dismissPending: () => void;
  dismissError: () => void;
}
const CartCtx = createContext<Ctx | null>(null);

function readLocal(): CartState | null {
  try { const v = localStorage.getItem(LS); return v ? (JSON.parse(v) as CartState) : null; } catch { return null; }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const signedIn = !!status?.signedIn;
  const [cart, setCart] = useState<CartState | null>(() => readLocal());
  const [loading, setLoading] = useState(false);
  const [busyKeys, setBusy] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAdd | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const commit = useCallback((c: CartState | null) => {
    setCart(c);
    try { if (c) localStorage.setItem(LS, JSON.stringify(c)); else localStorage.removeItem(LS); } catch { /* private mode */ }
  }, []);

  const refresh = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    try { commit(await api<CartState>('/cart')); setError(null); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [signedIn, commit]);

  useEffect(() => { if (signedIn) void refresh(); else commit(null); }, [signedIn, status?.address?.id, refresh, commit]);

  /** Serialise cart writes so quick taps apply in order and the final state is Swiggy's. */
  const run = useCallback(<T,>(key: string, fn: () => Promise<T>) => {
    setBusy((b) => new Set(b).add(key));
    const p = queue.current.then(fn, fn).finally(() => setBusy((b) => { const n = new Set(b); n.delete(key); return n; }));
    queue.current = p.catch(() => undefined);
    return p;
  }, []);

  const add = useCallback(async (input: CartLineInput, opts: { replace?: boolean } = {}) => {
    const before = cart;
    // Optimistic: bump the count right away for the same restaurant.
    if (cart && !cart.empty && cart.restaurant?.id === input.restaurantId) {
      const items = [...cart.items];
      const i = items.findIndex((l) => l.menuItemId === input.menuItemId && !l.customisation);
      if (i >= 0) items[i] = { ...items[i], quantity: items[i].quantity + (input.quantity || 1) };
      setCart({ ...cart, items, itemCount: cart.itemCount + (input.quantity || 1) });
    }
    try {
      const next = await run(`add:${input.restaurantId}:${input.menuItemId}`, () => api<CartState>('/cart/items', { body: { ...input, replace: !!opts.replace } }));
      commit(next); setPending(null); setError(null);
      return true;
    } catch (e) {
      setCart(before);
      if (e instanceof ApiFailure && e.code === 'CART_OTHER_RESTAURANT') { setPending({ input, reason: 'other_restaurant', current: (e.body.detail as { current?: string })?.current }); return false; }
      if (e instanceof ApiFailure && e.code === 'NEEDS_CHOICES') { setPending({ input, reason: 'needs_choices' }); return false; }
      setError((e as Error).message);
      return false;
    }
  }, [cart, commit, run]);

  const setQty = useCallback(async (key: string, quantity: number) => {
    const before = cart;
    if (cart) {
      const items = cart.items.map((l) => (l.key === key ? { ...l, quantity } : l)).filter((l) => l.quantity > 0);
      setCart({ ...cart, items, itemCount: items.reduce((a, l) => a + l.quantity, 0), empty: items.length === 0 });
    }
    try { commit(await run(`qty:${key}`, () => api<CartState>('/cart/items', { method: 'PATCH', body: { key, quantity } }))); setError(null); }
    catch (e) { setCart(before); setError((e as Error).message); void refresh(); }
  }, [cart, commit, run, refresh]);

  const clear = useCallback(async () => {
    try { commit(await run('clear', () => api<CartState>('/cart', { method: 'DELETE' }))); setError(null); }
    catch (e) { setError((e as Error).message); }
  }, [commit, run]);

  const value = useMemo<Ctx>(() => ({
    cart, loading, busyKeys, error, pending, add, setQty, clear, refresh,
    qtyOf: (id, rid) => (cart && cart.restaurant?.id === rid ? cart.items.filter((l) => l.menuItemId === id).reduce((a, l) => a + l.quantity, 0) : 0),
    lineKeyOf: (id, rid) => (cart && cart.restaurant?.id === rid ? cart.items.find((l) => l.menuItemId === id)?.key ?? null : null),
    dismissPending: () => setPending(null),
    dismissError: () => setError(null),
  }), [cart, loading, busyKeys, error, pending, add, setQty, clear, refresh]);

  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>;
}

export function useCart() {
  const c = useContext(CartCtx);
  if (!c) throw new Error('useCart outside CartProvider');
  return c;
}
