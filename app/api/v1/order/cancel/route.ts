import { yandexRoute } from "@/lib/yandex-buy/api";
import { cancelOrder } from "@/lib/yandex-buy/orders";

export const POST = yandexRoute("отмена заказа", ({ query, body }) => cancelOrder(query, body), {
  alarm: { title: "Отмену из Яндекса сайт не принял", hint: "Сверьте заказ с кабинетом Яндекса → «Заказы»." },
});
