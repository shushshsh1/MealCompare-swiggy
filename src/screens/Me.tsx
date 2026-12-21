// Account: saved preferences, weekly food budget, Student Saver Pass, cart permission, discovered MCP tools.
import { useEffect, useState, type FormEvent } from 'react';
import { GraduationCap, LogOut, Wallet } from 'lucide-react';
import { api, rupees } from '../api';
import { useSession } from '../lib/session';
import { CartConsentToggle, SaverModeControl } from '../ui/shared';
import { go } from '../lib/router';
import { Button, ErrorNote, InfoNote, SectionTitle, Toggle } from '../ui/kit';
import type { BudgetStatus, SaverPassStatus } from '../../shared/types';

export default function Me() {
  const { prefs, savePrefs, status, signOut } = useSession();
  const [budget, setBudget] = useState<BudgetStatus | null>(null);
  const [limit, setLimit] = useState('');
  const [pass, setPass] = useState<SaverPassStatus | null>(null);
  const [inst, setInst] = useState('');
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [avoid, setAvoid] = useState('');

  useEffect(() => {
    api<BudgetStatus>('/budget?fresh=1').then((b) => { setBudget(b); setLimit(b.weeklyLimit ? String(b.weeklyLimit) : ''); }).catch((e) => setErr(e.message));
    api<SaverPassStatus>('/saver-pass').then(setPass).catch(() => undefined);
  }, []);
  useEffect(() => { if (prefs) setAvoid(prefs.avoidTerms.join(', ')); }, [prefs]);

  const saveBudget = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setBudget(await api<BudgetStatus>('/budget', { method: 'PUT', body: { weeklyLimit: limit ? Number(limit) : null } })); } catch (x) { setErr((x as Error).message); }
  };
  const requestPass = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setPass(await api<SaverPassStatus>('/saver-pass', { body: { institution: inst, email } })); setEmail(''); } catch (x) { setErr((x as Error).message); }
  };
  const card = 'rounded-3xl border border-line p-5';
  const input = 'h-12 min-w-0 flex-1 rounded-xl border border-line px-3.5 text-[15px] font-semibold outline-none focus:border-ink';

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-1 text-[26px] font-extrabold tracking-[-0.02em] text-ink">Account</h1>
      <p className="mb-6 text-[15px] text-mute">Signed in with Swiggy · delivering to {status?.address?.label} ({status?.address?.area})</p>
      {err && <div className="mb-4"><ErrorNote>{err}</ErrorNote></div>}
      <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <button onClick={() => go('/saved')} className="mb-5 flex w-full items-center justify-between rounded-2xl border border-line p-4 text-left text-[15px] font-extrabold text-ink hover:border-swiggy">Saved dishes and kitchens<span className="text-swiggy">→</span></button>
          <SectionTitle>Preferences</SectionTitle>
          {prefs && (
            <div className="space-y-5">
              <SaverModeControl value={prefs.saverMode} onChange={(m) => void savePrefs({ saverMode: m })} compact />
              <div className="flex items-center justify-between"><span className="font-bold text-ink">Veg only</span><Toggle checked={prefs.vegOnly} onChange={(v) => void savePrefs({ vegOnly: v })} label="Veg only" /></div>
              <label className="block">
                <span className="mb-1.5 flex justify-between text-[14px] font-bold text-ink"><span>Max delivery time</span><span className="text-mute">{prefs.maxEtaMin ? `${prefs.maxEtaMin} min` : 'Any'}</span></span>
                <input type="range" min={15} max={75} step={5} value={prefs.maxEtaMin ?? 75} onChange={(e) => void savePrefs({ maxEtaMin: Number(e.target.value) >= 75 ? null : Number(e.target.value) })} className="saver w-full" aria-label="Max delivery time" />
              </label>
              <form onSubmit={(e) => { e.preventDefault(); void savePrefs({ avoidTerms: avoid.split(',').map((s) => s.trim()).filter(Boolean) }); }}>
                <span className="mb-1.5 block text-[14px] font-bold text-ink">Never show dishes with</span>
                <div className="flex gap-2"><input className={input} value={avoid} onChange={(e) => setAvoid(e.target.value)} placeholder="egg, mushroom" aria-label="Words to avoid" /><Button variant="outline">Save</Button></div>
              </form>
            </div>
          )}
        </section>

        <section className={card}>
          <SectionTitle><span className="inline-flex items-center gap-2"><Wallet size={20} className="text-swiggy" />Weekly food budget</span></SectionTitle>
          {budget && (
            <div className="mb-4 rounded-2xl bg-wash p-4">
              <p className="text-[13px] text-mute">Spent this week (from your Swiggy orders since Monday)</p>
              <p className="text-[26px] font-extrabold tabular text-ink">{budget.spentThisWeek == null ? '—' : rupees(budget.spentThisWeek)}{budget.weeklyLimit ? <span className="text-[15px] font-semibold text-mute"> / {rupees(budget.weeklyLimit)}</span> : null}</p>
              <p className="text-[12px] text-mute">{budget.ordersThisWeek} order{budget.ordersThisWeek === 1 ? '' : 's'} this week{budget.note ? ` · ${budget.note}` : ''}</p>
            </div>
          )}
          <form onSubmit={saveBudget} className="flex gap-2">
            <input className={input} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 1200" aria-label="Weekly budget in rupees" />
            <Button>Save</Button>
          </form>
          <p className="mt-2 text-[12px] text-mute">Leave empty to turn the budget off. Comparisons flag options that would take you over.</p>
        </section>

        <section className={card}>
          <SectionTitle><span className="inline-flex items-center gap-2"><GraduationCap size={20} className="text-swiggy" />Student Saver Pass</span></SectionTitle>
          {pass?.status === 'pending_swiggy_authorisation' ? (
            <InfoNote tone="orange"><b>Request saved for {pass.institution}.</b> {pass.note}</InfoNote>
          ) : (
            <form onSubmit={requestPass} className="space-y-2.5">
              <input className={`${input} w-full`} value={inst} onChange={(e) => setInst(e.target.value)} placeholder="College (e.g. IIT Delhi)" aria-label="College" />
              <input className={`${input} w-full`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="College email (name@college.ac.in)" aria-label="College email" />
              <Button className="w-full" disabled={!inst || !email}>Request student verification</Button>
              <p className="text-[12px] text-mute">{pass?.note} Only your email domain is stored.</p>
            </form>
          )}
        </section>

        <section className={card}>
          <SectionTitle>Swiggy connection</SectionTitle>
          <div className="space-y-5">
            <CartConsentToggle />
            <div>
              <p className="font-bold text-ink">Swiggy MCP tools available to you</p>
              <p className="mt-0.5 text-[13px] text-mute">Discovered live from Swiggy ({status?.tools.length} tools). MealCompare uses only the ones it needs.</p>
              <div className="mt-2 flex flex-wrap gap-1.5">{status?.tools.map((t) => <span key={t} className="rounded-md bg-wash px-2 py-1 font-mono text-[11.5px] text-ink-2">{t}</span>)}</div>
            </div>
            <p className="text-[13px] text-mute">Ordering from MealCompare is {status?.orderPlacementEnabled ? 'enabled on this server' : 'off'}: orders are paid and placed in the Swiggy app.</p>
            <Button variant="outline" className="w-full" onClick={() => void signOut()}><LogOut size={17} />Sign out of Swiggy</Button>
          </div>
        </section>
      </div>
    </div>
  );
}
