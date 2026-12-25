import { yandexRoute } from "@/lib/yandex-buy/api";
import { cancelCheckout } from "@/lib/yandex-buy/orders";

export const POST = yandexRoute("отмена оформления", ({ query, body }) => cancelCheckout(query, body));
