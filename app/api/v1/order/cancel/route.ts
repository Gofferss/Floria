import { yandexRoute } from "@/lib/yandex-buy/api";
import { cancelOrder } from "@/lib/yandex-buy/orders";

export const POST = yandexRoute("отмена заказа", ({ query }) => cancelOrder(query));
