import type { Product } from "@/lib/products";
import type { Category } from "@/lib/categories";
import { MADE_TO_ORDER_LEAD_DAYS } from "@/lib/checkout";

// ================================================================
// Прайс-лист для карточки студии в Яндекс Картах и для Яндекс Товаров.
//
// Два вида одного и того же списка: YML — по постоянной ссылке
// /yandex.xml, её Яндекс Бизнес читает сам; таблица — по их же шаблону,
// чтобы поправить руками и загрузить файлом (/admin/catalog/yandex).
//
// Правила — из справки Яндекс Бизнеса «Прайс-лист компании»: без цены
// товар не публикуют, цена — одна точная, название до 250 знаков,
// описание до 3000, фото — одна прямая ссылка. Порядок в карточке —
// как в файле.
// ================================================================

const NAME_MAX = 250;
const DESCRIPTION_MAX = 3000;
const BRAND = "Floria";

export type YandexOffer = {
  id: string;
  category: { number: number; title: string };
  name: string;
  description: string;
  price: number;
  picture: string | null;
  url: string;
  /** Цена за штуку, а не за букет. */
  perStem: boolean;
};

/** Двойные пробелы и «розы,гортензии» на сайте почти не видны, а в карточке Яндекса бросаются в глаза. */
function tidy(text: string): string {
  return text.replace(/\s+/g, " ").replace(/,(?=\p{L})/gu, ", ").trim();
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/**
 * Слова, которые Яндекс Товары не допускают в описании: из-за ошибок у четверти
 * товаров отключают весь список. «Заказ» сюда тоже входит.
 * Справка: yandex.ru/support/merchants/ru/offers, элемент description.
 */
const BANNED = /(?<!\p{L})(?:заказ|скидк|распродаж|дешёв|дешев|подар(?:ок|к)|бесплатн|акци[яиюей]|специальн\p{L}* цен|новинк|аналог|хит(?!\p{L})|new(?!\p{L}))/iu;

/** Убираем целое предложение: без одного слова оно теряет смысл. На сайте текст не меняется. */
function withoutBanned(text: string): string {
  return text
    .split(/(?<=[.!?…])\s+/)
    .filter((part) => !BANNED.test(part))
    .join(" ");
}

/** Цена — как в корзине при обычном размере: вилку цен Яндекс не принимает. */
export function yandexPrice(p: Product): number {
  return Math.round(p.basePrice + (p.sizes[0]?.priceModifier ?? 0));
}

/** Кнопка «Купить» — только у собранных букетов: один стебель курьер не повезёт. */
export function canBuyOnYandex(p: Product): boolean {
  return p.pricingMode === "bouquet" && yandexPrice(p) > 0;
}

/**
 * Букеты, которые сейчас видны на сайте, — по категориям, как в каталоге.
 * «Под заказ» тоже идёт: у Яндекса «нет в наличии» значит «спрятать».
 */
export function yandexOffers(products: Product[], categories: Category[], siteUrl: string): { offers: YandexOffer[]; noPrice: Product[] } {
  const order = new Map(categories.map((c, i) => [c.slug, { number: i + 1, title: c.title }]));
  const other = { number: categories.length + 1, title: "Букеты" };
  const noPrice: Product[] = [];
  const offers: YandexOffer[] = [];

  for (const p of products) {
    const price = yandexPrice(p);
    if (price <= 0) {
      noPrice.push(p);
      continue;
    }
    const perStem = p.pricingMode === "per_stem";
    const about = withoutBanned(tidy(p.description)) || (p.composition.length ? `Состав: ${p.composition.join(", ")}` : "");
    const notes = [about && sentence(about), perStem && "Цена за 1 штуку.", p.availabilityMode === "made_to_order" && `Срок изготовления — от ${MADE_TO_ORDER_LEAD_DAYS} дней.`];
    offers.push({
      id: p.id,
      category: order.get(p.categorySlug) ?? other,
      // Маленькое название различает букеты с одинаковым составом.
      name: cut(tidy(p.nickname ? `${p.name} «${p.nickname}»` : p.name), NAME_MAX),
      description: cut(notes.filter(Boolean).join(" "), DESCRIPTION_MAX),
      price,
      picture: p.images[0] ?? null,
      url: `${siteUrl}/catalog/${p.slug}`,
      perStem,
    });
  }
  offers.sort((a, b) => a.category.number - b.category.number);
  return { offers, noPrice };
}

/** Символы, которым в XML не место вовсе, выбрасываем: один такой ломает весь файл. */
function xmlText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Время студии (UTC+3) в виде, который ждёт YML. */
function ymlDate(now: Date): string {
  return `${new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 19)}+03:00`;
}

export function yandexYml(offers: YandexOffer[], siteUrl: string, now = new Date()): string {
  const categories = new Map(offers.map((o) => [o.category.number, o.category.title]));
  const tag = (name: string, value: string | number) => `        <${name}>${xmlText(String(value))}</${name}>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<yml_catalog date="${ymlDate(now)}">`,
    "  <shop>",
    `    <name>${BRAND}</name>`,
    `    <company>${BRAND}</company>`,
    `    <url>${xmlText(siteUrl)}</url>`,
    "    <currencies>",
    '      <currency id="RUB" rate="1"/>',
    "    </currencies>",
    "    <categories>",
    ...[...categories].map(([number, title]) => `      <category id="${number}">${xmlText(title)}</category>`),
    "    </categories>",
    "    <offers>",
    ...offers.flatMap((o) => [
      `      <offer id="${xmlText(o.id)}">`,
      tag("name", o.name),
      tag("vendor", BRAND),
      tag("price", o.price),
      tag("currencyId", "RUB"),
      tag("categoryId", o.category.number),
      ...(o.picture ? [tag("picture", o.picture)] : []),
      ...(o.description ? [tag("description", o.description)] : []),
      tag("url", o.url),
      // Кнопка «Купить» в Яндексе: у букета есть, у цветка поштучно нет. Помечаем всех, как просит их справка.
      `        <param name="is_checkout_enabled">${!o.perStem}</param>`,
      "      </offer>",
    ]),
    "    </offers>",
    "  </shop>",
    "</yml_catalog>",
    "",
  ].join("\n");
}

/** Столбцы — слово в слово из шаблона Яндекса: по ним он узнаёт, где что. */
const COLUMNS = ["Категория", "Название", "Идентификатор", "Описание", "Короткое описание", "Цена", "Фото", "Популярный товар", "В наличии", "Количество", "Единицы измерения", "Ссылка"];

export function yandexTable(offers: YandexOffer[]): (string | number | null)[][] {
  return [
    COLUMNS,
    // «Короткое описание» пустое нарочно: Яндекс сам берёт начало описания.
    // «Популярный товар» решает владелец — не больше десяти на весь список.
    ...offers.map((o) => [
      o.category.title,
      o.name,
      o.id,
      o.description || null,
      null,
      o.price,
      o.picture,
      "Нет",
      "Да",
      o.perStem ? 1 : null,
      o.perStem ? "штука" : null,
      o.url,
    ]),
  ];
}
