import { yandexRoute } from "@/lib/yandex-buy/api";
import { basketCheck, readItems } from "@/lib/yandex-buy/goods";

export const POST = yandexRoute("корзина", ({ body }) => basketCheck(readItems(body.items)));
