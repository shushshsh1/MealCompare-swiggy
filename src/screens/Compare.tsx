// The comparison: Lowest Payable / Popular / Fastest (/ Nearest) over live Swiggy bills, streamed in as Swiggy answers.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BadgePercent, Bike, ChevronRight, Clock3, Info, Megaphone, MapPin, Plus, Scale, SlidersHorizontal, Sparkles, TrendingDown, Trophy, Wallet, Zap } from 'lucide-react';
import { api, ApiFailure, rupees, stream, track } from '../api';
import { go } from '../lib/router';
import { useSession } from '../lib/session';
import { useCart } from '../lib/cart';
import { CartConsentCard, SaverModeControl, TraceButton } from '../ui/shared';
import { BillBreakdown, NoBillNote, payableOf, PriceTag, priceKind } from '../ui/bill';
import { AddButton } from '../ui/cart';
import { Button, Chip, Empty, ErrorNote, Img, InfoNote, Rating, Sheet, Skeleton, Spinner, VegMark } from '../ui/kit';
import { FavButton } from '../ui/favourites';
import type { CompareResponse, CompareTab, ComparisonOption, SaverMode } from '../../shared/types';

const TABS: { id: CompareTab; label: string; icon: typeof Zap }[] = [
  { id: 'lowest', label: 'Lowest Payable', icon: TrendingDown },
  { id: 'popular', label: 'Popular Picks', icon: Trophy },
  { id: 'fastest', label: 'Fastest', icon: Zap },
  { id: 'nearest', label: 'Nearest', icon: MapPin },
];
const TAB_EXPLAIN: Record<CompareTab, string> = {
  lowest: 'Sorted by the amount you actually pay: Swiggy-verified bills first, then estimates, then menu prices.',
  popular: 'Sorted by Swiggy rating, weighted by how many people rated it, plus Swiggy’s bestseller tag.',
  fastest: 'Sorted by Swiggy’s delivery time estimate to your address.',
  nearest: 'Sorted by Swiggy’s distance to your address.',
};

interface Filters { veg: boolean; rating4: boolean; under30: boolean; freeDelivery: boolean; withinBudget: boolean }
const NO_FILTERS: Filters = { veg: false, rating4: false, under30: false, freeDelivery: false, withinBudget: false };

export function parseCompareParams(p: URLSearchParams) {
  let items: { name: string; quantity: number }[] | undefined;
  try { items = p.get('items') ? (JSON.parse(p.get('items')!) as { name: string; quantity: number }[]) : undefined; } catch { items = undefined; }
  const extras = p.get('extras')?.split('|').filter(Boolean);
  const q = p.get('q') || items?.[0]?.name || '';
  return {
    query: q,
    flavour: p.get('flavour') || undefined,
    vegOnly: p.get('veg') === '1' ? true : undefined,
    budget: p.get('budget') ? Number(p.get('budget')) : undefined,
    maxEtaMin: p.get('eta') ? Number(p.get('eta')) : undefined,
    items: items || (extras?.length ? [{ name: q, quantity: 1 }, ...extras.map((e) => ({ name: e, quantity: 1 }))] : undefined),
  };
}

export default function Compare({ params }: { params: URLSearchParams }) {
  const { prefs, savePrefs } = useSession();
  const { cart } = useCart();
  const req = useMemo(() => parseCompareParams(params), [params]);
  const [mode, setMode] = useState<SaverMode>(prefs?.saverMode || 'balanced');
  const [data, setData] = useState<CompareResponse | null>(null);
  const [err, setErr] = useState<{ msg: string; code?: string } | null>(null);
  const [streaming, setStreaming] = useState(true);
  const [tab, setTab] = useState<CompareTab>(mode === 'super_saver' ? 'lowest' : mode === 'convenience' ? 'fastest' : 'popular');
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [tick, setTick] = useState(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // One streamed request per search. Saver Mode changes re-rank on the server from its cache (no new Swiggy calls).
  useEffect(() => {
    const ctrl = new AbortController();
    setStreaming(true); setErr(null);
    stream<CompareResponse>('/compare/stream', { ...req, saverMode: modeRef.current, priceLive: true }, (_type, d) => setData(d), ctrl.signal)
      .catch((e) => { if (!ctrl.signal.aborted) setErr({ msg: (e as Error).message, code: e instanceof ApiFailure ? e.code : undefined }); })
      .finally(() => { if (!ctrl.signal.aborted) setStreaming(false); });
    return () => ctrl.abort();
  }, [req, tick]);

  const changeMode = (m: SaverMode) => {
    setMode(m); void savePrefs({ saverMode: m });
    setTab(m === 'super_saver' ? 'lowest' : m === 'convenience' ? 'fastest' : 'popular');
    if (!streaming) void api<CompareResponse>('/compare', { body: { ...req, saverMode: m, priceLive: false } }).then((d) => setData((cur) => (cur ? { ...d, pricingStatus: cur.pricingStatus, pricingBlockedReason: cur.pricingBlockedReason } : d))).catch(() => undefined);
  };

  const byId = useMemo(() => new Map((data?.options || []).map((o) => [o.restaurant.id, o])), [data]);
  const pass = (o: ComparisonOption) =>
    (!filters.veg || o.items.every((i) => i.isVeg !== false)) &&
    (!filters.rating4 || (o.restaurant.rating ?? 0) >= 4) &&
    (!filters.under30 || (o.restaurant.etaMin ?? 99) <= 30) &&
    (!filters.freeDelivery || !!o.bill?.freeDelivery) &&
    (!filters.withinBudget || !o.overBudget);
  const list = useMemo(() => {
    if (!data) return [];
    const order = data.order[tab]?.length ? data.order[tab] : data.order.lowest;
    return order.map((id) => byId.get(id)!).filter(Boolean).filter(pass);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab, byId, filters]);
  const sel = selected ? byId.get(selected) || (data?.sponsored?.restaurant.id === selected ? data.sponsored : null) : null;
  const desktopSel = sel || list[0] || null;
  const tabs = TABS.filter((t) => t.id !== 'nearest' || data?.nearestAvailable);
  const title = req.items?.length ? req.items.map((i) => `${i.quantity > 1 ? i.quantity + '× ' : ''}${i.name}`).join(' + ') : `${req.flavour ? req.flavour + ' ' : ''}${req.query}`;
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const running = data?.pricingStatus === 'running' || (streaming && !data);

  const pickTab = (t: CompareTab) => { setTab(t); track('tab_view', { tab: t }, req.query); };
  const open = (o: ComparisonOption, sponsored = false) => { setSelected(o.restaurant.id); track(sponsored ? 'sponsored_click' : 'option_open', { restaurantId: o.restaurant.id }, req.query); };

  return (
    <div>
      <div className="mb-4 flex items-start gap-2">
        <button onClick={() => (history.length > 1 ? history.back() : go('/'))} aria-label="Back" className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-mute">{req.items?.length ? 'Compare My Usual Order' : 'MealCompare'}</p>
          <h1 className="truncate text-[22px] font-extrabold capitalize leading-tight text-ink md:text-[26px]">{title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-mute">
            {req.vegOnly && <span className="inline-flex items-center gap-1"><VegMark veg size={12} />Veg</span>}
            {req.budget && <span>Under {rupees(req.budget)}</span>}
            {req.maxEtaMin && <span>Within {req.maxEtaMin} min</span>}
            {data && <TraceButton trace={data.trace} />}
          </div>
        </div>
      </div>

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="max-w-xl flex-1"><SaverModeControl compact value={mode} onChange={changeMode} /></div>
        <button onClick={() => setShowFilters((v) => !v)} className={`flex h-10 items-center gap-1.5 self-start rounded-xl border px-3 text-[13.5px] font-bold ${activeFilters ? 'border-ink text-ink' : 'border-line text-ink-2'}`} aria-expanded={showFilters}>
          <SlidersHorizontal size={16} />Filters{activeFilters ? ` · ${activeFilters}` : ''}
        </button>
      </div>
      {showFilters && (
        <div className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Filters">
          <Chip active={filters.veg} onClick={() => setFilters({ ...filters, veg: !filters.veg })}>Pure veg</Chip>
          <Chip active={filters.rating4} onClick={() => setFilters({ ...filters, rating4: !filters.rating4 })}>Rated 4.0+</Chip>
          <Chip active={filters.under30} onClick={() => setFilters({ ...filters, under30: !filters.under30 })}>Under 30 min</Chip>
          <Chip active={filters.freeDelivery} onClick={() => setFilters({ ...filters, freeDelivery: !filters.freeDelivery })} title="Only kitchens Swiggy has billed">Free delivery</Chip>
          <Chip active={filters.withinBudget} onClick={() => setFilters({ ...filters, withinBudget: !filters.withinBudget })}>Within budget</Chip>
          {activeFilters > 0 && <button onClick={() => setFilters(NO_FILTERS)} className="px-2 text-[13px] font-bold text-swiggy">Clear</button>}
        </div>
      )}

      {err && <ErrorNote onRetry={() => setTick((t) => t + 1)}>{err.msg}</ErrorNote>}
      {!data && !err && <LoadingState />}

      {data && (
        <div>
          {running && <PricingProgress done={data.pricedCount} target={data.pricingTarget} />}
          {data.pricingStatus === 'blocked' && data.pricingBlockedReason && <div className="mb-4"><CartConsentCard reason={data.pricingBlockedReason} onGranted={() => setTick((t) => t + 1)} /></div>}
          {cart && !cart.empty && data.pricingStatus === 'blocked' && <div className="mb-4"><InfoNote>Your Swiggy cart has {cart.itemCount} item{cart.itemCount === 1 ? '' : 's'} from {cart.restaurant?.name}. <button className="font-bold text-swiggy" onClick={() => go('/cart')}>View cart</button></InfoNote></div>}
          {data.weeklyBudgetLeft != null && <div className="mb-4"><InfoNote tone="green"><Wallet size={14} className="mr-1 inline" />{rupees(data.weeklyBudgetLeft)} left in your weekly food budget. Options above it are marked.</InfoNote></div>}

          {data.options.length === 0 ? (
            <Empty title="No matching kitchens right now" body="Nothing near you meets the filters (open now, rated 3.8+, and in stock). Try another flavour, a higher budget or later." action={<Button variant="outline" onClick={() => go('/')}>Search again</Button>} />
          ) : (
            <>
              <div className={`grid gap-2.5 ${tabs.length === 4 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3'}`} role="tablist" aria-label="Compare by">
                {tabs.map((t) => {
                  const o = data.picks[t.id] ? byId.get(data.picks[t.id]!) : undefined;
                  const on = tab === t.id;
                  const kind = o ? priceKind(o) : 'menu';
                  return (
                    <button key={t.id} role="tab" aria-selected={on} onClick={() => pickTab(t.id)}
                      className={`rounded-2xl border-2 p-3 text-left transition-all ${on ? 'border-swiggy bg-swiggy-soft' : 'border-line bg-white hover:border-mute'}`}>
                      <span className={`flex items-center gap-1.5 text-[12px] font-extrabold uppercase tracking-wide ${on ? 'text-swiggy' : 'text-mute'}`}><t.icon size={14} />{t.label}</span>
                      {o ? (
                        <>
                          <span className="mt-1.5 block text-[19px] font-extrabold tabular text-ink">{kind === 'estimate' ? '~' : ''}{rupees(payableOf(o))}<span className="ml-1 align-middle text-[10px] font-bold uppercase text-mute">{kind === 'bill' ? 'final' : kind === 'estimate' ? 'est.' : 'menu'}</span></span>
                          <span className="block truncate text-[12px] text-ink-2">{o.restaurant.name}</span>
                          <span className="block text-[11px] text-mute">{t.id === 'nearest' && o.restaurant.distanceKm != null ? `${o.restaurant.distanceKm} km` : o.restaurant.etaRange?.toLowerCase() ?? ''}</span>
                        </>
                      ) : running ? <Skeleton className="mt-2 h-10" /> : <span className="mt-1.5 block text-[13px] text-mute">—</span>}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-[12.5px] text-mute"><Info size={13} className="mt-0.5 shrink-0" />{TAB_EXPLAIN[tab]}</p>
              {data.spread && <p className="mt-2 text-[13px] text-ink-2"><Sparkles size={14} className="mr-1 inline text-swiggy" />Final bills for the same {data.mode === 'basket' ? 'meal' : 'dish'} range from <b>{rupees(data.spread.min)}</b> to <b>{rupees(data.spread.max)}</b> near you. That’s <b className="text-good">{rupees(data.spread.max - data.spread.min)}</b> you can save by choosing well.</p>}

              <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
                <div className="min-w-0 space-y-3">
                  {data.sponsored && pass(data.sponsored) && <OptionCard o={data.sponsored} sponsored onOpen={() => open(data.sponsored!, true)} active={desktopSel?.restaurant.id === data.sponsored.restaurant.id} />}
                  {list.map((o, i) => <OptionCard key={o.restaurant.id} o={o} rank={i + 1} tab={tab} onOpen={() => open(o)} active={desktopSel?.restaurant.id === o.restaurant.id} />)}
                  {list.length === 0 && <Empty title="No kitchens match these filters" action={<Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>} />}
                  <p className="pt-2 text-[12px] text-mute">Showing open kitchens rated 3.8★ or more. Swiggy bills the top {data.pricingTarget || 'few'} kitchens live to keep this fast; others show Swiggy’s menu price, or an estimate when Swiggy billed that kitchen recently.</p>
                </div>
                <aside className="hidden lg:block">
                  <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-3xl border border-line p-5 shadow-[var(--shadow-card)]">
                    {desktopSel ? <OptionDetail o={desktopSel} compareMax={data.spread?.max ?? null} query={req.query} /> : null}
                  </div>
                </aside>
              </div>
            </>
          )}
        </div>
      )}

      <div className="lg:hidden">
        <Sheet open={!!sel} onClose={() => setSelected(null)} title={sel?.restaurant.name}>
          {sel && <OptionDetail o={sel} compareMax={data?.spread?.max ?? null} query={req.query} />}
        </Sheet>
      </div>
    </div>
  );
}

function PricingProgress({ done, target }: { done: number; target: number }) {
  const pct = target ? Math.min(100, Math.round((done / target) * 100)) : 10;
  return (
    <div className="mb-4 rounded-2xl bg-swiggy-soft p-3.5" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-[13.5px] font-bold text-[#8A3300]"><Spinner size={16} />Getting final bills from Swiggy · {Math.min(done, target)} of {target || '…'} kitchens</p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-swiggy transition-all duration-500" style={{ width: `${pct}%` }} /></div>
      <p className="mt-1.5 text-[12px] text-[#8A3300]/80">You can browse now. Prices update as each bill arrives.</p>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      <div className="grid grid-cols-3 gap-2.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-mute"><Spinner />Reading menus from Swiggy…</p>
      {[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}
    </div>
  );
}

function OptionCard({ o, rank, tab, sponsored, onOpen, active }: { o: ComparisonOption; rank?: number; tab?: CompareTab; sponsored?: boolean; onOpen: () => void; active?: boolean }) {
  const r = o.restaurant;
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      className={`flex w-full cursor-pointer gap-3.5 rounded-2xl border p-3 text-left transition-all md:p-3.5 ${active ? 'lg:border-ink lg:shadow-[var(--shadow-card)]' : 'border-line'} ${sponsored ? 'bg-[#FAFAFC]' : 'bg-white'} hover:shadow-[var(--shadow-card)]`}>
      <div className="relative shrink-0">
        <Img src={o.items[0]?.imageUrl || r.imageUrl} alt={o.items[0]?.name || r.name} className="h-[92px] w-[92px] rounded-xl md:h-[104px] md:w-[104px]" />
        {o.items.length === 1 && o.missing.length === 0 && (
          <div className="absolute -bottom-3 left-1/2 -translate-x-1/2">
            <AddButton compact input={{ restaurantId: r.id, restaurantName: r.name, menuItemId: o.items[0].menuItemId, name: o.items[0].name }} />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {sponsored ? <span className="mb-0.5 inline-flex items-center gap-1 rounded bg-[#ECECF2] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-ad"><Megaphone size={10} />Ad · marked by Swiggy</span>
              : rank === 1 && tab ? <span className="mb-0.5 inline-block rounded bg-good-soft px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-good">Best {tab === 'lowest' ? 'price' : tab === 'popular' ? 'rated' : tab}</span> : null}
            <p className="truncate text-[16px] font-extrabold text-ink">{r.name}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-ink-2">
              <Rating value={r.rating} count={r.totalRatings} />
              {r.etaRange && <span className="inline-flex items-center gap-1"><Clock3 size={12} />{r.etaRange.toLowerCase()}</span>}
              {r.distanceKm != null && <span className="inline-flex items-center gap-1"><Bike size={12} />{r.distanceKm} km</span>}
            </div>
          </div>
          <PriceTag o={o} />
        </div>
        <div className="mt-1.5 space-y-0.5">
          {o.items.map((i) => <p key={i.menuItemId} className="flex items-center gap-1.5 truncate text-[13px] text-mute"><VegMark veg={i.isVeg} size={11} /><span className="truncate">{i.name}</span><span className="shrink-0 tabular">· {rupees(i.price)}</span></p>)}
          {o.missing.length > 0 && <p className="text-[12px] font-semibold text-nonveg">Doesn’t have: {o.missing.join(', ')}</p>}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {o.bill?.couponCode && <Pill tone="green"><BadgePercent size={12} />{o.bill.couponCode} applied · −{rupees(o.bill.couponDiscount)}</Pill>}
          {o.bill?.freeDelivery && <Pill tone="green">Free delivery</Pill>}
          {o.nudge && <Pill tone="orange"><Plus size={12} />Add {rupees(o.nudge.addAmount)} to unlock {o.nudge.couponCode || 'an offer'}</Pill>}
          {o.promo && <Pill tone="orange"><Sparkles size={12} />{o.promo.headline}</Pill>}
          {o.overBudget && <Pill tone="red">Over your budget</Pill>}
        </div>
        {!sponsored && o.reasons?.[0] && <p className="mt-1.5 line-clamp-1 text-[12px] text-ink-2"><span className="font-bold">Why: </span>{o.reasons[0]}</p>}
      </div>
      <ChevronRight size={18} className="mt-1 hidden shrink-0 text-mute md:block" />
    </div>
  );
}

function Pill({ children, tone }: { children: React.ReactNode; tone: 'green' | 'orange' | 'red' }) {
  const t = { green: 'bg-good-soft text-[#0B6B4C]', orange: 'bg-swiggy-soft text-[#B13A00]', red: 'bg-[#FFEDEF] text-nonveg' }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-bold ${t}`}>{children}</span>;
}

interface Topup { menuItemId: string; name: string; price: number; isVeg: boolean | null; category: string }

function OptionDetail({ o, compareMax, query }: { o: ComparisonOption; compareMax: number | null; query: string }) {
  const { add, busyKeys } = useCart();
  const [topups, setTopups] = useState<Topup[] | null>(null);
  const [loadingTopups, setLoadingTopups] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  void compareMax;

  useEffect(() => { setTopups(null); setErr(null); setAdded(false); }, [o.restaurant.id]);

  const loadTopups = async () => {
    if (!o.nudge) return;
    setLoadingTopups(true);
    try { setTopups((await api<{ suggestions: Topup[] }>(`/topups?restaurantId=${encodeURIComponent(o.restaurant.id)}&amount=${o.nudge.addAmount}`)).suggestions); }
    catch (e) { setErr((e as Error).message); }
    finally { setLoadingTopups(false); }
  };

  const addAll = async () => {
    setErr(null);
    for (const i of o.items) {
      const ok = await add({ restaurantId: o.restaurant.id, restaurantName: o.restaurant.name, menuItemId: i.menuItemId, name: i.name });
      if (!ok) return;
    }
    setAdded(true);
    track('handoff', { restaurantId: o.restaurant.id }, query);
  };
  const busy = [...busyKeys].some((k) => k.startsWith(`add:${o.restaurant.id}:`));
  const saving = o.nudge?.estimatedSaving ?? null;

  return (
    <div className="space-y-4">
      <div className="hidden lg:block">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[19px] font-extrabold text-ink">{o.restaurant.name}</p>
          <FavButton fav={{ kind: 'restaurant', refId: o.restaurant.id, name: o.restaurant.name, restaurantId: o.restaurant.id, restaurantName: o.restaurant.name, price: null, imageUrl: o.restaurant.imageUrl ?? null }} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-ink-2"><Rating value={o.restaurant.rating} count={o.restaurant.totalRatings} />{o.restaurant.etaRange && <span>{o.restaurant.etaRange.toLowerCase()}</span>}{o.restaurant.areaName && <span>· {o.restaurant.areaName}</span>}</div>
      </div>

      <ul className="space-y-2">
        {o.items.map((i) => (
          <li key={i.menuItemId} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[14px] font-bold text-ink"><VegMark veg={i.isVeg} size={11} /><span className="truncate">{i.name}</span></p>
              <p className="text-[13px] tabular text-ink-2">{rupees(i.price)} <span className="text-mute">menu</span>{i.needsCustomisation ? <span className="text-mute"> · customisable</span> : null}</p>
            </div>
            <FavButton fav={{ kind: 'dish', refId: i.menuItemId, name: i.name, restaurantId: o.restaurant.id, restaurantName: o.restaurant.name, price: i.price ?? null, imageUrl: i.imageUrl ?? null }} />
            <AddButton compact input={{ restaurantId: o.restaurant.id, restaurantName: o.restaurant.name, menuItemId: i.menuItemId, name: i.name }} />
          </li>
        ))}
      </ul>

      {o.bill ? <div className="rounded-2xl border border-line p-4"><p className="mb-1 text-[12px] font-extrabold uppercase tracking-wide text-good">Swiggy bill · cart-verified</p><BillBreakdown bill={o.bill} /></div> : <NoBillNote o={o} />}

      {o.reasons && o.reasons.length > 0 && (
        <div className="rounded-2xl bg-wash p-3.5">
          <p className="mb-1 text-[13px] font-extrabold text-ink">Why this is here</p>
          <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-ink-2">{o.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}

      {o.nudge && (
        <div className="rounded-2xl border border-[#FFD9C4] bg-swiggy-soft p-4">
          <p className="flex items-center gap-1.5 text-[15px] font-extrabold text-ink"><Sparkles size={16} className="text-swiggy" />Is this deal worth it?</p>
          <p className="mt-1 text-[13px] text-ink-2">Swiggy offers <b>{o.nudge.title}</b> if you add {rupees(o.nudge.addAmount)} more{saving ? <>. Estimated discount: {rupees(saving)}</> : null}.</p>
          {topups === null && <button disabled={loadingTopups} onClick={() => { void loadTopups(); track('nudge_accepted', { restaurantId: o.restaurant.id }, query); }} className="mt-2 flex items-center gap-1.5 text-[13px] font-extrabold text-swiggy">{loadingTopups ? <Spinner size={14} /> : null}Check items that unlock it →</button>}
          {topups && topups.length === 0 && <p className="mt-2 text-[13px] text-mute">No single menu item closes the gap at this kitchen.</p>}
          {topups && topups.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {topups.map((t) => {
                const net = saving != null ? t.price - saving : null;
                return (
                  <li key={t.menuItemId} className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-[13px]">
                    <VegMark veg={t.isVeg} size={11} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{t.name} · +{rupees(t.price)}</span>
                      {net != null && <span className={`block text-[12px] font-bold ${net <= 0 ? 'text-good' : 'text-[#B13A00]'}`}>{net <= 0 ? `Worth it: you get this and still save ${rupees(-net)}` : `Not a saving: costs ${rupees(net)} more than without the offer`}</span>}</span>
                    <AddButton compact input={{ restaurantId: o.restaurant.id, restaurantName: o.restaurant.name, menuItemId: t.menuItemId, name: t.name }} />
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-[11.5px] text-mute">Offer terms from Swiggy. Swiggy confirms the discount in your cart.</p>
        </div>
      )}

      {o.promo && <InfoNote tone="orange"><b>{o.promo.headline}</b> · {o.promo.window}. Partner-funded off-peak offer, code {o.promo.couponCode}{o.promo.applicable ? ' (applicable now)' : ' (not applicable to this cart yet)'}.</InfoNote>}
      {o.sponsored && <InfoNote>This listing is a paid placement, marked as an ad by Swiggy. It is shown separately and never changes the organic ranking.</InfoNote>}

      {err && <ErrorNote>{err}</ErrorNote>}
      {added ? (
        <div className="rounded-2xl bg-good-soft p-4">
          <p className="text-[15px] font-extrabold text-[#0B6B4C]">Added to your Swiggy cart</p>
          <Button className="mt-2 w-full" onClick={() => go('/cart')}>View cart</Button>
        </div>
      ) : (
        <Button className="w-full" disabled={busy || o.missing.length > 0} onClick={() => void addAll()}>
          {busy ? <Spinner /> : null}{o.missing.length ? 'Missing items at this kitchen' : `Add ${o.items.length > 1 ? 'all to cart' : 'to cart'}`}
        </Button>
      )}
      <div className="grid grid-cols-1 gap-2">
        {o.items[0] && (
          <Button variant="outline" onClick={() => go('/similar', { name: o.items[0].name, price: o.items[0].price ?? undefined, id: o.items[0].menuItemId, veg: o.items[0].isVeg ? 1 : undefined })}>
            <Scale size={16} />Similar but cheaper
          </Button>
        )}
      </div>
      <p className="text-center text-[11.5px] text-mute">Items go into your real Swiggy cart. You review and pay in Swiggy; nothing is ordered from here.</p>
    </div>
  );
}


