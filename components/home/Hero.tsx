import Image from "next/image";
import { ArrowRightIcon } from "@/components/ui/Icons";
import { HeroBotanicals } from "@/components/home/HeroBotanicals";
import { StoriesRail } from "@/components/home/StoriesRail";
import { TrackedLink } from "@/components/analytics/TrackedLink";
import { HeroShuffle } from "@/components/home/HeroShuffle";
import { getHeroPool, formatPrice } from "@/components/home/heroProducts";
import { holidayProducts } from "@/components/holiday/holidayProducts";
import { HolidayFall } from "@/components/holiday/HolidayFall";
import { Bow, Garland, HeroEdge } from "@/components/holiday/Ornaments";
import { countdown, type Holiday } from "@/lib/holidays";

// ================================================================
// Главный блок.
//
// За секунду должно быть понятно: здесь продают и привозят цветы. Поэтому
// заголовок начинается со слов «Доставка цветов в Симферополе» в любом виде
// сайта, а праздничная фраза идёт под ними. На телефоне сразу под
// заголовком — фото букетов: раньше первый экран был из одного текста, и
// цветов на нём не было вовсе.
//
// Фотографии берутся из каталога: один крупный букет и два рядом. Ровный
// ряд из трёх одинаковых прямоугольников читался бы как таблица товаров.
//
// Букеты в окнах меняются при каждом заходе: в каждом окне лежит запас из
// своей части каталога, а показать один из них случайно выбирает браузер
// (HeroShuffle). Вернувшийся покупатель видит не ту же картинку, что
// вчера, а ещё одну работу студии.
// ================================================================

/** Что студия обещает. Три пункта: четвёртый уже никто не читает. */
const PROMISES = [
  "Доставка по Симферополю от 2 часов",
  "Фото букета перед отправкой",
  "Собираем из свежей срезки",
];

/** Окна: крупный букет во всю высоту и два поменьше справа от него. */
const FRAMES = ["row-span-2", "", ""];

/** Сколько букетов в запасе у каждого окна: 6³ — больше двухсот разных троек. */
const PER_SLOT = 6;

export async function Hero({ holiday = null }: { holiday?: Holiday | null }) {
  // В праздник в окнах — букеты к нему, если их хватает на все три окна.
  const festive = holiday ? await holidayProducts(holiday) : null;
  const enough = festive && festive.products.length >= FRAMES.length ? festive.products : undefined;
  const pool = await getHeroPool(FRAMES.length, PER_SLOT, enough);

  // На тёмном фоне (Новый год, 14 февраля) текст светлый.
  const dark = holiday?.look === "winter" || holiday?.look === "romance";
  const winter = holiday?.look === "winter";

  return (
    <section className="relative">
      {!holiday && <HeroBotanicals />}

      {/* В праздник у блока свой фон, поэтому снизу нужен запас под сугроб. */}
      <div data-look={holiday?.look} className={holiday ? "relative z-10 pb-20 sm:pb-28 lg:pb-32" : undefined}>
      {holiday && (
        <>
          <HolidayFall look={holiday.look} />
          {winter && <Garland />}
          <HeroEdge snow={winter} />
        </>
      )}
      <div
        className={`relative z-20 mx-auto grid max-w-7xl grid-cols-1 gap-x-12 gap-y-6 px-4 sm:px-6 lg:grid-cols-[minmax(0,46%)_1fr] lg:px-8 ${
          winter ? "pt-20 sm:pt-28 lg:pt-36" : "pt-6 sm:pt-12 lg:pt-16"
        }`}
      >
        {/* Сетка с lg: заголовок и текст в левой колонке, фото справа на обе строки. */}
        <div className="animate-fade-up lg:self-end">
          <span
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-display text-[11px] font-semibold uppercase tracking-widest ring-1 sm:text-xs ${
              dark ? "bg-white/15 text-gold-300 ring-white/25" : "bg-white/70 text-gold-700 ring-gold-400/30"
            }`}
          >
            {holiday ? countdown(holiday) : "Студия на Киевской, 5/2"}
          </span>

          <h1 className={`mt-4 font-display text-[2.125rem] font-bold leading-[1.08] sm:text-5xl xl:text-[3.5rem] ${dark ? "text-white" : "text-ink"}`}>
            Доставка цветов
            <br />
            <span className={dark ? "text-gold-300" : "text-gold-700"}>в Симферополе</span>
          </h1>
          <p className={`mt-3 font-display text-lg font-semibold leading-snug sm:text-2xl ${dark ? "text-white" : "text-ink/80"}`}>
            {holiday ? holiday.title.join(" ") : "Букет, который не стыдно вручить"}
          </p>
        </div>

        <div className="flex flex-col lg:col-start-1 lg:row-start-2 lg:self-start">
          <p className={`max-w-md font-body text-base leading-relaxed ${dark ? "text-white/85" : "text-ink/70"}`}>
            {holiday
              ? holiday.lead
              : "Авторская сборка из свежей срезки. Привезём сегодня — курьером по городу или заберёте сами из студии на Киевской."}
          </p>

          <ul className="mt-5 space-y-2">
            {PROMISES.map((text) => (
              <li key={text} className={`flex items-center gap-2.5 font-body text-sm ${dark ? "text-white/85" : "text-ink/75"}`}>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold-400" aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>

          {/* На телефоне кнопка идёт сразу под фото, а подробности — ниже. */}
          <div className="order-first mb-6 flex flex-wrap items-center gap-x-6 gap-y-4 lg:order-none lg:mb-0 lg:mt-8">
            <TrackedLink
              href={enough && festive ? festive.href : "/catalog"}
              eventTarget="Выбрать букет (hero)"
              className={`group inline-flex items-center gap-2 rounded-full px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide shadow-sm transition ${
                dark ? "bg-gold-400 text-plum-900 hover:bg-gold-300" : "bg-lavender-600 text-white hover:bg-lavender-700"
              }`}
            >
              Выбрать букет
              <ArrowRightIcon className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </TrackedLink>
            <TrackedLink
              href="/delivery"
              eventTarget="Условия доставки (hero)"
              className={`font-display text-sm font-medium underline decoration-lavender-300 decoration-2 underline-offset-4 transition ${
                dark ? "text-white/85 hover:text-white" : "text-ink/70 hover:text-ink"
              }`}
            >
              Условия доставки
            </TrackedLink>
          </div>
        </div>

        {pool.length > 0 && (
          <div className="order-first row-start-2 grid h-[19.5rem] grid-cols-[1.45fr_1fr] grid-rows-2 gap-3 sm:h-[30rem] sm:gap-4 lg:order-none lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-[36rem]">
            {pool.map((candidates, i) => (
              <div key={i} data-hero-slot="" className={`relative ${FRAMES[i] ?? FRAMES[0]}`}>
                {winter && i === 0 && (
                  <Bow className="pointer-events-none absolute -left-3 -top-5 z-10 w-20 -rotate-[24deg] drop-shadow-lg sm:-left-9 sm:-top-9 sm:w-28" />
                )}
                {candidates.map((photo, j) => (
                  // Какой букет открыть, решает HeroShuffle ещё до отрисовки,
                  // поэтому hidden в браузере может не совпасть с серверным.
                  <div
                    key={photo.slug}
                    data-hero-photo={photo.slug}
                    hidden={j > 0}
                    suppressHydrationWarning
                    className="absolute inset-0"
                  >
                    <TrackedLink
                      href={`/catalog/${photo.slug}`}
                      eventTarget="Фото в шапке"
                      className="group relative block h-full w-full overflow-hidden rounded-2xl bg-lavender-100 shadow-lg ring-1 ring-black/5"
                    >
                      {/* Без priority: заранее неизвестно, какое фото окажется
                          на экране, а предзагрузка всех восемнадцати съела бы
                          трафик. Ленивые картинки в видимой части экрана
                          браузер всё равно запрашивает сразу. */}
                      <Image
                        src={photo.src}
                        alt={photo.name}
                        fill
                        sizes={i === 0 ? "(min-width: 1024px) 400px, 58vw" : "(min-width: 1024px) 280px, 40vw"}
                        className="object-cover transition duration-700 group-hover:scale-[1.04]"
                      />
                      {/* Цена видна всегда, а не по наведению: на телефоне наведения
                          нет вовсе, и спрятанная туда цена просто не существует. */}
                      <div
                        className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/70 to-transparent"
                        aria-hidden="true"
                      />
                      <span className="absolute bottom-2.5 left-3 right-3 font-display text-xs font-semibold text-white drop-shadow sm:text-sm">
                        {formatPrice(photo.price)}
                      </span>
                    </TrackedLink>
                  </div>
                ))}
              </div>
            ))}
            <HeroShuffle />
          </div>
        )}
      </div>
      </div>

      {/* Истории — нижняя строка хиро-блока. Сетка выше двухколоночная, а
          ряд кружков должен идти во всю ширину, поэтому он вынесен из неё. */}
      <div className={`relative z-20 mx-auto max-w-7xl px-4 pb-10 sm:px-6 sm:pb-14 lg:px-8 lg:pb-16 ${holiday ? "" : "pt-10"}`}>
        <StoriesRail />
      </div>
    </section>
  );
}
