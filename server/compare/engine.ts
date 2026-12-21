// Pure comparison logic: no I/O, fully unit-tested. Inputs are parsed Swiggy MCP payloads.
import type {
  Bill, RestaurantInfo, CompareTab, ComparisonOption, FlavourChip, GroupItem, GroupShare, MenuHit, OfferNudge, SaverMode,
} from '../../shared/types.js';

export const SAVER_WEIGHTS: Record<SaverMode, { price: number; quality: number; speed: number }> = {
  super_saver: { price: 0.7, quality: 0.2, speed: 0.1 },
  balanced: { price: 0.4, quality: 0.35, speed: 0.25 },
  convenience: { price: 0.15, quality: 0.25, speed: 0.6 },
};

export function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = v.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (m) return Number(m[0]);
  }
  return null;
}

/** "1.2K+ ratings" / "500+" / "12345" -> approximate count, for ranking only. */
export function ratingCount(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return 0;
  const m = v.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kKlL])?/);
  if (!m) return 0;
  const n = Number(m[1]);
  const mult = m[2]?.toLowerCase() === 'k' ? 1_000 : m[2]?.toLowerCase() === 'l' ? 100_000 : 1;
  return Math.round(n * mult);
}

const AD_SUFFIX = /\s*\(Ad\)\s*$/i;
/** Swiggy marks paid listings by suffixing the restaurant name with "(Ad)". */
export function isSwiggyAd(name: string) { return AD_SUFFIX.test(name || ''); }
export function cleanName(name: string) { return String(name || '').replace(AD_SUFFIX, '').trim(); }

/** Restaurant facts carried on a search_menu item (restaurant_rating, deliveryTimeMinutes, distanceKm…). */
export function restaurantFromMenuItem(it: any): RestaurantInfo {
  return {
    id: String(it.restaurant_id),
    name: cleanName(it.restaurant_name),
    rating: toNumber(it.restaurant_rating),
    totalRatings: it.restaurant_rating_count != null ? String(it.restaurant_rating_count) : null,
    etaMin: toNumber(it.deliveryTimeMinutes),
    etaRange: it.deliveryTimeRange ? String(it.deliveryTimeRange) : null,
    distanceKm: toNumber(it.distanceKm),
    areaName: it.restaurant_area ? String(it.restaurant_area) : null,
    open: true,
    offerText: null,
  };
}

/** Restaurant facts from search_restaurants. */
export function restaurantFromSearch(r: any): RestaurantInfo {
  return {
    id: String(r.id),
    name: cleanName(r.name),
    rating: toNumber(r.avgRating),
    totalRatings: r.totalRatings != null ? String(r.totalRatings) : null,
    etaMin: toNumber(r.deliveryTimeMinutes),
    etaRange: r.deliveryTimeRange ? String(r.deliveryTimeRange) : null,
    distanceKm: toNumber(r.distanceKm),
    areaName: r.areaName ? String(r.areaName) : null,
    open: !r.availabilityStatus || String(r.availabilityStatus).toUpperCase() === 'OPEN',
    offerText: r.offer ? String(r.offer) : r.freeDelivery ? String(r.freeDelivery) : null,
    imageUrl: typeof r.imageUrl === 'string' ? r.imageUrl : undefined,
  };
}

/** Merge two views of the same restaurant, preferring non-null values from `a`. */
export function mergeRestaurant(a: RestaurantInfo, b?: RestaurantInfo): RestaurantInfo {
  if (!b) return a;
  const out = { ...b } as RestaurantInfo;
  for (const [k, v] of Object.entries(a)) if (v !== null && v !== undefined) (out as any)[k] = v;
  out.open = a.open && b.open;
  return out;
}

export function normaliseMenuItems(raw: any[]): MenuHit[] {
  const out: MenuHit[] = [];
  for (const it of raw || []) {
    if (!it?.menu_item_id || !it?.restaurant_id || !it?.name) continue;
    const hasVariants = !!it.hasVariants || (Array.isArray(it.variations) && it.variations.length > 0) || (Array.isArray(it.variantsV2) && it.variantsV2.length > 0);
    const requiredAddons = Array.isArray(it.addons) && it.addons.some((g: any) => (g?.minAddons ?? 0) > 0);
    out.push({
      menuItemId: String(it.menu_item_id),
      name: String(it.name).trim(),
      price: toNumber(it.price),
      isVeg: typeof it.isVeg === 'boolean' ? it.isVeg : null,
      restaurantId: String(it.restaurant_id),
      restaurantName: cleanName(it.restaurant_name || ''),
      imageUrl: typeof it.imageUrl === 'string' ? it.imageUrl : undefined,
      rating: toNumber(it.rating),
      totalRatings: it.totalRatings != null ? String(it.totalRatings) : null,
      isBestseller: !!it.isBestseller,
      needsCustomisation: hasVariants || requiredAddons,
      inStock: it.inStock === undefined ? true : Number(it.inStock) !== 0,
    });
  }
  return out;
}

const STOP = new Set(['and', 'with', 'the', 'of', 'a', 'in', 'combo', 'meal', 'regular', 'medium', 'large', 'small', 'single', 'double', 'pc', 'pcs', 'piece', 'new', 'special', '1', '2', 'x', '&', '+', '-', 'burgers', 'burger', 'veg', 'veggie', 'non', 'nonveg']);

function tokens(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
}

/** Level-2 flavour chips derived from the real Swiggy results (e.g. "paneer", "chicken", "korean"). */
export function extractFlavours(hits: MenuHit[], query: string, max = 8): FlavourChip[] {
  const q = new Set(tokens(query));
  const groups = new Map<string, MenuHit[]>();
  for (const h of hits) {
    for (const t of new Set(tokens(h.name))) {
      if (q.has(t) || /^\d+$/.test(t)) continue;
      const g = groups.get(t) || [];
      g.push(h);
      groups.set(t, g);
    }
  }
  return [...groups.entries()]
    .map(([token, list]) => ({
      token,
      label: token.charAt(0).toUpperCase() + token.slice(1),
      restaurants: new Set(list.map((h) => h.restaurantId)).size,
      list,
    }))
    .filter((g) => g.restaurants >= 2)
    .sort((a, b) => b.restaurants - a.restaurants || a.token.localeCompare(b.token))
    .slice(0, max)
    .map((g) => {
      const prices = g.list.map((h) => h.price).filter((p): p is number => p != null);
      return {
        token: g.token, label: g.label, count: g.restaurants,
        imageUrl: g.list.find((h) => h.imageUrl)?.imageUrl,
        minPrice: prices.length ? Math.min(...prices) : null,
      };
    });
}

export function matchesFlavour(name: string, flavour?: string) {
  if (!flavour) return true;
  return tokens(name).includes(flavour.toLowerCase());
}

/** Picks the best matching item per restaurant (cheapest in-stock match). */
export function bestPerRestaurant(hits: MenuHit[], opts: { flavour?: string; vegOnly?: boolean; avoid?: string[] } = {}) {
  const by = new Map<string, MenuHit>();
  for (const h of hits) {
    if (!h.inStock || h.price == null) continue;
    if (opts.vegOnly && h.isVeg === false) continue;
    if (!matchesFlavour(h.name, opts.flavour)) continue;
    if (opts.avoid?.some((a) => h.name.toLowerCase().includes(a.toLowerCase()))) continue;
    const cur = by.get(h.restaurantId);
    // Prefer items Swiggy can price without customisation, then the cheapest.
    const better = !cur || (Number(h.needsCustomisation) - Number(cur.needsCustomisation) || h.price - (cur.price ?? Infinity)) < 0;
    if (better) by.set(h.restaurantId, h);
  }
  return by;
}

export function popularityScore(rating: number | null | undefined, count: string | number | null | undefined, bestseller = false) {
  if (rating == null) return 0;
  return rating + 0.15 * Math.log10(1 + ratingCount(count)) + (bestseller ? 0.2 : 0);
}

function minMax(values: (number | null)[]) {
  const v = values.filter((x): x is number => x != null);
  return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
}
const norm = (x: number | null, r: { min: number; max: number } | null, invert = false) => {
  if (x == null || !r) return 0.5;
  if (r.max === r.min) return 1;
  const n = (x - r.min) / (r.max - r.min);
  return invert ? 1 - n : n;
};

export function payable(o: Pick<ComparisonOption, 'bill' | 'items'>) {
  if (o.bill) return o.bill.toPay;
  const s = o.items.reduce((a, i) => a + (i.price ?? 0), 0);
  return s || null;
}

/** Stage-2 funnel: choose which outlets get a live Swiggy bill, guaranteeing real candidates for each tab. */
export function selectForPricing<T extends { id: string; price: number | null; popularity: number; eta: number | null }>(rows: T[], n: number, mode: SaverMode): T[] {
  const chosen: T[] = [];
  const add = (r?: T) => { if (r && !chosen.includes(r) && chosen.length < n) chosen.push(r); };
  const byPrice = [...rows].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  const byPop = [...rows].sort((a, b) => b.popularity - a.popularity);
  const byEta = [...rows].sort((a, b) => (a.eta ?? Infinity) - (b.eta ?? Infinity));
  add(byPrice[0]); add(byPop[0]); add(byEta[0]);
  const w = SAVER_WEIGHTS[mode];
  const pr = minMax(rows.map((r) => r.price)), po = minMax(rows.map((r) => r.popularity)), et = minMax(rows.map((r) => r.eta));
  const composite = [...rows].sort((a, b) =>
    (w.price * norm(b.price, pr, true) + w.quality * norm(b.popularity, po) + w.speed * norm(b.eta, et, true)) -
    (w.price * norm(a.price, pr, true) + w.quality * norm(a.popularity, po) + w.speed * norm(a.eta, et, true)));
  for (const r of composite) add(r);
  return chosen;
}

export function scoreAndOrder(options: ComparisonOption[], mode: SaverMode) {
  const pay = options.map(payable);
  const pr = minMax(pay);
  const po = minMax(options.map((o) => popularityScore(o.restaurant.rating, o.restaurant.totalRatings, o.items.some((i) => i.isBestseller))));
  const et = minMax(options.map((o) => o.restaurant.etaMin));
  const w = SAVER_WEIGHTS[mode];
  options.forEach((o, i) => {
    const p = popularityScore(o.restaurant.rating, o.restaurant.totalRatings, o.items.some((x) => x.isBestseller));
    o.scores = {
      lowest: pay[i] ?? Infinity,
      popular: p,
      fastest: o.restaurant.etaMin ?? Infinity,
      nearest: o.restaurant.distanceKm,
    };
    (o as ComparisonOption & { _composite?: number })._composite =
      w.price * norm(pay[i], pr, true) + w.quality * norm(p, po) + w.speed * norm(o.restaurant.etaMin, et, true);
  });
  const complete = (o: ComparisonOption) => o.missing.length === 0;
  const sortBy = (f: (o: ComparisonOption) => number, asc = true) =>
    [...options].sort((a, b) => Number(complete(b)) - Number(complete(a)) || (asc ? f(a) - f(b) : f(b) - f(a)) || (payable(a) ?? 0) - (payable(b) ?? 0)).map((o) => o.restaurant.id);
  const withDistance = options.filter((o) => o.restaurant.distanceKm != null);
  const order: Record<CompareTab, string[]> = {
    lowest: sortBy((o) => payable(o) ?? Infinity),
    popular: sortBy((o) => o.scores.popular, false),
    fastest: sortBy((o) => o.restaurant.etaMin ?? Infinity),
    nearest: withDistance.length >= 2 ? sortBy((o) => o.restaurant.distanceKm ?? Infinity) : [],
  };
  const composite = [...options].sort((a, b) => ((b as any)._composite ?? 0) - ((a as any)._composite ?? 0)).map((o) => o.restaurant.id);
  options.forEach((o) => delete (o as any)._composite);
  return { order, composite, nearestAvailable: withDistance.length >= 2, payRange: pr };
}

export interface CouponTerms { minOrder: number | null; flat: number | null; percent: number | null; cap: number | null }

/** Reads thresholds from Swiggy coupon copy such as "Flat ₹75 off on orders above ₹349" or "20% off up to ₹100". */
export function parseCouponTerms(text: string): CouponTerms {
  const t = text.replace(/,/g, '').replace(/rs\.?\s*/gi, '₹');
  const minM = t.match(/(?:above|over|min(?:imum)?(?:\s*order)?(?:\s*value)?(?:\s*of)?|orders?\s*(?:of|above|over)|on\s*₹?\s*(?=\d+\s*\+))\s*₹?\s*(\d+)/i) || t.match(/₹\s*(\d+)\s*\+/);
  const flatM = t.match(/(?:flat\s*)?₹\s*(\d+)\s*off/i) || t.match(/save\s*₹\s*(\d+)/i);
  const pctM = t.match(/(\d+)\s*%\s*off/i);
  const capM = t.match(/(?:up\s*to|upto|max(?:imum)?)\s*₹\s*(\d+)/i);
  return {
    minOrder: minM ? Number(minM[1]) : null,
    flat: flatM ? Number(flatM[1]) : null,
    percent: pctM ? Number(pctM[1]) : null,
    cap: capM ? Number(capM[1]) : null,
  };
}

export function estimateSaving(terms: CouponTerms, itemTotal: number) {
  if (terms.flat != null) return terms.flat;
  if (terms.percent != null) {
    const s = Math.round((itemTotal * terms.percent) / 100);
    return terms.cap != null ? Math.min(s, terms.cap) : s;
  }
  return null;
}

/** Smart Offer Optimiser: the cheapest top-up that unlocks a real Swiggy coupon not yet applicable. */
export function buildNudge(coupons: { code: string | null; title: string; text: string; applicable: boolean }[], itemTotal: number, maxTopUp = 150): OfferNudge | null {
  let best: OfferNudge | null = null;
  for (const c of coupons) {
    if (c.applicable) continue;
    const terms = parseCouponTerms(`${c.title} ${c.text}`);
    if (terms.minOrder == null || terms.minOrder <= itemTotal) continue;
    const add = Math.ceil(terms.minOrder - itemTotal);
    if (add > maxTopUp) continue;
    const saving = estimateSaving(terms, terms.minOrder);
    if (saving != null && saving <= 0) continue;
    if (!best || add < best.addAmount) best = { couponCode: c.code, title: c.title, addAmount: add, estimatedSaving: saving, source: 'swiggy_coupon' };
  }
  return best;
}

/** Bill split. Fees/taxes/delivery are shared proportionally to item value (or equally); discounts likewise. Sums to toPay exactly. */
export function splitBill(bill: Bill, items: GroupItem[], members: { id: string; name: string }[], mode: 'proportional' | 'equal'): GroupShare[] {
  const itemsBy = new Map<string, number>();
  for (const it of items) itemsBy.set(it.memberId, (itemsBy.get(it.memberId) || 0) + it.unitPrice * it.quantity);
  const active = members.filter((m) => (itemsBy.get(m.id) || 0) > 0);
  if (!active.length) return [];
  const menuSum = [...itemsBy.values()].reduce((a, b) => a + b, 0);
  // Scale menu prices to Swiggy's item_total so the split reconciles with the live bill.
  const scale = menuSum > 0 ? bill.itemTotal / menuSum : 1;
  const fees = bill.toPay - bill.itemTotal + bill.couponDiscount;
  const raw = active.map((m) => {
    const own = (itemsBy.get(m.id) || 0) * scale;
    const w = mode === 'equal' ? 1 / active.length : own / bill.itemTotal;
    return { memberId: m.id, name: m.name, items: own, feesShare: fees * w, discountShare: bill.couponDiscount * w };
  });
  const shares = raw.map((r) => ({ ...r, total: r.items + r.feesShare - r.discountShare }));
  // Round to whole rupees and push the rounding remainder to the largest share.
  const rounded = shares.map((s) => ({ ...s, items: Math.round(s.items), feesShare: Math.round(s.feesShare), discountShare: Math.round(s.discountShare), total: Math.round(s.total) }));
  const diff = Math.round(bill.toPay) - rounded.reduce((a, s) => a + s.total, 0);
  if (diff !== 0) {
    const i = rounded.reduce((bi, s, idx, arr) => (s.total > arr[bi].total ? idx : bi), 0);
    rounded[i].total += diff;
  }
  return rounded;
}

/** Monday 00:00 IST of the week containing `now`, as epoch ms. */
export function istWeekStart(now: number) {
  const IST = 330 * 60_000;
  const d = new Date(now + IST);
  const day = (d.getUTCDay() + 6) % 7; // 0 = Monday
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
  return start - IST;
}

export function istMinuteOfDay(now: number) {
  const d = new Date(now + 330 * 60_000);
  return { minute: d.getUTCHours() * 60 + d.getUTCMinutes(), weekday: d.getUTCDay() };
}

export function inWindow(minute: number, start: number, end: number) {
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function fmtWindow(start: number, end: number) {
  const f = (m: number) => {
    const h = Math.floor(m / 60) % 24, mm = m % 60;
    const ap = h >= 12 ? 'PM' : 'AM';
    return `${((h + 11) % 12) + 1}${mm ? ':' + String(mm).padStart(2, '0') : ''} ${ap}`;
  };
  return `${f(start)}–${f(end)}`;
}

/** Parses Swiggy order timestamps ("2026-12-19 21:04:11", ISO, or epoch). Returns epoch ms or null. */
export function parseOrderTime(v: string): number | null {
  if (!v) return null;
  if (/^\d{10,13}$/.test(v)) return Number(v.length === 10 ? Number(v) * 1000 : v);
  const iso = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? v.replace(' ', 'T') + '+05:30' : v;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}
