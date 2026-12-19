import { BouquetShelf } from "@/components/home/BouquetShelf";
import { holidayProducts } from "@/components/holiday/holidayProducts";
import { holidayPath } from "@/lib/holiday-pages";
import type { Holiday } from "@/lib/holidays";

/** Сколько букетов показать на главной: один ряд на компьютере. */
const ON_HOME = 4;

/** Праздничная подборка сразу под главным блоком. Мало букетов — блока нет. */
export async function HolidayCollection({ holiday }: { holiday: Holiday }) {
  const { products } = await holidayProducts(holiday);
  if (products.length < 2) return null;
  return <BouquetShelf {...holiday.collection} href={holidayPath(holiday)} products={products.slice(0, ON_HOME)} />;
}
