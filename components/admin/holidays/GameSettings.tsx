"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormField } from "@/components/ui/FormField";
import { inputClass } from "@/components/ui/input-styles";
import { restartTest, saveGame, type GameSettings as Settings } from "@/lib/actions/game";

const MODES: { id: Settings["mode"]; label: string; hint: string }[] = [
  { id: "off", label: "Выключена", hint: "Игры на сайте нет ни у кого." },
  { id: "test", label: "Проверка", hint: "Игру видите только вы и сотрудники сайта. Бонусы начисляются по-настоящему, «Пройти заново» их снимает." },
  { id: "on", label: "Для всех", hint: "Игру видят все покупатели, пока на сайте вид этого праздника." },
];

export function GameSettings({ holidayKey, saved, given }: { holidayKey: string; saved: Settings; given: number }) {
  const router = useRouter();
  const [mode, setMode] = useState(saved.mode);
  const [gift, setGift] = useState(String(saved.gift));
  const [maxGifts, setMaxGifts] = useState(String(saved.maxGifts));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const changed = mode !== saved.mode || Number(gift) !== saved.gift || Number(maxGifts) !== saved.maxGifts;
  const most = (Number(gift) || 0) * (Number(maxGifts) || 0);

  async function run(action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) {
    setBusy(true);
    setMessage(null);
    const result = await action().catch(() => ({ success: false as const, error: "Не получилось. Обновите страницу и попробуйте ещё раз." }));
    setBusy(false);
    setMessage(result.success ? { ok: true, text: done } : { ok: false, text: result.error });
    if (result.success) router.refresh();
  }

  return (
    <div className="mt-5">
      <fieldset>
        <legend className="sr-only">Кто видит игру</legend>
        <div className="flex flex-wrap gap-2">
          {MODES.map((m) => (
            <label
              key={m.id}
              className={`cursor-pointer rounded-full border px-5 py-2.5 font-display text-sm font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-400 ${
                mode === m.id ? "border-lavender-600 bg-lavender-600 text-white" : "border-lavender-200 bg-white text-ink/75 hover:border-gold-400"
              }`}
            >
              <input type="radio" name="game-mode" checked={mode === m.id} onChange={() => setMode(m.id)} className="sr-only" />
              {m.label}
            </label>
          ))}
        </div>
        <p className="mt-2 font-body text-sm text-ink/60">{MODES.find((m) => m.id === mode)!.hint}</p>
      </fieldset>

      <div className="mt-5 grid max-w-md grid-cols-2 gap-4">
        <FormField label="Подарок, бонусов" htmlFor="game-gift">
          <input id="game-gift" type="number" inputMode="numeric" min={10} max={1000} value={gift} onChange={(e) => setGift(e.target.value)} className={inputClass(false)} />
        </FormField>
        <FormField label="Всего подарков" htmlFor="game-max">
          <input id="game-max" type="number" inputMode="numeric" min={1} max={1000} value={maxGifts} onChange={(e) => setMaxGifts(e.target.value)} className={inputClass(false)} />
        </FormField>
      </div>
      <p className="mt-2 font-body text-sm text-ink/60">
        Подарено {given} из {saved.maxGifts}. Игра раздаст не больше {most.toLocaleString("ru-RU")} бонусов и остановится сама.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !changed}
          onClick={() => run(() => saveGame(holidayKey, { mode, gift: Number(gift), maxGifts: Number(maxGifts) }), "Сохранено")}
          className="rounded-full bg-gold-500 px-6 py-3 font-display text-sm font-semibold text-white transition hover:bg-gold-600 disabled:opacity-50"
        >
          Сохранить
        </button>
        {saved.mode === "test" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => restartTest(holidayKey), "Готово: находки и пробный подарок сняты")}
            className="rounded-full border border-lavender-200 px-6 py-3 font-display text-sm font-medium text-ink transition hover:border-gold-400 disabled:opacity-50"
          >
            Пройти заново
          </button>
        )}
        {message && (
          <p role="status" className={`font-body text-sm ${message.ok ? "text-emerald-700" : "text-red-700"}`}>
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
