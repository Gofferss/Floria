// ================================================================
// Подпись к фото букета → что написать на карточке.
//
//   «Рождество 3500»              → «Рождество», 3500, букет
//   «композиция Фейерверк 4 200 ₽» → «Фейерверк», 4200, композиция
//   «25 роз»                      → «25 роз», без цены
//
// Цена — только число в конце или с «₽/руб»: иначе «101 роза» стала бы
// букетом за 101 рубль.
// ================================================================

export type PhotoNoun = "букет" | "композиция";
export type PhotoCaption = { title: string | null; price: number | null; noun: PhotoNoun };

export const TITLE_LIMIT = 40;
const PRICE_MIN = 100;
const PRICE_MAX = 1_000_000;

const NUMBER = String.raw`(\d{1,3}(?:[ .]\d{3})+|\d+)`;
const CURRENCY = String.raw`(?:₽|руб(?:лей|ля|ль)?\.?|р\.?)(?![а-яё])`;
const WITH_CURRENCY = new RegExp(`${NUMBER}\\s*${CURRENCY}`, "i");
const AT_END = new RegExp(`(?:^|[\\s,;:—–-])${NUMBER}\\s*[.!]?$`);
// «3500 Рождество»: число впереди — цена, если это тысячи и дальше не цветы.
const AT_START = /^([1-9]\d{0,2}[ .]?\d{3})(?=[\s,;:—–-]+(?!роз|тюльпан|хризантем|пион|гвоздик|ромаш|цвет|шт)[а-яёa-z«"])/i;

// Всё, что стоит в коробке, корзине или кашпо, владелец называет композицией.
const COMPOSITION = /композици|короб|корзин|кашпо|ящи[кч]|сумоч/i;

export function parsePhotoCaption(raw: string | null | undefined): PhotoCaption {
  // Неразрывные пробелы приходят из «3 500 ₽», скопированного с сайта.
  let text = (raw ?? "").replace(/[\u00a0\u202f\s]+/g, " ").trim();
  const noun: PhotoNoun = COMPOSITION.test(text) ? "композиция" : "букет";

  let price: number | null = null;
  const found = WITH_CURRENCY.exec(text) ?? AT_END.exec(text) ?? AT_START.exec(text);
  if (found) {
    const value = Number(found[1].replace(/[ .]/g, ""));
    if (value >= PRICE_MIN && value <= PRICE_MAX) {
      price = value;
      text = `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`;
    }
  }

  text = text
    .replace(/(^|[\s,.])(?:цена|стоимость)(?=[\s:,.—–-]|$)[:\s—–-]*/gi, "$1")
    .replace(/(^|\s)в наличии(?=[\s,.!]|$)/gi, "$1")
    .replace(/[«»"“”„]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:—–-]+|[\s,.;:—–-]+$/g, "");

  // «букет Рождество» → «Рождество», но «букет невесты» — это название целиком.
  const [word, ...rest] = text.split(" ");
  if (/^(?:букет|композиция)$/i.test(word) && (!rest.length || /^[А-ЯЁA-Z\d]/.test(rest[0]))) text = rest.join(" ");

  if (text.length > TITLE_LIMIT) {
    const cut = text.slice(0, TITLE_LIMIT + 1);
    text = cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).slice(0, TITLE_LIMIT).trim();
  }
  const title = text ? text.charAt(0).toUpperCase() + text.slice(1) : null;
  return { title, price, noun };
}
