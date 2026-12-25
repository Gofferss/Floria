import { DELIVERY_PRICE, STUDIO_UTC_OFFSET_HOURS, TIME_SLOTS, earliestDeliveryDate, isSlotOver } from "@/lib/checkout";
import { asObject, asText } from "@/lib/yandex-buy/api";

// ================================================================
// Доставка для кнопки «Купить»: те же интервалы, цена и сроки, что в
// корзине сайта. «Как можно скорее» здесь нет: Яндексу нужны точные часы.
// ================================================================

/** На сколько дней вперёд показываем даты. */
const DAYS = 14;

const SLOTS = TIME_SLOTS.flatMap((s) => (s.from && s.to ? [{ id: s.id, from: s.from as string, to: s.to as string }] : []));

export type Address = { locality: string; street: string; apartment: string; entrance: string; floor: string; intercom: string; lat: number | null; lon: number | null };

export function readAddress(value: unknown): Address {
  const a = asObject(value);
  const point = asObject(a.coordinates);
  const lat = Number(point.lat);
  const lon = Number(point.lon);
  const known = typeof point.lat === "number" && typeof point.lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0);
  return {
    locality: asText(a.locality, 150),
    street: asText(a.address, 300),
    apartment: asText(a.apartment, 50),
    entrance: asText(a.entrance, 50),
    floor: asText(a.floor, 50),
    intercom: asText(a.intercom, 50),
    lat: known ? lat : null,
    lon: known ? lon : null,
  };
}

const CENTER = { lat: 44.952, lon: 34.102 };
/** Внутри этого круга — город и его окраины. */
const CITY_KM = 10;
/** Написано «Симферополь», а точка дальше — адрес разобран неверно. */
const TOO_FAR_KM = 25;

function kmFromCenter(lat: number, lon: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat - CENTER.lat) * rad;
  const dLon = (lon - CENTER.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(CENTER.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

/** Возим по Симферополю. «Симферопольский район» и «Симферопольское шоссе» в другом городе — не он. */
export function isInCity(a: Address): boolean {
  const km = a.lat !== null && a.lon !== null ? kmFromCenter(a.lat, a.lon) : null;
  const text = `${a.locality}, ${a.street}`;
  if (/симферополь(?!ск)/i.test(text)) return km === null || km <= TOO_FAR_KM;
  if (/(?<!\p{L})(?:район|р-н|село|посёлок|поселок|пгт|деревня)(?!\p{L})|(?<!\p{L})(?:с|пос)\./iu.test(text)) return false;
  return km !== null && km <= CITY_KM;
}

/** Город в заказе хранится отдельно — в адресе он был бы написан дважды. Чужой город оставляем. */
export function addressLine(a: Address): string {
  const street = a.street.replace(/^(?:россия,\s*)?(?:республика крым,\s*)?(?:г\.?\s*|город\s+)?симферополь\s*,\s*/iu, "").trim() || a.street;
  return isInCity(a) || !a.locality || street.includes(a.locality) ? street : `${a.locality}, ${street}`;
}

export function deliveryOptions(hasMadeToOrder: boolean, now = new Date()) {
  const first = new Date(`${earliestDeliveryDate({ hasMadeToOrder, now })}T00:00:00Z`);
  return Array.from({ length: DAYS }, (_, i) => new Date(first.getTime() + i * 86_400_000).toISOString().slice(0, 10)).flatMap((date) =>
    SLOTS.filter((slot) => !isSlotOver(slot.id, date, now)).map((slot) => ({
      id: `${date}_${slot.id}`,
      cost: DELIVERY_PRICE,
      delivery_date_interval: {
        start_interval: { date, time: `${slot.from}:00` },
        end_interval: { date, time: `${slot.to}:00` },
        time_zone: STUDIO_UTC_OFFSET_HOURS,
      },
    }))
  );
}

const ASK_TIME = "время уточните по телефону";

export type When = { date: string; from: string | null; to: string | null; label: string };

/** Ближайший день, к которому студия успеет. Час — по телефону. */
export function earliestWhen(toOrder: boolean, now = new Date()): When {
  return { date: earliestDeliveryDate({ hasMadeToOrder: toOrder, now }), from: null, to: null, label: ASK_TIME };
}

/**
 * День и часы, которые выбрал покупатель. Пустые часы бывают, если доставку
 * настроили в кабинете Яндекса без интервалов: заказ берём, время — по телефону.
 */
export function readWhen(value: unknown): When | null {
  const interval = asObject(value);
  const start = asObject(interval.start_interval);
  const end = asObject(interval.end_interval);
  const date = asText(start.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return null;
  const time = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d/.exec(asText(v, 8))?.[0] ?? null;
  const from = time(start.time);
  const to = time(end.time);
  const whole = from !== null && to !== null && asText(end.date, 10) === date;
  return whole ? { date, from, to, label: `${from}–${to}` } : { date, from: null, to: null, label: ASK_TIME };
}

/** День уже не подходит: оформляли долго или букет собираем от двух дней. */
export function isTooLate(when: When, hasMadeToOrder: boolean, now = new Date()): boolean {
  if (when.date < earliestDeliveryDate({ hasMadeToOrder, now })) return true;
  const slot = SLOTS.find((s) => s.from === when.from && s.to === when.to);
  return slot ? isSlotOver(slot.id, when.date, now) : false;
}
