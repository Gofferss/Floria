"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

// ================================================================
// Возврат в каталог на то же место.
//
// Открывая карточку букета, запоминаем адрес списка (раздел, категория,
// поиск) и сколько было прокручено. После «Сохранить» и «К каталогу»
// возвращаем туда же и подсвечиваем строку.
//
// Память — на вкладку (sessionStorage): у двух вкладок каталога своё место.
// Кнопку браузера «назад» отдельно не обрабатываем — она идёт тем же путём,
// потому что место восстанавливает сам список, когда появляется на экране.
// ================================================================

const KEY = "floria-admin-catalog-place";
const LIST_PATH = "/admin/catalog";
/** Дальше место уже не «то, где я только что был», а случайный прыжок. */
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

type Place = { url: string; y: number; id: string; at: number };

function readPlace(): Place | null {
  try {
    const place = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Place | null;
    if (!place || typeof place.url !== "string" || Date.now() - place.at > MAX_AGE_MS) return null;
    const path = place.url.split("?")[0];
    return path === LIST_PATH ? place : null;
  } catch {
    // Хранилище закрыто настройками браузера — просто откроется начало списка.
    return null;
  }
}

function savePlace(id: string) {
  try {
    const place: Place = { url: window.location.pathname + window.location.search, y: window.scrollY, id, at: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(place));
  } catch {
    // см. readPlace
  }
}

/** Куда вернуться из карточки. Прокрутку Next тогда не трогает — её ставит RestoreCatalogPlace. */
export function catalogReturn(): { url: string; scroll: boolean } {
  const place = readPlace();
  return place ? { url: place.url, scroll: false } : { url: LIST_PATH, scroll: true };
}

/** Ссылка из списка на карточку букета. */
export function CatalogEditLink({ productId, ...rest }: { productId: string } & Omit<React.ComponentProps<typeof Link>, "href" | "onClick">) {
  return <Link {...rest} href={`${LIST_PATH}/${productId}/edit`} onClick={() => savePlace(productId)} />;
}

/** «К каталогу» на странице карточки. */
export function BackToCatalogLink(props: Omit<React.ComponentProps<typeof Link>, "href" | "onClick">) {
  const router = useRouter();
  return (
    <Link
      {...props}
      href={LIST_PATH}
      onClick={(e) => {
        // Открыть в новой вкладке — обычное поведение ссылки.
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        const to = catalogReturn();
        router.push(to.url, { scroll: to.scroll });
      }}
    />
  );
}

/** Стоит на странице списка: возвращает прокрутку и подсвечивает букет, из которого вышли. */
export function RestoreCatalogPlace() {
  useEffect(() => {
    const place = readPlace();
    if (!place || place.url !== window.location.pathname + window.location.search) return;
    sessionStorage.removeItem(KEY);

    // instant: у страницы включена плавная прокрутка, а тут нужен не проезд
    // через весь каталог, а сразу то же место.
    window.scrollTo({ top: place.y, behavior: "instant" });

    const row = document.getElementById(`product-${place.id}`);
    if (!row) return; // букет ушёл из этого раздела — остаёмся на той же высоте
    const box = row.getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) row.scrollIntoView({ block: "center", behavior: "instant" });
    row.animate([{ backgroundColor: "#F3E3B8" }, { backgroundColor: "transparent" }], { duration: 2200, easing: "ease-out" });
  }, []);

  return null;
}
