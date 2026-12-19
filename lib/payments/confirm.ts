import { getSupabaseAdmin } from "@/lib/supabase";
import { notifyStaffTelegram } from "@/lib/n8n";
import { escapeTelegramHtml } from "@/lib/telegram/bot";
import { notifyCustomerAboutPayment } from "@/lib/telegram/order-notify";
import { cancelPaymentOrder, isVtbSandbox } from "@/lib/payments/vtb";
import { currentGatewayId } from "@/lib/payments/gateway-id";
import { settleSiteOrderBonuses } from "@/lib/bonuses";

// ================================================================
// Перевод заказа в «оплачен» — единственное место, где это происходит.
//
// Сюда приходят два пути: уведомление от шлюза и сверка по расписанию.
// Оба уже СПРОСИЛИ у ВТБ настоящий статус, поэтому здесь мы не решаем,
// оплачено ли, а фиксируем факт. Но две проверки всё же делаем.
//
// 1. Идемпотентность. Уведомление может прийти дважды, а следом ещё и
//    сверка. Флориста не должно дёргать трижды за один заказ, поэтому
//    обновляем строку только пока она в pending и по результату обновления
//    решаем, слать ли уведомления.
//
// 2. Сверка суммы. Шлюз говорит, СКОЛЬКО получено. Если это не совпадает с
//    суммой заказа, заказ НЕ считается оплаченным: расхождение означает
//    либо ошибку на нашей стороне, либо попытку оплатить рубль вместо
//    пяти тысяч. Такое надо разбирать руками, а не пропускать молча.
// ================================================================

/** О каких вторых оплатах уже сказали: банк присылает уведомление по нескольку раз. */
const reportedDoubles = new Set<string>();

/** На сколько рублей допускаем расхождение — на округления, не более. */
const AMOUNT_TOLERANCE = 0.01;

/**
 * via "bank" — деньги подтвердил шлюз, gatewayId — под каким номером.
 * via "bonus" — платить нечего: заказ целиком закрыт бонусами или промокодом.
 */
export async function confirmPaidOrder(
  orderNumber: string,
  paidAmount: number,
  payment: { via: "bank"; gatewayId: string } | { via: "bonus" }
): Promise<void> {
  const supabaseAdmin = getSupabaseAdmin();

  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select(
      "id, order_number, customer_id, customer_name, customer_phone, total_amount, bonus_used, status, payment_status, payment_provider_id, delivery_date, is_pickup, staff_notify_details, staff_notified_at"
    )
    .eq("order_number", orderNumber)
    .maybeSingle();

  if (error) throw new Error(`выборка заказа ${orderNumber}: ${error.message}`);

  if (!order) {
    // Заказа с таким номером у нас нет. Само по себе это подозрительно —
    // либо чужое уведомление, либо мы потеряли заказ. Разбираться руками.
    console.error(`[confirmPaidOrder] заказ ${orderNumber} не найден в базе`);
    return;
  }

  if (order.payment_status === "paid") {
    // Повторное уведомление — обычное дело, молча выходим. Но если заказ
    // закрыт другой оплатой (отметили вручную или заплатили по другой
    // ссылке) — деньги пришли дважды, и одну оплату надо вернуть.
    if (payment.via === "bank" && order.payment_provider_id !== payment.gatewayId && !reportedDoubles.has(payment.gatewayId)) {
      reportedDoubles.add(payment.gatewayId);
      await notifyStaffTelegram(
        `🚨 <b>Заказ ${escapeTelegramHtml(orderNumber)} оплачен дважды</b>\n\n` +
          `Он уже был оплачен ${order.payment_provider_id ? "онлайн по другой ссылке" : "(отметили вручную)"}, ` +
          `а сейчас пришла ещё одна онлайн-оплата: ${paidAmount} ₽, номер в банке ${escapeTelegramHtml(payment.gatewayId)}.\n` +
          `Одну из оплат нужно вернуть клиенту.`
      );
    }
    return;
  }

  const expected = Number(order.total_amount);
  if (Math.abs(expected - paidAmount) > AMOUNT_TOLERANCE) {
    console.error(
      `[confirmPaidOrder] заказ ${orderNumber}: сумма не сходится — ждали ${expected} ₽, ` +
        `шлюз сообщает ${paidAmount} ₽. НЕ подтверждаю оплату.`
    );
    await notifyStaffTelegram(
      `🚨 <b>Расхождение по оплате, заказ ${escapeTelegramHtml(orderNumber)}</b>\n\n` +
        `Сумма заказа: ${expected} ₽\n` +
        `Оплачено по данным банка: ${paidAmount} ₽\n\n` +
        `Заказ НЕ отмечен оплаченным. Нужно разобраться вручную.`
    );
    // Ссылку убираем, чтобы сверка не слала эту же тревогу каждые 5 минут.
    await supabaseAdmin.from("orders").update({ payment_url: null, payment_expires_at: null }).eq("id", order.id);
    return;
  }

  const now = new Date().toISOString();

  // Условие payment_status = pending в самом UPDATE — защита от гонки:
  // уведомление и сверка могут прийти одновременно, и без него оба сочли бы
  // себя первыми и дважды дёрнули флориста.
  const { data: updated, error: updateError } = await supabaseAdmin
    .from("orders")
    .update({
      payment_status: "paid",
      paid_at: now,
      payment_checked_at: now,
      payment_url: null,
      payment_expires_at: null,
      // Оплатить могли и по более ранней ссылке — запоминаем ту, где деньги.
      ...(payment.via === "bank" ? { payment_provider_id: payment.gatewayId } : {}),
    })
    .eq("id", order.id)
    .eq("payment_status", "pending")
    .select("id");

  if (updateError) throw new Error(`отметка оплаты ${orderNumber}: ${updateError.message}`);
  if (!updated || updated.length === 0) return; // кто-то успел раньше

  // Заплатили по прежней ссылке, а уже выдана новая — закрываем её, иначе
  // по ней можно заплатить второй раз.
  const openLink = currentGatewayId(order);
  if (payment.via === "bank" && openLink && openLink !== payment.gatewayId) {
    await cancelPaymentOrder(openLink, "Заказ уже оплачен").catch((e) =>
      console.error(`[confirmPaidOrder] заказ ${orderNumber}: вторая ссылка не закрылась:`, e instanceof Error ? e.message : e)
    );
  }

  // Деньги пришли за отменённый заказ: ссылка оставалась открытой. Собирать
  // его нельзя, клиенту «взяли в работу» не пишем, бонусы не двигаем.
  if (order.status === "cancelled") {
    await notifyStaffTelegram(
      `🚨 <b>Оплачен отменённый заказ ${escapeTelegramHtml(orderNumber)}</b> — ${expected} ₽\n\n` +
        `Клиент: ${escapeTelegramHtml(order.customer_name ?? "—")}, ${escapeTelegramHtml(order.customer_phone ?? "—")}\n` +
        `Позвоните ему: верните деньги в кабинете ВТБ или восстановите заказ.`
    );
    return;
  }

  // Бонусы: списать потраченные, начислить процент.
  await settleSiteOrderBonuses({
    id: order.id,
    number: order.order_number,
    customerId: order.customer_id,
    bonusUsed: Number(order.bonus_used) || 0,
    total: expected,
    paidVia: payment.via === "bank" ? "bank" : "manual",
  });

  // ================================================================
  // Только теперь сообщаем студии. До оплаты заказ существует, виден в
  // админке, но работы не создаёт: при обязательной онлайн-оплате
  // недооплаченный заказ — это брошенная корзина, а не задача флористу.
  // ================================================================
  // Подробности заготовлены при оформлении (orders.staff_notify_details):
  // состав, адрес, открытка, комментарий курьеру. Если их почему-то нет —
  // шлём хотя бы шапку, отправить меньше лучше, чем не отправить ничего.
  const details = order.staff_notify_details
    ? `\n${order.staff_notify_details}`
    : "\nСостав и адрес — в админке.";

  const sandbox = payment.via === "bank" && isVtbSandbox();
  const how = payment.via === "bonus" ? " — доплаты нет, закрыт бонусами или промокодом" : ` — ${expected} ₽${sandbox ? " (тест, денег нет)" : " онлайн"}`;
  const testNote = sandbox ? `🧪 <b>ТЕСТОВАЯ ОПЛАТА</b> — ВТБ в тестовом режиме, настоящих денег нет.\n\n` : "";
  // С 12.11.2026 о самом заказе студия узнаёт при оформлении — тогда здесь
  // хватает короткой строки, полный состав второй раз не нужен.
  const staffNotified = order.staff_notified_at
    ? await notifyStaffTelegram(
        testNote +
          `💰 <b>Заказ ${escapeTelegramHtml(order.order_number)} оплачен</b>${how}` +
          `\nКлиент: ${escapeTelegramHtml(order.customer_name ?? "—")}. Состав и адрес — в сообщении о новом заказе и в админке.`
      )
    : await notifyStaffTelegram(
        testNote +
          `💰 <b>ОПЛАЧЕН заказ ${escapeTelegramHtml(order.order_number)}</b>\n\n` +
          `Клиент: ${escapeTelegramHtml(order.customer_name ?? "—")}, ` +
          `${escapeTelegramHtml(order.customer_phone ?? "—")}\n` +
          details +
          `\nОплата${how}`
      );

  if (staffNotified) {
    await supabaseAdmin.from("orders").update({ staff_notified_at: now }).eq("id", order.id);
  } else {
    console.error(`[confirmPaidOrder] заказ ${orderNumber} оплачен, но студии не сообщили`);
  }

  // Клиенту — что оплата прошла. «Подтверждён» напишет этап, когда студия
  // возьмёт заказ: раньше это сообщение уходило здесь, а потом второй раз.
  await notifyCustomerAboutPayment(order.id);
}
