// Swiggy-style bill: every line comes from Swiggy's cart pricing for this exact order.
import { BadgePercent, Info } from 'lucide-react';
import { rupees } from '../api';
import type { Bill, ComparisonOption } from '../../shared/types';
import { InfoNote } from './kit';

export function BillBreakdown({ bill, footnote = true }: { bill: Bill; footnote?: boolean }) {
  const Row = ({ label, value, strike, tone }: { label: React.ReactNode; value: React.ReactNode; strike?: number | null; tone?: 'good' }) => (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-[14px]">
      <span className="text-ink-2">{label}</span>
      <span className={`tabular font-semibold ${tone === 'good' ? 'text-good' : 'text-ink'}`}>
        {strike != null && strike > 0 && <span className="mr-1.5 text-mute line-through">{rupees(strike)}</span>}{value}
      </span>
    </div>
  );
  return (
    <div>
      {bill.lines.length > 0 && (
        <ul className="mb-2 space-y-1 border-b border-dashed border-line pb-3">
          {bill.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 text-[13px]"><span className="text-ink-2">{l.quantity} × {l.name}</span><span className="tabular text-ink">{rupees(l.total, 2)}</span></li>
          ))}
        </ul>
      )}
      <Row label="Item total" value={rupees(bill.itemTotal, 2)} />
      <Row label="Delivery fee" value={bill.deliveryCharge === 0 ? 'FREE' : rupees(bill.deliveryCharge, 2)} strike={bill.deliveryStrikeoff} tone={bill.deliveryCharge === 0 ? 'good' : undefined} />
      <Row label={<span className="inline-flex items-center gap-1">Taxes, platform & packaging<span title="Swiggy reports GST, platform fee and restaurant packaging as one figure in the cart."><Info size={13} className="text-mute" /></span></span>} value={rupees(bill.taxesAndCharges, 2)} />
      {bill.couponDiscount > 0 && <Row label={<span className="inline-flex items-center gap-1"><BadgePercent size={14} className="text-good" />Coupon {bill.couponCode}</span>} value={`−${rupees(bill.couponDiscount, 2)}`} tone="good" />}
      <div className="mt-2 flex items-baseline justify-between border-t border-ink pt-3">
        <span className="text-[16px] font-extrabold text-ink">To pay</span>
        <span className="text-[22px] font-extrabold tabular text-ink">{rupees(bill.toPay, 2)}</span>
      </div>
      {footnote && <p className="mt-2 text-[12px] text-mute">Live Swiggy bill for your selected address. Swiggy shows the same amount at checkout unless prices or offers change.</p>}
    </div>
  );
}

export function payableOf(o: ComparisonOption) {
  return o.bill?.toPay ?? o.estimate?.toPay ?? o.items.reduce((a, i) => a + (i.price ?? 0), 0);
}
export type PriceKind = 'bill' | 'estimate' | 'menu';
export const priceKind = (o: ComparisonOption): PriceKind => (o.bill ? 'bill' : o.estimate ? 'estimate' : 'menu');
export const PRICE_KIND_LABEL: Record<PriceKind, string> = { bill: 'Final payable', estimate: 'Est. payable', menu: 'Menu price' };

export function PriceTag({ o, large }: { o: ComparisonOption; large?: boolean }) {
  if (o.bill) {
    return (
      <div className="text-right">
        <div className={`${large ? 'text-[24px]' : 'text-[18px]'} font-extrabold tabular leading-none text-ink`}>{rupees(o.bill.toPay)}</div>
        <div className="mt-1 text-[11px] font-bold uppercase tracking-wide text-good">Final payable</div>
      </div>
    );
  }
  if (o.estimate) {
    return (
      <div className="text-right" title={o.estimate.basis}>
        <div className={`${large ? 'text-[22px]' : 'text-[17px]'} font-extrabold tabular leading-none text-ink`}>~{rupees(o.estimate.toPay)}</div>
        <div className="mt-1 text-[11px] font-bold uppercase tracking-wide text-[#B86E00]">Est. payable</div>
      </div>
    );
  }
  return (
    <div className="text-right">
      <div className={`${large ? 'text-[22px]' : 'text-[17px]'} font-extrabold tabular leading-none text-ink-2`}>{rupees(payableOf(o))}</div>
      <div className="mt-1 text-[11px] font-semibold text-mute">menu price{o.billStatus === 'error' ? ' · bill unavailable' : ''}</div>
    </div>
  );
}

export function NoBillNote({ o }: { o: ComparisonOption }) {
  if (o.bill) return null;
  if (o.estimate) return <InfoNote>{o.estimate.basis}</InfoNote>;
  return <InfoNote>{o.billNote || 'Final bill not fetched for this kitchen. MealCompare prices the top kitchens live to keep it fast. Menu price shown.'}</InfoNote>;
}
