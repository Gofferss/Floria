/** @type {import('next').NextConfig} */

const isDev = process.env.NODE_ENV === "development";

// ================================================================
// Адрес базы берём из переменной, а НЕ вписываем руками.
//
// Раньше здесь стоял literal https://*.supabase.co в двух местах — в CSP
// и в remotePatterns. При переезде базы на свой сервер (август 2026) сайт
// начал звать api.floria-simferopol.ru, а браузер блокировал КАЖДЫЙ такой
// запрос ещё до отправки: адреса не было в connect-src. Снаружи это
// выглядело как «Failed to fetch» в форме входа, причём в журнале шлюза
// не было вообще никаких следов — запрос до сервера не долетал. Картинки
// молча ломались по той же причине (img-src).
//
// Теперь оба списка выводятся из NEXT_PUBLIC_SUPABASE_URL, и следующий
// переезд не потребует правки этого файла. Если переменной нет — валим
// сборку: тихо выкатить сайт с CSP, режущим собственную базу, хуже, чем
// не выкатить его вовсе.
// ================================================================
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
let supabaseOrigin = "";
let supabaseHostname = "";

try {
  const parsed = new URL(supabaseUrl);
  supabaseOrigin = parsed.origin;
  supabaseHostname = parsed.hostname;
} catch {
  if (!isDev) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL не задан или не является адресом. " +
        "Без него CSP запретит браузеру обращаться к базе, и сайт молча сломается."
    );
  }
}

// ================================================================
// Заголовки безопасности. Раньше не было ни одного — браузер не получал
// никаких ограничений сверх дефолтных.
//
// Про script-src честно: в App Router Next.js встраивает инлайн-скрипты
// с данными гидрации, поэтому без 'unsafe-inline' сайт просто не
// запустится, а nonce потребовал бы middleware и убил бы статическую
// генерацию страниц. Поэтому CSP здесь — не защита от инлайн-XSS
// (её роль выполняет санитизация контента блога, lib/sanitize-html.ts),
// а защита от ПОДГРУЗКИ чужих скриптов, кликджекинга, подмены <base>
// и утечки referrer. В dev дополнительно нужен 'unsafe-eval' — на нём
// работает горячая перезагрузка.
// ================================================================
// Яндекс Метрике (lib/metrika.ts) нужен доступ к своему адресу, а её карте
// кликов — показать страницу сайта внутри отчёта. Админке и Учёту — ни то, ни
// другое: там чужих скриптов нет, поэтому и правила прежние, строгие.
const buildCsp = (metrika) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${metrika ? " https://mc.yandex.ru" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // Картинки товаров лежат в хранилище Supabase; data:/blob: нужны
  // next/image и предпросмотру загружаемых файлов в админке.
  `img-src 'self' data: blob:${supabaseOrigin ? ` ${supabaseOrigin}` : ""}${metrika ? " https://mc.yandex.ru" : ""}`,
  "font-src 'self' data:",
  // Видео в сторис лежат там же, в хранилище. Без этой строки браузер
  // берёт правило default-src 'self' и молча не грузит ролик.
  `media-src 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ""}`,
  // Supabase Auth/PostgREST дергается прямо из браузера анонимным ключом.
  // По wss идёт Вебвизор: без этого адреса записи посещений молча пустые.
  `connect-src 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ""}${metrika ? " https://mc.yandex.ru wss://mc.yandex.ru" : ""}`,
  // Виджет Яндекс.Карт на /contacts.
  "frame-src https://yandex.ru https://*.yandex.ru",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${metrika ? "https://metrika.yandex.ru" : "'none'"}`,
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: buildCsp(true) },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Запасное правило для браузеров, не понимающих frame-ancestors.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig = {
  // Не сообщаем каждому запросу, на чём собран сайт: знание версии
  // фреймворка экономит время тому, кто подбирает известные уязвимости.
  poweredByHeader: false,

  experimental: {
    serverActions: {
      // Умолчание Next — 1 МБ на тело серверного действия, и любое фото с
      // телефона в него не влезало. Запрос отклонялся ДО того, как код
      // добирался до собственной проверки размера, поэтому в админке не
      // грузился даже обычный JPEG — что и выглядело как «формат не тот».
      //
      // 8 МБ с запасом: браузер теперь ужимает снимок перед отправкой
      // (lib/prepare-image.ts, обычно выходит 300–600 КБ), так что предел
      // работает страховкой на случай, если сжатие не сработало.
      bodySizeLimit: "8mb",
    },
  },

  images: {
    // Хост тот же, что в CSP выше, и по той же причине — из переменной,
    // а не вписанный руками. next/image отказывается оптимизировать
    // картинку с хоста, которого нет в этом списке.
    remotePatterns: supabaseHostname
      ? [
          {
            protocol: "https",
            hostname: supabaseHostname,
            pathname: "/storage/v1/object/public/**",
          },
        ]
      : [],
  },
  // Склад переехал из админки сайта в отдельное приложение учёта. Старые
  // ссылки и закладки ведут туда же, а не в 404.
  async redirects() {
    return [
      { source: "/admin/sklad", destination: "/uchet/sklad", permanent: false },
      { source: "/admin/sklad/:path*", destination: "/uchet/sklad/:path*", permanent: false },
      // Адрес «Правил возврата» вписан в кабинете Яндекса (кнопка «Купить»): не убирать.
      { source: "/return", destination: "/payment#vozvrat", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...securityHeaders,
          // HSTS только для прода: в dev сайт открыт по http://localhost,
          // и включённый HSTS заставил бы браузер упорно ходить на https.
          ...(isDev
            ? []
            : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
        ],
      },
      // Ниже общего правила: при совпадении побеждает последнее.
      ...["/admin/:path*", "/uchet/:path*"].map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: buildCsp(false) }],
      })),
    ];
  },
};

export default nextConfig;
