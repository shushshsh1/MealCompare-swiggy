// Session context: Swiggy sign-in state, selected address, cart consent and saved preferences.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import type { Preferences, SessionStatus } from '../../shared/types';

interface Ctx {
  status: SessionStatus | null;
  prefs: Preferences | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setAddress: (id: string) => Promise<void>;
  setCartConsent: (allow: boolean) => Promise<void>;
  savePrefs: (p: Partial<Preferences>) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const s = await api<SessionStatus>('/session');
      setStatus(s);
      setError(s.warning ?? null);
      if (s.signedIn) setPrefs(await api<Preferences>('/preferences'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const value: Ctx = {
    status, prefs, loading, error, refresh,
    setAddress: async (id) => { await api('/session/address', { body: { addressId: id } }); await refresh(); },
    setCartConsent: async (allow) => {
      await api('/session/cart-consent', { body: { allow } });
      setStatus((s) => (s ? { ...s, cartConsent: allow } : s));
    },
    savePrefs: async (p) => { setPrefs(await api<Preferences>('/preferences', { method: 'PUT', body: p })); },
    signOut: async () => { await api('/auth/logout', { body: {} }); setPrefs(null); await refresh(); },
  };
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession outside provider');
  return c;
}
