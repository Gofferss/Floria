import { BouquetShelf } from "@/components/home/BouquetShelf";
import { holidayProducts } from "@/components/holiday/holidayProducts";
import { SAME_DAY_CUTOFF_HOUR } from "@/lib/checkout";
import type { Holiday } from "@/lib/holidays";
import { getProducts } from "@/lib/products";

const ON_HOME = 8;

/**
 * Букеты, которые можно привезти сегодня, — чтобы на главной сразу было
 * видно, что это цветочный магазин. Каждый день полка другая: берём из
 * каталога «с просветами» и сдвигаем начало. Праздничные уже стоят выше.
 */
export async function TodayBouquets({ holiday }: { holiday: Holiday | null }) {
  const festive = holiday ? (await holidayProducts(holiday)).products.slice(0, 4).map((p) => p.id) : [];
  const ready = (await getProducts()).filter(
    (p) => p.images.length > 0 && p.pricingMode === "bouquet" && p.availabilityMode === "in_stock" && !festive.includes(p.id)
  );
  if (ready.length < 4) return null;

  const count = ready.length >= ON_HOME ? ON_HOME : 4;
  const shift = Math.floor(Date.now() / 86_400_000) % ready.length;
  const products = Array.from({ length: count }, (_, i) => ready[(Math.floor((i * ready.length) / count) + shift) % ready.length]);

  return (
    <BouquetShelf
      title="Букеты с доставкой сегодня"
      text={`Закажите до ${SAME_DAY_CUTOFF_HOUR}:00 — привезём в тот же день.`}
      href="/catalog"
      products={products}
    />
  );
}
