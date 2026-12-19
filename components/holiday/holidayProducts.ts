import { cache } from "react";
import { getProducts, type Product } from "@/lib/products";
import type { Holiday } from "@/lib/holidays";

/**
 * Букеты к празднику: из его категории, а пока там пусто — подходящие по
 * названию. Сначала те, что в наличии: их можно привезти сегодня.
 * cache — главный блок и подборка под ним спрашивают одно и то же.
 */
export const holidayProducts = cache(async (holiday: Holiday): Promise<{ products: Product[]; href: string }> => {
  const all = (await getProducts()).filter((p) => p.images.length > 0 && p.pricingMode === "bouquet");
  const own = all.filter((p) => p.categorySlug === holiday.category);
  const fits = own.length > 0 || !holiday.fallback ? own : all.filter((p) => holiday.fallback!.test(p.name));
  return {
    products: [...fits].sort((a, b) => Number(b.availabilityMode === "in_stock") - Number(a.availabilityMode === "in_stock")),
    href: own.length > 0 ? `/catalog?category=${holiday.category}` : "/catalog",
  };
});
