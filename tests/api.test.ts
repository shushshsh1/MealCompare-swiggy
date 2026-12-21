// End-to-end API tests against a local fake Swiggy MCP server that uses the real tool schemas.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'http';
import { initDb, getDb } from '../server/db';
import { createApp, errorHandler } from '../server/app';
import { storeTokens } from '../server/swiggy/oauth';
import { loadSession, updateSession } from '../server/security/session';
import { userKeyFrom } from '../server/security/crypto';
import { config } from '../server/config';
import { clearCompareCache } from '../server/compare/service';
import { resetResilience } from '../server/swiggy/mcpClient';
import { clearFeeMemory } from '../server/compare/feeMemory';
import { startFakeSwiggy, type FakeState } from './fakeSwiggy';

let fake: { state: FakeState; close: () => Promise<void> };
let server: http.Server;
let base = '';

beforeAll(async () => {
  fake = await startFakeSwiggy(4799);
  initDb(':memory:');
  const app = createApp();
  app.use(errorHandler);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => { server.closeAllConnections(); server.close(); await fake.close(); });
beforeEach(() => { resetResilience(); clearFeeMemory(); fake.state.http429 = 0; fake.state.cart = null; fake.state.calls = []; fake.state.hideTools = []; fake.state.flushFailures = 0; });

class Client {
  cookie = '';
  async req(path: string, opts: { method?: string; body?: unknown; csrf?: boolean; headers?: Record<string, string> } = {}) {
    const r = await fetch(base + path, {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(opts.csrf === false ? {} : { 'x-mealcompare': '1' }), ...(this.cookie ? { cookie: this.cookie } : {}), ...opts.headers },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      redirect: 'manual',
    });
    const set = r.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, headers: r.headers };
  }
  sessionId() { return decodeURIComponent(this.cookie.split('=')[1]).split('.')[0]; }
}

async function signedIn(userId = 'u1', consent = true) {
  const c = new Client();
  await c.req('/api/session');
  const s = loadSession(c.sessionId())!;
  storeTokens(s, { access_token: 'good-token', refresh_token: 'r', user_id: userId }, 'swiggy-mcp');
  updateSession(s.id, { user_key: userKeyFrom(userId, config.sessionSecret), cart_consent: consent ? 1 : 0 });
  clearCompareCache(s.id);
  return c;
}

describe('auth & security', () => {
  it('signed-out users get no Swiggy data', async () => {
    const c = new Client();
    expect((await c.req('/api/session')).json.signedIn).toBe(false);
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.status).toBe(401);
    expect(r.json.code).toBe('SIGN_IN_REQUIRED');
  });
  it('rejects state-changing calls without the same-origin header', async () => {
    const c = await signedIn();
    expect((await c.req('/api/compare', { body: { query: 'burger' }, csrf: false })).status).toBe(403);
  });
  it('never exposes tokens to the browser and stores them encrypted', async () => {
    const c = await signedIn();
    const r = await c.req('/api/session');
    expect(JSON.stringify(r.json)).not.toContain('good-token');
    const row = getDb().prepare('SELECT swiggy_token_enc FROM sessions WHERE id = ?').get(c.sessionId()) as { swiggy_token_enc: string };
    expect(row.swiggy_token_enc).not.toContain('good-token');
  });
  it('rejects an OAuth callback whose state was not issued to this browser', async () => {
    const c = new Client();
    await c.req('/api/session');
    const r = await c.req('/auth/swiggy/callback?code=abc&state=forged');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toContain('authError');
  });
  it('drops the session when Swiggy rejects the token', async () => {
    const c = new Client();
    await c.req('/api/session');
    const s = loadSession(c.sessionId())!;
    storeTokens(s, { access_token: 'bad-token' }, 'swiggy-mcp');
    updateSession(s.id, { user_key: 'u_x' });
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.status).toBe(401);
  });
});

describe('session and discovery', () => {
  it('lists real tools discovered from the server and the saved address', async () => {
    const c = await signedIn();
    const r = await c.req('/api/session');
    expect(r.json.signedIn).toBe(true);
    expect(r.json.tools).toContain('search_menu');
    expect(r.json.address).toMatchObject({ id: 'addr1', area: 'Delhi 110016' });
  });
  it('dish search returns real menu items, flavour chips and a call trace', async () => {
    const c = await signedIn();
    const r = await c.req('/api/search', { body: { query: 'veg burger under 100' } });
    expect(r.status).toBe(200);
    expect(r.json.intent).toMatchObject({ dish: 'burger', vegOnly: true, budget: 100 });
    expect(r.json.hits.every((h: any) => h.isVeg)).toBe(true);
    expect(r.json.flavours.map((f: any) => f.token)).toContain('aloo');
    expect(r.json.trace[0]).toMatchObject({ tool: 'search_menu', ok: true });
  });
  it('fails clearly when Swiggy stops offering a tool', async () => {
    const c = await signedIn('u-hidden');
    fake.state.hideTools = ['search_menu'];
    const r = await c.req('/api/search', { body: { query: 'burger' } });
    expect(r.status).toBe(503);
    expect(r.json.code).toBe('TOOL_UNAVAILABLE');
  });
});

describe('comparison', () => {
  it('prices top kitchens with Swiggy bills in an empty cart, applies coupons, nudges, and clears the cart', async () => {
    const c = await signedIn();
    const r = await c.req('/api/compare', { body: { query: 'burger', saverMode: 'super_saver' } });
    expect(r.status).toBe(200);
    const d = r.json;
    expect(d.priced).toBe(true);
    const ids = d.options.map((o: any) => o.restaurant.id);
    expect(ids).toEqual(expect.arrayContaining(['r1', 'r2']));
    expect(ids).not.toContain('r3'); // below the 3.8★ quality floor
    expect(ids).not.toContain('ad1'); // ads never ranked as organic
    expect(d.sponsored.restaurant.id).toBe('ad1');
    const r1 = d.options.find((o: any) => o.restaurant.id === 'r1');
    expect(r1.billStatus).toBe('live');
    expect(r1.bill.couponCode).toBe('HUT30');
    expect(r1.bill.toPay).toBeCloseTo(69 + 35 + 13.45 - 30, 2);
    expect(r1.nudge).toMatchObject({ couponCode: 'HUT100', addAmount: 130 });
    expect(d.picks.lowest).toBe('r2');
    expect(d.picks.fastest).toBe('r2');
    expect(d.nearestAvailable).toBe(true);
    expect(fake.state.cart).toBeNull(); // temporary cart always flushed
    expect(fake.state.calls.some((x) => x.name === 'place_food_order')).toBe(false);
  });
  it('a dish that needs add-on choices is shown at menu price with a note, and the cart is still cleared', async () => {
    const c = await signedIn('u-addon');
    fake.state.addonItems = ['i2'];
    try {
      const r = await c.req('/api/compare', { body: { query: 'burger', saverMode: 'super_saver' } });
      expect(r.status).toBe(200);
      const r2 = r.json.options.find((o: any) => o.restaurant.id === 'r2');
      expect(r2.billStatus).toBe('menu_only');
      expect(r2.bill).toBeNull();
      expect(r2.billNote).toMatch(/add-on or size choices/);
      expect(r.json.options.find((o: any) => o.restaurant.id === 'r1').billStatus).toBe('live');
      expect(fake.state.cart).toBeNull();
    } finally { fake.state.addonItems = []; }
  });
  it('if the temporary cart cannot be cleared, it is cleared on the next check, but only if it is still MealCompare\'s', async () => {
    const c = await signedIn('u-leftover');
    fake.state.flushFailures = 4; // every retry fails
    await c.req('/api/compare', { body: { query: 'burger', saverMode: 'super_saver' } });
    expect(fake.state.cart).not.toBeNull(); // left behind, remembered
    const left = fake.state.cart!.restaurantId;
    const s = getDb().prepare('SELECT pending_cart_restaurant p FROM sessions WHERE id = ?').get(c.sessionId()) as { p: string };
    expect(s.p).toBe(left);
    // Next comparison (different query, so no cache) clears MealCompare's own leftover and prices normally.
    const r = await c.req('/api/compare', { body: { query: 'fries', saverMode: 'super_saver' } });
    expect(r.json.priced).toBe(true);
    expect(fake.state.cart).toBeNull();
    // A cart the user changed in the meantime is never cleared.
    fake.state.flushFailures = 4;
    await c.req('/api/compare', { body: { query: 'aloo burger', saverMode: 'super_saver' } });
    fake.state.cart = { restaurantId: 'r9', items: [{ menu_item_id: 'i1', quantity: 1 }], coupon: null };
    const r2 = await c.req('/api/compare', { body: { query: 'paneer burger' } });
    expect(r2.json.priced).toBe(false);
    expect(fake.state.cart?.restaurantId).toBe('r9');
  }, 60_000);
  it('never touches a cart that already has items', async () => {
    const c = await signedIn('u-busy');
    fake.state.cart = { restaurantId: 'r9', items: [{ menu_item_id: 'i1', quantity: 1 }], coupon: null };
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.json.priced).toBe(false);
    expect(r.json.pricingBlockedReason).toMatch(/already has items/);
    expect(fake.state.calls.filter((x) => ['update_food_cart', 'flush_food_cart', 'apply_food_coupon'].includes(x.name))).toHaveLength(0);
    expect(fake.state.cart?.restaurantId).toBe('r9');
  });
  it('without cart consent shows real menu prices only and asks for permission', async () => {
    const c = await signedIn('u-noconsent', false);
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.json.priced).toBe(false);
    expect(r.json.pricingBlockedReason).toMatch(/Allow MealCompare/);
    expect(r.json.options.every((o: any) => o.bill === null)).toBe(true);
    expect(fake.state.calls.some((x) => x.name === 'update_food_cart')).toBe(false);
  });
  it('Compare My Usual Order prices the whole basket per kitchen', async () => {
    const c = await signedIn('u-basket');
    const r = await c.req('/api/compare', { body: { query: 'burger', items: [{ name: 'burger', quantity: 2 }, { name: 'fries', quantity: 1 }] } });
    const r2 = r.json.options.find((o: any) => o.restaurant.id === 'r2');
    expect(r.json.mode).toBe('basket');
    expect(r2.items).toHaveLength(2);
    expect(r2.bill.itemTotal).toBe(59 * 2 + 49);
    const cartCall = fake.state.calls.find((x) => x.name === 'update_food_cart' && x.args.restaurantId === 'r2');
    expect(cartCall!.args.cartItems).toEqual([{ menu_item_id: 'i2', quantity: 2 }, { menu_item_id: 'f2', quantity: 1 }]);
  });
  it('flags options over the weekly budget computed from real order history', async () => {
    const c = await signedIn('u-budget');
    const b = await c.req('/api/budget', { method: 'PUT', body: { weeklyLimit: 250 } });
    expect(b.json).toMatchObject({ weeklyLimit: 250, spentThisWeek: 180, left: 70, source: 'swiggy_order_history' });
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.json.weeklyBudgetLeft).toBe(70);
    expect(r.json.options.find((o: any) => o.restaurant.id === 'r1').overBudget).toBe(true);
  });
  it('Smart Offer Optimiser suggests real menu items that close the gap', async () => {
    const c = await signedIn();
    const r = await c.req('/api/topups?restaurantId=r1&amount=50');
    expect(r.json.suggestions.map((s: any) => s.name)).toEqual(['Brownie']);
  });
  it('partner off-peak promotions show only when Swiggy offers the coupon', async () => {
    const admin = { authorization: 'Bearer admin-test-token' };
    const c = await signedIn('u-promo');
    expect((await c.req('/api/admin/promotions', { body: {}, headers: { authorization: 'Bearer nope' } })).status).toBe(403);
    await c.req('/api/admin/promotions', { headers: admin, body: { restaurantId: 'r2', restaurantName: 'Campus Grill', couponCode: 'OFFPEAK', headline: 'Study break deal', start: '00:00', end: '23:59' } });
    await c.req('/api/admin/promotions', { headers: admin, body: { restaurantId: 'r1', restaurantName: 'Burger Hut', couponCode: 'NOTREAL', headline: 'Fake', start: '00:00', end: '23:59' } });
    const r = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(r.json.options.find((o: any) => o.restaurant.id === 'r2').promo).toMatchObject({ couponCode: 'OFFPEAK', applicable: true });
    expect(r.json.options.find((o: any) => o.restaurant.id === 'r1').promo).toBeNull();
  });
});

describe('cheaper twin, handoff, groups', () => {
  it('re-prices a past order and finds a cheaper twin', async () => {
    const c = await signedIn('u-twin');
    const r = await c.req('/api/cheaper-twin', { body: { orderId: 'o1' } });
    expect(r.status).toBe(200);
    expect(r.json.twin.restaurant.id).toBe('r2');
    expect(r.json.saving).toBeGreaterThan(0);
  });
  it('handoff builds the Swiggy cart only when empty or explicitly replaced, and never places an order', async () => {
    const c = await signedIn('u-hand');
    fake.state.cart = { restaurantId: 'r9', items: [{ menu_item_id: 'i1', quantity: 1 }], coupon: null };
    const body = { restaurantId: 'r2', restaurantName: 'Campus Grill', items: [{ menuItemId: 'i2', quantity: 1 }] };
    const blocked = await c.req('/api/handoff', { body });
    expect(blocked.status).toBe(409);
    expect(fake.state.cart?.restaurantId).toBe('r9');
    const ok = await c.req('/api/handoff', { body: { ...body, replaceExisting: true } });
    expect(ok.json.status).toBe('cart_ready');
    expect(fake.state.cart?.restaurantId).toBe('r2');
    expect(fake.state.calls.some((x) => x.name === 'place_food_order')).toBe(false);
    expect((await c.req('/api/order/place', { body: { confirm: 'PLACE_ORDER' } })).status).toBe(403);
  });
  it('group order: members add items, host gets the Swiggy bill, split reconciles to to_pay', async () => {
    const host = await signedIn('host');
    const friend = await signedIn('friend');
    const g = (await host.req('/api/groups', { body: { name: 'Asha', title: 'Hostel 4' } })).json;
    expect((await friend.req(`/api/groups/${g.code}`)).status).toBe(403);
    await friend.req(`/api/groups/${g.code}/join`, { body: { name: 'Ben' } });
    await host.req(`/api/groups/${g.code}/restaurant`, { method: 'PUT', body: { restaurantId: 'r2', restaurantName: 'Campus Grill' } });
    await host.req(`/api/groups/${g.code}/items`, { body: { menuItemId: 'i2', name: 'Classic Aloo Burger', unitPrice: 59, quantity: 1 } });
    await friend.req(`/api/groups/${g.code}/items`, { body: { menuItemId: 'f2', name: 'Salted Fries', unitPrice: 49, quantity: 2 } });
    expect((await friend.req(`/api/groups/${g.code}/price`, { body: {} })).status).toBe(403);
    const priced = (await host.req(`/api/groups/${g.code}/price`, { body: {} })).json;
    expect(priced.bill.itemTotal).toBe(59 + 98);
    expect(priced.shares.reduce((a: number, s: any) => a + s.total, 0)).toBe(Math.round(priced.bill.toPay));
    expect(fake.state.cart).toBeNull();
  });
});

describe('profile, trends, analytics', () => {
  it('saves preferences and usual orders', async () => {
    const c = await signedIn('u-prefs');
    expect((await c.req('/api/preferences', { method: 'PUT', body: { saverMode: 'convenience', vegOnly: true, maxEtaMin: 30 } })).json).toMatchObject({ saverMode: 'convenience', vegOnly: true, maxEtaMin: 30 });
    const u = await c.req('/api/usuals', { body: { name: 'Exam night', items: [{ name: 'Burger', quantity: 1 }, { name: 'Fries', quantity: 1 }] } });
    expect(u.json[0]).toMatchObject({ name: 'Exam night' });
  });
  it('Saver Pass only records a request; no benefit is applied without Swiggy', async () => {
    const c = await signedIn('u-pass');
    expect((await c.req('/api/saver-pass', { body: { institution: 'IIT Delhi', email: 'a@gmail.com' } })).status).toBe(400);
    const r = await c.req('/api/saver-pass', { body: { institution: 'IIT Delhi', email: 'a@iitd.ac.in' } });
    expect(r.json).toMatchObject({ status: 'pending_swiggy_authorisation', benefitsActive: false });
    const row = getDb().prepare('SELECT * FROM saver_pass_requests').all() as any[];
    expect(JSON.stringify(row)).not.toContain('a@iitd');
  });
  it('Campus Trends stay hidden until enough distinct students searched', async () => {
    const users = await Promise.all(['t1', 't2'].map((u) => signedIn(u)));
    for (const u of users) await u.req('/api/search', { body: { query: 'momos' } });
    const r = await users[0].req('/api/trends');
    expect(r.json.available).toBe(false);
  });
  it('analytics summarise real recorded usage', async () => {
    const c = await signedIn('u-analytics');
    const a = (await c.req('/api/analytics')).json;
    expect(a.searches).toBeGreaterThan(0);
    expect(a.comparisons).toBeGreaterThan(0);
    expect(a.sponsoredImpressions).toBeGreaterThan(0);
  });
});

describe('speed and resilience', () => {
  it('streams a fast menu-price snapshot first, then live bills as they arrive', async () => {
    const c = await signedIn('u-stream');
    const r = await fetch(base + '/api/compare/stream', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mealcompare': '1', cookie: c.cookie }, body: JSON.stringify({ query: 'burger', saverMode: 'super_saver' }) });
    expect(r.headers.get('content-type')).toMatch(/ndjson/);
    const lines = (await r.text()).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines[0].type).toBe('snapshot');
    expect(lines[0].data.options.length).toBeGreaterThan(0);
    expect(lines.length).toBeGreaterThan(2); // one update per bill
    const done = lines[lines.length - 1];
    expect(done.type).toBe('done');
    expect(done.data.pricingStatus).toBe('done');
    expect(done.data.options.find((o: any) => o.restaurant.id === 'r1').billStatus).toBe('live');
    expect(done.data.options[0].reasons.length).toBeGreaterThan(0);
    expect(fake.state.cart).toBeNull();
  });
  it('reuses Swiggy search results instead of searching again', async () => {
    const c = await signedIn('u-cache');
    await c.req('/api/search', { body: { query: 'burger' } });
    const n1 = fake.state.calls.filter((x) => x.name === 'search_menu').length;
    await c.req('/api/compare', { body: { query: 'burger', priceLive: false } });
    const n2 = fake.state.calls.filter((x) => x.name === 'search_menu').length;
    expect(n2).toBe(n1);
  });
  it('backs off after a Swiggy 429 instead of hammering, and says so', async () => {
    const c = await signedIn('u-429');
    await c.req('/api/session');
    fake.state.http429 = 5;
    const r = await c.req('/api/search', { body: { query: 'fries' } });
    expect(r.status).toBe(429);
    expect(r.json.code).toBe('RATE_LIMITED');
    const before = fake.state.calls.length;
    const left = fake.state.http429;
    const r2 = await c.req('/api/search', { body: { query: 'momos' } });
    expect(r2.json.code).toBe('RATE_LIMITED');
    expect(fake.state.http429).toBe(left); // no request reached Swiggy during the cool-down
    expect(fake.state.calls.length).toBe(before);
  });
});

describe('cart = the Swiggy cart', () => {
  it('adds, increases, decreases and removes items, always showing what Swiggy returns', async () => {
    const c = await signedIn('u-cart');
    let r = await c.req('/api/cart/items', { body: { restaurantId: 'r1', restaurantName: 'Burger Hut', menuItemId: 'i1', name: 'Aloo Tikki Burger' } });
    expect(r.status).toBe(200);
    expect(r.json.itemCount).toBe(1);
    expect(r.json.restaurant.id).toBe('r1');
    expect(r.json.bill.itemTotal).toBe(69);
    r = await c.req('/api/cart/items', { body: { restaurantId: 'r1', restaurantName: 'Burger Hut', menuItemId: 'i1', name: 'Aloo Tikki Burger' } });
    expect(r.json.items[0].quantity).toBe(2);
    expect(r.json.bill.itemTotal).toBe(138);
    r = await c.req('/api/cart/items', { body: { restaurantId: 'r1', restaurantName: 'Burger Hut', menuItemId: 'f1', name: 'Peri Fries' } });
    expect(r.json.items).toHaveLength(2);
    const key = r.json.items.find((i: any) => i.menuItemId === 'i1').key;
    r = await c.req('/api/cart/items', { method: 'PATCH', body: { key, quantity: 1 } });
    expect(r.json.bill.itemTotal).toBe(69 + 79);
    r = await c.req('/api/cart/items', { method: 'PATCH', body: { key, quantity: 0 } });
    expect(r.json.items.map((i: any) => i.menuItemId)).toEqual(['f1']);
    // Fresh read after "refresh": same state, straight from Swiggy.
    r = await c.req('/api/cart');
    expect(r.json.itemCount).toBe(1);
    expect(fake.state.cart?.items).toEqual([{ menu_item_id: 'f1', quantity: 1 }]);
    const lastKey = r.json.items[0].key;
    r = await c.req('/api/cart/items', { method: 'PATCH', body: { key: lastKey, quantity: 0 } });
    expect(r.json.empty).toBe(true);
    expect(fake.state.cart).toBeNull();
  });
  it('never silently replaces another restaurant\'s cart', async () => {
    const c = await signedIn('u-cart2');
    await c.req('/api/cart/items', { body: { restaurantId: 'r1', restaurantName: 'Burger Hut', menuItemId: 'i1', name: 'Aloo Tikki Burger' } });
    const r = await c.req('/api/cart/items', { body: { restaurantId: 'r2', restaurantName: 'Campus Grill', menuItemId: 'i2', name: 'Classic Aloo Burger' } });
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('CART_OTHER_RESTAURANT');
    expect(fake.state.cart?.restaurantId).toBe('r1');
    const r2 = await c.req('/api/cart/items', { body: { restaurantId: 'r2', restaurantName: 'Campus Grill', menuItemId: 'i2', name: 'Classic Aloo Burger', replace: true } });
    expect(r2.json.restaurant.id).toBe('r2');
    // With items in the cart, comparisons don't touch it: they fall back to estimates from real bills.
    const cmp = await c.req('/api/compare', { body: { query: 'burger' } });
    expect(cmp.json.priced).toBe(false);
    expect(cmp.json.pricingBlockedReason).toMatch(/already has items/);
    expect(cmp.json.options.find((o: any) => o.restaurant.id === 'r2').estimate.toPay).toBeGreaterThan(59);
    expect(fake.state.cart?.restaurantId).toBe('r2');
    const cl = await c.req('/api/cart', { method: 'DELETE' });
    expect(cl.json.empty).toBe(true);
  });
  it('asks for choices when Swiggy needs add-ons', async () => {
    const c = await signedIn('u-cart3');
    fake.state.addonItems = ['i2'];
    try {
      const r = await c.req('/api/cart/items', { body: { restaurantId: 'r2', restaurantName: 'Campus Grill', menuItemId: 'i2', name: 'Classic Aloo Burger' } });
      expect(r.status).toBe(422);
      expect(r.json.code).toBe('NEEDS_CHOICES');
      expect(fake.state.cart).toBeNull();
    } finally { fake.state.addonItems = []; }
  });
});

describe('smart discovery', () => {
  it('similar but cheaper explains what is shared and what differs', async () => {
    const c = await signedIn('u-sim');
    const r = await c.req('/api/similar', { body: { name: 'Aloo Tikki Burger', price: 69, menuItemId: 'i1', isVeg: true } });
    expect(r.status).toBe(200);
    const o = r.json.options.find((x: any) => x.hit.menuItemId === 'i2');
    expect(o.saving).toBe(10);
    expect(o.shared).toEqual(expect.arrayContaining(['aloo', 'burger']));
    expect(r.json.options.every((x: any) => x.hit.price < 69)).toBe(true);
  });
  it('best meal for a budget stays within it and leaves room for charges', async () => {
    const c = await signedIn('u-budget');
    const r = await c.req('/api/budget-meal', { body: { budget: 200, people: 2, query: 'burger' } });
    expect(r.status).toBe(200);
    expect(r.json.plans.length).toBeGreaterThan(0);
    for (const p of r.json.plans) expect(p.menuTotal).toBeLessThanOrEqual(150);
    expect(r.json.plans[0].lines[0].quantity).toBe(2);
  });
  it('quotes one exact Swiggy bill and clears the temporary cart', async () => {
    const c = await signedIn('u-quote');
    const r = await c.req('/api/quote', { body: { restaurantId: 'r2', restaurantName: 'Campus Grill', items: [{ menuItemId: 'i2', name: 'Classic Aloo Burger', quantity: 2 }] } });
    expect(r.json.bill.itemTotal).toBe(118);
    expect(fake.state.cart).toBeNull();
  });
  it('saves and removes favourite dishes', async () => {
    const c = await signedIn('u-fav');
    let r = await c.req('/api/favourites', { body: { kind: 'dish', refId: 'i1', name: 'Aloo Tikki Burger', restaurantId: 'r1', restaurantName: 'Burger Hut', price: 69 } });
    expect(r.json).toHaveLength(1);
    r = await c.req('/api/favourites', { body: { kind: 'dish', refId: 'i1', name: 'Aloo Tikki Burger', price: 65 } });
    expect(r.json).toHaveLength(1);
    expect(r.json[0].price).toBe(65);
    r = await c.req(`/api/favourites/${r.json[0].id}`, { method: 'DELETE' });
    expect(r.json).toHaveLength(0);
  });
});
