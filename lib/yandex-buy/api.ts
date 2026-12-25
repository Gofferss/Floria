import crypto from "node:crypto";
import { NextResponse, after } from "next/server";
import { reportHealth } from "@/lib/health-report";
import { notifyStaffTelegram } from "@/lib/n8n";
import { escapeTelegramHtml } from "@/lib/telegram/bot";

// ================================================================
// Кнопка «Купить» в Яндексе (Yandex Commerce Protocol): общая обвязка
// ответов. Яндекс сам обращается к сайту по адресам /api/v1/…, корзину и
// оформление показывает у себя, а мы отвечаем за цены, даты и заказ.
//
// Доступ — по ключу YCP_ACCESS_TOKEN: владелец вписывает один и тот же в
// Coolify и в кабинет Яндекса. Ключа нет — всё отвечает «нет доступа».
// На ответ Яндекс даёт пять секунд, поэтому сообщения уходят после него.
// Описание: yandex.ru/support/merchants-ru-ycp
// ================================================================

/** Ответ Яндексу, который не поломка: «не найдено», «цена изменилась». */
export class YandexReply extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

/** Короткий ключ подбирается, поэтому такой за ключ не считаем. */
const MIN_TOKEN_LENGTH = 24;

function authorized(request: Request): boolean {
  const expected = process.env.YCP_ACCESS_TOKEN?.trim() ?? "";
  if (expected.length < MIN_TOKEN_LENGTH) return false;
  const received = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  const a = crypto.createHash("sha256").update(received).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

const HEALTH = { key: "yandex-buy", title: "Кнопка «Купить» в Яндексе", failThreshold: 3 };
let broken = false;

/** О каких причинах отказа студии уже сказали: одна неверная настройка не должна сыпать сообщениями. */
const refusalsTold = new Set<string>();

/** Что сказать студии, если сайт отказал Яндексу. */
type Alarm = { title: string; hint: string };

/** Отказ виден только Яндексу: покупателю там пишут «Что-то пошло не так», а мы не узнали бы ничего. */
async function tellRefusal({ title, hint }: Alarm, reason: string): Promise<void> {
  if (refusalsTold.has(reason)) return;
  refusalsTold.add(reason);
  const told = await notifyStaffTelegram(
    `⚠️ <b>${title}</b>\n\nПричина: ${escapeTelegramHtml(reason)}\n\n${hint} Об этом больше не напомним, пока сайт не обновят.`
  );
  if (!told) refusalsTold.delete(reason);
}

/** У отмены тела может не быть вовсе — это не ошибка. */
function readBody(text: string): Record<string, unknown> {
  let body: unknown;
  try {
    body = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new YandexReply(400, "Invalid JSON");
  }
  if (body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) throw new YandexReply(400, "Invalid request format");
  return body as Record<string, unknown>;
}

type Input = { query: URLSearchParams; body: Record<string, unknown> };

/**
 * Проверка ключа, разбор запроса и ошибки — одинаково для всех методов.
 * alarm — отказ значит потерянный заказ или отмену, о которой флорист не узнает: сообщаем студии.
 */
export function yandexRoute(name: string, handler: (input: Input) => Promise<unknown>, { alarm }: { alarm?: Alarm } = {}) {
  return async (request: Request): Promise<Response> => {
    if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
      const body = request.method === "POST" ? readBody(await request.text()) : {};
      const result = await handler({ query: new URL(request.url).searchParams, body });
      if (broken) {
        broken = false;
        after(() => reportHealth({ ...HEALTH, ok: true }));
      }
      console.info(`[yandex-buy] ${name}: принято`);
      return NextResponse.json(result ?? {}, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof YandexReply) {
        // Без этой строки причину «Что-то пошло не так» у Яндекса не найти.
        console.warn(`[yandex-buy] ${name}: отказ ${error.status}: ${error.message}`);
        if (alarm && (error.status === 400 || error.status === 404)) after(() => tellRefusal(alarm, error.message));
        return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status });
      }
      const text = error instanceof Error ? error.message : String(error);
      console.error(`[yandex-buy] ${name}:`, text);
      broken = true;
      after(() => reportHealth({ ...HEALTH, ok: false, errorText: `${name}: ${text}` }));
      return NextResponse.json({ error: "Failed to process request" }, { status: 500 });
    }
  };
}

export const asText = (value: unknown, max = 300): string => (typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, max) : "");
export const asObject = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function required(value: unknown, field: string, max = 100): string {
  const text = asText(value, max);
  if (!text) throw new YandexReply(400, `Invalid request format: ${field} is missing`);
  return text;
}
