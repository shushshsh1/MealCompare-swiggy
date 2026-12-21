// "Best meal for my budget": a filling meal per kitchen that fits the total budget for N people.
import { useEffect, useState } from 'react';
import { ArrowLeft, Users, Wallet } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useSession } from '../lib/session';
import { useCart } from '../lib/cart';
import { TraceButton } from '../ui/shared';
import { Button, Chip, Empty, ErrorNote, Img, InfoNote, Rating, Skeleton, Spinner, VegMark } from '../ui/kit';
import type { Bill, BudgetMealResult, MealPlan, QuoteResult } from '../../shared/types';
import { BillBreakdown } from '../ui/bill';

const SITUATIONS: Record<string, { title: string; query: string }> = {
  quick_lunch: { title: 'Quick lunch', query: 'thali' },
  filling: { title: 'Filling dinner', query: 'thali' },
  late_night: { title: 'Late-night snack', query: 'maggi' },
  comfort: { title: 'Comfort food', query: 'dal khichdi' },
  treat: { title: 'Budget treat', query: 'brownie' },
  for_two: { title: 'Meal for two', query: 'biryani' },
};

export default function BudgetMeal({ params }: { params: URLSearchParams }) {
  const { status } = useSession();
  const sit = params.get('situation') || '';
  const preset = SITUATIONS[sit];
  const [budget, setBudget] = useState(Number(params.get('budget')) || (sit === 'for_two' ? 400 : sit === 'treat' || sit === 'late_night' ? 150 : 200));
  const [people, setPeople] = useState(Number(params.get('people')) || (sit === 'for_two' ? 2 : 1));
  const query = params.get('q') || preset?.query || 'thali';
  const [draft, setDraft] = useState(String(budget));
  const [data, setData] = useState<BudgetMealResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setData(null); setErr(null);
    api<BudgetMealResult>('/budget-meal', { body: { budget, people, query }, signal: ctrl.signal })
      .then(setData).catch((e) => { if (!ctrl.signal.aborted) setErr((e as Error).message); });
    return () => ctrl.abort();
  }, [budget, people, query, tick, status?.address?.id]);

  const apply = () => { const n = Math.round(Number(draft)); if (n >= 50 && n <= 5000) setBudget(n); };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-start gap-2">
        <button onClick={() => (history.length > 1 ? history.back() : go('/'))} aria-label="Back" className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-mute"><Wallet size={14} />Best meal for my budget</p>
          <h1 className="text-[22px] font-extrabold leading-tight text-ink md:text-[26px]"><span className="capitalize">{preset?.title || query}</span> · {rupees(budget)}{people > 1 ? ` for ${people} people` : ''}</h1>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-line p-3.5">
        <label className="flex items-center gap-2 text-[14px] font-bold text-ink">Budget ₹
          <input inputMode="numeric" value={draft} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} onBlur={apply} onKeyDown={(e) => e.key === 'Enter' && apply()}
            className="h-10 w-24 rounded-xl border border-line px-3 text-[15px] tabular outline-none focus:border-swiggy" aria-label="Total budget in rupees" />
        </label>
        <span className="flex items-center gap-1.5 text-[14px] font-bold text-ink"><Users size={16} />People</span>
        {[1, 2, 3, 4].map((n) => <Chip key={n} active={people === n} onClick={() => setPeople(n)}>{n}</Chip>)}
        {data && <span className="ml-auto"><TraceButton trace={data.trace} /></span>}
      </div>

      {err && <ErrorNote onRetry={() => setTick((t) => t + 1)}>{err}</ErrorNote>}
      {!data && !err && <div className="space-y-3" role="status"><p className="flex items-center gap-2 text-[13.5px] font-semibold text-mute"><Spinner />Building meals from Swiggy menus near you…</p>{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32" />)}</div>}
      {data && (
        <>
          <div className="mb-4"><InfoNote>{data.headroomNote}</InfoNote></div>
          {data.plans.length === 0 ? (
            <Empty title="No full meal fits this budget near you" body="Try a slightly higher budget, fewer people, or another situation." />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">{data.plans.map((p) => <PlanCard key={p.restaurant.id} p={p} />)}</div>
          )}
        </>
      )}
    </div>
  );
}

function PlanCard({ p }: { p: MealPlan }) {
  const { add } = useCart();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [quote, setQuote] = useState<{ bill: Bill | null; note: string | null } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [qErr, setQErr] = useState<string | null>(null);
  const getQuote = async () => {
    setQuoting(true); setQErr(null);
    try {
      const r = await api<QuoteResult>('/quote', { body: { restaurantId: p.restaurant.id, restaurantName: p.restaurant.name, items: p.lines.map((l) => ({ menuItemId: l.hit.menuItemId, name: l.hit.name, quantity: l.quantity })) } });
      setQuote({ bill: r.bill, note: r.note });
    } catch (e) { setQErr((e as Error).message); } finally { setQuoting(false); }
  };
  const addAll = async () => {
    setBusy(true);
    for (const l of p.lines) {
      const ok = await add({ restaurantId: p.restaurant.id, restaurantName: p.restaurant.name, menuItemId: l.hit.menuItemId, name: l.hit.name, quantity: l.quantity });
      if (!ok) { setBusy(false); return; }
    }
    setBusy(false); setDone(true);
  };
  return (
    <div className="flex flex-col rounded-2xl border border-line p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[16px] font-extrabold text-ink">{p.restaurant.name}</p>
          <div className="mt-0.5 flex items-center gap-2 text-[12.5px] text-ink-2"><Rating value={p.restaurant.rating} count={p.restaurant.totalRatings} />{p.restaurant.etaRange && <span>{p.restaurant.etaRange.toLowerCase()}</span>}</div>
        </div>
        <div className="shrink-0 text-right">
          {p.estimate ? <><p className="text-[18px] font-extrabold tabular text-[#9A5B00]">~{rupees(p.estimate.toPay)}</p><p className="text-[11px] text-mute">est. payable</p></> : <><p className="text-[18px] font-extrabold tabular text-ink">{rupees(p.menuTotal)}</p><p className="text-[11px] text-mute">menu total</p></>}
        </div>
      </div>
      <ul className="mt-3 space-y-2">
        {p.lines.map((l) => (
          <li key={l.hit.menuItemId} className="flex items-center gap-2.5">
            <Img src={l.hit.imageUrl} alt={l.hit.name} className="h-11 w-11 shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 text-[13.5px] font-bold text-ink"><VegMark veg={l.hit.isVeg} size={11} /><span className="truncate">{l.quantity > 1 ? `${l.quantity}× ` : ''}{l.hit.name}</span></span></span>
            <span className="text-[13px] tabular text-ink-2">{rupees((l.hit.price ?? 0) * l.quantity)}</span>
          </li>
        ))}
      </ul>
      {p.reasons.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-[12.5px] text-ink-2">{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {quote?.bill && <div className="mt-3 rounded-xl border border-line p-3"><p className="mb-1 text-[11px] font-extrabold uppercase tracking-wide text-good">Swiggy bill · cart-verified</p><BillBreakdown bill={quote.bill} footnote={false} /></div>}
      {quote && !quote.bill && <p className="mt-3 text-[12.5px] text-mute">{quote.note || 'Swiggy did not return a bill for this meal.'}</p>}
      {qErr && <div className="mt-3"><ErrorNote>{qErr}</ErrorNote></div>}
      <div className="mt-auto pt-3">
        {!quote?.bill && <Button variant="outline" className="mb-2 w-full" disabled={quoting} onClick={() => void getQuote()}>{quoting ? <Spinner /> : null}Get exact bill</Button>}
        {done ? <Button variant="outline" className="w-full" onClick={() => go('/cart')}>Added · View cart</Button>
          : <Button className="w-full" disabled={busy} onClick={() => void addAll()}>{busy ? <Spinner /> : null}Add meal to cart</Button>}
      </div>
    </div>
  );
}
