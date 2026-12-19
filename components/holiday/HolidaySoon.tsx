import Link from "next/link";
import { ArrowRightIcon } from "@/components/ui/Icons";
import { holidayPath } from "@/lib/holiday-pages";
import { countdown, type Holiday } from "@/lib/holidays";

/** Полоска «скоро праздник»: вид сайта ещё обычный, а заказать заранее уже можно. */
export function HolidaySoon({ holiday }: { holiday: Holiday }) {
  return (
    <div className="relative z-10 mx-auto max-w-7xl px-4 pb-10 sm:px-6 lg:px-8">
      <Link
        href={holidayPath(holiday)}
        className="group flex flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-3xl bg-lavender-600 px-6 py-5 text-white transition hover:bg-lavender-700 sm:px-8"
      >
        <span>
          <span className="block font-display text-lg font-bold sm:text-xl">{countdown(holiday)}</span>
          <span className="mt-0.5 block font-body text-sm text-white/85">Букет можно заказать заранее и выбрать удобное время.</span>
        </span>
        <span className="inline-flex items-center gap-2 font-display text-sm font-semibold">
          {holiday.collection.title}
          <ArrowRightIcon className="h-4 w-4 transition group-hover:translate-x-0.5" />
        </span>
      </Link>
    </div>
  );
}
