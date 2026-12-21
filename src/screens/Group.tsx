// Group ordering + bill split on one Swiggy cart. Everyone adds real menu items; the host gets Swiggy's bill.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Crown, Plus, RefreshCw, Search as SearchIcon, Send, Trash2, Users } from 'lucide-react';
import { api, ApiFailure, rupees } from '../api';
import { go } from '../lib/router';
import { BillBreakdown } from '../ui/bill';
import { CartConsentCard, TraceButton } from '../ui/shared';
import { Button, Empty, ErrorNote, Img, InfoNote, Rating, SectionTitle, Spinner, VegMark } from '../ui/kit';
import type { DishSearchResult, GroupState, McpTraceEntry, MenuHit } from '../../shared/types';

export default function Group({ params }: { params: URLSearchParams }) {
  const code = (params.get('code') || '').toUpperCase();
  return code ? <GroupRoom code={code} /> : <GroupStart />;
}

function GroupStart() {
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [join, setJoin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const g = await api<GroupState>('/groups', { body: { name, title } }); go('/group', { code: g.code }); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const doJoin = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const g = await api<GroupState>(`/groups/${encodeURIComponent(join.trim())}/join`, { body: { name } }); go('/group', { code: g.code }); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const input = 'h-12 w-full rounded-xl border border-line px-3.5 text-[15px] font-semibold outline-none focus:border-ink';
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-ink">Group order & bill split</h1>
      <p className="mb-6 mt-1 text-[15px] text-mute">One Swiggy cart for the whole room. Everyone adds their own dishes, and the fees, taxes and discounts are split fairly against Swiggy’s real bill.</p>
      <label className="mb-5 block"><span className="mb-1.5 block text-[13px] font-bold text-ink-2">Your name in the group</span><input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Riya" maxLength={30} /></label>
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      <div className="grid gap-4 md:grid-cols-2">
        <form onSubmit={create} className="rounded-3xl border border-line p-5">
          <p className="text-[17px] font-extrabold text-ink">Start a group</p>
          <input className={`${input} mt-3`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Hostel 4 · late-night order" maxLength={60} aria-label="Group title" />
          <Button className="mt-3 w-full" disabled={busy || !name.trim()}><Users size={18} />Create group</Button>
        </form>
        <form onSubmit={doJoin} className="rounded-3xl border border-line p-5">
          <p className="text-[17px] font-extrabold text-ink">Join with a code</p>
          <input className={`${input} mt-3 uppercase tracking-[0.3em]`} value={join} onChange={(e) => setJoin(e.target.value)} placeholder="ABC123" maxLength={6} aria-label="Group code" />
          <Button variant="dark" className="mt-3 w-full" disabled={busy || !name.trim() || join.trim().length < 6}>Join group</Button>
        </form>
      </div>
      <div className="mt-4"><InfoNote>Each member signs in with their own Swiggy account on this MealCompare deployment. Only the host’s Swiggy cart is used.</InfoNote></div>
    </div>
  );
}

function GroupRoom({ code }: { code: string }) {
  const [g, setG] = useState<GroupState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [trace, setTrace] = useState<McpTraceEntry[]>([]);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [replace, setReplace] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setG(await api<GroupState>(`/groups/${code}`)); setErr(null); }
    catch (e) { setErr((e as Error).message); }
  }, [code]);
  useEffect(() => { void load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [load]);

  const act = async (key: string, fn: () => Promise<GroupState & { trace?: McpTraceEntry[] }>) => {
    setBusy(key); setErr(null);
    try { const r = await fn(); setG(r); if (r.trace) setTrace(r.trace); }
    catch (e) {
      if (e instanceof ApiFailure && e.code === 'CART_CONSENT_REQUIRED') setNeedsConsent(true);
      else if (e instanceof ApiFailure && e.code === 'CART_NOT_EMPTY') setReplace(e.message);
      else setErr((e as Error).message);
    } finally { setBusy(null); }
  };

  if (!g) return err ? <div className="mx-auto max-w-xl"><ErrorNote>{err}</ErrorNote><Button variant="outline" className="mt-4" onClick={() => go('/group')}>Back</Button></div> : <div className="flex justify-center py-20 text-swiggy"><Spinner size={26} /></div>;

  const share = `${location.origin}/#/group?code=${g.code}`;
  const subtotal = g.items.reduce((a, i) => a + i.unitPrice * i.quantity, 0);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[13px] font-bold text-mute">Group order · {g.status === 'handed_off' ? 'sent to Swiggy' : 'open'}</p>
            <h1 className="text-[24px] font-extrabold text-ink">{g.title}</h1>
          </div>
          <button onClick={() => void navigator.clipboard?.writeText(share)} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-left">
            <span><span className="block text-[11px] font-bold text-mute">INVITE CODE</span><span className="block font-mono text-[18px] font-bold tracking-[0.2em] text-ink">{g.code}</span></span>
            <Copy size={16} className="text-mute" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {g.members.map((m) => <span key={m.id} className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-bold ${m.isYou ? 'bg-ink text-white' : 'bg-wash text-ink-2'}`}>{m.isHost && <Crown size={13} className="text-swiggy" />}{m.name}{m.isYou ? ' (you)' : ''}</span>)}
        </div>

        {err && <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>}

        <div className="mt-6">
          {!g.restaurant ? (
            g.youAreHost ? <RestaurantPicker onPick={(r) => act('pick', () => api(`/groups/${g.code}/restaurant`, { method: 'PUT', body: { restaurantId: r.restaurantId, restaurantName: r.restaurantName } }))} />
              : <Empty icon={<Users />} title="Waiting for the host" body="The host picks one restaurant for the group (Swiggy carts hold one restaurant). This page refreshes on its own." />
          ) : (
            <>
              <SectionTitle right={g.youAreHost && g.status === 'open' ? <button onClick={() => act('pick', () => api(`/groups/${g.code}/restaurant`, { method: 'PUT', body: { restaurantId: '', restaurantName: '' } }))} className="text-sm font-bold text-swiggy">Change</button> : null}>
                {g.restaurant.name}
              </SectionTitle>
              {g.status === 'open' && <MenuAdder code={g.code} onAdded={setG} />}
            </>
          )}
        </div>

        <div className="mt-6">
          <SectionTitle>Everyone’s dishes</SectionTitle>
          {g.items.length === 0 ? <p className="text-sm text-mute">Nothing added yet.</p> : (
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {g.items.map((i) => {
                const who = g.members.find((m) => m.id === i.memberId);
                const canRemove = g.status === 'open' && (g.youAreHost || who?.isYou);
                return (
                  <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold text-ink">{i.quantity} × {i.name}</span><span className="text-[12px] text-mute">{who?.name}{who?.isYou ? ' (you)' : ''}</span></span>
                    <span className="tabular font-semibold">{rupees(i.unitPrice * i.quantity)}</span>
                    {canRemove && <button aria-label={`Remove ${i.name}`} onClick={() => act(`rm${i.id}`, () => api(`/groups/${g.code}/items/${i.id}`, { method: 'DELETE' }))} className="p-1.5 text-mute hover:text-nonveg"><Trash2 size={16} /></button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <aside>
        <div className="sticky top-20 space-y-4 rounded-3xl border border-line p-5 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between"><p className="text-[17px] font-extrabold text-ink">Bill & split</p>{trace.length > 0 && <TraceButton trace={trace} />}</div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-wash p-1" role="radiogroup" aria-label="Split mode">
            {(['proportional', 'equal'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={g.splitMode === m} disabled={!g.youAreHost} onClick={() => act('split', () => api(`/groups/${g.code}/split`, { method: 'PUT', body: { mode: m } }))}
                className={`min-h-10 rounded-lg text-[13px] font-bold ${g.splitMode === m ? 'bg-white text-ink shadow' : 'text-mute'}`}>{m === 'proportional' ? 'By what you ordered' : 'Fees split equally'}</button>
            ))}
          </div>
          {g.bill ? (
            <>
              <BillBreakdown bill={g.bill} />
              <ul className="space-y-1.5 border-t border-line pt-3">
                {g.shares.map((s) => (
                  <li key={s.memberId} className="flex items-center justify-between text-[14px]">
                    <span className="font-bold text-ink">{s.name}</span>
                    <span className="text-right"><span className="block text-[16px] font-extrabold tabular">{rupees(s.total)}</span><span className="block text-[11px] text-mute">items {rupees(s.items)} + fees {rupees(s.feesShare)}{s.discountShare ? ` − offer ${rupees(s.discountShare)}` : ''}</span></span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-[13px] text-mute">Menu subtotal {rupees(subtotal)}. {g.youAreHost ? 'Get Swiggy’s bill to split delivery, taxes and offers.' : 'The host will fetch Swiggy’s bill.'}</p>
          )}
          {needsConsent && <CartConsentCard onGranted={() => setNeedsConsent(false)} />}
          {replace && (
            <div className="rounded-2xl border border-line p-3 text-[13px]"><p className="font-bold">{replace}</p><p className="mt-1 text-mute">Replace it with the group order?</p>
              <div className="mt-2 flex gap-2"><Button variant="dark" onClick={() => { setReplace(null); void act('handoff', () => api(`/groups/${g.code}/handoff`, { body: { replaceExisting: true } })); }}>Replace</Button><Button variant="outline" onClick={() => setReplace(null)}>Cancel</Button></div></div>
          )}
          {g.youAreHost && g.status === 'open' && (
            <div className="grid gap-2">
              <Button variant="outline" disabled={!g.items.length || !!busy} onClick={() => void act('price', () => api(`/groups/${g.code}/price`, { body: {} }))}>{busy === 'price' ? <Spinner /> : <RefreshCw size={16} />}Get Swiggy bill</Button>
              <Button disabled={!g.bill || !!busy} onClick={() => void act('handoff', () => api(`/groups/${g.code}/handoff`, { body: {} }))}>{busy === 'handoff' ? <Spinner /> : <Send size={16} />}Send to my Swiggy cart</Button>
            </div>
          )}
          {g.status === 'handed_off' && <InfoNote tone="green">Sent to {g.members.find((m) => m.isHost)?.name}’s Swiggy cart. The host pays in the Swiggy app; settle your share with them.</InfoNote>}
        </div>
      </aside>
    </div>
  );
}

function RestaurantPicker({ onPick }: { onPick: (h: MenuHit) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<DishSearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const search = async (e: FormEvent) => {
    e.preventDefault(); if (!q.trim()) return;
    setBusy(true); setErr(null);
    try { setRes(await api<DishSearchResult>('/search', { body: { query: q } })); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const byRest = new Map<string, MenuHit>();
  for (const h of res?.hits || []) if (!byRest.has(h.restaurantId)) byRest.set(h.restaurantId, h);
  return (
    <div className="rounded-3xl border border-line p-5">
      <p className="text-[17px] font-extrabold text-ink">Pick the group’s restaurant</p>
      <p className="mt-0.5 text-[13px] text-mute">Search what most of you want. Then pick one kitchen.</p>
      <form onSubmit={search} className="mt-3 flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="pizza, biryani, rolls…" aria-label="Search dish" className="h-12 min-w-0 flex-1 rounded-xl border border-line px-3.5 font-semibold outline-none focus:border-ink" />
        <Button disabled={busy}>{busy ? <Spinner /> : <SearchIcon size={18} />}</Button>
      </form>
      {err && <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>}
      <ul className="mt-3 space-y-2">
        {[...byRest.values()].slice(0, 10).map((h) => (
          <li key={h.restaurantId}><button onClick={() => onPick(h)} className="flex w-full items-center gap-3 rounded-xl border border-line p-2.5 text-left hover:border-swiggy">
            <Img src={h.imageUrl} alt="" className="h-12 w-12 rounded-lg" /><span className="min-w-0 flex-1"><span className="block truncate font-bold">{h.restaurantName}</span><Rating value={h.rating} /></span><span className="text-[13px] font-bold text-swiggy">Pick</span>
          </button></li>
        ))}
      </ul>
    </div>
  );
}

function MenuAdder({ code, onAdded }: { code: string; onAdded: (g: GroupState) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<MenuHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const search = async (e: FormEvent) => {
    e.preventDefault(); if (!q.trim()) return;
    setBusy(true); setErr(null);
    try { setHits(await api<MenuHit[]>(`/groups/${code}/menu?q=${encodeURIComponent(q)}`)); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const add = async (h: MenuHit) => {
    try { onAdded(await api<GroupState>(`/groups/${code}/items`, { body: { menuItemId: h.menuItemId, name: h.name, unitPrice: h.price, quantity: 1 } })); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <div className="rounded-3xl border border-line p-4">
      <form onSubmit={search} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add your dish from this menu" aria-label="Search this menu" className="h-12 min-w-0 flex-1 rounded-xl border border-line px-3.5 font-semibold outline-none focus:border-ink" />
        <Button disabled={busy}>{busy ? <Spinner /> : <SearchIcon size={18} />}</Button>
      </form>
      {err && <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>}
      {hits && hits.length === 0 && <p className="mt-3 text-sm text-mute">No in-stock match on this menu.</p>}
      <ul className="mt-2 divide-y divide-line">
        {(hits || []).slice(0, 8).map((h) => (
          <li key={h.menuItemId} className="flex items-center gap-3 py-2.5">
            <Img src={h.imageUrl} alt="" className="h-14 w-14 rounded-lg" />
            <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><VegMark veg={h.isVeg} size={11} /><span className="truncate font-bold">{h.name}</span></span><span className="text-[13px] tabular text-ink-2">{rupees(h.price)}</span></span>
            <button onClick={() => void add(h)} disabled={h.needsCustomisation} title={h.needsCustomisation ? 'Has size/add-on choices: add it in Swiggy' : undefined} className="flex h-9 items-center gap-1 rounded-lg border border-line px-3 text-[13px] font-extrabold text-good shadow-sm disabled:opacity-40"><Plus size={14} />ADD</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
