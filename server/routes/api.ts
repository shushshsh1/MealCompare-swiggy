// MealCompare JSON API. Swiggy data always comes from live MCP calls made with the signed-in user's session.
import { Router, type Request } from 'express';
import { config } from '../config.js';
import { readTokens } from '../swiggy/oauth.js';
import { listTools, callTool, type Trace } from '../swiggy/mcpClient.js';
import { cartIsEmpty, flushCart, flushCartSafely, getAddresses, getCart, getCartAfterCleanup, getOrders, parseBill, priceAt, searchMenu, CartNotEmptyError } from '../swiggy/food.js';
import { updateSession, type SessionRow } from '../security/session.js';
import { extractFlavours } from '../compare/engine.js';
import { runCompare, startCompare, withCartLock, clearCompareCache } from '../compare/service.js';
import { parseIntent, aiEnabled, chatReply } from '../ai/intent.js';
import { track, type EventType } from '../features/events.js';
import * as profile from '../features/profile.js';
import * as groups from '../features/groups.js';
import { analyticsSummary, campusTrends } from '../features/analytics.js';
import { ah, HttpError, num, str } from './http.js';
import { similarButCheaper, bestMealForBudget, quote } from '../features/smart.js';
import { listFavourites, removeFavourite, saveFavourite } from '../features/favourites.js';
import { addToCart, clearCart, itemOptions, readCart, setQuantity, CartOtherRestaurantError } from '../features/cart.js';
import { NeedsChoicesError } from '../swiggy/food.js';
import type { CheaperTwinResult, CompareRequest, CompareResponse, HandoffResult, PastOrder, SaverMode, SessionStatus, SwiggyAddress } from '../../shared/types.js';

export const apiRouter = Router();

const addrCache = new Map<string, { at: number; addresses: SwiggyAddress[]; defaultId: string | null }>();
const orderCache = new Map<string, { at: number; orders: PastOrder[] }>();

function requireSignIn(s: SessionRow) {
  if (!readTokens(s) || !s.user_key) throw new HttpError(401, 'Sign in with Swiggy to continue.', 'SIGN_IN_REQUIRED');
  return s.user_key;
}

async function addresses(s: SessionRow, fresh = false) {
  const c = addrCache.get(s.id);
  if (!fresh && c && Date.now() - c.at < 5 * 60_000) return c;
  const a = await getAddresses(s);
  const v = { at: Date.now(), ...a };
  addrCache.set(s.id, v);
  return v;
}

async function currentAddress(s: SessionRow): Promise<SwiggyAddress> {
  const a = await addresses(s);
  const pick = a.addresses.find((x) => x.id === s.selected_address_id) || a.addresses.find((x) => x.id === a.defaultId) || a.addresses[0];
  if (!pick) throw new HttpError(400, 'Add a delivery address in the Swiggy app first, then refresh.', 'BAD_REQUEST');
  return pick;
}

async function orders(s: SessionRow, fresh = false): Promise<PastOrder[]> {
  const c = orderCache.get(s.id);
  if (!fresh && c && Date.now() - c.at < 5 * 60_000) return c.orders;
  const addr = await currentAddress(s);
  const o = await getOrders(s, addr.id, 15);
  orderCache.set(s.id, { at: Date.now(), orders: o });
  return o;
}

async function weeklyLeft(s: SessionRow) {
  const limit = profile.getWeeklyLimit(s.user_key!);
  if (limit == null) return null;
  const o = await orders(s).catch(() => null);
  return profile.budgetStatus(limit, o).left;
}

// ---------- session ----------
apiRouter.get('/session', ah(async (req, res) => {
  const s = req.session;
  const base: SessionStatus = { signedIn: false, address: null, addresses: [], cartConsent: !!s.cart_consent, orderPlacementEnabled: config.enableOrderPlacement, aiEnabled: aiEnabled(), tools: [] };
  if (!readTokens(s) || !s.user_key) return res.json(base);
  try {
    const [a, tools] = await Promise.all([addresses(s), listTools(s)]);
    const address = await currentAddress(s).catch(() => null);
    res.json({ ...base, signedIn: true, address, addresses: a.addresses, tools: tools.map((t) => t.name) } satisfies SessionStatus);
  } catch (e) {
    if ((e as Error).name === 'SwiggyAuthError') return res.json({ ...base, warning: (e as Error).message });
    throw e;
  }
}));

apiRouter.post('/session/address', ah(async (req, res) => {
  requireSignIn(req.session);
  const id = str(req.body?.addressId, 80);
  const a = await addresses(req.session);
  if (!a.addresses.some((x) => x.id === id)) throw new HttpError(400, 'Unknown address');
  updateSession(req.session.id, { selected_address_id: id });
  req.session.selected_address_id = id;
  clearCompareCache(req.session.id);
  res.json({ ok: true });
}));

apiRouter.post('/session/cart-consent', ah(async (req, res) => {
  requireSignIn(req.session);
  const allow = !!req.body?.allow;
  updateSession(req.session.id, { cart_consent: allow ? 1 : 0 });
  req.session.cart_consent = allow ? 1 : 0;
  clearCompareCache(req.session.id);
  res.json({ ok: true, cartConsent: allow });
}));

apiRouter.get('/tools', ah(async (req, res) => {
  requireSignIn(req.session);
  const tools = await listTools(req.session, req.query.fresh === '1');
  res.json(tools.map((t) => ({ name: t.name, title: (t as any).annotations?.title, readOnly: !!t.annotations?.readOnlyHint, destructive: !!t.annotations?.destructiveHint, required: t.inputSchema?.required || [] })));
}));

// ---------- discovery ----------
apiRouter.post('/intent', ah(async (req, res) => {
  const text = str(req.body?.text, 400);
  if (!text) throw new HttpError(400, 'Type what you feel like eating');
  res.json(await parseIntent(text));
}));

apiRouter.post('/search', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const text = str(req.body?.query, 200);
  if (!text) throw new HttpError(400, 'Type a dish');
  const intent = await parseIntent(text);
  const vegOnly = req.body?.vegOnly ?? intent.vegOnly ?? profile.getPreferences(s.user_key!).vegOnly;
  const addr = await currentAddress(s);
  const trace: Trace = [];
  const m = await searchMenu(s, intent.dish, addr.id, { vegOnly, pages: 3, trace });
  track(s, 'search', { query: intent.dish, area: addr.area });
  const hits = m.hits.filter((h) => h.inStock);
  res.json({ query: intent.dish, intent: { ...intent, vegOnly }, flavours: extractFlavours(hits, intent.dish), hits: hits.slice(0, 30), trace });
}));

function compareRequest(body: any, s: SessionRow): CompareRequest {
  const prefs = profile.getPreferences(s.user_key!);
  const modes: SaverMode[] = ['super_saver', 'balanced', 'convenience'];
  const items = Array.isArray(body?.items)
    ? body.items.map((i: any) => ({ name: str(i?.name, 60), quantity: Math.max(1, Math.min(10, Math.round(num(i?.quantity) || 1))) })).filter((i: any) => i.name).slice(0, 6)
    : undefined;
  const query = str(body?.query, 120) || items?.[0]?.name || '';
  if (!query) throw new HttpError(400, 'Pick a dish to compare');
  return {
    query,
    flavour: str(body?.flavour, 30) || undefined,
    items: items?.length ? items : undefined,
    saverMode: modes.includes(body?.saverMode) ? body.saverMode : prefs.saverMode,
    vegOnly: body?.vegOnly ?? prefs.vegOnly,
    budget: num(body?.budget) && num(body.budget)! > 0 ? num(body.budget) : undefined,
    maxEtaMin: num(body?.maxEtaMin) ?? prefs.maxEtaMin ?? undefined,
    priceLive: body?.priceLive !== false,
  };
}

function trackCompare(s: SessionRow, r: CompareResponse, area: string) {
  track(s, 'compare', { query: r.query, area, payload: { saverMode: r.saverMode, mode: r.mode, n: r.options.length } });
  if (r.spread) track(s, 'compare_priced', { query: r.query, area, payload: r.spread });
  const nudges = r.options.filter((o) => o.nudge).length;
  for (let i = 0; i < nudges; i++) track(s, 'nudge_shown', { query: r.query });
  if (r.sponsored) track(s, 'sponsored_impression', { query: r.query, payload: { restaurantId: r.sponsored.restaurant.id } });
  for (const o of r.options.filter((x) => x.promo)) track(s, 'promo_impression', { query: r.query, payload: { promo: o.promo!.id } });
}

apiRouter.post('/compare', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const body = compareRequest(req.body, s);
  const addr = await currentAddress(s);
  const r = await runCompare(s, body, addr.id, { weeklyBudgetLeft: await weeklyLeft(s).catch(() => null) });
  trackCompare(s, r, addr.area);
  res.json(r);
}));

/**
 * Streaming compare (NDJSON). The first line arrives as soon as Swiggy's menus are read (menu prices and estimates);
 * a new snapshot follows each live bill, so the screen fills in progressively instead of waiting 10-20 seconds.
 */
apiRouter.post('/compare/stream', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const body = compareRequest(req.body, s);
  const addr = await currentAddress(s);
  const ctx = { weeklyBudgetLeft: await weeklyLeft(s).catch(() => null) };
  const h = await startCompare(s, body, addr.id, ctx);
  res.status(200).setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Accel-Buffering', 'no');
  let closed = false;
  const write = (type: string, data?: unknown) => { if (!closed) res.write(JSON.stringify({ type, data }) + '\n'); };
  const onUpdate = () => write('snapshot', h.snapshot());
  write('snapshot', h.snapshot());
  h.events.on('update', onUpdate);
  req.on('close', () => { closed = true; h.events.off('update', onUpdate); });
  await h.settled.catch(() => undefined);
  h.events.off('update', onUpdate);
  const final = h.snapshot();
  trackCompare(s, final, addr.area);
  write('done', final);
  if (!closed) res.end();
}));

// ---------- Cart: always the user's real Swiggy cart ----------
const arr = (v: unknown) => (Array.isArray(v) ? v.slice(0, 20) : undefined);
function cartErr(e: unknown): never {
  if (e instanceof CartOtherRestaurantError) throw new HttpError(409, e.message, 'CART_OTHER_RESTAURANT', { current: e.current });
  if (e instanceof NeedsChoicesError) throw new HttpError(422, 'Pick the size or add-ons Swiggy needs for this dish.', 'NEEDS_CHOICES');
  throw e;
}
apiRouter.get('/cart', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const addr = await currentAddress(s);
  res.json(await readCart(s, addr.id, req.query.fresh !== '0'));
}));
apiRouter.post('/cart/items', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const b = req.body || {};
  const input = {
    restaurantId: str(b.restaurantId, 40), restaurantName: str(b.restaurantName, 120), menuItemId: str(b.menuItemId, 40), name: str(b.name, 160),
    quantity: Math.max(1, Math.min(20, num(b.quantity) ?? 1)), variants: arr(b.variants), variantsV2: arr(b.variantsV2), addons: arr(b.addons),
  };
  if (!input.restaurantId || !input.menuItemId) throw new HttpError(400, 'restaurantId and menuItemId are required');
  const addr = await currentAddress(s);
  const cart = await addToCart(s, addr.id, input, { replace: !!b.replace }).catch(cartErr);
  clearCompareCache(s.id); // live pricing needs an empty cart; comparisons now fall back to estimates
  track(s, 'cart_add', { payload: { restaurantId: input.restaurantId, quantity: input.quantity } });
  res.json(cart);
}));
apiRouter.patch('/cart/items', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const key = str(req.body?.key, 2000);
  const q = num(req.body?.quantity);
  if (!key || q == null) throw new HttpError(400, 'key and quantity are required');
  const addr = await currentAddress(s);
  const cart = await setQuantity(s, addr.id, key, q).catch(cartErr);
  if (cart.empty) clearCompareCache(s.id);
  track(s, q === 0 ? 'cart_remove' : 'cart_quantity', { payload: { quantity: q } });
  res.json(cart);
}));
apiRouter.delete('/cart', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const addr = await currentAddress(s);
  const cart = await clearCart(s, addr.id);
  clearCompareCache(s.id);
  track(s, 'cart_clear');
  res.json(cart);
}));
apiRouter.get('/cart/options', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const restaurantId = str(req.query.restaurantId, 40), menuItemId = str(req.query.menuItemId, 40), name = str(req.query.name, 160);
  if (!restaurantId || !menuItemId || !name) throw new HttpError(400, 'restaurantId, menuItemId and name are required');
  const addr = await currentAddress(s);
  res.json(await itemOptions(s, addr.id, restaurantId, menuItemId, name));
}));
apiRouter.post('/cart/checkout-intent', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  track(s, 'checkout_intent', { payload: { toPay: num(req.body?.toPay) ?? null } });
  res.json({ ok: true });
}));

// ---------- Smart discovery ----------
apiRouter.post('/similar', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const name = str(req.body?.name, 120);
  if (!name) throw new HttpError(400, 'Which dish?');
  const addr = await currentAddress(s);
  const prefs = profile.getPreferences(s.user_key!);
  const r = await similarButCheaper(s, addr.id, {
    name, price: num(req.body?.price) ?? null, isVeg: typeof req.body?.isVeg === 'boolean' ? req.body.isVeg : null,
    menuItemId: str(req.body?.menuItemId, 40) || undefined, vegOnly: !!req.body?.vegOnly || prefs.vegOnly,
  });
  track(s, 'similar', { query: name, payload: { found: r.options.length } });
  res.json(r);
}));
apiRouter.post('/budget-meal', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const budget = num(req.body?.budget);
  if (!budget || budget < 50 || budget > 5000) throw new HttpError(400, 'Give a budget between ₹50 and ₹5,000');
  const addr = await currentAddress(s);
  const prefs = profile.getPreferences(s.user_key!);
  const r = await bestMealForBudget(s, addr.id, {
    budget, people: Math.round(num(req.body?.people) ?? 1), query: str(req.body?.query, 60) || 'thali',
    vegOnly: req.body?.vegOnly ?? prefs.vegOnly,
  });
  track(s, 'budget_meal', { query: r.query, payload: { budget, people: r.people, plans: r.plans.length } });
  res.json(r);
}));
apiRouter.post('/quote', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  if (!s.cart_consent) throw new HttpError(409, 'Allow MealCompare to use your empty Swiggy cart to get the live bill.', 'CART_CONSENT_REQUIRED');
  const restaurantId = str(req.body?.restaurantId, 40), restaurantName = str(req.body?.restaurantName, 120);
  const lines = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 8)
    .map((i: any) => ({ menuItemId: str(i?.menuItemId, 40), name: str(i?.name, 160), quantity: Math.max(1, Math.min(10, Math.round(num(i?.quantity) ?? 1))) }))
    .filter((i: { menuItemId: string }) => i.menuItemId);
  if (!restaurantId || !lines.length) throw new HttpError(400, 'restaurantId and items are required');
  const addr = await currentAddress(s);
  res.json(await quote(s, addr.id, { id: restaurantId, name: restaurantName }, lines));
}));

// ---------- Saved dishes and restaurants ----------
apiRouter.get('/favourites', ah(async (req, res) => { requireSignIn(req.session); res.json(listFavourites(req.session.user_key!)); }));
apiRouter.post('/favourites', ah(async (req, res) => {
  const s = req.session; requireSignIn(s);
  const b = req.body || {};
  const kind = b.kind === 'restaurant' ? 'restaurant' : 'dish';
  const refId = str(b.refId, 40), name = str(b.name, 160);
  if (!refId || !name) throw new HttpError(400, 'refId and name are required');
  track(s, 'favourite', { payload: { kind } });
  res.json(saveFavourite(s.user_key!, { kind, refId, name, restaurantId: str(b.restaurantId, 40) || null, restaurantName: str(b.restaurantName, 120) || null, price: num(b.price) ?? null, imageUrl: str(b.imageUrl, 400) || null }));
}));
apiRouter.delete('/favourites/:id', ah(async (req, res) => { requireSignIn(req.session); res.json(removeFavourite(req.session.user_key!, str(req.params.id, 40))); }));

// ---------- Smart Offer Optimiser: real add-on items that close the gap to a coupon threshold ----------
apiRouter.get('/topups', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const restaurantId = str(req.query.restaurantId, 40);
  const gap = num(req.query.amount);
  if (!restaurantId || gap == null || gap <= 0) throw new HttpError(400, 'restaurantId and amount are required');
  const addr = await currentAddress(s);
  const trace: Trace = [];
  const pages = await Promise.all([1, 2].map((page) => callTool(s, 'get_restaurant_menu', { restaurantId, addressId: addr.id, page, pageSize: 8 }, { trace, label: `Menu page ${page}` }).catch(() => null)));
  const items: { menuItemId: string; name: string; price: number; isVeg: boolean | null; category: string }[] = [];
  const cats = pages.flatMap((p) => ((p?.categories || []) as any[]).flatMap((c) => [c, ...((c?.subcategories || []) as any[])]));
  for (const cat of cats) for (const it of (cat?.items || []) as any[]) {
    const price = Number(it?.price);
    if (!it?.id || !Number.isFinite(price) || price <= 0 || it.inStock === 0 || it.hasVariants) continue;
    items.push({ menuItemId: String(it.id), name: String(it.name), price, isVeg: typeof it.isVeg === 'boolean' ? it.isVeg : null, category: String(cat?.name || cat?.title || '') });
  }
  const seen = new Set<string>();
  const fits = items.filter((i) => i.price >= gap && !seen.has(i.menuItemId) && seen.add(i.menuItemId)).sort((a, b) => a.price - b.price).slice(0, 4);
  res.json({ gap, suggestions: fits, trace });
}));

// ---------- orders, cheaper twin ----------
apiRouter.get('/orders', ah(async (req, res) => {
  requireSignIn(req.session);
  res.json(await orders(req.session, req.query.fresh === '1'));
}));

apiRouter.post('/cheaper-twin', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const all = await orders(s);
  const order = all.find((o) => o.orderId === str(req.body?.orderId, 40));
  if (!order) throw new HttpError(404, 'Order not found in your recent Swiggy orders', 'NOT_FOUND');
  const addr = await currentAddress(s);
  const items = order.items.slice(0, 4).map((i) => ({ name: i.name, quantity: i.quantity }));
  const r = await runCompare(s, { query: items[0]?.name || order.restaurantName, items: items.length > 1 ? items : undefined, saverMode: 'super_saver', priceLive: true }, addr.id, { weeklyBudgetLeft: null });
  const live = r.options.filter((o) => o.billStatus === 'live' && !o.missing.length);
  const original = r.options.find((o) => o.restaurant.id === order.restaurantId) || null;
  const twin = [...live].filter((o) => o.restaurant.id !== order.restaurantId).sort((a, b) => a.bill!.toPay - b.bill!.toPay)[0] || null;
  const base = original?.bill?.toPay ?? null;
  const saving = twin && base != null ? Math.round(base - twin.bill!.toPay) : null;
  track(s, 'cheaper_twin', { query: items[0]?.name, payload: { saving } });
  const out: CheaperTwinResult = {
    order, original, twin: saving != null && saving > 0 ? twin : twin && base == null ? twin : null, saving: saving != null && saving > 0 ? saving : null,
    note: r.pricingBlockedReason
      ? r.pricingBlockedReason
      : base == null
        ? `Swiggy did not return a live bill for ${order.restaurantName} right now, so the twin is compared on today's payable totals only.`
        : saving != null && saving > 0 ? `Same order, ₹${saving} less today.` : `Your usual at ${order.restaurantName} is already the cheapest option today.`,
    trace: r.trace,
  };
  res.json(out);
}));

// ---------- profile ----------
apiRouter.get('/preferences', ah(async (req, res) => res.json(profile.getPreferences(requireSignIn(req.session)))));
apiRouter.put('/preferences', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  const p = profile.savePreferences(key, req.body || {});
  if (req.body?.saverMode) track(req.session, 'saver_mode', { payload: { mode: p.saverMode } });
  res.json(p);
}));

apiRouter.get('/budget', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  const o = await orders(req.session, req.query.fresh === '1').catch(() => null);
  res.json(profile.budgetStatus(profile.getWeeklyLimit(key), o));
}));
apiRouter.put('/budget', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  const v = req.body?.weeklyLimit;
  try { profile.setWeeklyLimit(key, v === null ? null : Number(v)); } catch (e) { throw new HttpError(400, (e as Error).message); }
  clearCompareCache(req.session.id);
  const o = await orders(req.session).catch(() => null);
  res.json(profile.budgetStatus(profile.getWeeklyLimit(key), o));
}));

apiRouter.get('/usuals', ah(async (req, res) => res.json(profile.listUsuals(requireSignIn(req.session)))));
apiRouter.post('/usuals', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  try { profile.saveUsual(key, str(req.body?.name, 40), Array.isArray(req.body?.items) ? req.body.items : []); } catch (e) { throw new HttpError(400, (e as Error).message); }
  res.json(profile.listUsuals(key));
}));
apiRouter.delete('/usuals/:id', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  profile.deleteUsual(key, String(req.params.id));
  res.json(profile.listUsuals(key));
}));

apiRouter.get('/saver-pass', ah(async (req, res) => res.json(profile.saverPassStatus(requireSignIn(req.session)))));
apiRouter.post('/saver-pass', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  try { res.json(profile.requestSaverPass(key, str(req.body?.institution, 80), str(req.body?.email, 120))); } catch (e) { throw new HttpError(400, (e as Error).message); }
}));

apiRouter.get('/trends', ah(async (req, res) => {
  requireSignIn(req.session);
  const addr = await currentAddress(req.session).catch(() => null);
  res.json(campusTrends(addr?.area ?? null, config.trendsMinUsers));
}));

apiRouter.get('/analytics', ah(async (req, res) => {
  res.json(analyticsSummary(Math.max(1, Math.min(90, Number(req.query.days) || 30))));
}));

const CLIENT_EVENTS: EventType[] = ['tab_view', 'option_open', 'nudge_accepted', 'sponsored_click'];
apiRouter.post('/events', ah(async (req, res) => {
  const type = str(req.body?.type, 30) as EventType;
  if (!CLIENT_EVENTS.includes(type)) throw new HttpError(400, 'Unknown event');
  track(req.session, type, { query: str(req.body?.query, 80) || undefined, payload: req.body?.payload });
  res.json({ ok: true });
}));

// ---------- checkout handoff ----------
/** Puts the chosen items into the user's Swiggy cart (only with explicit consent) so they can pay in Swiggy. */
async function buildSwiggyCart(s: SessionRow, restaurant: { id: string; name: string }, lines: { menuItemId: string; quantity: number; name: string }[], opts: { couponCode?: string; replaceExisting?: boolean }) {
  const addr = await currentAddress(s);
  const trace: Trace = [];
  return withCartLock(s.id, async () => {
    const cart = await getCartAfterCleanup(s, addr.id, trace, 3);
    if (!cartIsEmpty(cart) && !opts.replaceExisting) throw new CartNotEmptyError(cart?.data?.restaurant?.name ?? null);
    if (!cartIsEmpty(cart)) await flushCart(s, trace);
    const { bill } = await priceAt(s, addr.id, restaurant, lines, trace);
    let finalBill = bill;
    if (opts.couponCode && bill?.couponCode !== opts.couponCode) {
      try {
        const applied = await callTool(s, 'apply_food_coupon', { couponCode: opts.couponCode, addressId: addr.id }, { trace, stage: 3, label: `Apply ${opts.couponCode}` });
        finalBill = parseBill(applied) || finalBill;
      } catch { /* keep Swiggy's best */ }
    }
    return { bill: finalBill, trace, addr };
  });
}

apiRouter.post('/handoff', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const restaurant = { id: str(req.body?.restaurantId, 40), name: str(req.body?.restaurantName, 80) };
  const lines = (Array.isArray(req.body?.items) ? req.body.items : []).map((i: any) => ({ menuItemId: str(i?.menuItemId, 40), quantity: Math.max(1, Math.min(10, Math.round(num(i?.quantity) || 1))), name: str(i?.name, 80) })).filter((l: any) => l.menuItemId);
  if (!restaurant.id || !lines.length) throw new HttpError(400, 'Nothing to send to Swiggy');
  const { bill, trace } = await buildSwiggyCart(s, restaurant, lines, { couponCode: str(req.body?.couponCode, 40) || undefined, replaceExisting: req.body?.replaceExisting === true });
  track(s, 'handoff', { payload: { toPay: bill?.toPay, max: num(req.body?.comparedMax) } });
  const out: HandoffResult = {
    status: bill ? 'cart_ready' : 'blocked',
    message: bill
      ? `Your Swiggy cart now has this order. Open the Swiggy app and go to Cart to pay ₹${bill.toPay}. Swiggy will confirm the final amount there.`
      : 'Swiggy did not return a bill for this cart.',
    bill, restaurantName: restaurant.name, trace,
  };
  res.json(out);
}));

apiRouter.post('/order/place', ah(async (req, res) => {
  requireSignIn(req.session);
  if (!config.enableOrderPlacement) throw new HttpError(403, 'Placing orders from MealCompare is turned off. Pay in the Swiggy app instead.', 'DISABLED');
  if (req.body?.confirm !== 'PLACE_ORDER') throw new HttpError(400, 'Order placement needs explicit confirmation');
  const addr = await currentAddress(req.session);
  const trace: Trace = [];
  // Never retried: Swiggy does not de-duplicate place_food_order.
  const r = await callTool(req.session, 'place_food_order', { addressId: addr.id, paymentMethod: str(req.body?.paymentMethod, 20) || undefined }, { trace, stage: 3, label: 'Place order on Swiggy' });
  res.json({ result: r, trace });
}));

// ---------- AI assistant ----------
apiRouter.post('/chat', ah(async (req, res) => {
  const s = req.session;
  requireSignIn(s);
  const message = str(req.body?.message, 400);
  if (!message) throw new HttpError(400, 'Say what you feel like eating');
  const intent = await parseIntent(message);
  const addr = await currentAddress(s);
  const prefs = profile.getPreferences(s.user_key!);
  const items = intent.extras.length ? [{ name: intent.dish, quantity: intent.quantity }, ...intent.extras.map((e) => ({ name: e, quantity: 1 }))] : undefined;
  const compare = await runCompare(s, {
    query: intent.dish, flavour: intent.flavour, items, saverMode: intent.budget ? 'super_saver' : prefs.saverMode,
    vegOnly: intent.vegOnly || prefs.vegOnly, budget: intent.budget, maxEtaMin: intent.maxEtaMin, priceLive: true,
  }, addr.id, { weeklyBudgetLeft: await weeklyLeft(s).catch(() => null) });
  track(s, 'chat', { query: intent.dish, area: addr.area });
  trackCompare(s, compare, addr.area);
  const top = compare.options.filter((o) => !o.overBudget).slice(0, 3);
  const facts = top.map((o) => `${o.restaurant.name}: ${o.items.map((i) => i.name).join(' + ')}; ${o.bill ? `final payable ₹${o.bill.toPay} (items ₹${o.bill.itemTotal}, delivery ₹${o.bill.deliveryCharge}, taxes & charges ₹${o.bill.taxesAndCharges}, coupon -₹${o.bill.couponDiscount})` : `menu price ₹${o.items.reduce((a, i) => a + (i.price ?? 0), 0)} (final bill not available)`}; ETA ${o.restaurant.etaRange ?? 'n/a'}; rating ${o.restaurant.rating ?? 'n/a'}`).join('\n');
  let reply = await chatReply(message, facts);
  if (!reply) {
    const best = top[0];
    reply = best
      ? `Best match for "${intent.summary}": ${best.items.map((i) => i.name).join(' + ')} at ${best.restaurant.name}, ${best.bill ? `₹${best.bill.toPay} all-in` : `₹${best.items.reduce((a, i) => a + (i.price ?? 0), 0)} on the menu`}${best.restaurant.etaRange ? `, ${best.restaurant.etaRange.toLowerCase()}` : ''}. I compared ${compare.options.length} kitchens on Swiggy.`
      : `I couldn't find "${intent.summary}" on Swiggy near ${addr.area} within your limits. Try a higher budget or another dish.`;
  }
  res.json({ reply, intent, compare });
}));

// ---------- group ordering ----------
const groupCode = (req: Request) => str(req.params.code, 12).toUpperCase();
function requireMember(req: Request) {
  const key = requireSignIn(req.session);
  if (!groups.isMember(groupCode(req), key)) throw new HttpError(403, 'Join this group first', 'FORBIDDEN');
  return key;
}
const wrap = (fn: () => void) => { try { fn(); } catch (e) { throw new HttpError(400, (e as Error).message); } };

apiRouter.post('/groups', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  const code = groups.createGroup(key, str(req.body?.name, 30), str(req.body?.title, 60));
  track(req.session, 'group_created');
  res.json(groups.groupState(code, key));
}));
apiRouter.post('/groups/:code/join', ah(async (req, res) => {
  const key = requireSignIn(req.session);
  let code = '';
  wrap(() => { code = groups.joinGroup(groupCode(req), key, str(req.body?.name, 30)); });
  res.json(groups.groupState(code, key));
}));
apiRouter.get('/groups/:code', ah(async (req, res) => { const key = requireMember(req); res.json(groups.groupState(groupCode(req), key)); }));
apiRouter.put('/groups/:code/restaurant', ah(async (req, res) => {
  const key = requireMember(req);
  wrap(() => groups.setRestaurant(groupCode(req), key, { id: str(req.body?.restaurantId, 40), name: str(req.body?.restaurantName, 80) }));
  res.json(groups.groupState(groupCode(req), key));
}));
apiRouter.get('/groups/:code/menu', ah(async (req, res) => {
  requireMember(req);
  const st = groups.groupState(groupCode(req), requireSignIn(req.session));
  if (!st.restaurant) throw new HttpError(400, 'Pick a restaurant first');
  const q = str(req.query.q, 60);
  if (!q) throw new HttpError(400, 'Search a dish');
  const addr = await currentAddress(req.session);
  const m = await searchMenu(req.session, q, addr.id, { restaurantId: st.restaurant.id, pages: 1 });
  res.json(m.hits.filter((h) => h.restaurantId === st.restaurant!.id && h.inStock && h.price != null));
}));
apiRouter.post('/groups/:code/items', ah(async (req, res) => {
  const key = requireMember(req);
  const price = num(req.body?.unitPrice);
  if (price == null || price <= 0) throw new HttpError(400, 'Item price missing');
  wrap(() => groups.addItem(groupCode(req), key, { menuItemId: str(req.body?.menuItemId, 40), name: str(req.body?.name, 80), unitPrice: price, quantity: num(req.body?.quantity) || 1 }));
  res.json(groups.groupState(groupCode(req), key));
}));
apiRouter.delete('/groups/:code/items/:itemId', ah(async (req, res) => {
  const key = requireMember(req);
  wrap(() => groups.removeItem(groupCode(req), key, String(req.params.itemId)));
  res.json(groups.groupState(groupCode(req), key));
}));
apiRouter.put('/groups/:code/split', ah(async (req, res) => {
  const key = requireMember(req);
  wrap(() => groups.setSplitMode(groupCode(req), key, req.body?.mode));
  res.json(groups.groupState(groupCode(req), key));
}));
apiRouter.post('/groups/:code/price', ah(async (req, res) => {
  const key = requireMember(req);
  const code = groupCode(req);
  const { restaurant, lines, hostKey } = groups.cartLinesFor(code);
  if (hostKey !== key) throw new HttpError(403, 'Only the host can get the Swiggy bill', 'FORBIDDEN');
  if (!restaurant || !lines.length) throw new HttpError(400, 'Add items first');
  const s = req.session;
  if (!s.cart_consent) throw new HttpError(409, 'Allow MealCompare to use your empty Swiggy cart to get the live bill.', 'CART_CONSENT_REQUIRED');
  const addr = await currentAddress(s);
  const trace: Trace = [];
  const bill = await withCartLock(s.id, async () => {
    const cart = await getCartAfterCleanup(s, addr.id, trace);
    if (!cartIsEmpty(cart)) throw new CartNotEmptyError(cart?.data?.restaurant?.name ?? null);
    try { return (await priceAt(s, addr.id, restaurant, lines, trace)).bill; }
    finally { await flushCartSafely(s, trace, restaurant.id); }
  });
  groups.saveBill(code, bill);
  track(s, 'group_priced', { payload: { members: groups.groupState(code, key).members.length, toPay: bill?.toPay } });
  res.json({ ...groups.groupState(code, key), trace });
}));
apiRouter.post('/groups/:code/handoff', ah(async (req, res) => {
  const key = requireMember(req);
  const code = groupCode(req);
  const { restaurant, lines, hostKey } = groups.cartLinesFor(code);
  if (hostKey !== key) throw new HttpError(403, 'Only the host can send the order to Swiggy', 'FORBIDDEN');
  if (!restaurant || !lines.length) throw new HttpError(400, 'Add items first');
  const { bill, trace } = await buildSwiggyCart(req.session, restaurant, lines, { replaceExisting: req.body?.replaceExisting === true });
  groups.saveBill(code, bill, 'handed_off');
  track(req.session, 'handoff', { payload: { toPay: bill?.toPay, group: true } });
  res.json({ ...groups.groupState(code, key), trace });
}));
