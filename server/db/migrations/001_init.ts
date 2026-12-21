// Migration 001: initial schema. Swiggy stays the source of truth; this DB holds MealCompare state only.
export default `
-- MealCompare schema v1. Swiggy remains the source of truth for restaurants, menus, prices and orders;
-- this database only keeps MealCompare's own state (sessions, preferences, groups, partner config, analytics).
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  swiggy_token_enc TEXT,            -- AES-256-GCM encrypted OAuth tokens; never sent to the browser
  swiggy_client_id TEXT,
  user_key TEXT,                    -- salted hash identifying the Swiggy account (no PII stored)
  selected_address_id TEXT,
  cart_consent INTEGER NOT NULL DEFAULT 0  -- user allowed MealCompare to use an EMPTY Swiggy cart for live bills
);
CREATE TABLE IF NOT EXISTS oauth_pending (
  state TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  verifier TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS preferences (
  user_key TEXT PRIMARY KEY,
  saver_mode TEXT NOT NULL DEFAULT 'balanced',
  veg_only INTEGER NOT NULL DEFAULT 0,
  max_eta_min INTEGER,
  favourite_cuisines TEXT NOT NULL DEFAULT '[]',
  avoid_terms TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS budgets (
  user_key TEXT PRIMARY KEY,
  weekly_limit INTEGER NOT NULL,
  week_starts_on INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS usual_orders (
  id TEXT PRIMARY KEY,
  user_key TEXT NOT NULL,
  name TEXT NOT NULL,
  items TEXT NOT NULL,              -- JSON [{name, quantity, vegOnly}]
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS groups_ (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  host_user_key TEXT NOT NULL,
  title TEXT NOT NULL,
  restaurant_id TEXT,
  restaurant_name TEXT,
  status TEXT NOT NULL DEFAULT 'open',   -- open | locked | handed_off
  split_mode TEXT NOT NULL DEFAULT 'proportional',
  last_bill TEXT,                        -- JSON of last live Swiggy bill
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  user_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  UNIQUE(group_id, user_key)
);
CREATE TABLE IF NOT EXISTS group_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  menu_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit_price REAL NOT NULL,             -- Swiggy menu price at time of adding
  quantity INTEGER NOT NULL,
  variants TEXT,                        -- JSON selection sent to update_food_cart
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,          -- Swiggy restaurant id
  restaurant_name TEXT NOT NULL,
  coupon_code TEXT NOT NULL,            -- must be a real Swiggy coupon; shown only when Swiggy reports it applicable
  headline TEXT NOT NULL,
  start_minute INTEGER NOT NULL,        -- minutes after midnight IST
  end_minute INTEGER NOT NULL,
  days TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS saver_pass_requests (
  user_key TEXT PRIMARY KEY,
  institution TEXT NOT NULL,
  student_email_domain TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_swiggy_authorisation',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_key TEXT,
  session_id TEXT,
  type TEXT NOT NULL,
  query TEXT,
  area TEXT,                            -- coarse area from the Swiggy address (no street/flat)
  payload TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events(type, ts);
CREATE INDEX IF NOT EXISTS idx_group_items_group ON group_items(group_id);
`;
