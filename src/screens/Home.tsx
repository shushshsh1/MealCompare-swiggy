// Home: dish-first search, Saver Mode, your real Swiggy history, weekly budget, Campus Trends and shortcuts.
import { useEffect, useState } from 'react';
import { ChevronRight, Coffee, Flame, Heart, IndianRupee, MessageCircle, Moon, Repeat2, Scale, ShoppingBag, Soup, Timer, UtensilsCrossed, Users, Wallet } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useSession } from '../lib/session';
import { SaverModeControl, SearchBar } from '../ui/shared';
import { Empty, InfoNote, SectionTitle, Skeleton } from '../ui/kit';
import type { BudgetStatus, PastOrder, TrendsResponse, UsualOrder } from '../../shared/types';

const STARTERS = ['Burger', 'Biryani', 'Pizza', 'Momos', 'Rolls', 'Thali', 'Cold coffee', 'Dosa'];
const SITUATIONS = [
  { id: 'quick_lunch', label: 'Quick lunch', sub: '≤30 min · ₹200', icon: Timer },
  { id: 'filling', label: 'Filling dinner', sub: 'Full meal · ₹250', icon: UtensilsCrossed },
  { id: 'late_night', label: 'Late-night snack', sub: 'Under ₹150', icon: Moon },
  { id: 'comfort', label: 'Comfort food', sub: 'Dal khichdi & co', icon: Soup },
  { id: 'for_two', label: 'Meal for two', sub: '₹400 total', icon: Users },
  { id: 'treat', label: 'Budget treat', sub: 'Under ₹150', icon: Coffee },
] as const;

export default function Home() {
  const { prefs, savePrefs, status } = useSession();
  const [orders, setOrders] = useState<PastOrder[] | null>(null);
  const [budget, setBudget] = useState<BudgetStatus | null>(null);
  const [trends, setTrends] = useState<TrendsResponse | null>(null);
  const [usuals, setUsuals] = useState<UsualOrder[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<PastOrder[]>('/orders').then(setOrders).catch((e) => { setOrders([]); setErr(e.message); });
    api<BudgetStatus>('/budget').then(setBudget).catch(() => undefined);
    api<TrendsResponse>('/trends').then(setTrends).catch(() => undefined);
    api<UsualOrder[]>('/usuals').then(setUsuals).catch(() => undefined);
  }, [status?.address?.id]);

  const recentDishes = [...new Set((orders || []).flatMap((o) => o.items.map((i) => i.name)))].slice(0, 8);
  const search = (q: string) => go('/search', { q });

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-8">
        <section>
          <h1 className="text-[26px] font-extrabold leading-tight tracking-[-0.02em] text-ink md:text-[32px]">What are you craving?</h1>
          <p className="mb-4 mt-1 text-[15px] text-mute">We’ll show the final payable price at every nearby kitchen.</p>
          <SearchBar onSubmit={search} />
          <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            {STARTERS.map((s) => (
              <button key={s} onClick={() => search(s)} className="h-9 shrink-0 rounded-full border border-line px-4 text-[13px] font-bold text-ink-2 hover:border-swiggy hover:text-swiggy">{s}</button>
            ))}
          </div>
        </section>

        <section>
          <SectionTitle>What’s the situation?</SectionTitle>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {SITUATIONS.map((x) => (
              <button key={x.id} onClick={() => go('/meal', { situation: x.id, budget: x.id === 'filling' ? 250 : undefined })}
                className="flex items-center gap-3 rounded-2xl border border-line p-3 text-left transition-shadow hover:shadow-[var(--shadow-card)]">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-swiggy-soft text-swiggy"><x.icon size={20} /></span>
                <span className="min-w-0"><span className="block truncate text-[14px] font-extrabold text-ink">{x.label}</span><span className="block truncate text-[12px] text-mute">{x.sub}</span></span>
              </button>
            ))}
          </div>
        </section>

        {prefs && <SaverModeControl value={prefs.saverMode} onChange={(m) => void savePrefs({ saverMode: m })} />}

        <div className="lg:hidden"><BudgetCard budget={budget} /></div>

        <section>
          <SectionTitle right={<button onClick={() => go('/reorder')} className="flex items-center text-sm font-bold text-swiggy">Cheaper twin<ChevronRight size={16} /></button>}>
            From your Swiggy orders
          </SectionTitle>
          {orders === null ? (
            <div className="flex gap-3"><Skeleton className="h-10 w-32" /><Skeleton className="h-10 w-40" /><Skeleton className="h-10 w-28" /></div>
          ) : recentDishes.length ? (
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
              {recentDishes.map((d) => (
                <button key={d} onClick={() => search(d)} className="flex h-10 shrink-0 items-center gap-2 rounded-xl bg-wash px-3.5 text-[13px] font-bold text-ink-2 hover:bg-swiggy-soft hover:text-swiggy">
                  <Repeat2 size={15} />{d}
                </button>
              ))}
            </div>
          ) : (
            <InfoNote>{err ? `Couldn’t load your Swiggy orders: ${err}` : 'No past Swiggy orders yet. Your recent dishes will appear here.'}</InfoNote>
          )}
        </section>

        <section>
          <SectionTitle>Campus Trends</SectionTitle>
          {!trends ? <Skeleton className="h-24" /> : trends.available ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {trends.buckets.map((b) => (
                <button key={b.label} onClick={() => search(b.dish)} className="flex items-center gap-3 rounded-2xl border border-line p-4 text-left hover:border-swiggy">
                  <Flame className="shrink-0 text-swiggy" size={22} />
                  <span><span className="block text-xs font-bold uppercase tracking-wide text-mute">{b.label}</span>
                    <span className="block text-[16px] font-extrabold capitalize text-ink">{b.dish}</span>
                    <span className="text-xs text-mute">{b.users} students searched</span></span>
                </button>
              ))}
              <p className="text-xs text-mute sm:col-span-2">{trends.note}</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-line"><Empty icon={<Flame size={24} />} title="No trends near you yet" body={trends.note} /></div>
          )}
        </section>
      </div>

      <aside className="space-y-4">
        <div className="hidden lg:block"><BudgetCard budget={budget} /></div>
        <ShortcutCard icon={ShoppingBag} title="Compare My Usual Order" body={usuals.length ? `${usuals.length} saved meal${usuals.length > 1 ? 's' : ''}. Compare the whole meal across kitchens.` : 'Burger + fries + drink? Compare the whole meal, not just one item.'} onClick={() => go('/usual')} />
        <ShortcutCard icon={IndianRupee} title="Best meal for my budget" body="Tell us ₹ and how many people. We build a filling meal per kitchen." onClick={() => go('/meal')} />
        <ShortcutCard icon={Scale} title="Similar but cheaper" body="Try “something like paneer tikka but cheaper” in search." onClick={() => go('/search', { q: 'something like paneer tikka but cheaper' })} />
        <ShortcutCard icon={Heart} title="Saved" body="Dishes and kitchens you hearted." onClick={() => go('/saved')} />
        <ShortcutCard icon={Users} title="Group order & split" body="One cart for the room. Swiggy’s bill split fairly, to the rupee." onClick={() => go('/group')} />
        <ShortcutCard icon={MessageCircle} title="Ask MealCompare" body="“₹180 left, veg, spicy, in 20 mins” and get the best live match." onClick={() => go('/assistant')} />
      </aside>
    </div>
  );
}

function BudgetCard({ budget }: { budget: BudgetStatus | null }) {
  if (!budget) return <Skeleton className="h-32" />;
  const pct = budget.weeklyLimit && budget.spentThisWeek != null ? Math.min(100, (budget.spentThisWeek / budget.weeklyLimit) * 100) : 0;
  return (
    <button onClick={() => go('/me')} className="block w-full rounded-2xl bg-ink p-5 text-left text-white">
      <span className="flex items-center gap-2 text-[13px] font-bold text-white/70"><Wallet size={16} />Weekly food budget</span>
      {budget.weeklyLimit ? (
        <>
          <span className="mt-2 block text-[28px] font-extrabold tabular">{rupees(budget.left)} <span className="text-[15px] font-semibold text-white/60">left</span></span>
          <span className="mt-3 block h-2 overflow-hidden rounded-full bg-white/15"><span className="block h-full rounded-full bg-swiggy" style={{ width: `${pct}%` }} /></span>
          <span className="mt-2 block text-xs text-white/60">{rupees(budget.spentThisWeek)} spent on {budget.ordersThisWeek} Swiggy order{budget.ordersThisWeek === 1 ? '' : 's'} this week of {rupees(budget.weeklyLimit)}</span>
        </>
      ) : (
        <span className="mt-2 block text-[15px] font-semibold">Set a weekly limit. We’ll track it against your real Swiggy orders and flag options that go over. <span className="text-swiggy">Set budget →</span></span>
      )}
    </button>
  );
}

function ShortcutCard({ icon: Icon, title, body, onClick }: { icon: typeof Users; title: string; body: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-start gap-3.5 rounded-2xl border border-line p-4 text-left transition-shadow hover:shadow-[var(--shadow-card)]">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-swiggy-soft text-swiggy"><Icon size={21} /></span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-extrabold text-ink">{title}</span><span className="mt-0.5 block text-[13px] text-mute">{body}</span></span>
      <ChevronRight size={18} className="mt-1 shrink-0 text-mute" />
    </button>
  );
}
