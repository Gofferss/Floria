export const TIME_SLOTS = [
  { id: "asap", label: "Как можно скорее", from: null, to: null },
  { id: "8-10", label: "8:00–10:00", from: "08:00", to: "10:00" },
  { id: "10-13", label: "10:00–13:00", from: "10:00", to: "13:00" },
  { id: "13-16", label: "13:00–16:00", from: "13:00", to: "16:00" },
  { id: "16-19", label: "16:00–19:00", from: "16:00", to: "19:00" },
  { id: "19-22", label: "19:00–22:00", from: "19:00", to: "22:00" },
] as const;

export const DELIVERY_PRICE = 300;

/** Срочная доставка «как можно скорее» — курьер едет вне общего маршрута. */
export const ASAP_SURCHARGE = 150;

/**
 * После этого часа заказ «на сегодня» уже не оформить: студия работает
 * до 22:00, и за оставшийся час собрать букет и довезти нереально.
 * Клиенту остаётся выбрать следующий день (или позвонить и договориться).
 */
export const SAME_DAY_CUTOFF_HOUR = 21;

/**
 * Букеты «под заказ» не собираются день в день — нужно время найти и
 * привезти нужный цветок. Минимальный срок в днях от текущей даты.
 */
export const MADE_TO_ORDER_LEAD_DAYS = 2;

/**
 * Симферополь живёт по московскому времени (UTC+3) круглый год, перевода
 * на летнее/зимнее нет. Считаем «сейчас» по студии явно, а не по часам
 * сервера: контейнер на проде работает в UTC, и без этой поправки
 * отсечка 21:00 срабатывала бы на три часа позже, чем нужно.
 */
export const STUDIO_UTC_OFFSET_HOURS = 3;

/** Дата-время «сейчас» в часовом поясе студии, как обычный Date в UTC-полях. */
export function studioNow(now: Date = new Date()): Date {
  return new Date(now.getTime() + STUDIO_UTC_OFFSET_HOURS * 60 * 60 * 1000);
}

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/**
 * Самая ранняя дата, на которую можно оформить доставку (YYYY-MM-DD).
 * Одна и та же функция используется формой и сервером — иначе клиент
 * увидел бы одни правила, а сервер применил другие.
 */
export function earliestDeliveryDate(options: { hasMadeToOrder: boolean; now?: Date }): string {
  const studio = studioNow(options.now);

  // После отсечки сегодняшний день уже недоступен.
  let earliest = studio.getUTCHours() >= SAME_DAY_CUTOFF_HOUR ? addDays(studio, 1) : studio;

  if (options.hasMadeToOrder) {
    const leadDate = addDays(studio, MADE_TO_ORDER_LEAD_DAYS);
    if (leadDate > earliest) earliest = leadDate;
  }

  return toISODate(earliest);
}

/** За сколько часов до конца интервала он закрывается — как и весь день: в 21:00 при работе до 22:00. */
const SLOT_HOURS_LEFT = 1;

/**
 * Интервал на сегодня уже не успеть: до его конца меньше часа или он прошёл.
 * Одна функция для формы и сервера, как и earliestDeliveryDate.
 */
export function isSlotOver(slotId: string, deliveryDate: string, now?: Date): boolean {
  const slot = TIME_SLOTS.find((s) => s.id === slotId);
  if (!slot?.to) return false;
  const studio = studioNow(now);
  if (deliveryDate !== toISODate(studio)) return false;
  return studio.getUTCHours() >= Number(slot.to.slice(0, 2)) - SLOT_HOURS_LEFT;
}

/**
 * «Как можно скорее» есть только у заказа на сегодня. Раньше его можно было
 * выбрать на любую дату: за букет через неделю брали 150 ₽ «за срочность»,
 * а курьер не знал, к какому часу его везти.
 */
export function isAsapAvailable(deliveryDate: string, now?: Date): boolean {
  const studio = studioNow(now);
  return deliveryDate === toISODate(studio) && studio.getUTCHours() < SAME_DAY_CUTOFF_HOUR;
}

/** Стоимость доставки: самовывоз бесплатно, срочность — с надбавкой. */
export function calcDeliveryPrice(options: { isPickup: boolean; timeSlot: string; itemsTotal: number }): number {
  if (options.isPickup || options.itemsTotal === 0) return 0;
  return DELIVERY_PRICE + (options.timeSlot === "asap" ? ASAP_SURCHARGE : 0);
}

export type CheckoutItem = {
  productSlug: string;
  name: string;
  size: string;
  price: number;
  quantity: number;
  image?: string;
  /** Только для показа: что это дополнение, сервер решает по каталогу. */
  isAddon?: boolean;
};

// Форма полей 1:1 повторяет таблицу `orders` из Шага 1 — это тело будущего
// запроса POST /api/orders (см. ARCHITECTURE.md).
export type CheckoutPayload = {
  customerName: string;
  customerPhone: string;
  /** Нужна для фискального чека по 54-ФЗ — ОФД отправляет его именно сюда. */
  customerEmail: string;
  isRecipientSelf: boolean;
  recipientName: string;
  recipientPhone: string;
  /** true — клиент забирает сам, адрес и стоимость доставки не нужны. */
  isPickup: boolean;
  deliveryDate: string;
  deliveryTimeSlot: string;
  deliveryAddress: string;
  /** Адрес узнает студия у получателя. Только если получатель — не сам заказчик. */
  addressUnknown?: boolean;
  deliveryApartment: string;
  courierComment: string;
  cardText: string;
  /** Не называть получателю отправителя. Имеет смысл, только если получатель — не сам заказчик. */
  isAnonymous: boolean;
  bonusUsed: number;
  /** Промокод как ввёл клиент — сервер перепроверяет его сам, не доверяя скидке с клиента. */
  promoCode: string | null;
  items: CheckoutItem[];
  itemsTotal: number;
  deliveryPrice: number;
  totalAmount: number;
};

export function isValidPhone(value: string): boolean {
  return value.replace(/\D/g, "").length >= 10;
}

/**
 * Проверка почты намеренно мягкая: есть имя, собака, домен с точкой и
 * без пробелов. Полноценная проверка адреса по RFC — задача без решения,
 * а форма заказа не место для спора о том, бывает ли адрес с двумя
 * собаками. Грубые опечатки ловим здесь, настоящую проверку делает
 * почтовый сервер, когда оператор фискальных данных шлёт чек.
 */
export function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(trimmed);
}
