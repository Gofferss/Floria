import { CONTACTS } from "@/lib/contacts";

// ================================================================
// Яндекс Метрика: откуда приходят, что смотрят, где бросают заказ.
//
// Счётчик включается только с согласия посетителя: он ставит cookie и передаёт
// данные Яндексу, а это уже персональные данные. Там, где видны чужие имена и
// заказы (кабинет, вход, админка), он выключен совсем. Поля форм закрыты от
// записи классом ym-disable-keys, тексты с личным — классом ym-hide-content.
// ================================================================

/** Номер не секретный: он виден в коде любой страницы. */
export const METRIKA_ID = 115220493;

export type MetrikaChoice = "yes" | "no" | null;

const CHOICE_KEY = "floria.metrika";
export const CHOICE_EVENT = "floria:metrika";

const PRIVATE = ["/admin", "/account", "/orders", "/login"];

type Ym = { (id: number, method: string, ...args: unknown[]): void; a?: unknown[][]; l?: number };

declare global {
  interface Window {
    ym?: Ym;
    dataLayer?: unknown[];
  }
}

export function isPrivatePath(path: string): boolean {
  return PRIVATE.some((p) => path === p || path.startsWith(`${p}/`));
}

export function readChoice(): MetrikaChoice {
  try {
    const value = localStorage.getItem(CHOICE_KEY);
    return value === "yes" || value === "no" ? value : null;
  } catch {
    return null;
  }
}

export function saveChoice(choice: "yes" | "no"): void {
  try {
    localStorage.setItem(CHOICE_KEY, choice);
  } catch {
    // Хранилище закрыто — спросим при следующем заходе, а пока не считаем.
  }
  window.dispatchEvent(new Event(CHOICE_EVENT));
}

/** На компьютере разработчика и на стенде не считаем: это не покупатели. */
export function canCount(path: string): boolean {
  return window.location.hostname === new URL(CONTACTS.siteUrl).hostname && readChoice() === "yes" && !isPrivatePath(path);
}

export function startMetrika(): void {
  if (!window.ym) {
    // Очередь, пока скрипт грузится: так её читает сам счётчик.
    const queue: Ym = (...args) => void (queue.a ??= []).push(args);
    queue.l = Date.now();
    window.ym = queue;
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://mc.yandex.ru/metrika/tag.js?id=${METRIKA_ID}`;
    document.head.append(script);
  }
  // defer: просмотры отправляем сами — страницы сайта меняются без перезагрузки.
  window.ym(METRIKA_ID, "init", {
    defer: true,
    webvisor: true,
    clickmap: true,
    trackLinks: true,
    accurateTrackBounce: true,
    ecommerce: "dataLayer",
  });
}

export function stopMetrika(): void {
  window.ym?.(METRIKA_ID, "destruct");
  // Иначе при следующем включении прошлые покупки посчитались бы второй раз.
  window.dataLayer = [];
}

export function sendPage(referer: string): void {
  window.ym?.(METRIKA_ID, "hit", window.location.href, { title: document.title, referer });
}

/** Человек передумал — убираем и то, что счётчик успел сохранить в браузере. */
export function clearTraces(): void {
  const host = window.location.hostname;
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0].trim();
    if (!name.startsWith("_ym")) continue;
    for (const domain of ["", `; domain=${host}`, `; domain=.${host}`]) document.cookie = `${name}=; path=/; max-age=0${domain}`;
  }
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("_ym")) localStorage.removeItem(key);
  } catch {
    // Хранилище закрыто — значит, и сохранять туда было нечего.
  }
}

// ---------- Покупки ----------
// По этим данным Метрика сама ведёт цели «корзина» и «заказ» и считает выручку.

type Goods = { id: string; name: string; /** Нет у букетов с ценой по запросу. */ price?: number; quantity?: number; variant?: string };

function commerce(action: "detail" | "add" | "purchase", products: Goods[], actionField?: { id: string; revenue: number }): void {
  if (typeof window === "undefined" || !canCount(window.location.pathname)) return;
  (window.dataLayer ??= []).push({ ecommerce: { currencyCode: "RUB", [action]: { ...(actionField && { actionField }), products } } });
}

export const goodsViewed = (goods: Goods) => commerce("detail", [goods]);
export const goodsAdded = (goods: Goods) => commerce("add", [goods]);
export const orderPlaced = (id: string, revenue: number, goods: Goods[]) => commerce("purchase", goods, { id, revenue });

/** Заявка на звонок: такой цели Метрика сама не видит. */
export function callbackRequested(): void {
  if (canCount(window.location.pathname)) window.ym?.(METRIKA_ID, "reachGoal", "zayavka");
}
