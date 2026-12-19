import { cookies } from "next/headers";
import { holidayByKey, holidayOn, type Holiday } from "@/lib/holidays";

/** Предпросмотр для сотрудника: ключ праздника или «обычный вид» (lib/actions/holidays.ts). */
export const LOOK_COOKIE = "floria_look";
export const PLAIN_LOOK = "plain";

/**
 * Какой вид показать сейчас. Метка предпросмотра меняет вид только в том
 * браузере, где её поставили. HOLIDAY_LOOK=off в Coolify выключает
 * праздничные версии для всех.
 */
export async function activeHoliday(): Promise<{ holiday: Holiday | null; preview: boolean }> {
  const look = (await cookies()).get(LOOK_COOKIE)?.value;
  if (look === PLAIN_LOOK) return { holiday: null, preview: true };
  const chosen = holidayByKey(look);
  if (chosen) return { holiday: chosen, preview: true };
  if (process.env.HOLIDAY_LOOK?.trim().toLowerCase() === "off") return { holiday: null, preview: false };
  return { holiday: holidayOn(), preview: false };
}
