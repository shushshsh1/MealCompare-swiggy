// Minimal hash router: #/compare?q=burger -> { path: '/compare', params }
import { useEffect, useState } from 'react';

export interface Route { path: string; params: URLSearchParams }

function read(): Route {
  const h = window.location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { path: path || '/', params: new URLSearchParams(qs || '') };
}

export function useRoute() {
  const [r, setR] = useState<Route>(read);
  useEffect(() => {
    const on = () => { setR(read()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export function go(path: string, params?: Record<string, string | number | boolean | undefined | null>, opts: { replace?: boolean } = {}) {
  const qs = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString() : '';
  const hash = qs ? `${path}?${qs}` : path;
  if (opts.replace) window.location.replace(`#${hash}`);
  else window.location.hash = hash;
}
