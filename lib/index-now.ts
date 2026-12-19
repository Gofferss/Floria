import { CONTACTS } from "@/lib/contacts";
import { holidayPath, searchHoliday } from "@/lib/holiday-pages";

// ================================================================
// Позвать робота Яндекса: «эти страницы изменились».
//
// IndexNow — открытый протокол, его понимают Яндекс и Bing (Google — нет, он
// смотрит карту сайта). Уходят только адреса публичных страниц. Ключ не
// секрет: он лежит на сайте файлом и подтверждает, что просьба от нас.
// ================================================================

export const INDEX_NOW_KEY = "7c1f0a94d2b84e6fa3509be6d81c47f2";

/** Не получилось — не беда: робот придёт сам, просто позже. */
export async function pingSearch(now: Date = new Date()): Promise<boolean> {
  const base = CONTACTS.siteUrl;
  const holiday = searchHoliday(now);
  const urlList = [base, `${base}/catalog`, `${base}/prazdniki`, ...(holiday ? [`${base}${holidayPath(holiday)}`] : [])];
  try {
    const response = await fetch("https://yandex.com/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: new URL(base).host, key: INDEX_NOW_KEY, keyLocation: `${base}/${INDEX_NOW_KEY}.txt`, urlList }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) console.error("[index-now] Яндекс ответил", response.status);
    return response.ok;
  } catch (error) {
    console.error("[index-now]", error);
    return false;
  }
}
