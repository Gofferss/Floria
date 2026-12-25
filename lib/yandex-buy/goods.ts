import { MADE_TO_ORDER_LEAD_DAYS, STUDIO_UTC_OFFSET_HOURS } from "@/lib/checkout";
import { CONTACTS } from "@/lib/contacts";
import { getProductsByIds, type Product } from "@/lib/products";
import { orderTitle } from "@/lib/product-title";
import { isInSeason } from "@/lib/season";
import { canBuyOnYandex, yandexPrice } from "@/lib/yandex-price";
import { YandexReply, asObject, asText } from "@/lib/yandex-buy/api";

/**
 * Срок самовывоза Яндекс спрашивает у склада, а не у букета. Поэтому у одной
 * студии для него два склада: из наличия отдаём сегодня, под заказ — от двух
 * дней. Срок каждому ставят в кабинете YCP. Коды записаны там же — не менять.
 */
const IN_STOCK_ID = "floria";
const TO_ORDER_ID = "floria-order";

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

/** Есть ли в корзине букет, который собираем от двух дней. */
export function hasMadeToOrder(goods: Map<string, Good>): boolean {
  return [...goods.values()].some((g) => g.available > 0 && g.product.availabilityMode === "made_to_order");
}

/**
 * Вся корзина лежит на одном складе: с двух Яндекс собрал бы две посылки и
 * взял за доставку дважды. Есть хоть один букет под заказ — ждёт весь заказ.
 */
function stock(available: number, toOrder: boolean) {
  return [
    { id: IN_STOCK_ID, available_quantity: toOrder ? 0 : available },
    { id: TO_ORDER_ID, available_quantity: toOrder ? available : 0 },
  ];
}

export async function basketCheck(items: Wanted[]) {
  const goods = await loadGoods(items);
  const toOrder = hasMadeToOrder(goods);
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
      warehouses: stock(g.available, toOrder),
      dimensions: {},
      characteristics: [],
      variations: [],
    })),
  };
}

/** Чего не хватает или что подорожало — в виде, который Яндекс ждёт в ответе «цена изменилась». */
export function actualInventory(items: (Wanted & { price: number })[], goods: Map<string, Good>) {
  const toOrder = hasMadeToOrder(goods);
  return {
    items: items.map((i) => {
      const good = goods.get(i.id.toLowerCase());
      const price = good?.price ?? i.price;
      return { id: i.id, regular_price: price, final_price: price, warehouses: stock(good?.available ?? 0, toOrder) };
    }),
  };
}

export function warehouses(query: URLSearchParams) {
  const all = [
    { id: IN_STOCK_ID, title: "Студия Floria", description: "Букеты в наличии: забрать можно в день заказа" },
    { id: TO_ORDER_ID, title: "Студия Floria, букеты под заказ", description: `Букеты под заказ: забрать можно через ${MADE_TO_ORDER_LEAD_DAYS} дня после заказа` },
  ].map((w) => ({
    ...w,
    address: CONTACTS.addressFull,
    phone: CONTACTS.phone,
    self_pickup_options: {
      enabled: true,
      schedule: { restrictions: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, time_from: "08:00", time_to: "22:00", time_zone: STUDIO_UTC_OFFSET_HOURS })) },
    },
    ycp_delivery_options: { enabled: true },
  }));
  const offset = Math.max(Number(query.get("offset")) || 0, 0);
  const limit = Math.max(Number(query.get("limit")) || all.length, 1);
  return { warehouses: all.slice(offset, offset + limit), total_count: all.length };
}
