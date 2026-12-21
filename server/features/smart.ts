// Smart discovery built only on Swiggy data: "similar but cheaper", "best meal for my budget" and a one-off live quote.
import type { SessionRow } from '../security/session.js';
import type { Trace } from '../swiggy/mcpClient.js';
import { cartIsEmpty, flushCartSafely, getCartAfterCleanup, priceAt, searchMenu, CartNotEmptyError, NeedsChoicesError } from '../swiggy/food.js';
import { withCartLock } from '../compare/service.js';
import { estimatePayable, rememberBill } from '../compare/feeMemory.js';
import { popularityScore } from '../compare/engine.js';
import type { BudgetMealResult, MealPlan, MenuHit, QuoteResult, RestaurantInfo, SimilarOption, SimilarResult } from '../../shared/types.js';

const STOP = new Set(['with', 'and', 'the', 'of', 'in', 'a', 'an', 'combo', 'regular', 'small', 'medium', 'large', 'full', 'half', 'qtr', 'quarter', 'pc', 'pcs', 'piece', 'pieces', 'new', 'special', 'classic', 'mini', 'jumbo', 'single', 'double', 'serves', 'serve', 'plate', 'portion', 'veg', 'non']);
export function words(name: string) {
  return [...new Set(String(name).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).map((w) => w.replace(/s$/, '')).filter((w) => w.length > 2 && !STOP.has(w)))];
}
export function similarity(a: string[], b: string[]) {
  const A = new Set(a), B = new Set(b);
  const inter = [...A].filter((x) => B.has(x));
  const union = new Set([...A, ...B]);
  return { score: union.size ? inter.length / union.size : 0, shared: inter, differs: [...B].filter((x) => !A.has(x)) };
}
const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

export async function similarButCheaper(
  s: SessionRow, addressId: string,
  ref: { name: string; price?: number | null; isVeg?: boolean | null; menuItemId?: string; vegOnly?: boolean },
): Promise<SimilarResult> {
  const trace: Trace = [];
  const refWords = words(ref.name);
  const query = refWords.slice(0, 3).join(' ') || ref.name;
  const vegOnly = ref.vegOnly || ref.isVeg === true;
  const queries = [query];
  // Also search the dish type (last word, e.g. "tikka" in "paneer tikka") to find look-alikes with other bases.
  if (refWords.length > 1) queries.push(refWords[refWords.length - 1]);
  const results = await Promise.all(queries.map((q, i) => searchMenu(s, q, addressId, { vegOnly, pages: i ? 1 : 2, trace }).catch((e) => (i ? null : Promise.reject(e)))));
  const restaurants = new Map<string, RestaurantInfo>();
  const hits = new Map<string, MenuHit>();
  for (const r of results) if (r) { r.restaurants.forEach((v, k) => restaurants.set(k, v)); for (const h of r.hits) if (h.inStock && h.price != null) hits.set(h.menuItemId, h); }

  let refPrice = ref.price ?? null;
  let basis = refPrice != null ? `${ref.name} at ₹${refPrice} (menu price)` : '';
  if (refPrice == null) {
    const exact = [...hits.values()].filter((h) => refWords.every((w) => words(h.name).includes(w))).map((h) => h.price!);
    refPrice = median(exact);
    basis = refPrice != null ? `Typical menu price of ${ref.name} near you: ₹${refPrice} (median of ${exact.length} Swiggy listings)` : '';
  }
  const options: SimilarOption[] = [];
  for (const h of hits.values()) {
    if (h.menuItemId === ref.menuItemId) continue;
    if (vegOnly && h.isVeg === false) continue;
    const sim = similarity(refWords, words(h.name));
    if (!sim.shared.length || sim.score < 0.25) continue;
    if (refPrice != null && h.price! >= refPrice) continue;
    const r = restaurants.get(h.restaurantId) || null;
    if (r?.rating != null && r.rating < 3.8) continue;
    options.push({
      hit: h, restaurant: r, similarity: Math.round(sim.score * 100) / 100, shared: sim.shared, differs: sim.differs.slice(0, 4),
      saving: refPrice != null ? Math.round(refPrice - h.price!) : null,
      estimate: estimatePayable(s.id, addressId, h.restaurantId, h.price!),
    });
  }
  options.sort((a, b) => b.similarity - a.similarity || (b.saving ?? 0) - (a.saving ?? 0));
  return {
    reference: { name: ref.name, price: refPrice, basis: basis || `No Swiggy listing priced ${ref.name} near you, so savings can't be shown` },
    options: options.slice(0, 8),
    note: options.length ? null : `Nothing similar and cheaper than ${ref.name} came up near you right now.`,
    trace,
  };
}

const FILLING = /\b(thali|meal|combo|biryani|rice|pulao|khichdi|rajma|chole|bowl|platter|roll|wrap|paratha|noodle|fried rice|dal|curry)\b/i;
const HEADROOM = 0.75;

export async function bestMealForBudget(
  s: SessionRow, addressId: string,
  req: { budget: number; people: number; query: string; vegOnly?: boolean },
): Promise<BudgetMealResult> {
  const trace: Trace = [];
  const people = Math.max(1, Math.min(6, req.people || 1));
  const m = await searchMenu(s, req.query, addressId, { vegOnly: req.vegOnly, pages: 3, trace });
  const byRest = new Map<string, MenuHit[]>();
  for (const h of m.hits) if (h.inStock && h.price != null && !h.needsCustomisation) byRest.set(h.restaurantId, [...(byRest.get(h.restaurantId) || []), h]);
  const plans: MealPlan[] = [];
  for (const [rid, hs] of byRest) {
    const r = m.restaurants.get(rid);
    if (!r || !r.open || (r.rating != null && r.rating < 3.8)) continue;
    // Prefer filling dishes; one each per person. If a second dish fits, add it (e.g. a side) for variety.
    const sorted = [...hs].sort((a, b) => Number(FILLING.test(b.name)) - Number(FILLING.test(a.name)) || b.price! - a.price!);
    for (const main of sorted) {
      const lines = [{ hit: main, quantity: people }];
      let menuTotal = main.price! * people;
      const est0 = estimatePayable(s.id, addressId, rid, menuTotal);
      const cap = est0 ? req.budget : req.budget * HEADROOM;
      if ((est0?.toPay ?? menuTotal) > (est0 ? req.budget : cap)) continue;
      const side = hs.find((h) => h !== main && h.price! * 1 + menuTotal <= cap && (estimatePayable(s.id, addressId, rid, menuTotal + h.price!)?.toPay ?? 0) <= req.budget);
      if (side && people > 1) { lines.push({ hit: side, quantity: 1 }); menuTotal += side.price!; }
      const estimate = estimatePayable(s.id, addressId, rid, menuTotal);
      const reasons = [
        FILLING.test(main.name) ? `"${main.name}" is a full-meal dish` : `"${main.name}" fits the budget`,
        people > 1 || side ? `${people > 1 ? `${people} × ` : ''}₹${main.price}${side ? ` + ${side.name} ₹${side.price}` : ''} = ₹${menuTotal} on the menu` : '',
        r.rating != null ? `Rated ${r.rating}★${r.totalRatings ? ` (${r.totalRatings})` : ''}` : '',
        r.etaRange ? `Delivery ${r.etaRange.toLowerCase()}` : '',
      ].filter(Boolean);
      plans.push({ restaurant: r, lines, menuTotal, estimate, reasons });
      break; // one plan per restaurant
    }
  }
  const score = (p: MealPlan) => (FILLING.test(p.lines[0].hit.name) ? 1 : 0) + popularityScore(p.restaurant.rating, p.restaurant.totalRatings) / 5 + Math.min(1, p.menuTotal / (req.budget * HEADROOM)) * 0.5;
  plans.sort((a, b) => score(b) - score(a));
  return {
    budget: req.budget, people, query: req.query, plans: plans.slice(0, 6),
    headroomNote: `Until Swiggy bills a kitchen, we keep the menu total under ${Math.round(HEADROOM * 100)}% of ₹${req.budget} to leave room for delivery, taxes and charges. Tap "Get exact bill" for Swiggy's final amount.`,
    trace,
  };
}

/** One live Swiggy bill for a specific set of items, in a temporary empty cart that is always cleared. */
export async function quote(s: SessionRow, addressId: string, restaurant: { id: string; name: string }, lines: { menuItemId: string; name: string; quantity: number }[]): Promise<QuoteResult> {
  const trace: Trace = [];
  return withCartLock(s.id, async () => {
    const cart = await getCartAfterCleanup(s, addressId, trace);
    if (!cartIsEmpty(cart)) throw new CartNotEmptyError(cart?.data?.restaurant?.name ?? null);
    try {
      const { bill } = await priceAt(s, addressId, restaurant, lines, trace);
      if (bill) rememberBill(s.id, addressId, restaurant.id, bill);
      return { bill, note: bill ? null : 'Swiggy did not return a bill for these items.', trace };
    } catch (e) {
      if (e instanceof NeedsChoicesError) return { bill: null, note: 'This dish needs size or add-on choices before Swiggy will bill it.', trace };
      throw e;
    } finally {
      await flushCartSafely(s, trace, restaurant.id);
    }
  });
}
