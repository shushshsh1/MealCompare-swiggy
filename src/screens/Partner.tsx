// Partner console (Swiggy ops): schedule restaurant-funded off-peak offers backed by real Swiggy coupon codes.
import { useState, type FormEvent } from 'react';
import { Lock, Trash2 } from 'lucide-react';
import { Button, Empty, ErrorNote, InfoNote, SectionTitle, Toggle } from '../ui/kit';

interface Promo { id: string; restaurant_id: string; restaurant_name: string; coupon_code: string; headline: string; start_minute: number; end_minute: number; active: number }

async function adminApi<T>(token: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const r = await fetch(`/api/admin${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-MealCompare': '1', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export default function Partner() {
  const [token, setToken] = useState('');
  const [authed, setAuthed] = useState(false);
  const [list, setList] = useState<Promo[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ restaurantId: '', restaurantName: '', couponCode: '', headline: '', start: '15:00', end: '18:00' });

  const login = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setList(await adminApi<Promo[]>(token, '/promotions')); setAuthed(true); } catch (x) { setErr((x as Error).message); }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setList(await adminApi<Promo[]>(token, '/promotions', 'POST', f)); setF({ ...f, restaurantId: '', restaurantName: '', couponCode: '', headline: '' }); } catch (x) { setErr((x as Error).message); }
  };
  const input = 'h-11 w-full rounded-xl border border-line px-3 text-[14px] font-semibold outline-none focus:border-ink';

  if (!authed) {
    return (
      <div className="mx-auto max-w-md py-8">
        <h1 className="text-[24px] font-extrabold text-ink">Partner console</h1>
        <p className="mb-5 mt-1 text-[14px] text-mute">For Swiggy campus ops: schedule restaurant-funded off-peak offers. Needs the console token set on the server.</p>
        <form onSubmit={login} className="space-y-3">
          <input className={input} type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Console token" aria-label="Console token" />
          <Button className="w-full" disabled={!token}><Lock size={16} />Open console</Button>
        </form>
        {err && <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>}
      </div>
    );
  }
  return (
    <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[400px_minmax(0,1fr)]">
      <form onSubmit={create} className="space-y-3 rounded-3xl border border-line p-5">
        <SectionTitle>New off-peak offer</SectionTitle>
        <InfoNote>The coupon must already exist on Swiggy for this restaurant. Students only see it in the window, and only when Swiggy’s own coupon check says it is offered.</InfoNote>
        <input className={input} value={f.restaurantId} onChange={(e) => setF({ ...f, restaurantId: e.target.value })} placeholder="Swiggy restaurant id (e.g. 253709)" aria-label="Restaurant id" />
        <input className={input} value={f.restaurantName} onChange={(e) => setF({ ...f, restaurantName: e.target.value })} placeholder="Restaurant name" aria-label="Restaurant name" />
        <input className={`${input} uppercase`} value={f.couponCode} onChange={(e) => setF({ ...f, couponCode: e.target.value })} placeholder="Swiggy coupon code" aria-label="Coupon code" />
        <input className={input} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} placeholder="Headline (e.g. Study-break combo deal)" aria-label="Headline" />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[12px] font-bold text-mute">From (IST)<input className={input} type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
          <label className="text-[12px] font-bold text-mute">To (IST)<input className={input} type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        </div>
        <Button className="w-full" disabled={!f.restaurantId || !f.couponCode || !f.headline}>Schedule offer</Button>
        {err && <ErrorNote>{err}</ErrorNote>}
      </form>
      <section>
        <SectionTitle>Scheduled offers</SectionTitle>
        {list.length === 0 ? <Empty title="No offers scheduled" body="Offers you create appear here." /> : (
          <ul className="space-y-2">
            {list.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-line p-4">
                <div className="min-w-0 flex-1"><p className="truncate font-extrabold text-ink">{p.headline}</p><p className="truncate text-[13px] text-mute">{p.restaurant_name} ({p.restaurant_id}) · {p.coupon_code} · {hhmm(p.start_minute)}–{hhmm(p.end_minute)} IST</p></div>
                <Toggle checked={!!p.active} onChange={async (v) => setList(await adminApi<Promo[]>(token, `/promotions/${p.id}`, 'PATCH', { active: v }))} label="Active" />
                <button aria-label="Delete offer" onClick={async () => setList(await adminApi<Promo[]>(token, `/promotions/${p.id}`, 'DELETE'))} className="p-2 text-mute hover:text-nonveg"><Trash2 size={17} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
