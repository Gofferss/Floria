import { getCategories } from "@/lib/categories";
import { CONTACTS } from "@/lib/contacts";
import { getProducts } from "@/lib/products";
import { yandexOffers, yandexYml } from "@/lib/yandex-price";

// Постоянная ссылка для Яндекс Бизнеса («Товары и услуги» → «Источник» →
// «YML-фид»): что на сайте, то и в карточке студии. Адрес не менять —
// он вписан в кабинете Яндекса.
export const dynamic = "force-dynamic";

export async function GET() {
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const { offers } = yandexOffers(products, categories, CONTACTS.siteUrl);
  // Пусто бывает, когда база не ответила. Пустой список Яндекс принял бы
  // всерьёз и убрал букеты из карточки — лучше сказать «зайдите позже».
  if (offers.length === 0) {
    console.error("[yandex.xml] букетов нет — отдаём 503, чтобы Яндекс не очистил карточку");
    return new Response("Каталог временно недоступен", { status: 503, headers: { "Retry-After": "600", "Content-Type": "text/plain; charset=utf-8" } });
  }
  return new Response(yandexYml(offers, CONTACTS.siteUrl), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
