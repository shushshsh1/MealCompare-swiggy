// Cart: exactly what is in the student's Swiggy cart, with Swiggy's own bill. Checkout and payment happen in Swiggy.
import { useState } from 'react';
import { AlertTriangle, ArrowLeft, ExternalLink, Minus, Plus, RefreshCw, Scale, ShoppingBag, Trash2 } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useCart } from '../lib/cart';
import { BillBreakdown } from '../ui/bill';
import { Button, Empty, ErrorNote, Img, InfoNote, Sheet, Skeleton, Spinner, VegMark } from '../ui/kit';

const SWIGGY_CHECKOUT = 'https://www.swiggy.com/checkout';

export default function Cart() {
  const { cart, loading, setQty, clear, refresh, busyKeys, error } = useCart();
  const [confirmClear, setConfirmClear] = useState(false);
  const [saved, setSaved] = useState(false);

  const checkout = () => {
    void api('/cart/checkout-intent', { body: { toPay: cart?.bill?.toPay ?? null } }).catch(() => undefined);
    window.open(SWIGGY_CHECKOUT, '_blank', 'noopener');
  };
  const compareThis = () => {
    if (!cart) return;
    const items = cart.items.map((l) => ({ name: l.name, quantity: l.quantity }));
    go('/compare', { q: items[0]?.name, items: JSON.stringify(items) });
  };
  const saveUsual = async () => {
    if (!cart) return;
    await api('/usuals', { body: { name: `${cart.restaurant?.name || 'My'} order`, items: cart.items.map((l) => ({ name: l.name, quantity: l.quantity })) } });
    setSaved(true);
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center gap-2">
        <button onClick={() => (history.length > 1 ? history.back() : go('/'))} aria-label="Back" className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <h1 className="flex-1 text-[22px] font-extrabold text-ink">Cart</h1>
        <button onClick={() => void refresh()} aria-label="Refresh cart from Swiggy" className="flex h-10 w-10 items-center justify-center rounded-full text-mute hover:bg-wash">{loading ? <Spinner /> : <RefreshCw size={18} />}</button>
      </div>
      {error && <div className="mb-3"><ErrorNote onRetry={() => void refresh()}>{error}</ErrorNote></div>}
      {!cart && loading && <div className="space-y-3"><Skeleton className="h-20" /><Skeleton className="h-20" /><Skeleton className="h-48" /></div>}
      {cart && cart.empty && (
        <Empty icon={<ShoppingBag size={28} />} title="Your cart is empty" body="Add dishes from a comparison. They go straight into your Swiggy cart, and you pay in the Swiggy app." action={<Button onClick={() => go('/')}>Find food</Button>} />
      )}
      {cart && !cart.empty && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <section className="min-w-0">
            <div className="mb-3 rounded-2xl border border-line p-4">
              <p className="text-[18px] font-extrabold text-ink">{cart.restaurant?.name}</p>
              <p className="text-[13px] text-mute">This is your Swiggy cart. Changes here change it in the Swiggy app too.</p>
            </div>
            {cart.issue && <div className="mb-3 flex items-start gap-2 rounded-2xl border border-[#F7C9CF] bg-[#FFF5F6] p-3.5 text-[13.5px] text-[#A3192B]"><AlertTriangle size={17} className="mt-0.5 shrink-0" /><span><b>Swiggy says:</b> {cart.issue}</span></div>}
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {cart.items.map((l) => {
                const busy = busyKeys.has(`qty:${l.key}`);
                return (
                  <li key={l.key} className="flex items-center gap-3 p-3.5">
                    {l.imageUrl ? <Img src={l.imageUrl} alt={l.name} className="h-14 w-14 shrink-0 rounded-xl" /> : null}
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-[14.5px] font-bold text-ink"><VegMark veg={l.isVeg} size={12} /><span className="truncate">{l.name}</span></p>
                      {l.customisation && <p className="truncate text-[12px] text-mute">{l.customisation}</p>}
                      {!l.inStock && <p className="text-[12px] font-bold text-nonveg">Currently unavailable</p>}
                      <p className="mt-0.5 text-[13px] tabular text-ink-2">{l.listTotal ? <span className="mr-1.5 text-mute line-through">{rupees(l.listTotal)}</span> : null}{rupees(l.total)}</p>
                    </div>
                    <div className="flex h-9 w-[96px] shrink-0 items-center justify-between rounded-lg border border-line px-1 text-[15px] font-extrabold text-good" role="group" aria-label={`${l.name} quantity`}>
                      <button aria-label={l.quantity === 1 ? `Remove ${l.name}` : 'Decrease'} disabled={busy} onClick={() => void setQty(l.key, l.quantity - 1)} className="flex h-full w-7 items-center justify-center">{l.quantity === 1 ? <Trash2 size={15} /> : <Minus size={16} strokeWidth={3} />}</button>
                      <span className="tabular">{busy ? <Spinner size={14} /> : l.quantity}</span>
                      <button aria-label="Increase" disabled={busy || l.quantity >= 20} onClick={() => void setQty(l.key, l.quantity + 1)} className="flex h-full w-7 items-center justify-center"><Plus size={16} strokeWidth={3} /></button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="outline" onClick={compareThis}><Scale size={16} />Compare this order elsewhere</Button>
              <Button variant="outline" disabled={saved} onClick={() => void saveUsual()}>{saved ? 'Saved as a usual order' : 'Save as my usual'}</Button>
              <Button variant="ghost" onClick={() => setConfirmClear(true)}><Trash2 size={16} />Clear cart</Button>
            </div>
          </section>
          <aside>
            <div className="rounded-3xl border border-line p-5 lg:sticky lg:top-20">
              <p className="mb-2 text-[13px] font-extrabold uppercase tracking-wide text-mute">Bill details</p>
              {cart.bill ? <BillBreakdown bill={cart.bill} footnote={false} /> : <InfoNote>Swiggy did not return a bill for this cart yet.</InfoNote>}
              <Button className="mt-4 w-full" disabled={!!cart.issue || cart.items.some((l) => !l.inStock)} onClick={checkout}>
                Checkout on Swiggy{cart.bill ? ` · ${rupees(cart.bill.toPay)}` : ''}<ExternalLink size={16} />
              </Button>
              <p className="mt-2 text-center text-[12px] text-mute">Opens Swiggy with this cart. You pay and place the order there; MealCompare never places orders.</p>
            </div>
          </aside>
        </div>
      )}
      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} title="Clear your Swiggy cart?">
        <p className="mb-4 text-[14px] text-ink-2">This removes every item from your Swiggy cart, in the Swiggy app too.</p>
        <div className="grid grid-cols-2 gap-2"><Button variant="outline" onClick={() => setConfirmClear(false)}>Keep</Button><Button variant="dark" onClick={async () => { await clear(); setConfirmClear(false); }}>Clear cart</Button></div>
      </Sheet>
    </div>
  );
}
