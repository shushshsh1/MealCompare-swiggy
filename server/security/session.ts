// Signed, httpOnly session cookie. The browser only ever holds an opaque session id; tokens stay server-side.
import type { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { randomId, safeEqual, sign } from './crypto.js';
import { config } from '../config.js';

export interface SessionRow {
  id: string;
  swiggy_token_enc: string | null;
  swiggy_client_id: string | null;
  user_key: string | null;
  selected_address_id: string | null;
  cart_consent: number;
  /** Restaurant id of a temporary cart MealCompare failed to clear; cleared on the next cart check. */
  pending_cart_restaurant?: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { session: SessionRow }
  }
}

const COOKIE = 'mc_sid';
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;

function parseCookies(header?: string) {
  const out: Record<string, string> = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function loadSession(id: string): SessionRow | undefined {
  return getDb().prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
}

export function updateSession(id: string, patch: Partial<Omit<SessionRow, 'id'>>) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const sql = `UPDATE sessions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  getDb().prepare(sql).run(...keys.map((k) => (patch as Record<string, unknown>)[k] as string | number | null), id);
}

export function sessionMiddleware(req: Request, res: Response, next: NextFunction) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  let row: SessionRow | undefined;
  if (raw) {
    const [id, sig] = raw.split('.');
    if (id && sig && safeEqual(sig, sign(id, config.sessionSecret))) row = loadSession(id);
  }
  const now = Date.now();
  if (!row) {
    const id = randomId(18);
    getDb().prepare('INSERT INTO sessions (id, created_at, last_seen) VALUES (?, ?, ?)').run(id, now, now);
    row = loadSession(id)!;
    res.cookie(COOKIE, `${id}.${sign(id, config.sessionSecret)}`, {
      httpOnly: true, sameSite: 'lax', secure: config.appBaseUrl.startsWith('https'), maxAge: MAX_AGE_MS, path: '/',
    });
  } else {
    getDb().prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(now, row.id);
  }
  req.session = row;
  next();
}
