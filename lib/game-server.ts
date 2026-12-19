import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getStaffUser } from "@/lib/auth/server";
import { canUseSiteAdmin } from "@/lib/auth/roles";
import { bonusMaxPercent } from "@/lib/bonuses";
import { gameKey, isSpot, SPOTS, type GameView, type SpotId } from "@/lib/game";
import { activeHoliday } from "@/lib/holiday-now";
import { holidayOn, nextRun } from "@/lib/holidays";
import { getSupabaseAdmin } from "@/lib/supabase";

// ================================================================
// Игра на стороне сервера: какая сейчас идёт и что уже нашли.
//
// Находки лежат в подписанной метке браузера, а не в базе: так анонимный
// посетитель ничего в неё не пишет. Подделать метку нельзя, но и смысла в
// этом нет — она лишь открывает кнопку, а подарок один на человека, и за
// этим следит база (site_game_claim, миграция 050).
// ================================================================

export type GameRow = { key: string; mode: "off" | "test" | "on"; gift: number; maxGifts: number; given: number };

const FOUND_COOKIE = "floria_found";
/** В этом браузере подарок уже получили — игру больше не показываем. */
const DONE_COOKIE = "floria_gift";
const COOKIE_DAYS = 45;

// Правила игры читает каждая страница, а меняются они пару раз за праздник.
// Память одна на весь сервер: Next собирает страницы отдельными кусками, и у
// обычной переменной модуля было бы по копии на каждую — в админке игру
// включили, а главная ещё помнит «выключена».
const TTL_MS = 20_000;
const memory = globalThis as typeof globalThis & { floriaGame?: { key: string; at: number; row: GameRow | null } };

/** Настройки изменили в админке — не ждать, пока устареет память. */
export const forgetGame = (): void => {
  memory.floriaGame = undefined;
};

export async function readGame(key: string): Promise<GameRow | null> {
  const admin = getSupabaseAdmin();
  const [game, given] = await Promise.all([
    admin.from("site_games").select("key, mode, gift, max_gifts").eq("key", key).maybeSingle(),
    admin.from("site_game_gifts").select("id", { count: "exact", head: true }).eq("game", key).eq("is_test", false),
  ]);
  if (game.error) throw new Error(`Игра: ${game.error.message}`);
  if (given.error) throw new Error(`Подарки игры: ${given.error.message}`);
  if (!game.data) return null;
  return { key, mode: game.data.mode, gift: Number(game.data.gift), maxGifts: Number(game.data.max_gifts), given: given.count ?? 0 };
}

async function cachedGame(key: string): Promise<GameRow | null> {
  const memo = memory.floriaGame;
  if (memo && memo.key === key && Date.now() - memo.at < TTL_MS) return memo.row;
  const row = await readGame(key);
  memory.floriaGame = { key, at: Date.now(), row };
  return row;
}

/** Сотрудник сайта в этой сессии. Нет и метки входа — не спрашиваем сервер входа. */
async function isSiteStaff(): Promise<boolean> {
  if (!(await cookies()).getAll().some((c) => c.name.startsWith("sb-"))) return false;
  const staff = await getStaffUser();
  return !!staff && canUseSiteAdmin(staff.role);
}

/**
 * Игра, которую видит этот посетитель, или null.
 *
 * Открытая игра идёт строго в дни своего праздника: метка предпросмотра
 * (её может поставить себе кто угодно) чужой праздник не запускает.
 * Сбой базы игру прячет, а страницу не роняет.
 */
export async function currentGame(): Promise<GameView | null> {
  try {
    const { holiday } = await activeHoliday();
    if (!holiday) return null;
    const run = nextRun(holiday);
    const key = gameKey(holiday, run);
    const row = await cachedGame(key);
    if (!row || row.mode === "off") return null;
    const test = row.mode === "test";
    if (test ? !(await isSiteStaff()) : holidayOn()?.key !== holiday.key || row.given >= row.maxGifts) return null;
    if (await readDone(key)) return null;
    return {
      key,
      look: holiday.look,
      gift: row.gift,
      maxGifts: row.maxGifts,
      until: run.to,
      bonusPercent: await bonusMaxPercent(),
      found: await readFound(key),
      test,
    };
  } catch (error) {
    // «Страница зависит от посетителя» Next сообщает исключением — это не сбой.
    unstable_rethrow(error);
    console.error("[currentGame]", error);
    return null;
  }
}

// ---------- Метки браузера ----------

const sign = (text: string): string =>
  createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(`floria-game:${text}`).digest("base64url").slice(0, 32);

function unsign(value: string | undefined): string | null {
  const at = value?.lastIndexOf("~") ?? -1;
  if (!value || at < 1) return null;
  const text = value.slice(0, at);
  const a = Buffer.from(value.slice(at + 1));
  const b = Buffer.from(sign(text));
  return a.length === b.length && timingSafeEqual(a, b) ? text : null;
}

async function put(name: string, text: string): Promise<void> {
  (await cookies()).set(name, `${text}~${sign(text)}`, {
    path: "/",
    maxAge: COOKIE_DAYS * 86_400,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

export async function readFound(key: string): Promise<SpotId[]> {
  const [game, spots = ""] = (unsign((await cookies()).get(FOUND_COOKIE)?.value) ?? "").split(":");
  if (game !== key) return [];
  const have = new Set(spots.split(".").filter(isSpot));
  return SPOTS.map((s) => s.id).filter((id) => have.has(id));
}

export const writeFound = (key: string, found: SpotId[]): Promise<void> => put(FOUND_COOKIE, `${key}:${found.join(".")}`);

export const readDone = async (key: string): Promise<boolean> => unsign((await cookies()).get(DONE_COOKIE)?.value) === key;

export const writeDone = (key: string): Promise<void> => put(DONE_COOKIE, key);

/** Сотрудник проходит проверку заново. */
export async function clearMarks(): Promise<void> {
  const jar = await cookies();
  jar.delete(FOUND_COOKIE);
  jar.delete(DONE_COOKIE);
}
