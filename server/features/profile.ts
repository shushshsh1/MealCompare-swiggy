// Saved preferences, weekly budget (spend read from real Swiggy order history), usual orders, Saver Pass requests.
import { getDb } from '../db/index.js';
import { randomId } from '../security/crypto.js';
import { istWeekStart } from '../compare/engine.js';
import type { BudgetStatus, PastOrder, Preferences, SaverMode, SaverPassStatus, UsualOrder } from '../../shared/types.js';

const MODES: SaverMode[] = ['super_saver', 'balanced', 'convenience'];

export function getPreferences(userKey: string): Preferences {
  const r = getDb().prepare('SELECT * FROM preferences WHERE user_key = ?').get(userKey) as any;
  return {
    saverMode: (r?.saver_mode as SaverMode) || 'balanced',
    vegOnly: !!r?.veg_only,
    maxEtaMin: r?.max_eta_min ?? null,
    favouriteCuisines: r ? JSON.parse(r.favourite_cuisines) : [],
    avoidTerms: r ? JSON.parse(r.avoid_terms) : [],
  };
}

const cleanList = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, 30)).filter(Boolean).slice(0, 12);

export function savePreferences(userKey: string, p: Partial<Preferences>): Preferences {
  const cur = getPreferences(userKey);
  const next: Preferences = {
    saverMode: p.saverMode && MODES.includes(p.saverMode) ? p.saverMode : cur.saverMode,
    vegOnly: p.vegOnly ?? cur.vegOnly,
    maxEtaMin: p.maxEtaMin === null ? null : p.maxEtaMin != null ? Math.max(10, Math.min(120, Math.round(p.maxEtaMin))) : cur.maxEtaMin,
    favouriteCuisines: p.favouriteCuisines ? cleanList(p.favouriteCuisines) : cur.favouriteCuisines,
    avoidTerms: p.avoidTerms ? cleanList(p.avoidTerms) : cur.avoidTerms,
  };
  getDb().prepare(`INSERT INTO preferences (user_key, saver_mode, veg_only, max_eta_min, favourite_cuisines, avoid_terms, updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(user_key) DO UPDATE SET saver_mode=excluded.saver_mode, veg_only=excluded.veg_only, max_eta_min=excluded.max_eta_min,
    favourite_cuisines=excluded.favourite_cuisines, avoid_terms=excluded.avoid_terms, updated_at=excluded.updated_at`)
    .run(userKey, next.saverMode, next.vegOnly ? 1 : 0, next.maxEtaMin, JSON.stringify(next.favouriteCuisines), JSON.stringify(next.avoidTerms), Date.now());
  return next;
}

export function getWeeklyLimit(userKey: string): number | null {
  const r = getDb().prepare('SELECT weekly_limit FROM budgets WHERE user_key = ?').get(userKey) as { weekly_limit: number } | undefined;
  return r?.weekly_limit ?? null;
}

export function setWeeklyLimit(userKey: string, limit: number | null) {
  if (limit === null) { getDb().prepare('DELETE FROM budgets WHERE user_key = ?').run(userKey); return; }
  if (!Number.isFinite(limit) || limit < 50 || limit > 50_000) throw new Error('Weekly budget must be between ₹50 and ₹50,000');
  getDb().prepare(`INSERT INTO budgets (user_key, weekly_limit, updated_at) VALUES (?,?,?) ON CONFLICT(user_key) DO UPDATE SET weekly_limit=excluded.weekly_limit, updated_at=excluded.updated_at`)
    .run(userKey, Math.round(limit), Date.now());
}

/** Spend this week = delivered/active Swiggy orders since Monday 00:00 IST, from get_food_orders. */
export function budgetStatus(limit: number | null, orders: PastOrder[] | null, now = Date.now()): BudgetStatus {
  const ws = istWeekStart(now);
  const weekStart = new Date(ws).toISOString();
  if (!orders) return { weeklyLimit: limit, spentThisWeek: null, left: null, ordersThisWeek: 0, weekStart, source: 'unavailable', note: 'Could not read your Swiggy order history.' };
  const thisWeek = orders.filter((o) => {
    const t = Date.parse(o.orderedAt);
    return !Number.isNaN(t) && t >= ws && !/cancel/i.test(o.status);
  });
  const spent = thisWeek.reduce((a, o) => a + (o.total ?? 0), 0);
  return {
    weeklyLimit: limit, spentThisWeek: spent, left: limit != null ? Math.max(0, limit - spent) : null,
    ordersThisWeek: thisWeek.length, weekStart, source: 'swiggy_order_history',
    note: orders.length >= 15 ? 'Based on your last 15 Swiggy orders (the most Swiggy shares).' : undefined,
  };
}

export function listUsuals(userKey: string): UsualOrder[] {
  return (getDb().prepare('SELECT * FROM usual_orders WHERE user_key = ? ORDER BY created_at DESC').all(userKey) as any[])
    .map((r) => ({ id: r.id, name: r.name, items: JSON.parse(r.items) }));
}

export function saveUsual(userKey: string, name: string, items: { name: string; quantity: number }[]) {
  const clean = items.map((i) => ({ name: String(i.name).trim().slice(0, 60), quantity: Math.max(1, Math.min(10, Math.round(Number(i.quantity) || 1))) })).filter((i) => i.name).slice(0, 6);
  if (!clean.length) throw new Error('Add at least one dish');
  const id = randomId(8);
  getDb().prepare('INSERT INTO usual_orders (id, user_key, name, items, created_at) VALUES (?,?,?,?,?)').run(id, userKey, name.trim().slice(0, 40) || 'My usual', JSON.stringify(clean), Date.now());
  return id;
}

export function deleteUsual(userKey: string, id: string) {
  getDb().prepare('DELETE FROM usual_orders WHERE id = ? AND user_key = ?').run(id, userKey);
}

export function saverPassStatus(userKey: string): SaverPassStatus {
  const r = getDb().prepare('SELECT * FROM saver_pass_requests WHERE user_key = ?').get(userKey) as any;
  const note = 'Student Saver Pass needs Swiggy to verify students and fund benefits. No discount is applied until Swiggy authorises it.';
  return r ? { status: 'pending_swiggy_authorisation', institution: r.institution, benefitsActive: false, note } : { status: 'not_requested', benefitsActive: false, note };
}

export function requestSaverPass(userKey: string, institution: string, email: string) {
  const domain = String(email).split('@')[1]?.toLowerCase() || '';
  if (!/^[a-z0-9.-]+\.(ac\.in|edu|edu\.in|res\.in)$/.test(domain)) throw new Error('Use your college email (for example name@iitd.ac.in).');
  if (!institution.trim()) throw new Error('Enter your college name.');
  // Only the domain is stored, never the full email.
  getDb().prepare(`INSERT INTO saver_pass_requests (user_key, institution, student_email_domain, created_at) VALUES (?,?,?,?)
    ON CONFLICT(user_key) DO UPDATE SET institution=excluded.institution, student_email_domain=excluded.student_email_domain`)
    .run(userKey, institution.trim().slice(0, 80), domain, Date.now());
  return saverPassStatus(userKey);
}
