// Cart UI in Swiggy's style: ADD button that turns into a − n + stepper, a floating "View cart" bar,
// the "replace cart?" dialog and the size/add-on chooser.
import { useEffect, useState } from 'react';
import { Minus, Plus, ShoppingBag } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useCart } from '../lib/cart';
import { Button, ErrorNote, Sheet, Spinner } from './kit';
import type { CartItemOptions, CartLineInput } from '../../shared/types';

export function AddButton({ input, compact }: { input: CartLineInput; compact?: boolean }) {
  const { qtyOf, lineKeyOf, add, setQty, busyKeys } = useCart();
  const q = qtyOf(input.menuItemId, input.restaurantId);
  const key = lineKeyOf(input.menuItemId, input.restaurantId);
  const busy = busyKeys.has(`add:${input.restaurantId}:${input.menuItemId}`) || (!!key && busyKeys.has(`qty:${key}`));
  const base = `flex ${compact ? 'h-8 w-[84px]' : 'h-9 w-[96px]'} shrink-0 items-center justify-center rounded-lg border border-line bg-white text-[15px] font-extrabold uppercase text-good shadow-[0_3px_8px_rgba(2,6,12,0.08)]`;
  if (!q) {
    return (
      <button type="button" aria-label={`Add ${input.name} to cart`} disabled={busy}
        onClick={(e) => { e.stopPropagation(); void add(input); }} className={`${base} hover:bg-good-soft disabled:opacity-60`}>
        {busy ? <Spinner size={16} /> : 'Add'}
      </button>
    );
  }
  return (
    <div className={`${base} justify-between px-1`} onClick={(e) => e.stopPropagation()} role="group" aria-label={`${input.name} quantity`}>
      <button type="button" aria-label="Decrease" disabled={busy || !key} onClick={() => key && void setQty(key, q - 1)} className="flex h-full w-7 items-center justify-center"><Minus size={16} strokeWidth={3} /></button>
      <span className="tabular" aria-live="polite">{busy ? <Spinner size={14} /> : q}</span>
      <button type="button" aria-label="Increase" disabled={busy} onClick={() => void add(input)} className="flex h-full w-7 items-center justify-center"><Plus size={16} strokeWidth={3} /></button>
    </div>
  );
}

/** Green "n items added · View cart" bar, pinned above the bottom navigation on phones. */
export function CartBar({ hidden }: { hidden?: boolean }) {
  const { cart } = useCart();
  if (hidden || !cart || cart.empty) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-30 px-3 pb-2 lg:hidden">
      <button onClick={() => go('/cart')} className="pointer-events-auto mx-auto flex h-14 w-full max-w-lg items-center justify-between rounded-2xl bg-good px-4 text-white shadow-[0_8px_24px_rgba(27,166,114,0.35)]">
        <span className="text-left">
          <span className="block text-[14px] font-extrabold">{cart.itemCount} item{cart.itemCount === 1 ? '' : 's'} added</span>
          <span className="block max-w-[200px] truncate text-[12px] font-semibold text-white/85">{cart.restaurant?.name}{cart.bill ? ` · ${rupees(cart.bill.toPay)}` : ''}</span>
        </span>
        <span className="flex items-center gap-1.5 text-[15px] font-extrabold">View cart<ShoppingBag size={18} /></span>
      </button>
    </div>
  );
}

export function CartIconButton() {
  const { cart } = useCart();
  const n = cart && !cart.empty ? cart.itemCount : 0;
  return (
    <button onClick={() => go('/cart')} aria-label={`Cart, ${n} item${n === 1 ? '' : 's'}`} className="relative flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-[14px] font-bold text-ink-2 hover:text-swiggy">
      <ShoppingBag size={20} />
      <span className="hidden lg:inline">Cart</span>
      {n > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-good px-1 text-[11px] font-extrabold text-white lg:static lg:ml-0.5">{n}</span>}
    </button>
  );
}

/** Dialogs driven by the cart context: replace another restaurant's cart, or pick required choices. */
export function CartDialogs() {
  const { pending, dismissPending, add, error, dismissError } = useCart();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Sheet open={pending?.reason === 'other_restaurant'} onClose={dismissPending} title="Replace cart item?">
        {pending?.reason === 'other_restaurant' && (
          <div className="space-y-4">
            <p className="text-[14px] text-ink-2">Your cart contains dishes from <b>{pending.current || 'another restaurant'}</b>. Do you want to discard them and add dishes from <b>{pending.input.restaurantName}</b>?</p>
            <p className="text-[12.5px] text-mute">Swiggy carts hold one restaurant at a time. This changes your real Swiggy cart.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={dismissPending}>No</Button>
              <Button disabled={busy} onClick={async () => { setBusy(true); await add(pending.input, { replace: true }); setBusy(false); }}>{busy ? <Spinner /> : null}Replace</Button>
            </div>
          </div>
        )}
      </Sheet>
      <CustomiseSheet />
      {error && (
        <div className="fixed inset-x-3 top-20 z-50 mx-auto max-w-md" role="alert">
          <div className="rounded-2xl bg-ink p-3.5 text-[13.5px] text-white shadow-lg">
            <div className="flex items-start gap-3"><span className="flex-1">{error}</span><button onClick={dismissError} className="font-extrabold text-swiggy">OK</button></div>
          </div>
        </div>
      )}
    </>
  );
}

function CustomiseSheet() {
  const { pending, dismissPending, add } = useCart();
  const open = pending?.reason === 'needs_choices';
  const input = pending?.input;
  const [opts, setOpts] = useState<CartItemOptions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [variant, setVariant] = useState<Record<string, string>>({});
  const [addons, setAddons] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !input) return;
    setOpts(null); setErr(null); setVariant({}); setAddons({});
    api<CartItemOptions>(`/cart/options?restaurantId=${encodeURIComponent(input.restaurantId)}&menuItemId=${encodeURIComponent(input.menuItemId)}&name=${encodeURIComponent(input.name)}`)
      .then((o) => {
        setOpts(o);
        const d: Record<string, string> = {};
        for (const g of o.variantGroups) d[g.groupId] = (g.choices.find((c) => c.isDefault) || g.choices[0]).id;
        setVariant(d);
      })
      .catch((e) => setErr((e as Error).message));
  }, [open, input]);

  const extra = opts ? [...opts.variantGroups.flatMap((g) => g.choices.filter((c) => variant[g.groupId] === c.id)), ...opts.addonGroups.flatMap((g) => g.choices.filter((c) => addons[g.groupId]?.includes(c.id)))].reduce((a, c) => a + c.price, 0) : 0;
  const missing = opts?.addonGroups.filter((g) => g.min > 0 && (addons[g.groupId]?.length ?? 0) < g.min) ?? [];

  const confirm = async () => {
    if (!input || !opts) return;
    setBusy(true);
    const chosenV = opts.variantGroups.map((g) => ({ g, c: g.choices.find((c) => c.id === variant[g.groupId])! })).filter((x) => x.c);
    const body: CartLineInput = {
      ...input,
      ...(opts.format === 'variantsV2' ? { variantsV2: chosenV.map(({ g, c }) => ({ group_id: g.groupId, variation_id: c.id })) } : {}),
      ...(opts.format === 'variants' ? { variants: chosenV.map(({ g, c }) => ({ group_id: g.groupId, variation_id: c.id, name: c.name, price: c.price })) } : {}),
      addons: opts.addonGroups.flatMap((g) => g.choices.filter((c) => addons[g.groupId]?.includes(c.id)).map((c) => ({ group_id: g.groupId, choice_id: c.id, name: c.name, price: c.price }))),
    };
    await add(body);
    setBusy(false);
  };

  return (
    <Sheet open={open} onClose={dismissPending} title={input ? `Customise ${input.name}` : 'Customise'}>
      {!opts && !err && <p className="flex items-center gap-2 text-[14px] text-mute"><Spinner />Getting choices from Swiggy…</p>}
      {err && <ErrorNote>{err}</ErrorNote>}
      {opts && !opts.available && <p className="text-[14px] text-ink-2">{opts.note}</p>}
      {opts?.available && (
        <div className="space-y-5">
          {opts.variantGroups.map((g) => (
            <fieldset key={g.groupId}>
              <legend className="mb-2 text-[15px] font-extrabold text-ink">{g.name}</legend>
              {g.choices.map((c) => (
                <label key={c.id} className="flex items-center justify-between border-b border-line py-2.5 text-[14px]">
                  <span>{c.name}</span>
                  <span className="flex items-center gap-3"><span className="tabular text-mute">{c.price ? `+${rupees(c.price)}` : ''}</span>
                    <input type="radio" name={g.groupId} checked={variant[g.groupId] === c.id} onChange={() => setVariant({ ...variant, [g.groupId]: c.id })} className="h-4 w-4 accent-[#1BA672]" /></span>
                </label>
              ))}
            </fieldset>
          ))}
          {opts.addonGroups.map((g) => (
            <fieldset key={g.groupId}>
              <legend className="mb-2 text-[15px] font-extrabold text-ink">{g.name}<span className="ml-2 text-[12px] font-semibold text-mute">{g.min ? `choose at least ${g.min}` : 'optional'}{g.max ? `, up to ${g.max}` : ''}</span></legend>
              {g.choices.map((c) => {
                const on = addons[g.groupId]?.includes(c.id) ?? false;
                return (
                  <label key={c.id} className="flex items-center justify-between border-b border-line py-2.5 text-[14px]">
                    <span>{c.name}</span>
                    <span className="flex items-center gap-3"><span className="tabular text-mute">{c.price ? `+${rupees(c.price)}` : ''}</span>
                      <input type="checkbox" checked={on} disabled={!on && !!g.max && (addons[g.groupId]?.length ?? 0) >= g.max}
                        onChange={() => setAddons({ ...addons, [g.groupId]: on ? addons[g.groupId].filter((x) => x !== c.id) : [...(addons[g.groupId] || []), c.id] })} className="h-4 w-4 accent-[#1BA672]" /></span>
                  </label>
                );
              })}
            </fieldset>
          ))}
          <Button className="w-full" disabled={busy || missing.length > 0} onClick={() => void confirm()}>
            {busy ? <Spinner /> : null}{missing.length ? `Choose ${missing[0].name}` : `Add item${extra ? ` · +${rupees(extra)}` : ''}`}
          </Button>
          <p className="text-center text-[12px] text-mute">Choices and prices come from Swiggy. Swiggy confirms the final price in your cart.</p>
        </div>
      )}
    </Sheet>
  );
}
