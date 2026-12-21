// Compare My Usual Order: build or reuse a multi-item meal and compare its full Swiggy bill across kitchens.
import { useEffect, useState } from 'react';
import { Minus, Plus, Save, ShoppingBag, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { go } from '../lib/router';
import { Button, Empty, ErrorNote, InfoNote, SectionTitle } from '../ui/kit';
import type { PastOrder, UsualOrder } from '../../shared/types';

type Line = { name: string; quantity: number };

export default function Usual() {
  const [lines, setLines] = useState<Line[]>([{ name: '', quantity: 1 }]);
  const [usuals, setUsuals] = useState<UsualOrder[]>([]);
  const [orders, setOrders] = useState<PastOrder[]>([]);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<UsualOrder[]>('/usuals').then(setUsuals).catch((e) => setErr(e.message));
    api<PastOrder[]>('/orders').then(setOrders).catch(() => undefined);
  }, []);

  const valid = lines.filter((l) => l.name.trim());
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const compare = (items: Line[]) => go('/compare', { items: JSON.stringify(items), q: items[0].name });
  const save = async () => {
    setErr(null);
    try { setUsuals(await api<UsualOrder[]>('/usuals', { body: { name: name || valid.map((v) => v.name).join(' + '), items: valid } })); setName(''); }
    catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="min-w-0">
        <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-ink">Compare My Usual Order</h1>
        <p className="mb-5 mt-1 text-[15px] text-mute">Minimum orders, free-delivery thresholds and coupons change with the whole meal. Compare the full bill, not one item.</p>
        <div className="rounded-3xl border border-line p-4 md:p-5">
          <ul className="space-y-2.5">
            {lines.map((l, i) => (
              <li key={i} className="flex items-center gap-2">
                <input value={l.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={['Burger', 'Fries', 'Cold coffee', 'Brownie'][i] || 'Dish'} aria-label={`Dish ${i + 1}`}
                  className="h-12 min-w-0 flex-1 rounded-xl border border-line px-3.5 text-[15px] font-semibold outline-none focus:border-ink" />
                <div className="flex h-12 items-center rounded-xl border border-line">
                  <button aria-label="Less" onClick={() => set(i, { quantity: Math.max(1, l.quantity - 1) })} className="flex h-full w-10 items-center justify-center text-good"><Minus size={16} /></button>
                  <span className="w-6 text-center font-extrabold tabular text-good">{l.quantity}</span>
                  <button aria-label="More" onClick={() => set(i, { quantity: Math.min(10, l.quantity + 1) })} className="flex h-full w-10 items-center justify-center text-good"><Plus size={16} /></button>
                </div>
                <button aria-label="Remove" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="flex h-12 w-10 items-center justify-center text-mute disabled:opacity-30"><X size={18} /></button>
              </li>
            ))}
          </ul>
          {lines.length < 6 && <button onClick={() => setLines((ls) => [...ls, { name: '', quantity: 1 }])} className="mt-3 inline-flex items-center gap-1 text-[14px] font-extrabold text-swiggy"><Plus size={16} />Add another dish</button>}
          <div className="mt-5 grid gap-2 sm:grid-cols-[1fr_auto]">
            <Button disabled={!valid.length} onClick={() => compare(valid)}><ShoppingBag size={18} />Compare whole meal</Button>
            <div className="flex gap-2">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name it (e.g. Exam night)" aria-label="Meal name" className="h-11 min-w-0 flex-1 rounded-xl border border-line px-3 text-sm outline-none focus:border-ink sm:w-48" />
              <Button variant="outline" disabled={!valid.length} onClick={() => void save()} aria-label="Save meal"><Save size={17} /></Button>
            </div>
          </div>
          {err && <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>}
        </div>
        <div className="mt-4"><InfoNote>Kitchens missing more than one of your dishes are left out. Swiggy carts hold one restaurant, so the whole meal is compared kitchen by kitchen.</InfoNote></div>
      </section>

      <aside className="space-y-6">
        <div>
          <SectionTitle>Saved meals</SectionTitle>
          {usuals.length === 0 ? <Empty title="No saved meals yet" body="Save a combo you order often and compare it in one tap." /> : (
            <ul className="space-y-2">
              {usuals.map((u) => (
                <li key={u.id} className="flex items-center gap-2 rounded-2xl border border-line p-3">
                  <button onClick={() => compare(u.items)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate font-extrabold text-ink">{u.name}</span>
                    <span className="block truncate text-[13px] text-mute">{u.items.map((i) => `${i.quantity}× ${i.name}`).join(' + ')}</span>
                  </button>
                  <button aria-label={`Delete ${u.name}`} onClick={async () => setUsuals(await api<UsualOrder[]>(`/usuals/${u.id}`, { method: 'DELETE' }))} className="p-2 text-mute hover:text-nonveg"><Trash2 size={17} /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {orders.length > 0 && (
          <div>
            <SectionTitle>Start from a past Swiggy order</SectionTitle>
            <ul className="space-y-2">
              {orders.slice(0, 5).map((o) => (
                <li key={o.orderId}>
                  <button onClick={() => setLines(o.items.slice(0, 6).map((i) => ({ name: i.name, quantity: i.quantity })))} className="w-full rounded-2xl border border-line p-3 text-left hover:border-swiggy">
                    <span className="block font-bold text-ink">{o.restaurantName}</span>
                    <span className="block truncate text-[13px] text-mute">{o.itemsText}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}
