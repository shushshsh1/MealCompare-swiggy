// MealCompare's cart IS the student's Swiggy cart: every change goes to Swiggy (update_food_cart / flush_food_cart)
// and the screen always shows what Swiggy returns. Nothing is kept locally except a short-lived snapshot to avoid
// re-reading the cart before every tap. Checkout and payment happen in the Swiggy app.
import type { SessionRow } from '../security/session.js';
import { callTool, type Trace } from '../swiggy/mcpClient.js';
import { flushCart, getCartAfterCleanup, parseBill, NeedsChoicesError } from '../swiggy/food.js';
import { withCartLock } from '../compare/service.js';
import { rememberBill } from '../compare/feeMemory.js';
import { toNumber } from '../compare/engine.js';
import type { CartChoice, CartItemOptions, CartLineInput, CartState } from '../../shared/types.js';

/** A line as Swiggy needs it in update_food_cart.cartItems. */
interface SwiggyLine { menu_item_id: string; quantity: number; variants?: unknown[]; variantsV2?: unknown[]; addons?: unknown[] }

const snapshots = new Map<string, { at: number; addressId: string; raw: any }>();
const SNAPSHOT_MS = 15_000;

export class CartOtherRestaurantError extends Error {
  constructor(public readonly current: string) { super(`Your cart has items from ${current}. Swiggy carts hold one restaurant at a time.`); }
}

function lineKey(l: { menu_item_id: string; variants?: unknown[]; variantsV2?: unknown[]; addons?: unknown[] }) {
  return JSON.stringify([String(l.menu_item_id), l.variants || [], l.variantsV2 || [], l.addons || []]);
}

export function normaliseCart(d: any, addressId: string | null): CartState {
  const cart = d?.data ?? null;
  const items = Array.isArray(cart?.items) ? cart.items : [];
  const bill = cart ? parseBill(d) : null;
  return {
    empty: !cart || !items.length,
    restaurant: cart?.restaurant?.id != null ? { id: String(cart.restaurant.id), name: String(cart.restaurant.name || 'Restaurant') } : null,
    items: items.map((i: any) => {
      const quantity = Number(i.quantity) || 1;
      const total = toNumber(i.final_price ?? i.total ?? i.subtotal) ?? 0;
      const listTotal = toNumber(i.subtotal ?? i.total);
      return {
        key: lineKey({ menu_item_id: String(i.menu_item_id), variants: i.variants, variantsV2: i.variantsV2, addons: i.addons }),
        menuItemId: String(i.menu_item_id),
        name: String(i.name || 'Item'),
        quantity,
        total,
        listTotal: listTotal != null && listTotal > total ? listTotal : null,
        isVeg: i.is_veg == null ? null : String(i.is_veg) === '1' || i.is_veg === true,
        inStock: i.in_stock == null ? true : Number(i.in_stock) !== 0,
        imageUrl: i.imageUrl ? String(i.imageUrl) : null,
        customisation: [...(i.variants || []), ...(i.variantsV2 || []), ...(i.addons || [])].map((v: any) => String(v?.name || v?.variation_name || v?.choice_name || '')).filter(Boolean).join(', ') || null,
      };
    }),
    itemCount: items.reduce((a: number, i: any) => a + (Number(i.quantity) || 1), 0),
    bill,
    issue: cart?.delivery_issue?.message ? String(cart.delivery_issue.message) : (d?.statusCode && d.statusCode !== 0 && d?.statusMessage && cart ? String(d.statusMessage) : null),
    addressId,
    updatedAt: Date.now(),
  };
}

function linesOf(raw: any): SwiggyLine[] {
  const items = Array.isArray(raw?.data?.items) ? raw.data.items : [];
  return items.map((i: any) => {
    const l: SwiggyLine = { menu_item_id: String(i.menu_item_id), quantity: Number(i.quantity) || 1 };
    if (Array.isArray(i.variantsV2) && i.variantsV2.length) l.variantsV2 = i.variantsV2;
    else if (Array.isArray(i.variants) && i.variants.length) l.variants = i.variants;
    if (Array.isArray(i.addons) && i.addons.length) l.addons = i.addons;
    return l;
  });
}

async function current(s: SessionRow, addressId: string, trace: Trace, fresh: boolean) {
  const snap = snapshots.get(s.id);
  if (!fresh && snap && snap.addressId === addressId && Date.now() - snap.at < SNAPSHOT_MS) return snap.raw;
  const raw = await getCartAfterCleanup(s, addressId, trace, 3);
  snapshots.set(s.id, { at: Date.now(), addressId, raw });
  return raw;
}

function remember(s: SessionRow, addressId: string, raw: any) {
  snapshots.set(s.id, { at: Date.now(), addressId, raw });
  const st = normaliseCart(raw, addressId);
  if (st.bill && st.restaurant) rememberBill(s.id, addressId, st.restaurant.id, st.bill);
  return st;
}

export function forgetCartSnapshot(sessionId: string) { snapshots.delete(sessionId); }

export async function readCart(s: SessionRow, addressId: string, fresh = true): Promise<CartState> {
  const trace: Trace = [];
  return withCartLock(s.id, async () => normaliseCart(await current(s, addressId, trace, fresh), addressId));
}

async function write(s: SessionRow, addressId: string, restaurant: { id: string; name: string }, lines: SwiggyLine[], trace: Trace) {
  if (!lines.length) {
    await flushCart(s, trace);
    const empty = { statusCode: 0, data: null };
    return remember(s, addressId, empty);
  }
  const upd = await callTool(s, 'update_food_cart', { restaurantId: restaurant.id, restaurantName: restaurant.name, addressId, cartItems: lines }, { trace, stage: 3, label: `Update cart at ${restaurant.name}` });
  if (upd?.successful === false) {
    snapshots.delete(s.id);
    if ((upd.errorCodes || []).includes('INVALID_ADDON')) throw new NeedsChoicesError();
    throw new Error(String(upd.statusMessage || 'Swiggy could not update the cart.'));
  }
  return remember(s, addressId, upd);
}

/** Adds an item (or increases its quantity). Refuses to silently replace another restaurant's cart. */
export async function addToCart(s: SessionRow, addressId: string, input: CartLineInput, opts: { replace?: boolean } = {}): Promise<CartState> {
  const trace: Trace = [];
  return withCartLock(s.id, async () => {
    const raw = await current(s, addressId, trace, false);
    const st = normaliseCart(raw, addressId);
    if (!st.empty && st.restaurant && st.restaurant.id !== input.restaurantId && !opts.replace) throw new CartOtherRestaurantError(st.restaurant.name);
    const lines = !st.empty && st.restaurant?.id === input.restaurantId ? linesOf(raw) : [];
    const add: SwiggyLine = { menu_item_id: input.menuItemId, quantity: Math.max(1, Math.min(20, input.quantity || 1)) };
    if (input.variantsV2?.length) add.variantsV2 = input.variantsV2;
    else if (input.variants?.length) add.variants = input.variants;
    if (input.addons?.length) add.addons = input.addons;
    const existing = lines.find((l) => lineKey(l) === lineKey(add));
    if (existing) existing.quantity = Math.min(20, existing.quantity + add.quantity);
    else lines.push(add);
    return write(s, addressId, { id: input.restaurantId, name: input.restaurantName }, lines, trace);
  });
}

/** Sets a line's quantity (0 removes it). The line is identified by the key returned in CartState. */
export async function setQuantity(s: SessionRow, addressId: string, key: string, quantity: number): Promise<CartState> {
  const trace: Trace = [];
  return withCartLock(s.id, async () => {
    const raw = await current(s, addressId, trace, false);
    const st = normaliseCart(raw, addressId);
    if (st.empty || !st.restaurant) return st;
    const lines = linesOf(raw);
    const idx = lines.findIndex((l) => lineKey(l) === key || l.menu_item_id === key);
    if (idx < 0) throw new Error('That item is no longer in your Swiggy cart.');
    const q = Math.max(0, Math.min(20, Math.round(quantity)));
    if (q === 0) lines.splice(idx, 1); else lines[idx].quantity = q;
    return write(s, addressId, st.restaurant, lines, trace);
  });
}

export async function clearCart(s: SessionRow, addressId: string): Promise<CartState> {
  const trace: Trace = [];
  return withCartLock(s.id, async () => {
    await flushCart(s, trace);
    return remember(s, addressId, { statusCode: 0, data: null });
  });
}

// ---------- customisation: variants and add-ons, read from Swiggy's own search_menu (scoped to the restaurant) ----------
function choiceList(v: any): CartChoice[] {
  const arr = Array.isArray(v) ? v : [];
  return arr.map((c: any) => ({
    id: String(c.id ?? c.variation_id ?? c.variationId ?? c.choice_id ?? c.choiceId ?? ''),
    name: String(c.name ?? c.variation_name ?? c.choice_name ?? ''),
    price: toNumber(c.price) ?? 0,
    isDefault: !!(c.default ?? c.isDefault ?? c.is_default),
  })).filter((c) => c.id && c.name);
}
function groupsFrom(v: any): { groupId: string; name: string; min: number; max: number; choices: CartChoice[] }[] {
  const arr = Array.isArray(v) ? v : Array.isArray(v?.variant_groups) ? v.variant_groups : Array.isArray(v?.variantGroups) ? v.variantGroups : Array.isArray(v?.groups) ? v.groups : [];
  return arr.map((g: any) => ({
    groupId: String(g.group_id ?? g.groupId ?? g.id ?? ''),
    name: String(g.name ?? g.group_name ?? g.groupName ?? 'Choose'),
    min: Number(g.min_addons ?? g.minAddons ?? g.min ?? 0) || 0,
    max: Number(g.max_addons ?? g.maxAddons ?? g.max ?? 0) || 0,
    choices: choiceList(g.variations ?? g.choices ?? g.options ?? g.variants ?? []),
  })).filter((g: { groupId: string; choices: CartChoice[] }) => g.groupId && g.choices.length);
}

/** Reads the customisation groups Swiggy returns for one dish. Returns available:false when Swiggy doesn't expose them. */
export async function itemOptions(s: SessionRow, addressId: string, restaurantId: string, menuItemId: string, name: string): Promise<CartItemOptions> {
  const trace: Trace = [];
  const d = await callTool(s, 'search_menu', { query: name.slice(0, 120), addressId, restaurantIdOfAddedItem: restaurantId }, { trace, label: `Options for ${name}` });
  const items = (d?.items || d?.menuItems || []) as any[];
  const it = items.find((x) => String(x?.menu_item_id ?? x?.id) === menuItemId) || null;
  if (!it) return { available: false, format: null, variantGroups: [], addonGroups: [], note: 'Swiggy did not return this dish’s options. Add it in the Swiggy app to choose them.' };
  const v2 = groupsFrom(it.variantsV2);
  const v1 = v2.length ? [] : groupsFrom(it.variations ?? it.variants);
  const addons = groupsFrom(it.addons);
  const any = v2.length || v1.length || addons.length;
  return {
    available: !!any,
    format: v2.length ? 'variantsV2' : v1.length ? 'variants' : null,
    variantGroups: v2.length ? v2 : v1,
    addonGroups: addons,
    note: any ? null : 'Swiggy needs choices for this dish but did not list them here. Add it in the Swiggy app to choose them.',
  };
}
