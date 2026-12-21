// A local stand-in for the Swiggy Food MCP server, speaking real MCP (Streamable HTTP) with the tool schemas
// captured from the live server (tests/fixtures). Used only by automated tests, never by the app.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const TOOLS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/swiggy-food-tools.json'), 'utf8'));

export interface FakeState {
  cart: { restaurantId: string; items: { menu_item_id: string; quantity: number }[]; coupon: string | null } | null;
  calls: { name: string; args: any }[];
  hideTools: string[];
  /** Items that need add-on choices: update_food_cart answers like live Swiggy does (INVALID_ADDON). */
  addonItems: string[];
  /** Number of upcoming flush_food_cart calls that fail (simulates a Swiggy rate limit). */
  flushFailures: number;
  /** Number of upcoming HTTP requests answered with 429 Too Many Requests. */
  http429: number;
}

const MENU = [
  { name: 'Aloo Tikki Burger', price: 69, isVeg: true, menu_item_id: 'i1', inStock: 1, restaurant_id: 'r1', restaurant_name: 'Burger Hut', restaurant_rating: '4.4', restaurant_rating_count: '12K+', deliveryTimeMinutes: 35, deliveryTimeRange: '30-35 MINS', distanceKm: 3.1 },
  { name: 'Classic Aloo Burger', price: 59, isVeg: true, menu_item_id: 'i2', inStock: 1, restaurant_id: 'r2', restaurant_name: 'Campus Grill', restaurant_rating: '4.0', restaurant_rating_count: '900', deliveryTimeMinutes: 20, deliveryTimeRange: '15-20 MINS', distanceKm: 1.2 },
  { name: 'Paneer Burger', price: 129, isVeg: true, menu_item_id: 'i3', inStock: 1, restaurant_id: 'r3', restaurant_name: 'Low Rated', restaurant_rating: '3.2', deliveryTimeMinutes: 25, distanceKm: 2 },
  { name: 'Peri Fries', price: 79, isVeg: true, menu_item_id: 'f1', inStock: 1, restaurant_id: 'r1', restaurant_name: 'Burger Hut', restaurant_rating: '4.4', deliveryTimeMinutes: 35, distanceKm: 3.1 },
  { name: 'Salted Fries', price: 49, isVeg: true, menu_item_id: 'f2', inStock: 1, restaurant_id: 'r2', restaurant_name: 'Campus Grill', restaurant_rating: '4.0', deliveryTimeMinutes: 20, distanceKm: 1.2 },
  { name: 'Smash Burger', price: 99, isVeg: false, menu_item_id: 'a1', inStock: 1, restaurant_id: 'ad1', restaurant_name: 'Ad Burgers', restaurant_rating: '4.5', deliveryTimeMinutes: 25, distanceKm: 2 },
];
const PRICE = new Map(MENU.map((m) => [m.menu_item_id, m.price]));
const COUPONS: Record<string, any[]> = {
  r1: [{ id: 'HUT30', applicable: true, title: 'Flat ₹30 off', description: 'above ₹50' }, { id: 'HUT100', applicable: false, title: 'Flat ₹100 off', description: 'on orders above ₹199' }],
  r2: [{ id: 'OFFPEAK', applicable: true, title: 'Study break ₹20 off', description: '' }],
};

function cartView(s: FakeState) {
  if (!s.cart) return { statusCode: 0, data: null, addressId: 'addr1' };
  const itemTotal = s.cart.items.reduce((a, i) => a + (PRICE.get(i.menu_item_id) || 0) * i.quantity, 0);
  const coupon = s.cart.coupon ? (COUPONS[s.cart.restaurantId] || []).find((c) => c.id === s.cart!.coupon) : null;
  const disc = coupon ? Number(/₹(\d+)/.exec(coupon.title)![1]) : 0;
  const delivery = s.cart.restaurantId === 'r2' ? 0 : 35;
  const taxes = Math.round(itemTotal * 0.05 * 100) / 100 + 10;
  return {
    data: {
      cart_id: 'c1', restaurant: { id: s.cart.restaurantId, name: s.cart.restaurantId },
      items: s.cart.items.map((i) => ({ menu_item_id: i.menu_item_id, name: MENU.find((m) => m.menu_item_id === i.menu_item_id)!.name, quantity: i.quantity, final_price: (PRICE.get(i.menu_item_id) || 0) * i.quantity })),
      item_count: s.cart.items.length,
      pricing: { item_total: itemTotal, delivery_charge: delivery, delivery_charge_strikeoff: delivery ? null : 35, taxes_and_charges: taxes, to_pay: itemTotal + delivery + taxes - disc },
      offers: { coupon_applied: s.cart.coupon, coupon_discount: disc, free_delivery_applied: delivery === 0 },
    },
    addressId: 'addr1',
  };
}

function handle(s: FakeState, name: string, a: any): any {
  switch (name) {
    case 'get_addresses': return { addresses: [{ id: 'addr1', addressLine: 'Room 1, Hostel 4, New Delhi, Delhi 110016, India', addressTag: 'Hostel', addressCategory: 'Other' }], resolution: { defaultAddressId: 'addr1' } };
    case 'search_menu': {
      const q = String(a.query).toLowerCase().split(' ').pop()!.replace(/s$/, '');
      const items = MENU.filter((m) => m.name.toLowerCase().includes(q) && (!a.vegFilter || m.isVeg) && (!a.restaurantIdOfAddedItem || m.restaurant_id === a.restaurantIdOfAddedItem));
      return { items: a.offset ? [] : items, totalItems: items.length, hasMore: false };
    }
    case 'search_restaurants': return { restaurants: [{ id: 'r1', name: 'Burger Hut', avgRating: 4.4, totalRatings: '12K+', deliveryTimeMinutes: 35, distanceKm: 3.1, availabilityStatus: 'OPEN' }, { id: 'ad1', name: 'Ad Burgers (Ad)', avgRating: 4.5, availabilityStatus: 'OPEN' }], dishes: [] };
    case 'get_food_cart': return cartView(s);
    case 'update_food_cart':
      if ((a.cartItems || []).some((i: any) => s.addonItems.includes(i.menu_item_id))) {
        return { statusCode: 1, statusMessage: 'Restaurant may have removed the item(s) from their menu.', errorCodes: ['INVALID_ADDON'], successful: false, data: null };
      }
      s.cart = { restaurantId: a.restaurantId, items: a.cartItems, coupon: null };
      return { data: cartView(s).data };
    case 'fetch_food_coupons': return { coupon_sections: [{ coupons: COUPONS[a.restaurantId] || [] }] };
    case 'apply_food_coupon':
      if (!s.cart) return { success: false, error: { message: 'Cart is empty' } };
      s.cart.coupon = a.couponCode;
      return { data: cartView(s).data };
    case 'flush_food_cart':
      if (s.flushFailures > 0) { s.flushFailures--; return { success: false, error: { message: 'Cart service temporarily unavailable' } }; }
      s.cart = null; return { message: 'Cart cleared' };
    case 'get_food_orders': return { orders: [{ orderId: 'o1', restaurantId: 'r1', restaurantName: 'Burger Hut', orderTotal: '₹180', orderStatus: 'Delivered', orderType: 'regular', orderedItems: 'Aloo Tikki Burger (1)', orderedTime: new Date(Date.now() - 3600_000).toISOString(), isActiveOrder: false, actions: [] }] };
    case 'get_restaurant_menu': return { categories: [{ title: 'Desserts', items: [{ id: 'd1', name: 'Brownie', price: 89, inStock: 1, isVeg: true }, { id: 'd2', name: 'Cookie', price: 25, inStock: 1, isVeg: true }] }] };
    default: return { success: false, error: { message: `unexpected tool ${name}` } };
  }
}

export async function startFakeSwiggy(port: number) {
  const state: FakeState = { cart: null, calls: [], hideTools: [], addonItems: [], flushFailures: 0, http429: 0 };
  const server = http.createServer(async (req, res) => {
    if (!req.url?.startsWith('/food')) { res.statusCode = 404; return res.end(); }
    if (state.http429 > 0 && req.method === 'POST') { state.http429--; res.statusCode = 429; return res.end('Too Many Requests'); }
    if (req.headers.authorization !== 'Bearer good-token') { res.statusCode = 401; res.setHeader('content-type', 'application/json'); return res.end('{"error":"invalid_token"}'); }
    const mcp = new Server({ name: 'fake-swiggy-food', version: '0.0.1' }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.filter((t: any) => !state.hideTools.includes(t.name)) }));
    mcp.setRequestHandler(CallToolRequestSchema, async (r) => {
      state.calls.push({ name: r.params.name, args: r.params.arguments });
      const out = handle(state, r.params.name, r.params.arguments || {});
      if (out?.success === false) return { isError: true, content: [{ type: 'text', text: JSON.stringify(out) }] };
      return { structuredContent: { success: true, data: out }, content: [{ type: 'text', text: 'ok' }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void mcp.close(); });
    await mcp.connect(transport);
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { void transport.handleRequest(req, res, body ? JSON.parse(body) : undefined); });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return { state, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
