// Saved dishes and restaurants (stored by MealCompare; prices shown are the menu price when saved).
import { ArrowLeft, Heart, Scale } from 'lucide-react';
import { rupees } from '../api';
import { go } from '../lib/router';
import { useFavourites, FavButton } from '../ui/favourites';
import { AddButton } from '../ui/cart';
import { Empty, ErrorNote, Img, Skeleton } from '../ui/kit';

export default function Saved() {
  const { list, error } = useFavourites();
  const dishes = (list || []).filter((f) => f.kind === 'dish');
  const places = (list || []).filter((f) => f.kind === 'restaurant');
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-4 flex items-center gap-2">
        <button onClick={() => (history.length > 1 ? history.back() : go('/'))} aria-label="Back" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-wash"><ArrowLeft size={22} /></button>
        <h1 className="text-[22px] font-extrabold text-ink md:text-[26px]">Saved</h1>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {list === null ? <Skeleton className="h-40" /> : list.length === 0 ? (
        <Empty icon={<Heart size={24} />} title="Nothing saved yet" body="Tap the heart on any dish or kitchen in a comparison to keep it here." />
      ) : (
        <div className="grid gap-8 lg:grid-cols-2">
          <section>
            <h2 className="mb-2 text-[17px] font-extrabold text-ink">Dishes</h2>
            {dishes.length === 0 ? <p className="text-[13px] text-mute">No saved dishes.</p> : (
              <ul className="divide-y divide-line">
                {dishes.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 py-3">
                    <Img src={d.imageUrl || undefined} alt={d.name} className="h-14 w-14 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-bold text-ink">{d.name}</p>
                      <p className="truncate text-[12.5px] text-mute">{d.restaurantName}{d.price != null ? ` · ${rupees(d.price)} when saved` : ''}</p>
                      <div className="mt-1 flex gap-3 text-[12.5px] font-bold">
                        <button className="text-swiggy" onClick={() => go('/search', { q: d.name })}>Compare</button>
                        <button className="flex items-center gap-1 text-swiggy" onClick={() => go('/similar', { name: d.name, price: d.price ?? undefined, id: d.refId })}><Scale size={13} />Cheaper</button>
                      </div>
                    </div>
                    {d.restaurantId && <AddButton compact input={{ restaurantId: d.restaurantId, restaurantName: d.restaurantName || '', menuItemId: d.refId, name: d.name }} />}
                    <FavButton fav={d} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h2 className="mb-2 text-[17px] font-extrabold text-ink">Kitchens</h2>
            {places.length === 0 ? <p className="text-[13px] text-mute">No saved kitchens.</p> : (
              <ul className="divide-y divide-line">
                {places.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1"><p className="truncate text-[14.5px] font-bold text-ink">{p.name}</p></div>
                    <FavButton fav={p} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
