// Saved dishes and restaurants: one shared list, a heart toggle used on cards and detail panels.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Heart } from 'lucide-react';
import { api } from '../api';
import { useSession } from '../lib/session';
import type { Favourite } from '../../shared/types';

export type FavInput = Omit<Favourite, 'id' | 'createdAt'>;
interface Ctx { list: Favourite[] | null; isSaved: (kind: Favourite['kind'], refId: string) => Favourite | undefined; toggle: (f: FavInput) => Promise<void>; error: string | null }
const FavCtx = createContext<Ctx | null>(null);

export function FavouritesProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const [list, setList] = useState<Favourite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!status?.signedIn) { setList(null); return; }
    api<Favourite[]>('/favourites').then(setList).catch((e) => { setList([]); setError((e as Error).message); });
  }, [status?.signedIn]);
  const isSaved = useCallback((kind: Favourite['kind'], refId: string) => list?.find((f) => f.kind === kind && f.refId === refId), [list]);
  const toggle = useCallback(async (f: FavInput) => {
    setError(null);
    const existing = list?.find((x) => x.kind === f.kind && x.refId === f.refId);
    const before = list;
    if (existing) {
      setList((l) => (l || []).filter((x) => x.id !== existing.id));
      try { await api(`/favourites/${existing.id}`, { method: 'DELETE' }); } catch (e) { setList(before); setError((e as Error).message); }
    } else {
      const temp: Favourite = { ...f, id: `tmp-${f.refId}`, createdAt: Date.now() };
      setList((l) => [temp, ...(l || [])]);
      try {
        const saved = await api<Favourite>('/favourites', { body: f });
        setList((l) => (l || []).map((x) => (x.id === temp.id ? saved : x)));
      } catch (e) { setList(before); setError((e as Error).message); }
    }
  }, [list]);
  const value = useMemo(() => ({ list, isSaved, toggle, error }), [list, isSaved, toggle, error]);
  return <FavCtx.Provider value={value}>{children}</FavCtx.Provider>;
}

export function useFavourites() {
  const c = useContext(FavCtx);
  if (!c) throw new Error('useFavourites outside FavouritesProvider');
  return c;
}

export function FavButton({ fav, className = '' }: { fav: FavInput; className?: string }) {
  const { isSaved, toggle } = useFavourites();
  const on = !!isSaved(fav.kind, fav.refId);
  return (
    <button type="button" aria-pressed={on} aria-label={on ? `Remove ${fav.name} from saved` : `Save ${fav.name}`}
      onClick={(e) => { e.stopPropagation(); void toggle(fav); }}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-wash ${className}`}>
      <Heart size={19} className={on ? 'fill-swiggy text-swiggy' : 'text-mute'} />
    </button>
  );
}
