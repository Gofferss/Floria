import { notifyStaffTelegram } from "@/lib/n8n";
import { getSupabaseAdmin } from "@/lib/supabase";
import { escapeTelegramHtml } from "@/lib/telegram/bot";

const API = "https://api.ycp.yandex.net/v1";

/**
 * Студия довезла или отменила заказ из Яндекса — сообщаем туда, иначе
 * покупатель видит в Яндексе, что заказ ещё в пути. Остальные этапы Яндекс
 * спрашивает сам (GET /api/v1/order).
 *
 * Ключ YCP_API_TOKEN выдаёт кабинет Яндекса. Нет ключа или Яндекс не ответил —
 * флорист получает просьбу отметить заказ в кабинете руками.
 */
export async function tellYandex(orderId: string, status: string): Promise<void> {
  if (status !== "completed" && status !== "cancelled") return;
  try {
    const admin = getSupabaseAdmin();
    const { data: row, error } = await admin.from("yandex_orders").select("session_id, order_number, yandex_order_id, yandex_number, closed").eq("order_id", orderId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row?.yandex_order_id || row.closed) return;

    const token = process.env.YCP_API_TOKEN?.trim();
    let problem = token ? "" : "ключ YCP_API_TOKEN не задан";
    if (token) {
      const path = status === "cancelled" ? "cancel" : "delivery/complete";
      try {
        const res = await fetch(`${API}/orders/${encodeURIComponent(row.yandex_order_id)}/${path}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) problem = `ответ ${res.status}`;
      } catch (e) {
        problem = e instanceof Error ? e.message : "нет связи";
      }
    }
    if (!problem) {
      const { error: saveError } = await admin.from("yandex_orders").update({ closed: status === "cancelled" ? "cancelled" : "delivered" }).eq("session_id", row.session_id);
      if (saveError) console.error("[tellYandex] отметка:", saveError.message);
      return;
    }
    console.error(`[tellYandex] заказ ${row.order_number}: ${problem}`);
    await notifyStaffTelegram(
      `⚠️ <b>Заказ ${escapeTelegramHtml(row.order_number)}${row.yandex_number ? ` (в Яндексе № ${row.yandex_number})` : ""}</b>: Яндекс не узнал, что он ${status === "cancelled" ? "отменён" : "доставлен"}.\n\n` +
        `Отметьте это сами: кабинет Яндекса → «Заказы».`
    );
  } catch (e) {
    console.error("[tellYandex]", e instanceof Error ? e.message : e);
  }
}
