// Business measurement for a campus pilot: funnel, savings shown, offer-nudge and ad performance.
import { useEffect, useState } from 'react';
import { api, rupees } from '../api';
import { Empty, ErrorNote, InfoNote, SectionTitle, Skeleton } from '../ui/kit';
import type { AnalyticsSummary } from '../../shared/types';

export default function Insights() {
  const [days, setDays] = useState(30);
  const [a, setA] = useState<AnalyticsSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setA(null); api<AnalyticsSummary>(`/analytics?days=${days}`).then(setA).catch((e) => setErr(e.message)); }, [days]);
  const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-[-0.02em] text-ink">Pilot insights</h1>
          <p className="text-[14px] text-mute">Measured from real MealCompare usage on this deployment. No personal data: counts and averages only.</p>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-wash p-1">
          {[7, 30, 90].map((d) => <button key={d} onClick={() => setDays(d)} className={`min-h-9 rounded-lg px-3 text-[13px] font-bold ${days === d ? 'bg-white shadow' : 'text-mute'}`}>{d} days</button>)}
        </div>
      </div>
      {err && <ErrorNote>{err}</ErrorNote>}
      {!a ? <div className="grid gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div> : a.searches === 0 && a.comparisons === 0 ? (
        <Empty title="No usage recorded yet" body="Numbers appear here as students search and compare during the pilot." />
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Active students" value={String(a.activeUsers)} />
            <Kpi label="Searches" value={String(a.searches)} />
            <Kpi label="Comparisons" value={String(a.comparisons)} sub={`${a.livePricedComparisons} with live bills`} />
            <Kpi label="Sent to Swiggy cart" value={String(a.handoffs)} sub={`${pct(a.compareToHandoff)} of comparisons`} />
          </div>
          <section>
            <SectionTitle>Conversion funnel</SectionTitle>
            <Funnel steps={[{ label: 'Searched a dish', n: a.searches }, { label: 'Compared kitchens', n: a.comparisons }, { label: 'Sent to Swiggy cart', n: a.handoffs }]} />
          </section>
          <div className="grid gap-4 md:grid-cols-3">
            <Panel title="Price transparency">
              <Row k="Avg gap between cheapest and dearest final bill" v={rupees(a.avgSpread)} />
              <Row k="Avg saved vs dearest option (at handoff)" v={rupees(a.avgSavedVsMax)} />
            </Panel>
            <Panel title="Smart Offer Optimiser">
              <Row k="Nudges shown" v={String(a.nudgesShown)} />
              <Row k="Nudges opened" v={String(a.nudgesAccepted)} />
              <Row k="Open rate" v={pct(a.nudgesShown ? Math.round((a.nudgesAccepted / a.nudgesShown) * 1000) / 10 : null)} />
            </Panel>
            <Panel title="Monetisation kept intact">
              <Row k="Swiggy ad impressions" v={String(a.sponsoredImpressions)} />
              <Row k="Ad clicks" v={String(a.sponsoredClicks)} />
              <Row k="Partner off-peak offer impressions" v={String(a.promoImpressions)} />
            </Panel>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Panel title="Which view students use"><Bars data={a.tabUsage} labels={{ lowest: 'Lowest Payable', popular: 'Popular Picks', fastest: 'Fastest', nearest: 'Nearest' }} /></Panel>
            <Panel title="Saver Mode in comparisons"><Bars data={a.saverModeUsage} labels={{ super_saver: 'Super Saver', balanced: 'Balanced', convenience: 'Convenience' }} /></Panel>
          </div>
          <InfoNote>Swiggy-side outcomes (order completion, repeat rate, GOV) need Swiggy’s order data and would be joined during an official pilot.</InfoNote>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="rounded-2xl border border-line p-4"><p className="text-[13px] font-bold text-mute">{label}</p><p className="mt-1 text-[28px] font-extrabold tabular text-ink">{value}</p>{sub && <p className="text-[12px] text-mute">{sub}</p>}</div>;
}
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-line p-4"><p className="mb-2 text-[15px] font-extrabold text-ink">{title}</p>{children}</section>;
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex items-baseline justify-between gap-3 py-1.5 text-[13.5px]"><span className="text-ink-2">{k}</span><span className="shrink-0 font-extrabold tabular text-ink">{v}</span></div>;
}
function Funnel({ steps }: { steps: { label: string; n: number }[] }) {
  const max = Math.max(1, ...steps.map((s) => s.n));
  return (
    <div className="space-y-2">
      {steps.map((s) => (
        <div key={s.label} className="flex items-center gap-3">
          <span className="w-40 shrink-0 text-[13px] font-semibold text-ink-2">{s.label}</span>
          <span className="h-8 flex-1 overflow-hidden rounded-lg bg-wash"><span className="flex h-full items-center rounded-lg bg-swiggy px-2 text-[12px] font-extrabold text-white" style={{ width: `${Math.max(6, (s.n / max) * 100)}%` }}>{s.n}</span></span>
        </div>
      ))}
    </div>
  );
}
function Bars({ data, labels }: { data: Record<string, number>; labels: Record<string, string> }) {
  const entries = Object.keys(labels).map((k) => [k, data[k] || 0] as const);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  if (!entries.some(([, v]) => v)) return <p className="text-[13px] text-mute">No data yet.</p>;
  return (
    <div className="space-y-2">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-3 text-[13px]"><span className="w-28 shrink-0 font-semibold text-ink-2">{labels[k]}</span><span className="h-3 flex-1 overflow-hidden rounded-full bg-wash"><span className="block h-full rounded-full bg-ink" style={{ width: `${(v / max) * 100}%` }} /></span><span className="w-8 text-right font-bold tabular">{v}</span></div>
      ))}
    </div>
  );
}
