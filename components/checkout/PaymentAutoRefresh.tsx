"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 7_000;
const TIMES = 8;

/**
 * Пока банк не подтвердил платёж, страница сама спрашивает его ещё минуту.
 * Дальше не спрашиваем: оплату всё равно найдёт сверка на сервере, а каждое
 * обновление — это запрос к банку, и частые он отклоняет.
 */
export function PaymentAutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    let left = TIMES;
    const timer = setInterval(() => {
      router.refresh();
      if (--left <= 0) clearInterval(timer);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
