import { getSupabaseAdmin } from "@/lib/supabase";
import { isVtbSandbox } from "@/lib/payments/vtb";
import { notifyStaffTelegram } from "@/lib/n8n";
import { escapeTelegramHtml } from "@/lib/telegram/bot";

// ================================================================
// Бонусы на стороне сайта. Баланс — итог журнала customer_bonus_moves,
// двигает его только bonus_move в базе (миграция 033). Поэтому:
//   * оплата заказа сайта списывает потраченные бонусы и начисляет новые
//     (settleSiteOrderBonuses — и при оплате онлайн, и при ручной отметке
//     «оплачен» в админке);
//   * отмена оплаченного заказа возвращает списанное и снимает
//     начисленное (reverseSiteOrderBonuses из updateOrderStatus).
// ================================================================

/** Процент начисления — из «Настроек» Учёта, один на сайт и кассу. */
async function earnPercent(): Promise<number> {
  const { data, error } = await getSupabaseAdmin().from("pos_settings").select("bonus_percent").eq("id", true).maybeSingle();
  if (error) throw new Error(`Настройки бонусов: ${error.message}`);
  return Number(data?.bonus_percent) || 0;
}

/**
 * Какую часть букетов можно оплатить бонусами, % — та же настройка Учёта,
 * что и в кассе. Бонусы выключены — 0. Бросает при ошибке базы: угадывать
 * тут нельзя.
 */
export async function bonusMaxPercent(): Promise<number> {
  const { data, error } = await getSupabaseAdmin().from("pos_settings").select("bonuses_enabled, bonus_max_percent").eq("id", true).maybeSingle();
  if (error) throw new Error(`Настройки бонусов: ${error.message}`);
  if (data?.bonuses_enabled === false) return 0;
  return Math.min(Math.max(Number(data?.bonus_max_percent ?? 100), 0), 100);
}

/** Сколько дней после доставки неоплаченный заказ ещё держит свои бонусы. */
const HOLD_DAYS = 3;

/**
 * Сколько бонусов покупатель может потратить прямо сейчас.
 *
 * С баланса они списываются только при оплате. Пока заказ ждёт, его бонусы
 * считаем занятыми — иначе одни и те же 200 бонусов дали бы скидку в каждом
 * новом заказе. Отменили заказ или он так и не состоялся — снова свободны.
 */
export async function spendableBonuses(customerId: string, balance: number): Promise<number> {
  const since = new Date(Date.now() - HOLD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .select("bonus_used")
    .eq("customer_id", customerId)
    .neq("payment_status", "paid")
    .neq("status", "cancelled")
    .gt("bonus_used", 0)
    .gte("delivery_date", since);
  if (error) throw new Error(`Бонусы в заказах: ${error.message}`);
  const held = (data ?? []).reduce((sum, o) => sum + (Number(o.bonus_used) || 0), 0);
  return Math.max(Math.floor(balance - held), 0);
}

/**
 * Баланс по телефону — для бота.
 * null — карточки с таким номером нет. Бросает при ошибке базы: «нет
 * такого номера» и «база не ответила» — разные ответы человеку.
 */
export async function bonusBalanceByPhone(phone: string): Promise<number | null> {
  const { data, error } = await getSupabaseAdmin().from("customers").select("bonus_balance").eq("phone", phone).maybeSingle();
  if (error) throw new Error(`Баланс бонусов: ${error.message}`);
  return data ? Number(data.bonus_balance) || 0 : null;
}

/** paidVia: bank — подтвердил шлюз ВТБ, manual — сотрудник отметил наличные или перевод. */
type PaidSiteOrder = { id: string; number: string; customerId: string | null; bonusUsed: number; total: number; paidVia: "bank" | "manual" };

type Move = { customer: string; delta: number; kind: "earn" | "spend" | "reverse" | "return"; order: string; comment: string; clamp?: boolean };

async function move(m: Move): Promise<number> {
  const { data, error } = await getSupabaseAdmin().rpc("bonus_move", {
    p_customer: m.customer,
    p_delta: m.delta,
    p_kind: m.kind,
    p_sale: null,
    p_site_order: m.order,
    p_staff: null,
    p_comment: m.comment,
    p_clamp: !!m.clamp,
  });
  if (error) throw new Error(error.message);
  return Number(data) || 0;
}

/**
 * Заказ сайта оплачен: списать бонусы, которыми платили, и начислить
 * процент от оплаченного деньгами. Тестовая оплата ВТБ (песочница) бонусы
 * не двигает — денег за ней нет. Наличные и перевод — настоящие всегда. Возвращает, сколько списали меньше, чем
 * просили (клиент мог успеть потратить бонусы в другом заказе).
 */
async function applySiteOrderBonuses(order: PaidSiteOrder): Promise<{ spent: number; earned: number; short: number }> {
  const none = { spent: 0, earned: 0, short: 0 };
  if (!order.customerId || (order.paidVia === "bank" && isVtbSandbox())) return none;
  const percent = await earnPercent();
  const want = Math.max(0, Math.floor(order.bonusUsed));
  const spent = want ? -(await move({ customer: order.customerId, delta: -want, kind: "spend", order: order.id, comment: `Заказ сайта ${order.number}`, clamp: true })) : 0;
  const earn = Math.floor((Math.max(0, order.total) * percent) / 100);
  const earned = earn ? await move({ customer: order.customerId, delta: earn, kind: "earn", order: order.id, comment: `Заказ сайта ${order.number}` }) : 0;
  return { spent, earned, short: want - spent };
}

/**
 * Провести бонусы оплаченного заказа. Не бросает: оплата уже записана, и
 * сбой бонусов её не отменяет, — но студия узнаёт о нём в Telegram, чтобы
 * поправить баланс руками. Вызывать один раз, сразу после перевода заказа
 * в «оплачен».
 */
export async function settleSiteOrderBonuses(order: PaidSiteOrder): Promise<void> {
  const number = escapeTelegramHtml(order.number);
  try {
    const b = await applySiteOrderBonuses(order);
    if (b.short > 0) {
      await notifyStaffTelegram(
        `⚠️ Заказ ${number}: клиент платил бонусами ${b.short + b.spent}, а на балансе было только ${b.spent}. ` +
          `Разница ${b.short} ₽ не покрыта — проверьте заказ.`
      );
    }
  } catch (e) {
    console.error(`[settleSiteOrderBonuses] заказ ${order.number}:`, e);
    await notifyStaffTelegram(`⚠️ Заказ ${number} оплачен, но бонусы клиенту не записались. Поправьте баланс в «Клиентах».`);
  }
}

/**
 * Оплаченный заказ сайта отменён: вернуть списанные бонусы и снять
 * начисленные (сколько осталось — отмену бонусами не блокируем).
 * Повторная отмена ничего не задвоит: отменённое уже отмечено в журнале.
 */
export async function reverseSiteOrderBonuses(orderId: string, orderNumber: string): Promise<void> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from("customer_bonus_moves").select("customer_id, delta, kind").eq("site_order_id", orderId);
  if (error) throw new Error(`Бонусы заказа: ${error.message}`);
  const moves = data ?? [];
  if (moves.some((m) => m.kind === "reverse" || m.kind === "return")) return;
  for (const m of moves) {
    const delta = Number(m.delta);
    if (m.kind === "earn" && delta > 0) await move({ customer: m.customer_id, delta: -delta, kind: "reverse", order: orderId, comment: `Отмена заказа сайта ${orderNumber}`, clamp: true });
    if (m.kind === "spend" && delta < 0) await move({ customer: m.customer_id, delta: -delta, kind: "return", order: orderId, comment: `Отмена заказа сайта ${orderNumber}` });
  }
}
