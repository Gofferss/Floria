"use client";

import { useEffect, useState } from "react";
import { useCart } from "@/components/cart/CartProvider";
import { CheckIcon } from "@/components/ui/Icons";
import { listAddons, type AddonOffer } from "@/lib/actions/cart";
import { trackEvent } from "@/lib/analytics/track";

const currency = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0,
});

// Один список на вкладку: корзину открывают много раз, а дополнения за это
// время не меняются. Цену и наличие всё равно проверят форма заказа и сервер.
let loaded: Promise<AddonOffer[]> | null = null;

function loadAddons(): Promise<AddonOffer[]> {
  loaded ??= listAddons().catch((error) => {
    console.error("Не удалось получить дополнения:", error);
    loaded = null;
    return [];
  });
  return loaded;
}

/** Сколько показать сразу: ряд из трёх не отодвигает букет с экрана. */
const FIRST = 3;

type AddonOffersProps = {
  /** Пора загружать: корзину открыли или началось оформление. */
  active: boolean;
  className?: string;
};

/**
 * «Добавить к букету»: игрушка, ваза, сладости. Нажатие добавляет, повторное
 * убирает — на странице заказа другого способа передумать нет. Пока в
 * админке не заведено ни одного дополнения, блока на сайте нет.
 */
export function AddonOffers({ active, className = "" }: AddonOffersProps) {
  const { items, addItem, removeItem } = useCart();
  const [offers, setOffers] = useState<AddonOffer[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void loadAddons().then((list) => {
      if (!cancelled) setOffers(list);
    });
    return () => {
      cancelled = true;
    };
  }, [active]);

  if (offers.length === 0 || !items.some((i) => !i.isAddon)) return null;

  const inCart = new Set(items.map((i) => i.productSlug));
  // Свёрнутый список — один ряд, и выбранное из него не пропадает: оно
  // занимает место последних предложений.
  let free = FIRST - offers.filter((o) => inCart.has(o.slug)).length;
  const visible = showAll ? offers : offers.filter((o) => inCart.has(o.slug) || free-- > 0);

  return (
    <section aria-label="Добавить к букету" className={className}>
      <h3 className="font-display text-sm font-semibold text-ink">Добавить к букету</h3>
      <ul className="mt-3 grid grid-cols-3 gap-2.5">
        {visible.map((offer) => {
          const id = `${offer.slug}__std`;
          const added = inCart.has(offer.slug);
          return (
            <li key={offer.slug}>
              <button
                type="button"
                aria-pressed={added}
                aria-label={`${offer.name}, ${currency.format(offer.price)}`}
                onClick={() => {
                  if (added) return removeItem(id);
                  trackEvent("add_to_cart", offer.name);
                  addItem(
                    { id, productSlug: offer.slug, name: offer.name, size: "", price: offer.price, image: offer.image, availabilityMode: "in_stock", isAddon: true },
                    1,
                    { openDrawer: false }
                  );
                }}
                className={`flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-white text-left transition ${
                  added ? "border-gold-500 ring-1 ring-gold-500" : "border-lavender-100 hover:border-gold-300"
                }`}
              >
                <span className="relative block aspect-square w-full bg-lavender-50">
                  <img src={offer.image} alt="" loading="lazy" className="h-full w-full object-cover" />
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full font-display text-base leading-none shadow-sm ${
                      added ? "bg-gold-500 text-white" : "bg-white text-ink"
                    }`}
                  >
                    {added ? <CheckIcon className="h-3.5 w-3.5" /> : "+"}
                  </span>
                </span>
                <span className="flex flex-1 flex-col gap-1 p-2.5">
                  <span className="font-body text-xs leading-snug text-ink/80">{offer.name}</span>
                  <span className="mt-auto font-display text-xs font-semibold text-ink">{currency.format(offer.price)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!showAll && visible.length < offers.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-3 font-body text-xs text-gold-700 underline underline-offset-4 hover:text-gold-600"
        >
          Показать все ({offers.length})
        </button>
      )}
    </section>
  );
}
