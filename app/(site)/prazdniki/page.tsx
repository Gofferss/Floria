import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/info/PageHeader";
import { ArrowRightIcon } from "@/components/ui/Icons";
import { holidayPage, holidayPath } from "@/lib/holiday-pages";
import { HOLIDAYS, nextRun } from "@/lib/holidays";

export const metadata: Metadata = {
  title: "Букеты к праздникам в Симферополе — студия Floria",
  description: "Новый год, 14 февраля, 8 Марта, 1 сентября, День учителя и День матери: букеты с доставкой по Симферополю. Закажите заранее.",
  alternates: { canonical: "/prazdniki" },
};

const dayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });

export default function HolidaysPage() {
  const rows = HOLIDAYS.map((h) => ({ h, run: nextRun(h), page: holidayPage(h) })).sort((a, b) => a.run.day.localeCompare(b.run.day));

  return (
    <>
      <PageHeader
        eyebrow="К празднику"
        title="Букеты к праздникам"
        description="В праздники удобное время разбирают первым. Выберите повод и закажите букет заранее — привезём по Симферополю в нужный день."
      />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-6">
          {rows.map(({ h, run, page }) => (
            <li key={h.key}>
              <Link
                href={holidayPath(h)}
                className="group flex h-full flex-col rounded-3xl border border-lavender-100 bg-white p-6 transition hover:-translate-y-0.5 hover:shadow-lg"
              >
                <span className="font-body text-sm text-gold-700">{dayFormat.format(new Date(`${run.day}T00:00:00Z`))}</span>
                <h2 className="mt-1 font-display text-xl font-bold text-ink">{h.name}</h2>
                <p className="mt-2 flex-1 font-body text-sm leading-relaxed text-ink/65">{h.collection.text}</p>
                <span className="mt-4 inline-flex items-center gap-1.5 font-display text-sm font-medium text-ink/75 transition group-hover:text-gold-700">
                  {page.heading.replace(" в Симферополе", "")}
                  <ArrowRightIcon className="h-3.5 w-3.5" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
