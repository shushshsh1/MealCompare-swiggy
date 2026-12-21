// Dish search -> level-2 flavour picker built from real Swiggy results -> compare.
import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, IndianRupee, Leaf } from 'lucide-react';
import { api, rupees } from '../api';
import { AddButton } from '../ui/cart';
import { go } from '../lib/router';
import { SearchBar, TraceButton } from '../ui/shared';
import { Empty, ErrorNote, Img, Rating, Skeleton, VegMark } from '../ui/kit';
import type { DishSearchResult, Intent } from '../../shared/types';

export default function Search({ params }: { params: URLSearchParams }) {
  const q = params.get('q') || '';
  const [data, setData] = useState<DishSearchResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [flavour, setFlavour] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!q) return;
    const ctrl = new AbortController();
    setData(null); setErr(null); setFlavour(null);
    (async () => {
      // Understand the request first (rules, then AI only if unsure). Situations, budgets for a group and
      // "like X but cheaper" go to their own flows instead of a plain dish search.
      const intent = await api<Intent>('/intent', { body: { text: q }, signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      if (intent.kind === 'similar' && intent.similarTo) return go('/similar', { name: intent.similarTo, veg: intent.vegOnly ? 1 : undefined }, { replace: true });
      if (intent.kind === 'budget_meal') return go('/meal', { q: intent.dish, budget: intent.budget ?? undefined, people: intent.people ?? undefined, situation: intent.situation }, { replace: true });
      const d = await api<DishSearchResult>('/search', { body: { query: q }, signal: ctrl.signal });
      if (!ctrl.signal.aborted) setData(d);
    })().catch((e) => { if (!ctrl.signal.aborted) setErr((e as Error).message); });
    return () => ctrl.abort();
  }, [q, tick]);

  const intent = data?.intent;
  const shown = (data?.hits || []).filter((h) => !flavour || h.name.toLowerCase().includes(flavour));
  const compare = () => go('/compare', {
    q: intent?.dish || q, flavour: flavour || undefined, veg: intent?.vegOnly ? 1 : undefined,
    budget: intent?.budget, eta: intent?.maxEtaMin, extras: intent?.extras.length ? intent.extras.join('|') : undefined,
  });

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center gap-2">
        <button onClick={() => go('/')} aria-label="Back" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <div className="min-w-0 flex-1"><SearchBar key={q} initial={q} onSubmit={(v) => go('/search', { q: v })} /></div>
      </div>

      {err && <ErrorNote onRetry={() => setTick((t) => t + 1)}>{err}</ErrorNote>}

      {!data && !err && (
        <div className="space-y-4">
          <Skeleton className="h-6 w-64" />
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="aspect-square" />)}</div>
          <p className="text-center text-sm text-mute">Searching Swiggy kitchens near you…</p>
        </div>
      )}

      {data && intent && (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <span className="text-sm text-mute">Looking for</span>
            <span className="rounded-full bg-ink px-3 py-1 text-sm font-bold capitalize text-white">{intent.dish}</span>
            {intent.vegOnly && <Tag icon={<Leaf size={13} />}>Veg only</Tag>}
            {intent.budget && <Tag icon={<IndianRupee size={13} />}>Under {rupees(intent.budget)}</Tag>}
            {intent.maxEtaMin && <Tag icon={<Clock3 size={13} />}>{intent.maxEtaMin} min</Tag>}
            {intent.extras.map((e) => <Tag key={e}>+ {e}</Tag>)}
            <span className="ml-auto"><TraceButton trace={data.trace} /></span>
          </div>

          {data.hits.length === 0 ? (
            <Empty title={`No “${intent.dish}” on Swiggy near you right now`} body="Restaurants may be closed or out of stock. Try another dish or address." />
          ) : (
            <>
              <h2 className="mb-3 text-[19px] font-extrabold text-ink">Pick a flavour</h2>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
                <FlavourTile label={`All ${intent.dish}`} sub={`${new Set(data.hits.map((h) => h.restaurantId)).size} kitchens`} img={data.hits.find((h) => h.imageUrl)?.imageUrl} active={!flavour} onClick={() => setFlavour(null)} />
                {data.flavours.map((f) => (
                  <FlavourTile key={f.token} label={f.label} sub={`${f.count} kitchens`} sub2={`from ${rupees(f.minPrice)}`} img={f.imageUrl} active={flavour === f.token} onClick={() => setFlavour(f.token)} />
                ))}
              </div>

              <div className="sticky bottom-[76px] z-30 mt-6 lg:bottom-4">
                <button onClick={compare} className="flex min-h-14 w-full items-center justify-between rounded-2xl bg-swiggy px-5 text-white shadow-[0_8px_24px_rgba(255,82,0,0.35)] hover:bg-swiggy-dark">
                  <span className="text-left"><span className="block text-[13px] font-semibold text-white/85">{shown.length} dishes · {new Set(shown.map((h) => h.restaurantId)).size} kitchens</span>
                    <span className="block text-[16px] font-extrabold">Compare final prices</span></span>
                  <ArrowRight />
                </button>
              </div>

              <h3 className="mb-2 mt-7 text-[15px] font-extrabold text-ink">On Swiggy near you</h3>
              <ul className="divide-y divide-line">
                {shown.slice(0, 20).map((h) => (
                  <li key={`${h.restaurantId}-${h.menuItemId}`} className="flex items-center gap-3 py-3">
                    <Img src={h.imageUrl} alt={h.name} className="h-16 w-16 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5"><VegMark veg={h.isVeg} /><span className="truncate text-[15px] font-bold text-ink">{h.name}</span></div>
                      <div className="mt-0.5 truncate text-[13px] text-mute">{h.restaurantName}</div>
                      <div className="mt-0.5 flex items-center gap-2"><Rating value={h.rating} />{h.isBestseller && <span className="text-[11px] font-bold text-swiggy">Bestseller</span>}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div className="text-right"><div className="text-[15px] font-extrabold tabular text-ink">{rupees(h.price)}</div><div className="text-[11px] text-mute">menu price</div></div>
                      <AddButton compact input={{ restaurantId: h.restaurantId, restaurantName: h.restaurantName, menuItemId: h.menuItemId, name: h.name }} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Tag({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[13px] font-semibold text-ink-2">{icon}{children}</span>;
}

function FlavourTile({ label, sub, sub2, img, active, onClick }: { label: string; sub: string; sub2?: string; img?: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active} className={`relative rounded-2xl border-2 p-1.5 text-left transition-all ${active ? 'border-swiggy bg-swiggy-soft' : 'border-transparent hover:border-line'}`}>
      <Img src={img} alt={label} className="aspect-square w-full rounded-xl" />
      {active && <span className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-swiggy text-white"><Check size={14} strokeWidth={3} /></span>}
      <span className="mt-1.5 block truncate px-0.5 text-[13px] font-extrabold capitalize text-ink">{label}</span>
      <span className="block truncate px-0.5 text-[11px] text-mute">{sub}</span>
      {sub2 && <span className="block truncate px-0.5 text-[11px] font-bold text-good">{sub2}</span>}
    </button>
  );
}
