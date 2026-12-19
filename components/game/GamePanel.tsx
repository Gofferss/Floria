"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FindIcon } from "@/components/game/FindIcon";
import { useGame } from "@/components/game/GameProvider";
import { CheckIcon, CloseIcon } from "@/components/ui/Icons";
import { claimGift } from "@/lib/actions/game";
import { bonusWord, FINDS, SPOTS, type ClaimResult, type GameView } from "@/lib/game";

// ================================================================
// Кнопка со счётчиком в углу и окно игры: что найдено, где искать, правила
// и «забрать подарок». На оформлении, оплате и входе её нет: там человеку
// не до игр.
// ================================================================

const QUIET = ["/admin", "/checkout", "/payment", "/login", "/orders"];
const HIDE_KEY = "floria.game.hidden";
/** Метка в адресе: человек вернулся после входа — сразу открыть окно. */
const BACK = "igra";

const dayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });

const TROUBLE: Record<Exclude<ClaimResult["status"], "ok" | "login">, string> = {
  already: "Подарок за эту игру вы уже получили. Он один на человека — бонусы ждут в личном кабинете.",
  over: "Все подарки уже разобрали. Спасибо, что играли!",
  closed: "Игра уже закончилась. Спасибо, что играли!",
  no_customer: "Не нашли ваш номер телефона. Войдите в кабинет по номеру и попробуйте ещё раз.",
  not_all: "Найдено ещё не всё — загляните в список.",
  busy: "Слишком много попыток подряд. Попробуйте через час.",
  error: "Не получилось начислить. Находки сохранились — попробуйте чуть позже, мы уже разбираемся.",
};

export function GamePanel({ raised }: { raised: boolean }) {
  const { game: live, found, open, setOpen } = useGame();
  const pathname = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ClaimResult | null>(null);
  const [hidden, setHidden] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  /** Запрос уже ушёл: второе нажатие подряд вернуло бы «уже получили» поверх поздравления. */
  const sent = useRef(false);

  // Подарок выдан — сервер игру больше не присылает, а окно с поздравлением
  // должно остаться: показываем последнюю, что была.
  const [last, setLast] = useState<GameView | null>(live);
  useEffect(() => {
    if (live) setLast(live);
  }, [live]);
  const game = live ?? (open && result ? last : null);

  // Другая игра или проверка заново — прошлый ответ не относится к делу.
  // Игры нет вовсе — подарок только что выдан, поздравление ещё читают.
  const key = live?.key;
  const started = found.length > 0;
  useEffect(() => {
    if (key && !started) setResult(null);
  }, [key, started]);

  useEffect(() => {
    try {
      setHidden(localStorage.getItem(HIDE_KEY) === key);
    } catch {
      // Хранилище закрыто — просто показываем кнопку.
    }
  }, [key]);

  useEffect(() => {
    // Окно переживает переход на вход и обратно. Старый ответ «войдите»
    // отправил бы уже вошедшего человека входить ещё раз.
    setResult((r) => (r?.status === "login" ? null : r));
    const url = new URL(window.location.href);
    if (!url.searchParams.has(BACK)) return;
    url.searchParams.delete(BACK);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    setOpen(true);
  }, [pathname, setOpen]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!game || QUIET.some((p) => pathname === p || pathname?.startsWith(`${p}/`))) return null;

  const words = FINDS[game.look];
  const done = result?.status === "ok";
  /** Больше забирать нечего: подарили раньше, подарки кончились или игра закрыта. */
  const over = result?.status === "already" || result?.status === "over" || result?.status === "closed";
  // После ответа находки с сервера уже не приходят, но найдены-то все.
  const count = over ? SPOTS.length : found.length;
  const all = count === SPOTS.length;

  async function claim() {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    const answer = await claimGift().catch((): ClaimResult => ({ status: "error" }));
    sent.current = false;
    setBusy(false);
    setResult(answer);
    // Баланс в шапке считает сервер.
    if (answer.status === "ok") router.refresh();
  }

  function hide() {
    try {
      localStorage.setItem(HIDE_KEY, key ?? "");
    } catch {
      // Не запомнится — спрячем хотя бы до перезагрузки.
    }
    setHidden(true);
    setOpen(false);
  }

  return (
    <>
      {!open && !hidden && !done && !over && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          // На широком экране слева внизу — кнопка «Выбрать букет» первого экрана.
          className={`fixed left-4 z-40 flex items-center gap-2.5 rounded-full bg-white py-2 pl-2.5 pr-5 text-left shadow-xl ring-1 ring-lavender-200 transition hover:ring-gold-400 lg:left-auto lg:right-4 ${
            raised ? "bottom-24" : "bottom-4"
          }`}
        >
          <FindIcon look={game.look} className="h-8 w-8 shrink-0" />
          <span className="font-display text-xs font-semibold leading-tight text-ink">
            {all ? "Заберите подарок" : started ? `Найдено ${found.length} из ${SPOTS.length}` : words.title}
            <span className="block font-body font-medium text-gold-700">
              {game.gift} {bonusWord(game.gift)}
            </span>
          </span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/40 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-title"
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl sm:p-8"
          >
            <button
              ref={closeRef}
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Закрыть"
              className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center rounded-full text-ink/60 transition hover:bg-lavender-50 hover:text-ink"
            >
              <CloseIcon className="h-5 w-5" />
            </button>

            {game.test && (
              <p className="mb-3 mr-10 rounded-xl bg-gold-500/10 px-3 py-2 font-body text-xs font-medium text-ink/80">
                Проверка: игру видят только сотрудники сайта
              </p>
            )}

            <h2 id="game-title" className="pr-10 font-display text-2xl font-bold leading-tight text-ink">
              {done ? `+${result.gift} ${bonusWord(result.gift)}` : all ? words.all : words.title}
            </h2>

            {done ? (
              <>
                <p className="mt-3 font-body text-sm leading-relaxed text-ink/70">
                  Подарок уже на вашем счёте. Всего бонусов: {result.balance.toLocaleString("ru-RU")}. Списать их можно при оформлении
                  заказа.
                </p>
                <Link
                  href="/catalog"
                  onClick={() => setOpen(false)}
                  className="mt-6 flex w-full items-center justify-center rounded-full bg-lavender-600 px-6 py-3.5 font-display text-sm font-semibold text-white transition hover:bg-lavender-700"
                >
                  Выбрать букет
                </Link>
              </>
            ) : (
              <>
                {!over && (
                  <p className="mt-2 font-body text-sm leading-relaxed text-ink/70">
                    {all
                      ? `Осталось забрать ${game.gift} ${bonusWord(game.gift)}.`
                      : `Спрятали по одной находке на пяти страницах. Соберите все — подарим ${game.gift} ${bonusWord(game.gift)}.`}
                  </p>
                )}

                <div className="mt-5 flex justify-between" aria-label={`Найдено ${count} из ${SPOTS.length}`} role="img">
                  {SPOTS.map((s, i) => (
                    <span
                      key={s.id}
                      className={`flex h-14 w-14 items-center justify-center rounded-full ${i < count ? "bg-lavender-100" : "bg-lavender-50"}`}
                    >
                      <FindIcon look={game.look} className={`h-9 w-9 ${i < count ? "" : "opacity-20 grayscale"}`} />
                    </span>
                  ))}
                </div>

                {all ? (
                  <ClaimBlock game={game} result={result} over={over} busy={busy} onClaim={claim} backTo={pathname ?? "/"} />
                ) : (
                  <ul className="mt-5 divide-y divide-lavender-100 border-y border-lavender-100">
                    {SPOTS.map((s) => {
                      const has = found.includes(s.id);
                      return (
                        <li key={s.id} className="flex items-center justify-between gap-3 py-2.5 font-body text-sm">
                          {has ? (
                            <span className="text-ink/45">{s.label}</span>
                          ) : (
                            <Link href={s.href} onClick={() => setOpen(false)} className="font-medium text-ink underline decoration-lavender-300 underline-offset-4 hover:decoration-gold-500">
                              {s.label}
                            </Link>
                          )}
                          {has ? <CheckIcon className="h-4 w-4 shrink-0 text-gold-600" /> : <span className="text-right text-xs text-ink/55">{s.hint}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <p className="mt-5 font-body text-xs leading-relaxed text-ink/55">
                  Один подарок на человека, номер подтверждается кодом. 1 бонус = 1 ₽
                  {game.bonusPercent < 100 && `, ими можно оплатить до ${game.bonusPercent}% стоимости букетов`}. Игра идёт до{" "}
                  {dayFormat.format(new Date(`${game.until}T00:00:00Z`))} или пока не закончатся подарки — всего их {game.maxGifts}.
                </p>
                {!started && !hidden && (
                  <button type="button" onClick={hide} className="mt-3 font-body text-xs text-ink/55 underline underline-offset-4 hover:text-ink">
                    Не показывать игру
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

type ClaimBlockProps = { game: GameView; result: ClaimResult | null; over: boolean; busy: boolean; onClaim: () => void; backTo: string };

function ClaimBlock({ game, result, over, busy, onClaim, backTo }: ClaimBlockProps) {
  const button = "mt-6 flex w-full items-center justify-center rounded-full bg-gold-500 px-6 py-3.5 font-display text-sm font-semibold text-white transition hover:bg-gold-600 disabled:opacity-60";

  if (result?.status === "login") {
    return (
      <>
        <p className="mt-5 font-body text-sm leading-relaxed text-ink/70" role="status">
          Войдите по номеру телефона, чтобы мы знали, на чей счёт подарить. Находки сохранятся.
        </p>
        <Link href={`/login?redirect=${encodeURIComponent(`${backTo}?${BACK}=1`)}`} className={button}>
          Войти и забрать
        </Link>
      </>
    );
  }
  return (
    <>
      {result && result.status !== "ok" && (
        <p className="mt-5 rounded-xl bg-lavender-50 px-4 py-3 font-body text-sm leading-relaxed text-ink/80" role="status">
          {TROUBLE[result.status]}
        </p>
      )}
      {!over && (
        <button type="button" onClick={onClaim} disabled={busy} className={button}>
          {busy ? "Начисляем…" : `Забрать ${game.gift} ${bonusWord(game.gift)}`}
        </button>
      )}
    </>
  );
}
