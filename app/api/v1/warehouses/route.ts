import { yandexRoute } from "@/lib/yandex-buy/api";
import { warehouses } from "@/lib/yandex-buy/goods";

export const dynamic = "force-dynamic";

export const GET = yandexRoute("склады", async ({ query }) => warehouses(query));
