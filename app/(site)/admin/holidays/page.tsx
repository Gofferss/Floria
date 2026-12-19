import type { Metadata } from "next";
import { GameSettings } from "@/components/admin/holidays/GameSettings";
import { previewLook } from "@/lib/actions/holidays";
import { FINDS, gameKey } from "@/lib/game";
import { readGame } from "@/lib/game-server";
import { requireStaffUser } from "@/lib/auth/server";
import { PLAIN_LOOK } from "@/lib/holiday-now";
import { HOLIDAYS, holidayOn, nextRun, type HolidayLook } from "@/lib/holidays";

export const metadata: Metadata = {
  title: "Праздники — Админка Floria",
};

export const dynamic = "force-dynamic";

const LOOK_LABEL: Record<HolidayLook, string> = {
  winter: "Снег, гирлянда, бант",
  romance: "Бордовый фон, сердечки",
  spring: "Светлый фон, лепестки",
  autumn: "Тёплый фон, листья",
};

const dayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
const day = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`));

export default async function AdminHolidaysPage() {
  await requireStaffUser();
  const off = process.env.HOLIDAY_LOOK?.trim().toLowerCase() === "off";
  const current = off ? null : holidayOn();
  const rows = HOLIDAYS.map((h) => ({ h, run: nextRun(h) })).sort((a, b) => a.run.from.localeCompare(b.run.from));
  // Игра — у ближайшего праздника: он идёт сейчас или будет следующим.
  const near = rows[0];
  const game = await readGame(gameKey(near.h, near.run));

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">Праздники</h1>
      <p className="mt-2 max-w-2xl font-body text-sm text-ink/60">
        Сайт сам надевает праздничный вид и сам его снимает — по датам ниже. «Посмотреть» открывает сайт в этом виде только в вашем
        браузере, покупатели его не увидят.
      </p>
      <p className="mt-4 font-body text-sm font-medium text-ink">
        Сейчас у покупателей: {off ? "обычный вид, праздничные версии выключены в настройках сервера" : (current?.name ?? "обычный вид")}
      </p>

      <ul className="mt-8 divide-y divide-lavender-100 rounded-3xl border border-lavender-100 bg-white">
        {rows.map(({ h, run }) => (
          <li key={h.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
            <div>
              <p className="font-display text-sm font-semibold text-ink">{h.name}</p>
              <p className="mt-0.5 font-body text-sm text-ink/60">
                {day(run.from)} — {day(run.to)}. {LOOK_LABEL[h.look]}
              </p>
            </div>
            <PreviewButton look={h.key} />
          </li>
        ))}
        <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
          <div>
            <p className="font-display text-sm font-semibold text-ink">Обычный вид</p>
            <p className="mt-0.5 font-body text-sm text-ink/60">Между праздниками</p>
          </div>
          <PreviewButton look={PLAIN_LOOK} />
        </li>
      </ul>

      <section className="mt-12">
        <h2 className="font-display text-xl font-bold text-ink">
          Игра «{FINDS[near.h.look].title}» — {near.h.name}
        </h2>
        <p className="mt-2 max-w-2xl font-body text-sm text-ink/60">
          Покупатель ищет пять находок на главной, в каталоге, на странице букета, в доставке и в блоге, входит по номеру телефона и забирает
          бонусы. Один подарок на номер и на личный кабинет: второй раз не получить, сколько ни нажимай.
          {current?.key !== near.h.key && " Вид этого праздника ещё не включился: чтобы проверить игру, нажмите «Посмотреть» в списке выше."}
        </p>
        <GameSettings
          key={`${near.h.key}-${game?.mode}-${game?.gift}-${game?.maxGifts}`}
          holidayKey={near.h.key}
          saved={{ mode: game?.mode ?? "off", gift: game?.gift ?? 200, maxGifts: game?.maxGifts ?? 100 }}
          given={game?.given ?? 0}
        />
      </section>
    </div>
  );
}

function PreviewButton({ look }: { look: string }) {
  return (
    <form action={previewLook}>
      <input type="hidden" name="look" value={look} />
      <button
        type="submit"
        className="rounded-full border border-lavender-200 px-5 py-2.5 font-display text-sm font-medium text-ink transition hover:border-gold-400 hover:text-gold-700"
      >
        Посмотреть
      </button>
    </form>
  );
}
