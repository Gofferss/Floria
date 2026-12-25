import { yandexRoute } from "@/lib/yandex-buy/api";
import { openCheckout } from "@/lib/yandex-buy/orders";

export const POST = yandexRoute("оформление", ({ body }) => openCheckout(body), {
  alarm: { title: "Покупатель не смог оформить заказ в Яндексе", hint: "Обычно дело в настройках кабинета YCP." },
});
