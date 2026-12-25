import { yandexRoute, asObject } from "@/lib/yandex-buy/api";
import { deliveryOptions, isInCity, readAddress } from "@/lib/yandex-buy/delivery";
import { loadGoods, readItems } from "@/lib/yandex-buy/goods";

// Пустой список — «сюда не привозим»: другой город, пункт выдачи или букет кончился.
export const POST = yandexRoute("доставка", async ({ body }) => {
  const items = readItems(body.items);
  const target = asObject(body.delivery_target);
  if (target.delivery_method !== "courier" || !isInCity(readAddress(target.address))) return { delivery_options: [] };
  const goods = await loadGoods(items);
  const wanted = items.map((i) => goods.get(i.id.toLowerCase()));
  if (wanted.some((g) => !g || g.available === 0)) return { delivery_options: [] };
  return { delivery_options: deliveryOptions(wanted.some((g) => g?.product.availabilityMode === "made_to_order")) };
});
