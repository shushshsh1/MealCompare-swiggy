// Orchestrates a comparison: Stage 1 (read-only discovery over many outlets) -> Stage 2 (live Swiggy bills for
// the top N only, using a temporary cart that must start empty and is always cleared) -> ranking.
import { EventEmitter } from 'events';
import { config } from '../config.js';
import { estimatePayable, rememberBill } from './feeMemory.js';
import type { SessionRow } from '../security/session.js';
import { rateLimitState, type Trace } from '../swiggy/mcpClient.js';
import { CartNotEmptyError, NeedsChoicesError, cartIsEmpty, flushCartSafely, getCartAfterCleanup, priceAt, searchMenu, searchRestaurants, type CartLine } from '../swiggy/food.js';
import {
  bestPerRestaurant, buildNudge, mergeRestaurant, popularityScore, scoreAndOrder, selectForPricing,
} from './engine.js';
import { activePromotionsFor } from '../features/promotions.js';
import type { CompareRequest, CompareResponse, ComparisonOption, MenuHit, RestaurantInfo } from '../../shared/types.js';

const locks = new Map<string, Promise<unknown>>();
/** One Swiggy cart per account: serialise cart work per session. */
export function withCartLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(sessionId) || Promise.resolve();
  const run = prev.then(fn, fn);
  locks.set(sessionId, run.catch(() => undefined));
  return run;
}

interface Candidate {
  id: string;
  restaurant: RestaurantInfo;
  items: MenuHit[];
  qty: number[];
  missing: string[];
  price: number | null;
  popularity: number;
  eta: number | null;
  isAd: boolean;
}

interface Cached {
  at: number;
  options: ComparisonOption[];
  sponsored: ComparisonOption | null;
  priced: boolean;
  blocked?: string;
  trace: Trace;
  pricing: 'idle' | 'running' | 'done' | 'blocked';
  target: number;
  addressId: string;
  run?: Promise<void>;
  events: EventEmitter;
  /** pricing inputs kept so pricing can start after a fast menu-only answer */
  plan?: { toPrice: Candidate[]; organic: Candidate[]; sponsoredCand: Candidate | null; saverMode: CompareRequest['saverMode'] };
}
const cache = new Map<string, Cached>();
const CACHE_MS = 5 * 60 * 1000;

function cacheKey(s: SessionRow, req: CompareRequest, addressId: string) {
  return JSON.stringify([s.id, addressId, req.query.toLowerCase(), req.flavour || '', (req.items || []).map((i) => [i.name.toLowerCase(), i.quantity]), !!req.vegOnly, req.budget || 0, req.maxEtaMin || 0]);
}

export function clearCompareCache(sessionId: string) {
  for (const k of cache.keys()) if (k.startsWith(`["${sessionId}"`)) cache.delete(k);
}

async function discover(s: SessionRow, req: CompareRequest, addressId: string, trace: Trace): Promise<Candidate[]> {
  const basket = (req.items || []).filter((i) => i.name.trim());
  const dishQueries = basket.length ? basket : [{ name: req.query, quantity: 1 }];
  const [menus, restaurantsRaw] = await Promise.all([
    Promise.all(dishQueries.map((d) => searchMenu(s, d.name, addressId, { vegOnly: req.vegOnly, pages: basket.length > 1 ? 2 : 3, trace }))),
    searchRestaurants(s, dishQueries[0].name, addressId, trace).catch(() => []),
  ]);
  const restInfo = new Map<string, RestaurantInfo>();
  const ads = new Set<string>();
  for (const r of restaurantsRaw) { restInfo.set(r.info.id, r.info); if (r.isAd) ads.add(r.info.id); }
  for (const m of menus) for (const [id, info] of m.restaurants) restInfo.set(id, mergeRestaurant(info, restInfo.get(id)));

  const perDish = menus.map((m, i) => bestPerRestaurant(m.hits, { flavour: i === 0 ? req.flavour : undefined, vegOnly: req.vegOnly }));
  const allIds = new Set(perDish.flatMap((m) => [...m.keys()]));
  const out: Candidate[] = [];
  for (const id of allIds) {
    const info = restInfo.get(id);
    if (!info || !info.open) continue;
    if (info.rating != null && info.rating < config.qualityFloor) continue;
    if (req.maxEtaMin && info.etaMin != null && info.etaMin > req.maxEtaMin) continue;
    const items: MenuHit[] = [];
    const qty: number[] = [];
    const missing: string[] = [];
    let price = 0;
    perDish.forEach((m, i) => {
      const hit = m.get(id);
      if (hit) { items.push({ ...hit }); qty.push(dishQueries[i].quantity); price += (hit.price ?? 0) * dishQueries[i].quantity; }
      else missing.push(dishQueries[i].name);
    });
    // Basket: allow at most one missing item for 3+ item baskets, none for smaller ones.
    if (missing.length > (dishQueries.length >= 3 ? 1 : 0)) continue;
    out.push({
      id, restaurant: info, items, qty, missing, price,
      popularity: popularityScore(info.rating, info.totalRatings, items.some((h) => h.isBestseller)),
      eta: info.etaMin, isAd: ads.has(id),
    });
  }
  return out;
}

function lineItems(c: Candidate): CartLine[] {
  return c.items.map((h, i) => ({ menuItemId: h.menuItemId, name: h.name, quantity: c.qty[i] ?? 1 }));
}

function toOption(c: Candidate): ComparisonOption {
  return {
    restaurant: c.restaurant, items: c.items, missing: c.missing, bill: null, billStatus: 'menu_only',
    nudge: null, promo: null, sponsored: c.isAd, overBudget: false,
    scores: { lowest: c.price ?? Infinity, popular: c.popularity, fastest: c.eta ?? Infinity, nearest: c.restaurant.distanceKm },
  };
}

/** Prices the planned outlets one by one in a temporary empty cart; emits 'update' after each bill. */
async function priceInBackground(s: SessionRow, c: Cached) {
  const { toPrice, organic, sponsoredCand, saverMode } = c.plan!;
  const addressId = c.addressId;
  const trace = c.trace;
  const byId = new Map(c.options.map((o) => [o.restaurant.id, o]));
  c.pricing = 'running';
  c.events.emit('update');
  try {
    await withCartLock(s.id, async () => {
      const cart = await getCartAfterCleanup(s, addressId, trace);
      if (!cartIsEmpty(cart)) {
        c.blocked = new CartNotEmptyError(cart?.data?.restaurant?.name ?? null).message
          + ' Live bills need an empty cart, so these are menu prices (with estimates where Swiggy billed this kitchen recently).';
        c.pricing = 'blocked';
        return;
      }
      let lastRestaurant: string | null = null;
      const promos = activePromotionsFor([...toPrice.map((x) => x.id), ...(sponsoredCand ? [sponsoredCand.id] : [])]);
      try {
        // Outlets whose dish needs add-on choices are skipped and replaced by the next organic outlet (max 3 extra tries).
        const queue = [...toPrice, ...(sponsoredCand ? [sponsoredCand] : [])];
        const reserve = selectForPricing(organic, organic.length, saverMode).filter((x) => !toPrice.includes(x));
        let extra = 0;
        const replace = () => { const r = reserve.shift(); if (r && extra < 3) { extra++; c.target++; queue.splice(queue.length - (sponsoredCand ? 1 : 0), 0, r); } };
        for (let qi = 0; qi < queue.length; qi++) {
          const cand = queue[qi];
          const opt = cand === sponsoredCand ? c.sponsored! : byId.get(cand.id)!;
          if (cand.items.some((h) => h.needsCustomisation)) {
            opt.billStatus = 'menu_only';
            opt.billNote = 'Has size/add-on choices: pick them to see the exact bill.';
            if (cand !== sponsoredCand) replace();
            continue;
          }
          try {
            lastRestaurant = cand.id;
            const { bill, coupons } = await priceAt(s, addressId, { id: cand.id, name: cand.restaurant.name }, lineItems(cand), trace);
            opt.bill = bill;
            opt.estimate = null;
            opt.billStatus = bill ? 'live' : 'error';
            if (!bill) opt.billNote = 'Swiggy did not return a bill for this outlet.';
            if (bill) {
              rememberBill(s.id, addressId, cand.id, bill);
              opt.nudge = buildNudge(coupons, bill.itemTotal);
              const promo = promos.get(cand.id);
              if (promo) {
                const match = coupons.find((cp) => cp.code?.toUpperCase() === promo.couponCode.toUpperCase());
                opt.promo = match ? { ...promo, applicable: !!match.applicable } : null; // never show a code Swiggy doesn't offer now
              }
              c.priced = true;
            }
          } catch (e) {
            if (e instanceof NeedsChoicesError) {
              opt.billStatus = 'menu_only';
              opt.billNote = 'Has add-on or size choices: pick them to see the exact bill.';
              if (cand !== sponsoredCand) replace();
            } else if ((e as { code?: number })?.code === 429) {
              opt.billStatus = 'error';
              opt.billNote = (e as Error).message;
              c.blocked = (e as Error).message;
              break; // stop pricing; the cart is still cleared below
            } else {
              opt.billStatus = 'error';
              opt.billNote = (e as Error).message.slice(0, 140);
            }
          }
          c.events.emit('update');
        }
      } finally {
        await flushCartSafely(s, trace, lastRestaurant);
      }
    });
    if (c.pricing === 'running') c.pricing = 'done';
  } catch (e) {
    c.blocked = (e as Error).message;
    c.pricing = 'blocked';
  } finally {
    c.events.emit('update');
    c.events.emit('done');
  }
}

export interface CompareCtx { weeklyBudgetLeft: number | null }
export interface CompareHandle { snapshot: () => CompareResponse; events: EventEmitter; settled: Promise<void> }

/**
 * Runs (or reuses) discovery, then starts live pricing in the background when allowed.
 * Returns a handle: snapshot() can be read any time; 'update' fires as each bill arrives; settled resolves when done.
 */
export async function startCompare(s: SessionRow, req: CompareRequest, addressId: string, ctx: CompareCtx): Promise<CompareHandle> {
  const key = cacheKey(s, req, addressId);
  let c = cache.get(key);
  if (!c || (Date.now() - c.at > CACHE_MS && c.pricing !== 'running')) {
    const trace: Trace = [];
    const candidates = await discover(s, req, addressId, trace);
    const organic = candidates.filter((x) => !x.isAd);
    const adPool = candidates.filter((x) => x.isAd).sort((a, b) => b.popularity - a.popularity);
    const toPrice = selectForPricing(organic, config.maxPricedOutlets, req.saverMode);
    const sponsoredCand = adPool[0] || null;
    const options = organic.map(toOption);
    const sponsoredOpt = sponsoredCand ? toOption(sponsoredCand) : null;
    for (const o of [...options, ...(sponsoredOpt ? [sponsoredOpt] : [])]) {
      o.estimate = estimatePayable(s.id, addressId, o.restaurant.id, o.items.reduce((a, h) => a + (h.price ?? 0), 0));
    }
    c = {
      at: Date.now(), options, sponsored: sponsoredOpt, priced: false, trace, pricing: 'idle', addressId,
      target: toPrice.length + (sponsoredCand ? 1 : 0), events: new EventEmitter(),
      plan: { toPrice, organic, sponsoredCand, saverMode: req.saverMode },
    };
    c.events.setMaxListeners(50);
    cache.set(key, c);
  }
  const entry = c;
  // A previous attempt was blocked (cart had items, or Swiggy limited us): try again on an explicit new request.
  if (req.priceLive && entry.pricing === 'blocked' && !rateLimitState(s.id).limited) entry.pricing = 'idle';
  if (req.priceLive && entry.pricing === 'idle') {
    if (!s.cart_consent) entry.blocked = 'Allow MealCompare to use your empty Swiggy cart to see final payable bills.';
    else if (entry.target > 0) { entry.blocked = undefined; entry.run = priceInBackground(s, entry); }
  }
  return {
    snapshot: () => buildResponse(s, req, entry, ctx),
    events: entry.events,
    settled: entry.run ?? Promise.resolve(),
  };
}

/** Non-streaming compare: waits for live bills (used by tests, Cheaper Twin and the assistant). */
export async function runCompare(s: SessionRow, req: CompareRequest, addressId: string, ctx: CompareCtx): Promise<CompareResponse> {
  const h = await startCompare(s, req, addressId, ctx);
  await h.settled;
  return h.snapshot();
}

function reasonsFor(o: ComparisonOption, all: ComparisonOption[], picks: Partial<Record<string, string>>): string[] {
  const r: string[] = [];
  const id = o.restaurant.id;
  const live = all.filter((x) => x.bill);
  if (o.bill && picks.lowest === id && live.length > 1) r.push(`Lowest final bill of the ${live.length} kitchens Swiggy billed for this dish`);
  else if (o.bill && live.length > 1) {
    const min = Math.min(...live.map((x) => x.bill!.toPay));
    if (o.bill.toPay > min) r.push(`₹${Math.round(o.bill.toPay - min)} more than the lowest final bill`);
  }
  if (o.restaurant.rating != null) r.push(`Rated ${o.restaurant.rating}★${o.restaurant.totalRatings ? ` by ${o.restaurant.totalRatings} Swiggy users` : ''}`);
  if (picks.fastest === id && o.restaurant.etaRange) r.push(`Fastest delivery estimate here: ${o.restaurant.etaRange.toLowerCase()}`);
  if (o.bill?.freeDelivery) r.push('Free delivery applied by Swiggy');
  if (o.bill?.couponCode) r.push(`Coupon ${o.bill.couponCode} saves ₹${Math.round(o.bill.couponDiscount)}`);
  if (o.items.some((i) => i.isBestseller)) r.push('Marked bestseller on Swiggy');
  if (!o.bill) r.push(o.estimate ? 'Final bill estimated, not cart-verified' : 'Menu price only: Swiggy has not billed this kitchen in this search');
  return r.slice(0, 4);
}

function buildResponse(s: SessionRow, req: CompareRequest, c: Cached, ctx: CompareCtx): CompareResponse {
  // Re-rank on every read so Saver Mode changes are instant and free.
  const options = c.options.map((o) => ({ ...o, overBudget: false }));
  const ranked = scoreAndOrder(options, req.saverMode);
  const known = (o: ComparisonOption) => o.bill?.toPay ?? o.estimate?.toPay ?? null;
  const budget = Math.min(...[req.budget, ctx.weeklyBudgetLeft].filter((x): x is number => typeof x === 'number'));
  if (Number.isFinite(budget)) for (const o of options) { const p = known(o) ?? o.items.reduce((a, h) => a + (h.price ?? 0), 0); o.overBudget = p > budget; }
  const byId = new Map(options.map((o) => [o.restaurant.id, o]));
  // "Lowest Payable" never ranks a menu price above a real bill: cart-verified first, then estimates, then menu prices.
  const tier = (o: ComparisonOption) => (o.bill ? 0 : o.estimate ? 1 : 2);
  ranked.order.lowest = [...ranked.order.lowest].sort((a, b) => {
    const A = byId.get(a)!, B = byId.get(b)!;
    return Number(B.missing.length === 0) - Number(A.missing.length === 0) || tier(A) - tier(B) || ((known(A) ?? A.scores.lowest) - (known(B) ?? B.scores.lowest));
  });
  const pos = new Map(ranked.composite.map((id, i) => [id, i]));
  options.sort((a, b) => Number(b.billStatus === 'live') - Number(a.billStatus === 'live') || (pos.get(a.restaurant.id)! - pos.get(b.restaurant.id)!));
  const live = options.filter((o) => o.billStatus === 'live');
  const pool = live.length ? live : options;
  const firstIn = (ids: string[]) => ids.find((id) => pool.some((o) => o.restaurant.id === id && o.missing.length === 0)) ?? ids.find((id) => pool.some((o) => o.restaurant.id === id));
  const pays = live.map((o) => o.bill!.toPay);
  const picks = {
    lowest: firstIn(ranked.order.lowest),
    popular: firstIn(ranked.order.popular),
    fastest: firstIn(ranked.order.fastest),
    ...(ranked.nearestAvailable ? { nearest: firstIn(ranked.order.nearest) } : {}),
  };
  for (const o of options) o.reasons = reasonsFor(o, options, picks);
  const sponsored = c.sponsored ? { ...c.sponsored, reasons: ['Paid placement marked as an ad by Swiggy; shown separately and never ranked'] } : null;
  return {
    query: req.query,
    mode: req.items?.length ? 'basket' : 'dish',
    saverMode: req.saverMode,
    options,
    sponsored,
    picks,
    order: ranked.order,
    nearestAvailable: ranked.nearestAvailable,
    priced: c.priced,
    pricingStatus: c.pricing === 'idle' && c.blocked ? 'blocked' : c.pricing,
    pricedCount: [...c.options, ...(c.sponsored ? [c.sponsored] : [])].filter((o) => o.billStatus !== 'menu_only' || o.billNote).length,
    pricingTarget: c.target,
    pricingBlockedReason: c.blocked,
    spread: pays.length >= 2 ? { min: Math.min(...pays), max: Math.max(...pays) } : null,
    weeklyBudgetLeft: ctx.weeklyBudgetLeft,
    trace: c.trace,
    generatedAt: c.at,
  };
}
