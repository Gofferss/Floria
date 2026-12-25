import { yandexRoute } from "@/lib/yandex-buy/api";
import { orderState } from "@/lib/yandex-buy/orders";

export const dynamic = "force-dynamic";

export const GET = yandexRoute("состояние заказа", ({ query }) => orderState(query));
