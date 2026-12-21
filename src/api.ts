// Typed client for the MealCompare API. Every call is same-origin and carries the CSRF header.
// GETs are de-duplicated while in flight and briefly cached, every request has a timeout, and the
// comparison can be streamed so the screen fills in as Swiggy answers.
import type { ApiError } from '../shared/types';

export class ApiFailure extends Error {
  constructor(public status: number, public body: ApiError) { super(body.error); }
  get code() { return this.body.code; }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const inflight = new Map<string, Promise<unknown>>();
const recent = new Map<string, { at: number; value: unknown }>();

/** GET responses that may be reused for a short time (never cart or session data that the user just changed). */
const GET_TTL: [RegExp, number][] = [
  [/^\/orders/, 60_000], [/^\/budget(\?|$)/, 30_000], [/^\/trends/, 60_000], [/^\/usuals/, 30_000],
  [/^\/favourites/, 30_000], [/^\/saver-pass/, 60_000], [/^\/preferences/, 30_000],
];

export function invalidate(prefix: string) {
  for (const k of recent.keys()) if (k.startsWith(prefix)) recent.delete(k);
}

async function raw(path: string, init: { method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  init.signal?.addEventListener('abort', () => ctrl.abort(init.signal!.reason), { once: true });
  try {
    return await fetch(`/api${path}`, {
      method: init.method || (init.body !== undefined ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', 'X-MealCompare': '1' },
      credentials: 'same-origin',
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    if ((e as Error)?.name === 'AbortError' || (e as Error)?.name === 'TimeoutError' || ctrl.signal.aborted) {
      throw new ApiFailure(0, { error: 'This is taking too long. Swiggy may be slow right now; please try again.', code: 'TIMEOUT' });
    }
    throw new ApiFailure(0, { error: 'Can’t reach MealCompare. Check your connection and try again.' });
  } finally {
    clearTimeout(timer);
  }
}

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text || res.statusText }; }
  if (!res.ok) throw new ApiFailure(res.status, (data as ApiError) || { error: res.statusText });
  return data as T;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal; fresh?: boolean } = {}): Promise<T> {
  const method = init.method || (init.body !== undefined ? 'POST' : 'GET');
  if (method !== 'GET') {
    // Any write may change cached reads; drop them so the next screen shows fresh data.
    if (path !== '/events') recent.clear();
    return parse<T>(await raw(path, init));
  }
  const ttl = GET_TTL.find(([re]) => re.test(path))?.[1] ?? 0;
  const hit = recent.get(path);
  if (!init.fresh && ttl && hit && Date.now() - hit.at < ttl) return hit.value as T;
  const pending = inflight.get(path);
  if (pending && !init.signal) return pending as Promise<T>;
  const p = raw(path, init).then((r) => parse<T>(r)).then((v) => { if (ttl) recent.set(path, { at: Date.now(), value: v }); return v; });
  if (!init.signal) { inflight.set(path, p); void p.finally(() => inflight.delete(path)).catch(() => undefined); }
  return p;
}

/** Reads an NDJSON stream, calling onLine for each {type, data} message. */
export async function stream<T>(path: string, body: unknown, onLine: (type: string, data: T) => void, signal?: AbortSignal) {
  const res = await raw(path, { body, timeoutMs: 120_000, signal });
  if (!res.ok || !res.body) { await parse(res); return; }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { const m = JSON.parse(line); onLine(m.type, m.data); }
    }
  }
}

export const track = (type: string, payload?: unknown, query?: string) => {
  void api('/events', { body: { type, payload, query } }).catch(() => undefined);
};

export const rupees = (n: number | null | undefined, digits = 0) =>
  n == null || !Number.isFinite(n) ? '—' : `₹${n.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: 0 })}`;
