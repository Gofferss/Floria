import type { Metadata } from "next";
import Link from "next/link";
import { requireStaffUser } from "@/lib/auth/server";
import { getCategories } from "@/lib/categories";
import { CONTACTS } from "@/lib/contacts";
import { getProducts } from "@/lib/products";
import { yandexOffers } from "@/lib/yandex-price";
import { CopyLink } from "@/components/admin/catalog/CopyLink";

export const metadata: Metadata = {
  title: "Яндекс Карты — Админка Floria",
};

export const dynamic = "force-dynamic";

const card = "rounded-3xl border border-lavender-100 bg-white p-6 sm:p-8";
const h2 = "font-display text-lg font-semibold text-ink";
const text = "font-body text-sm leading-relaxed text-ink/70";
const steps = `mt-4 list-decimal space-y-1.5 pl-5 ${text}`;
const button = "rounded-full border border-lavender-200 bg-white px-5 py-3 font-display text-sm font-semibold text-lavender-700 transition hover:bg-lavender-50";

/**
 * Букеты сайта в карточке студии на Яндексе. Главный путь — ссылка: Яндекс
 * читает её сам. Таблица — если нужно что-то поправить только для Яндекса.
 */
export default async function YandexPricePage() {
  await requireStaffUser();
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const { offers, noPrice } = yandexOffers(products, categories, CONTACTS.siteUrl);
  const noPhoto = offers.filter((o) => !o.picture);
  const groups = [...new Set(offers.map((o) => o.category.title))].map((title) => ({ title, count: offers.filter((o) => o.category.title === title).length }));

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      <div>
        <Link href="/admin/catalog" className="font-body text-sm text-ink/50 underline underline-offset-4 hover:text-gold-600">
          ← Каталог букетов
        </Link>
        <h1 className="mt-3 font-display text-2xl font-bold text-ink sm:text-3xl">Букеты в Яндексе</h1>
        <p className={`mt-2 ${text}`}>Сюда попадает то же, что видит покупатель на сайте: скрытые и несезонные букеты не идут, цены всегда текущие.</p>
      </div>

      {offers.length === 0 ? (
        <p className="rounded-3xl border border-red-200 bg-red-50 px-6 py-5 font-body text-sm text-red-900">
          Каталог не загрузился или на сайте нет ни одного букета с ценой. Обновите страницу через минуту.
        </p>
      ) : (
        <section className={card}>
          <h2 className={h2}>Сейчас уйдёт в Яндекс: {offers.length}</h2>
          <p className={`mt-2 ${text}`}>{groups.map((g) => `${g.title} — ${g.count}`).join(" · ")}</p>
          {noPrice.length > 0 && <p className="mt-3 font-body text-sm text-red-800">Без цены, поэтому не попадут: {noPrice.map((p) => p.nickname ?? p.name).join(", ")}</p>}
          {noPhoto.length > 0 && <p className="mt-3 font-body text-sm text-amber-800">Без фото: {noPhoto.map((o) => o.name).join(", ")}</p>}
        </section>
      )}

      <section className={card}>
        <h2 className={h2}>Способ 1. По ссылке — обновляется сам</h2>
        <p className={`mt-2 mb-4 ${text}`}>Подключается один раз. Дальше меняете букет или цену в каталоге сайта, а Яндекс забирает это по ссылке.</p>
        <CopyLink url={`${CONTACTS.siteUrl}/yandex.xml`} />
        <ol className={steps}>
          <li>Откройте Яндекс Бизнес → «О компании» → «Товары и услуги».</li>
          <li>В строке «Источник» нажмите «Вручную, из файла» и выберите «YML‑фид».</li>
          <li>Вставьте ссылку и сохраните. Яндекс напишет, сколько товаров добавил.</li>
          <li>В карточке на Картах букеты появятся в течение 5 дней.</li>
        </ol>
        <p className={`mt-4 ${text}`}>Как часто Яндекс перечитывает ссылку, он не сообщает. Нужно срочно — загрузите файл вторым способом.</p>
      </section>

      <section className={card}>
        <h2 className={h2}>Способ 2. Файлом</h2>
        <p className={`mt-2 ${text}`}>Таблица заполнена по шаблону Яндекса. Её можно открыть в Excel или Google Таблицах, поправить и загрузить.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {/* Обычные ссылки, а не Link: это файлы, а не страницы. */}
          <a href="/admin/catalog/yandex/table" className={button}>
            Скачать таблицу (Excel)
          </a>
          <a href="/yandex.xml" download="floria-yandex.xml" className={button}>
            Скачать YML
          </a>
        </div>
        <ol className={steps}>
          <li>Яндекс Бизнес → «Товары и услуги» → «Загрузить XLS/YML».</li>
          <li>Выберите вкладку: XLS для таблицы, YML для второго файла.</li>
          <li>Загрузите файл. Всё, что было загружено раньше, Яндекс заменит этим списком.</li>
        </ol>
        <p className={`mt-4 ${text}`}>
          В таблице можно отметить до 10 популярных букетов: в столбце «Популярный товар» поставьте «Да» — они встанут на главную вкладку карточки.
        </p>
      </section>

      <section className={card}>
        <h2 className={h2}>Яндекс Товары — та же ссылка</h2>
        <p className={`mt-2 ${text}`}>С Товарами букеты с ценой и фото показываются в самом поиске Яндекса. Кабинет другой: merchants.yandex.ru.</p>
        <ol className={steps}>
          <li>Откройте «Магазин» → «Значки магазина». Нужен статус «Значок получен», без него букеты показывают не везде.</li>
          <li>Откройте «Товары» → «Источники данных» → «Фиды» → «Добавить» → «Указать ссылку на файл».</li>
          <li>Вставьте ссылку из первого способа, регион продажи — Симферополь.</li>
          <li>Проверка занимает до 5 рабочих дней. Ошибки будут видны в строке с фидом.</li>
        </ol>
        <p className={`mt-4 ${text}`}>Яндекс может позвонить в студию и оформить пробный заказ: ответить нужно за 3 часа, подтвердить заказ — за 24.</p>
      </section>
    </div>
  );
}
