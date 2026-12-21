// First-party analytics events. Only coarse data is stored: no names, phone numbers or street addresses.
import { getDb } from '../db/index.js';
import type { SessionRow } from '../security/session.js';

export type EventType =
  | 'search' | 'compare' | 'compare_priced' | 'tab_view' | 'option_open' | 'nudge_shown' | 'nudge_accepted'
  | 'sponsored_impression' | 'sponsored_click' | 'promo_impression' | 'handoff' | 'saver_mode' | 'cheaper_twin'
  | 'group_created' | 'group_priced' | 'chat'
  | 'cart_add' | 'cart_quantity' | 'cart_remove' | 'cart_clear' | 'checkout_intent' | 'similar' | 'budget_meal' | 'favourite';

export function track(s: SessionRow | null, type: EventType, data: { query?: string; area?: string; payload?: unknown } = {}) {
  try {
    getDb().prepare('INSERT INTO events (ts, user_key, session_id, type, query, area, payload) VALUES (?,?,?,?,?,?,?)')
      .run(Date.now(), s?.user_key ?? null, s?.id ?? null, type, data.query?.toLowerCase().slice(0, 80) ?? null, data.area ?? null, data.payload === undefined ? null : JSON.stringify(data.payload).slice(0, 2000));
  } catch { /* analytics must never break the product */ }
}
