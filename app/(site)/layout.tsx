import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CartProvider } from "@/components/cart/CartProvider";
import { CartDrawer } from "@/components/cart/CartDrawer";
import { LocalBusinessSchema } from "@/components/seo/LocalBusinessSchema";
import { DevNoticePopup } from "@/components/info/DevNoticePopup";
import { PreviewBar } from "@/components/holiday/PreviewBar";
import { activeHoliday } from "@/lib/holiday-now";
import { GameProvider } from "@/components/game/GameProvider";
import { GamePanel } from "@/components/game/GamePanel";
import { Metrika } from "@/components/analytics/Metrika";
import { currentGame } from "@/lib/game-server";

/**
 * Обвязка магазина: шапка, подвал, корзина, разметка для поисковиков.
 *
 * Раньше она стояла в корневом шаблоне и оборачивала вообще всё, включая
 * рабочее приложение учёта, — флорист видел над складом меню магазина и
 * корзину. Теперь она только у страниц сайта; учёт (/uchet) живёт в своей
 * группе со своим каркасом. Адреса страниц от группы не меняются.
 */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const [{ holiday, preview }, game] = await Promise.all([activeHoliday(), currentGame()]);
  const winter = holiday?.look === "winter";

  return (
    <>
      <LocalBusinessSchema />
      <CartProvider>
        <GameProvider game={game}>
          <Header hat={winter} />
          <main>{children}</main>
          <Footer snow={winter} />
          <CartDrawer />
          <DevNoticePopup />
          <GamePanel raised={preview} />
          <Metrika />
          {preview && <PreviewBar name={holiday?.name ?? "Обычный вид"} />}
        </GameProvider>
      </CartProvider>
    </>
  );
}
