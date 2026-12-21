// Signed-out landing: explains MealCompare and starts Swiggy's own OAuth sign-in. No data is shown before sign-in.
import { BadgeIndianRupee, Clock3, Layers3, ShieldCheck } from 'lucide-react';
import { ErrorNote } from '../ui/kit';

export default function SignIn({ error }: { error: string | null }) {
  const points = [
    { icon: BadgeIndianRupee, title: 'Final payable, upfront', body: 'Swiggy’s own bill: item total, delivery, taxes & charges and the best coupon, before you build a cart.' },
    { icon: Layers3, title: 'Dish first, not restaurant first', body: 'Search “burger”, pick a flavour, and see every nearby kitchen side by side.' },
    { icon: Clock3, title: 'Lowest, popular or fastest', body: 'Three honest views, plus Saver Mode to match how you’re feeling today.' },
  ];
  return (
    <div className="mx-auto grid max-w-5xl items-center gap-10 py-6 md:grid-cols-2 md:py-14">
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-swiggy-soft px-3 py-1 text-xs font-bold text-swiggy">New in Swiggy Food · for students</span>
        <h1 className="mt-4 text-[34px] font-extrabold leading-[1.08] tracking-[-0.02em] text-ink md:text-[46px]">
          Know the <span className="text-swiggy">final price</span> before you fall for the menu price.
        </h1>
        <p className="mt-4 text-[16px] leading-relaxed text-ink-2">MealCompare compares one dish, or your whole usual meal, across nearby Swiggy restaurants using live Swiggy data.</p>
        {error && <div className="mt-5"><ErrorNote>{error}</ErrorNote></div>}
        <a href="/auth/swiggy/login" className="mt-6 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-swiggy px-6 text-[16px] font-extrabold text-white shadow-[0_6px_16px_rgba(255,82,0,0.3)] hover:bg-swiggy-dark sm:w-auto">
          Continue with Swiggy
        </a>
        <p className="mt-3 flex items-start gap-2 text-[13px] text-mute">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-good" />
          You sign in on Swiggy’s page with your phone and OTP. MealCompare never sees your OTP, and your Swiggy token stays on the server.
        </p>
      </div>
      <ul className="grid gap-3">
        {points.map((p) => (
          <li key={p.title} className="flex gap-4 rounded-2xl border border-line p-4 shadow-[var(--shadow-card)]">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-swiggy-soft text-swiggy"><p.icon size={22} /></span>
            <span><span className="block text-[16px] font-extrabold text-ink">{p.title}</span><span className="mt-0.5 block text-sm text-mute">{p.body}</span></span>
          </li>
        ))}
        <li className="rounded-2xl bg-wash p-4 text-[13px] text-ink-2">
          Student prototype for Swiggy Food for Thought 2.0, built on Swiggy’s official MCP. It is not an official Swiggy product.
        </li>
      </ul>
    </div>
  );
}
