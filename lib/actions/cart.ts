"use server";

import { getAddons, getProductsForCart } from "@/lib/products";
import { isInSeason } from "@/lib/season";
import { orderTitle } from "@/lib/product-title";

// ================================================================
// Сверка корзины с каталогом перед оформлением.
//
// Корзина живёт в браузере неделями. За это время букет дорожает, уходит
// «под заказ» или исчезает, а человек видит старую цену. Сервер же считает
// по новой — и в заказе оказывалась сумма, которой на экране не было.
// ================================================================

export type CartCheckItem = { id: string; productSlug: string; size: string };
export type CartFreshItem =
  | { id: string; available: true; name: string; size: string; price: number; image?: string; availabilityMode: "in_stock" | "made_to_order"; isAddon: boolean }
  | { id: string; available: false };

const MAX_ITEMS = 50;

export async function checkCart(items: CartCheckItem[]): Promise<CartFreshItem[]> {
  if (!Array.isArray(items)) return [];
  const asked = items.slice(0, MAX_ITEMS).filter((i) => typeof i?.id === "string" && typeof i?.productSlug === "string");
  const products = await getProductsForCart([...new Set(asked.map((i) => i.productSlug))]);
  return asked.map((item): CartFreshItem => {
    const product = products.get(item.productSlug);
    if (!product || !isInSeason(product.seasonMonths) || product.pricingMode === "on_request") return { id: item.id, available: false };
    const size = product.sizes.find((s) => s.label === item.size) ?? product.sizes[0];
    return {
      id: item.id,
      available: true,
      name: orderTitle(product),
      size: size.label,
      price: product.basePrice + size.priceModifier,
      image: product.images[0],
      availabilityMode: product.availabilityMode,
      isAddon: product.isAddon,
    };
  });
}

export type AddonOffer = { slug: string; name: string; price: number; image: string };

/** Дополнения к букету для корзины. Без фото не предлагаем: непонятно, что это. */
export async function listAddons(): Promise<AddonOffer[]> {
  return (await getAddons())
    .filter((p) => p.images.length > 0)
    .map((p) => ({ slug: p.slug, name: p.name, price: p.basePrice, image: p.images[0] }));
}
