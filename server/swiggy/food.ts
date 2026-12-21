// Typed wrappers around the Swiggy Food MCP tools MealCompare uses. Read-only tools are called freely;
// cart tools are only used through cartSession() below, which refuses to touch a non-empty Swiggy cart.
import { updateSession } from '../security/session.js';
import type { SessionRow } from '../security/session.js';
import { callTool, hasTool, type Trace } from './mcpClient.js';
import { estimateSaving, parseCouponTerms, normaliseMenuItems, restaurantFromMenuItem, restaurantFromSearch, toNumber, isSwiggyAd, parseOrderTime } from '../compare/engine.js';
import type { Bill, MenuHit, PastOrder, RestaurantInfo, SwiggyAddress } from '../../shared/types.js';

/** Coarse, non-identifying area label: the city/pincode tail of the address line. */
export function areaOf(addressLine: string) {
  const parts = String(addressLine || '').split(',').map((s) => s.trim()).filter(Boolean);
  const tail = parts.filter((p) => !/^india$/i.test(p)).slice(-1)[0] || '';
  return tail.replace(/\s+/g, ' ');
}

export async function getAddresses(s: SessionRow, trace?: Trace): Promise<{ addresses: SwiggyAddress[]; defaultId: string | null }> {
  const d = await callTool(s, 'get_addresses', {}, { trace, label: 'Saved Swiggy addresses' });
  const list = (d?.addresses || []) as any[];
  return {
    addresses: list.map((a) => ({
      id: String(a.id),
      label: String(a.addressTag || a.addressCategory || 'Saved address'),
      tag: a.addressCategory ? String(a.addressCategory) : undefined,
      area: areaOf(a.addressLine),
    })),
    defaultId: d?.resolution?.defaultAddressId ? String(d.resolution.defaultAddressId) : null,
  };
}

export interface MenuSearch { hits: MenuHit[]; restaurants: Map<string, RestaurantInfo>; total: number }

/** search_menu across up to `pages` pages (10 items each), in parallel. */
export async function searchMenu(s: SessionRow, query: string, addressId: string, opts: { vegOnly?: boolean; pages?: number; restaurantId?: string; trace?: Trace } = {}): Promise<MenuSearch> {
  const pages = Math.max(1, Math.min(opts.pages ?? 3, 5));
  const calls = Array.from({ length: pages }, (_, i) =>
    callTool(s, 'search_menu', {
      query, addressId, vegFilter: opts.vegOnly ? 1 : undefined, offset: i ? i * 10 : undefined,
      restaurantIdOfAddedItem: opts.restaurantId,
    }, { trace: opts.trace, stage: 1, label: `Dish search "${query}"${i ? ` (page ${i + 1})` : ''}` }).catch((e) => (i === 0 ? Promise.reject(e) : null)),
  );
  const results = await Promise.all(calls);
  const raw: any[] = [];
  let total = 0;
  for (const r of results) {
    if (!r) continue;
    raw.push(...(r.items || []));
    total = Math.max(total, Number(r.totalItems || 0));
    if (!r.hasMore) break;
  }
  const seen = new Set<string>();
  const unique = raw.filter((it) => {
    const k = `${it.restaurant_id}:${it.menu_item_id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const restaurants = new Map<string, RestaurantInfo>();
  for (const it of unique) if (it.restaurant_id && !restaurants.has(String(it.restaurant_id))) restaurants.set(String(it.restaurant_id), restaurantFromMenuItem(it));
  return { hits: normaliseMenuItems(unique), restaurants, total };
}

export async function searchRestaurants(s: SessionRow, query: string, addressId: string, trace?: Trace) {
  const d = await callTool(s, 'search_restaurants', { query, addressId }, { trace, stage: 1, label: `Restaurant search "${query}"` });
  const list = (d?.restaurants || []) as any[];
  return list.filter((r) => r?.id).map((r) => ({ info: restaurantFromSearch(r), isAd: isSwiggyAd(r.name) }));
}

export function parseBill(d: any, lines: { name: string; quantity: number; total: number }[] = []): Bill | null {
  const cart = d?.data ?? d;
  const p = cart?.pricing;
  if (!p || toNumber(p.to_pay) == null) return null;
  const items = Array.isArray(cart.items) ? cart.items : [];
  return {
    itemTotal: toNumber(p.item_total) ?? 0,
    deliveryCharge: toNumber(p.delivery_charge) ?? 0,
    deliveryStrikeoff: toNumber(p.delivery_charge_strikeoff),
    taxesAndCharges: toNumber(p.taxes_and_charges) ?? 0,
    // Swiggy can report a coupon as "applied" with a zero discount (threshold not met): only show real savings.
    couponCode: (toNumber(cart.offers?.coupon_discount) ?? 0) > 0 ? cart.offers?.coupon_applied || null : null,
    couponDiscount: toNumber(cart.offers?.coupon_discount) ?? 0,
    freeDelivery: !!cart.offers?.free_delivery_applied,
    toPay: toNumber(p.to_pay)!,
    lines: items.length
      ? items.map((i: any) => ({ name: String(i.name), quantity: Number(i.quantity) || 1, total: toNumber(i.final_price ?? i.total ?? i.subtotal) ?? 0 }))
      : lines,
  };
}

export function cartIsEmpty(d: any) {
  const cart = d?.data ?? null;
  if (!cart) return true;
  const n = Number(cart.item_count ?? (Array.isArray(cart.items) ? cart.items.length : 0));
  return !n;
}

export async function getCart(s: SessionRow, addressId: string, trace?: Trace, stage: 1 | 2 | 3 = 2) {
  return callTool(s, 'get_food_cart', { addressId }, { trace, stage, label: 'Check Swiggy cart' });
}

/** Swiggy refused the cart because a dish needs add-on or size choices (errorCodes INVALID_ADDON). */
export class NeedsChoicesError extends Error {
  constructor() { super('This dish needs add-on or size choices on Swiggy, so no exact bill without them.'); }
}

export interface CartLine { menuItemId: string; quantity: number; name: string }

export class CartNotEmptyError extends Error {
  constructor(public readonly restaurantName: string | null) {
    super(`Your Swiggy cart already has items${restaurantName ? ` from ${restaurantName}` : ''}. MealCompare will not change it.`);
  }
}

/**
 * Prices a cart at one restaurant with Swiggy's own bill: update_food_cart -> fetch_food_coupons -> apply best coupon.
 * Caller must hold the cart lock and have verified the cart was empty; the cart is flushed by the caller.
 */
export async function priceAt(s: SessionRow, addressId: string, restaurant: { id: string; name: string }, lines: CartLine[], trace: Trace) {
  const upd = await callTool(s, 'update_food_cart', {
    restaurantId: restaurant.id, restaurantName: restaurant.name, addressId,
    cartItems: lines.map((l) => ({ menu_item_id: l.menuItemId, quantity: l.quantity })),
  }, { trace, stage: 2, label: `Live bill at ${restaurant.name}` });
  if (upd?.data?.modifier_issue) throw new Error(String(upd.data.modifier_issue));
  if (upd?.successful === false) {
    const codes = (upd.errorCodes || []) as string[];
    if (codes.includes('INVALID_ADDON')) throw new NeedsChoicesError();
    throw new Error(String(upd.statusMessage || 'Swiggy could not build this cart.'));
  }
  let bill = parseBill(upd);
  const couponsRaw = await callTool(s, 'fetch_food_coupons', { restaurantId: restaurant.id, addressId }, { trace, stage: 2, label: `Offers at ${restaurant.name}` }).catch(() => null);
  const coupons = ((couponsRaw?.coupon_sections || []) as any[]).flatMap((sec) => (sec?.coupons || []) as any[]).map((c) => ({
    code: c.id ? String(c.id) : null,
    title: String(c.title || c.id || 'Offer'),
    text: [c.subtitle, c.description, c.ribbon_text].filter(Boolean).join(' '),
    applicable: !!c.applicable,
  }));
  if (bill && !bill.couponCode) {
    // Apply only the applicable coupon with the biggest estimated saving (one extra call, not one per coupon).
    let best = bill;
    const itemTotal = bill.itemTotal;
    const ranked = coupons.filter((x) => x.applicable && x.code)
      .map((c) => ({ c, est: estimateSaving(parseCouponTerms(`${c.title} ${c.text}`), itemTotal) ?? 0 }))
      .sort((a, b) => b.est - a.est).map((x) => x.c);
    for (const c of ranked.slice(0, 1)) {
      try {
        const applied = await callTool(s, 'apply_food_coupon', { couponCode: c.code, addressId }, { trace, stage: 2, label: `Apply ${c.code}` });
        const b = parseBill(applied) || parseBill(await getCart(s, addressId, trace));
        if (b && b.toPay < best.toPay && b.couponCode) best = b;
      } catch { /* coupon rejected by Swiggy: keep current bill */ }
    }
    bill = best;
  }
  return { bill, coupons };
}

export async function flushCart(s: SessionRow, trace?: Trace) {
  return callTool(s, 'flush_food_cart', {}, { trace, stage: 3, label: 'Clear temporary cart' });
}

function setPending(s: SessionRow, restaurantId: string | null) {
  if ((s.pending_cart_restaurant ?? null) === restaurantId) return;
  updateSession(s.id, { pending_cart_restaurant: restaurantId });
  s.pending_cart_restaurant = restaurantId;
}

/**
 * Clears the temporary cart, retrying with backoff (e.g. Swiggy rate limits) so a priced cart is never left behind.
 * If it still fails, remembers which restaurant MealCompare put in the cart so the next cart check can clear it.
 */
export async function flushCartSafely(s: SessionRow, trace?: Trace, lastRestaurantId?: string | null, waits = [0, 1500, 4000, 8000]) {
  let last: unknown;
  for (const w of waits) {
    if (w) await new Promise((r) => setTimeout(r, w));
    try { const r = await flushCart(s, trace); setPending(s, null); return r; } catch (e) { last = e; }
  }
  console.error('[mealcompare] could not clear the temporary Swiggy cart:', (last as Error)?.message);
  if (lastRestaurantId) setPending(s, lastRestaurantId);
  return null;
}

/**
 * Reads the cart. If an earlier temporary cart could not be cleared and the cart still holds exactly that
 * restaurant, it is MealCompare's own leftover: clear it. Anything else in the cart is the user's and is never touched.
 */
export async function getCartAfterCleanup(s: SessionRow, addressId: string, trace?: Trace, stage: 1 | 2 | 3 = 2) {
  let cart = await getCart(s, addressId, trace, stage);
  const pending = s.pending_cart_restaurant;
  if (pending) {
    const rid = cart?.data?.restaurant?.id != null ? String(cart.data.restaurant.id) : null;
    if (cartIsEmpty(cart)) setPending(s, null);
    else if (rid === pending) {
      await flushCart(s, trace);
      setPending(s, null);
      cart = await getCart(s, addressId, trace, stage);
    } else setPending(s, null); // the user changed the cart since: it is theirs now
  }
  return cart;
}

/** "Veg Kofta Curry (1),Paneer Tikka Masala (2)" -> [{name, quantity}] */
export function parseOrderedItems(text: string) {
  return String(text || '').split(/,(?![^()]*\))/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = p.match(/^(.*?)\s*\((\d+)\)\s*$/);
    return m ? { name: m[1].trim(), quantity: Number(m[2]) } : { name: p, quantity: 1 };
  });
}

/** Swiggy shows "March 14, 1:19 PM" without a year: resolve to the most recent such date not in the future. */
export function resolveOrderDate(text: string, now = Date.now()): number | null {
  const direct = parseOrderTime(text);
  if (direct && /\d{4}/.test(text)) return direct;
  const y = new Date(now + 330 * 60_000).getUTCFullYear();
  for (const year of [y, y - 1]) {
    const t = Date.parse(`${text.replace(/,\s*(\d{1,2}:\d{2})/, ` ${year} $1`)} GMT+0530`);
    if (!Number.isNaN(t) && t <= now + 60_000) return t;
  }
  return null;
}

export async function getOrders(s: SessionRow, addressId: string, count = 15, trace?: Trace): Promise<PastOrder[]> {
  const d = await callTool(s, 'get_food_orders', { addressId, orderCount: count }, { trace, label: 'Your Swiggy order history' });
  return ((d?.orders || []) as any[]).map((o) => {
    const reorder = (o.actions || []).find((a: any) => a?.reorderMeta?.orderItems?.length)?.reorderMeta?.orderItems as any[] | undefined;
    const items = reorder?.length
      ? reorder.map((i) => ({ menuItemId: i.menu_item_id ? String(i.menu_item_id) : undefined, name: String(i.name || ''), quantity: Number(i.quantity) || 1 }))
      : parseOrderedItems(o.orderedItems);
    const at = resolveOrderDate(String(o.orderedTime || ''));
    return {
      orderId: String(o.orderId),
      restaurantId: String(o.restaurantId),
      restaurantName: String(o.restaurantName),
      total: toNumber(o.orderTotal),
      itemsText: String(o.orderedItems || ''),
      orderedAt: at ? new Date(at).toISOString() : String(o.orderedTime || ''),
      status: String(o.orderStatus || ''),
      items,
    };
  });
}

export async function canPlaceOrders(s: SessionRow) {
  return hasTool(s, 'place_food_order');
}
