// Migration 003: saved dishes and restaurants (per Swiggy account, identified by the hashed user key).
export default `
CREATE TABLE IF NOT EXISTS favourites (
  id TEXT PRIMARY KEY,
  user_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dish', 'restaurant')),
  ref_id TEXT NOT NULL,
  name TEXT NOT NULL,
  restaurant_id TEXT,
  restaurant_name TEXT,
  price REAL,
  image_url TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_key, kind, ref_id)
);
CREATE INDEX IF NOT EXISTS favourites_user ON favourites (user_key, created_at);
`;
