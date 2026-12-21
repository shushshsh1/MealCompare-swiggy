// Remembers the delivery fee and taxes/charges Swiggy actually billed at a kitchen (per session, per address),
// so options that were not priced live can show an *estimated* payable, clearly labelled, instead of a bare menu
// price. Nothing here is invented: every estimate is derived from a real Swiggy bill seen in the last 30 minutes.
import type { Bill } from '../../shared/types.js';

interface Seen { delivery: number; taxRatio: number; fixedCharges: number; at: number }
const memory = new Map<string, Seen>();
const TTL_MS = 30 * 60_000;
const key = (sessionId: string, addressId: string, restaurantId: string) => `${sessionId}|${addressId}|${restaurantId}`;

export function rememberBill(sessionId: string, addressId: string, restaurantId: string, bill: Bill) {
  if (!bill || !(bill.itemTotal > 0)) return;
  memory.set(key(sessionId, addressId, restaurantId), {
    delivery: bill.deliveryCharge,
    // Swiggy reports taxes, platform fee and packaging as one number; scale it with the item total.
    taxRatio: bill.taxesAndCharges / bill.itemTotal,
    fixedCharges: 0,
    at: Date.now(),
  });
}

export function estimatePayable(sessionId: string, addressId: string, restaurantId: string, itemTotal: number) {
  const s = memory.get(key(sessionId, addressId, restaurantId));
  if (!s || Date.now() - s.at > TTL_MS || !(itemTotal > 0)) return null;
  const toPay = Math.round(itemTotal + s.delivery + s.taxRatio * itemTotal);
  const mins = Math.max(1, Math.round((Date.now() - s.at) / 60_000));
  return { toPay, basis: `Estimate from Swiggy's bill at this kitchen ${mins} min ago (delivery ₹${Math.round(s.delivery)}, charges scaled to your items). Not cart-verified.` };
}

export function clearFeeMemory() { memory.clear(); }
