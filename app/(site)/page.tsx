import type { Metadata } from "next";
import { AmbientBlobs } from "@/components/home/AmbientBlobs";
import { Hero } from "@/components/home/Hero";
import { CategoryGrid } from "@/components/home/CategoryGrid";
import { BlogPreview } from "@/components/home/BlogPreview";
import { SectionDivider } from "@/components/ui/SectionDivider";
import { HolidayCollection } from "@/components/holiday/HolidayCollection";
import { HolidaySoon } from "@/components/holiday/HolidaySoon";
import { TodayBouquets } from "@/components/home/TodayBouquets";
import { GameSpot } from "@/components/game/GameSpot";
import { activeHoliday } from "@/lib/holiday-now";
import { homeMeta, searchHoliday } from "@/lib/holiday-pages";

// Главная собирается заранее. Раз в 10 минут она пересобирается, иначе букеты
// не по сезону и новые истории дожидались бы следующей выкладки сайта.
export const revalidate = 600;

/** Заголовок для поиска меняется раньше, чем вид сайта: роботу нужно время (lib/holiday-pages.ts). */
export function generateMetadata(): Metadata {
  return { ...homeMeta(), alternates: { canonical: "/" } };
}

export default async function HomePage() {
  const { holiday } = await activeHoliday();
  const soon = holiday ? null : searchHoliday();

  return (
    // Один градиент на всю главную (.home-canvas в globals.css). До этого
    // фон был у каждой секции свой, и на стыках проступал шов: блок
    // заканчивался белым, а следующий снова начинался лавандовым. Сами
    // секции теперь прозрачные и просто лежат на общем полотне.
    <div className="home-canvas relative overflow-hidden">
      {/* Пятна — одним слоем на всё полотно. Внутри секций их держать
          нельзя: каждая обрезала бы своё по границе, и на стыках
          появлялись бы горизонтальные швы. */}
      <AmbientBlobs />

      {/* Истории переехали внутрь Hero — под текст и фото букета, как на
          макете. Отдельной секции между хиро и категориями больше нет. */}
      <Hero holiday={holiday} />
      {holiday && <HolidayCollection holiday={holiday} />}
      {soon && <HolidaySoon holiday={soon} />}
      <TodayBouquets holiday={holiday} />
      <SectionDivider />
      <CategoryGrid />
      <div className="relative z-20">
        <GameSpot spot="home" className="absolute -top-9 right-5 sm:right-[12%]" />
      </div>
      <SectionDivider />
      <BlogPreview />
    </div>
  );
}
