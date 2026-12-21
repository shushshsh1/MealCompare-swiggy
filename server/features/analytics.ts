// Business measurement and Campus Trends, computed only from MealCompare's own recorded usage.
import { getDb } from '../db/index.js';
import type { AnalyticsSummary, TrendsResponse } from '../../shared/types.js';

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export function analyticsSummary(days = 30, now = Date.now()): AnalyticsSummary {
  const since = now - days * 86_400_000;
  const db = getDb();
  const count = (type: string) => (db.prepare('SELECT COUNT(*) n FROM events WHERE type = ? AND ts >= ?').get(type, since) as { n: number }).n;
  const payloads = (type: string) => (db.prepare('SELECT payload FROM events WHERE type = ? AND ts >= ?').all(type, since) as { payload: string | null }[])
    .map((r) => { try { return r.payload ? JSON.parse(r.payload) : null; } catch { return null; } }).filter(Boolean);
  const priced = payloads('compare_priced') as { min: number; max: number; chosen?: number }[];
  const tabs: Record<string, number> = {};
  for (const p of payloads('tab_view') as { tab: string }[]) tabs[p.tab] = (tabs[p.tab] || 0) + 1;
  const modes: Record<string, number> = {};
  for (const p of payloads('compare') as { saverMode: string }[]) modes[p.saverMode] = (modes[p.saverMode] || 0) + 1;
  const searches = count('search'), comparisons = count('compare'), handoffs = count('handoff');
  const spreads = priced.filter((p) => p.max >= p.min).map((p) => p.max - p.min);
  return {
    windowDays: days,
    searches, comparisons, livePricedComparisons: priced.length, handoffs,
    searchToCompare: pct(comparisons, searches),
    compareToHandoff: pct(handoffs, comparisons),
    avgSpread: spreads.length ? Math.round(spreads.reduce((a, b) => a + b, 0) / spreads.length) : null,
    avgSavedVsMax: (() => {
      const h = payloads('handoff') as { toPay?: number; max?: number }[];
      const v = h.filter((x) => x.toPay != null && x.max != null).map((x) => x.max! - x.toPay!);
      return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
    })(),
    nudgesShown: count('nudge_shown'), nudgesAccepted: count('nudge_accepted'),
    sponsoredImpressions: count('sponsored_impression'), sponsoredClicks: count('sponsored_click'),
    promoImpressions: count('promo_impression'),
    tabUsage: tabs, saverModeUsage: modes,
    activeUsers: (db.prepare('SELECT COUNT(DISTINCT user_key) n FROM events WHERE ts >= ? AND user_key IS NOT NULL').get(since) as { n: number }).n,
  };
}

const BUCKETS = [
  { label: 'Breakfast (6–11 AM)', from: 6, to: 11 },
  { label: 'Lunch (11 AM–3 PM)', from: 11, to: 15 },
  { label: 'Evening (3–7 PM)', from: 15, to: 19 },
  { label: 'Dinner (7–11 PM)', from: 19, to: 23 },
  { label: 'Late night (11 PM–6 AM)', from: 23, to: 30 },
];

/** Most-searched dishes per time of day near an area, shown only when enough distinct users contributed. */
export function campusTrends(area: string | null, minUsers: number, days = 14, now = Date.now()): TrendsResponse {
  const since = now - days * 86_400_000;
  const rows = getDb().prepare(`SELECT ts, query, user_key FROM events WHERE type = 'search' AND ts >= ? AND query IS NOT NULL AND user_key IS NOT NULL ${area ? 'AND area = ?' : ''}`)
    .all(...(area ? [since, area] : [since])) as { ts: number; query: string; user_key: string }[];
  const agg = new Map<string, Map<string, Set<string> & { n?: number }>>();
  const counts = new Map<string, number>();
  for (const r of rows) {
    let h = new Date(r.ts + 330 * 60_000).getUTCHours();
    if (h < 6) h += 24;
    const b = BUCKETS.find((x) => h >= x.from && h < x.to);
    if (!b) continue;
    const m = agg.get(b.label) || new Map();
    const users = m.get(r.query) || new Set<string>();
    users.add(r.user_key);
    m.set(r.query, users);
    agg.set(b.label, m);
    counts.set(`${b.label}|${r.query}`, (counts.get(`${b.label}|${r.query}`) || 0) + 1);
  }
  const buckets = [];
  for (const b of BUCKETS) {
    const m = agg.get(b.label);
    if (!m) continue;
    const top = [...m.entries()].filter(([, u]) => u.size >= minUsers).sort((a, z) => z[1].size - a[1].size)[0];
    if (top) buckets.push({ label: b.label, dish: top[0], users: top[1].size, searches: counts.get(`${b.label}|${top[0]}`) || 0 });
  }
  return {
    available: buckets.length > 0, buckets, minUsers,
    note: buckets.length
      ? `From MealCompare searches near ${area || 'you'} in the last ${days} days. A dish is shown only after ${minUsers}+ different students searched it.`
      : `Not enough students have used MealCompare near ${area || 'you'} yet. Trends appear once ${minUsers}+ different students search the same dish.`,
  };
}
