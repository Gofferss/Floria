/** Как в orders.utm_source отмечен заказ, оформленный кнопкой «Купить» в Яндексе (миграция 055). */
export const YANDEX_BUY_SOURCE = "yandex_buy";
export const isYandexOrder = (source: string | null | undefined): boolean => source === YANDEX_BUY_SOURCE;
