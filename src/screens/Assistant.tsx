// AI assistant: understands budget/diet/time constraints, then answers ONLY from a live Swiggy comparison.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Send, Sparkles } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useSession } from '../lib/session';
import { payableOf } from '../ui/bill';
import { CartConsentCard, TraceButton } from '../ui/shared';
import { ErrorNote, Img, Rating, Spinner } from '../ui/kit';
import type { ChatResponse } from '../../shared/types';

type Msg = { role: 'user'; text: string } | { role: 'assistant'; text: string; data?: ChatResponse };
const SUGGESTIONS = ['₹180 left for dinner, veg, something spicy in 30 mins', 'Cheapest biryani near me', 'Burger with fries and a coke under ₹300', 'Healthy high-protein lunch under ₹250'];

export default function Assistant() {
  const { status } = useSession();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    setMsgs((m) => [...m, { role: 'user', text: q }]); setText(''); setBusy(true); setErr(null);
    try {
      const r = await api<ChatResponse>('/chat', { body: { message: q } });
      setMsgs((m) => [...m, { role: 'assistant', text: r.reply, data: r }]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void ask(text); };

  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-[24px] font-extrabold text-ink"><Sparkles className="text-swiggy" />Ask MealCompare</h1>
        <p className="text-[14px] text-mute">Tell it your budget, diet and time. Every answer is checked against live Swiggy prices near {status?.address?.area}. {status?.aiEnabled ? '' : 'AI language model is off on this server, so a built-in parser reads your request.'}</p>
      </div>
      <div className="min-h-[40vh] space-y-4 pb-36">
        {msgs.length === 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {SUGGESTIONS.map((s) => <button key={s} onClick={() => void ask(s)} className="rounded-2xl border border-line p-3.5 text-left text-[14px] font-semibold text-ink-2 hover:border-swiggy">{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => m.role === 'user' ? (
          <div key={i} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[15px] text-white">{m.text}</div>
        ) : (
          <div key={i} className="max-w-[95%] space-y-3">
            <div className="rounded-2xl rounded-bl-md bg-wash px-4 py-3 text-[15px] text-ink">{m.text}</div>
            {m.data && <AnswerCards d={m.data} />}
          </div>
        ))}
        {busy && <div className="flex items-center gap-2 text-[14px] text-mute"><Spinner />Checking live Swiggy bills…</div>}
        {err && <ErrorNote>{err}</ErrorNote>}
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="fixed inset-x-0 bottom-[64px] z-30 border-t border-line bg-white p-3 lg:bottom-0">
        <div className="mx-auto flex max-w-3xl gap-2">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="What are you in the mood for?" aria-label="Message" className="h-12 min-w-0 flex-1 rounded-xl border border-line px-4 text-[15px] outline-none focus:border-ink" />
          <button disabled={!text.trim() || busy} aria-label="Send" className="flex h-12 w-12 items-center justify-center rounded-xl bg-swiggy text-white disabled:bg-line"><Send size={19} /></button>
        </div>
      </form>
    </div>
  );
}

function AnswerCards({ d }: { d: ChatResponse }) {
  const c = d.compare;
  if (!c) return null;
  const top = c.options.filter((o) => !o.overBudget).slice(0, 3);
  return (
    <div className="space-y-2">
      {c.pricingBlockedReason && <CartConsentCard reason={c.pricingBlockedReason} onGranted={() => undefined} />}
      {top.map((o) => (
        <div key={o.restaurant.id} className="flex items-center gap-3 rounded-2xl border border-line p-3">
          <Img src={o.items[0]?.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1"><p className="truncate font-extrabold text-ink">{o.items.map((i) => i.name).join(' + ')}</p><p className="truncate text-[13px] text-mute">{o.restaurant.name}</p><Rating value={o.restaurant.rating} /></div>
          <div className="text-right"><p className="text-[17px] font-extrabold tabular">{rupees(payableOf(o))}</p><p className="text-[11px] text-mute">{o.bill ? 'final payable' : 'menu price'}</p></div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <TraceButton trace={c.trace} />
        <button onClick={() => go('/compare', { q: d.intent.dish, veg: d.intent.vegOnly ? 1 : undefined, budget: d.intent.budget, eta: d.intent.maxEtaMin, extras: d.intent.extras.join('|') || undefined })} className="inline-flex items-center gap-1 text-[13px] font-extrabold text-swiggy">Open full comparison<ArrowRight size={15} /></button>
      </div>
    </div>
  );
}
