// Restaurant-funded off-peak promotions. A promotion is a REAL Swiggy coupon a partner funds, surfaced by
// MealCompare only in its off-peak window and only when Swiggy's fetch_food_coupons says it is offered.
import { getDb } from '../db/index.js';
import { randomId } from '../security/crypto.js';
import { fmtWindow, inWindow, istMinuteOfDay } from '../compare/engine.js';

export interface PromotionRow {
  id: string; restaurant_id: string; restaurant_name: string; coupon_code: string; headline: string;
  start_minute: number; end_minute: number; days: string; active: number; created_at: number;
}

export function listPromotions(): PromotionRow[] {
  return getDb().prepare('SELECT * FROM promotions ORDER BY created_at DESC').all() as unknown as PromotionRow[];
}

export function createPromotion(p: { restaurantId: string; restaurantName: string; couponCode: string; headline: string; startMinute: number; endMinute: number; days?: number[] }) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(p.restaurantId)) throw new Error('restaurantId must be a Swiggy restaurant id');
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(p.couponCode)) throw new Error('couponCode must be a Swiggy coupon code');
  for (const m of [p.startMinute, p.endMinute]) if (!Number.isInteger(m) || m < 0 || m >= 1440) throw new Error('window minutes must be 0–1439');
  const days = (p.days?.length ? p.days : [0, 1, 2, 3, 4, 5, 6]).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  const id = randomId(8);
  getDb().prepare('INSERT INTO promotions (id, restaurant_id, restaurant_name, coupon_code, headline, start_minute, end_minute, days, active, created_at) VALUES (?,?,?,?,?,?,?,?,1,?)')
    .run(id, p.restaurantId, p.restaurantName.slice(0, 80), p.couponCode.toUpperCase(), p.headline.slice(0, 120), p.startMinute, p.endMinute, JSON.stringify(days), Date.now());
  return id;
}

export function setPromotionActive(id: string, active: boolean) {
  getDb().prepare('UPDATE promotions SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
}
export function deletePromotion(id: string) { getDb().prepare('DELETE FROM promotions WHERE id = ?').run(id); }

/** Promotions live right now (IST) for the given Swiggy restaurant ids. */
export function activePromotionsFor(restaurantIds: string[], now = Date.now()) {
  const out = new Map<string, { id: string; headline: string; couponCode: string; window: string }>();
  if (!restaurantIds.length) return out;
  const { minute, weekday } = istMinuteOfDay(now);
  const rows = getDb().prepare(`SELECT * FROM promotions WHERE active = 1 AND restaurant_id IN (${restaurantIds.map(() => '?').join(',')})`).all(...restaurantIds) as unknown as PromotionRow[];
  for (const r of rows) {
    const days = JSON.parse(r.days) as number[];
    if (!days.includes(weekday) || !inWindow(minute, r.start_minute, r.end_minute)) continue;
    out.set(r.restaurant_id, { id: r.id, headline: r.headline, couponCode: r.coupon_code, window: fmtWindow(r.start_minute, r.end_minute) });
  }
  return out;
}
