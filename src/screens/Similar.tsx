// "Similar but cheaper": real Swiggy listings that share the dish's key words and cost less, with what's same and what differs.
import { useEffect, useState } from 'react';
import { ArrowLeft, Scale } from 'lucide-react';
import { api, rupees } from '../api';
import { go } from '../lib/router';
import { useSession } from '../lib/session';
import { AddButton } from '../ui/cart';
import { FavButton } from '../ui/favourites';
import { TraceButton } from '../ui/shared';
import { Empty, ErrorNote, Img, InfoNote, Rating, Skeleton, Spinner, VegMark } from '../ui/kit';
import type { SimilarResult } from '../../shared/types';

export default function Similar({ params }: { params: URLSearchParams }) {
  const { status } = useSession();
  const name = params.get('name') || '';
  const price = params.get('price') ? Number(params.get('price')) : undefined;
  const [data, setData] = useState<SimilarResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!name) return;
    const ctrl = new AbortController();
    setData(null); setErr(null);
    api<SimilarResult>('/similar', { body: { name, price, menuItemId: params.get('id') || undefined, isVeg: params.get('veg') === '1' ? true : undefined }, signal: ctrl.signal })
      .then(setData).catch((e) => { if (!ctrl.signal.aborted) setErr((e as Error).message); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, price, tick, status?.address?.id]);

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-4 flex items-start gap-2">
        <button onClick={() => (history.length > 1 ? history.back() : go('/'))} aria-label="Back" className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-mute"><Scale size={14} />Similar but cheaper</p>
          <h1 className="text-[22px] font-extrabold leading-tight text-ink md:text-[26px]">Like “{name}”, for less</h1>
        </div>
      </div>
      {!name && <Empty title="Pick a dish first" body="Open any dish in a comparison and tap “Similar but cheaper”, or search “something like paneer tikka but cheaper”." />}
      {err && <ErrorNote onRetry={() => setTick((t) => t + 1)}>{err}</ErrorNote>}
      {name && !data && !err && (
        <div className="space-y-3" role="status"><p className="flex items-center gap-2 text-[13.5px] font-semibold text-mute"><Spinner />Looking through Swiggy menus near you…</p>{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      )}
      {data && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
            <span>Compared against <b>{data.reference.price != null ? rupees(data.reference.price) : 'no reference price'}</b></span>
            <span className="text-mute">({data.reference.basis})</span>
            <span className="ml-auto"><TraceButton trace={data.trace} /></span>
          </div>
          {data.note && <div className="mb-4"><InfoNote>{data.note}</InfoNote></div>}
          {data.options.length === 0 ? (
            <Empty title="Nothing cheaper and similar enough right now" body="We only show open kitchens rated 3.8★+ whose dish shares the key words with yours. Try again later or with another dish." />
          ) : (
            <ul className="space-y-3">
              {data.options.map((o) => (
                <li key={`${o.hit.restaurantId}-${o.hit.menuItemId}`} className="flex gap-3.5 rounded-2xl border border-line p-3">
                  <div className="relative shrink-0">
                    <Img src={o.hit.imageUrl} alt={o.hit.name} className="h-[88px] w-[88px] rounded-xl" />
                    <div className="absolute -bottom-3 left-1/2 -translate-x-1/2">
                      <AddButton compact input={{ restaurantId: o.hit.restaurantId, restaurantName: o.hit.restaurantName, menuItemId: o.hit.menuItemId, name: o.hit.name }} />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[15px] font-extrabold text-ink"><VegMark veg={o.hit.isVeg} size={11} /><span className="truncate">{o.hit.name}</span></p>
                        <p className="truncate text-[13px] text-mute">{o.hit.restaurantName}</p>
                        <div className="mt-0.5 flex items-center gap-2 text-[12.5px] text-ink-2"><Rating value={o.restaurant?.rating ?? o.hit.rating ?? null} count={o.restaurant?.totalRatings} />{o.restaurant?.etaRange && <span>{o.restaurant.etaRange.toLowerCase()}</span>}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[17px] font-extrabold tabular text-ink">{rupees(o.hit.price)}</p>
                        <p className="text-[11px] text-mute">menu price</p>
                        {o.saving != null && o.saving > 0 && <p className="text-[12px] font-bold text-good">{rupees(o.saving)} less</p>}
                      </div>
                    </div>
                    <p className="mt-1.5 text-[12.5px] text-ink-2"><span className="font-bold">Same: </span>{o.shared.join(', ') || '—'}{o.differs.length > 0 && <><span className="font-bold"> · Different: </span>{o.differs.join(', ')}</>}</p>
                    {o.estimate && <p className="mt-1 text-[12px] text-[#9A5B00]">~{rupees(o.estimate.toPay)} est. payable · {o.estimate.basis}</p>}
                    <div className="mt-1 flex justify-end"><FavButton fav={{ kind: 'dish', refId: o.hit.menuItemId, name: o.hit.name, restaurantId: o.hit.restaurantId, restaurantName: o.hit.restaurantName, price: o.hit.price, imageUrl: o.hit.imageUrl ?? null }} /></div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[12px] text-mute">“Similar” means the dish names share key words (for example “paneer”, “tikka”). Taste isn’t compared, and saving is on the menu price; open a comparison to see final bills.</p>
        </>
      )}
    </div>
  );
}
