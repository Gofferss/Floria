"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  canCount,
  CHOICE_EVENT,
  clearTraces,
  isPrivatePath,
  readChoice,
  saveChoice,
  sendPage,
  startMetrika,
  stopMetrika,
  type MetrikaChoice,
} from "@/lib/metrika";

/** undefined — ещё не прочитали: на сервере выбор посетителя неизвестен. */
function useChoice(): MetrikaChoice | undefined {
  const [choice, setChoice] = useState<MetrikaChoice | undefined>(undefined);
  useEffect(() => {
    const read = () => setChoice(readChoice());
    read();
    window.addEventListener(CHOICE_EVENT, read);
    // Ответили в соседней вкладке.
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(CHOICE_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return choice;
}

/** Счётчик и вопрос о нём. Стоит один раз в шаблоне сайта. */
export function Metrika() {
  return (
    <Suspense fallback={null}>
      <Counter />
    </Suspense>
  );
}

function Counter() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const choice = useChoice();
  const previous = useRef<string | null>(null);
  const [on, setOn] = useState(false);

  useEffect(() => setOn(choice === "yes" && canCount(pathname)), [choice, pathname]);

  useEffect(() => {
    if (!on) return;
    startMetrika();
    return stopMetrika;
  }, [on]);

  useEffect(() => {
    if (!on || !canCount(pathname)) return;
    // Заголовок новой страницы появляется чуть позже адреса.
    const timer = setTimeout(() => {
      sendPage(previous.current ?? document.referrer);
      previous.current = window.location.href;
    }, 300);
    return () => clearTimeout(timer);
  }, [on, pathname, search]);

  // На оформлении не спрашиваем: плашка закрыла бы кнопку заказа.
  if (choice !== null || isPrivatePath(pathname) || pathname === "/checkout") return null;

  return (
    <section
      aria-label="Статистика посещений"
      className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl bg-white px-5 py-3 shadow-2xl ring-1 ring-lavender-200 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:max-w-sm sm:rounded-3xl sm:py-4"
    >
      <p className="font-body text-[13px] leading-snug text-ink/75">
        Разрешите считать посещения через Яндекс Метрику? Она сохранит cookie.{" "}
        <Link href="/cookies" className="whitespace-nowrap text-gold-700 underline underline-offset-2">
          Подробнее
        </Link>
      </p>
      <div className="mt-2.5 flex gap-2">
        <button
          type="button"
          onClick={() => saveChoice("yes")}
          className="flex-1 rounded-full bg-lavender-600 px-4 py-2 font-display text-xs font-semibold text-white transition hover:bg-lavender-700"
        >
          Разрешить
        </button>
        <button
          type="button"
          onClick={() => saveChoice("no")}
          className="flex-1 rounded-full border border-lavender-200 px-4 py-2 font-display text-xs font-semibold text-ink/75 transition hover:border-lavender-300 hover:bg-lavender-50"
        >
          Не нужно
        </button>
      </div>
    </section>
  );
}

/** Передумать можно в любой момент — на странице о cookie. */
export function MetrikaSwitch() {
  const choice = useChoice();
  if (choice === undefined) return null;
  const on = choice === "yes";

  function change() {
    saveChoice(on ? "no" : "yes");
    // Сначала счётчик выключится, потом убираем его следы.
    if (on) setTimeout(clearTraces, 500);
  }

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-lavender-200 bg-white px-5 py-4">
      <span className="font-body text-sm text-ink/80" role="status">
        Сейчас Яндекс Метрика {on ? "включена" : "выключена"} в вашем браузере.
      </span>
      <button
        type="button"
        onClick={change}
        className="rounded-full border border-lavender-300 px-5 py-2 font-display text-xs font-semibold text-lavender-700 transition hover:bg-lavender-50"
      >
        {on ? "Выключить" : "Включить"}
      </button>
    </div>
  );
}
