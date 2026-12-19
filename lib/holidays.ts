import { studioNow } from "@/lib/checkout";

// ================================================================
// Праздничные версии сайта.
//
// Каждый праздник — одна запись: когда показывать, что написать на главной,
// какие букеты вынести вперёд и как это выглядит. Нужный вид сайт включает
// и выключает сам по дате в Симферополе. Посмотреть любой заранее можно в
// Админке → Праздники (lib/holiday-now.ts), посетители этого не увидят.
// Страницы праздников и слова для поисковиков — lib/holiday-pages.ts.
//
// Новый праздник — ещё одна запись в HOLIDAYS. Новый цвет и украшения —
// поле look и стили [data-look] в app/globals.css.
// ================================================================

/** Оформление: цвета и то, что летит по экрану. */
export type HolidayLook = "winter" | "romance" | "spring" | "autumn";

export type Holiday = {
  key: string;
  name: string;
  look: HolidayLook;
  /** Даты показа и сам день праздника для «осталось N дней», YYYY-MM-DD. */
  dates: (year: number) => { from: string; to: string; day: string };
  /** «До …» — в родительном падеже. */
  until: string;
  /** Подпись, когда сам день уже прошёл, а вид ещё держим. */
  after?: string;
  title: [string, string];
  lead: string;
  /** Категория каталога с праздничными букетами. */
  category: string;
  /** Пока в категории пусто — букеты, в названии которых есть эти слова. */
  fallback: RegExp | null;
  collection: { title: string; text: string };
  /** Подсказка для открытки — первой в списке поводов. */
  card: { label: string; phrases: string[] };
};

/** День матери — последнее воскресенье ноября. */
function mothersDay(year: number): number {
  const last = new Date(Date.UTC(year, 10, 30));
  return 30 - last.getUTCDay();
}

export const HOLIDAYS: Holiday[] = [
  {
    key: "novyy-god",
    name: "Новый год и Рождество",
    look: "winter",
    dates: (y) => ({ from: `${y}-12-01`, to: `${y + 1}-01-08`, day: `${y + 1}-01-01` }),
    until: "Нового года",
    after: "С Новым годом и Рождеством",
    title: ["Новый год", "пахнет хвоей"],
    lead: "Ёлочки из живой хвои, букеты с красными ягодами, композиции в корзинах и коробках. Соберём в студии на Киевской и привезём по Симферополю.",
    category: "novyy-god",
    fallback: null,
    collection: {
      title: "Новогодняя коллекция",
      text: "Вместо ёлки, к ёлке и чтобы не идти в гости с пустыми руками.",
    },
    card: {
      label: "С Новым годом",
      phrases: [
        "С Новым годом! Пусть в доме будет тепло, а рядом — те, кого любишь",
        "Пусть в новом году сбудется то, о чём давно мечталось",
        "С Новым годом! Спасибо, что ты есть в моей жизни",
      ],
    },
  },
  {
    key: "14-fevralya",
    name: "14 февраля",
    look: "romance",
    dates: (y) => ({ from: `${y}-02-01`, to: `${y}-02-14`, day: `${y}-02-14` }),
    until: "14 февраля",
    title: ["«Люблю»", "без лишних слов"],
    lead: "Красные розы, нежные пионовидные и букеты, которые говорят сами. А если слова всё же нужны — флорист напишет их от руки на открытке.",
    category: "14-fevralya",
    fallback: /красн|розов|пионовидн|пинк/i,
    collection: { title: "Букеты к 14 февраля", text: "От трёх слов на открытке до ста роз." },
    card: {
      label: "14 февраля",
      phrases: ["Ты — моё самое любимое совпадение", "Люблю тебя сегодня и в остальные 364 дня"],
    },
  },
  {
    key: "8-marta",
    name: "8 Марта",
    look: "spring",
    dates: (y) => ({ from: `${y}-02-15`, to: `${y}-03-08`, day: `${y}-03-08` }),
    until: "8 Марта",
    title: ["Весна начинается", "с букета"],
    lead: "Маме, любимой, коллегам и себе. Закажите заранее — выберете удобное время, и ждать в очереди седьмого марта не придётся.",
    category: "tulpany-k-8-marta",
    fallback: /тюльпан|гортенз|альстромер|розов|пионовидн/i,
    collection: { title: "Букеты к 8 Марта", text: "Для мамы, для неё и для всего отдела." },
    card: {
      label: "8 Марта",
      phrases: ["С 8 Марта! Пусть весна начнётся с хорошего", "С праздником весны! Пусть поводов для улыбки будет много"],
    },
  },
  {
    key: "1-sentyabrya",
    name: "1 сентября",
    look: "autumn",
    dates: (y) => ({ from: `${y}-08-10`, to: `${y}-09-01`, day: `${y}-09-01` }),
    until: "1 сентября",
    title: ["Первый звонок,", "первый букет"],
    lead: "Букеты, которые ребёнку по силам донести, а учителю приятно получить. Закажите заранее и заберите утром по пути в школу.",
    category: "1-sentyabrya",
    fallback: /хризантем|альстромер|гербер/i,
    collection: { title: "Букеты на 1 сентября", text: "Удобного размера и стойкие: доживут до конца линейки." },
    card: {
      label: "Учителю",
      phrases: ["С Днём знаний! Спасибо за терпение и труд", "С началом учебного года! Пусть он будет добрым"],
    },
  },
  {
    key: "den-uchitelya",
    name: "День учителя",
    look: "autumn",
    dates: (y) => ({ from: `${y}-09-15`, to: `${y}-10-05`, day: `${y}-10-05` }),
    until: "Дня учителя",
    title: ["Спасибо", "тем, кто учит"],
    lead: "Букет от класса или от себя. Привезём прямо в школу к нужному уроку, открытку подпишем от руки.",
    category: "sezonnye-bukety",
    fallback: /хризантем|гербер/i,
    collection: { title: "Букеты учителю", text: "Сдержанные, стойкие и без лишнего пафоса." },
    card: { label: "Учителю", phrases: ["С Днём учителя! Спасибо, что верите в нас", "Спасибо за ваш труд и терпение. С праздником!"] },
  },
  {
    key: "den-materi",
    name: "День матери",
    look: "autumn",
    dates: (y) => {
      const d = mothersDay(y);
      return { from: `${y}-11-${String(d - 16).padStart(2, "0")}`, to: `${y}-11-${d}`, day: `${y}-11-${d}` };
    },
    until: "Дня матери",
    title: ["Маме —", "просто потому что мама"],
    lead: "Букет, который скажет «спасибо» за всё сразу. Вы в другом городе — привезём сами, а открытку подпишем от руки.",
    category: "sezonnye-bukety",
    fallback: /пионовидн|гортенз|розов|хризантем/i,
    collection: { title: "Букеты для мамы", text: "Нежные и стойкие: простоят дольше, чем длится праздник." },
    card: { label: "С Днём матери", phrases: ["Мама, спасибо за всё. Люблю тебя", "С Днём матери! Ты у меня самая лучшая"] },
  },
];

export const holidayByKey = (key: string | null | undefined): Holiday | null => HOLIDAYS.find((h) => h.key === key) ?? null;

/** Праздник, вид которого положен сегодня. Новый год переходит через год, поэтому смотрим и прошлый. */
export function holidayOn(now: Date = new Date()): Holiday | null {
  const studio = studioNow(now);
  const today = studio.toISOString().slice(0, 10);
  const year = studio.getUTCFullYear();
  for (const h of HOLIDAYS) {
    for (const y of [year, year - 1]) {
      const { from, to } = h.dates(y);
      if (today >= from && today <= to) return h;
    }
  }
  return null;
}

/** Ближайший показ: идёт сейчас или следующий. */
export function nextRun(holiday: Holiday, now: Date = new Date()): { from: string; to: string; day: string } {
  const studio = studioNow(now);
  const today = studio.toISOString().slice(0, 10);
  const year = studio.getUTCFullYear();
  return [year - 1, year, year + 1].map((y) => holiday.dates(y)).find((d) => d.to >= today) ?? holiday.dates(year + 1);
}

function daysWord(n: number): string {
  const ten = n % 10;
  const hundred = n % 100;
  if (ten === 1 && hundred !== 11) return "день";
  return ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? "дня" : "дней";
}

/** «До Нового года 12 дней» — надпись над заголовком. Далеко до праздника (предпросмотр) — просто название. */
export function countdown(holiday: Holiday, now: Date = new Date()): string {
  const today = Date.parse(studioNow(now).toISOString().slice(0, 10));
  const left = Math.round((Date.parse(nextRun(holiday, now).day) - today) / 86_400_000);
  if (left < 0) return holiday.after ?? holiday.name;
  if (left === 0) return `Сегодня ${holiday.name}`;
  if (left > 45) return holiday.name;
  return left === 1 ? `До ${holiday.until} один день` : `До ${holiday.until} ${left} ${daysWord(left)}`;
}
