import { CONTACTS } from "@/lib/contacts";
import { getProductsByIds, type Product } from "@/lib/products";
import { orderTitle } from "@/lib/product-title";
import { isInSeason } from "@/lib/season";
import { canBuyOnYandex, yandexPrice } from "@/lib/yandex-price";
import { YandexReply, asObject, asText } from "@/lib/yandex-buy/api";

/** Студия одна — она же и «склад» в ответах Яндексу. */
export const STUDIO_ID = "floria";

/**
 * Букеты собираем под заказ, поштучного остатка у них нет. Яндексу нужно
 * число — столько одинаковых букетов студия соберёт на один заказ.
 */
const AVAILABLE = 10;

export type Wanted = { id: string; quantity: number };
export type Good = { id: string; product: Product; name: string; price: number; available: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readItems(value: unknown): Wanted[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) throw new YandexReply(400, "Invalid request format: items");
  return value.map((raw) => {
    const item = asObject(raw);
    const id = asText(item.id, 100);
    const quantity = Number(item.quantity);
    if (!id || !Number.isInteger(quantity) || quantity < 1) throw new YandexReply(400, "Invalid request format: items");
    return { id, quantity };
  });
}

/**
 * Что из запрошенного есть на сайте. Скрытый букет или букет не по сезону
 * возвращаем с нулём: «кончился» Яндекс показать умеет, а пропажу — нет.
 */
export async function loadGoods(items: Wanted[]): Promise<Map<string, Good>> {
  const ids = [...new Set(items.map((i) => i.id.toLowerCase()))].filter((id) => UUID.test(id));
  const products = ids.length ? await getProductsByIds(ids) : [];
  return new Map(
    products.map((p) => [
      p.id,
      {
        id: p.id,
        product: p,
        name: orderTitle(p, p.sizes[0]?.label),
        price: yandexPrice(p),
        available: p.isActive && !p.isAddon && isInSeason(p.seasonMonths) && canBuyOnYandex(p) ? AVAILABLE : 0,
      },
    ])
  );
}

export async function basketCheck(items: Wanted[]) {
  const goods = await loadGoods(items);
  const found = [...new Set(items.map((i) => i.id.toLowerCase()))].flatMap((id) => goods.get(id) ?? []);
  if (found.length === 0) throw new YandexReply(404, "Товары не найдены");
  return {
    items: found.map((g) => ({
      id: g.id,
      name: g.name,
      regular_price: g.price,
      final_price: g.price,
      ...(g.product.images[0] ? { img: g.product.images[0] } : {}),
      url: `${CONTACTS.siteUrl}/catalog/${g.product.slug}`,
      warehouses: [{ id: STUDIO_ID, available_quantity: g.available }],
      dimensions: {},
      characteristics: [],
      variations: [],
    })),
  };
}

/** Чего не хватает или что подорожало — в виде, который Яндекс ждёт в ответе «цена изменилась». */
export function actualInventory(items: (Wanted & { price: number })[], goods: Map<string, Good>) {
  return {
    items: items.map((i) => {
      const good = goods.get(i.id.toLowerCase());
      const price = good?.price ?? i.price;
      return { id: i.id, regular_price: price, final_price: price, warehouses: [{ id: STUDIO_ID, available_quantity: good?.available ?? 0 }] };
    }),
  };
}

export function warehouses(query: URLSearchParams) {
  const all = [
    {
      id: STUDIO_ID,
      title: "Студия Floria",
      address: CONTACTS.addressFull,
      phone: CONTACTS.phone,
      // Самовывоз Яндекс предлагает без даты, а букет «под заказ» собираем
      // от двух дней: человек пришёл бы к пустой полке. Пока только доставка.
      self_pickup_options: {
        enabled: false,
        schedule: { restrictions: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, time_from: "08:00", time_to: "22:00", time_zone: 3 })) },
      },
      ycp_delivery_options: { enabled: true },
    },
  ];
  const offset = Math.max(Number(query.get("offset")) || 0, 0);
  const limit = Math.max(Number(query.get("limit")) || all.length, 1);
  return { warehouses: all.slice(offset, offset + limit), total_count: all.length };
}
