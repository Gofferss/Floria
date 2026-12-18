import { canUseSiteAdmin } from "@/lib/auth/roles";
import { getStaffUser } from "@/lib/auth/server";
import { getCategories } from "@/lib/categories";
import { CONTACTS } from "@/lib/contacts";
import { getProducts } from "@/lib/products";
import { studioDate } from "@/lib/uchet/order-queries";
import { xlsxTable } from "@/lib/xlsx";
import { yandexOffers, yandexTable } from "@/lib/yandex-price";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Таблица по шаблону Яндекс Бизнеса — скачать, поправить и загрузить файлом. */
export async function GET() {
  const staff = await getStaffUser();
  if (!canUseSiteAdmin(staff?.role)) return new Response("Нужен вход в админку", { status: 403 });

  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const { offers } = yandexOffers(products, categories, CONTACTS.siteUrl);
  if (offers.length === 0) return new Response("Каталог не загрузился — попробуйте через минуту", { status: 503 });

  const file = xlsxTable(yandexTable(offers), [22, 60, 38, 60, 20, 10, 40, 18, 12, 12, 20, 60]);
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="floria-yandex-${studioDate(0)}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
