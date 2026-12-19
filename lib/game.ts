import type { Holiday, HolidayLook } from "@/lib/holidays";

// ================================================================
// Игра «Найди 5 …»: по сайту спрятаны пять предметов, за все — бонусы.
//
// Предмет зависит от праздника, места одни и те же: игрок по пути смотрит
// каталог, букеты и доставку. Здесь — только то, что можно знать браузеру.
// Кто что нашёл и выдача подарка — lib/game-server.ts, правила выдачи —
// миграция 050.
// ================================================================

export const SPOTS = [
  { id: "home", label: "Главная", href: "/", hint: "под категориями" },
  { id: "catalog", label: "Каталог", href: "/catalog", hint: "на одной из карточек" },
  { id: "bouquet", label: "Страница любого букета", href: "/catalog", hint: "рядом с составом" },
  { id: "delivery", label: "Доставка и оплата", href: "/delivery", hint: "ближе к концу" },
  { id: "blog", label: "Блог", href: "/blog", hint: "вверху, у заголовка" },
] as const;

export type SpotId = (typeof SPOTS)[number]["id"];
export const isSpot = (value: unknown): value is SpotId => SPOTS.some((s) => s.id === value);

/** Что ищем: название игры, предмет в именительном и «все снежинки». */
export const FINDS: Record<HolidayLook, { title: string; one: string; all: string }> = {
  winter: { title: "Найдите 5 снежинок", one: "Снежинка", all: "Все снежинки найдены" },
  romance: { title: "Найдите 5 сердечек", one: "Сердечко", all: "Все сердечки найдены" },
  spring: { title: "Найдите 5 тюльпанов", one: "Тюльпан", all: "Все тюльпаны найдены" },
  autumn: { title: "Найдите 5 листиков", one: "Листик", all: "Все листики найдены" },
};

/** Что игре нужно на странице. */
export type GameView = {
  key: string;
  look: HolidayLook;
  gift: number;
  maxGifts: number;
  /** Последний день игры, YYYY-MM-DD. */
  until: string;
  /** Какую часть букетов можно оплатить бонусами, %. */
  bonusPercent: number;
  found: SpotId[];
  /** Только сотруднику: игра ещё не открыта для всех. */
  test: boolean;
};

export type ClaimResult =
  | { status: "ok"; gift: number; balance: number }
  | { status: "already" | "over" | "closed" | "login" | "no_customer" | "not_all" | "busy" | "error" };

/** Игра живёт один праздник: в следующем году — новый ключ и новые подарки. */
export const gameKey = (holiday: Holiday, run: { day: string }): string => `${holiday.key}-${run.day.slice(0, 4)}`;

/** «200 бонусов», «201 бонус», «32 бонуса». */
export function bonusWord(n: number): string {
  const ten = n % 10;
  const hundred = n % 100;
  if (ten === 1 && hundred !== 11) return "бонус";
  return ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? "бонуса" : "бонусов";
}
