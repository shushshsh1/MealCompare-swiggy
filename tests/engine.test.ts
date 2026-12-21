import { describe, expect, it } from 'vitest';
import {
  bestPerRestaurant, buildNudge, cleanName, extractFlavours, inWindow, isSwiggyAd, istWeekStart, normaliseMenuItems,
  parseCouponTerms, popularityScore, ratingCount, scoreAndOrder, selectForPricing, splitBill,
} from '../server/compare/engine';
import { parseOrderedItems, resolveOrderDate, areaOf, parseBill, cartIsEmpty } from '../server/swiggy/food';
import type { Bill, ComparisonOption, GroupItem, MenuHit, RestaurantInfo } from '../shared/types';

const rest = (id: string, p: Partial<RestaurantInfo> = {}): RestaurantInfo => ({ id, name: `R${id}`, rating: 4.2, totalRatings: '1K+', etaMin: 30, etaRange: '25-30 MINS', distanceKm: 2, areaName: null, open: true, offerText: null, ...p });
const hit = (rid: string, price: number, p: Partial<MenuHit> = {}): MenuHit => ({ menuItemId: `${rid}-${price}`, name: 'Veg Burger', price, isVeg: true, restaurantId: rid, restaurantName: `R${rid}`, rating: 4, needsCustomisation: false, inStock: true, ...p });
const bill = (p: Partial<Bill>): Bill => ({ itemTotal: 200, deliveryCharge: 30, deliveryStrikeoff: null, taxesAndCharges: 20, couponCode: null, couponDiscount: 0, freeDelivery: false, toPay: 250, lines: [], ...p });
const opt = (r: RestaurantInfo, b: Bill | null, items = [hit(r.id, 100)]): ComparisonOption => ({ restaurant: r, items, missing: [], bill: b, billStatus: b ? 'live' : 'menu_only', nudge: null, promo: null, sponsored: false, overBudget: false, scores: { lowest: 0, popular: 0, fastest: 0, nearest: null } });

describe('Swiggy payload parsing', () => {
  it('normalises search_menu items using the documented fields', () => {
    const [h] = normaliseMenuItems([{ name: 'Aloo Tikki Burger', price: 69, isVeg: true, menu_item_id: '1', inStock: 1, restaurant_id: '9', restaurant_name: 'Burger City Yes (Ad)', rating: '4.2', hasAddons: true }]);
    expect(h).toMatchObject({ menuItemId: '1', price: 69, restaurantName: 'Burger City Yes', rating: 4.2, needsCustomisation: false, inStock: true });
  });
  it('marks items with variants or mandatory add-ons as needing customisation and skips items without ids', () => {
    const r = normaliseMenuItems([
      { name: 'Pizza', price: 199, menu_item_id: '2', restaurant_id: '9', variantsV2: [{ groupId: 'g', name: 'Size', variations: [] }] },
      { name: 'Wrap', price: 99, menu_item_id: '3', restaurant_id: '9', addons: [{ groupId: 'a', groupName: 'Dip', minAddons: 1, choices: [] }] },
      { name: 'No id', price: 10, restaurant_id: '9' },
    ]);
    expect(r.map((x) => x.needsCustomisation)).toEqual([true, true]);
  });
  it('detects Swiggy ad labels', () => {
    expect(isSwiggyAd('Burger.in (Ad)')).toBe(true);
    expect(isSwiggyAd('Burger King')).toBe(false);
    expect(cleanName('Burgrill (Ad)')).toBe('Burgrill');
  });
  it('reads rating counts like "34K+"', () => {
    expect(ratingCount('34K+')).toBe(34000);
    expect(ratingCount('729')).toBe(729);
    expect(ratingCount(undefined)).toBe(0);
  });
  it('parses Swiggy cart pricing into a bill and detects empty carts', () => {
    const b = parseBill({ data: { pricing: { item_total: 120, delivery_charge: 0, delivery_charge_strikeoff: 35, taxes_and_charges: 14.5, to_pay: 104.5 }, offers: { coupon_applied: 'TRYNEW', coupon_discount: 30, free_delivery_applied: true }, items: [{ name: 'Burger', quantity: 2, final_price: 120 }] } })!;
    expect(b).toMatchObject({ itemTotal: 120, deliveryCharge: 0, deliveryStrikeoff: 35, couponCode: 'TRYNEW', couponDiscount: 30, toPay: 104.5 });
    expect(b.lines).toEqual([{ name: 'Burger', quantity: 2, total: 120 }]);
    // Live Swiggy can name a coupon as applied with zero discount: that must not show as a saving.
    expect(parseBill({ data: { pricing: { item_total: 129, to_pay: 167 }, offers: { coupon_applied: 'FLAT1000', coupon_discount: 0 } } })!.couponCode).toBeNull();
    expect(parseBill({ data: null })).toBeNull();
    expect(cartIsEmpty({ statusCode: 0, data: null })).toBe(true);
    expect(cartIsEmpty({ data: { item_count: 2 } })).toBe(false);
  });
  it('parses order history text and Swiggy dates without a year', () => {
    expect(parseOrderedItems('Veg Kofta Curry (1),Paneer Tikka Masala (2)')).toEqual([{ name: 'Veg Kofta Curry', quantity: 1 }, { name: 'Paneer Tikka Masala', quantity: 2 }]);
    const now = Date.parse('2026-12-21T12:00:00Z');
    expect(new Date(resolveOrderDate('March 14, 1:19 PM', now)!).toISOString()).toBe('2026-03-14T07:49:00.000Z');
    // A date later in the year than "now" belongs to last year.
    expect(new Date(resolveOrderDate('December 25, 8:00 PM', now)!).getUTCFullYear()).toBe(2025);
  });
  it('keeps only the coarse city/pincode part of an address', () => {
    expect(areaOf('Flat 12, Some Road, Hauz Khas, New Delhi, Delhi 110016, India')).toBe('Delhi 110016');
  });
});

describe('dish-first discovery', () => {
  it('builds level-2 flavour chips only from tokens seen at 2+ restaurants', () => {
    const hits = [hit('1', 60, { name: 'Aloo Tikki Burger' }), hit('2', 59, { name: 'Chotu Aloo Burger' }), hit('3', 150, { name: 'Paneer Burger' })];
    const chips = extractFlavours(hits, 'burger');
    expect(chips.map((c) => c.token)).toEqual(['aloo']);
    expect(chips[0]).toMatchObject({ count: 2, minPrice: 59 });
  });
  it('picks one item per restaurant, preferring items Swiggy can price without customisation', () => {
    const m = bestPerRestaurant([hit('1', 50, { needsCustomisation: true }), hit('1', 80), hit('2', 70, { inStock: false }), hit('3', 90, { isVeg: false })], { vegOnly: true });
    expect(m.get('1')!.price).toBe(80);
    expect(m.has('2')).toBe(false);
    expect(m.has('3')).toBe(false);
  });
});

describe('ranking', () => {
  it('orders tabs by final payable, popularity and ETA, with nearest only when distances exist', () => {
    const a = opt(rest('a', { rating: 4.6, totalRatings: '20K+', etaMin: 40, distanceKm: 5 }), bill({ toPay: 260 }));
    const b = opt(rest('b', { rating: 4.0, etaMin: 20, distanceKm: 1 }), bill({ toPay: 210 }));
    const c = opt(rest('c', { rating: 4.3, etaMin: 30, distanceKm: 3 }), bill({ toPay: 230 }));
    const r = scoreAndOrder([a, b, c], 'balanced');
    expect(r.order.lowest).toEqual(['b', 'c', 'a']);
    expect(r.order.popular[0]).toBe('a');
    expect(r.order.fastest[0]).toBe('b');
    expect(r.order.nearest).toEqual(['b', 'c', 'a']);
    expect(r.nearestAvailable).toBe(true);
    const noDist = scoreAndOrder([opt(rest('x', { distanceKm: null }), null)], 'balanced');
    expect(noDist.nearestAvailable).toBe(false);
  });
  it('Saver Mode changes the composite order', () => {
    const cheapSlow = opt(rest('cheap', { etaMin: 50, rating: 4.0 }), bill({ toPay: 150 }));
    const dearFast = opt(rest('fast', { etaMin: 15, rating: 4.0 }), bill({ toPay: 300 }));
    expect(scoreAndOrder([cheapSlow, dearFast], 'super_saver').composite[0]).toBe('cheap');
    expect(scoreAndOrder([cheapSlow, dearFast], 'convenience').composite[0]).toBe('fast');
  });
  it('popularity rewards volume of ratings', () => {
    expect(popularityScore(4.3, '34K+')).toBeGreaterThan(popularityScore(4.3, '50'));
  });
  it('stage-2 funnel guarantees the cheapest, most popular and fastest are priced', () => {
    const rows = [
      { id: 'p', price: 50, popularity: 3, eta: 40 }, { id: 'q', price: 90, popularity: 5, eta: 40 },
      { id: 'f', price: 90, popularity: 3, eta: 10 }, { id: 'x', price: 95, popularity: 3, eta: 40 },
    ];
    expect(selectForPricing(rows, 3, 'balanced').map((r) => r.id).sort()).toEqual(['f', 'p', 'q']);
  });
});

describe('Smart Offer Optimiser', () => {
  it('reads thresholds and discounts from Swiggy coupon text', () => {
    expect(parseCouponTerms('Flat ₹75 off on orders above ₹349')).toEqual({ minOrder: 349, flat: 75, percent: null, cap: null });
    expect(parseCouponTerms('20% OFF UPTO ₹100 | Above ₹299')).toMatchObject({ percent: 20, cap: 100, minOrder: 299 });
  });
  it('suggests the smallest top-up that unlocks a not-yet-applicable coupon', () => {
    const n = buildNudge([
      { code: 'BIG', title: 'Flat ₹150 off', text: 'on orders above ₹499', applicable: false },
      { code: 'SMALL', title: 'Flat ₹50 off', text: 'on orders above ₹249', applicable: false },
      { code: 'NOW', title: 'Flat ₹20 off', text: 'above ₹99', applicable: true },
    ], 199);
    expect(n).toMatchObject({ couponCode: 'SMALL', addAmount: 50, estimatedSaving: 50 });
  });
  it('does not nudge when the gap is too big or no threshold is stated', () => {
    expect(buildNudge([{ code: 'X', title: 'Flat ₹200 off', text: 'above ₹999', applicable: false }], 199)).toBeNull();
    expect(buildNudge([{ code: 'Y', title: 'Free dessert', text: 'today only', applicable: false }], 199)).toBeNull();
  });
});

describe('group bill split', () => {
  const members = [{ id: 'm1', name: 'A' }, { id: 'm2', name: 'B' }, { id: 'm3', name: 'C' }];
  const items: GroupItem[] = [
    { id: '1', memberId: 'm1', menuItemId: 'x', name: 'Burger', unitPrice: 100, quantity: 1 },
    { id: '2', memberId: 'm2', menuItemId: 'y', name: 'Pizza', unitPrice: 300, quantity: 1 },
  ];
  it('splits proportionally and always sums to Swiggy’s to_pay', () => {
    const b = bill({ itemTotal: 400, deliveryCharge: 40, taxesAndCharges: 33, couponDiscount: 60, couponCode: 'C', toPay: 413 });
    const s = splitBill(b, items, members, 'proportional');
    expect(s).toHaveLength(2); // members without items owe nothing
    expect(s.reduce((a, x) => a + x.total, 0)).toBe(413);
    expect(s.find((x) => x.memberId === 'm2')!.total).toBeGreaterThan(s.find((x) => x.memberId === 'm1')!.total * 2);
  });
  it('equal mode shares fees equally', () => {
    const b = bill({ itemTotal: 400, deliveryCharge: 40, taxesAndCharges: 20, toPay: 460 });
    const s = splitBill(b, items, members, 'equal');
    expect(s.map((x) => x.feesShare)).toEqual([30, 30]);
    expect(s.reduce((a, x) => a + x.total, 0)).toBe(460);
  });
});

describe('time helpers (IST)', () => {
  it('week starts Monday 00:00 IST', () => {
    expect(new Date(istWeekStart(Date.parse('2026-12-21T17:00:00Z'))).toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });
  it('handles windows that cross midnight', () => {
    expect(inWindow(23 * 60 + 30, 22 * 60, 2 * 60)).toBe(true);
    expect(inWindow(12 * 60, 22 * 60, 2 * 60)).toBe(false);
  });
});
