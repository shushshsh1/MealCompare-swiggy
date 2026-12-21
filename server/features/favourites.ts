// Saved dishes and restaurants. Stores only what Swiggy showed (ids, names, last seen menu price, image URL).
import { getDb } from '../db/index.js';
import { randomId } from '../security/crypto.js';
import type { Favourite } from '../../shared/types.js';

const row = (r: any): Favourite => ({
  id: r.id, kind: r.kind, refId: r.ref_id, name: r.name, restaurantId: r.restaurant_id, restaurantName: r.restaurant_name,
  price: r.price, imageUrl: r.image_url, createdAt: r.created_at,
});

export function listFavourites(userKey: string): Favourite[] {
  return (getDb().prepare('SELECT * FROM favourites WHERE user_key = ? ORDER BY created_at DESC LIMIT 100').all(userKey) as any[]).map(row);
}

export function saveFavourite(userKey: string, f: Omit<Favourite, 'id' | 'createdAt'>): Favourite[] {
  getDb().prepare(`INSERT INTO favourites (id, user_key, kind, ref_id, name, restaurant_id, restaurant_name, price, image_url, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_key, kind, ref_id) DO UPDATE SET name = excluded.name, price = excluded.price, image_url = excluded.image_url`)
    .run(randomId(12), userKey, f.kind, f.refId, f.name, f.restaurantId, f.restaurantName, f.price, f.imageUrl, Date.now());
  return listFavourites(userKey);
}

export function removeFavourite(userKey: string, id: string): Favourite[] {
  getDb().prepare('DELETE FROM favourites WHERE user_key = ? AND (id = ? OR ref_id = ?)').run(userKey, id, id);
  return listFavourites(userKey);
}
