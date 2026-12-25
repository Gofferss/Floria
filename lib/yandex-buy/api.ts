import crypto from "node:crypto";
import { NextResponse, after } from "next/server";
import { reportHealth } from "@/lib/health-report";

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

type Input = { query: URLSearchParams; body: Record<string, unknown> };

/** Проверка ключа, разбор запроса и ошибки — одинаково для всех методов. */
export function yandexRoute(name: string, handler: (input: Input) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    let body: unknown = {};
    if (request.method === "POST") {
      const text = await request.text();
      try {
        body = text.trim() ? JSON.parse(text) : {};
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return NextResponse.json({ error: "Invalid request format" }, { status: 400 });
      }
    }

    try {
      const result = await handler({ query: new URL(request.url).searchParams, body: body as Record<string, unknown> });
      if (broken) {
        broken = false;
        after(() => reportHealth({ ...HEALTH, ok: true }));
      }
      return NextResponse.json(result ?? {}, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof YandexReply) {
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
