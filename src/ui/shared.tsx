// Composite pieces used across screens: search bar, Saver Mode control, MCP trace list, cart-consent card.
import { useState, type FormEvent } from 'react';
import { Activity, Search as SearchIcon, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { McpTraceEntry, SaverMode } from '../../shared/types';
import { useSession } from '../lib/session';
import { Button, Sheet, Toggle } from './kit';

export function SearchBar({ initial = '', onSubmit, placeholder = 'Try “veg burger under ₹150 in 25 mins”', autoFocus }: { initial?: string; onSubmit: (q: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => { e.preventDefault(); if (q.trim()) onSubmit(q.trim()); };
  return (
    <form onSubmit={submit} role="search" className="flex h-[52px] items-center gap-2 rounded-2xl border border-line bg-white pl-4 pr-1.5 shadow-[0_2px_8px_rgba(2,6,12,0.06)] focus-within:border-ink">
      <SearchIcon size={20} className="shrink-0 text-mute" />
      <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} placeholder={placeholder} aria-label="Search for a dish"
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-mute" />
      <button type="submit" disabled={!q.trim()} className="h-10 shrink-0 rounded-xl bg-swiggy px-4 text-sm font-extrabold text-white disabled:bg-line disabled:text-mute">Compare</button>
    </form>
  );
}

export const SAVER_MODES: { id: SaverMode; label: string; hint: string; icon: typeof Zap }[] = [
  { id: 'super_saver', label: 'Super Saver', hint: 'Lowest final bill first', icon: Sparkles },
  { id: 'balanced', label: 'Balanced', hint: 'Price, rating and speed', icon: ShieldCheck },
  { id: 'convenience', label: 'Convenience', hint: 'Fastest delivery first', icon: Zap },
];

export function SaverModeControl({ value, onChange, compact }: { value: SaverMode; onChange: (m: SaverMode) => void; compact?: boolean }) {
  const idx = SAVER_MODES.findIndex((m) => m.id === value);
  return (
    <div className={compact ? '' : 'rounded-2xl border border-line p-4'}>
      {!compact && (
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[15px] font-extrabold text-ink">Saver Mode</span>
          <span className="text-xs font-semibold text-mute">{SAVER_MODES[idx].hint}</span>
        </div>
      )}
      <div role="radiogroup" aria-label="Saver Mode" className="grid grid-cols-3 gap-1 rounded-xl bg-wash p-1">
        {SAVER_MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={m.id === value} onClick={() => onChange(m.id)}
            className={`flex min-h-10 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 text-[12.5px] font-bold transition-all sm:text-[13px] ${m.id === value ? 'bg-white text-ink shadow-[0_1px_4px_rgba(0,0,0,0.12)]' : 'text-mute'}`}>
            <m.icon size={14} className={m.id === value ? 'text-swiggy' : ''} />{m.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TraceList({ trace }: { trace: McpTraceEntry[] }) {
  if (!trace.length) return <p className="text-sm text-mute">No Swiggy calls were needed (served from the last 5 minutes).</p>;
  const total = trace.reduce((a, t) => a + t.ms, 0);
  return (
    <div>
      <p className="mb-3 text-[13px] text-mute">{trace.length} live calls to Swiggy Food MCP · {(total / 1000).toFixed(1)}s total call time (many run in parallel).</p>
      <ol className="space-y-2">
        {trace.map((t, i) => (
          <li key={i} className="flex items-start gap-3 rounded-xl border border-line px-3 py-2.5">
            <span className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${t.ok ? 'bg-good' : 'bg-nonveg'}`} />
            <span className="min-w-0 flex-1">
              <span className="block font-mono text-[12.5px] font-medium text-ink">{t.tool}</span>
              <span className="block truncate text-xs text-mute">{t.label}{t.ok ? '' : ` · ${t.detail}`}</span>
            </span>
            <span className="shrink-0 rounded-md bg-wash px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{t.ms} ms</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function TraceButton({ trace }: { trace: McpTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-bold text-ink-2 hover:border-mute">
        <Activity size={14} className="text-good" />Live Swiggy MCP · {trace.length} calls
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="How this was fetched"><TraceList trace={trace} /></Sheet>
    </>
  );
}

/** Asks once for permission to use an EMPTY Swiggy cart to read Swiggy's final bill. */
export function CartConsentCard({ reason, onGranted }: { reason?: string; onGranted: () => void }) {
  const { status, setCartConsent } = useSession();
  const [busy, setBusy] = useState(false);
  const needsConsent = !status?.cartConsent;
  return (
    <div className="rounded-2xl border border-[#FFD9C4] bg-swiggy-soft p-4">
      <p className="text-[15px] font-extrabold text-ink">{needsConsent ? 'See the final payable bill' : 'Final bills paused'}</p>
      <p className="mt-1 text-[13px] leading-snug text-ink-2">
        {needsConsent
          ? 'Swiggy calculates delivery, taxes, charges and coupons only inside a cart. With your OK, MealCompare briefly uses your Swiggy cart, only when it is empty, and clears it straight after. Nothing is ordered.'
          : reason}
      </p>
      {needsConsent ? (
        <div className="mt-3 flex items-center gap-3">
          <Button disabled={busy} onClick={async () => { setBusy(true); await setCartConsent(true); setBusy(false); onGranted(); }}>Allow and show final bills</Button>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-mute">{/cart/i.test(reason || '') ? 'Prices below are Swiggy menu prices, or estimates from a recent Swiggy bill at that kitchen. Final bills come back once your Swiggy cart is empty.' : 'Prices below are Swiggy menu prices. Try again in a minute for final bills.'}</p>
      )}
    </div>
  );
}

export function CartConsentToggle() {
  const { status, setCartConsent } = useSession();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="font-bold text-ink">Use my empty Swiggy cart for final bills</p>
        <p className="mt-0.5 text-[13px] text-mute">Only when your cart is empty. Cleared right after. Never places an order.</p>
      </div>
      <Toggle checked={!!status?.cartConsent} onChange={(v) => void setCartConsent(v)} label="Use my empty Swiggy cart for final bills" />
    </div>
  );
}
