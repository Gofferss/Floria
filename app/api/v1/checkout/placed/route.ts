import { yandexRoute } from "@/lib/yandex-buy/api";
import { placeOrder } from "@/lib/yandex-buy/orders";

export const POST = yandexRoute("заказ оформлен", ({ query, body }) => placeOrder(query, body));
