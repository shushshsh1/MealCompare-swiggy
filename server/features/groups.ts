// Group ordering + bill split. Swiggy carts hold one restaurant, so a group picks one outlet; members add real
// menu items from that outlet; the host gets Swiggy's live bill and the split reconciles to Swiggy's to_pay.
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { randomId } from '../security/crypto.js';
import { splitBill } from '../compare/engine.js';
import type { Bill, GroupItem, GroupState } from '../../shared/types.js';

const code = () => Array.from(crypto.randomBytes(6)).map((b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');

export function createGroup(hostKey: string, hostName: string, title: string) {
  const id = randomId(10);
  const c = code();
  const db = getDb();
  db.prepare('INSERT INTO groups_ (id, code, host_user_key, title, created_at) VALUES (?,?,?,?,?)').run(id, c, hostKey, title.trim().slice(0, 60) || 'Hostel order', Date.now());
  db.prepare('INSERT INTO group_members (id, group_id, user_key, display_name, joined_at) VALUES (?,?,?,?,?)').run(randomId(8), id, hostKey, hostName.trim().slice(0, 30) || 'Host', Date.now());
  return c;
}

function row(codeOrId: string) {
  return getDb().prepare('SELECT * FROM groups_ WHERE code = ? OR id = ?').get(codeOrId.toUpperCase(), codeOrId) as any;
}

export function joinGroup(c: string, userKey: string, name: string) {
  const g = row(c);
  if (!g) throw new Error('No group with that code');
  if (g.status !== 'open') throw new Error('This group order is locked');
  getDb().prepare('INSERT OR IGNORE INTO group_members (id, group_id, user_key, display_name, joined_at) VALUES (?,?,?,?,?)').run(randomId(8), g.id, userKey, name.trim().slice(0, 30) || 'Friend', Date.now());
  return g.code as string;
}

export function setRestaurant(c: string, userKey: string, r: { id: string; name: string }) {
  const g = row(c);
  if (!g || g.host_user_key !== userKey) throw new Error('Only the host can choose the restaurant');
  if (g.status !== 'open') throw new Error('Group is locked');
  if (g.restaurant_id && g.restaurant_id !== r.id) getDb().prepare('DELETE FROM group_items WHERE group_id = ?').run(g.id);
  getDb().prepare('UPDATE groups_ SET restaurant_id = ?, restaurant_name = ?, last_bill = NULL WHERE id = ?').run(r.id || null, r.id ? r.name.slice(0, 80) : null, g.id);
}

export function addItem(c: string, userKey: string, it: { menuItemId: string; name: string; unitPrice: number; quantity: number }) {
  const g = row(c);
  if (!g) throw new Error('Group not found');
  if (g.status !== 'open') throw new Error('Group is locked');
  if (!g.restaurant_id) throw new Error('Host has not picked a restaurant yet');
  const m = getDb().prepare('SELECT id FROM group_members WHERE group_id = ? AND user_key = ?').get(g.id, userKey) as { id: string } | undefined;
  if (!m) throw new Error('Join the group first');
  const q = Math.max(1, Math.min(10, Math.round(it.quantity)));
  getDb().prepare('INSERT INTO group_items (id, group_id, member_id, menu_item_id, name, unit_price, quantity, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(randomId(8), g.id, m.id, it.menuItemId, it.name.slice(0, 80), it.unitPrice, q, Date.now());
  getDb().prepare('UPDATE groups_ SET last_bill = NULL WHERE id = ?').run(g.id);
}

export function removeItem(c: string, userKey: string, itemId: string) {
  const g = row(c);
  if (!g || g.status !== 'open') throw new Error('Group is locked');
  const it = getDb().prepare('SELECT gi.id, gm.user_key FROM group_items gi JOIN group_members gm ON gm.id = gi.member_id WHERE gi.id = ? AND gi.group_id = ?').get(itemId, g.id) as any;
  if (!it || (it.user_key !== userKey && g.host_user_key !== userKey)) throw new Error('You can only remove your own items');
  getDb().prepare('DELETE FROM group_items WHERE id = ?').run(itemId);
  getDb().prepare('UPDATE groups_ SET last_bill = NULL WHERE id = ?').run(g.id);
}

export function setSplitMode(c: string, userKey: string, mode: 'proportional' | 'equal') {
  const g = row(c);
  if (!g || g.host_user_key !== userKey) throw new Error('Only the host can change the split');
  getDb().prepare('UPDATE groups_ SET split_mode = ? WHERE id = ?').run(mode === 'equal' ? 'equal' : 'proportional', g.id);
}

export function saveBill(c: string, bill: Bill | null, status?: 'locked' | 'handed_off') {
  const g = row(c);
  getDb().prepare('UPDATE groups_ SET last_bill = ?, status = COALESCE(?, status) WHERE id = ?').run(bill ? JSON.stringify(bill) : null, status ?? null, g.id);
}

export function cartLinesFor(c: string) {
  const g = row(c);
  const items = getDb().prepare('SELECT menu_item_id, name, SUM(quantity) q FROM group_items WHERE group_id = ? GROUP BY menu_item_id, name').all(g.id) as any[];
  return { restaurant: g.restaurant_id ? { id: g.restaurant_id as string, name: g.restaurant_name as string } : null, lines: items.map((i) => ({ menuItemId: i.menu_item_id, name: i.name, quantity: Number(i.q) })), hostKey: g.host_user_key as string };
}

export function groupState(c: string, userKey: string): GroupState {
  const g = row(c);
  if (!g) throw new Error('Group not found');
  const db = getDb();
  const members = db.prepare('SELECT * FROM group_members WHERE group_id = ? ORDER BY joined_at').all(g.id) as any[];
  const items = (db.prepare('SELECT * FROM group_items WHERE group_id = ? ORDER BY created_at').all(g.id) as any[]).map<GroupItem>((i) => ({
    id: i.id, memberId: i.member_id, menuItemId: i.menu_item_id, name: i.name, unitPrice: i.unit_price, quantity: i.quantity,
  }));
  const bill: Bill | null = g.last_bill ? JSON.parse(g.last_bill) : null;
  const mList = members.map((m) => ({ id: m.id, name: m.display_name, isHost: m.user_key === g.host_user_key, isYou: m.user_key === userKey }));
  return {
    id: g.id, code: g.code, title: g.title, status: g.status,
    restaurant: g.restaurant_id ? { id: g.restaurant_id, name: g.restaurant_name } : null,
    members: mList, items, bill, splitMode: g.split_mode,
    shares: bill ? splitBill(bill, items, mList, g.split_mode) : [],
    youAreHost: g.host_user_key === userKey,
  };
}

export function isMember(c: string, userKey: string) {
  const g = row(c);
  return !!g && !!getDb().prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_key = ?').get(g.id, userKey);
}
