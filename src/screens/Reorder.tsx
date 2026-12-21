// Cheaper Twin on Reorder: re-price a real past Swiggy order today and look for the same meal for less.
import { useEffect, useState } from 'react';
import { ArrowRight, Repeat2, TrendingDown } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { CartConsentCard, TraceButton } from '../ui/shared';
import { BillBreakdown, payableOf } from '../ui/bill';
import { Button, Empty, ErrorNote, InfoNote, Rating, Skeleton, Spinner } from '../ui/kit';
import type { CheaperTwinResult, PastOrder } from '../../shared/types';

export default function Reorder() {
  const [orders, setOrders] = useState<PastOrder[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<CheaperTwinResult | null>(null);

  useEffect(() => { api<PastOrder[]>('/orders?fresh=1').then(setOrders).catch((e) => { setErr(e.message); setOrders([]); }); }, []);

  const run = async (o: PastOrder) => {
    setBusy(o.orderId); setErr(null); setResult(null);
    try { setResult(await api<CheaperTwinResult>('/cheaper-twin', { body: { orderId: o.orderId } })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(null); }
  };

  return (
    <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[minmax(0,1fr)_420px]">
      <section>
        <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-ink">Cheaper Twin on Reorder</h1>
        <p className="mb-5 mt-1 text-[15px] text-mute">Pick a past Swiggy order. We price the same meal today at your old kitchen and at others nearby.</p>
        {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
        {orders === null ? <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div> : orders.length === 0 ? (
          <Empty icon={<Repeat2 />} title="No past Swiggy orders" body="Order once on Swiggy and it will show up here." />
        ) : (
          <ul className="space-y-2.5">
            {orders.map((o) => (
              <li key={o.orderId} className="flex items-center gap-3 rounded-2xl border border-line p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-extrabold text-ink">{o.restaurantName}</p>
                  <p className="truncate text-[13px] text-mute">{o.itemsText}</p>
                  <p className="mt-0.5 text-[12px] text-mute">{fmtDate(o.orderedAt)} · paid {rupees(o.total)} · {o.status}</p>
                </div>
                <Button variant="outline" className="shrink-0 text-[13px]" disabled={!!busy} onClick={() => void run(o)}>{busy === o.orderId ? <Spinner /> : <TrendingDown size={16} />}Find twin</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <aside>
        <div className="sticky top-20 space-y-4">
          {busy && <div className="flex items-center gap-2 rounded-2xl bg-swiggy-soft p-4 text-[14px] font-semibold text-[#8A3300]"><Spinner />Re-pricing this order on Swiggy…</div>}
          {result && <TwinResult r={result} />}
          {!busy && !result && <InfoNote>Prices change daily with offers and delivery fees. A “twin” is the same dishes found at another kitchen, with Swiggy’s live final bill.</InfoNote>}
        </div>
      </aside>
    </div>
  );
}

function fmtDate(iso: string) {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function TwinResult({ r }: { r: CheaperTwinResult }) {
  return (
    <div className="space-y-4 rounded-3xl border border-line p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between"><p className="text-[17px] font-extrabold text-ink">Today’s price check</p><TraceButton trace={r.trace} /></div>
      {r.note && /cart|Allow/.test(r.note) && !r.twin && !r.original?.bill ? <CartConsentCard reason={r.note} onGranted={() => undefined} /> : <InfoNote tone={r.saving ? 'green' : 'neutral'}>{r.note}</InfoNote>}
      <div className="grid grid-cols-2 gap-3">
        <Side label={`Your usual · ${r.order.restaurantName}`} value={r.original ? payableOf(r.original) : null} live={!!r.original?.bill} />
        <Side label={r.twin ? `Twin · ${r.twin.restaurant.name}` : 'Cheaper twin'} value={r.twin ? payableOf(r.twin) : null} live={!!r.twin?.bill} accent />
      </div>
      {r.twin && (
        <>
          <div className="flex items-center gap-2 text-[13px] text-ink-2"><Rating value={r.twin.restaurant.rating} count={r.twin.restaurant.totalRatings} />{r.twin.restaurant.etaRange && <span>· {r.twin.restaurant.etaRange.toLowerCase()}</span>}</div>
          {r.twin.bill && <BillBreakdown bill={r.twin.bill} />}
          <Button className="w-full" onClick={() => go('/compare', { q: r.order.items[0]?.name, items: r.order.items.length > 1 ? JSON.stringify(r.order.items.slice(0, 4).map((i) => ({ name: i.name, quantity: i.quantity }))) : undefined })}>See full comparison<ArrowRight size={18} /></Button>
        </>
      )}
    </div>
  );
}

function Side({ label, value, live, accent }: { label: string; value: number | null; live: boolean; accent?: boolean }) {
  return (
    <div className={`rounded-2xl p-3 ${accent ? 'bg-good-soft' : 'bg-wash'}`}>
      <p className="truncate text-[12px] font-bold text-mute">{label}</p>
      <p className={`mt-1 text-[22px] font-extrabold tabular ${accent ? 'text-good' : 'text-ink'}`}>{value == null ? '—' : rupees(value)}</p>
      <p className="text-[11px] text-mute">{value == null ? 'not available today' : live ? 'final payable today' : 'menu price today'}</p>
    </div>
  );
}
