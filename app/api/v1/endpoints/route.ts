import { yandexRoute } from "@/lib/yandex-buy/api";

export const dynamic = "force-dynamic";

/** Что из протокола Яндекса сайт умеет. */
const ENDPOINTS = [
  "GET /api/v1/endpoints",
  "GET /api/v1/warehouses",
  "GET /api/v1/order",
  "POST /api/v1/checkout/basket/check",
  "POST /api/v1/checkout/delivery/options",
  "POST /api/v1/checkout",
  "POST /api/v1/checkout/placed",
  "POST /api/v1/checkout/cancel",
  "POST /api/v1/order/cancel",
];

export const GET = yandexRoute("список методов", async () => ENDPOINTS);
