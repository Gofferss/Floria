"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient, requireStaffAction } from "@/lib/auth/server";
import { gameKey, isSpot, SPOTS, type ClaimResult, type SpotId } from "@/lib/game";
import { clearMarks, currentGame, forgetGame, readFound, writeDone, writeFound } from "@/lib/game-server";
import { holidayByKey, nextRun } from "@/lib/holidays";
import { notifyStaffTelegram } from "@/lib/n8n";
import { rateLimit } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase";

/** Нашли предмет. Возвращает всё, что найдено; null — игры сейчас нет. */
export async function collectFind(spot: SpotId): Promise<SpotId[] | null> {
  const game = await currentGame();
  if (!game || !isSpot(spot)) return null;
  const have = new Set<SpotId>([...(await readFound(game.key)), spot]);
  const found = SPOTS.map((s) => s.id).filter((id) => have.has(id));
  await writeFound(game.key, found);
  return found;
}

const CLAIM_LIMIT = 15;
const CLAIM_WINDOW_MS = 60 * 60 * 1000;

/** Владелец узнаёт о сбое, но не по сообщению на каждое нажатие. */
async function reportTrouble(key: string, message: string): Promise<void> {
  console.error(`[claimGift] ${key}:`, message);
  if (!rateLimit(`game-trouble:${key}`, 1, CLAIM_WINDOW_MS).allowed) return;
  await notifyStaffTelegram("⚠️ Игра на сайте: покупатель нашёл всё, а бонусы не начислились. Посмотрите Админка → Праздники; если повторится — выключите игру.");
}

/**
 * Забрать подарок. Сумму, лимит и «один раз на человека» решает база: сюда
 * из браузера не приходит ничего, кроме самого нажатия.
 */
export async function claimGift(): Promise<ClaimResult> {
  const game = await currentGame();
  if (!game) return { status: "closed" };
  if ((await readFound(game.key)).length < SPOTS.length) return { status: "not_all" };

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "login" };
  if (!rateLimit(`game-claim:${user.id}`, CLAIM_LIMIT, CLAIM_WINDOW_MS).allowed) return { status: "busy" };

  // test бывает только у сотрудника — это проверил currentGame.
  const { data, error } = await getSupabaseAdmin().rpc("site_game_claim", { p_game: game.key, p_auth_user: user.id, p_staff: game.test });
  if (error) {
    await reportTrouble(game.key, error.message);
    return { status: "error" };
  }
  const result = data as { status: string; gift?: number; balance?: number; left?: number | null };

  if (result.status === "ok") {
    await writeDone(game.key);
    if (result.left === 0) {
      forgetGame();
      await notifyStaffTelegram(`🎁 Игра на сайте закончилась: подарки разобрали, роздано ${game.maxGifts}. Добавить ещё можно в Админка → Праздники.`);
    }
    return { status: "ok", gift: Number(result.gift), balance: Number(result.balance) || 0 };
  }
  if (result.status === "already") {
    await writeDone(game.key);
    return { status: "already" };
  }
  if (result.status === "over" || result.status === "no_customer") return { status: result.status };
  return { status: "closed" };
}

// ---------- Админка ----------

export type GameSettings = { mode: "off" | "test" | "on"; gift: number; maxGifts: number };
type ActionResult = { success: true } | { success: false; error: string };

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export async function saveGame(holidayKey: string, next: GameSettings): Promise<ActionResult> {
  const staff = await requireStaffAction();
  const holiday = holidayByKey(holidayKey);
  if (!holiday || !["off", "test", "on"].includes(next.mode)) return { success: false, error: "Такой игры нет" };
  if (!whole(next.gift, 10, 1000)) return { success: false, error: "Подарок — от 10 до 1000 бонусов" };
  if (!whole(next.maxGifts, 1, 1000)) return { success: false, error: "Подарков — от 1 до 1000" };
  const { error } = await getSupabaseAdmin()
    .from("site_games")
    .upsert(
      { key: gameKey(holiday, nextRun(holiday)), mode: next.mode, gift: next.gift, max_gifts: next.maxGifts, updated_at: new Date().toISOString(), updated_by: staff.id },
      { onConflict: "key" }
    );
  if (error) return { success: false, error: `Не сохранилось: ${error.message}` };
  forgetGame();
  revalidatePath("/admin/holidays");
  return { success: true };
}

/** Пройти проверку заново: снять пробный подарок и забыть находки в этом браузере. */
export async function restartTest(holidayKey: string): Promise<ActionResult> {
  const staff = await requireStaffAction();
  const holiday = holidayByKey(holidayKey);
  if (!holiday) return { success: false, error: "Такой игры нет" };
  const { error } = await getSupabaseAdmin().rpc("site_game_reset_test", { p_game: gameKey(holiday, nextRun(holiday)), p_auth_user: staff.id });
  if (error) return { success: false, error: `Не получилось: ${error.message}` };
  await clearMarks();
  revalidatePath("/admin/holidays");
  return { success: true };
}
