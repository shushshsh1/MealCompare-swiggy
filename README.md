# MealCompare for Swiggy Food

**Team SCC · Swiggy Food for Thought 2.0 prototype.** MealCompare is a proposed feature *inside* Swiggy Food. A student searches for a dish rather than a restaurant, and sees the **final payable bill** at nearby kitchens up front: item total, delivery, taxes and charges, and the best coupon. Results are grouped into Lowest Payable, Popular Picks, Fastest and (when Swiggy gives distances) Nearest.

All Swiggy data comes live from Swiggy's official **Food MCP server** (`https://mcp.swiggy.com/food`), signed in with the student's own Swiggy account. There is no sample catalogue. When Swiggy doesn't provide a data point, the app says so.

> This is a student prototype. It is not an official Swiggy product, and it has not been embedded in Swiggy or granted production access.

---

## Run it locally

Requires **Node.js 22.13 or newer** (uses the built-in `node:sqlite`).

```bash
git clone <this repo> && cd MealCompare
npm install
cp .env.example .env
# put a random secret in .env:
node -e "console.log('SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))" >> .env
npm run dev
```

1. Open **http://localhost:3000**. Use exactly this address: Swiggy accepts `localhost` sign-in redirects without approval.
2. Click **Continue with Swiggy** and sign in with your phone number and OTP on Swiggy's own page.
3. Choose a delivery address. MealCompare uses the addresses saved in your Swiggy account.
4. Search for a dish (e.g. `veg burger under 150`). Pick a flavour, then tap **Compare final prices**.
5. To see real final bills, tap **Allow and show final bills**. MealCompare then briefly uses your Swiggy cart, **only when it is empty**, and always clears it afterwards. If your cart already has items, it is never touched.

Production build:

```bash
npm run build
NODE_ENV=production SESSION_SECRET=... npm start
```

Other commands: `npm test` runs the automated tests, and `npm run lint` runs the type check.

---

## What each feature does, and where the data comes from

| Feature | Status | Source |
|---|---|---|
| Swiggy sign-in (OAuth 2.1 + PKCE, phone OTP) | Working | Swiggy auth server; token encrypted (AES-256-GCM) in the server DB, never sent to the browser |
| Dish-first search with flavour picker (e.g. Aloo / Chicken / Crispy) | Working | `search_menu` (3 pages in parallel), `search_restaurants` |
| Natural-language intent ("under ₹150", "in 25 mins", "veg", "no onion") | Working (rules); AI with `GEMINI_API_KEY` | Built-in parser; optional Gemini |
| Final payable bill per kitchen | Working | `update_food_cart` in an empty cart, then `fetch_food_coupons`, `apply_food_coupon` and `flush_food_cart` |
| Lowest Payable / Popular Picks / Fastest / Nearest | Working | Swiggy bills, ratings and rating counts, ETAs, distances |
| Saver Mode (Super Saver / Balanced / Convenience) | Working | Re-ranks instantly, without new Swiggy calls |
| Compare My Usual Order (whole basket per kitchen) | Working | Same as the bill pricing, for several items |
| Smart Offer Optimiser ("add ₹X to unlock Y") with real add-on items | Working | Swiggy coupon terms + `get_restaurant_menu` |
| Cheaper Twin on reorder | Working | `get_food_orders` + live re-pricing |
| Weekly food budget | Working | Spend this week from your real Swiggy orders (IST, Monday start) |
| Group order + bill split (equal or by item) | Working | One host prices the group cart via Swiggy, and the split adds up exactly to Swiggy's to-pay |
| Send to Swiggy cart (checkout in the Swiggy app) | Working | `update_food_cart`; never places an order |
| Sponsored placements | Working | Only listings Swiggy itself marks "(Ad)", shown separately and labelled |
| Partner off-peak promotions | Working (admin console) | Shown only while Swiggy actually offers the coupon at that outlet |
| Campus Trends | Hidden until real data exists | Aggregated MealCompare searches; shown only when 5+ distinct students are in a slot |
| Student Saver Pass | Request only | Records the request (email domain only). No benefit is applied, because that needs Swiggy's authorisation |
| Insights (business analytics) | Working | Funnel, conversion, nudges and Saver Mode usage, from the app's own event log |
| Ordering from MealCompare | Off by design | `place_food_order` exists, but is disabled unless `ENABLE_ORDER_PLACEMENT=true` |

## How live pricing stays safe

- Swiggy works out delivery, taxes and coupons only inside a cart, so MealCompare uses the student's cart **only with consent**, **only when it is empty**, one kitchen at a time behind a lock, and **always flushes it** (with retries). If Swiggy refuses even the retries (rate limit), MealCompare remembers that restaurant and clears it at the next cart check, but only if the cart still holds exactly that restaurant.
- Only the top 5 kitchens are priced live (`MAX_PRICED_OUTLETS`). The set always includes the cheapest, the most popular and the fastest. The rest show menu prices and are labelled that way.
- Some dishes need add-on or size choices before Swiggy will price them. Those show the menu price with a note, and the next kitchen is priced instead.
- Kitchens rated below 3.8★ (`QUALITY_FLOOR`) are left out, so a poor kitchen never wins on price alone.

## Architecture

```
src/            React 19 + Tailwind 4 UI (Swiggy Food look; mobile bottom nav, desktop top nav)
  screens/      Home, Search, Compare, Usual, Reorder, Group, Me, Assistant, Insights, Partner, SignIn
  ui/           kit (cards, sheets, chips), bill breakdown, Saver Mode, live MCP trace
server/
  swiggy/       oauth.ts (sign-in), mcpClient.ts (MCP client, tool discovery, schema checks), food.ts (Food tools)
  compare/      engine.ts (pure ranking/pricing logic), service.ts (discovery -> live bills -> ranking)
  features/     profile (prefs, budget, usuals, Saver Pass), groups, promotions, analytics, events
  ai/intent.ts  rules parser + optional Gemini
  db/           node:sqlite with migrations (MealCompare's own data only)
  routes/       /auth, /api, /admin
shared/types.ts API types shared by client and server
tests/          vitest: engine, intent, and API tests against a fake MCP server built from Swiggy's real tool schemas
```

Tools are discovered at runtime with `tools/list`. Every call is checked against that tool's input schema, and a missing tool shows a clear "not available" state. The **Live Swiggy MCP** chip on each screen opens the real calls with their timings.

## Configuration

See `.env.example`. Key settings:
- `SESSION_SECRET`: required in production.
- `GEMINI_API_KEY`: optional.
- `ADMIN_TOKEN`: enables the partner console.
- `ENABLE_ORDER_PLACEMENT`: default `false`.

## What still needs Swiggy

- **Hosting on a public URL:** Swiggy must allowlist the redirect URI (Builders Club production access). Localhost works today.
- **Student Saver Pass benefits:** need an agreement with Swiggy.
- **Exact bills for dishes with mandatory add-ons:** the MCP needs the add-on choices.
- **Rate limits:** Swiggy limits MCP requests per account. The app shows a "try again in a minute" message when that happens.
