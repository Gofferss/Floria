import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CartProvider } from "@/components/cart/CartProvider";
import { CartDrawer } from "@/components/cart/CartDrawer";
import { LocalBusinessSchema } from "@/components/seo/LocalBusinessSchema";
import { DevNoticePopup } from "@/components/info/DevNoticePopup";
import { PreviewBar } from "@/components/holiday/PreviewBar";
import { activeHoliday } from "@/lib/holiday-now";

/**
 * Обвязка магазина: шапка, подвал, корзина, разметка для поисковиков.
 *
 * Раньше она стояла в корневом шаблоне и оборачивала вообще всё, включая
 * рабочее приложение учёта, — флорист видел над складом меню магазина и
 * корзину. Теперь она только у страниц сайта; учёт (/uchet) живёт в своей
 * группе со своим каркасом. Адреса страниц от группы не меняются.
 */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const { holiday, preview } = await activeHoliday();
  const winter = holiday?.look === "winter";

  return (
    <>
      <LocalBusinessSchema />
      <CartProvider>
        <Header hat={winter} />
        <main>{children}</main>
        <Footer snow={winter} />
        <CartDrawer />
        <DevNoticePopup />
        {preview && <PreviewBar name={holiday?.name ?? "Обычный вид"} />}
      </CartProvider>
    </>
  );
}
